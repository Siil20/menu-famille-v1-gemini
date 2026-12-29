let hideCheckedItems = false;
let storeModeActive = false;
let pendingReview = null;
let pendingDishRemoval = null;
let pendingQuickItem = null;
let activePriceNormKey = null;
let openStores = safeJsonParse("g1_openStores", {});
let prefsSearch = "";
let prefsStoreFilter = "all";

const DEFAULT_PRICES_MAP = {};
DEFAULT_PRICES_RAW.forEach(([k, v]) => {
  DEFAULT_PRICES_MAP[normalizeIngredientKey(k)] = v;
});

function priceOf(it) {
  let p = itemPrices[it.normKey];
  if (p === undefined) p = DEFAULT_PRICES_MAP[it.normKey];
  if (p === undefined) return null;
  const b = baseOf(it.qty, it.unit);
  if (b.unit === "g" || b.unit === "ml") return p * (b.qty / 1000);
  return p * b.qty;
}

// Signature de mots normalisée (conserve les mots distinctifs : rouge, vert, vrac, individuel, cerise...)
function prefMatchSignature(rawName) {
  const STOP = new Set(["de", "du", "des", "d", "la", "le", "les", "l", "a", "au", "aux", "en", "et", "un", "une"]);
  return String(rawName || "")
    .toLowerCase()
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/steack/g, "steak")
    .replace(/knaki|kancki/g, "knacki")
    .replace(/\bpdt\b/g, "pomme terre")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(w => w && w.length > 1 && !STOP.has(w))
    .map(w => (w.length > 3 ? w.replace(/(e?s|x)$/, "") : w))
    .sort()
    .join(" ");
}

function validatePrefEntry(pref) {
  if (!pref || !pref.store || !stores.includes(pref.store)) return null;
  const storeAisles = aislesConfig[pref.store] || [];
  const aisle = storeAisles.includes(pref.aisle) ? pref.aisle : (storeAisles[0] || "Autres");
  return { store: pref.store, aisle };
}

// Recherche une affectation mémorisée (exacte, ±s, puis signature souple qui distingue les variantes)
function lookupProductPref(name) {
  const key = normalizeIngredientKey(name);
  if (!key) return null;
  const altKey = key.endsWith("s") ? key.slice(0, -1) : (key + "s");
  const direct = validatePrefEntry(productPrefs[key] || productPrefs[altKey]);
  if (direct) return direct;

  const sig = prefMatchSignature(name);
  if (!sig) return null;
  let best = null;
  let bestScore = -1;
  Object.keys(productPrefs).forEach(k => {
    if (prefMatchSignature(k) !== sig) return;
    const valid = validatePrefEntry(productPrefs[k]);
    if (!valid) return;
    const p = productPrefs[k];
    const score = (p.manual ? 1000 : 0) + (parseInt(p.count, 10) || 1) * 10 + (p.aisle !== "Autres" ? 5 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = valid;
    }
  });
  return best;
}

function rememberProductPref(nameOrKey, store, aisle, opts = {}) {
  const key = normalizeIngredientKey(nameOrKey);
  if (!key || !store || !stores.includes(store)) return;
  const storeAisles = aislesConfig[store] || [];
  const cleanAisle = storeAisles.includes(aisle) ? aisle : (storeAisles[0] || "Autres");
  const prev = productPrefs[key];
  const sameChoice = prev && prev.store === store && prev.aisle === cleanAisle;
  const count = sameChoice ? ((parseInt(prev.count, 10) || 1) + 1) : 1;
  const isManual = opts.manual !== undefined ? !!opts.manual : true;
  productPrefs[key] = {
    store,
    aisle: cleanAisle,
    count,
    manual: isManual,
    updatedAt: new Date().toISOString()
  };
  if (!opts.deferSave) saveProductPrefs();
}

// Apprend automatiquement les habitudes magasin / rayon depuis l'historique et la liste courante validée
function learnPrefsFromShoppingData(includeCurrent = true, silent = false) {
  const votes = {}; // normKey -> Map("store||aisle" -> { store, aisle, score, count })
  const addVote = (item, weight) => {
    if (!item || !item.name || !item.store || !stores.includes(item.store)) return;
    const storeAisles = aislesConfig[item.store] || [];
    const aisle = storeAisles.includes(item.aisle) ? item.aisle : "";
    if (!aisle) return;
    const nk = normalizeIngredientKey(item.name);
    if (!nk) return;
    if (!votes[nk]) votes[nk] = {};
    const vKey = `${item.store}||${aisle}`;
    if (!votes[nk][vKey]) votes[nk][vKey] = { store: item.store, aisle, score: 0, count: 0 };
    const realAisleBonus = aisle === "Autres" ? 0.25 : 1;
    votes[nk][vKey].score += weight * realAisleBonus;
    votes[nk][vKey].count += 1;
  };

  (shoppingHistory || []).forEach((h, idx) => {
    // Les listes plus récentes pèsent un peu plus
    const recencyWeight = Math.max(0.5, 1.5 - idx * 0.08);
    (h.items || []).forEach(it => addVote(it, recencyWeight));
  });
  if (includeCurrent) {
    (shoppingList || []).forEach(it => addVote(it, 2));
  }

  let added = 0, updated = 0;
  Object.keys(votes).forEach(nk => {
    const candidates = Object.values(votes[nk]).sort((a, b) => b.score - a.score || b.count - a.count);
    if (!candidates.length) return;
    const win = candidates[0];
    const existing = productPrefs[nk];
    if (!existing || !existing.store || !stores.includes(existing.store)) {
      productPrefs[nk] = {
        store: win.store,
        aisle: win.aisle,
        count: win.count,
        manual: false,
        updatedAt: new Date().toISOString()
      };
      added++;
    } else if (existing.aisle === "Autres" && win.aisle !== "Autres") {
      productPrefs[nk] = {
        store: win.store,
        aisle: win.aisle,
        count: Math.max(win.count, (parseInt(existing.count, 10) || 1)),
        manual: !!existing.manual,
        updatedAt: new Date().toISOString()
      };
      updated++;
    } else if (!existing.manual && (existing.store !== win.store || existing.aisle !== win.aisle) && win.count >= 2) {
      productPrefs[nk] = {
        store: win.store,
        aisle: win.aisle,
        count: win.count,
        manual: false,
        updatedAt: new Date().toISOString()
      };
      updated++;
    } else if (existing.store === win.store && existing.aisle === win.aisle && win.count > (parseInt(existing.count, 10) || 1)) {
      existing.count = win.count;
    }
  });

  if (added || updated) {
    saveProductPrefs();
    if (document.getElementById("prefs-panel") && !document.getElementById("prefs-panel").classList.contains("hidden")) {
      renderPrefsPanel();
    }
  }
  if (!silent) {
    notify(added || updated
      ? `🧠 Habitudes apprises : ${added} nouveau(x) produit(s), ${updated} rayon(s) affiné(s).`
      : "🧠 Rien de nouveau à apprendre : votre mémoire est déjà à jour.");
  }
  return { added, updated };
}

function reapplyPrefsToCurrentList() {
  let moved = 0;
  shoppingList.forEach(it => {
    if (it.checked) return;
    const pref = lookupProductPref(it.name);
    if (!pref) return;
    if (it.store !== pref.store || it.aisle !== pref.aisle) {
      it.store = pref.store;
      it.aisle = pref.aisle;
      moved++;
    }
  });
  if (moved) {
    saveShoppingList();
    renderShoppingList();
    notify(`⚡ ${moved} article(s) reclassé(s) selon vos habitudes mémorisées.`);
  } else {
    notify("Tous les articles non cochés suivent déjà vos habitudes 👍");
  }
}

function guessStoreAndAisle(name) {
  const saved = lookupProductPref(name);
  if (saved) return saved;
  const n = String(name || "").toLowerCase();
  const hasCarrefour = stores.includes("Carrefour");
  const pickAisle = (store, preferred, fallbackRegex) => {
    const list = aislesConfig[store] || [];
    if (list.includes(preferred)) return preferred;
    const hit = list.find(a => fallbackRegex.test(a.toLowerCase()));
    return hit || list[0] || "Autres";
  };

  if (/deo|déo|déodorant|gel douche|shampoing|dentifrice|savon|lessive|papier toilette|sopalin|éponge|liquide vaisselle|nettoyant/.test(n)) {
    const st = hasCarrefour ? "Carrefour" : stores[0];
    return { store: st, aisle: pickAisle(st, "Hygiène & beauté", /hygi|entretien|maison/) };
  }
  if (/tomate|courgette|oignon|carotte|salade|endive|pomme de terre|pdt|poireau|brocoli|épinard|poivron|concombre|champignon/.test(n)) {
    const st = stores[0];
    return { store: st, aisle: pickAisle(st, "Fruits & Légumes", /fruits|légume/) };
  }
  if (/saumon|cabillaud|poisson|poulet|steak|steack|bœuf|boeuf|porc|filet mignon|saucisse|viande|cordon bleu/.test(n)) {
    const st = hasCarrefour ? "Carrefour" : stores[0];
    return { store: st, aisle: pickAisle(st, "Viandes", /viande|boucherie|poisson/) };
  }
  if (/jambon|lardon|bacon|chorizo|charcuterie/.test(n)) {
    const st = stores[0];
    return { store: st, aisle: pickAisle(st, "Charcuterie", /charcuterie|frais/) };
  }
  if (/fromage|raclette|chèvre|chevre|mozzarella|camembert|gruyère|gruyere|comté|comte|parmesan|cheddar|feta/.test(n)) {
    const st = stores[0];
    return { store: st, aisle: pickAisle(st, "Fromages", /fromage|cr[èe]merie|frais/) };
  }
  if (/crème|creme|lait|œuf|oeuf|beurre|yaourt/.test(n)) {
    const st = stores[0];
    return { store: st, aisle: pickAisle(st, "Crémerie", /cr[éeè]merie|frais|yaourt/) };
  }
  if (/pâte|pate|riz|farine|lentille|semoule|gnocchi|lasagne|tortellini|blé|ble/.test(n)) {
    const st = stores[0];
    return { store: st, aisle: pickAisle(st, "Pates / riz", /p[âa]te|riz|[ée]picerie/) };
  }
  if (/surgel|frite|calamar/.test(n)) {
    const st = stores[0];
    return { store: st, aisle: pickAisle(st, "Surgelés", /surgel/) };
  }
  if (/eau|bière|biere|jus|soda|vin/.test(n)) {
    const st = stores[0];
    return { store: st, aisle: pickAisle(st, "Boissons", /boisson/) };
  }
  return { store: stores[0], aisle: (aislesConfig[stores[0]] || ["Autres"])[0] || "Autres" };
}

