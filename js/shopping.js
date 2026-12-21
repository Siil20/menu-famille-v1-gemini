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
    ${stores.map(s => `<span class="bg-stone-100 border border-stone-200 px-2.5 py-1 rounded-lg">${storeStyle(s).emoji} ${escH(s)} : ${(byStore[s] || 0).toFixed(2)} €</span>`).join("")}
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
    if (sel) sel.innerHTML = stores.map(s => `<option value="${escH(s)}">${storeStyle(s).emoji} ${escH(s)}</option>`).join("");
  });
  populateQuickAisles();
  populateRecAisles();
}

function populateQuickAisles() {
  const sel = document.getElementById("quick-item-aisle");
  if (!sel) return;
  const all = [...new Set(stores.flatMap(s => aislesConfig[s] || []))];
  sel.innerHTML = all.map(a => `<option value="${escH(a)}">${escH(a)}</option>`).join("");
}

function populateRecAisles(selectedAisle = null) {
  const store = document.getElementById("rec-store")?.value || stores[0];
  const sel = document.getElementById("rec-aisle");
  if (!sel) return;
  sel.innerHTML = (aislesConfig[store] || []).map(a => `<option value="${escH(a)}" ${a === selectedAisle ? "selected" : ""}>${escH(a)}</option>`).join("");
}

function autoSelectRecAisle() {
  const name = (document.getElementById("rec-name")?.value || "").trim();
  if (!name) return;
  const pref = guessStoreAndAisle(name);
  const storeEl = document.getElementById("rec-store");
  if (storeEl && stores.includes(pref.store)) storeEl.value = pref.store;
  populateRecAisles(pref.aisle);
}

function createRecurringGroup() {
  const inp = document.getElementById("new-rec-group-name");
  const name = inp.value.trim();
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
  const gid = parseFloat(document.getElementById("rec-target-group").value);
  const grp = recurringGroups.find(g => g.id === gid) || recurringGroups[0];
  if (!grp) { notify("Créez d'abord une liste récurrente."); return; }
  const name = document.getElementById("rec-name").value.trim();
  if (!name) return;
  const qty = parseFloat(document.getElementById("rec-qty").value) || 1;
  const unit = document.getElementById("rec-unit").value;
  const store = document.getElementById("rec-store").value || stores[0];
  const aisle = document.getElementById("rec-aisle").value || (aislesConfig[store] || [])[0];
  productPrefs[normalizeIngredientKey(name)] = { store, aisle };
  saveProductPrefs();
  grp.items.push({ id: Date.now() + Math.random(), name, qty, unit, store, aisle, auto: false });
  document.getElementById("rec-name").value = "";
  saveRecurring(); renderRecurringAndHistory();
}

function updateRecurringItemLocation(gid, itemId, newStore, newAisle) {
  const grp = recurringGroups.find(g => g.id === gid);
  const it = grp?.items.find(x => x.id === itemId);
  if (!it) return;
  it.store = newStore;
  it.aisle = (aislesConfig[newStore] || []).includes(newAisle) ? newAisle : (aislesConfig[newStore] || ["Autres"])[0];
  productPrefs[normalizeIngredientKey(it.name)] = { store: it.store, aisle: it.aisle };
  saveProductPrefs(); saveRecurring(); renderRecurringAndHistory();
}

function toggleRecurringAuto(gid, itemId) {
  const it = recurringGroups.find(g => g.id === gid)?.items.find(x => x.id === itemId);
  if (it) it.auto = !it.auto;
  saveRecurring(); renderRecurringAndHistory();
}

