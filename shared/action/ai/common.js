// Outils communs du cerveau des joueurs virtuels (W-056) : repère d'équipe, pilotage, lignes de passe.
// Repère d'équipe : u = distance à sa propre ligne de but (0..40, vers le but adverse), s = latéral
// (miroir pour l'équipe 1, comme les positions de base de sim.js).
import { FIELD } from "../sim.js";

export const hyp = Math.hypot;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
export const dirOf = team => (team === 0 ? 1 : -1);
export const uOf = (team, x) => (team === 0 ? x + FIELD.HX : FIELD.HX - x);
export const xOfU = (team, u) => (team === 0 ? u - FIELD.HX : FIELD.HX - u);
export const sOf = (team, z) => (team === 0 ? z : -z);
export const zOfS = (team, s) => (team === 0 ? s : -s);
// angle du but adverse vu du joueur
export const goalAngle = (sim, p) => Math.atan2(0 - p.z, sim.goalX(p.team) - p.x);

// Oriente le joueur vers une cible (rampe d'arrivée), sprint seulement si loin et assez d'endurance.
export function steer(inp, p, tx, tz, sprint, arrive = 1.5, minStamina = 30) {
  const dx = tx - p.x, dz = tz - p.z, d = hyp(dx, dz);
  if (d < 0.25) { inp.mx = 0; inp.mz = 0; inp.sprint = false; return d; }
  const s = Math.min(1, d / arrive);
  inp.mx = dx / d * s; inp.mz = dz / d * s;
  inp.sprint = !!sprint && p.stamina > minStamina && d > 2;
  return d;
}

// Ligne de passe libre de p vers (x, z) : aucun adversaire à moins de `margin` du segment.
export function laneClear(sim, p, x, z, margin = 1.1) {
  const dx = x - p.x, dz = z - p.z, L2 = dx * dx + dz * dz || 1;
  for (const o of sim.players) {
    if (o.team === p.team) continue;
    const t = ((o.x - p.x) * dx + (o.z - p.z) * dz) / L2;
    if (t < 0.05 || t > 0.97) continue;
    if (hyp(o.x - (p.x + dx * t), o.z - (p.z + dz * t)) < margin) return false;
  }
  return true;
}

// Point d'interception d'un ballon libre (anticipation partielle de sa course).
export function interceptPoint(sim, p) {
  const b = sim.ball; const sp = Math.max(4, hyp(p.vx, p.vz) + 3);
  const t = clamp(hyp(b.x - p.x, b.z - p.z) / sp, 0, 1.2);
  return { x: clamp(b.x + b.vx * t * 0.6, -19.5, 19.5), z: clamp(b.z + b.vz * t * 0.6, -11.5, 11.5) };
}

// Point dans le terrain (marge aux parois).
export const inPitchX = x => clamp(x, -FIELD.HX + 0.8, FIELD.HX - 0.8);
export const inPitchZ = z => clamp(z, -FIELD.HZ + 0.8, FIELD.HZ - 0.8);

// Délai minimal (s) entre deux appels de balle d'un même bot (événement CALL cosmétique).
export const CALL_GAP = 4.5;
