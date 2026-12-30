// Menu Famille V1.1-final-2026-12-30 — js/planning.js
let draggedSlotRef = null;
let mobileDayIndex = 0;
let _mobileUserNavigated = false;
let activeModalRef = null;
let modalSourceFilter = "Tous";
let modalCourseFilter = "Tous";
let modalTypeFilter = "Tous";
let modalAppFilter = "Tous";
let modalSort = "popular";
let scheduleUndo = null;
let cookPanelOpen = false;
let cookRows = [];

function weekKeyForIndex(weekIdx) {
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

function findMealDefForEntry(entry) {
  if (!entry || entry.isEvent) return null;
  return meals.find(x => String(x.id) === String(entry.id))
    || meals.find(x => normalizeTitleKey(x.name) === normalizeTitleKey(entry.name))
    || null;
}

function isEntryUnit(entry) {
  return isUnitMeal(findMealDefForEntry(entry));
}

function entryPortionLabel(entry) {
  return isEntryUnit(entry) ? `×${entry.guests || 1} 🥧` : `${entry.guests || defaultGuests}p`;
}

function entrySourceLabel(entry) {
  return isEntryUnit(entry) ? `${entry.name} (×${entry.guests || 1} 🥧)` : `${entry.name} (${entry.guests || defaultGuests}p)`;
}

function entryRatioFor(entry, mealDef) {
  if (isUnitMeal(mealDef)) return (entry.guests || 1) / (mealDef.servings || 1);
  return (entry.guests || defaultGuests) / (mealDef.servings || 5);
}

function shoppingSourceSet() {
  const s = new Set();
  shoppingList.forEach(it => (it.sources || []).forEach(src => s.add(src)));
  return s;
}

function formatDateShort(iso) {
  if (!iso) return "";
  const [y, m, d] = String(iso).split("-").map(Number);
  if (!y || !m || !d) return "";
  return new Date(y, m - 1, d).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" });
}

// ==================== RAPPROCHEMENT SOUPLE STOCK ↔ INGRÉDIENTS (PARTAGÉ DLC & CUISSON) ====================
function effKeyOf(val) {
  return typeof resolveAliasKey === "function" ? resolveAliasKey(val).key : normalizeIngredientKey(val);
}

function stockMatchesIngredientSoft(stockItem, ingName) {
  if (!stockItem || !ingName) return false;
  const nk = effKeyOf(ingName);
  if (effKeyOf(stockItem.normKey || stockItem.name) === nk) return true;
  const itemTokens = looseIngredientTokens(ingName);
  const sTokens = looseIngredientTokens(stockItem.name);
  if (!itemTokens.length || !sTokens.length) return false;
  const setS = new Set(sTokens);
  const inter = itemTokens.filter(t => setS.has(t)).length;
  const minLen = Math.min(itemTokens.length, sTokens.length);
  const maxLen = Math.max(itemTokens.length, sTokens.length);
  if (inter > 0 && ((minLen >= 2 && inter === minLen) || (maxLen === 1 && inter === 1))) {
    const a = itemTokens.join(" "), b = sTokens.join(" ");
    if ((a.includes("roug") !== b.includes("roug")) || (a.includes("vert") !== b.includes("vert"))) return false;
    return true;
  }
  return false;
}

function getUrgentStockItems(maxDays = 4) {
  return stock
    .filter(s => {
      if (!s || !s.exp) return false;
      const d = daysUntil(s.exp);
      return d !== null && d <= maxDays;
    })
    .sort((a, b) => (daysUntil(a.exp) ?? 999) - (daysUntil(b.exp) ?? 999));
}

function findCookStockMatches(ingName, normKey, baseUnit) {
  const effNk = effKeyOf(normKey || ingName);
  const exactItems = stock
    .filter(s => effKeyOf(s.normKey || s.name) === effNk && s.unit === baseUnit)
    .sort((a, b) => (a.exp || "9999-12-31").localeCompare(b.exp || "9999-12-31"));
  const exactTotal = Math.round(exactItems.reduce((t, s) => t + (parseFloat(s.qty) || 0), 0) * 10) / 10;
  const exactIds = new Set(exactItems.map(s => String(s.id)));

  const nearItems = stock
    .filter(s => !exactIds.has(String(s.id)) && stockMatchesIngredientSoft(s, ingName))
    .sort((a, b) => (a.exp || "9999-12-31").localeCompare(b.exp || "9999-12-31"));

  return { exactItems, exactTotal, nearItems };
}

function todayMobileDayIndex() {
  if (!startDate) return -1;
  const [sy, sm, sd] = String(startDate).split("-").map(Number);
  if (!sy || !sm || !sd) return -1;
  const start = new Date(sy, sm - 1, sd);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diff = Math.round((today - start) / 86400000);
  return (diff >= 0 && diff < 14) ? diff : -1;
}

function jumpMobileToToday() {
  const target = currentSaturdayISO();
  const changedWeek = target !== startDate;
  if (changedWeek) {
    startDate = target;
    safeStorage.setItem("g1_startDate", startDate);
    const sd = document.getElementById("start-date");
    if (sd) sd.value = startDate;
    syncToCloud();
    renderPlanning();
  }
  _mobileUserNavigated = false;
  const idx = todayMobileDayIndex();
  mobileDayIndex = idx >= 0 ? idx : 0;
  renderMobileDay();
  notify(`📅 Positionné sur aujourd'hui (${formatDateShort(localISODate(new Date()))}).`);
}

function updateDates() {
  const val = document.getElementById("start-date")?.value;
  if (!val) return;
  startDate = val;
  safeStorage.setItem("g1_startDate", startDate);
  const idx = todayMobileDayIndex();
  mobileDayIndex = idx >= 0 ? idx : 0;
  _mobileUserNavigated = idx < 0;
  syncToCloud();
  renderPlanning();
  renderMobileDay();
}

function shiftWeek(delta) {
  startDate = addDaysISO(startDate, delta * 7);
  safeStorage.setItem("g1_startDate", startDate);
  const sd = document.getElementById("start-date");
  if (sd) sd.value = startDate;
  const idx = todayMobileDayIndex();
  if (idx >= 0) {
    mobileDayIndex = idx;
    _mobileUserNavigated = false;
  } else {
    mobileDayIndex = mobileDayIndex % 7;
    _mobileUserNavigated = true;
  }
  syncToCloud();
  renderPlanning();
  renderMobileDay();
  notify(delta > 0 ? "➡️ Semaine suivante." : "⬅️ Semaine précédente.");
}

function jumpToCurrentWeek() {
  const target = currentSaturdayISO();
  const wasSameWeek = target === startDate;
  startDate = target;
  safeStorage.setItem("g1_startDate", startDate);
  const sd = document.getElementById("start-date");
  if (sd) sd.value = startDate;
  _mobileUserNavigated = false;
  const idx = todayMobileDayIndex();
  mobileDayIndex = idx >= 0 ? idx : 0;
  if (!wasSameWeek) syncToCloud();
  renderPlanning();
  renderMobileDay();
  notify(wasSameWeek
    ? `📅 Aujourd'hui (${formatDateShort(localISODate(new Date()))}).`
    : `🏠 Semaine en cours (du ${formatDateShort(target)}).`);
}

function renderPlanning() {
  [0, 1].forEach(wIdx => {
    const wNum = wIdx + 1;
    const wk = weekKeyForIndex(wIdx);
    const labelEl = document.getElementById(`label-w${wNum}`);
    if (labelEl) labelEl.textContent = `Semaine ${wNum} — du ${formatDateShort(wk)}`;

    const header = document.getElementById(`header-w${wNum}`);
    if (!header) return;
    header.innerHTML = '<th class="p-3 text-left font-black text-stone-500 text-[11px] uppercase w-16">Repas</th>';
    DAYS.forEach((day, dIdx) => {
      const dateStr = formatDateShort(addDaysISO(wk, dIdx));
      header.innerHTML += `<th class="p-2 text-center border-l border-stone-200"><div class="font-extrabold text-xs md:text-sm">${day}</div><div class="date-display text-[10px] text-stone-400 font-bold">${dateStr}</div></th>`;
    });

    const grid = document.getElementById(`grid-w${wNum}`);
    if (!grid) return;
    grid.innerHTML = "";
    ["midi", "soir"].forEach(s => {
      const tr = document.createElement("tr");
      let html = `<td class="p-2 text-[10px] font-black uppercase text-stone-400 bg-stone-50 border-r border-stone-300 sticky left-0 z-10">${s}</td>`;
      for (let d = 0; d < 7; d++) {
        const sk = `${s}-${d}`;
        const entries = getEntries(wk, sk);
        const realEntries = entries.filter(e => e && !e.isEvent);
        const allCooked = realEntries.length > 0 && realEntries.every(e => !!e.cooked);
        const cellBg = entries.length
          ? (allCooked ? "slot-filled bg-emerald-50/70" : "slot-filled")
          : "slot-active";
        html += `<td id="cell-${wk}-${sk}" onclick="openSlotModal('${wk}', '${sk}')" ondragstart="handleDragStart(event, '${wk}', '${sk}')" ondragover="handleDragOver(event, '${wk}', '${sk}')" ondragleave="handleDragLeave(event, '${wk}', '${sk}')" ondrop="handleDrop(event, '${wk}', '${sk}')" draggable="${entries.length ? "true" : "false"}" class="p-1.5 border-r border-stone-200 h-32 ${cellBg} relative group transition-all align-top">${entries.length ? renderEntriesInCell(entries) : '<div class="h-full flex items-center justify-center text-orange-300 opacity-0 group-hover:opacity-100 text-xs font-bold">+</div>'}</td>`;
      }
      tr.innerHTML = html;
      grid.appendChild(tr);
    });

    const counts = {};
    ["midi", "soir"].forEach(s => {
      for (let d = 0; d < 7; d++) {
        getEntries(wk, `${s}-${d}`).forEach(e => {
          if (e && !e.isEvent && !EXCLUDED_MEAL_NAMES.includes((e.name || "").toLowerCase())) {
            counts[e.type || "Divers"] = (counts[e.type || "Divers"] || 0) + 1;
          }
        });
      }
    });
    const stEl = document.getElementById(`stats-w${wNum}`);
    if (stEl) stEl.innerHTML = Object.entries(counts).map(([k, v]) => `<span class="bg-stone-100 px-2 py-0.5 rounded-md mr-1">${escH(k)}: <strong>${v}</strong></span>`).join("");
  });
}

function renderEntriesInCell(entries) {
  const first = entries[0];
  const c = APP_COLORS[first.app] || "stone";
  const isRK = first.source === "RecipeKeeper";
  const srcSet = shoppingSourceSet();
  const anyCooked = entries.some(e => !!e.cooked);

  const lines = entries.map((e, idx) => {
    const showPortions = e.guests !== defaultGuests || entries.length > 1 || isEntryUnit(e);
    const doneIcon = e.cooked ? `<span class="mr-0.5" title="Plat réalisé">✅</span>` : "";
    const guestBadge = showPortions && !e.isEvent ? `<span class="ml-1 px-1 py-0.2 rounded bg-orange-100 text-orange-800 text-[9px] font-black">${entryPortionLabel(e)}</span>` : "";
    const cartBadge = (!e.isEvent && srcSet.has(entrySourceLabel(e))) ? `<span class="ml-0.5 text-[9px]" title="Dans la liste de courses">🛒</span>` : "";
    if (idx === 0) {
      return `<div class="meal-title font-extrabold ${e.cooked ? "text-emerald-900" : "text-stone-900"} text-xs leading-tight">${doneIcon}${escH(e.name)}${guestBadge}${cartBadge}</div>`;
    }
    return `<div class="text-[11px] font-bold ${e.cooked ? "text-emerald-800 border-emerald-400" : "text-stone-700 border-orange-400"} leading-tight pl-1.5 border-l-2 mt-0.5">+ ${doneIcon}${escH(e.name)}${guestBadge}${cartBadge}</div>`;
  }).join("");

  return `<div class="h-full flex flex-col justify-between overflow-hidden text-left pointer-events-none">
    <div class="space-y-0.5 overflow-hidden">${lines}</div>
    <div class="flex justify-between items-end mt-1 pt-0.5">
      <div class="flex items-center gap-1">
        <span class="app-tag text-[8px] px-1.5 py-0.5 bg-${c}-100 text-${c}-800 rounded uppercase font-black border border-${c}-200">${escH(first.app || "Classique")}</span>
        ${isRK ? `<span class="no-print text-[8px] px-1 py-0.5 bg-purple-100 text-purple-800 rounded font-black border border-purple-200">RK</span>` : ""}
        ${anyCooked ? `<span class="no-print text-[8px] px-1 py-0.5 bg-emerald-100 text-emerald-800 rounded font-black border border-emerald-200">FAIT</span>` : ""}
      </div>
      <span class="text-[9px] text-stone-400 font-bold no-print">${entries.length > 1 ? entries.length + " plats" : ""}</span>
    </div>
  </div>`;
}

function changeMobileDay(delta) {
  _mobileUserNavigated = true;
  mobileDayIndex = (mobileDayIndex + delta + 14) % 14;
  renderMobileDay();
}

function renderMobileDay() {
  if (!_mobileUserNavigated) {
    const todayIdx = todayMobileDayIndex();
    if (todayIdx >= 0) mobileDayIndex = todayIdx;
    else if (mobileDayIndex < 0 || mobileDayIndex >= 14) mobileDayIndex = 0;
  }
  const wIdx = Math.floor(mobileDayIndex / 7);
  const dIdx = mobileDayIndex % 7;
  const wk = weekKeyForIndex(wIdx);
  const currentIso = addDaysISO(wk, dIdx);
  const isToday = currentIso === localISODate(new Date());
  const dateStr = formatDateShort(currentIso);
  const wl = document.getElementById("mobile-week-label");
  const dl = document.getElementById("mobile-day-label");
  if (wl) {
    wl.innerHTML = isToday
      ? `Semaine ${wIdx + 1} (${formatDateShort(wk)}) <span class="ml-1 px-1.5 py-0.2 rounded-full bg-emerald-100 text-emerald-800 text-[9px] font-black">Aujourd'hui</span>`
      : `Semaine ${wIdx + 1} (${formatDateShort(wk)}) <button type="button" onclick="jumpMobileToToday()" class="ml-1 px-1.5 py-0.2 rounded-full bg-orange-100 text-orange-700 hover:bg-orange-200 text-[9px] font-black">↩ Aujourd'hui</button>`;
  }
  if (dl) dl.textContent = `${DAYS[dIdx]} ${dateStr}`;
  const container = document.getElementById("mobile-slots-container");
  if (!container) return;
  container.innerHTML = "";
  const srcSet = shoppingSourceSet();

  ["midi", "soir"].forEach(s => {
    const sk = `${s}-${dIdx}`;
    const entries = getEntries(wk, sk);
    const card = document.createElement("div");
    card.className = "bg-white p-4 rounded-2xl border border-stone-200 shadow-xs space-y-2.5";
    let content = `<div class="flex justify-between items-center">
      <span class="text-xs font-black uppercase tracking-wider text-stone-400">${s === "midi" ? "☀️ Midi" : "🌙 Soir"}</span>
      <button onclick="openSlotModal('${wk}', '${sk}')" class="px-3 py-1.5 bg-orange-500 text-white rounded-xl text-xs font-bold">+ Modifier / Ajouter</button>
    </div>`;

    if (entries.length) {
      content += `<div class="space-y-1.5">` + entries.map((e, idx) => {
        const mealDef = findMealDefForEntry(e);
        const photo = mealDef ? getMealPhoto(mealDef) : null;
        return `
          <div class="flex items-center justify-between gap-2 ${e.cooked ? "bg-emerald-50/70 border-emerald-200" : "bg-stone-50 border-stone-100"} p-2.5 rounded-xl border">
            <div class="flex items-center gap-2.5 min-w-0 flex-1">
              ${photo ? `<img src="${photo}" alt="" class="w-10 h-10 rounded-lg object-cover shrink-0 border border-stone-200">` : ""}
              <div class="min-w-0 flex-1">
                <div class="font-extrabold text-sm ${e.cooked ? "text-emerald-900" : "text-stone-900"} flex items-center gap-1.5 flex-wrap">
                  <span>${e.cooked ? "✅ " : ""}${idx > 0 ? "+ " : ""}${escH(e.name)}</span>
                  ${e.source === "RecipeKeeper" ? '<span class="text-[9px] px-1.5 py-0.5 bg-purple-100 text-purple-800 rounded font-black">RK</span>' : ""}
                  ${(!e.isEvent && srcSet.has(entrySourceLabel(e))) ? '<span class="text-[11px]" title="Dans les courses">🛒</span>' : ""}
                </div>
                <span class="text-[10px] font-black uppercase text-orange-600">${escH(e.app || "Classique")}</span>
              </div>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              ${mealDef ? `<button onclick="openRecipeModal('${mealDef.id}', ${e.guests || defaultGuests})" title="Voir la fiche recette" class="w-8 h-8 rounded-lg bg-white border border-stone-200 text-orange-600 text-xs font-bold">📖</button>` : ""}
              ${!e.isEvent ? `<span class="px-2 py-1 bg-orange-100 text-orange-800 rounded-lg text-xs font-black">${entryPortionLabel(e)}</span>` : ""}
            </div>
          </div>`;
      }).join("") + `</div>`;
    } else {
      content += `<div onclick="openSlotModal('${wk}', '${sk}')" class="p-4 border-2 border-dashed border-orange-200 rounded-xl text-center text-xs font-bold text-orange-500 bg-orange-50/40">Aucun repas — appuyer pour composer</div>`;
    }
    card.innerHTML = content;
    container.appendChild(card);
  });
}

// ==================== MODALE COMPOSITION DU REPAS (V1.1-B : + ACCOMPAGNEMENT & DLC URGENTE) ====================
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
  modalCourseFilter = "Tous";
  resetCookPanel();
  const [s, d] = slotKey.split("-");
  const dateStr = formatDateShort(addDaysISO(weekKey, parseInt(d, 10)));
  document.getElementById("modal-slot-title").textContent = `${DAYS[parseInt(d, 10)]} ${dateStr} (${s.toUpperCase()})`;
  document.getElementById("modal-add-guests").value = defaultGuests;
  document.getElementById("modal-search").value = "";
  const qc = document.getElementById("modal-quick-custom");
  if (qc) qc.value = "";
  renderModalCurrentEntries();
  updateGuestsChipLabel();
  renderModalCourseBar();
  updateAccompanimentQuickBtn();
  renderModalDlcUrgent();
  renderModalMeals();
  suggestMeals(weekKey, slotKey);
  document.getElementById("slot-modal").classList.remove("hidden");
}

