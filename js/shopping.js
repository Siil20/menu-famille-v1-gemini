let hideCheckedItems = false;
let pendingReview = null;
let activePriceNormKey = null;

function escH(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escA(s) {
  return String(s == null ? "" : s).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

const DEFAULT_PRICES_MAP = {};
DEFAULT_PRICES_RAW.forEach(([k, v]) => {
  DEFAULT_PRICES_MAP[normalizeIngredientKey(k)] = v;
});

function baseOf(qty, unit) {
  let q = parseFloat(qty) || 0;
  let u = (unit || "pièce(s)").trim();
  if (u === "kg") { q *= 1000; u = "g"; }
  if (u === "L" || u === "cl") { q *= (u === "cl" ? 10 : 1000); u = "ml"; }
  return { qty: q, unit: u };
}

function priceOf(it) {
  let p = itemPrices[it.normKey];
  if (p === undefined) p = DEFAULT_PRICES_MAP[it.normKey];
  if (p === undefined) return null;
  const b = baseOf(it.qty, it.unit);
  if (b.unit === "g" || b.unit === "ml") return p * (b.qty / 1000);
  return p * b.qty;
}

function guessStoreAndAisle(name) {
  const key = normalizeIngredientKey(name);
  if (productPrefs[key]) return productPrefs[key];
  const n = (name || "").toLowerCase();
  if (/deo|déo|déodorant|gel douche|shampoing|dentifrice|savon|lessive|papier toilette|sopalin|éponge|liquide vaisselle/.test(n)) {
    return { store: stores.includes("Carrefour") ? "Carrefour" : stores[0], aisle: "Hygiène & Maison" };
  }
  if (/tomate|courgette|oignon|carotte|salade|endive|pomme de terre|pdt|poireau|brocoli|épinard|poivron|concombre|champignon/.test(n)) {
    return { store: stores[0], aisle: "Fruits & Légumes" };
  }
  if (/saumon|cabillaud|poisson|poulet|steak|bœuf|boeuf|porc|saucisse|viande/.test(n)) {
    return { store: stores.includes("Carrefour") ? "Carrefour" : stores[0], aisle: "Poissonnerie & Boucherie" };
  }
  if (/jambon|lardon|bacon|fromage|raclette|chèvre|mozzarella|camembert|gruyère|crème|lait|œuf|oeuf|beurre/.test(n)) {
    return { store: stores[0], aisle: "Frais / Charcuterie / Fromage" };
  }
  if (/pâte|riz|farine|lentille|semoule|gnocchi|lasagne|café/.test(n)) {
    return { store: stores[0], aisle: "Épicerie salée / Pâtes / Riz" };
  }
  if (/surgel|frite/.test(n)) return { store: stores[0], aisle: "Surgelés" };
  if (/eau|bière|jus|soda/.test(n)) return { store: stores[0], aisle: "Boissons" };
  return { store: stores[0], aisle: (aislesConfig[stores[0]] || ["Épicerie salée / Pâtes / Riz"])[0] };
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

  // Clé = nom exact normalisé + unité : garde "tomates (g)" et "tomates (pièce(s))" séparés,
  // ainsi que "oignon" et "oignon rouge", ou "steak haché en vrac" et "steak haché individuel"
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

function generateShoppingList(scope, navigate = true) {
  if (vacationMode) {
    notify("🏖 Mode vacances actif : génération désactivée.");
    return;
  }
  const agg = {};
  const missingMeals = new Map();
  let scheduledCount = 0;

  // Conserver les articles existants
  shoppingList.forEach(it => {
    const grossQty = (parseFloat(it.qty) || 0) + (parseFloat(it.stockDeductedQty) || 0);
    mergeOrAddShoppingItem(agg, it.name, grossQty, it.unit, (it.sources || [])[0] || "", { store: it.store, aisle: it.aisle });
    const mk = `${it.normKey}__${baseOf(it.qty, it.unit).unit}`;
    if (agg[mk]) {
      agg[mk].checked = !!it.checked;
      (it.sources || []).forEach(s => { if (!agg[mk].sources.includes(s)) agg[mk].sources.push(s); });
    }
  });

  const targetSlots = [];
  if (scope === "slot") {
    if (!activeModalRef) { notify("Ouvrez une case du planning."); return; }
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

  targetSlots.forEach(({ wk, sk }) => {
    getEntries(wk, sk).forEach(entry => {
      if (!entry || !entry.name || entry.isEvent) return;
      if (EXCLUDED_MEAL_NAMES.includes(entry.name.toLowerCase())) return;
      scheduledCount++;
      const mealDef = meals.find(m => m.id === entry.id) || meals.find(m => normalizeTitleKey(m.name) === normalizeTitleKey(entry.name));
      if (mealDef && Array.isArray(mealDef.ingredients) && mealDef.ingredients.length > 0) {
        const srcLabel = entrySourceLabel(entry);
        if (Object.values(agg).some(x => (x.sources || []).includes(srcLabel))) return;
        const ratio = entryRatioFor(entry, mealDef);
        mealDef.ingredients.forEach(ing => {
          mergeOrAddShoppingItem(agg, ing.name, (ing.qty || 1) * ratio, ing.unit, srcLabel);
        });
      } else {
        missingMeals.set(mealDef ? mealDef.id : entry.id, entry.name);
      }
    });
  });

  if (scheduledCount > 0) {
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
  if (missingMeals.size > 0) {
    banner.classList.remove("hidden");
    listEl.innerHTML = Array.from(missingMeals.entries()).map(([id, name]) =>
      `<button onclick="startEdit(${id})" class="px-2.5 py-1 bg-white border border-amber-300 rounded-lg text-[11px] font-bold text-amber-900 hover:bg-amber-100">⚠ « ${escH(name)} » — ajouter ingrédients</button>`
    ).join("");
  } else {
    banner.classList.add("hidden");
  }

  if (!Object.keys(agg).length) {
    notify("Aucun ingrédient à générer pour cette période.");
    return;
  }

  pendingReview = {
    navigate,
    items: Object.values(agg).map((it, i) => {
      const stockTotal = stock.filter(s => s.normKey === it.normKey && s.unit === it.unit).reduce((t, s) => t + s.qty, 0);
      return { ...it, reviewId: i, _stockTotal: Math.round(stockTotal * 10) / 10 };
    })
  };
  document.getElementById("gen-review-subtitle").textContent = "Cochez ce que vous voulez ajouter et déduire du stock.";
  document.getElementById("gen-review-list").innerHTML = pendingReview.items.map(it => `
    <div class="flex items-start gap-2 bg-white border border-stone-200 rounded-xl p-2.5">
      <input type="checkbox" id="gr-buy-${it.reviewId}" checked class="mt-1 accent-emerald-600 w-4 h-4 shrink-0">
      <div class="flex-1 min-w-0">
        <div class="text-xs font-extrabold text-stone-900">${escH(it.name)}</div>
        <div class="text-[10px] text-stone-500">${fmtReviewQty(it.qty, it.unit)}${it.sources.length ? " • " + escH(it.sources.join(" • ")) : ""}</div>
        ${it._stockTotal > 0 ? `<div class="text-[10px] font-bold text-cyan-700">🧊 Stock : ${fmtReviewQty(it._stockTotal, it.unit)}</div>` : ""}
      </div>
      ${it._stockTotal > 0 ? `<label class="flex items-center gap-1 shrink-0 text-[10px] font-bold text-cyan-700 bg-cyan-50 border border-cyan-200 rounded-lg px-2 py-1"><input type="checkbox" id="gr-stock-${it.reviewId}" checked class="accent-cyan-600 w-3.5 h-3.5">déduire</label>` : ""}
    </div>`).join("");
  document.getElementById("gen-review-modal").classList.remove("hidden");
}

function cancelGenReview() {
  pendingReview = null;
  document.getElementById("gen-review-modal").classList.add("hidden");
}

function applyGenReview() {
  if (!pendingReview) return;
  const { navigate, items } = pendingReview;
  const finalItems = items.map(it => {
    if (!document.getElementById(`gr-buy-${it.reviewId}`)?.checked) return null;
    const out = { ...it };
    delete out.reviewId; delete out._stockTotal;
    if (document.getElementById(`gr-stock-${it.reviewId}`)?.checked && it._stockTotal > 0) {
      const deductQty = Math.min(it._stockTotal, it.qty);
      out.qty = Math.round((it.qty - deductQty) * 10) / 10;
      out.stockDeductedQty = deductQty;
    }
    return out;
  }).filter(it => it && it.qty > 0);

  shoppingList = finalizeQuantities(finalItems).map(it => {
    const ovKey = `${it.normKey}__${it.unit}`;
    if (manualQtyOverrides[ovKey] !== undefined) return { ...it, qty: manualQtyOverrides[ovKey], manualEdited: true };
    return it;
  });

  saveShoppingList();
  pendingReview = null;
  document.getElementById("gen-review-modal").classList.add("hidden");
  if (navigate) switchTab("shopping");
  else renderShoppingList();
}

function togglePasteBox() {
  document.getElementById("paste-rk-box").classList.toggle("hidden");
}

function importPastedShoppingList(replace) {
  const raw = document.getElementById("rk-paste-textarea").value.trim();
  if (!raw) return;
  const agg = {};
  if (!replace) {
    shoppingList.forEach(it => mergeOrAddShoppingItem(agg, it.name, it.qty, it.unit, (it.sources || [])[0] || "", { store: it.store, aisle: it.aisle }));
  }
  raw.split("\n").map(l => l.replace(/^[-*•\d.)\s]+/, "").trim()).filter(Boolean).forEach(line => {
    if (line.includes("|")) {
      const parts = line.split("|").map(p => p.trim());
      const store = stores.find(s => s.toLowerCase() === parts[0].toLowerCase()) || parts[0] || stores[0];
      if (!stores.includes(store)) {
        stores.push(store);
        aislesConfig[store] = [...DEFAULT_AISLES_LIDL];
        saveStores(); saveAislesConfig(); populateStoreSelects(); renderAislesSettings();
      }
      const aisle = parts[1] || (aislesConfig[store] || [])[0] || "Épicerie salée / Pâtes / Riz";
      const name = parts[2] || parts[0];
      const qMatch = (parts[3] || "1 pièce(s)").match(/^([\d.,]+)\s*(.*)$/);
      const qty = qMatch ? parseFloat(qMatch[1].replace(",", ".")) : 1;
      const unit = (qMatch && qMatch[2]) ? qMatch[2].trim() : "pièce(s)";
      productPrefs[normalizeIngredientKey(name)] = { store, aisle };
      mergeOrAddShoppingItem(agg, name, qty, unit, "Import", { store, aisle });
      return;
    }
    const parsed = parseIngredientLine(line);
    if (parsed) mergeOrAddShoppingItem(agg, parsed.name, parsed.qty, parsed.unit, "Import");
  });
  saveProductPrefs();
  shoppingList = finalizeQuantities(Object.values(agg));
  saveShoppingList();
  document.getElementById("rk-paste-textarea").value = "";
  togglePasteBox();
  renderShoppingList();
}

function addQuickShoppingItem() {
  const name = document.getElementById("quick-item-name").value.trim();
  if (!name) return;
  const qty = parseFloat(document.getElementById("quick-item-qty").value) || 1;
  const unit = document.getElementById("quick-item-unit").value;
  const store = document.getElementById("quick-item-store").value || stores[0];
  const aisle = document.getElementById("quick-item-aisle").value || (aislesConfig[store] || [])[0];
  const normKey = normalizeIngredientKey(name);
  productPrefs[normKey] = { store, aisle };
  saveProductPrefs();
  shoppingList.push({
    id: Date.now() + Math.random(),
    normKey, name, qty, unit, store, aisle,
    checked: false, sources: ["Ajout manuel"]
  });
  document.getElementById("quick-item-name").value = "";
  saveShoppingList();
  renderShoppingList();
}

function toggleCheckItem(id) {
  const it = shoppingList.find(x => x.id === id);
  if (!it) return;
  it.checked = !it.checked;
  if (it.checked && !it.stockAdded) {
    const b = baseOf(it.qty, it.unit);
    const ex = stock.find(s => s.normKey === it.normKey && s.unit === b.unit);
    if (ex) ex.qty = Math.round((ex.qty + b.qty) * 10) / 10;
    else stock.push({ id: Date.now() + Math.random(), normKey: it.normKey, name: it.name, qty: b.qty, unit: b.unit, loc: guessLocation(it.name), exp: "" });
    it.stockAdded = true;
    it.stockAddedQty = b.qty;
    notify(`🧊 « ${it.name} » rangé au stock.`);
  } else if (!it.checked && it.stockAdded) {
    const b = baseOf(it.stockAddedQty || it.qty, it.unit);
    const idx = stock.findIndex(s => s.normKey === it.normKey && s.unit === b.unit);
    if (idx >= 0) {
      stock[idx].qty = Math.round((stock[idx].qty - b.qty) * 10) / 10;
      if (stock[idx].qty <= 0) stock.splice(idx, 1);
    }
    it.stockAdded = false;
    it.stockAddedQty = null;
  }
  saveStock(); saveShoppingList(); renderShoppingList(); renderStockMini();
}

function switchItemStore(id) {
  const it = shoppingList.find(x => x.id === id);
  if (!it) return;
  it.store = stores[(stores.indexOf(it.store) + 1) % stores.length];
  if (!(aislesConfig[it.store] || []).includes(it.aisle)) it.aisle = (aislesConfig[it.store] || ["Autres"])[0];
  productPrefs[it.normKey] = { store: it.store, aisle: it.aisle };
  saveProductPrefs(); saveShoppingList(); renderShoppingList();
}

function changeItemAisle(id, newAisle) {
  const it = shoppingList.find(x => x.id === id);
  if (!it) return;
  it.aisle = newAisle;
  productPrefs[it.normKey] = { store: it.store, aisle: newAisle };
  saveProductPrefs(); saveShoppingList(); renderShoppingList();
}

function updateShoppingItemQty(id, val) {
  const it = shoppingList.find(x => x.id === id);
  const parsed = parseFloat(val);
  if (!it || isNaN(parsed) || parsed <= 0) return;
  it.qty = Math.round(parsed * 100) / 100;
  it.manualEdited = true;
  manualQtyOverrides[`${it.normKey}__${it.unit}`] = it.qty;
  saveManualOverrides(); saveShoppingList(); renderShoppingList();
}

function deleteShoppingItem(id) {
  shoppingList = shoppingList.filter(x => x.id !== id);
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

// Modale prix compacte (remplace la case prix directement sur la ligne mobile)
function openPriceModal(normKey, name) {
  activePriceNormKey = normKey;
  document.getElementById("price-modal-label").textContent = name;
  const cur = itemPrices[normKey] !== undefined ? itemPrices[normKey] : (DEFAULT_PRICES_MAP[normKey] ?? "");
  document.getElementById("price-modal-input").value = cur;
  document.getElementById("price-modal").classList.remove("hidden");
  setTimeout(() => document.getElementById("price-modal-input")?.focus(), 50);
}

function closePriceModal() {
  activePriceNormKey = null;
  document.getElementById("price-modal").classList.add("hidden");
}

function savePriceModal() {
  if (!activePriceNormKey) return;
  const val = parseFloat(document.getElementById("price-modal-input").value);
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

// Affichage mobile-friendly : nom de l'article en pleine largeur sur la 1re ligne,
// contrôles compacts (quantité, petit bouton €, rayon, enseigne, supprimer) sur la 2e ligne
function renderShoppingList() {
  const totalChecked = shoppingList.filter(i => i.checked).length;
  const btnToggle = document.getElementById("btn-toggle-checked");
  if (btnToggle) {
    btnToggle.innerHTML = hideCheckedItems
      ? `<i class="fas fa-eye mr-1"></i> Afficher cochés (${totalChecked})`
      : `<i class="fas fa-eye-slash mr-1"></i> Masquer cochés${totalChecked ? ` (${totalChecked})` : ""}`;
  }

  const columnsEl = document.getElementById("stores-columns");
  if (!columnsEl) return;

  columnsEl.innerHTML = stores.map(store => {
    const st = storeStyle(store);
    const allStoreItems = shoppingList.filter(i => i.store === store);
    const items = hideCheckedItems ? allStoreItems.filter(i => !i.checked) : allStoreItems;
    const order = aislesConfig[store] || [];
    const grouped = {};
    items.forEach(it => {
      const a = order.includes(it.aisle) ? it.aisle : "Autres";
      (grouped[a] = grouped[a] || []).push(it);
    });
    const sortedAisles = [...order, "Autres"].filter(a => grouped[a] && grouped[a].length);

    const body = !items.length
      ? `<p class="text-xs text-stone-400 italic text-center py-6">Aucun article chez ${escH(store)}.</p>`
      : sortedAisles.map((aisle, idx) => `
        <div class="space-y-1.5">
          <div class="text-[11px] font-black uppercase tracking-wider text-stone-500 flex items-center gap-1.5 border-b border-stone-100 pb-1">
            <span class="bg-stone-200 text-stone-700 w-4 h-4 rounded-full inline-flex items-center justify-center text-[9px]">${idx + 1}</span>
            ${escH(aisle)}
          </div>
          ${grouped[aisle].map(it => {
            const p = itemPrices[it.normKey];
            const est = p !== undefined ? `${p.toFixed(2)}€` : "€";
            return `
            <div class="p-2.5 rounded-xl border ${it.checked ? "bg-stone-50 border-stone-100 opacity-55" : "bg-white border-stone-200"} space-y-1.5">
              <label class="flex items-start gap-2.5 cursor-pointer w-full">
                <input type="checkbox" ${it.checked ? "checked" : ""} onchange="toggleCheckItem(${it.id})" class="w-4 h-4 mt-0.5 accent-orange-500 rounded shrink-0">
                <span class="text-sm font-extrabold leading-snug break-words flex-1 ${it.checked ? "line-through text-stone-400" : "text-stone-900"}">${escH(it.name)}</span>
              </label>
              <div class="flex flex-wrap items-center justify-between gap-1.5 pl-6">
                <div class="flex items-center gap-1.5">
                  <span class="inline-flex items-center bg-orange-50 border ${it.manualEdited ? "border-orange-500" : "border-orange-200"} rounded-lg px-1.5 py-0.5">
                    <input type="number" step="0.1" min="0.1" value="${it.qty}" onchange="updateShoppingItemQty(${it.id}, this.value)" class="w-12 bg-transparent text-orange-700 font-black text-xs text-center outline-none">
                    <span class="text-[10px] font-bold text-orange-700">${escH(it.unit)}</span>
                  </span>
                  <button type="button" onclick="openPriceModal('${escA(it.normKey)}', '${escA(it.name)}')" title="Saisir/modifier le prix unitaire" class="px-2 py-0.5 rounded-lg border ${p !== undefined ? "bg-emerald-50 border-emerald-300 text-emerald-700" : "bg-stone-50 border-stone-200 text-stone-500"} text-[11px] font-black">${est}</button>
                </div>
                <div class="flex items-center gap-1">
                  <select onchange="changeItemAisle(${it.id}, this.value)" class="text-[10px] bg-stone-50 border border-stone-200 rounded px-1 py-0.5 max-w-[115px]">
                    ${order.map(o => `<option value="${escH(o)}" ${o === it.aisle ? "selected" : ""}>${escH(o)}</option>`).join("")}
                  </select>
                  <button onclick="switchItemStore(${it.id})" title="Changer d'enseigne" class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-stone-100 hover:bg-orange-100 text-stone-600">⇄</button>
                  <button onclick="deleteShoppingItem(${it.id})" class="text-stone-300 hover:text-red-500 px-1 text-xs">✕</button>
                </div>
              </div>
              ${it.sources && it.sources.length ? `<div class="text-[10px] text-stone-400 pl-6 break-words">${escH(it.sources.join(" • "))}</div>` : ""}
            </div>`;
          }).join("")}
        </div>`).join("");

    return `
      <section class="bg-white rounded-2xl border-2 ${st.border} shadow-xs overflow-hidden">
        <div class="${st.head} px-4 py-3 flex items-center justify-between">
          <div class="flex items-center gap-2">
            <span class="${st.badge} font-black px-2 py-0.5 rounded text-xs uppercase">${escH(store)}</span>
            <h3 class="font-extrabold text-base">Liste ${escH(store)}</h3>
          </div>
          <span class="text-xs font-black bg-white/80 text-stone-800 px-2.5 py-0.5 rounded-full">${allStoreItems.filter(i => !i.checked).length} / ${allStoreItems.length}</span>
        </div>
        <div class="p-3 sm:p-4 space-y-4">${body}</div>
      </section>`;
  }).join("");

  renderListTotals();
  renderStockMini();
  updateBadges();
}

function renderListTotals() {
  const el = document.getElementById("list-totals");
  if (!el) return;
  let total = 0;
  const byStore = {};
  shoppingList.forEach(it => {
    const p = priceOf(it);
    if (p !== null) {
      total += p;
      byStore[it.store] = (byStore[it.store] || 0) + p;
    }
  });
  el.innerHTML = `<div class="flex flex-wrap items-center gap-2 text-xs font-bold">
    ${stores.map(s => `<span class="bg-stone-100 border border-stone-200 px-2.5 py-1 rounded-lg">${storeStyle(s).emoji} ${escH(s)} :${(byStore[s] || 0).toFixed(2)} €</span>`).join("")}
    <span class="bg-emerald-100 border border-emerald-300 text-emerald-900 px-2.5 py-1 rounded-lg">🧾 Total : ${total.toFixed(2)} €</span>
  </div>`;
}

function shareWhatsApp() {
  if (!shoppingList.length) { notify("Liste vide."); return; }
  let txt = "🛒 *Liste de courses*\n";
  stores.forEach(s => {
    const items = shoppingList.filter(i => i.store === s && !i.checked);
    if (!items.length) return;
    txt += `\n*${s}*\n` + items.map(i => `• ${i.name} — ${i.qty} ${i.unit}`).join("\n") + "\n";
  });
  window.open("https://wa.me/?text=" + encodeURIComponent(txt), "_blank");
}

// ---- RÉCURRENTS & HISTORIQUE (enseignes 100 % dynamiques) ----
function populateStoreSelects() {
  ["quick-item-store", "rec-store"].forEach(id => {
    const sel = document.getElementById(id);
