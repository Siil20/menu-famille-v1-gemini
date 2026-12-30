// Menu Famille V1.1-final-2026-12-30 — js/stock.js
let stockLocFilter = "all";
let stockSearch = "";
let stockSort = safeStorage.getItem("g1_stockSort") || "alpha";
let openStockGroups = {}; // Replié par défaut : un clic sur la barre cyan déplie le détail
let stockMiniExpanded = false;
let stockAddRowOpen = false;
let stockPasteRowOpen = false;
let stockPhotoPanelOpen = false;

const FREEZER_KEYWORDS = ["surgel", "congel", "glace", "frite", "glaçon", "beignets calamar"];
const FRIDGE_KEYWORDS = [
  "lait", "beurre", "crème", "creme", "yaourt", "fromage", "gruyère", "gruyere", "emmental",
  "mozzarella", "parmesan", "feta", "chèvre", "chevre", "comté", "comte", "œuf", "oeuf",
  "jambon", "lardon", "bacon", "steak", "steack", "poulet", "dinde", "bœuf", "boeuf", "porc",
  "saucisse", "chorizo", "poisson", "saumon", "cabillaud", "salade", "endive", "épinard",
  "courgette", "tomate", "concombre", "poivron", "carotte", "poireau", "champignon", "brocoli",
  "pâte feuilletée", "pate feuillete", "pâte brisée", "pâtes fraiche", "cordon bleu"
];
const PANTRY_KEYWORDS = [
  "farine", "pâte", "pate", "riz", "semoule", "blé", "ble", "quinoa", "lentille", "haricot",
  "petits pois", "sucre", "sel", "poivre", "huile", "vinaigre", "concentré", "concassé",
  "coulis", "purée de tomate", "conserve", "boîte", "boite", "thon", "maïs", "miel",
  "confiture", "chocolat", "levure", "maïzena", "chapelure", "café", "thé", "bouillon",
  "épice", "moutarde", "ketchup", "mayonnaise", "pesto", "olive", "cornichon", "pita", "pain de mie"
];

function slugifyLoc(label) {
  return String(label || "").toLowerCase().trim()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "lieu";
}

function locInfo(id) {
  return stockLocations.find(l => l.id === id) || stockLocations[0] || DEFAULT_STOCK_LOCATIONS[0];
}

function byLocCount(locId) {
  return `${stock.filter(s => (s.loc || "frigo") === locId).length} ${locInfo(locId).label.toLowerCase()}`;
}

function guessLocation(name) {
  const s = String(name || "").toLowerCase();
  const firstId = stockLocations.length ? stockLocations[0].id : "autre";
  const pick = id => stockLocations.some(l => l.id === id) ? id : firstId;
  if (!s) return pick("autre");
  if (FREEZER_KEYWORDS.some(k => s.includes(k))) return pick("congel");
  if (PANTRY_KEYWORDS.some(k => s.includes(k))) return pick("placard");
  if (FRIDGE_KEYWORDS.some(k => s.includes(k))) return pick("frigo");
  return pick("autre");
}

function fmtStockQty(s) {
  if (s.unit === "g") return s.qty >= 1000 ? `${Math.round(s.qty / 100) / 10} kg` : `${Math.round(s.qty)} g`;
  if (s.unit === "ml") return s.qty >= 1000 ? `${Math.round(s.qty / 100) / 10} L` : `${Math.round(s.qty)} ml`;
  return `${Math.round(s.qty * 10) / 10} ${s.unit}`;
}

function stockBaseLabel(u) {
  return (u === "g" || u === "kg") ? "g" : ((u === "ml" || u === "L" || u === "cl") ? "ml" : u);
}

function daysUntil(dateStr) {
  if (!dateStr) return null;
  const p = String(dateStr).split("-").map(Number);
  if (p.length !== 3 || p.some(isNaN)) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((new Date(p[0], p[1] - 1, p[2]) - today) / 86400000);
}

function expiryState(s) {
  const d = daysUntil(s.exp);
  if (d === null) return null;
  return d < 0 ? "expired" : d <= 3 ? "soon" : "ok";
}

function stockExpBadge(s) {
  if (!s.exp) return "";
  const st = expiryState(s);
  const d = daysUntil(s.exp);
  if (st === "expired") return `<span class="text-[10px] font-black text-red-600 whitespace-nowrap">⚠ périmé</span>`;
  if (st === "soon") return `<span class="text-[10px] font-black text-amber-600 whitespace-nowrap">⏳ ${d} j</span>`;
  return `<span class="text-[10px] text-stone-400 whitespace-nowrap">reste ${d} j</span>`;
}

// ==================== CONDITIONNEMENTS ====================
function ensurePackFields(s) {
  if (!s || s.packCount !== undefined) return;
  if (BASE_UNITS.includes(s.unit)) {
    s.packCount = 1;
    s.packWord = "paquet(s)";
    s.packSize = s.qty;
    s.packSizeUnit = s.unit;
  } else {
    s.packCount = s.qty;
    s.packWord = PACK_WORDS.includes(s.unit) ? s.unit : "pièce(s)";
    s.packSizeUnit = "";
  }
}