function closeSlotModal() {
  document.getElementById("slot-modal")?.classList.add("hidden");
  resetCookPanel();
  activeModalRef = null;
}

function toggleModalAccompanimentMode() {
  if (modalCourseFilter === "Plat d'accompagnement") {
    modalCourseFilter = "Tous";
  } else {
    modalCourseFilter = "Plat d'accompagnement";
    const sInp = document.getElementById("modal-search");
    if (sInp) sInp.value = "";
  }
  renderModalCourseBar();
  updateAccompanimentQuickBtn();
  renderModalMeals();
}

function updateAccompanimentQuickBtn() {
  const btn = document.getElementById("btn-modal-accompaniment");
  if (!btn) return;
  const isActive = modalCourseFilter === "Plat d'accompagnement";
  if (isActive) {
    btn.className = "px-2.5 py-1.5 rounded-xl bg-sky-600 border border-sky-700 text-white text-[11px] font-black shadow-xs shrink-0 transition";
    btn.textContent = "🥗 Accompagnements ✕";
    return;
  }

  let needsSide = false;
  if (activeModalRef) {
    const entries = getEntries(activeModalRef.weekKey, activeModalRef.slotKey).filter(e => e && !e.isEvent);
    if (entries.length > 0) {
      const hasSide = entries.some(e => {
        const def = findMealDefForEntry(e);
        return def && def.course === "Plat d'accompagnement";
      });
      const hasProtein = entries.some(e => {
        const def = findMealDefForEntry(e);
        return (def && def.course === "Viande") || ["Viande", "Volaille", "Bœuf", "Poisson"].includes(e.type);
      });
      needsSide = hasProtein && !hasSide;
    }
  }

  if (needsSide) {
    btn.className = "px-2.5 py-1.5 rounded-xl bg-sky-100 border-2 border-sky-400 text-sky-900 text-[11px] font-black hover:bg-sky-200 shrink-0 transition";
    btn.textContent = "🥗 + Accompagnement";
  } else {
    btn.className = "px-2.5 py-1.5 rounded-xl bg-sky-50 border border-sky-200 text-sky-800 text-[11px] font-black hover:bg-sky-100 shrink-0 transition";
    btn.textContent = "🥗 + Accompagnement";
  }
}

