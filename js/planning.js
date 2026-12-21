let draggedSlotRef = null;
let mobileDayIndex = 0;
let activeModalRef = null; // { weekKey: "YYYY-MM-DD", slotKey: "midi-0" }
let modalSort = "popular";
let scheduleUndo = null;
let cookPanelOpen = false;
let cookRows = [];

function addDaysISO(iso, days) {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  return localISODate(dt);
}

function weekKeyForIndex(weekIdx) {
  // weekIdx = 0 pour S1, 1 pour S2 (vue glissante de +1 semaine)
  return addDaysISO(startDate, weekIdx * 7);
}

function getEntries(weekKey, slotKey) {
  return (weeksData[weekKey] && Array.isArray(weeksData[weekKey][slotKey])) ? weeksData[weekKey][slotKey] : [];
}

function setEntries(weekKey, slotKey, arr) {
  if (!arr || !arr.length) {
    if (weeksData[weekKey]) {
      delete weeksData[weekKey][slotKey];
      if (!Object.keys(weeksData[weekKey]).length) delete weeksData[weekKey];
    }
  } else {
    if (!weeksData[weekKey]) weeksData[weekKey] = {};
    weeksData[weekKey][slotKey] = arr;
  }
}

function entryPortionLabel(entry) {
  const m = meals.find(x => x.id === entry.id);
  return isUnitMeal(m) ? `×${entry.guests || 1} 🥧` : `${entry.guests || defaultGuests}p`;
}

function entrySourceLabel(entry) {
  const m = meals.find(x => x.id === entry.id);
  return isUnitMeal(m) ? `${entry.name} (×${entry.guests || 1} 🥧)` : `${entry.name} (${entry.guests || defaultGuests}p)`;
}

function entryRatioFor(entry, mealDef) {
  if (isUnitMeal(mealDef)) return (entry.guests || 1) / (mealDef.servings || 1);
  return (entry.guests || defaultGuests) / (mealDef.servings || 5);
}

function updateDates() {
  const val = document.getElementById("start-date").value;
  if (!val) return;
  startDate = val;
  safeStorage.setItem("g1_startDate", startDate);
  syncToCloud();
  renderPlanning();
  renderMobileDay();
}

// Navigation glissante d'1 semaine : ne recopie RIEN, chaque semaine est indépendante et vide par défaut
function shiftWeek(delta) {
  startDate = addDaysISO(startDate, delta * 7);
  safeStorage.setItem("g1_startDate", startDate);
  document.getElementById("start-date").value = startDate;
  syncToCloud();
  renderPlanning();
  renderMobileDay();
}

function jumpToCurrentWeek() {
  startDate = currentSaturdayISO();
  safeStorage.setItem("g1_startDate", startDate);
  document.getElementById("start-date").value = startDate;
  syncToCloud();
  renderPlanning();
  renderMobileDay();
}

function formatDateShort(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" });
}

function renderPlanning() {
  [0, 1].forEach(wIdx => {
    const wNum = wIdx + 1;
    const wk = weekKeyForIndex(wIdx);
    const labelEl = document.getElementById(`label-w${wNum}`);
    if (labelEl) labelEl.textContent = `Semaine du ${formatDateShort(wk)}`;

    const header = document.getElementById(`header-w${wNum}`);
    header.innerHTML = '<th class="p-3 text-left font-black text-stone-500 text-[11px] uppercase w-16">Repas</th>';
    DAYS.forEach((day, dIdx) => {
      const dateStr = formatDateShort(addDaysISO(wk, dIdx));
      header.innerHTML += `<th class="p-2 text-center border-l border-stone-200"><div class="font-extrabold text-xs md:text-sm">${day}</div><div class="date-display text-[10px] text-stone-400 font-bold">${dateStr}</div></th>`;
    });

    const grid = document.getElementById(`grid-w${wNum}`);
    grid.innerHTML = "";
    ["midi", "soir"].forEach(s => {
      const tr = document.createElement("tr");
      let html = `<td class="p-2 text-[10px] font-black uppercase text-stone-400 bg-stone-50 border-r border-stone-300 sticky left-0 z-10">${s}</td>`;
      for (let d = 0; d < 7; d++) {
        const sk = `${s}-${d}`;
        const entries = getEntries(wk, sk);
        html += `<td id="cell-${wk}-${sk}" onclick="openSlotModal('${wk}', '${sk}')" ondragstart="handleDragStart(event, '${wk}', '${sk}')" ondragover="handleDragOver(event, '${wk}', '${sk}')" ondragleave="handleDragLeave(event, '${wk}', '${sk}')" ondrop="handleDrop(event, '${wk}', '${sk}')" draggable="${entries.length ? "true" : "false"}" class="p-1.5 border-r border-stone-200 h-32 ${entries.length ? "slot-filled" : "slot-active"} relative group transition-all align-top">${entries.length ? renderEntriesInCell(entries) : '<div class="h-full flex items-center justify-center text-orange-300 opacity-0 group-hover:opacity-100 text-xs font-bold">+</div>'}</td>`;
      }
      tr.innerHTML = html;
      grid.appendChild(tr);
    });

    const counts = {};
    ["midi", "soir"].forEach(s => {
      for (let d = 0; d < 7; d++) {
        getEntries(wk, `${s}-${d}`).forEach(e => {
          if (!EXCLUDED_MEAL_NAMES.includes((e.name || "").toLowerCase())) counts[e.type] = (counts[e.type] || 0) + 1;
        });
      }
    });
    const stEl = document.getElementById(`stats-w${wNum}`);
    if (stEl) stEl.innerHTML = Object.entries(counts).map(([k, v]) => `<span class="bg-stone-100 px-2 py-0.5 rounded-md mr-1">${k}: <strong>${v}</strong></span>`).join("");
  });
}

