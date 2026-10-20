// IA des joueurs virtuels v2 (W-056) : produit les mêmes entrées qu'un humain (déplacement, sprint, tir, passe,
// tacle, geste, power-up, appel). Orchestrateur : plan d'équipe (ai/teamplan.js), porteur (ai/onball.js),
// gestes (ai/gestures.js), tirs (ai/shots.js), gardien (ai/keeper.js), power-ups (ai/powerups.js).
// Déterministe : tout l'aléa vient de sim.rng ; le cerveau ne modifie jamais l'état de la sim.
import { statOf, emptyInput, activeFx, FIELD } from "./sim.js";
import { tacticFor } from "./tactics.js";
import { hyp, clamp, steer, interceptPoint, CALL_GAP } from "./ai/common.js";
import { newPlan, planTeam, ROLE } from "./ai/teamplan.js";
import { carrierThink, spaceAhead } from "./ai/onball.js";
import { keeperThink, penaltyGuess } from "./ai/keeper.js";
import { choosePowerUp } from "./ai/powerups.js";
import { offBallWallkick } from "./ai/gestures.js";

// Niveaux : réaction et intensité (historiques) + différences TACTIQUES (W-056 A8) :
// discipline (tenue de la forme), pressCoord (2e presseur), gestureUse / gestureNoise (gestes pertinents),
// shotMinXg (sélection des tirs), aimErr (erreur de visée, rad), passNoise, slideEager, runs (courses),
// keeperRead (lecture des penaltys), smother (sorties dans les pieds), repertoire (gestes connus ; tous si absent).
const BASIC = ["feint", "cut", "roulette"];
export const BOT_LEVELS = {
  training: { fr: "Entraînement", en: "Training", react: 0.5, effort: 0.55, tackleEager: 0.08, shootRange: 8, passSmart: 0.3, puUse: 0, keeperReact: 0.75,
    discipline: 0.3, pressCoord: 0, gestureUse: 0.1, gestureNoise: 0.6, shotMinXg: 0.02, aimErr: 0.18, passNoise: 0.5, slideEager: 0, runs: 0.2, keeperRead: 0.2, smother: 0, repertoire: BASIC },
  easy: { fr: "Facile", en: "Easy", react: 0.32, effort: 0.8, tackleEager: 0.3, shootRange: 14, passSmart: 0.4, puUse: 0.2, keeperReact: 0.55,
    discipline: 0.55, pressCoord: 0.3, gestureUse: 0.35, gestureNoise: 0.4, shotMinXg: 0.03, aimErr: 0.14, passNoise: 0.35, slideEager: 0.1, runs: 0.4, keeperRead: 0.3, smother: 0.3, repertoire: [...BASIC, "wallpass", "stepover"] },
  normal: { fr: "Normal", en: "Normal", react: 0.16, effort: 0.92, tackleEager: 0.55, shootRange: 13, passSmart: 0.75, puUse: 0.5, keeperReact: 0.3,
    discipline: 0.8, pressCoord: 0.7, gestureUse: 0.7, gestureNoise: 0.2, shotMinXg: 0.08, aimErr: 0.11, passNoise: 0.15, slideEager: 0.25, runs: 0.7, keeperRead: 0.45, smother: 0.6 },
  hard: { fr: "Expert", en: "Expert", react: 0.06, effort: 1, tackleEager: 0.85, shootRange: 15, passSmart: 1, puUse: 0.85, keeperReact: 0.16,
    discipline: 1, pressCoord: 1, gestureUse: 1, gestureNoise: 0.05, shotMinXg: 0.12, aimErr: 0.09, passNoise: 0.05, slideEager: 0.4, runs: 1, keeperRead: 0.6, smother: 0.9 },
};

const SPEED_FX = ["speedBoost", "freeSprint", "teamSpeed", "dash"];  // effets de vitesse exploités sans ballon
// Indicateurs par équipe (tests de comportement et calibration, scripts/calibrate-tactics.mjs) : plans d'équipe,
// 2e presseur, marquage, espacement et profondeur de la ligne en défense, courses, appels, tirs (xG), passes
// dans la course, lobs, tacles glissés, plongeons sur penalty, power-ups, gestes.
const newMetrics = () => ({ plans: 0, defPlans: 0, press2: 0, goalSide: 0, spacing: 0, lineSum: 0, marked: 0, markable: 0, runs: 0, runKinds: {}, calls: 0, shots: 0, shotXg: 0, throughs: 0, lobs: 0, slides: 0, penDives: 0, pus: 0, gestures: {} });

