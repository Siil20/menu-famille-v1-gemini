let _preferredModel = safeStorage.getItem("g1_geminiModel") || "";
let _aiSortItems = null;
let _aiSortAffShown = [];
let _aiSortFusShown = [];
let _aiSortStockShown = [];
window.lastPhotoResults = null;
window._lastAiRecipeAdaptation = null;

function getGeminiKey() { return safeStorage.getItem("g1_geminiKey") || ""; }

function saveGeminiKey() {
  const v = (document.getElementById("gemini-key-input")?.value || "").trim();
  if (!v) { notify("Collez d'abord votre clé API Gemini."); return; }
  safeStorage.setItem("g1_geminiKey", v);
  updateAiStatus();
  document.getElementById("ai-config-box")?.classList.add("hidden");
  notify("🤖 Clé IA enregistrée sur cet appareil.");
}

function updateAiStatus() {
  const el = document.getElementById("ai-status");
  if (!el) return;
  const k = getGeminiKey();
  el.textContent = k ? "Clé enregistrée ✓" : "Non configuré";
  el.className = k
    ? "text-xs font-bold px-3 py-1 rounded-full bg-emerald-50 text-emerald-700"
    : "text-xs font-bold px-3 py-1 rounded-full bg-stone-100 text-stone-600";
}

async function callGemini(parts) {
  const key = getGeminiKey();
  if (!key) throw new Error("Clé API manquante (Réglages → Assistant IA → ⚙️ Modifier).");
  const allModels = ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-flash-latest"];
  const models = _preferredModel ? [_preferredModel, ...allModels.filter(m => m !== _preferredModel)] : allModels;
  let lastMsg = "";

  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const resp = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: { temperature: 0.1, response_mime_type: "application/json" }
          })
        });
        if (resp.status === 503 || resp.status === 429) {
          lastMsg = resp.status === 429 ? "Quota temporairement atteint." : "Service surchargé, nouvelle tentative…";
          await new Promise(r => setTimeout(r, 1500));
          continue;
        }
        if (!resp.ok) {
          const err = await resp.json().catch(() => ({}));
          lastMsg = err?.error?.message || `Erreur ${resp.status}`;
          if (resp.status === 400 || resp.status === 401 || resp.status === 403) throw new Error(`Clé API refusée : ${lastMsg}`);
          break;
        }
        const data = await resp.json();
        const txt = data?.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("") || "";
        if (txt) {
          _preferredModel = model;
          safeStorage.setItem("g1_geminiModel", model);
          return txt;
        }
      } catch (e) {
        if (/Clé API refusée/i.test(e.message)) throw e;
        lastMsg = e.message;
      }
    }
  }
  throw new Error(lastMsg || "Échec de l'appel Gemini.");
}

async function testGeminiKey() {
  const st = document.getElementById("ai-test-status");
  if (st) st.textContent = "Test en cours…";
  try {
    await callGemini([{ text: 'Réponds uniquement {"ok":true}' }]);
    if (st) st.textContent = `✅ Clé valide (${_preferredModel}).`;
  } catch (e) {
    if (st) st.textContent = `❌ ${e.message}`;
  }
}

function parseAiJson(txt) {
  let t = String(txt || "").replace(/```json/gi, "").replace(/```/g, "").trim();
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) t = t.slice(a, b + 1);
  return JSON.parse(t);
}

// ==================== TRI, REGROUPEMENT & RAPPROCHEMENT STOCK PAR L'IA ====================
function closeAiSortModal() {
  document.getElementById("ai-sort-modal")?.classList.add("hidden");
}