function mergeOrAddShoppingItem(targetMap, name, qty, unit, sourceLabel = "", explicitPref = null) {
  const normKey = normalizeIngredientKey(name);
  let normQty = parseFloat(qty) || 1;
  let normUnit = (unit || "pièce(s)").trim();
  if (normUnit === "kg") { normQty *= 1000; normUnit = "g"; }
  if (normUnit === "L") { normQty *= 1000; normUnit = "ml"; }
  if (normUnit === "cl") { normQty *= 10; normUnit = "ml"; }
  if (/^c\.?\s*[àa]\s*c/i.test(normUnit) || /^cac$/i.test(normUnit) || /caf[ée]/i.test(normUnit)) normUnit = "c. à c.";
  if (/^c\.?\s*[àa]\s*s/i.test(normUnit) || /soupe/i.test(normUnit)) normUnit = "c. à s.";

  const mapKey = `${normKey}__${normUnit}`;
  const pref = explicitPref && explicitPref.store && explicitPref.aisle ? explicitPref : guessStoreAndAisle(name);
  if (targetMap[mapKey]) {
    targetMap[mapKey].qty += normQty;
    if (explicitPref && explicitPref.store && explicitPref.aisle) {
      targetMap[mapKey].store = explicitPref.store;
      targetMap[mapKey].aisle = explicitPref.aisle;
    }
    if (sourceLabel && !targetMap[mapKey].sources.includes(sourceLabel)) targetMap[mapKey].sources.push(sourceLabel);
  } else {
    targetMap[mapKey] = {
      id: Date.now() + Math.random(),
      normKey,
      name: name.charAt(0).toUpperCase() + name.slice(1),
      qty: normQty,
      unit: normUnit,
      store: pref.store,
      aisle: pref.aisle,
      checked: false,
      sources: sourceLabel ? [sourceLabel] : []
    };
  }
}

function finalizeQuantities(items) {
  return items.map(it => {
    let q = Math.round(it.qty * 10) / 10;
    let u = it.unit;
    if (u === "g" && q >= 1000) { q = Math.round((q / 1000) * 100) / 100; u = "kg"; }
    if (u === "ml" && q >= 1000) { q = Math.round((q / 1000) * 100) / 100; u = "L"; }
    return { ...it, qty: q, unit: u };
  });
}

function fmtReviewQty(q, u) {
  let qty = Math.round((parseFloat(q) || 0) * 10) / 10;
  let unit = u;
  if (unit === "g" && qty >= 1000) { qty = Math.round(qty / 100) / 10; unit = "kg"; }
  if (unit === "ml" && qty >= 1000) { qty = Math.round(qty / 100) / 10; unit = "L"; }
  return `${qty} ${unit}`;
}

function findStockMatchesForItem(itemName, itemNormKey, itemUnit) {
  const exactSameUnit = stock.filter(s => s.normKey === itemNormKey && s.unit === itemUnit);
  const exactTotal = Math.round(exactSameUnit.reduce((t, s) => t + (parseFloat(s.qty) || 0), 0) * 10) / 10;

  const exactIds = new Set(exactSameUnit.map(s => s.id));
  const itemTokens = looseIngredientTokens(itemName);
  const nearMatches = [];

  stock.forEach(s => {
    if (exactIds.has(s.id)) return;
    if (s.normKey === itemNormKey) { nearMatches.push(s); return; }
    if (!itemTokens.length) return;
    const sTokens = looseIngredientTokens(s.name);
    if (!sTokens.length) return;
    const setS = new Set(sTokens);
    const inter = itemTokens.filter(t => setS.has(t)).length;
    const minLen = Math.min(itemTokens.length, sTokens.length);
    const maxLen = Math.max(itemTokens.length, sTokens.length);
    if (inter > 0 && ((minLen >= 2 && inter === minLen) || (maxLen === 1 && inter === 1))) {
      const diffColor = (a, b) => (a.includes("roug") !== b.includes("roug")) || (a.includes("vert") !== b.includes("vert"));
      if (diffColor(itemTokens.join(" "), sTokens.join(" "))) return;
      nearMatches.push(s);
    }
  });

  return { exactTotal, nearMatches };
}

// ==================== MODE MAGASIN (V1.1-C) ====================
function toggleStoreMode(forceVal = null) {
  storeModeActive = forceVal !== null ? !!forceVal : !storeModeActive;
  renderShoppingList();
  if (storeModeActive) {
    window.scrollTo({ top: 0, behavior: "smooth" });
    notify("🛒 Mode Magasin activé : grandes cases faciles à cocher d'une main.");
  }
}

function renderStoreModeBar() {
  const bar = document.getElementById("store-mode-bar");
  const controlsCard = document.getElementById("shopping-controls-card");
  const footerCard = document.getElementById("shopping-footer-card");
  if (!bar) return;

  if (!storeModeActive) {
    bar.classList.add("hidden");
    controlsCard?.classList.remove("hidden");
    footerCard?.classList.remove("hidden");
    return;
  }

  controlsCard?.classList.add("hidden");
  footerCard?.classList.add("hidden");
  bar.classList.remove("hidden");

  const total = shoppingList.length;
  const checked = shoppingList.filter(i => i.checked).length;
  const pct = total ? Math.round((checked / total) * 100) : 0;

  bar.innerHTML = `
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-2 min-w-0">
        <span class="text-sm font-black text-orange-400">🛒 Mode Magasin</span>
        <span class="text-xs font-extrabold bg-white/15 px-2.5 py-0.5 rounded-full whitespace-nowrap">${checked} / ${total} (${pct}%)</span>
      </div>
      <div class="flex items-center gap-1.5 shrink-0">
        <button type="button" onclick="toggleHideChecked()" class="px-2.5 py-1.5 rounded-xl text-[11px] font-bold ${hideCheckedItems ? "bg-orange-500 text-white" : "bg-white/15 text-white hover:bg-white/25"}">${hideCheckedItems ? "👁 Tous" : "🙈 Restants"}</button>
        <button type="button" onclick="openReceiptModal()" class="px-2.5 py-1.5 rounded-xl text-[11px] font-bold bg-fuchsia-600 text-white hover:bg-fuchsia-500">🧾 Ticket</button>
        <button type="button" onclick="toggleStoreMode(false)" class="px-2.5 py-1.5 rounded-xl text-[11px] font-extrabold bg-white text-stone-900 hover:bg-stone-200">✕ Quitter</button>
      </div>
    </div>
    <div class="w-full h-2 bg-white/15 rounded-full overflow-hidden">
      <div class="h-full bg-gradient-to-r from-orange-400 to-emerald-400 transition-all duration-300" style="width:${pct}%"></div>
    </div>`;
}