function computePackTotals(count, word, size, sizeUnit, subCount, subWord) {
  const c = parseFloat(count) || 0;
  const sc = (subCount !== undefined && subCount !== null && parseFloat(subCount) > 0) ? parseFloat(subCount) : 1;
  if (size !== null && size !== undefined && size !== "" && parseFloat(size) > 0) {
    const b = baseOf(parseFloat(size), sizeUnit || "g");
    return { qty: Math.round(c * sc * b.qty * 10) / 10, unit: b.unit };
  }
  const unit = (subWord && subWord !== "") ? subWord : (STOCK_UNITS.includes(word) ? word : "pièce(s)");
  return { qty: Math.round(c * sc * 10) / 10, unit };
}

function recomputeStockItemPack(s) {
  const t = computePackTotals(s.packCount, s.packWord, s.packSize, s.packSizeUnit, s.subCount, s.subWord);
  s.qty = t.qty;
  s.unit = t.unit;
}

function stockVariantLabel(s) {
  ensurePackFields(s);
  const parts = [(s.packWord || s.unit || "").replace(/\(s\)$/, "")];
  if (s.subCount && s.subCount > 1) parts.push(`${Math.round(s.subCount * 10) / 10} ${(s.subWord || "pièce(s)").replace(/\(s\)$/, "")}s`);
  if (s.packSize) {
    const sz = s.packSizeUnit === "g" && s.packSize >= 1000 ? `${Math.round(s.packSize / 100) / 10} kg` : `${s.packSize} ${s.packSizeUnit || s.unit}`;
    parts.push(sz);
  }
  return parts.join(" ").trim() || s.unit;
}

function parseVariantPack(variant) {
  const m = String(variant || "").match(/(\d+(?:[.,]\d+)?)\s*(kg|g|ml|cl|l)\b/i);
  if (!m) return null;
  let u = m[2].toLowerCase();
  if (u === "l") u = "L";
  return { size: parseFloat(m[1].replace(",", ".")), sizeUnit: u };
}

function updateStockPack(id, field, value) {
  const s = stock.find(x => String(x.id) === String(id));
  if (!s) return;
  ensurePackFields(s);
  if (field === "count") { const n = parseFloat(value); if (isNaN(n) || n < 0) return; s.packCount = n; }
  else if (field === "word") { s.packWord = value; }
  else if (field === "size") {
    const n = parseFloat(value);
    if (value === "" || isNaN(n) || n <= 0) { delete s.packSize; s.packSizeUnit = ""; }
    else { s.packSize = n; s.packSizeUnit = s.packSizeUnit || "g"; }
  }
  else if (field === "sizeUnit") { s.packSizeUnit = value; }
  else if (field === "subCount") {
    const n = parseFloat(value);
    if (isNaN(n) || n <= 0) { delete s.subCount; delete s.subWord; }
    else { s.subCount = n; s.subWord = s.subWord || "pièce(s)"; }
  }
  else if (field === "subWord") { s.subWord = value; }
  recomputeStockItemPack(s);
  saveStock();
  renderStockMini();
  renderStockItemsOnly();
}

function toggleStockSub(id, on) {
  const s = stock.find(x => String(x.id) === String(id));
  if (!s) return;
  ensurePackFields(s);
  if (on) {
    if (!s.subCount) s.subCount = 1;
    if (!s.subWord) s.subWord = "pièce(s)";
  } else {
    delete s.subCount;
    delete s.subWord;
  }
  recomputeStockItemPack(s);
  saveStock();
  renderStockMini();
  renderStockItemsOnly();
}

function updateStockField(id, field, value) {
  const s = stock.find(x => String(x.id) === String(id));
  if (!s) return;
  if (field === "loc") { s.loc = value; s.locManual = true; }
  else if (field === "exp") { s.exp = value || ""; }
  else if (field === "note") { s.note = (value || "").trim(); if (!s.note) delete s.note; }
  else if (field === "name") {
    const v = (value || "").trim();
    if (!v) return;
    s.name = v.charAt(0).toUpperCase() + v.slice(1);
    s.normKey = normalizeIngredientKey(v);
  }
  saveStock();
  renderStockMini();
  updateBadges();
  if (field !== "name" && field !== "note") renderStockPage();
}

function updateStockGroupName(oldNormKey, value) {
  const v = (value || "").trim();
  if (!v) { renderStockItemsOnly(); return; }
  const name = v.charAt(0).toUpperCase() + v.slice(1);
  const nk = normalizeIngredientKey(v);
  stock.forEach(s => { if (s.normKey === oldNormKey) { s.name = name; s.normKey = nk; } });
  if (openStockGroups[oldNormKey]) { openStockGroups[nk] = true; delete openStockGroups[oldNormKey]; }
  saveStock();
  renderStockMini();
  renderStockItemsOnly();
}

function removeStockItem(id) {
  stock = stock.filter(s => String(s.id) !== String(id));
  saveStock();
  renderStockAll();
}

function clearStock() {
  if (!stock.length || !confirm("Vider tout le stock de la maison ?")) return;
  stock = [];
  saveStock();
  renderStockAll();
}