async function runAiSort() {
  const unchecked = shoppingList.filter(it => !it.checked);
  if (!unchecked.length) { notify("Tous les articles sont cochés : rien à analyser."); return; }
  if (!getGeminiKey()) { notify("Configurez d'abord votre clé API Gemini dans Réglages."); switchTab("settings"); return; }

  const modal = document.getElementById("ai-sort-modal");
  const listEl = document.getElementById("ai-sort-list");
  const sub = document.getElementById("ai-sort-subtitle");
  modal.classList.remove("hidden");
  listEl.innerHTML = '<div class="text-xs text-stone-500 text-center py-8"><i class="fas fa-spinner fa-spin mr-1"></i> L\'IA analyse votre liste et compare avec votre stock…</div>';
  if (sub) sub.textContent = "Analyse en cours…";

  try {
    const items = unchecked.slice(0, 80);
    const listLines = items.map((it, i) => `${i} | ${it.qty} ${it.unit} | ${it.name} | ${it.store} | ${it.aisle}`).join("\n");
    const stockLines = stock.slice(0, 120).map(s => `- ${s.name} : ${fmtStockQty(s)} (${locInfo(s.loc || "frigo").label})`).join("\n") || "(stock vide)";

    const prompt = `Voici la liste de courses actuelle (index | quantité | nom | magasin | rayon) :\n${listLines}\n\n` +
      `Voici le stock actuellement disponible à la maison :\n${stockLines}\n\n` +
      `Effectue 3 analyses (tu ne modifies jamais les recettes, uniquement des propositions pour la liste de courses) :\n` +
      `1. "en_stock": détecte les articles de la liste qui correspondent déjà à un produit du stock MALGRÉ une orthographe différente ou une unité différente (ex: "Fromage râpé 150 g" vs "Fromage rape 5 pièce(s)", "Steak haché" vs "Steack haché fil 500g", "Oignons" vs stock d'oignons). Indique si on peut retirer l'article de la liste.\n` +
      `2. "affectations": corrige le magasin et/ou le rayon si clairement erroné. Enseignes disponibles : ${stores.join(", ")}. Rayons par enseigne : ${JSON.stringify(aislesConfig)}.\n` +
      `3. "fusions": propose de regrouper deux lignes de la liste UNIQUEMENT si c'est le même produit. NE FUSIONNE PAS "oignon" et "oignon rouge", ni "steak haché en vrac" et "steak haché individuel". Pour un même produit en g et en pièces (ex: tomates), tu peux proposer une fusion optionnelle avec une note claire.\n\n` +
      `Réponds STRICTEMENT avec ce JSON :\n` +
      `{"en_stock":[{"i":0,"stock_match":"Fromage rape (5 pièce(s))","note":"Déjà présent au frigo"}],"affectations":[{"i":1,"store":"Carrefour","aisle":"Fruits & Légumes"}],"fusions":[{"keep":2,"remove":5,"name":"Tomates","qty":800,"unit":"g","note":"500 g + 2 pièces ≈ 800 g"}]}`;

    const txt = await callGemini([{ text: prompt }]);
    const j = parseAiJson(txt);

    _aiSortItems = items;
    _aiSortStockShown = (Array.isArray(j.en_stock) ? j.en_stock : []).filter(x => x && typeof x.i === "number" && items[x.i]);
    _aiSortAffShown = (Array.isArray(j.affectations) ? j.affectations : []).filter(a => a && typeof a.i === "number" && items[a.i] && ((a.store && a.store !== items[a.i].store) || (a.aisle && a.aisle !== items[a.i].aisle)));
    _aiSortFusShown = (Array.isArray(j.fusions) ? j.fusions : []).filter(f => f && typeof f.keep === "number" && typeof f.remove === "number" && f.keep !== f.remove && items[f.keep] && items[f.remove]);

    const parts = [];
    if (_aiSortStockShown.length) {
      parts.push('<div class="text-[10px] font-black uppercase text-cyan-700 pt-1">🧊 Déjà en stock (cocher pour retirer de la liste de courses)</div>');
      _aiSortStockShown.forEach((x, idx) => {
        const it = _aiSortItems[x.i];
        parts.push(`<label class="flex items-start gap-2 bg-cyan-50/50 border border-cyan-200 rounded-xl px-2.5 py-2 text-[11px] cursor-pointer">
          <input type="checkbox" id="ai-stk-${idx}" checked class="accent-cyan-600 mt-0.5">
          <span class="flex-1"><strong>${escH(it.name)}</strong> (${escH(it.qty + " " + it.unit)}) ↔ <span class="text-cyan-800 font-bold">${escH(x.stock_match || "Stock")}</span>${x.note ? `<br><span class="text-stone-500">${escH(x.note)}</span>` : ""}</span>
        </label>`);
      });
    }
    if (_aiSortAffShown.length) {
      parts.push('<div class="text-[10px] font-black uppercase text-indigo-600 pt-2">📍 Magasin / rayon à corriger</div>');
      _aiSortAffShown.forEach((a, idx) => {
        const it = _aiSortItems[a.i];
        parts.push(`<label class="flex flex-wrap items-center gap-2 bg-white border border-stone-200 rounded-xl px-2.5 py-2 text-[11px] cursor-pointer">
          <input type="checkbox" id="ai-aff-${idx}" checked class="accent-indigo-600">
          <span class="font-bold flex-1 min-w-[90px]">${escH(it.name)}</span>
          <span class="text-stone-400">${escH(it.store + " / " + it.aisle)} →</span>
          <span class="font-black text-indigo-700">${escH((a.store || it.store) + " / " + (a.aisle || it.aisle))}</span>
        </label>`);
      });
    }
    if (_aiSortFusShown.length) {
      parts.push('<div class="text-[10px] font-black uppercase text-purple-600 pt-2">🔗 Regroupements optionnels (cocher uniquement ceux que vous souhaitez fusionner)</div>');
      _aiSortFusShown.forEach((f, idx) => {
        const a = _aiSortItems[f.keep], b = _aiSortItems[f.remove];
        parts.push(`<label class="flex items-start gap-2 bg-white border border-stone-200 rounded-xl px-2.5 py-2 text-[11px] cursor-pointer">
          <input type="checkbox" id="ai-fus-${idx}" class="accent-purple-600 mt-0.5">
          <span class="flex-1"><strong>${escH(f.name || a.name)}</strong> : ${escH(a.qty + " " + a.unit)} + ${escH(b.qty + " " + b.unit)} → <strong class="text-purple-700">${escH((f.qty ?? a.qty) + " " + (f.unit || a.unit))}</strong>${f.note ? `<br><span class="text-stone-400">${escH(f.note)}</span>` : ""}</span>
        </label>`);
      });
    }
    if (!parts.length) parts.push('<div class="text-xs text-stone-500 text-center py-8">Rien à corriger : votre liste est déjà bien triée et ne fait pas doublon avec votre stock 👍</div>');

    listEl.innerHTML = parts.join("");
    if (sub) sub.textContent = `${items.length} article(s) analysé(s) face à ${stock.length} produit(s) en stock.`;
  } catch (e) {
    listEl.innerHTML = `<div class="text-xs text-red-600 p-3">❌ ${escH(e.message)}</div>`;
    if (sub) sub.textContent = "L'analyse a échoué.";
  }
}

