// Son d'UN match (W-058, intégration vague 2) : événements du moteur unique (shared/action/sim.js) et instantanés
// → effets sonores, sifflets de l'arbitre, directeur de foule (8 couches) et position d'écoute. Un seul
// propriétaire par match : l'Arène (arenaView.js) en crée un ; le Manager (MatchView.jsx) en crée un et le passe à
// la vue 3D (`createArenaView(…, { audio })`) — corrige B1 (une seule chaîne de sons, une seule foule).
//
// Parties pures (testées sous Node) : planEvent (événement → actions), crowdInput (instantané → tension, équipe
// qui attaque, phase, coup de pied arrêté), phaseCue (changement de phase → coup de sifflet), touchCues (passes,
// contrôles et rebonds au sol déduits des instantanés : le moteur n'émet pas d'événement de passe).
//
// ── API d'intégration ─────────────────────────────────────────────────────────────────────────────────────
//   const audio = createMatchAudio({ teamOf: slot => slots[slot]?.team, cueDelayMs });  // moteur unique de l'appli (loader.js)
//                            cueDelayMs : retard des sons de contact DÉDUITS des instantanés (passe, contrôle). 0 (défaut)
//                            si les événements arrivent avec leur instantané (avant ou en même temps que frame()) ;
//                            = délai d'interpolation du rendu si les événements sont rejoués à l'instant de rendu
//                            (W-057 A4) : le son déduit tombe alors avec l'image, et il est ANNULÉ si une frappe (tir,
//                            tacle, interception…) arrive pendant ce délai — sinon chaque tir serait précédé d'un
//                            « pass » parasite et chaque tacle d'un « trap » (le porteur change avant l'événement)
//   audio.event(ev)          chaque événement du moteur ; dédoublonné par `id:type` → deux chemins qui livrent le
//                            même événement (vue 3D + vue 2D du Manager) ne le jouent qu'une fois
//   audio.frame(snap, { listener })   à chaque image ou instantané : phase (coup de sifflet du coup d'envoi),
//                            foule, sons de contact ; listener = { x, z, fx, fz } (caméra : position au sol et
//                            direction de regard) ou { x, z, yaw } pour le panoramique
//   audio.setMenu(bool)      étouffement (menu pause, pause du Manager) ; audio.setReplay(bool) filtre « télé »
//   audio.replayEvent(ev)    pendant un ralenti : rejoue uniquement l'effet sonore (ni foule, ni dédoublonnage)
//   audio.unlock()           à brancher sur le premier geste (idempotent)
//   audio.dispose()          fin de vue : la foule s'éteint si plus aucun match ne la tient, touche M retirée
//
// Module LÉGER (importable depuis le paquet initial, ex. MatchView.jsx via ManagerRoomPage) : le moteur n'est pas
// importé statiquement mais obtenu par loader.js. Tant qu'il n'est pas chargé, createMatchAudio renvoie un objet de
// même API qui garde les derniers événements (DEFERRED_EVENTS_MAX, ≤ DEFERRED_EVENT_MS), la dernière image, l'état
// du menu / du ralenti et la demande de déverrouillage, puis les rejoue sur le vrai son du match.

import { loadAudio, audioLoaded } from "./loader.js";

export const HX = 20, GOAL_HW = 2.5;          // shared/action/sim.js FIELD (test d'égalité)
export const TOUCH_GUARD_MS = 260;             // pas de son de contact déduit juste après un événement de frappe
export const PASS_MIN_SPEED = 4;               // m/s : en dessous, le ballon est simplement lâché
export const PENALTY_WHISTLE_MS = 900;         // long coup de sifflet après le geste vers le point de penalty
export const SEEN_MAX = 4000;
export const MAX_CUE_DELAY_MS = 500;
export const FOUL_PAIR_S = 0.25;               // FOUL et le FREEKICK qu'elle donne : même pas de simulation
const OLE_MOVES = new Set(["roulette", "nutmeg", "stepover", "cut"]);
const STRIKES = new Set(["SHOT", "SAVE", "TACKLE", "INTERCEPT", "POST", "GOAL", "BLOCK", "FIREWALL", "SKILL", "BOUNCE"]);
export const REPLAY_IDS = new Set(["kick", "pass", "trap", "bounce", "glass", "post", "net", "save", "tackle", "skill", "powerUp"]);

