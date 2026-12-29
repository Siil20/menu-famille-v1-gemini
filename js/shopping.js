let hideCheckedItems = false;
let storeModeActive = false;
let pendingReview = null;
let pendingDishRemoval = null;
let pendingQuickItem = null;
let activePriceNormKey = null;
let openStores = safeJsonParse("g1_openStores", {});
let prefsSearch = "";
let prefsStoreFilter = "all";

const DEFAULT_PRICES_MAP = {};
DEFAULT_PRICES_RAW.forEach(([k, v]) => {
  DEFAULT_PRICES_MAP[normalizeIngredientKey(k)] = v;
});

function priceOf(it) {
  let p = itemPrices[it.normKey];
  if (p === undefined) p = DEFAULT_PRICES_MAP[it.normKey];
  if (p === undefined) return null;
  const b = baseOf(it.qty, it.unit);
  if (b.unit === "g" || b.unit === "ml") return p * (b.qty / 1000);
  return p * b.qty;
}

// Signature de mots normalisée (conserve les mots distinctifs : rouge, vert, vrac, individuel, cerise...)
function prefMatchSignature(rawName) {
  const STOP = new Set(["de", "du", "des", "d", "la", "le", "les", "l", "a", "au", "aux", "en", "et", "un", "une"]);
  return String(rawName || "")
    .toLowerCase()
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/steack/g, "steak")
    .replace(/knaki|kancki/g, "knacki")
    .replace(/\bpdt\b/g, "pomme terre")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(w => w && w.length > 1 && !STOP.has(w))
    .map(w => (w.length > 3 ? w.replace(/[sx]$/, "") : w))
    .sort()
    .join(" ");
}

function validatePrefEntry(pref) {
  if (!pref || !pref.store || !stores.includes(pref.store)) return null;
  const storeAisles = aislesConfig[pref.store] || [];
  const aisle = storeAisles.includes(pref.aisle) ? pref.aisle : (storeAisles[0] || "Autres");
  return { store: pref.store, aisle };
}

// Recherche une affectation mémorisée (exacte, ±s, puis signature souple qui distingue les variantes)
function lookupProductPref(name) {
  const key = normalizeIngredientKey(name);
  if (!key) return null;
  const altKey = key.endsWith("s") ? key.slice(0, -1) : (key + "s");
  const direct = validatePrefEntry(productPrefs[key] || productPrefs[altKey]);
  if (direct) return direct;

  const sig = prefMatchSignature(name);
  if (!sig) return null;
  let best = null;
  let bestScore = -1;
  Object.keys(productPrefs).forEach(k => {
    if (prefMatchSignature(k) !== sig) return;
    const valid = validatePrefEntry(productPrefs[k]);
    if (!valid) return;
    const p = productPrefs[k];
    const score = (p.manual ? 1000 : 0) + (parseInt(p.count, 10) || 1) * 10 + (p.aisle !== "Autres" ? 5 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = valid;
    }
  });
  return best;
}

function rememberProductPref(nameOrKey, store, aisle, opts = {}) {
  const key = normalizeIngredientKey(nameOrKey);
  if (!key || !store || !stores.includes(store)) return;
  const storeAisles = aislesConfig[store] || [];
  const cleanAisle = storeAisles.includes(aisle) ? aisle : (storeAisles[0] || "Autres");
  const prev = productPrefs[key];
  const sameChoice = prev && prev.store === store && prev.aisle === cleanAisle;
  const count = sameChoice ? ((parseInt(prev.count, 10) || 1) + 1) : 1;
  const isManual = opts.manual !== undefined ? !!opts.manual : true;
  productPrefs[key] = {
    store,
    aisle: cleanAisle,
    count,
    manual: isManual,
    updatedAt: new Date().toISOString()
  };
  if (!opts.deferSave) saveProductPrefs();
}

// Apprend automatiquement les habitudes magasin / rayon depuis l'historique et la liste courante validée
function learnPrefsFromShoppingData(includeCurrent = true, silent = false) {
  const votes = {}; // normKey -> Map("store||aisle" -> { store, aisle, score, count })
  const addVote = (item, weight) => {
    if (!item || !item.name || !item.store || !stores.includes(item.store)) return;
    const storeAisles = aislesConfig[item.store] || [];
    const aisle = storeAisles.includes(item.aisle) ? item.aisle : "";
    if (!aisle) return;
    const nk = normalizeIngredientKey(item.name);
    if (!nk) return;
    if (!votes[nk]) votes[nk] = {};
    const vKey = `${item.store}||${aisle}`;
    if (!votes[nk][vKey]) votes[nk][vKey] = { store: item.store, aisle, score: 0, count: 0 };
    const realAisleBonus = aisle === "Autres" ? 0.25 : 1;
    votes[nk][vKey].score += weight * realAisleBonus;
    votes[nk][vKey].count += 1;
  };

  (shoppingHistory || []).forEach((h, idx) => {
    // Les listes plus récentes pèsent un peu plus
    const recencyWeight = Math.max(0.5, 1.5 - idx * 0.08);
    (h.items || []).forEach(it => addVote(it, recencyWeight));
  });
  if (includeCurrent) {
    (shoppingList || []).forEach(it => addVote(it, 2));
  }

  let added = 0, updated = 0;
  Object.keys(votes).forEach(nk => {
    const candidates = Object.values(votes[nk]).sort((a, b) => b.score - a.score || b.count - a.count);
    if (!candidates.length) return;
    const win = candidates[0];
    const existing = productPrefs[nk];
    if (!existing || !existing.store || !stores.includes(existing.store)) {
      productPrefs[nk] = {
        store: win.store,
        aisle: win.aisle,
        count: win.count,
        manual: false,
        updatedAt: new Date().toISOString()
      };
      added++;
    } else if (existing.aisle === "Autres" && win.aisle !== "Autres") {
      productPrefs[nk] = {
        store: win.store,
        aisle: win.aisle,
        count: Math.max(win.count, (parseInt(existing.count, 10) || 1)),
        manual: !!existing.manual,
        updatedAt: new Date().toISOString()
      };
      updated++;
    } else if (!existing.manual && (existing.store !== win.store || existing.aisle !== win.aisle) && win.count >= 2) {
      productPrefs[nk] = {
        store: win.store,
        aisle: win.aisle,
        count: win.count,
        manual: false,
        updatedAt: new Date().toISOString()
      };
      updated++;
    } else if (existing.store === win.store && existing.aisle === win.aisle && win.count > (parseInt(existing.count, 10) || 1)) {
      existing.count = win.count;
    }
  });

  if (added || updated) {
    saveProductPrefs();
    if (document.getElementById("prefs-panel") && !document.getElementById("prefs-panel").classList.contains("hidden")) {
      renderPrefsPanel();
    }
  }
  if (!silent) {
    notify(added || updated
      ? `🧠 Habitudes apprises : ${added} nouveau(x) produit(s), ${updated} rayon(s) affiné(s).`
      : "🧠 Rien de nouveau à apprendre : votre mémoire est déjà à jour.");
  }
  return { added, updated };
}

function reapplyPrefsToCurrentList() {
  let moved = 0;
  shoppingList.forEach(it => {
    if (it.checked) return;
    const pref = lookupProductPref(it.name);
    if (!pref) return;
    if (it.store !== pref.store || it.aisle !== pref.aisle) {
      it.store = pref.store;
      it.aisle = pref.aisle;
      moved++;
    }
  });
  if (moved) {
    saveShoppingList();
    renderShoppingList();
    notify(`⚡ ${moved} article(s) reclassé(s) selon vos habitudes mémorisées.`);
  } else {
    notify("Tous les articles non cochés suivent déjà vos habitudes 👍");
  }
}

function guessStoreAndAisle(name) {
  const saved = lookupProductPref(name);
  if (saved) return saved;
  const n = String(name || "").toLowerCase();
  const hasCarrefour = stores.includes("Carrefour");
  const pickAisle = (store, preferred, fallbackRegex) => {
    const list = aislesConfig[store] || [];
    if (list.includes(preferred)) return preferred;
    const hit = list.find(a => fallbackRegex.test(a.toLowerCase()));
    return hit || list[0] || "Autres";
  };

  if (/deo|déo|déodorant|gel douche|shampoing|dentifrice|savon|lessive|papier toilette|sopalin|éponge|liquide vaisselle|nettoyant/.test(n)) {
    const st = hasCarrefour ? "Carrefour" : stores[0];
    return { store: st, aisle: pickAisle(st, "Hygiène & beauté", /hygi|entretien|maison/) };
  }
  if (/tomate|courgette|oignon|carotte|salade|endive|pomme de terre|pdt|poireau|brocoli|épinard|poivron|concombre|champignon/.test(n)) {
    const st = stores[0];
    return { store: st, aisle: pickAisle(st, "Fruits & Légumes", /fruits|légume/) };
  }
  if (/saumon|cabillaud|poisson|poulet|steak|steack|bœuf|boeuf|porc|filet mignon|saucisse|viande|cordon bleu/.test(n)) {
    const st = hasCarrefour ? "Carrefour" : stores[0];
    return { store: st, aisle: pickAisle(st, "Viandes", /viande|boucherie|poisson/) };
  }
  if (/jambon|lardon|bacon|chorizo|charcuterie/.test(n)) {
    const st = stores[0];
    return { store: st, aisle: pickAisle(st, "Charcuterie", /charcuterie|frais/) };
  }
  if (/fromage|raclette|chèvre|chevre|mozzarella|camembert|gruyère|gruyere|comté|comte|parmesan|cheddar|feta/.test(n)) {
    const st = stores[0];
    return { store: st, aisle: pickAisle(st, "Fromages", /fromage|cr[èe]merie|frais/) };
  }
  if (/crème|creme|lait|œuf|oeuf|beurre|yaourt/.test(n)) {
    const st = stores[0];
    return { store: st, aisle: pickAisle(st, "Crémerie", /cr[éeè]merie|frais|yaourt/) };
  }
  if (/pâte|pate|riz|farine|lentille|semoule|gnocchi|lasagne|tortellini|blé|ble/.test(n)) {
    const st = stores[0];
    return { store: st, aisle: pickAisle(st, "Pates / riz", /p[âa]te|riz|[ée]picerie/) };
  }
  if (/surgel|frite|calamar/.test(n)) {
    const st = stores[0];
    return { store: st, aisle: pickAisle(st, "Surgelés", /surgel/) };
  }
  if (/eau|bière|biere|jus|soda|vin/.test(n)) {
    const st = stores[0];
    return { store: st, aisle: pickAisle(st, "Boissons", /boisson/) };
  }
  return { store: stores[0], aisle: (aislesConfig[stores[0]] || ["Autres"])[0] || "Autres" };
}

function normalizeShoppingUnit(unit) {
  const u = String(unit || "pièce(s)").trim();
  const low = u.toLowerCase();
  if (low === "kg" || /^kilogrammes?$/.test(low)) return { mult: 1000, unit: "g" };
  if (low === "g" || /^grammes?$/.test(low)) return { mult: 1, unit: "g" };
  if (low === "mg") return { mult: 0.001, unit: "g" };
  if (low === "l" || /^litres?$/.test(low)) return { mult: 1000, unit: "ml" };
  if (low === "dl") return { mult: 100, unit: "ml" };
  if (low === "cl") return { mult: 10, unit: "ml" };
  if (low === "ml") return { mult: 1, unit: "ml" };
  if (/^c\.?\s*[àa]\s*c/i.test(u) || /^cac$/i.test(u) || /caf[ée]|th[ée]/i.test(u)) return { mult: 1, unit: "c. à c." };
  if (/^c\.?\s*[àa]\s*s/i.test(u) || /^cas$/i.test(u) || /soupe/i.test(u)) return { mult: 1, unit: "c. à s." };
  if (/^(bo[îi]tes?|conserves?)(?:\(s\))?$/i.test(u)) return { mult: 1, unit: "boîte(s)" };
  if (/^pi[èe]ces?(?:\(s\))?$/i.test(u)) return { mult: 1, unit: "pièce(s)" };
  if (/^tranches?(?:\(s\))?$/i.test(u)) return { mult: 1, unit: "tranche(s)" };
  if (/^gousses?(?:\(s\))?$/i.test(u)) return { mult: 1, unit: "gousse(s)" };
  if (/^sachets?(?:\(s\))?$/i.test(u)) return { mult: 1, unit: "sachet(s)" };
  if (/^paquets?(?:\(s\))?$/i.test(u)) return { mult: 1, unit: "paquet(s)" };
  if (/^packs?(?:\(s\))?$/i.test(u)) return { mult: 1, unit: "pack(s)" };
  if (/^pots?(?:\(s\))?$/i.test(u)) return { mult: 1, unit: "pot(s)" };
  if (/^cubes?(?:\(s\))?$/i.test(u)) return { mult: 1, unit: "cube(s)" };
  if (/^flacons?(?:\(s\))?$/i.test(u)) return { mult: 1, unit: "flacon(s)" };
  if (/^briques?(?:\(s\))?$/i.test(u)) return { mult: 1, unit: "brique(s)" };
  if (/^bouteilles?(?:\(s\))?$/i.test(u)) return { mult: 1, unit: "bouteille(s)" };
  if (/^barquettes?(?:\(s\))?$/i.test(u)) return { mult: 1, unit: "barquette(s)" };
  if (/^rouleaux?(?:\(x\)|\(s\))?$/i.test(u)) return { mult: 1, unit: "rouleau(x)" };
  if (/^bocaux$|^bocal$/i.test(u)) return { mult: 1, unit: "bocal" };
  return { mult: 1, unit: u };
}

function resolveAliasKey(rawNameOrKey) {
  const nk = normalizeIngredientKey(rawNameOrKey);
  const al = typeof aliasLookup === "function" ? aliasLookup(nk) : null;
  return { rawKey: nk, key: al ? al.key : nk, nom: al ? al.nom : null };
}

function mergeOrAddShoppingItem(targetMap, name, qty, unit, sourceLabel = "", explicitPref = null, contribMeta = null) {
  const resolved = resolveAliasKey(name);
  const effName = resolved.nom || name;
  const effKey = resolved.key;
  const conv = normalizeShoppingUnit(unit);
  const normQty = (parseFloat(qty) || 1) * conv.mult;
  const normUnit = conv.unit;

  const mapKey = `${effKey}__${normUnit}`;
  const hasExplicit = explicitPref && explicitPref.store && explicitPref.aisle;
  const pref = hasExplicit
    ? explicitPref
    : (lookupProductPref(effName) || lookupProductPref(name) || guessStoreAndAisle(effName));

  const contrib = contribMeta
    ? { ...contribMeta, normQty, normUnit, srcLabel: sourceLabel || "" }
    : (sourceLabel ? { absDay: null, dayLabel: "", srcLabel: sourceLabel, normQty, normUnit, isExisting: false } : null);

  if (targetMap[mapKey]) {
    targetMap[mapKey].qty = Math.round((targetMap[mapKey].qty + normQty) * 1000) / 1000;
    if (hasExplicit) {
      targetMap[mapKey].store = explicitPref.store;
      targetMap[mapKey].aisle = explicitPref.aisle;
    }
    if (sourceLabel && !targetMap[mapKey].sources.includes(sourceLabel)) targetMap[mapKey].sources.push(sourceLabel);
    if (contrib) {
      targetMap[mapKey]._contribs = targetMap[mapKey]._contribs || [];
      targetMap[mapKey]._contribs.push(contrib);
    }
  } else {
    targetMap[mapKey] = {
      id: Date.now() + Math.random(),
      normKey: effKey,
      name: effName.charAt(0).toUpperCase() + effName.slice(1),
      qty: Math.round(normQty * 1000) / 1000,
      unit: normUnit,
      store: pref.store,
      aisle: pref.aisle,
      checked: false,
      sources: sourceLabel ? [sourceLabel] : [],
      _contribs: contrib ? [contrib] : []
    };
  }
  return mapKey;
}

// ==================== CONVERSIONS D'UNITÉS, ARRONDIS & CONDITIONNEMENTS (V1.1 UPGRADÉ) ====================
const CONTAINER_UNITS = new Set([
  "boîte(s)", "sachet(s)", "paquet(s)", "pack(s)", "pot(s)", "cube(s)",
  "flacon(s)", "bocal", "brique(s)", "bouteille(s)", "barquette(s)", "rouleau(x)"
]);

const ROUNDABLE_UNITS = new Set([...CONTAINER_UNITS, "pièce(s)", "tranche(s)"]);

function convNormName(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9%]+/g, " ")
    .trim();
}