// ==================== GÉNÉRATION DE LISTE & REVUE ====================
function generateShoppingList(scope, navigate = true, mode = "complete") {
  if (vacationMode) {
    shoppingList = [];
    saveShoppingList();
    renderShoppingList();
    notify("🏖 Mode vacances actif : génération des courses désactivée.");
    return;
  }

  const targetSlots = [];
  if (scope === "slot") {
    if (!activeModalRef) { notify("Ouvrez une case du planning pour générer ses courses."); return; }
    targetSlots.push({ wk: activeModalRef.weekKey, sk: activeModalRef.slotKey });
  } else {
    const wIndices = scope === "w1" ? [0] : scope === "w2" ? [1] : [0, 1];
    wIndices.forEach(wIdx => {
      const wk = weekKeyForIndex(wIdx);
      ["midi", "soir"].forEach(s => {
        for (let d = 0; d < 7; d++) targetSlots.push({ wk, sk: `${s}-${d}` });
      });
    });
  }

  const agg = {};
  const missingMeals = new Map();
  let scheduledMealCount = 0;
  const keepAll = mode !== "replace";
  const slotTag = scope === "slot" && activeModalRef ? `${activeModalRef.weekKey}|${activeModalRef.slotKey}` : null;

  shoppingList.forEach(it => {
    const protectedSources = (it.sources || []).filter(src => /^(Récurrent|Ajout manuel|Tri Gemini|Import)/.test(src));
    const keepAsSlot = keepAll || (scope === "slot" && !!it.dayTag && it.dayTag !== slotTag);
    const useSources = keepAll ? (it.sources || []).slice() : (protectedSources.length ? protectedSources : (keepAsSlot ? (it.sources || []).slice() : []));
    if (keepAll || protectedSources.length > 0 || keepAsSlot) {
      const grossQty = (parseFloat(it.qty) || 0) + (parseFloat(it.stockDeductedQty) || 0);
      mergeOrAddShoppingItem(agg, it.name, grossQty, it.unit, useSources[0] || "", { store: it.store, aisle: it.aisle });
      const b = baseOf(it.qty, it.unit);
      const mk = `${normalizeIngredientKey(it.name)}__${b.unit}`;
      if (agg[mk]) {
        agg[mk].checked = !!it.checked;
        agg[mk].store = it.store;
        agg[mk].aisle = it.aisle;
        if (keepAsSlot && it.dayTag) agg[mk].dayTag = it.dayTag;
        useSources.forEach(ks => { if (!agg[mk].sources.includes(ks)) agg[mk].sources.push(ks); });
      }
    }
  });

  targetSlots.forEach(({ wk, sk }) => {
    getEntries(wk, sk).forEach(entry => {
      if (!entry || !entry.name || entry.isEvent) return;
      if (EXCLUDED_MEAL_NAMES.includes(entry.name.toLowerCase())) return;
      scheduledMealCount++;
      const mealDef = findMealDefForEntry(entry);
      if (mealDef && Array.isArray(mealDef.ingredients) && mealDef.ingredients.length > 0) {
        const srcLabel = entrySourceLabel(entry);
        if (keepAll && Object.values(agg).some(x => (x.sources || []).includes(srcLabel))) return;
        const ratio = entryRatioFor(entry, mealDef);
        mealDef.ingredients.forEach(ing => {
          mergeOrAddShoppingItem(agg, ing.name, (ing.qty || 1) * ratio, ing.unit, srcLabel);
        });
      } else {
        missingMeals.set(mealDef ? mealDef.id : entry.id, entry.name);
      }
    });
  });

  if (scheduledMealCount > 0) {
    recurringGroups.forEach(grp => {
      (grp.items || []).filter(r => r.auto).forEach(r => {
        const nk = normalizeIngredientKey(r.name);
        if (!Object.values(agg).some(x => x.normKey === nk && (x.sources || []).some(s => s.startsWith("Récurrent")))) {
          mergeOrAddShoppingItem(agg, r.name, r.qty, r.unit, `Récurrent (${grp.name})`, { store: r.store, aisle: r.aisle });
        }
      });
    });
  }

  const banner = document.getElementById("missing-ingredients-banner");
  const listEl = document.getElementById("missing-ingredients-list");
  if (missingMeals.size > 0 && banner && listEl) {
    banner.classList.remove("hidden");
    listEl.innerHTML = Array.from(missingMeals.entries()).map(([id, mName]) =>
      `<button onclick="startEdit('${id}')" class="px-2.5 py-1 bg-white border border-amber-300 rounded-lg text-[11px] font-bold text-amber-900 hover:bg-amber-100">⚠ « ${escH(mName)} » — cliquer pour ajouter</button>`
    ).join("");
  } else if (banner) {
    banner.classList.add("hidden");
  }

  if (!Object.keys(agg).length) {
    if (scope !== "slot" && mode === "replace") { shoppingList = []; saveShoppingList(); renderShoppingList(); }
    notify("Aucun ingrédient à générer pour cette période.");
    return;
  }

  const pendingItems = Object.values(agg).map((it, i) => {
    const { exactTotal, nearMatches } = findStockMatchesForItem(it.name, it.normKey, it.unit);
    return { ...it, reviewId: i, _stockTotal: exactTotal, _nearStock: nearMatches };
  });

  pendingReview = { scope, navigate, mode, slotTag, items: pendingItems };
  renderGenReview();
}

function renderGenReview() {
  if (!pendingReview) return;
  const complete = pendingReview.mode !== "replace";
  const curCount = shoppingList.length;
  document.getElementById("gen-review-subtitle").textContent = curCount === 0
    ? "Liste actuelle vide : Compléter et Remplacer affichent les mêmes ingrédients."
    : (complete
      ? `Mode Compléter : garde les ${curCount} article(s) déjà en liste et ajoute uniquement ce qui manque.`
      : `Mode Remplacer : remplace les anciens plats (${curCount} art. en liste) par cette sélection (manuels et récurrents conservés).`);

  const bc = document.getElementById("gr-mode-complete-btn");
  const br = document.getElementById("gr-mode-replace-btn");
  if (bc && br) {
    bc.className = `text-[10px] font-black px-2 py-0.5 rounded-full border ${complete ? "border-emerald-300 bg-emerald-50 text-emerald-700" : "border-stone-200 bg-white text-stone-400"}`;
    br.className = `text-[10px] font-black px-2 py-0.5 rounded-full border ${!complete ? "border-amber-300 bg-amber-50 text-amber-700" : "border-stone-200 bg-white text-stone-400"}`;
  }

  document.getElementById("gen-review-list").innerHTML = pendingReview.items.map(it => {
    const hasExact = it._stockTotal > 0;
    const hasNear = it._nearStock && it._nearStock.length > 0;
    const nearTxt = hasNear ? it._nearStock.map(s => `${s.name} (${fmtStockQty(s)})`).join(", ") : "";
    return `
      <div class="flex items-start gap-2 bg-white border ${hasNear && !hasExact ? "border-amber-300 bg-amber-50/30" : "border-stone-200"} rounded-xl p-2.5">
        <input type="checkbox" id="gr-buy-${it.reviewId}" checked class="mt-1 accent-emerald-600 w-4 h-4 shrink-0">
        <div class="flex-1 min-w-0">
          <div class="text-xs font-extrabold text-stone-900">${escH(it.name)}</div>
          <div class="text-[10px] text-stone-500">${fmtReviewQty(it.qty, it.unit)}${(it.sources || []).length ? " • " + escH(it.sources.join(" • ")) : ""}</div>
          ${hasExact ? `<div class="text-[10px] font-bold text-cyan-700">🧊 En stock : ${fmtReviewQty(it._stockTotal, it.unit)} → reste à acheter : ${fmtReviewQty(Math.max(0, it.qty - it._stockTotal), it.unit)}</div>` : ""}
          ${hasNear ? `<div class="text-[10px] font-bold text-amber-700">💡 Produit proche en stock : ${escH(nearTxt)} (décochez si vous utilisez le stock)</div>` : ""}
        </div>
        ${hasExact ? `<label class="flex items-center gap-1 shrink-0 text-[10px] font-bold text-cyan-700 bg-cyan-50 border border-cyan-200 rounded-lg px-2 py-1"><input type="checkbox" id="gr-stock-${it.reviewId}" checked class="accent-cyan-600 w-3.5 h-3.5">déduire</label>` : ""}
      </div>`;
  }).join("");

  document.getElementById("gen-review-modal").classList.remove("hidden");
}

function grToggleAllBuy(on) {
  if (pendingReview) pendingReview.items.forEach(it => { const el = document.getElementById(`gr-buy-${it.reviewId}`); if (el) el.checked = on; });
}

function grToggleAllStock(on) {
  if (pendingReview) pendingReview.items.forEach(it => { const el = document.getElementById(`gr-stock-${it.reviewId}`); if (el) el.checked = on; });
}

function cancelGenReview() {
  pendingReview = null;
  document.getElementById("gen-review-modal")?.classList.add("hidden");
}

function rerunGenReview(mode) {
  if (!pendingReview || pendingReview.mode === mode) return;
  const { scope, navigate } = pendingReview;
  pendingReview = null;
  document.getElementById("gen-review-modal")?.classList.add("hidden");
  generateShoppingList(scope, navigate, mode);
}

function applyGenReview() {
  if (!pendingReview) return;
  const { scope, navigate, slotTag } = pendingReview;
  const protectedSrc = s => /^(Récurrent|Ajout manuel|Tri Gemini|Import)/.test(s);

  const finalItems = pendingReview.items.map(it => {
    if (!document.getElementById(`gr-buy-${it.reviewId}`)?.checked) return null;
    const deduct = document.getElementById(`gr-stock-${it.reviewId}`)?.checked;
    const out = { ...it };
    delete out.reviewId; delete out._stockTotal; delete out._nearStock;
    if (deduct && it._stockTotal > 0) {
      const deductQty = Math.min(it._stockTotal, it.qty);
      out.qty = Math.round((it.qty - deductQty) * 10) / 10;
      out.stockDeducted = true;
      out.stockDeductedQty = deductQty;
    }
    if (scope === "slot" && slotTag) out.dayTag = slotTag;
    return out;
  }).filter(it => it && (it.qty > 0 || (it.sources || []).some(protectedSrc)));

  const prevList = shoppingList;
  shoppingList = finalizeQuantities(finalItems).map(it => {
    const ovKey = `${it.normKey}__${it.unit}`;
    const out = manualQtyOverrides[ovKey] !== undefined
      ? { ...it, qty: manualQtyOverrides[ovKey], manualEdited: true }
      : { ...it };
    const pv = prevList.find(p => p.normKey === it.normKey && p.unit === it.unit && (p.variant || "") === (it.variant || ""))
      || prevList.find(p => p.normKey === it.normKey && p.unit === it.unit);
    if (pv) {
      out.checked = !!pv.checked;
      out.stockAdded = !!pv.stockAdded;
      out.stockAddedQty = pv.stockAddedQty || null;
      if (pv.variant && !out.variant) out.variant = pv.variant;
    }
    return out;
  });

  saveShoppingList();
  pendingReview = null;
  document.getElementById("gen-review-modal")?.classList.add("hidden");
  if (navigate) switchTab("shopping");
  else renderShoppingList();
}

// ==================== RETRAIT DES INGRÉDIENTS QUAND UN PLAT EST RETIRÉ ====================
function computeEntryContributions(entry) {
  const mealDef = findMealDefForEntry(entry);
  if (!mealDef || !Array.isArray(mealDef.ingredients) || !mealDef.ingredients.length) return [];
  const ratio = entryRatioFor(entry, mealDef);
  return mealDef.ingredients.map(ing => {
    const b = baseOf((parseFloat(ing.qty) || 0) * ratio, ing.unit);
    return { normKey: normalizeIngredientKey(ing.name), qty: b.qty, unit: b.unit, source: entrySourceLabel(entry) };
  });
}

function proposeDishRemoval(entries) {
  const affected = [];
  (entries || []).forEach(entry => {
    if (!entry || !entry.name || entry.isEvent || EXCLUDED_MEAL_NAMES.includes(entry.name.toLowerCase())) return;
    computeEntryContributions(entry).forEach(c => {
      const it = shoppingList.find(x => x.normKey === c.normKey && (x.sources || []).includes(c.source));
      if (!it) return;
      const a = affected.find(a2 => a2.item === it);
      if (a) a.contribs.push(c);
      else affected.push({ item: it, contribs: [c] });
    });
  });
  if (!affected.length) return;
  pendingDishRemoval = affected;
  const names = [...new Set(affected.flatMap(a => a.contribs.map(c => c.source.replace(/ \([^)]*\)$/, ""))))];
  document.getElementById("dish-remove-text").innerHTML = `Des ingrédients de <b>${escH(names.join(", "))}</b> sont dans la liste de courses. Les retirer aussi ?`;
  document.getElementById("dish-remove-items").innerHTML = affected.map(a => `<div>• ${escH(a.item.name)} — ${fmtReviewQty(a.item.qty, a.item.unit)}</div>`).join("");
  document.getElementById("dish-remove-modal")?.classList.remove("hidden");
}

