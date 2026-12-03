// ═══════════════════════════════════════════════════════════════
// Simulation de l'Arène 5v5 (mode Action) — autoritaire, 30 Hz.
// Repère : x = longueur [-20, 20] (l'équipe 0 attaque vers +x), z = largeur [-12, 12], y = hauteur.
// Arène fermée par des parois vitrées : le ballon rebondit, le jeu ne s'arrête jamais.
// Les 9 caractéristiques des scientifiques pilotent vitesse, contrôle, tirs, passes, tacles et arrêts.
// Moteur unique Arène + Manager (D-002) : options d'équipe (formation, stratégie, causerie, synergies),
// fatigue de match, statistiques par scientifique, file de commandes rejouable, xG au tir.
// ═══════════════════════════════════════════════════════════════
import { makeRng } from "../rng.js";
import { getPlayer, getPowerUp, sanitizeLoadout, withStats, narrKey, FORMATIONS, STRATEGY_BY_ID, TEAM_TALK_BY_ID, ALL_ATTRS } from "../data/content.js";
import { buildCustomPlayer } from "../data/customChars.js";
import { shapeOf, rolesOf, kickoffIndex, tacticFor, FATIGUE, DEFAULT_FORMATION, ARENA_AURA_MALUS } from "./tactics.js";
import { shotXg, shotGeometry, pressureOf, blockersBetween } from "./xg.js";

export const TICK_HZ = 30;
export const DT = 1 / TICK_HZ;
export const FIELD = { L: 40, W: 24, HX: 20, HZ: 12, GOAL_HW: 2.5, GOAL_H: 2.2, GOAL_D: 1.2, BOX_D: 6, BOX_HW: 6 };
const BALL_R = 0.11, PLAYER_R = 0.42, G = 9.81, POST_R = 0.06;
export const GOAL_PAUSE = 6.2; // s : célébration + ralenti côté client
export const PEN_D = 5.2;       // distance du point de penalty à la ligne de but
const FK_DIST = 4.5;            // distance imposée aux adversaires sur coup franc
const SHOT_WINDOW = 2.5;        // s : un tir non résolu après ce délai est manqué
const MAX_QUEUE = 64;           // file de commandes bornée
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const hyp = Math.hypot;
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

// Positions de base historiques (équipe 0, attaque vers +x) = forme « 1-2-1 » par défaut (tactics.js).
export const BASE = [{ x: -18.3, z: 0 }, { x: -12, z: 0 }, { x: -7, z: -6 }, { x: -7, z: 6 }, { x: -2.2, z: 0 }];
export const ROLES = ["gk", "def", "mid", "mid", "att"];

export const emptyInput = () => ({ mx: 0, mz: 0, aim: 0, sprint: false, shoot: false, pass: false, lob: false, tackle: false, press: false, pu: false, pu2: false, call: false, skill: false });

// Statistiques par scientifique (clé « équipe:charId ») : survivent aux remplacements.
const newCStats = () => ({ goals: 0, assists: 0, shots: 0, onTarget: 0, xg: 0, saves: 0, tackles: 0, interceptions: 0, blocks: 0, dribbles: 0, passes: 0, passesOk: 0, keyPasses: 0, fouls: 0, powerups: 0, touches: 0 });

// Effet Arène d'un power-up actif du joueur (ou null). p.pus = [{ def, until, cd }] (sélection de 2).
export function activeFx(p, effect, sim) {
  for (const u of p.pus) if (u.until > sim.time && u.def.arena.effect === effect) return u.def.arena;
  return null;
}
// Multiplicateur d'équipe (vitesse, gardien…) : produit des auras actives de ce type.
export function teamMul(sim, team, kind) {
  let m = 1;
  for (const a of sim.auras) if (a.kind === kind && a.team === team && a.until > sim.time) m *= a.value;
  return m;
}

// Caractéristique effective : base + modificateurs d'équipe (stratégie, synergies, causerie)
// + bonus de power-up actifs + aura « mind » − malus adverses (dans leur rayon) ; puis fatigue.
// Toutes les lectures de `sim` sont optionnelles (la prédiction client passe une fausse sim).
export function statOf(p, key, sim) {
  let v = p.char.attributs[key] ?? 50;
  const tm = sim.teamMods?.[p.team]; if (tm && tm[key]) v += tm[key];
  for (const u of p.pus) if (u.until > sim.time) v += u.def.buffs?.[key] || 0;
  if (key === "Vision" || key === "Sang-froid") for (const a of sim.auras) if (a.kind === "mind" && a.team === p.team && a.until > sim.time) v += a.value;
  const ds = sim.debuffs;
  if (ds) for (const d of ds) if (d.team !== p.team && d.until > sim.time && d.buffs[key] && (!d.radius || hyp(d.x - p.x, d.z - p.z) < d.radius)) v += d.buffs[key];
  const e = p.energy ?? 100, tired = Math.min(p.stamina, e);
  if (tired < 40) v *= 0.82 + 0.18 * (tired / 40);
  if (e < 50) v *= 0.9 + 0.1 * (e / 50);           // fatigue de match : jusqu'à −10 %
  return clamp(v, 1, 99);
}

export function maxSpeed(p, sim) {
  const vit = statOf(p, "Vitesse", sim);
  let s = 4.6 + vit / 99 * 3.0;
  for (const e of SPEED_FX) { const a = activeFx(p, e, sim); if (a) s *= a.value || 1.1; }
  s *= teamMul(sim, p.team, "speed");
  if (sim.ball.owner === p.slot) s *= 0.86 + statOf(p, "Dribble", sim) / 99 * 0.12;
  for (const a of sim.slows) if (a.team !== p.team && a.until > sim.time && hyp(a.x - p.x, a.z - p.z) < a.radius) s *= a.value;
  if (p.boostUntil > sim.time) s *= 1.18;
  if (p.feintedUntil > sim.time) s *= 0.45;       // mis dans le vent par une feinte / un petit pont
  if (p.spinUntil > sim.time) s *= 0.7;           // roulette en cours
  if (p.pressedUntil > sim.time && sim.ball.owner === p.slot) s *= 0.9 + statOf(p, "Force", sim) / 99 * 0.08; // porteur harcelé (la Force aide à protéger le ballon)
  return s;
}

const SPEED_FX = ["speedBoost", "ballGlue", "freeSprint"];

// Intégration du déplacement d'un joueur (partagée avec la prédiction côté client).
export function stepMovement(p, input, sim, dt = DT) {
  const stunned = p.stunUntil > sim.time;
  let mx = input.mx || 0, mz = input.mz || 0;
  const m = hyp(mx, mz); if (m > 1) { mx /= m; mz /= m; }
  const canSprint = input.sprint && p.stamina > 8 && !stunned && m > 0.1;
  let vmax = maxSpeed(p, sim) * (canSprint ? 1.35 : 1) * (stunned ? 0.25 : 1);
  if (p.diveUntil > sim.time) vmax = 0; // plongeon : trajectoire propre
  const dashing = p.dashUntil > sim.time; // élan d'un power-up « dash » : on conserve la vitesse
  const acc = (16 + statOf(p, "Vitesse", sim) / 99 * 10) * (stunned ? 0.3 : 1);
  const tvx = mx * vmax, tvz = mz * vmax;
  const dvx = tvx - p.vx, dvz = tvz - p.vz, dv = hyp(dvx, dvz);
  if (dashing && p.diveUntil <= sim.time) { p.vx *= 0.985; p.vz *= 0.985; }
  else if (p.diveUntil <= sim.time) {
    if (dv <= acc * dt) { p.vx = tvx; p.vz = tvz; } else { p.vx += dvx / dv * acc * dt; p.vz += dvz / dv * acc * dt; }
  } else { p.vx *= 0.9; p.vz *= 0.9; }
  p.x += p.vx * dt; p.z += p.vz * dt;
  const sp = hyp(p.vx, p.vz);
  if (sp > 0.3) p.facing = Math.atan2(p.vz, p.vx);
  else if (input.aimFace) p.facing = input.aim;
  // endurance de sprint (régénérée), plafonnée par l'énergie de match (fatigue)
  const free = !!(activeFx(p, "noStaminaDrain", sim) || activeFx(p, "freeSprint", sim));
  const endu = statOf(p, "Endurance", sim);
  if (canSprint && sp > 1 && !free) p.stamina = Math.max(0, p.stamina - dt * 10 * (1.3 - endu / 99 * 0.6));
  else p.stamina = Math.min(100, p.stamina + dt * (sp < 1 ? 6 : 3.2) * (0.6 + endu / 99 * 0.6));
  if (p.energy != null && p.stamina > p.energy) p.stamina = p.energy;
  p.sprinting = canSprint && sp > 1;
  // bornes : parois (le gardien peut entrer dans sa cage)
  const lim = FIELD.HX - PLAYER_R;
  const inMouth = Math.abs(p.z) < FIELD.GOAL_HW - PLAYER_R;
  p.x = clamp(p.x, inMouth ? -FIELD.HX - FIELD.GOAL_D + PLAYER_R : -lim, inMouth ? FIELD.HX + FIELD.GOAL_D - PLAYER_R : lim);
  p.z = clamp(p.z, -FIELD.HZ + PLAYER_R, FIELD.HZ - PLAYER_R);
}

// Vol libre du ballon pendant un pas (partagé par la simulation et la prédiction de tir).
// Renvoie la vitesse verticale après un rebond au sol (0 sinon).
function flight(b, dt = DT) {
  const sp0 = hyp(b.vx, b.vy, b.vz); if (sp0 > 40) { b.vx *= 40 / sp0; b.vy *= 40 / sp0; b.vz *= 40 / sp0; }
  b.vy -= G * dt;
  if (b.curl) { // effet : accélération perpendiculaire calculée sur la vitesse AVANT mise à jour (B16)
    const vx0 = b.vx, vz0 = b.vz, sp = hyp(vx0, vz0) || 1;
    b.vx += -vz0 / sp * b.curl * dt; b.vz += vx0 / sp * b.curl * dt; b.curl *= 0.97;
  }
  b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
  let bounce = 0;
  if (b.y < BALL_R) {
    b.y = BALL_R;
    if (b.vy < -1.5) { b.vy = -b.vy * 0.5; bounce = Math.abs(b.vy); } else b.vy = 0;
    const f = Math.exp(-0.9 * dt); b.vx *= f; b.vz *= f; // roulement
    if (hyp(b.vx, b.vz) < 0.05) { b.vx = 0; b.vz = 0; }
  } else { const f = Math.exp(-0.08 * dt); b.vx *= f; b.vz *= f; }
  return bounce;
}

// ── Gestes techniques : classification (pure, partagée avec le cerveau des bots et les contrôles) ──
// La direction du stick est comparée au cap de référence : celui qu'avait le joueur au moment où le stick
// a été orienté (fenêtre REF_WINDOW), et non le cap déjà tourné par le déplacement du pas courant (B1/B0).
// Petit pont « sûr » : seulement sprint maintenu ou défenseur à l'arrêt (< FLAT_FOOTED m/s) ; sinon passement.
export const GESTURE = { REF_WINDOW: 0.4, REF_TURN: 0.6, FLAT_FOOTED: 1.0, STICK: 0.2 };
/**
 * @param {{ own: boolean, stick: {x:number,z:number}|null, heading: number, wall: {d:number,nx:number,nz:number}|null,
 *           ahead: {speed:number}|null, sprint?: boolean }} c
 * @returns {"feint"|"roulette"|"cut"|"stepover"|"nutmeg"|"wallpass"|"wallkick"|"elastico"|"rainbow"|null}
 */
export function classifyGesture({ own, stick, heading, wall, ahead, sprint }) {
  const sx = stick?.x || 0, sz = stick?.z || 0, m = hyp(sx, sz);
  if (!own) return wall && wall.d < 1.3 ? "wallkick" : null;
  if (m > GESTURE.STICK && wall) {
    const dot = (sx * wall.nx + sz * wall.nz) / m;
    if (wall.d < 3.2 && dot < -0.5) return "wallpass";
    if (wall.d < 1.1 && dot > 0.5) return "wallkick";
  }
  if (m <= GESTURE.STICK) return "feint";
  const rel = wrap(Math.atan2(sz, sx) - heading);
  if (Math.abs(rel) > 2.2) return "roulette";
  if (Math.abs(rel) < 0.7) {
    if (ahead) return (sprint || ahead.speed < GESTURE.FLAT_FOOTED) ? "nutmeg" : "stepover";
    return sprint ? "rainbow" : "stepover";
  }
  return sprint ? "elastico" : "cut";
}

