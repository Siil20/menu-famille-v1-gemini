// Menu Famille V1.1-final-2026-12-30b — js/storage.js
const _memoryStorage = {};
function freeLocalStorageSpace(keepKey = "") {
  try {
    // 1. Les photos & fiches recettes vivent désormais dans IndexedDB + Firebase : on purge tout reliquat localStorage
    if (keepKey !== "g1_mealPhotos") window.localStorage.removeItem("g1_mealPhotos");
    if (keepKey !== "g1_recipeDetails") window.localStorage.removeItem("g1_recipeDetails");
    // 2. On réduit les snapshots quotidiens à 1 seul si nécessaire
    if (keepKey !== "g1_dailySnapshots") {
      const raw = window.localStorage.getItem("g1_dailySnapshots");
      if (raw) {
        try {
          const snaps = JSON.parse(raw);
          const keys = Object.keys(snaps).sort().reverse();
          if (keys.length > 1) {
            const slim = {};
            slim[keys[0]] = snaps[keys[0]];
            window.localStorage.setItem("g1_dailySnapshots", JSON.stringify(slim));
          } else {
            window.localStorage.removeItem("g1_dailySnapshots");
          }
        } catch (_) {
          window.localStorage.removeItem("g1_dailySnapshots");
        }
      }
    }
  } catch (_) {}
}

const safeStorage = {
  getItem(key) {
    try { return window.localStorage.getItem(key); }
    catch (e) { return Object.prototype.hasOwnProperty.call(_memoryStorage, key) ? _memoryStorage[key] : null; }
  },
  setItem(key, val) {
    const str = String(val);
    _memoryStorage[key] = str;
    try {
      window.localStorage.setItem(key, str);
    } catch (e) {
      // Tentative automatique de libération d'espace + réessai silencieux
      if (!/mealPhotos|recipeDetails/.test(key)) {
        freeLocalStorageSpace(key);
        try {
          window.localStorage.setItem(key, str);
          return;
        } catch (e2) {
          if (key !== "g1_dailySnapshots") {
            try { window.localStorage.removeItem("g1_dailySnapshots"); window.localStorage.setItem(key, str); return; } catch (_) {}
          }
          if (!window._quotaWarned && key !== "g1_dailySnapshots") {
            window._quotaWarned = true;
            console.warn("Stockage local saturé :", key, e2);
            if (typeof notify === "function") notify("⚠️ Cache navigateur plein : vos données restent synchronisées sur Firebase.");
          }
        }
      }
    }
  },
  removeItem(key) {
    delete _memoryStorage[key];
    try { window.localStorage.removeItem(key); } catch (e) {}
  }
};

