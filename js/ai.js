// Menu Famille V1.1-final-2026-12-30 — js/ai.js
let _preferredModel = safeStorage.getItem("g1_geminiModel") || "";
let _aiSortItems = null;
let _aiSortAffShown = [];
let _aiSortFusShown = [];
let _aiSortStockShown = [];
window.lastPhotoResults = null;
window._lastAiRecipeAdaptation = null;
window._lastAiErrors = [];
window._lastAiDurationMs = 0;
window._discoveredModelsCache = null;
window._discoveredModelsAt = 0;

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
  window._discoveredModelsCache = null;
  window._discoveredModelsAt = 0;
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

function rankDiscoveredModel(name) {
  const n = name.toLowerCase();
  if (n.includes("flash-lite")) return 1;
  if (n.includes("flash") && !n.includes("latest")) return 2;
  if (n.includes("pro") && !n.includes("latest")) return 3;
  if (n.includes("latest")) return 4;
  return 5;
}

async function discoverGeminiModels(key, forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && Array.isArray(window._discoveredModelsCache) && (now - window._discoveredModelsAt) < 10 * 60 * 1000) {
    return window._discoveredModelsCache;
  }
  const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}&pageSize=100`;
  const resp = await fetchWithTimeout(url, { method: "GET" }, 8000);
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    const msg = err?.error?.message || `HTTP ${resp.status}`;
    if (resp.status === 401 || resp.status === 403 || /api[_ ]?key/i.test(msg)) {
      throw new Error(`Clé API refusée (${resp.status}) : ${msg}`);
    }
    throw new Error(`Liste des modèles indisponible (${resp.status}) : ${msg}`);
  }
  const data = await resp.json();
  const excludeRe = /(embedding|imagen|veo|tts|audio|live|aqa|robotics|computer-use|deep-research|nano-banana|whisper|transcribe|lyria|gemma|medgemma|bison|gecko|learnlm|preview-tts|exp-)/i;
  const legacySkipRe = /^(gemini-1\.|gemini-2\.0-flash$|gemini-2\.5-flash$)/i;

  const list = (Array.isArray(data?.models) ? data.models : [])
    .filter(m => m && m.name && Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes("generateContent"))
    .map(m => String(m.name).replace(/^models\//, "").trim())
    .filter(name => /^gemini-/i.test(name) && !excludeRe.test(name) && !legacySkipRe.test(name));

  const unique = [...new Set(list)].sort((a, b) => {
    const ra = rankDiscoveredModel(a), rb = rankDiscoveredModel(b);
    if (ra !== rb) return ra - rb;
    return b.localeCompare(a); // versions plus récentes en premier
  });

  window._discoveredModelsCache = unique;
  window._discoveredModelsAt = now;
  return unique;
}

async function tryOneGeminiModel(model, parts, key, hasMedia, timeoutMs, errors) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`;
  const configs = hasMedia
    ? [
        { temperature: 0.1, response_mime_type: "application/json", maxOutputTokens: 8192 },
        { temperature: 0.1, response_mime_type: "application/json" },
        { temperature: 0.1 }
      ]
    : [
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
        if (resp.status === 400 && ci < configs.length - 1) continue;
        return { ok: false, transient: resp.status === 503 || resp.status === 429 };
      }

      const data = await resp.json();
      const candidate = data?.candidates?.[0];
      const txt = (candidate?.content?.parts || [])
        .filter(p => !p.thought && typeof p.text === "string")
        .map(p => p.text)
        .join("");

      if (txt) {
        if (candidate?.finishReason === "MAX_TOKENS") {
          errors.push(`${model} : réponse tronquée (MAX_TOKENS)`);
          if (ci === 0 && hasMedia) return { ok: false, transient: false };
        }
        return { ok: true, text: txt, durationMs: Math.round(performance.now() - t0) };
      }
      errors.push(`${model} : réponse vide`);
      return { ok: false, transient: false };
    } catch (e) {
      if (/Clé API refusée/i.test(e.message)) throw e;
      if (e.name === "AbortError") {
        errors.push(`${model} : délai dépassé (> ${Math.round(timeoutMs / 1000)} s)`);
        return { ok: false, transient: true };
      }
      errors.push(`${model} : ${e.message}`);
      return { ok: false, transient: false };
    }
  }
  return { ok: false, transient: false };
}