function applyAiSort() {
  if (!_aiSortItems) { closeAiSortModal(); return; }
  let nStk = 0, nAff = 0, nFus = 0;
  const removedIds = {};

  _aiSortStockShown.forEach((x, idx) => {
    if (!document.getElementById(`ai-stk-${idx}`)?.checked) return;
    const it = _aiSortItems[x.i];
    if (it) { removedIds[it.id] = true; nStk++; }
  });

  _aiSortAffShown.forEach((a, idx) => {
    if (!document.getElementById(`ai-aff-${idx}`)?.checked) return;
    const it = _aiSortItems[a.i];
    if (!it || removedIds[it.id]) return;
    if (a.store && stores.includes(a.store)) it.store = a.store;
    if (a.aisle) it.aisle = a.aisle;
    productPrefs[it.normKey] = { store: it.store, aisle: it.aisle };
    nAff++;
  });

  _aiSortFusShown.forEach((f, idx) => {
    if (!document.getElementById(`ai-fus-${idx}`)?.checked) return;
    const a = _aiSortItems[f.keep], b = _aiSortItems[f.remove];
    if (!a || !b || removedIds[a.id] || removedIds[b.id]) return;
    if (f.name) { a.name = f.name; a.normKey = normalizeIngredientKey(f.name); }
    if (f.qty != null) a.qty = parseFloat(f.qty) || a.qty;
    if (f.unit) a.unit = f.unit;
    (b.sources || []).forEach(s => { if (!a.sources.includes(s)) a.sources.push(s); });
    removedIds[b.id] = true;
    nFus++;
  });

  if (nStk || nFus) shoppingList = shoppingList.filter(it => !removedIds[it.id]);
  if (nStk || nAff || nFus) {
    saveProductPrefs();
    saveShoppingList();
    renderShoppingList();
    notify(`✅ IA appliquée : ${nStk} retiré(s) (en stock), ${nAff} affectation(s), ${nFus} fusion(s).`);
  }
  _aiSortItems = null;
  closeAiSortModal();
}

// ==================== SCANNER PHOTO / GALERIE / PDF DES COURSES → STOCK ====================
function compressImageFile(file, maxSize, cb) {
  const reader = new FileReader();
  reader.onload = ev => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      cb(canvas.toDataURL("image/jpeg", 0.8).split(",")[1]);
    };
    img.onerror = () => notify("Impossible de lire cette image.");
    img.src = ev.target.result;
  };
  reader.readAsDataURL(file);
}

