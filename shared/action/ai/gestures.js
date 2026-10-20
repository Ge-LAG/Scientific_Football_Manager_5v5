// Sélecteur contextuel des 7 gestes techniques des bots (W-056 A2, design engine §5.5).
// gestureContext() lit la situation dans la sim ; scoreGestures() / chooseGestures() sont PURS (contexte + réglages
// + aléa → classement) ; pickGesture() vérifie chaque candidat avec le classifieur de la sim (classifyGesture)
// avant de l'émettre : le geste demandé est donc exactement celui que la sim exécutera.
//
// Lecture du contexte (angle a1 du défenseur le plus proche par rapport au cap du porteur) :
//   défenseur DEVANT (|a1| < 0,6)      → crochet vers le côté libre, passement (défenseur qui arrive),
//                                        petit pont (défenseur à l'arrêt, ou sprint + bon dribbleur), roulette au contact ;
//   défenseur DE CÔTÉ (0,6 ≤ |a1| < 2,1) → crochet à l'opposé, feinte de corps s'il arrive vite ;
//   défenseur DERRIÈRE (|a1| ≥ 2,1)     → passement (accélération), feinte de corps, crochet ;
//   dos au but adverse, défenseur au contact → roulette ; deux défenseurs proches → feinte de corps ;
//   paroi proche → une-deux avec la paroi (côté libre le long de la paroi), appui mural (adversaire côté terrain).
// Un joueur varie ses gestes (le dernier et l'avant-dernier sont pénalisés) ; le répertoire dépend du niveau.
import { classifyGesture, GESTURE, DT, FIELD, statOf } from "../sim.js";
import { hyp, wrap } from "./common.js";

export const MOVES = ["feint", "cut", "roulette", "stepover", "nutmeg", "wallpass", "wallkick"];

// Cap que la sim utilisera pour classer un geste demandé avec ce stick (miroir de stepPlayer, sim.js) :
// le cap de référence est celui d'avant le dernier changement franc de direction du stick (fenêtre 0,4 s).
export function expectedHeading(sim, p, sx, sz) {
  const m = hyp(sx, sz); if (m <= GESTURE.STICK) return p.facing;
  const sd = Math.atan2(sz, sx), t = (sim.tick + 1) * DT;
  if (p.refStick == null || Math.abs(wrap(sd - p.refStick)) > GESTURE.REF_TURN) return p.facing;
  return t - p.refAt <= GESTURE.REF_WINDOW + 1e-9 ? p.refHeading : p.facing;
}

/**
 * Contexte d'un porteur face à la défense. Champs : heading, speed, q (Dribble/99), d1/a1/v1/closing1 (adversaire
 * le plus proche : distance, angle relatif au cap, vitesse, vitesse de rapprochement), d2 (2e adversaire),
 * wall {d,nx,nz} (normale vers le terrain), wallSideFree, oppPitchSide, backToGoal, freeSide (+1 gauche, −1 droite, 0),
 * lastMove / lastMove2 (deux derniers gestes du joueur).
 */