export class ArenaBrain {
  /**
   * @param sim ArenaSim
   * @param level niveau ("training"|"easy"|"normal"|"hard") ou [niveau équipe 0, niveau équipe 1]
   * @param opts { manager?: boolean } — Manager : les power-ups sont décidés par le manager (puUse = 0)
   */
  constructor(sim, level = "normal", opts = {}) {
    this.sim = sim;
    const lv = Array.isArray(level) ? level : [level, level];
    this.knobs = [0, 1].map(t => { const k = { ...(BOT_LEVELS[lv[t]] || BOT_LEVELS.normal) }; if (opts.manager) k.puUse = 0; return k; });
    this.cfg = this.knobs[0];
    this.manager = !!opts.manager;
    this.mem = {}; this.served = {};
    this.plans = [newPlan(), newPlan()];
    this.D = new Float64Array(100); this.bd = new Float64Array(10);
    this.gain = { team: -1, at: -9 }; this.lastOwner = -2; this.lastOwnerTeam = -1; this.ownerTick = 0; this.ownerAt = 0;
    this.runs = new Array(10).fill(null); this.runNext = new Float64Array(10); this.callAt = new Float64Array(10).fill(-9);
    this.passTo = [{ slot: -1, until: 0 }, { slot: -1, until: 0 }];
    this.p2 = [{ spell: -1, ok: false }, { spell: -1, ok: false }];
    this.teamPuAt = [0, 0];
    this.metrics = [newMetrics(), newMetrics()];
    this.tmp = []; this.tmp2 = [];
  }

  tactic(t) { return tacticFor(this.sim.teamCfg?.[t]?.strategy?.id); }
  dist(i, j) { return i === j ? 0 : this.D[i * 10 + j]; }
  metric(t, k, n = 1) { this.metrics[t][k] += n; }
  notePass(p, q) { const r = this.passTo[p.team]; r.slot = q.slot; r.until = this.sim.time + 2.5; }

  forget(slot) { delete this.mem[slot]; this.runs[slot] = null; } // changement de pilote : mémoire remise à zéro

  mem_(slot) { return this.mem[slot] || (this.mem[slot] = { shootHold: 0, nextThink: 0, hold: emptyInput(), decideAt: 0, carry: null, lastMove: null, lastMove2: null, shotPu: -1 }); }

  plan(t) {
    const pl = this.plans[t], sim = this.sim;
    if (pl.tick + 3 <= sim.tick || pl.tick > sim.tick || pl.owner !== sim.ball.owner) planTeam(this, t);
    return pl;
  }

  // distances joueur-joueur et joueur-ballon du pas courant ; suivi de la possession (transitions)
  cache() {
    const sim = this.sim, P = sim.players, D = this.D, b = sim.ball, n = Math.min(10, P.length);
    for (let i = 0; i < n; i++) {
      const a = P[i]; this.bd[i] = hyp(b.x - a.x, b.z - a.z);
      for (let j = i + 1; j < n; j++) { const d = hyp(P[j].x - a.x, P[j].z - a.z); D[i * 10 + j] = d; D[j * 10 + i] = d; }
    }
    const o = b.owner;
    if (o !== this.lastOwner) {
      this.lastOwner = o; this.ownerTick = sim.tick; this.ownerAt = sim.time;
      if (o >= 0 && P[o].team !== this.lastOwnerTeam) { this.lastOwnerTeam = P[o].team; this.gain.team = P[o].team; this.gain.at = sim.time; }
    }
  }