export class ArenaSim {
  /**
   * @param {{ slots: {charId:string, name?:string, human?:boolean, loadout?:string[], stats?:object}[10], seed?:number,
   *           halfSeconds?:number, fxSeed?:number, halftime?:"auto"|"hold", halftimeSeconds?:number, fatigue?:boolean, opponentDebuffs?:boolean,
   *           teams?: {formation?:string, strategy?:string, talk?:string|null, synergy?:object, penaltyTaker?:"fouled"|"best", xgMod?:number}[] }} o
   * slots 0-4 : équipe 0 (0 = gardien) ; slots 5-9 : équipe 1 (5 = gardien).
   */
  constructor(o) {
    const seed = o.seed ?? 7;
    this.rng = makeRng(seed);
    this.fxRng = makeRng(o.fxSeed ?? ((seed ^ 0x5bd1e995) >>> 0)); // aléa cosmétique (narration, rebonds) : B13
    this.halfSeconds = o.halfSeconds || 180;
    this.tiebreak = ["golden", "penalties"].includes(o.tiebreak) ? o.tiebreak : "draw";
    this.goldenGoal = false; this.goldenWinner = -1; this.overtimeLimit = 0; this.shootout = null;
    this.holdHalftime = o.halftime === "hold";
    this.halftimeSeconds = o.halftimeSeconds ?? 5;
    this.fatigue = !!o.fatigue;
    this.opponentDebuffs = !!o.opponentDebuffs; // malus adverses des power-ups (Manager) ; Arène : aura seulement
    this.time = 0; this.tick = 0; this.half = 1; this.playClock = 0;
    this.phase = "kickoff"; this.phaseUntil = 2.5;
    this.score = [0, 0];
    this.events = []; this.auras = []; this.slows = []; this.debuffs = [];
    this.cmdQueue = []; this.cmdLog = [];
    this.cstats = new Map(); this.possSteps = [0, 0]; this.possFlight = { team: -1, n: 0 }; this.lastPoss = -1; this.lastPass = null; this.passSeq = 0;
    this.pendingShot = null; this.pendingPass = null; this.setPiece = null;
    this.teamCfg = [0, 1].map(t => this.makeTeamCfg(o.teams?.[t]));
    this.teamMods = [{}, {}];
    for (const t of [0, 1]) this.refreshTeam(t);
    this.players = o.slots.map((s, slot) => this.makePlayer(slot, s));
    this.inputs = this.players.map(() => emptyInput());
    this.ball = { x: 0, y: BALL_R, z: 0, vx: 0, vy: 0, vz: 0, owner: -1, last: -1, prev: -1, curl: 0, holdSince: 0 };
    this.stats = this.players.map(() => ({ goals: 0, assists: 0, shots: 0, onTarget: 0, saves: 0, tackles: 0, passes: 0, passesOk: 0, fouls: 0, powerups: 0, touches: 0 }));
    for (const p of this.players) this.cstat(p);
    this.kickoff(0);
  }

  // ── Configuration d'équipe (formation, stratégie, causerie, synergies) ──
  makeTeamCfg(c = {}) {
    const formation = typeof c.formation === "string" && FORMATIONS[c.formation] ? c.formation : DEFAULT_FORMATION;
    const sid = typeof c.strategy === "string" ? c.strategy : c.strategy?.id;
    const tid = typeof c.talk === "string" ? c.talk : c.talk?.id;
    return {
      formation, shape: shapeOf(formation), roles: rolesOf(formation),
      strategy: STRATEGY_BY_ID[sid] || STRATEGY_BY_ID.equilibre,
      talk: TEAM_TALK_BY_ID[tid] || null,
      synergy: cleanMods(c.synergy),
      penaltyTaker: c.penaltyTaker === "best" ? "best" : "fouled",
      xgMod: Number.isFinite(c.xgMod) ? clamp(c.xgMod, 0.5, 2) : 1,
      drainMul: 1, drainPow: 1, foulMul: 1,
    };
  }

  // modificateurs additifs d'équipe et multiplicateurs de fatigue / fautes
  refreshTeam(t) {
    const c = this.teamCfg[t]; const mods = {};
    const add = o => { if (o) for (const k in o) mods[k] = (mods[k] || 0) + o[k]; };
    add(c.strategy.modifiers); add(c.synergy); add(c.talk?.mods);
    this.teamMods[t] = mods;
    c.drainMul = (c.strategy.drain ?? 1) * (c.talk?.drain ?? 1);
    c.drainPow = c.drainMul ** FATIGUE.drainExp;
    c.foulMul = tacticFor(c.strategy.id).foul * (c.talk?.fouls ?? 1);
  }

  // tout est validé avant d'appliquer quoi que ce soit (commande refusée = aucun effet)
  setTeamTactic(team, { strategy, talk, synergy, xgMod } = {}) {
    if (team !== 0 && team !== 1) return false;
    const s = strategy === undefined ? undefined : STRATEGY_BY_ID[typeof strategy === "string" ? strategy : strategy?.id];
    const k = talk === undefined || talk === null ? talk : TEAM_TALK_BY_ID[typeof talk === "string" ? talk : talk?.id];
    if (s === null || (strategy !== undefined && !s) || (talk != null && !k) || (xgMod !== undefined && !Number.isFinite(xgMod))) return false;
    const c = this.teamCfg[team];
    if (s) c.strategy = s;
    if (talk !== undefined) c.talk = k || null;
    if (synergy !== undefined) c.synergy = cleanMods(synergy);
    if (xgMod !== undefined) c.xgMod = clamp(xgMod, 0.5, 2);
    this.refreshTeam(team);
    return true;
  }

  // nouvelle formation : postes, rôles et positions de base (sans téléportation)
  setFormation(team, f) {
    if ((team !== 0 && team !== 1) || typeof f !== "string" || !FORMATIONS[f]) return false;
    const c = this.teamCfg[team]; c.formation = f; c.shape = shapeOf(f); c.roles = rolesOf(f);
    for (const p of this.players) if (p.team === team) { p.role = c.roles[p.slot % 5]; p.duty = c.shape.duties[p.slot % 5]; }
    return true;
  }

  makePlayer(slot, s) {
    const base = s.customChar ? buildCustomPlayer(s.customChar) : getPlayer(s.charId);
    if (!base) throw new Error("Personnage inconnu : " + s.charId);
    const char = s.customChar ? base : withStats(base, s.stats); // répartition du joueur (sinon profil par défaut)
    const team = slot < 5 ? 0 : 1; const cfg = this.teamCfg[team];
    const facing = team === 0 ? 0 : Math.PI;
    const puIds = s.customChar ? (char.powerUps || []).map(u => u.id) : sanitizeLoadout(char.id, s.loadout);
    return {
      slot, team, role: cfg.roles[slot % 5] || ROLES[slot % 5], duty: cfg.shape.duties[slot % 5], char, name: s.name || char.nom, human: !!s.human,
      x: 0, z: 0, vx: 0, vz: 0, facing, stamina: 100, energy: 100, sprinting: false,
      charge: 0, charging: false, kickCd: 0, tackleCd: 0, stunUntil: 0, diveUntil: 0, diveDir: 0, action: "", actionUntil: 0,
      boostUntil: 0, dashUntil: 0, holdUntil: 0, callUntil: 0, skillCd: 0,
      dodgeUntil: 0, dodge: 0, feintedUntil: 0, spinUntil: 0, pressCd: 0, pressedUntil: 0, pressing: false,
      refHeading: facing, refStick: null, refAt: -9, // cap de référence des gestes (B1)
      // sélection de 2 power-ups (chacun avec sa durée et sa recharge)
      pus: puIds.map(id => ({ def: getPowerUp(id), until: 0, cd: 0 })).filter(u => u.def),
    };
  }

  setSlot(slot, s) { // un humain remplace un bot (ou l'inverse) en conservant la position
    const old = this.players[slot];
    const np = this.makePlayer(slot, { customChar: old.char.customDef || undefined, loadout: old.pus.map(u => u.def.id), stats: old.char.custom ? old.char.attributs : undefined, ...s });
    for (const k of ["x", "z", "vx", "vz", "facing", "stamina", "energy"]) np[k] = old[k];
    if (old.char.id === np.char.id) for (const u of np.pus) { const o = old.pus.find(x => x.def.id === u.def.id); if (o) { u.until = o.until; u.cd = o.cd; } }
    this.players[slot] = np; this.inputs[slot] = emptyInput();
    this.cstat(np);
  }

  // Remplacement (Manager) : nouveau scientifique au même poste, énergie et endurance pleines,
  // power-ups neufs, statistiques propres ; position, vitesse, regard et possession du poste conservés.
  substitute(slot, s) {
    const old = this.players[slot]; if (!old || !s) return null;
    const np = this.makePlayer(slot, { charId: s.charId, loadout: s.loadout, stats: s.stats, name: s.name, human: old.human });
    for (const k of ["x", "z", "vx", "vz", "facing"]) np[k] = old[k];
    np.energy = 100; np.stamina = 100;
    this.players[slot] = np; this.inputs[slot] = emptyInput();
    this.cstat(np);
    return np;
  }

  // énergie de match d'une équipe (+ endurance de sprint, plafonnée par l'énergie)
  addEnergy(team, v) {
    if ((team !== 0 && team !== 1) || !Number.isFinite(v)) return false;
    for (const p of this.players) if (p.team === team) { p.energy = clamp(p.energy + v, 0, 100); p.stamina = clamp(p.stamina + Math.max(0, v), 0, p.energy); }
    return true;
  }

  // changement de joueur contrôlé : seul le pilote change (humain ↔ bot), l'état de jeu est conservé
  setControl(slot, human, name) {
    const p = this.players[slot]; if (!p) return;
    p.human = !!human; p.name = name || p.char.nom;
    p.charging = false; p.charge = 0;
    this.inputs[slot] = emptyInput();
  }

  basePos(p) { const b = this.teamCfg[p.team].shape.pos[p.slot % 5]; return p.team === 0 ? { x: b.x, z: b.z } : { x: -b.x, z: -b.z }; }
  goalX(team) { return team === 0 ? FIELD.HX : -FIELD.HX; }       // but attaqué
  ownGoalX(team) { return team === 0 ? -FIELD.HX : FIELD.HX; }
  isKeeper(p) { return p.slot % 5 === 0; }
  inOwnBox(p) { const gx = this.ownGoalX(p.team); return Math.abs(p.x - gx) < FIELD.BOX_D + 0.5 && Math.abs(p.z) < FIELD.BOX_HW + 0.5; }
  owner() { return this.ball.owner >= 0 ? this.players[this.ball.owner] : null; }

  // ── Statistiques ──────────────────────────────────────────
  cstat(p) { const k = p.team + ":" + p.char.id; let s = this.cstats.get(k); if (!s) { s = newCStats(); this.cstats.set(k, s); } return s; }
  bump(p, key, n = 1) { const s = this.stats[p.slot]; if (key in s) s[key] += n; this.cstat(p)[key] += n; }
  statsOf(team, charId) { return this.cstats.get(team + ":" + charId) || null; }

  event(type, slot = -1, extra = {}, narrCat = null) {
    const p = slot >= 0 ? this.players[slot] : null;
    const ev = { id: this.events.length, t: Math.round(this.time * 10) / 10, type, slot, team: p ? p.team : -1, ...extra };
    if (narrCat && p) ev.n = narrKey(narrCat, p.char.domaine, this.fxRng); // aléa cosmétique séparé (B13)
    this.events.push(ev);
    return ev;
  }

  kickoff(team) {
    for (const p of this.players) {
      const b = this.basePos(p); p.x = b.x; p.z = b.z; p.vx = p.vz = 0; p.charge = 0; p.charging = false; p.stunUntil = 0; p.diveUntil = 0;
      p.facing = p.team === 0 ? 0 : Math.PI; p.refStick = null;
    }
    const taker = this.players[team * 5 + kickoffIndex(this.teamCfg[team].formation)]; // l'attaquant le plus avancé
    taker.x = team === 0 ? -0.6 : 0.6; taker.z = 0;
    Object.assign(this.ball, { x: 0, y: BALL_R, z: 0, vx: 0, vy: 0, vz: 0, owner: taker.slot, last: taker.slot, prev: -1, curl: 0 });
    this.pendingShot = null; this.pendingPass = null; this.setPiece = null; // B5
    this.lastPoss = team;
    this.phase = "kickoff"; this.phaseUntil = this.time + 2;
    this.event("KICKOFF", taker.slot);
  }

  setInput(slot, input) { if (slot >= 0 && slot < 10) this.inputs[slot] = Object.assign(emptyInput(), input); }

  // ── File de commandes (appliquées au début du pas suivant, journalisées ⇒ match rejouable) ──
  // { type:"tactic", team, strategy?, talk?, synergy?, xgMod? } | { type:"formation", team, id }
  // { type:"powerup", slot, k } | { type:"sub", slot, charId, loadout?, stats? } | { type:"energy", team, v }
  command(cmd) {
    if (!cmd || typeof cmd !== "object" || this.phase === "ended" || this.cmdQueue.length >= MAX_QUEUE) return false;
    this.cmdQueue.push({ ...cmd });
    return true;
  }
  applyQueue() {
    const q = this.cmdQueue; this.cmdQueue = [];
    for (const c of q) { const ok = this.applyCommand(c); this.cmdLog.push([this.tick, c, ok]); }
  }
  applyCommand(c) {
    if (!c || typeof c !== "object" || this.phase === "ended") return false;
    const slotOk = Number.isInteger(c.slot) && c.slot >= 0 && c.slot < this.players.length;
    switch (c.type) {
      case "tactic": return this.setTeamTactic(c.team, c);
      case "formation": return this.setFormation(c.team, c.id);
      case "powerup": return slotOk && (c.k === 0 || c.k === 1) && this.activatePowerUp(this.players[c.slot], c.k);
      case "sub": if (!slotOk || typeof c.charId !== "string") return false; try { return !!this.substitute(c.slot, c); } catch { return false; }
      case "energy": return this.addEnergy(c.team, c.v);
      default: return false;
    }
  }

