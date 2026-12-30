// Menu Famille V1.1-final-2026-12-30 — js/meals.js
let editModeId = null;
let currentSort = "popular";
let currentFilter = "Tous";
let currentCourseFilter = "Tous";
let currentAppFilter = "Tous";
let currentSourceFilter = "Tous";
let _mealIdSeq = 0;

// État de l'éditeur complet (photo & fiche)
let pendingMealPhotoDataUrl = null;
let pendingMealPhotoRemoved = false;

// État de la modale Fiche Recette & Mode Cuisine (V1.1-A)
let activeRecipeMealId = null;
let activeRecipeDetail = null;
let activeRecipeServings = 4;
let recipeCheckedIngs = {};
let recipeCheckedSteps = {};
let cookingModeActive = false;
let cookingWakeLock = null;
let activeRecipeTimers = [];
let recipeTimerInterval = null;
let _timerSeq = 0;

const COMMON_ING_UNITS = [
  "g", "kg", "ml", "cl", "L",
  "pièce(s)", "gousse(s)", "tranche(s)", "branche(s)", "brin(s)", "feuille(s)",
  "boîte(s)", "sachet(s)", "paquet(s)", "pot(s)", "cube(s)",
  "c. à s.", "c. à c.", "pincée(s)"
];

const CLASSIC_ACCOMPANIMENTS = [
  { name: "Semoule", type: "Divers", app: "Classique", ingredients: [{ name: "Semoule", qty: 2, unit: "sachet(s)" }] },
  { name: "Pommes de terre vapeur", type: "Légumes", app: "TM7", ingredients: [{ name: "Pommes de terre", qty: 1, unit: "kg" }] },
  { name: "Pommes de terre sautées", type: "Légumes", app: "Poêle", ingredients: [{ name: "Pommes de terre", qty: 1, unit: "kg" }, { name: "Beurre", qty: 30, unit: "g" }] },
  { name: "Pommes dauphines", type: "Légumes", app: "Four", ingredients: [{ name: "Pommes dauphines surgelées", qty: 2, unit: "sachet(s)" }] },
  { name: "Gnocchis à poêler", type: "Pâtes", app: "Poêle", ingredients: [{ name: "Gnocchis à poêler", qty: 750, unit: "g" }] },
  { name: "Quinoa", type: "Divers", app: "Classique", ingredients: [{ name: "Quinoa", qty: 350, unit: "g" }] },
  { name: "Boulgour", type: "Divers", app: "Classique", ingredients: [{ name: "Boulgour", qty: 350, unit: "g" }] },
  { name: "Riz cantonais", type: "Divers", app: "Poêle", ingredients: [{ name: "Riz cantonais surgelé", qty: 2, unit: "sachet(s)" }] },
  { name: "Haricots blancs", type: "Légumes", app: "Classique", ingredients: [{ name: "Haricots blancs", qty: 2, unit: "boîte(s)" }] },
  { name: "Pois à la provençale", type: "Légumes", app: "Classique", ingredients: [{ name: "Pois à la provençale", qty: 2, unit: "boîte(s)" }] },
  { name: "Petits pois", type: "Légumes", app: "Classique", ingredients: [{ name: "Petits pois", qty: 2, unit: "boîte(s)" }] },
  { name: "Petits pois carottes", type: "Légumes", app: "Classique", ingredients: [{ name: "Petits pois carottes", qty: 2, unit: "boîte(s)" }] },
  { name: "Brocolis vapeur", type: "Légumes", app: "TM7", ingredients: [{ name: "Brocoli", qty: 1, unit: "kg" }] },
  { name: "Chou-fleur vapeur", type: "Légumes", app: "TM7", ingredients: [{ name: "Chou-fleur", qty: 1, unit: "pièce(s)" }] },
  { name: "Ratatouille", type: "Légumes", app: "Classique", ingredients: [{ name: "Ratatouille", qty: 2, unit: "boîte(s)" }] },
  { name: "Carottes Vichy", type: "Légumes", app: "Cookeo", ingredients: [{ name: "Carottes", qty: 800, unit: "g" }, { name: "Beurre", qty: 30, unit: "g" }] },
  { name: "Fondue de poireaux", type: "Légumes", app: "TM7", ingredients: [{ name: "Poireaux", qty: 4, unit: "pièce(s)" }, { name: "Crème fraîche", qty: 20, unit: "cl" }, { name: "Beurre", qty: 30, unit: "g" }] },
  { name: "Champignons poêlés", type: "Légumes", app: "Poêle", ingredients: [{ name: "Champignons de Paris", qty: 500, unit: "g" }, { name: "Ail", qty: 2, unit: "gousse(s)" }, { name: "Beurre", qty: 30, unit: "g" }] },
  { name: "Purée de carottes", type: "Légumes", app: "TM7", ingredients: [{ name: "Carottes", qty: 800, unit: "g" }, { name: "Pommes de terre", qty: 300, unit: "g" }, { name: "Beurre", qty: 30, unit: "g" }] },
  { name: "Purée de brocolis", type: "Légumes", app: "TM7", ingredients: [{ name: "Brocoli", qty: 700, unit: "g" }, { name: "Pommes de terre", qty: 300, unit: "g" }, { name: "Crème fraîche", qty: 15, unit: "cl" }] },
  { name: "Légumes à couscous", type: "Légumes", app: "Classique", ingredients: [{ name: "Légumes à couscous", qty: 2, unit: "boîte(s)" }] },
  { name: "Légumes italiens surgelés", type: "Légumes", app: "Poêle", ingredients: [{ name: "Légumes italiens surgelés", qty: 2, unit: "sachet(s)" }] },
  { name: "Carottes râpées", type: "Légumes", app: "Classique", ingredients: [{ name: "Carottes râpées", qty: 500, unit: "g" }] },
  { name: "Salade de tomates", type: "Légumes", app: "Classique", ingredients: [{ name: "Tomates", qty: 5, unit: "pièce(s)" }, { name: "Oignon rouge", qty: 1, unit: "pièce(s)" }] },
  { name: "Salade de concombres", type: "Légumes", app: "Classique", ingredients: [{ name: "Concombres", qty: 2, unit: "pièce(s)" }] }
];

function makeCleanMealId() {
  return Date.now() * 1000 + ((++_mealIdSeq) % 1000);
}

function detectUnitRecipeName(name) {
  return /tart(e|eflamb[ée]e)|quiche|pizza/i.test(name || "");
}

function isUnitMeal(meal) {
  return !!meal && meal.portionUnit === "tarte";
}

function fuzzyRecipeKey(str) {
  const STOP = new Set(["de", "du", "des", "d", "la", "le", "les", "l", "a", "au", "aux", "et", "avec", "en", "facon"]);
  return String(str || "")
    .toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(w => w && !STOP.has(w))
    .map(w => (w.length > 3 ? w.replace(/[sx]$/, "") : w))
    .join(" ");
}

function decodeHtmlEntitiesDeep(str) {
  if (!str) return "";
  const ta = document.createElement("textarea");
  let out = String(str);
  for (let i = 0; i < 2; i++) {
    ta.innerHTML = out;
    out = ta.value;
  }
  return out;
}

function cleanRecipeDirectionText(raw) {
  let s = decodeHtmlEntitiesDeep(raw || "");
  s = s.replace(/<\/?(?:nobr|strong|b|em|i|span|br)\s*\/?>/gi, " ");
  s = s.replace(/<[^>]*>/g, " ");
  s = s.replace(/\uE001/g, " [Pétrin] ")
       .replace(/\uE002/g, " [Mijotage] ")
       .replace(/\uE003/g, " [Sens inverse] ")
       .replace(/\uE004/g, " [Sens inverse] ")
       .replace(/[\uE000-\uF8FF]/g, " ");
  return s.replace(/^n(\d+\.)/, "$1").replace(/\s+/g, " ").trim();
}