  // Calcule les entrées de tous les joueurs non humains.
  update() {
    const sim = this.sim;
    this.cache();
    for (const p of sim.players) {
      if (p.human) {
        // gardien humain inactif : placement automatique (toute commande du joueur reprend la main)
        const hi = sim.inputs[p.slot];
        if (sim.isKeeper(p) && sim.ball.owner !== p.slot && !hi.mx && !hi.mz && !hi.tackle && !hi.press && !hi.pass && !hi.shoot) {
          const auto = this.think(p); sim.setInput(p.slot, { ...hi, mx: auto.mx, mz: auto.mz, sprint: auto.sprint });
        }
        continue;
      }
      const m = this.mem_(p.slot), kn = this.knobs[p.team];
      // temps de réaction : entre deux décisions, le bot garde sa trajectoire (sans répéter les actions ponctuelles)
      if (sim.time < m.nextThink && !m.shootHold && sim.ball.owner !== p.slot) {
        sim.setInput(p.slot, m.hold);
        continue;
      }
      const inp = this.think(p);
      if (!sim.isKeeper(p)) {
        const e = kn.effort * Math.min(1, this.tactic(p.team).tempo);
        inp.mx *= e; inp.mz *= e; if (kn.effort < 1 && p.stamina < 60) inp.sprint = false;
      }
      // entrée maintenue jusqu'à la prochaine décision : trajectoire et boutons maintenus, sans les actions ponctuelles
      m.hold = { mx: inp.mx, mz: inp.mz, aim: inp.aim, aimFace: inp.aimFace, sprint: inp.sprint, shoot: inp.shoot, press: inp.press };
      m.nextThink = sim.time + kn.react * (0.6 + sim.rng() * 0.8);
      sim.setInput(p.slot, inp);
    }
  }

  think(p) {
    const sim = this.sim, m = this.mem_(p.slot), inp = emptyInput();
    if (sim.phase === "goal" || sim.phase === "halftime" || sim.phase === "ended") { m.shootHold = 0; m.carry = null; return inp; }
    if (sim.phase === "setpiece") return this.setPiece(p, inp);
    const owner = sim.owner();
    if (sim.phase === "kickoff" && owner === p) { inp.aim = p.facing; return inp; } // le tireur attend la fin du compte à rebours
    // tir en cours de chargement
    if (m.shootHold > 0 && owner === p) {
      // un défenseur arrive au contact pendant la prise d'élan : on frappe tout de suite (charge déjà prise)
      if (p.charge > 0.18) { let d1 = 99; for (let j = 0; j < 10; j++) if (sim.players[j].team !== p.team) d1 = Math.min(d1, this.dist(p.slot, j)); if (d1 < 1.15) m.shootHold = 1; }
      m.shootHold--; inp.shoot = m.shootHold > 0; inp.aim = m.aim; inp.chip = m.chip; inp.curl = m.curl;
      if (!inp.shoot && m.shotPu >= 0) { inp[m.shotPu ? "pu2" : "pu"] = true; m.shotPu = -1; } // la sim active le power-up avant la frappe
      steer(inp, p, p.x + Math.cos(m.aim) * 3, p.z + Math.sin(m.aim) * 3, false); return inp;
    }
    m.shootHold = 0;
    const t = p.team, kn = this.knobs[t];
    const plan = this.plan(t);
    // power-up (Arène) : seulement aux moments utiles
    if (!p.human && kn.puUse > 0 && sim.phase === "play") {
      const i = p.slot - t * 5;
      const k = choosePowerUp(this, p, { owner, plan, chaser: plan.role[i] === ROLE.CHASE, run: this.runs[p.slot], space: owner === p ? spaceAhead(sim, p) : 0 });
      if (k === 0) inp.pu = true; else if (k === 1) inp.pu2 = true;
      if (k >= 0) this.metrics[t].pus++;
    }
    if (sim.isKeeper(p)) return keeperThink(this, p, inp, owner);
    if (owner === p) return carrierThink(this, p, inp, m);
    return this.offBall(p, inp, owner, plan);
  }

