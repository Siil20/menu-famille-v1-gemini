let stockLocFilter = "all";
let stockSearch = "";

function locInfo(id) {
  return stockLocations.find(l => l.id === id) || stockLocations[0] || DEFAULT_STOCK_LOCATIONS[0];
}

function guessLocation(name) {
  const s = String(name || "").toLowerCase();
  const pick = id => stockLocations.some(l => l.id === id) ? id : (stockLocations[0]?.id || "autre");
  if (/surgel|congel|glace|frite/.test(s)) return pick("congel");
  if (/pâte|riz|farine|huile|sucre|sel|conserve|lentille|café|thé/.test(s)) return pick("placard");
  if (/lait|beurre|crème|yaourt|fromage|œuf|oeuf|jambon|lardon|poulet|steak|poisson|saumon|tomate|courgette|salade|carotte/.test(s)) return pick("frigo");
  return pick("autre");
}

function fmtStockQty(s) {
  if (s.unit === "g") return s.qty >= 1000 ? `${Math.round(s.qty / 100) / 10} kg` : `${Math.round(s.qty)} g`;
  if (s.unit === "ml") return s.qty >= 1000 ? `${Math.round(s.qty / 100) / 10} L` : `${Math.round(s.qty)} ml`;
  return `${Math.round(s.qty * 10) / 10} ${s.unit}`;
}

function daysUntil(dateStr) {
  if (!dateStr) return null;
  const [y, m, d] = String(dateStr).split("-").map(Number);
  if (!y || !m || !d) return null;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return Math.round((new Date(y, m - 1, d) - today) / 86400000);
}

function expiryState(s) {
  const d = daysUntil(s.exp);
  if (d === null) return null;
  return d < 0 ? "expired" : d <= 3 ? "soon" : "ok";
}

function addStockItem() {
  const name = (document.getElementById("stock-add-name")?.value || "").trim();
  if (!name) return;
  const qty = parseFloat(document.getElementById("stock-add-qty")?.value) || 1;
  const unit = document.getElementById("stock-add-unit")?.value || "pièce(s)";
  const loc = document.getElementById("stock-add-loc")?.value || stockLocations[0].id;
  const exp = document.getElementById("stock-add-exp")?.value || "";
  const b = baseOf(qty, unit);
  stock.push({ id: Date.now() + Math.random(), normKey: normalizeIngredientKey(name), name, qty: b.qty, unit: b.unit, loc, exp });
  saveStock(); renderStockPage(); renderStockMini(); updateBadges();
}

function updateStockField(id, field, val) {
  const s = stock.find(x => String(x.id) === String(id));
  if (!s) return;
  if (field === "qty") {
    const q = parseFloat(val);
    if (isNaN(q) || q < 0) return;
    if (q === 0) { removeStockItem(id); return; }
    s.qty = q;
  } else {
    s[field] = val;
  }
  saveStock(); renderStockPage(); renderStockMini(); updateBadges();
}

function removeStockItem(id) {
  stock = stock.filter(s => String(s.id) !== String(id));
  saveStock(); renderStockPage(); renderStockMini(); updateBadges();
}

function clearStock() {
  if (!stock.length || !confirm("Vider tout le stock ?")) return;
  stock = [];
  saveStock(); renderStockPage(); renderStockMini(); updateBadges();
}

function renderStockMini() {
  const el = document.getElementById("stock-mini-panel");
  if (!el) return;
  if (!stock.length) {
    el.innerHTML = '<p class="text-[11px] text-stone-400 italic">🧊 Stock vide — cochez un article acheté ou utilisez l\'onglet Stock.</p>';
    return;
  }
  el.innerHTML = `
    <div class="flex items-center justify-between mb-1">
      <span class="text-[11px] font-black uppercase text-cyan-700">🧊 Stock à la maison (${stock.length})</span>
      <button onclick="switchTab('stock')" class="text-[11px] font-bold text-cyan-700 hover:underline">Gérer →</button>
    </div>
    <div class="flex flex-wrap gap-1">${stock.slice(0, 12).map(s => `<span class="bg-white border border-cyan-200 rounded-full px-2 py-0.5 text-[11px] font-bold">${escH(s.name)} <span class="text-cyan-700">${fmtStockQty(s)}</span></span>`).join("")}${stock.length > 12 ? `<span class="text-[10px] text-stone-400 self-center">+${stock.length - 12}…</span>` : ""}</div>`;
}