const fin = v => typeof v === "number" && Number.isFinite(v);
const clamp01 = v => (fin(v) ? Math.min(1, Math.max(0, v)) : 0);
const tm = v => (v === 0 || v === 1 ? v : -1);
export const defaultTeamOf = s => (Number.isInteger(s) && s >= 0 && s < 10 ? (s < 5 ? 0 : 1) : -1);
// but attaqué par une équipe (sim.goalX : l'équipe 0 attaque x = +HX)
export const goalXOf = team => (team === 0 ? HX : team === 1 ? -HX : 0);

// ── Événement → actions (pur) ─────────────────────────────────────────────────────────────────────────────
// ctx : { posOf(slot) → {x, z} | null, ball: {x, z} | null, teamOf(slot), foulAt: temps de la dernière FOUL jouée | null }
// actions : { play: id, o } | { react: kind, o } | { later: ms, play: id, o } | { end: true } | { missIfPending: o }
export function planEvent(ev, ctx = {}) {
  if (!ev || typeof ev !== "object" || ev.local || typeof ev.type !== "string") return [];
  const teamOf = typeof ctx.teamOf === "function" ? s => tm(ctx.teamOf(s)) : defaultTeamOf;
  const posOf = s => { const p = typeof ctx.posOf === "function" && Number.isInteger(s) && s >= 0 ? ctx.posOf(s) : null; return p && fin(p.x) && fin(p.z) ? { x: p.x, z: p.z } : null; };
  const ballAt = ctx.ball && fin(ctx.ball.x) && fin(ctx.ball.z) ? { x: ctx.ball.x, z: ctx.ball.z } : null;
  const at = s => posOf(s) || ballAt || {};
  const team = tm(fin(ev.team) ? ev.team : teamOf(ev.slot));
  const other = team >= 0 ? 1 - team : -1;
  const out = [];
  const play = (id, o = {}) => out.push({ play: id, o });
  const react = (kind, o = {}) => out.push({ react: kind, o });
  switch (ev.type) {
    case "GOAL": {
      const gx = goalXOf(team);
      play("goal");
      play("net", { k: 1, ...(team >= 0 ? { x: gx, z: ballAt ? Math.max(-GOAL_HW, Math.min(GOAL_HW, ballAt.z)) : 0 } : {}) });
      react("goal", { team });
      if (ev.own && other >= 0) react("whistles", { team: other, strength: 0.6 }); // c.s.c. : le camp fautif siffle
      break;
    }
    case "SHOT": {
      const p = clamp01((fin(ev.power) ? ev.power : 20) / 30);
      play("kick", { power: Math.max(0.45, p), ...at(ev.slot) });
      react("shot", { team, strength: ev.onTarget === false ? 0.45 + 0.25 * p : 0.55 + 0.45 * p });
      break;
    }
    case "SAVE":
      play("save", { kind: ev.parry ? "parry" : "catch", ...at(ev.slot) });
      react("save", { team: other, strength: ev.parry ? 0.85 : 0.7 }); // « ooh » des supporters du tireur
      break;
    case "BLOCK": play("trap", at(ev.slot)); react("miss", { team: other, strength: 0.5 }); break;
    case "MISS": out.push({ missIfPending: { team } }); break; // tir sans suite (moteur v2) : « aww » s'il n'a pas déjà eu lieu
    case "TACKLE":
      if (ev.smother) { play("save", { kind: "catch", ...at(ev.slot) }); break; }
      play("tackle", { kind: ev.slide ? "slide" : ev.press ? "press" : "poke", ...at(ev.slot) });
      if (ev.slide) react("applause", { team, strength: 0.25 });
      break;
    case "INTERCEPT": play("trap", at(ev.slot)); break;
    case "FOUL": {
      const vt = fin(ev.victim) ? teamOf(ev.victim) : other;
      play("whistle", { kind: "foul" });
      react("foul", { team: vt });
      break;
    }
    case "PENALTY": out.push({ later: PENALTY_WHISTLE_MS, play: "whistle", o: { kind: "penalty" } }); break; // FOUL a déjà sifflé
    // sifflé par FOUL (même pas de simulation, juste avant) ; sans faute (mise en situation de l'entraînement,
    // ArenaRoom.drill → startSetPiece) : coup de sifflet de la faute, comme avant l'intégration
    case "FREEKICK": if (!(fin(ev.t) && fin(ctx.foulAt) && Math.abs(ev.t - ctx.foulAt) <= FOUL_PAIR_S)) play("whistle", { kind: "foul" }); break;
    case "POST": play("post", { bar: !!ev.bar, ...(ballAt || at(ev.slot)) }); react("post", { team }); break;
    case "BOUNCE": play("glass", { k: clamp01((fin(ev.v) ? ev.v : 3) / 10), ...(ballAt || {}) }); break; // parois vitrées de la cage
    case "POWERUP": play("powerUp", { effect: typeof ev.effect === "string" ? ev.effect : undefined, ...at(ev.slot) }); react("applause", { team, strength: 0.2 }); break;
    case "FIREWALL": play("powerUp", { effect: "firewall", ...at(ev.slot) }); break;
    case "SKILL":
      play("skill", { move: typeof ev.move === "string" ? ev.move : undefined, ok: ev.ok !== false, ...at(ev.slot) });
      if (ev.ok !== false && OLE_MOVES.has(ev.move)) react("ole", { team });
      break;
    case "HALFTIME": play("whistle", { kind: "halftime" }); react("applause", { strength: 0.7 }); break;
    case "SECOND_HALF": react("applause", { strength: 0.4 }); break; // le coup d'envoi siffle au passage en jeu
    case "END": play("whistle", { kind: "end" }); out.push({ end: true }); break;
    case "SUB": react("sub", { team: tm(ev.team ?? (ev.side === "home" ? 0 : ev.side === "away" ? 1 : -1)) }); break; // Manager
    default: break;
  }
  return out;
}