// Règles ordonnées du plus spécifique au plus générique
const DEFAULT_UNIT_RULES = [
  { re: /concentre\s*(?:de\s*)?tomates?/, pieceWeightG: 140, densityGPerMl: 1.1, tbspG: 15, tspG: 5, ambiguousPiece: true },
  { re: /tomates?\s*(?:concassees?|pelees?)|concasse\s*(?:de\s*)?tomates?/, pieceWeightG: 400, densityGPerMl: 1.03, tbspG: 15, tspG: 5, ambiguousPiece: true },
  { re: /(?:puree|coulis|sauce)s?\s*(?:de\s*)?tomates?/, pieceWeightG: 500, densityGPerMl: 1.05, tbspG: 15, tspG: 5, ambiguousPiece: true },
  { re: /tomates?\s*cerises?/, pieceWeightG: 15, produce: true },
  { re: /\btomates?\b/, pieceWeightG: 120, produce: true },
  { re: /oignons?\s*rouges?|\boignons?\b/, pieceWeightG: 110, produce: true },
  { re: /echalotes?/, pieceWeightG: 30, produce: true },
  { re: /carottes?/, pieceWeightG: 100, produce: true },
  { re: /courgettes?/, pieceWeightG: 200, produce: true },
  { re: /\bpoivrons?\b/, pieceWeightG: 160, produce: true },
  { re: /poireaux?/, pieceWeightG: 180, produce: true },
  { re: /pommes?\s*de\s*terre|\bpdt\b/, pieceWeightG: 150, produce: true },
  { re: /concombres?/, pieceWeightG: 300, produce: true },
  { re: /aubergines?/, pieceWeightG: 250, produce: true },
  { re: /avocats?/, pieceWeightG: 160, produce: true },
  { re: /endives?/, pieceWeightG: 130, produce: true },
  { re: /brocolis?/, pieceWeightG: 400, produce: true },
  { re: /choux?\s*fleurs?/, pieceWeightG: 800, produce: true },
  { re: /champignons?/, pieceWeightG: 25, produce: true },
  { re: /citrons?\s*verts?/, pieceWeightG: 60, produce: true },
  { re: /\bcitrons?\b/, pieceWeightG: 110, produce: true },
  { re: /\boranges?\b/, pieceWeightG: 180, produce: true },
  { re: /\bpommes?\b/, pieceWeightG: 150, produce: true },
  { re: /\bpoires?\b/, pieceWeightG: 160, produce: true },
  { re: /\bbananes?\b/, pieceWeightG: 120, produce: true },
  { re: /salades?|laitues?|batavias?|romaines?/, pieceWeightG: 250, produce: true },
  { re: /fenouils?/, pieceWeightG: 250, produce: true },
  { re: /\boeufs?\b/, pieceWeightG: 55, produce: true },
  { re: /\bail\b/, pieceWeightG: 5, cloveWeightG: 5, produce: true, pieceLabel: "gousse" },
  { re: /stea?cks?\s*haches?/, pieceWeightG: 125 },
  { re: /blancs?\s*de\s*poulet|filets?\s*de\s*poulet|escalopes?/, pieceWeightG: 150 },
  { re: /cuisses?\s*de\s*poulet|hauts?\s*de\s*cuisses?/, pieceWeightG: 200 },
  { re: /paves?\s*de\s*saumon|filets?\s*de\s*saumon|\bsaumon\b/, pieceWeightG: 140 },
  { re: /cabillaud|colin|limande/, pieceWeightG: 140 },
  { re: /knac?kis?|kanckis?/, pieceWeightG: 35 },
  { re: /saucisses?/, pieceWeightG: 90 },
  { re: /jambon\s*cru|rosette|coppa|pastrami/, sliceWeightG: 20, pieceWeightG: 20 },
  { re: /jambon/, sliceWeightG: 40, pieceWeightG: 40 },
  { re: /bacon/, sliceWeightG: 20, pieceWeightG: 200, ambiguousPiece: true },
  { re: /pain\s*de\s*mie/, sliceWeightG: 30, pieceWeightG: 30 },
  { re: /cheddar/, sliceWeightG: 20, pieceWeightG: 200, ambiguousPiece: true },
  { re: /raclette/, sliceWeightG: 25, pieceWeightG: 400, ambiguousPiece: true },
  { re: /mozzarella|burrata/, pieceWeightG: 125, produce: true },
  { re: /buches?\s*(?:de\s*)?chevre|\bchevre\b/, pieceWeightG: 180, ambiguousPiece: true },
  { re: /camembert/, pieceWeightG: 250, produce: true },
  { re: /reblochon/, pieceWeightG: 450, produce: true },
  { re: /\bfeta\b/, pieceWeightG: 200, ambiguousPiece: true },
  { re: /pates?\s*(?:feuillete?e?s?|brisee?s?|a\s*pizza|sablee?s?)/, pieceWeightG: 230 },
  { re: /pates?\s*(?:a\s*tartiner|de\s*bouillon|a\s*pistache|de\s*pistache|de\s*curry|d\s*amande)/, tbspG: 15, tspG: 5, ambiguousPiece: true },
  { re: /chorizo/, pieceWeightG: 220, ambiguousPiece: true },
  { re: /cornichons?/, pieceWeightG: 10, produce: true },
  { re: /\bhuile\b/, pieceVolumeMl: 500, densityGPerMl: 0.92, tbspMl: 15, tspMl: 5, tbspG: 14, tspG: 4.5, ambiguousPiece: true },
  { re: /\bolives?\b/, pieceWeightG: 4, produce: true },
  { re: /lardons?/, pieceWeightG: 200, ambiguousPiece: true },
  { re: /\bbeurre\b/, pieceWeightG: 250, densityGPerMl: 0.95, tbspG: 15, tspG: 5, ambiguousPiece: true },
  { re: /fromage\s*rape|emmental|gruyere|comte|parmesan|pecorino/, pieceWeightG: 200, ambiguousPiece: true },
  { re: /lait\s*de\s*coco/, pieceVolumeMl: 400, densityGPerMl: 1.0, tbspMl: 15, tspMl: 5, ambiguousPiece: true },
  { re: /\blait\b/, pieceVolumeMl: 1000, densityGPerMl: 1.03, tbspMl: 15, tspMl: 5, tbspG: 15, tspG: 5, ambiguousPiece: true },
  { re: /\bcreme\b/, pieceVolumeMl: 200, densityGPerMl: 1.01, tbspMl: 15, tspMl: 5, tbspG: 15, tspG: 5, ambiguousPiece: true },
  { re: /\bvin\b|riesling/, pieceVolumeMl: 750, densityGPerMl: 0.99, tbspMl: 15, tspMl: 5, ambiguousPiece: true },
  { re: /\bbiere\b/, pieceVolumeMl: 250, densityGPerMl: 1.01, ambiguousPiece: true },
  { re: /vinaigre|sauce\s*soja|\bjus\b|\beau\b/, densityGPerMl: 1.0, tbspMl: 15, tspMl: 5, ambiguousPiece: true },
  { re: /bouillon/, pieceWeightG: 10, densityGPerMl: 1.0, tbspMl: 15, tspMl: 5 },
  { re: /\bmiel\b|\bsirop\b/, densityGPerMl: 1.4, tbspG: 20, tspG: 7, tbspMl: 15, tspMl: 5, ambiguousPiece: true },
  { re: /mayonnaise|moutarde|pesto|fromage\s*blanc|yaourt|confiture/, pieceWeightG: 200, tbspG: 15, tspG: 5, ambiguousPiece: true },
  { re: /maizena|fecule/, pieceWeightG: 200, densityGPerMl: 0.55, tbspG: 10, tspG: 4, ambiguousPiece: true },
  { re: /farine/, pieceWeightG: 1000, densityGPerMl: 0.55, tbspG: 10, tspG: 4, ambiguousPiece: true },
  { re: /\bsucre\b/, pieceWeightG: 1000, densityGPerMl: 0.85, tbspG: 12, tspG: 4, ambiguousPiece: true },
  { re: /chapelure/, pieceWeightG: 250, tbspG: 8, tspG: 3, ambiguousPiece: true },
  { re: /\bsel\b/, tbspG: 15, tspG: 5 },
  { re: /herbes?|thym|origan|paprika|cumin|curry|curcuma|epice|poivre|cannelle|muscade|persil|basilic|ciboulette|coriandre|aneth|menthe|romarin/, tbspG: 4, tspG: 2 },
  { re: /pates?|spaghetti|penne|coquillette|farfalle|tagliatelle|cornette|macaroni|fusilli|\briz\b|semoule|\bble\b|lentille|gnocchi|quinoa|boulgour/, pieceWeightG: 500, ambiguousPiece: true },
  { re: /haricots?\s*(?:verts?|rouges?|blancs?)|petits?\s*pois|pois\s*chiches?|flageolets?/, pieceWeightG: 400, ambiguousPiece: true },
  { re: /\bmais\b/, pieceWeightG: 285, ambiguousPiece: true },
  { re: /\bthon\b/, pieceWeightG: 140, ambiguousPiece: true }
];

const DEFAULT_PACK_RULES = [
  { re: /concentre\s*(?:de\s*)?tomates?/, packWord: "boîte(s)", packLabel: "boîte", size: 140, unit: "g" },
  { re: /tomates?\s*(?:concassees?|pelees?)|concasse\s*(?:de\s*)?tomates?/, packWord: "boîte(s)", packLabel: "boîte", size: 400, unit: "g" },
  { re: /(?:puree|coulis|sauce)s?\s*(?:de\s*)?tomates?/, packWord: "brique(s)", packLabel: "brique", size: 500, unit: "g" },
  { re: /lardons?/, packWord: "paquet(s)", packLabel: "barquette", size: 200, unit: "g" },
  { re: /bacon/, packWord: "paquet(s)", packLabel: "barquette", size: 200, unit: "g" },
  { re: /fromage\s*rape|emmental|gruyere|comte|mozza.*rape|cheddar.*rape/, packWord: "sachet(s)", packLabel: "sachet", size: 200, unit: "g" },
  { re: /parmesan|pecorino/, packWord: "paquet(s)", packLabel: "sachet", size: 150, unit: "g" },
  { re: /\bfeta\b/, packWord: "paquet(s)", packLabel: "paquet", size: 200, unit: "g" },
  { re: /buches?\s*(?:de\s*)?chevre|\bchevre\b/, packWord: "paquet(s)", packLabel: "bûche", size: 180, unit: "g" },
  { re: /mozzarella|burrata/, packWord: "sachet(s)", packLabel: "boule", size: 125, unit: "g" },
  { re: /mascarpone|ricotta|creme\s*epaisse/, packWord: "pot(s)", packLabel: "pot", size: 250, unit: "g" },
  { re: /\bbeurre\b/, packWord: "paquet(s)", packLabel: "plaquette", size: 250, unit: "g" },
  { re: /lait\s*de\s*coco/, packWord: "boîte(s)", packLabel: "boîte", size: 400, unit: "ml" },
  { re: /\blait\b/, packWord: "brique(s)", packLabel: "brique", size: 1000, unit: "ml" },
  { re: /\bcreme\b/, packWord: "brique(s)", packLabel: "brique", size: 200, unit: "ml" },
  { re: /\bcreme\b/, packWord: "brique(s)", packLabel: "brique", size: 200, unit: "g" },
  { re: /\boeufs?\b/, packWord: "boîte(s)", packLabel: "boîte", size: 12, unit: "pièce(s)", smartSize: q => (q <= 6 ? 6 : 12) },
  { re: /jambon/, packWord: "paquet(s)", packLabel: "paquet", size: 4, unit: "tranche(s)", smartSize: q => (q <= 4 ? 4 : 6) },
  { re: /pain\s*de\s*mie/, packWord: "sachet(s)", packLabel: "paquet", size: 14, unit: "tranche(s)" },
  { re: /knac?kis?|kanckis?/, packWord: "paquet(s)", packLabel: "paquet", size: 10, unit: "pièce(s)", smartSize: q => (q <= 6 ? 6 : 10) },
  { re: /saucisses?/, packWord: "paquet(s)", packLabel: "paquet", size: 6, unit: "pièce(s)" },
  { re: /stea?cks?\s*haches?/, packWord: "paquet(s)", packLabel: "barquette", size: 500, unit: "g" },
  { re: /pates?\s*(?:feuillete?e?s?|brisee?s?|a\s*pizza|sablee?s?)/, packWord: "paquet(s)", packLabel: "rouleau", size: 230, unit: "g" },
  { re: /pates?\s*(?:a\s*tartiner|de\s*bouillon|a\s*pistache|de\s*pistache|de\s*curry|d\s*amande)/, ignorePack: true },
  { re: /chorizo/, packWord: "paquet(s)", packLabel: "paquet", size: 200, unit: "g" },
  { re: /pates?|spaghetti|penne|coquillette|farfalle|tagliatelle|cornette|macaroni|fusilli/, packWord: "paquet(s)", packLabel: "paquet", size: 500, unit: "g" },
  { re: /\briz\b|semoule|\bble\b|lentille|gnocchi|quinoa|boulgour/, packWord: "paquet(s)", packLabel: "paquet", size: 500, unit: "g" },
  { re: /maizena|fecule/, packWord: "boîte(s)", packLabel: "boîte", size: 200, unit: "g" },
  { re: /farine|\bsucre\b/, packWord: "paquet(s)", packLabel: "paquet", size: 1000, unit: "g" },
  { re: /chapelure/, packWord: "paquet(s)", packLabel: "paquet", size: 250, unit: "g" },
  { re: /\bthon\b/, packWord: "boîte(s)", packLabel: "boîte", size: 140, unit: "g" },
  { re: /haricots?\s*(?:verts?|rouges?|blancs?)|petits?\s*pois|pois\s*chiches?|flageolets?/, packWord: "boîte(s)", packLabel: "boîte", size: 400, unit: "g" },
  { re: /\bmais\b/, packWord: "boîte(s)", packLabel: "boîte", size: 285, unit: "g" },
  { re: /epinards?\s*surgeles?|choux?\s*fleurs?\s*surgeles?|frites|legumes?\s*surgeles?/, packWord: "sachet(s)", packLabel: "sachet", size: 1000, unit: "g" },
  { re: /\bvin\b|riesling/, packWord: "flacon(s)", packLabel: "bouteille", size: 750, unit: "ml" }
];

function lookupUnitRule(name) {
  const norm = convNormName(name);
  for (let i = 0; i < DEFAULT_UNIT_RULES.length; i++) {
    if (DEFAULT_UNIT_RULES[i].re.test(norm)) return DEFAULT_UNIT_RULES[i];
  }
  return {};
}

function lookupPackRuleFor(name, effKey, itemUnit, qty) {
  const stockMatch = stock.find(s => resolveAliasKey(s.normKey || s.name).key === effKey && s.packSize > 0 && s.packSizeUnit);
  if (stockMatch) {
    const b = baseOf(stockMatch.packSize, stockMatch.packSizeUnit);
    if (b.unit === itemUnit && b.qty > 0) {
      const pw = PACK_WORDS.includes(stockMatch.packWord) ? stockMatch.packWord : "paquet(s)";
      return { packWord: pw, packLabel: pw.replace(/\(s\)$/, ""), size: b.qty, unit: b.unit, fromStock: true };
    }
  }
  const pref = (typeof unitPrefs === "object" && unitPrefs && unitPrefs[effKey]) ? unitPrefs[effKey] : null;
  if (pref && pref.packSize > 0 && pref.packUnit === itemUnit) {
    const pw = PACK_WORDS.includes(pref.packWord) ? pref.packWord : "paquet(s)";
    return { packWord: pw, packLabel: pref.packLabel || pw.replace(/\(s\)$/, ""), size: parseFloat(pref.packSize), unit: pref.packUnit, fromPref: true };
  }
  const norm = convNormName(name);
  for (let i = 0; i < DEFAULT_PACK_RULES.length; i++) {
    const r = DEFAULT_PACK_RULES[i];
    if (r.re.test(norm)) {
      if (r.ignorePack) return null;
      if (r.unit === itemUnit) {
        const sz = typeof r.smartSize === "function" ? r.smartSize(qty) : r.size;
        return { packWord: r.packWord, packLabel: r.packLabel, size: sz, unit: r.unit, fromDefault: true };
      }
    }
  }
  return null;
}

function formatPackVariantStr(packWord, size, unit) {
  const w = String(packWord || "paquet(s)").replace(/\(s\)$/, "");
  if (unit === "g" && size >= 1000 && size % 100 === 0) return `${w} ${Math.round(size / 100) / 10} kg`;
  if (unit === "ml" && size >= 1000 && size % 100 === 0) return `${w} ${Math.round(size / 100) / 10} L`;
  if (unit === "ml" && size >= 10 && size % 10 === 0) return `${w} ${size / 10} cl`;
  return `${w} ${size} ${unit}`;
}

function formatPackSizeShort(size, unit) {
  if (unit === "g" && size >= 1000 && size % 100 === 0) return `${Math.round(size / 100) / 10} kg`;
  if (unit === "ml" && size >= 1000 && size % 100 === 0) return `${Math.round(size / 100) / 10} L`;
  if (unit === "ml" && size >= 10 && size % 10 === 0) return `${size / 10} cl`;
  return `${Math.round(size * 10) / 10} ${unit}`;
}

function defaultConversionFactor(name, effKey, fromUnit, toUnit) {
  if (fromUnit === toUnit) return 1;
  const pref = (typeof unitPrefs === "object" && unitPrefs && unitPrefs[effKey]) ? unitPrefs[effKey] : {};
  const rule = lookupUnitRule(name);
  const density = parseFloat(pref.densityGPerMl) || rule.densityGPerMl || 1.0;

  if (fromUnit === "ml" && toUnit === "g") return density;
  if (fromUnit === "g" && toUnit === "ml") return Math.round((1 / density) * 1000) / 1000;

  if (fromUnit === "c. à s." && toUnit === "ml") return rule.tbspMl || 15;
  if (fromUnit === "c. à c." && toUnit === "ml") return rule.tspMl || 5;
  if (fromUnit === "c. à s." && toUnit === "g") return rule.tbspG || (rule.tbspMl ? Math.round(rule.tbspMl * density) : 15);
  if (fromUnit === "c. à c." && toUnit === "g") return rule.tspG || (rule.tspMl ? Math.round(rule.tspMl * density) : 5);
  if (fromUnit === "c. à c." && toUnit === "c. à s.") return Math.round((1 / 3) * 1000) / 1000;
  if (fromUnit === "c. à s." && toUnit === "c. à c.") return 3;

  if (fromUnit === "pièce(s)" && toUnit === "g") {
    if (pref.pieceWeightG > 0) return parseFloat(pref.pieceWeightG);
    if (rule.pieceWeightG) return rule.pieceWeightG;
    if (rule.pieceVolumeMl) return Math.round(rule.pieceVolumeMl * density);
    return 100;
  }
  if (fromUnit === "pièce(s)" && toUnit === "ml") {
    if (pref.pieceVolumeMl > 0) return parseFloat(pref.pieceVolumeMl);
    if (rule.pieceVolumeMl) return rule.pieceVolumeMl;
    if (rule.pieceWeightG) return Math.round(rule.pieceWeightG / density);
    return 200;
  }
  if (fromUnit === "g" && toUnit === "pièce(s)") {
    const w = defaultConversionFactor(name, effKey, "pièce(s)", "g");
    return w > 0 ? 1 / w : null;
  }
  if (fromUnit === "ml" && toUnit === "pièce(s)") {
    const v = defaultConversionFactor(name, effKey, "pièce(s)", "ml");
    return v > 0 ? 1 / v : null;
  }

  if (fromUnit === "tranche(s)" && toUnit === "g") return parseFloat(pref.sliceWeightG) || rule.sliceWeightG || 25;
  if (fromUnit === "g" && toUnit === "tranche(s)") {
    const sw = defaultConversionFactor(name, effKey, "tranche(s)", "g");
    return sw > 0 ? 1 / sw : null;
  }
  if (fromUnit === "tranche(s)" && toUnit === "pièce(s)") return 1;
  if (fromUnit === "pièce(s)" && toUnit === "tranche(s)") return 1;

  if (fromUnit === "gousse(s)" && toUnit === "g") return rule.cloveWeightG || 5;
  if (fromUnit === "g" && toUnit === "gousse(s)") return 1 / (rule.cloveWeightG || 5);
  if (fromUnit === "gousse(s)" && toUnit === "pièce(s)") return 1;
  if (fromUnit === "pièce(s)" && toUnit === "gousse(s)") return 1;

  if (CONTAINER_UNITS.has(fromUnit) && (toUnit === "g" || toUnit === "ml")) {
    const pk = lookupPackRuleFor(name, effKey, toUnit, 1);
    if (pk && pk.size > 0) return pk.size;
    if (toUnit === "g") return rule.pieceWeightG || (rule.pieceVolumeMl ? Math.round(rule.pieceVolumeMl * density) : 200);
    if (toUnit === "ml") return rule.pieceVolumeMl || 200;
  }
  if ((fromUnit === "g" || fromUnit === "ml") && CONTAINER_UNITS.has(toUnit)) {
    const sz = defaultConversionFactor(name, effKey, toUnit, fromUnit);
    return sz > 0 ? 1 / sz : null;
  }
  if (CONTAINER_UNITS.has(fromUnit) && toUnit === "pièce(s)") return 1;
  if (fromUnit === "pièce(s)" && CONTAINER_UNITS.has(toUnit)) return 1;

  if ((fromUnit === "c. à s." || fromUnit === "c. à c.") && (toUnit === "pièce(s)" || CONTAINER_UNITS.has(toUnit))) {
    const toG = defaultConversionFactor(name, effKey, fromUnit, "g");
    const targetG = defaultConversionFactor(name, effKey, toUnit, "g");
    if (toG > 0 && targetG > 0) return toG / targetG;
  }
  if ((fromUnit === "g" || fromUnit === "ml" || fromUnit === "pièce(s)") && (toUnit === "c. à s." || toUnit === "c. à c.")) {
    return null;
  }
  return null;
}

function getFactorForPair(review, effKey, name, fromUnit, toUnit) {
  const ovs = review.multiChoices[effKey]?.factorOverrides || {};
  const pairKey = `${fromUnit}->${toUnit}`;
  if (ovs[pairKey] !== undefined && ovs[pairKey] > 0) return ovs[pairKey];
  const invKey = `${toUnit}->${fromUnit}`;
  if (ovs[invKey] !== undefined && ovs[invKey] > 0) return 1 / ovs[invKey];
  return defaultConversionFactor(name, effKey, fromUnit, toUnit);
}

function getEditableFactorSpec(effKey, name, fromUnit, toUnit) {
  if (fromUnit === toUnit) return null;
  if ((fromUnit === "pièce(s)" && (toUnit === "g" || toUnit === "ml")) || (toUnit === "pièce(s)" && (fromUnit === "g" || fromUnit === "ml"))) {
    const baseU = (toUnit === "g" || toUnit === "ml") ? toUnit : fromUnit;
    return { pairKey: `pièce(s)->${baseU}`, label: `1 pièce ≈`, unit: baseU, saveField: baseU === "g" ? "pieceWeightG" : "pieceVolumeMl" };
  }
  if ((fromUnit === "tranche(s)" && toUnit === "g") || (toUnit === "tranche(s)" && fromUnit === "g")) {
    return { pairKey: `tranche(s)->g`, label: `1 tranche ≈`, unit: "g", saveField: "sliceWeightG" };
  }
  if ((CONTAINER_UNITS.has(fromUnit) && (toUnit === "g" || toUnit === "ml")) || (CONTAINER_UNITS.has(toUnit) && (fromUnit === "g" || fromUnit === "ml"))) {
    const contU = CONTAINER_UNITS.has(fromUnit) ? fromUnit : toUnit;
    const baseU = (toUnit === "g" || toUnit === "ml") ? toUnit : fromUnit;
    return { pairKey: `${contU}->${baseU}`, label: `1 ${contU.replace(/\(s\)$/, "")} ≈`, unit: baseU, saveField: "packSize", packUnit: baseU, packWord: contU };
  }
  if ((fromUnit === "ml" && toUnit === "g") || (fromUnit === "g" && toUnit === "ml")) {
    return { pairKey: `ml->g`, label: `1 ml ≈`, unit: "g", saveField: "densityGPerMl" };
  }
  return null;
}