function handlePhotoSelect(ev) {
  const file = ev.target.files && ev.target.files[0];
  if (!file) return;
  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name || "");
  if (isPdf) {
    const reader = new FileReader();
    reader.onload = e2 => {
      const b64 = String(e2.target.result || "").split(",")[1];
      if (!b64) { notify("Impossible de lire ce PDF."); return; }
      window._photoB64 = b64;
      window._photoMime = "application/pdf";
      document.getElementById("photo-preview")?.classList.add("hidden");
      const st = document.getElementById("photo-status");
      if (st) st.textContent = `📄 PDF prêt à analyser : ${file.name}`;
      document.getElementById("btn-analyze-photo")?.classList.remove("hidden");
    };
    reader.readAsDataURL(file);
  } else {
    window._photoMime = "image/jpeg";
    compressImageFile(file, 1024, b64 => {
      window._photoB64 = b64;
      const preview = document.getElementById("photo-preview");
      if (preview) { preview.src = "data:image/jpeg;base64," + b64; preview.classList.remove("hidden"); }
      const st = document.getElementById("photo-status");
      if (st) st.textContent = "";
      document.getElementById("btn-analyze-photo")?.classList.remove("hidden");
    });
  }
  ev.target.value = "";
}

async function analyzeFridgePhoto() {
  if (!window._photoB64) { notify("Choisissez d'abord une photo ou un PDF."); return; }
  const btn = document.getElementById("btn-analyze-photo");
  if (btn) { btn.disabled = true; btn.textContent = "🤖 Analyse en cours…"; }

  const locIds = stockLocations.map(l => l.id).join(" | ");
  const prompt = `Tu es l'assistant d'une appli française de courses. Identifie TOUS les produits alimentaires visibles (frigo, placard, ticket, drive).
Renvoie STRICTEMENT un JSON : {"produits":[{"nom":"...","quantite":1,"unite":"pièce(s)","conditionnement":null,"dlc":null,"emplacement":"frigo"}]}
Règles :
- unite = un de : pièce(s), g, kg, L, cl, pack(s), boîte(s), sachet(s), flacon(s)
- conditionnement = ex "brique 500 g", "paquet 1 kg" si visible, sinon null
- dlc = AAAA-MM-JJ si lisible, sinon null (ne devine jamais)
- emplacement = un de : ${locIds}`;

  try {
    const txt = await callGemini([
      { text: prompt },
      { inline_data: { mime_type: window._photoMime || "image/jpeg", data: window._photoB64 } }
    ]);
    const parsed = parseAiJson(txt);
    const items = Array.isArray(parsed?.produits) ? parsed.produits : [];
    if (!items.length) { notify("🤖 Aucun produit détecté."); return; }

    window.lastPhotoResults = items.map((it, idx) => ({
      id: "ai" + idx,
      include: true,
      name: String(it.nom || "Produit").trim(),
      qty: parseFloat(it.quantite) || 1,
      unit: STOCK_UNITS.includes(it.unite) ? it.unite : "pièce(s)",
      variant: typeof it.conditionnement === "string" ? it.conditionnement.trim() : "",
      exp: (typeof it.dlc === "string" && /^\d{4}-\d{2}-\d{2}$/.test(it.dlc)) ? it.dlc : "",
      loc: stockLocations.some(l => l.id === it.emplacement) ? it.emplacement : guessLocation(it.nom || "")
    }));
    renderPhotoResults();
    notify(`🤖 ${items.length} produit(s) détecté(s) — vérifiez puis appliquez.`);
  } catch (e) {
    notify("🤖 Erreur IA : " + e.message);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "🤖 Analyser la photo"; }
  }
}