// Bandeau automatique "DLC urgente" dans la modale planning
function renderModalDlcUrgent() {
  const box = document.getElementById("modal-dlc-urgent-box");
  if (!box) return;
  const urgentItems = getUrgentStockItems(4);
  if (!urgentItems.length) {
    box.classList.add("hidden");
    box.innerHTML = "";
    return;
  }

  const planned = collectPlannedVisibleNames();
  const candidates = meals
    .filter(m => !EXCLUDED_MEAL_NAMES.includes((m.name || "").toLowerCase()) && (m.ingredients || []).length > 0 && !planned.has(normalizeTitleKey(m.name)))
    .map(m => {
      const matchedUrgent = [];
      urgentItems.forEach(s => {
        if ((m.ingredients || []).some(ing => stockMatchesIngredientSoft(s, ing.name))) {
          if (!matchedUrgent.some(x => x.normKey === s.normKey)) matchedUrgent.push(s);
        }
      });
      return { m, matchedUrgent };
    })
    .filter(x => x.matchedUrgent.length > 0)
    .sort((a, b) => (b.matchedUrgent.length - a.matchedUrgent.length) || ((b.m.count || 0) - (a.m.count || 0)))
    .slice(0, 3);

  const urgentChips = urgentItems.slice(0, 5).map(s => {
    const d = daysUntil(s.exp);
    const lbl = d < 0 ? "périmé" : d === 0 ? "auj." : `J-${d}`;
    return `<span class="inline-block px-1.5 py-0.2 rounded bg-white border ${d < 0 ? "border-red-300 text-red-700" : "border-amber-300 text-amber-900"} font-bold">${escH(s.name)} (${lbl})</span>`;
  }).join(" ");

  box.classList.remove("hidden");
  box.innerHTML = `
    <div class="text-[10px] font-black uppercase text-amber-800 flex flex-wrap items-center gap-1">
      <span>⏳ À consommer vite :</span> ${urgentChips}${urgentItems.length > 5 ? ` <span class="text-amber-700">+${urgentItems.length - 5}</span>` : ""}
    </div>
    ${candidates.length ? `
      <div class="flex flex-wrap gap-1.5">
        ${candidates.map(x => `
          <div class="inline-flex items-center rounded-lg border border-amber-300 bg-white overflow-hidden">
            <button type="button" onclick="addMealToActiveSlot('${x.m.id}')" class="px-2 py-1 text-[11px] font-extrabold text-amber-950 hover:bg-amber-100">
              + ${escH(x.m.name)} <span class="text-[10px] font-semibold text-amber-700">(${escH(x.matchedUrgent.map(u => u.name).join(", "))})</span>
            </button>
            <button type="button" onclick="openRecipeModal('${x.m.id}')" title="Fiche recette" class="px-1.5 py-1 border-l border-amber-200 text-[11px] hover:bg-amber-50">📖</button>
          </div>`).join("")}
      </div>` : ""}`;
}

function toggleEntryCooked(idx) {
  if (!activeModalRef) return;
  const arr = getEntries(activeModalRef.weekKey, activeModalRef.slotKey);
  if (!arr[idx]) return;
  arr[idx].cooked = !arr[idx].cooked;
  saveWeeks(); renderPlanning(); renderMobileDay(); renderModalCurrentEntries();
  notify(arr[idx].cooked ? `✅ « ${arr[idx].name} » marqué comme réalisé.` : `↩️ « ${arr[idx].name} » remis à faire.`);
}

function renderModalCurrentEntries() {
  const container = document.getElementById("modal-current-entries");
  if (!container || !activeModalRef) return;
  const entries = getEntries(activeModalRef.weekKey, activeModalRef.slotKey);
  if (!entries.length) {
    container.innerHTML = '<p class="text-xs text-stone-400 italic">Case vide — choisissez un ou plusieurs plats ci-dessous.</p>';
    return;
  }
  const srcSet = shoppingSourceSet();
  container.innerHTML = entries.map((e, idx) => {
    const mealDef = findMealDefForEntry(e);
    const photo = mealDef ? getMealPhoto(mealDef) : null;
    return `
      <div class="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border ${e.isEvent ? "border-pink-200 bg-pink-50/50" : (e.cooked ? "border-emerald-300 bg-emerald-50/60" : "border-orange-300 bg-white shadow-2xs")}">
        <div class="flex items-center gap-2 min-w-0 flex-1">
          ${photo ? `<img src="${photo}" alt="" class="w-10 h-10 rounded-lg object-cover shrink-0 border border-stone-200">` : ""}
          <div class="min-w-0 flex-1">
            <div class="text-sm font-extrabold ${e.cooked ? "text-emerald-900" : "text-stone-900"} flex items-center gap-1 flex-wrap">
              <span>${e.cooked ? "✅ " : ""}${idx > 0 ? "+ " : ""}${escH(e.name)}</span>
              ${e.source === "RecipeKeeper" ? '<span class="text-[9px] px-1 bg-purple-100 text-purple-800 rounded font-black">RK</span>' : ""}
              ${(!e.isEvent && srcSet.has(entrySourceLabel(e))) ? '<span class="text-[11px]" title="Dans les courses">🛒</span>' : ""}
            </div>
            <span class="text-[10px] font-black uppercase text-stone-400">${escH(e.app || "Classique")}</span>
          </div>
        </div>
        ${!e.isEvent ? `
          <div class="flex items-center gap-1 bg-stone-100 rounded-lg p-1 shrink-0">
            <button onclick="changeEntryGuests(${idx}, -1)" class="w-7 h-7 rounded bg-white text-sm font-black shadow-2xs">-</button>
            <input type="number" min="1" max="50" value="${e.guests || defaultGuests}" onchange="setEntryGuestsExact(${idx}, this.value)" class="w-9 bg-transparent text-xs font-extrabold text-orange-700 text-center outline-none">
            <span class="text-[11px] font-bold text-orange-700 pr-0.5">${isEntryUnit(e) ? "🥧" : "p"}</span>
            <button onclick="changeEntryGuests(${idx}, 1)" class="w-7 h-7 rounded bg-white text-sm font-black shadow-2xs">+</button>
          </div>
          <button onclick="toggleEntryCooked(${idx})" title="${e.cooked ? "Retirer le statut Fait" : "Marquer comme fait ✅"}" class="px-1.5 py-1 rounded-lg border text-xs font-bold shrink-0 ${e.cooked ? "bg-emerald-600 text-white border-emerald-600" : "bg-white text-stone-400 border-stone-200 hover:border-emerald-400 hover:text-emerald-600"}">✅</button>` : ""}
        ${mealDef ? `<button onclick="openRecipeFromPlanning(${idx})" title="Ouvrir la fiche recette" class="text-orange-600 hover:bg-orange-50 p-1.5 rounded-lg text-sm shrink-0">📖</button>` : ""}
        ${mealDef ? `<button onclick="editMealFromPlanning(${idx})" title="Modifier le plat" class="text-stone-400 hover:bg-orange-50 hover:text-orange-600 p-1.5 rounded-lg text-xs shrink-0"><i class="fas fa-pen"></i></button>` : ""}
        <button onclick="removeEntryFromSlot(${idx})" title="Retirer ce plat" class="text-red-500 hover:bg-red-50 p-1.5 rounded-lg text-sm shrink-0"><i class="fas fa-trash-alt"></i></button>
      </div>`;
  }).join("");
}

function openRecipeFromPlanning(idx) {
  if (!activeModalRef) return;
  const e = getEntries(activeModalRef.weekKey, activeModalRef.slotKey)[idx];
  const mealDef = findMealDefForEntry(e);
  if (!mealDef) { notify("Ajout libre : pas de fiche recette."); return; }
  openRecipeModal(mealDef.id, e.guests || defaultGuests);
}

function editMealFromPlanning(idx) {
  if (!activeModalRef) return;
  const e = getEntries(activeModalRef.weekKey, activeModalRef.slotKey)[idx];
  const mealDef = findMealDefForEntry(e);
  if (!mealDef) { notify("Ajout libre : rien à éditer."); return; }
  closeSlotModal();
  startEdit(mealDef.id);
}

function changeEntryGuests(idx, delta) {
  if (!activeModalRef) return;
  const arr = getEntries(activeModalRef.weekKey, activeModalRef.slotKey);
  if (!arr[idx]) return;
  arr[idx].guests = Math.max(1, Math.min(50, (arr[idx].guests || defaultGuests) + delta));
  saveWeeks(); renderPlanning(); renderMobileDay(); renderModalCurrentEntries(); updateGuestsChipLabel();
}