function renderEntriesInCell(entries) {
  const first = entries[0];
  const c = APP_COLORS[first.app] || "stone";
  const lines = entries.map((e, idx) => {
    const badge = `<span class="ml-1 px-1 rounded bg-orange-100 text-orange-800 text-[9px] font-black">${entryPortionLabel(e)}</span>`;
    return idx === 0
      ? `<div class="meal-title font-extrabold text-stone-900 text-xs leading-tight">${e.name}${badge}</div>`
      : `<div class="text-[11px] font-bold text-stone-700 leading-tight pl-1.5 border-l-2 border-orange-400 mt-0.5">+ ${e.name}${badge}</div>`;
  }).join("");
  return `<div class="h-full flex flex-col justify-between overflow-hidden text-left pointer-events-none">
    <div class="space-y-0.5 overflow-hidden">${lines}</div>
    <span class="app-tag text-[8px] px-1.5 py-0.5 bg-${c}-100 text-${c}-800 rounded uppercase font-black border border-${c}-200 self-start">${first.app}</span>
  </div>`;
}

function changeMobileDay(delta) {
  mobileDayIndex = (mobileDayIndex + delta + 14) % 14;
  renderMobileDay();
}

function renderMobileDay() {
  const wIdx = Math.floor(mobileDayIndex / 7);
  const dIdx = mobileDayIndex % 7;
  const wk = weekKeyForIndex(wIdx);
  const dateStr = formatDateShort(addDaysISO(wk, dIdx));
  document.getElementById("mobile-week-label").textContent = `Semaine ${wIdx + 1} (${formatDateShort(wk)})`;
  document.getElementById("mobile-day-label").textContent = `${DAYS[dIdx]} ${dateStr}`;
  const container = document.getElementById("mobile-slots-container");
  container.innerHTML = "";

  ["midi", "soir"].forEach(s => {
    const sk = `${s}-${dIdx}`;
    const entries = getEntries(wk, sk);
    const card = document.createElement("div");
    card.className = "bg-white p-4 rounded-2xl border border-stone-200 shadow-xs space-y-2.5";
    card.innerHTML = `
      <div class="flex justify-between items-center">
        <span class="text-xs font-black uppercase text-stone-400">${s === "midi" ? "☀️ Midi" : "🌙 Soir"}</span>
        <button onclick="openSlotModal('${wk}', '${sk}')" class="px-3 py-1.5 bg-orange-500 text-white rounded-xl text-xs font-bold">+ Modifier</button>
      </div>
      ${entries.length ? entries.map((e, i) => `
        <div class="flex items-center justify-between bg-stone-50 p-2.5 rounded-xl border border-stone-100">
          <div class="font-extrabold text-sm text-stone-900">${i > 0 ? "+ " : ""}${e.name}</div>
          <span class="px-2 py-0.5 bg-orange-100 text-orange-800 rounded-lg text-xs font-black">${entryPortionLabel(e)}</span>
        </div>`).join("") : `<div onclick="openSlotModal('${wk}', '${sk}')" class="p-4 border-2 border-dashed border-orange-200 rounded-xl text-center text-xs font-bold text-orange-500 bg-orange-50/40">Aucun repas</div>`}
    `;
    container.appendChild(card);
  });
}