function renderPhotoResults() {
  const el = document.getElementById("photo-results");
  if (!el) return;
  const list = window.lastPhotoResults;
  if (!list || !list.length) { el.innerHTML = ""; return; }

  el.innerHTML = `
    <div class="flex items-center justify-between mb-1">
      <span class="text-[11px] font-black uppercase text-fuchsia-700">🤖 Produits détectés (${list.length})</span>
      <button onclick="applyPhotoResults()" class="bg-emerald-600 text-white px-3 py-1.5 rounded-lg text-xs font-bold hover:bg-emerald-700">✅ Appliquer au stock</button>
    </div>
    ${list.map(r => `
      <div class="flex flex-wrap items-center gap-2 bg-white border border-fuchsia-100 rounded-lg px-2.5 py-1.5">
        <input type="checkbox" ${r.include ? "checked" : ""} onchange="togglePhotoItem('${r.id}')" class="w-4 h-4 accent-fuchsia-600">
        <input type="text" value="${escH(r.name)}" onchange="updatePhotoItem('${r.id}','name',this.value)" class="flex-1 min-w-[110px] px-2 py-1 border border-stone-200 rounded-lg text-xs font-bold">
        <input type="number" step="0.1" min="0" value="${r.qty}" onchange="updatePhotoItem('${r.id}','qty',this.value)" class="w-14 px-2 py-1 border border-stone-200 rounded-lg text-xs font-black text-center">
        <select onchange="updatePhotoItem('${r.id}','unit',this.value)" class="px-1.5 py-1 border border-stone-200 rounded-lg text-[11px] bg-white w-24">${STOCK_UNITS.map(u => `<option value="${escH(u)}" ${r.unit === u ? "selected" : ""}>${escH(u)}</option>`).join("")}</select>
        <input type="text" value="${escH(r.variant)}" onchange="updatePhotoItem('${r.id}','variant',this.value)" placeholder="condit." class="w-24 px-1.5 py-1 border border-stone-200 rounded-lg text-[11px]">
        <select onchange="updatePhotoItem('${r.id}','loc',this.value)" class="px-1.5 py-1 border border-stone-200 rounded-lg text-[11px] bg-white">${stockLocations.map(l => `<option value="${escH(l.id)}" ${r.loc === l.id ? "selected" : ""}>${l.icon} ${escH(l.label)}</option>`).join("")}</select>
        <input type="date" value="${r.exp || ""}" onchange="updatePhotoItem('${r.id}','exp',this.value)" class="px-1.5 py-1 border border-stone-200 rounded-lg text-[11px] bg-white">
      </div>`).join("")}`;
}

function togglePhotoItem(id) {
  const r = window.lastPhotoResults?.find(x => x.id === id);
  if (r) r.include = !r.include;
}

function updatePhotoItem(id, field, value) {
  const r = window.lastPhotoResults?.find(x => x.id === id);
  if (!r) return;
  if (field === "qty") { const q = parseFloat(value); if (!isNaN(q) && q > 0) r.qty = q; }
  else if (field === "name") { if (value.trim()) r.name = value.trim(); }
  else r[field] = value;
}

function applyPhotoResults() {
  const list = window.lastPhotoResults;
  if (!list || !list.length) return;
  let added = 0, updated = 0;

  list.filter(r => r.include).forEach(r => {
    const b = baseOf(r.qty, r.unit);
    const normKey = normalizeIngredientKey(r.name);
    const ex = stock.find(s => s.normKey === normKey && s.unit === b.unit);
    if (ex) {
      if (r.exp) ex.exp = r.exp;
      updated++;
    } else {
      let qty = b.qty, unit = b.unit;
      let packFields = r.variant ? { variant: r.variant } : {};
      const pv = r.variant ? parseVariantPack(r.variant) : null;
      if (pv) {
        const pb = baseOf(pv.size, pv.sizeUnit);
        const countable = !BASE_UNITS.includes(b.unit);
        const packCount = Math.round((countable ? b.qty : b.qty / pb.qty) * 10) / 10;
        qty = Math.round(packCount * pb.qty * 10) / 10;
        unit = pb.unit;
        const word = PACK_WORDS.find(w => r.variant.toLowerCase().startsWith(w.replace(/\(s\)$/, "")));
        packFields = { variant: r.variant, packCount, packWord: word || "paquet(s)", packSize: pv.size, packSizeUnit: pv.sizeUnit };
      }
      const created = Object.assign({ id: Date.now() + Math.random(), normKey, name: r.name.charAt(0).toUpperCase() + r.name.slice(1), qty, unit, loc: r.loc, exp: r.exp || "", locManual: false }, packFields);
      ensurePackFields(created);
      stock.push(created);
      added++;
    }
  });

  saveStock();
  window.lastPhotoResults = null;
  stockPhotoPanelOpen = false;
  renderStockAll();
  notify(`🤖 Stock mis à jour : ${added} ajouté(s), ${updated} DLC complétée(s).`);
}