function parseIngredientLine(rawLine) {
  let txt = decodeHtmlEntitiesDeep(rawLine || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/[\u2018\u2019\u02BC`]/g, "'")
    .replace(/\u00A0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  txt = txt.replace(/^[☐☑✓•\-*·]+\s*/, "").trim();
  if (
    !txt ||
    /^(ingr[ée]dients?|pr[ée]paration|[ée]tapes?|notes?|nutrition|quantit[ée] par portion)\s*:?$/i.test(txt) ||
    /^(plats|source|taille de portion|temps de pr[ée]paration|temps de cuisson|les calories|graisse totale|glucides totaux|prot[ée]ines?)\s*:/i.test(txt) ||
    /^(partag[ée] par mon recipe keeper|t[ée]l[ée]charger gratuitement)/i.test(txt)
  ) return null;

  const metricSlash = txt.match(/\/\s*(\d+(?:[.,]\d+)?\s*(?:kg|g|ml|cl|l)(?![a-zà-ÿœæ]).+)$/i);
  if (metricSlash) txt = metricSlash[1].trim();

  const trailingMult = txt.match(/^(.+?)\s*[*×x]\s*(\d+(?:[.,]\d+)?)\s*$/i);
  if (trailingMult && !/^\d/.test(txt)) {
    const qty = parseFloat(trailingMult[2].replace(",", ".")) || 1;
    const name = trailingMult[1].trim();
    if (name) return { name: name.charAt(0).toUpperCase() + name.slice(1), qty, unit: "pièce(s)" };
  }

  const fracValues = { "½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 0.33, "⅔": 0.67, "⅛": 0.125 };
  txt = txt.replace(/(\d+)\s*([½¼¾⅓⅔⅛])/g, (_, w, f) => String(parseInt(w, 10) + fracValues[f]));
  txt = txt.replace(/([½¼¾⅓⅔⅛])/g, (_, f) => String(fracValues[f]) + " ");
  txt = txt.replace(/^(\d+)\s+(\d+)\s*\/\s*(\d+)\b/, (_, w, n, d) => {
    const den = Number(d) || 1;
    return String(Math.round((parseInt(w, 10) + Number(n) / den) * 100) / 100);
  });

  txt = txt.replace(/^(\d+(?:[.,]\d+)?)\s*(?:g|kg|ml|cl|l)?\s*(?:-|–|\/|à)\s*\d+(?:[.,]\d+)?\s*/i, "$1 ");
  txt = txt.replace(/\s+/g, " ").trim();

  // NB: ne jamais utiliser \b après un caractère accentué (café, thé, boîte…) ou un point (c. à s.) en JS
  const unitPattern = [
    "cups?\s*[àa]\s*soupe",
    "cups?\s*[àa]\s*(?:caf[ée]|th[ée])",
    "cuill?(?:\.|[èe]r[ée]?e?s?)?\s*[àa]\s*soupe",
    "cuill?(?:\.|[èe]r[ée]?e?s?)?\s*[àa]\s*(?:caf[ée]|th[ée])",
    "c\.?\s*[àa]\s*(?:soupe|s\.?)",
    "c\.?\s*[àa]\s*(?:caf[ée]|th[ée]|c\.?)",
    "c\.?\s*soupe",
    "c\.?\s*(?:caf[ée]|th[ée])",
    "c[àa]s",
    "c[àa]c",
    "caf",
    "grammes?",
    "pi[èe]ces?(?:\(s\))?",
    "gousses?(?:\(s\))?",
    "tranches?(?:\(s\))?",
    "branches?(?:\(s\))?",
    "brins?(?:\(s\))?",
    "feuilles?(?:\(s\))?",
    "bo[îi]tes?(?:\(s\))?",
    "conserves?(?:\(s\))?",
    "sachets?(?:\(s\))?",
    "paquets?(?:\(s\))?",
    "packs?(?:\(s\))?",
    "pots?(?:\(s\))?",
    "cubes?(?:\(s\))?",
    "flacons?(?:\(s\))?",
    "pinc[ée]es?(?:\(s\))?",
    "kg|mg|ml|cl|dl|l|g"
  ].join("|");

  const artPattern = "(?:de\s+la\s+|de\s+l'\s*|du\s+|des\s+|de\s+de\s+|de\s+|d'\s*)";
  const re = new RegExp(
    `^(\d+(?:[.,]\d+)?(?:\s*\/\s*\d+)?)\s*(?:(${unitPattern})(?![a-zà-ÿœæ])(?:\s+bomb[ée]e?s?)?)?\s*(?:${artPattern})?(.+)$`,
    "i"
  );

  const match = txt.match(re);
  if (match) {
    const qStr = match[1].replace(",", ".").trim();
    const qty = qStr.includes("/")
      ? (Number(qStr.split("/")[0]) / (Number(qStr.split("/")[1]) || 1))
      : (parseFloat(qStr) || 1);

    let unit = (match[2] || "pièce(s)").trim();
    if (/^l$/i.test(unit)) unit = "L";
    else if (/^grammes?$/i.test(unit)) unit = "g";
    else if (/^pi[èe]ce/i.test(unit)) unit = "pièce(s)";
    else if (/^gousse/i.test(unit)) unit = "gousse(s)";
    else if (/^tranche/i.test(unit)) unit = "tranche(s)";
    else if (/^branche/i.test(unit)) unit = "branche(s)";
    else if (/^brin/i.test(unit)) unit = "brin(s)";
    else if (/^feuille/i.test(unit)) unit = "feuille(s)";
    else if (/^(bo[îi]te|conserve)/i.test(unit)) unit = "boîte(s)";
    else if (/^sachet/i.test(unit)) unit = "sachet(s)";
    else if (/^paquet/i.test(unit)) unit = "paquet(s)";
    else if (/^pack/i.test(unit)) unit = "pack(s)";
    else if (/^pot/i.test(unit)) unit = "pot(s)";
    else if (/^cube/i.test(unit)) unit = "cube(s)";
    else if (/^flacon/i.test(unit)) unit = "flacon(s)";
    else if (/^pinc[ée]e/i.test(unit)) unit = "pincée(s)";
    else if (/soupe|c\.?\s*[àa]\s*s|c[àa]s/i.test(unit)) unit = "c. à s.";
    else if (/caf[ée]|th[ée]|c\.?\s*[àa]\s*c|c[àa]c|caf/i.test(unit)) unit = "c. à c.";

    let name = match[3]
      .replace(/^\(s\)\s*/i, "")
      .replace(/^(?:de\s+la\s+|de\s+l'\s*|du\s+|des\s+|de\s+de\s+|de\s+|d'\s*)/i, "")
      .trim();
    if (!name) return null;
    name = name.charAt(0).toUpperCase() + name.slice(1);
    return { name, qty: Math.round(qty * 100) / 100, unit };
  }
  return { name: txt.charAt(0).toUpperCase() + txt.slice(1), qty: 1, unit: "pièce(s)" };
}

// ==================== FORMULAIRE BIBLIOTHÈQUE & ÉDITEUR COMPLET (V1.1-A) ====================
function toggleMealDetailsEditor(forceState = null) {
  const box = document.getElementById("meal-details-editor-box");
  const arrow = document.getElementById("meal-details-editor-arrow");
  if (!box) return;
  const open = forceState !== null ? !!forceState : box.classList.contains("hidden");
  box.classList.toggle("hidden", !open);
  if (arrow) arrow.textContent = open ? "▴" : "▾";
}

function resetMealDetailsEditor() {
  pendingMealPhotoDataUrl = null;
  pendingMealPhotoRemoved = false;
  ["new-meal-prep", "new-meal-cook", "new-meal-source", "new-meal-directions", "new-meal-notes"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
  const fileEl = document.getElementById("new-meal-photo-file");
  if (fileEl) fileEl.value = "";
  const prev = document.getElementById("new-meal-photo-preview");
  if (prev) { prev.src = ""; prev.classList.add("hidden"); }
  document.getElementById("btn-remove-meal-photo")?.classList.add("hidden");
  const st = document.getElementById("meal-photo-import-status");
  if (st) { st.classList.add("hidden"); st.textContent = ""; }
  toggleMealDetailsEditor(false);
}

async function handleNewMealPhotoSelect(ev) {
  const file = ev.target.files && ev.target.files[0];
  if (!file) return;
  const dataUrl = await compressPhotoBlobAsync(file, 360);
  if (!dataUrl) { notify("Impossible de lire cette photo."); return; }
  pendingMealPhotoDataUrl = dataUrl;
  pendingMealPhotoRemoved = false;
  const prev = document.getElementById("new-meal-photo-preview");
  if (prev) { prev.src = dataUrl; prev.classList.remove("hidden"); }
  document.getElementById("btn-remove-meal-photo")?.classList.remove("hidden");
  ev.target.value = "";
}

function removeNewMealPhoto() {
  pendingMealPhotoDataUrl = null;
  pendingMealPhotoRemoved = true;
  const prev = document.getElementById("new-meal-photo-preview");
  if (prev) { prev.src = ""; prev.classList.add("hidden"); }
  document.getElementById("btn-remove-meal-photo")?.classList.add("hidden");
  const fileEl = document.getElementById("new-meal-photo-file");
  if (fileEl) fileEl.value = "";
}

function resetIngredientEditor(list = []) {
  const container = document.getElementById("meal-ingredients-editor");
  if (!container) return;
  container.innerHTML = "";
  if (list.length === 0) addIngredientRow();
  else list.forEach(ing => addIngredientRow(ing.name, ing.qty, ing.unit));
}

function addIngredientRow(name = "", qty = "", unit = "g") {
  const container = document.getElementById("meal-ingredients-editor");
  if (!container) return;
  const u = unit || "pièce(s)";
  const unitOptions = COMMON_ING_UNITS.includes(u) ? COMMON_ING_UNITS : [u, ...COMMON_ING_UNITS];
  const row = document.createElement("div");
  row.className = "flex gap-1 items-center ing-row";
  row.innerHTML = `
    <input type="text" placeholder="Ingrédient (nom exact)" value="${escH(name)}" class="ing-name flex-1 min-w-0 px-2 py-1 border border-stone-200 rounded-lg text-xs bg-white">
    <input type="number" step="0.1" placeholder="Qté" value="${qty}" class="ing-qty w-14 px-1.5 py-1 border border-stone-200 rounded-lg text-xs font-bold text-center bg-white">
    <select class="ing-unit px-1.5 py-1 border border-stone-200 rounded-lg text-xs bg-white">
      ${unitOptions.map(opt => `<option value="${escH(opt)}" ${opt === u ? "selected" : ""}>${escH(opt)}</option>`).join("")}
    </select>
    <button type="button" onclick="this.parentElement.remove()" class="text-stone-400 hover:text-red-500 px-1 text-xs">✕</button>
  `;
  container.appendChild(row);
}

function collectIngredientsFromEditor() {
  const out = [];
  document.querySelectorAll("#meal-ingredients-editor .ing-row").forEach(r => {
    const name = r.querySelector(".ing-name").value.trim();
    const qty = parseFloat(r.querySelector(".ing-qty").value) || 1;
    const unit = r.querySelector(".ing-unit").value;
    if (name) out.push({ name, qty, unit });
  });
  return out;
}

function bulkParseIngredients() {
  const ta = document.getElementById("bulk-ingredients");
  if (!ta) return;
  const lines = ta.value.split("\n").map(parseIngredientLine).filter(Boolean);
  if (!lines.length) { notify("Rien à parser."); return; }
  const container = document.getElementById("meal-ingredients-editor");
  const hasContent = [...container.querySelectorAll(".ing-name")].some(i => i.value.trim());
  if (!hasContent) container.innerHTML = "";
  lines.forEach(l => addIngredientRow(l.name, l.qty, l.unit));
  ta.value = "";
  notify(`${lines.length} ingrédient(s) ajouté(s).`);
}

async function handleMealSubmit() {
  const name = document.getElementById("new-meal-name").value.trim();
  if (!name) return;
  const course = document.getElementById("new-meal-course")?.value || "Plat principal";
  const type = document.getElementById("new-meal-type").value;
  const app = document.getElementById("new-meal-app").value;
  const servings = Math.max(1, parseInt(document.getElementById("new-meal-servings").value, 10) || 5);
  const ingredients = collectIngredientsFromEditor();
  const isUnit = document.getElementById("new-meal-unit").checked;

  // Champs de la fiche complète
  const prepTime = (document.getElementById("new-meal-prep")?.value || "").trim();
  const cookTime = (document.getElementById("new-meal-cook")?.value || "").trim();
  const rawSource = (document.getElementById("new-meal-source")?.value || "").trim();
  const sourceUrl = /^https?:\/\//i.test(rawSource) ? rawSource : "";
  const sourceText = rawSource;
  const directions = (document.getElementById("new-meal-directions")?.value || "")
    .split("\n").map(s => s.trim()).filter(Boolean);
  const notes = (document.getElementById("new-meal-notes")?.value || "")
    .split("\n").map(s => s.trim()).filter(Boolean);
  const hasDetailsInput = !!(prepTime || cookTime || rawSource || directions.length || notes.length);

  let targetMeal = null;
  if (editModeId !== null) {
    const idx = meals.findIndex(m => String(m.id) === String(editModeId));
    if (idx >= 0) {
      meals[idx] = {
        ...meals[idx],
        name, course, type, app, servings, ingredients,
        count: parseInt(document.getElementById("new-meal-count").value, 10) || 0,
        portionUnit: isUnit ? "tarte" : null
      };
      targetMeal = meals[idx];
    }
  } else {
    targetMeal = {
      id: makeCleanMealId(),
      name, course, type, app, source: "Perso", servings, ingredients,
      count: 0, portionUnit: isUnit ? "tarte" : null
    };
    meals.push(targetMeal);
  }

  if (targetMeal) {
    const docKey = safeDocId(targetMeal.detailKey || targetMeal.rkId || normalizeTitleKey(name));
    if (hasDetailsInput || targetMeal.detailKey) {
      const prevDetail = (await fetchRecipeDetail(targetMeal)) || {};
      const updatedDetail = {
        ...prevDetail,
        name,
        course,
        prepTime,
        cookTime,
        sourceUrl,
        sourceText,
        directions,
        notes
      };
      targetMeal.detailKey = docKey;
      await saveRecipeDetail(docKey, updatedDetail);
    }
    if (pendingMealPhotoDataUrl) {
      targetMeal.photoKey = docKey;
      await saveMealPhoto(docKey, pendingMealPhotoDataUrl);
    } else if (pendingMealPhotoRemoved) {
      const oldKey = targetMeal.photoKey || docKey;
      targetMeal.photoKey = "";
      if (oldKey && typeof deleteMealPhoto === "function") {
        await deleteMealPhoto(oldKey);
      } else if (oldKey && mealPhotos[oldKey]) {
        delete mealPhotos[oldKey];
        try { safeStorage.setItem("g1_mealPhotos", JSON.stringify(mealPhotos)); } catch (e) {}
      }
    }
  }

  saveMeals();
  cancelEdit();
  renderAll();
  notify(`✅ « ${name} » enregistré.`);
}

async function startEdit(id) {
  const m = meals.find(x => String(x.id) === String(id));
  if (!m) return;
  editModeId = m.id;
  pendingMealPhotoDataUrl = null;
  pendingMealPhotoRemoved = false;

  document.getElementById("form-title").innerHTML = '<i class="fas fa-edit mr-2 text-orange-500"></i> Modifier le plat';
  document.getElementById("new-meal-name").value = m.name;
  const cSel = document.getElementById("new-meal-course");
  if (cSel) cSel.value = MEAL_COURSES.includes(m.course) ? m.course : "Plat principal";
  document.getElementById("new-meal-type").value = m.type || "Divers";
  document.getElementById("new-meal-app").value = m.app || "Classique";
  document.getElementById("new-meal-servings").value = m.servings || 5;
  document.getElementById("new-meal-count").value = m.count || 0;
  document.getElementById("new-meal-unit").checked = m.portionUnit === "tarte";
  document.getElementById("new-meal-servings-unit").textContent = m.portionUnit === "tarte" ? "🥧" : "p";
  resetIngredientEditor(m.ingredients || []);
  document.getElementById("freq-field").classList.remove("hidden");
  document.getElementById("btn-cancel-edit").classList.remove("hidden");

  // Photo existante
  const photo = getMealPhoto(m);
  const prev = document.getElementById("new-meal-photo-preview");
  const rmBtn = document.getElementById("btn-remove-meal-photo");
  if (photo && prev) {
    prev.src = photo;
    prev.classList.remove("hidden");
    rmBtn?.classList.remove("hidden");
  } else if (prev) {
    prev.src = "";
    prev.classList.add("hidden");
    rmBtn?.classList.add("hidden");
  }

  switchTab("library");
  window.scrollTo(0, 0);

  // Chargement des détails de la fiche complète
  const detail = await fetchRecipeDetail(m);
  if (String(editModeId) !== String(m.id)) return;
  const prepEl = document.getElementById("new-meal-prep");
  const cookEl = document.getElementById("new-meal-cook");
  const srcEl = document.getElementById("new-meal-source");
  const dirEl = document.getElementById("new-meal-directions");
  const notesEl = document.getElementById("new-meal-notes");
  if (prepEl) prepEl.value = detail?.prepTime || "";
  if (cookEl) cookEl.value = detail?.cookTime || "";
  if (srcEl) srcEl.value = detail?.sourceUrl || detail?.sourceText || "";
  if (dirEl) dirEl.value = Array.isArray(detail?.directions) ? detail.directions.join("\n") : "";
  if (notesEl) notesEl.value = Array.isArray(detail?.notes) ? detail.notes.join("\n") : "";

  const hasDetail = !!(photo || detail?.prepTime || detail?.cookTime || detail?.sourceUrl || detail?.sourceText || (detail?.directions || []).length || (detail?.notes || []).length);
  toggleMealDetailsEditor(hasDetail);
}

function cancelEdit() {
  editModeId = null;
  document.getElementById("form-title").innerHTML = '<i class="fas fa-plus-circle mr-2 text-orange-500"></i> Nouveau Plat / Complément';
  document.getElementById("new-meal-name").value = "";
  document.getElementById("new-meal-servings").value = 5;
  document.getElementById("new-meal-unit").checked = false;
  document.getElementById("new-meal-servings-unit").textContent = "p";
  resetIngredientEditor();
  resetMealDetailsEditor();
  document.getElementById("freq-field").classList.add("hidden");
  document.getElementById("btn-cancel-edit").classList.add("hidden");
}

function deleteMealFromList(id) {
  if (!confirm("Supprimer ce plat de la bibliothèque ?")) return;
  meals = meals.filter(m => String(m.id) !== String(id));
  saveMeals();
  renderAll();
}

async function duplicateMeal(id) {
  const src = meals.find(m => String(m.id) === String(id));
  if (!src) return;
  const baseName = `${src.name} (copie)`;
  let copyName = baseName;
  let n = 2;
  while (meals.some(m => normalizeTitleKey(m.name) === normalizeTitleKey(copyName))) {
    copyName = `${src.name} (copie ${n++})`;
  }
  const newId = makeCleanMealId();
  const newDocKey = safeDocId(`${normalizeTitleKey(copyName)}-${newId}`);
  const copy = {
    id: newId,
    name: copyName,
    course: src.course || "Plat principal",
    type: src.type || "Divers",
    app: src.app || "Classique",
    source: "Perso",
    count: 0,
    servings: src.servings || 5,
    ingredients: (src.ingredients || []).map(i => ({ ...i })),
    portionUnit: src.portionUnit || null,
    detailKey: "",
    photoKey: ""
  };

  const detail = await fetchRecipeDetail(src);
  if (detail) {
    const detailCopy = JSON.parse(JSON.stringify(detail));
    detailCopy.name = copyName;
    copy.detailKey = newDocKey;
    await saveRecipeDetail(newDocKey, detailCopy);
  }
  const photo = getMealPhoto(src);
  if (photo) {
    copy.photoKey = newDocKey;
    await saveMealPhoto(newDocKey, photo);
  }

  meals.push(copy);
  saveMeals();
  renderAll();
  await startEdit(copy.id);
  notify(`📋 « ${src.name} » dupliqué — modifiez la copie puis enregistrez.`);
}

function resetMealsLibraryOnly() {
  if (!confirm("Vider UNIQUEMENT la bibliothèque de plats ?\n\nVotre stock, vos 6 lieux, vos rayons, vos récurrents et vos prix seront conservés.")) return;
  if (!confirm("Confirmation finale : les plats actuels seront effacés.")) return;
  meals = [];
  saveMeals();
  renderAll();
  notify("🧹 Bibliothèque de plats vidée.");
}

// ==================== ACCOMPAGNEMENTS CLASSIQUES MANQUANTS ====================
function getMissingClassicAccompaniments() {
  const existing = new Set(meals.map(m => normalizeTitleKey(m.name)));
  return CLASSIC_ACCOMPANIMENTS.filter(item => !existing.has(normalizeTitleKey(item.name)));
}

function addClassicAccompaniments() {
  const missing = getMissingClassicAccompaniments();
  if (!missing.length) { notify("Tous les accompagnements classiques sont déjà dans votre bibliothèque."); return; }
  missing.forEach(item => {
    meals.push({
      id: makeCleanMealId(),
      name: item.name,
      course: "Plat d'accompagnement",
      type: item.type,
      app: item.app,
      source: "Perso",
      count: 0,
      servings: defaultGuests || 5,
      ingredients: item.ingredients.map(i => ({ ...i })),
      portionUnit: null
    });
  });
  saveMeals();
  renderAll();
  notify(`🥗 ${missing.length} accompagnement(s) classique(s) ajouté(s) à votre bibliothèque.`);
}

// ==================== FILTRES & RENDU BIBLIOTHÈQUE ====================
function setFilter(f) { currentFilter = f; renderMealList(); }
function setCourseFilter(c) { currentCourseFilter = c; renderMealList(); }
function setAppFilter(a) { currentAppFilter = a; renderMealList(); }
function setSourceFilter(s) { currentSourceFilter = s; renderMealList(); }
function setSort(s) {
  currentSort = s;
  const bA = document.getElementById("lsort-alpha");
  const bP = document.getElementById("lsort-popular");
  if (bA) bA.className = s === "alpha" ? "px-2.5 py-1.5 rounded-xl text-xs font-bold border border-stone-800 bg-stone-800 text-white" : "px-2.5 py-1.5 rounded-xl text-xs font-bold border border-stone-200 bg-white";
  if (bP) bP.className = s === "popular" ? "px-2.5 py-1.5 rounded-xl text-xs font-bold border border-stone-800 bg-stone-800 text-white" : "px-2.5 py-1.5 rounded-xl text-xs font-bold border border-stone-200 bg-white";
  renderMealList();
}

function renderCourseFilterBar() {
  const bar = document.getElementById("course-filter-bar");
  if (!bar) return;
  const counts = {};
  meals.forEach(m => { const c = m.course || "Plat principal"; counts[c] = (counts[c] || 0) + 1; });
  const present = MEAL_COURSES.filter(c => counts[c]);
  bar.innerHTML = `<span class="text-[10px] font-black uppercase text-sky-700 mr-1">Type :</span>` +
    `<button onclick="setCourseFilter('Tous')" class="course-filter-btn ${currentCourseFilter === "Tous" ? "active" : ""} px-2 py-0.5 rounded-lg text-[10px] font-bold border border-sky-200 bg-white">Tous</button>` +
    present.map(c => `<button onclick="setCourseFilter('${escA(c)}')" class="course-filter-btn ${currentCourseFilter === c ? "active" : ""} px-2 py-0.5 rounded-lg text-[10px] font-bold border border-sky-200 bg-white">${escH(c)} (${counts[c]})</button>`).join("");
}

function renderMealList() {
  const container = document.getElementById("meal-list");
  if (!container) return;
  renderCourseFilterBar();

  const q = (document.getElementById("search-meal")?.value || "").trim();
  let filtered = meals;
  if (currentSourceFilter !== "Tous") filtered = filtered.filter(m => (m.source || "Perso") === currentSourceFilter);
  if (currentCourseFilter !== "Tous") filtered = filtered.filter(m => (m.course || "Plat principal") === currentCourseFilter);
  if (currentFilter !== "Tous") filtered = filtered.filter(m => m.type === currentFilter);
  if (currentAppFilter !== "Tous") filtered = filtered.filter(m => m.app === currentAppFilter);
  if (q) filtered = filtered.filter(m => matchesSearchQuery(q, m.name, ...(m.ingredients || []).map(i => i.name)));

  document.getElementById("meal-count").textContent = filtered.length;
  const sorted = [...filtered].sort((a, b) => {
    if (q) {
      const aTitle = matchesSearchQuery(q, a.name) ? 1 : 0;
      const bTitle = matchesSearchQuery(q, b.name) ? 1 : 0;
      if (aTitle !== bTitle) return bTitle - aTitle;
    }
    return currentSort === "alpha"
      ? (a.name || "").localeCompare(b.name || "", "fr")
      : (b.count || 0) - (a.count || 0);
  });

  container.innerHTML = sorted.map(meal => {
    const c = APP_COLORS[meal.app] || "stone";
    const ingCount = (meal.ingredients || []).length;
    const isRK = meal.source === "RecipeKeeper";
    const photo = getMealPhoto(meal);
    const unitTag = isUnitMeal(meal) ? `<span class="text-[9px] px-1.5 py-0.5 bg-orange-100 text-orange-700 rounded font-black">🥧</span>` : "";
    return `
      <div onclick="openRecipeModal('${meal.id}')" class="p-3 rounded-xl border ${isRK ? "border-purple-200 bg-purple-50/20" : "border-stone-200 bg-white"} hover:shadow-sm hover:border-orange-300 transition relative cursor-pointer">
        <div class="flex gap-2.5 items-start">
          ${photo ? `<img src="${photo}" alt="" class="w-14 h-14 rounded-lg object-cover shrink-0 border border-stone-200">` : ""}
          <div class="pr-8 flex-1 min-w-0">
            <div class="text-xs font-extrabold text-stone-900 line-clamp-2 min-h-[2rem]">${escH(meal.name)}</div>
            <div class="text-[10px] mt-1 ${ingCount ? "text-emerald-700 font-semibold" : "text-amber-600"}">
              ${ingCount ? `✓ ${ingCount} ingr. (${meal.servings || 5}${isUnitMeal(meal) ? " 🥧" : "p"})` : "⚠ Aucun ingrédient"}
            </div>
            <div class="flex items-center justify-between pt-1.5 mt-1.5 border-t border-stone-100">
              <div class="flex items-center gap-1 flex-wrap">
                <span class="text-[9px] px-1.5 py-0.5 bg-${c}-100 text-${c}-700 rounded uppercase font-black">${escH(meal.app)}</span>
                ${isRK ? `<span class="text-[9px] px-1.5 py-0.5 bg-purple-600 text-white rounded font-black">RK</span>` : ""}
                ${unitTag}
              </div>
              <span class="text-[11px] font-bold text-orange-600">★ ${meal.count || 0}</span>
            </div>
          </div>
        </div>
        <div class="absolute top-2 right-2 flex flex-col gap-0.5" onclick="event.stopPropagation()">
          <button onclick="startEdit('${meal.id}')" title="Modifier" class="p-1 text-stone-400 hover:text-orange-500"><i class="fas fa-edit text-xs"></i></button>
          <button onclick="duplicateMeal('${meal.id}')" title="Dupliquer ce plat" class="p-1 text-stone-400 hover:text-sky-600"><i class="fas fa-copy text-xs"></i></button>
          <button onclick="deleteMealFromList('${meal.id}')" title="Supprimer" class="p-1 text-stone-300 hover:text-red-500"><i class="fas fa-times text-xs"></i></button>
        </div>
      </div>`;
  }).join("");

  document.querySelectorAll(".filter-btn").forEach(b => b.classList.toggle("active", b.textContent === currentFilter));
  document.querySelectorAll(".app-filter-btn").forEach(b => b.classList.toggle("active", b.textContent === currentAppFilter));
  document.querySelectorAll(".source-filter-btn").forEach(b => {
    const t = b.textContent;
    b.classList.toggle("active", (currentSourceFilter === "Tous" && t.startsWith("Tous")) || (currentSourceFilter === "RecipeKeeper" && t.includes("Recipe Keeper")) || (currentSourceFilter === "Perso" && t.includes("Perso")));
  });
  renderLibraryStats();
  if (typeof updateBadges === "function") updateBadges();
}

function renderLibraryStats() {
  const el = document.getElementById("library-stats");
  if (!el) return;
  const valid = meals.filter(m => !EXCLUDED_MEAL_NAMES.includes((m.name || "").toLowerCase().trim()));
  const never = valid.filter(m => !(m.count > 0) && (m.ingredients || []).length > 0);
  const top = [...valid].filter(m => m.count > 0).sort((a, b) => (b.count || 0) - (a.count || 0)).slice(0, 5);
  const missingSides = getMissingClassicAccompaniments();
  el.innerHTML = `
    <div class="flex flex-wrap gap-4 text-xs">
      <div><span class="font-black text-stone-500 uppercase text-[10px] block mb-1">Jamais cuisinés</span>${never.length ? never.slice(0, 5).map(m => `<button onclick="openRecipeModal('${m.id}')" class="inline-block bg-amber-50 border border-amber-200 rounded-full px-2 py-0.5 mr-1 mb-1 font-semibold text-amber-900 hover:bg-amber-100">${escH(m.name)}</button>`).join("") : '<span class="text-stone-400">Tous testés</span>'}</div>
      <div><span class="font-black text-stone-500 uppercase text-[10px] block mb-1">Top 5 favoris</span>${top.length ? top.map(m => `<button onclick="openRecipeModal('${m.id}')" class="inline-block bg-orange-50 border border-orange-200 rounded-full px-2 py-0.5 mr-1 mb-1 font-semibold text-orange-900 hover:bg-orange-100">${escH(m.name)} ★${m.count}</button>`).join("") : '<span class="text-stone-400">—</span>'}</div>
    </div>
    ${missingSides.length ? `<div class="mt-2 pt-2 border-t border-stone-200"><button type="button" onclick="addClassicAccompaniments()" class="px-3 py-1.5 rounded-xl bg-sky-50 border border-sky-200 text-sky-800 text-[11px] font-bold hover:bg-sky-100">🥗 + Ajouter ${missingSides.length} accompagnement(s) classique(s) manquant(s)</button></div>` : ""}`;
}

// ==================== MODE CUISINE : WAKE LOCK + MINUTEURS CLIQUABLES (V1.1-A) ====================
async function requestCookingWakeLock() {
  if (!("wakeLock" in navigator) || !navigator.wakeLock?.request) return false;
  try {
    cookingWakeLock = await navigator.wakeLock.request("screen");
    cookingWakeLock.addEventListener("release", () => { cookingWakeLock = null; });
    return true;
  } catch (e) {
    return false;
  }
}

async function releaseCookingWakeLock() {
  if (cookingWakeLock) {
    try { await cookingWakeLock.release(); } catch (e) {}
    cookingWakeLock = null;
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && cookingModeActive && activeRecipeMealId) {
    requestCookingWakeLock();
  }
});

async function toggleCookingMode() {
  cookingModeActive = !cookingModeActive;
  if (cookingModeActive) {
    const ok = await requestCookingWakeLock();
    notify(ok ? "🔆 Mode Cuisine actif : l'écran restera allumé." : "🍳 Mode Cuisine actif (écran allumé non supporté sur ce navigateur).");
  } else {
    await releaseCookingWakeLock();
    notify("🌙 Mode Cuisine désactivé.");
  }
  const meal = meals.find(m => String(m.id) === String(activeRecipeMealId));
  if (meal) renderRecipeModalActions(meal);
}

function playTimerBeep() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    [0, 0.25, 0.5].forEach(offset => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(880, ctx.currentTime + offset);
      gain.gain.setValueAtTime(0.25, ctx.currentTime + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + offset + 0.2);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + offset);
      osc.stop(ctx.currentTime + offset + 0.22);
    });
  } catch (e) {}
}

function formatTimerClock(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

function startRecipeTimer(seconds, label = "") {
  const secs = Math.max(1, Math.round(seconds));
  const id = "t" + (++_timerSeq);
  activeRecipeTimers.push({
    id,
    label: label || formatTimerClock(secs),
    remaining: secs,
    paused: false,
    done: false
  });
  if (!recipeTimerInterval) {
    recipeTimerInterval = setInterval(tickRecipeTimers, 1000);
  }
  renderRecipeTimersBar();
  notify(`⏱️ Minuteur lancé : ${label || formatTimerClock(secs)}`);
}

function tickRecipeTimers() {
  if (!activeRecipeTimers.length) {
    clearInterval(recipeTimerInterval);
    recipeTimerInterval = null;
    renderRecipeTimersBar();
    return;
  }
  activeRecipeTimers.forEach(t => {
    if (t.paused || t.done) return;
    t.remaining--;
    if (t.remaining <= 0) {
      t.remaining = 0;
      t.done = true;
      playTimerBeep();
      notify(`⏰ Minuteur terminé : ${t.label} !`);
    }
  });
  renderRecipeTimersBar();
}

function toggleRecipeTimerPause(id) {
  const t = activeRecipeTimers.find(x => x.id === id);
  if (!t || t.done) return;
  t.paused = !t.paused;
  renderRecipeTimersBar();
}

function addMinuteToTimer(id) {
  const t = activeRecipeTimers.find(x => x.id === id);
  if (!t) return;
  t.remaining += 60;
  t.done = false;
  t.paused = false;
  renderRecipeTimersBar();
}

function removeRecipeTimer(id) {
  activeRecipeTimers = activeRecipeTimers.filter(x => x.id !== id);
  if (!activeRecipeTimers.length && recipeTimerInterval) {
    clearInterval(recipeTimerInterval);
    recipeTimerInterval = null;
  }
  renderRecipeTimersBar();
}

function renderRecipeTimersBar() {
  const bar = document.getElementById("recipe-timers-bar");
  if (!bar) return;
  if (!activeRecipeTimers.length) {
    bar.classList.add("hidden");
    bar.innerHTML = "";
    return;
  }
  bar.classList.remove("hidden");
  bar.innerHTML = `<span class="text-[10px] font-black uppercase text-amber-800 mr-1">⏱️ Minuteurs :</span>` +
    activeRecipeTimers.map(t => `
      <div class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border text-xs font-bold ${t.done ? "bg-red-600 text-white border-red-700 animate-pulse" : (t.paused ? "bg-stone-100 text-stone-600 border-stone-300" : "bg-white text-amber-950 border-amber-300 shadow-2xs")}">
        <span>${escH(t.label)}</span>
        <span class="font-mono font-black">${t.done ? "FINI !" : formatTimerClock(t.remaining)}</span>
        ${!t.done ? `<button type="button" onclick="toggleRecipeTimerPause('${t.id}')" title="${t.paused ? "Reprendre" : "Pause"}" class="px-1 hover:opacity-75">${t.paused ? "▶" : "⏸"}</button>` : ""}
        <button type="button" onclick="addMinuteToTimer('${t.id}')" title="+1 min" class="text-[10px] px-1 rounded bg-amber-100 text-amber-900 hover:bg-amber-200">+1m</button>
        <button type="button" onclick="removeRecipeTimer('${t.id}')" title="Fermer" class="px-0.5 hover:text-red-500">✕</button>
      </div>`).join("");
}

// Transforme les durées détectées ("20 min", "1 h 30", "15-20 minutes", "30 sec", "00:25") en boutons minuteurs cliquables
function formatStepWithTimers(rawText) {
  const safe = escH(rawText || "");
  const timerRe = /(\b\d+\s*(?:h|heures?)(?:\s*\d+(?:\s*(?:min(?:ute)?s?|mn))?)?|\b\d+(?:\s*[-–à]\s*\d+)?\s*(?:min(?:ute)?s?|mn)(?:\s*\d+\s*(?:sec(?:onde)?s?|s)\b)?|\b\d+(?:\s*[-–à]\s*\d+)?\s*(?:sec(?:onde)?s?)\b|\b00:\d{2}\b)/gi;

  return safe.replace(timerRe, match => {
    const low = match.toLowerCase().trim();
    let totalSec = 0;

    // Format Cookeo "00:25" -> 25 min
    const cookeoM = low.match(/^00:(\d{2})$/);
    if (cookeoM) {
      totalSec = parseInt(cookeoM[1], 10) * 60;
    } else {
      const hM = low.match(/^(\d+)\s*(?:h|heures?)(?:\s*(\d+))?/);
      if (hM) {
        totalSec = parseInt(hM[1], 10) * 3600 + (hM[2] ? parseInt(hM[2], 10) * 60 : 0);
      } else {
        const mM = low.match(/^(\d+)(?:\s*[-–à]\s*(\d+))?\s*(?:min|mn)(?:\s*(\d+))?/);
        if (mM) {
          const mins = mM[2] ? parseInt(mM[2], 10) : parseInt(mM[1], 10);
          totalSec = mins * 60 + (mM[3] ? parseInt(mM[3], 10) : 0);
        } else {
          const sM = low.match(/^(\d+)(?:\s*[-–à]\s*(\d+))?\s*sec/);
          if (sM) totalSec = sM[2] ? parseInt(sM[2], 10) : parseInt(sM[1], 10);
        }
      }
    }

    if (totalSec <= 0 || totalSec > 12 * 3600) return match;
    const cleanLbl = match.replace(/\s+/g, " ").trim();
    return `<button type="button" onclick="event.stopPropagation(); startRecipeTimer(${totalSec}, '${escA(cleanLbl)}')" title="Lancer un minuteur de ${escH(cleanLbl)}" class="inline-flex items-center gap-0.5 px-1.5 py-0.2 mx-0.5 rounded-md bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 font-extrabold text-xs align-baseline no-print-btn">⏱️ ${match}</button>`;
  });
}

// ==================== FICHE RECETTE COMPLÈTE (MODE CUISINE + IA #5) ====================
async function openRecipeModal(mealId, customServings = null) {
  const meal = meals.find(m => String(m.id) === String(mealId));
  if (!meal) return;
  if (String(activeRecipeMealId) !== String(meal.id)) {
    recipeCheckedIngs = {};
    recipeCheckedSteps = {};
    window._lastAiRecipeAdaptation = null;
  }
  activeRecipeMealId = meal.id;
  activeRecipeServings = customServings || meal.servings || defaultGuests || 5;
  activeRecipeDetail = null;

  const modal = document.getElementById("recipe-modal");
  modal.classList.remove("hidden");
  renderRecipeTimersBar();
  renderRecipeModalContent(meal, null, true);

  activeRecipeDetail = await fetchRecipeDetail(meal);
  if (String(activeRecipeMealId) === String(meal.id)) {
    renderRecipeModalContent(meal, activeRecipeDetail, false);
  }
}

function closeRecipeModal() {
  document.getElementById("recipe-modal")?.classList.add("hidden");
  document.body.classList.remove("printing-recipe");
  releaseCookingWakeLock();
  cookingModeActive = false;
  activeRecipeMealId = null;
  activeRecipeDetail = null;
}

function adjustRecipeModalServings(delta) {
  const meal = meals.find(m => String(m.id) === String(activeRecipeMealId));
  if (!meal) return;
  activeRecipeServings = Math.max(1, Math.min(50, activeRecipeServings + delta));
  renderRecipeModalContent(meal, activeRecipeDetail, false);
}

function toggleRecipeIngCheck(idx) {
  recipeCheckedIngs[idx] = !recipeCheckedIngs[idx];
  const li = document.getElementById(`rec-ing-item-${idx}`);
  const txt = document.getElementById(`rec-ing-text-${idx}`);
  if (li) li.classList.toggle("opacity-45", !!recipeCheckedIngs[idx]);
  if (txt) txt.classList.toggle("line-through", !!recipeCheckedIngs[idx]);
}

function toggleRecipeStepCheck(idx) {
  recipeCheckedSteps[idx] = !recipeCheckedSteps[idx];
  const box = document.getElementById(`rec-step-item-${idx}`);
  const txt = document.getElementById(`rec-step-text-${idx}`);
  if (box) {
    box.classList.toggle("opacity-50", !!recipeCheckedSteps[idx]);
    box.classList.toggle("bg-emerald-50/50", !!recipeCheckedSteps[idx]);
  }
  if (txt) txt.classList.toggle("line-through", !!recipeCheckedSteps[idx]);
}

function printRecipeModal() {
  document.body.classList.add("printing-recipe");
  window.print();
  setTimeout(() => document.body.classList.remove("printing-recipe"), 500);
}

function addActiveRecipeToShopping() {
  const meal = meals.find(m => String(m.id) === String(activeRecipeMealId));
  if (!meal || !(meal.ingredients || []).length) { notify("Aucun ingrédient dans cette recette."); return; }
  const ratio = activeRecipeServings / (meal.servings || 5);
  const srcLabel = `${meal.name} (${isUnitMeal(meal) ? "×" + activeRecipeServings + " 🥧" : activeRecipeServings + "p"})`;
  const agg = {};
  meal.ingredients.forEach(ing => {
    mergeOrAddShoppingItem(agg, ing.name, (ing.qty || 1) * ratio, ing.unit, srcLabel);
  });
  const addedItems = finalizeQuantities(Object.values(agg)).map(it => {
    const clean = { ...it };
    delete clean._prefSource;
    delete clean._contribs;
    return clean;
  });
  shoppingList.push(...addedItems);
  let bulkInfo = null;
  if (typeof reconcileAfterBulkStoreChange === "function") {
    bulkInfo = reconcileAfterBulkStoreChange(`Recette « ${meal.name} »`);
  } else {
    saveShoppingList();
  }
  renderShoppingList();
  const extra = bulkInfo && bulkInfo.issues ? ` • ${bulkInfo.issues} doublon(s)/point(s) à confirmer dans Harmoniser` : "";
  notify(`🛒 ${addedItems.length} ingrédient(s) de « ${meal.name} » ajouté(s) aux courses${extra}.`);
}

function renderRecipeModalActions(meal) {
  const actionsEl = document.getElementById("recipe-modal-actions");
  if (!actionsEl) return;
  actionsEl.innerHTML = `
    <button onclick="toggleCookingMode()" class="px-3 py-1.5 rounded-xl border text-xs font-bold transition ${cookingModeActive ? "bg-amber-500 text-white border-amber-600 shadow-xs" : "bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100"}" title="Garde l'écran allumé pendant que vous cuisinez">${cookingModeActive ? "🔆 Écran allumé (ON)" : "🍳 Mode Cuisine"}</button>
    <button onclick="closeRecipeModal(); startEdit('${meal.id}')" class="px-3 py-1.5 rounded-xl bg-white border border-stone-200 text-xs font-bold text-stone-700 hover:bg-stone-100"><i class="fas fa-pen mr-1"></i>Modifier</button>
    <button onclick="closeRecipeModal(); duplicateMeal('${meal.id}')" title="Créer une variante à partir de ce plat" class="px-3 py-1.5 rounded-xl bg-white border border-stone-200 text-xs font-bold text-stone-700 hover:bg-sky-50 hover:text-sky-700"><i class="fas fa-copy mr-1"></i>Dupliquer</button>
    <button onclick="addActiveRecipeToShopping()" class="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700"><i class="fas fa-cart-plus mr-1"></i>Courses</button>
    <button onclick="printRecipeModal()" class="px-3 py-1.5 rounded-xl bg-stone-800 text-white text-xs font-bold hover:bg-stone-700"><i class="fas fa-print mr-1"></i>Imprimer</button>
  `;
}

function renderRecipeModalContent(meal, detail, loading) {
  const bodyEl = document.getElementById("recipe-modal-body");
  if (!bodyEl) return;
  renderRecipeModalActions(meal);

  const photo = getMealPhoto(meal);
  const baseServings = meal.servings || 5;
  const ratio = activeRecipeServings / baseServings;
  const srcUrl = detail?.sourceUrl || "";
  const srcText = detail?.sourceText || "";
  const prepTime = detail?.prepTime || "";
  const cookTime = detail?.cookTime || "";
  const yieldLabel = detail?.yieldLabel || "";
  const directions = Array.isArray(detail?.directions) ? detail.directions : [];
  const notes = Array.isArray(detail?.notes) ? detail.notes : [];
  const nut = detail?.nutrition || null;
  const cats = [meal.course || "Plat principal", meal.type, meal.app].filter(Boolean).join(" • ");
  const lastMadeStr = meal.lastMade ? new Date(meal.lastMade).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "2-digit" }) : "";

  const fmtScaledQty = (q) => {
    const val = Math.round((parseFloat(q) || 0) * ratio * 100) / 100;
    return val === 0 ? "" : String(val).replace(".", ",");
  };

  const targetApps = ["TM7", "Cookeo", "Four", "Poêle"];

  bodyEl.innerHTML = `
    <div class="flex flex-col sm:flex-row gap-5 items-start">
      ${photo ? `<img src="${photo}" alt="${escH(meal.name)}" class="w-full sm:w-52 h-48 sm:h-52 rounded-2xl object-cover border border-stone-200 shadow-xs shrink-0">` : ""}
      <div class="flex-1 min-w-0 space-y-2">
        <h2 class="text-2xl font-extrabold text-orange-600 leading-tight">${escH(meal.name)}</h2>
        <div class="text-xs font-bold text-stone-500">${escH(cats)}</div>
        <div class="grid grid-cols-1 gap-1 text-xs pt-1">
          ${srcUrl ? `<div><span class="text-stone-400 font-semibold w-36 inline-block">Source</span><a href="${escH(srcUrl)}" target="_blank" rel="noopener" class="text-sky-600 hover:underline break-all font-semibold">${escH(srcUrl)}</a></div>` : (srcText ? `<div><span class="text-stone-400 font-semibold w-36 inline-block">Source</span><span class="text-stone-700 font-semibold">${escH(srcText)}</span></div>` : "")}
          <div class="flex items-center flex-wrap gap-1.5">
            <span class="text-stone-400 font-semibold w-36 inline-block">Taille de portion</span>
            <span class="font-extrabold text-stone-800">${activeRecipeServings} ${isUnitMeal(meal) ? "pièce(s) 🥧" : "portion(s)"}</span>
            ${yieldLabel ? `<span class="text-[11px] text-stone-400">(${escH(yieldLabel)})</span>` : ""}
            <span class="inline-flex items-center gap-1 ml-1 no-print">
              <button onclick="adjustRecipeModalServings(-1)" class="w-6 h-6 rounded-md bg-stone-100 border border-stone-200 font-black text-stone-700 hover:bg-orange-100">-</button>
              <button onclick="adjustRecipeModalServings(1)" class="w-6 h-6 rounded-md bg-stone-100 border border-stone-200 font-black text-stone-700 hover:bg-orange-100">+</button>
            </span>
          </div>
          ${prepTime ? `<div><span class="text-stone-400 font-semibold w-36 inline-block">Temps de préparation</span><span class="font-bold text-stone-700">${escH(prepTime)}</span></div>` : ""}
          ${cookTime ? `<div><span class="text-stone-400 font-semibold w-36 inline-block">Temps de cuisson</span><span class="font-bold text-stone-700">${escH(cookTime)}</span></div>` : ""}
          ${lastMadeStr ? `<div><span class="text-stone-400 font-semibold w-36 inline-block">Dernier repas</span><span class="font-bold text-stone-700">${escH(lastMadeStr)}</span></div>` : ""}
        </div>

        <!-- Barre IA #5 : Adapter pour un autre appareil -->
        <div class="flex flex-wrap items-center gap-1.5 pt-2 no-print">
          <span class="text-[10px] font-black uppercase text-fuchsia-700">🤖 Adapter pour :</span>
          ${targetApps.map(appName => `<button type="button" onclick="aiConvertRecipeAppliance('${appName}')" class="px-2 py-1 rounded-lg text-[11px] font-bold border ${meal.app === appName ? "bg-stone-100 text-stone-400 border-stone-200" : "bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200 hover:bg-fuchsia-100"}">${appName}</button>`).join("")}
        </div>
      </div>
    </div>

    <!-- Panneau résultat IA #5 (substitutions ou adaptation appareil) -->
    <div id="recipe-ai-panel" class="hidden bg-fuchsia-50/70 border border-fuchsia-200 rounded-xl p-3 space-y-2 no-print"></div>

    <div class="grid grid-cols-1 md:grid-cols-12 gap-6 pt-3 border-t border-stone-100">
      <div class="md:col-span-5 space-y-5">
        <div>
          <div class="flex items-center justify-between mb-2">
            <h3 class="text-sm font-extrabold text-orange-600 uppercase tracking-wide">Ingrédients</h3>
            <span class="text-[10px] text-stone-400 no-print">Cochez • 🔄 = remplacer (IA)</span>
          </div>
          ${(meal.ingredients || []).length ? `<ul class="space-y-1.5 text-sm text-stone-800">
            ${meal.ingredients.map((ing, idx) => {
              const chk = !!recipeCheckedIngs[idx];
              return `<li id="rec-ing-item-${idx}" class="flex items-start justify-between gap-2 leading-snug ${chk ? "opacity-45" : ""}">
                <label class="flex items-start gap-2 cursor-pointer flex-1 min-w-0">
                  <input type="checkbox" ${chk ? "checked" : ""} onchange="toggleRecipeIngCheck(${idx})" class="mt-1 w-4 h-4 accent-emerald-600 rounded shrink-0 no-print">
                  <span id="rec-ing-text-${idx}" class="${chk ? "line-through" : ""}"><strong class="text-stone-900">${escH(fmtScaledQty(ing.qty))} ${escH(ing.unit)}</strong> ${escH(ing.name)}</span>
                </label>
                <button type="button" onclick="aiSubstituteIngredient(${idx})" title="Remplacer « ${escH(ing.name)} » (IA + Stock)" class="px-1.5 py-0.5 rounded-lg bg-fuchsia-50 border border-fuchsia-200 text-[11px] hover:bg-fuchsia-100 shrink-0 no-print">🔄</button>
              </li>`;
            }).join("")}
          </ul>` : '<p class="text-xs text-stone-400 italic">Aucun ingrédient saisi.</p>'}
        </div>

        ${nut && (nut.calories || nut.fat || nut.carbs || nut.protein) ? `
          <div class="bg-stone-50 rounded-xl border border-stone-200 p-3 space-y-1">
            <h3 class="text-xs font-extrabold text-orange-600 uppercase tracking-wide">Nutrition</h3>
            <div class="text-[10px] text-stone-400 pb-1">Quantité par portion${nut.servingSize ? ` (${escH(nut.servingSize)})` : ""}</div>
            <div class="grid grid-cols-2 gap-1 text-xs">
              ${nut.calories ? `<span class="text-stone-500">Calories</span><span class="font-bold text-right">${escH(nut.calories)}</span>` : ""}
              ${nut.fat ? `<span class="text-stone-500">Graisse totale</span><span class="font-bold text-right">${escH(nut.fat)} g</span>` : ""}
              ${nut.carbs ? `<span class="text-stone-500">Glucides totaux</span><span class="font-bold text-right">${escH(nut.carbs)} g</span>` : ""}
              ${nut.protein ? `<span class="text-stone-500">Protéine</span><span class="font-bold text-right">${escH(nut.protein)} g</span>` : ""}
            </div>
          </div>` : ""}
      </div>

      <div class="md:col-span-7 space-y-4">
        <div>
          <div class="flex items-center justify-between mb-2">
            <h3 class="text-sm font-extrabold text-orange-600 uppercase tracking-wide">Préparation</h3>
            ${directions.length ? '<span class="text-[10px] text-stone-400 no-print">Cliquez sur une étape pour barrer • ⏱️ = minuteur</span>' : ""}
          </div>
          ${loading
            ? '<p class="text-xs text-stone-400"><i class="fas fa-spinner fa-spin mr-1"></i>Chargement de la préparation…</p>'
            : (directions.length
              ? `<div class="space-y-2.5 text-sm text-stone-700 leading-relaxed">${directions.map((step, idx) => {
                  const chk = !!recipeCheckedSteps[idx];
                  return `<div id="rec-step-item-${idx}" onclick="toggleRecipeStepCheck(${idx})" class="flex items-start gap-2.5 p-2 rounded-xl border border-stone-100 hover:border-orange-200 cursor-pointer transition ${chk ? "opacity-50 bg-emerald-50/50" : "bg-stone-50/40"}">
                    <input type="checkbox" ${chk ? "checked" : ""} onclick="event.stopPropagation()" onchange="toggleRecipeStepCheck(${idx})" class="mt-1 w-4 h-4 accent-emerald-600 rounded shrink-0 no-print">
                    <p id="rec-step-text-${idx}" class="flex-1 ${chk ? "line-through" : ""}">${formatStepWithTimers(step)}</p>
                  </div>`;
                }).join("")}</div>`
              : `<div class="bg-stone-50 border border-stone-200 rounded-xl p-3 space-y-2">
                  <p class="text-xs text-stone-500 italic">Aucune étape de préparation enregistrée pour ce plat.</p>
                  <button type="button" onclick="closeRecipeModal(); startEdit('${meal.id}'); setTimeout(() => toggleMealDetailsEditor(true), 120);" class="text-xs font-bold text-orange-600 hover:underline no-print">+ Ajouter des étapes de préparation</button>
                </div>`)}
        </div>

        ${notes.length ? `
          <div class="bg-amber-50/70 border border-amber-200 rounded-xl p-3 space-y-1.5">
            <h3 class="text-xs font-extrabold text-amber-800 uppercase tracking-wide">Notes</h3>
            <div class="space-y-1 text-xs text-amber-950">${notes.map(n => `<p>${formatStepWithTimers(n)}</p>`).join("")}</div>
          </div>` : ""}
      </div>
    </div>
  `;
}

// ==================== IMPORT RECIPE KEEPER (.ZIP / .HTML) ====================
function mapRecipeKeeperCourse(raw) {
  const s = (raw || "").trim().toLowerCase();
  if (!s) return "Autre";
  if (s.includes("principal")) return "Plat principal";
  if (s.includes("accompagnement")) return "Plat d'accompagnement";
  if (s === "viande") return "Viande";
  if (s.includes("dessert")) return "Dessert";
  if (s.includes("petit")) return "Petit-déjeuner";
  if (s.includes("collation")) return "Collation";
  if (s.includes("apér") || s.includes("aper")) return "Apéritif";
  if (s.includes("boulang")) return "Boulangerie";
  if (s.includes("sauce")) return "Sauces";
  if (s.includes("boisson")) return "Boisson";
  return "Autre";
}

function mapRecipeKeeperType(categories, course, name) {
  const joined = `${categories.join(" ")} ${course} ${name}`.toLowerCase();
  if (/b[œo]uf|steak|hach[ée]|carbonnade|goulasch|chili|axoa/.test(joined)) return "Bœuf";
  if (/poulet|volaille|dinde|nuggets|tenders/.test(joined)) return "Volaille";
  if (/saumon|thon|poisson|cabillaud|maquereau|limande|calamar/.test(joined)) return "Poisson";
  if (/p[âa]tes?|lasagne|spaghetti|cornette|gnocchi|farfalle|coquillette|tortellini|ravioli|mac &|mac and/.test(joined)) return "Pâtes";
  if (/porc|jambon|lardon|bacon|chorizo|knacki|knaki|saucisse|cordon bleu|croque/.test(joined)) return "Viande";
  if (/l[ée]gume|salade|v[ée]g[ée]tarien|courgette|poireau|brocoli|chou-fleur|[ée]pinard|haricot|endive|tomate/.test(joined)) return "Légumes";
  return "Divers";
}

function extractRKServings(node) {
  const yieldEl = node.querySelector('[itemprop="recipeYield"]');
  const raw = yieldEl ? yieldEl.textContent.trim() : "";
  if (!raw) return { servings: defaultGuests || 5, yieldLabel: "" };
  if (/\b(?:g|kg|ml|cl|l)\b/i.test(raw)) return { servings: defaultGuests || 5, yieldLabel: raw };
  const m = raw.match(/\d+/);
  return { servings: m ? Math.max(1, parseInt(m[0], 10)) : (defaultGuests || 5), yieldLabel: raw };
}

function extractRKIngredients(node) {
  const out = [];
  const box = node.querySelector('[itemprop="recipeIngredients"], .recipe-ingredients');
  if (box) {
    const ps = Array.from(box.querySelectorAll("p, li"));
    if (ps.length) {
      let inHeaderNoise = false;
      for (const p of ps) {
        const raw = (p.textContent || "").trim();
        if (!raw) continue;
        if (/^(pr[ée]paration|nutrition|partag[ée] par mon recipe keeper)\s*:?$/i.test(raw)) break;
        if (/^(plats|source|taille de portion|temps de)\s*:/i.test(raw)) { inHeaderNoise = true; continue; }
        if (/^ingr[ée]dients?\s*:?$/i.test(raw)) { inHeaderNoise = false; continue; }
        if (inHeaderNoise) continue;
        const parsed = parseIngredientLine(raw);
        if (parsed) out.push(parsed);
      }
    } else {
      (box.innerHTML || "").split(/<br\s*\/?>|\n/i).forEach(line => {
        const parsed = parseIngredientLine(line);
        if (parsed) out.push(parsed);
      });
    }
    return out;
  }
  node.querySelectorAll('[itemprop="recipeIngredient"]').forEach(el => {
    const parsed = parseIngredientLine(el.textContent);
    if (parsed) out.push(parsed);
  });
  return out;
}

function detectRKApp(node, name, sourceUrl, directions) {
  const full = `${name} ${sourceUrl} ${directions.join(" ")}`.toLowerCase();
  if (/cookidoo|thermomix|tm7|tm6|tm5|varoma|gobelet doseur|bol de mixage/.test(full)) return "TM7";
  if (/cookeo|cuisson sous pression|mode dorer|moulinex\.fr/.test(full)) return "Cookeo";
  if (/pr[ée]chauffer le four|enfourner|au four/.test(full)) return "Four";
  if (/po[êe]le/.test(full)) return "Poêle";
  return "Classique";
}

function compressPhotoBlobAsync(blob, maxSize = 360) {
  return new Promise(resolve => {
    try {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL("image/jpeg", 0.72));
      };
      img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
      img.src = url;
    } catch (e) { resolve(null); }
  });
}

async function importRecipeKeeperFile(event) {
  const file = event.target.files[0];
  if (!file) return;
  const status = document.getElementById("rk-import-status");
  const overwriteExisting = document.getElementById("rk-overwrite-existing")?.checked !== false;
  status.textContent = "Analyse de l'archive Recipe Keeper…";

  try {
    let htmlText = "";
    let zip = null;
    if ((file.name || "").toLowerCase().endsWith(".zip")) {
      if (typeof JSZip === "undefined") throw new Error("Module ZIP non chargé.");
      zip = await JSZip.loadAsync(file);
      const htmlFile = Object.values(zip.files).find(f => !f.dir && /\.html?$/i.test(f.name));
      if (!htmlFile) throw new Error("Aucun fichier recipes.html trouvé dans le ZIP.");
      htmlText = await htmlFile.async("string");
    } else {
      htmlText = await file.text();
    }

    const imageMap = {};
    if (zip) {
      const imgFiles = Object.values(zip.files).filter(f => !f.dir && /_0\.(jpe?g|png)$/i.test(f.name));
      status.textContent = `Compression de ${imgFiles.length} photo(s)…`;
      for (const f of imgFiles) {
        try {
          const blob = await f.async("blob");
          const dataUrl = await compressPhotoBlobAsync(blob, 360);
          if (dataUrl) imageMap[f.name.split("/").pop()] = dataUrl;
        } catch (e) {}
      }
    }

    const doc = new DOMParser().parseFromString(htmlText, "text/html");
    const nodes = Array.from(doc.querySelectorAll(".recipe-details"));
    if (!nodes.length) throw new Error("Aucune recette trouvée dans le fichier.");

    const existingByRkId = new Map(meals.filter(m => m.rkId).map(m => [m.rkId, m]));
    const existingByExact = new Map(meals.map(m => [normalizeTitleKey(m.name), m]));
    const existingByFuzzy = new Map(meals.map(m => [fuzzyRecipeKey(m.name), m]));

    let added = 0, updated = 0, skipped = 0, photosSaved = 0;

    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      const titleEl = node.querySelector('[itemprop="name"], h2');
      if (!titleEl) continue;
      const name = titleEl.textContent.trim();
      const exactKey = normalizeTitleKey(name);
      const fuzzyKey = fuzzyRecipeKey(name);
      if (!name || !exactKey) continue;

      const rkId = node.querySelector('meta[itemprop="recipeId"]')?.getAttribute("content") || "";
      const rawCourse = node.querySelector('[itemprop="recipeCourse"]')?.textContent?.trim() || "";
      const course = mapRecipeKeeperCourse(rawCourse);
      const categories = Array.from(node.querySelectorAll('meta[itemprop="recipeCategory"]')).map(m => m.getAttribute("content")).filter(Boolean);
      const type = mapRecipeKeeperType(categories, course, name);

      const srcSpan = node.querySelector('[itemprop="recipeSource"]');
      const srcLink = srcSpan?.querySelector("a");
      const sourceUrl = srcLink ? (srcLink.getAttribute("href") || "").trim() : "";
      const sourceText = srcSpan ? srcSpan.textContent.trim() : "";

      const { servings, yieldLabel } = extractRKServings(node);
      const ingredients = extractRKIngredients(node);

      const dirBox = node.querySelector('[itemprop="recipeDirections"]');
      const directions = dirBox
        ? Array.from(dirBox.querySelectorAll("p")).map(p => cleanRecipeDirectionText(p.textContent)).filter(Boolean)
        : [];

      const notesBox = node.querySelector('[itemprop="recipeNotes"]');
      const notes = notesBox
        ? Array.from(notesBox.querySelectorAll("p")).map(p => cleanRecipeDirectionText(p.textContent)).filter(Boolean)
        : [];

      let prepTime = "", cookTime = "";
      node.querySelectorAll("div").forEach(div => {
        const t = div.textContent || "";
        if (/Temps de préparation\s*:/i.test(t) && div.querySelector("span")) prepTime = div.querySelector("span").textContent.trim();
        if (/Temps de cuisson\s*:/i.test(t) && div.querySelector("span")) cookTime = div.querySelector("span").textContent.trim();
      });

      const nutrition = {
        servingSize: node.querySelector('meta[itemprop="recipeNutServingSize"]')?.getAttribute("content") || "",
        calories: node.querySelector('meta[itemprop="recipeNutCalories"]')?.getAttribute("content") || "",
        fat: node.querySelector('meta[itemprop="recipeNutTotalFat"]')?.getAttribute("content") || "",
        carbs: node.querySelector('meta[itemprop="recipeNutTotalCarbohydrate"]')?.getAttribute("content") || "",
        protein: node.querySelector('meta[itemprop="recipeNutProtein"]')?.getAttribute("content") || ""
      };
      const hasNutrition = Object.values(nutrition).some(Boolean);

      const app = detectRKApp(node, name, sourceUrl, directions);
      const docKey = safeDocId(rkId || exactKey);

      const photoEl = node.querySelector("img.recipe-photo");
      const photoName = photoEl ? (photoEl.getAttribute("src") || "").split("/").pop() : "";
      let hasPhoto = false;
      if (photoName && imageMap[photoName]) {
        hasPhoto = true;
        if (!mealPhotos[docKey]) {
          await saveMealPhoto(docKey, imageMap[photoName]);
          photosSaved++;
        }
      }

      await saveRecipeDetail(docKey, {
        name, course, categories, sourceUrl, sourceText,
        yieldLabel, prepTime, cookTime, directions, notes,
        nutrition: hasNutrition ? nutrition : null
      });

      const existing = (rkId && existingByRkId.get(rkId)) || existingByExact.get(exactKey) || existingByFuzzy.get(fuzzyKey);
      if (existing) {
        if (overwriteExisting) {
          existing.rkId = rkId || existing.rkId;
          existing.detailKey = docKey;
          if (hasPhoto) existing.photoKey = docKey;
          existing.course = course;
          existing.type = type;
          existing.app = app;
          existing.servings = servings;
          existing.source = "RecipeKeeper";
          if (ingredients.length > 0) existing.ingredients = ingredients;
          updated++;
        } else {
          skipped++;
        }
      } else {
        const newMeal = {
          id: makeCleanMealId(),
          rkId,
          detailKey: docKey,
          photoKey: hasPhoto ? docKey : "",
          name, course, type, app,
          source: "RecipeKeeper",
          count: 0, servings, ingredients,
          portionUnit: detectUnitRecipeName(name) ? "tarte" : null
        };
        meals.push(newMeal);
        if (rkId) existingByRkId.set(rkId, newMeal);
        existingByExact.set(exactKey, newMeal);
        existingByFuzzy.set(fuzzyKey, newMeal);
        added++;
      }

      if ((i + 1) % 25 === 0) {
        status.textContent = `Import en cours : ${i + 1} / ${nodes.length} recettes…`;
      }
    }

    saveMeals();
    renderAll();
    status.textContent = `✅ Terminé : ${added} ajoutée(s), ${updated} mise(s) à jour, ${skipped} ignorée(s) • ${photosSaved} photo(s) sur Firebase.`;
  } catch (err) {
    status.textContent = `❌ Erreur : ${err.message}`;
  }
  event.target.value = "";
}