function toggleModalSection(id, btn) {
  const el = document.getElementById(id);
  if (!el) return;
  const willShow = el.classList.contains("hidden");
  el.classList.toggle("hidden");
  if (btn) { const a = btn.querySelector(".arrow"); if (a) a.textContent = willShow ? "▴" : "▾"; }
}

function resetCookPanel() {
  cookPanelOpen = false;
  cookRows = [];
  const panel = document.getElementById("modal-cook-panel");
  if (panel) { panel.classList.add("hidden"); panel.innerHTML = ""; }
}

function openSlotModal(weekKey, slotKey) {
  activeModalRef = { weekKey, slotKey };
  resetCookPanel();
  const [s, d] = slotKey.split("-");
  document.getElementById("modal-slot-title").textContent = `${DAYS[parseInt(d)]} ${formatDateShort(addDaysISO(weekKey, parseInt(d)))} (${s.toUpperCase()})`;
  document.getElementById("modal-add-guests").value = defaultGuests;
  document.getElementById("modal-search").value = "";
  renderModalCurrentEntries();
  renderModalMeals();
  document.getElementById("slot-modal").classList.remove("hidden");
}

function closeSlotModal() {
  document.getElementById("slot-modal").classList.add("hidden");
  resetCookPanel();
  activeModalRef = null;
}

function renderModalCurrentEntries() {
  const container = document.getElementById("modal-current-entries");
  if (!activeModalRef) return;
  const entries = getEntries(activeModalRef.weekKey, activeModalRef.slotKey);
  if (!entries.length) {
    container.innerHTML = '<p class="text-xs text-stone-400 italic">Case vide — choisissez un plat ci-dessous.</p>';
    return;
  }
  container.innerHTML = entries.map((e, idx) => `
    <div class="flex items-center justify-between gap-2 bg-white px-3 py-2.5 rounded-xl border border-orange-300">
      <div class="min-w-0 flex-1 font-extrabold text-sm text-stone-900 truncate">${idx > 0 ? "+ " : ""}${e.name}</div>
      <div class="flex items-center gap-1 bg-stone-100 rounded-lg p-1 shrink-0">
        <button onclick="changeEntryGuests(${idx}, -1)" class="w-7 h-7 rounded bg-white text-sm font-black">-</button>
        <span class="w-10 text-center text-xs font-black text-orange-700">${entryPortionLabel(e)}</span>
        <button onclick="changeEntryGuests(${idx}, 1)" class="w-7 h-7 rounded bg-white text-sm font-black">+</button>
      </div>
      <button onclick="removeEntryFromSlot(${idx})" class="text-red-500 hover:bg-red-50 p-2 rounded-lg text-sm"><i class="fas fa-trash-alt"></i></button>
    </div>
  `).join("");
}

function changeEntryGuests(idx, delta) {
  if (!activeModalRef) return;
  const arr = getEntries(activeModalRef.weekKey, activeModalRef.slotKey);
  if (!arr[idx]) return;
  arr[idx].guests = Math.max(1, Math.min(50, (arr[idx].guests || defaultGuests) + delta));
  saveWeeks(); renderPlanning(); renderMobileDay(); renderModalCurrentEntries();
}

function setAllEntriesGuests(n) {
  if (!activeModalRef) return;
  const arr = getEntries(activeModalRef.weekKey, activeModalRef.slotKey);
  arr.forEach(e => e.guests = Math.max(1, Math.min(50, parseInt(n) || defaultGuests)));
  document.getElementById("modal-add-guests").value = n;
  document.getElementById("modal-guests-label").textContent = `${n}p`;
  saveWeeks(); renderPlanning(); renderMobileDay(); renderModalCurrentEntries();
}

function applyCustomAllGuests() {
  setAllEntriesGuests(document.getElementById("modal-all-guests-input").value);
}

function removeEntryFromSlot(idx) {
  if (!activeModalRef) return;
  const arr = [...getEntries(activeModalRef.weekKey, activeModalRef.slotKey)];
  arr.splice(idx, 1);
  setEntries(activeModalRef.weekKey, activeModalRef.slotKey, arr);
  resetCookPanel(); // Corrige le bug des ingrédients à déduire qui restaient affichés
  saveWeeks(); renderPlanning(); renderMobileDay(); renderModalCurrentEntries();
}

