// Données d'une carte de scientifique (W-062 A5) — logique PURE, testable sans React :
// affinité au meilleur poste (pas de note globale : budget de points identique pour tous), code de poste, archétype et
// son icône SVG, emblème du domaine, grille de 6 caractéristiques (le gardien remplace la Force par les Réflexes),
// 2 power-ups emportés, marqueur « répartition personnalisée », reflet cosmétique (foil, purement visuel).
import { sanitizeLoadout, getPowerUp } from "../../shared/data/content.js";
import { roleFit, archetypeOf, strengthsOf } from "../../shared/data/profileText.js";

export const CARD_SIZES = Object.freeze(["S", "M", "L"]);
export const FOILS = Object.freeze(["none", "bronze", "silver", "gold", "holo"]);
export const sizeOf = s => (CARD_SIZES.includes(s) ? s : "M");
export const sanitizeFoil = f => (FOILS.includes(f) ? f : "none");

// archétype (identifiant de profileText.js) → icône SVG de src/ui/icons.jsx (les données gardent leurs emoji)
export const ARCHETYPE_ICON = Object.freeze(Object.assign(Object.create(null), {
  gardien: "glove", gardien_volant: "goal", muraille: "wall", colosse: "dumbbell", sentinelle: "shield", libero: "compass",
  recuperateur: "swords", presseur: "flame", box_to_box: "battery", meneur: "pass", metronome: "timer", dribbleur: "spiral",
  sprinteur: "bolt", buteur: "target", renard: "crosshair", pivot: "anchor", polyvalent: "scale",
}));
export const archetypeIcon = id => ARCHETYPE_ICON[id] || "user";

// emblème du domaine : le premier mot reconnu dans l'intitulé (« Biologie et Chimie » → ADN)
const DOMAIN_ICONS = [["Informatique", "code"], ["Cybersécurité", "lock"], ["Electronique", "chip"], ["Physique", "atom"], ["Biologie", "dna"],
  ["Médecine", "dna"], ["Chimie", "flask"], ["Mathématiques", "sigma"], ["Bancaire", "trend"], ["Subventions", "coin"], ["Aides", "coin"],
  ["Agroalimentaire", "leaf"], ["Business", "briefcase"]];
export function domainIcon(domaine) {
  const d = String(domaine || "");
  let best = null, at = Infinity;
  for (const [w, icon] of DOMAIN_ICONS) { const i = d.indexOf(w); if (i >= 0 && i < at) { best = icon; at = i; } }
  return best || "microscope";
}

// 6 caractéristiques de la face avant : code court localisé (clé i18n card.code.*), valeur arrondie
const OUTFIELD = Object.freeze([["Vitesse", "vit"], ["Finition", "fin"], ["Dribble", "dri"], ["Vision", "vis"], ["Tacle", "tac"], ["Force", "for"]]);
export function cardStats(player, keeper) {
  const a = player?.attributs || {};
  return OUTFIELD.map(([attr, code]) => (keeper && attr === "Force" ? { attr: "Réflexes", code: "ref" } : { attr, code }))
    .map(s => ({ ...s, value: Math.round(Number(a[s.attr]) || 0) }));
}

// Tout ce qu'affiche la carte, à partir du scientifique (avec SA répartition de points) et de ses 2 power-ups emportés.
export function cardInfo(player, loadout) {
  const fits = roleFit(player.attributs);
  const fit = fits[0];
  const keeper = fit.role === "gk";
  const arch = archetypeOf(player.attributs);
  const pus = sanitizeLoadout(player.id, loadout).map(getPowerUp).filter(Boolean);
  return {
    fit: { role: fit.role, pct: fit.pct }, keeper, archetype: arch, archetypeIcon: archetypeIcon(arch.id),
    emblem: domainIcon(player.domaine), stats: cardStats(player, keeper), strengths: strengthsOf(player.attributs, 3),
    pus, custom: !!player.custom,
  };
}