// ==================== MINI CACHE INDEXEDDB (PHOTOS & FICHES RECETTES — HORS QUOTA 5 Mo) ====================
const mediaCache = (() => {
  const DB_NAME = "menu_famille_media_v1";
  let _dbPromise = null;
  function open() {
    if (typeof indexedDB === "undefined") return Promise.resolve(null);
    if (_dbPromise) return _dbPromise;
    _dbPromise = new Promise(resolve => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const d = req.result;
          if (!d.objectStoreNames.contains("photos")) d.createObjectStore("photos");
          if (!d.objectStoreNames.contains("recipes")) d.createObjectStore("recipes");
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch (e) { resolve(null); }
    });
    return _dbPromise;
  }
  async function getAll(storeName) {
    const d = await open();
    if (!d) return {};
    return new Promise(resolve => {
      try {
        const tx = d.transaction(storeName, "readonly");
        const st = tx.objectStore(storeName);
        const out = {};
        const cur = st.openCursor();
        cur.onsuccess = ev => {
          const c = ev.target.result;
          if (c) { out[c.key] = c.value; c.continue(); }
          else resolve(out);
        };
        cur.onerror = () => resolve({});
      } catch (e) { resolve({}); }
    });
  }
  async function put(storeName, key, val) {
    const d = await open();
    if (!d) return;
    return new Promise(resolve => {
      try {
        const tx = d.transaction(storeName, "readwrite");
        tx.objectStore(storeName).put(val, key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (e) { resolve(false); }
    });
  }
  async function putMany(storeName, mapObj) {
    const d = await open();
    if (!d || !mapObj) return;
    const entries = Object.entries(mapObj);
    if (!entries.length) return;
    return new Promise(resolve => {
      try {
        const tx = d.transaction(storeName, "readwrite");
        const st = tx.objectStore(storeName);
        entries.forEach(([k, v]) => { if (k && v != null) st.put(v, k); });
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (e) { resolve(false); }
    });
  }
  async function del(storeName, key) {
    const d = await open();
    if (!d) return;
    return new Promise(resolve => {
      try {
        const tx = d.transaction(storeName, "readwrite");
        tx.objectStore(storeName).delete(key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (e) { resolve(false); }
    });
  }
  async function clearAll() {
    const d = await open();
    if (!d) return;
    return new Promise(resolve => {
      try {
        const tx = d.transaction(["photos", "recipes"], "readwrite");
        tx.objectStore("photos").clear();
        tx.objectStore("recipes").clear();
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (e) { resolve(false); }
    });
  }
  return { getAll, put, putMany, del, clearAll };
})();

function safeJsonParse(key, fallback) {
  try {
    const raw = safeStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (e) {
    return fallback;
  }
}

function escH(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escA(s) {
  return String(s == null ? "" : s).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

function normalizeIngredientKey(rawName) {
  return String(rawName || "")
    .toLowerCase()
    .trim()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/^(des |de la |du |de l'|d'|un |une |les |le |la )/, "")
    .replace(/\s+/g, " ");
}

function looseIngredientTokens(rawName) {
  const STOP = new Set(["de", "du", "des", "d", "la", "le", "les", "l", "a", "au", "aux", "en", "et", "frais", "fraiche", "surgele", "surgelee", "conserve"]);
  return String(rawName || "")
    .toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/steack/g, "steak")
    .replace(/knaki|kancki/g, "knacki")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(w => w.length > 2 && !STOP.has(w) && !/^\d+(g|kg|ml|cl|l)?$/.test(w))
    .map(w => w.replace(/(e?s|x)$/, ""));
}

function normalizeTitleKey(str) {
  return String(str || "")
    .toLowerCase()
    .trim()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/\([^)]*\)/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Recherche souple mot par mot (ignore de/du/des/la/le, accents, œ/oe, ordre des mots et pluriels)
function normalizeSearchText(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function matchesSearchQuery(query, ...texts) {
  const qNorm = normalizeSearchText(query);
  if (!qNorm) return true;
  const STOP = new Set(["de", "du", "des", "d", "la", "le", "les", "l", "a", "au", "aux", "et"]);
  let tokens = qNorm.split(" ").filter(Boolean);
  const meaningful = tokens.filter(t => !STOP.has(t));
  if (meaningful.length) tokens = meaningful;

  const haystack = " " + normalizeSearchText(texts.join(" ")) + " ";
  return tokens.every(tok => {
    if (haystack.includes(tok)) return true;
    if (tok.length > 3 && /[sx]$/.test(tok)) return haystack.includes(tok.slice(0, -1));
    return false;
  });
}

function safeDocId(str) {
  const cleaned = String(str || "")
    .toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
  return cleaned || ("id-" + Date.now());
}

function localISODate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function addDaysISO(iso, days) {
  const [y, m, d] = String(iso).split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  return localISODate(dt);
}

// Renvoie le samedi qui a démarré la semaine en cours (Sam→Ven)
function currentSaturdayISO() {
  const d = new Date();
  const daysSinceSat = (d.getDay() + 1) % 7;
  d.setDate(d.getDate() - daysSinceSat);
  return localISODate(d);
}

function baseOf(qty, unit) {
  let q = parseFloat(qty) || 0;
  let u = (unit || "pièce(s)").trim();
  if (u === "kg") { q *= 1000; u = "g"; }
  if (u === "L" || u === "cl") { q *= (u === "cl" ? 10 : 1000); u = "ml"; }
  return { qty: q, unit: u };
}

const DEFAULT_RANDOM_RULES = {
  fridayPasta: true,
  fishPerWeek: 1,
  maxBeefPerWeek: 2,
  quickWeeknights: true,
  prioritizeStock: true,
  cooldownDays: 14
};

// ==================== ÉTAT GLOBAL ====================
let meals = safeJsonParse("g1_meals", []);
let weeksData = safeJsonParse("g1_weeks", {});
let startDate = safeStorage.getItem("g1_startDate") || currentSaturdayISO();
let defaultGuests = parseInt(safeStorage.getItem("g1_defaultGuests"), 10) || 5;
let shoppingList = safeJsonParse("g1_shoppingList", []);
let recurringGroups = safeJsonParse("g1_recurringGroups", []);
let shoppingHistory = safeJsonParse("g1_shoppingHistory", []);
let productPrefs = safeJsonParse("g1_productPrefs", {});
let manualQtyOverrides = safeJsonParse("g1_manualQtyOverrides", {});
let itemPrices = safeJsonParse("g1_itemPrices", {});
let stores = safeJsonParse("g1_stores", ["Lidl", "Carrefour"]);
let aislesConfig = safeJsonParse("g1_aislesConfig", {
  Lidl: [...DEFAULT_AISLES_LIDL],
  Carrefour: [...DEFAULT_AISLES_CARREFOUR]
});
let stock = safeJsonParse("g1_stock", []);
let stockLocations = safeJsonParse("g1_stockLocations", DEFAULT_STOCK_LOCATIONS.map(l => ({ ...l })));
let vacationMode = safeJsonParse("g1_vacationMode", false);
let randomRules = Object.assign({}, DEFAULT_RANDOM_RULES, safeJsonParse("g1_randomRules", {}));
let aliasGroups = safeJsonParse("g1_aliasGroups", []);
if (!Array.isArray(aliasGroups)) aliasGroups = [];
else aliasGroups = sanitizeAliasGroups(aliasGroups);
let unitPrefs = safeJsonParse("g1_unitPrefs", {});
if (!unitPrefs || typeof unitPrefs !== "object" || Array.isArray(unitPrefs)) unitPrefs = {};

let mealPhotos = safeJsonParse("g1_mealPhotos", {});
let recipeDetails = safeJsonParse("g1_recipeDetails", {});

// Migration transparente : déplace photos et fiches hors de localStorage (5 Mo) vers IndexedDB
(async function hydrateAndMigrateMediaCache() {
  try {
    const hadLegacyPhotos = !!window.localStorage.getItem("g1_mealPhotos");
    const hadLegacyRecipes = !!window.localStorage.getItem("g1_recipeDetails");
    if (hadLegacyPhotos && Object.keys(mealPhotos).length) {
      await mediaCache.putMany("photos", mealPhotos);
      safeStorage.removeItem("g1_mealPhotos");
    }
    if (hadLegacyRecipes && Object.keys(recipeDetails).length) {
      await mediaCache.putMany("recipes", recipeDetails);
      safeStorage.removeItem("g1_recipeDetails");
    }
    const [cachedPhotos, cachedRecipes] = await Promise.all([
      mediaCache.getAll("photos"),
      mediaCache.getAll("recipes")
    ]);
    let addedPhotos = 0;
    Object.keys(cachedPhotos).forEach(k => {
      if (!mealPhotos[k]) { mealPhotos[k] = cachedPhotos[k]; addedPhotos++; }
    });
    Object.keys(cachedRecipes).forEach(k => {
      if (!recipeDetails[k]) recipeDetails[k] = cachedRecipes[k];
    });
    if (addedPhotos && typeof renderMealList === "function") renderMealList();
    if (typeof renderStorageUsageBox === "function") renderStorageUsageBox();
  } catch (e) {}
})();

let db = null;
let unsubscribeFirestore = null;
let isApplyingRemoteUpdate = false;
let cloudEverConnected = false;
let pendingCloudPush = false;
let lastLocalWrite = 0;
let _syncTimer = null;
const _syncClientId = "c_" + Math.random().toString(36).slice(2, 10) + "_" + Date.now().toString(36);

function markLocalWrite() { lastLocalWrite = Date.now(); }

function saveMeals() { markLocalWrite(); safeStorage.setItem("g1_meals", JSON.stringify(meals)); syncToCloud(); }
function saveWeeks() { markLocalWrite(); safeStorage.setItem("g1_weeks", JSON.stringify(weeksData)); syncToCloud(); }
function saveShoppingList() { markLocalWrite(); safeStorage.setItem("g1_shoppingList", JSON.stringify(shoppingList)); syncToCloud(); }
function saveRecurring() { markLocalWrite(); safeStorage.setItem("g1_recurringGroups", JSON.stringify(recurringGroups)); syncToCloud(); }
function saveHistory() { markLocalWrite(); safeStorage.setItem("g1_shoppingHistory", JSON.stringify(shoppingHistory)); syncToCloud(); }
function saveProductPrefs() { markLocalWrite(); safeStorage.setItem("g1_productPrefs", JSON.stringify(productPrefs)); syncToCloud(); }
function saveManualOverrides() { markLocalWrite(); safeStorage.setItem("g1_manualQtyOverrides", JSON.stringify(manualQtyOverrides)); syncToCloud(); }
function saveItemPrices() { markLocalWrite(); safeStorage.setItem("g1_itemPrices", JSON.stringify(itemPrices)); syncToCloud(); }
function saveStores() { markLocalWrite(); safeStorage.setItem("g1_stores", JSON.stringify(stores)); syncToCloud(); }
function saveAislesConfig() { markLocalWrite(); safeStorage.setItem("g1_aislesConfig", JSON.stringify(aislesConfig)); syncToCloud(); }
function saveStock() { markLocalWrite(); safeStorage.setItem("g1_stock", JSON.stringify(stock)); syncToCloud(); }
function saveStockLocations() { markLocalWrite(); safeStorage.setItem("g1_stockLocations", JSON.stringify(stockLocations)); syncToCloud(); }
function saveVacationMode() { markLocalWrite(); safeStorage.setItem("g1_vacationMode", JSON.stringify(vacationMode)); syncToCloud(); }
function saveRandomRules() { markLocalWrite(); safeStorage.setItem("g1_randomRules", JSON.stringify(randomRules)); syncToCloud(); }
function saveAliasGroups() { markLocalWrite(); safeStorage.setItem("g1_aliasGroups", JSON.stringify(aliasGroups)); syncToCloud(); }
function saveUnitPrefs() { markLocalWrite(); safeStorage.setItem("g1_unitPrefs", JSON.stringify(unitPrefs)); syncToCloud(); }

function sanitizeAliasGroups(arr) {
  if (!Array.isArray(arr)) return [];
  return arr
    .filter(g => g && typeof g === "object" && (g.canonKey || g.nom))
    .map(g => {
      const nom = String(g.nom || g.canonKey || "").trim();
      const canonKey = normalizeIngredientKey(g.canonKey || nom);
      const variantes = Array.isArray(g.variantes) ? [...new Set(g.variantes.map(v => String(v || "").trim()).filter(Boolean))] : [];
      const keysSet = new Set();
      if (Array.isArray(g.keys)) g.keys.forEach(k => { const nk = normalizeIngredientKey(k); if (nk && nk !== canonKey) keysSet.add(nk); });
      variantes.forEach(v => { const nk = normalizeIngredientKey(v); if (nk && nk !== canonKey) keysSet.add(nk); });
      return { nom: nom || canonKey, canonKey, variantes, keys: [...keysSet] };
    })
    .filter(g => g.canonKey && g.keys.length > 0);
}

function aliasLookup(normKey) {
  const nk = normalizeIngredientKey(normKey);
  if (!nk || !Array.isArray(aliasGroups) || !aliasGroups.length) return null;
  for (let i = 0; i < aliasGroups.length; i++) {
    const g = aliasGroups[i];
    if (!g || !g.canonKey) continue;
    if (g.canonKey === nk) return { key: g.canonKey, nom: g.nom || g.canonKey };
    if (Array.isArray(g.keys) && g.keys.indexOf(nk) !== -1) return { key: g.canonKey, nom: g.nom || g.canonKey };
  }
  return null;
}

function fixStockNormKeys() {
  let changed = false;
  if (!Array.isArray(stock)) { stock = []; return false; }
  stock.forEach(s => {
    if (!s || !s.name) return;
    const expected = normalizeIngredientKey(s.name);
    if (s.normKey !== expected) {
      s.normKey = expected;
      changed = true;
    }
  });
  if (changed) safeStorage.setItem("g1_stock", JSON.stringify(stock));
  return changed;
}

// ==================== SOUS-COLLECTIONS FIRESTORE ====================
async function saveMealPhoto(rawKey, dataUrl) {
  if (!rawKey || !dataUrl) return;
  const docKey = safeDocId(rawKey);
  mealPhotos[docKey] = dataUrl;
  mediaCache.put("photos", docKey, dataUrl);
  if (db && cloudEverConnected) {
    const familyId = safeStorage.getItem("g1_fbFamilyId") || DEFAULT_FAMILY_ID;
    try {
      await db.collection("families").doc(familyId).collection("photos").doc(docKey).set({
        dataUrl,
        updatedAt: new Date().toISOString()
      });
    } catch (e) { console.warn("Upload photo impossible :", e); }
  }
}

async function deleteMealPhoto(rawKey) {
  if (!rawKey) return;
  const docKey = safeDocId(rawKey);
  if (mealPhotos[docKey]) {
    delete mealPhotos[docKey];
  }
  mediaCache.del("photos", docKey);
  if (db && cloudEverConnected) {
    const familyId = safeStorage.getItem("g1_fbFamilyId") || DEFAULT_FAMILY_ID;
    try {
      await db.collection("families").doc(familyId).collection("photos").doc(docKey).delete();
    } catch (e) { console.warn("Suppression photo cloud impossible :", e); }
  }
}

function getMealPhoto(meal) {
  if (!meal) return null;
  if (meal.photoKey && mealPhotos[meal.photoKey]) return mealPhotos[meal.photoKey];
  if (meal.rkId && mealPhotos[safeDocId(meal.rkId)]) return mealPhotos[safeDocId(meal.rkId)];
  const k1 = safeDocId(normalizeTitleKey(meal.name));
  if (mealPhotos[k1]) return mealPhotos[k1];
  if (typeof fuzzyRecipeKey === "function") {
    const k2 = safeDocId(fuzzyRecipeKey(meal.name));
    if (mealPhotos[k2]) return mealPhotos[k2];
  }
  return null;
}

async function saveRecipeDetail(rawKey, detailObj) {
  if (!rawKey || !detailObj) return;
  const docKey = safeDocId(rawKey);
  recipeDetails[docKey] = detailObj;
  mediaCache.put("recipes", docKey, detailObj);
  if (db && cloudEverConnected) {
    const familyId = safeStorage.getItem("g1_fbFamilyId") || DEFAULT_FAMILY_ID;
    try {
      await db.collection("families").doc(familyId).collection("recipes").doc(docKey).set({
        ...detailObj,
        updatedAt: new Date().toISOString()
      }, { merge: true });
    } catch (e) { console.warn("Upload fiche recette impossible :", e); }
  }
}

async function fetchRecipeDetail(meal) {
  if (!meal) return null;
  const docKey = safeDocId(meal.detailKey || meal.rkId || normalizeTitleKey(meal.name));
  if (recipeDetails[docKey]) return recipeDetails[docKey];
  if (db && cloudEverConnected) {
    const familyId = safeStorage.getItem("g1_fbFamilyId") || DEFAULT_FAMILY_ID;
    try {
      const snap = await db.collection("families").doc(familyId).collection("recipes").doc(docKey).get();
      if (snap.exists) {
        recipeDetails[docKey] = snap.data();
        mediaCache.put("recipes", docKey, recipeDetails[docKey]);
        return recipeDetails[docKey];
      }
    } catch (e) { console.warn("Lecture fiche recette impossible :", e); }
  }
  return null;
}

async function loadPhotosFromCloud(familyId) {
  if (!db) return;
  try {
    const snap = await db.collection("families").doc(familyId).collection("photos").get();
    let count = 0;
    snap.forEach(doc => {
      const d = doc.data();
      if (d && d.dataUrl) { mealPhotos[doc.id] = d.dataUrl; count++; }
    });
    if (count) {
      mediaCache.putMany("photos", mealPhotos);
      if (typeof renderMealList === "function") renderMealList();
      if (typeof renderStorageUsageBox === "function") renderStorageUsageBox();
    }
  } catch (e) { console.warn("Chargement photos cloud :", e); }
}

// ==================== CONNEXION FIREBASE ====================
function initFirebaseFromStorage() {
  const savedCfg = safeStorage.getItem("g1_fbConfig");
  const familyId = safeStorage.getItem("g1_fbFamilyId") || DEFAULT_FAMILY_ID;
  const fidEl = document.getElementById("fb-family-id");
  if (fidEl) fidEl.value = familyId;

  let cfg = DEFAULT_FIREBASE_CONFIG;
  if (savedCfg) {
    try { cfg = JSON.parse(savedCfg); } catch (e) { cfg = DEFAULT_FIREBASE_CONFIG; }
  }
  const inp = document.getElementById("fb-config-input");
  if (inp) inp.value = JSON.stringify(cfg, null, 2);
  connectFirebase(cfg, familyId);
}

function parseLooseFirebaseConfig(rawText) {
  const match = String(rawText || "").trim().match(/\{[\s\S]*\}/);
  if (!match) throw new Error("Aucun bloc { ... } trouvé.");
  const block = match[0];
  try { return JSON.parse(block); }
  catch (e1) {
    return JSON.parse(block.replace(/([{,]\s*)([a-zA-Z0-9_]+)(\s*):/g, '$1"$2":').replace(/,\s*([}\]])/g, "$1"));
  }
}

function saveAndConnectFirebase() {
  const raw = document.getElementById("fb-config-input").value.trim();
  const familyId = document.getElementById("fb-family-id").value.trim() || DEFAULT_FAMILY_ID;
  try {
    const cfg = parseLooseFirebaseConfig(raw);
    safeStorage.setItem("g1_fbConfig", JSON.stringify(cfg));
    safeStorage.setItem("g1_fbFamilyId", familyId);
    connectFirebase(cfg, familyId);
    document.getElementById("fb-config-box")?.classList.add("hidden");
  } catch (e) {
    alert("Format Firebase invalide. Copiez le bloc { \"apiKey\": ... }.");
  }
}

function connectFirebase(cfg, familyId) {
  try {
    if (typeof firebase === "undefined") { updateSyncUI(false, "Hors-ligne"); return; }
    if (!firebase.apps.length) firebase.initializeApp(cfg);
    db = firebase.firestore();
    if (unsubscribeFirestore) { unsubscribeFirestore(); unsubscribeFirestore = null; }

    const attach = () => {
      const docRef = db.collection("families").doc(familyId);
      unsubscribeFirestore = docRef.onSnapshot(snap => {
        cloudEverConnected = true;
        updateSyncUI(true, familyId);
        if (!snap.exists) { syncToCloud(); return; }
        const data = snap.data();
        if (!data) return;
        if (snap.metadata && snap.metadata.hasPendingWrites) return;
        if (data._lastClientId) {
          if (data._lastClientId === _syncClientId && Date.now() - lastLocalWrite < 4000) return;
        } else if (Date.now() - lastLocalWrite < 4000) {
          return;
        }

        isApplyingRemoteUpdate = true;
        try {
          if (Array.isArray(data.meals)) meals = data.meals;
          if (data.weeksData && typeof data.weeksData === "object") weeksData = data.weeksData;
          if (data.startDate) {
            startDate = data.startDate;
            const sd = document.getElementById("start-date");
            if (sd) sd.value = startDate;
          }
          if (typeof data.defaultGuests === "number" && data.defaultGuests > 0) {
            defaultGuests = data.defaultGuests;
            const dg = document.getElementById("default-guests");
            if (dg) dg.value = defaultGuests;
          }
          if (Array.isArray(data.shoppingList)) shoppingList = data.shoppingList;
          if (Array.isArray(data.recurringGroups)) recurringGroups = data.recurringGroups;
          if (Array.isArray(data.shoppingHistory)) shoppingHistory = data.shoppingHistory;
          if (data.productPrefs && typeof data.productPrefs === "object") productPrefs = data.productPrefs;
          if (data.manualQtyOverrides && typeof data.manualQtyOverrides === "object") manualQtyOverrides = data.manualQtyOverrides;
          if (data.itemPrices && typeof data.itemPrices === "object") itemPrices = data.itemPrices;
          if (Array.isArray(data.stores) && data.stores.length) stores = data.stores;
          if (data.aislesConfig && typeof data.aislesConfig === "object") aislesConfig = data.aislesConfig;
          if (Array.isArray(data.stock)) { stock = data.stock; fixStockNormKeys(); }
          if (Array.isArray(data.stockLocations) && data.stockLocations.length) stockLocations = data.stockLocations;
          if (data.vacationMode !== undefined) vacationMode = !!data.vacationMode;
          if (data.randomRules && typeof data.randomRules === "object") {
            randomRules = Object.assign({}, DEFAULT_RANDOM_RULES, data.randomRules);
          }
          if (Array.isArray(data.aliasGroups)) aliasGroups = sanitizeAliasGroups(data.aliasGroups);
          if (data.unitPrefs && typeof data.unitPrefs === "object" && !Array.isArray(data.unitPrefs)) unitPrefs = data.unitPrefs;

          safeStorage.setItem("g1_meals", JSON.stringify(meals));
          safeStorage.setItem("g1_weeks", JSON.stringify(weeksData));
          safeStorage.setItem("g1_startDate", startDate);
          safeStorage.setItem("g1_defaultGuests", String(defaultGuests));
          safeStorage.setItem("g1_shoppingList", JSON.stringify(shoppingList));
          safeStorage.setItem("g1_recurringGroups", JSON.stringify(recurringGroups));
          safeStorage.setItem("g1_shoppingHistory", JSON.stringify(shoppingHistory));
          safeStorage.setItem("g1_productPrefs", JSON.stringify(productPrefs));
          safeStorage.setItem("g1_manualQtyOverrides", JSON.stringify(manualQtyOverrides));
          safeStorage.setItem("g1_itemPrices", JSON.stringify(itemPrices));
          safeStorage.setItem("g1_stores", JSON.stringify(stores));
          safeStorage.setItem("g1_aislesConfig", JSON.stringify(aislesConfig));
          safeStorage.setItem("g1_stock", JSON.stringify(stock));
          safeStorage.setItem("g1_stockLocations", JSON.stringify(stockLocations));
          safeStorage.setItem("g1_vacationMode", JSON.stringify(vacationMode));
          safeStorage.setItem("g1_randomRules", JSON.stringify(randomRules));
          safeStorage.setItem("g1_aliasGroups", JSON.stringify(aliasGroups));
          safeStorage.setItem("g1_unitPrefs", JSON.stringify(unitPrefs));

          if (typeof populateStoreSelects === "function") populateStoreSelects();
          if (typeof renderAll === "function") renderAll();
          if (typeof renderStorageUsageBox === "function") renderStorageUsageBox();
        } finally {
          isApplyingRemoteUpdate = false;
        }
        if (pendingCloudPush) { pendingCloudPush = false; syncToCloud(); }
      }, err => {
        cloudEverConnected = true;
        updateSyncUI(false, err.message);
      });
      loadPhotosFromCloud(familyId);
    };

    if (firebase.auth().currentUser) attach();
    else {
      updateSyncUI(false, "Connexion Google requise");
      firebase.auth().onAuthStateChanged(u => { if (u && !unsubscribeFirestore) attach(); });
    }
  } catch (err) {
    updateSyncUI(false, err.message);
  }
}

function signInGoogle() {
  try {
    const savedCfg = safeStorage.getItem("g1_fbConfig");
    let cfg = DEFAULT_FIREBASE_CONFIG;
    if (savedCfg) { try { cfg = JSON.parse(savedCfg); } catch (e) {} }
    const familyId = (document.getElementById("fb-family-id")?.value || safeStorage.getItem("g1_fbFamilyId") || DEFAULT_FAMILY_ID).trim();
    safeStorage.setItem("g1_fbFamilyId", familyId);
    if (!firebase.apps.length) firebase.initializeApp(cfg);
    const provider = new firebase.auth.GoogleAuthProvider();
    const isStandalone = (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
    const signIn = isStandalone ? firebase.auth().signInWithRedirect(provider) : firebase.auth().signInWithPopup(provider);
    signIn.then(() => connectFirebase(cfg, familyId)).catch(err => updateSyncUI(false, "Connexion échouée : " + err.message));
  } catch (err) {
    updateSyncUI(false, err.message);
  }
}

function disconnectFirebase() {
  if (unsubscribeFirestore) { unsubscribeFirestore(); unsubscribeFirestore = null; }
  if (typeof firebase !== "undefined" && firebase.auth) firebase.auth().signOut().catch(() => {});
  db = null;
  cloudEverConnected = false;
  updateSyncUI(false, "Déconnecté");
}

function flushSyncToCloud() {
  if (_syncTimer) { clearTimeout(_syncTimer); _syncTimer = null; }
  if (!db || isApplyingRemoteUpdate) return;
  if (!cloudEverConnected) { pendingCloudPush = true; return; }
  const familyId = safeStorage.getItem("g1_fbFamilyId") || DEFAULT_FAMILY_ID;
  const docRef = db.collection("families").doc(familyId);
  const rawPayload = {
    meals, weeksData, startDate, defaultGuests,
    shoppingList, recurringGroups, shoppingHistory,
    productPrefs, manualQtyOverrides, itemPrices,
    stores, aislesConfig, stock, stockLocations, vacationMode, randomRules, aliasGroups, unitPrefs,
    _lastClientId: _syncClientId,
    updatedAt: new Date().toISOString()
  };
  // Nettoyage des éventuels undefined + update() qui remplace intégralement chaque map racine
  // (weeksData, productPrefs, itemPrices, manualQtyOverrides, aislesConfig) afin que les
  // clés supprimées soient réellement effacées dans Firestore au lieu de réapparaître via merge:true.
  const payload = JSON.parse(JSON.stringify(rawPayload));
  docRef.update(payload).catch(err => {
    if (err && err.code === "not-found") {
      return docRef.set(payload);
    }
    throw err;
  }).catch(err => {
    console.error("Sync error:", err);
    if (typeof notify === "function") notify("⚠️ Synchro impossible : " + (err.code || err.message));
  });
}

function syncToCloud(immediate = false) {
  if (!db || isApplyingRemoteUpdate) return;
  if (!cloudEverConnected) { pendingCloudPush = true; return; }
  if (immediate) { flushSyncToCloud(); return; }
  if (_syncTimer) clearTimeout(_syncTimer);
  _syncTimer = setTimeout(flushSyncToCloud, 350);
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && _syncTimer) flushSyncToCloud();
  });
}
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    if (_syncTimer) flushSyncToCloud();
  });
}

function updateSyncUI(connected, info) {
  const badge = document.getElementById("sync-badge");
  const detail = document.getElementById("fb-status-detail");
  if (!badge || !detail) return;
  if (connected) {
    badge.className = "text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800";
    badge.innerHTML = `<i class="fas fa-cloud mr-1"></i>Synchro Direct`;
    detail.className = "text-xs font-bold px-3 py-1 rounded-full bg-emerald-100 text-emerald-800";
    detail.textContent = `✅ Connecté (${info})`;
  } else {
    badge.className = "text-[10px] font-bold px-2 py-0.5 rounded-full bg-stone-100 text-stone-500";
    badge.innerHTML = `<i class="fas fa-hdd mr-1"></i>Local`;
    detail.className = "text-xs font-bold px-3 py-1 rounded-full bg-red-50 text-red-700";
    detail.textContent = `Mode local (${info})`;
  }
  if (typeof renderStorageUsageBox === "function") renderStorageUsageBox();
}

function snapshotDaily() {
  try {
    const today = localISODate(new Date());
    const snaps = safeJsonParse("g1_dailySnapshots", {});
    snaps[today] = { at: new Date().toISOString(), meals, weeksData, shoppingList, aislesConfig, stock, aliasGroups, unitPrefs };
    Object.keys(snaps).sort().reverse().slice(3).forEach(k => delete snaps[k]);
    safeStorage.setItem("g1_dailySnapshots", JSON.stringify(snaps));
    if (typeof renderStorageUsageBox === "function") renderStorageUsageBox();
  } catch (e) {}
}

function snapshotCount() { return Object.keys(safeJsonParse("g1_dailySnapshots", {})).length; }

function restoreLatestSnapshot() {
  const snaps = safeJsonParse("g1_dailySnapshots", {});
  const keys = Object.keys(snaps).sort().reverse();
  if (!keys.length) { notify("Aucun snapshot disponible."); return; }
  const s = snaps[keys[0]];
  if (!confirm(`Restaurer la sauvegarde automatique du ${keys[0]} ?`)) return;
  if (Array.isArray(s.meals)) meals = s.meals;
  if (s.weeksData) weeksData = s.weeksData;
  if (Array.isArray(s.shoppingList)) shoppingList = s.shoppingList;
  if (s.aislesConfig) aislesConfig = s.aislesConfig;
  if (Array.isArray(s.stock)) stock = s.stock;
  if (Array.isArray(s.aliasGroups)) aliasGroups = sanitizeAliasGroups(s.aliasGroups);
  if (s.unitPrefs && typeof s.unitPrefs === "object" && !Array.isArray(s.unitPrefs)) unitPrefs = s.unitPrefs;
  saveMeals(); saveWeeks(); saveShoppingList(); saveAislesConfig(); saveStock(); saveAliasGroups(); saveUnitPrefs();
  renderAll();
  notify(`⏪ Snapshot du ${keys[0]} restauré.`);
}

function exportData() {
  const payload = {
    version: "g1", meals, weeksData, startDate, defaultGuests,
    shoppingList, recurringGroups, shoppingHistory,
    productPrefs, manualQtyOverrides, itemPrices,
    stores, aislesConfig, stock, stockLocations, vacationMode, randomRules, aliasGroups, unitPrefs
  };
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }));
  a.download = `menu-famille-gemini-${localISODate(new Date())}.json`;
  a.click();
}