export function gestureContext(sim, p, heading = p.facing, lastMove = null, lastMove2 = null) {
  let o1 = null, d1 = 99, d2 = 99;
  for (const o of sim.players) {
    if (o.team === p.team) continue;
    const d = hyp(o.x - p.x, o.z - p.z);
    if (d < d1) { d2 = d1; d1 = d; o1 = o; } else if (d < d2) d2 = d;
  }
  const a1 = o1 ? wrap(Math.atan2(o1.z - p.z, o1.x - p.x) - heading) : Math.PI;
  const v1 = o1 ? hyp(o1.vx, o1.vz) : 0;
  const closing1 = o1 && d1 > 1e-6 ? -((o1.vx - p.vx) * (o1.x - p.x) + (o1.vz - p.vz) * (o1.z - p.z)) / d1 : 0;
  const wall = sim.nearWall(p);
  // le long de la paroi, dans le sens de la course : espace libre pour récupérer une une-deux
  const tx = -wall.nz, tz = wall.nx, ch = Math.cos(heading), sh = Math.sin(heading);
  const along = Math.sign(tx * ch + tz * sh) || 1;
  const wx = p.x - wall.nx * wall.d + tx * along * 3.2, wz = p.z - wall.nz * wall.d + tz * along * 3.2;
  let wallSideFree = true;
  for (const o of sim.players) if (o.team !== p.team && hyp(o.x - wx, o.z - wz) < 2.2) { wallSideFree = false; break; }
  const oppPitchSide = !!o1 && ((o1.x - p.x) * wall.nx + (o1.z - p.z) * wall.nz) > 0.2;
  const gx = sim.goalX(p.team);
  const backToGoal = Math.abs(wrap(heading - Math.atan2(-p.z, gx - p.x))) > 2.2;
  // côté libre pour un crochet : ni paroi à moins de 1,5 m ni adversaire à moins de 2,2 m du point d'arrivée
  const sideFree = side => {
    const ang = heading + side * Math.PI / 2, x = p.x + Math.cos(ang) * 2.5, z = p.z + Math.sin(ang) * 2.5;
    if (Math.abs(z) > FIELD.HZ - 1.5 || Math.abs(x) > FIELD.HX - 1.5) return false;
    for (const o of sim.players) if (o.team !== p.team && hyp(o.x - x, o.z - z) < 2.2) return false;
    return true;
  };
  let freeSide = 0;
  if (o1) { // d'abord le côté opposé au défenseur
    const pref = a1 >= 0 ? -1 : 1;
    freeSide = sideFree(pref) ? pref : sideFree(-pref) ? -pref : 0;
  } else freeSide = sideFree(1) ? 1 : sideFree(-1) ? -1 : 0;
  return { heading, speed: hyp(p.vx, p.vz), q: statOf(p, "Dribble", sim) / 99, d1, a1, v1, closing1, d2, wall, wallSideFree, oppPitchSide, backToGoal, freeSide, lastMove, lastMove2 };
}

// Stick (monde) et sprint produits pour un geste donné dans un contexte.
export function gestureInput(move, c) {
  const h = c.heading, w = c.wall;
  switch (move) {
    case "wallpass": return { x: -w.nx, z: -w.nz, sprint: false };
    case "wallkick": return { x: w.nx, z: w.nz, sprint: false };
    case "feint": return { x: 0, z: 0, sprint: false };
    case "roulette": return { x: -Math.cos(h), z: -Math.sin(h), sprint: false };
    case "cut": { const a = h + (c.freeSide || 1) * Math.PI / 2; return { x: Math.cos(a), z: Math.sin(a), sprint: false }; }
    case "nutmeg": return { x: Math.cos(h), z: Math.sin(h), sprint: c.v1 >= GESTURE.FLAT_FOOTED };
    case "stepover": return { x: Math.cos(h), z: Math.sin(h), sprint: false };
  }
  return null;
}

/**
 * Pertinence (0..1) de chaque geste dans le contexte (0 = geste inadapté). PUR.
 */