function deleteRecurring(gid, itemId) {
  const grp = recurringGroups.find(g => g.id === gid);
  if (grp) grp.items = grp.items.filter(x => x.id !== itemId);
  saveRecurring(); renderRecurringAndHistory();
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

function saveCurrentListToHistory() {
  if (!shoppingList.length) return;
  const totalCost = shoppingList.reduce((sum, it) => sum + (priceOf(it) || 0), 0);
  const label = `Courses du ${new Date().toLocaleDateString("fr-FR")} (${shoppingList.length} art.)`;
  shoppingHistory.unshift({ id: Date.now(), label, items: JSON.parse(JSON.stringify(shoppingList)), totalCost: Math.round(totalCost * 100) / 100 });
  shoppingHistory = shoppingHistory.slice(0, 15);
  saveHistory(); renderRecurringAndHistory();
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
  if (!confirm("Effacer tout l'historique ?")) return;
  shoppingHistory = [];
  saveHistory(); renderRecurringAndHistory();
}

function renderRecurringAndHistory() {
  const selGroup = document.getElementById("rec-target-group");
  if (selGroup) selGroup.innerHTML = recurringGroups.map(g => `<option value="${g.id}">${escH(g.name)}</option>`).join("");

  const container = document.getElementById("recurring-groups-container");
  if (container) {
    container.innerHTML = recurringGroups.length ? recurringGroups.map(grp => `
      <div class="rounded-2xl border border-stone-200 bg-stone-50/70 p-3.5 space-y-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-2">
          <span class="font-extrabold text-sm">📁 ${escH(grp.name)} (${(grp.items || []).length})</span>
          <div class="flex gap-1.5">
            <button onclick="injectRecurringGroup(${grp.id})" class="px-3 py-1 rounded-xl text-xs font-bold bg-emerald-600 text-white">+ Injecter</button>
            <button onclick="deleteRecurringGroup(${grp.id})" class="px-2 py-1 rounded-xl text-xs font-bold bg-red-50 text-red-600 border border-red-200"><i class="fas fa-trash-alt"></i></button>
          </div>
        </div>
        <div class="space-y-1.5">
          ${(grp.items || []).map(r => `
            <div class="flex flex-wrap items-center justify-between gap-2 p-2 rounded-xl border border-stone-200 bg-white">
              <div class="min-w-0 flex-1">
                <div class="text-xs font-extrabold">${escH(r.name)} <span class="text-orange-600">(${r.qty} ${escH(r.unit)})</span></div>
                <div class="flex flex-wrap gap-1 mt-1">
                  <select onchange="updateRecurringItemLocation(${grp.id}, ${r.id}, this.value, '${escA(r.aisle)}')" class="text-[10px] font-bold bg-stone-50 border border-stone-200 rounded px-1 py-0.5">
                    ${stores.map(s => `<option value="${escH(s)}" ${s === r.store ? "selected" : ""}>${escH(s)}</option>`).join("")}
                  </select>
                  <select onchange="updateRecurringItemLocation(${grp.id}, ${r.id}, '${escA(r.store)}', this.value)" class="text-[10px] bg-stone-50 border border-stone-200 rounded px-1 py-0.5 max-w-[160px]">
                    ${(aislesConfig[r.store] || []).map(a => `<option value="${escH(a)}" ${a === r.aisle ? "selected" : ""}>${escH(a)}</option>`).join("")}
                  </select>
                </div>
              </div>
              <div class="flex items-center gap-1">
                <button onclick="toggleRecurringAuto(${grp.id}, ${r.id})" class="px-2 py-1 rounded-lg text-[10px] font-bold ${r.auto ? "bg-emerald-100 text-emerald-800" : "bg-stone-200 text-stone-600"}">${r.auto ? "Auto" : "Manuel"}</button>
                <button onclick="deleteRecurring(${grp.id}, ${r.id})" class="text-stone-400 hover:text-red-500 px-1 text-xs">✕</button>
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

  const sc = document.getElementById("snapshot-count");
  if (sc) sc.textContent = snapshotCount();
}

// ---- GESTION DES ENSEIGNES & RAYONS ----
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
  saveAislesConfig(); renderAislesSettings(); populateQuickAisles(); populateRecAisles();
}

function deleteAisle(store, idx) {
  if (aislesConfig[store].length <= 1) return;
  aislesConfig[store].splice(idx, 1);
  saveAislesConfig(); renderAislesSettings(); populateQuickAisles(); populateRecAisles();
}

function moveAisle(store, idx, dir) {
  const arr = aislesConfig[store];
  const t = idx + dir;
  if (t < 0 || t >= arr.length) return;
  [arr[idx], arr[t]] = [arr[t], arr[idx]];
  saveAislesConfig(); renderAislesSettings(); populateQuickAisles(); populateRecAisles();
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

function renderPrefsPanel() {
  const p = document.getElementById("prefs-panel");
  if (!p) return;
  const keys = Object.keys(productPrefs);
  if (!keys.length) {
    p.innerHTML = '<div class="text-xs text-stone-500">Aucune affectation mémorisée.</div>';
    return;
  }
  p.innerHTML = keys.sort().map(k => {
    const pref = productPrefs[k] || {};
    return `
      <div class="flex flex-wrap items-center gap-1.5 bg-stone-50 border border-stone-200 rounded-xl px-2 py-1.5 text-[11px]">
        <span class="font-bold flex-1 min-w-[100px] truncate">${escH(k)}</span>
        <span class="text-stone-500">${escH(pref.store)} / ${escH(pref.aisle)}</span>
        <button onclick="deletePrefEntry('${escA(k)}')" class="px-1.5 py-0.5 bg-red-50 text-red-600 rounded font-bold">✕</button>
      </div>`;
  }).join("");
}

function deletePrefEntry(key) {
  delete productPrefs[key];
  saveProductPrefs(); renderPrefsPanel();
}
