let editModeId = null;
let currentSort = "popular";
let currentFilter = "Tous";
let currentAppFilter = "Tous";
let currentSourceFilter = "Tous";

function detectUnitRecipeName(name) {
  return /tart(e|eflamb[ée]e)|quiche|pizza/i.test(name || "");
}
function isUnitMeal(meal) {
  return !!meal && meal.portionUnit === "tarte";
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
  const row = document.createElement("div");
  row.className = "flex gap-1 items-center ing-row";
  row.innerHTML = `
    <input type="text" placeholder="Ingrédient (nom exact)" value="${String(name).replace(/"/g, "&quot;")}" class="ing-name flex-1 min-w-0 px-2 py-1 border border-stone-200 rounded-lg text-xs bg-white">
    <input type="number" step="0.1" placeholder="Qté" value="${qty}" class="ing-qty w-14 px-1.5 py-1 border border-stone-200 rounded-lg text-xs font-bold text-center bg-white">
    <select class="ing-unit px-1.5 py-1 border border-stone-200 rounded-lg text-xs bg-white">
      ${["g", "kg", "ml", "cl", "L", "pièce(s)", "boîte(s)", "sachet(s)", "paquet(s)", "c. à s.", "c. à c."].map(u => `<option value="${u}" ${u === unit ? "selected" : ""}>${u}</option>`).join("")}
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

function parseIngredientLine(rawLine) {
  let txt = String(rawLine || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  txt = txt.replace(/^[☐☑✓•\-*]+\s*/, "").trim();
  if (!txt || /^(ingr[ée]dients?|pr[ée]paration|[ée]tapes?|notes?)\s*:?$/i.test(txt)) return null;

  const fracMap = { "½": "0.5", "¼": "0.25", "¾": "0.75", "⅓": "0.33", "⅔": "0.67" };
  txt = txt.replace(/[½¼¾⅓⅔]/g, m => " " + fracMap[m]);

  const match = txt.match(/^(\d+(?:[.,]\d+)?(?:\s*\/\s*\d+)?)\s*((?:kg|mg|ml|cl|dl|l|g)(?![a-zà-ÿ])|pi[èe]ces?\(s\)?|pi[èe]ce|bo[îi]tes?\(s\)?|sachets?\(s\)?|paquets?\(s\)?|packs?\(s\)?|flacons?\(s\)?|c\.?\s*[àa]\s*(?:s\.?|soupe)|c\.?\s*[àa]\s*c(?:\.|af[ée])?)?\s*(?:de\s+|du\s+|de\s+la\s+|de\s+l'|d')?(.+)$/i);
  if (match) {
    let qStr = match[1].replace(",", ".").trim();
    let qty = qStr.includes("/") ? (Number(qStr.split("/")[0]) / (Number(qStr.split("/")[1]) || 1)) : (parseFloat(qStr) || 1);
    let unit = (match[2] || "pièce(s)").trim();
    if (/^l$/i.test(unit)) unit = "L";
    else if (/^pi[èe]ce/i.test(unit)) unit = "pièce(s)";
    else if (/^bo[îi]te/i.test(unit)) unit = "boîte(s)";
    else if (/^sachet/i.test(unit)) unit = "sachet(s)";
    else if (/^paquet/i.test(unit)) unit = "paquet(s)";
    else if (/^pack/i.test(unit)) unit = "pack(s)";
    else if (/^flacon/i.test(unit)) unit = "flacon(s)";
    else if (/^c\.?\s*[àa]\s*s/i.test(unit) || /soupe/i.test(unit)) unit = "c. à s.";
    else if (/^c\.?\s*[àa]\s*c/i.test(unit) || /caf[ée]/i.test(unit)) unit = "c. à c.";
    const name = match[3].trim();
    return name ? { name, qty: Math.round(qty * 100) / 100, unit } : null;
  }
  return { name: txt, qty: 1, unit: "pièce(s)" };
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

function handleMealSubmit() {
  const name = document.getElementById("new-meal-name").value.trim();
  if (!name) return;
  const type = document.getElementById("new-meal-type").value;
  const app = document.getElementById("new-meal-app").value;
  const servings = Math.max(1, parseInt(document.getElementById("new-meal-servings").value) || 5);
  const ingredients = collectIngredientsFromEditor();
  const isUnit = document.getElementById("new-meal-unit").checked;

  if (editModeId) {
    const idx = meals.findIndex(m => m.id === editModeId);
    if (idx >= 0) {
      meals[idx] = {
        ...meals[idx],
        name, type, app, servings, ingredients,
        count: parseInt(document.getElementById("new-meal-count").value) || 0,
        portionUnit: isUnit ? "tarte" : null
      };
    }
    cancelEdit();
  } else {
    meals.push({
      id: Date.now() + Math.random(),
      name, type, app, source: "Perso", servings, ingredients,
      count: 0, portionUnit: isUnit ? "tarte" : null
    });
  }
  saveMeals();
  document.getElementById("new-meal-name").value = "";
  resetIngredientEditor();
  renderAll();
}

function startEdit(id) {
  const m = meals.find(x => x.id === id);
  if (!m) return;
  editModeId = id;
  document.getElementById("form-title").innerHTML = '<i class="fas fa-edit mr-2 text-orange-500"></i> Modifier le plat';
  document.getElementById("new-meal-name").value = m.name;
  document.getElementById("new-meal-type").value = m.type;
  document.getElementById("new-meal-app").value = m.app;
  document.getElementById("new-meal-servings").value = m.servings || 5;
  document.getElementById("new-meal-count").value = m.count || 0;
  document.getElementById("new-meal-unit").checked = m.portionUnit === "tarte";
  document.getElementById("new-meal-servings-unit").textContent = m.portionUnit === "tarte" ? "🥧" : "p";
  resetIngredientEditor(m.ingredients || []);
  document.getElementById("freq-field").classList.remove("hidden");
  document.getElementById("btn-cancel-edit").classList.remove("hidden");
  switchTab("library");
}

function cancelEdit() {
  editModeId = null;
  document.getElementById("form-title").innerHTML = '<i class="fas fa-plus-circle mr-2 text-orange-500"></i> Nouveau Plat / Complément';
  document.getElementById("new-meal-name").value = "";
  document.getElementById("new-meal-servings").value = 5;
  document.getElementById("new-meal-unit").checked = false;
  document.getElementById("new-meal-servings-unit").textContent = "p";
  resetIngredientEditor();
  document.getElementById("freq-field").classList.add("hidden");
  document.getElementById("btn-cancel-edit").classList.add("hidden");
}

function deleteMealFromList(id) {
  if (!confirm("Supprimer ce plat de la bibliothèque ?")) return;
  meals = meals.filter(m => m.id !== id);
  saveMeals();
  renderAll();
}

function setFilter(f) { currentFilter = f; renderMealList(); }
function setAppFilter(a) { currentAppFilter = a; renderMealList(); }
function setSourceFilter(s) { currentSourceFilter = s; renderMealList(); }
function setSort(s) { currentSort = s; renderMealList(); }

function renderMealList() {
  const container = document.getElementById("meal-list");
  if (!container) return;
  const q = (document.getElementById("search-meal")?.value || "").toLowerCase();
  let filtered = meals;
  if (currentSourceFilter !== "Tous") filtered = filtered.filter(m => (m.source || "Perso") === currentSourceFilter);
  if (currentFilter !== "Tous") filtered = filtered.filter(m => m.type === currentFilter);
  if (currentAppFilter !== "Tous") filtered = filtered.filter(m => m.app === currentAppFilter);
  if (q) filtered = filtered.filter(m => (m.name || "").toLowerCase().includes(q) || (m.ingredients || []).some(i => (i.name || "").toLowerCase().includes(q)));

  document.getElementById("meal-count").textContent = filtered.length;
  const sorted = [...filtered].sort((a, b) => currentSort === "alpha" ? (a.name || "").localeCompare(b.name || "") : (b.count || 0) - (a.count || 0));

  container.innerHTML = sorted.map(meal => {
    const c = APP_COLORS[meal.app] || "stone";
    const ingCount = (meal.ingredients || []).length;
    const isRK = meal.source === "RecipeKeeper";
    const photo = mealPhotos[normalizeTitleKey(meal.name)];
    const unitTag = isUnitMeal(meal) ? `<span class="text-[9px] px-1.5 py-0.5 bg-orange-100 text-orange-700 rounded font-black">🥧</span>` : "";
    return `
      <div class="p-3 rounded-xl border ${isRK ? "border-purple-200 bg-purple-50/20" : "border-stone-200 bg-white"} hover:shadow-sm transition relative">
        <div class="flex gap-2 items-start">
          ${photo ? `<img src="${photo}" alt="" class="w-12 h-12 rounded-lg object-cover shrink-0 border border-stone-200">` : ""}
          <div class="pr-10 flex-1 min-w-0">
            <div class="text-xs font-extrabold text-stone-900 line-clamp-2 h-8">${meal.name}</div>
            <div class="text-[10px] mt-1 ${ingCount ? "text-emerald-700 font-semibold" : "text-amber-600"}">
              ${ingCount ? `✓ ${ingCount} ingr. (${meal.servings || 5}${isUnitMeal(meal) ? " 🥧" : "p"})` : "⚠ Aucun ingrédient"}
            </div>
            <div class="flex items-center justify-between pt-1.5 mt-1.5 border-t border-stone-100">
              <div class="flex items-center gap-1">
                <span class="text-[9px] px-2 py-0.5 bg-${c}-100 text-${c}-700 rounded uppercase font-black">${meal.app}</span>
                ${isRK ? `<span class="text-[9px] px-1.5 py-0.5 bg-purple-600 text-white rounded font-black">RK</span>` : ""}
                ${unitTag}
              </div>
              <span class="text-[11px] font-bold text-orange-600">★ ${meal.count || 0}</span>
            </div>
          </div>
        </div>
        <div class="absolute top-2 right-2 flex flex-col gap-1">
          <button onclick="startEdit(${meal.id})" class="p-1 text-stone-400 hover:text-orange-500"><i class="fas fa-edit text-xs"></i></button>
          <button onclick="deleteMealFromList(${meal.id})" class="p-1 text-stone-300 hover:text-red-500"><i class="fas fa-times text-xs"></i></button>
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
  const never = meals.filter(m => !(m.count > 0) && (m.ingredients || []).length > 0);
  const top = [...meals].filter(m => m.count > 0).sort((a, b) => (b.count || 0) - (a.count || 0)).slice(0, 5);
  el.innerHTML = `
    <div class="flex flex-wrap gap-4 text-xs">
      <div><span class="font-black text-stone-500 uppercase text-[10px] block mb-1">Jamais cuisinés</span>${never.length ? never.slice(0, 5).map(m => `<span class="inline-block bg-amber-50 border border-amber-200 rounded-full px-2 py-0.5 mr-1 mb-1 font-semibold text-amber-900">${m.name}</span>`).join("") : '<span class="text-stone-400">Tous testés</span>'}</div>
      <div><span class="font-black text-stone-500 uppercase text-[10px] block mb-1">Top 5 favoris</span>${top.map(m => `<span class="inline-block bg-orange-50 border border-orange-200 rounded-full px-2 py-0.5 mr-1 mb-1 font-semibold text-orange-900">${m.name} ★${m.count}</span>`).join("")}</div>
    </div>`;
}