async function callGemini(parts, opts = {}) {
  const key = getGeminiKey();
  if (!key) throw new Error("Clé API manquante (Réglages → Assistant IA).");

  const hasMedia = Array.isArray(parts) && parts.some(p => p && p.inline_data);
  const timeoutMs = opts.timeoutMs || (hasMedia ? 60000 : 12000);
  const onStatus = typeof opts.onStatus === "function" ? opts.onStatus : null;

  const baseOrder = (_preferredModel && GEMINI_MODELS_ORDER.includes(_preferredModel))
    ? [_preferredModel, ...GEMINI_MODELS_ORDER.filter(m => m !== _preferredModel)]
    : [...GEMINI_MODELS_ORDER];

  const errors = [];
  window._lastAiErrors = errors;
  let sawTransient = false;
  const tried = new Set();

  // Passe 1 : les 3 modèles prioritaires
  for (const model of baseOrder) {
    tried.add(model);
    if (onStatus) onStatus(`Analyse via ${model}…`);
    const res = await tryOneGeminiModel(model, parts, key, hasMedia, timeoutMs, errors);
    if (res.ok) {
      window._lastAiDurationMs = res.durationMs;
      _preferredModel = model;
      safeStorage.setItem("g1_geminiModel", model);
      return res.text;
    }
    if (res.transient) sawTransient = true;
  }

  // Passe de découverte : interroge les autres modèles réellement ouverts sur cette clé API
  let discovered = [];
  try {
    if (onStatus) onStatus("Modèles principaux saturés — recherche d'autres modèles disponibles sur votre clé…");
    discovered = await discoverGeminiModels(key);
  } catch (e) {
    if (/Clé API refusée/i.test(e.message)) throw e;
    errors.push(e.message);
  }

  const extras = discovered.filter(m => !tried.has(m)).slice(0, 6);
  for (const model of extras) {
    tried.add(model);
    if (onStatus) onStatus(`Essai sur le modèle de secours ${model}…`);
    const res = await tryOneGeminiModel(model, parts, key, hasMedia, timeoutMs, errors);
    if (res.ok) {
      window._lastAiDurationMs = res.durationMs;
      _preferredModel = model;
      safeStorage.setItem("g1_geminiModel", model);
      return res.text;
    }
    if (res.transient) sawTransient = true;
  }

  // Passe 2 (reprise auto unique sur 503/429/timeout) après courte pause de 4 s
  if (sawTransient) {
    if (onStatus) onStatus("Serveurs Google temporairement chargés (503) — nouvelle tentative automatique dans 4 s…");
    await new Promise(r => setTimeout(r, 4000));
    const retryList = [...baseOrder, ...extras.slice(0, 2)].slice(0, 4);
    for (const model of retryList) {
      if (onStatus) onStatus(`2ᵉ tentative via ${model}…`);
      const res = await tryOneGeminiModel(model, parts, key, hasMedia, timeoutMs, errors);
      if (res.ok) {
        window._lastAiDurationMs = res.durationMs;
        _preferredModel = model;
        safeStorage.setItem("g1_geminiModel", model);
        return res.text;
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
  window._discoveredModelsCache = null;
  const key = getGeminiKey();
  try {
    await callGemini([{ text: 'Réponds uniquement {"ok":true}' }], {
      onStatus: msg => { if (st) st.textContent = msg; }
    });
    const secs = (window._lastAiDurationMs / 1000).toFixed(1).replace(".", ",");
    const skipped = window._lastAiErrors.length
      ? ` — ignorés : ${window._lastAiErrors.length}`
      : "";
    if (st) st.textContent = `✅ Clé valide (${_preferredModel} en ${secs} s)${skipped}`;
  } catch (e) {
    let discInfo = "";
    if (key && !/Clé API refusée/i.test(e.message)) {
      try {
        const list = await discoverGeminiModels(key, true);
        if (list.length) discInfo = ` | Modèles ouverts sur la clé (${list.length}) : ${list.slice(0, 10).join(", ")}${list.length > 10 ? "…" : ""}`;
      } catch (_) {}
    }
    if (st) st.textContent = `❌ ${e.message}${discInfo}`;
  }
}

function parseAiJson(txt) {
  let t = String(txt || "").replace(/```json/gi, "").replace(/```/g, "").trim();
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) t = t.slice(a, b + 1);
  try {
    return JSON.parse(t);
  } catch (err) {
    throw new Error(`Réponse IA incomplète ou illisible (JSON invalide). Réessayez avec une photo plus ciblée ou un ticket plus lisible. (${err.message})`);
  }
}

// ==================== OUTILS PARTAGÉS STOCK / CONDITIONNEMENTS / UNITÉS ====================
function refPriceUnitForItem(qty, unit) {
  const u = baseOf(qty, unit).unit;
  if (u === "g") return "kg";
  if (u === "ml") return "L";
  return "pièce";
}

function parseReceiptVariantPack(variant) {
  const str = String(variant || "").trim();
  if (!str) return null;
  const multi = str.match(/(\d+(?:[.,]\d+)?)\s*[x×*]\s*(\d+(?:[.,]\d+)?)\s*(kg|g|ml|cl|l)\b/i);
  if (multi) {
    const subCount = parseFloat(multi[1].replace(",", "."));
    const size = parseFloat(multi[2].replace(",", "."));
    let sizeUnit = multi[3].toLowerCase();
    if (sizeUnit === "l") sizeUnit = "L";
    return { subCount, size, sizeUnit };
  }
  const single = typeof parseVariantPack === "function" ? parseVariantPack(str) : null;
  if (single) return { subCount: null, size: single.size, sizeUnit: single.sizeUnit };
  return null;
}

function addFoodItemToStockWithPack(name, qtyRaw, unitRaw, loc, variant = "", exp = "", locManual = true) {
  const rawQty = parseFloat(qtyRaw) || 1;
  const b = baseOf(rawQty, unitRaw);
  const normKey = normalizeIngredientKey(name);
  const pv = variant ? parseReceiptVariantPack(variant) : null;

  let qty = b.qty;
  let unit = b.unit;
  let packFields = variant ? { variant } : {};

  if (pv && pv.size > 0) {
    const pb = baseOf(pv.size, pv.sizeUnit);
    const sub = pv.subCount && pv.subCount > 0 ? pv.subCount : 1;
    const onePackTotal = pb.qty * sub;
    const countable = !BASE_UNITS.includes(b.unit);
    let packCount;
    if (countable) {
      packCount = Math.round(rawQty * 10) / 10;
    } else if (b.unit === pb.unit && b.qty < onePackTotal * 0.5 && rawQty <= 20) {
      // Cas ticket où l'IA renvoie qty=1, unit="g", variant="200g" ou "4x125g" :
      // rawQty représente en réalité le nombre de lots/paquets achetés.
      packCount = Math.round(rawQty * 10) / 10;
    } else if (b.unit === pb.unit) {
      packCount = Math.round((b.qty / onePackTotal) * 10) / 10;
    } else {
      packCount = 1;
    }
    if (packCount <= 0) packCount = 1;
    qty = Math.round(packCount * onePackTotal * 10) / 10;
    unit = pb.unit;
    const word = PACK_WORDS.find(w => variant.toLowerCase().startsWith(w.replace(/\(s\)$/, ""))) || "paquet(s)";
    packFields = Object.assign(
      { variant, packCount, packWord: word, packSize: pv.size, packSizeUnit: pv.sizeUnit },
      pv.subCount && pv.subCount > 1 ? { subCount: pv.subCount, subWord: /yaourt|pot|cr[èe]me|compote/i.test(name) ? "pot(s)" : "sachet(s)" } : {}
    );
  }

  const ex = stock.find(s => s.normKey === normKey && s.unit === unit && (s.loc || "frigo") === loc && (s.variant || "") === (variant || ""))
    || stock.find(s => s.normKey === normKey && s.unit === unit && (s.loc || "frigo") === loc && !pv && !s.packSize);

  if (ex) {
    ex.qty = Math.round((ex.qty + qty) * 10) / 10;
    if (pv && ex.packSize) {
      ex.packCount = Math.round(((ex.packCount || 0) + (packFields.packCount || 1)) * 10) / 10;
    } else if (!ex.packSize) {
      ex.packCount = ex.qty;
    }
    if (exp) ex.exp = exp;
  } else {
    const created = Object.assign({
      id: Date.now() + Math.random(),
      normKey,
      name: name.charAt(0).toUpperCase() + name.slice(1),
      qty, unit, loc, exp: exp || "", locManual
    }, packFields);
    ensurePackFields(created);
    stock.push(created);
  }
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
    if (it && !(it.checked && it.stockAdded)) { removedIds[it.id] = true; nStk++; }
  });

  _aiSortAffShown.forEach((a, idx) => {
    if (!document.getElementById(`ai-aff-${idx}`)?.checked) return;
    const it = _aiSortItems[a.i];
    if (!it || removedIds[it.id]) return;
    if (a.store && stores.includes(a.store)) it.store = a.store;
    if (a.aisle) {
      const sAisles = aislesConfig[it.store] || [];
      it.aisle = sAisles.includes(a.aisle)
        ? a.aisle
        : (typeof bestAisleForStore === "function" ? bestAisleForStore(it.name, it.store, a.aisle) : (sAisles[0] || "Autres"));
    }
    if (it.harmAck) delete it.harmAck;
    if (typeof rememberProductPref === "function") rememberProductPref(it.name, it.store, it.aisle, { deferSave: true, manual: true });
    else productPrefs[it.normKey] = { store: it.store, aisle: it.aisle };
    nAff++;
  });

  _aiSortFusShown.forEach((f, idx) => {
    if (!document.getElementById(`ai-fus-${idx}`)?.checked) return;
    const a = _aiSortItems[f.keep], b = _aiSortItems[f.remove];
    if (!a || !b || removedIds[a.id] || removedIds[b.id]) return;
    if ((a.checked && a.stockAdded) || (b.checked && b.stockAdded)) return;
    if (f.name) { a.name = f.name; a.normKey = normalizeIngredientKey(f.name); }
    if (f.qty != null) a.qty = parseFloat(f.qty) || a.qty;
    if (f.unit) a.unit = f.unit;
    if (a.harmAck) delete a.harmAck;
    (b.sources || []).forEach(s => { if (!a.sources.includes(s)) a.sources.push(s); });
    removedIds[b.id] = true;
    nFus++;
  });

  if (nStk || nFus) shoppingList = shoppingList.filter(it => !removedIds[it.id]);
  if (nStk || nAff || nFus) {
    saveProductPrefs();
    let bulkInfo = null;
    if ((nAff || nFus) && typeof reconcileAfterBulkStoreChange === "function") {
      bulkInfo = reconcileAfterBulkStoreChange("Tri IA");
    } else {
      saveShoppingList();
    }
    renderShoppingList();
    const extra = bulkInfo && bulkInfo.issues ? ` • ${bulkInfo.issues} point(s) à confirmer dans Harmoniser` : "";
    notify(`✅ IA appliquée : ${nStk} retiré(s) (en stock), ${nAff} affectation(s), ${nFus} fusion(s)${extra}.`);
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

// Si un PDF de ticket/facture Drive est importé depuis l'onglet Stock, on bascule directement
// vers la modale intelligente de Rapprochement Ticket (comparaison courses cochées + stock).
function forwardToReceiptModal(b64, mime, fileLabel, autoRun = true) {
  _receiptFileB64 = b64;
  _receiptFileMime = mime;
  stockPhotoPanelOpen = false;
  document.getElementById("stock-photo-panel")?.classList.add("hidden");
  document.getElementById("btn-analyze-photo")?.classList.add("hidden");

  openReceiptModal();
  const prev = document.getElementById("receipt-preview");
  const st = document.getElementById("receipt-file-status");
  const btn = document.getElementById("btn-analyze-receipt");
  if (mime === "application/pdf") {
    prev?.classList.add("hidden");
    if (st) st.textContent = `📄 Facture PDF prête : ${fileLabel} — comparaison avec courses cochées et stock.`;
  } else {
    if (prev) { prev.src = "data:image/jpeg;base64," + b64; prev.classList.remove("hidden"); }
    if (st) st.textContent = `📷 Ticket prêt : ${fileLabel}`;
  }
  btn?.classList.remove("hidden");
  if (autoRun) analyzeReceiptWithAi();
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
      forwardToReceiptModal(b64, "application/pdf", file.name || "ticket.pdf", true);
    };
    reader.readAsDataURL(file);
  } else {
    window._photoMime = "image/jpeg";
    compressImageFile(file, 1280, b64 => {
      window._photoB64 = b64;
      window._photoFileName = file.name || "photo";
      const preview = document.getElementById("photo-preview");
      if (preview) { preview.src = "data:image/jpeg;base64," + b64; preview.classList.remove("hidden"); }
      const st = document.getElementById("photo-status");
      if (st) st.textContent = "Photo prête (l'IA comparera aussi avec les courses cochées et votre stock).";
      document.getElementById("btn-analyze-photo")?.classList.remove("hidden");
    });
  }
  ev.target.value = "";
}