function toggleStockSubPanel(which) {
  if (which === "add") stockAddRowOpen = !stockAddRowOpen;
  if (which === "paste") stockPasteRowOpen = !stockPasteRowOpen;
  if (which === "photo") stockPhotoPanelOpen = !stockPhotoPanelOpen;
  document.getElementById("stock-page-add-row")?.classList.toggle("hidden", !stockAddRowOpen);
  document.getElementById("stock-page-paste-row")?.classList.toggle("hidden", !stockPasteRowOpen);
  document.getElementById("stock-photo-panel")?.classList.toggle("hidden", !stockPhotoPanelOpen);
}

function addStockManualPage() {
  const nameEl = document.getElementById("stock-page-add-name");
  const name = (nameEl?.value || "").trim();
  if (!name) { notify("Entrez un nom de produit."); return; }
  const count = parseFloat(document.getElementById("stock-page-add-count")?.value) || 1;
  const word = document.getElementById("stock-page-add-word")?.value || "pièce(s)";
  const sizeRaw = document.getElementById("stock-page-add-size")?.value;
  const size = (sizeRaw !== "" && sizeRaw !== undefined && parseFloat(sizeRaw) > 0) ? parseFloat(sizeRaw) : null;
  const sizeUnit = document.getElementById("stock-page-add-sizeunit")?.value || "g";
  const loc = document.getElementById("stock-page-add-loc")?.value || stockLocations[0].id;
  const exp = document.getElementById("stock-page-add-exp")?.value || "";
  const note = (document.getElementById("stock-page-add-note")?.value || "").trim();

  const t = computePackTotals(count, word, size, sizeUnit);
  const normKey = normalizeIngredientKey(name);
  const ex = stock.find(s => s.normKey === normKey && s.unit === t.unit && (s.loc || "frigo") === loc && (s.packWord || "") === word && (s.packSize || null) === size);
  if (ex) {
    ex.qty = Math.round((ex.qty + t.qty) * 10) / 10;
    ex.packCount = Math.round(((ex.packCount || 0) + count) * 10) / 10;
    if (exp) ex.exp = exp;
    if (note) ex.note = note;
  } else {
    stock.push(Object.assign(
      { id: Date.now() + Math.random(), normKey, name: name.charAt(0).toUpperCase() + name.slice(1), qty: t.qty, unit: t.unit, loc, locManual: true, exp, packCount: count, packWord: word },
      size ? { packSize: size, packSizeUnit: sizeUnit } : { packSizeUnit: "" },
      note ? { note } : {}
    ));
  }
  openStockGroups[normKey] = true;
  saveStock();
  if (nameEl) nameEl.value = "";
  const expEl = document.getElementById("stock-page-add-exp");
  if (expEl) expEl.value = "";
  const noteEl = document.getElementById("stock-page-add-note");
  if (noteEl) noteEl.value = "";
  renderStockAll();
  notify(`🧊 « ${name} » ajouté au stock (${locInfo(loc).label}).`);
}

function importStockPaste(replace) {
  const ta = document.getElementById("stock-page-paste-textarea");
  const raw = (ta?.value || "").trim();
  if (!raw) { notify("Collez d'abord une liste."); return; }
  if (replace) stock = [];
  let count = 0;
  raw.split("\n").map(l => l.replace(/^[-*•☐☑✓\d.)\s]+/, "").trim()).filter(Boolean).forEach(line => {
    const ing = parseIngredientLine(line);
    if (!ing) return;
    const b = baseOf(ing.qty, ing.unit);
    const normKey = normalizeIngredientKey(ing.name);
    const ex = stock.find(s => s.normKey === normKey && s.unit === b.unit);
    if (ex) {
      ex.qty = Math.round((ex.qty + b.qty) * 10) / 10;
      if (!ex.packSize) ex.packCount = ex.qty;
    } else {
      const item = { id: Date.now() + Math.random(), normKey, name: ing.name, qty: b.qty, unit: b.unit, loc: guessLocation(ing.name), locManual: false, exp: "" };
      ensurePackFields(item);
      stock.push(item);
    }
    count++;
  });
  saveStock();
  if (ta) ta.value = "";
  stockPasteRowOpen = false;
  renderStockAll();
  notify(`🧊 ${count} produit(s) importé(s) dans le stock.`);
}

function autoSortStock() {
  const candidates = stock.filter(s => !s.locManual);
  if (!candidates.length) { notify("Rien à trier : tous les emplacements ont été choisis manuellement."); return; }
  if (!confirm(`Recalculer l'emplacement des ${candidates.length} produits importés ?`)) return;
  candidates.forEach(s => { s.loc = guessLocation(s.name); });
  saveStock();
  renderStockAll();
  notify("🪄 Produits importés retriés.");
}

// ==================== LIEUX DE STOCKAGE ====================
function openLocModal() { document.getElementById("loc-modal")?.classList.remove("hidden"); renderLocModal(); }
function closeLocModal() { document.getElementById("loc-modal")?.classList.add("hidden"); }