  // ── Boucle principale ────────────────────────────────────
  step() {
    if (this.phase === "ended") return false;
    if (this.cmdQueue.length) this.applyQueue();
    this.tick++; this.time = this.tick * DT;
    if (this.auras.length) this.auras = this.auras.filter(a => a.until > this.time);
    if (this.slows.length) this.slows = this.slows.filter(a => a.until > this.time);
    if (this.debuffs.length) this.debuffs = this.debuffs.filter(a => a.until > this.time);

    if (this.phase === "setpiece" && this.time >= this.setPiece.until) this.autoTakeSetPiece();
    if (this.phase === "goal" || this.phase === "halftime") {
      for (const p of this.players) { p.vx *= 0.9; p.vz *= 0.9; p.x += p.vx * DT; p.z += p.vz * DT; }
      if (this.phase === "halftime" && this.holdHalftime) return true; // mi-temps pilotée de l'extérieur (Manager)
      if (this.time >= this.phaseUntil) {
        if (this.phase === "halftime") this.startSecondHalf();
        else if (this.goldenGoal && this.goldenWinner >= 0) { this.finish(); return false; }
        else if (this.playClock >= this.periodEnd()) { // but marqué pendant la prolongation de fin de période
          if (this.half === 1) this.startHalftime(); else return this.handleFullTime();
        } else this.kickoff(this.pendingKick ?? 0);
      }
      return true;
    }
    if (this.playClock >= this.periodEnd() && !this.inGrace()) {
      if (this.half === 1) { this.startHalftime(); return true; }
      return this.handleFullTime();
    }
    // le jeu démarre à la fin du compte à rebours ou dès que le porteur HUMAIN touche le ballon
    if (this.phase === "kickoff" && (this.time >= this.phaseUntil || (this.owner() && this.owner().human && (this.inputs[this.ball.owner].shoot || this.inputs[this.ball.owner].pass)))) this.phase = "play";

    for (const p of this.players) this.stepPlayer(p, this.inputs[p.slot]);
    this.collidePlayers();
    if (this.phase === "setpiece") this.holdSetPiece();
    this.stepBall();
    if (this.phase === "play") {
      this.checkFirewalls();
      const ps = this.pendingShot;
      if (ps && this.ball.owner < 0 && this.time - ps.t > SHOT_WINDOW) this.resolveShot("miss");
      // possession : temps de ballon contrôlé + temps de vol des passes RÉUSSIES (crédité à la réception par un
      // partenaire) ; un ballon libre, une passe interceptée ou un long dégagement perdu ne comptent pour personne
      const o = this.ball.owner, pp = this.pendingPass, fl = this.possFlight;
      if (o >= 0) {
        const t = this.players[o].team;
        if (fl.n && fl.team === t) this.possSteps[t] += fl.n;
        fl.n = 0; this.possSteps[t]++;
      } else if (pp && this.time - pp.t < 2.5) {
        const t = this.players[pp.from].team;
        if (fl.team !== t) { fl.team = t; fl.n = 0; }
        fl.n++;
      } else fl.n = 0;
      if (this.fatigue) this.stepFatigue();
      this.playClock += DT;
    }
    return true;
  }

  periodEnd() { return this.goldenGoal ? this.overtimeLimit : this.halfSeconds * this.half; }

  // Fin du temps réglementaire (ou fin du But en or) : départage selon tiebreak (T-007)
  handleFullTime() {
    if (this.score[0] !== this.score[1] || this.tiebreak === "draw") { this.finish(); return false; }
    if (this.tiebreak === "golden" && !this.goldenGoal) {
      this.goldenGoal = true; this.half = 3; this.playClock = this.halfSeconds * 2; this.overtimeLimit = this.playClock + 120;
      this.pendingShot = null; this.pendingPass = null; this.setPiece = null;
      for (const p of this.players) { p.stamina = 100; p.charging = false; p.charge = 0; p.stunUntil = 0; p.diveUntil = 0; }
      this.event("OVERTIME", -1, { mode: "golden" });
      this.kickoff(0);
      return true;
    }
    this.runShootout();
    this.finish();
    return false;
  }

  // Séance de tirs au but déterministe (5 tirs par équipe + mort subite) basée sur Finition/Sang-froid vs Gardien/Réflexes
  runShootout() {
    const kicks = [[], []], score = [0, 0];
    const order = team => this.players.filter(p => p.team === team).sort((a, b) => (this.isKeeper(a) ? 1 : 0) - (this.isKeeper(b) ? 1 : 0) || (statOf(b, "Finition", this) + statOf(b, "Sang-froid", this)) - (statOf(a, "Finition", this) + statOf(a, "Sang-froid", this)));
    const takers = [order(0), order(1)];
    const keepers = [this.players[0], this.players[5]];
    const takeKick = (team, idx) => {
      const taker = takers[team][idx % takers[team].length];
      const gk = keepers[1 - team];
      const atk = 0.6 * statOf(taker, "Finition", this) + 0.4 * statOf(taker, "Sang-froid", this);
      const def = 0.55 * statOf(gk, "Gardien", this) + 0.45 * statOf(gk, "Réflexes", this);
      const prob = clamp(0.74 + (atk - def) / 260, 0.45, 0.92);
      const ok = this.rng() < prob;
      kicks[team].push({ slot: taker.slot, ok });
      if (ok) score[team]++;
    };
    for (let r = 0; r < 5; r++) {
      takeKick(0, r);
      const rem0 = 4 - r, rem1 = 5 - r;
      if (score[0] > score[1] + rem1 || score[1] > score[0] + rem0) break;
      takeKick(1, r);
      if (score[0] > score[1] + rem0 || score[1] > score[0] + rem0) break;
    }
    let round = 5;
    while (score[0] === score[1] && round < 20) { takeKick(0, round); takeKick(1, round); round++; }
    if (score[0] === score[1]) { kicks[0].push({ slot: takers[0][0].slot, ok: true }); score[0]++; }
    const winner = score[0] > score[1] ? 0 : 1;
    this.shootout = { kicks, score, winner };
    this.event("SHOOTOUT", -1, { kicks, score, winner });
  }

  // prolongation de fin de période : tir ou coup franc en l'air (B15)
  inGrace() {
    if (this.ball.owner >= 0 || this.playClock >= this.periodEnd() + 4) return false;
    const ps = this.pendingShot, pp = this.pendingPass;
    return !!((ps && this.time - ps.t < 3) || (pp && pp.setPiece && this.time - pp.t < 3));
  }

  startHalftime() {
    this.phase = "halftime"; this.phaseUntil = this.time + this.halftimeSeconds; this.pendingKick = 1;
    this.pendingShot = null; this.pendingPass = null; this.setPiece = null; // B5
    for (const p of this.players) { p.charging = false; p.charge = 0; }
    if (this.fatigue) for (const p of this.players) { p.energy = Math.min(100, p.energy + FATIGUE.halftime); p.stamina = p.energy; } // repos
    this.event("HALFTIME");
  }

  // 2e période : le temps additionnel de la 1re (prolongation) n'est pas pris sur la 2e
  startSecondHalf() {
    if (this.phase !== "halftime") return false;
    this.half = 2; this.playClock = this.halfSeconds;
    this.event("SECOND_HALF");
    this.kickoff(this.pendingKick ?? 1);
    return true;
  }

  // fatigue de match : l'énergie baisse en jeu selon l'Endurance, l'activité et la stratégie
  stepFatigue() {
    const base = FATIGUE.perMatch / (2 * this.halfSeconds);
    for (const p of this.players) {
      const c = this.teamCfg[p.team];
      const endu = 1.3 - 0.6 * statOf(p, "Endurance", this) / 99;
      const act = 0.6 + 0.25 * Math.min(1, hyp(p.vx, p.vz) / 5) + (p.sprinting ? 0.45 : 0) + (p.pressing ? 0.2 : 0);
      let rate = base * endu * c.drainPow * act;
      if (this.isKeeper(p)) rate *= FATIGUE.keeper;
      if (activeFx(p, "noStaminaDrain", this) || activeFx(p, "freeSprint", this)) rate *= FATIGUE.noDrain;
      p.energy = Math.max(0, p.energy - rate * DT);
      if (p.stamina > p.energy) p.stamina = p.energy; // l'endurance de sprint reste plafonnée par l'énergie
    }
  }

  playTime() { return this.playClock; }
  clock() { return Math.max(0, this.periodEnd() - this.playTime()); }

  stepPlayer(p, inp) {
    const t = this.time;
    if (p.kickCd > 0) p.kickCd -= DT;
    if (p.tackleCd > 0) p.tackleCd -= DT;
    // coup d'envoi d'un bot : il garde le ballon jusqu'à la fin du compte à rebours (B8)
    if (this.phase === "kickoff" && !p.human && this.ball.owner === p.slot) inp = { ...emptyInput(), aim: inp.aim };
    // cap de référence pour classer un geste : celui d'avant le pas courant, mémorisé quand le stick s'oriente (B1)
    const face0 = p.facing; const sm = hyp(inp.mx || 0, inp.mz || 0);
    if (sm > GESTURE.STICK) {
      const sd = Math.atan2(inp.mz, inp.mx);
      if (p.refStick == null || Math.abs(wrap(sd - p.refStick)) > GESTURE.REF_TURN) { p.refHeading = face0; p.refStick = sd; p.refAt = t; }
    } else p.refStick = null;
    const frozen = this.phase === "kickoff" && this.ball.owner !== p.slot; // seuls les joueurs du coup d'envoi bougent librement
    // pressing : on harcèle le porteur adverse (poursuite automatique, récupérations plus propres mais moins sûres)
    const o = this.owner(); let mv = frozen ? { ...inp, mx: inp.mx * 0.6, mz: inp.mz * 0.6 } : inp;
    p.pressing = false;
    if (inp.press && o && o.team !== p.team && this.phase === "play" && !(this.isKeeper(p) && this.inOwnBox(p))) {
      const d = hyp(o.x - p.x, o.z - p.z);
      if (d < 14) {
        const tx = o.x + o.vx * 0.25 - p.x, tz = o.z + o.vz * 0.25 - p.z, dl = hyp(tx, tz) || 1;
        const has = hyp(inp.mx, inp.mz) > 0.2;
        mv = { ...inp, mx: has ? (inp.mx + tx / dl) / 2 : tx / dl, mz: has ? (inp.mz + tz / dl) / 2 : tz / dl };
        p.pressing = true;
        if (d < 1.4) o.pressedUntil = t + 0.15;
        if (d < 1.25 && p.pressCd <= t && p.stunUntil <= t && p.feintedUntil <= t) this.pressSteal(p, o);
      }
    }
    stepMovement(p, mv, this);
    if (p.pressing && hyp(p.vx, p.vz) > 1) p.stamina = Math.max(0, p.stamina - DT * 2.2 * (1.25 - statOf(p, "Endurance", this) / 99 * 0.6)); // le pressing fatigue
    if (this.phase === "kickoff") { // rester dans son camp (et hors du rond central pour l'équipe qui ne donne pas le coup d'envoi)
      if (p.team === 0) p.x = Math.min(p.x, p.slot === this.ball.owner ? 0 : -0.5); else p.x = Math.max(p.x, p.slot === this.ball.owner ? 0 : 0.5);
      const kicking = this.ball.owner >= 0 && this.players[this.ball.owner].team === p.team;
      const r = Math.hypot(p.x, p.z);
      if (!kicking && r < 3.2) { const k = 3.2 / (r || 1); p.x = r ? p.x * k : (p.team === 0 ? -3.2 : 3.2); p.z *= k; }
    }
    if (this.phase === "setpiece" && !this.setPieceMove(p, inp)) return; // coup de pied arrêté : tireur immobile, autres limités
    if (inp.pu) this.activatePowerUp(p, 0);
    if (inp.pu2) this.activatePowerUp(p, 1);
    if (inp.call && this.ball.owner !== p.slot && p.callUntil <= t) { p.callUntil = t + 1.6; this.event("CALL", p.slot); } // appel de balle
    const own = this.ball.owner === p.slot;
    const aim = this.phase === "setpiece" && this.setPiece?.taker === p.slot ? p.facing : inp.aim; // coup de pied arrêté : direction choisie
    // tir chargé : on charge tant que le bouton est maintenu, on frappe au relâchement (passe/geste pendant la charge → feinte de frappe)
    if (p.shootLock && !inp.shoot) p.shootLock = false; // la touche de tir doit être relâchée après une récupération
    let didFakeShot = false;
    if (own && p.charging && (inp.pass || inp.skill) && p.skillCd <= t && p.stunUntil <= t && this.phase !== "setpiece") {
      p.charging = false; p.charge = 0; p.shootLock = true; didFakeShot = true;
      const heading = t - p.refAt <= GESTURE.REF_WINDOW + 1e-9 ? p.refHeading : face0;
      this.skillMove(p, inp, heading, "fakeshot");
    } else if (own && inp.shoot && p.kickCd <= 0 && !p.shootLock) { p.charging = true; p.charge = Math.min(1, p.charge + DT / 0.85); }
    else if (own && p.charging && !inp.shoot) { this.shoot(p, aim, p.charge, inp); p.charging = false; p.charge = 0; }
    else if (!own) { p.charging = false; p.charge = 0; }
    if (!didFakeShot && own && (inp.pass || inp.lob) && p.kickCd <= 0 && !p.charging) this.pass(p, aim, inp.lob, inp);
    if (!didFakeShot && inp.skill && p.skillCd <= t && p.stunUntil <= t && this.phase !== "setpiece") {
      const heading = t - p.refAt <= GESTURE.REF_WINDOW + 1e-9 ? p.refHeading : face0;
      this.skillMove(p, inp, heading);
    }
    if (inp.tackle && this.ball.owner !== p.slot) {
      if (this.isKeeper(p) && this.inOwnBox(p)) {
        // gardien dans sa surface : sortie dans les pieds d'un porteur à portée (B3), sinon plongeon
        const c = this.owner(); const reach = 1.6 * Math.min(1.25, teamMul(this, p.team, "keeper"));
        if (c && c.team !== p.team && this.phase === "play" && p.tackleCd <= 0 && p.stunUntil <= t && p.diveUntil <= t && hyp(c.x - p.x, c.z - p.z) < reach) this.keeperClaim(p, c);
        else this.dive(p, inp);
      }
      else if (p.tackleCd <= 0 && p.stunUntil <= t && this.phase !== "setpiece") this.tackle(p, inp);
    }
    if (p.action && p.actionUntil <= t) p.action = "";
  }