// ── Instantané → entrée du directeur de foule (pur) ──────────────────────────────────────────────────────
// snap = sim.snapshot() : { ph, sp: { k, tm } | null, b: [x, y, z, vx, vy, vz, porteur], p: [[…, drapeaux(6)…]] }
export function crowdInput(snap, prevAttack = -1, teamOf = defaultTeamOf) {
  const phase = typeof snap?.ph === "string" ? snap.ph : null;
  const b = Array.isArray(snap?.b) ? snap.b : null;
  const sp = snap?.sp && typeof snap.sp === "object" ? (snap.sp.k === "penalty" || snap.sp.k === "freekick" ? snap.sp.k : null) : null;
  if (!b) return { tension: 0, attackTeam: tm(prevAttack), phase, sp };
  const owner = Number.isInteger(b[6]) ? b[6] : -1;
  let attack = owner >= 0 ? tm(teamOf(owner)) : -1;
  if (attack < 0) attack = Math.abs(b[3]) > 2 ? (b[3] > 0 ? 0 : 1) : tm(prevAttack); // ballon libre : vers quel but va-t-il ?
  if (phase === "setpiece" && snap.sp && (snap.sp.tm === 0 || snap.sp.tm === 1)) attack = snap.sp.tm;
  let tension = 0;
  if (attack >= 0 && fin(b[0]) && fin(b[2])) {
    const dist = Math.hypot(goalXOf(attack) - b[0], b[2]);
    tension = clamp01(1 - (dist - 4) / 20);                       // 4 m du but → 1 ; 24 m → 0
    const toward = attack === 0 ? b[3] : -b[3];
    if (owner < 0 && toward > 6) tension += 0.15;                 // ballon lancé vers le but
    const f = owner >= 0 && Array.isArray(snap.p?.[owner]) ? snap.p[owner][6] | 0 : 0;
    if (f & 16) tension += 0.15;                                  // porteur qui arme sa frappe
  }
  if (phase === "setpiece" && sp === "penalty") tension = 1;
  else if (phase === "kickoff") tension = Math.min(tension, 0.15);
  else if (phase === "halftime" || phase === "ended") tension = 0;
  return { tension: clamp01(tension), attackTeam: attack, phase, sp };
}

// ── Changement de phase → coup de sifflet (pur) ───────────────────────────────────────────────────────────
// Le moteur n'émet pas d'événement au moment où le jeu reprend : passage kickoff → play = coup d'envoi (début de
// chaque période et reprise après un but). B2 : le coup d'envoi de l'Arène était muet.
export function phaseCue(prev, next) {
  if (prev === "kickoff" && next === "play") return "kickoff";
  return null;
}