function clearSlotEntries() {
  if (!activeModalRef) return;
  scheduleUndo = JSON.stringify(weeksData);
  setEntries(activeModalRef.weekKey, activeModalRef.slotKey, []);
  resetCookPanel(); // Vide et ferme immédiatement le panneau de déduction
  saveWeeks(); renderPlanning(); renderMobileDay(); renderModalCurrentEntries();
  notify("🗑 Case vidée.");
}

function setModalSort(s) { modalSort = s; renderModalMeals(); }

function renderModalMeals() {
  const q = (document.getElementById("modal-search").value || "").toLowerCase();
  const list = document.getElementById("modal-meal-list");
  const filtered = meals
    .filter(m => !q || (m.name || "").toLowerCase().includes(q) || (m.ingredients || []).some(i => (i.name || "").toLowerCase().includes(q)))
    .sort((a, b) => modalSort === "alpha" ? (a.name || "").localeCompare(b.name || "") : (b.count || 0) - (a.count || 0));

  list.innerHTML = filtered.map(m => `
    <button onclick="addMealToActiveSlot(${m.id})" class="w-full text-left p-2.5 rounded-xl border border-stone-200 hover:border-orange-400 hover:bg-orange-50 flex justify-between items-center">
      <div class="min-w-0 pr-2">
        <div class="font-bold text-xs text-stone-900 truncate">${m.name}</div>
        <div class="text-[10px] text-stone-400">${m.app} • ${(m.ingredients || []).length} ingr. • ★ ${m.count || 0}</div>
      </div>
      <span class="text-xs font-extrabold text-orange-600 shrink-0">+ Ajouter</span>
    </button>
  `).join("");
}

function addMealToActiveSlot(mealId) {
  if (!activeModalRef) return;
  const meal = meals.find(m => m.id === mealId);
  if (!meal) return;
  const guests = isUnitMeal(meal) ? 1 : (Math.max(1, parseInt(document.getElementById("modal-add-guests").value) || defaultGuests));
  meal.count = (meal.count || 0) + 1;
  meal.lastMade = Date.now();
  const arr = [...getEntries(activeModalRef.weekKey, activeModalRef.slotKey)];
  arr.push({ id: meal.id, name: meal.name, type: meal.type, app: meal.app, source: meal.source || "Perso", guests });
  setEntries(activeModalRef.weekKey, activeModalRef.slotKey, arr);
  saveMeals(); saveWeeks(); renderPlanning(); renderMobileDay(); renderModalCurrentEntries();
}

function addCustomEntryToSlot() {
  if (!activeModalRef) return;
  const name = document.getElementById("modal-quick-custom").value.trim();
  if (!name) return;
  const guests = Math.max(1, parseInt(document.getElementById("modal-add-guests").value) || defaultGuests);
  const arr = [...getEntries(activeModalRef.weekKey, activeModalRef.slotKey)];
  arr.push({ id: Date.now(), name, type: "Divers", app: "Classique", source: "Perso", guests });
  setEntries(activeModalRef.weekKey, activeModalRef.slotKey, arr);
  document.getElementById("modal-quick-custom").value = "";
  saveWeeks(); renderPlanning(); renderMobileDay(); renderModalCurrentEntries();
}

function handleDragStart(e, wk, sk) { draggedSlotRef = { wk, sk }; }
function handleDragOver(e, wk, sk) { e.preventDefault(); document.getElementById(`cell-${wk}-${sk}`)?.classList.add("drag-over"); }
function handleDragLeave(e, wk, sk) { document.getElementById(`cell-${wk}-${sk}`)?.classList.remove("drag-over"); }
function handleDrop(e, tWk, tSk) {
  e.preventDefault();
  document.getElementById(`cell-${tWk}-${tSk}`)?.classList.remove("drag-over");
  if (!draggedSlotRef || (draggedSlotRef.wk === tWk && draggedSlotRef.sk === tSk)) return;
  const a = getEntries(draggedSlotRef.wk, draggedSlotRef.sk);
  const b = getEntries(tWk, tSk);
  setEntries(tWk, tSk, a);
  setEntries(draggedSlotRef.wk, draggedSlotRef.sk, b);
  draggedSlotRef = null;
  saveWeeks(); renderPlanning(); renderMobileDay();
}