  collidePlayers() {
    const ps = this.players;
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
      const a = ps[i], b = ps[j]; const dx = b.x - a.x, dz = b.z - a.z; const d = hyp(dx, dz); const min = PLAYER_R * 2;
      if (d < min && d > 1e-4) {
        const push = (min - d) / 2; const nx = dx / d, nz = dz / d;
        const fa = statOf(a, "Force", this), fb = statOf(b, "Force", this); const wa = fb / (fa + fb), wb = fa / (fa + fb);
        a.x -= nx * push * 2 * wa; a.z -= nz * push * 2 * wa; b.x += nx * push * 2 * wb; b.z += nz * push * 2 * wb;
      }
    }
  }

  // ── Ballon ────────────────────────────────────────────────
  stepBall() {
    const b = this.ball; const o = this.owner();
    if (o) {
      // conduite de balle : le ballon reste devant le pied du porteur
      const off = 0.5 + (activeFx(o, "ballGlue", this) ? -0.1 : 0);
      const tx = o.x + Math.cos(o.facing) * off, tz = o.z + Math.sin(o.facing) * off;
      b.vx = (tx - b.x) / DT * 0.6 + o.vx * 0.4; b.vz = (tz - b.z) / DT * 0.6 + o.vz * 0.4; b.vy = 0;
      b.x += (tx - b.x) * 0.6; b.z += (tz - b.z) * 0.6; b.y = BALL_R;
      // jamais dans une paroi ni au-delà du fond du filet (B4)
      const mouth = Math.abs(b.z) < FIELD.GOAL_HW - BALL_R;
      const xl = mouth ? FIELD.HX + FIELD.GOAL_D - BALL_R : FIELD.HX - BALL_R;
      b.x = clamp(b.x, -xl, xl); b.z = clamp(b.z, -FIELD.HZ + BALL_R, FIELD.HZ - BALL_R);
      if (this.isKeeper(o) && this.inOwnBox(o) && o.holdUntil > this.time) { b.y = 1.0; b.x = clamp(b.x, -FIELD.HX + 0.3, FIELD.HX - 0.3); return; }
      // ballon porté au-delà de la ligne de but : but (le buteur est le porteur ; contre son camp si mauvais côté)
      if (this.phase === "play" && mouth && Math.abs(b.x) > FIELD.HX + BALL_R) {
        b.owner = -1; o.kickCd = 0.3; o.holdUntil = 0; b.vx = o.vx; b.vz = o.vz;
        this.goal(b.x > 0 ? 0 : 1);
      }
      return;
    }
    // vol libre
    const px = b.x, pz = b.z, py = b.y;
    this.applyMagnets();
    const bv = flight(b); if (bv) this.bounceEvt(bv);
    this.ballWalls(px, py, pz);
    if (this.phase === "ended" || this.phase === "goal") return;
    // un ballon qui franchit la ligne ne peut plus être touché par un joueur placé derrière (B4)
    this.touchBall(px, pz, this.goalCrossing(px, py, pz));
    if (this.ball.owner >= 0) return;
    this.checkGoal(px);
  }

  // paramètre (0..1) du segment parcouru où le ballon franchit une ligne de but dans le cadre (1 sinon)
  goalCrossing(px, py, pz) {
    const b = this.ball;
    for (const s of [-1, 1]) {
      if (s * px <= FIELD.HX && s * b.x > FIELD.HX) {
        const f = (FIELD.HX - s * px) / (s * b.x - s * px);
        const z = pz + (b.z - pz) * f, y = py + (b.y - py) * f;
        if (Math.abs(z) < FIELD.GOAL_HW && y < FIELD.GOAL_H) return f;
      }
    }
    return 1;
  }

  // power-up « aimant » : un ballon libre à portée est attiré vers le joueur
  applyMagnets() {
    const b = this.ball; if (b.y > 1.6) return;
    for (const p of this.players) {
      const m = activeFx(p, "magnet", this); if (!m) continue;
      const dx = p.x - b.x, dz = p.z - b.z, d = hyp(dx, dz);
      if (d > (m.radius || 5) || d < 0.3) continue;
      const k = 16 * DT * (1 - d / (m.radius || 5) * 0.5);
      b.vx += dx / d * k; b.vz += dz / d * k;
    }
  }

  bounceEvt(v) { if (v > 2.5 && this.fxRng() < 0.5) this.events.push({ id: this.events.length, t: this.time, type: "BOUNCE", slot: -1, v: Math.round(v) }); }

  ballWalls(px, py, pz) {
    const b = this.ball; const HX = FIELD.HX, HZ = FIELD.HZ; const r = BALL_R + POST_R;
    // montants : point le plus proche du segment parcouru (pas d'effet tunnel, B16) ; barre transversale
    for (const gx of [-HX, HX]) {
      if (Math.abs(px - gx) > 2.5 && Math.abs(b.x - gx) > 2.5 && (px - gx) * (b.x - gx) > 0) continue;
      const sx = b.x - px, sz = b.z - pz, L2 = sx * sx + sz * sz;
      for (const zp of [-FIELD.GOAL_HW, FIELD.GOAL_HW]) {
        // premier contact du ballon (cercle de rayon r) avec le montant le long du segment parcouru
        const ox = px - gx, oz = pz - zp, c = ox * ox + oz * oz - r * r;
        let u = 0;
        if (c > 0) {
          if (L2 < 1e-12) continue;
          const bq = 2 * (sx * ox + sz * oz), disc = bq * bq - 4 * L2 * c; if (disc < 0) continue;
          u = (-bq - Math.sqrt(disc)) / (2 * L2); if (u < 0 || u > 1) continue;
        }
        const cy = py + (b.y - py) * u; if (cy >= FIELD.GOAL_H + BALL_R) continue;
        let nx = px + sx * u - gx, nz = pz + sz * u - zp; const d = hyp(nx, nz);
        if (d > 1e-6) { nx /= d; nz /= d; } else { nx = -Math.sign(b.vx || 1); nz = 0; }
        const vn = b.vx * nx + b.vz * nz; if (vn >= 0) continue;   // s'éloigne déjà du montant
        b.vx -= 1.75 * vn * nx; b.vz -= 1.75 * vn * nz;             // restitution 0,75 sur la composante normale
        b.x = gx + nx * r; b.z = zp + nz * r; b.y = cy;
        this.event("POST", this.ball.last); return;
      }
      const crossed = (px - gx) * (b.x - gx) <= 0 && px !== b.x;
      const f = crossed ? (gx - px) / (b.x - px) : 1;
      const zc = pz + (b.z - pz) * f, yc = py + (b.y - py) * f;
      if ((crossed || Math.abs(b.x - gx) < r) && Math.abs(zc) < FIELD.GOAL_HW && Math.abs(yc - FIELD.GOAL_H) < r) {
        b.vx = -b.vx * 0.6; b.vy = -Math.abs(b.vy) * 0.5 - 1; b.x = px; this.event("POST", this.ball.last, { bar: true }); return;
      }
    }
    const inMouth = Math.abs(b.z) < FIELD.GOAL_HW - BALL_R && b.y < FIELD.GOAL_H - BALL_R;
    if (!inMouth) {
      if (b.x > HX - BALL_R && px <= HX - BALL_R + 0.3) { b.x = HX - BALL_R; b.vx = -Math.abs(b.vx) * 0.7; this.bounceEvt(Math.abs(b.vx)); this.endWall(1); }
      if (b.x < -HX + BALL_R && px >= -HX + BALL_R - 0.3) { b.x = -HX + BALL_R; b.vx = Math.abs(b.vx) * 0.7; this.bounceEvt(Math.abs(b.vx)); this.endWall(-1); }
    }
    if (b.z > HZ - BALL_R) { b.z = HZ - BALL_R; b.vz = -Math.abs(b.vz) * 0.7; this.bounceEvt(Math.abs(b.vz)); }
    if (b.z < -HZ + BALL_R) { b.z = -HZ + BALL_R; b.vz = Math.abs(b.vz) * 0.7; this.bounceEvt(Math.abs(b.vz)); }
    if (b.y > 8) { b.y = 8; b.vy = -Math.abs(b.vy) * 0.3; } // filet de toit de la cage vitrée
    // fond de filet
    for (const gx of [-HX, HX]) {
      const s = Math.sign(gx);
      if (s * b.x > HX + FIELD.GOAL_D - BALL_R) { b.x = gx + s * (FIELD.GOAL_D - BALL_R); b.vx = -b.vx * 0.15; b.vz *= 0.3; }
      if (s * b.x > HX && Math.abs(b.z) > FIELD.GOAL_HW - BALL_R) { b.z = Math.sign(b.z) * (FIELD.GOAL_HW - BALL_R); b.vz = -b.vz * 0.2; }
      if (s * b.x > HX && b.y > FIELD.GOAL_H - BALL_R) { b.y = FIELD.GOAL_H - BALL_R; b.vy = -Math.abs(b.vy) * 0.2; }
    }
  }

  // rebond sur la paroi du fond (hors cadre) côté du but visé : tir manqué
  endWall(side) {
    const ps = this.pendingShot;
    if (ps && Math.sign(this.goalX(ps.team)) === side) this.resolveShot("miss");
  }

  checkGoal(px) {
    const b = this.ball;
    for (const team of [0, 1]) {
      const gx = this.goalX(team); const s = Math.sign(gx);
      if (s * px <= FIELD.HX && s * b.x > FIELD.HX && Math.abs(b.z) < FIELD.GOAL_HW && b.y < FIELD.GOAL_H) return this.goal(team);
    }
  }

  goal(team) {
    this.score[team]++;
    if (this.goldenGoal) this.goldenWinner = team;
    const last = this.ball.last >= 0 ? this.players[this.ball.last] : null;
    const scorer = last && last.team === team ? last : null;
    let assist = -1;
    if (scorer) {
      this.bump(scorer, "goals");
      const prev = this.ball.prev >= 0 ? this.players[this.ball.prev] : null;
      if (prev && prev.team === team && prev.slot !== scorer.slot && this.time - (this.ball.prevT || 0) < 8) { assist = prev.slot; this.bump(prev, "assists"); }
    }
    const kind = this.pendingShot?.kind || "open";
    this.event("GOAL", scorer ? scorer.slot : -1, { team, own: !scorer, assist, score: [...this.score], kind }, scorer ? "but_marque" : null);
    this.pendingShot = null; this.pendingPass = null; // B5
    this.phase = "goal"; this.phaseUntil = this.time + GOAL_PAUSE; this.pendingKick = 1 - team;
  }

  // fin d'un tir en cours : arrêt, contre, but (aucun événement ici) ou tir manqué (MISS)
  resolveShot(res) {
    const ps = this.pendingShot; if (!ps) return;
    this.pendingShot = null;
    if (res === "miss") this.event("MISS", ps.from, {}, "tir_rate");
  }

  // prise de balle / déviation au contact d'un joueur ; tMax : fraction du trajet avant la ligne de but
  touchBall(px = this.ball.x, pz = this.ball.z, tMax = 1) {
    const b = this.ball; let best = null;
    const sx = b.x - px, sz = b.z - pz, sl = sx * sx + sz * sz || 1e-9;
    const pp = this.pendingPass;
    for (const p of this.players) {
      if ((p.stunUntil > this.time && p.diveUntil <= this.time) || p.kickCd > 0.12) continue;
      // le passeur ne reprend pas sa propre passe tout de suite (sauf geste « auto-passe ») : un gardien qui
      // relançait en lob et rattrapait son ballon à la main bouclait indéfiniment (relance « dégagement »)
      if (pp && pp.from === p.slot && !pp.self && this.time - pp.t < 0.5) continue;
      // distance au segment parcouru par le ballon pendant le tick (tirs rapides)
      const t = clamp(((p.x - px) * sx + (p.z - pz) * sz) / sl, 0, 1);
      if (t > tMax + 1e-9) continue; // derrière la ligne franchie : trop tard
      const d = hyp(p.x - (px + sx * t), p.z - (pz + sz * t));
      const keeperHands = this.isKeeper(p) && this.inOwnBox(p);
      const wall = keeperHands ? teamMul(this, p.team, "keeper") : 1; // power-up « mur » : allonge du gardien
      const reachH = keeperHands ? (p.diveUntil > this.time ? 2.4 : 2.1) * Math.min(1.25, wall) : 0.9;
      if (b.y > reachH) continue;
      const ctrl = 0.5 + statOf(p, "Dribble", this) / 99 * 0.25 + statOf(p, "Réflexes", this) / 99 * (keeperHands ? 0.55 : 0.12) + (keeperHands ? 0.25 : 0) + (p.diveUntil > this.time ? 0.9 : 0) + (wall - 1) * 0.9;
      if (d < ctrl && (!best || d < best.d)) best = { p, d, t, keeperHands };
    }
    if (!best) return;
    const p = best.p; const rel = hyp(b.vx - p.vx, b.vz - p.vz);
    const ps = this.pendingShot;
    const shotLive = !!(ps && ps.team !== p.team && this.time - ps.t < SHOT_WINDOW);
    // gardien face à un tir : une seule tentative d'arrêt par tir (Réflexes, vitesse, placement, plongeon)
    if (best.keeperHands && shotLive && rel > 9) {
      ps.tried = ps.tried || {};
      if (ps.tried[p.slot] === false) return;           // déjà battu sur ce tir
      if (ps.tried[p.slot] === undefined) {
        const R = statOf(p, "Réflexes", this); const diving = p.diveUntil > this.time;
        const reach = diving ? 2.1 : 1.0;
        const wall = teamMul(this, p.team, "keeper"); const curling = Math.abs(b.curl) > 3 && ps.curl;
        const pSave = clamp(1.03 - (rel - 12) / 26 * 0.5 - (best.d / reach) * 0.35 + (R - 60) / 100 * 0.6 + (diving ? 0.1 : 0) - (b.y > 1.6 ? 0.1 : 0) + (wall - 1) * 0.6 - (curling ? 0.15 : 0) - (ps.kind === "penalty" ? 0.3 : 0), 0.08, 0.95);
        ps.tried[p.slot] = this.rng() < pSave;
        if (!ps.tried[p.slot]) { this.event("BEATEN", p.slot); return; }
      }
    }
    const limit = best.keeperHands ? 16 + statOf(p, "Réflexes", this) / 99 * 12 : 9 + statOf(p, "Dribble", this) / 99 * 7;
    // issue du tir : arrêt (gardien, tir cadré seulement), contre (joueur de champ adverse), sinon manqué (B14)
    const shotOutcome = () => {
      if (!shotLive) return;
      if (!best.keeperHands) { this.bump(p, "blocks"); this.event("BLOCK", p.slot, { shooter: ps.from }); this.pendingShot = null; }
      else if (ps.onTarget) { this.bump(p, "saves"); this.event("SAVE", p.slot, { shooter: ps.from, ...(ps.kind === "penalty" ? { penalty: true } : {}), ...(rel < limit ? { catch: true } : { parry: true }) }, "arret"); this.pendingShot = null; }
      else this.resolveShot("miss");
    };
    if (rel < limit) {
      shotOutcome();
      this.giveBall(p);
      if (best.keeperHands) { p.holdUntil = this.time + 6; }
    } else {
      // trop rapide : déviation (parade du gardien ou contre), depuis le point de contact
      b.x = px + sx * best.t; b.z = pz + sz * best.t;
      const dl = hyp(b.x - p.x, b.z - p.z) || 1; const nx = (b.x - p.x) / dl, nz = (b.z - p.z) / dl;
      const damp = best.keeperHands ? 0.35 : 0.5;
      const vn = b.vx * nx + b.vz * nz;
      b.vx = (b.vx - 2 * vn * nx) * damp; b.vz = (b.vz - 2 * vn * nz) * damp; b.vy = Math.abs(b.vy) * 0.4 + (best.keeperHands ? 2 : 0.5);
      shotOutcome();
      if (this.pendingShot && this.pendingShot.team !== p.team) this.resolveShot("miss");
      // passe déviée par un adversaire : plus créditée (B6) ; un coéquipier (contrôle manqué) la laisse vivante
      const pp = this.pendingPass;
      if (pp && !pp.self && this.players[pp.from].team !== p.team) pp.deflected = true;
      this.touch(p);
    }
  }

  touch(p) { const b = this.ball; if (b.last !== p.slot) { b.prev = b.last; b.prevT = this.time; b.last = p.slot; } this.bump(p, "touches"); }

  giveBall(p) {
    const b = this.ball; const pp = this.pendingPass;
    if (pp && pp.from !== p.slot && !pp.self) { // une-deux avec la paroi / petit pont : pas une passe
      const passer = this.players[pp.from];
      if (passer.team === p.team) {
        if (!pp.deflected) {
          this.bump(passer, "passesOk");
          this.lastPass = { seq: ++this.passSeq, from: passer.slot, to: p.slot, fromChar: passer.char.id, toChar: p.char.id, team: p.team, t: this.time, d: Math.round(hyp(p.x - pp.x, p.z - pp.z) * 10) / 10, lob: !!pp.lob, through: !!pp.through };
          if (activeFx(passer, "passBoost", this)) p.boostUntil = this.time + 2.5;
        }
      } else { this.bump(p, "interceptions"); this.event("INTERCEPT", p.slot, {}, "tacle_reussi"); }
    }
    if (this.pendingShot) this.resolveShot("miss"); // ballon repris sans arrêt ni contre : tir manqué
    this.pendingPass = null;
    this.touch(p);
    b.owner = p.slot; b.curl = 0;
    p.holdUntil = 0;
    this.lastPoss = p.team;
  }

  release(p) {
    const b = this.ball; b.owner = -1; p.kickCd = 0.3; p.holdUntil = 0; // B10
    b.x = p.x + Math.cos(p.facing) * 0.5; b.z = p.z + Math.sin(p.facing) * 0.5; b.y = Math.max(b.y, 0.11);
  }

  // ── Actions ───────────────────────────────────────────────
  aimAssist(p, aim) {
    const gx = this.goalX(p.team);
    const toGoal = Math.atan2(0 - p.z, gx - p.x);
    let diff = Math.atan2(Math.sin(aim - toGoal), Math.cos(aim - toGoal));
    const dGoal = hyp(gx - p.x, p.z);
    if (Math.abs(diff) < 0.6 && dGoal < 26) {
      // viser l'intérieur du cadre selon la déviation de la visée
      const tz = clamp(Math.tan(diff) * dGoal, -FIELD.GOAL_HW + 0.35, FIELD.GOAL_HW - 0.35);
      return Math.atan2(tz - p.z, gx - p.x);
    }
    return aim;
  }

  // Géométrie, pression et xG d'un tir depuis la position du tireur (avant la frappe).
  shotInfo(p, kind) {
    const gx = this.goalX(p.team); const g = shotGeometry(p.x, p.z, gx);
    let dn = 99; const field = [];
    for (const o of this.players) {
      if (o.team === p.team) continue;
      const d = hyp(o.x - p.x, o.z - p.z); if (d < dn) dn = d;
      if (!this.isKeeper(o)) field.push(o);
    }
    const pressure = pressureOf(dn), blockers = blockersBetween(p, gx, field);
    const skill = (statOf(p, "Finition", this) * 0.7 + statOf(p, "Sang-froid", this) * 0.3) / 100;
    let xgRaw = shotXg({ dist: g.dist, angle: g.angle, pressure, blockers, kind }, skill), xg = xgRaw;
    // xgRaw : chance réelle (sélection des tirs des bots) ; xg : valeur AFFICHÉE, légèrement ajustée par la matrice
    // tactique (xgMod, Manager) — l'avantage tactique mesuré ne doit pas modifier le jeu qui le mesure
    if (kind !== "penalty") { xgRaw = clamp(xgRaw * (activeFx(p, "perfectShot", this) ? 1.15 : 1), 0.01, 0.9); xg = clamp(xgRaw * this.teamCfg[p.team].xgMod, 0.01, 0.9); }
    return { dist: g.dist, angle: g.angle, pressure, blockers, xg, xgRaw };
  }

  // opts (bots uniquement) : { chip: bool, curl: -1..1 }
  shoot(p, aim, charge, opts = null) {
    const b = this.ball;
    const fin = statOf(p, "Finition", this), sf = statOf(p, "Sang-froid", this), force = statOf(p, "Force", this);
    const chip = !p.human && !!opts?.chip, curlIn = !p.human && Number.isFinite(opts?.curl) ? clamp(opts.curl, -1, 1) : 0;
    const near = this.players.filter(o => o.team !== p.team && hyp(o.x - p.x, o.z - p.z) < 2.2).length;
    let press = 1 + near * 0.35 * (1 - sf / 99 * 0.5);
    const sp = this.phase === "setpiece" ? this.setPiece : null;
    if (sp) press *= sp.kind === "penalty" ? 1.35 - sf / 99 * 0.8 : 1.15 - sf / 99 * 0.4; // la pression du face-à-face
    const kind = sp ? sp.kind : "open";
    const info = this.shotInfo(p, kind);
    let dir = p.human ? this.aimAssist(p, aim) : aim; // aide à la visée réservée aux humains (les bots visent eux-mêmes)
    let power = (11 + charge * 17) * (0.82 + force / 99 * 0.33);
    let err = (1 - fin / 99) * 0.16 * press * (1.15 - p.stamina / 100 * 0.3) * (0.5 + charge * 0.7);
    let loft = 0.8 + charge * charge * 4.2 + this.rng() * 0.6;
    let curl = 0;
    if (chip) { power = (8 + 6 * charge) * (0.82 + force / 99 * 0.33); loft = 4.5 + 2 * charge; } // lob par-dessus le gardien
    if (activeFx(p, "perfectShot", this)) { err *= 0.1; power *= 1.2; loft = Math.min(loft, 2.2); this.consumePu(p, "perfectShot"); }
    const ps = activeFx(p, "powerShot", this);
    if (ps) { power *= ps.value || 1.3; curl = (this.rng() < 0.5 ? -1 : 1) * 6; this.consumePu(p, "powerShot"); }
    const cs = activeFx(p, "curlShot", this);
    if (cs) {
      // frappe enveloppée : part vers l'extérieur puis revient dans le cadre (plus dure à arrêter)
      const toward = Math.sign(-p.z) || 1; const dGoal = hyp(this.goalX(p.team) - p.x, p.z); const T = dGoal / power; const k = 0.914;
      curl = (cs.value || 8) * toward * (Math.sign(Math.cos(dir)) || 1);
      const drift = (cs.value || 8) * (T / k - (1 - Math.exp(-k * T)) / (k * k));
      dir -= toward * (Math.sign(Math.cos(dir)) || 1) * Math.min(0.35, drift / Math.max(4, dGoal));
      err *= 0.6; loft = Math.min(loft, 2.4); this.consumePu(p, "curlShot");
    } else if (curlIn && !ps) {
      // frappe brossée choisie par un bot : effet modéré (Finition), visée pré-corrigée de la dérive
      const dGoal = hyp(this.goalX(p.team) - p.x, p.z); const T = dGoal / power; const k = 0.914;
      curl = curlIn * (2 + 3 * fin / 99);
      const drift = Math.abs(curl) * (T / k - (1 - Math.exp(-k * T)) / (k * k));
      dir -= Math.sign(curl) * Math.min(0.35, drift / Math.max(4, dGoal));
      loft = Math.min(loft, 2.4);
    }
    dir += (this.rng() - 0.5) * 2 * err;
    loft += (this.rng() - 0.5) * err * 10;
    this.release(p);
    if (sp) this.endSetPiece();
    b.vx = Math.cos(dir) * power; b.vz = Math.sin(dir) * power; b.vy = Math.max(0.5, loft); b.curl = curl;
    // tir cadré ? (trajectoire intégrée jusqu'à la ligne de but : effet et gravité compris)
    const pred = this.predictShot(p.team);
    const onTarget = pred.onTarget;
    this.bump(p, "shots"); if (onTarget) this.bump(p, "onTarget");
    this.cstat(p).xg += info.xg;
    this.pendingShot = { team: p.team, from: p.slot, t: this.time, onTarget, curl: !!curl, kind, xg: info.xg, tried: {} };
    p.action = "kick"; p.actionUntil = this.time + 0.35;
    const r1 = v => Math.round(v * 10) / 10, r2 = v => Math.round(v * 100) / 100;
    this.event("SHOT", p.slot, { power: Math.round(power), onTarget, x: r1(p.x), z: r1(p.z), dist: r1(info.dist), angle: r2(info.angle), pressure: info.pressure, blockers: info.blockers, xg: r2(info.xg), kind, ...(chip ? { chip: true } : {}), ...(curlIn ? { curl: r2(curlIn) } : {}) });
  }

  // Trajectoire du ballon libre intégrée (sans joueurs ni parois latérales) jusqu'à la ligne de but visée.
  predictShot(team, b = this.ball) {
    const s = Math.sign(this.goalX(team)); const q = { x: b.x, y: b.y, z: b.z, vx: b.vx, vy: b.vy, vz: b.vz, curl: b.curl };
    for (let i = 1; i <= 75; i++) {
      const px = q.x, py = q.y, pz = q.z;
      flight(q);
      if (s * q.x >= FIELD.HX && s * px < FIELD.HX) {
        const f = (FIELD.HX - s * px) / (s * q.x - s * px);
        const zAt = pz + (q.z - pz) * f, yAt = py + (q.y - py) * f;
        return { onTarget: Math.abs(zAt) < FIELD.GOAL_HW && yAt < FIELD.GOAL_H, zAt, yAt, tAt: (i - 1 + f) * DT };
      }
      if (s * q.vx <= 0) break;
    }
    return { onTarget: false, zAt: q.z, yAt: q.y, tAt: null };
  }

  passTarget(p, aim) {
    let best = null; const tol = 0.75 + statOf(p, "Vision", this) / 99 * 0.5; // la Vision trouve des partenaires plus excentrés
    for (const m of this.players) {
      if (m.team !== p.team || m === p) continue;
      const dx = m.x - p.x, dz = m.z - p.z, d = hyp(dx, dz);
      if (d < 1.5) continue;
      const ang = Math.abs(Math.atan2(Math.sin(Math.atan2(dz, dx) - aim), Math.cos(Math.atan2(dz, dx) - aim)));
      if (ang > tol) continue;
      const sc = ang * 3 + d * 0.04;
      if (!best || sc < best.sc) best = { m, sc, d };
    }
    return best;
  }

  // opts (bots uniquement) : { target: {x, z} } = passe dans l'espace (appel en profondeur, lob par-dessus la ligne)
  pass(p, aim, lob, opts = null) {
    const b = this.ball; const perfect = !!activeFx(p, "perfectPass", this);
    const vis = statOf(p, "Vision", this);
    const target = !p.human && opts?.target && Number.isFinite(opts.target.x) && Number.isFinite(opts.target.z) ? opts.target : null;
    const tgt = target ? null : this.passTarget(p, aim);
    let dir = aim, d = 12;
    if (target) { dir = Math.atan2(target.z - p.z, target.x - p.x); d = clamp(hyp(target.x - p.x, target.z - p.z), 2, 40); }
    else if (tgt) {
      const lead = Math.min(0.9, tgt.d / 16) * (0.7 + vis / 99 * 0.45); // anticipation de la course du receveur
      const tx = tgt.m.x + tgt.m.vx * lead, tz = tgt.m.z + tgt.m.vz * lead;
      dir = Math.atan2(tz - p.z, tx - p.x); d = hyp(tx - p.x, tz - p.z);
    }
    let err = (1 - vis / 99) * 0.12 * (1.2 - p.stamina / 100 * 0.3);
    if (perfect) err = 0;
    dir += (this.rng() - 0.5) * 2 * err;
    const setPiece = this.phase === "setpiece";
    this.release(p);
    if (setPiece) this.endSetPiece();
    if (lob) {
      const T = clamp(d / 11, 0.6, 1.6); const v = d / T * (perfect ? 1 : 1 + (this.rng() - 0.5) * err * 2);
      b.vx = Math.cos(dir) * v * 0.93; b.vz = Math.sin(dir) * v * 0.93; b.vy = G * T / 2;
    } else {
      const v = clamp(d * 1.45 + 5, 8, 21) * (perfect ? 1.15 : 1);
      b.vx = Math.cos(dir) * v; b.vz = Math.sin(dir) * v; b.vy = 0.3;
    }
    this.bump(p, "passes");
    this.pendingPass = { from: p.slot, t: this.time, x: p.x, z: p.z, lob: !!lob, through: !!target, setPiece };
    p.action = "pass"; p.actionUntil = this.time + 0.3;
  }

  // Tacle (une seule touche) : debout au contact, glissé si l'on court ou si l'adversaire est un peu loin.
  // Aucun étourdissement du tacleur : seulement un court délai avant le suivant.
  tackle(p, inp) {
    const t = this.time; const o = this.owner(); const tr = activeFx(p, "tackleRange", this);
    const opp = o && o.team !== p.team ? o : null;
    const dO = opp ? hyp(opp.x - p.x, opp.z - p.z) : 99;
    const slide = !!(inp.sprint || p.sprinting || (dO > 1.45 && dO < 3.2));
    const reach = (slide ? 2.3 : 1.35) * (tr ? tr.value || 1.5 : 1);
    p.tackleCd = slide ? 0.9 : 0.5; p.action = slide ? "tackle" : "poke"; p.actionUntil = t + (slide ? 0.5 : 0.3);
    if (slide) { // élan vers l'adversaire s'il est à portée, sinon droit devant
      const dir = opp && dO < reach * 1.3 ? Math.atan2(opp.z - p.z, opp.x - p.x) : p.facing; const s = 7 + statOf(p, "Vitesse", this) / 99 * 1.5;
      p.vx = Math.cos(dir) * s; p.vz = Math.sin(dir) * s; p.facing = dir;
    }
    if (!opp) {
      // tacle sur ballon libre : dégagement
      const b = this.ball; if (this.ball.owner < 0 && hyp(b.x - p.x, b.z - p.z) < reach * 0.7 && b.y < 0.6) { this.touch(p); b.vx = Math.cos(p.facing) * 9; b.vz = Math.sin(p.facing) * 9; b.vy = 1; }
      return;
    }
    if (dO > reach) return; // raté, sans étourdissement
    let pr = clamp(0.44 + (statOf(p, "Tacle", this) - statOf(opp, "Dribble", this)) / 100 * 0.9 + (statOf(p, "Force", this) - statOf(opp, "Force", this)) / 100 * 0.25
      + (statOf(p, "Réflexes", this) - 60) / 100 * 0.08 + (slide ? 0.06 : 0), 0.12, 0.9);
    if (activeFx(p, "sureTackle", this)) { pr = 1; this.consumePu(p, "sureTackle"); }
    if (p.feintedUntil > t) pr *= 0.5;                                   // défenseur mis dans le vent
    if (opp.dodgeUntil > t) pr *= 1 - opp.dodge;                          // geste technique en cours
    if (activeFx(opp, "tackleImmune", this)) pr = 0;
    if (this.isKeeper(opp) && this.inOwnBox(opp) && opp.holdUntil > t) pr = 0;
    if (this.rng() < pr) {
      this.bump(p, "tackles");
      const b = this.ball; this.release(opp); opp.kickCd = 0.5; opp.stunUntil = t + 0.3;
      if (slide) { this.touch(p); b.vx = Math.cos(p.facing) * 6; b.vz = Math.sin(p.facing) * 6; b.vy = 0.4; } else this.giveBall(p); // tacle debout : une seule touche (B14)
      p.shootLock = true;
      this.event("TACKLE", p.slot, { victim: opp.slot, slide }, "tacle_reussi");
    } else if (pr > 0 && (dO < 1.25 || (slide && dO < 2))) {
      // faute : plus fréquente en glissé et par derrière, rare pour les bons défenseurs ; un tacle glissé manqué
      // peut faucher le porteur jusqu'à 2 m (moins souvent qu'au contact)
      const behind = Math.cos(opp.facing) * (p.x - opp.x) + Math.sin(opp.facing) * (p.z - opp.z) < -0.3 * dO;
      if (this.rng() < (slide ? 0.32 : 0.16) * (dO < 1.25 ? 1 : 0.6) * this.foulFactor(p) * this.teamCfg[p.team].foulMul * (behind ? 1.6 : 1)) this.foul(p, opp, slide ? "slide" : "tackle");
    }
  }

  // Sortie du gardien dans les pieds d'un porteur adverse, dans sa surface (B3) : Réflexes contre Dribble.
  keeperClaim(p, opp) {
    const t = this.time; const d = hyp(opp.x - p.x, opp.z - p.z);
    let pr = clamp(0.45 + (statOf(p, "Réflexes", this) - statOf(opp, "Dribble", this)) / 100 * 0.8 + (hyp(opp.vx, opp.vz) < 2 ? 0.1 : 0) - (opp.dodgeUntil > t ? 0.25 : 0), 0.12, 0.85);
    if (activeFx(opp, "tackleImmune", this)) pr = 0;
    if (this.rng() < pr) {
      this.release(opp); opp.kickCd = 0.5; opp.stunUntil = t + 0.3;
      this.giveBall(p); p.holdUntil = t + 6; p.tackleCd = 0.6;
      p.action = "dive"; p.actionUntil = t + 0.4; p.diveDir = Math.sign(opp.z - p.z) || 1;
      this.bump(p, "tackles");
      this.event("TACKLE", p.slot, { victim: opp.slot, smother: true }, "tacle_reussi");
      return true;
    }
    this.dive(p, { mx: 0, mz: Math.sign(this.ball.z - p.z) || 1 }); // raté : plongeon vers le ballon
    if (pr > 0 && d < 1.0 && this.rng() < 0.14 * this.foulFactor(p) * this.teamCfg[p.team].foulMul) this.foul(p, opp, "tackle");
    return false;
  }

  // Discipline : plus les caractéristiques défensives sont élevées, moins on commet de fautes
  foulFactor(p) {
    const def = statOf(p, "Tacle", this) * 0.6 + statOf(p, "Sang-froid", this) * 0.3 + statOf(p, "Vision", this) * 0.1;
    return clamp(1.4 - def / 99 * 1.05, 0.3, 1.3);
  }

  // Pressing : tentative de récupération au contact, moins efficace qu'un tacle mais bien plus propre
  pressSteal(p, o) {
    const t = this.time; p.pressCd = t + 0.55;
    const atk = statOf(p, "Tacle", this) * 0.55 + statOf(p, "Force", this) * 0.2 + statOf(p, "Vitesse", this) * 0.1 + statOf(p, "Réflexes", this) * 0.15;
    const dfn = statOf(o, "Dribble", this) * 0.6 + statOf(o, "Force", this) * 0.25 + statOf(o, "Sang-froid", this) * 0.15;
    let pr = clamp(0.16 + (atk - dfn) / 100 * 0.6, 0.04, 0.42);
    if (o.dodgeUntil > t) pr *= 1 - o.dodge;
    if (activeFx(o, "tackleImmune", this) || (this.isKeeper(o) && this.inOwnBox(o) && o.holdUntil > t)) pr = 0;
    p.action = "press"; p.actionUntil = t + 0.25;
    if (this.rng() < pr) {
      this.bump(p, "tackles");
      this.release(o); o.kickCd = 0.4; this.giveBall(p); p.shootLock = true;
      this.event("TACKLE", p.slot, { victim: o.slot, press: true }, "tacle_reussi");
    } else if (pr > 0 && this.rng() < 0.012 * this.foulFactor(p) * this.teamCfg[p.team].foulMul) this.foul(p, o, "press");
  }

  // ── Fautes, coups francs et penaltys (pas de cartons) ──
  foul(p, o, kind) {
    this.bump(p, "fouls");
    this.event("FOUL", p.slot, { victim: o.slot, kind }, "faute");
    const gx = this.ownGoalX(p.team); // but défendu par le fautif
    const inBox = Math.abs(o.x - gx) < FIELD.BOX_D && Math.abs(o.z) < FIELD.BOX_HW;
    this.startSetPiece(inBox ? "penalty" : "freekick", o);
  }

  // tireur désigné : le joueur fauché (Arène) ou le meilleur frappeur de champ (Manager, « best »)
  takerFor(fouled) {
    if (this.teamCfg[fouled.team].penaltyTaker !== "best") return fouled;
    const score = q => 0.6 * statOf(q, "Finition", this) + 0.4 * statOf(q, "Sang-froid", this);
    let best = null, bs = -1;
    for (const q of this.players) if (q.team === fouled.team && !this.isKeeper(q)) { const v = score(q); if (v > bs) { best = q; bs = v; } }
    if (!best || (!this.isKeeper(fouled) && score(fouled) >= bs - 6)) return fouled; // le joueur fauché garde le ballon s'il frappe presque aussi bien
    return best;
  }

  startSetPiece(kind, fouled) {
    const t = this.time; const team = fouled.team; const gx = this.goalX(team); const s = Math.sign(gx);
    let x = clamp(fouled.x, -FIELD.HX + 1, FIELD.HX - 1), z = clamp(fouled.z, -FIELD.HZ + 1, FIELD.HZ - 1);
    if (kind === "penalty") { x = gx - s * PEN_D; z = 0; }
    const taker = this.takerFor(fouled);
    this.setPiece = { kind, team, taker: taker.slot, x, z, readyAt: t + 1.2, until: t + (kind === "penalty" ? 9 : 8) };
    this.phase = "setpiece"; this.pendingShot = null; this.pendingPass = null;
    for (const q of this.players) { q.charging = false; q.charge = 0; q.diveUntil = 0; q.stunUntil = 0; q.vx = 0; q.vz = 0; q.feintedUntil = 0; }
    // tireur derrière le ballon, face au but
    taker.facing = Math.atan2(0 - z, gx - x);
    Object.assign(this.ball, { x, y: BALL_R, z, vx: 0, vy: 0, vz: 0, owner: taker.slot, last: taker.slot, curl: 0 });
    this.lastPoss = team;
    this.placeTaker(taker);
    const defs = this.players.filter(q => q.team !== team);
    if (kind === "penalty") {
      const k = defs.find(q => this.isKeeper(q)); if (k) { k.x = gx - s * 0.4; k.z = 0; k.facing = s > 0 ? Math.PI : 0; }
      for (const q of this.players) if (q !== taker && q !== k && Math.abs(q.x - gx) < FIELD.BOX_D + 1.2) q.x = gx - s * (FIELD.BOX_D + 1.6);
    } else {
      // mur de deux joueurs si le coup franc est dangereux
      const dGoal = hyp(gx - x, z);
      if (dGoal < 18) {
        const wallers = defs.filter(q => !this.isKeeper(q)).sort((a, c) => hyp(a.x - x, a.z - z) - hyp(c.x - x, c.z - z)).slice(0, 2);
        const ang = Math.atan2(0 - z, gx - x); const px = -Math.sin(ang), pz = Math.cos(ang);
        wallers.forEach((q, i) => { const off = (i - 0.5) * 0.85; q.x = x + Math.cos(ang) * FK_DIST + px * off; q.z = z + Math.sin(ang) * FK_DIST + pz * off; q.facing = ang + Math.PI; });
        this.setPiece.wall = wallers.map(q => ({ slot: q.slot, x: q.x, z: q.z }));
      }
    }
    this.holdSetPiece();
    this.event(kind === "penalty" ? "PENALTY" : "FREEKICK", taker.slot, { x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10, ...(taker !== fouled ? { fouled: fouled.slot } : {}) });
  }

  placeTaker(p) { const sp = this.setPiece; p.x = sp.x - Math.cos(p.facing) * 0.5; p.z = sp.z - Math.sin(p.facing) * 0.5; p.vx = 0; p.vz = 0; }

  // Mouvements pendant un coup de pied arrêté ; renvoie false si le joueur ne peut pas encore agir.
  setPieceMove(p, inp) {
    const sp = this.setPiece;
    if (p.slot === sp.taker) {
      // le tireur oriente sa frappe (visée ou direction), sans bouger le ballon
      const m = hyp(inp.mx, inp.mz);
      if (m > 0.2) p.facing = Math.atan2(inp.mz, inp.mx); else if (inp.aimFace) p.facing = inp.aim;
      this.placeTaker(p);
      return this.time >= sp.readyAt;
    }
    // penalty : le gardien peut plonger (anticiper) dès que le tireur est prêt
    if (sp.kind === "penalty" && this.isKeeper(p) && p.team !== sp.team && inp.tackle && this.time >= sp.readyAt) this.dive(p, inp);
    return false; // les autres se placent seulement
  }

  // Distances réglementaires : adversaires à 4,5 m (coup franc), tout le monde hors de la surface (penalty)
  holdSetPiece() {
    const sp = this.setPiece; if (!sp) return;
    const gx = this.goalX(sp.team), s = Math.sign(gx);
    for (const q of this.players) {
      if (q.slot === sp.taker) continue;
      if (sp.kind === "penalty") {
        if (this.isKeeper(q) && q.team !== sp.team) { if (q.diveUntil <= this.time) { q.x = gx - s * 0.4; q.z = clamp(q.z, -FIELD.GOAL_HW + 0.3, FIELD.GOAL_HW - 0.3); } continue; }
        if (Math.abs(q.x - gx) < FIELD.BOX_D + 1.2) q.x = gx - s * (FIELD.BOX_D + 1.2);
        const d = hyp(q.x - sp.x, q.z - sp.z); if (d < 4) { const k = 4 / (d || 1); q.x = sp.x + (d ? (q.x - sp.x) * k : -s * 4); q.z = sp.z + (q.z - sp.z) * (d ? k : 1); }
      } else if (q.team !== sp.team) {
        const d = hyp(q.x - sp.x, q.z - sp.z);
        if (d < FK_DIST) { const k = FK_DIST / (d || 1); q.x = sp.x + (d ? (q.x - sp.x) * k : -s * FK_DIST); q.z = sp.z + (q.z - sp.z) * (d ? k : 1); }
      }
    }
  }

  endSetPiece() { if (this.phase === "setpiece") { this.phase = "play"; this.setPiece = null; } }

  // Délai écoulé : le tireur joue automatiquement (penalty : frappe, coup franc : passe)
  autoTakeSetPiece() {
    const sp = this.setPiece; const p = this.players[sp.taker];
    if (this.ball.owner !== sp.taker) { this.endSetPiece(); return; }
    if (sp.kind === "penalty") this.shoot(p, p.facing, 0.6); else this.pass(p, p.facing, false);
  }

  // ── Gestes techniques (efficacité = Dribble) ──────────────
  // Direction du stick par rapport au cap de référence (classifyGesture) : aucune → feinte de corps ;
  // vers l'arrière → roulette ; de côté → crochet ; vers l'avant → passement de jambes, ou petit pont
  // (défenseur devant ET sprint maintenu ou défenseur à l'arrêt) ; vers une paroi proche → une-deux avec
  // la paroi ; dos à une paroi → appui mural (aussi sans ballon). Un seul événement SKILL par geste.
  skillMove(p, inp, heading = p.facing, forcedMove = null) {
    const t = this.time; const q = statOf(p, "Dribble", this) / 99; const own = this.ball.owner === p.slot;
    const m = hyp(inp.mx || 0, inp.mz || 0); const ix = m > 0.2 ? inp.mx / m : 0, iz = m > 0.2 ? inp.mz / m : 0;
    const wall = this.nearWall(p);
    const ahead = own ? this.defenderAhead(p, heading) : null;
    const move = forcedMove || classifyGesture({ own, stick: { x: inp.mx || 0, z: inp.mz || 0 }, heading, wall, ahead: ahead ? { speed: hyp(ahead.vx, ahead.vz) } : null, sprint: !!inp.sprint });
    if (!move) return;
    if (!own) { this.wallKick(p, ix, iz, wall, q); this.event("SKILL", p.slot, { move: "wallkick", ok: true, beat: -1 }); return; } // appui mural sans ballon
    const rel = m > 0.2 ? wrap(Math.atan2(iz, ix) - heading) : 0;
    let ok = true, beat = -1;
    const dodge = (dur, base) => { p.dodgeUntil = t + dur; p.dodge = clamp(base + q * 0.45, 0, 0.92); };
    const burst = (ang, s) => { p.vx += Math.cos(ang) * s; p.vz += Math.sin(ang) * s; };
    switch (move) {
      case "cut": { const side = Math.sign(rel) || 1; burst(heading + side * Math.PI / 2, 4 + q * 3); dodge(0.4, 0.3); p.diveDir = -side; break; }
      case "elastico": { // virgule (flip-flap) : fouetté extérieur-intérieur explosif, très efficace contre le défenseur proche
        const side = Math.sign(rel) || 1;
        const opp = this.nearestOpp(p, 3.6);
        if (opp && this.rng() < 0.48 + q * 0.42 - (statOf(opp, "Réflexes", this) - 60) / 220) {
          opp.feintedUntil = t + 0.35 + q * 0.4; beat = opp.slot;
        }
        burst(heading + side * 1.15, 5.2 + q * 3.2); dodge(0.45, 0.42); p.dashUntil = t + 0.25; p.diveDir = -side; break;
      }
      case "rainbow": { // coup du sombrero (arc-en-ciel) : lob par-dessus la tête + accélération pour reprendre derrière
        this.release(p); const b = this.ball;
        const spd = 6.4 + q * 2.4;
        b.vx = Math.cos(heading) * spd; b.vz = Math.sin(heading) * spd; b.vy = 5.4 + q * 1.2;
        this.pendingPass = { from: p.slot, t, self: true };
        const opp = this.nearestOpp(p, 3.4);
        if (opp && this.rng() < 0.45 + q * 0.4) { opp.feintedUntil = t + 0.45 + q * 0.3; beat = opp.slot; }
        p.facing = heading; burst(heading, 4.8 + q * 2.6); dodge(0.42, 0.35); p.boostUntil = t + 0.7; break;
      }
      case "fakeshot": { // feinte de frappe : annule l'armé, met dans le vent les défenseurs proches et change brusquement d'appui
        let bd = 99;
        for (const o of this.players) {
          if (o.team === p.team) continue; const d = hyp(o.x - p.x, o.z - p.z);
          if (d < 4.2 && this.rng() < 0.52 + q * 0.38 - (statOf(o, "Réflexes", this) - 60) / 220) {
            o.feintedUntil = t + 0.4 + q * 0.4; if (d < bd) { bd = d; beat = o.slot; }
          }
        }
        const side = m > 0.2 ? (Math.sign(rel) || 1) : (this.rng() < 0.5 ? 1 : -1);
        burst(heading + side * 1.25, 4.2 + q * 2.6); dodge(0.42, 0.38); p.diveDir = -side; break;
      }
      case "feint": { // les défenseurs proches sont mis dans le vent, on repart du côté opposé au plus proche
        const opp = this.nearestOpp(p, 3.5); let bd = 99;
        for (const o of this.players) {
          if (o.team === p.team) continue; const d = hyp(o.x - p.x, o.z - p.z);
          if (d < 3.5 && this.rng() < 0.4 + q * 0.45 - (statOf(o, "Réflexes", this) - 60) / 200) { o.feintedUntil = t + 0.25 + q * 0.35; if (d < bd) { bd = d; beat = o.slot; } }
        }
        ok = beat >= 0; // réussie seulement si un défenseur a été mis dans le vent
        const side = opp ? -Math.sign(Math.cos(heading) * (opp.z - p.z) - Math.sin(heading) * (opp.x - p.x)) || 1 : 1;
        burst(heading + side * 0.8, 2.5 + q * 2.5); dodge(0.35, 0.2); p.diveDir = -side; break;
      }
      case "roulette": { // 360° ballon au pied : très dur à tacler, puis relance dans la direction voulue
        p.spinUntil = t + 0.45; dodge(0.5, 0.4);
        const ang = Math.atan2(iz, ix); p.facing = ang; burst(ang, 3 + q * 2.5); break;
      }
      case "stepover": { // passement de jambes : petite accélération et défenseur face à soi déstabilisé
        const opp = this.nearestOpp(p, 3);
        if (opp && this.rng() < 0.35 + q * 0.4) { opp.feintedUntil = t + 0.2 + q * 0.3; beat = opp.slot; }
        burst(heading, 2 + q * 2); dodge(0.3, 0.2); p.diveDir = this.rng() < 0.5 ? 1 : -1; break;
      }
      case "nutmeg": { // petit pont : le ballon passe entre les jambes du défenseur
        const d = ahead;
        ok = this.rng() < clamp(0.25 + q * 0.55 - (statOf(d, "Réflexes", this) - 60) / 200 - (statOf(d, "Tacle", this) - 60) / 300, 0.08, 0.9);
        p.facing = heading;
        if (ok) {
          this.release(p); const b = this.ball; b.vx = Math.cos(heading) * 7; b.vz = Math.sin(heading) * 7; b.vy = 0.15;
          this.pendingPass = { from: p.slot, t, self: true }; d.feintedUntil = t + 0.7; d.kickCd = 0.5; burst(heading, 4 + q * 2); beat = d.slot;
        } else { this.release(p); this.giveBall(d); this.event("INTERCEPT", d.slot, {}, "tacle_reussi"); }
        break;
      }
      case "wallpass": { // une-deux avec la paroi : frappe contre le mur, le ballon revient devant soi
        const tx = -wall.nz, tz = wall.nx; const along = Math.sign(tx * Math.cos(heading) + tz * Math.sin(heading)) || 1;
        const aimX = p.x - wall.nx * wall.d + tx * along * (2.5 + q * 1.5), aimZ = p.z - wall.nz * wall.d + tz * along * (2.5 + q * 1.5);
        const dir = Math.atan2(aimZ - p.z, aimX - p.x) + (this.rng() - 0.5) * 2 * (1 - q) * 0.12 * (1.2 - statOf(p, "Vision", this) / 99 * 0.4);
        const v = 11 + q * 4; this.release(p); const b = this.ball; b.vx = Math.cos(dir) * v; b.vz = Math.sin(dir) * v; b.vy = 0.3;
        this.pendingPass = { from: p.slot, t, self: true }; p.boostUntil = t + 1; p.facing = Math.atan2(tz * along, tx * along); break;
      }
      case "wallkick": this.wallKick(p, ix, iz, wall, q); break; // sa propre recharge et son action (un seul SKILL, B2)
    }
    if (move !== "wallkick") {
      p.skillCd = t + 1.5 - q * 0.6 + (move === "roulette" || move === "nutmeg" || move === "rainbow" ? 0.4 : move === "elastico" ? 0.2 : 0);
      const actDur = move === "rainbow" ? 0.52 : move === "roulette" ? 0.45 : move === "elastico" ? 0.42 : move === "fakeshot" || move === "stepover" ? 0.38 : 0.35;
      p.action = move; p.actionUntil = t + actDur;
    }
    if (ok && beat >= 0) this.bump(p, "dribbles"); // dribble = geste réussi qui élimine un défenseur (événement DRIBBLE)
    this.event("SKILL", p.slot, { move, ok, beat }, ok ? "dribble_reussi" : null);
  }

  // Appui mural : le joueur prend appui sur la paroi pour rebondir (esquive, relance). N'émet pas d'événement.
  wallKick(p, ix, iz, wall, q) {
    const t = this.time; const tx = -wall.nz, tz = wall.nx;
    const along = (p.vx * tx + p.vz * tz) || (ix * tx + iz * tz) || 1;
    const sAlong = Math.sign(along) * Math.min(6, Math.abs(along) * 1.1 + 1.5);
    const push = 4 + q * 2.5;
    const wallSide = Math.sign(Math.cos(p.facing) * wall.nz - Math.sin(p.facing) * wall.nx) || 1; // paroi à droite (+1) ou à gauche
    p.vx = tx * sAlong + wall.nx * push; p.vz = tz * sAlong + wall.nz * push; p.facing = Math.atan2(p.vz, p.vx); p.diveDir = wallSide;
    p.dodgeUntil = t + 0.35; p.dodge = clamp(0.25 + q * 0.4, 0, 0.8); p.dashUntil = t + 0.25;
    p.skillCd = t + 1.2 - q * 0.4; p.action = "wallkick"; p.actionUntil = t + 0.4;
  }

  // paroi la plus proche (hors bouche de but) : distance et normale vers l'intérieur du terrain
  nearWall(p) {
    let w = FIELD.HZ - p.z <= FIELD.HZ + p.z ? { d: FIELD.HZ - p.z, nx: 0, nz: -1 } : { d: FIELD.HZ + p.z, nx: 0, nz: 1 };
    if (Math.abs(p.z) > FIELD.GOAL_HW + 0.5) {
      if (FIELD.HX - p.x < w.d) w = { d: FIELD.HX - p.x, nx: -1, nz: 0 };
      if (FIELD.HX + p.x < w.d) w = { d: FIELD.HX + p.x, nx: 1, nz: 0 };
    }
    return w;
  }
  nearestOpp(p, r) { let best = null; for (const o of this.players) { if (o.team === p.team) continue; const d = hyp(o.x - p.x, o.z - p.z); if (d < r && (!best || d < best.d)) best = { o, d }; } return best?.o || null; }
  defenderAhead(p, heading = p.facing) {
    for (const o of this.players) {
      if (o.team === p.team) continue; const dx = o.x - p.x, dz = o.z - p.z, d = hyp(dx, dz);
      if (d < 2.4 && Math.abs(wrap(Math.atan2(dz, dx) - heading)) < 0.6) return o;
    }
    return null;
  }

  dive(p, inp) {
    if (p.diveUntil > this.time || p.tackleCd > 0) return;
    const b = this.ball;
    const dirZ = inp.mz ? Math.sign(inp.mz) : Math.sign((b.z + b.vz * 0.3) - p.z) || 1;
    const reflex = statOf(p, "Réflexes", this);
    const s = 4.5 + reflex / 99 * 4.5;
    p.vx = (inp.mx || 0) * 2; p.vz = dirZ * s; p.diveUntil = this.time + 0.55; p.diveDir = dirZ;
    p.stunUntil = this.time + 0.9; p.tackleCd = 1.2; p.action = "dive"; p.actionUntil = this.time + 0.9;
  }

  activatePowerUp(p, k = 0) {
    const u = p.pus[k]; if (!u || u.cd > this.time || this.phase !== "play" && this.phase !== "kickoff") return false;
    const fx = u.def.arena; const t = this.time;
    if ((fx.effect === "shockwave" || fx.effect === "freezeNearest") && this.phase !== "play") return false; // pas pendant le coup d'envoi
    // joueurs protégés : « patch » anti-vol actif (B7), ou gardien tenant le ballon dans sa surface
    const shielded = q => !!activeFx(q, "tackleImmune", this) || (this.isKeeper(q) && this.inOwnBox(q) && q.holdUntil > t && this.ball.owner === q.slot);
    u.until = t + fx.duration; u.cd = t + fx.cooldown;
    this.bump(p, "powerups");
    const extra = { pu: u.def.id, effect: fx.effect, k };
    switch (fx.effect) {
      case "teamStamina": for (const q of this.players) if (q.team === p.team) q.stamina = Math.min(q.energy ?? 100, q.stamina + fx.value); break;
      case "teamAura": this.auras.push({ kind: "mind", team: p.team, until: u.until, value: fx.value }); break;
      case "teamSpeed": this.auras.push({ kind: "speed", team: p.team, until: u.until, value: fx.value || 1.1 }); break;
      case "keeperWall": this.auras.push({ kind: "keeper", team: p.team, until: u.until, value: fx.value || 1.4 }); break;
      case "slowAura": this.slows.push({ team: p.team, until: u.until, value: fx.value, radius: fx.radius, get x() { return p.x; }, get z() { return p.z; } }); break;
      case "dash": { // élan explosif dans la direction du regard
        const v = fx.value || 8, base = hyp(p.vx, p.vz) * 0.5;
        p.vx = Math.cos(p.facing) * (base + v); p.vz = Math.sin(p.facing) * (base + v); p.dashUntil = t + 0.35;
        break;
      }
      case "shockwave": { // onde de choc : repousse et étourdit les adversaires proches
        const hit = [];
        for (const q of this.players) {
          if (q.team === p.team || shielded(q)) continue;
          const dx = q.x - p.x, dz = q.z - p.z, d = hyp(dx, dz) || 0.01;
          if (d > (fx.radius || 4)) continue;
          q.vx += dx / d * 7; q.vz += dz / d * 7; q.stunUntil = Math.max(q.stunUntil, t + (fx.value || 0.8));
          if (this.ball.owner === q.slot) { this.release(q); const b = this.ball; b.vx = dx / d * 4; b.vz = dz / d * 4; b.vy = 1; }
          hit.push(q.slot);
        }
        extra.hit = hit; break;
      }
      case "freezeNearest": { // gel : l'adversaire le plus proche est immobilisé (et lâche le ballon)
        let best = null;
        for (const q of this.players) { if (q.team === p.team || shielded(q)) continue; const d = hyp(q.x - p.x, q.z - p.z); if (d <= (fx.radius || 6) && (!best || d < best.d)) best = { q, d }; }
        if (best) {
          const q = best.q; q.stunUntil = Math.max(q.stunUntil, t + (fx.value || 1.5)); q.vx *= 0.2; q.vz *= 0.2;
          if (this.ball.owner === q.slot) { this.release(q); q.kickCd = 0.6; }
          extra.victim = q.slot;
        }
        break;
      }
    }
    // récupération d'énergie (fatigue de match ; sans effet quand la fatigue est désactivée)
    if (u.def.healStamina) for (const q of this.players) if (q.team === p.team) q.energy = Math.min(100, q.energy + u.def.healStamina);
    // malus adverses. Manager (opponentDebuffs) : ceux du power-up (debuffOpponents), dans le rayon de l'aura de
    // ralentissement (suit le lanceur), sinon pour toute l'équipe adverse, comme au Labo Tactique. Arène : seulement
    // le malus historique de l'aura de ralentissement (Sang-froid −8), limité à son rayon (B9).
    const deb = this.opponentDebuffs ? u.def.debuffOpponents : fx.effect === "slowAura" ? ARENA_AURA_MALUS : null;
    if (deb) {
      const radius = fx.effect === "slowAura" ? fx.radius || 0 : 0;
      this.debuffs.push({ team: p.team, until: u.until, buffs: deb, radius, get x() { return p.x; }, get z() { return p.z; } });
      extra.debuff = this.players.filter(q => q.team !== p.team && (!radius || hyp(q.x - p.x, q.z - p.z) < radius)).map(q => q.slot);
    }
    this.event("POWERUP", p.slot, extra, "power_up");
    return true;
  }

  // fin anticipée d'un power-up « à usage unique » (tir parfait, tacle assuré…)
  consumePu(p, effect) { for (const u of p.pus) if (u.until > this.time && u.def.arena.effect === effect) u.until = Math.min(u.until, this.time + 0.05); }

  checkFirewalls() {
    const o = this.owner(); if (!o) return;
    if (activeFx(o, "tackleImmune", this) || (this.isKeeper(o) && this.inOwnBox(o) && o.holdUntil > this.time)) return; // B7
    for (const p of this.players) {
      if (p.team === o.team) continue;
      const fw = activeFx(p, "firewall", this); if (!fw) continue;
      if (hyp(p.x - o.x, p.z - o.z) < (fw.radius || 3)) {
        this.release(o); o.kickCd = 0.6;
        const b = this.ball; const d = hyp(p.x - b.x, p.z - b.z) || 1;
        b.vx = (p.x - b.x) / d * 5; b.vz = (p.z - b.z) / d * 5; b.vy = 1.2;
        this.event("FIREWALL", p.slot, { victim: o.slot });
        return;
      }
    }
  }

  finish() {
    this.phase = "ended";
    this.pendingShot = null; this.pendingPass = null;
    const r = this.ratings();
    this.event("END", -1, { score: [...this.score], mvp: r.mvp, ...(this.goldenGoal ? { goldenGoal: true } : {}), ...(this.shootout ? { shootout: this.shootout } : {}) });
  }

  ratings() {
    const res = this.players.map((p, i) => {
      const s = this.stats[i]; const won = Math.sign(this.score[p.team] - this.score[1 - p.team]);
      const conceded = this.score[1 - p.team];
      let r = 6 + s.goals * 1.1 + s.assists * 0.7 + s.onTarget * 0.15 + s.saves * 0.35 + s.tackles * 0.2 + s.passesOk * 0.04 - s.fouls * 0.15 + won * 0.4;
      if (this.isKeeper(p)) r -= conceded * 0.25;
      return Math.round(clamp(r, 3, 10) * 10) / 10;
    });
    let mvp = 0; res.forEach((r, i) => { if (r > res[mvp]) mvp = i; });
    return { ratings: res, mvp };
  }

  // ── Vue réseau compacte ──────────────────────────────────
  snapshot() {
    const r2 = v => Math.round(v * 100) / 100;
    const b = this.ball; const cd = u => (u ? Math.max(0, r2(u.cd - this.time)) : 0);
    return {
      k: this.tick, t: r2(this.time), ph: this.phase, h: this.half, c: Math.ceil(this.clock()), s: [...this.score],
      ...(this.goldenGoal ? { gg: 1 } : {}),
      ...(this.shootout ? { so: this.shootout } : {}),
      sp: this.setPiece ? { k: this.setPiece.kind, tm: this.setPiece.team, x: r2(this.setPiece.x), z: r2(this.setPiece.z), p: this.setPiece.taker, r: Math.max(0, r2(this.setPiece.until - this.time)) } : null,
      b: [r2(b.x), r2(b.y), r2(b.z), r2(b.vx), r2(b.vy), r2(b.vz), b.owner],
      // p : [x, z, vx, vz, regard, endurance, drapeaux, charge, action, recharge PU1, sens du plongeon, recharge PU2, PU actifs (bits)]
      //     + [énergie de match] seulement quand la fatigue de match est active (Manager) : l'Arène garde ses 13 champs
      p: this.players.map(p => { const act = p.pus.reduce((m, u, i) => m | (u.until > this.time ? 1 << i : 0), 0); const row = [r2(p.x), r2(p.z), r2(p.vx), r2(p.vz), r2(p.facing), Math.round(p.stamina),
        (p.sprinting ? 1 : 0) | (p.stunUntil > this.time ? 2 : 0) | (p.diveUntil > this.time ? 4 : 0) | (act ? 8 : 0) | (p.charging ? 16 : 0) | (p.holdUntil > this.time ? 32 : 0) | (p.callUntil > this.time ? 64 : 0) | (p.dashUntil > this.time ? 128 : 0) | (p.pressing ? 256 : 0) | (p.feintedUntil > this.time ? 512 : 0),
        r2(p.charge), p.action, cd(p.pus[0]), p.diveDir, cd(p.pus[1]), act];
        if (this.fatigue) row.push(Math.round(p.energy));
        return row; }),
    };
  }
}

