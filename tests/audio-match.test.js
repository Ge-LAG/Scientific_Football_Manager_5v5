// W-058 (intégration vague 2) : son d'un match — createMatchAudio et ses parties pures.
// Événement du moteur → sons + réactions de la foule ; instantanés → tension de la foule, coup de sifflet du coup
// d'envoi (B2), sons de passe / contrôle / rebond déduits ; un seul propriétaire avec dédoublonnage par `id:type`
// (B1 : vue 3D + vue 2D du Manager qui livrent le même événement → un seul son) ; ralenti « télé ».
import { test } from "node:test";
import assert from "node:assert/strict";
import { planEvent, crowdInput, phaseCue, touchCues, createMatchAudio, HX, GOAL_HW, PENALTY_WHISTLE_MS, REPLAY_IDS, defaultTeamOf, DEFERRED_EVENTS_MAX, DEFERRED_EVENT_MS } from "../src/audio/matchAudio.js";
import { FIELD, ArenaSim } from "../shared/action/sim.js";
import { ArenaBrain } from "../shared/action/bot.js";
import { VOICE_META } from "../src/audio/synth.js";
import { REACTIONS } from "../src/audio/crowdLogic.js";
import { createAudioEngine } from "../src/audio/engine.js";
import { busTargets, TV, MUFFLE } from "../src/audio/mix.js";
import { FakeAudioContext, fakeEnv, flush } from "./fake-webaudio.js";

const plays = acts => acts.filter(a => a.play && a.later == null).map(a => a.play);
const reacts = acts => acts.filter(a => a.react).map(a => [a.react, a.o.team]);

// faux moteur : enregistre tout ce que le son du match lui demande
function fakeEngine({ pendingShot = false } = {}) {
  const log = { play: [], react: [], update: [], end: 0, claims: 0, releases: 0, hot: 0, unhot: 0, muffle: [], replay: [], listener: [] };
  const eng = {
    available: true,
    play: (id, o) => { log.play.push([id, o || {}]); return true; },
    crowd: {
      react: (k, o) => { log.react.push([k, o || {}]); return []; }, update: i => log.update.push(i), end: () => { log.end++; },
      claim: () => { log.claims++; }, release: () => { log.releases++; }, state: { pendingShot },
    },
    attachHotkey: () => { log.hot++; }, detachHotkey: () => { log.unhot++; },
    setMenuMuffle: v => log.muffle.push(v), setReplay: v => log.replay.push(v), setListener: l => log.listener.push(l), unlock: () => true,
  };
  return { eng, log };
}
function manualTimers() {
  const q = new Map(); let n = 0;
  return { setTimeout: (f, ms) => { q.set(++n, { f, ms }); return n; }, clearTimeout: h => q.delete(h), run() { for (const [h, t] of [...q]) { q.delete(h); t.f(); } }, get size() { return q.size; } };
}
// instantané minimal au format sim.snapshot()
const snap = (k, ph, b = [0, 0.11, 0, 0, 0, 0, -1], extra = {}) => ({ k, t: k / 20, ph, b, p: Array.from({ length: 10 }, (_, i) => [i < 5 ? -5 : 5, i - 5, 0, 0, 0, 100, 0]), sp: null, ...extra });

test("constantes du terrain identiques à celles de la simulation", () => {
  assert.equal(HX, FIELD.HX);
  assert.equal(GOAL_HW, FIELD.GOAL_HW);
  assert.equal(defaultTeamOf(0), 0); assert.equal(defaultTeamOf(4), 0); assert.equal(defaultTeamOf(5), 1); assert.equal(defaultTeamOf(-1), -1); assert.equal(defaultTeamOf(12), -1);
});

test("planEvent : chaque son et chaque réaction demandés existent dans le moteur (ids de synth.js, réactions du directeur)", () => {
  const types = ["GOAL", "SHOT", "SAVE", "BLOCK", "MISS", "TACKLE", "INTERCEPT", "FOUL", "PENALTY", "FREEKICK", "POST", "BOUNCE", "POWERUP", "FIREWALL", "SKILL", "HALFTIME", "SECOND_HALF", "END", "SUB", "CALL", "BEATEN", "KICKOFF"];
  const variants = [{}, { own: true }, { parry: true }, { slide: true }, { press: true }, { smother: true }, { bar: true }, { onTarget: false }, { ok: false, move: "nutmeg" }, { ok: true, move: "roulette" }];
  for (const type of types) for (const v of variants) {
    const acts = planEvent({ id: 1, t: 1, type, slot: 3, team: 0, victim: 7, power: 25, effect: "shockwave", ...v }, { posOf: () => ({ x: 1, z: 2 }), ball: { x: 3, z: 1 } });
    for (const a of acts) {
      if (a.play) assert.ok(VOICE_META[a.play], `${type}: voix inconnue ${a.play}`);
      if (a.react) assert.ok(REACTIONS.includes(a.react), `${type}: réaction inconnue ${a.react}`);
    }
  }
  assert.deepEqual(planEvent({ type: "MY_PASS", local: true }), []);
  assert.deepEqual(planEvent(null), []);
  assert.deepEqual(planEvent({ type: "WHATEVER" }), []);
});