function copyWeek1ToWeek2() {
  scheduleUndo = JSON.stringify(weeksData);
  const wk1 = weekKeyForIndex(0), wk2 = weekKeyForIndex(1);
  weeksData[wk2] = weeksData[wk1] ? JSON.parse(JSON.stringify(weeksData[wk1])) : {};
  if (!Object.keys(weeksData[wk2]).length) delete weeksData[wk2];
  saveWeeks(); renderPlanning(); renderMobileDay();
  notify("📋 Semaine 1 copiée vers Semaine 2.");
}

function clearVisibleWeeks() {
  if (!confirm("Vider les 2 semaines affichées ?")) return;
  scheduleUndo = JSON.stringify(weeksData);
  delete weeksData[weekKeyForIndex(0)];
  delete weeksData[weekKeyForIndex(1)];
  saveWeeks(); renderPlanning(); renderMobileDay();
  notify("🗑 Les 2 semaines affichées sont vidées.");
}

function undoSchedule() {
  if (!scheduleUndo) { notify("Rien à annuler."); return; }
  weeksData = JSON.parse(scheduleUndo);
  scheduleUndo = null;
  saveWeeks(); renderPlanning(); renderMobileDay();
  notify("↩️ Action annulée.");
}

function fillRandomly() {
  const pool = meals.filter(m => !EXCLUDED_MEAL_NAMES.includes((m.name || "").toLowerCase()) && (m.ingredients || []).length > 0);
  if (!pool.length) { notify("Ajoutez des plats avec ingrédients avant le tirage."); return; }
  scheduleUndo = JSON.stringify(weeksData);
  [0, 1].forEach(wIdx => {
    const wk = weekKeyForIndex(wIdx);
    ["midi", "soir"].forEach(s => {
      for (let d = 0; d < 7; d++) {
        const sk = `${s}-${d}`;
        if (getEntries(wk, sk).length) continue;
        const pick = pool[Math.floor(Math.random() * pool.length)];
        setEntries(wk, sk, [{ id: pick.id, name: pick.name, type: pick.type, app: pick.app, source: pick.source || "Perso", guests: isUnitMeal(pick) ? 1 : defaultGuests }]);
      }
    });
  });
  saveWeeks(); renderPlanning(); renderMobileDay();
  notify("🎲 Cases vides remplies.");
}

function rerollSlot() {
  if (!activeModalRef) return;
  const pool = meals.filter(m => !EXCLUDED_MEAL_NAMES.includes((m.name || "").toLowerCase()) && (m.ingredients || []).length > 0);
  if (!pool.length) return;
  const pick = pool[Math.floor(Math.random() * pool.length)];
  setEntries(activeModalRef.weekKey, activeModalRef.slotKey, [{ id: pick.id, name: pick.name, type: pick.type, app: pick.app, source: pick.source || "Perso", guests: isUnitMeal(pick) ? 1 : defaultGuests }]);
  resetCookPanel();
  saveWeeks(); renderPlanning(); renderMobileDay(); renderModalCurrentEntries();
}

function toggleCookPanel() {
  if (!activeModalRef) return;
  cookPanelOpen = !cookPanelOpen;
  const panel = document.getElementById("modal-cook-panel");
  if (!cookPanelOpen) { resetCookPanel(); return; }

  const entries = getEntries(activeModalRef.weekKey, activeModalRef.slotKey);
  cookRows = [];
  entries.forEach(e => {
    const m = meals.find(x => x.id === e.id);
    if (!m || !Array.isArray(m.ingredients)) return;
    const ratio = entryRatioFor(e, m);
    m.ingredients.forEach(ing => {
      cookRows.push({ name: ing.name, normKey: normalizeIngredientKey(ing.name), qty: Math.round((ing.qty || 0) * ratio * 10) / 10, unit: ing.unit || "pièce(s)" });
    });
  });

  panel.classList.remove("hidden");
  if (!cookRows.length) {
    panel.innerHTML = '<p class="text-xs text-stone-400 italic">Aucun ingrédient pour cette case.</p>';
    return;
  }
  panel.innerHTML = `
    <div class="text-[11px] font-black uppercase text-emerald-700">Quantités réellement utilisées :</div>
    ${cookRows.map((r, i) => `
      <div class="flex items-center gap-2">
        <input type="checkbox" id="cook-check-${i}" checked class="accent-emerald-600 w-4 h-4">
        <span class="flex-1 text-xs font-bold truncate">${r.name}</span>
        <input type="number" id="cook-qty-${i}" value="${r.qty}" min="0" step="0.1" class="w-16 px-2 py-1 border border-stone-200 rounded text-xs font-black text-center">
        <span class="text-[10px] text-stone-500 w-14">${r.unit}</span>
      </div>`).join("")}
    <button onclick="applyCookDeduction()" class="w-full bg-emerald-600 text-white py-2 rounded-xl text-xs font-bold">Déduire du stock</button>
  `;
}

