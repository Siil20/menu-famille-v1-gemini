// Menu Famille V1.1-final-2026-12-30 — js/shopping.js
let hideCheckedItems = false;
let storeModeActive = false;
let pendingReview = null;
let pendingDishRemoval = null;
let pendingQuickItem = null;
let activePriceNormKey = null;
let openStores = safeJsonParse("g1_openStores", {});
let prefsSearch = "";
let prefsStoreFilter = "all";
let shoppingSearch = "";
let _lastShoppingUndo = null;
let _shoppingUndoTimer = null;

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
    .map(w => (w.length > 3 ? w.replace(/[sx]$/, "") : w))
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
  const resolved = typeof resolveAliasKey === "function" ? resolveAliasKey(key) : { key, nom: null };
  const keysToTry = [key, key.endsWith("s") ? key.slice(0, -1) : (key + "s")];
  if (resolved.key && !keysToTry.includes(resolved.key)) {
    keysToTry.push(resolved.key);
    keysToTry.push(resolved.key.endsWith("s") ? resolved.key.slice(0, -1) : (resolved.key + "s"));
  }
  if (resolved.nom) {
    const nkNom = normalizeIngredientKey(resolved.nom);
    if (nkNom && !keysToTry.includes(nkNom)) keysToTry.push(nkNom);
  }
  for (let i = 0; i < keysToTry.length; i++) {
    const direct = validatePrefEntry(productPrefs[keysToTry[i]]);
    if (direct) return direct;
  }

  const sig = prefMatchSignature(name);
  const sigAlias = resolved.nom ? prefMatchSignature(resolved.nom) : "";
  if (!sig && !sigAlias) return null;
  let best = null;
  let bestScore = -1;
  Object.keys(productPrefs).forEach(k => {
    const ks = prefMatchSignature(k);
    if (ks !== sig && (!sigAlias || ks !== sigAlias)) return;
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

function bestAisleForStore(itemName, targetStore, prevAisle = "") {
  const list = aislesConfig[targetStore] || ["Autres"];
  if (prevAisle && list.includes(prevAisle)) return prevAisle;
  if (prevAisle) {
    const pLow = convNormName(prevAisle);
    const same = list.find(a => convNormName(a) === pLow);
    if (same) return same;
    const partial = list.find(a => {
      const al = convNormName(a);
      return al.length >= 4 && pLow.length >= 4 && (al.includes(pLow) || pLow.includes(al));
    });
    if (partial) return partial;
  }
  const guessed = guessStoreAndAisle(itemName);
  if (guessed && guessed.store === targetStore && list.includes(guessed.aisle)) return guessed.aisle;
  const fallback = list.find(a => convNormName(a) === "autres");
  return fallback || list[0] || "Autres";
}

function reapplyPrefsToCurrentList() {
  const planned = [];
  shoppingList.forEach(it => {
    if (it.checked) return;
    const pref = lookupProductPref(it.name);
    if (!pref) return;
    if (it.store !== pref.store || it.aisle !== pref.aisle) {
      planned.push({ it, toStore: pref.store, toAisle: pref.aisle });
    }
  });
  if (!planned.length) {
    notify("Tous les articles non cochés suivent déjà vos habitudes 👍");
    return;
  }
  const preview = planned.slice(0, 8).map(p => `• ${p.it.name} : ${p.it.store}/${p.it.aisle} → ${p.toStore}/${p.toAisle}`).join("\n");
  const more = planned.length > 8 ? `\n… et ${planned.length - 8} autre(s).` : "";
  if (!confirm(`Déplacer ${planned.length} article(s) non coché(s) selon vos habitudes mémorisées ?\n(Aucun doublon ne sera fusionné sans votre accord.)\n\n${preview}${more}`)) return;

  planned.forEach(({ it, toStore, toAisle }) => {
    it.store = toStore;
    it.aisle = toAisle;
    delete it.harmAck;
  });
  const info = reconcileAfterBulkStoreChange("Réapplication des habitudes");
  renderShoppingList();
  notify(info && info.issues > 0
    ? `⚡ ${planned.length} article(s) déplacé(s) — ${info.issues} point(s) à confirmer dans Harmoniser.`
    : `⚡ ${planned.length} article(s) reclassé(s) selon vos habitudes mémorisées.`);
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

function storeKeyNorm(store) {
  return String(store || stores[0] || "Lidl").toLowerCase().trim();
}

function variantKeyNorm(variant) {
  return String(variant || "").toLowerCase().trim();
}

function manualOverrideKey(normKey, unit, store = "") {
  const sk = storeKeyNorm(store);
  return store ? `${normKey}__${unit}__${sk}` : `${normKey}__${unit}`;
}

function lookupManualOverride(normKey, unit, store = "", isSplitAcrossStores = false) {
  const sk = manualOverrideKey(normKey, unit, store);
  if (manualQtyOverrides[sk] !== undefined) return { key: sk, val: manualQtyOverrides[sk] };
  if (!isSplitAcrossStores) {
    const legacy = `${normKey}__${unit}`;
    if (manualQtyOverrides[legacy] !== undefined) return { key: legacy, val: manualQtyOverrides[legacy] };
  }
  return null;
}

function normalizeShoppingUnit(unit) {
  const u = String(unit || "pièce(s)").trim();
  const low = u.toLowerCase();
  if (low === "kg" || /^kilogrammes?$/.test(low)) return { mult: 1000, unit: "g" };
  if (low === "g" || /^grammes?$/.test(low)) return { mult: 1, unit: "g" };
  if (low === "mg") return { mult: 0.001, unit: "g" };
  if (low === "l" || /^litres?$/.test(low)) return { mult: 1000, unit: "ml" };
  if (low === "dl") return { mult: 100, unit: "ml" };
  if (low === "cl") return { mult: 10, unit: "ml" };
  if (low === "ml") return { mult: 1, unit: "ml" };
  if (/^c\.?\s*[àa]\s*c/i.test(u) || /^cac$/i.test(u) || /caf[ée]|th[ée]/i.test(u)) return { mult: 1, unit: "c. à c." };
  if (/^c\.?\s*[àa]\s*s/i.test(u) || /^cas$/i.test(u) || /soupe/i.test(u)) return { mult: 1, unit: "c. à s." };
  if (/^(bo[îi]tes?|conserves?)(?:\(s\))?$/i.test(u)) return { mult: 1, unit: "boîte(s)" };
  if (/^pi[èe]ces?(?:\(s\))?$/i.test(u)) return { mult: 1, unit: "pièce(s)" };
  if (/^tranches?(?:\(s\))?$/i.test(u)) return { mult: 1, unit: "tranche(s)" };
  if (/^gousses?(?:\(s\))?$/i.test(u)) return { mult: 1, unit: "gousse(s)" };
  if (/^sachets?(?:\(s\))?$/i.test(u)) return { mult: 1, unit: "sachet(s)" };
  if (/^paquets?(?:\(s\))?$/i.test(u)) return { mult: 1, unit: "paquet(s)" };
  if (/^packs?(?:\(s\))?$/i.test(u)) return { mult: 1, unit: "pack(s)" };
  if (/^pots?(?:\(s\))?$/i.test(u)) return { mult: 1, unit: "pot(s)" };
  if (/^cubes?(?:\(s\))?$/i.test(u)) return { mult: 1, unit: "cube(s)" };
  if (/^flacons?(?:\(s\))?$/i.test(u)) return { mult: 1, unit: "flacon(s)" };
  if (/^briques?(?:\(s\))?$/i.test(u)) return { mult: 1, unit: "brique(s)" };
  if (/^bouteilles?(?:\(s\))?$/i.test(u)) return { mult: 1, unit: "bouteille(s)" };
  if (/^barquettes?(?:\(s\))?$/i.test(u)) return { mult: 1, unit: "barquette(s)" };
  if (/^rouleaux?(?:\(x\)|\(s\))?$/i.test(u)) return { mult: 1, unit: "rouleau(x)" };
  if (/^bocaux$|^bocal$/i.test(u)) return { mult: 1, unit: "bocal" };
  return { mult: 1, unit: u };
}

function resolveAliasKey(rawNameOrKey) {
  const nk = normalizeIngredientKey(rawNameOrKey);
  const al = typeof aliasLookup === "function" ? aliasLookup(nk) : null;
  return { rawKey: nk, key: al ? al.key : nk, nom: al ? al.nom : null };
}

function mergeOrAddShoppingItem(targetMap, name, qty, unit, sourceLabel = "", explicitPref = null, contribMeta = null) {
  const resolved = resolveAliasKey(name);
  const effName = resolved.nom || name;
  const effKey = resolved.key;
  const conv = normalizeShoppingUnit(unit);
  const normQty = (parseFloat(qty) || 1) * conv.mult;
  const normUnit = conv.unit;

  const hasExplicit = explicitPref && explicitPref.store && explicitPref.aisle;
  let pref;
  let prefSource = "auto";
  if (hasExplicit) {
    pref = { store: explicitPref.store, aisle: explicitPref.aisle };
    prefSource = explicitPref.prefSource || "explicit";
  } else {
    const saved = lookupProductPref(effName) || lookupProductPref(name);
    if (saved) { pref = saved; prefSource = "pref"; }
    else { pref = guessStoreAndAisle(effName); prefSource = "auto"; }
  }

  const varNorm = variantKeyNorm(explicitPref?.variant || contribMeta?.variant || "");
  const chkBit = explicitPref?.checked ? "1" : "0";
  const stNorm = storeKeyNorm(pref.store);

  const mapKey = `${effKey}__${normUnit}__${stNorm}__${varNorm}__${chkBit}`;

  const contrib = contribMeta
    ? { ...contribMeta, normQty, normUnit, srcLabel: sourceLabel || "" }
    : (sourceLabel ? { absDay: null, dayLabel: "", srcLabel: sourceLabel, normQty, normUnit, isExisting: false } : null);

  if (targetMap[mapKey]) {
    targetMap[mapKey].qty = Math.round((targetMap[mapKey].qty + normQty) * 1000) / 1000;
    if (hasExplicit) {
      targetMap[mapKey].store = explicitPref.store;
      targetMap[mapKey].aisle = explicitPref.aisle;
      if (explicitPref.prefSource) targetMap[mapKey]._prefSource = explicitPref.prefSource;
    }
    if (sourceLabel && !targetMap[mapKey].sources.includes(sourceLabel)) targetMap[mapKey].sources.push(sourceLabel);
    if (contrib) {
      targetMap[mapKey]._contribs = targetMap[mapKey]._contribs || [];
      targetMap[mapKey]._contribs.push(contrib);
    }
  } else {
    targetMap[mapKey] = {
      id: Date.now() + Math.random(),
      normKey: effKey,
      name: effName.charAt(0).toUpperCase() + effName.slice(1),
      qty: Math.round(normQty * 1000) / 1000,
      unit: normUnit,
      store: pref.store,
      aisle: pref.aisle,
      checked: !!explicitPref?.checked,
      variant: (explicitPref?.variant || contribMeta?.variant || "") || undefined,
      sources: sourceLabel ? [sourceLabel] : [],
      _prefSource: prefSource,
      _contribs: contrib ? [contrib] : []
    };
  }
  return mapKey;
}

// ==================== CONVERSIONS D'UNITÉS, ARRONDIS & CONDITIONNEMENTS (V1.1 UPGRADÉ) ====================
const CONTAINER_UNITS = new Set([
  "boîte(s)", "sachet(s)", "paquet(s)", "pack(s)", "pot(s)", "cube(s)",
  "flacon(s)", "bocal", "brique(s)", "bouteille(s)", "barquette(s)", "rouleau(x)"
]);

const ROUNDABLE_UNITS = new Set([...CONTAINER_UNITS, "pièce(s)", "tranche(s)"]);

function convNormName(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9%]+/g, " ")
    .trim();
}

// Règles ordonnées du plus spécifique au plus générique
const DEFAULT_UNIT_RULES = [
  { re: /concentre\s*(?:de\s*)?tomates?/, pieceWeightG: 140, densityGPerMl: 1.1, tbspG: 15, tspG: 5, ambiguousPiece: true },
  { re: /tomates?\s*(?:concassees?|pelees?)|concasse\s*(?:de\s*)?tomates?/, pieceWeightG: 400, densityGPerMl: 1.03, tbspG: 15, tspG: 5, ambiguousPiece: true },
  { re: /(?:puree|coulis|sauce)s?\s*(?:de\s*)?tomates?/, pieceWeightG: 500, densityGPerMl: 1.05, tbspG: 15, tspG: 5, ambiguousPiece: true },
  { re: /tomates?\s*cerises?/, pieceWeightG: 15, produce: true },
  { re: /\btomates?\b/, pieceWeightG: 120, produce: true },
  { re: /oignons?\s*rouges?|\boignons?\b/, pieceWeightG: 110, produce: true },
  { re: /echalotes?/, pieceWeightG: 30, produce: true },
  { re: /carottes?/, pieceWeightG: 100, produce: true },
  { re: /courgettes?/, pieceWeightG: 200, produce: true },
  { re: /\bpoivrons?\b/, pieceWeightG: 160, produce: true },
  { re: /poireaux?/, pieceWeightG: 180, produce: true },
  { re: /pommes?\s*de\s*terre|\bpdt\b/, pieceWeightG: 150, produce: true },
  { re: /concombres?/, pieceWeightG: 300, produce: true },
  { re: /aubergines?/, pieceWeightG: 250, produce: true },
  { re: /avocats?/, pieceWeightG: 160, produce: true },
  { re: /endives?/, pieceWeightG: 130, produce: true },
  { re: /brocolis?/, pieceWeightG: 400, produce: true },
  { re: /choux?\s*fleurs?/, pieceWeightG: 800, produce: true },
  { re: /champignons?/, pieceWeightG: 25, produce: true },
  { re: /citrons?\s*verts?/, pieceWeightG: 60, produce: true },
  { re: /\bcitrons?\b/, pieceWeightG: 110, produce: true },
  { re: /\boranges?\b/, pieceWeightG: 180, produce: true },
  { re: /\bpommes?\b/, pieceWeightG: 150, produce: true },
  { re: /\bpoires?\b/, pieceWeightG: 160, produce: true },
  { re: /\bbananes?\b/, pieceWeightG: 120, produce: true },
  { re: /salades?|laitues?|batavias?|romaines?/, pieceWeightG: 250, produce: true },
  { re: /fenouils?/, pieceWeightG: 250, produce: true },
  { re: /\boeufs?\b/, pieceWeightG: 55, produce: true },
  { re: /\bail\b/, pieceWeightG: 5, cloveWeightG: 5, produce: true, pieceLabel: "gousse" },
  { re: /stea?cks?\s*haches?/, pieceWeightG: 125 },
  { re: /blancs?\s*de\s*poulet|filets?\s*de\s*poulet|escalopes?/, pieceWeightG: 150 },
  { re: /cuisses?\s*de\s*poulet|hauts?\s*de\s*cuisses?/, pieceWeightG: 200 },
  { re: /paves?\s*de\s*saumon|filets?\s*de\s*saumon|\bsaumon\b/, pieceWeightG: 140 },
  { re: /cabillaud|colin|limande/, pieceWeightG: 140 },
  { re: /knac?kis?|kanckis?/, pieceWeightG: 35 },
  { re: /saucisses?/, pieceWeightG: 90 },
  { re: /jambon\s*cru|rosette|coppa|pastrami/, sliceWeightG: 20, pieceWeightG: 20 },
  { re: /jambon/, sliceWeightG: 40, pieceWeightG: 40 },
  { re: /bacon/, sliceWeightG: 20, pieceWeightG: 200, ambiguousPiece: true },
  { re: /pain\s*de\s*mie/, sliceWeightG: 30, pieceWeightG: 30 },
  { re: /cheddar/, sliceWeightG: 20, pieceWeightG: 200, ambiguousPiece: true },
  { re: /raclette/, sliceWeightG: 25, pieceWeightG: 400, ambiguousPiece: true },
  { re: /mozzarella|burrata/, pieceWeightG: 125, produce: true },
  { re: /buches?\s*(?:de\s*)?chevre|\bchevre\b/, pieceWeightG: 180, ambiguousPiece: true },
  { re: /camembert/, pieceWeightG: 250, produce: true },
  { re: /reblochon/, pieceWeightG: 450, produce: true },
  { re: /\bfeta\b/, pieceWeightG: 200, ambiguousPiece: true },
  { re: /pates?\s*(?:feuillete?e?s?|brisee?s?|a\s*pizza|sablee?s?)/, pieceWeightG: 230 },
  { re: /pates?\s*(?:a\s*tartiner|de\s*bouillon|a\s*pistache|de\s*pistache|de\s*curry|d\s*amande)/, tbspG: 15, tspG: 5, ambiguousPiece: true },
  { re: /chorizo/, pieceWeightG: 220, ambiguousPiece: true },
  { re: /cornichons?/, pieceWeightG: 10, produce: true },
  { re: /\bhuile\b/, pieceVolumeMl: 500, densityGPerMl: 0.92, tbspMl: 15, tspMl: 5, tbspG: 14, tspG: 4.5, ambiguousPiece: true },
  { re: /\bolives?\b/, pieceWeightG: 4, produce: true },
  { re: /lardons?/, pieceWeightG: 200, ambiguousPiece: true },
  { re: /\bbeurre\b/, pieceWeightG: 250, densityGPerMl: 0.95, tbspG: 15, tspG: 5, ambiguousPiece: true },
  { re: /fromage\s*rape|emmental|gruyere|comte|parmesan|pecorino/, pieceWeightG: 200, ambiguousPiece: true },
  { re: /lait\s*de\s*coco/, pieceVolumeMl: 400, densityGPerMl: 1.0, tbspMl: 15, tspMl: 5, ambiguousPiece: true },
  { re: /\blait\b/, pieceVolumeMl: 1000, densityGPerMl: 1.03, tbspMl: 15, tspMl: 5, tbspG: 15, tspG: 5, ambiguousPiece: true },
  { re: /\bcreme\b/, pieceVolumeMl: 200, densityGPerMl: 1.01, tbspMl: 15, tspMl: 5, tbspG: 15, tspG: 5, ambiguousPiece: true },
  { re: /\bvin\b|riesling/, pieceVolumeMl: 750, densityGPerMl: 0.99, tbspMl: 15, tspMl: 5, ambiguousPiece: true },
  { re: /\bbiere\b/, pieceVolumeMl: 250, densityGPerMl: 1.01, ambiguousPiece: true },
  { re: /vinaigre|sauce\s*soja|\bjus\b|\beau\b/, densityGPerMl: 1.0, tbspMl: 15, tspMl: 5, ambiguousPiece: true },
  { re: /bouillon/, pieceWeightG: 10, densityGPerMl: 1.0, tbspMl: 15, tspMl: 5 },
  { re: /\bmiel\b|\bsirop\b/, densityGPerMl: 1.4, tbspG: 20, tspG: 7, tbspMl: 15, tspMl: 5, ambiguousPiece: true },
  { re: /mayonnaise|moutarde|pesto|fromage\s*blanc|yaourt|confiture/, pieceWeightG: 200, tbspG: 15, tspG: 5, ambiguousPiece: true },
  { re: /maizena|fecule/, pieceWeightG: 200, densityGPerMl: 0.55, tbspG: 10, tspG: 4, ambiguousPiece: true },
  { re: /farine/, pieceWeightG: 1000, densityGPerMl: 0.55, tbspG: 10, tspG: 4, ambiguousPiece: true },
  { re: /\bsucre\b/, pieceWeightG: 1000, densityGPerMl: 0.85, tbspG: 12, tspG: 4, ambiguousPiece: true },
  { re: /chapelure/, pieceWeightG: 250, tbspG: 8, tspG: 3, ambiguousPiece: true },
  { re: /\bsel\b/, tbspG: 15, tspG: 5 },
  { re: /herbes?|thym|origan|paprika|cumin|curry|curcuma|epice|poivre|cannelle|muscade|persil|basilic|ciboulette|coriandre|aneth|menthe|romarin/, tbspG: 4, tspG: 2 },
  { re: /pates?|spaghetti|penne|coquillette|farfalle|tagliatelle|cornette|macaroni|fusilli|\briz\b|semoule|\bble\b|lentille|gnocchi|quinoa|boulgour/, pieceWeightG: 500, ambiguousPiece: true },
  { re: /haricots?\s*(?:verts?|rouges?|blancs?)|petits?\s*pois|pois\s*chiches?|flageolets?/, pieceWeightG: 400, ambiguousPiece: true },
  { re: /\bmais\b/, pieceWeightG: 285, ambiguousPiece: true },
  { re: /\bthon\b/, pieceWeightG: 140, ambiguousPiece: true }
];

const DEFAULT_PACK_RULES = [
  { re: /concentre\s*(?:de\s*)?tomates?/, packWord: "boîte(s)", packLabel: "boîte", size: 140, unit: "g" },
  { re: /tomates?\s*(?:concassees?|pelees?)|concasse\s*(?:de\s*)?tomates?/, packWord: "boîte(s)", packLabel: "boîte", size: 400, unit: "g" },
  { re: /(?:puree|coulis|sauce)s?\s*(?:de\s*)?tomates?/, packWord: "brique(s)", packLabel: "brique", size: 500, unit: "g" },
  { re: /lardons?/, packWord: "paquet(s)", packLabel: "barquette", size: 200, unit: "g" },
  { re: /bacon/, packWord: "paquet(s)", packLabel: "barquette", size: 200, unit: "g" },
  { re: /fromage\s*rape|emmental|gruyere|comte|mozza.*rape|cheddar.*rape/, packWord: "sachet(s)", packLabel: "sachet", size: 200, unit: "g" },
  { re: /parmesan|pecorino/, packWord: "paquet(s)", packLabel: "sachet", size: 150, unit: "g" },
  { re: /\bfeta\b/, packWord: "paquet(s)", packLabel: "paquet", size: 200, unit: "g" },
  { re: /buches?\s*(?:de\s*)?chevre|\bchevre\b/, packWord: "paquet(s)", packLabel: "bûche", size: 180, unit: "g" },
  { re: /mozzarella|burrata/, packWord: "sachet(s)", packLabel: "boule", size: 125, unit: "g" },
  { re: /mascarpone|ricotta|creme\s*epaisse/, packWord: "pot(s)", packLabel: "pot", size: 250, unit: "g" },
  { re: /\bbeurre\b/, packWord: "paquet(s)", packLabel: "plaquette", size: 250, unit: "g" },
  { re: /lait\s*de\s*coco/, packWord: "boîte(s)", packLabel: "boîte", size: 400, unit: "ml" },
  { re: /\blait\b/, packWord: "brique(s)", packLabel: "brique", size: 1000, unit: "ml" },
  { re: /\bcreme\b/, packWord: "brique(s)", packLabel: "brique", size: 200, unit: "ml" },
  { re: /\bcreme\b/, packWord: "brique(s)", packLabel: "brique", size: 200, unit: "g" },
  { re: /\boeufs?\b/, packWord: "boîte(s)", packLabel: "boîte", size: 12, unit: "pièce(s)", smartSize: q => (q <= 6 ? 6 : 12) },
  { re: /jambon/, packWord: "paquet(s)", packLabel: "paquet", size: 4, unit: "tranche(s)", smartSize: q => (q <= 4 ? 4 : 6) },
  { re: /pain\s*de\s*mie/, packWord: "sachet(s)", packLabel: "paquet", size: 14, unit: "tranche(s)" },
  { re: /knac?kis?|kanckis?/, packWord: "paquet(s)", packLabel: "paquet", size: 10, unit: "pièce(s)", smartSize: q => (q <= 6 ? 6 : 10) },
  { re: /saucisses?/, packWord: "paquet(s)", packLabel: "paquet", size: 6, unit: "pièce(s)" },
  { re: /stea?cks?\s*haches?/, packWord: "paquet(s)", packLabel: "barquette", size: 500, unit: "g" },
  { re: /pates?\s*(?:feuillete?e?s?|brisee?s?|a\s*pizza|sablee?s?)/, packWord: "paquet(s)", packLabel: "rouleau", size: 230, unit: "g" },
  { re: /pates?\s*(?:a\s*tartiner|de\s*bouillon|a\s*pistache|de\s*pistache|de\s*curry|d\s*amande)/, ignorePack: true },
  { re: /chorizo/, packWord: "paquet(s)", packLabel: "paquet", size: 200, unit: "g" },
  { re: /pates?|spaghetti|penne|coquillette|farfalle|tagliatelle|cornette|macaroni|fusilli/, packWord: "paquet(s)", packLabel: "paquet", size: 500, unit: "g" },
  { re: /\briz\b|semoule|\bble\b|lentille|gnocchi|quinoa|boulgour/, packWord: "paquet(s)", packLabel: "paquet", size: 500, unit: "g" },
  { re: /maizena|fecule/, packWord: "boîte(s)", packLabel: "boîte", size: 200, unit: "g" },
  { re: /farine|\bsucre\b/, packWord: "paquet(s)", packLabel: "paquet", size: 1000, unit: "g" },
  { re: /chapelure/, packWord: "paquet(s)", packLabel: "paquet", size: 250, unit: "g" },
  { re: /\bthon\b/, packWord: "boîte(s)", packLabel: "boîte", size: 140, unit: "g" },
  { re: /haricots?\s*(?:verts?|rouges?|blancs?)|petits?\s*pois|pois\s*chiches?|flageolets?/, packWord: "boîte(s)", packLabel: "boîte", size: 400, unit: "g" },
  { re: /\bmais\b/, packWord: "boîte(s)", packLabel: "boîte", size: 285, unit: "g" },
  { re: /epinards?\s*surgeles?|choux?\s*fleurs?\s*surgeles?|frites|legumes?\s*surgeles?/, packWord: "sachet(s)", packLabel: "sachet", size: 1000, unit: "g" },
  { re: /\bvin\b|riesling/, packWord: "flacon(s)", packLabel: "bouteille", size: 750, unit: "ml" }
];

function lookupUnitRule(name) {
  const norm = convNormName(name);
  for (let i = 0; i < DEFAULT_UNIT_RULES.length; i++) {
    if (DEFAULT_UNIT_RULES[i].re.test(norm)) return DEFAULT_UNIT_RULES[i];
  }
  return {};
}

function lookupPackRuleFor(name, effKey, itemUnit, qty) {
  const stockMatch = stock.find(s => resolveAliasKey(s.normKey || s.name).key === effKey && s.packSize > 0 && s.packSizeUnit);
  if (stockMatch) {
    const b = baseOf(stockMatch.packSize, stockMatch.packSizeUnit);
    if (b.unit === itemUnit && b.qty > 0) {
      const pw = PACK_WORDS.includes(stockMatch.packWord) ? stockMatch.packWord : "paquet(s)";
      return { packWord: pw, packLabel: pw.replace(/\(s\)$/, ""), size: b.qty, unit: b.unit, fromStock: true };
    }
  }
  const pref = (typeof unitPrefs === "object" && unitPrefs && unitPrefs[effKey]) ? unitPrefs[effKey] : null;
  if (pref && pref.packSize > 0 && pref.packUnit === itemUnit) {
    const pw = PACK_WORDS.includes(pref.packWord) ? pref.packWord : "paquet(s)";
    return { packWord: pw, packLabel: pref.packLabel || pw.replace(/\(s\)$/, ""), size: parseFloat(pref.packSize), unit: pref.packUnit, fromPref: true };
  }
  const norm = convNormName(name);
  for (let i = 0; i < DEFAULT_PACK_RULES.length; i++) {
    const r = DEFAULT_PACK_RULES[i];
    if (r.re.test(norm)) {
      if (r.ignorePack) return null;
      if (r.unit === itemUnit) {
        const sz = typeof r.smartSize === "function" ? r.smartSize(qty) : r.size;
        return { packWord: r.packWord, packLabel: r.packLabel, size: sz, unit: r.unit, fromDefault: true };
      }
    }
  }
  return null;
}

function formatPackVariantStr(packWord, size, unit) {
  const w = String(packWord || "paquet(s)").replace(/\(s\)$/, "");
  if (unit === "g" && size >= 1000 && size % 100 === 0) return `${w} ${Math.round(size / 100) / 10} kg`;
  if (unit === "ml" && size >= 1000 && size % 100 === 0) return `${w} ${Math.round(size / 100) / 10} L`;
  if (unit === "ml" && size >= 10 && size % 10 === 0) return `${w} ${size / 10} cl`;
  return `${w} ${size} ${unit}`;
}

function formatPackSizeShort(size, unit) {
  if (unit === "g" && size >= 1000 && size % 100 === 0) return `${Math.round(size / 100) / 10} kg`;
  if (unit === "ml" && size >= 1000 && size % 100 === 0) return `${Math.round(size / 100) / 10} L`;
  if (unit === "ml" && size >= 10 && size % 10 === 0) return `${size / 10} cl`;
  return `${Math.round(size * 10) / 10} ${unit}`;
}

function defaultConversionFactor(name, effKey, fromUnit, toUnit) {
  if (fromUnit === toUnit) return 1;
  const pref = (typeof unitPrefs === "object" && unitPrefs && unitPrefs[effKey]) ? unitPrefs[effKey] : {};
  const rule = lookupUnitRule(name);
  const density = parseFloat(pref.densityGPerMl) || rule.densityGPerMl || 1.0;

  if (fromUnit === "ml" && toUnit === "g") return density;
  if (fromUnit === "g" && toUnit === "ml") return Math.round((1 / density) * 1000) / 1000;

  if (fromUnit === "c. à s." && toUnit === "ml") return rule.tbspMl || 15;
  if (fromUnit === "c. à c." && toUnit === "ml") return rule.tspMl || 5;
  if (fromUnit === "c. à s." && toUnit === "g") return rule.tbspG || (rule.tbspMl ? Math.round(rule.tbspMl * density) : 15);
  if (fromUnit === "c. à c." && toUnit === "g") return rule.tspG || (rule.tspMl ? Math.round(rule.tspMl * density) : 5);
  if (fromUnit === "c. à c." && toUnit === "c. à s.") return Math.round((1 / 3) * 1000) / 1000;
  if (fromUnit === "c. à s." && toUnit === "c. à c.") return 3;

  if (fromUnit === "pièce(s)" && toUnit === "g") {
    if (pref.pieceWeightG > 0) return parseFloat(pref.pieceWeightG);
    if (rule.pieceWeightG) return rule.pieceWeightG;
    if (rule.pieceVolumeMl) return Math.round(rule.pieceVolumeMl * density);
    return 100;
  }
  if (fromUnit === "pièce(s)" && toUnit === "ml") {
    if (pref.pieceVolumeMl > 0) return parseFloat(pref.pieceVolumeMl);
    if (rule.pieceVolumeMl) return rule.pieceVolumeMl;
    if (rule.pieceWeightG) return Math.round(rule.pieceWeightG / density);
    return 200;
  }
  if (fromUnit === "g" && toUnit === "pièce(s)") {
    const w = defaultConversionFactor(name, effKey, "pièce(s)", "g");
    return w > 0 ? 1 / w : null;
  }
  if (fromUnit === "ml" && toUnit === "pièce(s)") {
    const v = defaultConversionFactor(name, effKey, "pièce(s)", "ml");
    return v > 0 ? 1 / v : null;
  }

  if (fromUnit === "tranche(s)" && toUnit === "g") return parseFloat(pref.sliceWeightG) || rule.sliceWeightG || 25;
  if (fromUnit === "g" && toUnit === "tranche(s)") {
    const sw = defaultConversionFactor(name, effKey, "tranche(s)", "g");
    return sw > 0 ? 1 / sw : null;
  }
  if (fromUnit === "tranche(s)" && toUnit === "pièce(s)") return 1;
  if (fromUnit === "pièce(s)" && toUnit === "tranche(s)") return 1;

  if (fromUnit === "gousse(s)" && toUnit === "g") return rule.cloveWeightG || 5;
  if (fromUnit === "g" && toUnit === "gousse(s)") return 1 / (rule.cloveWeightG || 5);
  if (fromUnit === "gousse(s)" && toUnit === "pièce(s)") return 1;
  if (fromUnit === "pièce(s)" && toUnit === "gousse(s)") return 1;

  if (CONTAINER_UNITS.has(fromUnit) && (toUnit === "g" || toUnit === "ml")) {
    const pk = lookupPackRuleFor(name, effKey, toUnit, 1);
    if (pk && pk.size > 0) return pk.size;
    if (toUnit === "g") return rule.pieceWeightG || (rule.pieceVolumeMl ? Math.round(rule.pieceVolumeMl * density) : 200);
    if (toUnit === "ml") return rule.pieceVolumeMl || 200;
  }
  if ((fromUnit === "g" || fromUnit === "ml") && CONTAINER_UNITS.has(toUnit)) {
    const sz = defaultConversionFactor(name, effKey, toUnit, fromUnit);
    return sz > 0 ? 1 / sz : null;
  }
  if (CONTAINER_UNITS.has(fromUnit) && toUnit === "pièce(s)") return 1;
  if (fromUnit === "pièce(s)" && CONTAINER_UNITS.has(toUnit)) return 1;

  if ((fromUnit === "c. à s." || fromUnit === "c. à c.") && (toUnit === "pièce(s)" || CONTAINER_UNITS.has(toUnit))) {
    const toG = defaultConversionFactor(name, effKey, fromUnit, "g");
    const targetG = defaultConversionFactor(name, effKey, toUnit, "g");
    if (toG > 0 && targetG > 0) return toG / targetG;
  }
  if ((fromUnit === "g" || fromUnit === "ml" || fromUnit === "pièce(s)") && (toUnit === "c. à s." || toUnit === "c. à c.")) {
    return null;
  }
  return null;
}

function getFactorForPair(review, effKey, name, fromUnit, toUnit, groupKey = "") {
  const ovs = (groupKey && review.multiChoices[groupKey]?.factorOverrides)
    || review.multiChoices[effKey]?.factorOverrides
    || {};
  const pairKey = `${fromUnit}->${toUnit}`;
  if (ovs[pairKey] !== undefined && ovs[pairKey] > 0) return ovs[pairKey];
  const invKey = `${toUnit}->${fromUnit}`;
  if (ovs[invKey] !== undefined && ovs[invKey] > 0) return 1 / ovs[invKey];
  return defaultConversionFactor(name, effKey, fromUnit, toUnit);
}

function getEditableFactorSpec(effKey, name, fromUnit, toUnit) {
  if (fromUnit === toUnit) return null;
  if ((fromUnit === "pièce(s)" && (toUnit === "g" || toUnit === "ml")) || (toUnit === "pièce(s)" && (fromUnit === "g" || fromUnit === "ml"))) {
    const baseU = (toUnit === "g" || toUnit === "ml") ? toUnit : fromUnit;
    return { pairKey: `pièce(s)->${baseU}`, label: `1 pièce ≈`, unit: baseU, saveField: baseU === "g" ? "pieceWeightG" : "pieceVolumeMl" };
  }
  if ((fromUnit === "tranche(s)" && toUnit === "g") || (toUnit === "tranche(s)" && fromUnit === "g")) {
    return { pairKey: `tranche(s)->g`, label: `1 tranche ≈`, unit: "g", saveField: "sliceWeightG" };
  }
  if ((CONTAINER_UNITS.has(fromUnit) && (toUnit === "g" || toUnit === "ml")) || (CONTAINER_UNITS.has(toUnit) && (fromUnit === "g" || fromUnit === "ml"))) {
    const contU = CONTAINER_UNITS.has(fromUnit) ? fromUnit : toUnit;
    const baseU = (toUnit === "g" || toUnit === "ml") ? toUnit : fromUnit;
    return { pairKey: `${contU}->${baseU}`, label: `1 ${contU.replace(/\(s\)$/, "")} ≈`, unit: baseU, saveField: "packSize", packUnit: baseU, packWord: contU };
  }
  if ((fromUnit === "ml" && toUnit === "g") || (fromUnit === "g" && toUnit === "ml")) {
    return { pairKey: `ml->g`, label: `1 ml ≈`, unit: "g", saveField: "densityGPerMl" };
  }
  return null;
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
  const itemEffKey = resolveAliasKey(itemNormKey || itemName).key;
  const exactSameUnit = stock.filter(s => resolveAliasKey(s.normKey || s.name).key === itemEffKey && s.unit === itemUnit);
  const exactTotal = Math.round(exactSameUnit.reduce((t, s) => t + (parseFloat(s.qty) || 0), 0) * 10) / 10;

  const exactIds = new Set(exactSameUnit.map(s => s.id));
  const itemTokens = looseIngredientTokens(itemName);
  const nearMatches = [];

  stock.forEach(s => {
    if (exactIds.has(s.id)) return;
    if (resolveAliasKey(s.normKey || s.name).key === itemEffKey) { nearMatches.push(s); return; }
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

// ==================== GÉNÉRATION DE LISTE & REVUE (3 ÉTAPES : MAGASINS → HARMONISER → VALIDER) ====================
let _pendingRelocateAlert = null;

function slotAbsDayAndLabel(wk, sk) {
  const parts = String(sk || "").split("-");
  const dIdx = parseInt(parts[1], 10);
  if (isNaN(dIdx) || !wk) return { absDay: null, dayLabel: "" };
  const iso = addDaysISO(wk, dIdx);
  const absDay = Math.floor(Date.parse(iso + "T12:00:00Z") / 86400000);
  const dayShort = (typeof DAYS !== "undefined" && DAYS[dIdx]) ? DAYS[dIdx].slice(0, 3) : "";
  return { absDay, dayLabel: `${dayShort} ${formatDateShort(iso)}`.trim() };
}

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
      const convKeep = normalizeShoppingUnit(it.unit);
      const grossQty = (parseFloat(it.qty) || 0) * convKeep.mult + (parseFloat(it.stockDeductedQty) || 0);
      const mk = mergeOrAddShoppingItem(
        agg, it.name, grossQty, convKeep.unit, useSources[0] || "",
        { store: it.store, aisle: it.aisle, variant: it.variant || "", checked: !!it.checked, prefSource: "existing" },
        { absDay: null, dayLabel: "Liste actuelle", isExisting: true }
      );
      if (agg[mk]) {
        agg[mk].checked = !!it.checked;
        if (it.stockAdded) {
          agg[mk].stockAdded = true;
          agg[mk].stockAddedQty = Math.round(((agg[mk].stockAddedQty || 0) + (parseFloat(it.stockAddedQty) || 0)) * 10) / 10;
          if (it.stockAddedUnit) agg[mk].stockAddedUnit = it.stockAddedUnit;
        }
        if (it.variant && !agg[mk].variant) agg[mk].variant = it.variant;
        if (Array.isArray(it.harmAck) && it.harmAck.length) {
          agg[mk].harmAck = [...new Set([...(agg[mk].harmAck || []), ...it.harmAck])];
        }
        if (keepAsSlot && it.dayTag) agg[mk].dayTag = it.dayTag;
        useSources.forEach(ks => { if (!agg[mk].sources.includes(ks)) agg[mk].sources.push(ks); });
      }
    }
  });

  targetSlots.forEach(({ wk, sk }) => {
    const { absDay, dayLabel } = slotAbsDayAndLabel(wk, sk);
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
          mergeOrAddShoppingItem(agg, ing.name, (ing.qty || 1) * ratio, ing.unit, srcLabel, null, { absDay, dayLabel, isExisting: false });
        });
      } else {
        missingMeals.set(mealDef ? mealDef.id : entry.id, entry.name);
      }
    });
  });

  if (scheduledMealCount > 0) {
    recurringGroups.forEach(grp => {
      (grp.items || []).filter(r => r.auto).forEach(r => {
        const nk = resolveAliasKey(r.name).key;
        if (!Object.values(agg).some(x => x.normKey === nk && (x.sources || []).some(s => s.startsWith("Récurrent")))) {
          mergeOrAddShoppingItem(
            agg, r.name, r.qty, r.unit, `Récurrent (${grp.name})`,
            { store: r.store, aisle: r.aisle, prefSource: "recurring" },
            { absDay: null, dayLabel: "Récurrent", isExisting: true }
          );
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

  const rawItems = Object.values(agg).map((it, i) => {
    const safeStore = stores.includes(it.store) ? it.store : stores[0];
    const safeAisle = safeStore === it.store ? it.aisle : bestAisleForStore(it.name, safeStore, it.aisle);
    return {
      ...it,
      store: safeStore,
      aisle: safeAisle,
      _rawIdx: i,
      _itemKey: buildLineUniqueKey(it.normKey, it.unit, safeStore, it.variant, it.checked)
    };
  });

  pendingReview = {
    scope,
    navigate,
    mode,
    slotTag,
    step: 1,
    step1Filter: "all",
    rawItems,
    lineFixChoices: {},
    storeMergeChoices: {},
    nameMergeChoices: {},
    exactDupChoices: {},
    variantChoices: {},
    multiChoices: {},
    aisleChoices: {},
    roundChoices: {},
    packChoices: {},
    buyOverrides: {},
    stockOverrides: {},
    dirtyPrefs: { storePrefs: {}, weights: {}, roundModes: {}, packs: {} },
    packPanelOpen: false,
    applyFixesToMeals: false,
    items: [],
    _lastModel: null
  };
  renderGenReview();
}

function buildLineUniqueKey(normKey, unit, store, variant, checked) {
  return `${normKey}__${unit}__${storeKeyNorm(store)}__${variantKeyNorm(variant)}__${checked ? 1 : 0}`;
}

function buildMultiUnitTargets(groupItems) {
  const units = [...new Set(groupItems.map(it => it.unit))];
  const targets = [];
  if (units.includes("g")) targets.push("g");
  if (units.includes("ml")) targets.push("ml");
  if (units.includes("pièce(s)")) targets.push("pièce(s)");
  if (units.includes("tranche(s)")) targets.push("tranche(s)");
  if (units.includes("gousse(s)")) targets.push("gousse(s)");
  units.filter(u => CONTAINER_UNITS.has(u)).forEach(cu => { if (!targets.includes(cu)) targets.push(cu); });
  return targets;
}

function roundNiceQty(q, unit) {
  if (unit === "g" || unit === "ml") return Math.round(q);
  return Math.round(q * 100) / 100;
}

function isAckedForAll(items, sig) {
  if (!sig || !Array.isArray(items) || !items.length) return false;
  return items.every(it => Array.isArray(it.harmAck) && it.harmAck.includes(sig));
}

function hasCheckedStockConflict(items) {
  return items.some(x => x.checked && x.stockAdded) && items.some(x => !x.checked);
}

// Pipeline store-aware & confirmation-first :
// 0a. Anomalies | 0b. Multi-magasins | 0c. Noms proches | 0d. Doublons exacts
// 0e. Conditionnements | 1. Unités mixtes (même magasin) | 1b. Rayons différents
// 2. Arrondis (par magasin) | 3. Packs (optionnel) | 4. Pool de stock partagé
function computeEffectiveReviewModel(review) {
  review.lineFixChoices = review.lineFixChoices || {};
  review.storeMergeChoices = review.storeMergeChoices || {};
  review.nameMergeChoices = review.nameMergeChoices || {};
  review.exactDupChoices = review.exactDupChoices || {};
  review.variantChoices = review.variantChoices || {};
  review.multiChoices = review.multiChoices || {};
  review.aisleChoices = review.aisleChoices || {};
  review.roundChoices = review.roundChoices || {};
  review.packChoices = review.packChoices || {};
  review.buyOverrides = review.buyOverrides || {};
  review.stockOverrides = review.stockOverrides || {};
  const respectAck = !!review.respectAck;
  const focusKeys = review.focusNormKeys ? new Set(review.focusNormKeys) : null;
  const matchesFocus = it => !focusKeys || focusKeys.has(it.normKey) || focusKeys.has(resolveAliasKey(it.name).key);
  const anyMatchesFocus = arr => !focusKeys || arr.some(matchesFocus);

  function pushMergeInto(map, order, key, item, noteTxt = "") {
    if (map[key]) {
      const target = map[key];
      const prevQty = target.qty;
      const prevAisles = target._aislesSet || new Set([target.aisle].filter(Boolean));
      if (item.aisle) prevAisles.add(item.aisle);
      target._aislesSet = prevAisles;
      target._mergedIds = [...new Set([...(target._mergedIds || [target.id]), ...(item._mergedIds || [item.id])])];
      target.qty = Math.round((target.qty + item.qty) * 1000) / 1000;
      target.checked = Boolean(target.checked && item.checked);
      if (item.stockAdded) {
        target.stockAdded = true;
        target.stockAddedQty = Math.round(((target.stockAddedQty || 0) + (parseFloat(item.stockAddedQty) || 0)) * 10) / 10;
        if (!target.stockAddedUnit && item.stockAddedUnit) target.stockAddedUnit = item.stockAddedUnit;
      }
      if (item.variant && !target.variant) target.variant = item.variant;
      if (item.dayTag && !target.dayTag) target.dayTag = item.dayTag;
      if (item._fixedFrom && !target._fixedFrom) target._fixedFrom = item._fixedFrom;
      if (item._harmNote && !target._harmNote) target._harmNote = item._harmNote;
      if (item._storeNote && !target._storeNote) target._storeNote = item._storeNote;
      if (item._variantNote && !target._variantNote) target._variantNote = item._variantNote;
      if (Array.isArray(item.harmAck) && item.harmAck.length) {
        target.harmAck = [...new Set([...(target.harmAck || []), ...item.harmAck])];
      }
      (item.sources || []).forEach(s => { if (!target.sources.includes(s)) target.sources.push(s); });
      (item._contribs || []).forEach(c => target._contribs.push(c));
      const diffNm = item._origName && target._origName && item._origName !== target._origName;
      target._mergedFrom = target._mergedFrom
        ? `${target._mergedFrom} + ${fmtReviewQty(item.qty, item.unit)}${diffNm ? ` (${item._origName})` : ""}`
        : `${fmtReviewQty(prevQty, target.unit)}${diffNm ? ` (${target._origName})` : ""} + ${fmtReviewQty(item.qty, item.unit)}${diffNm ? ` (${item._origName})` : ""}`;
      if (noteTxt) target._notes = [...new Set([...(target._notes || []), noteTxt])];
      target._skipManualOverride = true;
    } else {
      map[key] = {
        ...item,
        sources: [...(item.sources || [])],
        _contribs: (item._contribs || []).map(c => ({ ...c })),
        _aislesSet: new Set([item.aisle].filter(Boolean)),
        _mergedIds: [...(item._mergedIds || [item.id])],
        _notes: noteTxt ? [noteTxt] : [...(item._notes || [])]
      };
      order.push(key);
    }
  }

  // ---- PHASE 0a : Anomalies ----
  const problemDecisions = [];
  const postFixItems = [];

  review.rawItems.forEach(rawIt => {
    const prob = detectIngredientProblem(rawIt.name, rawIt.qty, rawIt.unit);
    const choice = review.lineFixChoices[rawIt._rawIdx];
    const effAction = choice ? choice.action : "keep";
    const workIt = {
      ...rawIt,
      sources: [...(rawIt.sources || [])],
      _contribs: (rawIt._contribs || []).map(c => ({ ...c })),
      _origName: rawIt.name,
      _aislesSet: new Set([rawIt.aisle].filter(Boolean)),
      _mergedIds: [rawIt.id],
      _mergedFrom: null,
      _harmNote: null,
      _storeNote: null,
      _variantNote: null,
      _fixedFrom: null,
      _notes: []
    };

    if (prob && matchesFocus(rawIt)) {
      const sig = `prob:${rawIt.normKey}`;
      if (!(respectAck && isAckedForAll([rawIt], sig))) {
        const fixVals = (choice && choice.fix)
          ? choice.fix
          : (prob.suggest ? { ...prob.suggest } : { name: rawIt.name, qty: rawIt.qty, unit: rawIt.unit });
        problemDecisions.push({
          rawIdx: rawIt._rawIdx,
          sig,
          rawName: rawIt.name,
          rawQty: rawIt.qty,
          rawUnit: rawIt.unit,
          store: rawIt.store,
          sources: rawIt.sources || [],
          kind: prob.kind,
          badge: prob.badge,
          reason: prob.reason,
          defaultSuggest: prob.defaultSuggest || "fix",
          action: effAction,
          fix: fixVals,
          hasSuggest: !!prob.suggest
        });
      }

      if (effAction === "drop") return;

      if (effAction === "fix" && fixVals && fixVals.name) {
        const cleanName = String(fixVals.name).trim();
        const conv = normalizeShoppingUnit(fixVals.unit || rawIt.unit);
        const rawRatio = (parseFloat(rawIt.qty) > 0 && parseFloat(fixVals.qty) > 0)
          ? ((parseFloat(fixVals.qty) * conv.mult) / (parseFloat(rawIt.qty) || 1))
          : 1;
        const resolved = resolveAliasKey(cleanName);
        const effName = resolved.nom || (cleanName.charAt(0).toUpperCase() + cleanName.slice(1));
        workIt.name = effName;
        workIt.normKey = resolved.key;
        workIt.qty = Math.round(((parseFloat(fixVals.qty) || parseFloat(rawIt.qty) || 1) * conv.mult) * 1000) / 1000;
        workIt.unit = conv.unit;
        workIt._fixedFrom = rawIt.name;
        workIt._skipManualOverride = true;
        workIt._contribs = workIt._contribs.map(c => ({ ...c, normQty: (c.normQty || 0) * rawRatio, normUnit: conv.unit }));
      }
    }

    postFixItems.push(workIt);
  });

  // ---- PHASE 0b : Même produit exact réparti sur plusieurs magasins ----
  const byNormKeyAll = {};
  postFixItems.forEach(it => {
    if (!byNormKeyAll[it.normKey]) byNormKeyAll[it.normKey] = [];
    byNormKeyAll[it.normKey].push(it);
  });

  const multiStoreDecisions = [];
  const storeAssignMap = {};

  Object.keys(byNormKeyAll).forEach(nk => {
    const items = byNormKeyAll[nk];
    if (!anyMatchesFocus(items)) return;
    const distinctStores = [...new Set(items.map(it => it.store))];
    if (distinctStores.length < 2) return;
    const sig = `store:${nk}@@${distinctStores.map(storeKeyNorm).sort().join("+")}`;
    if (respectAck && isAckedForAll(items, sig)) return;

    const stockConflict = hasCheckedStockConflict(items);
    const ch = review.storeMergeChoices[nk];
    const mode = ch ? ch.mode : "separate";
    const remember = ch && ch.remember !== undefined ? !!ch.remember : true;

    const byStoreSummary = distinctStores.map(stName => {
      const sub = items.filter(x => x.store === stName);
      return {
        store: stName,
        lines: sub.map(x => fmtReviewQty(x.qty, x.unit) + (x.variant ? ` (${x.variant})` : "")).join(" + "),
        checked: sub.some(x => x.checked)
      };
    });

    multiStoreDecisions.push({
      normKey: nk,
      sig,
      name: items[0].name,
      stores: distinctStores,
      byStoreSummary,
      items,
      stockConflict,
      mode,
      remember
    });

    if (mode !== "separate" && distinctStores.includes(mode) && !stockConflict) {
      items.forEach(it => {
        if (it.store !== mode) {
          storeAssignMap[it._rawIdx] = {
            targetStore: mode,
            targetAisle: bestAisleForStore(it.name, mode, it.aisle),
            note: `regroupé chez ${mode} (depuis ${it.store})`
          };
        }
      });
    }
  });

  const postStoreItems = postFixItems.map(it => {
    const mv = storeAssignMap[it._rawIdx];
    if (!mv) return it;
    return {
      ...it,
      store: mv.targetStore,
      aisle: mv.targetAisle,
      _aislesSet: new Set([...(it._aislesSet || []), mv.targetAisle]),
      _storeNote: mv.note,
      _skipManualOverride: true
    };
  });

  // ---- PHASE 0c : Doublons & noms différents (même magasin ou multi-magasins) ----
  const detectedNameGroups = detectNameGroupsForItems(postStoreItems);
  const nameDecisions = [];
  const nameAssignMap = {};

  detectedNameGroups.forEach(g => {
    const allItems = g.members.flatMap(m => m.items);
    if (!anyMatchesFocus(allItems)) return;
    const distinctStores = [...new Set(allItems.map(it => it.store))];
    const sameStore = distinctStores.length === 1;
    const sig = `name:${g.groupId}@@${distinctStores.map(storeKeyNorm).sort().join("+")}`;
    if (respectAck && isAckedForAll(allItems, sig)) return;

    const stockConflict = hasCheckedStockConflict(allItems);
    const ch = review.nameMergeChoices[g.groupId];
    const mode = ch ? ch.mode : "separate";
    const canonical = (ch && ch.canonical !== undefined && ch.canonical.trim())
      ? ch.canonical.trim()
      : g.canonical;
    const targetStore = (ch && ch.targetStore && distinctStores.includes(ch.targetStore))
      ? ch.targetStore
      : distinctStores[0];
    const remember = (ch && ch.remember !== undefined) ? !!ch.remember : true;

    nameDecisions.push({
      groupId: g.groupId,
      sig,
      kind: g.kind,
      reason: sameStore ? g.reason : `${g.reason} — répartis sur ${distinctStores.join(" / ")}`,
      members: g.members,
      items: allItems,
      stores: distinctStores,
      sameStore,
      stockConflict,
      canonical,
      targetStore,
      mode,
      remember
    });

    if (mode === "merge" && !stockConflict) {
      const ck = resolveAliasKey(canonical).key || normalizeIngredientKey(canonical);
      const effName = canonical.charAt(0).toUpperCase() + canonical.slice(1);
      allItems.forEach(it => {
        nameAssignMap[it._rawIdx] = {
          canonical: effName,
          canonKey: ck,
          targetStore: sameStore ? it.store : targetStore,
          memberNames: g.members.map(x => x.name)
        };
      });
    }
  });

  const postNameItems = postStoreItems.map(it => {
    const na = nameAssignMap[it._rawIdx];
    if (!na) return it;
    const newStore = na.targetStore;
    const newAisle = newStore !== it.store ? bestAisleForStore(na.canonical, newStore, it.aisle) : it.aisle;
    return {
      ...it,
      name: na.canonical,
      normKey: na.canonKey,
      store: newStore,
      aisle: newAisle,
      _aislesSet: new Set([...(it._aislesSet || []), newAisle]),
      _harmNote: `harmonisé : ${na.memberNames.join(" + ")}`,
      _skipManualOverride: true
    };
  });

  // ---- PHASE 0d : Doublons exacts dans un même magasin ----
  const exactDupMap = {};
  const exactDupOrder = [];
  postNameItems.forEach(it => {
    const ek = `${it.normKey}__${it.unit}__${storeKeyNorm(it.store)}__${variantKeyNorm(it.variant)}`;
    if (!exactDupMap[ek]) { exactDupMap[ek] = []; exactDupOrder.push(ek); }
    exactDupMap[ek].push(it);
  });

  const exactDupDecisions = [];
  const afterExactMap = {};
  const afterExactOrder = [];

  exactDupOrder.forEach(ek => {
    const arr = exactDupMap[ek];
    if (arr.length < 2) {
      afterExactMap[ek + "__0"] = arr[0];
      afterExactOrder.push(ek + "__0");
      return;
    }
    const stockConflict = hasCheckedStockConflict(arr);
    const sig = `exact:${arr[0].normKey}__${arr[0].unit}@${storeKeyNorm(arr[0].store)}__${variantKeyNorm(arr[0].variant)}`;
    const showDec = anyMatchesFocus(arr) && !(respectAck && isAckedForAll(arr, sig));
    const ch = review.exactDupChoices[ek];
    const mode = (!stockConflict && ch) ? ch.mode : "separate";

    if (showDec) {
      exactDupDecisions.push({
        groupKey: ek,
        sig,
        name: arr[0].name,
        store: arr[0].store,
        unit: arr[0].unit,
        variant: arr[0].variant || "",
        items: arr,
        totalQty: roundNiceQty(arr.reduce((s, x) => s + x.qty, 0), arr[0].unit),
        stockConflict,
        mode
      });
    }

    if (mode === "merge" && !stockConflict) {
      arr.forEach(it => pushMergeInto(afterExactMap, afterExactOrder, ek, it, "doublon fusionné"));
    } else {
      arr.forEach((it, idx) => {
        afterExactMap[`${ek}__${idx}`] = { ...it, _aislesSet: new Set([...(it._aislesSet || [])]) };
        afterExactOrder.push(`${ek}__${idx}`);
      });
    }
  });

  const postExactItems = afterExactOrder.map(k => afterExactMap[k]);

  // ---- PHASE 0e : Conditionnements différents dans un même magasin ----
  const varGroupMap = {};
  const varGroupOrder = [];
  postExactItems.forEach(it => {
    const vk = `${it.normKey}__${it.unit}__${storeKeyNorm(it.store)}`;
    if (!varGroupMap[vk]) { varGroupMap[vk] = []; varGroupOrder.push(vk); }
    varGroupMap[vk].push(it);
  });

  const variantDecisions = [];
  const afterVarMap = {};
  const afterVarOrder = [];

  varGroupOrder.forEach(vk => {
    const arr = varGroupMap[vk];
    const variants = [...new Set(arr.map(x => String(x.variant || "").trim()))];
    if (variants.length < 2) {
      arr.forEach((it, idx) => {
        afterVarMap[`${vk}__${idx}`] = it;
        afterVarOrder.push(`${vk}__${idx}`);
      });
      return;
    }

    const stockConflict = hasCheckedStockConflict(arr);
    const sig = `var:${arr[0].normKey}__${arr[0].unit}@${storeKeyNorm(arr[0].store)}`;
    const showDec = anyMatchesFocus(arr) && !(respectAck && isAckedForAll(arr, sig));
    const ch = review.variantChoices[vk];
    const mode = (!stockConflict && ch) ? ch.mode : "separate";

    if (showDec) {
      variantDecisions.push({
        groupKey: vk,
        sig,
        name: arr[0].name,
        store: arr[0].store,
        unit: arr[0].unit,
        variants,
        items: arr,
        totalQty: roundNiceQty(arr.reduce((s, x) => s + x.qty, 0), arr[0].unit),
        stockConflict,
        mode
      });
    }

    if (mode !== "separate" && !stockConflict) {
      const chosenVar = mode === "__none__" ? "" : mode;
      arr.forEach(it => {
        const copy = { ...it, variant: chosenVar || undefined, _variantNote: chosenVar ? `conditionnement : ${chosenVar}` : "sans précision" };
        pushMergeInto(afterVarMap, afterVarOrder, vk, copy, "");
      });
    } else {
      arr.forEach((it, idx) => {
        afterVarMap[`${vk}__${idx}`] = it;
        afterVarOrder.push(`${vk}__${idx}`);
      });
    }
  });

  const postVariantItems = afterVarOrder.map(k => afterVarMap[k]);

  // ---- PHASE 1 : Unités mixtes (même magasin) ----
  const groupsMap = {};
  const groupOrder = [];
  postVariantItems.forEach(it => {
    const gKey = `${it.normKey}__${storeKeyNorm(it.store)}`;
    if (!groupsMap[gKey]) { groupsMap[gKey] = []; groupOrder.push(gKey); }
    groupsMap[gKey].push(it);
  });

  const multiDecisions = [];
  const intermediateItems = [];

  groupOrder.forEach(gKey => {
    const gItems = groupsMap[gKey];
    const distinctUnits = [...new Set(gItems.map(x => x.unit))];
    if (distinctUnits.length < 2) {
      gItems.forEach(gi => intermediateItems.push({ ...gi, sources: [...(gi.sources || [])], _contribs: [...(gi._contribs || [])] }));
      return;
    }

    const baseName = gItems[0].name;
    const effKey = gItems[0].normKey;
    const storeName = gItems[0].store;
    const sig = `unit:${effKey}@${storeKeyNorm(storeName)}__${distinctUnits.slice().sort().join("+")}`;
    const stockConflict = hasCheckedStockConflict(gItems);
    const rule = lookupUnitRule(baseName);
    const possibleTargets = buildMultiUnitTargets(gItems);
    const feasibleOptions = [];
    const factorsSeen = [];

    possibleTargets.forEach(targetU => {
      let total = 0;
      let ok = true;
      const usedSpecs = [];
      const convertedContribs = [];

      for (const gi of gItems) {
        const f = getFactorForPair(review, effKey, baseName, gi.unit, targetU, gKey);
        if (f === null || !isFinite(f) || f <= 0) { ok = false; break; }
        total += gi.qty * f;
        (gi._contribs || []).forEach(c => {
          convertedContribs.push({ ...c, normQty: (c.normQty || 0) * f, normUnit: targetU });
        });
        if (gi.unit !== targetU) {
          const spec = getEditableFactorSpec(effKey, baseName, gi.unit, targetU);
          if (spec && !usedSpecs.some(x => x.pairKey === spec.pairKey)) {
            const pParts = spec.pairKey.split("->");
            const val = getFactorForPair(review, effKey, baseName, pParts[0], pParts[1], gKey);
            usedSpecs.push({ ...spec, value: Math.round(val * 1000) / 1000 });
          }
        }
      }
      if (!ok) return;

      const isCountable = (targetU === "pièce(s)" || targetU === "tranche(s)" || targetU === "gousse(s)" || CONTAINER_UNITS.has(targetU));
      const rawTotal = roundNiceQty(total, targetU);
      const dispQty = isCountable ? Math.ceil(total - 0.001) : rawTotal;
      const labelTxt = isCountable && Math.abs(rawTotal - dispQty) > 0.02
        ? `${fmtReviewQty(dispQty, targetU)} (${String(rawTotal).replace(".", ",")})`
        : fmtReviewQty(dispQty, targetU);
      feasibleOptions.push({ targetUnit: targetU, rawTotal, dispQty, labelTxt, usedSpecs, convertedContribs });
      usedSpecs.forEach(sp => { if (!factorsSeen.some(x => x.pairKey === sp.pairKey)) factorsSeen.push(sp); });
    });

    const curChoice = (!stockConflict && review.multiChoices[gKey]?.mode) ? review.multiChoices[gKey].mode : "separate";
    const chosenOpt = curChoice !== "separate"
      ? feasibleOptions.find(o => o.targetUnit === curChoice)
      : null;

    if (feasibleOptions.length > 0 && anyMatchesFocus(gItems) && !(respectAck && isAckedForAll(gItems, sig))) {
      multiDecisions.push({
        groupKey: gKey,
        effKey,
        sig,
        name: baseName,
        store: storeName,
        items: gItems,
        stockConflict,
        mode: chosenOpt ? chosenOpt.targetUnit : "separate",
        feasibleOptions,
        factorSpecs: chosenOpt ? chosenOpt.usedSpecs : factorsSeen,
        ambiguousPiece: !!(rule.ambiguousPiece && gItems.some(x => x.unit === "pièce(s)"))
      });
    }

    if (chosenOpt && !stockConflict) {
      const first = gItems[0];
      const mergedSources = [];
      const aislesSet = new Set();
      const mergedIds = [];
      gItems.forEach(gi => {
        (gi.sources || []).forEach(s => { if (!mergedSources.includes(s)) mergedSources.push(s); });
        (gi._aislesSet || [gi.aisle]).forEach(a => { if (a) aislesSet.add(a); });
        (gi._mergedIds || [gi.id]).forEach(mid => { if (!mergedIds.includes(mid)) mergedIds.push(mid); });
      });
      const allChecked = gItems.every(gi => !!gi.checked);
      const anyStockAdded = gItems.some(gi => !!gi.stockAdded);
      const sameAddedUnit = gItems.filter(gi => gi.stockAdded && (gi.stockAddedUnit || gi.unit) === chosenOpt.targetUnit);
      intermediateItems.push({
        ...first,
        _itemKey: buildLineUniqueKey(effKey, chosenOpt.targetUnit, storeName, first.variant, allChecked),
        qty: chosenOpt.rawTotal,
        unit: chosenOpt.targetUnit,
        checked: allChecked,
        stockAdded: anyStockAdded,
        stockAddedQty: sameAddedUnit.reduce((s, gi) => s + (parseFloat(gi.stockAddedQty) || 0), 0),
        stockAddedUnit: anyStockAdded ? chosenOpt.targetUnit : undefined,
        stockDeducted: false,
        stockDeductedQty: 0,
        sources: mergedSources,
        _aislesSet: aislesSet,
        _mergedIds: mergedIds,
        _contribs: chosenOpt.convertedContribs,
        _mergedFrom: gItems.map(gi => fmtReviewQty(gi.qty, gi.unit)).join(" + "),
        _skipManualOverride: true
      });
    } else {
      gItems.forEach(gi => {
        intermediateItems.push({ ...gi, sources: [...(gi.sources || [])], _contribs: [...(gi._contribs || [])] });
      });
    }
  });

  // ---- PHASE 1b : Rayons différents sur une même ligne fusionnée ----
  const aisleDecisions = [];
  intermediateItems.forEach((it, idx) => {
    const aislesArr = [...(it._aislesSet || new Set([it.aisle].filter(Boolean)))].filter(Boolean);
    const realAisles = aislesArr.filter(a => convNormName(a) !== "autres");
    const candidates = realAisles.length >= 2 ? realAisles : (aislesArr.length >= 2 ? aislesArr : []);
    if (candidates.length >= 2) {
      const aKey = `${it.normKey}__${it.unit}__${storeKeyNorm(it.store)}__${idx}`;
      const chosen = (review.aisleChoices[aKey] && candidates.includes(review.aisleChoices[aKey]))
        ? review.aisleChoices[aKey]
        : candidates[0];
      it.aisle = chosen;
      aisleDecisions.push({ aisleKey: aKey, name: it.name, store: it.store, candidates, chosen });
    } else if (realAisles.length === 1) {
      it.aisle = realAisles[0];
    }
  });

  // ---- PHASE 2 : Arrondis fractionnaires (par magasin) & PHASE 3 : Conditionnements magasin ----
  const roundDecisions = [];
  const packDecisions = [];
  const skipPackAndRound = !!review.skipPacks;

  const _seenLineKeys = {};
  const afterPackItems = intermediateItems.map((it, idx) => {
    const baseLineKey = buildLineUniqueKey(it.normKey, it.unit, it.store, it.variant, it.checked);
    _seenLineKeys[baseLineKey] = (_seenLineKeys[baseLineKey] || 0) + 1;
    const uniqueLineKey = _seenLineKeys[baseLineKey] > 1 ? `${baseLineKey}__#${_seenLineKeys[baseLineKey]}` : baseLineKey;
    const out = {
      ...it,
      reviewId: idx,
      _itemKey: uniqueLineKey
    };
    const pref = (typeof unitPrefs === "object" && unitPrefs && unitPrefs[it.normKey]) ? unitPrefs[it.normKey] : {};

    if (!skipPackAndRound && ROUNDABLE_UNITS.has(out.unit) && out.qty > 0 && !out.checked) {
      const exactQty = Math.round(out.qty * 100) / 100;
      const sumCeil = Math.ceil(out.qty - 0.001);
      const contribs = Array.isArray(out._contribs) ? out._contribs.filter(c => c.normQty > 0) : [];
      const fracContribs = contribs.filter(c => Math.abs(c.normQty - Math.round(c.normQty)) > 0.02);
      const perMealCeil = contribs.length >= 2
        ? contribs.reduce((s, c) => s + Math.ceil((c.normQty || 0) - 0.001), 0)
        : sumCeil;

      const datedFrac = fracContribs.filter(c => c.absDay !== null && c.absDay !== undefined);
      let maxDayGap = null;
      if (datedFrac.length >= 2) {
        const days = datedFrac.map(c => c.absDay);
        maxDayGap = Math.max(...days) - Math.min(...days);
      }

      const hasPerMealSplit = contribs.length >= 2 && perMealCeil > sumCeil;
      const hasFractionalTotal = Math.abs(exactQty - sumCeil) > 0.02;

      if (hasPerMealSplit || hasFractionalTotal) {
        let defaultMode = "exact";
        if (pref.roundMode && ["per_meal", "sum_ceil", "exact"].includes(pref.roundMode)) {
          defaultMode = (pref.roundMode === "per_meal" && !hasPerMealSplit) ? "sum_ceil" : pref.roundMode;
        } else if (CONTAINER_UNITS.has(out.unit) && hasPerMealSplit && (maxDayGap === null || maxDayGap >= 2)) {
          defaultMode = "per_meal";
        } else if (hasFractionalTotal) {
          defaultMode = "sum_ceil";
        }
        const chosenMode = review.roundChoices[out._itemKey]?.mode || defaultMode;
        const breakdown = contribs.map(c => {
          const qStr = String(Math.round(c.normQty * 100) / 100).replace(".", ",");
          return c.dayLabel ? `${c.dayLabel} : ${qStr}` : `${c.srcLabel || "Ligne"} : ${qStr}`;
        });

        roundDecisions.push({
          itemKey: out._itemKey,
          effKey: out.normKey,
          name: out.name,
          store: out.store,
          unit: out.unit,
          exactQty,
          sumCeil,
          perMealCeil,
          hasPerMealSplit,
          hasFractionalTotal,
          maxDayGap,
          breakdown,
          recommended: (CONTAINER_UNITS.has(out.unit) && hasPerMealSplit && (maxDayGap === null || maxDayGap >= 2)) ? "per_meal" : "sum_ceil",
          mode: chosenMode
        });

        if (chosenMode === "per_meal" && hasPerMealSplit) {
          out.qty = perMealCeil;
          out._roundNote = `arrondi par repas (${String(exactQty).replace(".", ",")} → ${perMealCeil})`;
          out._skipManualOverride = true;
        } else if (chosenMode === "sum_ceil" && hasFractionalTotal) {
          out.qty = sumCeil;
          out._roundNote = `arrondi au-dessus (${String(exactQty).replace(".", ",")} → ${sumCeil})`;
          out._skipManualOverride = true;
        }
      }
    }

    if (!skipPackAndRound && !out.checked && (out.unit === "g" || out.unit === "ml" || out.unit === "pièce(s)" || out.unit === "tranche(s)") && out.qty > 0) {
      const rulePack = lookupPackRuleFor(out.name, out.normKey, out.unit, out.qty);
      const userPack = review.packChoices[out._itemKey];
      const size = (userPack && userPack.size > 0) ? parseFloat(userPack.size) : (rulePack ? rulePack.size : 0);
      if (rulePack && size > 0) {
        const packWord = rulePack.packWord;
        const packLabel = rulePack.packLabel;
        const packCount = Math.max(1, Math.ceil((out.qty - 0.001) / size));
        const packTotal = Math.round(packCount * size * 10) / 10;
        const surplus = Math.round((packTotal - out.qty) * 10) / 10;
        if (surplus > 0.01 || rulePack.fromStock || (userPack && userPack.enabled)) {
          const enabled = userPack ? !!userPack.enabled : false;
          packDecisions.push({
            itemKey: out._itemKey,
            effKey: out.normKey,
            name: out.name,
            store: out.store,
            rawQty: out.qty,
            unit: out.unit,
            packWord,
            packLabel,
            size,
            packCount,
            packTotal,
            surplus,
            fromStock: !!rulePack.fromStock,
            enabled
          });
          if (enabled) {
            out.qty = packTotal;
            out.variant = formatPackVariantStr(packWord, size, out.unit);
            out._packNote = `${packCount} × ${packLabel} ${formatPackSizeShort(size, out.unit)}`;
            out._skipManualOverride = true;
          }
        }
      }
    }

    out._buy = Object.prototype.hasOwnProperty.call(review.buyOverrides, out._itemKey)
      ? !!review.buyOverrides[out._itemKey]
      : true;
    out._deductStock = Object.prototype.hasOwnProperty.call(review.stockOverrides, out._itemKey)
      ? !!review.stockOverrides[out._itemKey]
      : true;

    return out;
  });

  // ---- PHASE 4 : Pool de stock PARTAGÉ entre magasins ----
  const stockRemaining = {};
  const finalEffective = afterPackItems.map(out => {
    const { exactTotal, nearMatches } = findStockMatchesForItem(out.name, out.normKey, out.unit);
    const poolKey = `${resolveAliasKey(out.normKey || out.name).key}__${out.unit}`;
    if (!Object.prototype.hasOwnProperty.call(stockRemaining, poolKey)) {
      stockRemaining[poolKey] = exactTotal;
    }
    const avail = Math.max(0, Math.round(stockRemaining[poolKey] * 10) / 10);
    out._stockGrossTotal = exactTotal;
    out._stockTotal = out.checked ? 0 : avail;
    out._stockAlreadyAllocated = Math.max(0, Math.round((exactTotal - avail) * 10) / 10);
    out._nearStock = nearMatches;

    if (!out.checked && out._buy && out._deductStock && avail > 0) {
      const taken = Math.min(avail, out.qty);
      stockRemaining[poolKey] = Math.max(0, Math.round((avail - taken) * 10) / 10);
      out._stockWillDeduct = taken;
    } else {
      out._stockWillDeduct = 0;
    }
    return out;
  });

  return {
    problemDecisions,
    multiStoreDecisions,
    nameDecisions,
    exactDupDecisions,
    variantDecisions,
    multiDecisions,
    aisleDecisions,
    roundDecisions,
    packDecisions,
    effectiveItems: finalEffective
  };
}

function totalHarmIssuesCount(model) {
  return model.problemDecisions.length
    + model.multiStoreDecisions.length
    + model.nameDecisions.length
    + model.exactDupDecisions.length
    + model.variantDecisions.length
    + model.multiDecisions.length
    + model.aisleDecisions.length;
}

function setGenReviewStep(step) {
  if (!pendingReview) return;
  pendingReview.step = Math.max(1, Math.min(3, parseInt(step, 10) || 1));
  renderGenReview(false);
}

function advanceGenReviewStep() {
  if (!pendingReview) return;
  setGenReviewStep((pendingReview.step || 1) + 1);
}

function stepGenReviewBack() {
  if (!pendingReview) return;
  if ((pendingReview.step || 1) <= 1) cancelGenReview();
  else setGenReviewStep(pendingReview.step - 1);
}

function setGenStep1Filter(flt) {
  if (!pendingReview) return;
  pendingReview.step1Filter = flt;
  renderGenReview(false);
}

function setGenRawItemStore(rawIdx, newStore) {
  if (!pendingReview) return;
  const it = pendingReview.rawItems.find(x => x._rawIdx === rawIdx);
  if (!it || !stores.includes(newStore)) return;
  const oldStore = it.store;
  it.store = newStore;
  it.aisle = bestAisleForStore(it.name, newStore, it.aisle);
  it._prefSource = "edited";
  delete it.harmAck;
  pendingReview.dirtyPrefs.storePrefs[it.normKey] = { name: it.name, store: it.store, aisle: it.aisle };
  if (oldStore !== newStore) {
    pendingReview.storeMergeChoices = {};
    pendingReview.nameMergeChoices = {};
    pendingReview.exactDupChoices = {};
    pendingReview.variantChoices = {};
    pendingReview.multiChoices = {};
    pendingReview.aisleChoices = {};
  }
  renderGenReview(true);
}

function setGenRawItemAisle(rawIdx, newAisle) {
  if (!pendingReview) return;
  const it = pendingReview.rawItems.find(x => x._rawIdx === rawIdx);
  if (!it) return;
  it.aisle = newAisle;
  it._prefSource = "edited";
  pendingReview.dirtyPrefs.storePrefs[it.normKey] = { name: it.name, store: it.store, aisle: it.aisle };
  renderGenReview(true);
}

function getActiveReviewCtx(target) {
  return target === "harm" ? _harmListState : pendingReview;
}

function refreshReviewTarget(target) {
  if (target === "harm") renderHarmonizeListMode(true);
  else renderGenReview(true);
}

function setReviewLineAction(target, rawIdx, action) {
  const ctx = getActiveReviewCtx(target);
  if (!ctx) return;
  const prev = ctx.lineFixChoices[rawIdx] || {};
  ctx.lineFixChoices[rawIdx] = { ...prev, action };
  refreshReviewTarget(target);
}

function setReviewLineFixField(target, rawIdx, field, val) {
  const ctx = getActiveReviewCtx(target);
  if (!ctx) return;
  const rawIt = ctx.rawItems.find(x => x._rawIdx === rawIdx);
  const prob = rawIt ? detectIngredientProblem(rawIt.name, rawIt.qty, rawIt.unit) : null;
  const baseFix = (ctx.lineFixChoices[rawIdx] && ctx.lineFixChoices[rawIdx].fix)
    ? { ...ctx.lineFixChoices[rawIdx].fix }
    : (prob && prob.suggest ? { ...prob.suggest } : { name: rawIt ? rawIt.name : "", qty: rawIt ? rawIt.qty : 1, unit: rawIt ? rawIt.unit : "pièce(s)" });
  baseFix[field] = field === "qty" ? (parseFloat(String(val).replace(",", ".")) || 1) : String(val);
  ctx.lineFixChoices[rawIdx] = { action: "fix", fix: baseFix };
  refreshReviewTarget(target);
}

function setReviewStoreMerge(target, normKey, mode) {
  const ctx = getActiveReviewCtx(target);
  if (!ctx) return;
  const prev = ctx.storeMergeChoices[normKey] || { remember: true };
  ctx.storeMergeChoices[normKey] = { ...prev, mode };
  refreshReviewTarget(target);
}

function setReviewStoreRemember(target, normKey, checked) {
  const ctx = getActiveReviewCtx(target);
  if (!ctx) return;
  const prev = ctx.storeMergeChoices[normKey] || { mode: "separate" };
  ctx.storeMergeChoices[normKey] = { ...prev, remember: !!checked };
}

function setReviewNameMerge(target, groupId, mode, targetStore = "") {
  const ctx = getActiveReviewCtx(target);
  if (!ctx) return;
  const prev = ctx.nameMergeChoices[groupId] || { remember: true };
  ctx.nameMergeChoices[groupId] = { ...prev, mode, ...(targetStore ? { targetStore } : {}) };
  refreshReviewTarget(target);
}

function setReviewNameCanonical(target, groupId, val) {
  const ctx = getActiveReviewCtx(target);
  if (!ctx) return;
  const prev = ctx.nameMergeChoices[groupId] || { mode: "merge", remember: true };
  ctx.nameMergeChoices[groupId] = { ...prev, mode: "merge", canonical: String(val) };
  refreshReviewTarget(target);
}

function setReviewNameRemember(target, groupId, checked) {
  const ctx = getActiveReviewCtx(target);
  if (!ctx) return;
  const prev = ctx.nameMergeChoices[groupId] || { mode: "merge" };
  ctx.nameMergeChoices[groupId] = { ...prev, remember: !!checked };
}

function setReviewExactDup(target, groupKey, mode) {
  const ctx = getActiveReviewCtx(target);
  if (!ctx) return;
  ctx.exactDupChoices[groupKey] = { mode };
  refreshReviewTarget(target);
}

function setReviewVariantChoice(target, groupKey, mode) {
  const ctx = getActiveReviewCtx(target);
  if (!ctx) return;
  ctx.variantChoices[groupKey] = { mode };
  refreshReviewTarget(target);
}

function setReviewAisleChoice(target, aisleKey, aisleName) {
  const ctx = getActiveReviewCtx(target);
  if (!ctx) return;
  ctx.aisleChoices[aisleKey] = aisleName;
  refreshReviewTarget(target);
}

function setGenMultiChoice(groupKey, targetMode, target = "gen") {
  const ctx = getActiveReviewCtx(target);
  if (!ctx) return;
  ctx.multiChoices[groupKey] = ctx.multiChoices[groupKey] || { factorOverrides: {} };
  ctx.multiChoices[groupKey].mode = targetMode;
  refreshReviewTarget(target);
}

function setGenMultiFactor(groupKey, effKey, pairKey, val, saveField, packUnit, packWord, target = "gen") {
  const ctx = getActiveReviewCtx(target);
  if (!ctx) return;
  const n = parseFloat(String(val).replace(",", "."));
  if (isNaN(n) || n <= 0) return;
  ctx.multiChoices[groupKey] = ctx.multiChoices[groupKey] || { mode: "separate", factorOverrides: {} };
  ctx.multiChoices[groupKey].factorOverrides[pairKey] = n;
  if (saveField) {
    ctx.dirtyPrefs.weights[effKey] = ctx.dirtyPrefs.weights[effKey] || {};
    if (saveField === "packSize") {
      ctx.dirtyPrefs.weights[effKey].packSize = n;
      ctx.dirtyPrefs.weights[effKey].packUnit = packUnit;
      ctx.dirtyPrefs.weights[effKey].packWord = packWord;
    } else {
      ctx.dirtyPrefs.weights[effKey][saveField] = n;
    }
  }
  refreshReviewTarget(target);
}

function setGenRoundChoice(itemKey, effKey, mode) {
  if (!pendingReview) return;
  pendingReview.roundChoices[itemKey] = { mode };
  pendingReview.dirtyPrefs.roundModes[effKey] = mode;
  renderGenReview(true);
}

function setGenPackChoice(itemKey, effKey, enabled, packWord, packLabel, size, unit) {
  if (!pendingReview) return;
  pendingReview.packChoices[itemKey] = { enabled: !!enabled, size: parseFloat(size), unit, packWord, packLabel };
  if (enabled) {
    pendingReview.dirtyPrefs.packs[effKey] = { packSize: parseFloat(size), packUnit: unit, packWord, packLabel };
  }
  renderGenReview(true);
}

function setGenPackSize(itemKey, effKey, val, packWord, packLabel, unit) {
  if (!pendingReview) return;
  const n = parseFloat(String(val).replace(",", "."));
  if (isNaN(n) || n <= 0) return;
  pendingReview.packChoices[itemKey] = { enabled: true, size: n, unit, packWord, packLabel };
  pendingReview.dirtyPrefs.packs[effKey] = { packSize: n, packUnit: unit, packWord, packLabel };
  renderGenReview(true);
}

function mergeAllExactSameStore(target = "gen") {
  const ctx = getActiveReviewCtx(target);
  if (!ctx || !ctx._lastModel) return;
  let n = 0;
  ctx._lastModel.nameDecisions.forEach(nd => {
    if (nd.sameStore && nd.kind === "exact" && !nd.stockConflict) {
      ctx.nameMergeChoices[nd.groupId] = { mode: "merge", canonical: nd.canonical, remember: true, targetStore: nd.targetStore };
      n++;
    }
  });
  ctx._lastModel.exactDupDecisions.forEach(ed => {
    if (!ed.stockConflict) {
      ctx.exactDupChoices[ed.groupKey] = { mode: "merge" };
      n++;
    }
  });
  if (n) refreshReviewTarget(target);
  else notify("Aucun doublon évident à fusionner dans un même magasin.");
}

function onGenBuyToggle(itemKey, on) {
  if (!pendingReview) return;
  pendingReview.buyOverrides[itemKey] = !!on;
  renderGenReview(true);
}

function onGenStockToggle(itemKey, on) {
  if (!pendingReview) return;
  pendingReview.stockOverrides[itemKey] = !!on;
  renderGenReview(true);
}

function buildReviewIssuesHtml(model, target) {
  const {
    problemDecisions, multiStoreDecisions, nameDecisions,
    exactDupDecisions, variantDecisions, multiDecisions, aisleDecisions
  } = model;
  const parts = [];
  const t = escA(target);

  const hasExactSame = nameDecisions.some(nd => nd.sameStore && nd.kind === "exact" && !nd.stockConflict)
    || exactDupDecisions.some(ed => !ed.stockConflict);
  if (hasExactSame) {
    parts.push(`<div class="flex flex-wrap items-center justify-between gap-2 bg-purple-50 border border-purple-200 rounded-xl px-3 py-2 text-[11px]">
      <span class="font-semibold text-purple-900">Rien n'est fusionné sans votre accord.</span>
      <button type="button" onclick="mergeAllExactSameStore('${t}')" class="px-2.5 py-1 rounded-lg bg-purple-600 text-white font-bold hover:bg-purple-700 shrink-0">⚡ Fusionner les doublons évidents (même magasin)</button>
    </div>`);
  }

  if (problemDecisions.length) {
    parts.push(`<div class="space-y-1.5">
      <div class="text-[10px] font-black uppercase text-rose-700">🩺 Anomalies dans les ingrédients à acheter (${problemDecisions.length})</div>
      ${problemDecisions.map(pd => {
        const srcTxt = pd.sources.length ? pd.sources.join(" • ") : "";
        const fixUnitOpts = ["pièce(s)", "g", "ml", "c. à s.", "c. à c.", "boîte(s)", "sachet(s)", "paquet(s)", "tranche(s)", "gousse(s)", "brique(s)", "pot(s)"];
        const curUnit = pd.fix.unit || pd.rawUnit;
        if (!fixUnitOpts.includes(curUnit)) fixUnitOpts.unshift(curUnit);
        const fixSummary = pd.hasSuggest ? `${String(pd.fix.qty).replace(".", ",")} ${pd.fix.unit} ${pd.fix.name}` : "Modifier";
        return `<div class="bg-rose-50/60 border border-rose-200 rounded-xl p-2.5 space-y-1.5 text-xs">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="text-[9px] font-black uppercase px-1.5 py-0.5 rounded-full bg-rose-200 text-rose-900">${escH(pd.badge)}</span>
              <span class="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-white border border-stone-200 text-stone-600">${storeStyle(pd.store).emoji} ${escH(pd.store)}</span>
              <span class="font-extrabold text-stone-900 break-words">${escH(pd.rawName)}</span>
              <span class="text-[10px] font-bold text-stone-500">(${escH(fmtReviewQty(pd.rawQty, pd.rawUnit))})</span>
            </div>
            <div class="text-[10px] text-rose-800 mt-0.5">${escH(pd.reason)}${srcTxt ? ` • <span class="text-stone-500">${escH(srcTxt)}</span>` : ""}</div>
          </div>
          <div class="flex flex-wrap gap-1.5">
            <button type="button" onclick="setReviewLineAction('${t}', ${pd.rawIdx}, 'keep')" class="px-2 py-1 rounded-lg text-[10px] font-bold border ${pd.action === "keep" ? "bg-stone-800 text-white border-stone-800" : "bg-white text-stone-700 border-stone-200 hover:bg-stone-100"}">Garder tel quel</button>
            <button type="button" onclick="setReviewLineAction('${t}', ${pd.rawIdx}, 'drop')" class="px-2 py-1 rounded-lg text-[10px] font-bold border ${pd.action === "drop" ? "bg-rose-600 text-white border-rose-700" : "bg-white text-rose-700 border-rose-200 hover:bg-rose-100"}">🗑 Retirer</button>
            <button type="button" onclick="setReviewLineAction('${t}', ${pd.rawIdx}, 'fix')" class="px-2 py-1 rounded-lg text-[10px] font-bold border ${pd.action === "fix" ? "bg-emerald-600 text-white border-emerald-700" : "bg-white text-emerald-800 border-emerald-200 hover:bg-emerald-50"}">✏️ Corriger${pd.hasSuggest ? ` → ${escH(fixSummary.slice(0, 42))}` : ""}</button>
          </div>
          ${pd.action === "fix" ? `<div class="flex flex-wrap items-center gap-1.5 pt-1">
            <input type="number" step="any" min="0.01" value="${escH(pd.fix.qty)}" onchange="setReviewLineFixField('${t}', ${pd.rawIdx}, 'qty', this.value)" class="w-16 px-1.5 py-1 border border-emerald-300 rounded-lg text-[11px] font-bold bg-white text-center">
            <select onchange="setReviewLineFixField('${t}', ${pd.rawIdx}, 'unit', this.value)" class="px-1.5 py-1 border border-emerald-300 rounded-lg text-[11px] font-bold bg-white">
              ${fixUnitOpts.map(u => `<option value="${escH(u)}" ${u === curUnit ? "selected" : ""}>${escH(u)}</option>`).join("")}
            </select>
            <input type="text" value="${escH(pd.fix.name)}" onchange="setReviewLineFixField('${t}', ${pd.rawIdx}, 'name', this.value)" class="flex-1 min-w-[130px] px-2 py-1 border border-emerald-300 rounded-lg text-[11px] font-bold bg-white">
          </div>` : ""}
        </div>`;
      }).join("")}
    </div>`);
  }

  if (multiStoreDecisions.length) {
    parts.push(`<div class="space-y-1.5">
      <div class="text-[10px] font-black uppercase text-sky-700">🏪 Même produit réparti sur plusieurs magasins (${multiStoreDecisions.length})</div>
      ${multiStoreDecisions.map(ms => {
        const nk = escA(ms.normKey);
        return `<div class="bg-sky-50/70 border ${ms.mode !== "separate" ? "border-sky-400" : "border-sky-200"} rounded-xl p-2.5 space-y-1.5 text-xs">
          <div class="flex flex-wrap items-center justify-between gap-1">
            <span class="font-extrabold text-sky-950">${escH(ms.name)}</span>
            <div class="flex flex-wrap gap-1">${ms.byStoreSummary.map(s => `<span class="text-[10px] font-bold bg-white border border-sky-200 rounded-md px-1.5 py-0.5">${storeStyle(s.store).emoji} ${escH(s.store)} : ${escH(s.lines)}${s.checked ? " ✓" : ""}</span>`).join("")}</div>
          </div>
          ${ms.stockConflict ? `<div class="text-[10px] font-bold text-amber-800">⚠️ Une ligne est déjà cochée (au stock) : gardez séparé ou décochez-la d'abord.</div>` : ""}
          <div class="flex flex-wrap gap-1.5">
            <button type="button" onclick="setReviewStoreMerge('${t}', '${nk}', 'separate')" class="px-2 py-1 rounded-lg text-[10px] font-bold border ${ms.mode === "separate" ? "bg-stone-800 text-white border-stone-800" : "bg-white text-stone-700 border-stone-200 hover:bg-stone-100"}">Garder réparti</button>
            ${!ms.stockConflict ? ms.stores.map(stName => `<button type="button" onclick="setReviewStoreMerge('${t}', '${nk}', '${escA(stName)}')" class="px-2 py-1 rounded-lg text-[10px] font-bold border ${ms.mode === stName ? "bg-sky-600 text-white border-sky-700" : "bg-white text-sky-800 border-sky-200 hover:bg-sky-100"}">Tout chez ${storeStyle(stName).emoji} ${escH(stName)}</button>`).join("") : ""}
          </div>
          ${ms.mode !== "separate" && target === "gen" ? `<label class="inline-flex items-center gap-1.5 text-[10px] font-semibold text-sky-800 cursor-pointer">
            <input type="checkbox" ${ms.remember ? "checked" : ""} onchange="setReviewStoreRemember('${t}', '${nk}', this.checked)" class="accent-sky-600 w-3.5 h-3.5">
            Mémoriser ${escH(ms.mode)} pour les prochaines courses
          </label>` : ""}
        </div>`;
      }).join("")}
    </div>`);
  }

  if (nameDecisions.length) {
    parts.push(`<div class="space-y-1.5">
      <div class="text-[10px] font-black uppercase text-purple-700">🧬 Doublons &amp; noms différents détectés (${nameDecisions.length})</div>
      ${nameDecisions.map(nd => {
        const gid = escA(nd.groupId);
        const tagBg = !nd.sameStore ? "bg-sky-200 text-sky-900" : (nd.kind === "exact" ? "bg-purple-200 text-purple-900" : (nd.kind === "typo" ? "bg-amber-200 text-amber-900" : "bg-stone-200 text-stone-700"));
        const tagTxt = !nd.sameStore ? "Multi-magasins" : (nd.kind === "exact" ? "Doublon évident" : (nd.kind === "typo" ? "Faute possible" : "Nom proche"));
        const memberLines = nd.members.map(m => {
          const qtys = m.items.map(x => `${fmtReviewQty(x.qty, x.unit)} • ${x.store}${x.checked ? " ✓" : ""}`).join(" + ");
          return `<span class="inline-flex items-center gap-1 bg-white border border-purple-100 rounded-md px-1.5 py-0.5"><strong>${escH(m.name)}</strong> <span class="text-stone-500">(${escH(qtys)})</span></span>`;
        }).join(" ");
        return `<div class="bg-purple-50/60 border ${nd.mode === "merge" ? "border-purple-400" : "border-stone-200"} rounded-xl p-2.5 space-y-1.5 text-xs">
          <div class="flex flex-wrap items-center justify-between gap-1">
            <span class="text-[9px] font-black uppercase px-1.5 py-0.5 rounded-full ${tagBg}">${tagTxt}</span>
            <span class="text-[10px] text-purple-800">${escH(nd.reason)}</span>
          </div>
          <div class="flex flex-wrap gap-1 text-[10px]">${memberLines}</div>
          ${nd.stockConflict ? `<div class="text-[10px] font-bold text-amber-800">⚠️ Une ligne est déjà cochée (au stock) : fusion bloquée pour éviter une erreur de stock.</div>` : ""}
          <div class="flex flex-wrap items-center gap-1.5">
            <button type="button" onclick="setReviewNameMerge('${t}', '${gid}', 'separate')" class="px-2 py-1 rounded-lg text-[10px] font-bold border ${nd.mode === "separate" ? "bg-stone-800 text-white border-stone-800" : "bg-white text-stone-700 border-stone-200 hover:bg-stone-100"}">Garder séparés</button>
            ${!nd.stockConflict ? (nd.sameStore
              ? `<button type="button" onclick="setReviewNameMerge('${t}', '${gid}', 'merge')" class="px-2 py-1 rounded-lg text-[10px] font-bold border ${nd.mode === "merge" ? "bg-purple-600 text-white border-purple-700" : "bg-white text-purple-800 border-purple-200 hover:bg-purple-100"}">Fusionner →</button>`
              : nd.stores.map(stName => `<button type="button" onclick="setReviewNameMerge('${t}', '${gid}', 'merge', '${escA(stName)}')" class="px-2 py-1 rounded-lg text-[10px] font-bold border ${nd.mode === "merge" && nd.targetStore === stName ? "bg-purple-600 text-white border-purple-700" : "bg-white text-purple-800 border-purple-200 hover:bg-purple-100"}">Fusionner chez ${escH(stName)} →</button>`).join("")
            ) : ""}
            <input type="text" value="${escH(nd.canonical)}" onchange="setReviewNameCanonical('${t}', '${gid}', this.value)" onclick="event.stopPropagation()" class="flex-1 min-w-[110px] px-2 py-1 border border-purple-200 rounded-lg text-[11px] font-bold bg-white outline-none focus:border-purple-500">
          </div>
          ${nd.mode === "merge" && target === "gen" ? `<label class="inline-flex items-center gap-1.5 text-[10px] font-semibold text-purple-800 cursor-pointer">
            <input type="checkbox" ${nd.remember ? "checked" : ""} onchange="setReviewNameRemember('${t}', '${gid}', this.checked)" class="accent-purple-600 w-3.5 h-3.5">
            Mémoriser cet alias pour les prochaines courses
          </label>` : ""}
        </div>`;
      }).join("")}
    </div>`);
  }

  if (exactDupDecisions.length) {
    parts.push(`<div class="space-y-1.5">
      <div class="text-[10px] font-black uppercase text-emerald-800">👯 Doublons exacts dans le même magasin (${exactDupDecisions.length})</div>
      ${exactDupDecisions.map(ed => {
        const gk = escA(ed.groupKey);
        const linesDesc = ed.items.map(x => `${fmtReviewQty(x.qty, x.unit)}${x.aisle ? " (" + x.aisle + ")" : ""}${x.checked ? " ✓" : ""}`).join(" + ");
        return `<div class="bg-emerald-50/70 border ${ed.mode === "merge" ? "border-emerald-400" : "border-emerald-200"} rounded-xl p-2.5 space-y-1.5 text-xs">
          <div class="flex flex-wrap items-center justify-between gap-1">
            <span class="font-extrabold text-emerald-950">${escH(ed.name)}${ed.variant ? ` <span class="text-[10px] text-cyan-700">(${escH(ed.variant)})</span>` : ""}</span>
            <span class="text-[10px] font-bold text-stone-600">${storeStyle(ed.store).emoji} ${escH(ed.store)} • ${escH(linesDesc)}</span>
          </div>
          ${ed.stockConflict ? `<div class="text-[10px] font-bold text-amber-800">⚠️ Une ligne est déjà cochée (au stock) : gardez séparé ou décochez-la d'abord.</div>` : ""}
          <div class="flex flex-wrap gap-1.5">
            <button type="button" onclick="setReviewExactDup('${t}', '${gk}', 'separate')" class="px-2 py-1 rounded-lg text-[10px] font-bold border ${ed.mode === "separate" ? "bg-stone-800 text-white border-stone-800" : "bg-white text-stone-700 border-stone-200 hover:bg-stone-100"}">Garder séparés</button>
            ${!ed.stockConflict ? `<button type="button" onclick="setReviewExactDup('${t}', '${gk}', 'merge')" class="px-2 py-1 rounded-lg text-[10px] font-bold border ${ed.mode === "merge" ? "bg-emerald-600 text-white border-emerald-700" : "bg-white text-emerald-800 border-emerald-200 hover:bg-emerald-50"}">Fusionner → ${escH(fmtReviewQty(ed.totalQty, ed.unit))}</button>` : ""}
          </div>
        </div>`;
      }).join("")}
    </div>`);
  }

  if (variantDecisions.length) {
    parts.push(`<div class="space-y-1.5">
      <div class="text-[10px] font-black uppercase text-cyan-800">📦 Conditionnements différents (même magasin) (${variantDecisions.length})</div>
      ${variantDecisions.map(vd => {
        const gk = escA(vd.groupKey);
        return `<div class="bg-cyan-50/60 border border-cyan-200 rounded-xl p-2.5 space-y-1.5 text-xs">
          <div class="flex flex-wrap items-center justify-between gap-1">
            <span class="font-extrabold text-cyan-950">${escH(vd.name)}</span>
            <span class="text-[10px] font-bold text-cyan-800">${storeStyle(vd.store).emoji} ${escH(vd.store)} • ${vd.items.map(x => `${fmtReviewQty(x.qty, x.unit)} [${x.variant || "sans précision"}]`).join(" + ")}</span>
          </div>
          ${vd.stockConflict ? `<div class="text-[10px] font-bold text-amber-800">⚠️ Une ligne est déjà cochée (au stock) : fusion bloquée.</div>` : ""}
          <div class="flex flex-wrap gap-1.5">
            <button type="button" onclick="setReviewVariantChoice('${t}', '${gk}', 'separate')" class="px-2 py-1 rounded-lg text-[10px] font-bold border ${vd.mode === "separate" ? "bg-stone-800 text-white border-stone-800" : "bg-white text-stone-700 border-stone-200"}">Garder séparés</button>
            ${!vd.stockConflict ? vd.variants.map(v => {
              const val = v || "__none__";
              const lbl = v ? v : "Sans précision";
              return `<button type="button" onclick="setReviewVariantChoice('${t}', '${gk}', '${escA(val)}')" class="px-2 py-1 rounded-lg text-[10px] font-bold border ${vd.mode === val ? "bg-cyan-600 text-white border-cyan-700" : "bg-white text-cyan-800 border-cyan-200 hover:bg-cyan-100"}">Fusionner (${escH(lbl)}) → ${escH(fmtReviewQty(vd.totalQty, vd.unit))}</button>`;
            }).join("") : ""}
          </div>
        </div>`;
      }).join("")}
    </div>`);
  }

  if (multiDecisions.length) {
    parts.push(`<div class="space-y-1.5">
      <div class="text-[10px] font-black uppercase text-indigo-700">🔄 Unités différentes (même magasin) (${multiDecisions.length})</div>
      ${multiDecisions.map(d => {
        const sepLabel = d.items.map(x => fmtReviewQty(x.qty, x.unit)).join(" + ");
        const factorInputsHtml = d.factorSpecs.map(sp => {
          const sf = escA(sp.saveField || "");
          const pu = escA(sp.packUnit || "");
          const pw = escA(sp.packWord || "");
          const gk = escA(d.groupKey);
          const ek = escA(d.effKey);
          const pk = escA(sp.pairKey);
          return `<label class="inline-flex items-center gap-1 bg-white border border-indigo-100 rounded-lg px-1.5 py-0.5">
            <span>${escH(sp.label)}</span>
            <input type="number" step="any" min="0.01" value="${sp.value}" onchange="setGenMultiFactor('${gk}', '${ek}', '${pk}', this.value, '${sf}', '${pu}', '${pw}', '${t}')" class="w-12 text-center font-bold text-indigo-900 outline-none bg-stone-50 rounded">
            <span>${escH(sp.unit)}</span>
          </label>`;
        }).join("");
        return `<div class="bg-indigo-50/60 border border-indigo-200 rounded-xl p-2.5 space-y-1.5 text-xs">
          <div class="flex flex-wrap items-center justify-between gap-1">
            <span class="font-extrabold text-indigo-950">${escH(d.name)}</span>
            <span class="text-[10px] font-bold text-indigo-700">${storeStyle(d.store).emoji} ${escH(d.store)} • ${escH(sepLabel)}</span>
          </div>
          ${d.stockConflict ? `<div class="text-[10px] font-bold text-amber-800">⚠️ Une ligne est déjà cochée (au stock) : fusion bloquée.</div>` : ""}
          ${d.ambiguousPiece ? `<div class="text-[10px] text-amber-800 font-semibold">⚠️ « pièce(s) » peut désigner 1 paquet/brique/pot — ajustez la valeur ci-dessous si besoin.</div>` : ""}
          <div class="flex flex-wrap gap-1.5">
            <button type="button" onclick="setGenMultiChoice('${escA(d.groupKey)}', 'separate', '${t}')" class="px-2 py-1 rounded-lg text-[10px] font-bold border ${d.mode === "separate" ? "bg-stone-800 text-white border-stone-800" : "bg-white text-stone-700 border-stone-200 hover:bg-stone-100"}">Garder séparé</button>
            ${!d.stockConflict ? d.feasibleOptions.map(o => `<button type="button" onclick="setGenMultiChoice('${escA(d.groupKey)}', '${escA(o.targetUnit)}', '${t}')" class="px-2 py-1 rounded-lg text-[10px] font-bold border ${d.mode === o.targetUnit ? "bg-indigo-600 text-white border-indigo-700" : "bg-white text-indigo-800 border-indigo-200 hover:bg-indigo-100"}">Fusionner → ${escH(o.labelTxt)}</button>`).join("") : ""}
          </div>
          ${factorInputsHtml ? `<div class="flex flex-wrap items-center gap-2 pt-0.5 text-[10px] text-stone-600">${factorInputsHtml}</div>` : ""}
        </div>`;
      }).join("")}
    </div>`);
  }

  if (aisleDecisions.length) {
    parts.push(`<div class="space-y-1.5">
      <div class="text-[10px] font-black uppercase text-stone-600">🏷️ Rayons différents à trancher (${aisleDecisions.length})</div>
      ${aisleDecisions.map(ad => `<div class="bg-white border border-stone-300 rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-1.5 text-xs">
        <span class="font-extrabold text-stone-800">${escH(ad.name)} <span class="text-[10px] text-stone-500">(${escH(ad.store)})</span></span>
        <div class="flex flex-wrap gap-1">
          ${ad.candidates.map(c => `<button type="button" onclick="setReviewAisleChoice('${t}', '${escA(ad.aisleKey)}', '${escA(c)}')" class="px-2 py-1 rounded-lg text-[10px] font-bold border ${ad.chosen === c ? "bg-stone-800 text-white border-stone-800" : "bg-stone-50 text-stone-700 border-stone-200"}">${escH(c)}</button>`).join("")}
        </div>
      </div>`).join("")}
    </div>`);
  }

  return parts.join("");
}

function renderGenReviewStep1(listEl) {
  const flt = pendingReview.step1Filter || "all";
  const autoCount = pendingReview.rawItems.filter(it => it._prefSource === "auto").length;
  const pills = [
    `<button type="button" onclick="setGenStep1Filter('all')" class="px-2.5 py-1 rounded-lg text-[10px] font-bold border ${flt === "all" ? "bg-stone-800 text-white border-stone-800" : "bg-white text-stone-600 border-stone-200"}">Tous (${pendingReview.rawItems.length})</button>`,
    `<button type="button" onclick="setGenStep1Filter('auto')" class="px-2.5 py-1 rounded-lg text-[10px] font-bold border ${flt === "auto" ? "bg-amber-600 text-white border-amber-700" : "bg-amber-50 text-amber-900 border-amber-200"}">Non mémorisés (${autoCount})</button>`
  ].concat(stores.map(s => {
    const c = pendingReview.rawItems.filter(it => it.store === s).length;
    return `<button type="button" onclick="setGenStep1Filter('${escA(s)}')" class="px-2.5 py-1 rounded-lg text-[10px] font-bold border ${flt === s ? "bg-orange-500 text-white border-orange-600" : "bg-white text-stone-600 border-stone-200"}">${storeStyle(s).emoji} ${escH(s)} (${c})</button>`;
  }));

  const parts = [
    `<div class="bg-orange-50/70 border border-orange-200 rounded-xl px-3 py-2 text-[11px] text-orange-950">
      <strong>Étape 1 :</strong> vérifiez d'abord dans quel magasin vous achetez chaque produit. L'étape <strong>2. Harmoniser</strong> recalculera ensuite les doublons, unités et arrondis <em>par magasin</em>.
    </div>`,
    `<div class="flex flex-wrap gap-1.5">${pills.join("")}</div>`
  ];

  const itemsShown = pendingReview.rawItems.filter(it => {
    if (flt === "auto") return it._prefSource === "auto";
    if (flt !== "all") return it.store === flt;
    return true;
  });

  if (!itemsShown.length) {
    parts.push(`<div class="text-xs text-stone-400 italic text-center py-6 bg-white rounded-xl border border-stone-200">Aucun article pour ce filtre.</div>`);
  } else {
    stores.forEach(stName => {
      const group = itemsShown.filter(it => it.store === stName);
      if (!group.length) return;
      const st = storeStyle(stName);
      parts.push(`<section class="bg-white border ${st.border} rounded-xl overflow-hidden">
        <div class="${st.head} px-3 py-2 flex items-center justify-between text-xs font-extrabold">
          <span>${st.emoji} ${escH(stName)}</span>
          <span class="bg-white/80 text-stone-800 px-2 py-0.5 rounded-full text-[10px]">${group.length} ligne(s)</span>
        </div>
        <div class="divide-y divide-stone-100">
          ${group.map(it => {
            const stOpts = stores.map(s => `<option value="${escH(s)}" ${s === it.store ? "selected" : ""}>${escH(s)}</option>`).join("");
            const aisleList = aislesConfig[it.store] || ["Autres"];
            const aisleOpts = aisleList.map((a, idx) => `<option value="${escH(a)}" ${a === it.aisle ? "selected" : ""}>${idx + 1}. ${escH(a)}</option>`).join("");
            const badge = it._prefSource === "auto"
              ? `<span class="text-[9px] font-black px-1.5 py-0.2 rounded-full bg-amber-100 text-amber-800 border border-amber-200">deviné</span>`
              : (it._prefSource === "edited" ? `<span class="text-[9px] font-black px-1.5 py-0.2 rounded-full bg-emerald-100 text-emerald-800">modifié</span>` : "");
            return `<div class="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-1.5 font-extrabold text-stone-900">
                  <span>${escH(it.name)}</span>
                  <span class="text-orange-700 font-black">${escH(fmtReviewQty(it.qty, it.unit))}</span>
                  ${it.variant ? `<span class="text-[10px] font-bold text-cyan-700">📦 ${escH(it.variant)}</span>` : ""}
                  ${it.checked ? `<span class="text-[9px] font-black px-1.5 py-0.2 rounded-full bg-emerald-100 text-emerald-800">déjà coché ✓</span>` : ""}
                  ${badge}
                </div>
                ${(it.sources || []).length ? `<div class="text-[10px] text-stone-400 truncate">${escH(it.sources.join(" • "))}</div>` : ""}
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <select onchange="setGenRawItemStore(${it._rawIdx}, this.value)" class="px-2 py-1 border border-stone-200 rounded-lg text-[11px] font-bold bg-stone-50">${stOpts}</select>
                <select onchange="setGenRawItemAisle(${it._rawIdx}, this.value)" class="px-2 py-1 border border-stone-200 rounded-lg text-[11px] bg-stone-50 max-w-[130px]">${aisleOpts}</select>
              </div>
            </div>`;
          }).join("")}
        </div>
      </section>`);
    });
  }

  listEl.innerHTML = parts.join("");
}

function renderGenReviewStep2(listEl, model) {
  const {
    problemDecisions, multiStoreDecisions, nameDecisions,
    exactDupDecisions, variantDecisions, multiDecisions, aisleDecisions,
    roundDecisions, packDecisions
  } = model;
  const parts = [];

  const pills = [];
  if (problemDecisions.length) pills.push(`<span class="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-200">🩺 ${problemDecisions.length} anomalie(s)</span>`);
  if (multiStoreDecisions.length) pills.push(`<span class="px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 border border-sky-200">🏪 ${multiStoreDecisions.length} multi-magasins</span>`);
  if (nameDecisions.length) pills.push(`<span class="px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 border border-purple-200">🧬 ${nameDecisions.length} nom(s) proche(s)</span>`);
  if (exactDupDecisions.length) pills.push(`<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">👯 ${exactDupDecisions.length} doublon(s) exact(s)</span>`);
  if (variantDecisions.length) pills.push(`<span class="px-2 py-0.5 rounded-full bg-cyan-100 text-cyan-800 border border-cyan-200">📦 ${variantDecisions.length} conditionnement(s)</span>`);
  if (multiDecisions.length) pills.push(`<span class="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 border border-indigo-200">🔄 ${multiDecisions.length} unité(s) mixte(s)</span>`);
  if (aisleDecisions.length) pills.push(`<span class="px-2 py-0.5 rounded-full bg-stone-200 text-stone-800 border border-stone-300">🏷️ ${aisleDecisions.length} rayon(s)</span>`);
  if (roundDecisions.length) pills.push(`<span class="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-200">⚖️ ${roundDecisions.length} arrondi(s)</span>`);

  if (pills.length) {
    parts.push(`<div class="flex flex-wrap items-center gap-1.5 text-[10px] font-black pb-1">${pills.join("")}</div>`);
  } else {
    parts.push(`<div class="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-3 py-2 text-xs font-bold">✅ Aucun doublon, conflit entre magasins ni anomalie détecté ! Vous pouvez passer à l'étape 3.</div>`);
  }

  const issuesHtml = buildReviewIssuesHtml(model, "gen");
  if (issuesHtml) {
    parts.push(`<div class="space-y-2.5">${issuesHtml}</div>`);
    if (problemDecisions.length || nameDecisions.some(n => n.mode === "merge")) {
      parts.push(`<label class="flex items-center gap-2 text-[10px] font-bold text-stone-600 bg-white border border-stone-200 rounded-xl px-2.5 py-1.5 cursor-pointer">
        <input type="checkbox" ${pendingReview.applyFixesToMeals ? "checked" : ""} onchange="if(pendingReview) pendingReview.applyFixesToMeals = this.checked" class="accent-purple-600 w-3.5 h-3.5">
        Appliquer aussi les corrections / renommages dans les recettes (sinon liste de courses uniquement)
      </label>`);
    }
  }

  if (roundDecisions.length) {
    parts.push(`<div class="space-y-1.5 pt-2 border-t border-stone-200">
      <div class="text-[10px] font-black uppercase text-amber-800">⚖️ Arrondis par repas vs cumul (par magasin) (${roundDecisions.length})</div>
      ${roundDecisions.map(rd => {
        const gapNote = rd.maxDayGap !== null && rd.maxDayGap > 0 ? ` — ${rd.maxDayGap} j d'écart` : "";
        const cumulLabel = rd.hasPerMealSplit ? "Cumul (entame)" : "Arrondir";
        return `<div class="bg-amber-50/70 border border-amber-300 rounded-xl p-2.5 space-y-1.5 text-xs">
          <div class="flex flex-wrap items-center justify-between gap-1">
            <span class="font-extrabold text-amber-950">${escH(rd.name)} <span class="text-[10px] font-semibold text-amber-800">(${escH(String(rd.exactQty).replace(".", ","))} ${escH(rd.unit)} • ${escH(rd.store)})</span></span>
            ${rd.hasPerMealSplit && rd.recommended === "per_meal" ? `<span class="text-[9px] font-black px-1.5 py-0.2 rounded-full bg-amber-200 text-amber-950">recommandé : ${rd.perMealCeil}</span>` : ""}
          </div>
          ${rd.breakdown.length ? `<div class="text-[10px] text-stone-600">${escH(rd.breakdown.join(" • "))}${escH(gapNote)}</div>` : ""}
          <div class="flex flex-wrap gap-1.5">
            ${rd.hasPerMealSplit ? `<button type="button" onclick="setGenRoundChoice('${escA(rd.itemKey)}', '${escA(rd.effKey)}', 'per_meal')" class="px-2 py-1 rounded-lg text-[10px] font-bold border ${rd.mode === "per_meal" ? "bg-amber-600 text-white border-amber-700" : "bg-white text-amber-900 border-amber-200 hover:bg-amber-100"}">Par repas : ${rd.perMealCeil} ${escH(rd.unit)}</button>` : ""}
            ${(rd.hasFractionalTotal || rd.hasPerMealSplit) ? `<button type="button" onclick="setGenRoundChoice('${escA(rd.itemKey)}', '${escA(rd.effKey)}', 'sum_ceil')" class="px-2 py-1 rounded-lg text-[10px] font-bold border ${rd.mode === "sum_ceil" ? "bg-emerald-600 text-white border-emerald-700" : "bg-white text-emerald-800 border-emerald-200 hover:bg-emerald-50"}">${cumulLabel} : ${rd.sumCeil} ${escH(rd.unit)}</button>` : ""}
            ${rd.hasFractionalTotal ? `<button type="button" onclick="setGenRoundChoice('${escA(rd.itemKey)}', '${escA(rd.effKey)}', 'exact')" class="px-2 py-1 rounded-lg text-[10px] font-bold border ${rd.mode === "exact" ? "bg-stone-800 text-white border-stone-800" : "bg-white text-stone-600 border-stone-200 hover:bg-stone-100"}">Exact : ${escH(String(rd.exactQty).replace(".", ","))} ${escH(rd.unit)}</button>` : ""}
          </div>
        </div>`;
      }).join("")}
    </div>`);
  }

  if (packDecisions.length) {
    parts.push(`<details ${pendingReview.packPanelOpen ? "open" : ""} ontoggle="if(pendingReview) pendingReview.packPanelOpen = this.open" class="bg-cyan-50/40 border border-cyan-200 rounded-xl p-2.5 text-xs">
      <summary class="font-black uppercase text-[10px] text-cyan-800 cursor-pointer select-none">📦 Convertir en conditionnements magasin (${packDecisions.length} proposition(s) — optionnel)</summary>
      <div class="mt-2 space-y-1.5">
        ${packDecisions.map(pd => {
          const packSummary = `${pd.packCount} × ${pd.packLabel} ${formatPackSizeShort(pd.size, pd.unit)}`;
          const plusTxt = pd.surplus > 0.01 ? ` (+${fmtReviewQty(pd.surplus, pd.unit)})` : " (exact)";
          return `<div class="bg-white border border-cyan-200 rounded-xl p-2 flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
            <div class="min-w-0 flex-1">
              <div class="font-extrabold text-stone-900 flex flex-wrap items-center gap-1">
                <span>${escH(pd.name)}</span>
                <span class="text-[9px] text-stone-500">(${escH(pd.store)})</span>
                ${pd.fromStock ? `<span class="text-[9px] px-1.5 py-0.2 rounded-full bg-cyan-100 text-cyan-800 font-black">format stock</span>` : ""}
              </div>
              <div class="flex flex-wrap items-center gap-1 text-[10px] text-stone-500 mt-0.5">
                <span>Besoin : <strong>${fmtReviewQty(pd.rawQty, pd.unit)}</strong></span>
                <span>• Taille ${escH(pd.packLabel)} :</span>
                <input type="number" step="any" min="1" value="${pd.size}" onchange="setGenPackSize('${escA(pd.itemKey)}', '${escA(pd.effKey)}', this.value, '${escA(pd.packWord)}', '${escA(pd.packLabel)}', '${escA(pd.unit)}')" class="w-12 text-center font-bold border border-stone-200 rounded px-1 bg-stone-50">
                <span>${escH(pd.unit)}</span>
              </div>
            </div>
            <div class="flex gap-1 shrink-0">
              <button type="button" onclick="setGenPackChoice('${escA(pd.itemKey)}', '${escA(pd.effKey)}', false, '${escA(pd.packWord)}', '${escA(pd.packLabel)}', ${pd.size}, '${escA(pd.unit)}')" class="px-2 py-1 rounded-lg text-[10px] font-bold border ${!pd.enabled ? "bg-stone-800 text-white border-stone-800" : "bg-white text-stone-600 border-stone-200"}">Exact</button>
              <button type="button" onclick="setGenPackChoice('${escA(pd.itemKey)}', '${escA(pd.effKey)}', true, '${escA(pd.packWord)}', '${escA(pd.packLabel)}', ${pd.size}, '${escA(pd.unit)}')" class="px-2 py-1 rounded-lg text-[10px] font-bold border ${pd.enabled ? "bg-cyan-600 text-white border-cyan-700" : "bg-cyan-50 text-cyan-800 border-cyan-200 hover:bg-cyan-100"}">${escH(packSummary)}${escH(plusTxt)}</button>
            </div>
          </div>`;
        }).join("")}
      </div>
    </details>`);
  }

  listEl.innerHTML = parts.join("");
}

function renderGenReviewStep3(listEl, effectiveItems) {
  const parts = [`<div class="bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 text-[11px] text-emerald-950">
    <strong>Étape 3 :</strong> aperçu final par magasin et rayon avec <strong>stock partagé</strong> (un produit en stock n'est jamais déduit deux fois). Décochez ce que vous ne voulez pas acheter.
  </div>`];

  stores.forEach(stName => {
    const storeItems = effectiveItems.filter(it => it.store === stName);
    if (!storeItems.length) return;
    const st = storeStyle(stName);
    const order = aislesConfig[stName] || [];
    const grouped = {};
    storeItems.forEach(it => {
      const a = order.includes(it.aisle) ? it.aisle : "Autres";
      (grouped[a] = grouped[a] || []).push(it);
    });
    const sortedAisles = [...order, ...(order.includes("Autres") ? [] : ["Autres"])].filter(a => grouped[a] && grouped[a].length);

    parts.push(`<section class="bg-white border ${st.border} rounded-xl overflow-hidden">
      <div class="${st.head} px-3 py-2 flex items-center justify-between text-xs font-extrabold">
        <span>${st.emoji} ${escH(stName)}</span>
        <span class="bg-white/80 text-stone-800 px-2 py-0.5 rounded-full text-[10px]">${storeItems.filter(x => x._buy).length} / ${storeItems.length} à acheter</span>
      </div>
      <div class="p-2.5 space-y-2.5">
        ${sortedAisles.map(aisle => `<div class="space-y-1.5">
          <div class="text-[10px] font-black uppercase text-stone-500 border-b border-stone-100 pb-0.5">${escH(aisle)}</div>
          ${grouped[aisle].map(it => {
            const hasExact = it._stockTotal > 0;
            const hasNear = it._nearStock && it._nearStock.length > 0;
            const nearTxt = hasNear ? it._nearStock.map(s => {
              const f = defaultConversionFactor(it.name, it.normKey, s.unit, it.unit);
              const eq = (f && s.unit !== it.unit && f > 0) ? ` ≈ ${fmtReviewQty(roundNiceQty(s.qty * f, it.unit), it.unit)}` : "";
              return `${s.name} (${fmtStockQty(s)}${eq})`;
            }).join(", ") : "";
            const metaNotes = [];
            if (it._fixedFrom) metaNotes.push(`corrigé depuis « ${it._fixedFrom} »`);
            if (it._storeNote) metaNotes.push(`🏪 ${it._storeNote}`);
            if (it._harmNote) metaNotes.push(`🧬 ${it._harmNote}`);
            if (it._variantNote) metaNotes.push(`📦 ${it._variantNote}`);
            if (it._mergedFrom) metaNotes.push(`🔗 ${it._mergedFrom}`);
            if (it._roundNote) metaNotes.push(it._roundNote);
            if (it._packNote) metaNotes.push(`📦 ${it._packNote}`);

            const remBuy = (it._deductStock && hasExact) ? Math.max(0, Math.round((it.qty - it._stockTotal) * 100) / 100) : it.qty;
            return `<div class="flex items-start gap-2 bg-stone-50/50 border ${hasNear && !hasExact ? "border-amber-300 bg-amber-50/30" : (it._harmNote || it._mergedFrom || it._packNote || it._fixedFrom || it._storeNote ? "border-purple-200" : "border-stone-200")} rounded-xl p-2">
              <input type="checkbox" id="gr-buy-${it.reviewId}" ${it._buy ? "checked" : ""} onchange="onGenBuyToggle('${escA(it._itemKey)}', this.checked)" class="mt-1 accent-emerald-600 w-4 h-4 shrink-0">
              <div class="flex-1 min-w-0">
                <div class="text-xs font-extrabold text-stone-900 flex flex-wrap items-center gap-1.5">
                  <span>${escH(it.name)}</span>
                  <span class="text-orange-700 font-black">${fmtReviewQty(it.qty, it.unit)}</span>
                  ${it.variant ? `<span class="text-[10px] font-bold text-cyan-700">📦 ${escH(it.variant)}</span>` : ""}
                  ${it.checked ? `<span class="text-[9px] font-black px-1.5 py-0.2 rounded-full bg-emerald-100 text-emerald-800">déjà coché ✓</span>` : ""}
                </div>
                ${metaNotes.length ? `<div class="text-[10px] font-bold text-indigo-700">${escH(metaNotes.join(" • "))}</div>` : ""}
                ${(it.sources || []).length ? `<div class="text-[10px] text-stone-500">${escH(it.sources.join(" • "))}</div>` : ""}
                ${hasExact ? `<div class="text-[10px] font-bold text-cyan-700">🧊 Stock dispo : ${fmtReviewQty(it._stockTotal, it.unit)}${it._stockAlreadyAllocated > 0 ? ` (sur ${fmtReviewQty(it._stockGrossTotal, it.unit)} total, ${fmtReviewQty(it._stockAlreadyAllocated, it.unit)} déjà affecté)` : ""} → reste à acheter : ${fmtReviewQty(remBuy, it.unit)}</div>` : (it._stockGrossTotal > 0 && !it.checked ? `<div class="text-[10px] font-bold text-stone-400">🧊 Stock (${fmtReviewQty(it._stockGrossTotal, it.unit)}) déjà intégralement affecté à une autre enseigne.</div>` : "")}
                ${hasNear ? `<div class="text-[10px] font-bold text-amber-700">💡 Produit proche en stock : ${escH(nearTxt)} (décochez si vous utilisez le stock)</div>` : ""}
              </div>
              ${hasExact ? `<label class="flex items-center gap-1 shrink-0 text-[10px] font-bold text-cyan-700 bg-cyan-50 border border-cyan-200 rounded-lg px-2 py-1"><input type="checkbox" id="gr-stock-${it.reviewId}" ${it._deductStock ? "checked" : ""} onchange="onGenStockToggle('${escA(it._itemKey)}', this.checked)" class="accent-cyan-600 w-3.5 h-3.5">déduire</label>` : ""}
            </div>`;
          }).join("")}
        </div>`).join("")}
      </div>
    </section>`);
  });

  listEl.innerHTML = parts.join("");
}

function renderGenReview(preserveScroll = false) {
  if (!pendingReview) return;
  const listEl = document.getElementById("gen-review-list");
  const prevScroll = (preserveScroll && listEl) ? listEl.scrollTop : 0;

  const model = computeEffectiveReviewModel(pendingReview);
  pendingReview.items = model.effectiveItems;
  pendingReview._lastModel = model;

  const step = pendingReview.step || 1;
  const nIssues = totalHarmIssuesCount(model);
  const nStep2 = nIssues + (model.roundDecisions ? model.roundDecisions.length : 0);
  const autoCount = pendingReview.rawItems.filter(it => it._prefSource === "auto").length;

  const complete = pendingReview.mode !== "replace";
  const curCount = shoppingList.length;
  const subEl = document.getElementById("gen-review-subtitle");
  if (subEl) {
    subEl.textContent = curCount === 0
      ? "1. Répartissez les magasins → 2. Harmonisez → 3. Validez avec stock partagé."
      : (complete
        ? `Mode Compléter : garde les ${curCount} article(s) déjà en liste et ajoute ce qui manque.`
        : `Mode Remplacer : remplace les anciens plats (${curCount} art. en liste) — manuels/récurrents conservés.`);
  }

  const bc = document.getElementById("gr-mode-complete-btn");
  const br = document.getElementById("gr-mode-replace-btn");
  if (bc && br) {
    bc.className = `text-[10px] font-black px-2 py-0.5 rounded-full border ${complete ? "border-emerald-300 bg-emerald-50 text-emerald-700" : "border-stone-200 bg-white text-stone-400"}`;
    br.className = `text-[10px] font-black px-2 py-0.5 rounded-full border ${!complete ? "border-amber-300 bg-amber-50 text-amber-700" : "border-stone-200 bg-white text-stone-400"}`;
  }

  const s1 = document.getElementById("gr-step-btn-1");
  const s2 = document.getElementById("gr-step-btn-2");
  const s3 = document.getElementById("gr-step-btn-3");
  if (s1) {
    s1.textContent = autoCount > 0 ? `1. Magasins (${autoCount} ?)` : "1. Magasins ✓";
    s1.className = `py-1.5 px-2 rounded-xl text-[11px] font-extrabold border transition truncate ${step === 1 ? "border-orange-400 bg-orange-500 text-white" : "border-stone-200 bg-stone-50 text-stone-600 hover:bg-stone-100"}`;
  }
  if (s2) {
    s2.textContent = nStep2 > 0 ? `2. Harmoniser (${nStep2})` : "2. Harmoniser ✓";
    s2.className = `py-1.5 px-2 rounded-xl text-[11px] font-extrabold border transition truncate ${step === 2 ? "border-purple-400 bg-purple-600 text-white" : (nStep2 > 0 ? "border-purple-200 bg-purple-50 text-purple-800 hover:bg-purple-100" : "border-stone-200 bg-stone-50 text-stone-600 hover:bg-stone-100")}`;
  }
  if (s3) {
    s3.textContent = `3. Valider (${model.effectiveItems.length})`;
    s3.className = `py-1.5 px-2 rounded-xl text-[11px] font-extrabold border transition truncate ${step === 3 ? "border-emerald-500 bg-emerald-600 text-white" : "border-stone-200 bg-stone-50 text-stone-600 hover:bg-stone-100"}`;
  }

  const bulkEl = document.getElementById("gen-review-bulk-btns");
  const backBtn = document.getElementById("gr-footer-back-btn");
  const nextBtn = document.getElementById("gr-footer-next-btn");
  const applyBtn = document.getElementById("gr-footer-apply-btn");
  if (bulkEl) bulkEl.classList.toggle("hidden", step !== 3);
  if (backBtn) {
    backBtn.setAttribute("onclick", "stepGenReviewBack()");
    backBtn.textContent = step === 1 ? "Annuler" : (step === 2 ? "← Magasins" : "← Harmoniser");
  }
  if (nextBtn) {
    nextBtn.classList.toggle("hidden", step === 3);
    nextBtn.textContent = step === 1
      ? (nStep2 > 0 ? `Suivant : Harmoniser (${nStep2}) →` : "Suivant : Harmoniser →")
      : "Suivant : Valider →";
  }
  if (applyBtn) applyBtn.classList.toggle("hidden", step !== 3);

  if (listEl) {
    if (step === 1) renderGenReviewStep1(listEl);
    else if (step === 2) renderGenReviewStep2(listEl, model);
    else renderGenReviewStep3(listEl, model.effectiveItems);
    if (preserveScroll) listEl.scrollTop = prevScroll;
  }

  document.getElementById("gen-review-modal").classList.remove("hidden");
}

function grToggleAllBuy(on) {
  if (!pendingReview) return;
  pendingReview.items.forEach(it => { pendingReview.buyOverrides[it._itemKey] = !!on; });
  renderGenReview(true);
}

function grToggleAllStock(on) {
  if (!pendingReview) return;
  pendingReview.items.forEach(it => { pendingReview.stockOverrides[it._itemKey] = !!on; });
  renderGenReview(true);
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

function markHarmAckOnEffective(effectiveItems, sourceItems, sig) {
  if (!sig || !Array.isArray(effectiveItems) || !Array.isArray(sourceItems) || !sourceItems.length) return;
  const rawSet = new Set();
  const idSet = new Set();
  sourceItems.forEach(it => {
    if (!it) return;
    if (it._rawIdx !== undefined && it._rawIdx !== null) rawSet.add(it._rawIdx);
    if (it.id !== undefined && it.id !== null) idSet.add(String(it.id));
    if (Array.isArray(it._mergedIds)) it._mergedIds.forEach(mid => idSet.add(String(mid)));
  });
  effectiveItems.forEach(eff => {
    const hit = (eff._rawIdx !== undefined && rawSet.has(eff._rawIdx))
      || (eff.id !== undefined && idSet.has(String(eff.id)))
      || (Array.isArray(eff._mergedIds) && eff._mergedIds.some(mid => idSet.has(String(mid))));
    if (hit) eff.harmAck = [...new Set([...(eff.harmAck || []), sig])];
  });
}

function applyRecipeFixesAndRenames(model, alsoRenameMeals, recordAcks = false) {
  let nAlias = 0, nMealEdit = 0, nStorePref = 0;
  if (!model) return { nAlias, nMealEdit, nStorePref };
  const effItems = model.effectiveItems || [];

  (model.multiStoreDecisions || []).forEach(ms => {
    if (ms.mode !== "separate" && ms.remember && !ms.stockConflict) {
      const targetAisle = bestAisleForStore(ms.name, ms.mode, "");
      rememberProductPref(ms.name, ms.mode, targetAisle, { deferSave: true, manual: true });
      nStorePref++;
    } else if (recordAcks && ms.mode === "separate") {
      markHarmAckOnEffective(effItems, ms.items, ms.sig);
    }
  });

  (model.nameDecisions || []).forEach(nd => {
    if (nd.mode !== "merge" || !nd.canonical || nd.stockConflict) {
      if (recordAcks && nd.mode === "separate") {
        markHarmAckOnEffective(effItems, nd.items, nd.sig);
      }
      return;
    }
    const variants = nd.members.map(m => m.name).filter(n => n.toLowerCase().trim() !== nd.canonical.toLowerCase().trim());
    if (nd.remember && variants.length) {
      addAliasGroup(nd.canonical, variants);
      nAlias++;
    }
    if (!nd.sameStore && nd.remember && nd.targetStore) {
      const a = bestAisleForStore(nd.canonical, nd.targetStore, "");
      rememberProductPref(nd.canonical, nd.targetStore, a, { deferSave: true, manual: true });
      nStorePref++;
    }
    if (alsoRenameMeals) {
      variants.forEach(v => { renameEverywhere(v, nd.canonical); nMealEdit++; });
    }
  });

  if (recordAcks) {
    (model.problemDecisions || []).forEach(pd => {
      if (pd.action === "keep") {
        markHarmAckOnEffective(effItems, [{ _rawIdx: pd.rawIdx }], pd.sig);
      }
    });
    (model.exactDupDecisions || []).forEach(ed => {
      if (ed.mode === "separate") markHarmAckOnEffective(effItems, ed.items, ed.sig);
    });
    (model.variantDecisions || []).forEach(vd => {
      if (vd.mode === "separate") markHarmAckOnEffective(effItems, vd.items, vd.sig);
    });
    (model.multiDecisions || []).forEach(md => {
      if (md.mode === "separate") markHarmAckOnEffective(effItems, md.items, md.sig);
    });
  }

  if (alsoRenameMeals) {
    (model.problemDecisions || []).forEach(pd => {
      if (pd.action === "drop") {
        const low = pd.rawName.toLowerCase().trim();
        meals.forEach(m => {
          const before = (m.ingredients || []).length;
          m.ingredients = (m.ingredients || []).filter(ing => !(ing && typeof ing.name === "string" && ing.name.trim().toLowerCase() === low));
          if (m.ingredients.length !== before) nMealEdit++;
        });
      } else if (pd.action === "fix" && pd.fix && pd.fix.name) {
        const low = pd.rawName.toLowerCase().trim();
        meals.forEach(m => (m.ingredients || []).forEach(ing => {
          if (ing && typeof ing.name === "string" && ing.name.trim().toLowerCase() === low) {
            ing.name = String(pd.fix.name).trim();
            if (parseFloat(pd.fix.qty) > 0 && pd.sources.length <= 1) {
              ing.qty = parseFloat(pd.fix.qty);
              if (pd.fix.unit) ing.unit = pd.fix.unit;
            }
            nMealEdit++;
          }
        }));
      }
    });
  }

  return { nAlias, nMealEdit, nStorePref };
}

function cleanTempReviewFields(it) {
  const out = { ...it };
  [
    "reviewId", "_stockTotal", "_stockGrossTotal", "_stockAlreadyAllocated", "_stockWillDeduct", "_nearStock",
    "_checkedInit", "_contribs", "_rawIdx", "_itemKey", "_mergedFrom", "_roundNote",
    "_packNote", "_skipManualOverride", "_buy", "_deductStock", "_harmNote", "_fixedFrom",
    "_origName", "_storeNote", "_variantNote", "_aislesSet", "_notes", "_prefSource", "_skipOv", "_mergedIds"
  ].forEach(k => delete out[k]);
  if (Array.isArray(out.harmAck) && !out.harmAck.length) delete out.harmAck;
  return out;
}

function applyGenReview() {
  if (!pendingReview) return;
  const { scope, navigate, slotTag, dirtyPrefs, _lastModel, applyFixesToMeals } = pendingReview;
  const protectedSrc = s => /^(Récurrent|Ajout manuel|Tri Gemini|Import)/.test(s);

  let nStorePref = 0;
  Object.values(dirtyPrefs?.storePrefs || {}).forEach(sp => {
    if (sp && sp.name && sp.store && sp.aisle) {
      rememberProductPref(sp.name, sp.store, sp.aisle, { deferSave: true, manual: true });
      nStorePref++;
    }
  });

  const harmRes = applyRecipeFixesAndRenames(_lastModel, !!applyFixesToMeals, true);
  nStorePref += harmRes.nStorePref;
  if (nStorePref) saveProductPrefs();
  if (harmRes.nAlias) saveAliasGroups();
  if (harmRes.nMealEdit) {
    saveMeals(); saveRecurring(); saveStock(); saveProductPrefs(); saveItemPrices();
  }

  let prefsChanged = false;
  if (dirtyPrefs && typeof unitPrefs === "object" && unitPrefs) {
    Object.keys(dirtyPrefs.weights || {}).forEach(k => {
      unitPrefs[k] = Object.assign({}, unitPrefs[k] || {}, dirtyPrefs.weights[k]);
      prefsChanged = true;
    });
    Object.keys(dirtyPrefs.roundModes || {}).forEach(k => {
      unitPrefs[k] = Object.assign({}, unitPrefs[k] || {}, { roundMode: dirtyPrefs.roundModes[k] });
      prefsChanged = true;
    });
    Object.keys(dirtyPrefs.packs || {}).forEach(k => {
      unitPrefs[k] = Object.assign({}, unitPrefs[k] || {}, dirtyPrefs.packs[k]);
      prefsChanged = true;
    });
  }
  if (prefsChanged && typeof saveUnitPrefs === "function") saveUnitPrefs();

  const finalItems = pendingReview.items.map(it => {
    if (!it._buy) return null;
    const deduct = !!it._deductStock;
    const skipOv = !!it._skipManualOverride;
    const stockAvail = it._stockTotal || 0;
    const out = cleanTempReviewFields(it);
    if (deduct && stockAvail > 0 && !out.checked) {
      const deductQty = Math.min(stockAvail, out.qty);
      out.qty = Math.round((out.qty - deductQty) * 100) / 100;
      out.stockDeducted = true;
      out.stockDeductedQty = deductQty;
    }
    if (scope === "slot" && slotTag) out.dayTag = slotTag;
    if (skipOv) out._skipOv = true;
    return out;
  }).filter(it => it && (it.qty > 0 || (it.sources || []).some(protectedSrc)));

  const storesByNormUnit = {};
  finalItems.forEach(fi => {
    const k = `${fi.normKey}__${fi.unit}`;
    if (!storesByNormUnit[k]) storesByNormUnit[k] = new Set();
    storesByNormUnit[k].add(storeKeyNorm(fi.store));
  });

  const prevList = shoppingList;
  shoppingList = finalizeQuantities(finalItems).map(it => {
    const skipOv = !!it._skipOv;
    delete it._skipOv;
    const isSplit = (storesByNormUnit[`${it.normKey}__${it.unit}`]?.size || 0) > 1;
    const ov = !skipOv ? lookupManualOverride(it.normKey, it.unit, it.store, isSplit) : null;
    const out = ov ? { ...it, qty: ov.val, manualEdited: true } : { ...it };
    const pv = prevList.find(p => resolveAliasKey(p.normKey || p.name).key === it.normKey && normalizeShoppingUnit(p.unit).unit === normalizeShoppingUnit(it.unit).unit && storeKeyNorm(p.store) === storeKeyNorm(it.store) && variantKeyNorm(p.variant) === variantKeyNorm(it.variant))
      || prevList.find(p => resolveAliasKey(p.normKey || p.name).key === it.normKey && normalizeShoppingUnit(p.unit).unit === normalizeShoppingUnit(it.unit).unit && storeKeyNorm(p.store) === storeKeyNorm(it.store));
    if (pv) {
      if (!skipOv && it.checked === false && prevList.length && !!pv.checked && !out.stockAdded) {
        out.checked = !!pv.checked;
      }
      if (pv.stockAdded) {
        out.stockAdded = !!pv.stockAdded;
        out.stockAddedQty = pv.stockAddedQty || null;
        if (pv.stockAddedUnit) out.stockAddedUnit = pv.stockAddedUnit;
      }
      if (pv.variant && !out.variant) out.variant = pv.variant;
    }
    return out;
  });

  saveShoppingList();
  pendingReview = null;
  _pendingRelocateAlert = null;
  document.getElementById("gen-review-modal")?.classList.add("hidden");
  if (harmRes.nAlias || harmRes.nMealEdit) renderAliasStatus();
  if (navigate) switchTab("shopping");
  else renderShoppingList();
  const extras = [];
  if (nStorePref) extras.push(`${nStorePref} magasin(s) mémorisé(s)`);
  if (harmRes.nAlias) extras.push(`${harmRes.nAlias} alias`);
  if (harmRes.nMealEdit) extras.push(`${harmRes.nMealEdit} recette(s) modifiée(s)`);
  notify(`🛒 Liste prête (${shoppingList.length} art.)${extras.length ? " • " + extras.join(" • ") : ""}.`);
}

// ==================== RETRAIT DES INGRÉDIENTS QUAND UN PLAT EST RETIRÉ ====================
function computeEntryContributions(entry) {
  const mealDef = findMealDefForEntry(entry);
  if (!mealDef || !Array.isArray(mealDef.ingredients) || !mealDef.ingredients.length) return [];
  const ratio = entryRatioFor(entry, mealDef);
  return mealDef.ingredients.map(ing => {
    const b = baseOf((parseFloat(ing.qty) || 0) * ratio, ing.unit);
    return { normKey: resolveAliasKey(ing.name).key, qty: b.qty, unit: b.unit, source: entrySourceLabel(entry) };
  });
}

function proposeDishRemoval(entries) {
  const affected = [];
  (entries || []).forEach(entry => {
    if (!entry || !entry.name || entry.isEvent || EXCLUDED_MEAL_NAMES.includes(entry.name.toLowerCase())) return;
    computeEntryContributions(entry).forEach(c => {
      const matches = shoppingList.filter(x => resolveAliasKey(x.normKey || x.name).key === c.normKey && (x.sources || []).includes(c.source));
      matches.forEach(it => {
        const a = affected.find(a2 => a2.item === it);
        if (a) a.contribs.push(c);
        else affected.push({ item: it, contribs: [c] });
      });
    });
  });
  if (!affected.length) return;
  pendingDishRemoval = affected;
  const names = [...new Set(affected.flatMap(a => a.contribs.map(c => c.source.replace(/ \([^)]*\)$/, ""))))];
  document.getElementById("dish-remove-text").innerHTML = `Des ingrédients de <b>${escH(names.join(", "))}</b> sont dans la liste de courses. Les retirer aussi ?`;
  document.getElementById("dish-remove-items").innerHTML = affected.map(a => `<div>• ${escH(a.item.name)} — ${fmtReviewQty(a.item.qty, a.item.unit)} <span class="text-stone-400">(${escH(a.item.store)})</span></div>`).join("");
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
  const nextList = replace ? [] : shoppingList.map(it => ({ ...it, sources: Array.isArray(it.sources) ? [...it.sources] : [] }));
  let added = 0;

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
      const conv = normalizeShoppingUnit(unit);
      const resolved = resolveAliasKey(name);
      rememberProductPref(name, store, aisle, { deferSave: true, manual: true });
      const newIt = {
        id: Date.now() + Math.random(),
        normKey: resolved.key,
        name: (resolved.nom || name).charAt(0).toUpperCase() + (resolved.nom || name).slice(1),
        qty: (qty || 1) * conv.mult,
        unit: conv.unit,
        store,
        aisle,
        checked: false,
        sources: ["Tri Gemini"]
      };
      nextList.push(finalizeQuantities([newIt])[0]);
      added++;
      return;
    }
    const parsed = parseIngredientLine(line);
    if (parsed) {
      const conv = normalizeShoppingUnit(parsed.unit);
      const resolved = resolveAliasKey(parsed.name);
      const pref = guessStoreAndAisle(resolved.nom || parsed.name);
      const newIt = {
        id: Date.now() + Math.random(),
        normKey: resolved.key,
        name: (resolved.nom || parsed.name).charAt(0).toUpperCase() + (resolved.nom || parsed.name).slice(1),
        qty: (parsed.qty || 1) * conv.mult,
        unit: conv.unit,
        store: pref.store,
        aisle: pref.aisle,
        checked: false,
        sources: ["Import liste"]
      };
      nextList.push(finalizeQuantities([newIt])[0]);
      added++;
    }
  });
  saveProductPrefs();
  shoppingList = nextList;
  document.getElementById("rk-paste-textarea").value = "";
  togglePasteBox();
  const info = reconcileAfterBulkStoreChange("Import collé");
  renderShoppingList();
  notify(info && info.issues > 0
    ? `📋 ${added} ligne(s) ajoutée(s) — ${info.issues} doublon(s)/point(s) à confirmer dans Harmoniser.`
    : `📋 ${added} ligne(s) importée(s).`);
}

function knownVariantsFor(normKey) {
  const eff = resolveAliasKey(normKey).key;
  const set = [];
  stock.forEach(s => { if (resolveAliasKey(s.normKey || s.name).key === eff && s.packSize && !set.includes(stockVariantLabel(s))) set.push(stockVariantLabel(s)); });
  shoppingList.forEach(it => { if (resolveAliasKey(it.normKey || it.name).key === eff && it.variant && !set.includes(it.variant)) set.push(it.variant); });
  return set;
}

function addQuickShoppingItem() {
  const name = (document.getElementById("quick-item-name")?.value || "").trim();
  if (!name) return;
  const qty = parseFloat(document.getElementById("quick-item-qty")?.value) || 1;
  const unit = document.getElementById("quick-item-unit")?.value || "pièce(s)";
  const store = document.getElementById("quick-item-store")?.value || stores[0];
  const aisle = document.getElementById("quick-item-aisle")?.value || (aislesConfig[store] || ["Autres"])[0];
  const resolved = resolveAliasKey(name);
  const conv = normalizeShoppingUnit(unit);
  const fin = finalizeQuantities([{
    id: Date.now() + Math.random(),
    normKey: resolved.key,
    name: (resolved.nom || name).charAt(0).toUpperCase() + (resolved.nom || name).slice(1),
    qty: qty * conv.mult,
    unit: conv.unit,
    store, aisle, checked: false, sources: ["Ajout manuel"]
  }])[0];
  const variants = knownVariantsFor(fin.normKey);
  if (variants.length) {
    pendingQuickItem = fin;
    document.getElementById("variant-modal-product").textContent = `${fin.name} — ${fin.qty} ${fin.unit}`;
    document.getElementById("variant-modal-options").innerHTML =
      variants.map(v => {
        const st = stock.filter(s => resolveAliasKey(s.normKey || s.name).key === fin.normKey && (s.variant === v || (s.packSize && stockVariantLabel(s) === v)));
        const stTxt = st.length ? ` — en stock : ${st.map(s => fmtStockQty(s)).join(" + ")}` : "";
        return `<button onclick="confirmQuickShoppingVariant('${escA(v)}')" class="w-full text-left px-3 py-2 rounded-xl border border-orange-200 bg-orange-50/60 hover:bg-orange-100 text-xs font-bold text-stone-800">📦 ${escH(v)}<span class="text-[10px] font-normal text-stone-500">${escH(stTxt)}</span></button>`;
      }).join("") +
      `<button onclick="promptCustomVariant()" class="w-full text-left px-3 py-2 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-xs font-bold text-stone-700">✏️ Autre conditionnement…</button>` +
      `<button onclick="confirmQuickShoppingVariant('')" class="w-full text-left px-3 py-2 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-xs font-bold text-stone-500">◻️ Sans précision</button>`;
    document.getElementById("variant-modal")?.classList.remove("hidden");
    return;
  }
  pushQuickShoppingItem(fin);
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
  document.getElementById("quick-item-name").value = "";
  const prevPref = productPrefs[normalizeIngredientKey(item.name)];
  shoppingList.push(item);

  const focusKeys = [item.normKey, resolveAliasKey(item.name).key];
  const stCheck = buildListHarmStateFromShoppingList(focusKeys, { respectAck: false });
  const model = computeEffectiveReviewModel(stCheck);
  if (totalHarmIssuesCount(model) > 0) {
    openHarmonizeConfirmForAction(
      {
        mode: "add",
        itemId: item.id,
        label: `Ajout manuel : « ${item.name} » (${fmtReviewQty(item.qty, item.unit)}) chez ${item.store}`,
        prevPrefKey: normalizeIngredientKey(item.name),
        prevPrefVal: prevPref ? { ...prevPref } : null,
        saveStorePref: { name: item.name, store: item.store, aisle: item.aisle }
      },
      focusKeys
    );
    return;
  }

  rememberProductPref(item.name, item.store, item.aisle);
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
  const itEffKey = resolveAliasKey(it.normKey || it.name).key;
  it.checked = !it.checked;
  if (it.checked && !it.stockAdded) {
    const b = baseOf(it.qty, it.unit);
    let addQty = b.qty;
    let addUnit = b.unit;
    let packFields = it.variant ? { variant: it.variant } : {};
    const pv = it.variant ? parseVariantPack(it.variant) : null;
    if (pv) {
      const pb = baseOf(pv.size, pv.sizeUnit);
      const countable = !BASE_UNITS.includes(b.unit);
      const packCount = Math.round((countable ? b.qty : b.qty / pb.qty) * 10) / 10;
      addQty = Math.round(packCount * pb.qty * 10) / 10;
      addUnit = pb.unit;
      const word = PACK_WORDS.find(w => it.variant.toLowerCase().startsWith(w.replace(/\(s\)$/, "")));
      packFields = { variant: it.variant, packCount, packWord: word || "paquet(s)", packSize: pv.size, packSizeUnit: pv.sizeUnit };
    }
    const ex = stock.find(s => resolveAliasKey(s.normKey || s.name).key === itEffKey && s.unit === addUnit && (s.variant || "") === (it.variant || ""))
      || stock.find(s => resolveAliasKey(s.normKey || s.name).key === itEffKey && s.unit === addUnit);
    if (ex) {
      ex.qty = Math.round((ex.qty + addQty) * 10) / 10;
      if (ex.packSize && ex.packSize > 0) {
        const epb = baseOf(ex.packSize, ex.packSizeUnit || ex.unit);
        if (epb.qty > 0 && epb.unit === ex.unit) {
          const sub = (ex.subCount && ex.subCount > 0) ? ex.subCount : 1;
          ex.packCount = Math.round((ex.qty / (epb.qty * sub)) * 10) / 10;
        }
      } else {
        ex.packCount = ex.qty;
      }
    } else {
      const created = Object.assign({ id: Date.now() + Math.random(), normKey: it.normKey, name: it.name, qty: addQty, unit: addUnit, loc: guessLocation(it.name), locManual: false, exp: "" }, packFields);
      ensurePackFields(created);
      stock.push(created);
    }
    it.stockAdded = true;
    it.stockAddedQty = addQty;
    it.stockAddedUnit = addUnit;
    if (!storeModeActive) notify(`🧊 « ${it.name} » rangé au stock.`);
  } else if (!it.checked && it.stockAdded) {
    const deductUnit = it.stockAddedUnit || baseOf(it.qty, it.unit).unit;
    const deductQty = parseFloat(it.stockAddedQty) || baseOf(it.qty, it.unit).qty;
    let idx = it.variant
      ? stock.findIndex(s => resolveAliasKey(s.normKey || s.name).key === itEffKey && s.unit === deductUnit && (s.variant || "") === it.variant)
      : -1;
    if (idx < 0) idx = stock.findIndex(s => resolveAliasKey(s.normKey || s.name).key === itEffKey && s.unit === deductUnit);
    if (idx >= 0) {
      stock[idx].qty = Math.round((stock[idx].qty - deductQty) * 10) / 10;
      if (stock[idx].qty <= 0) stock.splice(idx, 1);
      else if (typeof syncStockPackCountAfterDeduct === "function") syncStockPackCountAfterDeduct(stock[idx]);
      else if (!stock[idx].packSize) stock[idx].packCount = stock[idx].qty;
    }
    it.stockAdded = false;
    it.stockAddedQty = null;
    delete it.stockAddedUnit;
  }
  saveStock();
  saveShoppingList();
  renderShoppingList();
  renderStockAll();
}

function moveItemWithConfirmation(id, targetStore, targetAisle = null) {
  const it = shoppingList.find(x => String(x.id) === String(id));
  if (!it || !stores.includes(targetStore)) return;
  const prevStore = it.store;
  const prevAisle = it.aisle;
  const prevHarmAck = Array.isArray(it.harmAck) ? [...it.harmAck] : null;
  const newAisle = targetAisle && (aislesConfig[targetStore] || []).includes(targetAisle)
    ? targetAisle
    : bestAisleForStore(it.name, targetStore, it.aisle);

  if (prevStore === targetStore && prevAisle === newAisle) return;

  const prefKey = normalizeIngredientKey(it.name);
  const prevPrefVal = productPrefs[prefKey] ? { ...productPrefs[prefKey] } : null;
  const clearedSiblings = [];
  const effKey = resolveAliasKey(it.normKey || it.name).key;

  it.store = targetStore;
  it.aisle = newAisle;
  delete it.harmAck;

  if (prevStore !== targetStore) {
    shoppingList.forEach(other => {
      if (other === it) return;
      if (Array.isArray(other.harmAck) && other.harmAck.length && (
        resolveAliasKey(other.normKey || other.name).key === effKey ||
        harmMatchKind(harmTokens(other.name), harmTokens(it.name), other.name, it.name)
      )) {
        clearedSiblings.push({ id: other.id, harmAck: [...other.harmAck] });
        delete other.harmAck;
      }
    });
  }

  if (prevStore === targetStore) {
    rememberProductPref(it.name, it.store, newAisle);
    saveShoppingList();
    renderShoppingList();
    notify(`💾 « ${it.name} » mémorisé → ${it.store} / ${newAisle}.`);
    return;
  }

  const focusKeys = [effKey, normalizeIngredientKey(it.name)];
  const stCheck = buildListHarmStateFromShoppingList(focusKeys, { respectAck: false });
  const model = computeEffectiveReviewModel(stCheck);

  if (totalHarmIssuesCount(model) > 0) {
    openHarmonizeConfirmForAction(
      {
        mode: "move",
        itemId: it.id,
        prevStore,
        prevAisle,
        prevHarmAck,
        clearedSiblings,
        prevPrefKey: prefKey,
        prevPrefVal,
        saveStorePref: { name: it.name, store: targetStore, aisle: newAisle },
        label: `Déplacement : « ${it.name} » (${prevStore} → ${targetStore})`
      },
      focusKeys
    );
    return;
  }

  rememberProductPref(it.name, it.store, it.aisle);
  saveShoppingList();
  renderShoppingList();
  notify(`💾 « ${it.name} » déplacé & mémorisé → ${it.store} (${it.aisle}).`);
}

function switchItemStore(id) {
  const it = shoppingList.find(x => String(x.id) === String(id));
  if (!it || stores.length < 2) return;
  const nextStore = stores[(stores.indexOf(it.store) + 1) % stores.length];
  moveItemWithConfirmation(id, nextStore, null);
}

function changeItemStore(id, newStore) {
  moveItemWithConfirmation(id, newStore, null);
}

function changeItemAisle(id, newAisle) {
  const it = shoppingList.find(x => String(x.id) === String(id));
  if (!it) return;
  moveItemWithConfirmation(id, it.store, newAisle);
}

function updateShoppingItemQty(id, val) {
  const it = shoppingList.find(x => String(x.id) === String(id));
  const parsed = parseFloat(val);
  if (!it || isNaN(parsed) || parsed <= 0) return;
  it.qty = Math.round(parsed * 100) / 100;
  it.manualEdited = true;
  manualQtyOverrides[manualOverrideKey(it.normKey, it.unit, it.store)] = it.qty;
  saveManualOverrides(); saveShoppingList(); renderShoppingList();
}

function resetManualQtyOverride(id) {
  const it = shoppingList.find(x => String(x.id) === String(id));
  if (!it) return;
  delete manualQtyOverrides[manualOverrideKey(it.normKey, it.unit, it.store)];
  delete manualQtyOverrides[`${it.normKey}__${it.unit}`];
  it.manualEdited = false;
  saveManualOverrides(); saveShoppingList(); renderShoppingList();
}

function pushShoppingUndo(label, snapshot) {
  if (_shoppingUndoTimer) { clearTimeout(_shoppingUndoTimer); _shoppingUndoTimer = null; }
  _lastShoppingUndo = { label, snapshot };
  renderShoppingUndoBanner();
  _shoppingUndoTimer = setTimeout(() => {
    _lastShoppingUndo = null;
    _shoppingUndoTimer = null;
    renderShoppingUndoBanner();
  }, 9000);
}

function renderShoppingUndoBanner() {
  const el = document.getElementById("shopping-undo-banner");
  if (!el) return;
  if (!_lastShoppingUndo || storeModeActive) {
    el.classList.add("hidden");
    el.innerHTML = "";
    return;
  }
  el.classList.remove("hidden");
  el.innerHTML = `
    <span class="font-bold truncate">${escH(_lastShoppingUndo.label)}</span>
    <div class="flex items-center gap-1.5 shrink-0">
      <button type="button" onclick="undoShoppingAction()" class="px-3 py-1 rounded-xl bg-orange-500 text-white text-xs font-extrabold hover:bg-orange-600">↩ Annuler</button>
      <button type="button" onclick="dismissShoppingUndo()" class="w-7 h-7 rounded-lg bg-white/15 text-white font-bold hover:bg-white/25" title="Fermer">✕</button>
    </div>`;
}

function undoShoppingAction() {
  if (!_lastShoppingUndo) return;
  if (_shoppingUndoTimer) { clearTimeout(_shoppingUndoTimer); _shoppingUndoTimer = null; }
  shoppingList = _lastShoppingUndo.snapshot;
  const lbl = _lastShoppingUndo.label;
  _lastShoppingUndo = null;
  saveShoppingList();
  renderShoppingList();
  renderShoppingUndoBanner();
  notify(`↩ Annulé : ${lbl}`);
}

function dismissShoppingUndo() {
  if (_shoppingUndoTimer) { clearTimeout(_shoppingUndoTimer); _shoppingUndoTimer = null; }
  _lastShoppingUndo = null;
  renderShoppingUndoBanner();
}

function setShoppingSearch(val) {
  shoppingSearch = String(val || "");
  renderShoppingList();
}

function clearShoppingSearch() {
  shoppingSearch = "";
  const inp = document.getElementById("shopping-search-input");
  if (inp) inp.value = "";
  renderShoppingList();
}

function moveStoreOrAisleItems(fromStore, toStore, aisleFilter = null) {
  if (!fromStore || !toStore || fromStore === toStore || !stores.includes(toStore)) return;
  const order = aislesConfig[fromStore] || [];
  const targets = shoppingList.filter(it => {
    if (it.checked || it.store !== fromStore) return false;
    if (aisleFilter === null) return true;
    const effAisle = order.includes(it.aisle) ? it.aisle : "Autres";
    return effAisle === aisleFilter;
  });
  if (!targets.length) {
    notify("Aucun article non coché à déplacer.");
    return;
  }
  const scopeTxt = aisleFilter ? `le rayon « ${aisleFilter} » de ${fromStore}` : `tous les articles non cochés de ${fromStore}`;
  const preview = targets.slice(0, 8).map(it => `• ${it.name} (${fmtReviewQty(it.qty, it.unit)})`).join("\n");
  const more = targets.length > 8 ? `\n… et ${targets.length - 8} autre(s).` : "";
  if (!confirm(`Déplacer ${targets.length} article(s) (${scopeTxt}) vers ${toStore} ?\n(Vos habitudes permanentes restent intactes et aucun doublon ne sera fusionné sans confirmation.)\n\n${preview}${more}`)) return;

  const snapshot = JSON.parse(JSON.stringify(shoppingList));
  targets.forEach(it => {
    it.store = toStore;
    it.aisle = bestAisleForStore(it.name, toStore, it.aisle);
    delete it.harmAck;
  });
  const reason = aisleFilter ? `Déplacement « ${aisleFilter} » → ${toStore}` : `Déplacement ${fromStore} → ${toStore}`;
  const info = reconcileAfterBulkStoreChange(reason);
  pushShoppingUndo(`⇄ ${targets.length} article(s) déplacé(s) vers ${toStore}`, snapshot);
  renderShoppingList();
  notify(info && info.issues > 0
    ? `⇄ ${targets.length} article(s) déplacé(s) vers ${toStore} — ${info.issues} point(s) à confirmer dans Harmoniser.`
    : `⇄ ${targets.length} article(s) déplacé(s) vers ${toStore}.`);
}

function deleteShoppingItem(id) {
  const it = shoppingList.find(x => String(x.id) === String(id));
  if (!it) return;
  const snapshot = JSON.parse(JSON.stringify(shoppingList));
  shoppingList = shoppingList.filter(x => String(x.id) !== String(id));
  saveShoppingList();
  pushShoppingUndo(`🗑 « ${it.name} » (${fmtReviewQty(it.qty, it.unit)}) supprimé`, snapshot);
  renderShoppingList();
}

function clearCheckedItems() {
  const count = shoppingList.filter(x => x.checked).length;
  if (!count) { notify("Aucun article coché à purger."); return; }
  const snapshot = JSON.parse(JSON.stringify(shoppingList));
  shoppingList = shoppingList.filter(x => !x.checked);
  saveShoppingList();
  pushShoppingUndo(`✓ ${count} article(s) coché(s) purgé(s)`, snapshot);
  renderShoppingList();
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
  renderShoppingUndoBanner();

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

  const activeQuery = !storeModeActive ? shoppingSearch.trim() : "";
  const searchClearBtn = document.getElementById("shopping-search-clear");
  const searchCountEl = document.getElementById("shopping-search-count");
  if (searchClearBtn) searchClearBtn.classList.toggle("hidden", !activeQuery);

  const matchesShoppingFilter = it => !activeQuery || matchesSearchQuery(activeQuery, it.name, it.aisle, it.store, it.variant || "", (it.sources || []).join(" "));
  if (searchCountEl) {
    if (activeQuery) {
      const hitCount = shoppingList.filter(matchesShoppingFilter).length;
      searchCountEl.textContent = `${hitCount} / ${shoppingList.length}`;
      searchCountEl.classList.remove("hidden");
    } else {
      searchCountEl.classList.add("hidden");
    }
  }

  const columnsEl = document.getElementById("stores-columns");
  if (!columnsEl) return;

  const fallbackStore = stores[0] || "Lidl";
  const storeOfItem = it => stores.includes(it.store) ? it.store : fallbackStore;

  const visibleStores = storeModeActive
    ? stores.filter(s => shoppingList.some(i => storeOfItem(i) === s))
    : stores;
  const storesToRender = visibleStores.length ? visibleStores : stores;

  columnsEl.innerHTML = storesToRender.map(store => {
    const st = storeStyle(store);
    const otherStores = stores.filter(s => s !== store);
    const allStoreItems = shoppingList.filter(i => storeOfItem(i) === store);
    const uncheckedCountStore = allStoreItems.filter(i => !i.checked).length;
    const filteredStoreItems = allStoreItems.filter(matchesShoppingFilter);
    const items = hideCheckedItems ? filteredStoreItems.filter(i => !i.checked) : filteredStoreItems;
    const badgeTxt = `${uncheckedCountStore} / ${allStoreItems.length}`;
    const order = aislesConfig[store] || [];
    const grouped = {};
    items.forEach(it => {
      const a = order.includes(it.aisle) ? it.aisle : "Autres";
      (grouped[a] = grouped[a] || []).push(it);
    });
    const sortedAisles = [...order, ...(order.includes("Autres") ? [] : ["Autres"])].filter(a => grouped[a] && grouped[a].length);

    const storeMoveCtrl = (!storeModeActive && otherStores.length && uncheckedCountStore > 0)
      ? (otherStores.length === 1
        ? `<button type="button" onclick="event.stopPropagation();moveStoreOrAisleItems('${escA(store)}', '${escA(otherStores[0])}')" title="Déplacer tous les articles non cochés de ${escH(store)} vers ${escH(otherStores[0])}" class="text-[10px] font-extrabold bg-white/85 hover:bg-white text-stone-700 px-2 py-0.5 rounded-lg shrink-0">⇄ ${escH(otherStores[0])}</button>`
        : `<select onclick="event.stopPropagation()" onchange="if(this.value){moveStoreOrAisleItems('${escA(store)}', this.value);this.value='';}" title="Déplacer tous les articles non cochés de ${escH(store)}" class="text-[10px] font-extrabold bg-white/85 text-stone-700 rounded-lg px-1.5 py-0.5 shrink-0"><option value="">⇄ Tout…</option>${otherStores.map(os => `<option value="${escH(os)}">→ ${escH(os)}</option>`).join("")}</select>`)
      : "";

    const emptyMsg = activeQuery && allStoreItems.length
      ? `Aucun résultat pour « ${escH(activeQuery)} » chez ${escH(store)}.`
      : (allStoreItems.length ? "Tous les articles sont cochés 🎉" : `Aucun ingrédient prévu chez ${escH(store)}.`);

    const body = !items.length
      ? `<p class="text-xs text-stone-400 italic text-center py-6">${emptyMsg}</p>`
      : sortedAisles.map((aisle, idx) => {
        const aisleUnchecked = grouped[aisle].filter(x => !x.checked).length;
        const aisleMoveCtrl = (!storeModeActive && otherStores.length && aisleUnchecked > 0)
          ? (otherStores.length === 1
            ? `<button type="button" onclick="moveStoreOrAisleItems('${escA(store)}', '${escA(otherStores[0])}', '${escA(aisle)}')" title="Déplacer tout ce rayon (${aisleUnchecked} art.) vers ${escH(otherStores[0])}" class="ml-auto text-[10px] font-bold normal-case tracking-normal px-2 py-0.5 rounded-lg bg-stone-100 hover:bg-orange-100 text-stone-600 hover:text-orange-800 shrink-0">⇄ ${escH(otherStores[0])}</button>`
            : `<select onchange="if(this.value){moveStoreOrAisleItems('${escA(store)}', this.value, '${escA(aisle)}');this.value='';}" title="Déplacer tout ce rayon vers une autre enseigne" class="ml-auto text-[10px] font-bold normal-case tracking-normal bg-stone-100 border border-stone-200 rounded-lg px-1.5 py-0.5 text-stone-600 shrink-0"><option value="">⇄ Rayon…</option>${otherStores.map(os => `<option value="${escH(os)}">→ ${escH(os)}</option>`).join("")}</select>`)
          : "";
        return `
        <div class="${storeModeActive ? "space-y-2" : "space-y-1.5"}">
          <div class="${storeModeActive ? "text-xs py-1 bg-stone-100 px-2.5 rounded-lg" : "text-[11px] pb-1 border-b border-stone-100"} font-black uppercase tracking-wider text-stone-600 flex items-center gap-1.5">
            <span class="bg-stone-800 text-white w-5 h-5 rounded-full inline-flex items-center justify-center text-[10px] shrink-0">${idx + 1}</span>
            <span class="truncate">${escH(aisle)}</span>
            ${aisleMoveCtrl}
          </div>
          ${grouped[aisle].map(it => {
            if (storeModeActive) {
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
                  ${stores.length >= 3 ? `<select onchange="changeItemStore('${it.id}', this.value)" title="Changer d'enseigne" class="text-[10px] font-bold bg-stone-100 border border-stone-200 rounded px-1 py-0.5 max-w-[95px]">${stores.map(s => `<option value="${escH(s)}" ${s === store ? "selected" : ""}>${escH(s)}</option>`).join("")}</select>` : `<button onclick="switchItemStore('${it.id}')" title="Changer d'enseigne" class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-stone-100 hover:bg-orange-100 text-stone-600">⇄</button>`}
                  <button onclick="deleteShoppingItem('${it.id}')" class="text-stone-300 hover:text-red-500 px-1 text-xs">✕</button>
                </div>
              </div>
              ${it.sources && it.sources.length ? `<div class="text-[10px] text-stone-400 pl-6 break-words">${escH(it.sources.join(" • "))}</div>` : ""}
            </div>`;
          }).join("")}
        </div>`;
      }).join("");

    return `
      <section class="bg-white rounded-2xl border-2 ${st.border} shadow-xs overflow-hidden">
        <div onclick="toggleStoreOpen('${escA(store)}')" class="${st.head} px-4 py-3 flex items-center justify-between gap-2 cursor-pointer select-none">
          <div class="flex items-center gap-2 min-w-0">
            <span class="${st.badge} font-black px-2 py-0.5 rounded text-xs uppercase">${escH(store)}</span>
            <h3 class="font-extrabold text-base truncate">Liste ${escH(store)}</h3>
            <span class="text-sm opacity-70 shrink-0">${storeIsOpen(store) ? "▴" : "▾"}</span>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            ${storeMoveCtrl}
            <span class="text-xs font-black bg-white/80 text-stone-800 px-2.5 py-0.5 rounded-full shrink-0">${badgeTxt}</span>
          </div>
        </div>
        ${storeIsOpen(store) ? `<div class="p-3 sm:p-4 space-y-4">${body}</div>` : ""}
      </section>`;
  }).join("");

  renderListTotals();
  renderStockMini();
  if (typeof renderAliasStatus === "function") renderAliasStatus();
  if (!storeModeActive) {
    const _issuesCnt = typeof countShoppingListIssues === "function" ? countShoppingListIssues(true) : 0;
    if (typeof updateHarmonizeListBadge === "function") updateHarmonizeListBadge(_issuesCnt);
    if (typeof renderRelocateAlertBanner === "function") renderRelocateAlertBanner(_issuesCnt);
  } else {
    document.getElementById("relocate-alert-banner")?.classList.add("hidden");
  }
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

function makeRecurringShoppingLine(grp, r) {
  const conv = normalizeShoppingUnit(r.unit);
  const resolved = resolveAliasKey(r.name);
  const targetStore = stores.includes(r.store) ? r.store : stores[0];
  return finalizeQuantities([{
    id: Date.now() + Math.random(),
    normKey: resolved.key,
    name: (resolved.nom || r.name).charAt(0).toUpperCase() + (resolved.nom || r.name).slice(1),
    qty: (parseFloat(r.qty) || 1) * conv.mult,
    unit: conv.unit,
    store: targetStore,
    aisle: bestAisleForStore(r.name, targetStore, r.aisle),
    checked: false,
    sources: [`Récurrent (${grp.name})`]
  }])[0];
}

function injectSingleRecurring(gid, itemId) {
  const grp = recurringGroups.find(g => g.id === gid);
  const r = grp?.items.find(x => String(x.id) === String(itemId));
  if (!r) return;
  shoppingList.push(makeRecurringShoppingLine(grp, r));
  const info = reconcileAfterBulkStoreChange(`Récurrent « ${r.name} »`);
  switchTab("shopping");
  if (info && info.issues > 0) notify(`🔁 « ${r.name} » ajouté — ${info.issues} doublon(s)/point(s) à confirmer.`);
}

function injectRecurringGroup(gid) {
  const grp = recurringGroups.find(g => g.id === gid);
  if (!grp || !grp.items.length) return;
  grp.items.forEach(r => shoppingList.push(makeRecurringShoppingLine(grp, r)));
  const info = reconcileAfterBulkStoreChange(`Récurrents « ${grp.name} »`);
  switchTab("shopping");
  if (info && info.issues > 0) notify(`🔁 ${grp.items.length} article(s) ajouté(s) — ${info.issues} point(s) à confirmer.`);
}

function injectAllRecurring() {
  let n = 0;
  recurringGroups.forEach(grp => (grp.items || []).forEach(r => { shoppingList.push(makeRecurringShoppingLine(grp, r)); n++; }));
  const info = reconcileAfterBulkStoreChange("Récurrents");
  switchTab("shopping");
  if (info && info.issues > 0) notify(`🔁 ${n} article(s) ajouté(s) — ${info.issues} point(s) à confirmer.`);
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
  if (stores.length <= 1 || !confirm(`Supprimer l'enseigne « ${name} » ? Ses articles seront transférés (sans fusion silencieuse).`)) return;
  const fallback = stores.find(s => s !== name);
  stores = stores.filter(s => s !== name);
  delete aislesConfig[name];
  let moved = 0;
  shoppingList.forEach(it => {
    if (it.store === name) {
      it.store = fallback;
      it.aisle = bestAisleForStore(it.name, fallback, it.aisle);
      delete it.harmAck;
      moved++;
    }
  });
  Object.keys(productPrefs).forEach(k => {
    if (productPrefs[k]?.store === name) {
      productPrefs[k].store = fallback;
      productPrefs[k].aisle = bestAisleForStore(k, fallback, productPrefs[k].aisle);
    }
  });
  saveProductPrefs();
  if (moved) reconcileAfterBulkStoreChange(`Suppression de ${name}`);
  else saveShoppingList();
  saveStores(); saveAislesConfig();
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


// ==================== HARMONISATION DES NOMS, ANOMALIES & DOUBLONS (LISTE DE COURSES + BIBLIOTHÈQUE) ====================
let _harmGroups = [];
let _harmGarbage = [];
let _harmonizeScope = "list";
let _harmListState = null;

function harmNorm(s) {
  return String(s || "")
    .toLowerCase()
    .trim()
    .replace(/[\u2018\u2019\u02BC`]/g, "'")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .replace(/\(.*?\)/g, "")
    .replace(/[^a-z0-9%]+/g, " ")
    .trim();
}

const HARM_STOP = {
  de: 1, du: 1, des: 1, la: 1, le: 1, les: 1, d: 1, a: 1, en: 1, et: 1, aux: 1, au: 1, l: 1, ou: 1, avec: 1, sans: 1, plus: 1, pour: 1, par: 1, soit: 1, selon: 1, saison: 1, type: 1, env: 1, environ: 1, mg: 1,
  tasse: 1, tasses: 1, cup: 1, cups: 1, cafe: 1, soupe: 1, cuillere: 1, cuilleres: 1, cs: 1, cc: 1, cl: 1, ml: 1, kg: 1, g: 1,
  pincee: 1, pincees: 1, gousse: 1, gousses: 1, tranche: 1, tranches: 1, botte: 1, bottes: 1, boite: 1, boites: 1, conserve: 1, conserves: 1,
  sachet: 1, sachets: 1, pot: 1, pots: 1, filet: 1, filets: 1, brin: 1, brins: 1, feuille: 1, feuilles: 1, bouquet: 1, bouquets: 1,
  barquette: 1, barquettes: 1, sac: 1, sacs: 1, portion: 1, portions: 1, trait: 1, verre: 1, verres: 1, cube: 1, cubes: 1,
  bombee: 1, bombees: 1, fraichement: 1, moulu: 1, moulue: 1, moulus: 1, moulues: 1, hach: 1, hache: 1, hachee: 1, haches: 1,
  rape: 1, rapee: 1, rapes: 1, rapees: 1, pele: 1, pelee: 1, peles: 1, pelees: 1, finement: 1, emince: 1, emincee: 1, eminces: 1, emincees: 1,
  fondu: 1, fondue: 1, fondues: 1, coupe: 1, coupee: 1, coupes: 1, coupees: 1, epluche: 1, epluchee: 1, epluches: 1, epluchees: 1, egoutte: 1, egouttees: 1, cisele: 1, ciselee: 1, grille: 1, grillee: 1, grillees: 1
};

function harmIsStop(t) {
  return !!(HARM_STOP[t] || HARM_STOP[t.replace(/s$/, "")] || HARM_STOP[t.replace(/s$/, "").replace(/e$/, "")]);
}

function harmTokens(s) {
  return harmNorm(s)
    .replace(/\bpdt\b/g, "pomme terre")
    .split(" ")
    .filter(t => t.length > 1 && !/[0-9]/.test(t) && !harmIsStop(t));
}

function harmStem(t) {
  return t.replace(/e?s$/, "").replace(/e$/, "");
}

const HARM_QUALS = {
  rouge: 1, rouges: 1, vert: 1, verte: 1, verts: 1, vertes: 1, jaune: 1, jaunes: 1, noir: 1, noire: 1, noirs: 1, noires: 1,
  blanc: 1, blanche: 1, blanches: 1, bleu: 1, bleus: 1, fume: 1, fumes: 1, fumee: 1, frais: 1, fraiche: 1, fraiches: 1,
  cerise: 1, cerises: 1, individuel: 1, individuels: 1, vrac: 1, entier: 1, entiere: 1, entieres: 1, demi: 1, ecreme: 1,
  nouvelles: 1, nouvelle: 1, primeur: 1, bio: 1, mini: 1, epais: 1, epaisse: 1, epaisses: 1, fluide: 1,
  leger: 1, legere: 1, legers: 1, legeres: 1, complet: 1, complete: 1, geant: 1, epluche: 1, coupe: 1, cuit: 1, cuits: 1,
  sale: 1, sucre: 1, sucrees: 1, coco: 1, soja: 1, amande: 1, amandes: 1, avoine: 1, tournesol: 1, colza: 1,
  terre: 1, douce: 1, douces: 1, doux: 1, seche: 1, seches: 1, sechee: 1, sechees: 1, moelleux: 1, poudre: 1,
  semoule: 1, glace: 1, vanille: 1, vanilles: 1, grain: 1, grains: 1, raclette: 1, chevre: 1, printemps: 1,
  cebette: 1, cebettes: 1, saucier: 1, sauciers: 1, muscade: 1, epices: 1, epice: 1, hamburger: 1, campagne: 1, porc: 1, bouillon: 1,
  corail: 1, ancienne: 1, dijon: 1, forte: 1, basmati: 1, arborio: 1, risotto: 1, sauvage: 1,
  brisee: 1, feuilletee: 1, sablee: 1, pizza: 1, crepe: 1, crepes: 1, tartiner: 1, pistache: 1,
  liquide: 1, concentre: 1, concentree: 1, coulis: 1, puree: 1, concasse: 1, concasses: 1, concassee: 1, concassees: 1,
  fleur: 1, oranger: 1, rose: 1, poivre: 1, allumette: 1, allumettes: 1, surgele: 1, surgeles: 1, surgelee: 1, surgelees: 1,
  volaille: 1, boeuf: 1, legume: 1, legumes: 1
};

const KNOWN_TYPO_EQUIV = {
  steack: "steak", steaks: "steak", steak: "steak",
  kancki: "knacki", kanckis: "knacki", knaki: "knacki", knakis: "knacki", knackis: "knacki",
  poiseaux: "poireaux", poireau: "poireaux", poireaux: "poireaux",
  rdon: "lardons", rdons: "lardons", lardon: "lardons", lardons: "lardons",
  oigon: "oignons", oigons: "oignons", oignon: "oignons", oignons: "oignons",
  echalotte: "echalotes", echalottes: "echalotes", echalote: "echalotes", echalotes: "echalotes",
  tomatte: "tomates", tomattes: "tomates", tomate: "tomates", tomates: "tomates",
  gruyer: "gruyere", gruyeres: "gruyere", gruyere: "gruyere"
};

function harmEditDist1SameStart(a, b) {
  if (!a || !b || a === b || a[0] !== b[0]) return false;
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  if (Math.min(la, lb) < 5) return false;
  if (la === lb && Math.min(la, lb) < 6) return false;
  let i = 0, j = 0, diffs = 0;
  while (i < la && j < lb) {
    if (a[i] === b[j]) { i++; j++; }
    else {
      diffs++;
      if (diffs > 1) return false;
      if (la > lb) i++;
      else if (lb > la) j++;
      else { i++; j++; }
    }
  }
  return diffs + (la - i) + (lb - j) <= 1;
}

function harmQualConflict(ta, tb, rawA = "", rawB = "") {
  const nA = harmNorm(rawA), nB = harmNorm(rawB);
  const rawGuards = [
    /\bpates?\s*(?:a\s*pizza|feuillete|brise|sable|a\s*tartiner|a\s*crepe)/,
    /fleur\s*d[' ]?oranger|eau\s*de\s*rose/,
    /\b(?:en\s*conserve|en\s*boite|concasse|surgel)/,
    /\bsel\s*(?:et|,)\s*poivre\b/,
    /\b(?:boeuf|viande|steak|steack|porc|poulet|dinde|veau|agneau)\s+hache/,
    /\bfromage\s+rape\b/
  ];
  for (const re of rawGuards) {
    if (re.test(nA) !== re.test(nB)) return true;
  }
  if ((/\bpate\b/.test(nA) && /\bpates\b/.test(nB)) || (/\bpates\b/.test(nA) && /\bpate\b/.test(nB))) return true;

  const isQ = t => !!(HARM_QUALS[t] || HARM_QUALS[t.replace(/s$/, "")]);
  const qa = ta.filter(isQ), qb = tb.filter(isQ);
  if (!qa.length && !qb.length) return false;
  const sg = t => t.replace(/s$/, "");
  const sa = new Set(qa.map(sg)), sb = new Set(qb.map(sg));
  for (const q of qa) { if (!sb.has(sg(q))) return true; }
  for (const q of qb) { if (!sa.has(sg(q))) return true; }
  return false;
}

function harmMatchKind(ta, tb, rawA = "", rawB = "") {
  if (!ta.length || !tb.length) return null;
  if (harmQualConflict(ta, tb, rawA, rawB)) return null;
  const A = new Set(ta.map(harmStem)), B = new Set(tb.map(harmStem));
  let inter = 0;
  A.forEach(t => { if (B.has(t)) inter++; });

  const pctA = (String(rawA || "").match(/\d+%/) || [])[0] || "";
  const pctB = (String(rawB || "").match(/\d+%/) || [])[0] || "";
  const pctDiff = (pctA !== pctB);

  if (inter > 0) {
    const min = Math.min(A.size, B.size), max = Math.max(A.size, B.size);
    if (inter === min && inter === max) return pctDiff ? "broad" : "exact";
    const head = B.has(harmStem(ta[0])) && A.has(harmStem(tb[0]));
    if (head && inter / min >= 0.6 && max <= 4) return "broad";
  }

  if (ta.length === 1 && tb.length === 1) {
    const wa = ta[0], wb = tb[0];
    if ((KNOWN_TYPO_EQUIV[wa] && KNOWN_TYPO_EQUIV[wa] === KNOWN_TYPO_EQUIV[wb]) || harmEditDist1SameStart(wa, wb)) {
      return "typo";
    }
  }
  return null;
}

function harmLooksGarbage(n) {
  const s = String(n || "").trim();
  if (!s) return false;
  const low = s.toLowerCase();
  if (s.length > 95 || s.split(/\s+/).length > 14) return true;
  if (/^(?:temps de|pr[ée]paration\s*:|cuisson\s*:|source\s*:|plats\s*:|taille de portion|nutrition\b|les calories|graisse totale|glucides totaux|prot[ée]ine\s*:|partag[ée] par mon recipe keeper)|nobr|^\.|https?:\/\//i.test(low)) return true;
  if (/^[0-9\s.,\/\-–]+$/.test(s)) return true;
  return false;
}

function detectIngredientProblem(rawName, qty, unit) {
  const s = String(rawName || "").trim();
  if (!s) return { kind: "empty", badge: "Nom vide", reason: "Ligne sans nom d'ingrédient.", defaultSuggest: "drop", suggest: null };
  const low = s.toLowerCase();
  const qNum = parseFloat(qty);

  if (/^(?:temps de|pr[ée]paration\s*:|cuisson\s*:|source\s*:|plats\s*:|taille de portion|nutrition\b|les calories|graisse totale|glucides totaux|prot[ée]ine\s*:|partag[ée] par mon recipe keeper)|nobr|^\.|https?:\/\//i.test(low)
      || s.length > 90 || s.split(/\s+/).length > 13
      || (s.length > 55 && /\b(?:placer|ajouter|mettre|m[ée]langer|faire revenir|[ée]goutter|couper|servir|verser)\b/i.test(low))) {
    return { kind: "recipe_noise", badge: "Ligne parasite", reason: "Ressemble à une étape de préparation ou métadonnée importée par erreur.", defaultSuggest: "drop", suggest: null };
  }

  if (/^[0-9\s.,\/\-–]+$/.test(s)) {
    return { kind: "only_numbers", badge: "Chiffres seuls", reason: "Aucun nom de produit lisible.", defaultSuggest: "drop", suggest: null };
  }

  const cap = txt => { const t = String(txt || "").trim().replace(/^(?:de\s+|d['’]\s*|du\s+|des\s+)/i, ""); return t ? t.charAt(0).toUpperCase() + t.slice(1) : ""; };
  const mapU = rawU => {
    if (!rawU) return "pièce(s)";
    const l = rawU.toLowerCase();
    if (/caf[ée]|th[ée]|cac/.test(l)) return "c. à c.";
    if (/soupe|cas/.test(l)) return "c. à s.";
    if (/cube/.test(l)) return "cube(s)";
    if (/gousse/.test(l)) return "gousse(s)";
    if (/tranche/.test(l)) return "tranche(s)";
    if (/bo[îi]te/.test(l)) return "boîte(s)";
    if (/sachet/.test(l)) return "sachet(s)";
    return normalizeShoppingUnit(rawU).unit;
  };

  const mFrac = s.match(/^(\d+)\s+(0[.,]\d+)\s*(c\.?\s*[àa]\s*(?:soupe|caf[ée]|th[ée])|cuill[èe]?r?e?s?\s*[àa]\s*(?:soupe|caf[ée]|th[ée])|cubes?|gousses?|tranches?|bo[îi]tes?|sachets?)?\s*(?:de\s+|d['’]\s*)?(.+)$/i);
  if (mFrac) {
    const nq = Math.round((parseFloat(mFrac[1]) + parseFloat(mFrac[2].replace(",", "."))) * 100) / 100;
    return {
      kind: "broken_fraction",
      badge: "Fraction cassée",
      reason: "La quantité semble mal importée depuis Recipe Keeper.",
      defaultSuggest: "fix",
      suggest: { qty: nq, unit: mapU(mFrac[3]), name: cap(mFrac[4]) }
    };
  }

  const mSlash = s.match(/^(?:\/\s*\d+(?:[.,]\d+)?\s*(?:tasses?|cups?)?\s*)?\/\s*(\d+(?:[.,]\d+)?)\s*(g|kg|ml|cl|l|c\.?\s*[àa]\s*(?:soupe|caf[ée]|th[ée]))\s*(?:de\s+|d['’]\s*)?(.+)$/i);
  if (mSlash) {
    return {
      kind: "leading_slash",
      badge: "Ligne tronquée (/)",
      reason: "Début de fraction coupé lors de l'import.",
      defaultSuggest: "fix",
      suggest: { qty: parseFloat(mSlash[1].replace(",", ".")), unit: mapU(mSlash[2]), name: cap(mSlash[3]) }
    };
  }
  const mSlashCup = s.match(/^\/\s*4\s*cup\s*[àa]\s*soupe\s*(?:de\s+|d['’]\s*)?(.+)$/i);
  if (mSlashCup) {
    return {
      kind: "leading_slash",
      badge: "Ligne tronquée (/)",
      reason: "Probablement ¾ c. à s. coupé lors de l'import.",
      defaultSuggest: "fix",
      suggest: { qty: 0.75, unit: "c. à s.", name: cap(mSlashCup[1]) }
    };
  }

  const mImp = s.match(/^(?:oz|tasses?|cups?)\s*\/\s*(\d+(?:[.,]\d+)?)\s*(g|kg|ml|cl|l)\s*(?:de\s+|d['’]\s*)?(.+)$/i);
  if (mImp) {
    return {
      kind: "unit_in_name",
      badge: "Unité dans le nom",
      reason: "Double unité importée (mesure anglo-saxonne + métrique).",
      defaultSuggest: "fix",
      suggest: { qty: parseFloat(mImp[1].replace(",", ".")), unit: mapU(mImp[2]), name: cap(mImp[3]) }
    };
  }
  const mA100 = s.match(/^à\s+\d+\s*(g|kg|ml|cl|l)\s*(?:de\s+|d['’]\s*)?(.+)$/i);
  if (mA100) {
    return {
      kind: "unit_in_name",
      badge: "Unité dans le nom",
      reason: "L'unité est restée collée dans le libellé.",
      defaultSuggest: "fix",
      suggest: { qty: qNum > 0 ? qNum : 1, unit: mapU(mA100[1]), name: cap(mA100[2]) }
    };
  }
  const mGram = s.match(/^grammes?\s+(?:de\s+|d['’]\s*)?(.+)$/i);
  if (mGram) {
    return {
      kind: "unit_in_name",
      badge: "Unité dans le nom",
      reason: "Le mot « Grammes » est resté dans le nom au lieu de l'unité « g ».",
      defaultSuggest: "fix",
      suggest: { qty: qNum > 0 ? qNum : 1, unit: "g", name: cap(mGram[1]) }
    };
  }
  const mSpoon = s.match(/^(?:(\d+(?:[.,]\d+)?)\s+)?(?:c\.?\s*[àa]\s*(caf[ée]|th[ée]|soupe)|cuill[èe]?r?e?s?\s*[àa]\s*(caf[ée]|th[ée]|soupe))\s+(?:bomb[ée]e?s?\s+)?(?:de\s+|d['’]\s*)?(.+)$/i);
  if (mSpoon) {
    const uRaw = mSpoon[2] || mSpoon[3] || "soupe";
    const sq = mSpoon[1] ? parseFloat(mSpoon[1].replace(",", ".")) : (qNum > 0 ? qNum : 1);
    return {
      kind: "unit_in_name",
      badge: "Unité dans le nom",
      reason: "La cuillère est restée écrite dans le nom du produit.",
      defaultSuggest: "fix",
      suggest: { qty: sq, unit: mapU(uRaw), name: cap(mSpoon[4]) }
    };
  }

  const mTrail = s.match(/^([a-zA-ZÀ-ÿœæŒÆ\s'’\-]{2,40}?)\s+(?:x\s*)?(\d+(?:[.,]\d+)?)\s*(g|kg|cl|ml|l)?$/i);
  if (mTrail && unit === "pièce(s)" && Math.abs((qNum || 0) - 1) < 0.01 && !/%|m\.g\.|\bans?\b/i.test(s)) {
    let nm = cap(mTrail[1]);
    if (/\bpoiseaux?\b/i.test(nm)) nm = nm.replace(/\bpoiseaux?\b/i, "Poireaux");
    if (/\bknac?kis?\b|\bkanckis?\b/i.test(nm)) nm = nm.replace(/\b(?:knac?kis?|kanckis?)\b/i, "Knackis");
    return {
      kind: "trailing_qty",
      badge: "Quantité dans le nom",
      reason: "La quantité est restée écrite à la fin du nom.",
      defaultSuggest: "fix",
      suggest: { qty: parseFloat(mTrail[2].replace(",", ".")), unit: mTrail[3] ? mapU(mTrail[3]) : "pièce(s)", name: nm }
    };
  }

  if (/\brdons?\b/i.test(s)) {
    return {
      kind: "typo_word",
      badge: "Mot tronqué",
      reason: "« Rdons » correspond probablement à « Lardons ».",
      defaultSuggest: "fix",
      suggest: { qty: qNum > 0 ? qNum : 1, unit: unit || "g", name: cap(s.replace(/\brdons?\b/i, "Lardons")) }
    };
  }
  if (/\bpoiseaux?\b/i.test(s)) {
    return {
      kind: "typo_word",
      badge: "Faute de frappe",
      reason: "« Poiseaux » correspond probablement à « Poireaux ».",
      defaultSuggest: "fix",
      suggest: { qty: qNum > 0 ? qNum : 1, unit: unit || "pièce(s)", name: cap(s.replace(/\bpoiseaux?\b/i, "Poireaux")) }
    };
  }
  if (/\bsteacks?\b/i.test(s)) {
    return {
      kind: "typo_word",
      badge: "Orthographe",
      reason: "« Steack » → « Steak » pour mieux fusionner avec les autres plats.",
      defaultSuggest: "fix",
      suggest: { qty: qNum > 0 ? qNum : 1, unit: unit || "pièce(s)", name: cap(s.replace(/\bsteacks?\b/gi, m => m.toLowerCase().endsWith("s") ? "Steaks" : "Steak")) }
    };
  }
  if (/\bkanckis?\b/i.test(s)) {
    return {
      kind: "typo_word",
      badge: "Orthographe",
      reason: "« Kancki » → « Knacki ».",
      defaultSuggest: "fix",
      suggest: { qty: qNum > 0 ? qNum : 1, unit: unit || "pièce(s)", name: cap(s.replace(/\bkanckis?\b/gi, "Knackis")) }
    };
  }
  if (isNaN(qNum) || qNum <= 0) {
    return { kind: "missing_qty", badge: "Quantité nulle", reason: "La quantité est vide ou à zéro.", defaultSuggest: "fix", suggest: { qty: 1, unit: unit || "pièce(s)", name: s } };
  }

  return null;
}

function chooseBestCanonical(members) {
  const scored = members.slice().sort((a, b) => {
    const cleanScore = nm => {
      let sc = 0;
      if (/[àâéèêëîïôùûüçœ]/i.test(nm)) sc += 3;
      if (!/^\d/.test(nm.trim())) sc += 2;
      if (nm[0] === nm[0].toUpperCase()) sc += 1;
      return sc;
    };
    return (b.count - a.count) || (cleanScore(b.name) - cleanScore(a.name)) || a.name.localeCompare(b.name, "fr");
  });
  return scored[0].name;
}

function detectNameGroupsForItems(items) {
  const byKey = {};
  const order = [];
  items.forEach(it => {
    if (!it || !it.name || harmLooksGarbage(it.name)) return;
    const nk = it.normKey || resolveAliasKey(it.name).key;
    if (!byKey[nk]) {
      byKey[nk] = { normKey: nk, name: it.name, tokens: harmTokens(it.name), items: [], count: 0 };
      order.push(nk);
    }
    byKey[nk].items.push(it);
    byKey[nk].count += Math.max(1, (it.sources || []).length);
  });

  const nodes = order.map(k => byKey[k]).filter(n => n.tokens.length > 0);
  const clusters = [];

  nodes.forEach(node => {
    let best = null;
    let bestKind = null;
    for (const c of clusters) {
      const k = harmMatchKind(c.seed.tokens, node.tokens, c.seed.name, node.name);
      if (k === "exact") { best = c; bestKind = "exact"; break; }
      if (k === "typo" && bestKind !== "typo") { best = c; bestKind = "typo"; }
      else if (k === "broad" && !best) { best = c; bestKind = "broad"; }
    }
    if (best) {
      best.members.push(node);
      if (bestKind === "broad") best.kind = "broad";
      else if (bestKind === "typo" && best.kind === "exact") best.kind = "typo";
    } else {
      clusters.push({ seed: node, kind: "exact", members: [node] });
    }
  });

  return clusters
    .filter(c => c.members.length > 1)
    .map(c => {
      const reason = c.kind === "exact"
        ? "Même ingrédient (pluriel, accent ou article différent)"
        : (c.kind === "typo" ? "Orthographe très proche / faute de frappe possible" : "Même base mais libellé différent (à confirmer)");
      const canonical = chooseBestCanonical(c.members);
      const groupId = c.members.map(m => m.normKey).sort().join("||");
      return { groupId, kind: c.kind, reason, canonical, members: c.members };
    })
    .sort((a, b) => {
      const rank = { exact: 0, typo: 1, broad: 2 };
      return (rank[a.kind] - rank[b.kind]) || (b.members.length - a.members.length);
    });
}

function buildListHarmStateFromShoppingList(focusNormKeys = null, opts = {}) {
  const rawItems = shoppingList.map((it, idx) => {
    const conv = normalizeShoppingUnit(it.unit);
    const effKey = resolveAliasKey(it.normKey || it.name).key;
    return {
      ...it,
      sources: Array.isArray(it.sources) ? [...it.sources] : [],
      harmAck: Array.isArray(it.harmAck) ? [...it.harmAck] : [],
      qty: (parseFloat(it.qty) || 0) * conv.mult,
      unit: conv.unit,
      stockDeductedQty: parseFloat(it.stockDeductedQty) || 0,
      stockAddedQty: parseFloat(it.stockAddedQty) || 0,
      _rawIdx: idx,
      _itemKey: buildLineUniqueKey(effKey, conv.unit, it.store, it.variant, it.checked),
      normKey: effKey
    };
  });
  return {
    rawItems,
    lineFixChoices: {},
    storeMergeChoices: {},
    nameMergeChoices: {},
    exactDupChoices: {},
    variantChoices: {},
    multiChoices: {},
    aisleChoices: {},
    roundChoices: {},
    packChoices: {},
    buyOverrides: {},
    stockOverrides: {},
    dirtyPrefs: { storePrefs: {}, weights: {}, roundModes: {}, packs: {} },
    skipPacks: true,
    respectAck: opts.respectAck !== undefined ? !!opts.respectAck : true,
    focusNormKeys: Array.isArray(focusNormKeys) ? focusNormKeys : null,
    revertSnapshot: opts.revertSnapshot || null,
    items: [],
    _lastModel: null
  };
}

function countShoppingListIssues(respectAck = true) {
  try {
    if (!Array.isArray(shoppingList) || !shoppingList.length) return 0;
    const st = buildListHarmStateFromShoppingList(null, { respectAck });
    const model = computeEffectiveReviewModel(st);
    return totalHarmIssuesCount(model);
  } catch (e) {
    return 0;
  }
}

function updateHarmonizeListBadge(knownCount = null) {
  const badge = document.getElementById("harmonize-list-badge");
  const tabCnt = document.getElementById("harm-tab-list-count");
  const n = typeof knownCount === "number" ? knownCount : countShoppingListIssues(true);
  if (tabCnt) tabCnt.textContent = n;
  if (!badge) return;
  if (n > 0) {
    badge.textContent = n;
    badge.classList.remove("hidden");
  } else {
    badge.classList.add("hidden");
  }
}

function renderRelocateAlertBanner(knownCount = null) {
  const el = document.getElementById("relocate-alert-banner");
  if (!el) return;
  if (!_pendingRelocateAlert) {
    el.classList.add("hidden");
    el.innerHTML = "";
    return;
  }
  const n = typeof knownCount === "number" ? knownCount : countShoppingListIssues(true);
  if (n <= 0) {
    _pendingRelocateAlert = null;
    el.classList.add("hidden");
    el.innerHTML = "";
    return;
  }
  el.classList.remove("hidden");
  el.innerHTML = `
    <div class="flex items-center gap-2 min-w-0">
      <span class="text-base">🧬</span>
      <span class="font-bold">Après <strong>${escH(_pendingRelocateAlert.reason)}</strong> : <strong>${n}</strong> doublon(s) / conflit(s) entre magasins ou unités à confirmer.</span>
    </div>
    <div class="flex items-center gap-1.5 shrink-0">
      <button type="button" onclick="openHarmonizeModal('list')" class="px-3 py-1.5 rounded-xl bg-purple-600 text-white text-xs font-extrabold hover:bg-purple-700">Vérifier &amp; confirmer</button>
      <button type="button" onclick="dismissRelocateAlert()" class="w-7 h-7 rounded-lg bg-white border border-purple-200 text-purple-700 font-bold hover:bg-purple-100" title="Fermer">✕</button>
    </div>`;
}

function dismissRelocateAlert() {
  _pendingRelocateAlert = null;
  renderRelocateAlertBanner();
}

function reconcileAfterBulkStoreChange(reasonLabel = "Mise à jour") {
  saveShoppingList();
  const issues = countShoppingListIssues(true);
  if (issues > 0) _pendingRelocateAlert = { reason: reasonLabel, count: issues };
  else _pendingRelocateAlert = null;
  updateHarmonizeListBadge(issues);
  renderRelocateAlertBanner(issues);
  return { issues, merged: 0 };
}

function openHarmonizeConfirmForAction(revertSnapshot, focusNormKeys) {
  _harmonizeScope = "list";
  _harmListState = buildListHarmStateFromShoppingList(focusNormKeys, { respectAck: false, revertSnapshot });
  renderAliasStatus();
  document.getElementById("harmonize-modal")?.classList.remove("hidden");
  syncHarmonizeChrome();
  renderHarmonizeListMode(false);
}

function closeHarmonizeModal() {
  document.getElementById("harmonize-modal")?.classList.add("hidden");
}

function cancelHarmonizeModal() {
  if (_harmonizeScope === "list" && _harmListState && _harmListState.revertSnapshot) {
    const rs = _harmListState.revertSnapshot;
    if (rs.mode === "move") {
      const it = shoppingList.find(x => String(x.id) === String(rs.itemId));
      if (it) {
        it.store = rs.prevStore;
        it.aisle = rs.prevAisle;
        if (rs.prevHarmAck) it.harmAck = rs.prevHarmAck;
        else delete it.harmAck;
      }
      (rs.clearedSiblings || []).forEach(cs => {
        const sib = shoppingList.find(x => String(x.id) === String(cs.id));
        if (sib) sib.harmAck = cs.harmAck;
      });
      notify("↩ Déplacement annulé.");
    } else if (rs.mode === "add") {
      shoppingList = shoppingList.filter(x => String(x.id) !== String(rs.itemId));
      notify("↩ Ajout annulé.");
    }
    _harmListState = null;
    closeHarmonizeModal();
    renderShoppingList();
    return;
  }
  _harmListState = null;
  closeHarmonizeModal();
}

function toggleHarmonizePasteBox() {
  document.getElementById("harmonize-paste-box")?.classList.toggle("hidden");
}

function toggleHarmonizeAll(on) {
  _harmGroups.forEach((_, idx) => {
    const el = document.getElementById(`harm-ck-${idx}`);
    if (el) el.checked = !!on;
  });
}

function toggleHarmShowAcked(on) {
  if (!_harmListState) return;
  _harmListState.respectAck = !on;
  renderHarmonizeListMode(false);
}

function syncHarmonizeChrome() {
  const tList = document.getElementById("harm-tab-list");
  const tLib = document.getElementById("harm-tab-library");
  const libActs = document.getElementById("harm-lib-actions");
  const remWrap = document.getElementById("harm-remember-wrap");
  const applyBtn = document.getElementById("harm-apply-btn");
  const cancelBtn = document.getElementById("harm-cancel-btn");
  const sub = document.getElementById("harm-modal-subtitle");
  const renLbl = document.getElementById("harm-rename-label");
  const isList = _harmonizeScope === "list";
  const rs = isList ? _harmListState?.revertSnapshot : null;

  if (tList) {
    tList.className = `flex-1 py-1.5 rounded-xl text-xs font-extrabold border ${isList ? "border-purple-300 bg-purple-600 text-white" : "border-stone-200 bg-stone-50 text-stone-600 hover:bg-stone-100"}`;
    tList.disabled = !!rs;
  }
  if (tLib) {
    tLib.className = `flex-1 py-1.5 rounded-xl text-xs font-extrabold border ${!isList ? "border-purple-300 bg-purple-600 text-white" : "border-stone-200 bg-stone-50 text-stone-600 hover:bg-stone-100"}`;
    tLib.classList.toggle("hidden", !!rs);
  }
  if (libActs) libActs.classList.toggle("hidden", isList);
  if (remWrap) remWrap.classList.toggle("hidden", !isList);
  if (applyBtn) {
    applyBtn.textContent = rs
      ? (rs.mode === "add" ? "✓ Confirmer l'ajout" : "✓ Confirmer le déplacement")
      : (isList ? "✓ Appliquer à la liste" : "✓ Appliquer");
  }
  if (cancelBtn) {
    cancelBtn.textContent = rs
      ? (rs.mode === "add" ? "↩ Annuler l'ajout" : "↩ Annuler le déplacement")
      : "Annuler";
  }
  if (sub) {
    sub.textContent = rs
      ? rs.label
      : (isList
        ? "Analyse les ingrédients de votre liste actuelle (multi-magasins, doublons, noms proches, unités mixtes, anomalies)."
        : "Analyse avancée de toute la bibliothèque de recettes pour créer des alias durables.");
  }
  if (renLbl) {
    renLbl.textContent = isList
      ? "Appliquer aussi les renommages / corrections dans les recettes (sinon liste de courses uniquement)"
      : "Renommer aussi dans les plats (sinon courses uniquement)";
  }
}

function switchHarmonizeScope(scope) {
  _harmonizeScope = scope === "library" ? "library" : "list";
  if (_harmonizeScope === "list") {
    _harmListState = buildListHarmStateFromShoppingList(null, { respectAck: true });
    syncHarmonizeChrome();
    renderHarmonizeListMode(false);
  } else {
    _harmListState = null;
    syncHarmonizeChrome();
    scanLibraryForHarmonize();
    renderHarmonizeModal();
  }
}

function openHarmonizeModal(scope = "list") {
  renderAliasStatus();
  document.getElementById("harmonize-modal")?.classList.remove("hidden");
  switchHarmonizeScope(scope === "library" ? "library" : "list");
}

function renderHarmonizeListMode(preserveScroll = false) {
  const el = document.getElementById("harmonize-list");
  if (!el) return;
  const prevScroll = preserveScroll ? el.scrollTop : 0;

  if (!shoppingList.length) {
    el.innerHTML = `<div class="bg-white border border-purple-200 rounded-2xl p-5 text-center space-y-2.5">
      <div class="text-2xl">🛒</div>
      <div class="text-sm font-extrabold text-stone-800">Votre liste de courses est vide</div>
      <p class="text-xs text-stone-500">Générez d'abord <b>S1</b>, <b>S2</b> ou <b>S1+S2</b> : l'appli vous guide en 3 étapes (<b>Magasins → Harmoniser → Valider</b>).</p>
      <button type="button" onclick="switchHarmonizeScope('library')" class="px-3.5 py-2 rounded-xl bg-purple-50 text-purple-700 border border-purple-200 text-xs font-bold hover:bg-purple-100">Analyser toute la bibliothèque à la place</button>
    </div>`;
    return;
  }

  if (!_harmListState) _harmListState = buildListHarmStateFromShoppingList(null, { respectAck: true });
  const model = computeEffectiveReviewModel(_harmListState);
  _harmListState._lastModel = model;

  const totalCount = totalHarmIssuesCount(model);
  const unackedGlobal = (!_harmListState.focusNormKeys && _harmListState.respectAck)
    ? totalCount
    : countShoppingListIssues(true);
  const allUnacked = !_harmListState.focusNormKeys
    ? (_harmListState.respectAck ? countShoppingListIssues(false) : totalCount)
    : totalCount;
  const ackedCount = Math.max(0, allUnacked - unackedGlobal);

  const tabCnt = document.getElementById("harm-tab-list-count");
  if (tabCnt) tabCnt.textContent = unackedGlobal;

  const headerParts = [];
  if (_harmListState.revertSnapshot) {
    headerParts.push(`<div class="bg-orange-50 border border-orange-300 rounded-xl px-3 py-2 text-[11px] font-bold text-orange-950">
      ⚠️ <strong>Confirmation requise :</strong> ${escH(_harmListState.revertSnapshot.label)} crée un doublon ou un conflit ci-dessous. Choisissez votre action puis validez (ou annulez pour revenir en arrière).
    </div>`);
  } else if (ackedCount > 0) {
    headerParts.push(`<label class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-stone-600 cursor-pointer">
      <input type="checkbox" ${!_harmListState.respectAck ? "checked" : ""} onchange="toggleHarmShowAcked(this.checked)" class="accent-purple-600 w-3.5 h-3.5">
      Afficher aussi les choix déjà confirmés « garder séparés » (${ackedCount})
    </label>`);
  }

  if (!totalCount) {
    el.innerHTML = headerParts.join("") + `<div class="bg-emerald-50 border border-emerald-200 rounded-2xl p-5 text-center space-y-1.5">
      <div class="text-2xl">✅</div>
      <div class="text-sm font-extrabold text-emerald-900">Tout est propre dans cette liste !</div>
      <p class="text-xs text-emerald-800">Aucun doublon, conflit multi-magasins, nom proche, unité mixte ni anomalie détecté parmi les ${shoppingList.length} article(s) actuels.</p>
    </div>`;
    return;
  }

  el.innerHTML = headerParts.join("") + buildReviewIssuesHtml(model, "harm");
  if (preserveScroll) el.scrollTop = prevScroll;
}

function scanLibraryForHarmonize() {
  const counts = {};
  const add = n => {
    if (n && typeof n === "string") {
      const v = n.trim();
      if (v.length > 1 && !harmLooksGarbage(v)) counts[v] = (counts[v] || 0) + 1;
    }
  };
  meals.forEach(m => (m.ingredients || []).forEach(i => add(i && i.name)));
  stock.forEach(s => add(s && s.name));
  recurringGroups.forEach(g => (g.items || []).forEach(r => add(r && r.name)));
  shoppingList.forEach(it => add(it && it.name));

  const list = Object.keys(counts)
    .map(n => ({ name: n, n: counts[n], t: harmTokens(n) }))
    .filter(item => item.t.length > 0);

  const groups = [];
  list.forEach(item => {
    let best = null;
    let bestKind = null;
    for (const g of groups) {
      const k = harmMatchKind(g.seed.t, item.t, g.seed.name, item.name);
      if (k === "exact") { best = g; bestKind = "exact"; break; }
      if (k === "typo" && bestKind !== "typo") { best = g; bestKind = "typo"; }
      else if (k === "broad" && !best) { best = g; bestKind = "broad"; }
    }
    if (best) {
      best.items.push(item);
      if (bestKind === "broad") best.kind = "broad";
      else if (bestKind === "typo" && best.kind === "exact") best.kind = "typo";
    } else {
      groups.push({ seed: item, kind: "exact", items: [item] });
    }
  });

  _harmGroups = groups
    .filter(g => g.items.length > 1)
    .filter(g => new Set(g.items.map(x => resolveAliasKey(x.name).key)).size > 1)
    .map(g => {
      const sorted = g.items.slice().sort((a, b) => (b.n - a.n) || a.name.localeCompare(b.name, "fr"));
      return { canonical: sorted[0].name, kind: g.kind, variants: sorted.map(x => ({ name: x.name, n: x.n })) };
    })
    .sort((a, b) => {
      const rank = { exact: 0, typo: 1, broad: 2 };
      return (rank[a.kind] - rank[b.kind]) || (b.variants.length - a.variants.length);
    })
    .slice(0, 80);

  _harmGarbage = [];
  const seenG = {};
  meals.forEach(m => (m.ingredients || []).forEach(i => {
    if (i && typeof i.name === "string" && harmLooksGarbage(i.name)) {
      const key = i.name.trim().toLowerCase();
      if (!seenG[key]) {
        seenG[key] = 1;
        _harmGarbage.push({ name: i.name.trim(), mealName: m.name });
      }
    }
  }));
}

function renderHarmonizeModal() {
  const el = document.getElementById("harmonize-list");
  if (!el) return;
  const parts = [];
  if (_harmGroups.length) {
    parts.push(`<div class="text-[10px] font-black uppercase text-purple-700 pt-1">🔗 Noms similaires détectés (${_harmGroups.length} groupe(s) — cochez ce que vous confirmez)</div>`);
    _harmGroups.forEach((g, idx) => {
      const isExact = g.kind === "exact";
      const lbl = isExact ? "Doublon →" : (g.kind === "typo" ? "Faute ? →" : "Optionnel →");
      parts.push(`<div class="bg-white border ${isExact ? "border-purple-200" : "border-stone-200"} rounded-xl px-2.5 py-2 space-y-1">
        <label class="flex items-center gap-2 text-[11px] font-bold cursor-pointer">
          <input type="checkbox" id="harm-ck-${idx}" class="accent-purple-600 w-4 h-4 shrink-0">
          <span class="shrink-0">${lbl}</span>
          <input type="text" id="harm-name-${idx}" value="${escH(g.canonical)}" onclick="event.stopPropagation()" class="flex-1 min-w-[100px] px-2 py-1 border border-stone-200 rounded-lg text-[11px] font-bold outline-none focus:border-purple-400">
        </label>
        <div class="text-[10px] text-stone-500 pl-6">${g.variants.map(v => `${escH(v.name)} (×${v.n})`).join(" · ")}</div>
      </div>`);
    });
  } else {
    parts.push('<div class="text-xs text-stone-500 text-center py-4">Aucun nouveau nom similaire détecté dans la bibliothèque. 👍</div>');
  }
  if (_harmGarbage.length) {
    parts.push(`<div class="text-[10px] font-black uppercase text-amber-700 pt-2">🗑 Lignes parasites détectées dans les recettes (${_harmGarbage.length} — décochées par défaut)</div>`);
    _harmGarbage.forEach((g, i) => {
      parts.push(`<label class="flex items-start gap-2 bg-amber-50/40 border border-amber-200 rounded-xl px-2.5 py-2 text-[11px] cursor-pointer">
        <input type="checkbox" id="harm-del-${i}" class="accent-amber-600 mt-0.5 shrink-0">
        <span class="flex-1 min-w-0">
          <span class="block text-stone-700 break-words">${escH(g.name.slice(0, 120))}${g.name.length > 120 ? "…" : ""}</span>
          <span class="text-[9px] font-bold text-amber-700">Dans : ${escH(g.mealName)}</span>
        </span>
      </label>`);
    });
  }
  el.innerHTML = parts.join("");
}

function addAliasGroup(canonical, variants) {
  const cleanCanon = String(canonical || "").trim();
  const canonKey = normalizeIngredientKey(cleanCanon);
  if (!canonKey) return;
  let entry = aliasGroups.find(g => g.canonKey === canonKey);
  if (!entry) {
    entry = { nom: cleanCanon, canonKey, variantes: [], keys: [] };
    aliasGroups.push(entry);
  }
  entry.nom = cleanCanon;
  [cleanCanon].concat(variants || []).forEach(v => {
    const cleanV = String(v || "").trim();
    const k = normalizeIngredientKey(cleanV);
    if (!k || k === canonKey) return;
    if (!entry.variantes.some(x => x.toLowerCase() === cleanV.toLowerCase())) entry.variantes.push(cleanV);
    if (!entry.keys.includes(k)) entry.keys.push(k);
  });
  aliasGroups.forEach(g => {
    if (g === entry) return;
    g.variantes = (g.variantes || []).filter(v => !entry.keys.includes(normalizeIngredientKey(v)) && normalizeIngredientKey(v) !== entry.canonKey);
    g.keys = (g.keys || []).filter(k => !entry.keys.includes(k) && k !== entry.canonKey);
  });
  aliasGroups = aliasGroups.filter(g => Array.isArray(g.keys) && g.keys.length > 0);
}

function renameEverywhere(variant, canonical) {
  const vLow = String(variant || "").toLowerCase().trim();
  const ck = normalizeIngredientKey(canonical);
  const vk = normalizeIngredientKey(variant);
  meals.forEach(m => (m.ingredients || []).forEach(ing => {
    if (ing && typeof ing.name === "string" && ing.name.trim().toLowerCase() === vLow) ing.name = canonical;
  }));
  stock.forEach(s => {
    if (s && typeof s.name === "string" && s.name.trim().toLowerCase() === vLow) {
      s.name = canonical;
      s.normKey = ck;
    }
  });
  recurringGroups.forEach(g => (g.items || []).forEach(r => {
    if (r && typeof r.name === "string" && r.name.trim().toLowerCase() === vLow) {
      r.name = canonical;
      if (r.normKey !== undefined) r.normKey = ck;
    }
  }));
  shoppingList.forEach(it => {
    if (it && typeof it.name === "string" && it.name.trim().toLowerCase() === vLow) {
      it.name = canonical;
      it.normKey = ck;
    }
  });
  if (vk && ck && vk !== ck) {
    if (productPrefs[vk] && !productPrefs[ck]) { productPrefs[ck] = productPrefs[vk]; delete productPrefs[vk]; }
    if (itemPrices[vk] !== undefined && itemPrices[ck] === undefined) { itemPrices[ck] = itemPrices[vk]; }
  }
}

function dedupeShoppingListByNorm() {
  const map = {};
  const out = [];
  shoppingList.forEach(rawIt => {
    const it = { ...rawIt, sources: Array.isArray(rawIt.sources) ? [...rawIt.sources] : [] };
    const conv = normalizeShoppingUnit(it.unit);
    const q = (parseFloat(it.qty) || 0) * conv.mult;
    const u = conv.unit;
    const sdq = parseFloat(it.stockDeductedQty) || 0;
    const saq = parseFloat(it.stockAddedQty) || 0;

    const resolved = resolveAliasKey(it.normKey || it.name);
    it.normKey = resolved.key;
    if (resolved.nom) it.name = resolved.nom.charAt(0).toUpperCase() + resolved.nom.slice(1);
    it.qty = q;
    it.unit = u;
    if (sdq > 0) it.stockDeductedQty = sdq;
    if (saq > 0) it.stockAddedQty = saq;

    const k = buildLineUniqueKey(it.normKey, u, it.store, it.variant, it.checked);
    if (map[k]) {
      const target = map[k];
      target.qty = Math.round((target.qty + q) * 10) / 10;
      if (sdq > 0) {
        target.stockDeducted = true;
        target.stockDeductedQty = Math.round(((target.stockDeductedQty || 0) + sdq) * 10) / 10;
      }
      if (it.stockAdded || target.stockAdded) {
        target.stockAdded = Boolean(target.stockAdded || it.stockAdded);
        target.stockAddedQty = Math.round(((target.stockAddedQty || 0) + saq) * 10) / 10;
        if (!target.stockAddedUnit && it.stockAddedUnit) target.stockAddedUnit = it.stockAddedUnit;
      }
      target.checked = Boolean(target.checked && it.checked);
      if (it.variant && !target.variant) target.variant = it.variant;
      if (it.dayTag && !target.dayTag) target.dayTag = it.dayTag;
      if (target.manualEdited || it.manualEdited) target.manualEdited = true;
      (it.sources || []).forEach(s => { if (!target.sources.includes(s)) target.sources.push(s); });
    } else {
      map[k] = it;
      out.push(it);
    }
  });
  shoppingList = finalizeQuantities(out);
}

function applyHarmonize() {
  if (_harmonizeScope === "list") {
    applyHarmonizeListMode();
    return;
  }

  let nAlias = 0, nRename = 0, nDel = 0;
  const renameMeals = !!document.getElementById("harm-rename-meals")?.checked;
  _harmGroups.forEach((g, idx) => {
    if (!document.getElementById(`harm-ck-${idx}`)?.checked) return;
    const inp = document.getElementById(`harm-name-${idx}`);
    const canonical = (((inp && inp.value) || g.canonical) + "").trim() || g.canonical;
    const variants = g.variants.map(v => v.name).filter(n => n.toLowerCase().trim() !== canonical.toLowerCase().trim());
    if (!variants.length) return;
    addAliasGroup(canonical, variants);
    nAlias++;
    if (renameMeals) variants.forEach(v => { renameEverywhere(v, canonical); nRename++; });
  });
  _harmGarbage.forEach((g, i) => {
    if (!document.getElementById(`harm-del-${i}`)?.checked) return;
    const low = g.name.toLowerCase().trim();
    meals.forEach(m => {
      m.ingredients = (m.ingredients || []).filter(ing => !(ing && typeof ing.name === "string" && ing.name.trim().toLowerCase() === low));
    });
    nDel++;
  });
  if (nAlias || nRename || nDel) {
    if (nAlias) saveAliasGroups();
    if (renameMeals || nDel) {
      saveMeals(); saveRecurring(); saveStock(); saveProductPrefs();
      if (renameMeals) saveItemPrices();
    }
    if (nAlias) reconcileAfterBulkStoreChange("Alias bibliothèque");
    renderAll();
    renderAliasStatus();
    notify(`🧬 ${nAlias} regroupement(s) enregistré(s)` + (nRename ? `, ${nRename} renommage(s) dans les plats` : "") + (nDel ? `, ${nDel} ligne(s) nettoyée(s)` : "") + ".");
  } else {
    notify("Aucune sélection : aucune modification effectuée.");
  }
  _harmGroups = [];
  _harmGarbage = [];
  closeHarmonizeModal();
}

function applyHarmonizeListMode() {
  if (!_harmListState || !_harmListState._lastModel) {
    closeHarmonizeModal();
    return;
  }
  const model = _harmListState._lastModel;
  const rs = _harmListState.revertSnapshot;
  const rememberAliases = !!document.getElementById("harm-remember-aliases")?.checked;
  const renameMeals = !!document.getElementById("harm-rename-meals")?.checked;

  model.multiStoreDecisions.forEach(ms => { ms.remember = rememberAliases; });
  model.nameDecisions.forEach(nd => { nd.remember = rememberAliases; });

  const res = applyRecipeFixesAndRenames(model, renameMeals, true);
  let nStorePref = res.nStorePref;

  if (rs && rs.saveStorePref && rememberAliases) {
    const sp = rs.saveStorePref;
    const movedItem = model.effectiveItems.find(x =>
      String(x.id) === String(rs.itemId) || (Array.isArray(x._mergedIds) && x._mergedIds.some(mid => String(mid) === String(rs.itemId)))
    );
    const finalStore = movedItem ? movedItem.store : sp.store;
    const finalAisle = movedItem ? movedItem.aisle : sp.aisle;
    rememberProductPref(sp.name, finalStore, finalAisle, { deferSave: true, manual: true });
    nStorePref++;
  }

  if (nStorePref) saveProductPrefs();
  if (res.nAlias) saveAliasGroups();
  if (res.nMealEdit) {
    saveMeals(); saveRecurring(); saveStock(); saveProductPrefs(); saveItemPrices();
  }

  let prefsChanged = false;
  if (_harmListState.dirtyPrefs && typeof unitPrefs === "object" && unitPrefs) {
    Object.keys(_harmListState.dirtyPrefs.weights || {}).forEach(k => {
      unitPrefs[k] = Object.assign({}, unitPrefs[k] || {}, _harmListState.dirtyPrefs.weights[k]);
      prefsChanged = true;
    });
  }
  if (prefsChanged && typeof saveUnitPrefs === "function") saveUnitPrefs();

  shoppingList = finalizeQuantities(model.effectiveItems.map(cleanTempReviewFields));
  saveShoppingList();
  _harmListState = null;
  if (countShoppingListIssues(true) === 0) _pendingRelocateAlert = null;
  renderAll();
  renderAliasStatus();
  closeHarmonizeModal();
  const labelAction = rs ? (rs.mode === "add" ? "Ajout confirmé" : "Déplacement confirmé") : "Liste harmonisée";
  notify(`🧬 ${labelAction} (${shoppingList.length} article(s))` + (res.nAlias ? ` • ${res.nAlias} alias` : "") + (nStorePref ? ` • ${nStorePref} magasin(s)` : "") + (res.nMealEdit ? ` • ${res.nMealEdit} recette(s)` : "") + ".");
}

function applyHarmonizeJson() {
  const ta = document.getElementById("harmonize-json");
  if (!ta) return;
  let j;
  try { j = JSON.parse((ta.value || "").replace(/```json/gi, "").replace(/```/g, "").trim()); }
  catch (e) { notify("JSON invalide : " + (e && e.message ? e.message : e)); return; }
  let raw = [];
  if (Array.isArray(j)) raw = j;
  else if (Array.isArray(j.groupes)) raw = j.groupes;
  else if (j && typeof j === "object") raw = Object.keys(j).map(k => ({ nom: k, variantes: Array.isArray(j[k]) ? j[k] : [j[k]] }));
  const groups = raw
    .map(g => ({ nom: g.nom || g.name || g.canonical, variantes: Array.isArray(g.variantes) ? g.variantes : (Array.isArray(g.variants) ? g.variants : []) }))
    .filter(g => g.nom && g.variantes.length);
  if (!groups.length) { notify('JSON non reconnu : format attendu [{"nom":"...","variantes":["..."]}]'); return; }
  const renameMeals = !!document.getElementById("harm-json-rename-meals")?.checked;
  let nAlias = 0, nRename = 0;
  groups.forEach(g => {
    const variants = g.variantes.map(String).filter(v => v.toLowerCase().trim() !== String(g.nom).toLowerCase().trim());
    if (!variants.length) return;
    addAliasGroup(String(g.nom), variants);
    nAlias++;
    if (renameMeals) variants.forEach(v => { renameEverywhere(v, String(g.nom)); nRename++; });
  });
  if (nAlias) {
    saveAliasGroups();
    reconcileAfterBulkStoreChange("Alias JSON");
  }
  if (renameMeals) {
    saveMeals(); saveRecurring(); saveStock(); saveProductPrefs(); saveItemPrices();
  }
  renderAll();
  renderAliasStatus();
  ta.value = "";
  toggleHarmonizePasteBox();
  notify(`🧬 JSON appliqué : ${nAlias} regroupement(s)` + (nRename ? `, ${nRename} renommage(s) dans les plats` : "") + ".");
}

function removeAliasGroup(idx) {
  if (!Array.isArray(aliasGroups) || !aliasGroups[idx]) return;
  const g = aliasGroups[idx];
  aliasGroups.splice(idx, 1);
  saveAliasGroups();
  renderAliasStatus();
  notify(`Regroupement « ${g.nom} » supprimé (les recettes sont intactes).`);
}

function renderAliasStatus() {
  const el = document.getElementById("alias-status");
  if (!el) return;
  const n = Array.isArray(aliasGroups) ? aliasGroups.length : 0;
  const tot = n ? aliasGroups.reduce((s, g) => s + (Array.isArray(g.variantes) ? g.variantes.length : 0), 0) : 0;
  if (!n) {
    el.innerHTML = '<span class="text-[11px] text-stone-400">Aucun regroupement mémorisé pour l\'instant.</span>';
    return;
  }
  el.innerHTML = `
    <div class="space-y-1.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="text-[11px] font-bold text-purple-700">${n} regroupement(s) mémorisé(s) (${tot} variante(s)) — fusionnés automatiquement aux courses.</span>
        <button type="button" onclick="clearAliasGroups()" class="text-[11px] font-bold text-red-500 hover:underline">Tout effacer</button>
      </div>
      <details class="bg-purple-50/50 border border-purple-200 rounded-xl p-2 text-[11px]">
        <summary class="font-bold text-purple-800 cursor-pointer select-none">Voir / supprimer un regroupement</summary>
        <div class="mt-2 space-y-1 max-h-48 overflow-y-auto">
          ${aliasGroups.map((g, idx) => `
            <div class="flex items-center justify-between gap-2 bg-white border border-purple-100 rounded-lg px-2 py-1">
              <div class="min-w-0 flex-1">
                <strong class="text-stone-800">${escH(g.nom)}</strong>
                <span class="text-[10px] text-stone-500"> ← ${escH((g.variantes || []).join(", "))}</span>
              </div>
              <button type="button" onclick="removeAliasGroup(${idx})" class="text-stone-400 hover:text-red-500 px-1 font-bold shrink-0" title="Supprimer ce regroupement">✕</button>
            </div>`).join("")}
        </div>
      </details>
    </div>`;
}

function clearAliasGroups() {
  if (!aliasGroups.length) return;
  if (!confirm("Effacer tous les regroupements mémorisés ? Les noms dans vos plats ne sont pas affectés ; les lignes déjà fusionnées de la liste actuelle resteront fusionnées jusqu'à la prochaine génération.")) return;
  aliasGroups = [];
  saveAliasGroups();
  renderShoppingList();
  renderAliasStatus();
  notify("Regroupements effacés.");
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => {
    if (typeof renderAliasStatus === "function") renderAliasStatus();
    const _initIssues = typeof countShoppingListIssues === "function" ? countShoppingListIssues(true) : 0;
    if (typeof updateHarmonizeListBadge === "function") updateHarmonizeListBadge(_initIssues);
    if (typeof renderRelocateAlertBanner === "function") renderRelocateAlertBanner(_initIssues);
  });
}

// Fermeture propre des modales à la touche Échap sur PC
document.addEventListener("keydown", ev => {
  if (ev.key !== "Escape") return;
  const isOpen = id => { const el = document.getElementById(id); return el && !el.classList.contains("hidden"); };
  if (isOpen("price-modal")) { closePriceModal(); return; }
  if (isOpen("variant-modal")) { closeVariantModal(); return; }
  if (isOpen("dish-remove-modal")) { closeDishRemoveModal(false); return; }
  if (isOpen("harmonize-modal")) { cancelHarmonizeModal(); return; }
  if (isOpen("gen-review-modal")) { cancelGenReview(); return; }
  if (isOpen("ai-sort-modal") && typeof closeAiSortModal === "function") { closeAiSortModal(); return; }
  if (isOpen("receipt-modal") && typeof closeReceiptModal === "function") { closeReceiptModal(); return; }
  if (isOpen("loc-modal") && typeof closeLocModal === "function") { closeLocModal(); return; }
  if (isOpen("recipe-modal") && typeof closeRecipeModal === "function") { closeRecipeModal(); return; }
  if (isOpen("slot-modal") && typeof closeSlotModal === "function") { closeSlotModal(); return; }
});
