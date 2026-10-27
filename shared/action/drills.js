// Entraînement guidé : situations à la demande (W-050) — module PUR, sans DOM, appelé par la salle d'entraînement.
//
// Trois mises en situation s'ajoutent aux coups de pied arrêtés (« freekick », « penalty », placés par sim.startSetPiece) :
//   dribble — ballon au pied face à un défenseur À L'ARRÊT à 2 m, dans l'axe (feinte, crochet, roulette, petit pont) ;
//             variante « far » : défenseur à 5 m, champ libre devant soi (passement de jambes) ;
//   wall    — ballon au pied le long d'une paroi latérale, à 1 m de celle-ci (une-deux avec la paroi, appui mural) ;
//   defend  — un attaquant adverse ballon au pied face au joueur, à 6 m, qui le provoque pour passer (tacle, pressing).
// Pendant une fenêtre scriptée, le défenseur reste planté face au porteur jusqu'à son geste (dribble, wall : le joueur
// a le temps de passer de la souris au clavier), ou l'attaquant, après un court temps de mise en place, conduit droit
// sur le joueur pour le déborder (defend) ; les autres joueurs de champ restent en place ; ensuite les bots reprennent
// la main.
//
// Rien ici ne touche la simulation hors entraînement : ni sim.js ni l'IA (verrou du calibrage tactique,
// TACTICS_VERSION) ne changent ; la salle n'appelle ce module que si opts.training est vrai.
// Garde de phase (B4 de la cartographie) : situation refusée pendant un but, la mi-temps ou après la fin — sinon le
// coup d'envoi qui suit un but n'avait jamais lieu et HALFTIME était émis une seconde fois.
import { FIELD, emptyInput } from "./sim.js";

export const DRILL_KINDS = Object.freeze(["freekick", "penalty", "dribble", "wall", "defend"]);
export const SITUATIONS = Object.freeze(["dribble", "wall", "defend"]);
export const DRILL_PHASES = Object.freeze(["play", "kickoff", "setpiece"]);
/** Réglages des situations (m, s). */
export const DRILL = Object.freeze({
  gap: 2.0,       // dribble : défenseur devant le porteur (petit pont : < 2,4 m et ±0,6 rad, cf. sim.defenderAhead)
  farGap: 5.0,    // dribble « far » : champ libre devant soi (passement de jambes)
  dribbleFromGoal: 15, // dribble : distance du porteur au but attaqué
  wallD: 1.0,     // wall : distance à la paroi (une-deux < 3,2 m, appui mural ballon au pied < 1,1 m)
  wallFromGoal: 12,
  defendGap: 6,   // defend : attaquant adverse face au joueur
  defendFromGoal: 13, // defend : distance du joueur à son propre but
  clear: 7,       // les autres joueurs de champ sont écartés à cette distance de la situation
  hold: 4,        // dribble, wall : défenseur planté (à l'arrêt : petit pont possible sans sprint), les autres en place,
                  // jusqu'au geste du joueur, au plus 4 s
  ready: 0.8,     // defend : l'attaquant attend, ballon au pied face au joueur, avant de le provoquer
  attack: 3.2,    // defend : durée maximale de la conduite scriptée de l'attaquant
  shootZone: 9,   // defend : la conduite scriptée s'arrête à cette distance du but (le bot décide ensuite)
});
const BALL_Y = 0.11; // ballon au sol (rayon du ballon de sim.js)
const hyp = Math.hypot;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** Une situation peut-elle être lancée dans la phase courante de la simulation (B4) ? */
export function drillAllowed(sim) { return !!sim && DRILL_PHASES.includes(sim.phase); }

/** Type de situation validé (liste fermée, jamais une clé arbitraire), sinon null. */
export function drillKind(kind) { return typeof kind === "string" && DRILL_KINDS.includes(kind) ? kind : null; }

const dirOf = (sim, team) => Math.sign(sim.goalX(team)); // sens d'attaque (+1 : vers x > 0)
const inPitch = (q, m = 0.8) => { q.x = clamp(q.x, -FIELD.HX + m, FIELD.HX - m); q.z = clamp(q.z, -FIELD.HZ + m, FIELD.HZ - m); };

// Joueur de champ adverse choisi pour la situation : bot de préférence, le plus proche du point visé (déterministe).
function pickOpponent(sim, team, x, z) {
  let best = null, bs = Infinity;
  for (const q of sim.players) {
    if (q.team === team || sim.isKeeper(q)) continue;
    const s = hyp(q.x - x, q.z - z) + (q.human ? 1000 : 0);
    if (s < bs) { bs = s; best = q; }
  }
  return best;
}

