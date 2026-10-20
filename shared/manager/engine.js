// ═══════════════════════════════════════════════════════════════
// Moteur de match Manager — façade sur le moteur physique de l'Arène (D-002 « un seul moteur », W-055).
// Les 10 scientifiques sont joués par la simulation de l'Arène (ArenaSim, 30 pas/s) et le cerveau des
// joueurs virtuels (ArenaBrain, niveau expert, sans power-ups autonomes : c'est le manager qui les déclenche).
// Le manager agit par commandes (stratégie, formation, power-up, remplacement, causerie), appliquées aux
// limites de tick et journalisées : même graine + même journal ⇒ même match.
// Unités Manager conservées : 1 tick = 0,1 s de jeu (3 pas de simulation) ; `time` = chrono de jeu
// (il s'arrête pendant les arrêts de jeu, comme l'Arène) ; terrain 100 × 60 (1 unité = 0,4 m).
// Fautes : coups francs et penaltys, aucun carton (Vision §3).
// ═══════════════════════════════════════════════════════════════
import { getPlayer, sanitizeLoadout, withStats, getPowerUp, FORMATIONS, STRATEGY_BY_ID, STRATEGIES, TEAM_TALK_BY_ID } from "../data/content.js";
import { synergyBonus, activeSynergies } from "../data/enrichment.js";
import { ArenaSim, statOf } from "../action/sim.js";
import { ArenaBrain } from "../action/bot.js";
import { FATIGUE } from "../action/tactics.js";
import { TACTICS_MATRIX, deriveMatchup } from "./tactics-matrix.js";
import { translateEvent, ballView, setPieceView, SIDES, toUnitsX, toUnitsY } from "./translate.js";
import { buildReport, computeRatings, mvpOf, teamStats, possessionPct } from "./report.js";

export const TICKS_PER_SEC = 10;
export const DEFAULT_HALF_TICKS = 1200;           // 2 × 120 s de jeu (affichées « 40 minutes »)
export const TICKS_PER_MIN = 60;                  // horloge affichée : 1 minute = 60 ticks
export const STEPS_PER_TICK = 3;                  // 1 tick = 3 pas de simulation à 30 Hz
const MAX_SUBS = 3;
const MAX_QUEUE = 64;
export const ROOM = "room"; // auteur des réglages de la salle dans le journal (control)

// Matrice tactique MESURÉE (tactics-matrix.js) : multiplicateur affiché (▲/▼, aide). Elle ne change plus
// le résultat d'un match : seulement un léger ajustement de l'xG affiché (±15 % au plus, xgModOf).
export const MATCHUP = deriveMatchup(TACTICS_MATRIX);
export const matchupFactor = (a, d) => MATCHUP[a]?.[d] ?? 1;
export const xgModOf = (own, opp) => Math.max(0.85, Math.min(1.15, 1 + 0.25 * (matchupFactor(own, opp) - 1)));

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const hyp = Math.hypot;