// ==================== V1.1-A : IMPORT RECETTE PAR PHOTO / CAPTURE D'ÉCRAN ====================
function importRecipeFromPhoto(ev) {
  const file = ev.target.files && ev.target.files[0];
  if (!file) return;
  ev.target.value = "";
  if (!getGeminiKey()) {
    notify("Configurez d'abord votre clé API Gemini dans Réglages.");
    switchTab("settings");
    return;
  }

  const st = document.getElementById("meal-photo-import-status");
  if (st) {
    st.classList.remove("hidden");
    st.innerHTML = '<i class="fas fa-spinner fa-spin mr-1.5"></i> Lecture de la recette sur la photo…';
  }

  compressImageFile(file, 1280, async b64 => {
    const prompt = `Extrais la recette de cuisine visible sur cette photo (page de livre ou capture d'écran) en français.
Renvoie STRICTEMENT ce JSON :
{
  "nom": "Titre du plat",
  "course": "Plat principal",
  "type": "Divers",
  "app": "Classique",
  "portions": 4,
  "prepTime": "15 mins",
  "cookTime": "30 mins",
  "source": "",
  "ingredients": [{"name": "Pommes de terre", "qty": 600, "unit": "g"}],
  "directions": ["1. ...", "2. ..."],
  "notes": []
}
Règles strictes :
- course = un de : ${MEAL_COURSES.join(", ")}
- type = un de : Nouveauté, Bœuf, Viande, Volaille, Poisson, Pâtes, Légumes, Divers
- app = un de : TM7, Cookeo, Four, Poêle, Classique
- unit = un de : g, kg, ml, cl, L, pièce(s), gousse(s), tranche(s), branche(s), brin(s), boîte(s), sachet(s), paquet(s), pot(s), cube(s), c. à s., c. à c., pincée(s)
- Conserve les noms exacts d'ingrédients en français (ex: "Oignon rouge", pas juste "Oignon").`;

    try {
      const txt = await callGemini([
        { text: prompt },
        { inline_data: { mime_type: "image/jpeg", data: b64 } }
      ]);
      const j = parseAiJson(txt);

      const validTypes = ["Nouveauté", "Bœuf", "Viande", "Volaille", "Poisson", "Pâtes", "Légumes", "Divers"];
      const validApps = ["TM7", "Cookeo", "Four", "Poêle", "Classique"];

      const nameEl = document.getElementById("new-meal-name");
      if (nameEl && j.nom) nameEl.value = String(j.nom).trim();
      const courseEl = document.getElementById("new-meal-course");
      if (courseEl && MEAL_COURSES.includes(j.course)) courseEl.value = j.course;
      const typeEl = document.getElementById("new-meal-type");
      if (typeEl && validTypes.includes(j.type)) typeEl.value = j.type;
      const appEl = document.getElementById("new-meal-app");
      if (appEl && validApps.includes(j.app)) appEl.value = j.app;
      const servEl = document.getElementById("new-meal-servings");
      if (servEl && parseInt(j.portions, 10) > 0) servEl.value = parseInt(j.portions, 10);

      const isUnit = detectUnitRecipeName(j.nom || "");
      const unitCb = document.getElementById("new-meal-unit");
      if (unitCb) {
        unitCb.checked = isUnit;
        document.getElementById("new-meal-servings-unit").textContent = isUnit ? "🥧" : "p";
      }

      const ings = Array.isArray(j.ingredients)
        ? j.ingredients.filter(x => x && x.name).map(x => ({
            name: String(x.name).trim(),
            qty: parseFloat(x.qty) || 1,
            unit: String(x.unit || "pièce(s)").trim()
          }))
        : [];
      resetIngredientEditor(ings);

      const prepEl = document.getElementById("new-meal-prep");
      const cookEl = document.getElementById("new-meal-cook");
      const srcEl = document.getElementById("new-meal-source");
      const dirEl = document.getElementById("new-meal-directions");
      const notesEl = document.getElementById("new-meal-notes");
      if (prepEl) prepEl.value = j.prepTime || "";
      if (cookEl) cookEl.value = j.cookTime || "";
      if (srcEl) srcEl.value = j.source || "";
      if (dirEl) dirEl.value = Array.isArray(j.directions) ? j.directions.join("\n") : "";
      if (notesEl) notesEl.value = Array.isArray(j.notes) ? j.notes.join("\n") : "";

      if (typeof toggleMealDetailsEditor === "function") toggleMealDetailsEditor(true);

      if (st) st.textContent = `✅ Recette extraite (${ings.length} ingr.). Vérifiez les champs puis cliquez sur « Enregistrer le plat ».`;
      notify("📸 Recette pré-remplie par l'IA — vérifiez puis enregistrez.");
    } catch (e) {
      if (st) st.textContent = `❌ Erreur : ${e.message}`;
      notify("🤖 Impossible d'extraire la recette : " + e.message);
    }
  });
}

// ==================== V1.1-A (IA #5) : SUBSTITUTION & CONVERSION DANS LA FICHE RECETTE ====================
function closeRecipeAiPanel() {
  window._lastAiRecipeAdaptation = null;
  const panel = document.getElementById("recipe-ai-panel");
  if (panel) { panel.classList.add("hidden"); panel.innerHTML = ""; }
}

