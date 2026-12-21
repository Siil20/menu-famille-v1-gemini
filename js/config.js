// Configuration par défaut du projet Firebase (modifiable dans Réglages → ⚙️ Modifier)
const DEFAULT_FIREBASE_CONFIG = {
  apiKey: "AIzaSyBdw4fX9AIUCc4KNJ-rj8w9Vf1B00TWQ5U",
  authDomain: "menu-famille-gemini.firebaseapp.com",
  projectId: "menu-famille-gemini",
  storageBucket: "menu-famille-gemini.firebasestorage.app",
  messagingSenderId: "976183469689",
  appId: "1:976183469689:web:af7dd83bc0efc41094d6a8"
};

const DEFAULT_FAMILY_ID = "famille-brault";

const DEFAULT_AISLES_LIDL = [
  "Fruits & Légumes",
  "Boulangerie",
  "Frais / Charcuterie / Fromage",
  "Viandes & Poissons",
  "Épicerie salée / Pâtes / Riz",
  "Conserves & Sauces",
  "Épicerie sucrée / Petit-déj",
  "Surgelés",
  "Boissons",
  "Hygiène & Entretien"
];

const DEFAULT_AISLES_CARREFOUR = [
  "Fruits & Légumes",
  "Poissonnerie & Boucherie",
  "Charcuterie & Traiteur",
  "Crèmerie & Fromages",
  "Boulangerie",
  "Épicerie salée / Pâtes / Riz",
  "Conserves & Condiments",
  "Surgelés",
  "Boissons",
  "Hygiène & Maison"
];

const DEFAULT_STOCK_LOCATIONS = [
  { id: "frigo", label: "Frigo", icon: "🧊" },
  { id: "congel", label: "Congélateur", icon: "❄️" },
  { id: "placard", label: "Placard", icon: "🥫" },
  { id: "autre", label: "Autre", icon: "📦" }
];

const STORE_STYLES = {
  "Lidl": { head: "bg-yellow-400 text-blue-950", badge: "bg-blue-900 text-yellow-300", border: "border-yellow-300", dot: "bg-yellow-400", emoji: "🟡" },
  "Carrefour": { head: "bg-blue-700 text-white", badge: "bg-white text-blue-700", border: "border-blue-200", dot: "bg-blue-600", emoji: "🔵" }
};

const APP_COLORS = {
  TM7: "emerald",
  Cookeo: "red",
  Four: "orange",
  Poêle: "blue",
  Classique: "stone"
};

const MEAL_COURSES = [
  "Plat principal",
  "Plat d'accompagnement",
  "Viande",
  "Dessert",
  "Petit-déjeuner",
  "Collation",
  "Apéritif",
  "Boulangerie",
  "Sauces",
  "Boisson",
  "Autre"
];

const DAYS = ["Samedi", "Dimanche", "Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi"];

// "Sacs congélateur" est volontairement GARDÉ comme vrai plat (non exclu)
const EXCLUDED_MEAL_NAMES = ["xxxxxxx", "restes", "plats préparés"];

const SLOT_EVENTS = [
  { key: "invites", label: "🎉 Invités" },
  { key: "restaurant", label: "🍽 Restaurant" },
  { key: "dehors", label: "🌳 Dehors" },
  { key: "restes", label: "♻️ Restes" }
];

const SEASONAL_HINTS = [
  { m: [0, 1, 10, 11], re: /salade verte|courgette|poivron|concombre|melon|gaspacho|glace/i },
  { m: [5, 6, 7, 8], re: /endive|poireau|chou|raclette|potimarron|courge/i }
];

const STOCK_UNITS = ["pièce(s)", "g", "kg", "L", "cl", "pack(s)", "boîte(s)", "sachet(s)", "flacon(s)"];
const PACK_WORDS = ["pièce(s)", "brique(s)", "sachet(s)", "boîte(s)", "paquet(s)", "pack(s)", "flacon(s)", "pot(s)", "bocal"];
const SUB_WORDS = ["pièce(s)", "tranche(s)", "bouteille(s)", "portion(s)", "part(s)", "barquette(s)", "sachet(s)", "dose(s)", "gobelet(s)"];
const BASE_UNITS = ["g", "kg", "ml", "L", "cl"];

// Prix estimatifs par défaut (€/kg, €/L ou €/pièce selon l'unité)
const DEFAULT_PRICES_RAW = [
  ["Courgettes", 2.4], ["Tomates", 3.2], ["Oignons", 1.9], ["Oignon rouge", 2.5],
  ["Carottes", 1.7], ["Pommes de terre", 1.6], ["Salade verte", 1.3], ["Endives", 3.2],
  ["Épinards", 2.6], ["Poireau", 2.2], ["Champignons", 3.2], ["Poivrons", 3.2],
  ["Concombres", 2.1], ["Bananes", 2.6], ["Pommes", 2.6], ["Oranges", 2.6],
  ["Steaks hachés", 1.6], ["Poulet", 11.5], ["Bœuf", 15.0], ["Rôti de porc", 10.5],
  ["Saucisses", 0.85], ["Jambon blanc", 0.95], ["Jambon de poulet", 1.15],
  ["Lardons", 8.5], ["Pavés de saumon", 6.5], ["Poisson pané", 0.85],
  ["Mozzarella", 1.4], ["Cheddar", 2.6], ["Camembert", 1.9], ["Bûche de chèvre", 3.7],
  ["Fromage à raclette", 12.5], ["Gruyère râpé", 10.5], ["Beurre", 9.5],
  ["Œufs frais", 0.38], ["Crème fraîche", 5.8], ["Lait", 1.15],
  ["Pâtes", 2.1], ["Riz", 2.1], ["Lentilles corail", 3.2],
  ["Coulis de tomate", 4.2], ["Tomates concassées", 2.6], ["Huile d'olive", 8.5],
  ["Pain de mie", 0.45], ["Frites surgelées", 2.7], ["Haricots verts", 4.8],
  ["Café en grains", 15.5], ["Déodorant", 3.6], ["Gel douche", 3.1],
  ["Dentifrice", 2.6], ["Lessive", 8.5], ["Papier toilette", 5.2]
];

function storeStyle(s) {
  return STORE_STYLES[s] || {
    head: "bg-teal-500 text-white",
    badge: "bg-white text-teal-700",
    border: "border-teal-200",
    dot: "bg-teal-500",
    emoji: "🟢"
  };
}