// ── Sons de contact déduits des instantanés (pur) ─────────────────────────────────────────────────────────
// prev / snap : instantanés consécutifs ; guard = un événement de frappe vient d'être joué (pas de doublon)
export function touchCues(prev, snap, { guard = false } = {}) {
  const a = Array.isArray(prev?.b) ? prev.b : null, b = Array.isArray(snap?.b) ? snap.b : null;
  if (!a || !b || snap.ph !== "play") return [];
  const out = [];
  const o0 = Number.isInteger(a[6]) ? a[6] : -1, o1 = Number.isInteger(b[6]) ? b[6] : -1;
  const speed = Math.hypot(b[3] || 0, b[5] || 0);
  if (!guard) {
    if (o0 >= 0 && o1 < 0 && speed >= PASS_MIN_SPEED) out.push({ play: "pass", o: { x: b[0], z: b[2], power: clamp01(speed / 25) } });
    else if (o1 >= 0 && o1 !== o0) out.push({ play: "trap", o: { x: b[0], z: b[2] } });
  }
  // rebond au sol : le ballon redescendait vite et remonte, près du sol
  if (o1 < 0 && fin(a[4]) && fin(b[4]) && a[4] < -1.5 && b[4] > 0.3 && fin(b[1]) && b[1] < 0.8) out.push({ play: "bounce", o: { x: b[0], z: b[2], k: clamp01(-a[4] / 8) } });
  return out;
}

// ── Événement joué par une vue au temps de rendu → voie du son (pur) ─────────────────────────────────────
// replay : ralenti (sons du ballon seulement) ; late : l'image le joue en retard (> 1 s : onglet masqué, rendu lent,
// à-coup) et n'en montre que l'état. Le son reste joué jusqu'à AUDIO_STALE_S de retard si la page est restée visible
// pendant TOUT ce retard (visibleFor, en s : rendu logiciel à 1-2 images/s, à-coup d'une seconde — le klaxon d'un but
// n'est pas perdu) ; sinon muet — pas de salve de sons accumulés au retour sur l'onglet — sauf END (fin de la foule).
export const AUDIO_STALE_S = 4;
export const LATE_S = 1;                       // render/eventTimeline.js staleAfter : au-delà, l'événement est « en retard »
export function eventAudioRoute(ev, { replay = false, late = false, lag = 0, hidden = false, visibleFor = Infinity } = {}) {
  if (!ev || typeof ev !== "object") return null;
  if (replay) return "replay";
  if (!late || ev.type === "END") return "live";
  const shown = typeof visibleFor === "number" && !Number.isNaN(visibleFor) ? visibleFor : Infinity;
  return !hidden && fin(lag) && lag <= AUDIO_STALE_S && shown >= lag ? "live" : null;
}

// Vue qui ne possède pas le son (Manager 3D) fermée en plein match : les événements qu'elle a reçus mais pas encore
// joués à l'image (≈ 150 ms d'interpolation, davantage sous rendu lent) reviennent au son du match, qui les joue tout
// de suite — sinon le klaxon d'un but reçu juste avant le retour à la vue 2D est perdu. Même voie que s'ils étaient
// joués à l'image maintenant (eventAudioRoute) ; doublons écartés ensuite par le son du match (id:type).
// items : [{ ev, t }] (render/eventTimeline.js due()) ; rt : horloge de rendu de la vue → événements à livrer
export function handoffEvents(items, { rt = 0, hidden = false, visibleFor = Infinity } = {}) {
  const out = [];
  for (const it of Array.isArray(items) ? items : []) {
    const ev = it && it.ev;
    if (!ev || typeof ev !== "object") continue;
    const lag = fin(rt) && fin(it.t) ? Math.max(0, rt - it.t) : 0;
    if (eventAudioRoute(ev, { late: lag > LATE_S, lag, hidden, visibleFor }) === "live") out.push(ev);
  }
  return out;
}

// ── Exécution (navigateur) ────────────────────────────────────────────────────────────────────────────────
export const DEFERRED_EVENTS_MAX = 32;
export const DEFERRED_EVENT_MS = 1500;   // un événement plus ancien au chargement du moteur n'est plus sonorisé
const hasWebAudio = () => typeof window !== "undefined" && !!(window.AudioContext || window.webkitAudioContext);

// o.engine : moteur injecté (tests) ; o.load : chargeur injecté (tests, défaut loader.js)
export function createMatchAudio(o = {}) {
  if (o.engine) return liveMatchAudio(o.engine, o);
  const m = audioLoaded();
  if (m) return liveMatchAudio(m.engine, o);
  if (!o.load && !hasWebAudio()) return inert();
  return deferredMatchAudio(o.load || loadAudio, o);
}