test("planEvent : but → klaxon + filet côté but attaqué + clameur des supporters du buteur ; c.s.c. → sifflets du camp fautif", () => {
  const g = planEvent({ type: "GOAL", slot: 2, team: 0, score: [1, 0] }, { ball: { x: 20.5, z: 9 } });
  assert.deepEqual(plays(g), ["goal", "net"]);
  const net = g.find(a => a.play === "net").o;
  assert.equal(net.x, HX); assert.equal(net.z, GOAL_HW); // filet du but attaqué par l'équipe 0, borné aux poteaux
  assert.deepEqual(reacts(g), [["goal", 0]]);
  const own = planEvent({ type: "GOAL", slot: -1, team: 1, own: true });
  assert.deepEqual(reacts(own), [["goal", 1], ["whistles", 0]]);
  assert.equal(own.find(a => a.play === "net").o.x, -HX);
});

test("planEvent : tir (puissance → frappe, cadré plus fort), arrêt (« ooh » côté tireur, poing ≠ gants), poteau, mur vitré", () => {
  const s = planEvent({ type: "SHOT", slot: 1, team: 0, power: 30, onTarget: true }, { posOf: () => ({ x: 10, z: 1 }) });
  assert.deepEqual(s[0], { play: "kick", o: { power: 1, x: 10, z: 1 } });
  assert.equal(s[1].react, "shot"); assert.equal(s[1].o.team, 0); assert.ok(s[1].o.strength >= 0.99);
  const off = planEvent({ type: "SHOT", slot: 1, team: 0, power: 6, onTarget: false });
  assert.ok(off[0].o.power >= 0.45, "frappe de tir (cou-de-pied) même faible");
  assert.ok(off[1].o.strength >= 0.45 && off[1].o.strength < s[1].o.strength, "tir non cadré : moins de tension mais un « aww » possible");
  const parry = planEvent({ type: "SAVE", slot: 5, team: 1, parry: true }), katch = planEvent({ type: "SAVE", slot: 5, team: 1, catch: true });
  assert.equal(parry[0].o.kind, "parry"); assert.equal(katch[0].o.kind, "catch");
  assert.deepEqual(reacts(parry), [["save", 0]]);
  assert.ok(parry[1].o.strength > katch[1].o.strength, "parade du poing : applaudissements possibles (≥ 0,8)");
  const post = planEvent({ type: "POST", slot: 2, team: 0, bar: true }, { ball: { x: 19.9, z: 2.4 } });
  assert.deepEqual(post[0], { play: "post", o: { bar: true, x: 19.9, z: 2.4 } });
  assert.deepEqual(reacts(post), [["post", 0]]);
  const glass = planEvent({ type: "BOUNCE", v: 20 });
  assert.deepEqual(glass, [{ play: "glass", o: { k: 1 } }]);
});

test("planEvent : faute → sifflet + huées des supporters de la victime ; penalty → long coup de sifflet différé ; coup franc sans doublon", () => {
  const f = planEvent({ type: "FOUL", slot: 6, team: 1, victim: 2 });
  assert.deepEqual(f[0], { play: "whistle", o: { kind: "foul" } });
  assert.deepEqual(reacts(f), [["foul", 0]]);
  const p = planEvent({ type: "PENALTY", slot: 2, team: 0 });
  assert.deepEqual(p, [{ later: PENALTY_WHISTLE_MS, play: "whistle", o: { kind: "penalty" } }]);
  assert.deepEqual(planEvent({ type: "FREEKICK", t: 12.3, slot: 2, team: 0 }, { foulAt: 12.3 }), [], "sifflé par la faute du même pas");
  // entraînement : coup franc mis en place sans faute (ArenaRoom.drill) → coup de sifflet, comme avant l'intégration
  assert.deepEqual(planEvent({ type: "FREEKICK", t: 40.1, slot: 2, team: 0 }, { foulAt: 12.3 }), [{ play: "whistle", o: { kind: "foul" } }]);
  assert.deepEqual(planEvent({ type: "FREEKICK", t: 3, slot: 2, team: 0 }), [{ play: "whistle", o: { kind: "foul" } }]);
});