function renderStockPage() {
  const el = document.getElementById("stock-page");
  if (!el) return;
  let list = stock.slice();
  if (stockLocFilter !== "all") list = list.filter(s => (s.loc || "frigo") === stockLocFilter);
  if (stockSearch) list = list.filter(s => (s.name || "").toLowerCase().includes(stockSearch));
  list.sort((a, b) => (daysUntil(a.exp) ?? 99999) - (daysUntil(b.exp) ?? 99999));

  el.innerHTML = `
    <div class="bg-white p-4 rounded-2xl border border-cyan-200 shadow-xs space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="text-base font-black text-stone-800"><i class="fas fa-box-open text-cyan-600 mr-2"></i>Stock (${stock.length})</h2>
        <button onclick="clearStock()" class="bg-stone-100 text-red-600 border border-red-200 px-3 py-1.5 rounded-xl text-xs font-bold">🗑 Vider</button>
      </div>
      <div class="flex flex-wrap gap-2 bg-cyan-50/60 p-2.5 rounded-xl border border-cyan-200">
        <input type="text" id="stock-add-name" placeholder="Produit..." class="flex-1 min-w-[130px] px-2.5 py-1.5 border border-stone-200 rounded-lg text-xs bg-white">
        <input type="number" id="stock-add-qty" value="1" step="0.1" min="0.1" class="w-16 px-2 py-1.5 border border-stone-200 rounded-lg text-xs font-bold text-center bg-white">
        <select id="stock-add-unit" class="px-2 py-1.5 border border-stone-200 rounded-lg text-xs bg-white">${STOCK_UNITS.map(u => `<option>${u}</option>`).join("")}</select>
        <select id="stock-add-loc" class="px-2 py-1.5 border border-stone-200 rounded-lg text-xs bg-white">${stockLocations.map(l => `<option value="${l.id}">${l.icon} ${l.label}</option>`).join("")}</select>
        <input type="date" id="stock-add-exp" class="px-2 py-1.5 border border-stone-200 rounded-lg text-xs bg-white">
        <button onclick="addStockItem()" class="bg-cyan-600 text-white px-3 py-1.5 rounded-lg text-xs font-bold">+ Ajouter</button>
      </div>
      <div class="flex flex-wrap gap-1.5">
        <input type="text" placeholder="🔍 Rechercher..." value="${escH(stockSearch)}" oninput="stockSearch=this.value.trim().toLowerCase(); renderStockPage();" class="px-2.5 py-1 border border-stone-200 rounded-lg text-xs w-40">
        <button onclick="stockLocFilter='all'; renderStockPage();" class="px-2.5 py-1 rounded-lg text-[11px] font-bold border ${stockLocFilter === "all" ? "bg-stone-800 text-white" : "bg-white"}">Tout</button>
        ${stockLocations.map(l => `<button onclick="stockLocFilter='${l.id}'; renderStockPage();" class="px-2.5 py-1 rounded-lg text-[11px] font-bold border ${stockLocFilter === l.id ? "bg-stone-800 text-white" : "bg-white"}">${l.icon} ${l.label}</button>`).join("")}
      </div>
    </div>
    <div class="bg-white p-4 rounded-2xl border border-stone-200 shadow-xs space-y-2">
      ${list.length ? list.map(s => {
        const st = expiryState(s);
        return `
          <div class="flex flex-wrap items-center gap-2 p-2.5 rounded-xl border ${st === "expired" ? "bg-red-50 border-red-200" : st === "soon" ? "bg-amber-50 border-amber-200" : "bg-white border-stone-200"}">
            <span class="flex-1 min-w-[120px] text-xs font-extrabold">${escH(s.name)}</span>
            <input type="number" step="0.1" min="0" value="${s.qty}" onchange="updateStockField('${s.id}', 'qty', this.value)" class="w-16 px-1.5 py-1 border border-stone-200 rounded text-xs font-black text-center text-cyan-700">
            <span class="text-[10px] font-bold text-stone-500 w-14">${escH(s.unit)}</span>
            <select onchange="updateStockField('${s.id}', 'loc', this.value)" class="px-1.5 py-1 border border-stone-200 rounded text-[11px] bg-white">${stockLocations.map(l => `<option value="${l.id}" ${(s.loc || "frigo") === l.id ? "selected" : ""}>${l.icon} ${l.label}</option>`).join("")}</select>
            <input type="date" value="${s.exp || ""}" onchange="updateStockField('${s.id}', 'exp', this.value)" class="px-1.5 py-1 border border-stone-200 rounded text-[11px] bg-white">
            <button onclick="removeStockItem('${s.id}')" class="text-stone-300 hover:text-red-500 text-sm px-1">✕</button>
          </div>`;
      }).join("") : '<p class="text-xs text-stone-400 italic text-center py-6">Aucun produit en stock.</p>'}
    </div>`;
}