// remise à zéro du jeu : plus de tir ni de passe en cours, plus de coup de pied arrêté, jeu courant
function resetPlay(sim) {
  sim.pendingShot = null; sim.pendingPass = null; sim.setPiece = null;
  sim.phase = "play";
  if (sim.possFlight) { sim.possFlight.team = -1; sim.possFlight.n = 0; }
  for (const q of sim.players) {
    q.charging = false; q.charge = 0; q.diveUntil = 0; q.stunUntil = 0; q.feintedUntil = 0; q.dodgeUntil = 0;
    q.spinUntil = 0; q.pressedUntil = 0; q.dashUntil = 0; q.holdUntil = 0; q.action = ""; q.actionUntil = 0;
  }
}

// joueur placé à l'arrêt, regard donné ; recharges de geste et de frappe libres ; cap de référence des gestes réinitialisé
function place(q, x, z, facing) {
  q.x = x; q.z = z; q.vx = 0; q.vz = 0; q.facing = facing;
  q.kickCd = 0; q.tackleCd = 0; q.skillCd = 0; q.refHeading = facing; q.refStick = null; q.refAt = -9;
}

// ballon au pied du porteur (devant lui), propriété donnée sans passe ni tir en cours
function giveBall(sim, p) {
  Object.assign(sim.ball, { x: p.x + Math.cos(p.facing) * 0.5, y: BALL_Y, z: p.z + Math.sin(p.facing) * 0.5, vx: 0, vy: 0, vz: 0, curl: 0 });
  sim.giveBall(p); // pendingPass / pendingShot déjà effacés : simple prise de balle (touche créditée)
}

// les autres joueurs de champ écartés de la situation (hors du cercle de chaque acteur) ; les gardiens dans leur but
function clearAround(sim, keep, r = DRILL.clear) {
  for (const q of sim.players) {
    if (keep.includes(q)) continue;
    q.vx = 0; q.vz = 0;
    if (sim.isKeeper(q)) { const b = sim.basePos(q); q.x = b.x; q.z = b.z; q.facing = q.team === 0 ? 0 : Math.PI; continue; }
    for (let pass = 0; pass < 3; pass++) for (const k of keep) {
      const dx = q.x - k.x, dz = q.z - k.z, d = hyp(dx, dz);
      if (d >= r) continue;
      // poussé radialement (au même point : latéralement, côté le plus large du terrain)
      const ux = d > 1e-6 ? dx / d : 0, uz = d > 1e-6 ? dz / d : (k.z > 0 ? -1 : 1);
      q.x = k.x + ux * r; q.z = k.z + uz * r; inPitch(q);
    }
  }
}

/**
 * Met en place une situation (dribble | wall | defend) pour le joueur `me` (joueur de champ).
 * @param {import("./sim.js").ArenaSim} sim
 * @param {string} kind
 * @param {object} me  joueur de la simulation (sim.players[slot])
 * @param {{ far?: boolean, side?: number }} [opts]  far : variante champ libre ; side (±1) : côté de débordement (defend)
 * @returns {{ kind:string, me:number, opp:number, start:number, until:number, side:number, moved:number[] }|null}
 */
