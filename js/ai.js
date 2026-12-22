let _preferredModel = safeStorage.getItem("g1_geminiModel") || "";
let _aiSortItems = null;
let _aiSortAffShown = [];
let _aiSortFusShown = [];
let _aiSortStockShown = [];
window.lastPhotoResults = null;
window._lastAiRecipeAdaptation = null;
window._lastAiErrors = [];
window._lastAiDurationMs = 0;

const GEMINI_MODELS_ORDER = ["gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-flash-latest"];

function getGeminiKey() {
  const raw = safeStorage.getItem("g1_geminiKey") || "";
  return String(raw).trim().replace(/^["']|["']$/g, "");
}

function saveGeminiKey() {
  const v = (document.getElementById("gemini-key-input")?.value || "").trim().replace(/^["']|["']$/g, "");
  if (!v) { notify("Collez d'abord votre clé API Gemini."); return; }
  safeStorage.setItem("g1_geminiKey", v);
  safeStorage.removeItem("g1_geminiModel");
  _preferredModel = "";
  updateAiStatus();
  const st = document.getElementById("ai-test-status");
  if (st) st.textContent = "Clé enregistrée. Cliquez sur « Tester » pour vérifier.";
  notify("🤖 Clé IA enregistrée sur cet appareil.");
}

function updateAiStatus() {
  const el = document.getElementById("ai-status");
  const box = document.getElementById("ai-config-box");
  const k = getGeminiKey();
  if (el) {
    el.textContent = k ? "Clé enregistrée ✓" : "Non configuré";
    el.className = k
      ? "text-xs font-bold px-3 py-1 rounded-full bg-emerald-50 text-emerald-700"
      : "text-xs font-bold px-3 py-1 rounded-full bg-stone-100 text-stone-600";
  }
  if (box && !k) box.classList.remove("hidden");
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function callGemini(parts) {
  const key = getGeminiKey();
  if (!key) throw new Error("Clé API manquante (Réglages → Assistant IA).");

  const hasMedia = Array.isArray(parts) && parts.some(p => p && p.inline_data);
  const timeoutMs = hasMedia ? 30000 : 10000;

  const ordered = (_preferredModel && GEMINI_MODELS_ORDER.includes(_preferredModel))
    ? [_preferredModel, ...GEMINI_MODELS_ORDER.filter(m => m !== _preferredModel)]
    : [...GEMINI_MODELS_ORDER];

  const errors = [];
  window._lastAiErrors = errors;

  for (const model of ordered) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`;
    const configs = [
      { temperature: 0.1, response_mime_type: "application/json" },
      { temperature: 0.1 }
    ];

    for (let ci = 0; ci < configs.length; ci++) {
      const t0 = performance.now();
      try {
        const resp = await fetchWithTimeout(
          url,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{ parts }],
              generationConfig: configs[ci]
            })
          },
          timeoutMs
        );

        if (!resp.ok) {
          const err = await resp.json().catch(() => ({}));
          const msg = err?.error?.message || `HTTP ${resp.status}`;
          errors.push(`${model} (${resp.status}) : ${msg}`);

          if (resp.status === 401 || resp.status === 403 || /api[_ ]?key/i.test(msg)) {
            throw new Error(`Clé API refusée (${resp.status}) : ${msg}`);
          }
          if (resp.status === 400 && ci === 0) continue;
          break;
        }

        const data = await resp.json();
        const txt = (data?.candidates?.[0]?.content?.parts || [])
          .filter(p => !p.thought && typeof p.text === "string")
          .map(p => p.text)
          .join("");

        if (txt) {
          window._lastAiDurationMs = Math.round(performance.now() - t0);
          _preferredModel = model;
          safeStorage.setItem("g1_geminiModel", model);
          return txt;
        }
        errors.push(`${model} : réponse vide`);
        break;
      } catch (e) {
        if (/Clé API refusée/i.test(e.message)) throw e;
        if (e.name === "AbortError") {
          errors.push(`${model} : délai dépassé (> ${Math.round(timeoutMs / 1000)} s)`);
        } else {
          errors.push(`${model} : ${e.message}`);
        }
        break;
      }
    }
  }
  throw new Error(errors.length ? errors.join(" | ") : "Échec de l'appel Gemini.");
}

async function testGeminiKey() {
  const st = document.getElementById("ai-test-status");
  if (st) st.textContent = "Test en cours…";
  _preferredModel = "";
  safeStorage.removeItem("g1_geminiModel");
  try {
    await callGemini([{ text: 'Réponds uniquement {"ok":true}' }]);
    const secs = (window._lastAiDurationMs / 1000).toFixed(1).replace(".", ",");
    const skipped = window._lastAiErrors.length
      ? ` — ignorés : ${window._lastAiErrors.join(" | ")}`
      : "";
    if (st) st.textContent = `✅ Clé valide (${_preferredModel} en ${secs} s)${skipped}`;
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

// ==================== V1.1-C : RAPPROCHEMENT TICKET DE CAISSE / FACTURE DRIVE IA ====================
let _receiptFileB64 = null;
let _receiptFileMime = "image/jpeg";
let _receiptState = null;

function openReceiptModal() {
  if (!getGeminiKey()) {
    notify("Configurez d'abord votre clé API Gemini dans Réglages.");
    switchTab("settings");
    return;
  }
  const modal = document.getElementById("receipt-modal");
  if (!modal) return;
  modal.classList.remove("hidden");

  const checkedCount = shoppingList.filter(i => i.checked).length;
  const uncheckedCount = shoppingList.filter(i => !i.checked).length;
  const ctxEl = document.getElementById("receipt-context-info");
  if (ctxEl) {
    ctxEl.innerHTML = checkedCount
      ? `✅ <strong>${checkedCount}</strong> article(s) coché(s) (déjà passés en stock) • ${uncheckedCount} non coché(s)`
      : `ℹ️ Aucun article coché pour l'instant (${uncheckedCount} en liste) — l'IA pourra quand même relever les prix et repérer la nourriture hors-liste.`;
  }
}

function closeReceiptModal() {
  document.getElementById("receipt-modal")?.classList.add("hidden");
}

function handleReceiptFileSelect(ev) {
  const file = ev.target.files && ev.target.files[0];
  if (!file) return;
  ev.target.value = "";

  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name || "");
  const st = document.getElementById("receipt-file-status");
  const prev = document.getElementById("receipt-preview");
  const btn = document.getElementById("btn-analyze-receipt");

  if (isPdf) {
    const reader = new FileReader();
    reader.onload = e2 => {
      const b64 = String(e2.target.result || "").split(",")[1];
      if (!b64) { notify("Impossible de lire ce PDF."); return; }
      _receiptFileB64 = b64;
      _receiptFileMime = "application/pdf";
      prev?.classList.add("hidden");
      if (st) st.textContent = `📄 Facture PDF prête : ${file.name}`;
      btn?.classList.remove("hidden");
    };
    reader.readAsDataURL(file);
  } else {
    _receiptFileMime = "image/jpeg";
    compressImageFile(file, 1400, b64 => {
      _receiptFileB64 = b64;
      if (prev) {
        prev.src = "data:image/jpeg;base64," + b64;
        prev.classList.remove("hidden");
      }
      if (st) st.textContent = `📷 Ticket prêt (${file.name || "photo"})`;
      btn?.classList.remove("hidden");
    });
  }
}

async function analyzeReceiptWithAi() {
  if (!_receiptFileB64) { notify("Ajoutez d'abord une photo de ticket ou une facture PDF."); return; }
  const btn = document.getElementById("btn-analyze-receipt");
  const body = document.getElementById("receipt-review-body");
  const footer = document.getElementById("receipt-modal-footer");
  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin mr-1"></i> Analyse…'; }
  if (footer) footer.classList.add("hidden");
  if (body) {
    body.innerHTML = '<div class="text-xs text-fuchsia-700 font-bold text-center py-10"><i class="fas fa-spinner fa-spin mr-1.5"></i> Lecture du ticket et rapprochement avec vos articles cochés…</div>';
  }

  const checkedItems = shoppingList.filter(it => it.checked);
  const uncheckedItems = shoppingList.filter(it => !it.checked);
  const checkedLines = checkedItems.length
    ? checkedItems.map((it, i) => `${i} | ${it.name} | ${it.qty} ${it.unit} | ${it.store}`).join("\n")
    : "(aucun article coché)";
  const uncheckedLines = uncheckedItems.length
    ? uncheckedItems.slice(0, 60).map(it => `- ${it.name} (${it.qty} ${it.unit})`).join("\n")
    : "(aucun)";
  const locIds = stockLocations.map(l => l.id).join(", ");

  const prompt = `Tu analyses un ticket de caisse ou une facture Drive (supermarché français) après les courses.
CONTEXTE IMPORTANT :
Les articles COCHÉS ci-dessous ont DÉJÀ été rangés automatiquement dans le stock pendant les courses.
Il ne faut donc PAS les ré-ajouter au stock, sauf s'il y a eu un REMPLACEMENT / VARIANTE au magasin.

ARTICLES COCHÉS DANS LA LISTE (index | nom | quantité | magasin) :
${checkedLines}

AUTRES ARTICLES NON COCHÉS DE LA LISTE (pour info) :
${uncheckedLines}

CLASSE CHAQUE LIGNE DU TICKET DANS L'UN DE CES 4 BLOCS :
1. "prix_coches" : le produit du ticket correspond directement à un article COCHÉ (index i).
   Calcule "prix_unitaire" en euros ramené à l'unité de référence :
   - si l'article est en g ou kg -> prix au kg (€/kg)
   - si l'article est en ml, cl ou L -> prix au litre (€/L)
   - sinon -> prix à la pièce / paquet / boîte (€/pièce)
   Indique aussi "prix_ligne" (le montant payé sur le ticket) et "unite_prix" ("kg", "L" ou "pièce").

2. "variantes" : le produit du ticket remplace manifestement un article COCHÉ (index i) qui était en rupture ou sur lequel l'acheteur a changé d'avis (ex : "Crème 4 %" cochée mais "Crème liquide entière 30%" achetée ; "Brocolis" cochés mais "Haricots verts" achetés ; variante différente d'un même type de produit).
   Donne le vrai "nouveau_nom", "quantite", "unite" (un de : ${STOCK_UNITS.join(", ")}), "prix_unitaire", "emplacement" (un de : ${locIds}) et une courte "note".

3. "hors_liste" : UNIQUEMENT des produits ALIMENTAIRES (nourriture / boissons) présents sur le ticket qui ne correspondent à AUCUN article coché ni variante.
   EXCLURE absolument tout ce qui n'est pas alimentaire (hygiène, entretien, papeterie, sacs, consignes, remises, fidélité).
   Donne "nom" propre en français, "quantite", "unite" (un de : ${STOCK_UNITS.join(", ")}), "conditionnement" (ex: "paquet 500 g" ou null), "prix_unitaire", "emplacement" (un de : ${locIds}).

4. "ignores" : tous les articles NON alimentaires, sacs, remises, promotions, totaux ou lignes ignorées, avec la courte "raison".

Réponds STRICTEMENT avec ce JSON valide :
{
  "magasin_detecte": "Carrefour",
  "total_ticket": 84.50,
  "prix_coches": [{"i": 0, "libelle_ticket": "COURGETTE VRAC", "prix_unitaire": 2.49, "unite_prix": "kg", "prix_ligne": 1.66, "note": ""}],
  "variantes": [{"i": 1, "libelle_ticket": "CREME ENTIERE 30%", "nouveau_nom": "Crème liquide entière", "quantite": 20, "unite": "cl", "prix_unitaire": 5.50, "emplacement": "frigo", "note": "Remplace Crème 4 %"}],
  "hors_liste": [{"libelle_ticket": "YAOURT NATURE X12", "nom": "Yaourts nature", "quantite": 12, "unite": "pièce(s)", "conditionnement": "pack 12 pots", "prix_unitaire": 0.25, "emplacement": "frigo", "note": ""}],
  "ignores": [{"libelle_ticket": "LESSIVE LIQUIDE", "raison": "Non alimentaire"}]
}`;

  try {
    const txt = await callGemini([
      { text: prompt },
      { inline_data: { mime_type: _receiptFileMime || "image/jpeg", data: _receiptFileB64 } }
    ]);
    const j = parseAiJson(txt);

    const prixCoches = (Array.isArray(j.prix_coches) ? j.prix_coches : [])
      .filter(x => x && typeof x.i === "number" && checkedItems[x.i])
      .map(x => {
        const it = checkedItems[x.i];
        return {
          include: true, // Ne modifie pas le stock : uniquement les prix
          shoppingItemId: it.id,
          normKey: it.normKey,
          itemName: it.name,
          libelle: String(x.libelle_ticket || ""),
          unitPrice: parseFloat(x.prix_unitaire) > 0 ? Math.round(parseFloat(x.prix_unitaire) * 100) / 100 : (parseFloat(x.prix_ligne) || 0),
          priceUnit: String(x.unite_prix || (baseOf(it.qty, it.unit).unit === "g" ? "kg" : baseOf(it.qty, it.unit).unit === "ml" ? "L" : "pièce")),
          linePrice: parseFloat(x.prix_ligne) || null,
          note: String(x.note || "")
        };
      });

    const variantes = (Array.isArray(j.variantes) ? j.variantes : [])
      .filter(x => x && typeof x.i === "number" && checkedItems[x.i])
      .map(x => {
        const oldIt = checkedItems[x.i];
        const newName = String(x.nouveau_nom || x.libelle_ticket || "").trim();
        return {
          include: false, // Décoché par défaut : l'utilisateur valide chaque changement de stock
          shoppingItemId: oldIt.id,
          oldNormKey: oldIt.normKey,
          oldName: oldIt.name,
          oldQty: oldIt.stockAddedQty || baseOf(oldIt.qty, oldIt.unit).qty,
          oldBaseUnit: baseOf(oldIt.qty, oldIt.unit).unit,
          libelle: String(x.libelle_ticket || ""),
          newName: newName ? newName.charAt(0).toUpperCase() + newName.slice(1) : oldIt.name,
          qty: parseFloat(x.quantite) > 0 ? parseFloat(x.quantite) : oldIt.qty,
          unit: STOCK_UNITS.includes(x.unite) ? x.unite : (STOCK_UNITS.includes(oldIt.unit) ? oldIt.unit : "pièce(s)"),
          unitPrice: parseFloat(x.prix_unitaire) > 0 ? Math.round(parseFloat(x.prix_unitaire) * 100) / 100 : "",
          loc: stockLocations.some(l => l.id === x.emplacement) ? x.emplacement : guessLocation(newName),
          note: String(x.note || "")
        };
      });

    const horsListe = (Array.isArray(j.hors_liste) ? j.hors_liste : [])
      .filter(x => x && (x.nom || x.libelle_ticket))
      .map(x => {
        const nom = String(x.nom || x.libelle_ticket).trim();
        return {
          include: false, // Décoché par défaut : aucun remplissage auto du stock
          libelle: String(x.libelle_ticket || ""),
          name: nom.charAt(0).toUpperCase() + nom.slice(1),
          qty: parseFloat(x.quantite) > 0 ? parseFloat(x.quantite) : 1,
          unit: STOCK_UNITS.includes(x.unite) ? x.unite : "pièce(s)",
          variant: typeof x.conditionnement === "string" ? x.conditionnement.trim() : "",
          unitPrice: parseFloat(x.prix_unitaire) > 0 ? Math.round(parseFloat(x.prix_unitaire) * 100) / 100 : "",
          loc: stockLocations.some(l => l.id === x.emplacement) ? x.emplacement : guessLocation(nom),
          note: String(x.note || "")
        };
      });

    const ignores = (Array.isArray(j.ignores) ? j.ignores : [])
      .filter(x => x && (x.libelle_ticket || x.raison))
      .map(x => ({
        libelle: String(x.libelle_ticket || "Ligne"),
        raison: String(x.raison || "Ignoré")
      }));

    _receiptState = {
      storeDetected: String(j.magasin_detecte || ""),
      totalTicket: typeof j.total_ticket === "number" ? j.total_ticket : null,
      prixCoches,
      variantes,
      horsListe,
      ignores
    };

    renderReceiptReview();
    if (footer) footer.classList.remove("hidden");
    notify("🧾 Ticket analysé : vérifiez les 4 blocs puis validez votre sélection.");
  } catch (e) {
    if (body) body.innerHTML = `<div class="bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-700 font-bold">❌ Erreur d'analyse : ${escH(e.message)}</div>`;
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "🤖 Analyser le ticket"; }
  }
}

function toggleReceiptSectionAll(section, on) {
  if (!_receiptState || !Array.isArray(_receiptState[section])) return;
  _receiptState[section].forEach(r => { r.include = !!on; });
  renderReceiptReview();
}

function updateReceiptField(section, idx, field, val) {
  const row = _receiptState?.[section]?.[idx];
  if (!row) return;
  if (field === "include") {
    row.include = !!val;
    updateReceiptApplySummary();
    return;
  }
  if (field === "qty") {
    const n = parseFloat(val);
    if (!isNaN(n) && n > 0) row.qty = n;
  } else if (field === "unitPrice") {
    const n = parseFloat(val);
    row.unitPrice = (!isNaN(n) && n >= 0) ? Math.round(n * 100) / 100 : "";
  } else if (field === "name" || field === "newName") {
    if (String(val || "").trim()) row[field] = String(val).trim();
  } else {
    row[field] = val;
  }
}

function updateReceiptApplySummary() {
  const el = document.getElementById("receipt-apply-summary");
  if (!el || !_receiptState) return;
  const nPrix = _receiptState.prixCoches.filter(r => r.include).length;
  const nVar = _receiptState.variantes.filter(r => r.include).length;
  const nHors = _receiptState.horsListe.filter(r => r.include).length;
  el.innerHTML = `Sélection : <strong class="text-emerald-700">${nPrix} prix</strong> • <strong class="text-amber-700">${nVar} remplacement(s) stock</strong> • <strong class="text-cyan-700">${nHors} ajout(s) hors-liste</strong>`;
}

function renderReceiptReview() {
  const body = document.getElementById("receipt-review-body");
  if (!body || !_receiptState) return;
  const { storeDetected, totalTicket, prixCoches, variantes, horsListe, ignores } = _receiptState;

  const headerInfo = (storeDetected || totalTicket !== null)
    ? `<div class="flex flex-wrap items-center justify-between gap-2 bg-white border border-fuchsia-200 rounded-xl px-3 py-2 text-xs">
        <span class="font-extrabold text-stone-800">${storeDetected ? `🏪 ${escH(storeDetected)}` : "🧾 Ticket détecté"}</span>
        ${totalTicket !== null ? `<span class="font-black text-fuchsia-700">Total ticket : ${totalTicket.toFixed(2)} €</span>` : ""}
      </div>`
    : "";

  // Bloc 1 : Prix seuls sur articles déjà cochés
  const blk1 = `
    <div class="space-y-1.5">
      <div class="flex items-center justify-between gap-2">
        <span class="text-[11px] font-black uppercase text-emerald-700">1. 💶 Articles déjà cochés → Prix uniquement (${prixCoches.length})</span>
        ${prixCoches.length ? `<div class="flex gap-1"><button type="button" onclick="toggleReceiptSectionAll('prixCoches', true)" class="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-100 text-emerald-800">Tout</button><button type="button" onclick="toggleReceiptSectionAll('prixCoches', false)" class="text-[10px] font-bold px-2 py-0.5 rounded bg-stone-200 text-stone-600">Aucun</button></div>` : ""}
      </div>
      ${prixCoches.length ? prixCoches.map((r, i) => `
        <div class="flex flex-wrap items-center gap-2 bg-white border border-emerald-200 rounded-xl p-2 text-xs">
          <input type="checkbox" ${r.include ? "checked" : ""} onchange="updateReceiptField('prixCoches', ${i}, 'include', this.checked)" class="w-4 h-4 accent-emerald-600 shrink-0">
          <div class="flex-1 min-w-[130px]">
            <div class="font-extrabold text-stone-900">${escH(r.itemName)}</div>
            <div class="text-[10px] text-stone-400">Ticket : ${escH(r.libelle)}${r.linePrice ? ` (${r.linePrice.toFixed(2)} €)` : ""} • <span class="text-emerald-700 font-semibold">prix seul, stock inchangé</span></div>
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <input type="number" step="0.01" min="0" value="${r.unitPrice}" onchange="updateReceiptField('prixCoches', ${i}, 'unitPrice', this.value)" class="w-16 px-1.5 py-1 border border-emerald-300 rounded-lg text-xs font-black text-center bg-emerald-50/40">
            <span class="text-[10px] font-bold text-stone-500">€/${escH(r.priceUnit)}</span>
          </div>
        </div>`).join("") : '<p class="text-[11px] text-stone-400 italic bg-white rounded-xl p-2.5 border border-stone-200">Aucun article coché rapproché sur ce ticket.</p>'}
    </div>`;

  // Bloc 2 : Variantes & remplacements (décoché par défaut)
  const blk2 = `
    <div class="space-y-1.5">
      <div class="flex items-center justify-between gap-2">
        <span class="text-[11px] font-black uppercase text-amber-700">2. 🔄 Variantes &amp; remplacements détectés (${variantes.length})</span>
        ${variantes.length ? `<div class="flex gap-1"><button type="button" onclick="toggleReceiptSectionAll('variantes', true)" class="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-900">Tout</button><button type="button" onclick="toggleReceiptSectionAll('variantes', false)" class="text-[10px] font-bold px-2 py-0.5 rounded bg-stone-200 text-stone-600">Aucun</button></div>` : ""}
      </div>
      ${variantes.length ? variantes.map((r, i) => `
        <div class="bg-amber-50/50 border border-amber-300 rounded-xl p-2.5 space-y-1.5 text-xs">
          <div class="flex items-start gap-2">
            <input type="checkbox" ${r.include ? "checked" : ""} onchange="updateReceiptField('variantes', ${i}, 'include', this.checked)" class="w-4 h-4 mt-0.5 accent-amber-600 shrink-0">
            <div class="flex-1 min-w-0">
              <div class="text-[11px] text-stone-600">Coché : <strong class="line-through text-stone-500">${escH(r.oldName)}</strong> → Remplacer dans le stock par :</div>
              ${r.note ? `<div class="text-[10px] text-amber-800 font-semibold">${escH(r.note)} (${escH(r.libelle)})</div>` : `<div class="text-[10px] text-stone-400">Ticket : ${escH(r.libelle)}</div>`}
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-1.5 pl-6">
            <input type="text" value="${escH(r.newName)}" onchange="updateReceiptField('variantes', ${i}, 'newName', this.value)" class="flex-1 min-w-[120px] px-2 py-1 border border-stone-200 rounded-lg text-xs font-bold bg-white">
            <input type="number" step="0.1" min="0.1" value="${r.qty}" onchange="updateReceiptField('variantes', ${i}, 'qty', this.value)" class="w-14 px-1.5 py-1 border border-stone-200 rounded-lg text-xs font-black text-center bg-white">
            <select onchange="updateReceiptField('variantes', ${i}, 'unit', this.value)" class="px-1.5 py-1 border border-stone-200 rounded-lg text-[11px] bg-white">${STOCK_UNITS.map(u => `<option value="${escH(u)}" ${r.unit === u ? "selected" : ""}>${escH(u)}</option>`).join("")}</select>
            <select onchange="updateReceiptField('variantes', ${i}, 'loc', this.value)" class="px-1.5 py-1 border border-stone-200 rounded-lg text-[11px] bg-white">${stockLocations.map(l => `<option value="${escH(l.id)}" ${r.loc === l.id ? "selected" : ""}>${l.icon} ${escH(l.label)}</option>`).join("")}</select>
            <input type="number" step="0.01" min="0" value="${r.unitPrice}" placeholder="€" onchange="updateReceiptField('variantes', ${i}, 'unitPrice', this.value)" class="w-14 px-1.5 py-1 border border-stone-200 rounded-lg text-xs font-bold text-center bg-white" title="Prix unitaire €">
          </div>
        </div>`).join("") : '<p class="text-[11px] text-stone-400 italic bg-white rounded-xl p-2.5 border border-stone-200">Aucune variante ou remplacement détecté.</p>'}
    </div>`;

  // Bloc 3 : Achats alimentaires hors-liste (strictement nourriture, décoché par défaut)
  const blk3 = `
    <div class="space-y-1.5">
      <div class="flex items-center justify-between gap-2">
        <span class="text-[11px] font-black uppercase text-cyan-800">3. 🛒 Nourriture hors-liste (${horsListe.length}) — cochez ce que vous voulez ajouter au stock</span>
        ${horsListe.length ? `<div class="flex gap-1 shrink-0"><button type="button" onclick="toggleReceiptSectionAll('horsListe', true)" class="text-[10px] font-bold px-2 py-0.5 rounded bg-cyan-100 text-cyan-800">Tout</button><button type="button" onclick="toggleReceiptSectionAll('horsListe', false)" class="text-[10px] font-bold px-2 py-0.5 rounded bg-stone-200 text-stone-600">Aucun</button></div>` : ""}
      </div>
      ${horsListe.length ? horsListe.map((r, i) => `
        <div class="bg-white border border-cyan-200 rounded-xl p-2 space-y-1.5 text-xs">
          <div class="flex flex-wrap items-center gap-1.5">
            <input type="checkbox" ${r.include ? "checked" : ""} onchange="updateReceiptField('horsListe', ${i}, 'include', this.checked)" class="w-4 h-4 accent-cyan-600 shrink-0">
            <input type="text" value="${escH(r.name)}" onchange="updateReceiptField('horsListe', ${i}, 'name', this.value)" class="flex-1 min-w-[120px] px-2 py-1 border border-stone-200 rounded-lg text-xs font-bold">
            <input type="number" step="0.1" min="0.1" value="${r.qty}" onchange="updateReceiptField('horsListe', ${i}, 'qty', this.value)" class="w-14 px-1.5 py-1 border border-stone-200 rounded-lg text-xs font-black text-center">
            <select onchange="updateReceiptField('horsListe', ${i}, 'unit', this.value)" class="px-1.5 py-1 border border-stone-200 rounded-lg text-[11px] bg-white">${STOCK_UNITS.map(u => `<option value="${escH(u)}" ${r.unit === u ? "selected" : ""}>${escH(u)}</option>`).join("")}</select>
            <select onchange="updateReceiptField('horsListe', ${i}, 'loc', this.value)" class="px-1.5 py-1 border border-stone-200 rounded-lg text-[11px] bg-white">${stockLocations.map(l => `<option value="${escH(l.id)}" ${r.loc === l.id ? "selected" : ""}>${l.icon} ${escH(l.label)}</option>`).join("")}</select>
            <input type="number" step="0.01" min="0" value="${r.unitPrice}" placeholder="€" onchange="updateReceiptField('horsListe', ${i}, 'unitPrice', this.value)" class="w-14 px-1.5 py-1 border border-stone-200 rounded-lg text-xs font-bold text-center" title="Prix unitaire €">
          </div>
          ${r.libelle ? `<div class="text-[10px] text-stone-400 pl-6">Ticket : ${escH(r.libelle)}${r.variant ? ` • ${escH(r.variant)}` : ""}</div>` : ""}
        </div>`).join("") : '<p class="text-[11px] text-stone-400 italic bg-white rounded-xl p-2.5 border border-stone-200">Aucun achat alimentaire hors-liste détecté.</p>'}
    </div>`;

  // Bloc 4 : Ignorés automatiquement (replié)
  const blk4 = ignores.length ? `
    <details class="bg-stone-100 border border-stone-200 rounded-xl p-2.5 text-xs">
      <summary class="font-bold text-stone-500 cursor-pointer select-none">4. 🚫 Ignorés automatiquement (${ignores.length} — non-alimentaire, remises, sacs)</summary>
      <div class="mt-2 space-y-1 text-[11px] text-stone-500">
        ${ignores.map(x => `<div class="flex justify-between gap-2 border-t border-stone-200/70 pt-1"><span>${escH(x.libelle)}</span><span class="italic text-stone-400 shrink-0">${escH(x.raison)}</span></div>`).join("")}
      </div>
    </details>` : "";

  body.innerHTML = headerInfo + blk1 + blk2 + blk3 + blk4;
  updateReceiptApplySummary();
}

function addFoodItemToStockFromReceipt(name, qtyRaw, unitRaw, loc, variant = "") {
  const b = baseOf(qtyRaw, unitRaw);
  const normKey = normalizeIngredientKey(name);
  const ex = stock.find(s => s.normKey === normKey && s.unit === b.unit && (s.loc || "frigo") === loc);
  if (ex) {
    ex.qty = Math.round((ex.qty + b.qty) * 10) / 10;
    if (!ex.packSize) ex.packCount = ex.qty;
  } else {
    let qty = b.qty, unit = b.unit;
    let packFields = variant ? { variant } : {};
    const pv = variant ? parseVariantPack(variant) : null;
    if (pv) {
      const pb = baseOf(pv.size, pv.sizeUnit);
      const countable = !BASE_UNITS.includes(b.unit);
      const packCount = Math.round((countable ? b.qty : b.qty / pb.qty) * 10) / 10;
      qty = Math.round(packCount * pb.qty * 10) / 10;
      unit = pb.unit;
      const word = PACK_WORDS.find(w => variant.toLowerCase().startsWith(w.replace(/\(s\)$/, "")));
      packFields = { variant, packCount, packWord: word || "paquet(s)", packSize: pv.size, packSizeUnit: pv.sizeUnit };
    }
    const created = Object.assign({
      id: Date.now() + Math.random(),
      normKey,
      name: name.charAt(0).toUpperCase() + name.slice(1),
      qty, unit, loc, exp: "", locManual: true
    }, packFields);
    ensurePackFields(created);
    stock.push(created);
  }
}

function applyReceiptReview() {
  if (!_receiptState) { closeReceiptModal(); return; }
  let nPrix = 0, nVar = 0, nHors = 0;

  // 1. Prix seuls sur articles déjà cochés (zéro modification du stock)
  _receiptState.prixCoches.filter(r => r.include).forEach(r => {
    const p = parseFloat(r.unitPrice);
    if (!isNaN(p) && p >= 0) {
      itemPrices[r.normKey] = Math.round(p * 100) / 100;
      nPrix++;
    }
  });

  // 2. Variantes & remplacements dans le stock
  _receiptState.variantes.filter(r => r.include).forEach(r => {
    // Retire l'ancien produit erroné qui avait été ajouté au stock lors du cochage
    const oldIdx = stock.findIndex(s => s.normKey === r.oldNormKey && s.unit === r.oldBaseUnit);
    if (oldIdx >= 0) {
      stock[oldIdx].qty = Math.round((stock[oldIdx].qty - (parseFloat(r.oldQty) || 0)) * 10) / 10;
      if (stock[oldIdx].qty <= 0) stock.splice(oldIdx, 1);
      else if (typeof syncStockPackCountAfterDeduct === "function") syncStockPackCountAfterDeduct(stock[oldIdx]);
    }
    // Ajoute le vrai produit acheté au stock
    addFoodItemToStockFromReceipt(r.newName, r.qty, r.unit, r.loc, "");
    const newNorm = normalizeIngredientKey(r.newName);
    const p = parseFloat(r.unitPrice);
    if (!isNaN(p) && p >= 0) {
      itemPrices[newNorm] = Math.round(p * 100) / 100;
      nPrix++;
    }
    // Met aussi à jour la ligne correspondante dans shoppingList pour garder la cohérence
    const shopIt = shoppingList.find(x => String(x.id) === String(r.shoppingItemId));
    if (shopIt) {
      shopIt.name = r.newName;
      shopIt.normKey = newNorm;
      shopIt.qty = r.qty;
      shopIt.unit = r.unit;
      shopIt.stockAddedQty = baseOf(r.qty, r.unit).qty;
    }
    nVar++;
  });

  // 3. Achats alimentaires hors-liste sélectionnés manuellement
  _receiptState.horsListe.filter(r => r.include).forEach(r => {
    addFoodItemToStockFromReceipt(r.name, r.qty, r.unit, r.loc, r.variant || "");
    const p = parseFloat(r.unitPrice);
    if (!isNaN(p) && p >= 0) {
      itemPrices[normalizeIngredientKey(r.name)] = Math.round(p * 100) / 100;
      nPrix++;
    }
    nHors++;
  });

  if (nPrix) saveItemPrices();
  if (nVar || nHors) saveStock();
  if (nVar) saveShoppingList();

  renderShoppingList();
  renderStockAll();
  _receiptState = null;
  closeReceiptModal();

  if (nPrix || nVar || nHors) {
    notify(`🧾 Ticket appliqué : ${nPrix} prix • ${nVar} variante(s) remplacée(s) • ${nHors} ajout(s) au stock.`);
  } else {
    notify("Aucune ligne sélectionnée : aucune modification effectuée.");
  }
}