function finalizeQuantities(items) {
  return items.map(it => {
    let q = Math.round(it.qty * 10) / 10;
    let u = it.unit;
    if (u === "g" && q >= 1000) { q = Math.round((q / 1000) * 100) / 100; u = "kg"; }
    if (u === "ml" && q >= 1000) { q = Math.round((q / 1000) * 100) / 100; u = "L"; }
    return { ...it, qty: q, unit: u };
  });
}

function fmtReviewQty(q, u) {
  let qty = Math.round((parseFloat(q) || 0) * 10) / 10;
  let unit = u;
  if (unit === "g" && qty >= 1000) { qty = Math.round(qty / 100) / 10; unit = "kg"; }
  if (unit === "ml" && qty >= 1000) { qty = Math.round(qty / 100) / 10; unit = "L"; }
  return `${qty} ${unit}`;
}

function findStockMatchesForItem(itemName, itemNormKey, itemUnit) {
  const itemEffKey = resolveAliasKey(itemNormKey || itemName).key;
  const exactSameUnit = stock.filter(s => resolveAliasKey(s.normKey || s.name).key === itemEffKey && s.unit === itemUnit);
  const exactTotal = Math.round(exactSameUnit.reduce((t, s) => t + (parseFloat(s.qty) || 0), 0) * 10) / 10;

  const exactIds = new Set(exactSameUnit.map(s => s.id));
  const itemTokens = looseIngredientTokens(itemName);
  const nearMatches = [];

  stock.forEach(s => {
    if (exactIds.has(s.id)) return;
    if (resolveAliasKey(s.normKey || s.name).key === itemEffKey) { nearMatches.push(s); return; }
    if (!itemTokens.length) return;
    const sTokens = looseIngredientTokens(s.name);
    if (!sTokens.length) return;
    const setS = new Set(sTokens);
    const inter = itemTokens.filter(t => setS.has(t)).length;
    const minLen = Math.min(itemTokens.length, sTokens.length);
    const maxLen = Math.max(itemTokens.length, sTokens.length);
    if (inter > 0 && ((minLen >= 2 && inter === minLen) || (maxLen === 1 && inter === 1))) {
      const diffColor = (a, b) => (a.includes("roug") !== b.includes("roug")) || (a.includes("vert") !== b.includes("vert"));
      if (diffColor(itemTokens.join(" "), sTokens.join(" "))) return;
      nearMatches.push(s);
    }
  });

  return { exactTotal, nearMatches };
}

// ==================== MODE MAGASIN (V1.1-C) ====================
function toggleStoreMode(forceVal = null) {
  storeModeActive = forceVal !== null ? !!forceVal : !storeModeActive;
  renderShoppingList();
  if (storeModeActive) {
    window.scrollTo({ top: 0, behavior: "smooth" });
    notify("🛒 Mode Magasin activé : grandes cases faciles à cocher d'une main.");
  }
}

function renderStoreModeBar() {
  const bar = document.getElementById("store-mode-bar");
  const controlsCard = document.getElementById("shopping-controls-card");
  const footerCard = document.getElementById("shopping-footer-card");
  if (!bar) return;

  if (!storeModeActive) {
    bar.classList.add("hidden");
    controlsCard?.classList.remove("hidden");
    footerCard?.classList.remove("hidden");
    return;
  }

  controlsCard?.classList.add("hidden");
  footerCard?.classList.add("hidden");
  bar.classList.remove("hidden");

  const total = shoppingList.length;
  const checked = shoppingList.filter(i => i.checked).length;
  const pct = total ? Math.round((checked / total) * 100) : 0;

  bar.innerHTML = `
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-2 min-w-0">
        <span class="text-sm font-black text-orange-400">🛒 Mode Magasin</span>
        <span class="text-xs font-extrabold bg-white/15 px-2.5 py-0.5 rounded-full whitespace-nowrap">${checked} / ${total} (${pct}%)</span>
      </div>
      <div class="flex items-center gap-1.5 shrink-0">
        <button type="button" onclick="toggleHideChecked()" class="px-2.5 py-1.5 rounded-xl text-[11px] font-bold ${hideCheckedItems ? "bg-orange-500 text-white" : "bg-white/15 text-white hover:bg-white/25"}">${hideCheckedItems ? "👁 Tous" : "🙈 Restants"}</button>
        <button type="button" onclick="openReceiptModal()" class="px-2.5 py-1.5 rounded-xl text-[11px] font-bold bg-fuchsia-600 text-white hover:bg-fuchsia-500">🧾 Ticket</button>
        <button type="button" onclick="toggleStoreMode(false)" class="px-2.5 py-1.5 rounded-xl text-[11px] font-extrabold bg-white text-stone-900 hover:bg-stone-200">✕ Quitter</button>
      </div>
    </div>
    <div class="w-full h-2 bg-white/15 rounded-full overflow-hidden">
      <div class="h-full bg-gradient-to-r from-orange-400 to-emerald-400 transition-all duration-300" style="width:${pct}%"></div>
    </div>`;
}

// ==================== GÉNÉRATION DE LISTE & REVUE ====================
function slotAbsDayAndLabel(wk, sk) {
  const parts = String(sk || "").split("-");
  const dIdx = parseInt(parts[1], 10);
  if (isNaN(dIdx) || !wk) return { absDay: null, dayLabel: "" };
  const iso = addDaysISO(wk, dIdx);
  const absDay = Math.floor(Date.parse(iso + "T12:00:00Z") / 86400000);
  const dayShort = (typeof DAYS !== "undefined" && DAYS[dIdx]) ? DAYS[dIdx].slice(0, 3) : "";
  return { absDay, dayLabel: `${dayShort} ${formatDateShort(iso)}`.trim() };
}

function generateShoppingList(scope, navigate = true, mode = "complete") {
  if (vacationMode) {
    shoppingList = [];
    saveShoppingList();
    renderShoppingList();
    notify("🏖 Mode vacances actif : génération des courses désactivée.");
    return;
  }

  const targetSlots = [];
  if (scope === "slot") {
    if (!activeModalRef) { notify("Ouvrez une case du planning pour générer ses courses."); return; }
    targetSlots.push({ wk: activeModalRef.weekKey, sk: activeModalRef.slotKey });
  } else {
    const wIndices = scope === "w1" ? [0] : scope === "w2" ? [1] : [0, 1];
    wIndices.forEach(wIdx => {
      const wk = weekKeyForIndex(wIdx);
      ["midi", "soir"].forEach(s => {
        for (let d = 0; d < 7; d++) targetSlots.push({ wk, sk: `${s}-${d}` });
      });
    });
  }

  const agg = {};
  const missingMeals = new Map();
  let scheduledMealCount = 0;
  const keepAll = mode !== "replace";
  const slotTag = scope === "slot" && activeModalRef ? `${activeModalRef.weekKey}|${activeModalRef.slotKey}` : null;

  shoppingList.forEach(it => {
    const protectedSources = (it.sources || []).filter(src => /^(Récurrent|Ajout manuel|Tri Gemini|Import)/.test(src));
    const keepAsSlot = keepAll || (scope === "slot" && !!it.dayTag && it.dayTag !== slotTag);
    const useSources = keepAll ? (it.sources || []).slice() : (protectedSources.length ? protectedSources : (keepAsSlot ? (it.sources || []).slice() : []));
    if (keepAll || protectedSources.length > 0 || keepAsSlot) {
      const convKeep = normalizeShoppingUnit(it.unit);
      const grossQty = (parseFloat(it.qty) || 0) * convKeep.mult + (parseFloat(it.stockDeductedQty) || 0);
      const mk = mergeOrAddShoppingItem(
        agg, it.name, grossQty, convKeep.unit, useSources[0] || "",
        { store: it.store, aisle: it.aisle },
        { absDay: null, dayLabel: "Liste actuelle", isExisting: true }
      );
      if (agg[mk]) {
        if (!agg[mk]._checkedInit) {
          agg[mk].checked = !!it.checked;
          agg[mk]._checkedInit = true;
        } else {
          agg[mk].checked = Boolean(agg[mk].checked && !!it.checked);
        }
        if (it.stockAdded) {
          agg[mk].stockAdded = true;
          agg[mk].stockAddedQty = Math.round(((agg[mk].stockAddedQty || 0) + (parseFloat(it.stockAddedQty) || 0)) * 10) / 10;
          if (it.stockAddedUnit) agg[mk].stockAddedUnit = it.stockAddedUnit;
        }
        if (it.variant && !agg[mk].variant) agg[mk].variant = it.variant;
        agg[mk].store = it.store;
        agg[mk].aisle = it.aisle;
        if (keepAsSlot && it.dayTag) agg[mk].dayTag = it.dayTag;
        useSources.forEach(ks => { if (!agg[mk].sources.includes(ks)) agg[mk].sources.push(ks); });
      }
    }
  });

  targetSlots.forEach(({ wk, sk }) => {
    const { absDay, dayLabel } = slotAbsDayAndLabel(wk, sk);
    getEntries(wk, sk).forEach(entry => {
      if (!entry || !entry.name || entry.isEvent) return;
      if (EXCLUDED_MEAL_NAMES.includes(entry.name.toLowerCase())) return;
      scheduledMealCount++;
      const mealDef = findMealDefForEntry(entry);
      if (mealDef && Array.isArray(mealDef.ingredients) && mealDef.ingredients.length > 0) {
        const srcLabel = entrySourceLabel(entry);
        if (keepAll && Object.values(agg).some(x => (x.sources || []).includes(srcLabel))) return;
        const ratio = entryRatioFor(entry, mealDef);
        mealDef.ingredients.forEach(ing => {
          mergeOrAddShoppingItem(agg, ing.name, (ing.qty || 1) * ratio, ing.unit, srcLabel, null, { absDay, dayLabel, isExisting: false });
        });
      } else {
        missingMeals.set(mealDef ? mealDef.id : entry.id, entry.name);
      }
    });
  });

  if (scheduledMealCount > 0) {
    recurringGroups.forEach(grp => {
      (grp.items || []).filter(r => r.auto).forEach(r => {
        const nk = resolveAliasKey(r.name).key;
        if (!Object.values(agg).some(x => x.normKey === nk && (x.sources || []).some(s => s.startsWith("Récurrent")))) {
          mergeOrAddShoppingItem(agg, r.name, r.qty, r.unit, `Récurrent (${grp.name})`, { store: r.store, aisle: r.aisle }, { absDay: null, dayLabel: "Récurrent", isExisting: true });
        }
      });
    });
  }

  const banner = document.getElementById("missing-ingredients-banner");
  const listEl = document.getElementById("missing-ingredients-list");
  if (missingMeals.size > 0 && banner && listEl) {
    banner.classList.remove("hidden");
    listEl.innerHTML = Array.from(missingMeals.entries()).map(([id, mName]) =>
      `<button onclick="startEdit('${id}')" class="px-2.5 py-1 bg-white border border-amber-300 rounded-lg text-[11px] font-bold text-amber-900 hover:bg-amber-100">⚠ « ${escH(mName)} » — cliquer pour ajouter</button>`
    ).join("");
  } else if (banner) {
    banner.classList.add("hidden");
  }

  if (!Object.keys(agg).length) {
    if (scope !== "slot" && mode === "replace") { shoppingList = []; saveShoppingList(); renderShoppingList(); }
    notify("Aucun ingrédient à générer pour cette période.");
    return;
  }

  const rawItems = Object.values(agg).map((it, i) => ({
    ...it,
    _rawIdx: i,
    _itemKey: `${it.normKey}__${it.unit}`
  }));

  pendingReview = {
    scope,
    navigate,
    mode,
    slotTag,
    rawItems,
    multiChoices: {},
    roundChoices: {},
    packChoices: {},
    buyOverrides: {},
    stockOverrides: {},
    dirtyPrefs: { weights: {}, roundModes: {}, packs: {} },
    packPanelOpen: false,
    items: []
  };
  renderGenReview();
}

function buildMultiUnitTargets(groupItems) {
  const units = [...new Set(groupItems.map(it => it.unit))];
  const targets = [];
  if (units.includes("g")) targets.push("g");
  if (units.includes("ml")) targets.push("ml");
  if (units.includes("pièce(s)")) targets.push("pièce(s)");
  if (units.includes("tranche(s)")) targets.push("tranche(s)");
  if (units.includes("gousse(s)")) targets.push("gousse(s)");
  units.filter(u => CONTAINER_UNITS.has(u)).forEach(cu => { if (!targets.includes(cu)) targets.push(cu); });
  return targets;
}

function roundNiceQty(q, unit) {
  if (unit === "g" || unit === "ml") return Math.round(q);
  return Math.round(q * 100) / 100;
}

function computeEffectiveReviewModel(review) {
  const groupsMap = {};
  const groupOrder = [];
  review.rawItems.forEach(it => {
    if (!groupsMap[it.normKey]) { groupsMap[it.normKey] = []; groupOrder.push(it.normKey); }
    groupsMap[it.normKey].push(it);
  });

  const multiDecisions = [];
  const intermediateItems = [];

  groupOrder.forEach(effKey => {
    const gItems = groupsMap[effKey];
    if (gItems.length < 2) {
      intermediateItems.push({ ...gItems[0], sources: [...(gItems[0].sources || [])], _contribs: [...(gItems[0]._contribs || [])], _mergedFrom: null });
      return;
    }

    const baseName = gItems[0].name;
    const rule = lookupUnitRule(baseName);
    const possibleTargets = buildMultiUnitTargets(gItems);
    const feasibleOptions = [];
    const factorsSeen = [];

    possibleTargets.forEach(targetU => {
      let total = 0;
      let ok = true;
      const usedSpecs = [];
      const convertedContribs = [];

      for (const gi of gItems) {
        const f = getFactorForPair(review, effKey, baseName, gi.unit, targetU);
        if (f === null || !isFinite(f) || f <= 0) { ok = false; break; }
        total += gi.qty * f;
        (gi._contribs || []).forEach(c => {
          convertedContribs.push({ ...c, normQty: (c.normQty || 0) * f, normUnit: targetU });
        });
        if (gi.unit !== targetU) {
          const spec = getEditableFactorSpec(effKey, baseName, gi.unit, targetU);
          if (spec && !usedSpecs.some(x => x.pairKey === spec.pairKey)) {
            const pParts = spec.pairKey.split("->");
            const val = getFactorForPair(review, effKey, baseName, pParts[0], pParts[1]);
            usedSpecs.push({ ...spec, value: Math.round(val * 1000) / 1000 });
          }
        }
      }
      if (!ok) return;

      const isCountable = (targetU === "pièce(s)" || targetU === "tranche(s)" || targetU === "gousse(s)" || CONTAINER_UNITS.has(targetU));
      const rawTotal = roundNiceQty(total, targetU);
      const dispQty = isCountable ? Math.ceil(total - 0.001) : rawTotal;
      const labelTxt = isCountable && Math.abs(rawTotal - dispQty) > 0.02
        ? `${fmtReviewQty(dispQty, targetU)} (${String(rawTotal).replace(".", ",")})`
        : fmtReviewQty(dispQty, targetU);
      feasibleOptions.push({ targetUnit: targetU, rawTotal, dispQty, labelTxt, usedSpecs, convertedContribs });
      usedSpecs.forEach(sp => { if (!factorsSeen.some(x => x.pairKey === sp.pairKey)) factorsSeen.push(sp); });
    });

    const curChoice = review.multiChoices[effKey]?.mode || "separate";
    const chosenOpt = curChoice !== "separate"
      ? feasibleOptions.find(o => o.targetUnit === curChoice)
      : null;

    if (feasibleOptions.length > 0) {
      multiDecisions.push({
        effKey,
        name: baseName,
        items: gItems,
        mode: chosenOpt ? chosenOpt.targetUnit : "separate",
        feasibleOptions,
        factorSpecs: chosenOpt ? chosenOpt.usedSpecs : factorsSeen,
        ambiguousPiece: !!(rule.ambiguousPiece && gItems.some(x => x.unit === "pièce(s)"))
      });
    }

    if (chosenOpt) {
      const first = gItems[0];
      const mergedSources = [];
      gItems.forEach(gi => (gi.sources || []).forEach(s => { if (!mergedSources.includes(s)) mergedSources.push(s); }));
      const allChecked = gItems.every(gi => !!gi.checked);
      const anyStockAdded = gItems.some(gi => !!gi.stockAdded);
      const sameAddedUnit = gItems.filter(gi => gi.stockAdded && (gi.stockAddedUnit || gi.unit) === chosenOpt.targetUnit);
      intermediateItems.push({
        ...first,
        _itemKey: `${effKey}__${chosenOpt.targetUnit}`,
        qty: chosenOpt.rawTotal,
        unit: chosenOpt.targetUnit,
        checked: allChecked,
        stockAdded: anyStockAdded,
        stockAddedQty: sameAddedUnit.reduce((s, gi) => s + (parseFloat(gi.stockAddedQty) || 0), 0),
        stockAddedUnit: anyStockAdded ? chosenOpt.targetUnit : undefined,
        stockDeducted: false,
        stockDeductedQty: 0,
        sources: mergedSources,
        _contribs: chosenOpt.convertedContribs,
        _mergedFrom: gItems.map(gi => fmtReviewQty(gi.qty, gi.unit)).join(" + "),
        _skipManualOverride: true
      });
    } else {
      gItems.forEach(gi => {
        intermediateItems.push({ ...gi, sources: [...(gi.sources || [])], _contribs: [...(gi._contribs || [])], _mergedFrom: null });
      });
    }
  });

  const roundDecisions = [];
  const packDecisions = [];

  const finalEffective = intermediateItems.map((it, idx) => {
    const out = { ...it, reviewId: idx };
    const pref = (typeof unitPrefs === "object" && unitPrefs && unitPrefs[it.normKey]) ? unitPrefs[it.normKey] : {};

    if (ROUNDABLE_UNITS.has(out.unit) && out.qty > 0) {
      const exactQty = Math.round(out.qty * 100) / 100;
      const sumCeil = Math.ceil(out.qty - 0.001);
      const contribs = Array.isArray(out._contribs) ? out._contribs.filter(c => c.normQty > 0) : [];
      const fracContribs = contribs.filter(c => Math.abs(c.normQty - Math.round(c.normQty)) > 0.02);
      const perMealCeil = contribs.length >= 2
        ? contribs.reduce((s, c) => s + Math.ceil((c.normQty || 0) - 0.001), 0)
        : sumCeil;

      const datedFrac = fracContribs.filter(c => c.absDay !== null && c.absDay !== undefined);
      let maxDayGap = null;
      if (datedFrac.length >= 2) {
        const days = datedFrac.map(c => c.absDay);
        maxDayGap = Math.max(...days) - Math.min(...days);
      }

      const hasPerMealSplit = contribs.length >= 2 && perMealCeil > sumCeil;
      const hasFractionalTotal = Math.abs(exactQty - sumCeil) > 0.02;

      if (hasPerMealSplit || hasFractionalTotal) {
        let defaultMode = "exact";
        if (pref.roundMode && ["per_meal", "sum_ceil", "exact"].includes(pref.roundMode)) {
          defaultMode = (pref.roundMode === "per_meal" && !hasPerMealSplit) ? "sum_ceil" : pref.roundMode;
        } else if (CONTAINER_UNITS.has(out.unit) && hasPerMealSplit && (maxDayGap === null || maxDayGap >= 2)) {
          defaultMode = "per_meal";
        } else if (hasFractionalTotal) {
          defaultMode = "sum_ceil";
        }
        const chosenMode = review.roundChoices[out._itemKey]?.mode || defaultMode;

        const breakdown = contribs.map(c => {
          const qStr = String(Math.round(c.normQty * 100) / 100).replace(".", ",");
          return c.dayLabel ? `${c.dayLabel} : ${qStr}` : `${c.srcLabel || "Ligne"} : ${qStr}`;
        });

        roundDecisions.push({
          itemKey: out._itemKey,
          effKey: out.normKey,
          name: out.name,
          unit: out.unit,
          exactQty,
          sumCeil,
          perMealCeil,
          hasPerMealSplit,
          hasFractionalTotal,
          maxDayGap,
          breakdown,
          recommended: (CONTAINER_UNITS.has(out.unit) && hasPerMealSplit && (maxDayGap === null || maxDayGap >= 2)) ? "per_meal" : "sum_ceil",
          mode: chosenMode
        });

        if (chosenMode === "per_meal" && hasPerMealSplit) {
          out.qty = perMealCeil;
          out._roundNote = `arrondi par repas (${String(exactQty).replace(".", ",")} → ${perMealCeil})`;
          out._skipManualOverride = true;
        } else if (chosenMode === "sum_ceil" && hasFractionalTotal) {
          out.qty = sumCeil;
          out._roundNote = `arrondi au-dessus (${String(exactQty).replace(".", ",")} → ${sumCeil})`;
          out._skipManualOverride = true;
        }
      }
    }

    if ((out.unit === "g" || out.unit === "ml" || out.unit === "pièce(s)" || out.unit === "tranche(s)") && out.qty > 0) {
      const rulePack = lookupPackRuleFor(out.name, out.normKey, out.unit, out.qty);
      const userPack = review.packChoices[out._itemKey];
      const size = (userPack && userPack.size > 0) ? parseFloat(userPack.size) : (rulePack ? rulePack.size : 0);
      if (rulePack && size > 0) {
        const packWord = rulePack.packWord;
        const packLabel = rulePack.packLabel;
        const packCount = Math.max(1, Math.ceil((out.qty - 0.001) / size));
        const packTotal = Math.round(packCount * size * 10) / 10;
        const surplus = Math.round((packTotal - out.qty) * 10) / 10;
        if (surplus > 0.01 || rulePack.fromStock || (userPack && userPack.enabled)) {
          const enabled = userPack ? !!userPack.enabled : false;
          packDecisions.push({
            itemKey: out._itemKey,
            effKey: out.normKey,
            name: out.name,
            rawQty: out.qty,
            unit: out.unit,
            packWord,
            packLabel,
            size,
            packCount,
            packTotal,
            surplus,
            fromStock: !!rulePack.fromStock,
            enabled
          });
          if (enabled) {
            out.qty = packTotal;
            out.variant = formatPackVariantStr(packWord, size, out.unit);
            out._packNote = `${packCount} × ${packLabel} ${formatPackSizeShort(size, out.unit)}`;
            out._skipManualOverride = true;
          }
        }
      }
    }

    const { exactTotal, nearMatches } = findStockMatchesForItem(out.name, out.normKey, out.unit);
    out._stockTotal = exactTotal;
    out._nearStock = nearMatches;
    out._buy = Object.prototype.hasOwnProperty.call(review.buyOverrides, out._itemKey)
      ? !!review.buyOverrides[out._itemKey]
      : true;
    out._deductStock = Object.prototype.hasOwnProperty.call(review.stockOverrides, out._itemKey)
      ? !!review.stockOverrides[out._itemKey]
      : true;

    return out;
  });

  return { multiDecisions, roundDecisions, packDecisions, effectiveItems: finalEffective };
}