test("son du match : coup franc d'un match sifflé une fois (par la faute) ; coup franc de l'entraînement (sans faute, vraie salle) sifflé", async () => {
  const { ArenaRoom } = await import("../shared/rooms/arenaRoom.js");
  const log = [];
  const eng = { available: true, play: (id, o) => { log.push([id, o?.kind]); return true; }, crowd: { react() {}, update() {}, end() {}, claim() {}, release() {}, state: {} }, attachHotkey() {}, detachHotkey() {}, setMenuMuffle() {}, setReplay() {}, setListener() {}, unlock: () => true };
  const a = createMatchAudio({ engine: eng });
  const whistles = () => log.filter(([id, k]) => id === "whistle" && k === "foul").length;
  a.event({ id: 10, t: 20.4, type: "FOUL", slot: 6, team: 1, victim: 2 });
  a.event({ id: 11, t: 20.4, type: "FREEKICK", slot: 2, team: 0 });
  assert.equal(whistles(), 1, "faute + coup franc du même pas : un coup de sifflet");
  a.dispose();
  // vraie salle d'entraînement : « ↻ Rejouer » le coup franc (W-039, a.drill comme le client) → FREEKICK sans FOUL
  const room = new ArenaRoom({ code: "TRFK", opts: { training: true, module: "setpieces" } });
  try {
    room.join({ id: "p1", pseudo: "p1", guestId: "gp1000000", send() {} }); room.handle("p1", { t: "a.start" });
    assert.equal(room.phase, "playing");
    room.sim.phase = "play";
    const n0 = room.sim.events.length;
    room.handle("p1", { t: "a.drill", kind: "freekick", for: "me" });
    const evs = room.sim.events.slice(n0);
    assert.ok(evs.some(e => e.type === "FREEKICK") && !evs.some(e => e.type === "FOUL"), "coup franc de l'entraînement, sans faute");
    log.length = 0;
    const b = createMatchAudio({ engine: eng });
    for (const e of evs) b.event(e);
    assert.equal(whistles(), 1, "coup franc de l'entraînement sifflé");
    b.dispose();
  } finally { room.close(); }
});

test("planEvent : mi-temps 2 coups, fin 3 coups + fin de la foule, seconde période sans sifflet (le coup d'envoi siffle)", () => {
  assert.deepEqual(planEvent({ type: "HALFTIME" })[0], { play: "whistle", o: { kind: "halftime" } });
  const e = planEvent({ type: "END", score: [2, 1] });
  assert.deepEqual(e[0], { play: "whistle", o: { kind: "end" } }); assert.ok(e.some(a => a.end));
  assert.deepEqual(plays(planEvent({ type: "SECOND_HALF" })), []);
});

test("planEvent : tacles (glissé / pressing / poke, gardien qui capte), gestes techniques (olé seulement si réussi), power-ups par effet", () => {
  assert.equal(planEvent({ type: "TACKLE", slot: 1, slide: true })[0].o.kind, "slide");
  assert.equal(planEvent({ type: "TACKLE", slot: 1, press: true })[0].o.kind, "press");
  assert.equal(planEvent({ type: "TACKLE", slot: 1 })[0].o.kind, "poke");
  assert.deepEqual(plays(planEvent({ type: "TACKLE", slot: 0, smother: true })), ["save"]);
  const ok = planEvent({ type: "SKILL", slot: 1, team: 0, move: "nutmeg", ok: true });
  assert.equal(ok[0].o.move, "nutmeg"); assert.deepEqual(reacts(ok), [["ole", 0]]);
  const ko = planEvent({ type: "SKILL", slot: 1, team: 0, move: "nutmeg", ok: false });
  assert.equal(ko[0].o.ok, false); assert.deepEqual(reacts(ko), []);
  assert.equal(planEvent({ type: "POWERUP", slot: 1, effect: "freezeNearest" })[0].o.effect, "freezeNearest");
  assert.equal(planEvent({ type: "FIREWALL", slot: 1 })[0].o.effect, "firewall");
});