function setEntryGuestsExact(idx, val) {
  if (!activeModalRef) return;
  const arr = getEntries(activeModalRef.weekKey, activeModalRef.slotKey);
  if (!arr[idx]) return;
  arr[idx].guests = Math.max(1, Math.min(50, parseInt(val, 10) || defaultGuests));
  saveWeeks(); renderPlanning(); renderMobileDay(); renderModalCurrentEntries(); updateGuestsChipLabel();
}

function updateGuestsChipLabel() {
  const el = document.getElementById("modal-guests-label");
  if (!el || !activeModalRef) return;
  const entries = getEntries(activeModalRef.weekKey, activeModalRef.slotKey).filter(e => e && !e.isEvent);
  const allUnit = entries.length > 0 && entries.every(isEntryUnit);
  const n = entries.length ? (entries[0].guests || defaultGuests) : defaultGuests;
  el.textContent = allUnit ? `×${n} 🥧` : `${n}p`;
  const word = document.getElementById("modal-guests-word");
  if (word) word.textContent = allUnit ? "Unités :" : "Convives :";
  const addUnit = document.getElementById("modal-add-unit-label");
  if (addUnit) addUnit.textContent = allUnit ? "🥧" : "p";
  document.querySelectorAll("#modal-guests-extra button[data-guests]").forEach(b => {
    const nn = b.getAttribute("data-guests");
    b.textContent = allUnit ? `×${nn}` : `${nn}p`;
  });
}

function setAllEntriesGuests(num) {
  const n = Math.max(1, Math.min(50, parseInt(num, 10) || defaultGuests));
  const inp = document.getElementById("modal-all-guests-input");
  if (inp) inp.value = n;
  const addInp = document.getElementById("modal-add-guests");
  if (addInp) addInp.value = n;
  if (!activeModalRef) return;
  const entries = getEntries(activeModalRef.weekKey, activeModalRef.slotKey);
  entries.forEach(e => { if (!e.isEvent) e.guests = n; });
  saveWeeks(); renderPlanning(); renderMobileDay(); renderModalCurrentEntries(); updateGuestsChipLabel();
}

function applyCustomAllGuests() {
  setAllEntriesGuests(document.getElementById("modal-all-guests-input")?.value);
}

function removeEntryFromSlot(idx) {
  if (!activeModalRef) return;
  const arr = [...getEntries(activeModalRef.weekKey, activeModalRef.slotKey)];
  if (!arr[idx]) return;
  const [removed] = arr.splice(idx, 1);
  setEntries(activeModalRef.weekKey, activeModalRef.slotKey, arr);
  resetCookPanel();
  saveWeeks(); renderPlanning(); renderMobileDay(); renderModalCurrentEntries(); updateGuestsChipLabel(); updateAccompanimentQuickBtn(); renderModalDlcUrgent();
  if (typeof proposeDishRemoval === "function") proposeDishRemoval([removed]);
}

function clearSlotEntries() {
  if (!activeModalRef) return;
  const removed = [...getEntries(activeModalRef.weekKey, activeModalRef.slotKey)];
  scheduleUndo = JSON.stringify(weeksData);
  setEntries(activeModalRef.weekKey, activeModalRef.slotKey, []);
  resetCookPanel();
  saveWeeks(); renderPlanning(); renderMobileDay(); renderModalCurrentEntries(); updateGuestsChipLabel(); updateAccompanimentQuickBtn(); renderModalDlcUrgent();
  notify("🗑 Case vidée.");
  if (typeof proposeDishRemoval === "function") proposeDishRemoval(removed);
}

function setModalSort(s) {
  modalSort = s;
  const bA = document.getElementById("msort-alpha");
  const bP = document.getElementById("msort-popular");
  if (bA) bA.className = s === "alpha" ? "px-2 py-1 rounded-lg text-[10px] font-bold border border-stone-800 bg-stone-800 text-white" : "px-2 py-1 rounded-lg text-[10px] font-bold border border-stone-200 bg-white text-stone-700";
  if (bP) bP.className = s === "popular" ? "px-2 py-1 rounded-lg text-[10px] font-bold border border-stone-800 bg-stone-800 text-white" : "px-2 py-1 rounded-lg text-[10px] font-bold border border-stone-200 bg-white text-stone-700";
  renderModalMeals();
}

function setModalSourceFilter(src) {
  modalSourceFilter = src;
  ["Tous", "RecipeKeeper", "Perso"].forEach(s => {
    const btn = document.getElementById(`msrc-${s}`);
    if (btn) btn.className = s === src ? "px-2 py-0.5 rounded bg-purple-600 text-white font-bold" : "px-2 py-0.5 rounded bg-stone-100 text-stone-700 font-bold";
  });
  renderModalMeals();
}

function setModalCourseFilter(c) {
  modalCourseFilter = c;
  renderModalCourseBar();
  updateAccompanimentQuickBtn();
  renderModalMeals();
}

function renderModalCourseBar() {
  const bar = document.getElementById("modal-course-bar");
  if (!bar) return;
  const present = MEAL_COURSES.filter(c => meals.some(m => (m.course || "Plat principal") === c));
  if (present.length <= 1) { bar.innerHTML = ""; return; }
  bar.innerHTML = `<span class="text-[9px] font-black uppercase text-sky-700 self-center mr-0.5">Type :</span>` +
    `<button type="button" onclick="setModalCourseFilter('Tous')" class="px-2 py-0.5 rounded-full text-[10px] font-bold border ${modalCourseFilter === "Tous" ? "border-sky-600 bg-sky-600 text-white" : "border-stone-200 bg-white text-stone-700"}">Tous</button>` +
    present.map(c => `<button type="button" onclick="setModalCourseFilter('${escA(c)}')" class="px-2 py-0.5 rounded-full text-[10px] font-bold border ${modalCourseFilter === c ? "border-sky-600 bg-sky-600 text-white" : "border-stone-200 bg-white text-stone-700"}">${escH(c)}</button>`).join("");
}

function setModalTypeFilter(t) {
  modalTypeFilter = t;
  document.querySelectorAll(".mtype-btn").forEach(btn => {
    const active = btn.textContent === t;
    btn.className = active
      ? "mtype-btn px-2 py-0.5 rounded-full text-[10px] font-bold border border-stone-600 bg-stone-600 text-white"
      : "mtype-btn px-2 py-0.5 rounded-full text-[10px] font-bold border border-stone-200 bg-white text-stone-700";
  });
  renderModalMeals();
}

function setModalAppFilter(a) {
  modalAppFilter = a;
  document.querySelectorAll(".mapp-btn").forEach(btn => {
    const active = btn.textContent === a;
    btn.className = active
      ? "mapp-btn px-2 py-0.5 rounded-md text-[10px] font-bold border border-orange-500 bg-orange-500 text-white"
      : "mapp-btn px-2 py-0.5 rounded-md text-[10px] font-bold border border-stone-200 bg-white text-stone-700";
  });
  renderModalMeals();
}

function renderModalMeals() {
  const q = (document.getElementById("modal-search")?.value || "").trim();
  const list = document.getElementById("modal-meal-list");
  if (!list) return;

  const filtered = meals.filter(m => {
    if (modalSourceFilter !== "Tous" && (m.source || "Perso") !== modalSourceFilter) return false;
    if (modalCourseFilter !== "Tous" && (m.course || "Plat principal") !== modalCourseFilter) return false;
    if (modalTypeFilter !== "Tous" && m.type !== modalTypeFilter) return false;
    if (modalAppFilter !== "Tous" && m.app !== modalAppFilter) return false;
    if (!q) return true;
    return matchesSearchQuery(q, m.name, ...(m.ingredients || []).map(i => i.name));
  }).sort((a, b) => {
    if (q) {
      const aTitle = matchesSearchQuery(q, a.name) ? 1 : 0;
      const bTitle = matchesSearchQuery(q, b.name) ? 1 : 0;
      if (aTitle !== bTitle) return bTitle - aTitle;
    }
    return modalSort === "alpha"
      ? (a.name || "").localeCompare(b.name || "", "fr")
      : (b.count || 0) - (a.count || 0);
  });

  const counterEl = document.getElementById("modal-meal-counter");
  if (counterEl) counterEl.textContent = `${filtered.length} plat(s) sur ${meals.length}`;

  list.innerHTML = filtered.map(m => {
    const c = APP_COLORS[m.app] || "stone";
    const photo = getMealPhoto(m);
    return `
      <div class="w-full p-2 rounded-xl border border-stone-200 hover:border-orange-400 hover:bg-orange-50 flex items-center gap-2.5 transition">
        <button type="button" onclick="addMealToActiveSlot('${m.id}')" class="flex items-center gap-2.5 flex-1 min-w-0 text-left">
          ${photo ? `<img src="${photo}" alt="" class="w-11 h-11 rounded-lg object-cover shrink-0 border border-stone-200">` : ""}
          <div class="min-w-0 flex-1">
            <div class="font-bold text-xs text-stone-900 flex items-center gap-1.5">
              <span class="truncate">${escH(m.name)}</span>
              ${m.source === "RecipeKeeper" ? '<span class="text-[9px] px-1.5 py-0.2 bg-purple-100 text-purple-800 rounded font-black shrink-0">RK</span>' : ""}
            </div>
            <div class="text-[10px] text-stone-400 flex items-center gap-1.5 mt-0.5 flex-wrap">
              <span class="px-1.5 py-0.2 bg-${c}-100 text-${c}-700 rounded uppercase font-black text-[9px]">${escH(m.app || "Classique")}</span>
              <span>${escH(m.type || "Divers")}</span>
              <span>•</span>
              <span>${(m.ingredients || []).length ? (m.ingredients || []).length + " ingr." : '<span class="text-amber-600 font-bold">0 ingr.</span>'}</span>
              <span class="text-orange-600 font-bold">★ ${m.count || 0}</span>
            </div>
          </div>
        </button>
        <button type="button" onclick="openRecipeModal('${m.id}')" title="Voir la fiche recette" class="px-2 py-1.5 rounded-lg bg-white border border-stone-200 text-xs hover:bg-orange-100 shrink-0">📖</button>
        <button type="button" onclick="addMealToActiveSlot('${m.id}')" class="text-xs font-extrabold text-orange-600 shrink-0 pr-1">+ Ajouter</button>
      </div>`;
  }).join("");
}