function setGenMultiChoice(effKey, targetMode) {
  if (!pendingReview) return;
  pendingReview.multiChoices[effKey] = pendingReview.multiChoices[effKey] || { factorOverrides: {} };
  pendingReview.multiChoices[effKey].mode = targetMode;
  renderGenReview(true);
}

function setGenMultiFactor(effKey, pairKey, val, saveField, packUnit, packWord) {
  if (!pendingReview) return;
  const n = parseFloat(String(val).replace(",", "."));
  if (isNaN(n) || n <= 0) return;
  pendingReview.multiChoices[effKey] = pendingReview.multiChoices[effKey] || { mode: "separate", factorOverrides: {} };
  pendingReview.multiChoices[effKey].factorOverrides[pairKey] = n;
  if (saveField) {
    pendingReview.dirtyPrefs.weights[effKey] = pendingReview.dirtyPrefs.weights[effKey] || {};
    if (saveField === "packSize") {
      pendingReview.dirtyPrefs.weights[effKey].packSize = n;
      pendingReview.dirtyPrefs.weights[effKey].packUnit = packUnit;
      pendingReview.dirtyPrefs.weights[effKey].packWord = packWord;
    } else {
      pendingReview.dirtyPrefs.weights[effKey][saveField] = n;
    }
  }
  renderGenReview(true);
}

function setGenRoundChoice(itemKey, effKey, mode) {
  if (!pendingReview) return;
  pendingReview.roundChoices[itemKey] = { mode };
  pendingReview.dirtyPrefs.roundModes[effKey] = mode;
  renderGenReview(true);
}

function setGenPackChoice(itemKey, effKey, enabled, packWord, packLabel, size, unit) {
  if (!pendingReview) return;
  pendingReview.packChoices[itemKey] = { enabled: !!enabled, size: parseFloat(size), unit, packWord, packLabel };
  if (enabled) {
    pendingReview.dirtyPrefs.packs[effKey] = { packSize: parseFloat(size), packUnit: unit, packWord, packLabel };
  }
  renderGenReview(true);
}

function setGenPackSize(itemKey, effKey, val, packWord, packLabel, unit) {
  if (!pendingReview) return;
  const n = parseFloat(String(val).replace(",", "."));
  if (isNaN(n) || n <= 0) return;
  pendingReview.packChoices[itemKey] = { enabled: true, size: n, unit, packWord, packLabel };
  pendingReview.dirtyPrefs.packs[effKey] = { packSize: n, packUnit: unit, packWord, packLabel };
  renderGenReview(true);
}

function onGenBuyToggle(itemKey, on) {
  if (!pendingReview) return;
  pendingReview.buyOverrides[itemKey] = !!on;
}

function onGenStockToggle(itemKey, on) {
  if (!pendingReview) return;
  pendingReview.stockOverrides[itemKey] = !!on;
}

function renderGenReview(preserveScroll = false) {
  if (!pendingReview) return;
  const listEl = document.getElementById("gen-review-list");
  const prevScroll = (preserveScroll && listEl) ? listEl.scrollTop : 0;

  const { multiDecisions, roundDecisions, packDecisions, effectiveItems } = computeEffectiveReviewModel(pendingReview);
  pendingReview.items = effectiveItems;

  const complete = pendingReview.mode !== "replace";
  const curCount = shoppingList.length;
  document.getElementById("gen-review-subtitle").textContent = curCount === 0
    ? "Liste actuelle vide : Compléter et Remplacer affichent les mêmes ingrédients."
    : (complete
      ? `Mode Compléter : garde les ${curCount} article(s) déjà en liste et ajoute uniquement ce qui manque.`
      : `Mode Remplacer : remplace les anciens plats (${curCount} art. en liste) par cette sélection (manuels et récurrents conservés).`);

  const bc = document.getElementById("gr-mode-complete-btn");
  const br = document.getElementById("gr-mode-replace-btn");
  if (bc && br) {
    bc.className = `text-[10px] font-black px-2 py-0.5 rounded-full border ${complete ? "border-emerald-300 bg-emerald-50 text-emerald-700" : "border-stone-200 bg-white text-stone-400"}`;
    br.className = `text-[10px] font-black px-2 py-0.5 rounded-full border ${!complete ? "border-amber-300 bg-amber-50 text-amber-700" : "border-stone-200 bg-white text-stone-400"}`;
  }

  const parts = [];

  if (multiDecisions.length || roundDecisions.length) {
    parts.push(`<div class="space-y-2 pb-2 border-b border-stone-200">
      <div class="text-[10px] font-black uppercase text-indigo-700">🔄 Unités &amp; arrondis proposés (${multiDecisions.length + roundDecisions.length})</div>`);

    multiDecisions.forEach(d => {
      const sepLabel = d.items.map(x => fmtReviewQty(x.qty, x.unit)).join(" + ");
      const factorInputsHtml = d.factorSpecs.map(sp => {
        const sf = escA(sp.saveField || "");
        const pu = escA(sp.packUnit || "");
        const pw = escA(sp.packWord || "");
        const ek = escA(d.effKey);
        const pk = escA(sp.pairKey);
        return `<label class="inline-flex items-center gap-1 bg-white border border-indigo-100 rounded-lg px-1.5 py-0.5">
          <span>${escH(sp.label)}</span>
          <input type="number" step="any" min="0.01" value="${sp.value}" onchange="setGenMultiFactor('${ek}', '${pk}', this.value, '${sf}', '${pu}', '${pw}')" class="w-12 text-center font-bold text-indigo-900 outline-none bg-stone-50 rounded">
          <span>${escH(sp.unit)}</span>
        </label>`;
      }).join("");
      parts.push(`<div class="bg-indigo-50/60 border border-indigo-200 rounded-xl p-2.5 space-y-1.5 text-xs">
        <div class="flex flex-wrap items-center justify-between gap-1">
          <span class="font-extrabold text-indigo-950">${escH(d.name)}</span>
          <span class="text-[10px] font-bold text-indigo-700">${escH(sepLabel)}</span>
        </div>
        ${d.ambiguousPiece ? `<div class="text-[10px] text-amber-800 font-semibold">⚠️ « pièce(s) » peut désigner 1 paquet/brique/pot — ajustez la valeur ci-dessous si besoin.</div>` : ""}
        <div class="flex flex-wrap gap-1.5">
          <button type="button" onclick="setGenMultiChoice('${escA(d.effKey)}', 'separate')" class="px-2 py-1 rounded-lg text-[10px] font-bold border ${d.mode === "separate" ? "bg-stone-800 text-white border-stone-800" : "bg-white text-stone-700 border-stone-200 hover:bg-stone-100"}">Garder séparé</button>
          ${d.feasibleOptions.map(o => `<button type="button" onclick="setGenMultiChoice('${escA(d.effKey)}', '${escA(o.targetUnit)}')" class="px-2 py-1 rounded-lg text-[10px] font-bold border ${d.mode === o.targetUnit ? "bg-indigo-600 text-white border-indigo-700" : "bg-white text-indigo-800 border-indigo-200 hover:bg-indigo-100"}">Fusionner → ${escH(o.labelTxt)}</button>`).join("")}
        </div>
        ${factorInputsHtml ? `<div class="flex flex-wrap items-center gap-2 pt-0.5 text-[10px] text-stone-600">${factorInputsHtml}</div>` : ""}
      </div>`);
    });

    roundDecisions.forEach(rd => {
      const gapNote = rd.maxDayGap !== null && rd.maxDayGap > 0
        ? ` — ${rd.maxDayGap} j d'écart`
        : "";
      const cumulLabel = rd.hasPerMealSplit ? "Cumul (entame)" : "Arrondir";
      parts.push(`<div class="bg-amber-50/70 border border-amber-300 rounded-xl p-2.5 space-y-1.5 text-xs">
        <div class="flex flex-wrap items-center justify-between gap-1">
          <span class="font-extrabold text-amber-950">${escH(rd.name)} <span class="text-[10px] font-semibold text-amber-800">(${escH(String(rd.exactQty).replace(".", ","))} ${escH(rd.unit)})</span></span>
          ${rd.hasPerMealSplit && rd.recommended === "per_meal" ? `<span class="text-[9px] font-black px-1.5 py-0.2 rounded-full bg-amber-200 text-amber-950">recommandé : ${rd.perMealCeil}</span>` : ""}
        </div>
        ${rd.breakdown.length ? `<div class="text-[10px] text-stone-600">${escH(rd.breakdown.join(" • "))}${escH(gapNote)}</div>` : ""}
        <div class="flex flex-wrap gap-1.5">
          ${rd.hasPerMealSplit ? `<button type="button" onclick="setGenRoundChoice('${escA(rd.itemKey)}', '${escA(rd.effKey)}', 'per_meal')" class="px-2 py-1 rounded-lg text-[10px] font-bold border ${rd.mode === "per_meal" ? "bg-amber-600 text-white border-amber-700" : "bg-white text-amber-900 border-amber-200 hover:bg-amber-100"}">Par repas : ${rd.perMealCeil} ${escH(rd.unit)}</button>` : ""}
          ${(rd.hasFractionalTotal || rd.hasPerMealSplit) ? `<button type="button" onclick="setGenRoundChoice('${escA(rd.itemKey)}', '${escA(rd.effKey)}', 'sum_ceil')" class="px-2 py-1 rounded-lg text-[10px] font-bold border ${rd.mode === "sum_ceil" ? "bg-emerald-600 text-white border-emerald-700" : "bg-white text-emerald-800 border-emerald-200 hover:bg-emerald-50"}">${cumulLabel} : ${rd.sumCeil} ${escH(rd.unit)}</button>` : ""}
          ${rd.hasFractionalTotal ? `<button type="button" onclick="setGenRoundChoice('${escA(rd.itemKey)}', '${escA(rd.effKey)}', 'exact')" class="px-2 py-1 rounded-lg text-[10px] font-bold border ${rd.mode === "exact" ? "bg-stone-800 text-white border-stone-800" : "bg-white text-stone-600 border-stone-200 hover:bg-stone-100"}">Exact : ${escH(String(rd.exactQty).replace(".", ","))} ${escH(rd.unit)}</button>` : ""}
        </div>
      </div>`);
    });

    parts.push(`</div>`);
  }

  if (packDecisions.length) {
    parts.push(`<details ${pendingReview.packPanelOpen ? "open" : ""} ontoggle="if(pendingReview) pendingReview.packPanelOpen = this.open" class="bg-cyan-50/40 border border-cyan-200 rounded-xl p-2.5 text-xs">
      <summary class="font-black uppercase text-[10px] text-cyan-800 cursor-pointer select-none">📦 Convertir en conditionnements magasin (${packDecisions.length} proposition(s) — optionnel)</summary>
      <div class="mt-2 space-y-1.5">
        ${packDecisions.map(pd => {
          const packSummary = `${pd.packCount} × ${pd.packLabel} ${formatPackSizeShort(pd.size, pd.unit)}`;
          const plusTxt = pd.surplus > 0.01 ? ` (+${fmtReviewQty(pd.surplus, pd.unit)})` : " (exact)";
          return `<div class="bg-white border border-cyan-200 rounded-xl p-2 flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
            <div class="min-w-0 flex-1">
              <div class="font-extrabold text-stone-900 flex flex-wrap items-center gap-1">
                <span>${escH(pd.name)}</span>
                ${pd.fromStock ? `<span class="text-[9px] px-1.5 py-0.2 rounded-full bg-cyan-100 text-cyan-800 font-black">format stock</span>` : ""}
              </div>
              <div class="flex flex-wrap items-center gap-1 text-[10px] text-stone-500 mt-0.5">
                <span>Besoin : <strong>${fmtReviewQty(pd.rawQty, pd.unit)}</strong></span>
                <span>• Taille ${escH(pd.packLabel)} :</span>
                <input type="number" step="any" min="1" value="${pd.size}" onchange="setGenPackSize('${escA(pd.itemKey)}', '${escA(pd.effKey)}', this.value, '${escA(pd.packWord)}', '${escA(pd.packLabel)}', '${escA(pd.unit)}')" class="w-12 text-center font-bold border border-stone-200 rounded px-1 bg-stone-50">
                <span>${escH(pd.unit)}</span>
              </div>
            </div>
            <div class="flex gap-1 shrink-0">
              <button type="button" onclick="setGenPackChoice('${escA(pd.itemKey)}', '${escA(pd.effKey)}', false, '${escA(pd.packWord)}', '${escA(pd.packLabel)}', ${pd.size}, '${escA(pd.unit)}')" class="px-2 py-1 rounded-lg text-[10px] font-bold border ${!pd.enabled ? "bg-stone-800 text-white border-stone-800" : "bg-white text-stone-600 border-stone-200"}">Exact</button>
              <button type="button" onclick="setGenPackChoice('${escA(pd.itemKey)}', '${escA(pd.effKey)}', true, '${escA(pd.packWord)}', '${escA(pd.packLabel)}', ${pd.size}, '${escA(pd.unit)}')" class="px-2 py-1 rounded-lg text-[10px] font-bold border ${pd.enabled ? "bg-cyan-600 text-white border-cyan-700" : "bg-cyan-50 text-cyan-800 border-cyan-200 hover:bg-cyan-100"}">${escH(packSummary)}${escH(plusTxt)}</button>
            </div>
          </div>`;
        }).join("")}
      </div>
    </details>`);
  }

  parts.push(`<div class="text-[10px] font-black uppercase text-stone-500 pt-0.5">🛒 Articles à acheter (${effectiveItems.length})</div>`);
  parts.push(effectiveItems.map(it => {
    const hasExact = it._stockTotal > 0;
    const hasNear = it._nearStock && it._nearStock.length > 0;
    const nearTxt = hasNear ? it._nearStock.map(s => {
      const f = defaultConversionFactor(it.name, it.normKey, s.unit, it.unit);
      const eq = (f && s.unit !== it.unit && f > 0) ? ` ≈ ${fmtReviewQty(roundNiceQty(s.qty * f, it.unit), it.unit)}` : "";
      return `${s.name} (${fmtStockQty(s)}${eq})`;
    }).join(", ") : "";
    const metaNotes = [];
    if (it._mergedFrom) metaNotes.push(`🔗 ${it._mergedFrom}`);
    if (it._roundNote) metaNotes.push(it._roundNote);
    if (it._packNote) metaNotes.push(`📦 ${it._packNote}`);

    return `
      <div class="flex items-start gap-2 bg-white border ${hasNear && !hasExact ? "border-amber-300 bg-amber-50/30" : (it._mergedFrom || it._packNote ? "border-cyan-200" : "border-stone-200")} rounded-xl p-2.5">
        <input type="checkbox" id="gr-buy-${it.reviewId}" ${it._buy ? "checked" : ""} onchange="onGenBuyToggle('${escA(it._itemKey)}', this.checked)" class="mt-1 accent-emerald-600 w-4 h-4 shrink-0">
        <div class="flex-1 min-w-0">
          <div class="text-xs font-extrabold text-stone-900 flex flex-wrap items-center gap-1.5">
            <span>${escH(it.name)}</span>
            <span class="text-orange-700 font-black">${fmtReviewQty(it.qty, it.unit)}</span>
          </div>
          ${metaNotes.length ? `<div class="text-[10px] font-bold text-indigo-700">${escH(metaNotes.join(" • "))}</div>` : ""}
          <div class="text-[10px] text-stone-500">${(it.sources || []).length ? escH(it.sources.join(" • ")) : ""}</div>
          ${hasExact ? `<div class="text-[10px] font-bold text-cyan-700">🧊 En stock : ${fmtReviewQty(it._stockTotal, it.unit)} → reste à acheter : ${fmtReviewQty(Math.max(0, it.qty - it._stockTotal), it.unit)}</div>` : ""}
          ${hasNear ? `<div class="text-[10px] font-bold text-amber-700">💡 Produit proche en stock : ${escH(nearTxt)} (décochez si vous utilisez le stock)</div>` : ""}
        </div>
        ${hasExact ? `<label class="flex items-center gap-1 shrink-0 text-[10px] font-bold text-cyan-700 bg-cyan-50 border border-cyan-200 rounded-lg px-2 py-1"><input type="checkbox" id="gr-stock-${it.reviewId}" ${it._deductStock ? "checked" : ""} onchange="onGenStockToggle('${escA(it._itemKey)}', this.checked)" class="accent-cyan-600 w-3.5 h-3.5">déduire</label>` : ""}
      </div>`;
  }).join(""));

  if (listEl) {
    listEl.innerHTML = parts.join("");
    if (preserveScroll) listEl.scrollTop = prevScroll;
  }
  document.getElementById("gen-review-modal").classList.remove("hidden");
}

function grToggleAllBuy(on) {
  if (!pendingReview) return;
  pendingReview.items.forEach(it => {
    pendingReview.buyOverrides[it._itemKey] = !!on;
    const el = document.getElementById(`gr-buy-${it.reviewId}`);
    if (el) el.checked = !!on;
  });
}