test("crowdInput : tension selon la distance au but attaqué, ballon lancé, frappe armée ; penalty = silence tendu ; pauses calmes", () => {
  const near = crowdInput(snap(1, "play", [16, 0.1, 1, 0, 0, 0, 3]));
  const mid = crowdInput(snap(1, "play", [0, 0.1, 0, 0, 0, 0, 3]));
  const away = crowdInput(snap(1, "play", [-16, 0.1, 0, 0, 0, 0, 3]));
  assert.equal(near.attackTeam, 0);
  assert.ok(near.tension > 0.85 && mid.tension < 0.3 && away.tension === 0, JSON.stringify({ near, mid, away }));
  const s1 = snap(1, "play", [-12, 0.1, 0, 0, 0, 0, 7]); // équipe 1 attaque le but x = -20
  assert.equal(crowdInput(s1).attackTeam, 1); assert.ok(crowdInput(s1).tension > 0.5);
  const charging = snap(1, "play", [8, 0.1, 0, 0, 0, 0, 3]); charging.p[3][6] = 16;
  assert.ok(crowdInput(charging).tension > crowdInput(snap(1, "play", [8, 0.1, 0, 0, 0, 0, 3])).tension);
  const loose = crowdInput(snap(1, "play", [8, 0.3, 0, 15, 0, 0, -1]), 1);
  assert.equal(loose.attackTeam, 0, "ballon libre lancé vers +x : l'équipe 0 attaque");
  assert.equal(crowdInput(snap(1, "play", [8, 0.3, 0, 0.5, 0, 0, -1]), 1).attackTeam, 1, "ballon lent : dernière équipe conservée");
  const pen = crowdInput(snap(1, "setpiece", [16, 0.1, 0, 0, 0, 0, 3], { sp: { k: "penalty", tm: 0 } }));
  assert.deepEqual([pen.tension, pen.sp, pen.phase], [1, "penalty", "setpiece"]);
  assert.ok(crowdInput(snap(1, "kickoff", [0, 0.1, 0, 0, 0, 0, 4])).tension <= 0.15);
  assert.equal(crowdInput(snap(1, "halftime", [18, 0.1, 0, 0, 0, 0, 3])).tension, 0);
  assert.deepEqual(crowdInput(null), { tension: 0, attackTeam: -1, phase: null, sp: null });
});

test("phaseCue (B2) : seul le passage kickoff → play siffle le coup d'envoi", () => {
  assert.equal(phaseCue("kickoff", "play"), "kickoff");
  for (const [a, b] of [[null, "kickoff"], [null, "play"], ["play", "setpiece"], ["setpiece", "play"], ["play", "goal"], ["goal", "kickoff"], ["halftime", "kickoff"], ["play", "play"]]) assert.equal(phaseCue(a, b), null, `${a}→${b}`);
});

test("touchCues : passe (porteur → ballon libre rapide), contrôle (ballon libre → porteur), rebond au sol ; rien pendant les arrêts de jeu", () => {
  const a = snap(1, "play", [0, 0.11, 0, 0, 0, 0, 3]);
  assert.deepEqual(touchCues(a, snap(2, "play", [1, 0.11, 0, 12, 0, 0, -1])).map(c => c.play), ["pass"]);
  assert.deepEqual(touchCues(a, snap(2, "play", [1, 0.11, 0, 2, 0, 0, -1])), [], "ballon lâché lentement : pas de passe");
  assert.deepEqual(touchCues(snap(1, "play", [5, 0.11, 0, 8, 0, 0, -1]), snap(2, "play", [5.4, 0.11, 0, 0, 0, 0, 4])).map(c => c.play), ["trap"]);
  assert.deepEqual(touchCues(a, snap(2, "play", [1, 0.11, 0, 12, 0, 0, -1]), { guard: true }), [], "frappe déjà sonorisée par l'événement");
  const bounce = touchCues(snap(1, "play", [3, 0.5, 0, 5, -6, 0, -1]), snap(2, "play", [3.3, 0.3, 0, 5, 3, 0, -1]));
  assert.deepEqual(bounce.map(c => c.play), ["bounce"]); assert.ok(bounce[0].o.k > 0.7);
  assert.deepEqual(touchCues(a, snap(2, "goal", [1, 0.11, 0, 12, 0, 0, -1])), []);
  assert.deepEqual(touchCues(null, a), []);
});

test("createMatchAudio : prend la foule et la touche M, les rend à la fin ; sans moteur disponible → objet inerte", () => {
  const { eng, log } = fakeEngine();
  const ma = createMatchAudio({ engine: eng });
  assert.equal(log.claims, 1); assert.equal(log.hot, 1);
  ma.dispose(); ma.dispose();
  assert.equal(log.releases, 1); assert.equal(log.unhot, 1);
  ma.event({ id: 1, type: "GOAL", team: 0 }); assert.equal(log.play.length, 0, "après dispose : silence");
  const inert = createMatchAudio({ engine: { available: false } });
  assert.equal(inert.available, false);
  assert.doesNotThrow(() => { inert.event({ id: 1, type: "GOAL" }); inert.frame(snap(1, "play")); inert.dispose(); });
});