async function aiSubstituteIngredient(ingIdx) {
  if (!getGeminiKey()) {
    notify("Configurez d'abord votre clé API Gemini dans Réglages.");
    return;
  }
  const meal = meals.find(m => String(m.id) === String(activeRecipeMealId));
  const ing = meal?.ingredients?.[ingIdx];
  if (!meal || !ing) return;

  const panel = document.getElementById("recipe-ai-panel");
  if (!panel) return;
  panel.classList.remove("hidden");
  panel.innerHTML = `<div class="text-xs text-fuchsia-700 font-bold"><i class="fas fa-spinner fa-spin mr-1.5"></i> Recherche d'un remplacement pour « ${escH(ing.name)} » en vérifiant votre stock…</div>`;
  panel.scrollIntoView({ behavior: "smooth", block: "nearest" });

  const ratio = activeRecipeServings / (meal.servings || 5);
  const scaledQty = Math.round((parseFloat(ing.qty) || 1) * ratio * 100) / 100;
  const otherIngs = (meal.ingredients || []).map(x => `${x.qty} ${x.unit} ${x.name}`).join(", ");
  const stockLines = stock.slice(0, 120).map(s => `${s.name} (${fmtStockQty(s)})`).join(", ") || "stock vide";

  const prompt = `Recette : "${meal.name}" (appareil : ${meal.app || "Classique"}).
Ingrédient manquant à remplacer : ${scaledQty} ${ing.unit} de ${ing.name}.
Autres ingrédients de la recette : ${otherIngs}.
Stock actuellement disponible à la maison : ${stockLines}.

Propose 2 à 3 remplacements culinaires réalistes en français. Priorise ce qui est déjà dans le stock de la maison s'il y a un bon substitut, sinon propose les meilleurs équivalents classiques.
Réponds STRICTEMENT en JSON :
{"substitutions":[{"remplacement":"...","quantite":"...","en_stock":true,"conseil":"..."}]}`;

  try {
    const txt = await callGemini([{ text: prompt }]);
    const j = parseAiJson(txt);
    const subs = Array.isArray(j.substitutions) ? j.substitutions : [];
    if (!subs.length) throw new Error("Aucune suggestion trouvée.");

    panel.innerHTML = `
      <div class="flex items-center justify-between gap-2 pb-1.5 border-b border-fuchsia-200">
        <span class="text-xs font-black text-fuchsia-800">🔄 Remplacer « ${escH(ing.name)} » (${escH(String(scaledQty).replace(".", ","))} ${escH(ing.unit)})</span>
        <button type="button" onclick="closeRecipeAiPanel()" class="text-xs font-bold text-stone-400 hover:text-stone-700">✕</button>
      </div>
      <div class="space-y-1.5 pt-1">
        ${subs.map(s => `
          <div class="bg-white rounded-xl border ${s.en_stock ? "border-cyan-300" : "border-stone-200"} p-2.5 text-xs space-y-0.5">
            <div class="flex flex-wrap items-center gap-1.5 font-extrabold text-stone-900">
              <span>${escH(s.remplacement)}</span>
              ${s.quantite ? `<span class="text-orange-600">(${escH(s.quantite)})</span>` : ""}
              ${s.en_stock ? `<span class="px-1.5 py-0.5 rounded-full bg-cyan-100 text-cyan-800 text-[10px] font-black">🧊 En stock</span>` : ""}
            </div>
            ${s.conseil ? `<div class="text-[11px] text-stone-600">${escH(s.conseil)}</div>` : ""}
          </div>`).join("")}
      </div>`;
  } catch (e) {
    panel.innerHTML = `<div class="flex items-center justify-between text-xs text-red-600"><span>❌ ${escH(e.message)}</span><button type="button" onclick="closeRecipeAiPanel()" class="font-bold">✕</button></div>`;
  }
}