  // Sans ballon : chasse du ballon libre, pressing, marquage, couverture, forme, courses, appels, appui mural.
  offBall(p, inp, owner, plan) {
    const sim = this.sim, t = p.team, i = p.slot - t * 5, kn = this.knobs[t], tac = this.tactic(t), time = sim.time;
    const role = plan.role[i];
    // power-up actif exploité (en Manager, c'est le manager qui l'a déclenché) : pare-feu → au contact du porteur,
    // aimant → vers le ballon libre à portée
    if (owner && owner.team !== t && activeFx(p, "firewall", sim) && hyp(owner.x - p.x, owner.z - p.z) < 9) {
      steer(inp, p, owner.x, owner.z, true, 0.5, 10); inp.aim = Math.atan2(owner.z - p.z, owner.x - p.x); return inp;
    }
    const mg = !owner && activeFx(p, "magnet", sim);
    if (role === ROLE.CHASE || (!owner && plan.chaser < 0 && this.isNearestBot(p)) || (mg && this.bd[p.slot] < (mg.radius || 5) * 1.8)) {
      const ip = interceptPoint(sim, p); steer(inp, p, ip.x, ip.z, true); inp.aim = Math.atan2(ip.z - p.z, ip.x - p.x); return inp;
    }
    if (owner && owner.team !== t && role === ROLE.PRESS) return this.press(p, inp, owner, tac, kn);
    const tx = plan.tx[i], tz = plan.tz[i], d = hyp(tx - p.x, tz - p.z);
    if (owner && owner.team !== t && role === ROLE.PRESS2) {
      steer(inp, p, tx, tz, d > 2.5, 1.2, 20);
      inp.aim = Math.atan2(owner.z - p.z, owner.x - p.x);
      if (hyp(owner.x - p.x, owner.z - p.z) < 3) inp.press = true;
      return inp;
    }
    const sprintD = (role === ROLE.RUN ? 1.5 : role === ROLE.MARK ? 3.5 : 5.5) / tac.tempo * (plan.trans ? 0.7 : 1);
    // power-up de vitesse actif en possession : on attaque la profondeur au lieu de tenir sa place
    if (owner && owner.team === t && role !== ROLE.REST && role !== ROLE.RUN && SPEED_FX.some(e => activeFx(p, e, sim))) {
      const f = Math.sign(sim.goalX(t)); steer(inp, p, clamp(tx + f * 6, -18.5, 18.5), tz, true, 1.5);
    } else steer(inp, p, tx, tz, d > sprintD, 1.5);
    const ref = owner || sim.ball; inp.aim = Math.atan2(ref.z - p.z, ref.x - p.x);
    if (owner && owner.team === t) {
      // appel de balle du coureur démarqué (cosmétique : événement CALL)
      if (plan.call[i] && time - this.callAt[p.slot] > CALL_GAP) { inp.call = true; plan.call[i] = 0; this.callAt[p.slot] = time; this.metrics[t].calls++; }
      // appui mural sans ballon pour se défaire d'un marqueur
      if (role !== ROLE.REST && p.skillCd <= time && (!kn.repertoire || kn.repertoire.includes("wallkick"))) {
        let dm = 99; for (let j = 0; j < 10; j++) if (sim.players[j].team !== t) dm = Math.min(dm, this.dist(p.slot, j));
        if (dm < 2) {
          const w = offBallWallkick(sim, p);
          if (w && sim.rng() < kn.gestureUse * 0.5 * tac.skill) {
            inp.skill = true; inp.mx = w.x; inp.mz = w.z; inp.sprint = false;
            const g = this.metrics[t].gestures; g.wallkick = (g.wallkick || 0) + 1;
          }
        }
      }
    }
    return inp;
  }

  // ballon libre sans chasseur désigné (plan périmé) : le bot le plus proche de son équipe y va
  isNearestBot(p) {
    const sim = this.sim; let best = -1, bd = 1e9;
    for (const q of sim.players) if (q.team === p.team && !sim.isKeeper(q) && !q.human && this.bd[q.slot] < bd) { bd = this.bd[q.slot]; best = q.slot; }
    return best === p.slot;
  }

  // Presseur : se placer côté but, harceler au contact, tacler debout quand l'occasion est bonne, tacle glissé en
  // poursuite latérale ; un porteur protégé (« patch », gardien qui tient le ballon) est seulement temporisé.
  press(p, inp, owner, tac, kn) {
    const sim = this.sim, time = sim.time, ownX = sim.ownGoalX(p.team), d = hyp(owner.x - p.x, owner.z - p.z);
    const immune = !!activeFx(owner, "tackleImmune", sim) || (sim.isKeeper(owner) && owner.holdUntil > time && sim.inOwnBox(owner));
    const gl = hyp(ownX - owner.x, owner.z) || 1, off = immune ? 1.8 : 0.7;
    steer(inp, p, owner.x + (ownX - owner.x) / gl * off, owner.z - owner.z / gl * off, d > 3, 1.5, 20);
    inp.aim = Math.atan2(owner.z - p.z, owner.x - p.x);
    if (immune) return inp;
    if (d < (tac.pressers >= 2 ? 3.5 : 3)) inp.press = true;
    if (p.tackleCd > 0) return inp;
    const tackleQ = 0.5 + statOf(p, "Tacle", sim) / 99;
    const faced = Math.cos(owner.facing) * (p.x - owner.x) + Math.sin(owner.facing) * (p.z - owner.z) > 0;
    const eager = kn.tackleEager * tac.tackle * tackleQ * (faced ? 1 : 0.35);
    if (d < 1.3 && (activeFx(p, "sureTackle", sim) || sim.rng() < eager * (0.12 + kn.react * 1.8))) { inp.tackle = true; return inp; }
    // tacle glissé : on poursuit le porteur par le côté
    if (kn.slideEager > 0 && d > 1.5 && d < 2.4) {
      const sp = hyp(owner.vx, owner.vz);
      if (sp > 2) {
        const ux = owner.vx / sp, uz = owner.vz / sp, rx = p.x - owner.x, rz = p.z - owner.z;
        const along = rx * ux + rz * uz, lat = Math.abs(rx * uz - rz * ux);
        if (along < 0.5 && lat > 0.6 && p.stamina > 20 && sim.rng() < kn.slideEager * tackleQ * 0.5 * tac.tackle) { inp.tackle = true; inp.sprint = true; this.metrics[p.team].slides++; }
      }
    }
    return inp;
  }