export function scoreGestures(c) {
  const A = Math.abs(c.a1), w = c.wall, d1 = c.d1, s = {};
  const front = A < 0.6, side = A >= 0.6 && A < 2.1, behind = A >= 2.1;
  const flat = c.v1 < GESTURE.FLAT_FOOTED;
  // paroi : une-deux pour contourner un défenseur devant / de côté, appui mural quand on est collé à la paroi
  s.wallpass = w.d < 2.5 && d1 < 3.2 && A < 1.7 && c.wallSideFree ? 0.95 - 0.12 * w.d / 2.5 : 0;
  s.wallkick = w.d < 1.05 && c.oppPitchSide && d1 < 2.4 ? 0.88 : 0;
  // feinte de corps : deux défenseurs proches, ou un défenseur qui arrive vite de côté / de dos
  s.feint = c.d2 < 3.5 && d1 < 3 ? 0.74 : !front && d1 < 2.3 && c.closing1 > 2.5 ? 0.6 : d1 < 3.2 ? 0.22 : 0;
  // roulette : dos au but adverse avec un défenseur au contact, ou défenseur qui fonce de face au contact
  s.roulette = c.backToGoal && d1 < 2.4 ? 0.86 : front && d1 < 1.6 && c.closing1 > 3 ? 0.64 : 0;
  // crochet : vers le côté libre, face à un défenseur (plutôt décalé) ou à l'opposé d'un défenseur latéral
  s.cut = c.freeSide !== 0 && d1 >= 1.0 && d1 <= 2.8 ? (front ? 0.5 + 0.2 * A / 0.6 : side ? 0.58 : 0.4) : 0;
  // petit pont : défenseur droit devant, à portée ; à l'arrêt (sûr), ou en mouvement avec sprint pour les bons dribbleurs
  s.nutmeg = A < 0.5 && d1 >= 0.8 && d1 <= 2.3
    ? (flat ? (c.q > 0.5 ? 0.8 + 0.3 * (c.q - 0.5) : 0.4 * c.q) : (c.q > 0.55 ? 0.62 + 0.5 * (c.q - 0.55) - 0.2 * A : 0.3 * c.q)) : 0;
  // passement de jambes : défenseur qui arrive de face (pas à l'arrêt), ou poursuivant à distance qu'on distance
  s.stepover = front && !flat && d1 >= 1.6 && d1 <= 3.4 && c.speed > 2.5 ? 0.6
    : behind && d1 >= 1.2 && d1 <= 3 && c.speed > 3 ? 0.55 : 0;
  return s;
}

/**
 * Classement des gestes (desc). knobs.gestureNoise : bruit de décision ; knobs.repertoire : gestes connus du niveau
 * (tous si absent). rnd() ∈ [0, 1[ fourni par l'appelant (aléa de la sim ⇒ déterministe). Retourne [{ move, score }].
 */
export function chooseGestures(c, knobs, rnd) {
  const s = scoreGestures(c), noise = knobs?.gestureNoise ?? 0.2, rep = knobs?.repertoire, out = [];
  for (const move of MOVES) {
    let v = s[move]; if (v <= 0 || (rep && !rep.includes(move))) continue;
    if (move === c.lastMove) v *= 0.55; else if (move === c.lastMove2) v *= 0.8; // un joueur varie ses gestes
    v += (rnd() - 0.5) * 2 * noise;
    out.push({ move, score: v });
  }
  out.sort((a, b) => b.score - a.score || MOVES.indexOf(a.move) - MOVES.indexOf(b.move));
  return out;
}

// Choix final vérifié par le classifieur de la sim : premier candidat dont la classification concorde.
// La sim classe le geste après le déplacement du pas : on vérifie avec la position du porteur extrapolée d'un pas.
export function pickGesture(sim, p, c, knobs, rnd) {
  const nx = { team: p.team, x: p.x + p.vx * DT, z: p.z + p.vz * DT };
  const wall = sim.nearWall(nx);
  for (const { move, score } of chooseGestures(c, knobs, rnd)) {
    if (score <= 0.1) break;
    const st = gestureInput(move, c);
    const heading = expectedHeading(sim, p, st.x, st.z);
    const ahead = sim.defenderAhead(nx, heading);
    const cls = classifyGesture({ own: true, stick: st, heading, wall, ahead: ahead ? { speed: hyp(ahead.vx, ahead.vz) } : null, sprint: st.sprint });
    if (cls === move) return { move, ...st };
  }
  return null;
}

// Appui mural sans ballon : stick le long de la paroi, vers le but adverse (pour se démarquer d'un marqueur).
export function offBallWallkick(sim, p) {
  const w = sim.nearWall(p); if (w.d >= 1.05) return null;
  const tx = -w.nz, tz = w.nx; const f = Math.sign(sim.goalX(p.team)) || 1;
  const s = Math.sign(tx * f) || (Math.sign(tz * -p.z) || 1);
  const x = tx * s, z = tz * s;
  return classifyGesture({ own: false, stick: { x, z }, heading: p.facing, wall: w, ahead: null }) === "wallkick" ? { x, z } : null;
}