export class ManagerEngine {
  /**
   * @param {{home: TeamSetup, away: TeamSetup, seed?: number, halfTicks?: number, halftimeTicks?: number, brainLevel?: string}} o
   * TeamSetup = { name, colors, crest, lineup: string[5] (0 = gardien), bench: string[], formation, strategy, loadouts?: { id: [puId, puId] }, stats?: { id: répartition } }
   */
  constructor(o) {
    this.seed = o.seed ?? 1;
    this.halfTicks = o.halfTicks || DEFAULT_HALF_TICKS;
    this.maxTime = this.halfTicks * 2;
    this.halftimeTicks = o.halftimeTicks ?? 60;
    this.phaseTimer = 0;
    this.events = []; this.queue = []; this.cmdLog = []; this.xgTimeline = [];
    this.pl = Object.create(null); this.teams = {};
    this.steps = 0; this.subStep = 0; this.over = false; this.evRead = 0; this.lastKeySeq = -1; this.puLog = [];
    const slots = [];
    for (const side of SIDES) {
      const s = o[side];
      const lineup = s.lineup.slice(0, 5);
      const t = this.teams[side] = {
        side, name: s.name || (side === "home" ? "Domicile" : "Extérieur"), colors: s.colors || ["#00F0FF", "#0A0A12"], crest: s.crest || "🧬",
        lineup, bench: (s.bench || []).filter(id => !lineup.includes(id)).slice(0, 3), used: [],
        formation: FORMATIONS[s.formation] ? s.formation : "2-2", strategy: STRATEGY_BY_ID[s.strategy] || STRATEGIES[0],
        subsLeft: MAX_SUBS, synergy: {}, synergies: [], talk: null,
      };
      for (const id of [...lineup, ...t.bench]) {
        const p = withStats(getPlayer(id), s.stats?.[id]); if (!p) throw new Error("Joueur inconnu : " + id); // répartition du manager
        const loadout = sanitizeLoadout(id, s.loadouts?.[id]); // 2 power-ups emportés
        const onPitch = lineup.includes(id);
        const eng = this; // énergie de match (fatigue) : celle de la simulation tant que le joueur est sur le terrain
        this.pl[id] = { id, p, side, pus: loadout.map(getPowerUp), loadout, alloc: s.stats?.[id], onPitch, slot: onPitch ? lineup.indexOf(id) : null, minutes: 0, conceded: 0, rating: 6, lastEnergy: 100,
          get stamina() { const q = eng.simPlayer(this.id); return q ? q.energy : this.lastEnergy; } };
      }
      this.refreshSynergy(side);
      for (const id of lineup) slots.push({ charId: id, loadout: this.pl[id].loadout, stats: s.stats?.[id] });
    }
    const teamCfg = side => { const t = this.teams[side]; return { formation: t.formation, strategy: t.strategy.id, synergy: t.synergy, penaltyTaker: "best", xgMod: xgModOf(t.strategy.id, this.teams[this.opp(side)].strategy.id) }; };
    this.sim = new ArenaSim({ slots, seed: this.seed, halfSeconds: this.halfTicks / TICKS_PER_SEC, halftime: "hold", fatigue: true, opponentDebuffs: true, teams: SIDES.map(teamCfg) });
    this.brain = new ArenaBrain(this.sim, o.brainLevel || "hard", { manager: true });
    // score et statistiques d'équipe lus dans la simulation (compatibilité : teams[side].score / .stats)
    for (const side of SIDES) Object.defineProperties(this.teams[side], {
      score: { get: () => this.sim.score[this.teamOf(side)], enumerable: true },
      stats: { get: () => teamStats(this, side), enumerable: false },
    });
    this.translate();
  }

  // ── Accès ─────────────────────────────────────────────────
  get time() { return Math.floor(this.sim.playClock * TICKS_PER_SEC + 1e-6); }
  set time(v) { this.sim.playClock = v / TICKS_PER_SEC; }                     // tests / fin forcée
  get half() { return this.sim.half; }
  get phase() { return this.over || this.sim.phase === "ended" ? "ended" : this.sim.phase; }
  set phase(v) {                                                               // tests : « play » lève la mi-temps tenue
    if (v === "play" && this.sim.phase === "halftime") this.sim.startSecondHalf();
    else if (v === "play" && this.sim.phase !== "ended") this.sim.phase = "play";
  }
  get score() { return [...this.sim.score]; }
  get ball() { const b = ballView(this.sim); return { x: b.x, y: b.y, owner: b.o, kind: b.k }; }
  opp(side) { return side === "home" ? "away" : "home"; }
  teamOf(side) { return SIDES.indexOf(side); }
  onPitch(side) { return [...this.teams[side].lineup]; }
  keeperOf(side) { return this.teams[side].lineup[0]; }
  rosterOf(side) { const t = this.teams[side]; return [...t.lineup, ...t.used, ...t.bench]; }
  slotOf(id) { const e = this.pl[id]; return e && e.onPitch ? this.teamOf(e.side) * 5 + e.slot : -1; }
  simPlayer(id) { const s = this.slotOf(id); return s >= 0 ? this.sim.players[s] : null; }
  eventTick() { return Math.min(this.time, this.half === 1 ? this.halfTicks : this.maxTime); }