export function setupSituation(sim, kind, me, opts = {}) {
  if (!SITUATIONS.includes(kind) || !me || sim.isKeeper(me) || !drillAllowed(sim)) return null;
  const team = me.team, dir = dirOf(sim, team), gx = sim.goalX(team), ogx = sim.ownGoalX(team);
  resetPlay(sim);
  const t = sim.time;
  if (kind === "dribble") {
    const gap = opts.far === true ? DRILL.farGap : DRILL.gap;
    const x = gx - dir * DRILL.dribbleFromGoal, z = clamp(Math.round(me.z * 0.3), -3, 3);
    place(me, x, z, dir > 0 ? 0 : Math.PI);
    const opp = pickOpponent(sim, team, x + dir * gap, z); if (!opp) return null;
    place(opp, x + dir * gap, z, dir > 0 ? Math.PI : 0); // face au porteur
    clearAround(sim, [me, opp]);
    giveBall(sim, me);
    return { kind, me: me.slot, opp: opp.slot, start: t, until: t + DRILL.hold, side: 0, far: opts.far === true, moved: [me.slot, opp.slot] };
  }
  if (kind === "wall") {
    const side = Math.sign(me.z) || 1;
    const x = gx - dir * DRILL.wallFromGoal, z = side * (FIELD.HZ - DRILL.wallD);
    place(me, x, z, dir > 0 ? 0 : Math.PI); // le long de la paroi, vers le but adverse
    clearAround(sim, [me]);
    giveBall(sim, me);
    return { kind, me: me.slot, opp: -1, start: t, until: t + DRILL.hold, side, moved: [me.slot] };
  }
  // defend : le joueur entre l'attaquant adverse et son propre but, face à lui
  const x = ogx + dir * DRILL.defendFromGoal, z = 0;
  const ax = x + dir * DRILL.defendGap;
  const opp = pickOpponent(sim, team, ax, z); if (!opp) return null;
  place(me, x, z, dir > 0 ? 0 : Math.PI);
  place(opp, ax, z, dir > 0 ? Math.PI : 0); // vers le but du joueur
  clearAround(sim, [me, opp]);
  giveBall(sim, opp);
  const side = opts.side === -1 || opts.side === 1 ? opts.side : 1;
  return { kind, me: me.slot, opp: opp.slot, start: t, until: t + DRILL.ready + DRILL.attack, side, moved: [me.slot, opp.slot] };
}

// entrée « en place » : immobile, tourné vers un point (le porteur, le ballon)
function faceInput(q, x, z) { const inp = emptyInput(); inp.aim = Math.atan2(z - q.z, x - q.x); inp.aimFace = true; return inp; }

/**
 * Entrées scriptées de la fenêtre de la situation (à appliquer APRÈS le cerveau des bots, aux bots seulement).
 * Pendant la fenêtre, les autres joueurs de champ pilotés par un bot restent en place, tournés vers le ballon : la
 * situation reste un face-à-face (aucun adversaire ne vient presser le porteur pendant qu'il prépare son geste, aucun
 * coéquipier ne récupère le ballon à la place du joueur en défense). Les gardiens gardent leur cerveau.
 * @returns {[number, object][] | null}  paires [slot, entrée] ; null : fenêtre terminée (la salle l'oublie)
 */
export function drillInputs(sim, d) {
  if (!d || sim.phase !== "play" || sim.time >= d.until) return null;
  const me = sim.players[d.me], opp = d.opp >= 0 ? sim.players[d.opp] : null; if (!me) return null;
  let actor = null;
  if (d.kind === "dribble" || d.kind === "wall") {
    if (sim.ball.owner !== d.me || me.skillCd > d.start) return null; // geste tenté, ballon perdu, passé ou joué : fin
    if (opp) {
      if ((opp.x - me.x) * dirOf(sim, me.team) < 0.3) return null; // défenseur déjà dépassé
      actor = faceInput(opp, me.x, me.z); // défenseur planté face au porteur (à l'arrêt : il ne tacle pas, ne presse pas)
    }
  } else if (d.kind === "defend" && opp) {
    if (sim.ball.owner !== d.opp) return null; // ballon récupéré (tacle, pressing) ou perdu : fin
    const ogx = sim.ownGoalX(me.team), dirA = -dirOf(sim, me.team); // sens d'attaque de l'adversaire
    if (Math.abs(ogx - opp.x) < DRILL.shootZone) return null; // à portée de tir : le bot décide
    if (sim.time < d.start + DRILL.ready) actor = faceInput(opp, me.x, me.z); // mise en place : ballon au pied, face au joueur
    else {
      // déborder le défenseur par un côté : vers un point à 2,2 m du joueur tant qu'il ne l'a pas dépassé, puis vers le but
      const passed = (opp.x - me.x) * dirA > 0.5;
      const tx = passed ? ogx : me.x, tz = passed ? 0 : me.z + d.side * 2.2;
      const dx = tx - opp.x, dz = tz - opp.z, l = hyp(dx, dz) || 1;
      actor = emptyInput(); actor.mx = dx / l * 0.8; actor.mz = dz / l * 0.8; actor.aim = Math.atan2(dz, dx);
    }
  } else return null;
  const out = actor ? [[d.opp, actor]] : [];
  const b = sim.ball;
  for (const q of sim.players) if (q.slot !== d.me && q.slot !== d.opp && !q.human && !sim.isKeeper(q)) out.push([q.slot, faceInput(q, b.x, b.z)]);
  return out;
}