test("B1 : le même événement livré par deux chemins (brut + retimé par l'adaptateur Manager) n'est joué qu'une fois", () => {
  const { eng, log } = fakeEngine();
  const ma = createMatchAudio({ engine: eng });
  const goal = { id: 42, t: 31.4, type: "GOAL", slot: 3, team: 0, score: [1, 0] };
  ma.event(goal);                       // vue 2D (événements bruts m.aev)
  ma.event({ ...goal, t: 12.07 });      // vue 3D (même événement, temps de présentation)
  assert.equal(log.play.filter(([id]) => id === "goal").length, 1);
  assert.equal(log.react.filter(([k]) => k === "goal").length, 1);
  assert.equal(ma.debug().dup, 1);
  ma.event({ id: 43, t: 31.4, type: "SHOT", slot: 3, team: 0, power: 20 });
  ma.event({ id: 43, t: 31.4, type: "SAVE", slot: 5, team: 1 }); // même id, autre type : distinct
  assert.equal(log.play.filter(([id]) => id === "kick" || id === "save").length, 2);
});

test("frame : coup d'envoi sifflé une seule fois par reprise (B2), image répétée sans effet, foule mise à jour, écoute = caméra", () => {
  const { eng, log } = fakeEngine();
  const ma = createMatchAudio({ engine: eng });
  const listener = { x: 0, z: 26, fx: 0, fz: -1 };
  const k0 = snap(1, "kickoff", [0, 0.11, 0, 0, 0, 0, 4]);
  ma.frame(k0, { listener }); ma.frame(k0, { listener });                     // même instantané (rAF > réseau)
  ma.frame(snap(2, "play", [0.4, 0.11, 0, 0, 0, 0, 4]), { listener });
  ma.frame(snap(2, "play", [0.4, 0.11, 0, 0, 0, 0, 4]), { listener });       // même k : ignoré
  ma.frame(snap(3, "play", [0.8, 0.11, 0, 0, 0, 0, 4]), { listener });
  const whistles = log.play.filter(([id]) => id === "whistle").map(([, o]) => o.kind);
  assert.deepEqual(whistles, ["kickoff"]);
  assert.equal(log.update.length, 3, "une mise à jour de la foule par nouvel instantané");
  assert.equal(log.update.at(-1).phase, "play"); assert.equal(log.update.at(-1).attackTeam, 0);
  assert.equal(log.listener.length, 5); assert.deepEqual(log.listener[0], listener);
  // but puis reprise : nouveau coup d'envoi
  ma.frame(snap(4, "goal")); ma.frame(snap(5, "kickoff")); ma.frame(snap(6, "play"));
  assert.deepEqual(log.play.filter(([id]) => id === "whistle").map(([, o]) => o.kind), ["kickoff", "kickoff"]);
});

test("frame : sons de passe et de contrôle déduits, mais pas en double d'un tir déjà sonorisé", () => {
  let now = 1000;
  const { eng, log } = fakeEngine();
  const ma = createMatchAudio({ engine: eng, now: () => now });
  ma.frame(snap(1, "play", [0, 0.11, 0, 0, 0, 0, 3]));
  ma.frame(snap(2, "play", [0.6, 0.11, 0, 12, 0, 0, -1]));             // passe
  ma.frame(snap(3, "play", [1.2, 0.11, 0, 12, 0, 0, 1]));              // contrôle
  assert.deepEqual(log.play.map(([id]) => id), ["pass", "trap"]);
  now += 1000;
  ma.event({ id: 7, type: "SHOT", slot: 1, team: 0, power: 26 });     // le tir arrive avec l'instantané
  ma.frame(snap(4, "play", [1.8, 0.4, 0, 22, 0, 0, -1]));
  assert.deepEqual(log.play.map(([id]) => id), ["pass", "trap", "kick"], "pas de « passe » en plus du tir");
});

test("penalty : long coup de sifflet différé (horloge injectée), annulé si la vue disparaît avant", () => {
  const timers = manualTimers();
  const { eng, log } = fakeEngine();
  const ma = createMatchAudio({ engine: eng, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });
  ma.event({ id: 1, type: "FOUL", slot: 6, team: 1, victim: 2 });
  ma.event({ id: 2, type: "PENALTY", slot: 2, team: 0 });
  assert.deepEqual(log.play.map(([, o]) => o.kind), ["foul"]);
  assert.equal(timers.size, 1);
  timers.run();
  assert.deepEqual(log.play.map(([, o]) => o.kind), ["foul", "penalty"]);
  const b = fakeEngine(), t2 = manualTimers();
  const m2 = createMatchAudio({ engine: b.eng, setTimeout: t2.setTimeout, clearTimeout: t2.clearTimeout });
  m2.event({ id: 2, type: "PENALTY", slot: 2, team: 0 });
  m2.dispose();
  assert.equal(t2.size, 0); t2.run();
  assert.equal(b.log.play.length, 0);
});

