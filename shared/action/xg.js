// Modèle xG (buts attendus) calculé au moment de chaque tir, à partir de la position (mètres).
// Formule reprise du moteur Manager v3 (map manager.md §1.7), convertie en mètres : 1 unité = 0,4 m.
// Pur : aucune dépendance à la simulation (utilisé par la sim, le cerveau des bots et les tests).
export const GOAL_HW = 2.5; // = FIELD.GOAL_HW (sim.js) ; constante locale pour éviter un import circulaire
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Pression du défenseur le plus proche (mètres) : < 1,2 m → 0,7 ; < 2,4 m → 0,85 ; sinon 1.
export const pressureOf = dNearest => (dNearest < 1.2 ? 0.7 : dNearest < 2.4 ? 0.85 : 1);

// Défenseurs de champ dans le triangle tireur → poteaux (port de blockersFor, engine.js:571-581).
// shooter {x,z}, gx = abscisse de la ligne de but visée, opps = joueurs de champ adverses [{x,z}].
export function blockersBetween(shooter, gx, opps) {
  let n = 0; const span = gx - shooter.x; if (Math.abs(span) < 1e-6) return 0;
  for (const o of opps) {
    const tx = (o.x - shooter.x) / span; if (tx <= 0.05 || tx >= 1) continue;
    const half = GOAL_HW + 0.8 + Math.abs(shooter.z) * (1 - tx) * 0.15;
    const cz = shooter.z * (1 - tx); const w = half * tx + 0.48;
    if (Math.abs(o.z - cz) < w) n++;
  }
  return n;
}

// Géométrie d'un tir : distance et angle au centre du but, en mètres / radians.
export function shotGeometry(x, z, gx) {
  const dx = Math.abs(gx - x);
  return { dist: Math.hypot(dx, z), angle: Math.atan2(Math.abs(z), dx) };
}

/**
 * xG d'un tir. geom = { dist, angle, pressure, blockers, kind: "open"|"freekick"|"penalty" },
 * skill = (Finition·0,7 + Sang-froid·0,3) / 100.
 */
export function shotXg({ dist, angle, pressure = 1, blockers = 0, kind = "open" }, skill) {
  if (kind === "penalty") return 0.7;
  const xg0 = clamp(0.55 * Math.exp(-Math.max(0, dist - 2) / 8.5) * Math.cos(Math.min(angle, Math.PI / 2)) ** 1.3 * pressure, 0.02, 0.7) * (kind === "freekick" ? 0.6 : 1);
  const iso = kind === "open" && blockers === 0 ? 1.25 : 0.7 ** blockers;
  return clamp(xg0 * (0.6 + 0.75 * skill) * iso, 0.01, 0.85);
}