  // Coups de pied arrêtés : le tireur frappe ou passe, le gardien anticipe le penalty, les autres se replacent.
  setPiece(p, inp) {
    const sim = this.sim, sp = sim.setPiece, m = this.mem_(p.slot), kn = this.knobs[p.team];
    const gx = sim.goalX(p.team), f = Math.sign(gx), ownX = sim.ownGoalX(p.team);
    if (sp.taker === p.slot) {
      if (m.shootHold > 0) { // frappe en cours de chargement
        m.shootHold--; inp.shoot = m.shootHold > 0; inp.aim = m.aim; inp.aimFace = true; inp.mx = Math.cos(m.aim) * 0.3; inp.mz = Math.sin(m.aim) * 0.3; return inp;
      }
      if (!m.spAt || m.spAt < sp.readyAt - 2) m.spAt = sp.readyAt + 0.4 + sim.rng() * 1.2;
      const keeper = sim.players.find(q => q.team !== p.team && sim.isKeeper(q));
      const dGoal = hyp(gx - p.x, p.z);
      const shoot = sp.kind === "penalty" || (dGoal < 19 && Math.abs(p.z) < 9 && statOf(p, "Finition", sim) > 55);
      if (shoot) {
        if (m.spAim == null) {
          const side = keeper && keeper.z > 0.2 ? -1 : keeper && keeper.z < -0.2 ? 1 : (sim.rng() < 0.5 ? -1 : 1);
          m.spAim = Math.atan2(side * (FIELD.GOAL_HW - 0.45 - sim.rng() * 0.7) - p.z, gx - p.x) + (sim.rng() - 0.5) * 2 * kn.aimErr * 0.6;
        }
        inp.aim = m.spAim; inp.aimFace = true; inp.mx = Math.cos(m.spAim) * 0.3; inp.mz = Math.sin(m.spAim) * 0.3;
        if (sim.time >= m.spAt) { m.aim = m.spAim; m.shootHold = Math.round(sp.kind === "penalty" ? 12 + sim.rng() * 6 : 14 + dGoal * 0.5); inp.shoot = true; m.spAim = null; m.spAt = 0; }
      } else if (sim.time >= m.spAt) {
        const best = sim.players.filter(q => q.team === p.team && q !== p && !sim.isKeeper(q)).sort((a, c) => (c.x - a.x) * f - (hyp(c.x - p.x, c.z - p.z) - hyp(a.x - p.x, a.z - p.z)) * 0.2)[0];
        if (best) { inp.aim = Math.atan2(best.z - p.z, best.x - p.x); inp.aimFace = true; inp.mx = Math.cos(inp.aim) * 0.3; inp.mz = Math.sin(inp.aim) * 0.3; inp.pass = true; this.notePass(p, best); }
        m.spAt = 0;
      }
      return inp;
    }
    if (sim.isKeeper(p)) {
      steer(inp, p, ownX - Math.sign(ownX) * 0.6, 0, false);
      return sp.kind === "penalty" && sp.team !== p.team ? penaltyGuess(this, p, inp, sp) : inp;
    }
    const w = sp.wall?.find(x => x.slot === p.slot); if (w) { steer(inp, p, w.x, w.z, false); return inp; } // tenir le mur
    const base = sim.basePos(p);
    if (p.team === sp.team) steer(inp, p, clamp(sp.x + f * (4 + (p.slot % 5) * 1.5), -17, 17), base.z * 0.8, false);
    else steer(inp, p, (sp.x + ownX) / 2 + (base.x - ownX) * 0.1, base.z * 0.7, false);
    return inp;
  }
}

Object.setPrototypeOf(BOT_LEVELS, null); // sécurité : clés externes