function closeDishRemoveModal(doRemove) {
  document.getElementById("dish-remove-modal")?.classList.add("hidden");
  if (doRemove && pendingDishRemoval) {
    const protectedSrc = s => /^(Récurrent|Ajout manuel|Tri Gemini|Import)/.test(s);
    pendingDishRemoval.forEach(({ item, contribs }) => {
      const idx = shoppingList.indexOf(item);
      if (idx === -1) return;
      const bItem = baseOf(item.qty, item.unit);
      const removeQty = contribs.filter(c => c.unit === bItem.unit).reduce((t, c) => t + c.qty, 0);
      const remain = Math.round((bItem.qty - removeQty) * 10) / 10;
      contribs.forEach(c => { const si = (item.sources || []).indexOf(c.source); if (si >= 0) item.sources.splice(si, 1); });
      if (remain <= 0.01 && !(item.sources || []).some(protectedSrc)) {
        shoppingList.splice(idx, 1);
      } else if (remain > 0) {
        const fin = finalizeQuantities([{ ...item, qty: remain, unit: bItem.unit }])[0];
        item.qty = fin.qty; item.unit = fin.unit;
      }
    });
    saveShoppingList();
    renderShoppingList();
    notify("🛒 Ingrédients retirés de la liste de courses.");
  }
  pendingDishRemoval = null;
}

// ==================== COLLAGE & AJOUT RAPIDE ====================
function togglePasteBox() {
  document.getElementById("paste-rk-box")?.classList.toggle("hidden");
}

function importPastedShoppingList(replace) {
  const raw = (document.getElementById("rk-paste-textarea")?.value || "").trim();
  if (!raw) return;
  const agg = {};
  if (!replace) {
    shoppingList.forEach(it => mergeOrAddShoppingItem(agg, it.name, it.qty, it.unit, (it.sources || [])[0] || "", { store: it.store, aisle: it.aisle }));
  }
  raw.split("\n").map(l => l.replace(/^[-*•\d.)\s]+/, "").trim()).filter(Boolean).forEach(line => {
    if (line.includes("|")) {
      const parts = line.split("|").map(p => p.trim());
      let store = stores.find(s => s.toLowerCase() === parts[0].toLowerCase()) || parts[0] || stores[0];
      if (!stores.includes(store)) {
        stores.push(store);
        aislesConfig[store] = [...DEFAULT_AISLES_LIDL];
        saveStores(); saveAislesConfig(); populateStoreSelects(); renderAislesSettings();
      }
      const aisle = parts[1] || (aislesConfig[store] || [])[0] || "Autres";
      const name = parts[2] || parts[0];
      const qMatch = (parts[3] || "1 pièce(s)").match(/^([\d.,]+)\s*(.*)$/);
      const qty = qMatch ? parseFloat(qMatch[1].replace(",", ".")) : 1;
      const unit = (qMatch && qMatch[2]) ? qMatch[2].trim() : "pièce(s)";
      productPrefs[normalizeIngredientKey(name)] = { store, aisle };
      mergeOrAddShoppingItem(agg, name, qty, unit, "Tri Gemini", { store, aisle });
      return;
    }
    const parsed = parseIngredientLine(line);
    if (parsed) mergeOrAddShoppingItem(agg, parsed.name, parsed.qty, parsed.unit, "Import liste");
  });
  saveProductPrefs();
  shoppingList = finalizeQuantities(Object.values(agg));
  saveShoppingList();
  document.getElementById("rk-paste-textarea").value = "";
  togglePasteBox();
  renderShoppingList();
}

function knownVariantsFor(normKey) {
  const set = [];
  stock.forEach(s => { if (s.normKey === normKey && s.packSize && !set.includes(stockVariantLabel(s))) set.push(stockVariantLabel(s)); });
  shoppingList.forEach(it => { if (it.normKey === normKey && it.variant && !set.includes(it.variant)) set.push(it.variant); });
  return set;
}

function addQuickShoppingItem() {
  const name = (document.getElementById("quick-item-name")?.value || "").trim();
  if (!name) return;
  const qty = parseFloat(document.getElementById("quick-item-qty")?.value) || 1;
  const unit = document.getElementById("quick-item-unit")?.value || "pièce(s)";
  const store = document.getElementById("quick-item-store")?.value || stores[0];
  const aisle = document.getElementById("quick-item-aisle")?.value || (aislesConfig[store] || ["Autres"])[0];
  const item = {
    id: Date.now() + Math.random(),
    normKey: normalizeIngredientKey(name),
    name, qty, unit, store, aisle, checked: false, sources: ["Ajout manuel"]
  };
  const variants = knownVariantsFor(item.normKey);
  if (variants.length) {
    pendingQuickItem = item;
    document.getElementById("variant-modal-product").textContent = `${name} — ${qty} ${unit}`;
    document.getElementById("variant-modal-options").innerHTML =
      variants.map(v => {
        const st = stock.filter(s => s.normKey === item.normKey && (s.variant === v || (s.packSize && stockVariantLabel(s) === v)));
        const stTxt = st.length ? ` — en stock : ${st.map(s => fmtStockQty(s)).join(" + ")}` : "";
        return `<button onclick="confirmQuickShoppingVariant('${escA(v)}')" class="w-full text-left px-3 py-2 rounded-xl border border-orange-200 bg-orange-50/60 hover:bg-orange-100 text-xs font-bold text-stone-800">📦 ${escH(v)}<span class="text-[10px] font-normal text-stone-500">${escH(stTxt)}</span></button>`;
      }).join("") +
      `<button onclick="promptCustomVariant()" class="w-full text-left px-3 py-2 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-xs font-bold text-stone-700">✏️ Autre conditionnement…</button>` +
      `<button onclick="confirmQuickShoppingVariant('')" class="w-full text-left px-3 py-2 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-xs font-bold text-stone-500">◻️ Sans précision</button>`;
    document.getElementById("variant-modal")?.classList.remove("hidden");
    return;
  }
  pushQuickShoppingItem(item);
}

function promptCustomVariant() {
  const v = prompt("Conditionnement (ex : brique 500 g, paquet 1 kg) :");
  if (v !== null) confirmQuickShoppingVariant(v.trim());
}

function confirmQuickShoppingVariant(variant) {
  if (pendingQuickItem) {
    if (variant) pendingQuickItem.variant = variant;
    pushQuickShoppingItem(pendingQuickItem);
  }
  closeVariantModal();
}

function closeVariantModal() {
  pendingQuickItem = null;
  document.getElementById("variant-modal")?.classList.add("hidden");
}

function pushQuickShoppingItem(item) {
  rememberProductPref(item.name, item.store, item.aisle);
  shoppingList.push(item);
  document.getElementById("quick-item-name").value = "";
  saveShoppingList();
  renderShoppingList();
  notify(item.variant ? `🛒 « ${item.name} » ajouté (${item.variant}).` : `🛒 « ${item.name} » ajouté.`);
}

function editItemVariant(id) {
  const it = shoppingList.find(x => String(x.id) === String(id));
  if (!it) return;
  const v = prompt("Conditionnement (ex : brique 500 g — vide pour retirer) :", it.variant || "");
  if (v === null) return;
  it.variant = v.trim();
  if (!it.variant) delete it.variant;
  saveShoppingList();
  renderShoppingList();
}

// ==================== ACTIONS SUR LES ARTICLES ====================
function toggleCheckItem(id) {
  const it = shoppingList.find(x => String(x.id) === String(id));
  if (!it) return;
  it.checked = !it.checked;
  if (it.checked && !it.stockAdded) {
    const b = baseOf(it.qty, it.unit);
    const ex = stock.find(s => s.normKey === it.normKey && s.unit === b.unit && (s.variant || "") === (it.variant || ""))
      || stock.find(s => s.normKey === it.normKey && s.unit === b.unit);
    if (ex) {
      ex.qty = Math.round((ex.qty + b.qty) * 10) / 10;
      if (!ex.packSize) ex.packCount = ex.qty;
    } else {
      let qty = b.qty, unit = b.unit;
      let packFields = it.variant ? { variant: it.variant } : {};
      const pv = it.variant ? parseVariantPack(it.variant) : null;
      if (pv) {
        const pb = baseOf(pv.size, pv.sizeUnit);
        const countable = !BASE_UNITS.includes(b.unit);
        const packCount = Math.round((countable ? b.qty : b.qty / pb.qty) * 10) / 10;
        qty = Math.round(packCount * pb.qty * 10) / 10;
        unit = pb.unit;
        const word = PACK_WORDS.find(w => it.variant.toLowerCase().startsWith(w.replace(/\(s\)$/, "")));
        packFields = { variant: it.variant, packCount, packWord: word || "paquet(s)", packSize: pv.size, packSizeUnit: pv.sizeUnit };
      }
      const created = Object.assign({ id: Date.now() + Math.random(), normKey: it.normKey, name: it.name, qty, unit, loc: guessLocation(it.name), locManual: false, exp: "" }, packFields);
      ensurePackFields(created);
      stock.push(created);
    }
    it.stockAdded = true;
    it.stockAddedQty = b.qty;
    if (!storeModeActive) notify(`🧊 « ${it.name} » rangé au stock.`);
  } else if (!it.checked && it.stockAdded) {
    const b = baseOf(it.stockAddedQty || it.qty, it.unit);
    const idx = stock.findIndex(s => s.normKey === it.normKey && s.unit === b.unit);
    if (idx >= 0) {
      stock[idx].qty = Math.round((stock[idx].qty - b.qty) * 10) / 10;
      if (stock[idx].qty <= 0) stock.splice(idx, 1);
      else if (!stock[idx].packSize) stock[idx].packCount = stock[idx].qty;
    }
    it.stockAdded = false;
    it.stockAddedQty = null;
  }
  saveStock();
  saveShoppingList();
  renderShoppingList();
  renderStockAll();
}