  refreshSynergy(side) {
    const t = this.teams[side];
    const players = t.lineup.map(getPlayer).filter(Boolean);
    t.synergy = synergyBonus(players);
    t.synergies = activeSynergies(players).map(s => s.id);
  }

  // Caractéristique effective (même calcul que l'Arène : base + stratégie + synergies + causerie + power-ups
  // − malus adverses, puis fatigue) ; remplaçant : base + modificateurs d'équipe.
  attr(id, key) {
    const q = this.simPlayer(id); if (q) return statOf(q, key, this.sim);
    const e = this.pl[id]; if (!e) return 50;
    return clamp((e.p.attributs[key] ?? 50) + (this.sim.teamMods[this.teamOf(e.side)]?.[key] || 0), 1, 99);
  }

  // Power-ups actifs des joueurs sur le terrain (ordre d'activation ; les malus subis n'y figurent pas, B11)
  get activePU() {
    const out = [];
    for (const a of this.puLog) {
      const q = this.simPlayer(a.pid); const u = q?.pus.find(x => x.def.id === a.puId);
      if (u && u.until > this.sim.time && u.since === a.since) out.push({ pid: a.pid, puId: a.puId, side: a.side, dur: a.dur, until: this.time + Math.ceil((u.until - this.sim.time) * TICKS_PER_SEC - 1e-6) });
    }
    return out;
  }
  // scientifiques adverses actuellement sous un malus (debuffOpponents)
  get activeDebuffs() {
    const out = []; const ds = this.sim.debuffs;
    if (ds?.length) for (const q of this.sim.players) if (ds.some(d => d.team !== q.team && d.until > this.sim.time && (!d.radius || hyp(d.x - q.x, d.z - q.z) < d.radius))) out.push(q.char.id);
    return out;
  }
  // recharge par power-up : tick du chrono où il redevient disponible
  get cooldowns() {
    const out = Object.create(null);
    for (const q of this.sim.players) for (const u of q.pus) if (u.cd > this.sim.time) out[u.def.id] = this.time + Math.ceil((u.cd - this.sim.time) * TICKS_PER_SEC - 1e-6);
    return out;
  }
  // power-up activable maintenant ? (phase de jeu, recharge, déjà actif) — utilisé par le manager virtuel
  canActivate(side, pid, puId) {
    const e = this.pl[pid]; const q = this.simPlayer(pid);
    if (!e || e.side !== side || !q || this.over) return false;
    const k = Math.max(0, q.pus.findIndex(u => u.def.id === puId)); const u = q.pus[k]; if (!u) return false;
    const ph = this.sim.phase, fx = u.def.arena?.effect;
    if (ph !== "play" && ph !== "kickoff") return false;
    if ((fx === "shockwave" || fx === "freezeNearest") && ph !== "play") return false;
    return u.cd <= this.sim.time && u.until <= this.sim.time;
  }

  // Situation de jeu vue par une équipe (manager virtuel : déclencher un power-up au bon moment).
  situation(side) {
    const sim = this.sim, team = this.teamOf(side), o = sim.owner(), b = sim.ball;
    const players = Object.create(null); let eSum = 0, eMin = 100, n = 0;
    let nearOpp = null, nearOppD = 1e9;
    for (const q of sim.players) {
      if (q.team !== team) continue;
      let dOpp = 1e9, crowd = 0;
      for (const r of sim.players) if (r.team !== team) { const d = hyp(r.x - q.x, r.z - q.z); if (d < dOpp) dOpp = d; if (d < 4) crowd++; }
      const dBall = hyp(b.x - q.x, b.z - q.z);
      const dCarrier = o && o.team !== team ? hyp(o.x - q.x, o.z - q.z) : null;
      const keeper = sim.isKeeper(q);
      players[q.char.id] = { dBall, dOpp, crowd, dCarrier, keeper, carrier: o === q, energy: q.energy, goalDist: hyp(sim.goalX(team) - q.x, q.z) };
      if (!keeper) { eSum += q.energy; n++; eMin = Math.min(eMin, q.energy); }
      if (dCarrier != null && !keeper && dCarrier < nearOppD) { nearOppD = dCarrier; nearOpp = q.char.id; }
    }
    const u = team === 0 ? b.x + 20 : 20 - b.x; // distance du ballon à notre ligne de but (m)
    return { phase: sim.phase, own: !!o && o.team === team, theirs: !!o && o.team !== team, loose: !o, carrier: o ? o.char.id : null,
      ballU: u, threatDist: o && o.team !== team ? hyp(sim.ownGoalX(team) - o.x, o.z) : null, nearestToCarrier: nearOpp, nearestToCarrierD: nearOpp ? nearOppD : null,
      teamEnergy: n ? eSum / n : 100, minEnergy: eMin, players };
  }