test("MISS (moteur v2) : « aww » seulement si le directeur attend encore l'issue du tir", () => {
  const a = fakeEngine({ pendingShot: true });
  createMatchAudio({ engine: a.eng }).event({ id: 9, type: "MISS", slot: 2, team: 0 });
  assert.deepEqual(a.log.react.map(([k, o]) => [k, o.team]), [["miss", 0]]);
  const b = fakeEngine({ pendingShot: false });
  createMatchAudio({ engine: b.eng }).event({ id: 9, type: "MISS", slot: 2, team: 0 });
  assert.equal(b.log.react.length, 0, "« aww » déjà joué par le délai du directeur : pas de second");
});

test("revanche : un instantané dont le compteur repart de zéro réinitialise le dédoublonnage (identifiants réutilisés)", () => {
  const { eng, log } = fakeEngine();
  const ma = createMatchAudio({ engine: eng });
  ma.frame(snap(500, "play"));
  ma.event({ id: 3, type: "SHOT", slot: 1, team: 0, power: 20 });
  ma.frame(snap(1, "kickoff"));
  ma.event({ id: 3, type: "SHOT", slot: 1, team: 0, power: 20 });
  assert.equal(log.play.filter(([id]) => id === "kick").length, 2);
  // le dernier instantané de l'ancien match ne sert pas de référence au premier du nouveau (pas de faux contrôle)
  const b = fakeEngine(), m2 = createMatchAudio({ engine: b.eng });
  m2.frame(snap(900, "play", [10, 0.11, 0, 9, 0, 0, -1]));
  m2.frame(snap(2, "play", [0, 0.11, 0, 0, 0, 0, 4]));
  assert.deepEqual(b.log.play.map(([id]) => id), []);
});

test("ralenti : filtre « télé » sur le moteur, sons du ballon rejoués sans foule ni klaxon ni sifflet ni dédoublonnage ; menu → étouffement", () => {
  const { eng, log } = fakeEngine();
  const ma = createMatchAudio({ engine: eng });
  const goal = { id: 5, type: "GOAL", slot: 3, team: 0 }, shot = { id: 4, type: "SHOT", slot: 3, team: 0, power: 28 };
  ma.event(shot); ma.event(goal);
  const n = log.play.length, r = log.react.length;
  ma.setReplay(true);
  ma.replayEvent(shot); ma.replayEvent(goal); ma.replayEvent({ id: 6, type: "FOUL", victim: 2 });
  assert.deepEqual(log.play.slice(n).map(([id]) => id), ["kick", "net"]);
  assert.ok(log.play.slice(n).every(([id]) => REPLAY_IDS.has(id)));
  assert.equal(log.react.length, r, "la foule ne réagit pas une seconde fois");
  ma.setReplay(false); ma.setMenu(true);
  assert.deepEqual(log.replay, [true, false]); assert.deepEqual(log.muffle, [true]);
  ma.dispose();
  assert.deepEqual(log.muffle, [true, false], "fin de vue : étouffement retiré");
});