function switchItemStore(id) {
  const it = shoppingList.find(x => String(x.id) === String(id));
  if (!it) return;
  it.store = stores[(stores.indexOf(it.store) + 1) % stores.length];
  const storeAisles = aislesConfig[it.store] || [];
  if (!storeAisles.includes(it.aisle)) it.aisle = storeAisles[0] || "Autres";
  rememberProductPref(it.name, it.store, it.aisle);
  saveShoppingList();
  renderShoppingList();
  notify(`💾 « ${it.name} » mémorisé → ${it.store} (${it.aisle}).`);
}

function changeItemAisle(id, newAisle) {
  const it = shoppingList.find(x => String(x.id) === String(id));
  if (!it) return;
  it.aisle = newAisle;
  rememberProductPref(it.name, it.store, newAisle);
  saveShoppingList();
  renderShoppingList();
  notify(`💾 « ${it.name} » mémorisé → ${it.store} / ${newAisle}.`);
}

function updateShoppingItemQty(id, val) {
  const it = shoppingList.find(x => String(x.id) === String(id));
  const parsed = parseFloat(val);
  if (!it || isNaN(parsed) || parsed <= 0) return;
  it.qty = Math.round(parsed * 100) / 100;
  it.manualEdited = true;
  manualQtyOverrides[`${it.normKey}__${it.unit}`] = it.qty;
  saveManualOverrides(); saveShoppingList(); renderShoppingList();
}

function resetManualQtyOverride(id) {
  const it = shoppingList.find(x => String(x.id) === String(id));
  if (!it) return;
  delete manualQtyOverrides[`${it.normKey}__${it.unit}`];
  it.manualEdited = false;
  saveManualOverrides(); saveShoppingList(); renderShoppingList();
}

function deleteShoppingItem(id) {
  shoppingList = shoppingList.filter(x => String(x.id) !== String(id));
  saveShoppingList(); renderShoppingList();
}

function clearCheckedItems() {
  shoppingList = shoppingList.filter(x => !x.checked);
  saveShoppingList(); renderShoppingList();
}

function toggleHideChecked() {
  hideCheckedItems = !hideCheckedItems;
  renderShoppingList();
}

// ==================== POPUP PRIX ====================
function openPriceModal(normKey, name) {
  activePriceNormKey = normKey;
  document.getElementById("price-modal-label").textContent = name;
  const cur = itemPrices[normKey] !== undefined ? itemPrices[normKey] : (DEFAULT_PRICES_MAP[normKey] ?? "");
  document.getElementById("price-modal-input").value = cur;
  document.getElementById("price-modal")?.classList.remove("hidden");
  setTimeout(() => document.getElementById("price-modal-input")?.focus(), 50);
}

function closePriceModal() {
  activePriceNormKey = null;
  document.getElementById("price-modal")?.classList.add("hidden");
}

function savePriceModal() {
  if (!activePriceNormKey) return;
  const val = parseFloat(document.getElementById("price-modal-input")?.value);
  if (isNaN(val) || val < 0) delete itemPrices[activePriceNormKey];
  else itemPrices[activePriceNormKey] = val;
  saveItemPrices();
  closePriceModal();
  renderShoppingList();
}

function clearPriceModal() {
  if (!activePriceNormKey) return;
  delete itemPrices[activePriceNormKey];
  saveItemPrices();
  closePriceModal();
  renderShoppingList();
}

// ==================== RENDU LISTE DE COURSES (STANDARD & MODE MAGASIN) ====================
function storeIsOpen(store) { return openStores[store] !== false; }
function toggleStoreOpen(store) {
  openStores[store] = !storeIsOpen(store);
  safeStorage.setItem("g1_openStores", JSON.stringify(openStores));
  renderShoppingList();
}

function renderShoppingList() {
  renderStoreModeBar();

  const totalChecked = shoppingList.filter(i => i.checked).length;
  const btnToggle = document.getElementById("btn-toggle-checked");
  if (btnToggle) {
    btnToggle.innerHTML = hideCheckedItems
      ? `<i class="fas fa-eye mr-1"></i> Afficher cochés (${totalChecked})`
      : `<i class="fas fa-eye-slash mr-1"></i> Masquer cochés${totalChecked ? ` (${totalChecked})` : ""}`;
    btnToggle.className = hideCheckedItems
      ? "bg-orange-100 text-orange-900 px-3 py-2 rounded-xl text-xs font-bold border border-orange-300 hover:bg-orange-200"
      : "bg-stone-100 text-stone-800 px-3 py-2 rounded-xl text-xs font-bold border border-stone-300 hover:bg-stone-200";
  }

  const columnsEl = document.getElementById("stores-columns");
  if (!columnsEl) return;

  // En Mode Magasin, on masque les magasins vides pour éviter de scroller inutilement
  const visibleStores = storeModeActive
    ? stores.filter(s => shoppingList.some(i => i.store === s))
    : stores;
  const storesToRender = visibleStores.length ? visibleStores : stores;

  columnsEl.innerHTML = storesToRender.map(store => {
    const st = storeStyle(store);
    const allStoreItems = shoppingList.filter(i => i.store === store);
    const items = hideCheckedItems ? allStoreItems.filter(i => !i.checked) : allStoreItems;
    const badgeTxt = `${allStoreItems.filter(i => !i.checked).length} / ${allStoreItems.length}`;
    const order = aislesConfig[store] || [];
    const grouped = {};
    items.forEach(it => {
      const a = order.includes(it.aisle) ? it.aisle : "Autres";
      (grouped[a] = grouped[a] || []).push(it);
    });
    const sortedAisles = [...order, ...(order.includes("Autres") ? [] : ["Autres"])].filter(a => grouped[a] && grouped[a].length);

    const body = !items.length
      ? `<p class="text-xs text-stone-400 italic text-center py-6">${allStoreItems.length ? "Tous les articles sont cochés 🎉" : `Aucun ingrédient prévu chez ${escH(store)}.`}</p>`
      : sortedAisles.map((aisle, idx) => `
        <div class="${storeModeActive ? "space-y-2" : "space-y-1.5"}">
          <div class="${storeModeActive ? "text-xs py-1 bg-stone-100 px-2.5 rounded-lg" : "text-[11px] pb-1 border-b border-stone-100"} font-black uppercase tracking-wider text-stone-600 flex items-center gap-1.5">
            <span class="bg-stone-800 text-white w-5 h-5 rounded-full inline-flex items-center justify-center text-[10px]">${idx + 1}</span>
            ${escH(aisle)}
          </div>
          ${grouped[aisle].map(it => {
            if (storeModeActive) {
              // Rendu ultra-épuré, aéré et cliquable d'une main pour les allées du magasin
              return `
                <label class="flex items-center gap-3.5 p-3.5 rounded-2xl border-2 cursor-pointer transition select-none ${it.checked ? "bg-emerald-50/60 border-emerald-200 opacity-50" : "bg-white border-stone-200 active:scale-[0.99] shadow-2xs"}">
                  <input type="checkbox" ${it.checked ? "checked" : ""} onchange="toggleCheckItem('${it.id}')" class="w-6 h-6 accent-emerald-600 rounded-lg shrink-0">
                  <div class="flex-1 min-w-0">
                    <div class="text-base font-extrabold leading-snug break-words ${it.checked ? "line-through text-stone-400" : "text-stone-900"}">${escH(it.name)}</div>
                    ${it.variant ? `<div class="text-xs font-bold text-cyan-700 mt-0.5">📦 ${escH(it.variant)}</div>` : ""}
                  </div>
                  <span class="px-2.5 py-1 rounded-xl font-black text-sm shrink-0 ${it.checked ? "bg-stone-200 text-stone-500" : "bg-orange-100 text-orange-800"}">${escH(String(it.qty).replace(".", ","))} ${escH(it.unit)}</span>
                </label>`;
            }

            const customPrice = itemPrices[it.normKey];
            const priceBtnLabel = customPrice !== undefined ? `${customPrice.toFixed(2)}€` : "€";
            const inOrder = order.includes(it.aisle);
            const aisleOpts = (!inOrder && it.aisle ? `<option value="${escH(it.aisle)}" selected>${escH(it.aisle)}</option>` : "")
              + order.map((o, oi) => `<option value="${escH(o)}" ${o === it.aisle ? "selected" : ""}>${oi + 1}. ${escH(o)}</option>`).join("");
            return `
            <div class="p-2.5 rounded-xl border ${it.checked ? "bg-stone-50 border-stone-100 opacity-55" : "bg-white border-stone-200"} space-y-1.5">
              <label class="flex items-start gap-2.5 cursor-pointer w-full">
                <input type="checkbox" ${it.checked ? "checked" : ""} onchange="toggleCheckItem('${it.id}')" class="w-4 h-4 mt-0.5 accent-orange-500 rounded shrink-0">
                <span class="text-sm font-extrabold leading-snug break-words flex-1 ${it.checked ? "line-through text-stone-400" : "text-stone-900"}">${escH(it.name)}</span>
              </label>
              <div class="flex flex-wrap items-center justify-between gap-1.5 pl-6">
                <div class="flex items-center flex-wrap gap-1.5">
                  <span class="inline-flex items-center bg-orange-50 border ${it.manualEdited ? "border-orange-500 ring-1 ring-orange-300" : "border-orange-200"} rounded-lg px-1.5 py-0.5">
                    <input type="number" step="0.1" min="0.1" value="${it.qty}" onchange="updateShoppingItemQty('${it.id}', this.value)" class="w-12 bg-transparent text-orange-700 font-black text-xs text-center outline-none">
                    <span class="text-[10px] font-bold text-orange-700">${escH(it.unit)}</span>
                    ${it.manualEdited ? `<button type="button" onclick="resetManualQtyOverride('${it.id}')" title="Rétablir calcul auto" class="text-[9px] text-stone-400 hover:text-red-500 ml-0.5">↺</button>` : ""}
                  </span>
                  <button type="button" onclick="openPriceModal('${escA(it.normKey)}', '${escA(it.name)}')" title="Saisir/modifier le prix" class="px-2 py-0.5 rounded-lg border ${customPrice !== undefined ? "bg-emerald-50 border-emerald-300 text-emerald-700" : "bg-stone-50 border-stone-200 text-stone-500 hover:bg-emerald-50"} text-[11px] font-black">${priceBtnLabel}</button>
                  ${it.variant ? `<button type="button" onclick="editItemVariant('${it.id}')" class="px-1.5 py-0.5 rounded-lg bg-cyan-50 border border-cyan-200 text-[10px] font-bold text-cyan-700">📦 ${escH(it.variant)}</button>` : ""}
                </div>
                <div class="flex items-center gap-1">
                  <select onchange="changeItemAisle('${it.id}', this.value)" title="Rayons ${escH(store)} dans votre ordre" class="text-[10px] bg-stone-50 border border-stone-200 rounded px-1 py-0.5 max-w-[130px]">
                    ${aisleOpts}
                  </select>
                  <button onclick="switchItemStore('${it.id}')" title="Changer d'enseigne" class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-stone-100 hover:bg-orange-100 text-stone-600">⇄</button>
                  <button onclick="deleteShoppingItem('${it.id}')" class="text-stone-300 hover:text-red-500 px-1 text-xs">✕</button>
                </div>
              </div>
              ${it.sources && it.sources.length ? `<div class="text-[10px] text-stone-400 pl-6 break-words">${escH(it.sources.join(" • "))}</div>` : ""}
            </div>`;
          }).join("")}
        </div>`).join("");

    return `
      <section class="bg-white rounded-2xl border-2 ${st.border} shadow-xs overflow-hidden">
        <div onclick="toggleStoreOpen('${escA(store)}')" class="${st.head} px-4 py-3 flex items-center justify-between cursor-pointer select-none">
          <div class="flex items-center gap-2 min-w-0">
            <span class="${st.badge} font-black px-2 py-0.5 rounded text-xs uppercase">${escH(store)}</span>
            <h3 class="font-extrabold text-base truncate">Liste ${escH(store)}</h3>
            <span class="text-sm opacity-70 shrink-0">${storeIsOpen(store) ? "▴" : "▾"}</span>
          </div>
          <span class="text-xs font-black bg-white/80 text-stone-800 px-2.5 py-0.5 rounded-full shrink-0">${badgeTxt}</span>
        </div>
        ${storeIsOpen(store) ? `<div class="p-3 sm:p-4 space-y-4">${body}</div>` : ""}
      </section>`;
  }).join("");

  renderListTotals();
  renderStockMini();
  updateBadges();
}