function importData(e) {
  const file = e.target.files[0];
  if (!file) return;
  e.target.value = "";
  if (!confirm("Importer ce fichier complet ? Les données actuelles seront remplacées.")) return;
  const r = new FileReader();
  r.onload = (ev) => {
    try {
      const d = JSON.parse(ev.target.result);
      if (Array.isArray(d.meals)) meals = d.meals;
      if (d.weeksData && typeof d.weeksData === "object") weeksData = d.weeksData;
      if (d.startDate) startDate = d.startDate;
      if (d.defaultGuests) defaultGuests = d.defaultGuests;
      if (Array.isArray(d.shoppingList)) shoppingList = d.shoppingList;
      if (Array.isArray(d.recurringGroups)) recurringGroups = d.recurringGroups;
      if (Array.isArray(d.shoppingHistory)) shoppingHistory = d.shoppingHistory;
      if (d.productPrefs) productPrefs = d.productPrefs;
      if (d.manualQtyOverrides) manualQtyOverrides = d.manualQtyOverrides;
      if (d.itemPrices) itemPrices = d.itemPrices;
      if (Array.isArray(d.stores) && d.stores.length) stores = d.stores;
      if (d.aislesConfig) aislesConfig = d.aislesConfig;
      if (Array.isArray(d.stock)) { stock = d.stock; fixStockNormKeys(); }
      if (Array.isArray(d.stockLocations) && d.stockLocations.length) stockLocations = d.stockLocations;
      if (d.vacationMode !== undefined) vacationMode = !!d.vacationMode;
      if (d.randomRules && typeof d.randomRules === "object") {
        randomRules = Object.assign({}, DEFAULT_RANDOM_RULES, d.randomRules);
      }
      if (Array.isArray(d.aliasGroups)) aliasGroups = sanitizeAliasGroups(d.aliasGroups);
      if (d.unitPrefs && typeof d.unitPrefs === "object" && !Array.isArray(d.unitPrefs)) unitPrefs = d.unitPrefs;

      saveMeals(); saveWeeks(); saveShoppingList(); saveRecurring();
      saveHistory(); saveProductPrefs(); saveManualOverrides(); saveItemPrices();
      saveStores(); saveAislesConfig(); saveStock(); saveStockLocations();
      saveVacationMode(); saveRandomRules(); saveAliasGroups(); saveUnitPrefs();
      safeStorage.setItem("g1_startDate", startDate);
      safeStorage.setItem("g1_defaultGuests", String(defaultGuests));
      if (typeof populateStoreSelects === "function") populateStoreSelects();
      renderAll();
      notify("✅ Import JSON complet réussi.");
    } catch (err) { alert("Fichier JSON invalide : " + err.message); }
  };
  r.readAsText(file);
}