function addMealToActiveSlot(mealId) {
  if (!activeModalRef) return;
  const meal = meals.find(m => String(m.id) === String(mealId));
  if (!meal) return;
  const guests = isUnitMeal(meal) ? 1 : Math.max(1, parseInt(document.getElementById("modal-add-guests")?.value, 10) || defaultGuests);
  meal.count = (meal.count || 0) + 1;
  meal.lastMade = Date.now();
  const arr = [...getEntries(activeModalRef.weekKey, activeModalRef.slotKey)];
  arr.push({
    id: meal.id, name: meal.name, type: meal.type || "Divers",
    app: meal.app || "Classique", source: meal.source || "Perso",
    guests, cooked: false, uid: Date.now() + "-" + Math.random().toString(36).slice(2)
  });
  setEntries(activeModalRef.weekKey, activeModalRef.slotKey, arr);
  saveMeals(); saveWeeks(); renderPlanning(); renderMobileDay(); renderModalCurrentEntries(); updateGuestsChipLabel(); updateAccompanimentQuickBtn(); renderModalDlcUrgent();
}

function addCustomEntryToSlot() {
  if (!activeModalRef) return;
  const inp = document.getElementById("modal-quick-custom");
  const name = (inp?.value || "").trim();
  if (!name) return;
  const guests = Math.max(1, parseInt(document.getElementById("modal-add-guests")?.value, 10) || defaultGuests);
  const arr = [...getEntries(activeModalRef.weekKey, activeModalRef.slotKey)];
  arr.push({
    id: Date.now(), name, type: "Divers", app: "Classique", source: "Perso",
    guests, cooked: false, uid: Date.now() + "-" + Math.random().toString(36).slice(2)
  });
  setEntries(activeModalRef.weekKey, activeModalRef.slotKey, arr);
  inp.value = "";
  saveWeeks(); renderPlanning(); renderMobileDay(); renderModalCurrentEntries(); updateGuestsChipLabel(); updateAccompanimentQuickBtn();
}

function markSlotEvent(evKey) {
  if (!activeModalRef) return;
  const ev = SLOT_EVENTS.find(e => e.key === evKey);
  if (!ev) return;
  const arr = [...getEntries(activeModalRef.weekKey, activeModalRef.slotKey)];
  arr.push({
    id: Date.now(), name: ev.label, type: "Événement", app: "Classique", source: "Perso",
    isEvent: true, guests: defaultGuests, uid: Date.now() + "-" + Math.random().toString(36).slice(2)
  });
  setEntries(activeModalRef.weekKey, activeModalRef.slotKey, arr);
  saveWeeks(); renderPlanning(); renderMobileDay(); renderModalCurrentEntries(); updateAccompanimentQuickBtn();
}

function isOutOfSeason(meal) {
  if (!meal || !Array.isArray(meal.ingredients)) return false;
  const mo = new Date().getMonth();
  const fresh = meal.ingredients.filter(i => !/concass|coulis|bo[îi]te|conserve|surgel|en pot|pesto|purée/i.test(i.name || ""));
  return SEASONAL_HINTS.some(h => h.m.includes(mo) && fresh.some(i => h.re.test(i.name || "")));
}

function collectPlannedVisibleNames() {
  const planned = new Set();
  [0, 1].forEach(wIdx => {
    const wk = weekKeyForIndex(wIdx);
    Object.values(weeksData[wk] || {}).flat().forEach(e => {
      if (e && e.name) planned.add(normalizeTitleKey(e.name));
    });
  });
  return planned;
}