function applyCookDeduction() {
  let count = 0;
  cookRows.forEach((r, i) => {
    if (!document.getElementById(`cook-check-${i}`)?.checked) return;
    const used = parseFloat(document.getElementById(`cook-qty-${i}`)?.value) || 0;
    if (used <= 0) return;
    const b = baseOf(used, r.unit);
    let remain = b.qty;
    const cands = stock.filter(s => s.normKey === r.normKey && s.unit === b.unit)
      .sort((a, b2) => (a.exp || "9999-12-31").localeCompare(b2.exp || "9999-12-31"));
    cands.forEach(s => {
      if (remain <= 0) return;
      const take = Math.min(s.qty, remain);
      s.qty = Math.round((s.qty - take) * 10) / 10;
      remain = Math.round((remain - take) * 10) / 10;
    });
    stock = stock.filter(s => s.qty > 0);
    if (cands.length) count++;
  });
  saveStock();
  resetCookPanel();
  if (typeof renderStockPage === "function") renderStockPage();
  if (typeof renderStockMini === "function") renderStockMini();
  notify(count ? `🍽 ${count} ingrédient(s) déduit(s) du stock.` : "ℹ️ Aucun produit correspondant en stock.");
}

function toggleVacationMode() {
  vacationMode = !vacationMode;
  saveVacationMode();
  renderVacationBanner();
}

function renderVacationBanner() {
  const el = document.getElementById("vacation-banner");
  if (!el) return;
  if (vacationMode) {
    el.classList.remove("hidden");
    el.innerHTML = `🏖 <strong>Mode vacances actif</strong> : génération des courses désactivée. <button onclick="toggleVacationMode()" class="underline font-black">Désactiver</button>`;
  } else { el.classList.add("hidden"); el.innerHTML = ""; }
}

function toggleRestesPanel() {
  const el = document.getElementById("restes-panel");
  if (!el) return;
  el.classList.toggle("hidden");
  if (!el.classList.contains("hidden")) {
    const stockKeys = new Set(stock.map(s => s.normKey));
    const sugg = meals.filter(m => (m.ingredients || []).some(i => stockKeys.has(normalizeIngredientKey(i.name)))).slice(0, 5);
    el.innerHTML = sugg.length
      ? sugg.map(m => `<div class="text-xs font-bold bg-white p-2 rounded-xl border border-teal-200">${m.name}</div>`).join("")
      : '<p class="text-xs text-stone-500 italic">Aucun plat ne correspond au stock actuel.</p>';
  }
}

function exportICS() {
  const pad = n => String(n).padStart(2, "0");
  let ics = "BEGIN:VCALENDAR\nVERSION:2.0\nPRODID:-//Menu Famille V1 Gemini//FR\n";
  const dtstamp = new Date().toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
  [0, 1].forEach(wIdx => {
    const wk = weekKeyForIndex(wIdx);
    ["midi", "soir"].forEach(s => {
      for (let d = 0; d < 7; d++) {
        const entries = getEntries(wk, `${s}-${d}`);
        if (!entries.length) continue;
        const day = addDaysISO(wk, d).replace(/-/g, "");
        ics += `BEGIN:VEVENT\nUID:${wk}-${s}-${d}@menufamille\nDTSTAMP:${dtstamp}\nDTSTART:${day}T${s === "midi" ? "1200" : "1900"}00\nDTEND:${day}T${s === "midi" ? "1300" : "2000"}00\nSUMMARY:${entries.map(e => e.name).join(" + ")}\nEND:VEVENT\n`;
      }
    });
  });
  ics += "END:VCALENDAR";
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([ics.replace(/\n/g, "\r\n")], { type: "text/calendar" }));
  a.download = "menu-famille.ics";
  a.click();
}