function renderLocModal() {
  const el = document.getElementById("loc-modal-list");
  if (!el || document.getElementById("loc-modal")?.classList.contains("hidden")) return;
  el.innerHTML = stockLocations.map(l => {
    const n = stock.filter(s => (s.loc || "frigo") === l.id).length;
    return `<div class="flex items-center gap-2 bg-stone-50 border border-stone-200 rounded-xl px-2.5 py-2">
      <input type="text" value="${escH(l.icon || "📦")}" maxlength="3" onchange="updateStockLocation('${escA(l.id)}', 'icon', this.value)" class="w-12 px-1.5 py-1.5 border border-stone-200 rounded-lg text-base text-center outline-none focus:border-cyan-500 bg-white">
      <input type="text" value="${escH(l.label || "")}" onchange="updateStockLocation('${escA(l.id)}', 'label', this.value)" class="flex-1 min-w-[100px] px-2 py-1.5 border border-stone-200 rounded-lg text-xs font-bold text-stone-800 outline-none focus:border-cyan-500 bg-white">
      <span class="text-[10px] font-bold ${n ? "text-cyan-700" : "text-stone-400"} whitespace-nowrap">${n} prod.</span>
      <button onclick="deleteLocFromModal('${escA(l.id)}')" class="text-stone-300 hover:text-red-500 text-sm px-1">✕</button>
    </div>`;
  }).join("");
}

function updateStockLocation(id, field, value) {
  const l = stockLocations.find(x => x.id === id);
  if (!l) return;
  if (field === "icon") l.icon = (value || "").trim().slice(0, 3) || "📦";
  if (field === "label") {
    const lbl = (value || "").trim();
    if (!lbl || lbl.length > 20) { renderLocModal(); return; }
    l.label = lbl.charAt(0).toUpperCase() + lbl.slice(1);
  }
  saveStockLocations();
  renderStockAll();
}

function deleteLocFromModal(id) {
  if (stockLocations.length <= 1) { notify("Gardez au moins un lieu."); return; }
  const loc = locInfo(id);
  const used = stock.filter(s => (s.loc || "frigo") === id);
  const target = stockLocations.find(l => l.id !== id);
  const msg = used.length
    ? `Supprimer « ${loc.label} » ? ${used.length} produit(s) seront déplacés vers ${target.icon} ${target.label}.`
    : `Supprimer le lieu « ${loc.label} » ?`;
  if (!confirm(msg)) return;
  used.forEach(s => { s.loc = target.id; });
  stockLocations = stockLocations.filter(l => l.id !== id);
  if (stockLocFilter === id) stockLocFilter = "all";
  saveStock(); saveStockLocations();
  renderStockAll();
}

function addLocFromModal() {
  const iconEl = document.getElementById("new-loc-icon");
  const nameEl = document.getElementById("new-loc-name");
  const label = (nameEl?.value || "").trim();
  const icon = (iconEl?.value || "").trim().slice(0, 3) || "📦";
  if (!label || label.length > 20) { notify("Nom invalide (1 à 20 caractères)."); return; }
  const id = slugifyLoc(label);
  if (stockLocations.some(l => l.id === id)) { notify(`Le lieu « ${label} » existe déjà.`); return; }
  stockLocations.push({ id, label: label.charAt(0).toUpperCase() + label.slice(1), icon });
  saveStockLocations();
  if (iconEl) iconEl.value = "";
  if (nameEl) nameEl.value = "";
  renderStockAll();
  notify(`📍 Lieu « ${label} » ajouté.`);
}

// ==================== REPLIAGE PAR DÉFAUT & DÉPLIAGE DANS COURSES ====================
function stockGroupIsOpen(normKey) { return openStockGroups[normKey] === true; }
function toggleStockGroupOpen(normKey) {
  openStockGroups[normKey] = !stockGroupIsOpen(normKey);
  renderStockItemsOnly();
}
function toggleAllStockGroups(expand) {
  openStockGroups = {};
  if (expand) {
    stock.forEach(s => { openStockGroups[s.normKey || normalizeIngredientKey(s.name)] = true; });
  }
  renderStockItemsOnly();
}

function toggleStockMiniExpanded() {
  stockMiniExpanded = !stockMiniExpanded;
  renderStockMini();
}

function setStockLocFilter(v) { stockLocFilter = v; renderStockPage(); }
function setStockSearch(v) { stockSearch = (v || "").trim(); renderStockItemsOnly(); }
function setStockSort(v) {
  stockSort = v;
  safeStorage.setItem("g1_stockSort", v);
  renderStockPage();
}

function renderStockAll() {
  renderStockMini();
  renderStockPage();
  renderLocModal();
  if (typeof updateBadges === "function") updateBadges();
}