// Import Recipe Keeper (.zip corrigé : `let zip = null` déclaré avant le if)
function compressPhotoBlobAsync(blob, maxSize = 180) {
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
        resolve(canvas.toDataURL("image/jpeg", 0.65));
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
  status.textContent = "Analyse de l'archive Recipe Keeper…";
  try {
    let htmlText = "";
    let zip = null;
    if ((file.name || "").toLowerCase().endsWith(".zip")) {
      if (typeof JSZip === "undefined") throw new Error("Module ZIP non chargé.");
      zip = await JSZip.loadAsync(file);
      const htmlFile = Object.values(zip.files).find(f => !f.dir && /\.html?$/i.test(f.name));
      if (!htmlFile) throw new Error("Aucun fichier HTML trouvé dans le ZIP.");
      htmlText = await htmlFile.async("string");
    } else {
      htmlText = await file.text();
    }

    const imageMap = {};
    if (zip) {
      const imgFiles = Object.values(zip.files).filter(f => !f.dir && /\.(jpe?g|png)$/i.test(f.name));
      for (const f of imgFiles) {
        try {
          const blob = await f.async("blob");
          const dataUrl = await compressPhotoBlobAsync(blob, 180);
          if (dataUrl) imageMap[f.name.split("/").pop()] = dataUrl;
        } catch (e) {}
      }
    }

    const doc = new DOMParser().parseFromString(htmlText, "text/html");
    let nodes = Array.from(doc.querySelectorAll('[itemtype*="Recipe"], .recipe-details, .recipe, article'));
    if (!nodes.length) nodes = [doc.body];

    const existingByKey = new Map(meals.map(m => [normalizeTitleKey(m.name), m]));
    let added = 0, skipped = 0, photosSaved = 0;

    for (const node of nodes) {
      const titleEl = node.querySelector('[itemprop="name"], h2, h3');
      if (!titleEl) continue;
      const name = titleEl.textContent.trim();
      const key = normalizeTitleKey(name);
      if (!name || !key) continue;

      const photoEl = node.querySelector("img.recipe-photo, img");
      const photoName = photoEl ? (photoEl.getAttribute("src") || "").split("/").pop() : "";
      if (photoName && imageMap[photoName] && !mealPhotos[key]) {
        await saveMealPhoto(key, imageMap[photoName]);
        photosSaved++;
      }

      if (existingByKey.has(key)) { skipped++; continue; }

      const yieldEl = node.querySelector('[itemprop="recipeYield"]');
      const servings = yieldEl ? (parseInt(yieldEl.textContent) || 5) : 5;
      const ingredients = [];
      node.querySelectorAll('[itemprop="recipeIngredient"], .recipe-ingredient, .ingredient').forEach(el => {
        const parsed = parseIngredientLine(el.textContent);
        if (parsed) ingredients.push(parsed);
      });

      const newMeal = {
        id: Date.now() + Math.random(),
        name,
        type: "Divers",
        app: /tm7|thermomix/i.test(name) ? "TM7" : /cookeo/i.test(name) ? "Cookeo" : "Classique",
        source: "RecipeKeeper",
        count: 0,
        servings,
        ingredients,
        portionUnit: detectUnitRecipeName(name) ? "tarte" : null
      };
      meals.push(newMeal);
      existingByKey.set(key, newMeal);
      added++;
    }

    saveMeals();
    renderAll();
    status.textContent = `✅ ${added} nouvelle(s) recette(s), ${skipped} déjà existante(s)${photosSaved ? ` • ${photosSaved} photo(s) envoyée(s) sur Firebase` : ""}.`;
  } catch (err) {
    status.textContent = `❌ Erreur : ${err.message}`;
  }
  event.target.value = "";
}