function deferredMatchAudio(load, o) {
  const nowMs = o.now || (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
  let real = null, dead = false, frame = null, menu = false, replay = false, unlockAsked = false, ended = false;
  let q = [];
  const api = {
    available: true,
    event(ev) {
      if (dead) return;
      if (real) return real.event(ev);
      if (!ev || typeof ev !== "object" || ev.local) return;
      q.push({ ev, at: nowMs() });
      if (q.length > DEFERRED_EVENTS_MAX) q.shift();
    },
    frame(s, view) { if (dead) return; if (real) return real.frame(s, view); if (s && typeof s === "object") frame = [s, view]; },
    setMenu(v) { menu = !!v; if (real) real.setMenu(menu); },
    setReplay(v) { replay = !!v; if (real) real.setReplay(replay); },
    replayEvent(ev) { if (real) real.replayEvent(ev); },        // ralenti avant chargement : rien à rejouer
    unlock() { unlockAsked = true; if (real) real.unlock(); },
    end() { if (real) real.end(); else ended = true; },
    reset() { if (real) return real.reset(); q = []; frame = null; ended = false; },
    debug() { return real ? real.debug() : { deferred: true, queued: q.length, menu, replay }; },
    dispose() { if (dead) return; dead = true; q = []; frame = null; if (real) real.dispose(); },
  };
  new Promise(r => r(load())).then(m => {             // chargement lancé tout de suite
    if (dead) return;
    const eng = m && m.engine;
    real = eng && eng.available !== false ? liveMatchAudio(eng, o) : inert();
    if (menu) real.setMenu(true);
    if (replay) real.setReplay(true);
    if (unlockAsked) real.unlock();
    if (frame) real.frame(frame[0], frame[1]);           // positions et phase d'abord (sons placés, coup d'envoi)
    const now = nowMs();
    for (const { ev, at } of q.splice(0)) if (now - at <= DEFERRED_EVENT_MS) real.event(ev);
    if (ended) real.end();
    frame = null;
  }, () => { if (!dead) { real = inert(); q = []; frame = null; } });
  return api;
}

function liveMatchAudio(eng, o) {
  const teamOf = typeof o.teamOf === "function" ? s => { try { return tm(o.teamOf(s)); } catch { return defaultTeamOf(s); } } : defaultTeamOf;
  const nowMs = o.now || (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
  const setT = o.setTimeout || ((f, ms) => setTimeout(f, ms)), clearT = o.clearTimeout || (h => clearTimeout(h));
  const cueDelay = fin(o.cueDelayMs) ? Math.max(0, Math.min(MAX_CUE_DELAY_MS, o.cueDelayMs)) : 0;
  let held = [];                     // sons déduits en attente { at, a } (cueDelay > 0)
  const owner = { match: true };
  const seen = new Set(), timers = new Set();
  let snap = null, prevSnap = null, lastK = null, phase = null, attack = -1, lastStrike = -Infinity, foulAt = null, disposed = false, menu = false, replay = false;
  const stats = { events: 0, dup: 0, plays: 0, reacts: 0, whistles: [], derived: 0, cancelled: 0 };
  if (!eng || eng.available === false) return inert();
  try { eng.attachHotkey(owner); eng.crowd.claim(owner); } catch { /* moteur sans foule : sons seuls */ }

  const posOf = s => { const P = snap?.p?.[s]; return Array.isArray(P) && fin(P[0]) && fin(P[1]) ? { x: P[0], z: P[1] } : null; };
  const ballOf = () => (Array.isArray(snap?.b) ? { x: snap.b[0], z: snap.b[2] } : null);
  function doPlay(id, op) { stats.plays++; if (id === "whistle") stats.whistles.push(op?.kind || "start"); if (stats.whistles.length > 20) stats.whistles.shift(); try { eng.play(id, op); } catch { /* silencieux */ } }
  function run(actions, { sfxOnly = false } = {}) {
    for (const a of actions) {
      if (a.play && a.later == null) doPlay(a.play, a.o);
      else if (a.play && a.later != null && !sfxOnly) {
        const h = setT(() => { timers.delete(h); if (!disposed) doPlay(a.play, a.o); }, a.later);
        timers.add(h);
      } else if (sfxOnly) continue;
      else if (a.react) { stats.reacts++; try { eng.crowd.react(a.react, a.o); } catch { /* rien */ } }
      else if (a.missIfPending) { try { if (eng.crowd.state?.pendingShot) { stats.reacts++; eng.crowd.react("miss", a.missIfPending); } } catch { /* rien */ } }
      else if (a.end) { try { eng.crowd.end(); } catch { /* rien */ } }
    }
  }
  function reset() { seen.clear(); prevSnap = null; snap = null; phase = null; lastStrike = -Infinity; foulAt = null; held = []; }
  // sons déduits arrivés à échéance (look-ahead : une frappe survenue entre-temps les a retirés)
  function flushHeld(now) {
    if (!held.length) return;
    const due = held.filter(h => h.at <= now);
    if (!due.length) return;
    held = held.filter(h => h.at > now);
    run(due.map(h => h.a));
  }

  return {
    available: true,
    event(ev) {
      if (disposed || !ev || typeof ev !== "object" || ev.local) return;
      if (Number.isInteger(ev.id)) {
        const key = ev.id + ":" + ev.type;
        if (seen.has(key)) { stats.dup++; return; }
        seen.add(key); if (seen.size > SEEN_MAX) seen.clear();
      }
      stats.events++;
      if (STRIKES.has(ev.type)) {
        lastStrike = nowMs();
        // la frappe explique le changement de porteur : la passe / le contrôle déduits en attente n'ont pas eu lieu
        const before = held.length;
        held = held.filter(h => h.a.play === "bounce");
        stats.cancelled += before - held.length;
      }
      if (ev.type === "FOUL" && fin(ev.t)) foulAt = ev.t;
      run(planEvent(ev, { posOf, ball: ballOf(), teamOf, foulAt }));
    },
    frame(s, view = {}) {
      if (disposed || !s || typeof s !== "object") return;
      if (view && view.listener) { try { eng.setListener(view.listener); } catch { /* rien */ } }
      flushHeld(nowMs());
      // nouvel instantané seulement (la boucle de rendu peut tourner plus vite que le réseau)
      if (s === snap || (fin(s.k) && s.k === lastK)) return;
      if (fin(s.k) && fin(lastK) && s.k < lastK - 5) reset(); // nouvelle simulation (revanche) : identifiants réutilisés
      prevSnap = snap; snap = s; lastK = fin(s.k) ? s.k : lastK;
      const ph = typeof s.ph === "string" ? s.ph : null;
      const cue = phaseCue(phase, ph);
      if (cue) doPlay("whistle", { kind: cue });
      phase = ph;
      const ci = crowdInput(s, attack, teamOf);
      attack = ci.attackTeam;
      try { eng.crowd.update(ci); } catch { /* rien */ }
      const now = nowMs();
      const cues = touchCues(prevSnap, s, { guard: now - lastStrike < TOUCH_GUARD_MS });
      stats.derived += cues.length;
      if (cueDelay > 0) { for (const a of cues) held.push({ at: now + cueDelay, a }); if (held.length > 32) held = held.slice(-32); }
      else run(cues);
    },
    setMenu(v) { menu = !!v; try { eng.setMenuMuffle(menu); } catch { /* rien */ } },
    setReplay(v) { replay = !!v; try { eng.setReplay?.(replay); } catch { /* rien */ } },
    // ralenti : seuls les sons du ballon sont rejoués (ni klaxon, ni sifflet, ni foule), sans dédoublonnage
    replayEvent(ev) {
      if (disposed || !ev || typeof ev !== "object") return;
      run(planEvent(ev, { posOf, ball: ballOf(), teamOf }).filter(a => a.play && a.later == null && REPLAY_IDS.has(a.play)), { sfxOnly: true });
    },
    unlock() { try { eng.unlock(); } catch { /* rien */ } },
    end() { try { eng.crowd.end(); } catch { /* rien */ } },
    reset,
    debug() { return { ...stats, whistles: [...stats.whistles], phase, attack, seen: seen.size, menu, replay, pendingTimers: timers.size, held: held.length, cueDelay }; },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const h of timers) clearT(h);
      timers.clear(); held = [];
      try { if (menu) eng.setMenuMuffle(false); if (replay) eng.setReplay?.(false); } catch { /* rien */ }
      try { eng.detachHotkey(owner); eng.crowd.release(owner); } catch { /* rien */ }
    },
  };
}

function inert() {
  const f = () => {};
  return { available: false, event: f, frame: f, setMenu: f, setReplay: f, replayEvent: f, unlock: f, end: f, reset: f, dispose: f, debug: () => null };
}
