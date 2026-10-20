// Données tactiques partagées par la simulation et le cerveau des joueurs virtuels (W-055 / W-056).
// Distances en mètres dans le repère de l'équipe (u = distance à sa propre ligne de but, 0..40).
// Ces valeurs sont des variables de calibration (scripts/calibrate-tactics.mjs) : toute modification
// d'un réglage, du cerveau ou de la physique de la sim doit incrémenter TACTICS_VERSION
// (la matrice tactique mesurée et validée par les tests en dépend).
import { FORMATIONS } from "../data/content.js";

export const TACTICS_VERSION = "2026.10.20-s8";

// Gardien commun à toutes les formations (équipe 0, attaque vers +x).
const GK = { x: -18.3, z: 0 };

// Formes d'équipe par formation : position de base (équipe 0 ; l'équipe 1 est le miroir en x ET z)
// et rôle tactique fin (« duty ») de chaque poste. Le 1-2-1 reproduit exactement les positions
// historiques de l'Arène (BASE de sim.js) : l'Arène reste inchangée par défaut.
export const FORMATION_SHAPES = {
  "2-2":   { duties: ["gk", "cb", "cb", "box2box", "striker"],      pos: [GK, { x: -12.5, z: -4.5 }, { x: -12.5, z: 4.5 }, { x: -6.5, z: 0 }, { x: -1.8, z: 0 }] },
  "1-2-1": { duties: ["gk", "sweeper", "wide", "wide", "striker"],  pos: [GK, { x: -12, z: 0 }, { x: -7, z: -6 }, { x: -7, z: 6 }, { x: -2.2, z: 0 }] },
  "2-1-1": { duties: ["gk", "holder", "holder", "pivot", "striker"], pos: [GK, { x: -13, z: -3.5 }, { x: -13, z: 3.5 }, { x: -8, z: 0 }, { x: -2.5, z: 0 }] },
  "1-1-2": { duties: ["gk", "sweeper", "pivot", "runner", "target"], pos: [GK, { x: -12, z: 0 }, { x: -7.5, z: 0 }, { x: -2.5, z: -4.5 }, { x: -2.5, z: 4.5 }] },
};
export const DEFAULT_FORMATION = "1-2-1";

export const shapeOf = f => FORMATION_SHAPES[f] || FORMATION_SHAPES[DEFAULT_FORMATION];
export const rolesOf = f => (FORMATIONS[f] || FORMATIONS[DEFAULT_FORMATION]).roles;
// Tireur du coup d'envoi : le joueur de champ le plus avancé de la forme (égalité → poste le plus bas).
export function kickoffIndex(f) {
  const pos = shapeOf(f).pos; let best = 1;
  for (let i = 2; i < 5; i++) if (pos[i].x > pos[best].x + 1e-9) best = i;
  return best;
}

