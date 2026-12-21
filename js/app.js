window.addEventListener("error", ev => {
  const bar = document.getElementById("js-error-bar");
  if (bar) {
    bar.textContent = `Erreur (${ev.lineno || "?"}) : ${ev.message}`;
    bar.classList.remove("hidden");
  }
});

function notify(msg) {
  const bar = document.getElementById("notice-bar");
  if (!bar) return;
  bar.textContent = msg;
  bar.classList.remove("hidden");
  clearTimeout(window._noticeTimer);
  window._noticeTimer = setTimeout(() => bar.classList.add("hidden"), 4500);
}

function toggleConfigBox(id, btn) {
  const box = document.getElementById(id);
  if (!box) return;
  const isHidden = box.classList.toggle("hidden");
  if (btn) btn.textContent = isHidden ? "⚙️ Modifier" : "✕ Fermer";
}

function updateDefaultGuests() {
  defaultGuests = Math.max(1, parseInt(document.getElementById("default-guests")?.value, 10) || 5);
  safeStorage.setItem("g1_defaultGuests", String(defaultGuests));
  syncToCloud();
}

function updateBadges() {
  const mc = document.getElementById("nav-meal-count");
  if (mc) mc.textContent = meals.length;
  const rkb = document.getElementById("rk-total-badge");
  if (rkb) rkb.textContent = meals.filter(m => m.source === "RecipeKeeper").length;
  const unchecked = shoppingList.filter(i => !i.checked).length;
  const sb = document.getElementById("nav-shop-badge");
  const msb = document.getElementById("mnav-shop-badge");
  if (sb) sb.textContent = unchecked;
  if (msb) msb.textContent = unchecked;
  const expSoon = stock.filter(s => { const st = expiryState(s); return st === "expired" || st === "soon"; }).length;
  const stb = document.getElementById("nav-stock-badge");
  if (stb) { stb.textContent = expSoon; stb.classList.toggle("hidden", !expSoon); }
}

function switchTab(tab) {
  ["planning", "library", "shopping", "stock", "memory", "settings"].forEach(t => {
    document.getElementById(`view-${t}`)?.classList.toggle("hidden", t !== tab);
    const dBtn = document.getElementById(`nav-${t}`);
    if (dBtn) { dBtn.classList.toggle("active", t === tab); dBtn.classList.toggle("text-stone-600", t !== tab); }
    const mBtn = document.getElementById(`mnav-${t}`);
    if (mBtn) { mBtn.classList.toggle("text-orange-600", t === tab); mBtn.classList.toggle("text-stone-500", t !== tab); }
  });
  if (tab === "shopping") { renderShoppingList(); window.scrollTo(0, 0); }
  if (tab === "stock") renderStockPage();
}

function renderAll() {
  renderPlanning();
  renderMobileDay();
  renderMealList();
  renderShoppingList();
  renderStockPage();
  renderRecurringAndHistory();
  renderAislesSettings();
  renderVacationBanner();
  updateBadges();
}

function init() {
  const sd = document.getElementById("start-date");
  if (sd) sd.value = startDate;
  const dg = document.getElementById("default-guests");
  if (dg) dg.value = defaultGuests;

  // Corrige les anciennes clés stock trop larges (ex: Purée de tomates ≠ Tomates) et assure les champs conditionnements
  const fixedStock = fixStockNormKeys();
  stock.forEach(ensurePackFields);

  const gi = document.getElementById("gemini-key-input");
  if (gi) gi.value = getGeminiKey();
  updateAiStatus();

  resetIngredientEditor();
  populateStoreSelects();
  renderAll();
  snapshotDaily();
  initFirebaseFromStorage();

  if (fixedStock) {
    lastLocalWrite = Date.now();
    syncToCloud();
  }
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
else init();

if ("serviceWorker" in navigator && location.protocol === "https:") {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