function renderStockMini() {
  const el = document.getElementById("stock-mini-panel");
  if (!el) return;
  if (!stock.length) {
    el.innerHTML = '<p class="text-[11px] text-stone-400 italic">🧊 Stock vide — cochez un article acheté pour le ranger, ou gérez-le dans l\'onglet Stock.</p>';
    return;
  }
  const sorted = stock.slice().sort((a, b) => (daysUntil(a.exp) ?? 99999) - (daysUntil(b.exp) ?? 99999) || (a.name || "").localeCompare(b.name || "", "fr"));
  const visible = stockMiniExpanded ? sorted : sorted.slice(0, 18);
  const remaining = sorted.length - visible.length;

  el.innerHTML = `
    <div class="flex items-center justify-between mb-1.5">
      <span class="text-[11px] font-black uppercase text-cyan-700">🧊 Mon stock (${stock.length}) — déjà à la maison</span>
      <div class="flex items-center gap-2">
        ${sorted.length > 18 ? `<button type="button" onclick="toggleStockMiniExpanded()" class="text-[11px] font-bold text-cyan-700 bg-cyan-50 border border-cyan-200 px-2 py-0.5 rounded-lg hover:bg-cyan-100">${stockMiniExpanded ? "Réduire ▴" : `Tout voir (${sorted.length}) ▾`}</button>` : ""}
        <button onclick="switchTab('stock')" class="text-[11px] font-bold text-cyan-700 hover:underline whitespace-nowrap">Gérer →</button>
      </div>
    </div>
    <div class="flex flex-wrap gap-1">${visible.map(s => {
      const st = expiryState(s);
      return `<span class="inline-flex items-center gap-1 bg-white border ${st === "expired" ? "border-red-300 bg-red-50" : st === "soon" ? "border-amber-300 bg-amber-50" : "border-cyan-200"} rounded-full px-2 py-0.5 text-[11px] font-bold text-stone-700">${st === "expired" ? "⚠️" : st === "soon" ? "⏳" : ""}${escH(s.name)} <span class="text-cyan-700">${fmtStockQty(s)}</span></span>`;
    }).join("")}${remaining > 0 ? `<button type="button" onclick="toggleStockMiniExpanded()" class="inline-flex items-center bg-cyan-600 text-white rounded-full px-2.5 py-0.5 text-[11px] font-black hover:bg-cyan-700">+${remaining} autres ▾</button>` : (sorted.length > 18 ? `<button type="button" onclick="toggleStockMiniExpanded()" class="inline-flex items-center bg-stone-200 text-stone-700 rounded-full px-2.5 py-0.5 text-[11px] font-black hover:bg-stone-300">Réduire ▴</button>` : "")}</div>`;
}