  // ── Commandes (appliquées au tick suivant ⇒ rejouables) ──
  command(side, cmd) { if (this.queue.length < MAX_QUEUE) this.queue.push({ side, ...cmd }); } // file bornée (pause, abus)

  applyQueue() { const q = this.queue; this.queue = []; for (const c of q) this.applyCommand(c); }

  applyCommand(c) {
    const ok = this.execCommand(c);
    if (c && typeof c === "object") this.cmdLog.push([this.steps, c.side, { ...c }, ok]);
    this.translate();
    return ok;
  }

  // Réglages de la salle (pas des commandes de manager : aucun client ne peut les envoyer) qui changent le
  // déroulé du match : ils sont journalisés eux aussi (côté ROOM) pour que graine + journal rejouent un match
  // réellement joué en salle. { type: "halftimeTicks", ticks } : durée des prochaines mi-temps (vitesse de lecture) ;
  // { type: "halftimeLeft", ticks } : mi-temps en cours écourtée à `ticks` au plus (causeries choisies).
  // Appliqués immédiatement, entre deux pas ; seul ce qui change est journalisé.
  control(c) {
    const ticks = Math.round(Number(c?.ticks));
    if (!Number.isFinite(ticks) || ticks < 0 || this.over) return false;
    if (c.type === "halftimeTicks") { if (ticks === this.halftimeTicks) return false; this.halftimeTicks = ticks; }
    else if (c.type === "halftimeLeft") { if (this.sim.phase !== "halftime" || this.phaseTimer <= ticks) return false; this.phaseTimer = ticks; }
    else return false;
    this.cmdLog.push([this.steps, ROOM, { type: c.type, ticks }, true]);
    return true;
  }

  execCommand(c) {
    const t = c && this.teams[c.side]; if (!t || this.phase === "ended") return false;
    const team = this.teamOf(c.side);
    switch (c.type) {
      case "strategy": {
        const s = STRATEGY_BY_ID[c.id]; if (!s) return false;
        if (s.id === t.strategy.id) return true; // inchangée : aucun événement (B9)
        t.strategy = s; this.sim.setTeamTactic(team, { strategy: s.id });
        this.refreshXgMods();
        this.pushEvent({ t: this.eventTick(), type: "STRATEGY", side: c.side, pid: null, pid2: null, strat: s.id });
        return true;
      }
      case "formation": {
        if (typeof c.id !== "string" || !FORMATIONS[c.id]) return false;
        if (c.id === t.formation) return true;
        t.formation = c.id; return this.sim.setFormation(team, c.id);
      }
      case "powerup": return this.activatePowerUp(c.side, c.pid, c.pu);
      case "sub": return this.substitute(c.side, c.out, c.in);
      case "talk": { // causerie : uniquement à la mi-temps, une fois
        const talk = TEAM_TALK_BY_ID[c.id]; if (!talk || this.phase !== "halftime" || t.talk) return false;
        t.talk = talk; this.sim.setTeamTactic(team, { talk: talk.id });
        if (talk.stamina) this.sim.addEnergy(team, FATIGUE.coffee);
        this.pushEvent({ t: this.eventTick(), type: "TALK", side: c.side, pid: null, pid2: null, talk: talk.id });
        return true;
      }
      default: return false;
    }
  }

  refreshXgMods() {
    for (const side of SIDES) this.sim.setTeamTactic(this.teamOf(side), { xgMod: xgModOf(this.teams[side].strategy.id, this.teams[this.opp(side)].strategy.id) });
  }