function grToggleAllStock(on) {
  if (!pendingReview) return;
  pendingReview.items.forEach(it => {
    pendingReview.stockOverrides[it._itemKey] = !!on;
    const el = document.getElementById(`gr-stock-${it.reviewId}`);
    if (el) el.checked = !!on;
  });
}

function cancelGenReview() {
  pendingReview = null;
  document.getElementById("gen-review-modal")?.classList.add("hidden");
}

function rerunGenReview(mode) {
  if (!pendingReview || pendingReview.mode === mode) return;
  const { scope, navigate } = pendingReview;
  pendingReview = null;
  document.getElementById("gen-review-modal")?.classList.add("hidden");
  generateShoppingList(scope, navigate, mode);
}

function applyGenReview() {
  if (!pendingReview) return;
  const { scope, navigate, slotTag, dirtyPrefs } = pendingReview;
  const protectedSrc = s => /^(Récurrent|Ajout manuel|Tri Gemini|Import)/.test(s);

  let prefsChanged = false;
  if (dirtyPrefs && typeof unitPrefs === "object" && unitPrefs) {
    Object.keys(dirtyPrefs.weights || {}).forEach(k => {
      unitPrefs[k] = Object.assign({}, unitPrefs[k] || {}, dirtyPrefs.weights[k]);
      prefsChanged = true;
    });
    Object.keys(dirtyPrefs.roundModes || {}).forEach(k => {
      unitPrefs[k] = Object.assign({}, unitPrefs[k] || {}, { roundMode: dirtyPrefs.roundModes[k] });
      prefsChanged = true;
    });
    Object.keys(dirtyPrefs.packs || {}).forEach(k => {
      unitPrefs[k] = Object.assign({}, unitPrefs[k] || {}, dirtyPrefs.packs[k]);
      prefsChanged = true;
    });
  }
  if (prefsChanged && typeof saveUnitPrefs === "function") saveUnitPrefs();

  const finalItems = pendingReview.items.map(it => {
    if (!document.getElementById(`gr-buy-${it.reviewId}`)?.checked) return null;
    const deduct = document.getElementById(`gr-stock-${it.reviewId}`)?.checked;
    const skipOv = !!it._skipManualOverride;
    const out = { ...it };
    delete out.reviewId; delete out._stockTotal; delete out._nearStock;
    delete out._checkedInit; delete out._contribs; delete out._rawIdx;
    delete out._itemKey; delete out._mergedFrom; delete out._roundNote;
    delete out._packNote; delete out._skipManualOverride; delete out._buy; delete out._deductStock;
    if (deduct && it._stockTotal > 0) {
      const deductQty = Math.min(it._stockTotal, it.qty);
      out.qty = Math.round((it.qty - deductQty) * 100) / 100;
      out.stockDeducted = true;
      out.stockDeductedQty = deductQty;
    }
    if (scope === "slot" && slotTag) out.dayTag = slotTag;
    if (skipOv) out._skipOv = true;
    return out;
  }).filter(it => it && (it.qty > 0 || (it.sources || []).some(protectedSrc)));

  const prevList = shoppingList;
  shoppingList = finalizeQuantities(finalItems).map(it => {
    const skipOv = !!it._skipOv;
    delete it._skipOv;
    const ovKey = `${it.normKey}__${it.unit}`;
    const out = (!skipOv && manualQtyOverrides[ovKey] !== undefined)
      ? { ...it, qty: manualQtyOverrides[ovKey], manualEdited: true }
      : { ...it };
    const pv = prevList.find(p => resolveAliasKey(p.normKey || p.name).key === it.normKey && normalizeShoppingUnit(p.unit).unit === normalizeShoppingUnit(it.unit).unit && (p.variant || "") === (it.variant || ""))
      || prevList.find(p => resolveAliasKey(p.normKey || p.name).key === it.normKey && normalizeShoppingUnit(p.unit).unit === normalizeShoppingUnit(it.unit).unit);
    if (pv) {
      if (!skipOv && it.checked === false && prevList.length) out.checked = !!pv.checked;
      out.stockAdded = !!pv.stockAdded;
      out.stockAddedQty = pv.stockAddedQty || null;
      if (pv.stockAddedUnit) out.stockAddedUnit = pv.stockAddedUnit;
      if (pv.variant && !out.variant) out.variant = pv.variant;
    }
    return out;
  });

  saveShoppingList();
  pendingReview = null;
  document.getElementById("gen-review-modal")?.classList.add("hidden");
  if (navigate) switchTab("shopping");
  else renderShoppingList();
}

// ==================== RETRAIT DES INGRÉDIENTS QUAND UN PLAT EST RETIRÉ ====================
function computeEntryContributions(entry) {
  const mealDef = findMealDefForEntry(entry);
  if (!mealDef || !Array.isArray(mealDef.ingredients) || !mealDef.ingredients.length) return [];
  const ratio = entryRatioFor(entry, mealDef);
  return mealDef.ingredients.map(ing => {
    const b = baseOf((parseFloat(ing.qty) || 0) * ratio, ing.unit);
    return { normKey: resolveAliasKey(ing.name).key, qty: b.qty, unit: b.unit, source: entrySourceLabel(entry) };
  });
}

function proposeDishRemoval(entries) {
  const affected = [];
  (entries || []).forEach(entry => {
    if (!entry || !entry.name || entry.isEvent || EXCLUDED_MEAL_NAMES.includes(entry.name.toLowerCase())) return;
    computeEntryContributions(entry).forEach(c => {
      const it = shoppingList.find(x => x.normKey === c.normKey && (x.sources || []).includes(c.source));
      if (!it) return;
      const a = affected.find(a2 => a2.item === it);
      if (a) a.contribs.push(c);
      else affected.push({ item: it, contribs: [c] });
    });
  });
  if (!affected.length) return;
  pendingDishRemoval = affected;
  const names = [...new Set(affected.flatMap(a => a.contribs.map(c => c.source.replace(/ \([^)]*\)$/, ""))))];
  document.getElementById("dish-remove-text").innerHTML = `Des ingrédients de <b>${escH(names.join(", "))}</b> sont dans la liste de courses. Les retirer aussi ?`;
  document.getElementById("dish-remove-items").innerHTML = affected.map(a => `<div>• ${escH(a.item.name)} — ${fmtReviewQty(a.item.qty, a.item.unit)}</div>`).join("");
  document.getElementById("dish-remove-modal")?.classList.remove("hidden");
}

function closeDishRemoveModal(doRemove) {
  document.getElementById("dish-remove-modal")?.classList.add("hidden");
  if (doRemove && pendingDishRemoval) {
    const protectedSrc = s => /^(Récurrent|Ajout manuel|Tri Gemini|Import)/.test(s);
    pendingDishRemoval.forEach(({ item, contribs }) => {
      const idx = shoppingList.indexOf(item);
      if (idx === -1) return;
      const bItem = baseOf(item.qty, item.unit);
      const removeQty = contribs.filter(c => c.unit === bItem.unit).reduce((t, c) => t + c.qty, 0);
      const remain = Math.round((bItem.qty - removeQty) * 10) / 10;
      contribs.forEach(c => { const si = (item.sources || []).indexOf(c.source); if (si >= 0) item.sources.splice(si, 1); });
      if (remain <= 0.01 && !(item.sources || []).some(protectedSrc)) {
        shoppingList.splice(idx, 1);
      } else if (remain > 0) {
        const fin = finalizeQuantities([{ ...item, qty: remain, unit: bItem.unit }])[0];
        item.qty = fin.qty; item.unit = fin.unit;
      }
    });
    saveShoppingList();
    renderShoppingList();
    notify("🛒 Ingrédients retirés de la liste de courses.");
  }
  pendingDishRemoval = null;
}

// ==================== COLLAGE & AJOUT RAPIDE ====================
function togglePasteBox() {
  document.getElementById("paste-rk-box")?.classList.toggle("hidden");
}

function importPastedShoppingList(replace) {
  const raw = (document.getElementById("rk-paste-textarea")?.value || "").trim();
  if (!raw) return;
  const agg = {};
  if (!replace) {
    shoppingList.forEach(it => mergeOrAddShoppingItem(agg, it.name, it.qty, it.unit, (it.sources || [])[0] || "", { store: it.store, aisle: it.aisle }));
  }
  raw.split("\n").map(l => l.replace(/^[-*•\d.)\s]+/, "").trim()).filter(Boolean).forEach(line => {
    if (line.includes("|")) {
      const parts = line.split("|").map(p => p.trim());
      let store = stores.find(s => s.toLowerCase() === parts[0].toLowerCase()) || parts[0] || stores[0];
      if (!stores.includes(store)) {
        stores.push(store);
        aislesConfig[store] = [...DEFAULT_AISLES_LIDL];
        saveStores(); saveAislesConfig(); populateStoreSelects(); renderAislesSettings();
      }
      const aisle = parts[1] || (aislesConfig[store] || [])[0] || "Autres";
      const name = parts[2] || parts[0];
      const qMatch = (parts[3] || "1 pièce(s)").match(/^([\d.,]+)\s*(.*)$/);
      const qty = qMatch ? parseFloat(qMatch[1].replace(",", ".")) : 1;
      const unit = (qMatch && qMatch[2]) ? qMatch[2].trim() : "pièce(s)";
      productPrefs[normalizeIngredientKey(name)] = { store, aisle };
      mergeOrAddShoppingItem(agg, name, qty, unit, "Tri Gemini", { store, aisle });
      return;
    }
    const parsed = parseIngredientLine(line);
    if (parsed) mergeOrAddShoppingItem(agg, parsed.name, parsed.qty, parsed.unit, "Import liste");
  });
  saveProductPrefs();
  shoppingList = finalizeQuantities(Object.values(agg));
  saveShoppingList();
  document.getElementById("rk-paste-textarea").value = "";
  togglePasteBox();
  renderShoppingList();
}

function knownVariantsFor(normKey) {
  const set = [];
  stock.forEach(s => { if (s.normKey === normKey && s.packSize && !set.includes(stockVariantLabel(s))) set.push(stockVariantLabel(s)); });
  shoppingList.forEach(it => { if (it.normKey === normKey && it.variant && !set.includes(it.variant)) set.push(it.variant); });
  return set;
}

function addQuickShoppingItem() {
  const name = (document.getElementById("quick-item-name")?.value || "").trim();
  if (!name) return;
  const qty = parseFloat(document.getElementById("quick-item-qty")?.value) || 1;
  const unit = document.getElementById("quick-item-unit")?.value || "pièce(s)";
  const store = document.getElementById("quick-item-store")?.value || stores[0];
  const aisle = document.getElementById("quick-item-aisle")?.value || (aislesConfig[store] || ["Autres"])[0];
  const item = {
    id: Date.now() + Math.random(),
    normKey: normalizeIngredientKey(name),
    name, qty, unit, store, aisle, checked: false, sources: ["Ajout manuel"]
  };
  const variants = knownVariantsFor(item.normKey);
  if (variants.length) {
    pendingQuickItem = item;
    document.getElementById("variant-modal-product").textContent = `${name} — ${qty} ${unit}`;
    document.getElementById("variant-modal-options").innerHTML =
      variants.map(v => {
        const st = stock.filter(s => s.normKey === item.normKey && (s.variant === v || (s.packSize && stockVariantLabel(s) === v)));
        const stTxt = st.length ? ` — en stock : ${st.map(s => fmtStockQty(s)).join(" + ")}` : "";
        return `<button onclick="confirmQuickShoppingVariant('${escA(v)}')" class="w-full text-left px-3 py-2 rounded-xl border border-orange-200 bg-orange-50/60 hover:bg-orange-100 text-xs font-bold text-stone-800">📦 ${escH(v)}<span class="text-[10px] font-normal text-stone-500">${escH(stTxt)}</span></button>`;
      }).join("") +
      `<button onclick="promptCustomVariant()" class="w-full text-left px-3 py-2 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-xs font-bold text-stone-700">✏️ Autre conditionnement…</button>` +
      `<button onclick="confirmQuickShoppingVariant('')" class="w-full text-left px-3 py-2 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-xs font-bold text-stone-500">◻️ Sans précision</button>`;
    document.getElementById("variant-modal")?.classList.remove("hidden");
    return;
  }
  pushQuickShoppingItem(item);
}

function promptCustomVariant() {
  const v = prompt("Conditionnement (ex : brique 500 g, paquet 1 kg) :");
  if (v !== null) confirmQuickShoppingVariant(v.trim());
}

function confirmQuickShoppingVariant(variant) {
  if (pendingQuickItem) {
    if (variant) pendingQuickItem.variant = variant;
    pushQuickShoppingItem(pendingQuickItem);
  }
  closeVariantModal();
}

function closeVariantModal() {
  pendingQuickItem = null;
  document.getElementById("variant-modal")?.classList.add("hidden");
}

function pushQuickShoppingItem(item) {
  rememberProductPref(item.name, item.store, item.aisle);
  shoppingList.push(item);
  document.getElementById("quick-item-name").value = "";
  saveShoppingList();
  renderShoppingList();
  notify(item.variant ? `🛒 « ${item.name} » ajouté (${item.variant}).` : `🛒 « ${item.name} » ajouté.`);
}

function editItemVariant(id) {
  const it = shoppingList.find(x => String(x.id) === String(id));
  if (!it) return;
  const v = prompt("Conditionnement (ex : brique 500 g — vide pour retirer) :", it.variant || "");
  if (v === null) return;
  it.variant = v.trim();
  if (!it.variant) delete it.variant;
  saveShoppingList();
  renderShoppingList();
}

// ==================== ACTIONS SUR LES ARTICLES ====================
function toggleCheckItem(id) {
  const it = shoppingList.find(x => String(x.id) === String(id));
  if (!it) return;
  const itEffKey = resolveAliasKey(it.normKey || it.name).key;
  it.checked = !it.checked;
  if (it.checked && !it.stockAdded) {
    const b = baseOf(it.qty, it.unit);
    let addQty = b.qty;
    let addUnit = b.unit;
    let packFields = it.variant ? { variant: it.variant } : {};
    const pv = it.variant ? parseVariantPack(it.variant) : null;
    if (pv) {
      const pb = baseOf(pv.size, pv.sizeUnit);
      const countable = !BASE_UNITS.includes(b.unit);
      const packCount = Math.round((countable ? b.qty : b.qty / pb.qty) * 10) / 10;
      addQty = Math.round(packCount * pb.qty * 10) / 10;
      addUnit = pb.unit;
      const word = PACK_WORDS.find(w => it.variant.toLowerCase().startsWith(w.replace(/\(s\)$/, "")));
      packFields = { variant: it.variant, packCount, packWord: word || "paquet(s)", packSize: pv.size, packSizeUnit: pv.sizeUnit };
    }
    const ex = stock.find(s => resolveAliasKey(s.normKey || s.name).key === itEffKey && s.unit === addUnit && (s.variant || "") === (it.variant || ""))
      || stock.find(s => resolveAliasKey(s.normKey || s.name).key === itEffKey && s.unit === addUnit);
    if (ex) {
      ex.qty = Math.round((ex.qty + addQty) * 10) / 10;
      if (ex.packSize && ex.packSize > 0) {
        const epb = baseOf(ex.packSize, ex.packSizeUnit || ex.unit);
        if (epb.qty > 0 && epb.unit === ex.unit) {
          const sub = (ex.subCount && ex.subCount > 0) ? ex.subCount : 1;
          ex.packCount = Math.round((ex.qty / (epb.qty * sub)) * 10) / 10;
        }
      } else {
        ex.packCount = ex.qty;
      }
    } else {
      const created = Object.assign({ id: Date.now() + Math.random(), normKey: it.normKey, name: it.name, qty: addQty, unit: addUnit, loc: guessLocation(it.name), locManual: false, exp: "" }, packFields);
      ensurePackFields(created);
      stock.push(created);
    }
    it.stockAdded = true;
    it.stockAddedQty = addQty;
    it.stockAddedUnit = addUnit;
    if (!storeModeActive) notify(`🧊 « ${it.name} » rangé au stock.`);
  } else if (!it.checked && it.stockAdded) {
    const deductUnit = it.stockAddedUnit || baseOf(it.qty, it.unit).unit;
    const deductQty = parseFloat(it.stockAddedQty) || baseOf(it.qty, it.unit).qty;
    const idx = stock.findIndex(s => resolveAliasKey(s.normKey || s.name).key === itEffKey && s.unit === deductUnit);
    if (idx >= 0) {
      stock[idx].qty = Math.round((stock[idx].qty - deductQty) * 10) / 10;
      if (stock[idx].qty <= 0) stock.splice(idx, 1);
      else if (typeof syncStockPackCountAfterDeduct === "function") syncStockPackCountAfterDeduct(stock[idx]);
      else if (!stock[idx].packSize) stock[idx].packCount = stock[idx].qty;
    }
    it.stockAdded = false;
    it.stockAddedQty = null;
    delete it.stockAddedUnit;
  }
  saveStock();
  saveShoppingList();
  renderShoppingList();
  renderStockAll();
}

function switchItemStore(id) {
  const it = shoppingList.find(x => String(x.id) === String(id));
  if (!it) return;
  it.store = stores[(stores.indexOf(it.store) + 1) % stores.length];
  const storeAisles = aislesConfig[it.store] || [];
  if (!storeAisles.includes(it.aisle)) it.aisle = storeAisles[0] || "Autres";
  rememberProductPref(it.name, it.store, it.aisle);
  saveShoppingList();
  renderShoppingList();
  notify(`💾 « ${it.name} » mémorisé → ${it.store} (${it.aisle}).`);
}

function changeItemAisle(id, newAisle) {
  const it = shoppingList.find(x => String(x.id) === String(id));
  if (!it) return;
  it.aisle = newAisle;
  rememberProductPref(it.name, it.store, newAisle);
  saveShoppingList();
  renderShoppingList();
  notify(`💾 « ${it.name} » mémorisé → ${it.store} / ${newAisle}.`);
}

function updateShoppingItemQty(id, val) {
  const it = shoppingList.find(x => String(x.id) === String(id));
  const parsed = parseFloat(val);
  if (!it || isNaN(parsed) || parsed <= 0) return;
  it.qty = Math.round(parsed * 100) / 100;
  it.manualEdited = true;
  manualQtyOverrides[`${it.normKey}__${it.unit}`] = it.qty;
  saveManualOverrides(); saveShoppingList(); renderShoppingList();
}

function resetManualQtyOverride(id) {
  const it = shoppingList.find(x => String(x.id) === String(id));
  if (!it) return;
  delete manualQtyOverrides[`${it.normKey}__${it.unit}`];
  it.manualEdited = false;
  saveManualOverrides(); saveShoppingList(); renderShoppingList();
}

function deleteShoppingItem(id) {
  shoppingList = shoppingList.filter(x => String(x.id) !== String(id));
  saveShoppingList(); renderShoppingList();
}

function clearCheckedItems() {
  shoppingList = shoppingList.filter(x => !x.checked);
  saveShoppingList(); renderShoppingList();
}

function toggleHideChecked() {
  hideCheckedItems = !hideCheckedItems;
  renderShoppingList();
}

// ==================== POPUP PRIX ====================
function openPriceModal(normKey, name) {
  activePriceNormKey = normKey;
  document.getElementById("price-modal-label").textContent = name;
  const cur = itemPrices[normKey] !== undefined ? itemPrices[normKey] : (DEFAULT_PRICES_MAP[normKey] ?? "");
  document.getElementById("price-modal-input").value = cur;
  document.getElementById("price-modal")?.classList.remove("hidden");
  setTimeout(() => document.getElementById("price-modal-input")?.focus(), 50);
}

function closePriceModal() {
  activePriceNormKey = null;
  document.getElementById("price-modal")?.classList.add("hidden");
}

function savePriceModal() {
  if (!activePriceNormKey) return;
  const val = parseFloat(document.getElementById("price-modal-input")?.value);
  if (isNaN(val) || val < 0) delete itemPrices[activePriceNormKey];
  else itemPrices[activePriceNormKey] = val;
  saveItemPrices();
  closePriceModal();
  renderShoppingList();
}

function clearPriceModal() {
  if (!activePriceNormKey) return;
  delete itemPrices[activePriceNormKey];
  saveItemPrices();
  closePriceModal();
  renderShoppingList();
}