function renderListTotals() {
  const el = document.getElementById("list-totals");
  if (!el) return;
  const byStore = {};
  let total = 0, unknown = 0;
  shoppingList.forEach(it => {
    const p = priceOf(it);
    if (p === null) unknown++;
    else { total += p; byStore[it.store] = (byStore[it.store] || 0) + p; }
  });
  el.innerHTML = `<div class="flex flex-wrap items-center gap-2 text-xs font-bold">
    ${stores.map(s => `<span class="bg-stone-100 border border-stone-200 px-2.5 py-1 rounded-lg">${storeStyle(s).emoji} ${escH(s)} : ${(byStore[s] || 0).toFixed(2)} €</span>`).join("")}
    <span class="bg-emerald-100 border border-emerald-300 text-emerald-900 px-2.5 py-1 rounded-lg">🧾 Total : ${total.toFixed(2)} €</span>
    ${unknown ? `<span class="text-[11px] text-stone-400 font-semibold">${unknown} sans prix</span>` : ""}
  </div>`;
}

function shareWhatsApp() {
  if (!shoppingList.length) { notify("Liste vide."); return; }
  let txt = "🛒 *Liste de courses*\n";
  stores.forEach(store => {
    const items = shoppingList.filter(i => i.store === store && !i.checked);
    if (!items.length) return;
    txt += `\n*${store}*\n`;
    const order = aislesConfig[store] || [];
    const grouped = {};
    items.forEach(i => { const a = order.includes(i.aisle) ? i.aisle : "Autres"; (grouped[a] = grouped[a] || []).push(i); });
    [...order, ...(order.includes("Autres") ? [] : ["Autres"])].filter(a => grouped[a]).forEach(a => {
      txt += `▸ ${a}\n`;
      grouped[a].forEach(i => { txt += `  • ${i.name} — ${i.qty} ${i.unit}\n`; });
    });
  });
  window.open("https://wa.me/?text=" + encodeURIComponent(txt), "_blank");
}

// ==================== SÉLECTEURS MAGASIN / RAYONS ====================
function populateStoreSelects() {
  ["quick-item-store", "rec-store"].forEach(id => {
    const sel = document.getElementById(id);
    if (!sel) return;
    const prev = sel.value;
    sel.innerHTML = stores.map(s => `<option value="${escH(s)}">${storeStyle(s).emoji} ${escH(s)}</option>`).join("");
    if (prev && stores.includes(prev)) sel.value = prev;
  });

  const qStore = document.getElementById("quick-item-store");
  if (qStore) qStore.onchange = () => populateQuickAisles();
  const qName = document.getElementById("quick-item-name");
  if (qName) {
    qName.oninput = () => {
      const val = qName.value.trim();
      if (!val) return;
      const saved = lookupProductPref(val);
      if (saved && qStore) {
        qStore.value = saved.store;
        populateQuickAisles(saved.aisle);
      }
    };
  }
  populateQuickAisles();
  populateRecAisles();
}

function populateQuickAisles(selectedAisle = null) {
  const store = document.getElementById("quick-item-store")?.value || stores[0];
  const sel = document.getElementById("quick-item-aisle");
  if (!sel) return;
  const list = aislesConfig[store] || ["Autres"];
  sel.innerHTML = list.map((a, idx) => `<option value="${escH(a)}" ${a === selectedAisle ? "selected" : ""}>${idx + 1}. ${escH(a)}</option>`).join("");
}

function populateRecAisles(selectedAisle = null) {
  const store = document.getElementById("rec-store")?.value || stores[0];
  const sel = document.getElementById("rec-aisle");
  if (!sel) return;
  const list = aislesConfig[store] || ["Autres"];
  sel.innerHTML = list.map((a, idx) => `<option value="${escH(a)}" ${a === selectedAisle ? "selected" : ""}>${idx + 1}. ${escH(a)}</option>`).join("");
}

function autoSelectRecAisle() {
  const name = (document.getElementById("rec-name")?.value || "").trim();
  if (!name) return;
  const pref = guessStoreAndAisle(name);
  const storeEl = document.getElementById("rec-store");
  if (storeEl && stores.includes(pref.store)) storeEl.value = pref.store;
  populateRecAisles(pref.aisle);
}

// ==================== RÉCURRENTS, HISTORIQUE & BUDGET ====================
function createRecurringGroup() {
  const inp = document.getElementById("new-rec-group-name");
  const name = (inp?.value || "").trim();
  if (!name) return;
  recurringGroups.push({ id: Date.now(), name, items: [] });
  inp.value = "";
  saveRecurring(); renderRecurringAndHistory();
}

function deleteRecurringGroup(gid) {
  if (!confirm("Supprimer cette liste récurrente ?")) return;
  recurringGroups = recurringGroups.filter(g => g.id !== gid);
  saveRecurring(); renderRecurringAndHistory();
}

function addRecurringItem() {
  const gid = parseFloat(document.getElementById("rec-target-group")?.value);
  const grp = recurringGroups.find(g => g.id === gid) || recurringGroups[0];
  if (!grp) { notify("Créez d'abord une liste récurrente."); return; }
  const name = (document.getElementById("rec-name")?.value || "").trim();
  if (!name) return;
  const qty = parseFloat(document.getElementById("rec-qty")?.value) || 1;
  const unit = document.getElementById("rec-unit")?.value || "pièce(s)";
  const store = document.getElementById("rec-store")?.value || stores[0];
  const aisle = document.getElementById("rec-aisle")?.value || (aislesConfig[store] || ["Autres"])[0];
  rememberProductPref(name, store, aisle);
  grp.items.push({ id: Date.now() + Math.random(), name, qty, unit, store, aisle, auto: false });
  document.getElementById("rec-name").value = "";
  saveRecurring(); renderRecurringAndHistory();
}

function updateRecurringItemLocation(gid, itemId, newStore, newAisle) {
  const it = recurringGroups.find(g => g.id === gid)?.items.find(x => String(x.id) === String(itemId));
  if (!it) return;
  it.store = newStore;
  it.aisle = (aislesConfig[newStore] || []).includes(newAisle) ? newAisle : (aislesConfig[newStore] || ["Autres"])[0];
  rememberProductPref(it.name, it.store, it.aisle);
  saveRecurring(); renderRecurringAndHistory();
}

function toggleRecurringAuto(gid, itemId) {
  const it = recurringGroups.find(g => g.id === gid)?.items.find(x => String(x.id) === String(itemId));
  if (it) it.auto = !it.auto;
  saveRecurring(); renderRecurringAndHistory();
}

function injectSingleRecurring(gid, itemId) {
  const grp = recurringGroups.find(g => g.id === gid);
  const r = grp?.items.find(x => String(x.id) === String(itemId));
  if (!r) return;
  const agg = {};
  shoppingList.forEach(it => mergeOrAddShoppingItem(agg, it.name, it.qty, it.unit, (it.sources || [])[0] || "", { store: it.store, aisle: it.aisle }));
  mergeOrAddShoppingItem(agg, r.name, r.qty, r.unit, `Récurrent (${grp.name})`, { store: r.store, aisle: r.aisle });
  shoppingList = finalizeQuantities(Object.values(agg));
  saveShoppingList(); switchTab("shopping");
}