// Modificateurs de caractéristiques « propres » (synergies) : seules les 9 caractéristiques, valeurs finies.
function cleanMods(o) {
  const out = {};
  if (o && typeof o === "object") for (const k of ALL_ATTRS) if (Number.isFinite(o[k])) out[k] = clamp(o[k], -30, 30);
  return out;
}

// Changement de joueur : meilleur coéquipier à contrôler (jamais un autre humain).
// Porteur du ballon s'il est piloté par un bot, sinon le joueur de champ le mieux placé par rapport au ballon
// (en défense, bonus à ceux placés entre le ballon et notre but).
export function bestSwitchTarget(sim, fromSlot, exclude = null) {
  const me = sim.players[fromSlot]; if (!me) return -1;
  const b = sim.ball; const owner = sim.owner();
  const cands = sim.players.filter(q => q.team === me.team && q !== me && !q.human && !exclude?.has(q.slot));
  if (!cands.length) return -1;
  if (owner && owner.team === me.team && cands.includes(owner)) return owner.slot;
  const field = cands.filter(q => !sim.isKeeper(q)); const pool = field.length ? field : cands;
  const ownX = sim.ownGoalX(me.team); const bx = b.x + b.vx * 0.4, bz = b.z + b.vz * 0.4;
  let best = null;
  for (const q of pool) {
    let sc = hyp(q.x - bx, q.z - bz);
    if (owner && owner.team !== me.team && Math.abs(q.x - ownX) < Math.abs(bx - ownX)) sc -= 2.5;
    if (!best || sc < best.sc) best = { q, sc };
  }
  return best ? best.q.slot : -1;
}