// ==================== RENDU LISTE DE COURSES (STANDARD & MODE MAGASIN) ====================
function storeIsOpen(store) { return openStores[store] !== false; }
function toggleStoreOpen(store) {
  openStores[store] = !storeIsOpen(store);
  safeStorage.setItem("g1_openStores", JSON.stringify(openStores));
  renderShoppingList();
}

function renderShoppingList() {
  renderStoreModeBar();

  const totalChecked = shoppingList.filter(i => i.checked).length;
  const btnToggle = document.getElementById("btn-toggle-checked");
  if (btnToggle) {
    btnToggle.innerHTML = hideCheckedItems
      ? `<i class="fas fa-eye mr-1"></i> Afficher cochés (${totalChecked})`
      : `<i class="fas fa-eye-slash mr-1"></i> Masquer cochés${totalChecked ? ` (${totalChecked})` : ""}`;
    btnToggle.className = hideCheckedItems
      ? "bg-orange-100 text-orange-900 px-3 py-2 rounded-xl text-xs font-bold border border-orange-300 hover:bg-orange-200"
      : "bg-stone-100 text-stone-800 px-3 py-2 rounded-xl text-xs font-bold border border-stone-300 hover:bg-stone-200";
  }

  const columnsEl = document.getElementById("stores-columns");
  if (!columnsEl) return;

  // En Mode Magasin, on masque les magasins vides pour éviter de scroller inutilement
  const visibleStores = storeModeActive
    ? stores.filter(s => shoppingList.some(i => i.store === s))
    : stores;
  const storesToRender = visibleStores.length ? visibleStores : stores;

  columnsEl.innerHTML = storesToRender.map(store => {
    const st = storeStyle(store);
    const allStoreItems = shoppingList.filter(i => i.store === store);
    const items = hideCheckedItems ? allStoreItems.filter(i => !i.checked) : allStoreItems;
    const badgeTxt = `${allStoreItems.filter(i => !i.checked).length} / ${allStoreItems.length}`;
    const order = aislesConfig[store] || [];
    const grouped = {};
    items.forEach(it => {
      const a = order.includes(it.aisle) ? it.aisle : "Autres";
      (grouped[a] = grouped[a] || []).push(it);
    });
    const sortedAisles = [...order, ...(order.includes("Autres") ? [] : ["Autres"])].filter(a => grouped[a] && grouped[a].length);

    const body = !items.length
      ? `<p class="text-xs text-stone-400 italic text-center py-6">${allStoreItems.length ? "Tous les articles sont cochés 🎉" : `Aucun ingrédient prévu chez ${escH(store)}.`}</p>`
      : sortedAisles.map((aisle, idx) => `
        <div class="${storeModeActive ? "space-y-2" : "space-y-1.5"}">
          <div class="${storeModeActive ? "text-xs py-1 bg-stone-100 px-2.5 rounded-lg" : "text-[11px] pb-1 border-b border-stone-100"} font-black uppercase tracking-wider text-stone-600 flex items-center gap-1.5">
            <span class="bg-stone-800 text-white w-5 h-5 rounded-full inline-flex items-center justify-center text-[10px]">${idx + 1}</span>
            ${escH(aisle)}
          </div>
          ${grouped[aisle].map(it => {
            if (storeModeActive) {
              // Rendu ultra-épuré, aéré et cliquable d'une main pour les allées du magasin
              return `
                <label class="flex items-center gap-3.5 p-3.5 rounded-2xl border-2 cursor-pointer transition select-none ${it.checked ? "bg-emerald-50/60 border-emerald-200 opacity-50" : "bg-white border-stone-200 active:scale-[0.99] shadow-2xs"}">
                  <input type="checkbox" ${it.checked ? "checked" : ""} onchange="toggleCheckItem('${it.id}')" class="w-6 h-6 accent-emerald-600 rounded-lg shrink-0">
                  <div class="flex-1 min-w-0">
                    <div class="text-base font-extrabold leading-snug break-words ${it.checked ? "line-through text-stone-400" : "text-stone-900"}">${escH(it.name)}</div>
                    ${it.variant ? `<div class="text-xs font-bold text-cyan-700 mt-0.5">📦 ${escH(it.variant)}</div>` : ""}
                  </div>
                  <span class="px-2.5 py-1 rounded-xl font-black text-sm shrink-0 ${it.checked ? "bg-stone-200 text-stone-500" : "bg-orange-100 text-orange-800"}">${escH(String(it.qty).replace(".", ","))} ${escH(it.unit)}</span>
                </label>`;
            }

            const customPrice = itemPrices[it.normKey];
            const priceBtnLabel = customPrice !== undefined ? `${customPrice.toFixed(2)}€` : "€";
            const inOrder = order.includes(it.aisle);
            const aisleOpts = (!inOrder && it.aisle ? `<option value="${escH(it.aisle)}" selected>${escH(it.aisle)}</option>` : "")
              + order.map((o, oi) => `<option value="${escH(o)}" ${o === it.aisle ? "selected" : ""}>${oi + 1}. ${escH(o)}</option>`).join("");
            return `
            <div class="p-2.5 rounded-xl border ${it.checked ? "bg-stone-50 border-stone-100 opacity-55" : "bg-white border-stone-200"} space-y-1.5">
              <label class="flex items-start gap-2.5 cursor-pointer w-full">
                <input type="checkbox" ${it.checked ? "checked" : ""} onchange="toggleCheckItem('${it.id}')" class="w-4 h-4 mt-0.5 accent-orange-500 rounded shrink-0">
                <span class="text-sm font-extrabold leading-snug break-words flex-1 ${it.checked ? "line-through text-stone-400" : "text-stone-900"}">${escH(it.name)}</span>
              </label>
              <div class="flex flex-wrap items-center justify-between gap-1.5 pl-6">
                <div class="flex items-center flex-wrap gap-1.5">
                  <span class="inline-flex items-center bg-orange-50 border ${it.manualEdited ? "border-orange-500 ring-1 ring-orange-300" : "border-orange-200"} rounded-lg px-1.5 py-0.5">
                    <input type="number" step="0.1" min="0.1" value="${it.qty}" onchange="updateShoppingItemQty('${it.id}', this.value)" class="w-12 bg-transparent text-orange-700 font-black text-xs text-center outline-none">
                    <span class="text-[10px] font-bold text-orange-700">${escH(it.unit)}</span>
                    ${it.manualEdited ? `<button type="button" onclick="resetManualQtyOverride('${it.id}')" title="Rétablir calcul auto" class="text-[9px] text-stone-400 hover:text-red-500 ml-0.5">↺</button>` : ""}
                  </span>
                  <button type="button" onclick="openPriceModal('${escA(it.normKey)}', '${escA(it.name)}')" title="Saisir/modifier le prix" class="px-2 py-0.5 rounded-lg border ${customPrice !== undefined ? "bg-emerald-50 border-emerald-300 text-emerald-700" : "bg-stone-50 border-stone-200 text-stone-500 hover:bg-emerald-50"} text-[11px] font-black">${priceBtnLabel}</button>
                  ${it.variant ? `<button type="button" onclick="editItemVariant('${it.id}')" class="px-1.5 py-0.5 rounded-lg bg-cyan-50 border border-cyan-200 text-[10px] font-bold text-cyan-700">📦 ${escH(it.variant)}</button>` : ""}
                </div>
                <div class="flex items-center gap-1">
                  <select onchange="changeItemAisle('${it.id}', this.value)" title="Rayons ${escH(store)} dans votre ordre" class="text-[10px] bg-stone-50 border border-stone-200 rounded px-1 py-0.5 max-w-[130px]">
                    ${aisleOpts}
                  </select>
                  <button onclick="switchItemStore('${it.id}')" title="Changer d'enseigne" class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-stone-100 hover:bg-orange-100 text-stone-600">⇄</button>
                  <button onclick="deleteShoppingItem('${it.id}')" class="text-stone-300 hover:text-red-500 px-1 text-xs">✕</button>
                </div>
              </div>
              ${it.sources && it.sources.length ? `<div class="text-[10px] text-stone-400 pl-6 break-words">${escH(it.sources.join(" • "))}</div>` : ""}
            </div>`;
          }).join("")}
        </div>`).join("");

    return `
      <section class="bg-white rounded-2xl border-2 ${st.border} shadow-xs overflow-hidden">
        <div onclick="toggleStoreOpen('${escA(store)}')" class="${st.head} px-4 py-3 flex items-center justify-between cursor-pointer select-none">
          <div class="flex items-center gap-2 min-w-0">
            <span class="${st.badge} font-black px-2 py-0.5 rounded text-xs uppercase">${escH(store)}</span>
            <h3 class="font-extrabold text-base truncate">Liste ${escH(store)}</h3>
            <span class="text-sm opacity-70 shrink-0">${storeIsOpen(store) ? "▴" : "▾"}</span>
          </div>
          <span class="text-xs font-black bg-white/80 text-stone-800 px-2.5 py-0.5 rounded-full shrink-0">${badgeTxt}</span>
        </div>
        ${storeIsOpen(store) ? `<div class="p-3 sm:p-4 space-y-4">${body}</div>` : ""}
      </section>`;
  }).join("");

  renderListTotals();
  renderStockMini();
  if (typeof renderAliasStatus === "function") renderAliasStatus();
  updateBadges();
}

function renderListTotals() {
  const el = document.getElementById("list-totals");
  if (!el) return;
  const byStore = {};
  let total = 0, unknown = 0;
  shoppingList.forEach(it => {
    const p = priceOf(it);
    if (p === null) unknown++;
    else { total += p; byStore[it.store] = (byStore[it.store] || 0) + p; }
  });
  el.innerHTML = `<div class="flex flex-wrap items-center gap-2 text-xs font-bold">
    ${stores.map(s => `<span class="bg-stone-100 border border-stone-200 px-2.5 py-1 rounded-lg">${storeStyle(s).emoji} ${escH(s)} : ${(byStore[s] || 0).toFixed(2)} €</span>`).join("")}
    <span class="bg-emerald-100 border border-emerald-300 text-emerald-900 px-2.5 py-1 rounded-lg">🧾 Total : ${total.toFixed(2)} €</span>
    ${unknown ? `<span class="text-[11px] text-stone-400 font-semibold">${unknown} sans prix</span>` : ""}
  </div>`;
}

function shareWhatsApp() {
  if (!shoppingList.length) { notify("Liste vide."); return; }
  let txt = "🛒 *Liste de courses*\n";
  stores.forEach(store => {
    const items = shoppingList.filter(i => i.store === store && !i.checked);
    if (!items.length) return;
    txt += `\n*${store}*\n`;
    const order = aislesConfig[store] || [];
    const grouped = {};
    items.forEach(i => { const a = order.includes(i.aisle) ? i.aisle : "Autres"; (grouped[a] = grouped[a] || []).push(i); });
    [...order, ...(order.includes("Autres") ? [] : ["Autres"])].filter(a => grouped[a]).forEach(a => {
      txt += `▸ ${a}\n`;
      grouped[a].forEach(i => { txt += `  • ${i.name} — ${i.qty} ${i.unit}\n`; });
    });
  });
  window.open("https://wa.me/?text=" + encodeURIComponent(txt), "_blank");
}

// ==================== SÉLECTEURS MAGASIN / RAYONS ====================
function populateStoreSelects() {
  ["quick-item-store", "rec-store"].forEach(id => {
    const sel = document.getElementById(id);
    if (!sel) return;
    const prev = sel.value;
    sel.innerHTML = stores.map(s => `<option value="${escH(s)}">${storeStyle(s).emoji} ${escH(s)}</option>`).join("");
    if (prev && stores.includes(prev)) sel.value = prev;
  });

  const qStore = document.getElementById("quick-item-store");
  if (qStore) qStore.onchange = () => populateQuickAisles();
  const qName = document.getElementById("quick-item-name");
  if (qName) {
    qName.oninput = () => {
      const val = qName.value.trim();
      if (!val) return;
      const saved = lookupProductPref(val);
      if (saved && qStore) {
        qStore.value = saved.store;
        populateQuickAisles(saved.aisle);
      }
    };
  }
  populateQuickAisles();
  populateRecAisles();
}

function populateQuickAisles(selectedAisle = null) {
  const store = document.getElementById("quick-item-store")?.value || stores[0];
  const sel = document.getElementById("quick-item-aisle");
  if (!sel) return;
  const list = aislesConfig[store] || ["Autres"];
  sel.innerHTML = list.map((a, idx) => `<option value="${escH(a)}" ${a === selectedAisle ? "selected" : ""}>${idx + 1}. ${escH(a)}</option>`).join("");
}

function populateRecAisles(selectedAisle = null) {
  const store = document.getElementById("rec-store")?.value || stores[0];
  const sel = document.getElementById("rec-aisle");
  if (!sel) return;
  const list = aislesConfig[store] || ["Autres"];
  sel.innerHTML = list.map((a, idx) => `<option value="${escH(a)}" ${a === selectedAisle ? "selected" : ""}>${idx + 1}. ${escH(a)}</option>`).join("");
}

function autoSelectRecAisle() {
  const name = (document.getElementById("rec-name")?.value || "").trim();
  if (!name) return;
  const pref = guessStoreAndAisle(name);
  const storeEl = document.getElementById("rec-store");
  if (storeEl && stores.includes(pref.store)) storeEl.value = pref.store;
  populateRecAisles(pref.aisle);
}

// ==================== RÉCURRENTS, HISTORIQUE & BUDGET ====================
function createRecurringGroup() {
  const inp = document.getElementById("new-rec-group-name");
  const name = (inp?.value || "").trim();
  if (!name) return;
  recurringGroups.push({ id: Date.now(), name, items: [] });
  inp.value = "";
  saveRecurring(); renderRecurringAndHistory();
}

function deleteRecurringGroup(gid) {
  if (!confirm("Supprimer cette liste récurrente ?")) return;
  recurringGroups = recurringGroups.filter(g => g.id !== gid);
  saveRecurring(); renderRecurringAndHistory();
}

function addRecurringItem() {
  const gid = parseFloat(document.getElementById("rec-target-group")?.value);
  const grp = recurringGroups.find(g => g.id === gid) || recurringGroups[0];
  if (!grp) { notify("Créez d'abord une liste récurrente."); return; }
  const name = (document.getElementById("rec-name")?.value || "").trim();
  if (!name) return;
  const qty = parseFloat(document.getElementById("rec-qty")?.value) || 1;
  const unit = document.getElementById("rec-unit")?.value || "pièce(s)";
  const store = document.getElementById("rec-store")?.value || stores[0];
  const aisle = document.getElementById("rec-aisle")?.value || (aislesConfig[store] || ["Autres"])[0];
  rememberProductPref(name, store, aisle);
  grp.items.push({ id: Date.now() + Math.random(), name, qty, unit, store, aisle, auto: false });
  document.getElementById("rec-name").value = "";
  saveRecurring(); renderRecurringAndHistory();
}

function updateRecurringItemLocation(gid, itemId, newStore, newAisle) {
  const it = recurringGroups.find(g => g.id === gid)?.items.find(x => String(x.id) === String(itemId));
  if (!it) return;
  it.store = newStore;
  it.aisle = (aislesConfig[newStore] || []).includes(newAisle) ? newAisle : (aislesConfig[newStore] || ["Autres"])[0];
  rememberProductPref(it.name, it.store, it.aisle);
  saveRecurring(); renderRecurringAndHistory();
}

function toggleRecurringAuto(gid, itemId) {
  const it = recurringGroups.find(g => g.id === gid)?.items.find(x => String(x.id) === String(itemId));
  if (it) it.auto = !it.auto;
  saveRecurring(); renderRecurringAndHistory();
}

function injectSingleRecurring(gid, itemId) {
  const grp = recurringGroups.find(g => g.id === gid);
  const r = grp?.items.find(x => String(x.id) === String(itemId));
  if (!r) return;
  const agg = {};
  shoppingList.forEach(it => mergeOrAddShoppingItem(agg, it.name, it.qty, it.unit, (it.sources || [])[0] || "", { store: it.store, aisle: it.aisle }));
  mergeOrAddShoppingItem(agg, r.name, r.qty, r.unit, `Récurrent (${grp.name})`, { store: r.store, aisle: r.aisle });
  shoppingList = finalizeQuantities(Object.values(agg));
  saveShoppingList(); switchTab("shopping");
}

function injectRecurringGroup(gid) {
  const grp = recurringGroups.find(g => g.id === gid);
  if (!grp || !grp.items.length) return;
  const agg = {};
  shoppingList.forEach(it => mergeOrAddShoppingItem(agg, it.name, it.qty, it.unit, (it.sources || [])[0] || "", { store: it.store, aisle: it.aisle }));
  grp.items.forEach(r => mergeOrAddShoppingItem(agg, r.name, r.qty, r.unit, `Récurrent (${grp.name})`, { store: r.store, aisle: r.aisle }));
  shoppingList = finalizeQuantities(Object.values(agg));
  saveShoppingList(); switchTab("shopping");
}

function injectAllRecurring() {
  const agg = {};
  shoppingList.forEach(it => mergeOrAddShoppingItem(agg, it.name, it.qty, it.unit, (it.sources || [])[0] || "", { store: it.store, aisle: it.aisle }));
  recurringGroups.forEach(grp => (grp.items || []).forEach(r => mergeOrAddShoppingItem(agg, r.name, r.qty, r.unit, `Récurrent (${grp.name})`, { store: r.store, aisle: r.aisle })));
  shoppingList = finalizeQuantities(Object.values(agg));
  saveShoppingList(); switchTab("shopping");
}

function deleteRecurring(gid, itemId) {
  const grp = recurringGroups.find(g => g.id === gid);
  if (grp) grp.items = grp.items.filter(x => String(x.id) !== String(itemId));
  saveRecurring(); renderRecurringAndHistory();
}

function saveCurrentListToHistory() {
  if (!shoppingList.length) return;
  const totalCost = shoppingList.reduce((sum, it) => sum + (priceOf(it) || 0), 0);
  const label = `Courses du ${new Date().toLocaleDateString("fr-FR")} à ${new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })} (${shoppingList.length} art.)`;
  shoppingHistory.unshift({ id: Date.now(), label, items: JSON.parse(JSON.stringify(shoppingList)), totalCost: Math.round(totalCost * 100) / 100 });
  shoppingHistory = shoppingHistory.slice(0, 15);
  const learned = learnPrefsFromShoppingData(true, true);
  saveHistory(); renderRecurringAndHistory();
  notify(learned.added || learned.updated
    ? `🔖 Liste mémorisée + 🧠 ${learned.added} nouveau(x) produit(s) appris (${learned.updated} affiné(s)).`
    : "🔖 Liste mémorisée dans l'historique.");
}

function restoreHistoryList(id) {
  const h = shoppingHistory.find(x => x.id === id);
  if (!h) return;
  shoppingList = JSON.parse(JSON.stringify(h.items));
  saveShoppingList(); switchTab("shopping");
}

function deleteHistoryList(id) {
  shoppingHistory = shoppingHistory.filter(x => x.id !== id);
  saveHistory(); renderRecurringAndHistory();
}

function clearAllHistory() {
  if (!shoppingHistory.length || !confirm("Effacer tout l'historique ?")) return;
  shoppingHistory = [];
  saveHistory(); renderRecurringAndHistory();
}

function renderBudgetHistory() {
  const el = document.getElementById("budget-history");
  const sc = document.getElementById("snapshot-count");
  if (sc) sc.textContent = snapshotCount();
  if (!el) return;
  const withTotals = shoppingHistory.filter(h => typeof h.totalCost === "number").slice(0, 10).reverse();
  if (!withTotals.length) {
    el.innerHTML = '<p class="text-[11px] text-stone-400 italic">Mémorisez vos listes pour suivre l\'évolution du budget.</p>';
    return;
  }
  const max = Math.max(...withTotals.map(h => h.totalCost), 1);
  el.innerHTML = `
    <span class="text-[11px] font-black uppercase text-stone-500 block mb-2">📊 Évolution du budget</span>
    <div class="flex items-end gap-2 h-24">
      ${withTotals.map(h => `
        <div class="flex-1 flex flex-col items-center justify-end h-full gap-1" title="${escH(h.label)}">
          <span class="text-[9px] font-bold text-stone-600">${h.totalCost.toFixed(0)} €</span>
          <div class="w-full bg-gradient-to-t from-orange-500 to-orange-300 rounded-t" style="height:${Math.max(6, Math.round(h.totalCost / max * 70))}px"></div>
          <span class="text-[8px] text-stone-400 font-bold">${(h.label.match(/du ([0-9/]+)/) || ["", ""])[1]}</span>
        </div>`).join("")}
    </div>`;
}