// Profils tactiques par stratégie (design engine §4.1). `drain` et les modificateurs de caractéristiques
// restent dans content.js (STRATEGIES) ; `foul` multiplie la probabilité de faute ; `tempo` remplace speedMod
// (intensité des courses, pas la physique).
export const STRATEGY_TACTICS = {
  equilibre:  { lineDef: 11,  lineAtt: 20, compact: 12, width: 1.0,  shift: 0.35, pressers: 1, pressRadius: 10,  engageU: 40, stepUp: true,  tackle: 1.0, markTight: 1.6, restDef: 2, runs: 0.5, overlap: 0.3, pass: { short: 1, long: 1, through: 0.5, lob: 0.3 },   risk: 0.5, support: 9,   passWait: 10, recycle: 0.5, shootRange: 0,  shootBias: 1,    skill: 1,   tempo: 1.0,  keeperSweep: 3,   keeperDist: "mixed", foul: 1.0, gegen: 0, outlet: 0, keeperHold: 1.1 },
  pressing:   { lineDef: 16,  lineAtt: 24, compact: 10, width: 0.85, shift: 0.5,  pressers: 2, pressRadius: 16,  engageU: 40, stepUp: true,  tackle: 1.3, markTight: 1.0, restDef: 2, runs: 0.4, overlap: 0.3, pass: { short: 1.2, long: 0.6, through: 0.4, lob: 0.2 }, risk: 0.4, support: 8,   passWait: 9,  recycle: 0.4, shootRange: 0,  shootBias: 1,    skill: 1,   tempo: 1.1,  keeperSweep: 5,   keeperDist: "short", foul: 1.25, gegen: 0, outlet: 0, keeperHold: 1.3 },
  counter:    { lineDef: 9,   lineAtt: 14, compact: 11, width: 0.9,  shift: 0.35, pressers: 1, pressRadius: 7.2, engageU: 22, stepUp: false, tackle: 1.0, markTight: 2.2, restDef: 2, runs: 0.9, overlap: 0.1, pass: { short: 0.6, long: 1.6, through: 1.2, lob: 0.8 }, risk: 0.7, support: 12,  passWait: 10, recycle: 0.2, shootRange: 2,  shootBias: 1.05, skill: 0.7, tempo: 1.0,  keeperSweep: 2.5, keeperDist: "long-fast", foul: 1.0, gegen: 0, outlet: 22, keeperHold: 0.5 },
  possession: { lineDef: 12,  lineAtt: 22, compact: 12, width: 1.15, shift: 0.3,  pressers: 1, pressRadius: 8,   engageU: 30, stepUp: true,  tackle: 0.9, markTight: 1.8, restDef: 2, runs: 0.2, overlap: 0.4, pass: { short: 1.6, long: 0.3, through: 0.3, lob: 0.1 }, risk: 0.05, support: 6.5, passWait: 32, recycle: 1, shootRange: -2, shootBias: 0.7,  skill: 1.2, tempo: 0.92, keeperSweep: 6,   keeperDist: "short", foul: 0.9, gegen: 16, outlet: 0, keeperHold: 3.2 },
  attack:     { lineDef: 14,  lineAtt: 26, compact: 14, width: 1.0,  shift: 0.35, pressers: 2, pressRadius: 14,  engageU: 40, stepUp: true,  tackle: 0.8, markTight: 2.0, restDef: 1, runs: 0.8, overlap: 0.6, pass: { short: 0.9, long: 1, through: 1, lob: 0.6 },     risk: 0.8, support: 9,   passWait: 9,  recycle: 0.2, shootRange: 3,  shootBias: 1.25, skill: 1.3, tempo: 1.08, keeperSweep: 7,   keeperDist: "long", foul: 1.0, gegen: 0, outlet: 0, keeperHold: 0.9 },
  park_bus:   { lineDef: 7, lineAtt: 12, compact: 7,  width: 0.7,  shift: 0.45, pressers: 1, pressRadius: 6,   engageU: 14, stepUp: false, tackle: 1.1, markTight: 1.2, restDef: 2, runs: 0.8, overlap: 0,   pass: { short: 0.6, long: 1.4, through: 0.6, lob: 0.8 }, risk: 0.3, support: 10,  passWait: 12, recycle: 0.4, shootRange: -3, shootBias: 0.85, skill: 0.6, tempo: 0.9,  keeperSweep: 1.8, keeperDist: "clear", foul: 1.08, gegen: 0, outlet: 16, keeperHold: 0.9 },
};
export const tacticFor = id => STRATEGY_TACTICS[id] || STRATEGY_TACTICS.equilibre;

// Fatigue de match (énergie 0..100, distincte de l'endurance de sprint) — design engine §3.4.
// perMatch : perte de référence sur un match complet (normalisée par la durée), halftime : récupération
// à la pause, keeper : facteur gardien, drainExp : exposant appliqué au drain de stratégie × causerie,
// noDrain : facteur sous power-up « sans fatigue », coffee : causerie « Pause café ».
export const FATIGUE = { perMatch: 95, halftime: 18, keeper: 0.35, drainExp: 0.6, noDrain: 0.5, coffee: 12 };
// Arène : malus de l'aura de ralentissement des power-ups (dans son rayon, B9) ; au Labo Tactique, chaque power-up
// applique ses propres malus adverses (debuffOpponents). Lu par la sim et par les textes (shared/manager/puInfo.js).
export const ARENA_AURA_MALUS = Object.freeze({ "Sang-froid": -8 });

// Sécurité : tables consultées avec des clés venues des clients → sans prototype.
for (const t of [FORMATION_SHAPES, STRATEGY_TACTICS]) Object.setPrototypeOf(t, null);