async function aiConvertRecipeAppliance(targetApp) {
  if (!targetApp) return;
  if (!getGeminiKey()) {
    notify("Configurez d'abord votre clé API Gemini dans Réglages.");
    return;
  }
  const meal = meals.find(m => String(m.id) === String(activeRecipeMealId));
  if (!meal) return;

  const panel = document.getElementById("recipe-ai-panel");
  if (!panel) return;
  panel.classList.remove("hidden");
  panel.innerHTML = `<div class="text-xs text-fuchsia-700 font-bold"><i class="fas fa-spinner fa-spin mr-1.5"></i> Adaptation de « ${escH(meal.name)} » pour <strong>${escH(targetApp)}</strong>…</div>`;
  panel.scrollIntoView({ behavior: "smooth", block: "nearest" });

  const ratio = activeRecipeServings / (meal.servings || 5);
  const ingsList = (meal.ingredients || []).map(i => `${Math.round((parseFloat(i.qty) || 1) * ratio * 100) / 100} ${i.unit} ${i.name}`).join("\n");
  const curDirs = (activeRecipeDetail?.directions || []).join("\n") || "(aucune étape enregistrée, génère des étapes claires à partir des ingrédients)";

  const prompt = `Adapte cette recette pour une cuisson avec : ${targetApp} (pour ${activeRecipeServings} portions).
Plat : "${meal.name}" (appareil d'origine : ${meal.app || "Classique"}).
Ingrédients :
${ingsList}
Étapes d'origine :
${curDirs}

Consignes :
- Si ${targetApp} est "TM7" (Thermomix) : précise les durées, températures (°C ou Varoma), sens inverse si nécessaire et vitesses.
- Si ${targetApp} est "Cookeo" : précise les modes (Dorer, Cuisson sous pression, Maintien au chaud) et les temps exacts.
- Sois concis, pratique et directement exécutable en cuisine.
Réponds STRICTEMENT en JSON :
{"appareil":"${targetApp}","resume":"...","etapes":["1. ...","2. ..."],"astuce":"..."}`;

  try {
    const txt = await callGemini([{ text: prompt }]);
    const j = parseAiJson(txt);
    const steps = Array.isArray(j.etapes) ? j.etapes : [];
    if (!steps.length) throw new Error("Aucune étape générée.");

    window._lastAiRecipeAdaptation = {
      appareil: j.appareil || targetApp,
      resume: j.resume || "",
      etapes: steps,
      astuce: j.astuce || ""
    };

    const fmtStep = typeof formatStepWithTimers === "function" ? formatStepWithTimers : escH;
    panel.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-fuchsia-200">
        <span class="text-xs font-black text-fuchsia-800">⚙️ Adaptation ${escH(targetApp)} (sans modifier l'original)</span>
        <div class="flex items-center gap-1.5">
          <button type="button" onclick="saveAiAdaptationToNotes()" class="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold hover:bg-emerald-700">💾 Sauver dans les notes</button>
          <button type="button" onclick="closeRecipeAiPanel()" class="text-xs font-bold text-stone-400 hover:text-stone-700 px-1">✕</button>
        </div>
      </div>
      ${j.resume ? `<p class="text-[11px] text-fuchsia-900 font-semibold">${escH(j.resume)}</p>` : ""}
      <div class="space-y-2 text-xs text-stone-800 leading-relaxed bg-white rounded-xl border border-fuchsia-100 p-3">
        ${steps.map(s => `<p>${fmtStep(s)}</p>`).join("")}
      </div>
      ${j.astuce ? `<p class="text-[11px] text-stone-600 italic">💡 ${escH(j.astuce)}</p>` : ""}`;
  } catch (e) {
    panel.innerHTML = `<div class="flex items-center justify-between text-xs text-red-600"><span>❌ ${escH(e.message)}</span><button type="button" onclick="closeRecipeAiPanel()" class="font-bold">✕</button></div>`;
  }
}

async function saveAiAdaptationToNotes() {
  const ad = window._lastAiRecipeAdaptation;
  const meal = meals.find(m => String(m.id) === String(activeRecipeMealId));
  if (!ad || !meal) return;

  const docKey = safeDocId(meal.detailKey || meal.rkId || normalizeTitleKey(meal.name));
  if (!meal.detailKey) {
    meal.detailKey = docKey;
    saveMeals();
  }
  const baseDetail = activeRecipeDetail ? { ...activeRecipeDetail } : { name: meal.name, directions: [], notes: [] };
  const existingNotes = Array.isArray(baseDetail.notes) ? [...baseDetail.notes] : [];
  existingNotes.push(`— Adaptation ${ad.appareil} (IA) —`);
  ad.etapes.forEach(s => existingNotes.push(s));
  if (ad.astuce) existingNotes.push(`Astuce : ${ad.astuce}`);
  baseDetail.notes = existingNotes;

  await saveRecipeDetail(docKey, baseDetail);
  activeRecipeDetail = baseDetail;
  window._lastAiRecipeAdaptation = null;
  renderRecipeModalContent(meal, activeRecipeDetail, false);
  notify(`💾 Adaptation ${ad.appareil} enregistrée dans les notes de la recette.`);
}