function renderRecurringAndHistory() {
  const selGroup = document.getElementById("rec-target-group");
  if (selGroup) {
    const prev = selGroup.value;
    selGroup.innerHTML = recurringGroups.map(g => `<option value="${g.id}">${escH(g.name)}</option>`).join("");
    if (prev && recurringGroups.some(g => String(g.id) === String(prev))) selGroup.value = prev;
  }

  const container = document.getElementById("recurring-groups-container");
  if (container) {
    container.innerHTML = recurringGroups.length ? recurringGroups.map(grp => `
      <div class="rounded-2xl border border-stone-200 bg-stone-50/70 p-3.5 space-y-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-2">
          <span class="font-extrabold text-sm">📁 ${escH(grp.name)} <span class="text-[10px] font-bold bg-white px-2 py-0.5 rounded-full border border-stone-200 text-stone-500 ml-1">${(grp.items || []).length}</span></span>
          <div class="flex gap-1.5">
            <button onclick="injectRecurringGroup(${grp.id})" class="px-3 py-1 rounded-xl text-xs font-bold bg-emerald-600 text-white hover:bg-emerald-700">+ Injecter</button>
            <button onclick="deleteRecurringGroup(${grp.id})" class="px-2 py-1 rounded-xl text-xs font-bold bg-red-50 text-red-600 border border-red-200"><i class="fas fa-trash-alt"></i></button>
          </div>
        </div>
        <div class="space-y-1.5">
          ${(grp.items || []).map(r => `
            <div class="flex flex-wrap items-center justify-between gap-2 p-2 rounded-xl border border-stone-200 bg-white">
              <div class="min-w-0 flex-1">
                <div class="text-xs font-extrabold">${escH(r.name)} <span class="text-orange-600">(${r.qty} ${escH(r.unit)})</span></div>
                <div class="flex flex-wrap gap-1 mt-1">
                  <select onchange="updateRecurringItemLocation(${grp.id}, '${r.id}', this.value, '${escA(r.aisle)}')" class="text-[10px] font-bold bg-stone-50 border border-stone-200 rounded px-1 py-0.5">
                    ${stores.map(s => `<option value="${escH(s)}" ${s === r.store ? "selected" : ""}>${escH(s)}</option>`).join("")}
                  </select>
                  <select onchange="updateRecurringItemLocation(${grp.id}, '${r.id}', '${escA(r.store)}', this.value)" class="text-[10px] bg-stone-50 border border-stone-200 rounded px-1 py-0.5 max-w-[165px]">
                    ${(aislesConfig[r.store] || []).map((a, idx) => `<option value="${escH(a)}" ${a === r.aisle ? "selected" : ""}>${idx + 1}. ${escH(a)}</option>`).join("")}
                  </select>
                </div>
              </div>
              <div class="flex items-center gap-1">
                <button onclick="toggleRecurringAuto(${grp.id}, '${r.id}')" class="px-2 py-1 rounded-lg text-[10px] font-bold ${r.auto ? "bg-emerald-100 text-emerald-800" : "bg-stone-200 text-stone-600"}">${r.auto ? "Auto" : "Manuel"}</button>
                <button onclick="injectSingleRecurring(${grp.id}, '${r.id}')" class="px-2 py-1 rounded-lg text-[10px] font-bold bg-orange-500 text-white">+1</button>
                <button onclick="deleteRecurring(${grp.id}, '${r.id}')" class="text-stone-400 hover:text-red-500 px-1 text-xs">✕</button>
              </div>
            </div>`).join("")}
        </div>
      </div>`).join("") : '<p class="text-xs text-stone-400 italic">Aucune liste récurrente pour le moment.</p>';
  }

  const hList = document.getElementById("history-list");
  if (hList) {
    hList.innerHTML = shoppingHistory.length ? shoppingHistory.map(h => `
      <div class="flex items-center justify-between gap-2 p-3 rounded-xl border border-stone-200 bg-stone-50">
        <div class="text-xs font-bold truncate">${escH(h.label)}</div>
        <div class="flex gap-1.5 shrink-0">
          <button onclick="restoreHistoryList(${h.id})" class="px-2.5 py-1 bg-stone-800 text-white rounded-lg text-xs font-bold">Charger</button>
          <button onclick="deleteHistoryList(${h.id})" class="px-2 py-1 bg-red-50 text-red-600 border border-red-200 rounded-lg text-xs font-bold"><i class="fas fa-trash-alt"></i></button>
        </div>
      </div>`).join("") : '<p class="text-xs text-stone-400 italic">Aucune liste mémorisée.</p>';
  }
  renderBudgetHistory();
}

// ==================== ENSEIGNES, RAYONS & AFFECTATIONS ====================
function addStore() {
  const inp = document.getElementById("new-store-name");
  const name = (inp?.value || "").trim();
  if (!name || stores.some(s => s.toLowerCase() === name.toLowerCase())) return;
  stores.push(name);
  aislesConfig[name] = [...DEFAULT_AISLES_LIDL];
  inp.value = "";
  saveStores(); saveAislesConfig();
  populateStoreSelects(); renderAislesSettings(); renderShoppingList(); renderRecurringAndHistory();
}

function removeStore(name) {
  if (stores.length <= 1 || !confirm(`Supprimer l'enseigne « ${name} » ?`)) return;
  const fallback = stores.find(s => s !== name);
  shoppingList.forEach(it => { if (it.store === name) it.store = fallback; });
  stores = stores.filter(s => s !== name);
  delete aislesConfig[name];
  saveShoppingList(); saveStores(); saveAislesConfig();
  populateStoreSelects(); renderAislesSettings(); renderShoppingList(); renderRecurringAndHistory();
}

function renderAislesSettings() {
  const container = document.getElementById("stores-settings");
  if (!container) return;
  container.innerHTML = stores.map(store => {
    const st = storeStyle(store);
    const aisles = aislesConfig[store] || [];
    return `
      <div class="bg-white p-4 rounded-2xl border border-stone-200 shadow-xs space-y-2.5">
        <div class="flex items-center justify-between">
          <h3 class="text-sm font-extrabold flex items-center"><span class="w-3 h-3 rounded-full ${st.dot} mr-2"></span>${escH(store)}</h3>
          <button onclick="removeStore('${escA(store)}')" class="text-[11px] font-bold text-red-500 hover:underline">Supprimer</button>
        </div>
        <div class="flex gap-1.5">
          <input type="text" id="new-aisle-${escH(store.toLowerCase())}" placeholder="Nouveau rayon..." class="flex-1 px-2.5 py-1.5 border border-stone-200 rounded-lg text-xs">
          <button onclick="addAisle('${escA(store)}')" class="bg-stone-800 text-white px-3 py-1.5 rounded-lg text-xs font-bold">+</button>
        </div>
        <div class="space-y-1">
          ${aisles.map((a, idx) => `
            <div class="flex items-center justify-between bg-stone-50 px-2.5 py-1 rounded-lg border border-stone-200 text-xs">
              <span class="font-bold truncate">${idx + 1}. ${escH(a)}</span>
              <div class="flex gap-1 shrink-0">
                <button onclick="moveAisle('${escA(store)}', ${idx}, -1)" class="px-1 bg-white border border-stone-200 rounded">↑</button>
                <button onclick="moveAisle('${escA(store)}', ${idx}, 1)" class="px-1 bg-white border border-stone-200 rounded">↓</button>
                <button onclick="deleteAisle('${escA(store)}', ${idx})" class="px-1 bg-red-50 text-red-600 rounded">✕</button>
              </div>
            </div>`).join("")}
        </div>
      </div>`;
  }).join("");
}

function addAisle(store) {
  const inp = document.getElementById(`new-aisle-${store.toLowerCase()}`);
  const name = (inp?.value || "").trim();
  if (!name || aislesConfig[store].includes(name)) return;
  aislesConfig[store].push(name);
  inp.value = "";
  saveAislesConfig(); renderAislesSettings(); populateQuickAisles(); populateRecAisles(); renderShoppingList();
}

function deleteAisle(store, idx) {
  if (aislesConfig[store].length <= 1) return;
  aislesConfig[store].splice(idx, 1);
  saveAislesConfig(); renderAislesSettings(); populateQuickAisles(); populateRecAisles(); renderShoppingList();
}

function moveAisle(store, idx, dir) {
  const arr = aislesConfig[store];
  const t = idx + dir;
  if (t < 0 || t >= arr.length) return;
  [arr[idx], arr[t]] = [arr[t], arr[idx]];
  saveAislesConfig(); renderAislesSettings(); populateQuickAisles(); populateRecAisles(); renderShoppingList();
}

function togglePrefsPanel() {
  const p = document.getElementById("prefs-panel");
  if (!p) return;
  const open = p.classList.contains("hidden");
  p.classList.toggle("hidden");
  document.getElementById("prefs-toggle-btn").textContent = open ? "Fermer" : "Ouvrir";
  if (open) renderPrefsPanel();
}

function openPrefsFromCourses() {
  switchTab("settings");
  setTimeout(() => {
    const p = document.getElementById("prefs-panel");
    if (p && p.classList.contains("hidden")) togglePrefsPanel();
  }, 50);
}

function setPrefsSearch(val) {
  prefsSearch = String(val || "");
  renderPrefsRowsOnly();
}

function setPrefsStoreFilter(storeVal) {
  prefsStoreFilter = storeVal;
  renderPrefsPanel();
}

function buildPrefsRowsHtml() {
  let keys = Object.keys(productPrefs);
  if (prefsStoreFilter !== "all") {
    keys = keys.filter(k => productPrefs[k]?.store === prefsStoreFilter);
  }
  if (prefsSearch.trim()) {
    keys = keys.filter(k => matchesSearchQuery(prefsSearch, k, productPrefs[k]?.store, productPrefs[k]?.aisle));
  }
  if (!keys.length) {
    return '<div class="text-xs text-stone-400 italic py-3 text-center">Aucune affectation pour ce filtre.</div>';
  }
  return keys.sort((a, b) => a.localeCompare(b, "fr")).map(k => {
    const pref = productPrefs[k] || {};
    const cnt = parseInt(pref.count, 10) || 1;
    return `
      <div class="flex flex-wrap items-center gap-1.5 bg-stone-50 border border-stone-200 rounded-xl px-2 py-1.5">
        <div class="flex-1 min-w-[110px] flex items-center gap-1 min-w-0">
          <span class="text-[11px] font-bold truncate" title="${escH(k)}">${escH(k)}</span>
          ${cnt > 1 ? `<span class="text-[9px] font-black px-1.5 py-0.2 rounded-full bg-orange-100 text-orange-800 shrink-0" title="Nombre d'utilisations">×${cnt}</span>` : ""}
        </div>
        <select onchange="updatePrefEntry('${escA(k)}','store',this.value)" class="px-1.5 py-1 border border-stone-200 rounded-lg text-[11px] font-bold bg-white max-w-[105px]">
          ${stores.map(s => `<option value="${escH(s)}" ${s === pref.store ? "selected" : ""}>${escH(s)}</option>`).join("")}
        </select>
        <select onchange="updatePrefEntry('${escA(k)}','aisle',this.value)" class="px-1.5 py-1 border border-stone-200 rounded-lg text-[11px] bg-white max-w-[140px]">
          ${(aislesConfig[pref.store] || []).map((a, idx) => `<option value="${escH(a)}" ${a === pref.aisle ? "selected" : ""}>${idx + 1}. ${escH(a)}</option>`).join("")}
        </select>
        <button onclick="deletePrefEntry('${escA(k)}')" class="px-1.5 py-1 bg-red-50 text-red-600 border border-red-200 rounded-lg text-[11px] font-bold">✕</button>
      </div>`;
  }).join("");
}

function renderPrefsRowsOnly() {
  const rowsEl = document.getElementById("prefs-panel-rows");
  if (rowsEl) rowsEl.innerHTML = buildPrefsRowsHtml();
}

function renderPrefsPanel() {
  const p = document.getElementById("prefs-panel");
  if (!p) return;
  const totalKeys = Object.keys(productPrefs).length;
  const storePills = [`<button type="button" onclick="setPrefsStoreFilter('all')" class="px-2 py-0.5 rounded-lg text-[10px] font-bold border ${prefsStoreFilter === "all" ? "bg-stone-800 text-white border-stone-800" : "bg-white text-stone-600 border-stone-200"}">Tous (${totalKeys})</button>`]
    .concat(stores.map(s => {
      const n = Object.values(productPrefs).filter(pr => pr?.store === s).length;
      return `<button type="button" onclick="setPrefsStoreFilter('${escA(s)}')" class="px-2 py-0.5 rounded-lg text-[10px] font-bold border ${prefsStoreFilter === s ? "bg-stone-800 text-white border-stone-800" : "bg-white text-stone-600 border-stone-200"}">${escH(s)} (${n})</button>`;
    })).join("");

  p.innerHTML = `
    <div class="space-y-2 pb-2 border-b border-stone-100 sticky top-0 bg-white z-10 pt-0.5">
      <div class="flex flex-wrap gap-1.5">
        <button type="button" onclick="learnPrefsFromShoppingData(true, false)" class="px-2.5 py-1.5 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-800 text-[11px] font-bold hover:bg-indigo-100">🧠 Apprendre (liste &amp; histo.)</button>
        <button type="button" onclick="reapplyPrefsToCurrentList()" class="px-2.5 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold hover:bg-emerald-100">⚡ Réappliquer à la liste</button>
        ${totalKeys ? `<button type="button" onclick="resetAllProductPrefs()" class="px-2.5 py-1.5 rounded-xl bg-red-50 border border-red-200 text-red-600 text-[11px] font-bold hover:bg-red-100">🗑 Vider</button>` : ""}
      </div>
      <div class="flex flex-wrap items-center gap-1.5">
        <input type="text" value="${escH(prefsSearch)}" oninput="setPrefsSearch(this.value)" placeholder="🔍 Filtrer un produit..." class="flex-1 min-w-[130px] px-2.5 py-1 border border-stone-200 rounded-lg text-xs outline-none focus:border-orange-500">
        <div class="flex flex-wrap gap-1">${storePills}</div>
      </div>
    </div>
    <div id="prefs-panel-rows" class="space-y-1.5">${buildPrefsRowsHtml()}</div>`;
}

function updatePrefEntry(key, field, value) {
  if (!productPrefs[key]) return;
  if (field === "store") {
    productPrefs[key].store = value;
    if (!(aislesConfig[value] || []).includes(productPrefs[key].aisle)) {
      productPrefs[key].aisle = (aislesConfig[value] || ["Autres"])[0];
    }
  } else {
    productPrefs[key].aisle = value;
  }
  productPrefs[key].manual = true;
  productPrefs[key].updatedAt = new Date().toISOString();
  saveProductPrefs();
  renderPrefsPanel();
}

function deletePrefEntry(key) {
  delete productPrefs[key];
  saveProductPrefs();
  renderPrefsPanel();
}

function resetAllProductPrefs() {
  if (!Object.keys(productPrefs).length) return;
  if (!confirm("Effacer toute la mémoire d'affectation magasin / rayon ?")) return;
  productPrefs = {};
  saveProductPrefs();
  renderPrefsPanel();
  notify("🧹 Mémoire d'affectations effacée.");
}


// ==================== HARMONISATION DES NOMS (regroupements pour les courses, repris de V8 & corrigé) ====================
// Les plats gardent leurs noms d'origine : on enregistre des regroupements (alias)
// utilisés uniquement à la génération / fusion des listes de courses et au rapprochement stock.
let _harmGroups = [];
let _harmGarbage = [];