test("moteur réel (faux WebAudio) : un seul AudioContext pour deux matchs successifs, filtre « télé » du ralenti, sons réellement joués", async () => {
  const f = fakeEnv();
  const eng = createAudioEngine(f.env);
  f.win.dispatch("pointerdown"); await flush();
  const ma = createMatchAudio({ engine: eng, setTimeout: f.env.setTimeout, clearTimeout: f.env.clearTimeout });
  ma.frame(snap(1, "kickoff", [0, 0.11, 0, 0, 0, 0, 4]), { listener: { x: 0, z: 26, fx: 0, fz: -1 } });
  ma.frame(snap(2, "play", [0, 0.11, 0, 0, 0, 0, 4]));
  for (const ev of [{ id: 1, type: "SHOT", slot: 4, team: 0, power: 25, onTarget: true }, { id: 2, type: "SAVE", slot: 5, team: 1, parry: true }, { id: 3, type: "GOAL", slot: 4, team: 0, score: [1, 0] }]) ma.event(ev);
  const d = eng.debug();
  assert.ok(d.live > 0, "des voix ont été programmées");
  assert.equal(d.owners, 1);
  ma.setReplay(true);
  const g = eng.debug().graph;
  assert.equal(g.muffle.frequency.last, TV.hz);
  assert.ok(Math.abs(20 * Math.log10(g.muffleGain.gain.last) - TV.db) < 1e-9);
  ma.setMenu(true);
  assert.equal(eng.debug().graph.muffle.frequency.last, MUFFLE.hz, "le menu pause l'emporte sur le ralenti");
  ma.dispose();
  assert.equal(eng.debug().owners, 0); assert.equal(eng.debug().tv, false); assert.equal(eng.debug().muffled, false);
  const m2 = createMatchAudio({ engine: eng });
  m2.event({ id: 1, type: "GOAL", slot: 4, team: 0 });
  assert.equal(FakeAudioContext.instances.length, 1, "le match suivant réutilise le même contexte");
  m2.dispose(); eng.dispose();
  // cibles pures : le menu l'emporte, sinon « télé », sinon ouvert
  assert.equal(busTargets({}, { tv: true }).muffleHz, TV.hz);
  assert.equal(busTargets({}, { tv: true, muffled: true }).muffleHz, MUFFLE.hz);
  assert.equal(busTargets({}, {}).muffleHz, MUFFLE.openHz);
});

test("match réel de la simulation (bots, 2 × 30 s) : tous les événements produisent des actions valides, un coup d'envoi par reprise", () => {
  const IDS = ["djilani", "lucien", "thibault", "joffrey", "loic", "patrice", "roland", "theo", "aurelien", "mederic"];
  const sim = new ArenaSim({ slots: IDS.map(c => ({ charId: c })), seed: 11, halfSeconds: 30 });
  const brain = new ArenaBrain(sim, "normal");
  const { eng, log } = fakeEngine();
  let now = 0;
  const timers = manualTimers();
  const ma = createMatchAudio({ engine: eng, now: () => now, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });
  let sent = 0, kickoffs = 0, prev = null, steps = 0;
  while (steps++ < 30 * 200) {
    brain.update();
    if (!sim.step()) break;
    if (sim.tick % 2) continue;                           // un instantané sur deux pas (le client en perd parfois)
    const s = sim.snapshot();
    if (prev === "kickoff" && s.ph === "play") kickoffs++;
    prev = s.ph;
    for (const ev of sim.events.slice(sent)) ma.event(ev);
    sent = sim.events.length;
    ma.frame(s); now += 66;
  }
  for (const ev of sim.events.slice(sent)) ma.event(ev);
  timers.run();
  for (const [id] of log.play) assert.ok(VOICE_META[id], id);
  for (const [k] of log.react) assert.ok(REACTIONS.includes(k), k);
  const kick = log.play.filter(([id, o]) => id === "whistle" && o.kind === "kickoff").length;
  assert.ok(kickoffs >= 2, "au moins deux coups d'envoi dans le match");
  assert.equal(kick, kickoffs);
  assert.ok(log.play.some(([id]) => id === "pass" || id === "trap"), "passes/contrôles déduits des instantanés");
  if (sim.events.some(e => e.type === "HALFTIME")) assert.ok(log.play.some(([id, o]) => id === "whistle" && o.kind === "halftime"));
});

test("cueDelayMs (événements rejoués à l'instant de rendu, W-057 A4) : le changement de porteur vu AVANT le tir ne produit ni « pass » ni « trap » parasite ; sans frappe, le son déduit tombe après le délai", () => {
  let now = 1000;
  const { eng, log } = fakeEngine();
  const ma = createMatchAudio({ engine: eng, now: () => now, cueDelayMs: 120 });
  ma.frame(snap(1, "play", [0, 0.11, 0, 0, 0, 0, 3]));
  // l'instantané (en avance sur le rendu) montre déjà le ballon parti du porteur…
  now += 16; ma.frame(snap(2, "play", [0.6, 0.4, 0, 22, 0, 0, -1]));
  assert.deepEqual(log.play.map(([id]) => id), [], "en attente pendant le délai");
  // … et l'événement SHOT, retardé du délai d'interpolation, arrive ensuite : la « passe » déduite est annulée
  now += 100; ma.event({ id: 9, type: "SHOT", slot: 3, team: 0, power: 26 });
  now += 50; ma.frame(snap(2, "play", [0.6, 0.4, 0, 22, 0, 0, -1]));
  assert.deepEqual(log.play.map(([id]) => id), ["kick"], "seul le tir sonne");
  assert.equal(ma.debug().cancelled, 1);
  // tacle : le nouveau porteur apparaît avant l'événement → pas de « trap » en plus du tacle
  now += 1000; ma.frame(snap(3, "play", [1, 0.11, 0, 0, 0, 0, 7]));
  now += 60; ma.event({ id: 10, type: "TACKLE", slot: 7, team: 1, slide: true });
  now += 200; ma.frame(snap(4, "play", [1, 0.11, 0, 0, 0, 0, 7]));
  assert.deepEqual(log.play.map(([id]) => id), ["kick", "tackle"]);
  // vraie passe (aucune frappe) : jouée une fois le délai écoulé, à la prochaine image
  now += 1000; ma.frame(snap(5, "play", [2, 0.11, 0, 12, 0, 0, -1]));
  assert.deepEqual(log.play.map(([id]) => id), ["kick", "tackle"]);
  now += 130; ma.frame(snap(5, "play", [2, 0.11, 0, 12, 0, 0, -1]));
  assert.deepEqual(log.play.map(([id]) => id), ["kick", "tackle", "pass"]);
  ma.dispose();
  assert.equal(ma.debug().held, 0);
});