  // puId : l'un des 2 power-ups emportés (le premier par défaut) ; effet Arène + bonus (sim.activatePowerUp)
  activatePowerUp(side, pid, puId) {
    const e = this.pl[pid]; const q = this.simPlayer(pid);
    if (!e || e.side !== side || !q || this.over) return false;
    let k = q.pus.findIndex(u => u.def.id === puId); if (k < 0) k = 0;
    const u = q.pus[k]; if (!u || u.cd > this.sim.time || u.until > this.sim.time) return false;
    if (!this.sim.activatePowerUp(q, k)) return false;
    u.since = this.sim.time;
    this.puLog.push({ pid, puId: u.def.id, side, since: u.since, dur: Math.round(u.def.arena.duration * TICKS_PER_SEC) });
    if (this.puLog.length > 64) this.puLog = this.puLog.filter(a => { const r = this.simPlayer(a.pid)?.pus.find(x => x.def.id === a.puId); return r && r.until > this.sim.time; });
    this.translate(); // événement POWERUP visible immédiatement
    return true;
  }

  substitute(side, outId, inId) {
    const t = this.teams[side]; const o = this.pl[outId]; const i = this.pl[inId];
    if (this.over || !o || !i || o.side !== side || i.side !== side || !o.onPitch || !t.bench.includes(inId) || t.subsLeft <= 0) return false;
    const idx = t.lineup.indexOf(outId); const slot = this.teamOf(side) * 5 + idx;
    o.lastEnergy = this.sim.players[slot].energy;
    this.sim.substitute(slot, { charId: inId, loadout: i.loadout, stats: i.alloc });
    this.brain.forget(slot);
    t.lineup[idx] = inId; t.bench = t.bench.filter(id => id !== inId); t.used.push(outId);
    o.onPitch = false; o.slot = null; i.onPitch = true; i.slot = idx;
    t.subsLeft--;
    this.refreshSynergy(side); this.sim.setTeamTactic(this.teamOf(side), { synergy: t.synergy });
    this.pushEvent({ t: this.eventTick(), type: "SUB", side, pid: inId, pid2: outId });
    return true;
  }

  // ── Événements ────────────────────────────────────────────
  pushEvent(ev) { this.events.push(ev); return ev; }
  translate() {
    const E = this.sim.events;
    while (this.evRead < E.length) { const ev = translateEvent(this, E[this.evRead++]); if (ev) this.pushEvent(ev); }
  }

  // ── Boucle ────────────────────────────────────────────────
  // Un pas de simulation (unité de la salle) ; renvoie false une fois le match terminé.
  step() {
    if (this.over) return false;
    // fin du temps réglementaire (ou fin forcée : tests, salle), sauf si la simulation joue encore la fin de la
    // 2e période : tir ou coup franc en l'air (prolongation B15 : un penalty de la dernière seconde va au bout, B5)
    // ou phase de but (célébration, ralenti) ; la simulation siffle alors elle-même la fin (sim.step() → false).
    if (this.time >= this.maxTime && this.sim.phase !== "halftime" && !this.simEnding()) { this.finishNow(); return false; }
    if (this.subStep === 0 && this.queue.length) this.applyQueue();                                     // limite de tick
    this.subStep = (this.subStep + 1) % STEPS_PER_TICK; this.steps++;
    if (this.sim.phase === "halftime") {
      this.sim.step(); // les joueurs ralentissent, l'horloge de la sim avance (vue 3D)
      if (this.subStep === 0 && --this.phaseTimer <= 0) { this.sim.startSecondHalf(); this.translate(); }
      return true;
    }
    const c0 = this.sim.playClock;
    this.brain.update();
    const running = this.sim.step();
    const dTicks = (this.sim.playClock - c0) * TICKS_PER_SEC;
    if (dTicks > 0) for (const side of SIDES) for (const id of this.teams[side].lineup) this.pl[id].minutes += dTicks / TICKS_PER_MIN;
    this.translate();
    if (!running) { this.finishNow(); return false; }
    return true;
  }

  // la simulation termine elle-même la 2e période (prolongation en cours ou but à célébrer)
  simEnding() { const s = this.sim; return s.half === 2 && (s.phase === "goal" || (s.phase === "play" && s.inGrace())); }

