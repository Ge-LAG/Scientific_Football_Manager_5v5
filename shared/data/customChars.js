// Scientifiques personnalisés créés par le joueur (en plus des 16 consultants d'origine, inchangés).
// Isomorphe : validation serveur (API + WebSocket) et construction d'objet Joueur côté client et simulation.
import { ALL_POWER_UPS, POWER_UP_BY_ID, LOADOUT_SIZE } from "./content.js";
import { sanitizeAppearance, defaultAppearance } from "./appearance.js";
import { STAT_KEYS, STAT_BUDGET, fitToBudget, cleanStats } from "./stats.js";
import { composeBio } from "./profileText.js";

export const MAX_CUSTOM_CHARS = 8;
export const CUSTOM_ID_RE = /^custom_[a-z0-9]{2,18}$/;
export const isCustomId = id => typeof id === "string" && CUSTOM_ID_RE.test(id);

export const CUSTOM_DOMAINS = [
  { id: "Astrophysique", en: "Astrophysics", color: "#6366F1" },
  { id: "Neurosciences", en: "Neuroscience", color: "#EC4899" },
  { id: "Physique Quantique", en: "Quantum Physics", color: "#00F0FF" },
  { id: "Robotique", en: "Robotics", color: "#F59E0B" },
  { id: "IA & Data", en: "AI & Data", color: "#10B981" },
  { id: "Génétique", en: "Genetics", color: "#B8FF00" },
  { id: "Informatique", en: "Computer Science", color: "#00F0FF" },
  { id: "Chimie", en: "Chemistry", color: "#FF00E5" },
  { id: "Cybersécurité", en: "Cybersecurity", color: "#39FF14" },
  { id: "Écologie", en: "Ecology", color: "#22C55E" },
  { id: "Nanosciences", en: "Nanoscience", color: "#A855F7" },
  { id: "Biotechnologie", en: "Biotechnology", color: "#14B8A6" },
];

export const CUSTOM_POSTES = [
  { fr: "Attaquant", en: "Forward" },
  { fr: "Ailier", en: "Winger" },
  { fr: "Milieu offensif", en: "Attacking Midfielder" },
  { fr: "Milieu polyvalent", en: "Box-to-Box Midfielder" },
  { fr: "Défenseur", en: "Defender" },
  { fr: "Gardien", en: "Goalkeeper" },
];

export const DEFAULT_CUSTOM_STATS = Object.freeze(
  Object.fromEntries(STAT_KEYS.map((k, i) => [k, fitToBudget([72, 62, 76, 70, 64, 76, 70, 68, 54], STAT_BUDGET)[i]]))
);

const cleanStr = (v, max) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f<>]/g, "").trim().slice(0, max) : "");
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function makeCustomId() {
  return "custom_" + Math.random().toString(36).slice(2, 10);
}

export function createBlankCustomChar(index = 1) {
  const idx = Math.max(1, Math.floor(Number(index) || 1));
  const dom = CUSTOM_DOMAINS[(idx - 1) % CUSTOM_DOMAINS.length];
  const id = makeCustomId();
  return {
    id,
    nom: `Dr. Nova ${idx}`,
    domaine: dom.id,
    poste: "Attaquant",
    slogan: "La science au bout des crampons !",
    bio: "",
    numero: clamp(20 + idx, 1, 99),
    taille: 1.80,
    color: dom.color,
    look: defaultAppearance("roland"),
    stats: { ...DEFAULT_CUSTOM_STATS },
    powerUps: [ALL_POWER_UPS[0].id, ALL_POWER_UPS[1].id],
  };
}

export function sanitizeCustomChar(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const id = isCustomId(raw.id) ? raw.id : makeCustomId();
  const nom = cleanStr(raw.nom, 20);
  if (nom.length < 2) return null;
  const domObj = CUSTOM_DOMAINS.find(d => d.id === raw.domaine);
  const domaine = domObj ? domObj.id : cleanStr(raw.domaine, 28) || CUSTOM_DOMAINS[0].id;
  const poste = CUSTOM_POSTES.some(p => p.fr === raw.poste) ? raw.poste : cleanStr(raw.poste, 24) || "Milieu polyvalent";
  const slogan = cleanStr(raw.slogan, 80) || "Hypothèse vérifiée sur le terrain !";
  const bio = cleanStr(raw.bio, 240);
  const numero = Number.isInteger(Number(raw.numero)) ? clamp(Number(raw.numero), 1, 99) : 99;
  const taille = Math.round(clamp(Number(raw.taille) || 1.8, 1.6, 2.05) * 100) / 100;
  const color = typeof raw.color === "string" && /^#[0-9a-f]{6}$/i.test(raw.color) ? raw.color.toUpperCase() : (domObj?.color || "#00F0FF");
  const look = sanitizeAppearance(raw.look, "roland");
  const stats = cleanStats(raw.stats) || { ...DEFAULT_CUSTOM_STATS };
  const pus = [];
  if (Array.isArray(raw.powerUps)) {
    for (const pid of raw.powerUps.slice(0, 6)) {
      if (typeof pid === "string" && POWER_UP_BY_ID[pid] && !pus.includes(pid) && pus.length < LOADOUT_SIZE) pus.push(pid);
    }
  }
  for (const u of ALL_POWER_UPS) {
    if (pus.length >= LOADOUT_SIZE) break;
    if (!pus.includes(u.id)) pus.push(u.id);
  }
  return { id, nom, domaine, poste, slogan, bio, numero, taille, color, look, stats, powerUps: pus };
}

export function sanitizeCustomChars(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const item of list.slice(0, MAX_CUSTOM_CHARS * 2)) {
    if (out.length >= MAX_CUSTOM_CHARS) break;
    const c = sanitizeCustomChar(item);
    if (c && !seen.has(c.id)) {
      seen.add(c.id);
      out.push(c);
    }
  }
  return out;
}

// Construit un objet « Joueur » complet compatible avec PLAYERS, ArenaSim, MatchEngine et createAvatar.
export function buildCustomPlayer(def, lang = "fr") {
  const c = sanitizeCustomChar(def);
  if (!c) return null;
  const puObjs = c.powerUps.map(id => POWER_UP_BY_ID[id]).filter(Boolean);
  const base = {
    id: c.id,
    nom: c.nom,
    domaine: c.domaine,
    poste: c.poste,
    slogan: c.slogan,
    profil: "Scientifique personnalisé",
    traits: "Création du labo",
    bio: c.bio || "",
    baseAttributs: Object.freeze({ ...c.stats }),
    attributs: Object.freeze({ ...c.stats }),
    numero: c.numero,
    taille: c.taille,
    look: c.look,
    color: c.color,
    powerUp: puObjs[0] || ALL_POWER_UPS[0],
    powerUps: Object.freeze(puObjs),
    isCustom: true,
    customDef: c,
  };
  if (!base.bio) base.bio = composeBio({ ...base, baseAttributs: null }, base.attributs, lang) || `${c.nom} (${c.domaine}) — ${c.slogan}`;
  return Object.freeze(base);
}