test("module léger (MatchView est dans le paquet initial) : avant le chargement du moteur, createMatchAudio garde la dernière image, les événements récents, le menu et le déverrouillage, puis les rejoue une fois", async () => {
  let resolve = null, now = 1000;
  const load = () => new Promise(r => { resolve = r; });
  const { eng, log } = fakeEngine();
  let unlocks = 0; eng.unlock = () => { unlocks++; return true; };
  const ma = createMatchAudio({ load, now: () => now });
  assert.equal(ma.available, true);
  assert.equal(ma.debug().deferred, true);
  ma.event({ id: 1, type: "GOAL", team: 0 });                       // trop ancien quand le moteur arrive
  now += DEFERRED_EVENT_MS + 500;
  ma.frame(snap(1, "kickoff")); ma.frame(snap(2, "play", [3, 0.11, 1, 0, 0, 0, -1]), { listener: { x: 0, z: 26, fx: 0, fz: -1 } });
  ma.setMenu(true); ma.unlock();
  ma.event({ id: 2, type: "SHOT", slot: 3, team: 0, power: 26 });
  ma.event({ id: 2, type: "SHOT", slot: 3, team: 0, power: 26 });  // même événement par le second chemin (B1)
  ma.event({ type: "MY_PASS", local: true });
  assert.equal(log.claims + log.play.length + log.update.length, 0, "rien n'est demandé au moteur avant son chargement");
  resolve({ engine: eng }); await flush();
  assert.equal(log.claims, 1); assert.equal(log.hot, 1); assert.equal(unlocks, 1);
  assert.deepEqual(log.muffle, [true]);
  assert.equal(log.update.length, 1, "seule la dernière image est rejouée");
  assert.equal(log.listener.length, 1);
  assert.deepEqual(log.play.map(([id]) => id), ["kick"], "but périmé ignoré, tir joué une fois");
  assert.deepEqual([log.play[0][1].x, log.play[0][1].z], [-5, -2], "placé à la position du tireur (dernière image)");
  assert.equal(ma.debug().dup, 1);
  // ensuite : délégation directe
  ma.event({ id: 3, type: "SAVE", slot: 8, team: 1 });
  assert.equal(log.play.at(-1)[0], "save");
  ma.dispose();
  assert.equal(log.releases, 1); assert.equal(log.unhot, 1);
});

test("module léger : file bornée ; vue détruite avant le chargement → le moteur n'est jamais pris ; chargement en échec → silencieux", async () => {
  let resolve = null;
  const { eng, log } = fakeEngine();
  const ma = createMatchAudio({ load: () => new Promise(r => { resolve = r; }), now: () => 0 });
  for (let i = 0; i < DEFERRED_EVENTS_MAX + 20; i++) ma.event({ id: i, type: "INTERCEPT", slot: 1 });
  assert.equal(ma.debug().queued, DEFERRED_EVENTS_MAX);
  ma.dispose();
  resolve({ engine: eng }); await flush();
  assert.equal(log.claims + log.hot + log.play.length, 0);
  const bad = createMatchAudio({ load: () => Promise.reject(new Error("hors ligne")) });
  await flush();
  assert.doesNotThrow(() => { bad.event({ id: 1, type: "GOAL", team: 0 }); bad.frame(snap(1, "play")); bad.setMenu(true); bad.unlock(); bad.dispose(); });
  const end = createMatchAudio({ load: () => Promise.resolve({ engine: eng }) });
  end.end(); await flush();
  assert.equal(log.end, 1, "fin de match demandée avant le chargement : transmise");
  end.dispose();
});
