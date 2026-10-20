// Modèle de tir des bots (W-056 A4, design engine §5.7) : placement ou puissance, lob (« chip ») au-dessus d'un
// gardien avancé, frappe brossée occasionnelle ; erreur de visée selon le niveau (les bots n'ont pas d'aide à la
// visée). Un tir placé vise près du poteau : plus la cible est serrée et le tireur loin, plus le tir peut être non cadré.
import { FIELD, statOf, DT } from "../sim.js";
import { hyp, clamp, dirOf } from "./common.js";

// Distance horizontale approximative d'un lob (sim.shoot, chip) pour une charge donnée.
function chipRange(charge, force) {
  const v = (8 + 6 * charge) * (0.82 + force / 99 * 0.33), vy = 4.5 + 2 * charge;
  return v * 0.96 * (2 * vy / 9.81);
}

/**
 * Choix d'une frappe. Retourne { aim, chargeTicks, chip, curl, type: "place"|"power"|"chip" }.
 * knobs.aimErr : erreur de visée (rad) du niveau ; rnd() ∈ [0,1[ (aléa de la sim ⇒ déterministe).
 */
export function chooseShot(sim, p, knobs, rnd, opts = {}) {
  const gx = sim.goalX(p.team), team = p.team;
  let k = null; for (const o of sim.players) if (o.team !== team && sim.isKeeper(o)) { k = o; break; }
  const fin = statOf(p, "Finition", sim), force = statOf(p, "Force", sim);
  const dGoal = hyp(gx - p.x, p.z);
  const kOff = k ? Math.abs(gx - k.x) : 0, kz = k ? k.z : 0;
  // côté opposé au gardien ; gardien centré : opposé au tireur (petit filet du second poteau)
  const side = Math.abs(kz) > 0.4 ? -Math.sign(kz) : Math.abs(p.z) > 0.6 ? -Math.sign(p.z) : (rnd() < 0.5 ? -1 : 1);
  // marge au poteau visée : les bons finisseurs visent plus près du poteau
  const margin = 0.05 + 0.3 * (1 - fin / 99);
  let type = "place", tz, charge, chip = false, curl = 0;
  const keeperSet = k && kOff < 1.6 && Math.abs(kz - p.z * 0.15) < 1.2; // gardien bien placé sur sa ligne
  // lob : gardien sorti de sa ligne, entre le tireur et le but, à distance moyenne
  const keeperOut = k && kOff > 2.6 && Math.abs(gx - p.x) > Math.abs(gx - k.x) + 2;
  if (!opts.noChip && keeperOut && dGoal > 6 && dGoal < 17 && rnd() < 0.6) {
    type = "chip"; chip = true; tz = clamp(-kz * 0.4, -1.4, 1.4);
    // charge qui fait retomber le ballon juste derrière la ligne
    let best = 0.5, bd = 1e9;
    for (let c = 0; c <= 1.0001; c += 0.05) { const e = Math.abs(chipRange(c, force) - (dGoal + 0.4)); if (e < bd) { bd = e; best = c; } }
    charge = best;
  } else if (dGoal < 8 || (force > 70 && keeperSet && rnd() < 0.4)) {
    type = "power"; tz = side * (FIELD.GOAL_HW - 0.5 + rnd() * 0.4); charge = 0.75 + rnd() * 0.25;
  } else {
    tz = side * (FIELD.GOAL_HW - margin); charge = clamp(0.3 + dGoal * 0.014 + rnd() * 0.15, 0.35, 0.62);
    // frappe brossée vers le second poteau (bons finisseurs, tir excentré)
    if (fin > 70 && Math.abs(p.z) > 3 && side === -Math.sign(p.z) && rnd() < 0.45) curl = Math.sign(p.z) * dirOf(team) * 0.6;
  }
  let aim = Math.atan2(tz - p.z, gx - p.x);
  // erreur de visée du niveau, accrue sous la pression d'un défenseur (< 1,2 m : ×1,5 ; < 2,4 m : ×1,25) et en frappe en force
  let d1 = 99; for (const o of sim.players) if (o.team !== team) d1 = Math.min(d1, hyp(o.x - p.x, o.z - p.z));
  const aimErr = knobs?.aimErr ?? 0.05;
  const hurry = (d1 < 1.2 ? 1.5 : d1 < 2.4 ? 1.25 : 1) * (type === "power" ? 1.4 : 1);
  aim += (rnd() - 0.5) * 2 * aimErr * hurry;
  // frappe ratée (mal enroulée, tirée au-dessus du pied) : plus fréquente sous pression et pour un finisseur moyen ;
  // en visant un poteau, elle part le plus souvent à l'extérieur du cadre
  const mishit = clamp(0.03 + aimErr * 0.6 + 0.15 * (1 - fin / 99) + (d1 < 1.2 ? 0.08 : d1 < 2.4 ? 0.04 : 0), 0, 0.4);
  if (type !== "chip" && rnd() < mishit) {
    const out = (Math.sign(tz) || 1) * dirOf(team); // sens (en angle) qui écarte le ballon du poteau visé vers l'extérieur
    aim += (rnd() < 0.75 ? out : -out) * (0.08 + rnd() * 0.17);
  }
  // frappe rapide sous pression (sinon le défenseur prend le ballon pendant la prise d'élan) ; pas pour un lob
  if (!chip) charge = Math.min(charge, d1 < 1.4 ? 0.38 : d1 < 2.4 ? 0.5 : 1);
  // ticks de bouton maintenu (la charge monte de DT/0.85 par pas)
  const chargeTicks = Math.max(2, Math.round(charge * 0.85 / DT));
  return { aim, chargeTicks, chip, curl, type };
}