function harmNorm(s) {
  return String(s || "")
    .toLowerCase()
    .trim()
    .replace(/[\u2018\u2019\u02BC`]/g, "'")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .replace(/\(.*?\)/g, "")
    .replace(/[^a-z0-9%]+/g, " ")
    .trim();
}

// Mots vides + unités / quantités / préparations : ignorés dans la comparaison
const HARM_STOP = {
  de: 1, du: 1, des: 1, la: 1, le: 1, les: 1, d: 1, a: 1, en: 1, et: 1, aux: 1, au: 1, l: 1, ou: 1, avec: 1, sans: 1, plus: 1, pour: 1, par: 1, soit: 1, selon: 1, saison: 1, type: 1, env: 1, environ: 1, mg: 1,
  tasse: 1, tasses: 1, cup: 1, cups: 1, cafe: 1, soupe: 1, cuillere: 1, cuilleres: 1, cs: 1, cc: 1, cl: 1, ml: 1, kg: 1, g: 1,
  pincee: 1, pincees: 1, gousse: 1, gousses: 1, tranche: 1, tranches: 1, botte: 1, bottes: 1, boite: 1, boites: 1, conserve: 1, conserves: 1,
  sachet: 1, sachets: 1, pot: 1, pots: 1, filet: 1, filets: 1, brin: 1, brins: 1, feuille: 1, feuilles: 1, bouquet: 1, bouquets: 1,
  barquette: 1, barquettes: 1, sac: 1, sacs: 1, portion: 1, portions: 1, trait: 1, verre: 1, verres: 1, cube: 1, cubes: 1,
  bombee: 1, bombees: 1, fraichement: 1, moulu: 1, moulue: 1, moulus: 1, moulues: 1, hach: 1, hache: 1, hachee: 1, haches: 1,
  rape: 1, rapee: 1, rapes: 1, rapees: 1, pele: 1, pelee: 1, peles: 1, pelees: 1, finement: 1, emince: 1, emincee: 1, eminces: 1, emincees: 1,
  fondu: 1, fondue: 1, fondues: 1, coupe: 1, coupee: 1, coupes: 1, coupees: 1, epluche: 1, epluchee: 1, epluches: 1, epluchees: 1, egoutte: 1, egouttees: 1, cisele: 1, ciselee: 1, grille: 1, grillee: 1, grillees: 1
};

function harmIsStop(t) {
  return !!(HARM_STOP[t] || HARM_STOP[t.replace(/s$/, "")] || HARM_STOP[t.replace(/s$/, "").replace(/e$/, "")]);
}

function harmTokens(s) {
  return harmNorm(s).split(" ").filter(t => t.length > 1 && !/[0-9]/.test(t) && !harmIsStop(t));
}

function harmStem(t) {
  return t.replace(/e?s$/, "").replace(/e$/, "");
}

// Produits DIFFÉRENTS à ne jamais regrouper : oignons vs oignons rouges, tomates vs tomates cerises,
// steak haché vrac vs individuel, crème épaisse vs légère, riz basmati vs arborio, pâte brisée vs feuilletée, etc.
const HARM_QUALS = {
  rouge: 1, rouges: 1, vert: 1, verte: 1, verts: 1, vertes: 1, jaune: 1, jaunes: 1, noir: 1, noire: 1, noirs: 1, noires: 1,
  blanc: 1, blanche: 1, blanches: 1, bleu: 1, bleus: 1, fume: 1, fumes: 1, frais: 1, fraiche: 1, fraiches: 1,
  cerise: 1, cerises: 1, individuel: 1, individuels: 1, vrac: 1, entier: 1, entiere: 1, entieres: 1, demi: 1,
  nouvelles: 1, nouvelle: 1, primeur: 1, bio: 1, mini: 1, epais: 1, epaisse: 1, epaisses: 1,
  leger: 1, legere: 1, legers: 1, legeres: 1, complet: 1, complete: 1, geant: 1, epluche: 1, coupe: 1, cuit: 1, cuits: 1,
  sale: 1, sucre: 1, sucrees: 1, coco: 1, soja: 1, amande: 1, amandes: 1, avoine: 1, tournesol: 1, colza: 1,
  terre: 1, douce: 1, douces: 1, fumee: 1, seche: 1, seches: 1, sechee: 1, sechees: 1, moelleux: 1, poudre: 1,
  semoule: 1, glace: 1, vanille: 1, vanilles: 1, grain: 1, grains: 1, raclette: 1, chevre: 1, printemps: 1,
  cebette: 1, cebettes: 1, saucier: 1, sauciers: 1, muscade: 1, epices: 1, epice: 1, hamburger: 1, campagne: 1, porc: 1, bouillon: 1,
  corail: 1, ancienne: 1, dijon: 1, forte: 1, basmati: 1, arborio: 1, risotto: 1, sauvage: 1, brisee: 1, feuilletee: 1, sablee: 1,
  liquide: 1, concentre: 1, concentree: 1, coulis: 1, puree: 1
};

function harmQualConflict(ta, tb) {
  const isQ = t => !!(HARM_QUALS[t] || HARM_QUALS[t.replace(/s$/, "")]);
  const qa = ta.filter(isQ), qb = tb.filter(isQ);
  if (!qa.length && !qb.length) return false;
  const sg = t => t.replace(/s$/, "");
  const sa = new Set(qa.map(sg)), sb = new Set(qb.map(sg));
  for (const q of qa) { if (!sb.has(sg(q))) return true; }
  for (const q of qb) { if (!sa.has(sg(q))) return true; }
  return false;
}

// Renvoie "exact" (mêmes mots-clés exacts), "broad" (même tête de produit, ex. « Poulet » / « Poulet aux herbes ») ou null
function harmMatchKind(ta, tb) {
  if (!ta.length || !tb.length) return null;
  if (harmQualConflict(ta, tb)) return null;
  const A = new Set(ta.map(harmStem)), B = new Set(tb.map(harmStem));
  let inter = 0;
  A.forEach(t => { if (B.has(t)) inter++; });
  if (!inter) return null;
  const min = Math.min(A.size, B.size), max = Math.max(A.size, B.size);
  if (inter === min && inter === max) return "exact";
  const head = B.has(harmStem(ta[0])) && A.has(harmStem(tb[0]));
  if (head && inter / min >= 0.6 && max <= 4) return "broad";
  return null;
}

// Détection plus fine que V8 : repère les vraies lignes parasites collées depuis Recipe Keeper
// sans signaler à tort les ingrédients normaux de 9–12 mots.
function harmLooksGarbage(n) {
  const s = String(n || "").trim();
  if (!s) return false;
  const low = s.toLowerCase();
  if (s.length > 95 || s.split(/\s+/).length > 14) return true;
  if (/^(?:temps de|pr[ée]paration\s*:|cuisson\s*:|source\s*:|plats\s*:|taille de portion|nutrition\b|les calories|graisse totale|glucides totaux|prot[ée]ine\s*:|partag[ée] par mon recipe keeper)|nobr|^\.|https?:\/\//i.test(low)) return true;
  if (/^[0-9\s.,\/\-–]+$/.test(s)) return true;
  return false;
}

function closeHarmonizeModal() {
  document.getElementById("harmonize-modal")?.classList.add("hidden");
}

function toggleHarmonizePasteBox() {
  document.getElementById("harmonize-paste-box")?.classList.toggle("hidden");
}

function toggleHarmonizeAll(on) {
  _harmGroups.forEach((_, idx) => {
    const el = document.getElementById(`harm-ck-${idx}`);
    if (el) el.checked = !!on;
  });
}

function openHarmonizeModal() {
  const counts = {};
  const add = n => {
    if (n && typeof n === "string") {
      const v = n.trim();
      if (v.length > 1 && !harmLooksGarbage(v)) counts[v] = (counts[v] || 0) + 1;
    }
  };
  meals.forEach(m => (m.ingredients || []).forEach(i => add(i && i.name)));
  stock.forEach(s => add(s && s.name));
  recurringGroups.forEach(g => (g.items || []).forEach(r => add(r && r.name)));
  shoppingList.forEach(it => add(it && it.name));

  const list = Object.keys(counts)
    .map(n => ({ name: n, n: counts[n], t: harmTokens(n) }))
    .filter(item => item.t.length > 0);

  const groups = [];
  list.forEach(item => {
    let best = null;
    let bestKind = null;
    for (const g of groups) {
      const k = harmMatchKind(g.seed.t, item.t);
      if (k === "exact") { best = g; bestKind = "exact"; break; }
      if (k === "broad" && !best) { best = g; bestKind = "broad"; }
    }
    if (best) {
      best.items.push(item);
      if (bestKind === "broad") best.kind = "broad";
    } else {
      groups.push({ seed: item, kind: "exact", items: [item] });
    }
  });

  // Masque les groupes dont toutes les variantes pointent déjà vers le même alias actif
  _harmGroups = groups
    .filter(g => g.items.length > 1)
    .filter(g => {
      const resolvedKeys = new Set(g.items.map(x => resolveAliasKey(x.name).key));
      return resolvedKeys.size > 1;
    })
    .map(g => {
      const sorted = g.items.slice().sort((a, b) => (b.n - a.n) || a.name.localeCompare(b.name, "fr"));
      return {
        canonical: sorted[0].name,
        kind: g.kind,
        variants: sorted.map(x => ({ name: x.name, n: x.n }))
      };
    })
    .sort((a, b) => (a.kind === b.kind ? 0 : (a.kind === "exact" ? -1 : 1)) || (b.variants.length - a.variants.length))
    .slice(0, 80);

  _harmGarbage = [];
  const seenG = {};
  meals.forEach(m => (m.ingredients || []).forEach(i => {
    if (i && typeof i.name === "string" && harmLooksGarbage(i.name)) {
      const key = i.name.trim().toLowerCase();
      if (!seenG[key]) {
        seenG[key] = 1;
        _harmGarbage.push({ name: i.name.trim(), mealName: m.name });
      }
    }
  }));

  renderHarmonizeModal();
  renderAliasStatus();
  document.getElementById("harmonize-modal")?.classList.remove("hidden");
}

function renderHarmonizeModal() {
  const el = document.getElementById("harmonize-list");
  if (!el) return;
  const parts = [];
  if (_harmGroups.length) {
    const nExact = _harmGroups.filter(g => g.kind === "exact").length;
    parts.push(`<div class="text-[10px] font-black uppercase text-purple-700 pt-1">🔗 Noms similaires détectés (${_harmGroups.length} groupe(s) • ${nExact} exact(s) pré-coché(s))</div>`);
    _harmGroups.forEach((g, idx) => {
      const isExact = g.kind === "exact";
      parts.push(`<div class="bg-white border ${isExact ? "border-purple-200" : "border-stone-200"} rounded-xl px-2.5 py-2 space-y-1">
        <label class="flex items-center gap-2 text-[11px] font-bold cursor-pointer">
          <input type="checkbox" id="harm-ck-${idx}" ${isExact ? "checked" : ""} class="accent-purple-600 w-4 h-4 shrink-0">
          <span class="shrink-0">${isExact ? "Regrouper en" : "Optionnel →"}</span>
          <input type="text" id="harm-name-${idx}" value="${escH(g.canonical)}" onclick="event.stopPropagation()" class="flex-1 min-w-[100px] px-2 py-1 border border-stone-200 rounded-lg text-[11px] font-bold outline-none focus:border-purple-400">
        </label>
        <div class="text-[10px] text-stone-500 pl-6">${g.variants.map(v => `${escH(v.name)} (×${v.n})`).join(" · ")}</div>
      </div>`);
    });
  } else {
    parts.push('<div class="text-xs text-stone-500 text-center py-4">Aucun nouveau nom similaire détecté. 👍</div>');
  }
  if (_harmGarbage.length) {
    parts.push(`<div class="text-[10px] font-black uppercase text-amber-700 pt-2">🗑 Lignes parasites détectées dans les recettes (${_harmGarbage.length} — décochées par défaut)</div>`);
    _harmGarbage.forEach((g, i) => {
      parts.push(`<label class="flex items-start gap-2 bg-amber-50/40 border border-amber-200 rounded-xl px-2.5 py-2 text-[11px] cursor-pointer">
        <input type="checkbox" id="harm-del-${i}" class="accent-amber-600 mt-0.5 shrink-0">
        <span class="flex-1 min-w-0">
          <span class="block text-stone-700 break-words">${escH(g.name.slice(0, 120))}${g.name.length > 120 ? "…" : ""}</span>
          <span class="text-[9px] font-bold text-amber-700">Dans : ${escH(g.mealName)}</span>
        </span>
      </label>`);
    });
  }
  el.innerHTML = parts.join("");
}

// Enregistre un regroupement « pour les courses »
function addAliasGroup(canonical, variants) {
  const cleanCanon = String(canonical || "").trim();
  const canonKey = normalizeIngredientKey(cleanCanon);
  if (!canonKey) return;
  let entry = aliasGroups.find(g => g.canonKey === canonKey);
  if (!entry) {
    entry = { nom: cleanCanon, canonKey, variantes: [], keys: [] };
    aliasGroups.push(entry);
  }
  entry.nom = cleanCanon;
  [cleanCanon].concat(variants || []).forEach(v => {
    const cleanV = String(v || "").trim();
    const k = normalizeIngredientKey(cleanV);
    if (!k || k === canonKey) return;
    if (!entry.variantes.some(x => x.toLowerCase() === cleanV.toLowerCase())) entry.variantes.push(cleanV);
    if (!entry.keys.includes(k)) entry.keys.push(k);
  });
  // Évite qu'une même clé soit dans 2 groupes différents
  aliasGroups.forEach(g => {
    if (g === entry) return;
    g.variantes = (g.variantes || []).filter(v => !entry.keys.includes(normalizeIngredientKey(v)) && normalizeIngredientKey(v) !== entry.canonKey);
    g.keys = (g.keys || []).filter(k => !entry.keys.includes(k) && k !== entry.canonKey);
  });
  aliasGroups = aliasGroups.filter(g => Array.isArray(g.keys) && g.keys.length > 0);
}

// Renomme vraiment partout (uniquement si l'utilisateur coche l'option)
function renameEverywhere(variant, canonical) {
  const vLow = String(variant || "").toLowerCase().trim();
  const ck = normalizeIngredientKey(canonical);
  const vk = normalizeIngredientKey(variant);
  meals.forEach(m => (m.ingredients || []).forEach(ing => {
    if (ing && typeof ing.name === "string" && ing.name.trim().toLowerCase() === vLow) ing.name = canonical;
  }));
  stock.forEach(s => {
    if (s && typeof s.name === "string" && s.name.trim().toLowerCase() === vLow) {
      s.name = canonical;
      s.normKey = ck;
    }
  });
  recurringGroups.forEach(g => (g.items || []).forEach(r => {
    if (r && typeof r.name === "string" && r.name.trim().toLowerCase() === vLow) {
      r.name = canonical;
      if (r.normKey !== undefined) r.normKey = ck;
    }
  }));
  shoppingList.forEach(it => {
    if (it && typeof it.name === "string" && it.name.trim().toLowerCase() === vLow) {
      it.name = canonical;
      it.normKey = ck;
    }
  });
  if (vk && ck && vk !== ck) {
    if (productPrefs[vk] && !productPrefs[ck]) { productPrefs[ck] = productPrefs[vk]; delete productPrefs[vk]; }
    if (itemPrices[vk] !== undefined && itemPrices[ck] === undefined) { itemPrices[ck] = itemPrices[vk]; }
  }
}

// Fusionne les doublons de la liste active en préservant unités, coches, stockAdded, variantes et sources
function dedupeShoppingListByNorm() {
  const map = {};
  const out = [];
  shoppingList.forEach(rawIt => {
    const it = { ...rawIt, sources: Array.isArray(rawIt.sources) ? [...rawIt.sources] : [] };
    const conv = normalizeShoppingUnit(it.unit);
    const q = (parseFloat(it.qty) || 0) * conv.mult;
    const u = conv.unit;
    // stockDeductedQty et stockAddedQty sont déjà stockés en unités de base (g/ml/pièce...)
    const sdq = parseFloat(it.stockDeductedQty) || 0;
    const saq = parseFloat(it.stockAddedQty) || 0;

    const resolved = resolveAliasKey(it.normKey || it.name);
    it.normKey = resolved.key;
    if (resolved.nom) it.name = resolved.nom.charAt(0).toUpperCase() + resolved.nom.slice(1);
    it.qty = q;
    it.unit = u;
    if (sdq > 0) it.stockDeductedQty = sdq;
    if (saq > 0) it.stockAddedQty = saq;

    const k = `${it.normKey}__${u}`;
    if (map[k]) {
      const target = map[k];
      target.qty = Math.round((target.qty + q) * 10) / 10;
      if (sdq > 0) {
        target.stockDeducted = true;
        target.stockDeductedQty = Math.round(((target.stockDeductedQty || 0) + sdq) * 10) / 10;
      }
      if (it.stockAdded || target.stockAdded) {
        target.stockAdded = Boolean(target.stockAdded || it.stockAdded);
        target.stockAddedQty = Math.round(((target.stockAddedQty || 0) + saq) * 10) / 10;
        if (!target.stockAddedUnit && it.stockAddedUnit) target.stockAddedUnit = it.stockAddedUnit;
      }
      target.checked = Boolean(target.checked && it.checked);
      if (it.variant && !target.variant) target.variant = it.variant;
      if (it.dayTag && !target.dayTag) target.dayTag = it.dayTag;
      if (target.manualEdited || it.manualEdited) target.manualEdited = true;
      (it.sources || []).forEach(s => { if (!target.sources.includes(s)) target.sources.push(s); });
    } else {
      map[k] = it;
      out.push(it);
    }
  });
  shoppingList = finalizeQuantities(out);
}

function applyHarmonize() {
  let nAlias = 0, nRename = 0, nDel = 0;
  const renameMeals = !!document.getElementById("harm-rename-meals")?.checked;
  _harmGroups.forEach((g, idx) => {
    if (!document.getElementById(`harm-ck-${idx}`)?.checked) return;
    const inp = document.getElementById(`harm-name-${idx}`);
    const canonical = (((inp && inp.value) || g.canonical) + "").trim() || g.canonical;
    const variants = g.variants.map(v => v.name).filter(n => n.toLowerCase().trim() !== canonical.toLowerCase().trim());
    if (!variants.length) return;
    addAliasGroup(canonical, variants);
    nAlias++;
    if (renameMeals) variants.forEach(v => { renameEverywhere(v, canonical); nRename++; });
  });
  _harmGarbage.forEach((g, i) => {
    if (!document.getElementById(`harm-del-${i}`)?.checked) return;
    const low = g.name.toLowerCase().trim();
    meals.forEach(m => {
      m.ingredients = (m.ingredients || []).filter(ing => !(ing && typeof ing.name === "string" && ing.name.trim().toLowerCase() === low));
    });
    nDel++;
  });
  if (nAlias || nRename || nDel) {
    if (nAlias) {
      saveAliasGroups();
      dedupeShoppingListByNorm();
      saveShoppingList();
    }
    if (renameMeals || nDel) {
      saveMeals();
      saveRecurring();
      saveStock();
      saveProductPrefs();
      if (renameMeals) saveItemPrices();
    }
    renderAll();
    renderAliasStatus();
    notify(`🧬 ${nAlias} regroupement(s) de courses enregistré(s)` + (nRename ? `, ${nRename} renommage(s) dans les plats` : "") + (nDel ? `, ${nDel} ligne(s) nettoyée(s)` : "") + ".");
  } else {
    notify("Aucune sélection : aucune modification effectuée.");
  }
  _harmGroups = [];
  _harmGarbage = [];
  closeHarmonizeModal();
}

function applyHarmonizeJson() {
  const ta = document.getElementById("harmonize-json");
  if (!ta) return;
  let j;
  try { j = JSON.parse((ta.value || "").replace(/```json/gi, "").replace(/```/g, "").trim()); }
  catch (e) { notify("JSON invalide : " + (e && e.message ? e.message : e)); return; }
  let raw = [];
  if (Array.isArray(j)) raw = j;
  else if (Array.isArray(j.groupes)) raw = j.groupes;
  else if (j && typeof j === "object") raw = Object.keys(j).map(k => ({ nom: k, variantes: Array.isArray(j[k]) ? j[k] : [j[k]] }));
  const groups = raw
    .map(g => ({ nom: g.nom || g.name || g.canonical, variantes: Array.isArray(g.variantes) ? g.variantes : (Array.isArray(g.variants) ? g.variants : []) }))
    .filter(g => g.nom && g.variantes.length);
  if (!groups.length) { notify('JSON non reconnu : format attendu [{"nom":"...","variantes":["..."]}]'); return; }
  const renameMeals = !!document.getElementById("harm-json-rename-meals")?.checked;
  let nAlias = 0, nRename = 0;
  groups.forEach(g => {
    const variants = g.variantes.map(String).filter(v => v.toLowerCase().trim() !== String(g.nom).toLowerCase().trim());
    if (!variants.length) return;
    addAliasGroup(String(g.nom), variants);
    nAlias++;
    if (renameMeals) variants.forEach(v => { renameEverywhere(v, String(g.nom)); nRename++; });
  });
  if (nAlias) {
    saveAliasGroups();
    dedupeShoppingListByNorm();
    saveShoppingList();
  }
  if (renameMeals) {
    saveMeals();
    saveRecurring();
    saveStock();
    saveProductPrefs();
    saveItemPrices();
  }
  renderAll();
  renderAliasStatus();
  ta.value = "";
  toggleHarmonizePasteBox();
  notify(`🧬 JSON appliqué : ${nAlias} regroupement(s) de courses` + (nRename ? `, ${nRename} renommage(s) dans les plats` : "") + ".");
}

function removeAliasGroup(idx) {
  if (!Array.isArray(aliasGroups) || !aliasGroups[idx]) return;
  const g = aliasGroups[idx];
  aliasGroups.splice(idx, 1);
  saveAliasGroups();
  renderAliasStatus();
  notify(`Regroupement « ${g.nom} » supprimé (les recettes sont intactes).`);
}

function renderAliasStatus() {
  const el = document.getElementById("alias-status");
  if (!el) return;
  const n = Array.isArray(aliasGroups) ? aliasGroups.length : 0;
  const tot = n ? aliasGroups.reduce((s, g) => s + (Array.isArray(g.variantes) ? g.variantes.length : 0), 0) : 0;
  if (!n) {
    el.innerHTML = '<span class="text-[11px] text-stone-400">Aucun regroupement enregistré pour l\'instant.</span>';
    return;
  }
  el.innerHTML = `
    <div class="space-y-1.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="text-[11px] font-bold text-purple-700">${n} regroupement(s) actif(s) (${tot} variante(s)) — fusionnés dans les courses.</span>
        <button type="button" onclick="clearAliasGroups()" class="text-[11px] font-bold text-red-500 hover:underline">Tout effacer</button>
      </div>
      <details class="bg-purple-50/50 border border-purple-200 rounded-xl p-2 text-[11px]">
        <summary class="font-bold text-purple-800 cursor-pointer select-none">Voir / supprimer un regroupement</summary>
        <div class="mt-2 space-y-1 max-h-48 overflow-y-auto">
          ${aliasGroups.map((g, idx) => `
            <div class="flex items-center justify-between gap-2 bg-white border border-purple-100 rounded-lg px-2 py-1">
              <div class="min-w-0 flex-1">
                <strong class="text-stone-800">${escH(g.nom)}</strong>
                <span class="text-[10px] text-stone-500"> ← ${escH((g.variantes || []).join(", "))}</span>
              </div>
              <button type="button" onclick="removeAliasGroup(${idx})" class="text-stone-400 hover:text-red-500 px-1 font-bold shrink-0" title="Supprimer ce regroupement">✕</button>
            </div>`).join("")}
        </div>
      </details>
    </div>`;
}

function clearAliasGroups() {
  if (!aliasGroups.length) return;
  if (!confirm("Effacer tous les regroupements de noms ? Les noms dans vos plats ne sont pas affectés ; les lignes déjà fusionnées de la liste actuelle resteront fusionnées jusqu'à la prochaine génération.")) return;
  aliasGroups = [];
  saveAliasGroups();
  renderShoppingList();
  renderAliasStatus();
  notify("Regroupements effacés.");
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => { if (typeof renderAliasStatus === "function") renderAliasStatus(); });
}
