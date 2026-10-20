// Décision du porteur de balle (W-056 A1/A2/A4, design engine §5.4) : tir (modèle xG + sélection selon le niveau),
// passe courte / longue / dans la course (« through ») / lob par-dessus la ligne, geste technique contextuel,
// protection du ballon, dégagement, conduite. Décision complète toutes les 3 étapes (ou dès qu'un défenseur
// arrive à 1,6 m) ; entre deux, le porteur poursuit sa conduite.
import { FIELD, statOf } from "../sim.js";
import { shotXg, pressureOf } from "../xg.js";
import { hyp, clamp, wrap, uOf, xOfU, steer, laneClear, inPitchX, inPitchZ } from "./common.js";
import { chooseShot } from "./shots.js";
import { gestureContext, pickGesture } from "./gestures.js";
import { readyShotPu, hasShotFx } from "./powerups.js";

// xG estimé pour un tir depuis (x, z) avec un défenseur à `open` mètres (sans contre ni niveau du tireur)
function quickXg(sim, team, x, z, open) {
  const gx = sim.goalX(team), dx = Math.abs(gx - x);
  return shotXg({ dist: hyp(dx, z), angle: Math.atan2(Math.abs(z), dx), pressure: pressureOf(open), blockers: 0, kind: "open" }, 0.75);
}
// temps d'arrivée d'une passe au sol de d mètres (vitesse initiale de sim.pass, roulement exp(−0,9 t))
function groundT(d) { const v = clamp(d * 1.45 + 5, 8, 21), k = d * 0.9 / v; return k < 0.97 ? -Math.log(1 - k) / 0.9 : 4; }

function nearestOppTo(sim, team, x, z, cap = 8) { let d = cap; for (const o of sim.players) if (o.team !== team) { const v = hyp(o.x - x, o.z - z); if (v < d) d = v; } return d; }

const CARRY_OFFS = [-0.9, -0.45, 0, 0.45, 0.9]; // couloirs de conduite essayés autour de l'axe du but (rad)

// Bonus de style de passe de la stratégie (poids 1 = neutre) : additif, pour ne jamais inverser le signe d'une valeur.
const style = w => 2.5 * (w - 1);

// Options de passe (meilleure seulement) : partenaires (courte / longue), lob par-dessus une ligne fermée,
// passe dans la course d'un coureur (« through », au sol ou lobée par-dessus la ligne adverse).
function bestPass(br, p, tac, kn, under, oppLine) {
  const sim = br.sim, t = p.team, time = sim.time; let best = null;
  const consider = o => { if (!best || o.v > best.v) best = o; };
  const pu = uOf(t, p.x), noise = () => (sim.rng() - 0.5) * 4 * kn.passNoise;
  for (const q of sim.players) {
    if (q.team !== t || q === p) continue;
    const keeper = sim.isKeeper(q);
    const d = br.dist(p.slot, q.slot); if (d < 2.5 || d > 34) continue;
    if (keeper && !(under && tac.recycle >= 0.5 && pu < 18)) continue; // passe en retrait au gardien : seulement pour conserver sous pression
    const lead = Math.min(0.9, d / 16) * 0.9, qx = q.x + q.vx * lead, qz = q.z + q.vz * lead;
    const prog = uOf(t, qx) - pu, open = nearestOppTo(sim, t, qx, qz, 8);
    const lane = laneClear(sim, p, qx, qz, 1.1);
    const recXg = keeper ? 0 : quickXg(sim, t, qx, qz, open);
    const call = q.callUntil > time ? 1.5 : 0;
    const core = prog * 0.3 + Math.min(open, 6) * 0.9 - d * (tac.recycle > 0.8 ? 0.22 : 0.11) + recXg * 10 + call - (keeper ? 2 : 0);
    consider({ q, x: qx, z: qz, lob: false, through: false, recXg, v: core + (lane ? 2.5 : -6 * (1 - tac.risk)) + style(d > 14 ? tac.pass.long : tac.pass.short) + noise() });
    // lob : ligne de passe fermée, ou receveur derrière la ligne adverse
    if (!keeper && ((!lane && d > 6) || (d > 10 && uOf(t, qx) > oppLine + 1))) consider({ q, x: qx, z: qz, lob: true, through: false, recXg, v: core - 1.2 + style(tac.pass.lob) + noise() });
    // passe dans la course : coureur lancé (course en profondeur, ou vitesse vers l'avant)
    const run = br.runs[q.slot], fwd = (q.vx * Math.sign(sim.goalX(t)));
    if (!keeper && ((run && run.until > time && run.kind !== "checkBack") || (hyp(q.vx, q.vz) > 4 && fwd > 3))) {
      let tx = q.x, tz = q.z;
      for (let k = 0; k < 2; k++) { const T = groundT(hyp(tx - p.x, tz - p.z)); tx = inPitchX(q.x + q.vx * T); tz = inPitchZ(q.z + q.vz * T); }
      const tRun = hyp(tx - q.x, tz - q.z) / 7.5;
      let tOpp = 99; for (const o of sim.players) if (o.team !== t && !sim.isKeeper(o)) tOpp = Math.min(tOpp, hyp(tx - o.x, tz - o.z) / 7.5);
      if (tRun + 0.1 < tOpp && uOf(t, tx) > pu + 2) {
        const tl = laneClear(sim, p, tx, tz, 1.0), tprog = uOf(t, tx) - pu, txg = quickXg(sim, t, tx, tz, Math.min(8, tOpp * 7.5));
        const v = tprog * 0.45 + 3 + txg * 12 + Math.min(4, (tOpp - tRun) * 4) + noise();
        if (tl) consider({ q, x: tx, z: tz, lob: false, through: true, recXg: txg, v: v + style(tac.pass.through) });
        else consider({ q, x: tx, z: tz, lob: true, through: true, recXg: txg, v: v - 2.5 + style(tac.pass.lob) });
      }
    }
  }
  return best;
}