function injectRecurringGroup(gid) {
  const grp = recurringGroups.find(g => g.id === gid);
  if (!grp || !grp.items.length) return;
  const agg = {};
  shoppingList.forEach(it => mergeOrAddShoppingItem(agg, it.name, it.qty, it.unit, (it.sources || [])[0] || "", { store: it.store, aisle: it.aisle }));
  grp.items.forEach(r => mergeOrAddShoppingItem(agg, r.name, r.qty, r.unit, `Récurrent (${grp.name})`, { store: r.store, aisle: r.aisle }));
  shoppingList = finalizeQuantities(Object.values(agg));
  saveShoppingList(); switchTab("shopping");
}

function injectAllRecurring() {
  const agg = {};
  shoppingList.forEach(it => mergeOrAddShoppingItem(agg, it.name, it.qty, it.unit, (it.sources || [])[0] || "", { store: it.store, aisle: it.aisle }));
  recurringGroups.forEach(grp => (grp.items || []).forEach(r => mergeOrAddShoppingItem(agg, r.name, r.qty, r.unit, `Récurrent (${grp.name})`, { store: r.store, aisle: r.aisle })));
  shoppingList = finalizeQuantities(Object.values(agg));
  saveShoppingList(); switchTab("shopping");
}

function deleteRecurring(gid, itemId) {
  const grp = recurringGroups.find(g => g.id === gid);
  if (grp) grp.items = grp.items.filter(x => String(x.id) !== String(itemId));
  saveRecurring(); renderRecurringAndHistory();
}

function saveCurrentListToHistory() {
  if (!shoppingList.length) return;
  const totalCost = shoppingList.reduce((sum, it) => sum + (priceOf(it) || 0), 0);
  const label = `Courses du ${new Date().toLocaleDateString("fr-FR")} à ${new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })} (${shoppingList.length} art.)`;
  shoppingHistory.unshift({ id: Date.now(), label, items: JSON.parse(JSON.stringify(shoppingList)), totalCost: Math.round(totalCost * 100) / 100 });
  shoppingHistory = shoppingHistory.slice(0, 15);
  const learned = learnPrefsFromShoppingData(true, true);
  saveHistory(); renderRecurringAndHistory();
  notify(learned.added || learned.updated
    ? `🔖 Liste mémorisée + 🧠 ${learned.added} nouveau(x) produit(s) appris (${learned.updated} affiné(s)).`
    : "🔖 Liste mémorisée dans l'historique.");
}

function restoreHistoryList(id) {
  const h = shoppingHistory.find(x => x.id === id);
  if (!h) return;
  shoppingList = JSON.parse(JSON.stringify(h.items));
  saveShoppingList(); switchTab("shopping");
}

function deleteHistoryList(id) {
  shoppingHistory = shoppingHistory.filter(x => x.id !== id);
  saveHistory(); renderRecurringAndHistory();
}

function clearAllHistory() {
  if (!shoppingHistory.length || !confirm("Effacer tout l'historique ?")) return;
  shoppingHistory = [];
  saveHistory(); renderRecurringAndHistory();
}

function renderBudgetHistory() {
  const el = document.getElementById("budget-history");
  const sc = document.getElementById("snapshot-count");
  if (sc) sc.textContent = snapshotCount();
  if (!el) return;
  const withTotals = shoppingHistory.filter(h => typeof h.totalCost === "number").slice(0, 10).reverse();
  if (!withTotals.length) {
    el.innerHTML = '<p class="text-[11px] text-stone-400 italic">Mémorisez vos listes pour suivre l\'évolution du budget.</p>';
    return;
  }
  const max = Math.max(...withTotals.map(h => h.totalCost), 1);
  el.innerHTML = `
    <span class="text-[11px] font-black uppercase text-stone-500 block mb-2">📊 Évolution du budget</span>
    <div class="flex items-end gap-2 h-24">
      ${withTotals.map(h => `
        <div class="flex-1 flex flex-col items-center justify-end h-full gap-1" title="${escH(h.label)}">
          <span class="text-[9px] font-bold text-stone-600">${h.totalCost.toFixed(0)} €</span>
          <div class="w-full bg-gradient-to-t from-orange-500 to-orange-300 rounded-t" style="height:${Math.max(6, Math.round(h.totalCost / max * 70))}px"></div>
          <span class="text-[8px] text-stone-400 font-bold">${(h.label.match(/du ([0-9/]+)/) || ["", ""])[1]}</span>
        </div>`).join("")}
    </div>`;
}

function renderRecurringAndHistory() {
  const selGroup = document.getElementById("rec-target-group");
  if (selGroup) {
    const prev = selGroup.value;
    selGroup.innerHTML = recurringGroups.map(g => `<option value="${g.id}">${escH(g.name)}</option>`).join("");
    if (prev && recurringGroups.some(g => String(g.id) === String(prev))) selGroup.value = prev;
  }

  const container = document.getElementById("recurring-groups-container");
  if (container) {
    container.innerHTML = recurringGroups.length ? recurringGroups.map(grp => `
      <div class="rounded-2xl border border-stone-200 bg-stone-50/70 p-3.5 space-y-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-2">
          <span class="font-extrabold text-sm">📁 ${escH(grp.name)} <span class="text-[10px] font-bold bg-white px-2 py-0.5 rounded-full border border-stone-200 text-stone-500 ml-1">${(grp.items || []).length}</span></span>
          <div class="flex gap-1.5">
            <button onclick="injectRecurringGroup(${grp.id})" class="px-3 py-1 rounded-xl text-xs font-bold bg-emerald-600 text-white hover:bg-emerald-700">+ Injecter</button>
            <button onclick="deleteRecurringGroup(${grp.id})" class="px-2 py-1 rounded-xl text-xs font-bold bg-red-50 text-red-600 border border-red-200"><i class="fas fa-trash-alt"></i></button>
          </div>
        </div>
        <div class="space-y-1.5">
          ${(grp.items || []).map(r => `
            <div class="flex flex-wrap items-center justify-between gap-2 p-2 rounded-xl border border-stone-200 bg-white">
              <div class="min-w-0 flex-1">
                <div class="text-xs font-extrabold">${escH(r.name)} <span class="text-orange-600">(${r.qty} ${escH(r.unit)})</span></div>
                <div class="flex flex-wrap gap-1 mt-1">
                  <select onchange="updateRecurringItemLocation(${grp.id}, '${r.id}', this.value, '${escA(r.aisle)}')" class="text-[10px] font-bold bg-stone-50 border border-stone-200 rounded px-1 py-0.5">
                    ${stores.map(s => `<option value="${escH(s)}" ${s === r.store ? "selected" : ""}>${escH(s)}</option>`).join("")}
                  </select>
                  <select onchange="updateRecurringItemLocation(${grp.id}, '${r.id}', '${escA(r.store)}', this.value)" class="text-[10px] bg-stone-50 border border-stone-200 rounded px-1 py-0.5 max-w-[165px]">
                    ${(aislesConfig[r.store] || []).map((a, idx) => `<option value="${escH(a)}" ${a === r.aisle ? "selected" : ""}>${idx + 1}. ${escH(a)}</option>`).join("")}
                  </select>
                </div>
              </div>
              <div class="flex items-center gap-1">
                <button onclick="toggleRecurringAuto(${grp.id}, '${r.id}')" class="px-2 py-1 rounded-lg text-[10px] font-bold ${r.auto ? "bg-emerald-100 text-emerald-800" : "bg-stone-200 text-stone-600"}">${r.auto ? "Auto" : "Manuel"}</button>
                <button onclick="injectSingleRecurring(${grp.id}, '${r.id}')" class="px-2 py-1 rounded-lg text-[10px] font-bold bg-orange-500 text-white">+1</button>
                <button onclick="deleteRecurring(${grp.id}, '${r.id}')" class="text-stone-400 hover:text-red-500 px-1 text-xs">✕</button>
              </div>
            </div>`).join("")}
        </div>
      </div>`).join("") : '<p class="text-xs text-stone-400 italic">Aucune liste récurrente pour le moment.</p>';
  }

  const hList = document.getElementById("history-list");
  if (hList) {
    hList.innerHTML = shoppingHistory.length ? shoppingHistory.map(h => `
      <div class="flex items-center justify-between gap-2 p-3 rounded-xl border border-stone-200 bg-stone-50">
        <div class="text-xs font-bold truncate">${escH(h.label)}</div>
        <div class="flex gap-1.5 shrink-0">
          <button onclick="restoreHistoryList(${h.id})" class="px-2.5 py-1 bg-stone-800 text-white rounded-lg text-xs font-bold">Charger</button>
          <button onclick="deleteHistoryList(${h.id})" class="px-2 py-1 bg-red-50 text-red-600 border border-red-200 rounded-lg text-xs font-bold"><i class="fas fa-trash-alt"></i></button>
        </div>
      </div>`).join("") : '<p class="text-xs text-stone-400 italic">Aucune liste mémorisée.</p>';
  }
  renderBudgetHistory();
}

// ==================== ENSEIGNES, RAYONS & AFFECTATIONS ====================
function addStore() {
  const inp = document.getElementById("new-store-name");
  const name = (inp?.value || "").trim();
  if (!name || stores.some(s => s.toLowerCase() === name.toLowerCase())) return;
  stores.push(name);
  aislesConfig[name] = [...DEFAULT_AISLES_LIDL];
  inp.value = "";
  saveStores(); saveAislesConfig();
  populateStoreSelects(); renderAislesSettings(); renderShoppingList(); renderRecurringAndHistory();
}