async function analyzeFridgePhoto() {
  if (!window._photoB64) { notify("Choisissez d'abord une photo ou un PDF."); return; }
  if (window._photoMime === "application/pdf") {
    forwardToReceiptModal(window._photoB64, "application/pdf", window._photoFileName || "ticket.pdf", true);
    return;
  }

  const btn = document.getElementById("btn-analyze-photo");
  if (btn) { btn.disabled = true; btn.textContent = "🤖 Analyse & comparaison…"; }

  const locDesc = stockLocations.map(l => `${l.id} (${l.label})`).join(" | ");
  const checkedItems = shoppingList.filter(it => it.checked);
  const checkedLines = checkedItems.length
    ? checkedItems.map(it => `- ${it.name} (${it.qty} ${it.unit})`).join("\n")
    : "(aucun article coché)";
  const stockLines = stock.slice(0, 150).map(s => `- ${s.name} : ${fmtStockQty(s)} (${locInfo(s.loc || "frigo").label})`).join("\n") || "(stock vide)";

  const prompt = `Tu es l'assistant d'une appli française de courses et gestion de stock.
Identifie les produits ALIMENTAIRES visibles (frigo, placard, OU ticket de caisse) et COMPARE-les avec ce qui a déjà été coché ou est déjà en stock.

ARTICLES COCHÉS PENDANT LES COURSES (déjà passés en stock) :
${checkedLines}

STOCK ACTUELLEMENT À LA MAISON :
${stockLines}

Renvoie STRICTEMENT un JSON :
{
  "type_detecte": "frigo",
  "produits": [
    {
      "nom": "Emmental râpé",
      "quantite": 2,
      "unite": "paquet(s)",
      "conditionnement": "200g",
      "dlc": null,
      "emplacement": "frigo",
      "statut": "en_stock",
      "correspondance": "Fromage rape (5 pièce(s))"
    }
  ]
}
Règles strictes :
- type_detecte = "ticket" s'il s'agit d'un ticket de caisse / facture, sinon "frigo".
- Fusionne les lignes identiques (ex: 2 fois "EMMENTAL RAP 200g" -> quantite: 2, unite: "paquet(s)", conditionnement: "200g").
- Nettoie les abréviations de ticket en français clair ("BLE PRECUIT" -> "Blé précuit", "HAR.VERT" -> "Haricots verts", "ALLUMETTES" -> "Allumettes de lardons").
- Exclus tout ce qui n'est pas alimentaire, les remises, sacs et lignes de total.
- Compare intelligemment avec les abréviations et synonymes : "Emmental râpé" / "Comté râpé" / "Râpé mozza" ↔ "Fromage rape" ; "Blé précuit" ↔ "Blé" ; "Allumettes" ↔ "Lardons" ; "Har.vert" ↔ "Haricots verts" ; "Choux fleur" ↔ "Chou fleur surgelé".
- statut = "coche" si déjà dans COURSES COCHÉES, "en_stock" si déjà présent dans STOCK ACTUEL, sinon "nouveau".
- unite = un de : ${STOCK_UNITS.join(", ")} (utilise "paquet(s)"/"sachet(s)"/"pièce(s)" quand conditionnement est renseigné).
- dlc = AAAA-MM-JJ si lisible, sinon null (ne devine jamais).
- emplacement = un de : ${locDesc}`;

  try {
    const txt = await callGemini([
      { text: prompt },
      { inline_data: { mime_type: window._photoMime || "image/jpeg", data: window._photoB64 } }
    ]);
    const parsed = parseAiJson(txt);
    const items = Array.isArray(parsed?.produits) ? parsed.produits : [];
    const isTicket = parsed?.type_detecte === "ticket";
    if (!items.length) { notify("🤖 Aucun produit alimentaire détecté."); return; }

    window._lastPhotoWasTicket = isTicket;
    window.lastPhotoResults = items.map((it, idx) => {
      const statut = ["coche", "en_stock", "nouveau"].includes(it.statut) ? it.statut : "nouveau";
      const alreadyThere = statut === "coche" || statut === "en_stock";
      return {
        id: "ai" + idx,
        // Par sécurité : tout produit déjà présent (ou sur un ticket) est décoché par défaut
        include: !alreadyThere && !isTicket,
        statut,
        correspondance: String(it.correspondance || "").trim(),
        name: String(it.nom || "Produit").trim(),
        qty: parseFloat(it.quantite) || 1,
        unit: STOCK_UNITS.includes(it.unite) ? it.unite : "pièce(s)",
        variant: typeof it.conditionnement === "string" ? it.conditionnement.trim() : "",
        exp: (typeof it.dlc === "string" && /^\d{4}-\d{2}-\d{2}$/.test(it.dlc)) ? it.dlc : "",
        loc: stockLocations.some(l => l.id === it.emplacement) ? it.emplacement : guessLocation(it.nom || "")
      };
    });
    renderPhotoResults();
    const nNew = window.lastPhotoResults.filter(x => x.statut === "nouveau").length;
    const nKnown = window.lastPhotoResults.length - nNew;
    notify(`🤖 ${window.lastPhotoResults.length} produit(s) : ${nNew} nouveau(x), ${nKnown} déjà coché(s)/en stock.`);
  } catch (e) {
    notify("🤖 Erreur IA : " + e.message);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "🤖 Analyser la photo"; }
  }
}

function togglePhotoResultsGroup(mode) {
  const list = window.lastPhotoResults;
  if (!list) return;
  list.forEach(r => {
    if (mode === "new") r.include = r.statut === "nouveau";
    else if (mode === "none") r.include = false;
    else if (mode === "all") r.include = true;
  });
  renderPhotoResults();
}

