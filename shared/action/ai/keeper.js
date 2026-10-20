// Gardien des bots (W-056 A3, design engine §5.6) : placement sur la bissectrice (libéro si la ligne est haute),
// plongeon sur les tirs, sortie au sol sur ballon libre, sortie dans les pieds (prise de balle B3),
// relance selon la stratégie (courte, longue, dégagement) et plongeon anticipé sur penalty.
import { FIELD, statOf } from "../sim.js";
import { hyp, clamp, steer, laneClear, interceptPoint, uOf } from "./common.js";

const HOLD = { short: 1.3, "long-fast": 0.5, long: 0.9, clear: 0.9, mixed: 1.1 };

export function keeperThink(br, p, inp, owner) {
  const sim = br.sim, b = sim.ball, m = br.mem_(p.slot), kn = br.knobs[p.team], tac = br.tactic(p.team);
  const ownX = sim.ownGoalX(p.team), fIn = -Math.sign(ownX), team = p.team;
  if (owner === p) return distribute(br, p, inp, m, tac, ownX, fIn);
  m.holdT = 0;
  // plongeon si un tir arrive
  const vx = b.vx, sp = hyp(b.vx, b.vz);
  if (!owner && sp > 7 && Math.sign(vx) === Math.sign(ownX) && p.diveUntil <= sim.time) {
    const t = (ownX - b.x) / vx;
    if (t > 0 && t < 1.2) {
      const zAt = b.z + b.vz * t, yAt = b.y + b.vy * t - 4.9 * t * t;
      if (Math.abs(zAt) < FIELD.GOAL_HW + 0.6 && yAt < FIELD.GOAL_H + 0.4) {
        const lat = zAt - p.z;
        if (t < 0.55 - kn.keeperReact * 0.5 + statOf(p, "Réflexes", sim) / 99 * 0.3 && Math.abs(lat) > 0.6) { inp.tackle = true; inp.mz = Math.sign(lat); return inp; }
        steer(inp, p, ownX + fIn * 0.8, clamp(zAt, -2.2, 2.2), true); return inp;
      }
    }
  }
  const inBox = (x, z) => Math.abs(x - ownX) < FIELD.BOX_D && Math.abs(z) < FIELD.BOX_HW;
  // sortie sur ballon libre lent dans la surface
  if (!owner && inBox(b.x, b.z) && sp < 9 && b.y < 1.8) { steer(inp, p, b.x, b.z, true); return inp; }
  // libéro : ballon libre dans notre tiers, le gardien y arrive nettement avant tout adversaire
  if (!owner && sp < 14 && uOf(team, b.x) < 13 + tac.keeperSweep) {
    const dMe = hyp(b.x - p.x, b.z - p.z); let dOpp = 99, dMate = 99;
    for (const q of sim.players) { if (q === p) continue; const d = hyp(b.x - q.x, b.z - q.z); if (q.team !== team) dOpp = Math.min(dOpp, d); else dMate = Math.min(dMate, d); }
    if (dMe < dOpp - 1.5 && dMe < dMate + 1 && dMe < tac.keeperSweep + 6) { const t = interceptPoint(sim, p); steer(inp, p, t.x, t.z, true); return inp; }
  }
  // sortie dans les pieds d'un porteur adverse dans la surface : prise de balle (Réflexes contre Dribble, B3) ;
  // un gardien expérimenté (réglage « smother ») sort de plus loin
  if (owner && owner.team !== team && inBox(owner.x, owner.z)) {
    const d = hyp(owner.x - p.x, owner.z - p.z);
    if (d < 2.2 + 1.6 * kn.smother) {
      steer(inp, p, b.x, b.z, true);
      if (d < 1.5 && p.tackleCd <= 0 && sim.rng() < 0.5 + 0.5 * kn.smother) inp.tackle = true;
      return inp;
    }
  }
  // placement sur la bissectrice ballon-but ; plus avancé (libéro) quand le jeu est loin et la ligne haute
  const ref = owner || b;
  const ang = Math.atan2(ref.z, ref.x - ownX), far = hyp(ref.x - ownX, ref.z);
  let depth = clamp(1.1 + far * 0.04, 1, 2.2);
  const plan = br.plans[team];
  if (far > 22 && plan && plan.L > 11) depth = Math.max(depth, Math.min(tac.keeperSweep, 1 + (plan.L - 9) * 0.45));
  steer(inp, p, ownX + Math.cos(ang) * depth, clamp(Math.sin(ang) * Math.min(depth, 2.2) * 1.6, -2.2, 2.2), false);
  inp.aim = Math.atan2(ref.z - p.z, ref.x - p.x); inp.aimFace = true;
  return inp;
}