function removeStore(name) {
  if (stores.length <= 1 || !confirm(`Supprimer l'enseigne « ${name} » ?`)) return;
  const fallback = stores.find(s => s !== name);
  shoppingList.forEach(it => { if (it.store === name) it.store = fallback; });
  stores = stores.filter(s => s !== name);
  delete aislesConfig[name];
  saveShoppingList(); saveStores(); saveAislesConfig();
  populateStoreSelects(); renderAislesSettings(); renderShoppingList(); renderRecurringAndHistory();
}

function renderAislesSettings() {
  const container = document.getElementById("stores-settings");
  if (!container) return;
  container.innerHTML = stores.map(store => {
    const st = storeStyle(store);
    const aisles = aislesConfig[store] || [];
    return `
      <div class="bg-white p-4 rounded-2xl border border-stone-200 shadow-xs space-y-2.5">
        <div class="flex items-center justify-between">
          <h3 class="text-sm font-extrabold flex items-center"><span class="w-3 h-3 rounded-full ${st.dot} mr-2"></span>${escH(store)}</h3>
          <button onclick="removeStore('${escA(store)}')" class="text-[11px] font-bold text-red-500 hover:underline">Supprimer</button>
        </div>
        <div class="flex gap-1.5">
          <input type="text" id="new-aisle-${escH(store.toLowerCase())}" placeholder="Nouveau rayon..." class="flex-1 px-2.5 py-1.5 border border-stone-200 rounded-lg text-xs">
          <button onclick="addAisle('${escA(store)}')" class="bg-stone-800 text-white px-3 py-1.5 rounded-lg text-xs font-bold">+</button>
        </div>
        <div class="space-y-1">
          ${aisles.map((a, idx) => `
            <div class="flex items-center justify-between bg-stone-50 px-2.5 py-1 rounded-lg border border-stone-200 text-xs">
              <span class="font-bold truncate">${idx + 1}. ${escH(a)}</span>
              <div class="flex gap-1 shrink-0">
                <button onclick="moveAisle('${escA(store)}', ${idx}, -1)" class="px-1 bg-white border border-stone-200 rounded">↑</button>
                <button onclick="moveAisle('${escA(store)}', ${idx}, 1)" class="px-1 bg-white border border-stone-200 rounded">↓</button>
                <button onclick="deleteAisle('${escA(store)}', ${idx})" class="px-1 bg-red-50 text-red-600 rounded">✕</button>
              </div>
            </div>`).join("")}
        </div>
      </div>`;
  }).join("");
}

function addAisle(store) {
  const inp = document.getElementById(`new-aisle-${store.toLowerCase()}`);
  const name = (inp?.value || "").trim();
  if (!name || aislesConfig[store].includes(name)) return;
  aislesConfig[store].push(name);
  inp.value = "";
  saveAislesConfig(); renderAislesSettings(); populateQuickAisles(); populateRecAisles(); renderShoppingList();
}

function deleteAisle(store, idx) {
  if (aislesConfig[store].length <= 1) return;
  aislesConfig[store].splice(idx, 1);
  saveAislesConfig(); renderAislesSettings(); populateQuickAisles(); populateRecAisles(); renderShoppingList();
}

function moveAisle(store, idx, dir) {
  const arr = aislesConfig[store];
  const t = idx + dir;
  if (t < 0 || t >= arr.length) return;
  [arr[idx], arr[t]] = [arr[t], arr[idx]];
  saveAislesConfig(); renderAislesSettings(); populateQuickAisles(); populateRecAisles(); renderShoppingList();
}

function togglePrefsPanel() {
  const p = document.getElementById("prefs-panel");
  if (!p) return;
  const open = p.classList.contains("hidden");
  p.classList.toggle("hidden");
  document.getElementById("prefs-toggle-btn").textContent = open ? "Fermer" : "Ouvrir";
  if (open) renderPrefsPanel();
}

function openPrefsFromCourses() {
  switchTab("settings");
  setTimeout(() => {
    const p = document.getElementById("prefs-panel");
    if (p && p.classList.contains("hidden")) togglePrefsPanel();
  }, 50);
}

function setPrefsSearch(val) {
  prefsSearch = String(val || "");
  renderPrefsRowsOnly();
}

function setPrefsStoreFilter(storeVal) {
  prefsStoreFilter = storeVal;
  renderPrefsPanel();
}

function buildPrefsRowsHtml() {
  let keys = Object.keys(productPrefs);
  if (prefsStoreFilter !== "all") {
    keys = keys.filter(k => productPrefs[k]?.store === prefsStoreFilter);
  }
  if (prefsSearch.trim()) {
    keys = keys.filter(k => matchesSearchQuery(prefsSearch, k, productPrefs[k]?.store, productPrefs[k]?.aisle));
  }
  if (!keys.length) {
    return '<div class="text-xs text-stone-400 italic py-3 text-center">Aucune affectation pour ce filtre.</div>';
  }
  return keys.sort((a, b) => a.localeCompare(b, "fr")).map(k => {
    const pref = productPrefs[k] || {};
    const cnt = parseInt(pref.count, 10) || 1;
    return `
      <div class="flex flex-wrap items-center gap-1.5 bg-stone-50 border border-stone-200 rounded-xl px-2 py-1.5">
        <div class="flex-1 min-w-[110px] flex items-center gap-1 min-w-0">
          <span class="text-[11px] font-bold truncate" title="${escH(k)}">${escH(k)}</span>
          ${cnt > 1 ? `<span class="text-[9px] font-black px-1.5 py-0.2 rounded-full bg-orange-100 text-orange-800 shrink-0" title="Nombre d'utilisations">×${cnt}</span>` : ""}
        </div>
        <select onchange="updatePrefEntry('${escA(k)}','store',this.value)" class="px-1.5 py-1 border border-stone-200 rounded-lg text-[11px] font-bold bg-white max-w-[105px]">
          ${stores.map(s => `<option value="${escH(s)}" ${s === pref.store ? "selected" : ""}>${escH(s)}</option>`).join("")}
        </select>
        <select onchange="updatePrefEntry('${escA(k)}','aisle',this.value)" class="px-1.5 py-1 border border-stone-200 rounded-lg text-[11px] bg-white max-w-[140px]">
          ${(aislesConfig[pref.store] || []).map((a, idx) => `<option value="${escH(a)}" ${a === pref.aisle ? "selected" : ""}>${idx + 1}. ${escH(a)}</option>`).join("")}
        </select>
        <button onclick="deletePrefEntry('${escA(k)}')" class="px-1.5 py-1 bg-red-50 text-red-600 border border-red-200 rounded-lg text-[11px] font-bold">✕</button>
      </div>`;
  }).join("");
}

function renderPrefsRowsOnly() {
  const rowsEl = document.getElementById("prefs-panel-rows");
  if (rowsEl) rowsEl.innerHTML = buildPrefsRowsHtml();
}

function renderPrefsPanel() {
  const p = document.getElementById("prefs-panel");
  if (!p) return;
  const totalKeys = Object.keys(productPrefs).length;
  const storePills = [`<button type="button" onclick="setPrefsStoreFilter('all')" class="px-2 py-0.5 rounded-lg text-[10px] font-bold border ${prefsStoreFilter === "all" ? "bg-stone-800 text-white border-stone-800" : "bg-white text-stone-600 border-stone-200"}">Tous (${totalKeys})</button>`]
    .concat(stores.map(s => {
      const n = Object.values(productPrefs).filter(pr => pr?.store === s).length;
      return `<button type="button" onclick="setPrefsStoreFilter('${escA(s)}')" class="px-2 py-0.5 rounded-lg text-[10px] font-bold border ${prefsStoreFilter === s ? "bg-stone-800 text-white border-stone-800" : "bg-white text-stone-600 border-stone-200"}">${escH(s)} (${n})</button>`;
    })).join("");

  p.innerHTML = `
    <div class="space-y-2 pb-2 border-b border-stone-100 sticky top-0 bg-white z-10 pt-0.5">
      <div class="flex flex-wrap gap-1.5">
        <button type="button" onclick="learnPrefsFromShoppingData(true, false)" class="px-2.5 py-1.5 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-800 text-[11px] font-bold hover:bg-indigo-100">🧠 Apprendre (liste &amp; histo.)</button>
        <button type="button" onclick="reapplyPrefsToCurrentList()" class="px-2.5 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold hover:bg-emerald-100">⚡ Réappliquer à la liste</button>
        ${totalKeys ? `<button type="button" onclick="resetAllProductPrefs()" class="px-2.5 py-1.5 rounded-xl bg-red-50 border border-red-200 text-red-600 text-[11px] font-bold hover:bg-red-100">🗑 Vider</button>` : ""}
      </div>
      <div class="flex flex-wrap items-center gap-1.5">
        <input type="text" value="${escH(prefsSearch)}" oninput="setPrefsSearch(this.value)" placeholder="🔍 Filtrer un produit..." class="flex-1 min-w-[130px] px-2.5 py-1 border border-stone-200 rounded-lg text-xs outline-none focus:border-orange-500">
        <div class="flex flex-wrap gap-1">${storePills}</div>
      </div>
    </div>
    <div id="prefs-panel-rows" class="space-y-1.5">${buildPrefsRowsHtml()}</div>`;
}

function updatePrefEntry(key, field, value) {
  if (!productPrefs[key]) return;
  if (field === "store") {
    productPrefs[key].store = value;
    if (!(aislesConfig[value] || []).includes(productPrefs[key].aisle)) {
      productPrefs[key].aisle = (aislesConfig[value] || ["Autres"])[0];
    }
  } else {
    productPrefs[key].aisle = value;
  }
  productPrefs[key].manual = true;
  productPrefs[key].updatedAt = new Date().toISOString();
  saveProductPrefs();
  renderPrefsPanel();
}

function deletePrefEntry(key) {
  delete productPrefs[key];
  saveProductPrefs();
  renderPrefsPanel();
}

function resetAllProductPrefs() {
  if (!Object.keys(productPrefs).length) return;
  if (!confirm("Effacer toute la mémoire d'affectation magasin / rayon ?")) return;
  productPrefs = {};
  saveProductPrefs();
  renderPrefsPanel();
  notify("🧹 Mémoire d'affectations effacée.");
}