function importSettingsAndStockOnly(e) {
  const file = e.target.files[0];
  if (!file) return;
  e.target.value = "";
  if (!confirm("Importer uniquement Stock, Lieux, Enseignes/Rayons, Récurrents, Affectations, Regroupements et Prix ?")) return;
  const r = new FileReader();
  r.onload = (ev) => {
    try {
      const d = JSON.parse(ev.target.result);
      if (Array.isArray(d.stock)) { stock = d.stock; fixStockNormKeys(); saveStock(); }
      if (Array.isArray(d.stockLocations) && d.stockLocations.length) { stockLocations = d.stockLocations; saveStockLocations(); }
      if (Array.isArray(d.stores) && d.stores.length) { stores = d.stores; saveStores(); }
      if (d.aislesConfig) { aislesConfig = d.aislesConfig; saveAislesConfig(); }
      if (Array.isArray(d.recurringGroups)) { recurringGroups = d.recurringGroups; saveRecurring(); }
      if (d.productPrefs) { productPrefs = d.productPrefs; saveProductPrefs(); }
      if (d.itemPrices) { itemPrices = d.itemPrices; saveItemPrices(); }
      if (Array.isArray(d.aliasGroups)) { aliasGroups = sanitizeAliasGroups(d.aliasGroups); saveAliasGroups(); }
      if (d.unitPrefs && typeof d.unitPrefs === "object" && !Array.isArray(d.unitPrefs)) { unitPrefs = d.unitPrefs; saveUnitPrefs(); }
      if (typeof populateStoreSelects === "function") populateStoreSelects();
      renderAll();
      notify("✅ Stock, rayons, récurrents et affectations importés (plats intacts).");
    } catch (err) { alert("Fichier JSON invalide : " + err.message); }
  };
  r.readAsText(file);
}