function renderPhotoResults() {
  const el = document.getElementById("photo-results");
  if (!el) return;
  const list = window.lastPhotoResults;
  if (!list || !list.length) { el.innerHTML = ""; return; }

  const newItems = list.filter(r => r.statut === "nouveau");
  const knownItems = list.filter(r => r.statut !== "nouveau");

  const renderRow = r => {
    const badge = r.statut === "coche"
      ? `<span class="text-[10px] font-black text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded-full">✅ Coché${r.correspondance ? " : " + escH(r.correspondance) : ""}</span>`
      : r.statut === "en_stock"
        ? `<span class="text-[10px] font-black text-cyan-800 bg-cyan-50 border border-cyan-200 px-1.5 py-0.5 rounded-full">🧊 Déjà en stock${r.correspondance ? " : " + escH(r.correspondance) : ""}</span>`
        : `<span class="text-[10px] font-black text-orange-700 bg-orange-50 border border-orange-200 px-1.5 py-0.5 rounded-full">➕ Nouveau</span>`;

    return `
      <div class="space-y-1.5 ${r.statut === "nouveau" ? "bg-white border-fuchsia-200" : "bg-stone-50 border-stone-200 opacity-85"} border rounded-lg px-2.5 py-2">
        <div class="flex flex-wrap items-center gap-2">
          <input type="checkbox" ${r.include ? "checked" : ""} onchange="togglePhotoItem('${r.id}')" class="w-4 h-4 accent-fuchsia-600 shrink-0">
          <input type="text" value="${escH(r.name)}" onchange="updatePhotoItem('${r.id}','name',this.value)" class="flex-1 min-w-[110px] px-2 py-1 border border-stone-200 rounded-lg text-xs font-bold bg-white">
          <input type="number" step="0.1" min="0" value="${r.qty}" onchange="updatePhotoItem('${r.id}','qty',this.value)" class="w-14 px-2 py-1 border border-stone-200 rounded-lg text-xs font-black text-center bg-white">
          <select onchange="updatePhotoItem('${r.id}','unit',this.value)" class="px-1.5 py-1 border border-stone-200 rounded-lg text-[11px] bg-white w-24">${STOCK_UNITS.map(u => `<option value="${escH(u)}" ${r.unit === u ? "selected" : ""}>${escH(u)}</option>`).join("")}</select>
          <input type="text" value="${escH(r.variant)}" onchange="updatePhotoItem('${r.id}','variant',this.value)" placeholder="condit." class="w-24 px-1.5 py-1 border border-stone-200 rounded-lg text-[11px] bg-white">
          <select onchange="updatePhotoItem('${r.id}','loc',this.value)" class="px-1.5 py-1 border border-stone-200 rounded-lg text-[11px] bg-white">${stockLocations.map(l => `<option value="${escH(l.id)}" ${r.loc === l.id ? "selected" : ""}>${l.icon} ${escH(l.label)}</option>`).join("")}</select>
          <input type="date" value="${r.exp || ""}" onchange="updatePhotoItem('${r.id}','exp',this.value)" class="px-1.5 py-1 border border-stone-200 rounded-lg text-[11px] bg-white">
        </div>
        <div class="pl-6 flex flex-wrap gap-1">${badge}</div>
      </div>`;
  };

  el.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-2 mb-1.5">
      <span class="text-[11px] font-black uppercase text-fuchsia-700">🤖 ${newItems.length} nouveau(x) • ${knownItems.length} déjà coché(s)/en stock</span>
      <div class="flex flex-wrap gap-1.5">
        ${window._lastPhotoWasTicket && window._photoB64 ? `<button type="button" onclick="forwardToReceiptModal(window._photoB64, window._photoMime || 'image/jpeg', window._photoFileName || 'ticket', true)" class="bg-fuchsia-600 text-white px-2.5 py-1 rounded-lg text-[11px] font-bold hover:bg-fuchsia-700">🧾 Rapprocher prix + variantes</button>` : ""}
        <button type="button" onclick="togglePhotoResultsGroup('new')" class="bg-orange-100 text-orange-900 border border-orange-200 px-2 py-1 rounded-lg text-[10px] font-bold">Nouveaux seuls</button>
        <button type="button" onclick="togglePhotoResultsGroup('none')" class="bg-stone-100 text-stone-600 border border-stone-200 px-2 py-1 rounded-lg text-[10px] font-bold">Aucun</button>
        <button onclick="applyPhotoResults()" class="bg-emerald-600 text-white px-3 py-1 rounded-lg text-xs font-bold hover:bg-emerald-700">✅ Appliquer la sélection</button>
      </div>
    </div>
    ${newItems.length ? `<div class="space-y-1.5">${newItems.map(renderRow).join("")}</div>` : '<p class="text-[11px] text-stone-500 italic py-1">Aucun produit alimentaire nouveau détecté.</p>'}
    ${knownItems.length ? `<details class="mt-2 bg-stone-50 border border-stone-200 rounded-xl p-2"><summary class="text-[11px] font-bold text-stone-600 cursor-pointer select-none">🧊 Déjà cochés ou en stock (${knownItems.length} — décochés pour éviter les doublons)</summary><div class="space-y-1.5 mt-2">${knownItems.map(renderRow).join("")}</div></details>` : ""}`;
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
  let added = 0;

  list.filter(r => r.include).forEach(r => {
    addFoodItemToStockWithPack(r.name, r.qty, r.unit, r.loc, r.variant || "", r.exp || "", true);
    added++;
  });

  if (added) {
    saveStock();
    window.lastPhotoResults = null;
    stockPhotoPanelOpen = false;
    renderStockAll();
    notify(`🤖 Stock complété : ${added} produit(s) ajouté(s).`);
  } else {
    notify("Aucune ligne cochée : rien ajouté au stock.");
  }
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

// ==================== V1.1-C+ : RAPPROCHEMENT TICKET / FACTURE DRIVE IA (5 BLOCS, ORDRE PRIORITAIRE) ====================
let _receiptFileB64 = null;
let _receiptFileMime = "image/jpeg";
let _receiptState = null;
let _receiptDetailsState = { prixCoches: false, absents: true, ignores: false };

function onReceiptDetailsToggle(key, isOpen) {
  if (_receiptDetailsState && Object.prototype.hasOwnProperty.call(_receiptDetailsState, key)) {
    _receiptDetailsState[key] = !!isOpen;
  }
}

function normStoreName(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .trim();
}

function buildReceiptTextFallbackHtml(prefill = "") {
  return `
    <details class="bg-white border border-stone-200 rounded-xl p-2.5 text-xs">
      <summary class="font-bold text-stone-700 cursor-pointer select-none">📝 Plan B : coller le texte copié du PDF (plus léger &amp; plus rapide)</summary>
      <div class="mt-2 space-y-2">
        <p class="text-[10px] text-stone-500">Si le fichier PDF déclenche des erreurs 503 chez Google, ouvrez votre PDF, faites <strong>Tout sélectionner → Copier</strong> puis collez le texte ci-dessous.</p>
        <textarea id="receipt-raw-text-input" rows="5" placeholder="Collez ici les lignes du ticket / facture Drive…" class="w-full p-2 border border-stone-200 rounded-lg text-[11px] bg-stone-50 outline-none focus:border-fuchsia-500">${escH(prefill)}</textarea>
        <button type="button" onclick="analyzeReceiptFromText()" class="w-full bg-fuchsia-600 text-white py-2 rounded-xl text-xs font-bold hover:bg-fuchsia-700">🤖 Analyser ce texte</button>
      </div>
    </details>`;
}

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
  const stockCount = stock.length;
  const ctxEl = document.getElementById("receipt-context-info");
  if (ctxEl) {
    if (checkedCount > 0) {
      ctxEl.innerHTML = `✅ <strong>${checkedCount}</strong> article(s) coché(s) • ${uncheckedCount} non coché(s) • 🧊 <strong>${stockCount}</strong> produit(s) en stock comparés.`;
    } else if (stockCount > 0) {
      ctxEl.innerHTML = `ℹ️ Liste cochée vide (purgée ?) — comparaison automatique avec vos <strong>${stockCount} produit(s) en stock</strong>${uncheckedCount ? ` et ${uncheckedCount} article(s) non coché(s)` : ""}.`;
    } else {
      ctxEl.innerHTML = `ℹ️ Aucun article coché ni produit en stock — l'IA isolera la nourriture achetée (décochée par défaut).`;
    }
  }

  const body = document.getElementById("receipt-review-body");
  if (body && !_receiptState && !body.innerHTML.includes("receipt-raw-text-input")) {
    body.innerHTML = `<p class="text-xs text-stone-400 italic text-center py-4">Prenez en photo votre ticket de caisse (ou importez votre facture Drive PDF), puis cliquez sur « Analyser le ticket ».</p>${buildReceiptTextFallbackHtml()}`;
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

function buildReceiptPrompt(checkedItems, uncheckedItems, stockSnapshot, locDesc, rawText = "") {
  const checkedLines = checkedItems.length
    ? checkedItems.map((it, i) => `C${i} | ${it.name} | ${it.qty} ${it.unit} | ${it.store || ""} | prix_ref: €/${refPriceUnitForItem(it.qty, it.unit)}`).join("\n")
    : "(aucun article coché dans la liste active)";

  const uncheckedLines = uncheckedItems.length
    ? uncheckedItems.slice(0, 60).map((it, u) => `U${u} | ${it.name} | ${it.qty} ${it.unit}`).join("\n")
    : "(aucun)";

  const stockLines = stockSnapshot.length
    ? stockSnapshot.map((s, si) => `S${si} | ${s.name} | ${fmtStockQty(s)} | ${locInfo(s.loc || "frigo").label} | prix_ref: €/${refPriceUnitForItem(s.qty, s.unit)}`).join("\n")
    : "(stock vide)";

  const sourceBlock = rawText
    ? `\nTEXTE DU TICKET / FACTURE DRIVE :\n${rawText.slice(0, 20000)}\n`
    : "";

  return `Tu analyses un ticket de caisse ou une facture Drive (supermarché français) après les courses.
BUT : éviter les doublons ! Les articles déjà cochés pendant les courses sont DÉJÀ dans le stock. On veut uniquement :
(1) isoler la nourriture prise EN PLUS (hors-liste et absente du stock) pour compléter le stock manuellement,
(2) repérer les variantes/remplacements éventuels d'un produit coché ou en stock,
(3) retrouver les correspondances exactes pour mettre à jour les prix des produits déjà cochés ou déjà en stock.

1) ARTICLES COCHÉS DANS LA LISTE DE COURSES (préfixe C) :
${checkedLines}

2) STOCK ACTUELLEMENT À LA MAISON (préfixe S — utile aussi si la liste de courses a déjà été purgée) :
${stockLines}

3) ARTICLES NON COCHÉS DE LA LISTE (préfixe U — pour repérer un achat oublié d'être coché) :
${uncheckedLines}
${sourceBlock}
RÈGLES DE RAPPROCHEMENT INTELLIGENT (très important) :
- Reconnais les abréviations de tickets français et les correspondances générique ↔ spécifique :
  * "EMMENTAL RAP", "COMTE RAPE CR", "RAPE MOZZA", "GRUYERE RAPE" ↔ "Fromage râpé" / "Fromage rape" / "Râpé" / "Comté"
  * "BLE PRECUIT", "EBLY" ↔ "Blé"
  * "HAR.VERT", "HARICOT VERT" ↔ "Haricots verts"
  * "ALLUMETTES", "LARDON" ↔ "Lardons"
  * "PORC", "ROTI PORC", "FILET PORC" ↔ "Filet de porc" / "Rôti porc"
  * "CHOUX FLEUR" ↔ "Chou fleur surgelé"
  * "PDT", "POM.TERRE" ↔ "Pommes de terre"
  * "ST.HACHE", "STEACK" ↔ "Steak haché" / "Steack haché fil 500g"
- Nettoie les noms abrégés en français propre ("BLE PRECUIT" → "Blé précuit", "C.BRULEE RIANS" → "Crème brûlée Rians", "HAR.VERT" → "Haricots verts"). Si un libellé est tronqué et vraiment ambigu (ex: "BT MOINS DE 485g"), garde-le en hors_liste avec note "Libellé tronqué — à vérifier".
- FUSIONNE les lignes strictement identiques (ex: 2 lignes "EMMENTAL RAP 200g" → 1 seule entrée quantite: 2, unite: "paquet(s)", conditionnement: "200g").
- Pour "quantite" / "unite" / "conditionnement" : quand un article a un conditionnement ("200g", "4x125g", "6x180g", "37cl", "750g"), mets "quantite" = nombre de lots/paquets achetés (ex: 1 ou 2), "unite" = "paquet(s)", "sachet(s)", "boîte(s)", "pot(s)" ou "pièce(s)" (PAS "g" ni "cl" avec quantite=1 !).
- Calcule "prix_unitaire" en euros ramené au "prix_ref" (€/kg si g/kg, €/L si ml/cl/L, €/pièce sinon).
- Choisis "emplacement" parmi les lieux réels du foyer : ${locDesc}. (ex: gâteaux/biscuits/cakes → "placard-a-gateaux" si présent !).

CLASSE CHAQUE LIGNE DU TICKET DANS L'UN DE CES 4 BLOCS :
1. "hors_liste" : UNIQUEMENT de la NOURRITURE / boissons prise EN PLUS, qui ne correspond ni à un article coché (C) ni au stock (S).
   - Si elle correspond à un article non coché (U{u}), mets une note "Était dans votre liste (non coché)".
   - Si c'est un autre fromage râpé/variété proche d'un produit en stock mais en plus, mets-le ici avec une note "Variété proche de [nom] en stock".
   - EXCLURE absolument tout non-alimentaire, remises, bons de réduction, sacs, consignes, totaux.
2. "variantes" : le produit du ticket remplace/précise une ligne cochée (C{i}) ou en stock (S{s}) différente (ex: "Crème 4%" cochée mais "Crème entière 30%" achetée, ou variété différente qu'on veut éventuellement substituer dans le stock).
3. "prix_coches" : le produit du ticket correspond directement à un article coché (C{i}) OU déjà présent en stock (S{s}). Prix uniquement, NE PAS ré-ajouter au stock !
   - Mets "ref": "C0" ou "S12" selon la correspondance (priorité à C si les deux existent, pour marquer l'article coché comme retrouvé).
4. "ignores" : non-alimentaire, remises, promos, fidélité, sacs (libellés courts, 40 max pour garder une réponse rapide).

Réponds STRICTEMENT avec ce JSON valide :
{
  "magasin_detecte": "Carrefour",
  "total_ticket": 84.50,
  "hors_liste": [{"libelle_ticket": "CAKE ORANGE CHOCOLAT", "nom": "Cake orange chocolat", "quantite": 1, "unite": "pièce(s)", "conditionnement": null, "prix_unitaire": 2.99, "emplacement": "placard", "note": ""}],
  "variantes": [{"ref": "C1", "libelle_ticket": "EMMENTAL RAP 200G x2", "nouveau_nom": "Emmental râpé", "quantite": 2, "unite": "paquet(s)", "conditionnement": "200g", "prix_unitaire": 8.95, "emplacement": "frigo", "note": "Précise Fromage rape"}],
  "prix_coches": [{"ref": "C0", "libelle_ticket": "BLE PRECUIT 4X125G", "prix_unitaire": 1.85, "unite_prix": "pièce", "prix_ligne": 1.85, "note": "Correspond à Blé"}],
  "ignores": [{"libelle_ticket": "LESSIVE", "raison": "Non alimentaire"}]
}`;
}

function finalizeReceiptAiData(j, checkedItems, stockSnapshot) {
  const resolveRef = (refVal, legacyIdx) => {
    if (typeof refVal === "string") {
      const mC = refVal.match(/^C(\d+)$/i);
      if (mC) {
        const idx = parseInt(mC[1], 10);
        if (checkedItems[idx]) return { source: "course", obj: checkedItems[idx] };
      }
      const mS = refVal.match(/^S(\d+)$/i);
      if (mS) {
        const idx = parseInt(mS[1], 10);
        if (stockSnapshot[idx]) return { source: "stock", obj: stockSnapshot[idx] };
      }
    }
    if (typeof legacyIdx === "number" && checkedItems[legacyIdx]) {
      return { source: "course", obj: checkedItems[legacyIdx] };
    }
    return null;
  };

  const horsListe = (Array.isArray(j.hors_liste) ? j.hors_liste : [])
    .filter(x => x && (x.nom || x.libelle_ticket))
    .map(x => {
      const nom = String(x.nom || x.libelle_ticket).trim();
      return {
        include: false,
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

  const variantes = (Array.isArray(j.variantes) ? j.variantes : [])
    .map(x => {
      if (!x) return null;
      const resolved = resolveRef(x.ref, x.i);
      if (!resolved) return null;
      const oldIt = resolved.obj;
      const newName = String(x.nouveau_nom || x.libelle_ticket || "").trim();
      return {
        include: false,
        source: resolved.source,
        shoppingItemId: resolved.source === "course" ? oldIt.id : null,
        stockItemId: resolved.source === "stock" ? oldIt.id : null,
        oldNormKey: oldIt.normKey,
        oldName: oldIt.name,
        oldQty: resolved.source === "course"
          ? (oldIt.stockAddedQty || baseOf(oldIt.qty, oldIt.unit).qty)
          : oldIt.qty,
        oldBaseUnit: baseOf(oldIt.qty, oldIt.unit).unit,
        libelle: String(x.libelle_ticket || ""),
        newName: newName ? newName.charAt(0).toUpperCase() + newName.slice(1) : oldIt.name,
        qty: parseFloat(x.quantite) > 0 ? parseFloat(x.quantite) : 1,
        unit: STOCK_UNITS.includes(x.unite) ? x.unite : "pièce(s)",
        variant: typeof x.conditionnement === "string" ? x.conditionnement.trim() : "",
        unitPrice: parseFloat(x.prix_unitaire) > 0 ? Math.round(parseFloat(x.prix_unitaire) * 100) / 100 : "",
        loc: stockLocations.some(l => l.id === x.emplacement) ? x.emplacement : guessLocation(newName),
        note: String(x.note || "")
      };
    })
    .filter(Boolean);

  const prixCoches = (Array.isArray(j.prix_coches) ? j.prix_coches : [])
    .map(x => {
      if (!x) return null;
      const resolved = resolveRef(x.ref, x.i);
      if (!resolved) return null;
      const it = resolved.obj;
      const pUnit = parseFloat(x.prix_unitaire) > 0
        ? Math.round(parseFloat(x.prix_unitaire) * 100) / 100
        : (parseFloat(x.prix_ligne) || 0);
      return {
        include: pUnit > 0,
        source: resolved.source,
        shoppingItemId: resolved.source === "course" ? it.id : null,
        normKey: it.normKey,
        itemName: it.name,
        libelle: String(x.libelle_ticket || ""),
        unitPrice: pUnit,
        priceUnit: String(x.unite_prix || refPriceUnitForItem(it.qty, it.unit)),
        linePrice: parseFloat(x.prix_ligne) || null,
        note: String(x.note || "")
      };
    })
    .filter(Boolean);

  const matchedCheckedIds = new Set();
  prixCoches.forEach(r => {
    if (r.source === "course" && r.shoppingItemId != null) matchedCheckedIds.add(String(r.shoppingItemId));
  });
  variantes.forEach(r => {
    if (r.source === "course" && r.shoppingItemId != null) matchedCheckedIds.add(String(r.shoppingItemId));
  });

  const storeDetected = String(j.magasin_detecte || "");
  const detNorm = normStoreName(storeDetected);
  const absents = checkedItems
    .filter(it => !matchedCheckedIds.has(String(it.id)))
    .map(it => {
      const itStoreNorm = normStoreName(it.store);
      const sameStore = !detNorm || !itStoreNorm
        ? true
        : (detNorm.includes(itStoreNorm) || itStoreNorm.includes(detNorm));
      return {
        include: false,
        shoppingItemId: it.id,
        normKey: it.normKey,
        name: it.name,
        qty: it.qty,
        unit: it.unit,
        store: it.store || "",
        variant: it.variant || "",
        stockAdded: !!it.stockAdded,
        stockAddedQty: it.stockAddedQty || baseOf(it.qty, it.unit).qty,
        sameStore
      };
    })
    .sort((a, b) => (Number(b.sameStore) - Number(a.sameStore)) || a.name.localeCompare(b.name, "fr"));

  const ignores = (Array.isArray(j.ignores) ? j.ignores : [])
    .filter(x => x && (x.libelle_ticket || x.raison))
    .map(x => ({
      libelle: String(x.libelle_ticket || "Ligne"),
      raison: String(x.raison || "Ignoré")
    }));

  _receiptState = {
    storeDetected,
    totalTicket: typeof j.total_ticket === "number" ? j.total_ticket : null,
    checkedCountAtScan: checkedItems.length,
    horsListe,
    variantes,
    prixCoches,
    absents,
    ignores
  };

  _receiptDetailsState = {
    prixCoches: false,
    absents: absents.length > 0,
    ignores: false
  };

  renderReceiptReview();
  document.getElementById("receipt-modal-footer")?.classList.remove("hidden");
  const secs = (window._lastAiDurationMs / 1000).toFixed(1).replace(".", ",");
  notify(`🧾 Ticket analysé via ${_preferredModel} (${secs} s) : ${horsListe.length} à ajouter, ${variantes.length} variante(s), ${prixCoches.length} retrouvé(s)${absents.length ? `, ${absents.length} absent(s)` : ""}.`);
}

function renderReceiptError(err, prefillText = "") {
  const body = document.getElementById("receipt-review-body");
  if (!body) return;
  const msg = String(err?.message || err || "Erreur inconnue");
  const is503 = /\(503\)|high demand|overloaded|satur/i.test(msg);
  body.innerHTML = `
    <div class="bg-red-50 border border-red-200 rounded-xl p-3 space-y-2 text-xs text-red-800">
      <div class="font-extrabold">❌ ${is503 ? "Serveurs Gemini temporairement saturés (erreur 503)" : "Erreur d'analyse"}</div>
      ${is503 ? `<p class="text-[11px] text-red-700">Ta clé API et l'application fonctionnent bien — les serveurs Google sont juste surchargés en ce moment. Tu peux réessayer, tester les autres modèles ouverts sur ta clé, ou coller le texte copié du PDF (plus léger).</p>` : ""}
      <div class="text-[10px] font-mono break-words opacity-80 bg-white/70 rounded-lg p-2 border border-red-100">${escH(msg)}</div>
      <div class="flex flex-wrap gap-1.5 pt-1">
        ${_receiptFileB64 ? `<button type="button" onclick="analyzeReceiptWithAi()" class="bg-stone-800 text-white px-3 py-1.5 rounded-lg text-[11px] font-bold hover:bg-stone-700">🔄 Réessayer l'analyse</button>` : ""}
        <button type="button" onclick="diagnoseReceiptModels()" class="bg-white border border-red-300 text-red-800 px-3 py-1.5 rounded-lg text-[11px] font-bold hover:bg-red-100">🔎 Voir les modèles dispos</button>
      </div>
      <div id="receipt-models-diag" class="hidden text-[10px] font-mono bg-white rounded-lg p-2 border border-stone-200 text-stone-700"></div>
    </div>
    ${buildReceiptTextFallbackHtml(prefillText)}`;
}

async function diagnoseReceiptModels() {
  const el = document.getElementById("receipt-models-diag");
  const key = getGeminiKey();
  if (!el || !key) return;
  el.classList.remove("hidden");
  el.textContent = "Interrogation de l'API Google…";
  try {
    const list = await discoverGeminiModels(key, true);
    el.textContent = list.length
      ? `Modèles compatibles ouverts sur ta clé (${list.length}) : ${list.join(", ")}`
      : "Aucun modèle compatible trouvé.";
  } catch (e) {
    el.textContent = `❌ ${e.message}`;
  }
}

async function analyzeReceiptWithAi() {
  if (!_receiptFileB64) { notify("Ajoutez d'abord une photo de ticket ou une facture PDF."); return; }
  const btn = document.getElementById("btn-analyze-receipt");
  const body = document.getElementById("receipt-review-body");
  const footer = document.getElementById("receipt-modal-footer");
  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin mr-1"></i> Analyse…'; }
  if (footer) footer.classList.add("hidden");

  const setProgress = msg => {
    if (body) {
      body.innerHTML = `<div class="text-xs text-fuchsia-700 font-bold text-center py-10 px-4"><i class="fas fa-spinner fa-spin mr-1.5"></i> ${escH(msg)}</div>`;
    }
  };
  setProgress("Lecture du ticket et comparaison avec vos courses cochées et votre stock…");

  const checkedItems = shoppingList.filter(it => it.checked);
  const uncheckedItems = shoppingList.filter(it => !it.checked);
  const stockSnapshot = stock.slice(0, 180);
  const locDesc = stockLocations.map(l => `${l.id} (${l.label})`).join(" | ");
  const prompt = buildReceiptPrompt(checkedItems, uncheckedItems, stockSnapshot, locDesc, "");

  try {
    const txt = await callGemini(
      [
        { text: prompt },
        { inline_data: { mime_type: _receiptFileMime || "image/jpeg", data: _receiptFileB64 } }
      ],
      { onStatus: setProgress }
    );
    const j = parseAiJson(txt);
    finalizeReceiptAiData(j, checkedItems, stockSnapshot);
  } catch (e) {
    renderReceiptError(e, "");
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "🤖 Analyser le ticket"; }
  }
}

async function analyzeReceiptFromText() {
  const ta = document.getElementById("receipt-raw-text-input");
  const rawText = (ta?.value || "").trim();
  if (!rawText) { notify("Collez d'abord le texte du ticket ou du PDF."); return; }

  const body = document.getElementById("receipt-review-body");
  const footer = document.getElementById("receipt-modal-footer");
  if (footer) footer.classList.add("hidden");

  const setProgress = msg => {
    if (body) {
      body.innerHTML = `<div class="text-xs text-fuchsia-700 font-bold text-center py-10 px-4"><i class="fas fa-spinner fa-spin mr-1.5"></i> ${escH(msg)}</div>`;
    }
  };
  setProgress("Analyse du texte du ticket (mode léger)…");

  const checkedItems = shoppingList.filter(it => it.checked);
  const uncheckedItems = shoppingList.filter(it => !it.checked);
  const stockSnapshot = stock.slice(0, 180);
  const locDesc = stockLocations.map(l => `${l.id} (${l.label})`).join(" | ");
  const prompt = buildReceiptPrompt(checkedItems, uncheckedItems, stockSnapshot, locDesc, rawText);

  try {
    const txt = await callGemini([{ text: prompt }], { timeoutMs: 45000, onStatus: setProgress });
    const j = parseAiJson(txt);
    finalizeReceiptAiData(j, checkedItems, stockSnapshot);
  } catch (e) {
    renderReceiptError(e, rawText);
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
  if (!_receiptState) return;
  const nHors = _receiptState.horsListe.filter(r => r.include).length;
  const nVar = _receiptState.variantes.filter(r => r.include).length;
  const nPrix = _receiptState.prixCoches.filter(r => r.include).length;
  const nAbs = _receiptState.absents.filter(r => r.include).length;

  const prixBadge = document.getElementById("receipt-prix-summary-count");
  if (prixBadge) {
    prixBadge.textContent = nPrix > 0
      ? `${_receiptState.prixCoches.length} • ${nPrix} prix à maj`
      : `${_receiptState.prixCoches.length}`;
  }

  if (el) {
    const parts = [
      `<strong class="text-cyan-700">${nHors} ajout(s)</strong>`,
      `<strong class="text-amber-700">${nVar} remplacement(s)</strong>`,
      `<strong class="text-emerald-700">${nPrix} prix</strong>`
    ];
    if (nAbs > 0) parts.push(`<strong class="text-rose-700">${nAbs} retrait(s)</strong>`);
    el.innerHTML = `Sélection : ${parts.join(" • ")}`;
  }
}

function renderReceiptReview() {
  const body = document.getElementById("receipt-review-body");
  if (!body || !_receiptState) return;
  const { storeDetected, totalTicket, checkedCountAtScan, horsListe, variantes, prixCoches, absents, ignores } = _receiptState;
  const nPrixSel = prixCoches.filter(r => r.include).length;

  const headerInfo = (storeDetected || totalTicket !== null)
    ? `<div class="flex flex-wrap items-center justify-between gap-2 bg-white border border-fuchsia-200 rounded-xl px-3 py-2 text-xs">
        <span class="font-extrabold text-stone-800">${storeDetected ? `🏪 ${escH(storeDetected)}` : "🧾 Ticket détecté"}</span>
        ${totalTicket !== null ? `<span class="font-black text-fuchsia-700">Total ticket : ${totalTicket.toFixed(2)} €</span>` : ""}
      </div>`
    : "";

  // Bloc 1 (EN PREMIER) : Nourriture absente des cochés et du stock — à ajouter manuellement
  const blk1 = `
    <div class="space-y-1.5">
      <div class="flex items-center justify-between gap-2">
        <span class="text-[11px] font-black uppercase text-cyan-800">1. ➕ À ajouter au stock (${horsListe.length})</span>
        ${horsListe.length ? `<div class="flex gap-1 shrink-0"><button type="button" onclick="toggleReceiptSectionAll('horsListe', true)" class="text-[10px] font-bold px-2 py-0.5 rounded bg-cyan-100 text-cyan-800">Tout</button><button type="button" onclick="toggleReceiptSectionAll('horsListe', false)" class="text-[10px] font-bold px-2 py-0.5 rounded bg-stone-200 text-stone-600">Aucun</button></div>` : ""}
      </div>
      ${horsListe.length ? `<p class="text-[10px] text-stone-500">Nourriture prise en plus (absente des cochés et du stock) — décochée par défaut.</p>` + horsListe.map((r, i) => `
        <div class="bg-white border border-cyan-200 rounded-xl p-2 space-y-1.5 text-xs">
          <div class="flex flex-wrap items-center gap-1.5">
            <input type="checkbox" ${r.include ? "checked" : ""} onchange="updateReceiptField('horsListe', ${i}, 'include', this.checked)" class="w-4 h-4 accent-cyan-600 shrink-0">
            <input type="text" value="${escH(r.name)}" onchange="updateReceiptField('horsListe', ${i}, 'name', this.value)" class="flex-1 min-w-[120px] px-2 py-1 border border-stone-200 rounded-lg text-xs font-bold">
            <input type="number" step="0.1" min="0.1" value="${r.qty}" onchange="updateReceiptField('horsListe', ${i}, 'qty', this.value)" class="w-14 px-1.5 py-1 border border-stone-200 rounded-lg text-xs font-black text-center">
            <select onchange="updateReceiptField('horsListe', ${i}, 'unit', this.value)" class="px-1.5 py-1 border border-stone-200 rounded-lg text-[11px] bg-white">${STOCK_UNITS.map(u => `<option value="${escH(u)}" ${r.unit === u ? "selected" : ""}>${escH(u)}</option>`).join("")}</select>
            <input type="text" value="${escH(r.variant)}" placeholder="condit." onchange="updateReceiptField('horsListe', ${i}, 'variant', this.value)" class="w-20 px-1.5 py-1 border border-stone-200 rounded-lg text-[11px]">
            <select onchange="updateReceiptField('horsListe', ${i}, 'loc', this.value)" class="px-1.5 py-1 border border-stone-200 rounded-lg text-[11px] bg-white">${stockLocations.map(l => `<option value="${escH(l.id)}" ${r.loc === l.id ? "selected" : ""}>${l.icon} ${escH(l.label)}</option>`).join("")}</select>
            <input type="number" step="0.01" min="0" value="${r.unitPrice}" placeholder="€" onchange="updateReceiptField('horsListe', ${i}, 'unitPrice', this.value)" class="w-14 px-1.5 py-1 border border-stone-200 rounded-lg text-xs font-bold text-center" title="Prix unitaire €">
          </div>
          <div class="text-[10px] text-stone-400 pl-6">Ticket : ${escH(r.libelle)}${r.note ? ` • <span class="text-amber-700 font-semibold">${escH(r.note)}</span>` : ""}</div>
        </div>`).join("") : '<p class="text-[11px] text-stone-400 italic bg-white rounded-xl p-2.5 border border-stone-200">Aucun produit alimentaire manquant à ajouter.</p>'}
    </div>`;

  // Bloc 2 : Variantes & remplacements (décochés par défaut)
  const blk2 = `
    <div class="space-y-1.5">
      <div class="flex items-center justify-between gap-2">
        <span class="text-[11px] font-black uppercase text-amber-700">2. 🔄 Variantes &amp; remplacements (${variantes.length})</span>
        ${variantes.length ? `<div class="flex gap-1"><button type="button" onclick="toggleReceiptSectionAll('variantes', true)" class="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-900">Tout</button><button type="button" onclick="toggleReceiptSectionAll('variantes', false)" class="text-[10px] font-bold px-2 py-0.5 rounded bg-stone-200 text-stone-600">Aucun</button></div>` : ""}
      </div>
      ${variantes.length ? variantes.map((r, i) => `
        <div class="bg-amber-50/50 border border-amber-300 rounded-xl p-2.5 space-y-1.5 text-xs">
          <div class="flex items-start gap-2">
            <input type="checkbox" ${r.include ? "checked" : ""} onchange="updateReceiptField('variantes', ${i}, 'include', this.checked)" class="w-4 h-4 mt-0.5 accent-amber-600 shrink-0">
            <div class="flex-1 min-w-0">
              <div class="text-[11px] text-stone-700 flex flex-wrap items-center gap-1">
                <span class="text-[9px] font-black px-1.5 py-0.2 rounded-full ${r.source === "course" ? "bg-emerald-100 text-emerald-800" : "bg-cyan-100 text-cyan-800"}">${r.source === "course" ? "🛒 Coché" : "🧊 Stock"}</span>
                <strong class="line-through text-stone-500">${escH(r.oldName)}</strong>
                <span>↔ Ticket : <strong>${escH(r.libelle)}</strong></span>
              </div>
              <div class="text-[10px] text-amber-800 font-semibold">${r.note ? escH(r.note) + " — " : ""}Cocher pour remplacer dans le stock par :</div>
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-1.5 pl-6">
            <input type="text" value="${escH(r.newName)}" onchange="updateReceiptField('variantes', ${i}, 'newName', this.value)" class="flex-1 min-w-[120px] px-2 py-1 border border-stone-200 rounded-lg text-xs font-bold bg-white">
            <input type="number" step="0.1" min="0.1" value="${r.qty}" onchange="updateReceiptField('variantes', ${i}, 'qty', this.value)" class="w-14 px-1.5 py-1 border border-stone-200 rounded-lg text-xs font-black text-center bg-white">
            <select onchange="updateReceiptField('variantes', ${i}, 'unit', this.value)" class="px-1.5 py-1 border border-stone-200 rounded-lg text-[11px] bg-white">${STOCK_UNITS.map(u => `<option value="${escH(u)}" ${r.unit === u ? "selected" : ""}>${escH(u)}</option>`).join("")}</select>
            <input type="text" value="${escH(r.variant)}" placeholder="condit." onchange="updateReceiptField('variantes', ${i}, 'variant', this.value)" class="w-20 px-1.5 py-1 border border-stone-200 rounded-lg text-[11px] bg-white">
            <select onchange="updateReceiptField('variantes', ${i}, 'loc', this.value)" class="px-1.5 py-1 border border-stone-200 rounded-lg text-[11px] bg-white">${stockLocations.map(l => `<option value="${escH(l.id)}" ${r.loc === l.id ? "selected" : ""}>${l.icon} ${escH(l.label)}</option>`).join("")}</select>
            <input type="number" step="0.01" min="0" value="${r.unitPrice}" placeholder="€" onchange="updateReceiptField('variantes', ${i}, 'unitPrice', this.value)" class="w-14 px-1.5 py-1 border border-stone-200 rounded-lg text-xs font-bold text-center bg-white" title="Prix unitaire €">
          </div>
        </div>`).join("") : '<p class="text-[11px] text-stone-400 italic bg-white rounded-xl p-2.5 border border-stone-200">Aucune variante ou remplacement détecté.</p>'}
    </div>`;

  // Bloc 3 (REPLIÉ par défaut) : Correspondances trouvées & mise à jour prix uniquement
  const blk3 = `
    <details ${_receiptDetailsState.prixCoches ? "open" : ""} ontoggle="onReceiptDetailsToggle('prixCoches', this.open)" class="bg-emerald-50/40 border border-emerald-200 rounded-xl p-2.5 text-xs">
      <summary class="font-black uppercase text-[11px] text-emerald-800 cursor-pointer select-none flex items-center justify-between gap-2">
        <span>3. ✅ Déjà cochés / en stock — correspondances &amp; prix (<span id="receipt-prix-summary-count">${nPrixSel > 0 ? `${prixCoches.length} • ${nPrixSel} prix à maj` : prixCoches.length}</span>)</span>
      </summary>
      <div class="mt-2 space-y-1.5">
        ${prixCoches.length ? `
          <div class="flex items-center justify-between gap-2 pb-1">
            <span class="text-[10px] text-emerald-800 font-semibold">Prix mis à jour uniquement — aucun doublon créé dans le stock.</span>
            <div class="flex gap-1 shrink-0">
              <button type="button" onclick="toggleReceiptSectionAll('prixCoches', true)" class="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-100 text-emerald-800">Tout</button>
              <button type="button" onclick="toggleReceiptSectionAll('prixCoches', false)" class="text-[10px] font-bold px-2 py-0.5 rounded bg-stone-200 text-stone-600">Aucun</button>
            </div>
          </div>
          ${prixCoches.map((r, i) => `
            <div class="flex flex-wrap items-center gap-2 bg-white border border-emerald-200 rounded-xl p-2 text-xs">
              <input type="checkbox" ${r.include ? "checked" : ""} onchange="updateReceiptField('prixCoches', ${i}, 'include', this.checked)" class="w-4 h-4 accent-emerald-600 shrink-0">
              <div class="flex-1 min-w-[140px]">
                <div class="flex flex-wrap items-center gap-1 text-[11px] text-stone-900">
                  <span class="text-stone-500">Ticket :</span> <strong>${escH(r.libelle)}</strong>
                  <span class="text-stone-400">↔</span>
                  <span class="text-[9px] font-black px-1.5 py-0.2 rounded-full ${r.source === "course" ? "bg-emerald-100 text-emerald-800" : "bg-cyan-100 text-cyan-800"}">${r.source === "course" ? "🛒 Coché" : "🧊 Stock"}</span>
                  <strong>${escH(r.itemName)}</strong>
                </div>
                <div class="text-[10px] text-stone-400">${r.linePrice ? `Ligne ticket : ${r.linePrice.toFixed(2)} €` : ""}${r.linePrice && r.note ? " • " : ""}${r.note ? escH(r.note) : ""}</div>
              </div>
              <div class="flex items-center gap-1 shrink-0">
                <input type="number" step="0.01" min="0" value="${r.unitPrice}" onchange="updateReceiptField('prixCoches', ${i}, 'unitPrice', this.value)" class="w-16 px-1.5 py-1 border border-emerald-300 rounded-lg text-xs font-black text-center bg-emerald-50/40">
                <span class="text-[10px] font-bold text-stone-500">€/${escH(r.priceUnit)}</span>
              </div>
            </div>`).join("")}` : '<p class="text-[11px] text-stone-400 italic bg-white rounded-xl p-2 border border-stone-200">Aucun article coché ou en stock rapproché sur ce ticket.</p>'}
      </div>
    </details>`;

  // Bloc 4 : Articles cochés en courses mais absents de ce ticket
  let blk4 = "";
  if (checkedCountAtScan === 0) {
    blk4 = `<div class="bg-stone-50 border border-stone-200 rounded-xl px-3 py-2 text-[11px] text-stone-500 italic">4. ℹ️ Aucun article coché dans la liste active pour vérifier d'éventuels oublis sur le ticket.</div>`;
  } else if (absents.length === 0) {
    blk4 = `<div class="bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 text-[11px] text-emerald-800 font-bold">4. ✅ Tous vos articles cochés (${checkedCountAtScan}) ont bien été retrouvés sur ce ticket !</div>`;
  } else {
    blk4 = `
      <details ${_receiptDetailsState.absents ? "open" : ""} ontoggle="onReceiptDetailsToggle('absents', this.open)" class="bg-rose-50/50 border border-rose-200 rounded-xl p-2.5 text-xs">
        <summary class="font-black uppercase text-[11px] text-rose-800 cursor-pointer select-none">
          4. ⚠️ Cochés en courses mais absents du ticket (${absents.length})
        </summary>
        <div class="mt-2 space-y-1.5">
          <div class="flex items-center justify-between gap-2 pb-0.5">
            <span class="text-[10px] text-rose-800">Coché par erreur ou acheté ailleurs ? Cochez <strong>uniquement</strong> pour décocher de la liste et retirer du stock.</span>
            <button type="button" onclick="toggleReceiptSectionAll('absents', false)" class="text-[10px] font-bold px-2 py-0.5 rounded bg-stone-200 text-stone-600 shrink-0">Aucun</button>
          </div>
          ${absents.map((r, i) => `
            <label class="flex flex-wrap items-center gap-2 bg-white border ${r.sameStore ? "border-rose-200" : "border-stone-200"} rounded-xl p-2 text-xs cursor-pointer">
              <input type="checkbox" ${r.include ? "checked" : ""} onchange="updateReceiptField('absents', ${i}, 'include', this.checked)" class="w-4 h-4 accent-rose-600 shrink-0">
              <div class="flex-1 min-w-[130px]">
                <div class="font-extrabold text-stone-900 flex flex-wrap items-center gap-1.5">
                  <span>${escH(r.name)}</span>
                  <span class="text-[10px] font-bold text-stone-500">(${escH(String(r.qty).replace(".", ","))} ${escH(r.unit)})</span>
                </div>
                <div class="text-[10px] flex flex-wrap items-center gap-1.5 mt-0.5">
                  ${r.sameStore
                    ? `<span class="font-bold text-rose-700">⚠️ Absent de ce ticket${r.store ? " (" + escH(r.store) + ")" : ""}</span>`
                    : `<span class="font-semibold text-sky-700">🏪 Prévu chez ${escH(r.store)} (autre magasin ?)</span>`}
                  ${r.stockAdded ? `<span class="text-stone-400">• 🧊 rangé au stock</span>` : ""}
                </div>
              </div>
              <span class="text-[10px] font-bold text-rose-600 shrink-0">Retirer ?</span>
            </label>`).join("")}
        </div>
      </details>`;
  }

  // Bloc 5 (REPLIÉ par défaut) : Ignorés automatiquement
  const blk5 = ignores.length ? `
    <details ${_receiptDetailsState.ignores ? "open" : ""} ontoggle="onReceiptDetailsToggle('ignores', this.open)" class="bg-stone-100 border border-stone-200 rounded-xl p-2.5 text-xs">
      <summary class="font-bold text-stone-500 cursor-pointer select-none">5. 🚫 Ignorés automatiquement (${ignores.length} — non-alimentaire, remises, sacs)</summary>
      <div class="mt-2 space-y-1 text-[11px] text-stone-500">
        ${ignores.map(x => `<div class="flex justify-between gap-2 border-t border-stone-200/70 pt-1"><span>${escH(x.libelle)}</span><span class="italic text-stone-400 shrink-0">${escH(x.raison)}</span></div>`).join("")}
      </div>
    </details>` : "";

  body.innerHTML = headerInfo + blk1 + blk2 + blk3 + blk4 + blk5;
  updateReceiptApplySummary();
}

function applyReceiptReview() {
  if (!_receiptState) { closeReceiptModal(); return; }
  let nHors = 0, nVar = 0, nPrix = 0, nAbs = 0;

  // 1. Achats alimentaires hors-liste sélectionnés manuellement
  _receiptState.horsListe.filter(r => r.include).forEach(r => {
    addFoodItemToStockWithPack(r.name, r.qty, r.unit, r.loc, r.variant || "", "", true);
    const p = parseFloat(r.unitPrice);
    if (!isNaN(p) && p >= 0) {
      itemPrices[normalizeIngredientKey(r.name)] = Math.round(p * 100) / 100;
      nPrix++;
    }
    nHors++;
  });

  // 2. Variantes & remplacements dans le stock (protection contre double déduction d'un même article)
  const deductedOldRefs = new Set();
  _receiptState.variantes.filter(r => r.include).forEach(r => {
    const refKey = r.source === "course" ? ("C" + r.shoppingItemId) : ("S" + r.stockItemId);
    if (!deductedOldRefs.has(refKey)) {
      deductedOldRefs.add(refKey);
      let oldIdx = -1;
      if (r.stockItemId !== null && r.stockItemId !== undefined) {
        oldIdx = stock.findIndex(s => String(s.id) === String(r.stockItemId));
      }
      if (oldIdx < 0) {
        oldIdx = stock.findIndex(s => s.normKey === r.oldNormKey && s.unit === r.oldBaseUnit);
      }
      if (oldIdx >= 0) {
        stock[oldIdx].qty = Math.round((stock[oldIdx].qty - (parseFloat(r.oldQty) || 0)) * 10) / 10;
        if (stock[oldIdx].qty <= 0) stock.splice(oldIdx, 1);
        else if (typeof syncStockPackCountAfterDeduct === "function") syncStockPackCountAfterDeduct(stock[oldIdx]);
      }
    }
    addFoodItemToStockWithPack(r.newName, r.qty, r.unit, r.loc, r.variant || "", "", true);
    const newNorm = normalizeIngredientKey(r.newName);
    const p = parseFloat(r.unitPrice);
    if (!isNaN(p) && p >= 0) {
      itemPrices[newNorm] = Math.round(p * 100) / 100;
      nPrix++;
    }
    if (r.shoppingItemId !== null && r.shoppingItemId !== undefined) {
      const shopIt = shoppingList.find(x => String(x.id) === String(r.shoppingItemId));
      if (shopIt) {
        shopIt.name = r.newName;
        shopIt.normKey = newNorm;
        shopIt.qty = r.qty;
        shopIt.unit = r.unit;
        shopIt.stockAddedQty = baseOf(r.qty, r.unit).qty;
      }
    }
    nVar++;
  });

  // 3. Prix seuls sur articles déjà cochés ou en stock (zéro modification du stock)
  _receiptState.prixCoches.filter(r => r.include).forEach(r => {
    const p = parseFloat(r.unitPrice);
    if (!isNaN(p) && p >= 0) {
      itemPrices[r.normKey] = Math.round(p * 100) / 100;
      nPrix++;
    }
  });

  // 4. Articles cochés mais absents du ticket : décocher & retirer du stock (seulement si cochés explicitement)
  _receiptState.absents.filter(r => r.include).forEach(r => {
    const shopIt = shoppingList.find(x => String(x.id) === String(r.shoppingItemId));
    if (!shopIt) return;
    if (shopIt.stockAdded) {
      const b = baseOf(shopIt.stockAddedQty || shopIt.qty, shopIt.unit);
      let idx = stock.findIndex(s => s.normKey === shopIt.normKey && s.unit === b.unit);
      if (idx < 0 && shopIt.variant) {
        idx = stock.findIndex(s => s.normKey === shopIt.normKey && (s.variant || "") === shopIt.variant);
      }
      if (idx >= 0) {
        const deductVal = stock[idx].unit === b.unit ? b.qty : (parseFloat(shopIt.qty) || 0);
        stock[idx].qty = Math.round((stock[idx].qty - deductVal) * 10) / 10;
        if (stock[idx].qty <= 0) stock.splice(idx, 1);
        else if (typeof syncStockPackCountAfterDeduct === "function") syncStockPackCountAfterDeduct(stock[idx]);
      }
      shopIt.stockAdded = false;
      shopIt.stockAddedQty = null;
    }
    shopIt.checked = false;
    nAbs++;
  });

  if (nPrix) saveItemPrices();
  if (nVar || nHors || nAbs) saveStock();
  if (nVar || nAbs) saveShoppingList();

  renderShoppingList();
  renderStockAll();
  _receiptState = null;
  closeReceiptModal();

  if (nPrix || nVar || nHors || nAbs) {
    const parts = [];
    if (nHors) parts.push(`${nHors} ajout(s) au stock`);
    if (nVar) parts.push(`${nVar} remplacement(s)`);
    if (nPrix) parts.push(`${nPrix} prix`);
    if (nAbs) parts.push(`${nAbs} retiré(s)/décoché(s)`);
    notify(`🧾 Ticket appliqué : ${parts.join(" • ")}.`);
  } else {
    notify("Aucune ligne sélectionnée : aucune modification effectuée.");
  }
}