function buildStockGroupsHtml() {
  let list = stock.slice();
  if (stockLocFilter !== "all") list = list.filter(s => (s.loc || "frigo") === stockLocFilter);
  if (stockSearch) list = list.filter(s => matchesSearchQuery(stockSearch, s.name, s.note));

  if (!list.length) {
    return `<p class="text-xs text-stone-400 italic text-center py-6">Aucun produit ${stockLocFilter !== "all" || stockSearch ? "pour ce filtre" : "en stock"}.</p>`;
  }

  const groups = [];
  const byKey = {};
  list.forEach(s => {
    ensurePackFields(s);
    const k = s.normKey || normalizeIngredientKey(s.name);
    if (!byKey[k]) { byKey[k] = { normKey: k, name: s.name, entries: [] }; groups.push(byKey[k]); }
    byKey[k].entries.push(s);
  });

  const minDays = g => Math.min(...g.entries.map(e => daysUntil(e.exp) ?? 99999));
  const locOrder = g => {
    const idx = stockLocations.findIndex(l => l.id === (g.entries[0]?.loc || "frigo"));
    return idx >= 0 ? idx : 99;
  };
  groups.sort((a, b) => {
    if (stockSort === "exp") return (minDays(a) - minDays(b)) || a.name.localeCompare(b.name, "fr");
    if (stockSort === "loc") return (locOrder(a) - locOrder(b)) || a.name.localeCompare(b.name, "fr");
    return a.name.localeCompare(b.name, "fr");
  });

  return `<div class="space-y-2">${groups.map(g => {
    const fams = {};
    g.entries.forEach(v => { const f = stockBaseLabel(v.unit); fams[f] = (fams[f] || 0) + baseOf(v.qty, v.unit).qty; });
    const totalTxt = Object.keys(fams).map(f =>
      f === "g" ? (fams[f] >= 1000 ? `${Math.round(fams[f] / 100) / 10} kg` : `${Math.round(fams[f])} g`)
        : f === "ml" ? (fams[f] >= 1000 ? `${Math.round(fams[f] / 100) / 10} L` : `${Math.round(fams[f])} ml`)
          : `${Math.round(fams[f] * 10) / 10} ${f}`
    ).join(" + ");
    const gOpen = stockGroupIsOpen(g.normKey);
    const locsBadges = [...new Set(g.entries.map(e => locInfo(e.loc || "frigo")))].map(l => `<span class="text-[10px] text-stone-500 font-semibold">${l.icon} ${escH(l.label)}</span>`).join(" ");

    return `<div class="rounded-xl border border-cyan-200 overflow-hidden">
      <div onclick="toggleStockGroupOpen('${escA(g.normKey)}')" class="flex flex-wrap items-center gap-2 px-2.5 py-1.5 bg-cyan-50/70 ${gOpen ? "border-b border-cyan-100" : ""} cursor-pointer select-none hover:bg-cyan-50" title="Cliquer pour déplier/replier le détail">
        <span class="text-[10px] font-black text-cyan-700 shrink-0">${g.entries.length} ×</span>
        <input type="text" value="${escH(g.name)}" onclick="event.stopPropagation()" onchange="event.stopPropagation(); updateStockGroupName('${escA(g.normKey)}', this.value)" class="flex-1 min-w-[110px] px-2 py-0.5 border border-transparent hover:border-stone-200 focus:border-cyan-500 rounded-lg text-xs font-black text-stone-800 outline-none bg-transparent">
        ${!gOpen ? `<span class="hidden sm:inline-flex items-center gap-1.5">${locsBadges}</span>` : ""}
        <span class="text-xs font-black text-cyan-700 whitespace-nowrap">Σ ${escH(totalTxt)}</span>
        <span class="text-sm text-cyan-600 shrink-0">${gOpen ? "▴" : "▾"}</span>
      </div>
      ${gOpen ? g.entries.map(s => {
        const st = expiryState(s);
        return `<div class="flex flex-wrap items-center gap-2 p-2 border-t ${st === "expired" ? "bg-red-50" : st === "soon" ? "bg-amber-50" : "bg-white"} first:border-t-0">
          <input type="number" step="0.1" min="0" value="${s.packCount}" onchange="updateStockPack('${s.id}', 'count', this.value)" class="w-14 px-1.5 py-1.5 border border-stone-200 rounded-lg text-xs font-black text-cyan-700 text-center outline-none">
          <select onchange="updateStockPack('${s.id}', 'word', this.value)" class="px-1.5 py-1.5 border border-stone-200 rounded-lg text-[11px] bg-white w-24">${PACK_WORDS.map(w => `<option value="${escH(w)}" ${s.packWord === w ? "selected" : ""}>${escH(w)}</option>`).join("")}</select>
          <span class="text-[11px] font-bold text-stone-400">×</span>
          ${s.subCount ? `
            <input type="number" step="0.1" min="0" value="${s.subCount}" onchange="updateStockPack('${s.id}', 'subCount', this.value)" class="w-14 px-1.5 py-1.5 border border-stone-200 rounded-lg text-xs font-black text-cyan-700 text-center outline-none">
            <select onchange="updateStockPack('${s.id}', 'subWord', this.value)" class="px-1.5 py-1.5 border border-stone-200 rounded-lg text-[11px] bg-white w-28">${SUB_WORDS.map(w => `<option value="${escH(w)}" ${s.subWord === w ? "selected" : ""}>${escH(w)}</option>`).join("")}</select>
            <span class="text-[11px] font-bold text-stone-400">×</span>` : `<button type="button" onclick="toggleStockSub('${s.id}', true)" class="text-[10px] font-bold px-1.5 py-1 rounded-lg bg-stone-100 text-stone-500 hover:bg-cyan-100 hover:text-cyan-700">+ détail</button>`}
          <input type="number" step="0.1" min="0" value="${s.packSize !== undefined && s.packSize !== null ? s.packSize : ""}" onchange="updateStockPack('${s.id}', 'size', this.value)" placeholder="—" class="w-16 px-1.5 py-1.5 border border-stone-200 rounded-lg text-xs font-bold text-stone-700 text-center outline-none">
          <select onchange="updateStockPack('${s.id}', 'sizeUnit', this.value)" class="px-1 py-1.5 border border-stone-200 rounded-lg text-[11px] bg-white w-16">${["g", "kg", "ml", "cl", "L"].map(u => `<option value="${u}" ${(s.packSizeUnit || "") === u ? "selected" : ""}>${u}</option>`).join("")}</select>
          ${s.subCount ? `<button type="button" onclick="toggleStockSub('${s.id}', false)" class="text-[10px] font-bold px-1.5 py-1 rounded-lg bg-stone-100 text-stone-400 hover:bg-red-50 hover:text-red-500">− détail</button>` : ""}
          <span class="text-[10px] font-black text-cyan-700 whitespace-nowrap">${fmtStockQty(s)}</span>
          <select onchange="updateStockField('${s.id}', 'loc', this.value)" class="px-1.5 py-1.5 border border-stone-200 rounded-lg text-[11px] bg-white ${s.locManual ? "ring-1 ring-fuchsia-300" : ""}">${stockLocations.map(l => `<option value="${escH(l.id)}" ${(s.loc || "frigo") === l.id ? "selected" : ""}>${l.icon} ${escH(l.label)}</option>`).join("")}</select>
          <label class="text-[10px] font-bold text-stone-500 flex items-center gap-1">DLC <input type="date" value="${s.exp || ""}" onchange="updateStockField('${s.id}', 'exp', this.value)" class="px-1.5 py-1.5 border border-stone-200 rounded-lg text-[11px] bg-white"></label>
          <input type="text" value="${escH(s.note || "")}" onchange="updateStockField('${s.id}', 'note', this.value)" placeholder="note…" class="w-32 px-1.5 py-1.5 border border-stone-200 rounded-lg text-[11px] bg-white text-stone-500 italic outline-none focus:border-cyan-500">
          ${stockExpBadge(s)}
          <button onclick="removeStockItem('${s.id}')" class="text-stone-300 hover:text-red-500 text-sm px-1">✕</button>
        </div>`;
      }).join("") : ""}
    </div>`;
  }).join("")}</div>`;
}