// ==================== INDICATEUR CACHE LOCAL & NETTOYAGE MÉDIAS (V1.1) ====================
function getLocalStorageUsageStats() {
  const stats = { totalBytes: 0, photosBytes: 0, recipesBytes: 0, snapshotsBytes: 0, coreBytes: 0, available: true };
  try {
    const ls = window.localStorage;
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (!k || !k.startsWith("g1_")) continue;
      const v = ls.getItem(k) || "";
      const bytes = (k.length + v.length) * 2;
      stats.totalBytes += bytes;
      if (k === "g1_mealPhotos") stats.photosBytes += bytes;
      else if (k === "g1_recipeDetails") stats.recipesBytes += bytes;
      else if (k === "g1_dailySnapshots") stats.snapshotsBytes += bytes;
      else stats.coreBytes += bytes;
    }
  } catch (e) {
    stats.available = false;
  }
  return stats;
}

function fmtStorageKo(bytes) {
  const ko = Math.round((bytes || 0) / 1024);
  if (ko >= 1024) return `${(ko / 1024).toFixed(2).replace(".", ",")} Mo`;
  return `${ko} Ko`;
}

function renderStorageUsageBox() {
  const el = document.getElementById("storage-usage-box");
  if (!el) return;
  const stats = getLocalStorageUsageStats();
  if (!stats.available) {
    el.innerHTML = '<div class="text-stone-400 italic">Mesure du cache local indisponible sur ce navigateur.</div>';
    return;
  }
  const quotaBytes = 5 * 1024 * 1024;
  const pct = Math.min(100, Math.round((stats.totalBytes / quotaBytes) * 100));
  const barCol = pct >= 85 ? "bg-red-500" : (pct >= 60 ? "bg-amber-500" : "bg-emerald-500");
  const nPhotos = Object.keys(mealPhotos || {}).length;
  const nRecipes = Object.keys(recipeDetails || {}).length;
  const hasMedia = nPhotos > 0 || nRecipes > 0 || stats.photosBytes > 0 || stats.recipesBytes > 0;

  el.innerHTML = `
    <div class="flex items-center justify-between gap-2">
      <span class="font-extrabold text-stone-700">💾 Stockage local (données)</span>
      <span class="font-black ${pct >= 85 ? "text-red-600" : (pct >= 60 ? "text-amber-700" : "text-stone-600")}">${fmtStorageKo(stats.totalBytes)} / ~5 Mo (${pct}%)</span>
    </div>
    <div class="w-full h-1.5 bg-stone-200 rounded-full overflow-hidden">
      <div class="h-full ${barCol} transition-all" style="width:${pct}%"></div>
    </div>
    <div class="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[10px] text-stone-500">
      <span>Données : <strong>${fmtStorageKo(stats.coreBytes)}</strong></span>
      <span>Snapshots : <strong>${fmtStorageKo(stats.snapshotsBytes)}</strong></span>
      <span>Médias (IndexedDB) : <strong>${nPhotos} photo(s) • ${nRecipes} fiche(s)</strong></span>
    </div>
    ${hasMedia ? `<button type="button" onclick="clearLocalMediaCache()" class="w-full mt-1 bg-white border border-stone-300 text-stone-700 px-2.5 py-1.5 rounded-lg text-[11px] font-bold hover:bg-stone-100">🧹 Vider le cache local photos/fiches (garde le cloud)</button>` : ""}`;
}

async function clearLocalMediaCache() {
  const msg = cloudEverConnected
    ? "Vider le cache local des photos et fiches recettes sur cet appareil ?\n\nVos photos et fiches restent sauvegardées dans Firebase et se rechargeront à la demande."
    : "⚠️ Vous n'êtes pas connecté à Firebase !\nVider le cache local supprimera définitivement les photos et fiches qui ne sont pas dans le cloud.\n\nContinuer quand même ?";
  if (!confirm(msg)) return;
  safeStorage.removeItem("g1_mealPhotos");
  safeStorage.removeItem("g1_recipeDetails");
  await mediaCache.clearAll();
  mealPhotos = {};
  recipeDetails = {};
  window._quotaWarned = false;
  renderStorageUsageBox();
  if (db && cloudEverConnected) {
    const familyId = safeStorage.getItem("g1_fbFamilyId") || DEFAULT_FAMILY_ID;
    loadPhotosFromCloud(familyId);
  }
  if (typeof renderMealList === "function") renderMealList();
  notify("🧹 Cache local photos/fiches vidé (données et cloud intacts).");
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => renderStorageUsageBox());
  } else {
    renderStorageUsageBox();
  }
}