export function carrierThink(br, p, inp, m) {
  const sim = br.sim, t = p.team, tac = br.tactic(t), kn = br.knobs[t], time = sim.time;
  const gx = sim.goalX(t);
  // adversaires proches
  let d1 = 99, o1 = null, d2 = 99;
  for (let j = 0; j < 10; j++) { const o = sim.players[j]; if (o.team === t) continue; const d = br.dist(p.slot, j); if (d < d1) { d2 = d1; d1 = d; o1 = o; } else if (d < d2) d2 = d; }
  // appel de balle d'un coéquipier humain : on le sert si la ligne est jouable (mémorisé dans le cerveau)
  for (const q of sim.players) {
    if (q.team !== t || q === p || !q.human || q.callUntil <= time || sim.isKeeper(q) || br.served[q.slot] === q.callUntil) continue;
    if (hyp(q.x - p.x, q.z - p.z) <= 2.5) continue;
    const clear = laneClear(sim, p, q.x, q.z);
    if (clear || sim.rng() < 0.5) { inp.aim = Math.atan2(q.z - p.z, q.x - p.x); inp.pass = true; inp.lob = !clear; br.served[q.slot] = q.callUntil; br.notePass(p, q); m.carry = null; return inp; }
    break;
  }
  // entre deux décisions : poursuivre la conduite (sauf défenseur au contact)
  if (m.carry && sim.tick < m.decideAt && d1 > 1.6) { carry(inp, p, m.carry); return inp; }
  m.decideAt = sim.tick + 3;
  const plan = br.plans[t];
  const held = sim.tick - br.ownerTick, under = d1 < 2.3 + tac.recycle * 0.6;
  const canPass = held >= tac.passWait || d1 < 2;
  const best = canPass ? bestPass(br, p, tac, kn, under, plan.oppLine) : null;

  // ── tir : sélection selon le niveau (xG minimal, comparaison avec la meilleure passe, patience) ──
  const info = sim.shotInfo(p, "open"), dGoal = info.dist;
  const fin = statOf(p, "Finition", sim);
  const fx = hasShotFx(sim, p), puK = kn.puUse > 0 ? readyShotPu(sim, p) : -1;
  const maxDist = kn.shootRange + tac.shootRange + (fin - 70) / 10 + 5;
  const v = info.xgRaw * tac.shootBias, minXg = kn.shotMinXg * (fx || puK >= 0 ? 0.6 : 1);
  const space = spaceAhead(sim, p, gx);
  const improve = space > 4 && dGoal > 8 && d1 > 2.5;
  const passXg = best ? best.recXg * 0.75 : 0;
  // patience : un joueur discipliné se rapproche quand il a de l'espace ; un débutant frappe dès qu'il est à portée
  const impatient = sim.rng() < 0.04 + (1 - kn.discipline) * 0.25;
  let shoot = dGoal < maxDist && Math.abs(p.z) < 10.5 && v >= minXg && (v >= passXg * 0.9 || dGoal < 7) && (!improve || v >= 0.2 || impatient);
  if (!shoot && d1 < 1.6 && dGoal < maxDist - 3 && v >= minXg * 0.7) shoot = true; // pressé à portée : frapper avant de perdre le ballon
  // défenseur au contact ET dans l'axe du tir : frapper serait contré, on cherche d'abord à l'éliminer (geste, passe)
  if (shoot && info.blockers >= 1 && d1 < 1.6 && dGoal > 6) shoot = false;
  // défenseur dans l'axe : la frappe doit valoir nettement plus que le seuil du niveau (sinon elle est contrée)
  else if (shoot && info.blockers >= 1 && v < minXg * 1.6) shoot = false;
  // bouton de tir verrouillé juste après une récupération (sim : il faut le relâcher) : la frappe attend la décision suivante
  if (p.shootLock) shoot = false;
  if (shoot) {
    const sh = chooseShot(sim, p, kn, sim.rng);
    m.aim = sh.aim; m.shootHold = sh.chargeTicks; m.chip = sh.chip; m.curl = sh.curl; m.carry = null;
    inp.shoot = true; inp.aim = sh.aim; inp.chip = sh.chip; inp.curl = sh.curl;
    m.shotPu = puK >= 0 && sim.rng() < kn.puUse ? puK : -1; // power-up de tir déclenché au relâchement (jamais gaspillé si le ballon est perdu)
    const mt = br.metrics[t]; mt.shots++; mt.shotXg += info.xgRaw;
    return inp;
  }

  // ── geste technique quand un défenseur s'engage ──
  const q = statOf(p, "Dribble", sim) / 99;
  const closing = o1 ? -((o1.vx - p.vx) * (o1.x - p.x) + (o1.vz - p.vz) * (o1.z - p.z)) / Math.max(d1, 1e-6) : 0;
  // défenseur qui s'engage, deux défenseurs proches, contact, ou défenseur qui barre la route devant soi
  const blocked = o1 && d1 < 2.6 && Math.abs(wrap(Math.atan2(o1.z - p.z, o1.x - p.x) - p.facing)) < 0.6;
  const engaged = (d1 < 2.8 && closing > 0.5) || d2 < 3.5 || d1 < 1.8 || blocked;
  if (engaged && p.skillCd <= time && sim.rng() < kn.gestureUse * tac.skill * (0.3 + q) * 0.42) {
    const c = gestureContext(sim, p, p.facing, m.lastMove, m.lastMove2);
    const g = pickGesture(sim, p, c, kn, sim.rng);
    if (g) {
      inp.skill = true; inp.mx = g.x; inp.mz = g.z; inp.sprint = g.sprint; inp.aim = p.facing; m.lastMove2 = m.lastMove; m.lastMove = g.move; m.carry = null;
      br.metrics[t].gestures[g.move] = (br.metrics[t].gestures[g.move] || 0) + 1;
      return inp;
    }
  }

  // ── passe ──
  const carryV = Math.min(space, 10) * 0.6 + (dGoal < 18 ? 1.5 : 0) - (d1 < 1.6 ? 3 : 0);
  if (best && ((under && best.v > 0.5) || (best.through && best.v > 5) || best.v > carryV + 3 - tac.recycle * 2 || (best.v > 8 && sim.rng() < kn.passSmart * 0.15))) {
    inp.aim = Math.atan2(best.z - p.z, best.x - p.x); inp.pass = true; inp.lob = best.lob;
    if (best.through || best.lob) inp.target = { x: best.x, z: best.z };
    br.notePass(p, best.q); m.carry = null;
    const mt = br.metrics[t]; if (best.through) mt.throughs++; if (best.lob) mt.lobs++;
    return inp;
  }
  // ── protéger le ballon (dos au défenseur, joueur puissant) ──
  if (o1 && d1 < 1.6 && Math.abs(wrap(Math.atan2(o1.z - p.z, o1.x - p.x) - p.facing)) > 2.0 && statOf(p, "Force", sim) > 68) {
    const ax = (p.x - o1.x) / d1, az = (p.z - o1.z) / d1;
    inp.mx = ax * 0.45; inp.mz = az * 0.45; inp.sprint = false; inp.aim = Math.atan2(az, ax); m.carry = null; return inp;
  }
  // ── dégagement (bloc bas / contre, sous pression dans son tiers) ──
  if ((tac.keeperDist === "clear" || tac.keeperDist === "long-fast") && uOf(t, p.x) < 13 && d1 < 2.5) {
    // vers le point d'appui (partenaire le plus avancé, démarqué) s'il y en a un, sinon dans l'axe à 28 m
    let tx = xOfU(t, 28), tz = clamp(p.z * 0.4, -8, 8), bu = 16;
    for (const q of sim.players) {
      if (q.team !== t || q === p || sim.isKeeper(q)) continue;
      const qu = uOf(t, q.x); if (qu <= bu || nearestOppTo(sim, t, q.x, q.z, 4) < 2.5) continue;
      bu = qu; tx = xOfU(t, Math.min(36, qu + 2)); tz = clamp(q.z, -9, 9);
    }
    inp.aim = Math.atan2(tz - p.z, tx - p.x); inp.pass = true; inp.lob = true; inp.target = { x: tx, z: tz }; m.carry = null;
    br.metrics[t].lobs++; return inp;
  }
  // ── conduite : meilleur couloir parmi 5 directions autour de l'axe du but ──
  const ga = Math.atan2(-p.z * 0.6, gx - p.x);
  let bestDir = ga, bs = -1e9;
  for (const off of CARRY_OFFS) {
    const a = ga + off, x = p.x + Math.cos(a) * 4, z = p.z + Math.sin(a) * 4;
    let sc = Math.min(nearestOppTo(sim, t, x, z, 6), 6) - Math.abs(off) * 1.2;
    if (Math.abs(z) > FIELD.HZ - 1 || Math.abs(x) > FIELD.HX - 0.5 && Math.abs(z) > FIELD.GOAL_HW) sc -= 10;
    if (sc > bs) { bs = sc; bestDir = a; }
  }
  const sprint = (space > 5 || br.plans[t].trans === "A") && p.stamina > 40 && tac.tempo >= 0.95;
  m.carry = { x: inPitchX(p.x + Math.cos(bestDir) * 4), z: inPitchZ(p.z + Math.sin(bestDir) * 4), sprint };
  carry(inp, p, m.carry);
  return inp;
}

function carry(inp, p, c) {
  steer(inp, p, c.x, c.z, c.sprint, 1.0, 40);
  if (hyp(inp.mx, inp.mz) < 0.5) { const d = hyp(c.x - p.x, c.z - p.z) || 1; inp.mx = (c.x - p.x) / d * 0.6; inp.mz = (c.z - p.z) / d * 0.6; }
  inp.aim = Math.atan2(c.z - p.z, c.x - p.x);
}

// espace devant le porteur : adversaire le plus proche dans un cône de ±0,6 rad vers le but (plafonné à 10 m)
export function spaceAhead(sim, p, gx = sim.goalX(p.team)) {
  const ga = Math.atan2(-p.z, gx - p.x); let s = 10;
  for (const o of sim.players) {
    if (o.team === p.team) continue;
    const dx = o.x - p.x, dz = o.z - p.z, d = hyp(dx, dz);
    if (d < s && Math.abs(wrap(Math.atan2(dz, dx) - ga)) < 0.6) s = d;
  }
  return s;
}