  // 1 tick = 0,1 s de jeu (3 pas) ; false une fois le match terminé.
  tick() { for (let i = 0; i < STEPS_PER_TICK; i++) if (!this.step()) return false; return true; }

  forceEnd() { if (this.sim.phase === "halftime") this.sim.startSecondHalf(); this.time = this.maxTime; }

  finishNow() {
    if (this.over) return;
    if (this.sim.phase !== "ended") this.sim.finish();
    this.translate();
    for (const side of SIDES) for (const id of this.teams[side].lineup) this.pl[id].lastEnergy = this.simPlayer(id)?.energy ?? this.pl[id].lastEnergy;
    computeRatings(this);
    this.over = true;
  }

  mvp() { return mvpOf(this); }

  // Rejoue un match à partir de sa composition, de sa graine et de son journal (commandes des managers et
  // réglages de la salle).
  static replay(setup, cmdLog, { maxSteps = 1e6 } = {}) {
    const e = new ManagerEngine(setup);
    let i = 0; const log = [...cmdLog].sort((a, b) => a[0] - b[0]);
    while (e.steps < maxSteps) {
      while (i < log.length && log[i][0] <= e.steps) { const [, side, cmd] = log[i++]; if (side === ROOM) e.control(cmd); else e.applyCommand({ ...cmd, side }); }
      if (!e.step()) break;
    }
    return e;
  }

  // ── Vues ──────────────────────────────────────────────────
  clock() { return Math.floor(this.time / TICKS_PER_MIN); }

  // Instantané C2 (terrain 2D, tableau de bord) + instantané brut de l'Arène (vue 3D) ; ts = vitesse de lecture,
  // pt = horloge de lecture de la salle (s), quand elle est fournie (vue 3D : temps de présentation exact) ;
  // arena = false : sans l'instantané brut (personne ne regarde la vue 3D : bande passante).
  snapshot({ ts = 1, pt = null, arena = true } = {}) {
    const sim = this.sim; const p = {};
    for (const q of sim.players) p[q.char.id] = [Math.round(toUnitsX(q.x) * 10) / 10, Math.round(toUnitsY(q.z) * 10) / 10, Math.round(q.energy), Math.round(q.stamina)];
    const cd = this.cooldowns, cdl = {}; // durée totale de recharge (ticks), seulement pour les power-ups en recharge
    for (const q of sim.players) for (const u of q.pus) if (cd[u.def.id] != null) cdl[u.def.id] = Math.round(u.def.arena.cooldown * TICKS_PER_SEC);
    const live = SIDES.map(s => { const st = teamStats(this, s); return [st.shots, st.onTarget, Math.round(st.xg * 10) / 10]; });
    return {
      t: this.time, max: this.maxTime, half: this.half, phase: this.phase, ts, ...(Number.isFinite(pt) ? { pt: Math.round(pt * 1000) / 1000 } : {}),
      score: [...sim.score],
      ball: ballView(sim),
      p, pu: this.activePU.map(a => ({ pid: a.pid, id: a.puId, until: a.until, dur: a.dur })), debuff: this.activeDebuffs,
      cd: { ...cd }, cdl,
      poss: possessionPct(sim), live,
      teams: Object.fromEntries(SIDES.map(s => { const t = this.teams[s]; return [s, { talk: t.talk?.id || null, lineup: [...t.lineup], bench: [...t.bench], strategy: t.strategy.id, formation: t.formation, subsLeft: t.subsLeft, synergies: t.synergies }]; })),
      sp: setPieceView(sim),
      ...(arena ? { arena: sim.snapshot() } : {}),
    };
  }

  possessionPct() { return possessionPct(this.sim); }
  report() { return buildReport(this); }
}

// Aide : simuler un match complet sans rendu (tests, calibration). Voir estimate.js pour les matchs de fond.
export function simulateMatch(setup, { seed = 1, onTick } = {}) {
  const eng = new ManagerEngine({ ...setup, seed });
  const limit = eng.maxTime * 5 + 2000; let guard = 0;
  while (eng.tick() && guard++ < limit) onTick?.(eng);
  if (!eng.over) eng.finishNow();
  return eng;
}
