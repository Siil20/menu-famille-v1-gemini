let _preferredModel = safeStorage.getItem("g1_geminiModel") || "";
let _aiSortItems = null;
let _aiSortAffShown = [];
let _aiSortFusShown = [];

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
  if (!key) throw new Error("Clé API manquante (Réglages → Assistant IA).");
  const allModels = ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-flash-latest"];
  const models = _preferredModel ? [_preferredModel, ...allModels.filter(m => m !== _preferredModel)] : allModels;
  let lastMsg = "";

  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`;
    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: { temperature: 0.1, response_mime_type: "application/json" }
        })
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        lastMsg = err?.error?.message || `Erreur ${resp.status}`;
        if (resp.status === 400 || resp.status === 401 || resp.status === 403) throw new Error(`Clé API refusée : ${lastMsg}`);
        continue;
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
  throw new Error(lastMsg || "Échec de l'appel Gemini.");
}

async function testGeminiKey() {
  const st = document.getElementById("ai-test-status");
  if (st) st.textContent = "Test en cours…";
  try {
    await callGemini([{ text: '{"ok":true}' }]);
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

function closeAiSortModal() {
  document.getElementById("ai-sort-modal")?.classList.add("hidden");
}

// Tri / regroupement / propositions UNIQUEMENT sur la liste de courses (jamais sur les recettes)
async function runAiSort() {
  const unchecked = shoppingList.filter(it => !it.checked);
  if (!unchecked.length) { notify("Rien à trier."); return; }
  if (!getGeminiKey()) { notify("Configurez d'abord votre clé API Gemini."); switchTab("settings"); return; }

  const modal = document.getElementById("ai-sort-modal");
  const listEl = document.getElementById("ai-sort-list");
  modal.classList.remove("hidden");
  listEl.innerHTML = '<div class="text-xs text-stone-500 text-center py-8"><i class="fas fa-spinner fa-spin mr-1"></i> Analyse IA en cours…</div>';

  try {
    const items = unchecked.slice(0, 80);
    const lines = items.map((it, i) => `${i} | ${it.qty} ${it.unit} | ${it.name} | ${it.store} | ${it.aisle}`).join("\n");
    const prompt = `Voici une liste de courses (index | quantité | nom | magasin | rayon):\n${lines}\n\n` +
      `Règles STRICTES:\n` +
      `1. Affectations: corrige le magasin/rayon si clairement erroné. Enseignes: ${stores.join(", ")}. Rayons: ${JSON.stringify(aislesConfig)}.\n` +
      `2. Regroupements: propose une fusion UNIQUEMENT si c'est exactement le même produit. NE FUSIONNE PAS "oignon" et "oignon rouge", ni "steak haché en vrac" et "steak haché individuel", ni deux conditionnements différents que l'utilisateur veut garder séparés.\n` +
      `Réponds uniquement en JSON:\n{"affectations":[{"i":0,"store":"Lidl","aisle":"Fruits & Légumes"}],"fusions":[{"keep":1,"remove":2,"name":"Tomates","qty":800,"unit":"g","note":"Proposition optionnelle"}]}`;

    const txt = await callGemini([{ text: prompt }]);
    const j = parseAiJson(txt);
    _aiSortItems = items;
    _aiSortAffShown = (j.affectations || []).filter(a => a && items[a.i] && ((a.store && a.store !== items[a.i].store) || (a.aisle && a.aisle !== items[a.i].aisle)));
    _aiSortFusShown = (j.fusions || []).filter(f => f && items[f.keep] && items[f.remove] && f.keep !== f.remove);

    const parts = [];
    if (_aiSortAffShown.length) {
      parts.push('<div class="text-[10px] font-black uppercase text-indigo-600">📍 Affectations proposées</div>');
      _aiSortAffShown.forEach((a, idx) => {
        const it = _aiSortItems[a.i];
        parts.push(`<label class="flex items-center gap-2 bg-white border border-stone-200 rounded-xl p-2 text-[11px] cursor-pointer">
          <input type="checkbox" id="ai-aff-${idx}" checked class="accent-indigo-600">
          <span class="font-bold flex-1">${escH(it.name)}</span>
          <span class="text-indigo-700 font-black">${escH(a.store || it.store)} / ${escH(a.aisle || it.aisle)}</span>
        </label>`);
      });
    }
    if (_aiSortFusShown.length) {
      parts.push('<div class="text-[10px] font-black uppercase text-purple-600 pt-2">🔗 Regroupements proposés (décochez pour garder séparés)</div>');
      _aiSortFusShown.forEach((f, idx) => {
        const a = _aiSortItems[f.keep], b = _aiSortItems[f.remove];
        parts.push(`<label class="flex items-start gap-2 bg-white border border-stone-200 rounded-xl p-2 text-[11px] cursor-pointer">
          <input type="checkbox" id="ai-fus-${idx}" class="accent-purple-600 mt-0.5">
          <span class="flex-1"><strong>${escH(f.name || a.name)}</strong> : ${escH(a.qty + " " + a.unit)} + ${escH(b.qty + " " + b.unit)} → <strong>${escH((f.qty ?? a.qty) + " " + (f.unit || a.unit))}</strong>${f.note ? `<br><span class="text-stone-400">${escH(f.note)}</span>` : ""}</span>
        </label>`);
      });
    }
    listEl.innerHTML = parts.length ? parts.join("") : '<div class="text-xs text-stone-500 text-center py-6">Rien à corriger 👍</div>';
  } catch (e) {
    listEl.innerHTML = `<div class="text-xs text-red-600 p-3">❌ ${escH(e.message)}</div>`;
  }
}

function applyAiSort() {
  if (!_aiSortItems) { closeAiSortModal(); return; }
  let nAff = 0, nFus = 0;
  _aiSortAffShown.forEach((a, idx) => {
    if (!document.getElementById(`ai-aff-${idx}`)?.checked) return;
    const it = _aiSortItems[a.i];
    if (a.store) it.store = a.store;
    if (a.aisle) it.aisle = a.aisle;
    productPrefs[it.normKey] = { store: it.store, aisle: it.aisle };
    nAff++;
  });
  const removed = {};
  _aiSortFusShown.forEach((f, idx) => {
    if (!document.getElementById(`ai-fus-${idx}`)?.checked) return;
    const a = _aiSortItems[f.keep], b = _aiSortItems[f.remove];
    if (!a || !b || removed[a.id] || removed[b.id]) return;
    if (f.name) { a.name = f.name; a.normKey = normalizeIngredientKey(f.name); }
    if (f.qty != null) a.qty = parseFloat(f.qty) || a.qty;
    if (f.unit) a.unit = f.unit;
    removed[b.id] = true;
    nFus++;
  });
  if (nFus) shoppingList = shoppingList.filter(it => !removed[it.id]);
  if (nAff || nFus) {
    saveProductPrefs(); saveShoppingList(); renderShoppingList();
    notify(`✅ Tri IA appliqué (${nAff} affectation(s), ${nFus} fusion(s)).`);
  }
  closeAiSortModal();
}