function renderStockItemsOnly() {
  const body = document.getElementById("stock-items-body");
  if (body) body.innerHTML = buildStockGroupsHtml();
}

function renderStockPage() {
  const el = document.getElementById("stock-page");
  if (!el) return;
  const urgent = stock.filter(s => { const st = expiryState(s); return st === "expired" || st === "soon"; });

  const locChips = [`<button onclick="setStockLocFilter('all')" class="px-2.5 py-1 rounded-lg text-[11px] font-bold border ${stockLocFilter === "all" ? "bg-stone-800 text-white border-stone-800" : "bg-white text-stone-600 border-stone-200 hover:bg-stone-50"}">Tout (${stock.length})</button>`]
    .concat(stockLocations.map(l => {
      const n = stock.filter(s => (s.loc || "frigo") === l.id).length;
      return `<button onclick="setStockLocFilter('${escA(l.id)}')" class="px-2.5 py-1 rounded-lg text-[11px] font-bold border ${stockLocFilter === l.id ? "bg-stone-800 text-white border-stone-800" : "bg-white text-stone-600 border-stone-200 hover:bg-stone-50"}">${l.icon} ${escH(l.label)} (${n})</button>`;
    })).join("");

  const sortBtn = (val, label) => `<button onclick="setStockSort('${val}')" class="px-2.5 py-1 rounded-lg text-[11px] font-bold border ${stockSort === val ? "bg-cyan-700 text-white border-cyan-700" : "bg-white text-stone-600 border-stone-200 hover:bg-stone-50"}">${label}</button>`;

  el.innerHTML = `
    <div class="bg-white p-4 rounded-2xl border border-cyan-200 shadow-xs space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 class="text-base font-black text-stone-800"><i class="fas fa-box-open text-cyan-600 mr-2"></i>Stock de la maison</h2>
          <p class="text-[11px] text-stone-500">${stock.length} produit(s) — ${stockLocations.map(l => `${l.icon} ${byLocCount(l.id)}`).join(" · ")}</p>
        </div>
        <div class="flex flex-wrap gap-1.5">
          <button onclick="toggleStockSubPanel('add')" class="bg-cyan-600 text-white px-3 py-2 rounded-xl text-xs font-bold hover:bg-cyan-700">+ Ajouter</button>
          <button onclick="openLocModal()" class="bg-white border border-stone-300 text-stone-700 px-3 py-2 rounded-xl text-xs font-bold hover:bg-stone-50">📍 Lieux</button>
          <button onclick="toggleStockSubPanel('paste')" class="bg-white border border-cyan-300 text-cyan-700 px-3 py-2 rounded-xl text-xs font-bold hover:bg-cyan-50">📋 Importer une liste</button>
          <button onclick="toggleStockSubPanel('photo')" class="bg-fuchsia-600 text-white px-3 py-2 rounded-xl text-xs font-bold hover:bg-fuchsia-700">📸 Scanner mes courses</button>
          <button onclick="autoSortStock()" class="bg-white border border-purple-300 text-purple-700 px-3 py-2 rounded-xl text-xs font-bold hover:bg-purple-50">🪄 Trier les importés</button>
          <button onclick="clearStock()" class="bg-stone-100 text-red-600 border border-red-200 px-3 py-2 rounded-xl text-xs font-bold hover:bg-red-50">🗑 Vider</button>
        </div>
      </div>

      ${urgent.length ? `<div class="bg-red-50 border border-red-200 rounded-xl p-2.5 text-[11px] text-red-800 font-bold">⚠ ${urgent.length} produit(s) à surveiller : ${urgent.slice(0, 6).map(s => `${escH(s.name)} (${expiryState(s) === "expired" ? "périmé" : daysUntil(s.exp) + " j"})`).join(", ")}${urgent.length > 6 ? "…" : ""}</div>` : ""}

      <div id="stock-page-add-row" class="${stockAddRowOpen ? "" : "hidden"} flex flex-wrap gap-2 items-center bg-cyan-50/60 border border-cyan-200 rounded-xl p-2.5">
        <input type="text" id="stock-page-add-name" onkeydown="if(event.key==='Enter'){event.preventDefault();addStockManualPage();}" placeholder="Produit (ex : Lait, Steaks hachés...)" class="flex-1 min-w-[140px] px-2.5 py-1.5 border border-stone-200 rounded-lg text-xs outline-none focus:border-cyan-500 bg-white">
        <input type="number" id="stock-page-add-count" value="1" step="0.1" min="0" class="w-14 px-2 py-1.5 border border-stone-200 rounded-lg text-xs font-bold text-center outline-none bg-white">
        <select id="stock-page-add-word" class="px-2 py-1.5 border border-stone-200 rounded-lg text-xs bg-white">${PACK_WORDS.map(w => `<option value="${escH(w)}">${escH(w)}</option>`).join("")}</select>
        <span class="text-xs font-bold text-stone-400">×</span>
        <input type="number" id="stock-page-add-size" placeholder="taille" step="0.1" min="0" class="w-16 px-2 py-1.5 border border-stone-200 rounded-lg text-xs font-bold text-center outline-none bg-white">
        <select id="stock-page-add-sizeunit" class="px-1.5 py-1.5 border border-stone-200 rounded-lg text-xs bg-white">${["g", "kg", "ml", "cl", "L"].map(u => `<option value="${u}">${u}</option>`).join("")}</select>
        <select id="stock-page-add-loc" class="px-2 py-1.5 border border-stone-200 rounded-lg text-xs bg-white">${stockLocations.map(l => `<option value="${escH(l.id)}">${l.icon} ${escH(l.label)}</option>`).join("")}</select>
        <input type="text" id="stock-page-add-note" onkeydown="if(event.key==='Enter'){event.preventDefault();addStockManualPage();}" placeholder="Note (ex : Mutti, 2 pers.)" class="w-36 px-2.5 py-1.5 border border-stone-200 rounded-lg text-xs outline-none focus:border-cyan-500 bg-white">
        <label class="text-[10px] font-bold text-stone-500">DLC <input type="date" id="stock-page-add-exp" class="px-2 py-1.5 border border-stone-200 rounded-lg text-xs bg-white"></label>
        <button onclick="addStockManualPage()" class="bg-cyan-600 text-white px-3 py-1.5 rounded-lg text-xs font-bold hover:bg-cyan-700">+ Stock</button>
      </div>

      <div id="stock-page-paste-row" class="${stockPasteRowOpen ? "" : "hidden"} bg-cyan-50/60 border border-cyan-200 rounded-xl p-2.5 space-y-2">
        <p class="text-[10px] text-stone-500">Une ligne par produit, ex : <code>4 oignons</code>, <code>500 g riz</code>, <code>1 L lait</code></p>
        <textarea id="stock-page-paste-textarea" rows="3" placeholder="4 oignons&#10;200 g courgettes&#10;6 œufs" class="w-full p-2 border border-stone-200 rounded-lg text-xs outline-none focus:border-cyan-500 bg-white"></textarea>
        <div class="flex justify-end gap-2">
          <button onclick="importStockPaste(false)" class="bg-cyan-600 text-white px-3 py-1.5 rounded-lg text-xs font-bold hover:bg-cyan-700">Ajouter au stock</button>
          <button onclick="importStockPaste(true)" class="bg-stone-800 text-white px-3 py-1.5 rounded-lg text-xs font-bold hover:bg-stone-700">Remplacer le stock</button>
        </div>
      </div>

      <div id="stock-photo-panel" class="${stockPhotoPanelOpen ? "" : "hidden"} bg-fuchsia-50/60 border border-fuchsia-200 rounded-xl p-2.5 space-y-2">
        <p class="text-[10px] text-stone-500">Prenez une photo (frigo, placard, ticket) ou choisissez une capture/PDF.</p>
        <div class="flex flex-wrap gap-2 items-center">
          <label class="bg-fuchsia-600 text-white px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer hover:bg-fuchsia-700">📷 Appareil photo<input type="file" accept="image/*" capture="environment" onchange="handlePhotoSelect(event)" class="hidden"></label>
          <label class="bg-white border border-fuchsia-300 text-fuchsia-700 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer hover:bg-fuchsia-50">🖼️ Capture / galerie / PDF<input type="file" accept="image/*,.pdf,application/pdf" onchange="handlePhotoSelect(event)" class="hidden"></label>
          <button id="btn-analyze-photo" class="hidden bg-stone-800 text-white px-3 py-1.5 rounded-lg text-xs font-bold hover:bg-stone-700" onclick="analyzeFridgePhoto()">🤖 Analyser la photo</button>
          <img id="photo-preview" alt="aperçu" class="hidden h-20 rounded-lg border border-fuchsia-200">
        </div>
        <div id="photo-status" class="text-[11px] font-bold text-fuchsia-700"></div>
        <div id="photo-results" class="space-y-1"></div>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-stone-100">
        <div class="flex flex-wrap gap-1.5 items-center">
          <input type="text" placeholder="🔍 Rechercher..." value="${escH(stockSearch)}" oninput="setStockSearch(this.value)" class="px-2.5 py-1 border border-stone-200 rounded-lg text-xs outline-none focus:border-cyan-500 w-40">
          ${locChips}
        </div>
        <div class="flex flex-wrap items-center gap-1">
          <span class="text-[10px] font-black uppercase text-stone-400 mr-0.5">Tri :</span>
          ${sortBtn("alpha", "A-Z")}
          ${sortBtn("exp", "⏳ DLC")}
          ${sortBtn("loc", "📍 Lieu")}
          <button onclick="toggleAllStockGroups(true)" class="px-2 py-1 rounded-lg text-[10px] font-bold bg-stone-100 text-stone-600 hover:bg-stone-200 ml-1">Déplier tout</button>
          <button onclick="toggleAllStockGroups(false)" class="px-2 py-1 rounded-lg text-[10px] font-bold bg-stone-100 text-stone-600 hover:bg-stone-200">Replier tout</button>
        </div>
      </div>
    </div>

    <div id="stock-items-body" class="bg-white p-4 rounded-2xl border border-stone-200 shadow-xs">
      ${buildStockGroupsHtml()}
    </div>`;

  if (typeof renderPhotoResults === "function" && window.lastPhotoResults?.length) renderPhotoResults();
}