// Relance : courte vers le défenseur le plus libre (possession, pressing), longue vers l'attaquant (contre, attaque),
// dégagement (bloc bas) ; sinon le partenaire le plus démarqué.
function distribute(br, p, inp, m, tac, ownX, fIn) {
  const sim = br.sim;
  if (!m.holdT) m.holdT = sim.time;
  const inBox = sim.inOwnBox(p);
  const hold = inBox ? tac.keeperHold ?? HOLD[tac.keeperDist] ?? 1.1 : 0.35;
  if (sim.time - m.holdT > hold) {
    let best = null, bv = -1e9;
    for (const q of sim.players) {
      if (q.team !== p.team || q === p) continue;
      let open = 99; for (const o of sim.players) if (o.team !== q.team) open = Math.min(open, hyp(o.x - q.x, o.z - q.z));
      const d = hyp(q.x - p.x, q.z - p.z), adv = uOf(p.team, q.x), attacker = q.role === "att";
      let v = Math.min(open, 8);
      if (tac.keeperDist === "short") v += attacker ? -3 : 2 - d * 0.08;
      else if (tac.keeperDist === "long" || tac.keeperDist === "long-fast") v += attacker ? 3 + adv * 0.05 : 0;
      else if (tac.keeperDist === "clear") v = adv * 0.2 + Math.min(open, 4) * 0.3;
      if (v > bv) { bv = v; best = q; }
    }
    if (best) {
      const d = hyp(best.x - p.x, best.z - p.z);
      inp.aim = Math.atan2(best.z - p.z, best.x - p.x); inp.pass = true;
      inp.lob = d > 14 || !laneClear(sim, p, best.x, best.z, 1.2) || tac.keeperDist === "clear";
      br.notePass(p, best);
    }
    m.holdT = 0;
  }
  steer(inp, p, ownX + fIn * 2, 0, false);
  return inp;
}

// Penalty contre nous : le gardien choisit un côté au moment où le tireur frappe (lecture selon le niveau et les Réflexes).
export function penaltyGuess(br, p, inp, sp) {
  const sim = br.sim, m = br.mem_(p.slot), kn = br.knobs[p.team];
  const ownX = sim.ownGoalX(p.team);
  if (m.penId !== sp.readyAt) { m.penId = sp.readyAt; m.penDone = false; m.penAt = 0.12 + sim.rng() * 0.22; } // engagement pendant la prise d'élan (charge du tireur)
  inp.aim = Math.atan2(-p.z, -Math.sign(ownX)); // regarde le tireur
  const taker = sim.players[sp.taker];
  if (m.penDone || sim.time < sp.readyAt || !taker) return inp;
  if ((taker.charging && taker.charge >= m.penAt) || sim.time > sp.readyAt + 2.6) {
    // côté visé : intersection du regard du tireur avec la ligne de but
    const t = (ownX - taker.x) / (Math.cos(taker.facing) || 1e-6);
    const zAim = taker.z + Math.sin(taker.facing) * t;
    const read = sim.rng() < kn.keeperRead * (0.6 + 0.4 * statOf(p, "Réflexes", sim) / 99);
    const side = read ? (Math.sign(zAim - p.z) || 1) : (sim.rng() < 0.5 ? -1 : 1);
    inp.tackle = true; inp.mz = side; m.penDone = true;
    br.metric(p.team, "penDives");
  }
  return inp;
}