function suggestMeals(weekKey, slotKey) {
  const box = document.getElementById("modal-suggest-box");
  if (!box) return;
  const [s, dStr] = slotKey.split("-");
  const d = parseInt(dStr, 10);
  const prevType = getEntries(weekKey, `${s}-${(d + 6) % 7}`)[0]?.type;
  const planned = collectPlannedVisibleNames();

  const scored = meals
    .filter(m => !EXCLUDED_MEAL_NAMES.includes((m.name || "").toLowerCase()) && (m.ingredients || []).length > 0 && !planned.has(normalizeTitleKey(m.name)) && !isOutOfSeason(m) && m.type !== prevType)
    .map(m => {
      let score = 1 + (m.count || 0);
      if (m.lastMade && (Date.now() - m.lastMade) / 86400000 < (randomRules.cooldownDays || 14)) score *= 0.2;
      return { m, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(x => x.m);

  if (!scored.length) { box.innerHTML = ""; return; }
  box.innerHTML = `
    <div class="mb-2">
      <div class="text-[10px] font-black uppercase text-emerald-700 mb-1">💡 Suggestions pour ce repas :</div>
      <div class="flex flex-wrap gap-1.5">
        ${scored.map(m => `<button type="button" onclick="addMealToActiveSlot('${m.id}')" class="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-emerald-50 border border-emerald-300 text-emerald-900 hover:bg-emerald-100">+ ${escH(m.name)} <span class="text-emerald-500">★${m.count || 0}</span></button>`).join("")}
      </div>
    </div>`;
}

// ==================== DRAG & DROP / ACTIONS PLANNING ====================
function handleDragStart(e, wk, sk) { draggedSlotRef = { wk, sk }; e.dataTransfer.effectAllowed = "move"; }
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
  if (weeksData[wk1] && Object.keys(weeksData[wk1]).length) {
    const cloned = JSON.parse(JSON.stringify(weeksData[wk1]));
    Object.values(cloned).flat().forEach(e => { if (e) e.cooked = false; });
    weeksData[wk2] = cloned;
  } else {
    delete weeksData[wk2];
  }
  saveWeeks(); renderPlanning(); renderMobileDay();
  notify("📋 Semaine 1 copiée vers Semaine 2.");
}

function clearVisibleWeeks() {
  if (!confirm("Vider uniquement les 2 semaines affichées ?")) return;
  const wk1 = weekKeyForIndex(0), wk2 = weekKeyForIndex(1);
  const removed = [...Object.values(weeksData[wk1] || {}).flat(), ...Object.values(weeksData[wk2] || {}).flat()];
  scheduleUndo = JSON.stringify(weeksData);
  delete weeksData[wk1];
  delete weeksData[wk2];
  saveWeeks(); renderPlanning(); renderMobileDay();
  notify("🗑 Les 2 semaines affichées ont été vidées.");
  if (typeof proposeDishRemoval === "function") proposeDishRemoval(removed);
}

function undoSchedule() {
  if (!scheduleUndo) { notify("Rien à annuler."); return; }
  weeksData = JSON.parse(scheduleUndo);
  scheduleUndo = null;
  saveWeeks(); renderPlanning(); renderMobileDay();
  notify("↩️ Dernière action annulée.");
}

// ==================== V1.1-B : RÈGLES CONFIGURABLES DU TIRAGE ALÉATOIRE ====================
function toggleRandomRulesPanel() {
  const el = document.getElementById("random-rules-panel");
  if (!el) return;
  el.classList.toggle("hidden");
  if (!el.classList.contains("hidden")) renderRandomRulesPanel();
}

function updateRandomRule(key, value) {
  if (key === "fishPerWeek" || key === "maxBeefPerWeek" || key === "cooldownDays") {
    randomRules[key] = parseInt(value, 10) || 0;
  } else {
    randomRules[key] = !!value;
  }
  saveRandomRules();
}

function renderRandomRulesPanel() {
  const el = document.getElementById("random-rules-panel");
  if (!el) return;
  const r = Object.assign({}, DEFAULT_RANDOM_RULES, randomRules || {});
  el.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-orange-200 pb-2">
      <div>
        <span class="text-xs font-black uppercase text-orange-800">⚙️ Règles du tirage aléatoire</span>
        <p class="text-[11px] text-stone-500">Appliquées automatiquement au bouton 🎲 Aléatoire (synchronisées sur toute la famille).</p>
      </div>
      <div class="flex items-center gap-2">
        <button type="button" onclick="fillRandomly()" class="bg-orange-500 text-white px-3 py-1.5 rounded-xl text-xs font-bold hover:bg-orange-600"><i class="fas fa-dice mr-1"></i> Tirer maintenant</button>
        <button type="button" onclick="toggleRandomRulesPanel()" class="text-xs font-bold text-stone-500 hover:text-stone-800 px-2">Fermer</button>
      </div>
    </div>
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
      <label class="flex items-center gap-2 bg-white border border-orange-200 rounded-xl px-3 py-2 cursor-pointer">
        <input type="checkbox" ${r.fridayPasta ? "checked" : ""} onchange="updateRandomRule('fridayPasta', this.checked)" class="accent-orange-600 w-4 h-4 shrink-0">
        <span class="font-bold text-stone-800">🍝 Vendredi soir = Pâtes</span>
      </label>
      <label class="flex items-center gap-2 bg-white border border-orange-200 rounded-xl px-3 py-2 cursor-pointer">
        <input type="checkbox" ${r.quickWeeknights ? "checked" : ""} onchange="updateRandomRule('quickWeeknights', this.checked)" class="accent-orange-600 w-4 h-4 shrink-0">
        <span class="font-bold text-stone-800">⚡ Plats rapides en semaine (Lun–Ven soir)</span>
      </label>
      <label class="flex items-center gap-2 bg-white border border-orange-200 rounded-xl px-3 py-2 cursor-pointer">
        <input type="checkbox" ${r.prioritizeStock ? "checked" : ""} onchange="updateRandomRule('prioritizeStock', this.checked)" class="accent-orange-600 w-4 h-4 shrink-0">
        <span class="font-bold text-stone-800">🧊 Prioriser stock &amp; DLC urgentes</span>
      </label>
      <div class="flex items-center justify-between gap-2 bg-white border border-orange-200 rounded-xl px-3 py-2">
        <span class="font-bold text-stone-700">🐟 Poissons / semaine</span>
        <select onchange="updateRandomRule('fishPerWeek', this.value)" class="px-2 py-1 border border-stone-200 rounded-lg text-xs font-extrabold bg-stone-50">
          ${[0, 1, 2, 3].map(n => `<option value="${n}" ${r.fishPerWeek === n ? "selected" : ""}>${n === 0 ? "Libre" : n + " min."}</option>`).join("")}
        </select>
      </div>
      <div class="flex items-center justify-between gap-2 bg-white border border-orange-200 rounded-xl px-3 py-2">
        <span class="font-bold text-stone-700">🥩 Max bœuf / semaine</span>
        <select onchange="updateRandomRule('maxBeefPerWeek', this.value)" class="px-2 py-1 border border-stone-200 rounded-lg text-xs font-extrabold bg-stone-50">
          <option value="0" ${r.maxBeefPerWeek === 0 ? "selected" : ""}>Illimité</option>
          ${[1, 2, 3].map(n => `<option value="${n}" ${r.maxBeefPerWeek === n ? "selected" : ""}>Max ${n}</option>`).join("")}
        </select>
      </div>
      <div class="flex items-center justify-between gap-2 bg-white border border-orange-200 rounded-xl px-3 py-2">
        <span class="font-bold text-stone-700">📅 Éviter répétition</span>
        <select onchange="updateRandomRule('cooldownDays', this.value)" class="px-2 py-1 border border-stone-200 rounded-lg text-xs font-extrabold bg-stone-50">
          ${[7, 14, 21, 30].map(n => `<option value="${n}" ${r.cooldownDays === n ? "selected" : ""}>${n} jours</option>`).join("")}
        </select>
      </div>
    </div>`;
}

function parseDurationTextMinutes(txt) {
  if (!txt) return 0;
  const s = String(txt).toLowerCase();
  let total = 0;
  const hM = s.match(/(\d+)\s*(?:h|heures?)/);
  if (hM) total += parseInt(hM[1], 10) * 60;
  const mM = s.match(/(\d+)\s*(?:min|mn)/);
  if (mM) total += parseInt(mM[1], 10);
  return total;
}

function isLongMeal(meal) {
  if (!meal) return false;
  const key = safeDocId(meal.detailKey || meal.rkId || normalizeTitleKey(meal.name));
  const detail = recipeDetails[key];
  if (detail) {
    const mins = parseDurationTextMinutes(detail.prepTime) + parseDurationTextMinutes(detail.cookTime);
    if (mins > 50) return true;
  }
  return /bourguignon|carbonnade|goulasch|lasagne|gratin dauphinois|r[ôo]ti de|filet mignon farci|escab[èe]che|pot-au-feu|blanquette|tresse|brioche/i.test(meal.name || "");
}

function isPastaMeal(meal) {
  if (!meal) return false;
  return meal.type === "Pâtes" || /p[âa]tes?|spaghetti|gnocchi|ravioli|tortellini|cornette|farfalle|coquillette|penne|mac &|mac and/i.test(meal.name || "");
}

function pickWeightedMeal(pool, rules = null) {
  const r = Object.assign({}, DEFAULT_RANDOM_RULES, rules || randomRules || {});
  const urgentItems = r.prioritizeStock ? getUrgentStockItems(4) : [];

  const weights = pool.map(m => {
    let w = 1 + (m.count || 0);
    if (m.lastMade && (Date.now() - m.lastMade) / 86400000 < (r.cooldownDays || 14)) w *= 0.2;
    if (r.prioritizeStock && Array.isArray(m.ingredients) && m.ingredients.length > 0 && stock.length > 0) {
      let inStockCount = 0;
      let hasUrgent = false;
      m.ingredients.forEach(ing => {
        if (stock.some(s => stockMatchesIngredientSoft(s, ing.name))) inStockCount++;
        if (urgentItems.length && urgentItems.some(u => stockMatchesIngredientSoft(u, ing.name))) hasUrgent = true;
      });
      if (inStockCount > 0) w *= (1 + 2 * (inStockCount / m.ingredients.length));
      if (hasUrgent) w *= 4;
    }
    return Math.max(0.05, w);
  });

  let total = weights.reduce((a, b) => a + b, 0);
  let roll = Math.random() * total;
  for (let i = 0; i < pool.length; i++) {
    roll -= weights[i];
    if (roll <= 0) return pool[i];
  }
  return pool[0];
}

function fillRandomly() {
  const r = Object.assign({}, DEFAULT_RANDOM_RULES, randomRules || {});
  const planned = collectPlannedVisibleNames();
  const validMeals = meals.filter(m => {
    const nm = (m.name || "").toLowerCase();
    if (EXCLUDED_MEAL_NAMES.includes(nm) || !(m.ingredients || []).length) return false;
    if (m.course && !["Plat principal", "Viande", "Autre"].includes(m.course)) return false;
    return !isOutOfSeason(m);
  });
  if (!validMeals.length) { notify("Aucun plat principal avec ingrédients disponible."); return; }

  scheduleUndo = JSON.stringify(weeksData);
  let filledCount = 0;

  const placeMeal = (wk, sk, pick) => {
    setEntries(wk, sk, [{
      id: pick.id, name: pick.name, type: pick.type || "Divers",
      app: pick.app || "Classique", source: pick.source || "Perso",
      guests: isUnitMeal(pick) ? 1 : defaultGuests, cooked: false,
      uid: Date.now() + "-" + Math.random().toString(36).slice(2)
    }]);
    pick.lastMade = Date.now();
    planned.add(normalizeTitleKey(pick.name));
    filledCount++;
  };

  [0, 1].forEach(wIdx => {
    const wk = weekKeyForIndex(wIdx);
    let fishCount = 0;
    let beefCount = 0;
    const emptySlots = [];

    ["midi", "soir"].forEach(s => {
      for (let d = 0; d < 7; d++) {
        const sk = `${s}-${d}`;
        const cur = getEntries(wk, sk);
        if (cur.length) {
          cur.forEach(e => {
            if (e.type === "Poisson") fishCount++;
            if (e.type === "Bœuf") beefCount++;
          });
        } else {
          emptySlots.push({ s, d, sk });
        }
      }
    });

    if (!emptySlots.length) return;

    // 1. Règle Vendredi soir = Pâtes (d = 6, s = "soir")
    if (r.fridayPasta) {
      const friIdx = emptySlots.findIndex(x => x.s === "soir" && x.d === 6);
      if (friIdx >= 0) {
        const pastaPool = validMeals.filter(m => isPastaMeal(m) && !planned.has(normalizeTitleKey(m.name)) && (!r.quickWeeknights || !isLongMeal(m)));
        const fallbackPasta = pastaPool.length ? pastaPool : validMeals.filter(isPastaMeal);
        if (fallbackPasta.length) {
          placeMeal(wk, "soir-6", pickWeightedMeal(fallbackPasta, r));
          emptySlots.splice(friIdx, 1);
        }
      }
    }

    // 2. Règle Quota Poissons par semaine
    let fishNeeded = Math.max(0, (r.fishPerWeek || 0) - fishCount);
    while (fishNeeded > 0 && emptySlots.length > 0) {
      const slotIdx = Math.floor(Math.random() * emptySlots.length);
      const slot = emptySlots[slotIdx];
      const isWeeknight = slot.s === "soir" && slot.d >= 2;
      const fishPool = validMeals.filter(m =>
        m.type === "Poisson" &&
        !planned.has(normalizeTitleKey(m.name)) &&
        (!r.quickWeeknights || !isWeeknight || !isLongMeal(m))
      );
      const fallbackFish = fishPool.length ? fishPool : validMeals.filter(m => m.type === "Poisson");
      if (!fallbackFish.length) break;
      placeMeal(wk, slot.sk, pickWeightedMeal(fallbackFish, r));
      emptySlots.splice(slotIdx, 1);
      fishCount++;
      fishNeeded--;
    }

    // 3. Remplissage du reste des cases vides
    const typesLast = { midi: null, soir: null };
    ["midi", "soir"].forEach(s => {
      for (let d = 0; d < 7; d++) {
        const sk = `${s}-${d}`;
        const cur = getEntries(wk, sk);
        if (cur.length) { typesLast[s] = cur[0].type; continue; }

        const isWeeknight = s === "soir" && d >= 2;
        const beefBlocked = r.maxBeefPerWeek > 0 && beefCount >= r.maxBeefPerWeek;

        let pool = validMeals.filter(m =>
          !planned.has(normalizeTitleKey(m.name)) &&
          m.type !== typesLast[s] &&
          (!beefBlocked || m.type !== "Bœuf") &&
          (!r.quickWeeknights || !isWeeknight || !isLongMeal(m))
        );
        if (!pool.length) {
          pool = validMeals.filter(m =>
            !planned.has(normalizeTitleKey(m.name)) &&
            (!beefBlocked || m.type !== "Bœuf")
          );
        }
        if (!pool.length) pool = validMeals.filter(m => !planned.has(normalizeTitleKey(m.name)));
        if (!pool.length) pool = validMeals;

        const pick = pickWeightedMeal(pool, r);
        placeMeal(wk, sk, pick);
        if (pick.type === "Bœuf") beefCount++;
        if (pick.type === "Poisson") fishCount++;
        typesLast[s] = pick.type;
      }
    });
  });

  saveMeals(); saveWeeks(); renderPlanning(); renderMobileDay();
  notify(filledCount ? `🎲 ${filledCount} case(s) remplie(s) selon vos règles.` : "ℹ️ Toutes les cases des 2 semaines sont déjà remplies.");
}

function rerollSlot() {
  if (!activeModalRef) return;
  const { weekKey, slotKey } = activeModalRef;
  const [s, dStr] = slotKey.split("-");
  const d = parseInt(dStr, 10);
  const r = Object.assign({}, DEFAULT_RANDOM_RULES, randomRules || {});
  const prevType = getEntries(weekKey, `${s}-${(d + 6) % 7}`)[0]?.type;
  const planned = collectPlannedVisibleNames();
  const isWeeknight = s === "soir" && d >= 2;

  let pool = meals.filter(m =>
    !EXCLUDED_MEAL_NAMES.includes((m.name || "").toLowerCase()) &&
    (m.ingredients || []).length > 0 &&
    !isOutOfSeason(m) &&
    m.type !== prevType &&
    !planned.has(normalizeTitleKey(m.name)) &&
    (!r.quickWeeknights || !isWeeknight || !isLongMeal(m))
  );
  if (!pool.length) {
    pool = meals.filter(m => !EXCLUDED_MEAL_NAMES.includes((m.name || "").toLowerCase()) && (m.ingredients || []).length > 0 && !isOutOfSeason(m) && !planned.has(normalizeTitleKey(m.name)));
  }
  if (!pool.length) { notify("Aucun autre plat disponible."); return; }

  const pick = pickWeightedMeal(pool, r);
  const oldEntries = [...getEntries(weekKey, slotKey)];
  scheduleUndo = JSON.stringify(weeksData);
  setEntries(weekKey, slotKey, [{
    id: pick.id, name: pick.name, type: pick.type || "Divers",
    app: pick.app || "Classique", source: pick.source || "Perso",
    guests: isUnitMeal(pick) ? 1 : defaultGuests, cooked: false,
    uid: Date.now() + "-" + Math.random().toString(36).slice(2)
  }]);
  pick.lastMade = Date.now();
  resetCookPanel();
  saveMeals(); saveWeeks(); renderPlanning(); renderMobileDay(); renderModalCurrentEntries(); updateAccompanimentQuickBtn(); renderModalDlcUrgent(); suggestMeals(weekKey, slotKey);
  notify(`🎲 Case relancée : ${pick.name}`);
  if (typeof proposeDishRemoval === "function") proposeDishRemoval(oldEntries);
}

// ==================== V1.1-B : PLAT RÉALISÉ + DÉDUCTION STOCK SOUPLE ====================
function defaultNearDeductQty(recipeQty, recipeUnit, stockItem) {
  if (!stockItem) return 1;
  const bRec = baseOf(recipeQty, recipeUnit);
  if (bRec.unit === stockItem.unit) return Math.min(stockItem.qty, Math.round(bRec.qty * 10) / 10);
  // Unités différentes (ex: 150 g demandés vs stock en pièce(s)/sachet(s)/boîte(s)) -> 1 unité par défaut
  return Math.min(stockItem.qty, 1);
}

function onCookNearSelectChange(idx) {
  const row = cookRows[idx];
  const sel = document.getElementById(`cook-stock-sel-${idx}`);
  const qtyInp = document.getElementById(`cook-qty-${idx}`);
  const unitSpan = document.getElementById(`cook-unit-${idx}`);
  if (!row || !sel) return;
  const s = stock.find(x => String(x.id) === String(sel.value));
  if (!s) return;
  row.selectedStockId = s.id;
  row.deductUnit = s.unit;
  if (qtyInp) qtyInp.value = defaultNearDeductQty(row.qty, row.unit, s);
  if (unitSpan) unitSpan.textContent = s.unit;
}

function toggleCookPanel() {
  if (!activeModalRef) return;
  cookPanelOpen = !cookPanelOpen;
  const panel = document.getElementById("modal-cook-panel");
  if (!cookPanelOpen) { resetCookPanel(); return; }

  const entries = getEntries(activeModalRef.weekKey, activeModalRef.slotKey).filter(e => e && !e.isEvent);
  if (!entries.length) {
    cookPanelOpen = false;
    notify("Aucun plat dans cette case.");
    return;
  }

  cookRows = [];
  entries.forEach(e => {
    const mealDef = findMealDefForEntry(e);
    if (!mealDef || !Array.isArray(mealDef.ingredients)) return;
    const ratio = entryRatioFor(e, mealDef);
    mealDef.ingredients.forEach(ing => {
      const normKey = normalizeIngredientKey(ing.name);
      const qty = Math.round((ing.qty || 0) * ratio * 10) / 10;
      const unit = ing.unit || "pièce(s)";
      const b = baseOf(qty, unit);
      const { exactTotal, nearItems } = findCookStockMatches(ing.name, normKey, b.unit);
      if (exactTotal > 0) {
        cookRows.push({
          name: ing.name, normKey, qty, unit,
          mode: "exact", exactTotal, exactUnit: b.unit, deductQty: qty, deductUnit: unit
        });
      } else if (nearItems.length > 0) {
        const firstNear = nearItems[0];
        cookRows.push({
          name: ing.name, normKey, qty, unit,
          mode: "near", nearItems, selectedStockId: firstNear.id,
          deductQty: defaultNearDeductQty(qty, unit, firstNear),
          deductUnit: firstNear.unit
        });
      } else {
        cookRows.push({
          name: ing.name, normKey, qty, unit,
          mode: "none", deductQty: qty, deductUnit: unit
        });
      }
    });
  });

  panel.classList.remove("hidden");
  panel.innerHTML = `
    <div class="text-[11px] font-black uppercase text-emerald-700">✅ Valider le repas et choisir les ingrédients à déduire du stock :</div>
    ${cookRows.length ? `
      <div class="flex gap-2">
        <button type="button" onclick="cookToggleAll(true)" class="px-2 py-0.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[10px] font-bold text-emerald-700">Tout déduire (en stock)</button>
        <button type="button" onclick="cookToggleAll(false)" class="px-2 py-0.5 rounded-lg bg-stone-50 border border-stone-200 text-[10px] font-bold text-stone-600">Ne rien déduire</button>
      </div>
      <div class="space-y-1.5">
        ${cookRows.map((r, i) => {
          if (r.mode === "exact") {
            return `
              <div class="p-1.5 rounded-lg bg-cyan-50/40 border border-cyan-100 space-y-1">
                <div class="flex items-center gap-2">
                  <input type="checkbox" id="cook-check-${i}" checked class="accent-emerald-600 w-4 h-4 shrink-0">
                  <div class="flex-1 min-w-0">
                    <div class="text-xs font-bold text-stone-800 truncate">${escH(r.name)}</div>
                    <div class="text-[10px] font-semibold text-cyan-700">🧊 En stock : ${escH(fmtStockQty({ qty: r.exactTotal, unit: r.exactUnit }))}</div>
                  </div>
                  <input type="number" id="cook-qty-${i}" value="${r.deductQty}" min="0" step="0.1" class="w-16 px-2 py-1 border border-stone-200 rounded text-xs font-black text-center outline-none focus:border-emerald-500 bg-white">
                  <span id="cook-unit-${i}" class="text-[10px] text-stone-500 w-14 shrink-0">${escH(r.deductUnit)}</span>
                </div>
              </div>`;
          }
          if (r.mode === "near") {
            return `
              <div class="p-1.5 rounded-lg bg-amber-50/70 border border-amber-200 space-y-1">
                <div class="flex items-center gap-2">
                  <input type="checkbox" id="cook-check-${i}" checked class="accent-amber-600 w-4 h-4 shrink-0">
                  <div class="flex-1 min-w-0">
                    <div class="text-xs font-bold text-stone-900 truncate">${escH(r.name)} <span class="text-[10px] font-normal text-stone-500">(recette : ${r.qty} ${escH(r.unit)})</span></div>
                  </div>
                  <input type="number" id="cook-qty-${i}" value="${r.deductQty}" min="0" step="0.1" class="w-16 px-2 py-1 border border-amber-300 rounded text-xs font-black text-center outline-none focus:border-amber-500 bg-white">
                  <span id="cook-unit-${i}" class="text-[10px] font-bold text-amber-800 w-14 shrink-0">${escH(r.deductUnit)}</span>
                </div>
                <div class="flex items-center gap-1.5 pl-6">
                  <span class="text-[10px] font-black text-amber-800 shrink-0">💡 Stock proche :</span>
                  <select id="cook-stock-sel-${i}" onchange="onCookNearSelectChange(${i})" class="flex-1 min-w-0 px-1.5 py-0.5 border border-amber-200 rounded text-[10px] font-bold bg-white text-stone-700">
                    ${r.nearItems.map(s => `<option value="${s.id}">${escH(s.name)} — ${escH(fmtStockQty(s))} (${escH(locInfo(s.loc || "frigo").label)})</option>`).join("")}
                  </select>
                </div>
              </div>`;
          }
          return `
            <div class="flex items-center gap-2 px-1.5 py-1 opacity-55">
              <input type="checkbox" id="cook-check-${i}" disabled class="w-4 h-4 shrink-0">
              <span class="flex-1 min-w-0 text-xs text-stone-500 truncate">${escH(r.name)} (${r.qty} ${escH(r.unit)})</span>
              <span class="text-[10px] italic text-stone-400 shrink-0">absent du stock</span>
            </div>`;
        }).join("")}
      </div>` : '<p class="text-xs text-stone-400 italic">Aucun ingrédient enregistré — le plat sera simplement marqué ✅ Fait.</p>'}
    <div class="pt-1.5 border-t border-stone-100 space-y-1">
      <label class="flex items-center gap-2 text-xs font-bold text-emerald-800"><input type="checkbox" id="cook-mark-done" checked class="accent-emerald-600 w-4 h-4"> Afficher le symbole ✅ « Fait » dans le planning</label>
      <label class="flex items-center gap-2 text-xs font-semibold text-stone-500"><input type="checkbox" id="cook-clear-slot" class="accent-red-500 w-4 h-4"> Vider la case (effacer le plat du planning)</label>
    </div>
    <button onclick="applyCookDeduction()" class="w-full bg-emerald-600 text-white py-2 rounded-xl text-xs font-bold hover:bg-emerald-700"><i class="fas fa-check mr-1"></i> Confirmer le plat réalisé</button>`;
}

function cookToggleAll(on) {
  cookRows.forEach((r, i) => {
    if (r.mode === "none") return;
    const el = document.getElementById(`cook-check-${i}`);
    if (el) el.checked = on;
  });
}

function syncStockPackCountAfterDeduct(s) {
  if (!s) return;
  if (s.packSize && s.packSize > 0) {
    const pb = baseOf(s.packSize, s.packSizeUnit || s.unit);
    if (pb.qty > 0 && pb.unit === s.unit) {
      const sub = (s.subCount && s.subCount > 0) ? s.subCount : 1;
      s.packCount = Math.max(0, Math.round((s.qty / (pb.qty * sub)) * 10) / 10);
    }
  } else {
    s.packCount = s.qty;
  }
}

function applyCookDeduction() {
  let touched = 0;
  cookRows.forEach((r, i) => {
    if (r.mode === "none") return;
    if (!document.getElementById(`cook-check-${i}`)?.checked) return;
    const used = parseFloat(document.getElementById(`cook-qty-${i}`)?.value) || 0;
    if (used <= 0) return;

    if (r.mode === "near") {
      const selId = document.getElementById(`cook-stock-sel-${i}`)?.value || r.selectedStockId;
      const target = stock.find(s => String(s.id) === String(selId));
      if (!target) return;
      const take = Math.min(target.qty, used);
      target.qty = Math.round((target.qty - take) * 10) / 10;
      syncStockPackCountAfterDeduct(target);
      touched++;
    } else {
      const b = baseOf(used, r.unit);
      let remain = b.qty;
      const effNk = effKeyOf(r.normKey || r.name);
      const cands = stock
        .filter(s => effKeyOf(s.normKey || s.name) === effNk && s.unit === b.unit)
        .sort((a, b2) => (a.exp || "9999-12-31").localeCompare(b2.exp || "9999-12-31"));
      if (!cands.length) return;
      touched++;
      cands.forEach(s => {
        if (remain <= 0) return;
        const take = Math.min(s.qty, remain);
        s.qty = Math.round((s.qty - take) * 10) / 10;
        syncStockPackCountAfterDeduct(s);
        remain = Math.round((remain - take) * 10) / 10;
      });
    }
  });

  stock = stock.filter(s => s.qty > 0);
  if (touched) saveStock();

  const shouldClear = document.getElementById("cook-clear-slot")?.checked;
  const shouldMarkDone = document.getElementById("cook-mark-done")?.checked;
  if (activeModalRef) {
    if (shouldClear) {
      setEntries(activeModalRef.weekKey, activeModalRef.slotKey, []);
    } else if (shouldMarkDone) {
      const arr = getEntries(activeModalRef.weekKey, activeModalRef.slotKey);
      arr.forEach(e => { if (e && !e.isEvent) e.cooked = true; });
    }
    saveWeeks();
    renderPlanning();
    renderMobileDay();
    renderModalCurrentEntries();
  }

  resetCookPanel();
  if (typeof renderStockAll === "function") renderStockAll();
  if (typeof renderListTotals === "function") renderListTotals();
  notify(touched
    ? `✅ Plat réalisé ! ${touched} ingrédient(s) déduit(s) du stock.`
    : "✅ Plat marqué comme réalisé dans le planning (stock inchangé).");
}

// ==================== VACANCES, ANTI-GASPILLAGE & EXPORT .ICS ====================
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
    el.innerHTML = `🏖 <strong>Mode vacances actif</strong> : la génération des courses est désactivée. <button onclick="toggleVacationMode()" class="underline font-black">Désactiver</button>`;
  } else { el.classList.add("hidden"); el.innerHTML = ""; }
}

function computeRestesSuggestions() {
  return meals
    .filter(m => !EXCLUDED_MEAL_NAMES.includes((m.name || "").toLowerCase()) && (m.ingredients || []).length > 0)
    .map(m => {
      const ings = m.ingredients;
      const have = ings.filter(i => stock.some(s => stockMatchesIngredientSoft(s, i.name)));
      const missing = ings.filter(i => !stock.some(s => stockMatchesIngredientSoft(s, i.name)));
      return { m, have, missing, ratio: have.length / ings.length };
    })
    .filter(x => x.have.length > 0)
    .sort((a, b) => (b.ratio - a.ratio) || ((b.m.count || 0) - (a.m.count || 0)))
    .slice(0, 6);
}

function slotPickerOptions() {
  let opts = "";
  [0, 1].forEach(wIdx => {
    const wk = weekKeyForIndex(wIdx);
    ["midi", "soir"].forEach(s => {
      for (let d = 0; d < 7; d++) opts += `<option value="${wk}|${s}-${d}">S${wIdx + 1} • ${DAYS[d]} ${s}</option>`;
    });
  });
  return opts;
}

function addRestesToSlot(mealId, refVal) {
  const meal = meals.find(m => String(m.id) === String(mealId));
  if (!meal || !refVal) return;
  const [wk, sk] = refVal.split("|");
  meal.count = (meal.count || 0) + 1;
  meal.lastMade = Date.now();
  const arr = [...getEntries(wk, sk)];
  arr.push({ id: meal.id, name: meal.name, type: meal.type || "Divers", app: meal.app || "Classique", source: meal.source || "Perso", guests: isUnitMeal(meal) ? 1 : defaultGuests, cooked: false, uid: Date.now() + "-" + Math.random().toString(36).slice(2) });
  setEntries(wk, sk, arr);
  saveMeals(); saveWeeks(); renderPlanning(); renderMobileDay(); renderRestesPanel();
  notify(`♻️ « ${meal.name} » ajouté au planning.`);
}

function renderRestesPanel() {
  const el = document.getElementById("restes-panel");
  if (!el || el.classList.contains("hidden")) return;
  if (!stock.length) {
    el.innerHTML = '<p class="text-xs text-stone-500 italic">Le stock est vide.</p>';
    return;
  }
  const sugg = computeRestesSuggestions();
  if (!sugg.length) { el.innerHTML = '<p class="text-xs text-stone-500 italic">Aucun plat ne correspond au stock actuel.</p>'; return; }
  const opts = slotPickerOptions();
  el.innerHTML = `
    <div class="flex items-center justify-between">
      <span class="text-[11px] font-black uppercase text-teal-700">♻️ Plats réalisables avec votre stock</span>
      <button onclick="toggleRestesPanel()" class="text-xs text-teal-600 font-bold">Fermer</button>
    </div>
    ${sugg.map(x => `
      <div class="flex flex-wrap items-center gap-2 bg-white rounded-xl border border-teal-200 px-3 py-2">
        <div class="min-w-0 flex-1">
          <div class="text-xs font-extrabold text-stone-900">${escH(x.m.name)}</div>
          <div class="text-[10px]">
            <span class="font-bold ${x.missing.length ? "text-teal-700" : "text-emerald-600"}">${x.have.length}/${x.m.ingredients.length} en stock</span>
            : <span class="text-emerald-700 font-semibold">${escH(x.have.map(i => i.name).join(", "))}</span>
            ${x.missing.length ? ` <span class="text-stone-400">• manquants : ${escH(x.missing.map(i => i.name).join(", "))}</span>` : ' <span class="text-emerald-600 font-bold">• rien à acheter !</span>'}
          </div>
        </div>
        <select id="restes-slot-${x.m.id}" class="px-2 py-1.5 border border-teal-200 rounded-lg text-[11px] font-bold bg-white max-w-[155px]">${opts}</select>
        <button onclick="addRestesToSlot('${x.m.id}', document.getElementById('restes-slot-${x.m.id}').value)" class="bg-teal-600 text-white px-3 py-1.5 rounded-lg text-[11px] font-bold hover:bg-teal-700 shrink-0">+ Planning</button>
      </div>`).join("")}`;
}

function toggleRestesPanel() {
  const el = document.getElementById("restes-panel");
  if (!el) return;
  el.classList.toggle("hidden");
  if (!el.classList.contains("hidden")) renderRestesPanel();
}

function exportICS() {
  if (!startDate) { notify("Choisissez d'abord une date de début."); return; }
  let ics = "BEGIN:VCALENDAR\nVERSION:2.0\nPRODID:-//Menu Famille V1 Gemini//FR\n";
  const dtstamp = new Date().toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
  [0, 1].forEach(wIdx => {
    const wk = weekKeyForIndex(wIdx);
    ["midi", "soir"].forEach(s => {
      for (let d = 0; d < 7; d++) {
        const entries = getEntries(wk, `${s}-${d}`).filter(e => e && e.name && !e.isEvent);
        if (!entries.length) continue;
        const day = addDaysISO(wk, d).replace(/-/g, "");
        ics += `BEGIN:VEVENT\nUID:${wk}-${s}-${d}@menufamille\nDTSTAMP:${dtstamp}\nDTSTART:${day}T${s === "midi" ? "1200" : "1900"}00\nDTEND:${day}T${s === "midi" ? "1300" : "2000"}00\nSUMMARY:${entries.map(e => e.name).join(" + ").replace(/[,;]/g, " ")}\nEND:VEVENT\n`;
      }
    });
  });
  ics += "END:VCALENDAR";
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([ics.replace(/\n/g, "\r\n")], { type: "text/calendar" }));
  a.download = "menu-famille.ics";
  a.click();
  notify("📅 Fichier agenda .ics téléchargé.");
}
