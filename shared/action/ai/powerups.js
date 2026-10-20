// Power-ups des bots de l'Arène (W-056 A3, design engine §5.8) : seulement aux moments utiles, au plus un
// déclenchement par équipe toutes les 2,5 s, jamais de power-up de vitesse « gaspillé » à l'arrêt ni par
// le gardien. En mode Manager (puUse = 0), c'est le manager qui décide : le bot n'en déclenche aucun.
import { activeFx } from "../sim.js";
import { hyp, uOf } from "./common.js";

export const SHOT_FX = ["perfectShot", "powerShot", "curlShot"];
const TEAM_PU_GAP = 2.5; // s : au plus un déclenchement par équipe sur cette durée (pas de rafales de power-ups)
const SPEED_FX = new Set(["speedBoost", "freeSprint", "teamSpeed", "dash", "ballGlue"]);

// Indice (0/1) d'un power-up de tir prêt, ou -1.
export function readyShotPu(sim, p) {
  for (let k = 0; k < p.pus.length; k++) { const u = p.pus[k]; if (u.cd <= sim.time && u.until <= sim.time && SHOT_FX.includes(u.def.arena.effect)) return k; }
  return -1;
}
export const hasShotFx = (sim, p) => SHOT_FX.some(e => activeFx(p, e, sim));

/**
 * Power-up à déclencher maintenant (0, 1) ou -1. ctx (calculé par le cerveau) : { owner, plan, chaser, run, space }.
 */
export function choosePowerUp(br, p, ctx) {
  const sim = br.sim, kn = br.knobs[p.team], t = sim.time;
  if (!(kn.puUse > 0) || sim.phase !== "play" || br.teamPuAt[p.team] > t) return -1;
  let ready = -1; for (let k = 0; k < p.pus.length; k++) { const u = p.pus[k]; if (u.cd <= t && u.until <= t) { ready = k; break; } }
  if (ready < 0) return -1;
  if (sim.rng() >= kn.puUse * 0.3) return -1;
  const owner = ctx.owner, team = p.team, attacking = !!owner && owner.team === team, defending = !!owner && owner.team !== team;
  const keeper = sim.isKeeper(p), b = sim.ball;
  const dOwner = owner ? hyp(owner.x - p.x, owner.z - p.z) : 99, dBall = hyp(b.x - p.x, b.z - p.z);
  let near35 = 0, d1 = 99, nearestOpp = null;
  for (const o of sim.players) if (o.team !== team) { const d = hyp(o.x - p.x, o.z - p.z); if (d < 3.5) near35++; if (d < d1) { d1 = d; nearestOpp = o; } }
  const useful = fx => {
    const e = fx.effect;
    if (SPEED_FX.has(e)) {
      if (keeper) return false;
      if (e === "teamSpeed") return attacking && (ctx.plan?.trans === "A" || (owner === p && ctx.space >= 8)); // accélération d'équipe : contre-attaque
      if (owner === p) return ctx.space >= 8 && uOf(team, p.x) < 34;            // champ libre devant le porteur
      if (e === "ballGlue") return false;
      if (!owner && ctx.chaser && dBall < 10) {                                   // course au ballon libre disputée
        let dOpp = 99; for (const o of sim.players) if (o.team !== team) dOpp = Math.min(dOpp, hyp(b.x - o.x, b.z - o.z));
        return dOpp < dBall + 2;
      }
      return attacking && !!ctx.run && ctx.run.kind === "inBehind";                // appel en profondeur
    }
    switch (e) {
      case "noStaminaDrain": return !keeper && p.stamina < 45 && (p.sprinting || p.pressing);
      case "teamStamina": { let s = 0, n = 0; for (const q of sim.players) if (q.team === team && !sim.isKeeper(q)) { s += q.stamina; n++; } return n > 0 && s / n < 50; }
      case "teamAura": case "passBoost": return attacking && uOf(team, b.x) > 20;               // dans la moitié adverse
      case "perfectPass": return owner === p && uOf(team, p.x) > 10;
      case "tackleImmune": return owner === p && d1 < 2.5;
      case "sureTackle": case "tackleRange": return defending && !keeper && dOwner < 4 && !activeFx(owner, "tackleImmune", sim);
      case "firewall": return defending && dOwner < (fx.radius || 3) * 0.9;
      case "freezeNearest": return defending && nearestOpp === owner && dOwner < (fx.radius || 6) * 0.9;
      case "slowAura": return defending && dOwner < (fx.radius || 7) * 0.7;
      case "keeperWall": return defending && hyp(sim.ownGoalX(team) - owner.x, owner.z) < 14;
      case "magnet": { if (owner || dBall > (fx.radius || 6) * 0.9) return false; for (const o of sim.players) if (o.team !== team && hyp(b.x - o.x, b.z - o.z) < dBall) return true; return false; }
      case "shockwave": return near35 >= 2 || (defending && dOwner < 3.5);
      default: return false; // power-ups de tir : déclenchés au moment de la frappe (onball)
    }
  };
  for (let k = 0; k < p.pus.length; k++) {
    const u = p.pus[k]; if (u.cd > t || u.until > t) continue;
    if (useful(u.def.arena)) { br.teamPuAt[team] = t + TEAM_PU_GAP; return k; }
  }
  return -1;
}
