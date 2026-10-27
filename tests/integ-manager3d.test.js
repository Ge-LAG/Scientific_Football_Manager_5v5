// Match Manager en 3D de bout en bout sur le nouveau moteur et le nouveau rendu (I5) : rythme de la tranche affichée
// (animation, gestes chorégraphiés, ralenti) à ×1/×2/×4, banc de touche et remplacements.
// Chaîne réelle : ManagerRoom (graine fixe) → m.snap → adaptateur de la vue 3D → suivi des actions de la vue.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createManagerAdapter } from "../src/three/managerAdapter.js";
import { createActionTracker, actionPhase, SKILLS } from "../src/three/render/avatarState.js";
import { REPLAY, goalReplay } from "../src/three/render/matchMoments.js";
import { ManagerEngine } from "../shared/manager/engine.js";
import { ManagerRoom, STEP_MS } from "../shared/rooms/managerRoom.js";

const H = { name: "Alpha", colors: ["#00F0FF", "#0A0A12"], lineup: ["djilani", "lucien", "thibault", "joffrey", "loic"], bench: ["mederic", "guillaume", "henry"], formation: "2-2", strategy: "attack", loadouts: {} };
const W = { name: "Beta", colors: ["#FF00E5", "#0A0A12"], lineup: ["patrice", "roland", "theo", "aurelien", "yacine"], bench: ["romain", "franck"], formation: "2-2", strategy: "attack", loadouts: {} };

const rooms = []; after(() => { for (const r of rooms) r.close(); }); // fermées même après un échec
// salle solo regardée en 3D, managers virtuels retirés (même déroulé à toutes les vitesses), horloge injectée
function watchedRoom(speed, { seed = 7, halfTicks = 900 } = {}) {
  const clk = { now: 1000 }; const snaps = [];
  const room = new ManagerRoom({ code: "I5" + speed + seed, opts: { bot: "chercheur", speed, halfTicks }, clock: () => clk.now }); rooms.push(room);
  room.join({ id: "solo", pseudo: "solo", guestId: "gsolo0000", send: m => { if (m.t === "m.snap") snaps.push(m); } });
  for (const [side, T] of [["home", H], ["away", W]]) Object.assign(room.seats[side], { lineup: [...T.lineup], bench: [...T.bench], picks: [...T.lineup, ...T.bench], formation: "2-2", strategy: "attack", ready: true, loadouts: {} });
  room.seats.away.bot = "chercheur";
  room.phase = "setup"; room.startMatch(); clearInterval(room.loop);
  room.engine = new ManagerEngine({ home: H, away: W, seed, halfTicks, halftimeTicks: 100 * speed }); room.bots = {};
  room.handle("solo", { t: "m.view", d3: true });
  return { room, snaps, tick(gap = 1) { clk.now += STEP_MS * gap; room.pump(); } };
}

test("adaptateur : rythme de la tranche = temps de jeu par seconde de présentation (×1/×2/×4, rattrapage), ×1 pendant un but regardé", () => {
  for (const gap of [1, 9]) for (const speed of [1, 2, 4]) {
    const w = watchedRoom(speed); const ad = createManagerAdapter(null); const seen = { play: new Set(), goal: [] };
    for (let i = 0; i < 20000 && w.room.phase === "playing" && seen.goal.length < 12; i++) {
      w.tick(gap);
      for (const m of w.snaps.splice(0)) {
        const r = ad.convert(m.s, m.aev);
        assert.ok(r.snap.ts > 0 && Number.isFinite(r.snap.ts));
        if (m.s.arena.ph === "play" && m.s.ts === speed) seen.play.add(Math.round(r.snap.ts * 1000) / 1000);
        if (m.s.arena.ph === "goal" && m.s.ts === 1) seen.goal.push(r.snap.ts);
      }
    }
    const tag = `×${speed}, retard ${gap}`;
    // en jeu courant, chaque intervalle « pur » (non mêlé à une phase de but) est lu exactement à la vitesse choisie
    assert.ok([...seen.play].includes(speed), `${tag} : ${[...seen.play]}`);
    assert.ok([...seen.play].every(v => v <= speed + 1e-9 && v >= 1 - 1e-9), `${tag} : ${[...seen.play]}`);
    assert.ok(seen.goal.length > 3, tag + " : un but regardé");
    assert.ok(seen.goal.filter(v => Math.abs(v - 1) < 1e-9).length >= seen.goal.length - 1, tag + " : phase de but lue à ×1");
    w.room.close();
  }
});

// Instantanés d'un passage lu à ×k (une tranche de présentation = 1/30 s, k pas de simulation ; envoi 2 tranches sur 3
// comme la salle) pendant lequel un joueur réussit un crochet de 0,35 s de JEU (champ action de la simulation).
function gestureSnaps(k, { dur = 0.35, g0 = 1.0 } = {}) {
  const snaps = []; let slice = 0;
  for (let n = 0; n < 60; n++) {
    slice++; if (slice % 3 === 0) continue; // décimation de la salle
    const pt = slice / 30, game = pt * k;
    const act = game >= g0 && game < g0 + dur ? "cut" : "";
    snaps.push({ t: pt, ts: k, b: [0, 0.11, 0, 0, 0, 0, 3], p: Array.from({ length: 10 }, (_, i) => [0, 0, 0, 0, 0, 100, 0, 0, i === 3 ? act : "", 0, 1, 0, 0]) });
  }
  return snaps;
}
test("gestes chorégraphiés : joués jusqu'au bout à ×2 et ×4 comme à ×1 (avant : coupés au quart à ×4)", () => {
  for (const k of [1, 2, 4]) {
    const tr = createActionTracker(); let prev = null;
    for (const s of gestureSnaps(k)) { tr.observe(s, prev, false); prev = s; }
    const run = tr.runsOf(3).find(r => r.action === "cut"); assert.ok(run && Number.isFinite(run.t1), `×${k} : geste suivi`);
    // phase du geste aux instants de rendu (60 images/s) pendant le geste, avec et sans le rythme de la tranche
    let best = 0, bestRaw = 0;
    for (let rt = run.t0; rt < run.t1; rt += 1 / 60 / Math.max(1, k)) {
      const a = tr.activeAt(3, rt, k), b = tr.activeAt(3, rt);
      if (a?.action === "cut") best = Math.max(best, actionPhase("cut", a.tau));
      if (b?.action === "cut") bestRaw = Math.max(bestRaw, actionPhase("cut", b.tau));
    }
    assert.ok(best >= 0.75, `×${k} : geste joué jusqu'à ${best.toFixed(2)}`);
    if (k === 1) assert.equal(bestRaw, best, "×1 (et Arène) : inchangé");
    else assert.ok(bestRaw < best / k * 1.5, `×${k} : sans le rythme de la tranche, seulement ${bestRaw.toFixed(2)}`);
  }
  assert.ok(SKILLS.has("cut"));
});

test("ralenti d'un but : fenêtre et rythme en temps de JEU quelle que soit la vitesse ; Arène inchangée", () => {
  const arena = goalReplay({ type: "GOAL" }, 100, 50);
  assert.deepEqual(arena, { start: 100 - REPLAY.before, end: 100 + REPLAY.after, beginAt: 50 + REPLAY.delay, rate: REPLAY.speed, k: 1, gameRate: REPLAY.speed });
  for (const k of [1, 2, 4]) {
    const r = goalReplay({ type: "GOAL", ts: k }, 10, 0);
    assert.ok(Math.abs((10 - r.start) * k - REPLAY.before) < 1e-9 && Math.abs((r.end - 10) * k - REPLAY.after) < 1e-9, `×${k} : fenêtre en jeu`);
    assert.ok(Math.abs((r.end - r.start) / r.rate - (REPLAY.before + REPLAY.after) / REPLAY.speed) < 1e-9, `×${k} : même durée réelle`);
    assert.equal(r.rate * k, REPLAY.speed); assert.equal(r.gameRate, REPLAY.speed);
    assert.equal(r.beginAt, REPLAY.delay, "célébration en direct d'abord");
  }
});

test("remplacement : un seul poste reconstruit, le banc de touche perd un remplaçant (vue 3D)", () => {
  const e = new ManagerEngine({ home: H, away: W, seed: 6, halfTicks: 300 });
  const ad = createManagerAdapter({ home: H, away: W });
  const r0 = ad.convert(e.snapshot({ arena: true }), []);
  assert.equal(r0.changed, true); assert.deepEqual(r0.bench, [3, 2]);
  for (let i = 0; i < 30; i++) e.tick();
  assert.equal(ad.convert(e.snapshot({ arena: true }), []).changed, false);
  assert.ok(e.applyCommand({ side: "away", type: "sub", out: "yacine", in: "romain" }));
  const r1 = ad.convert(e.snapshot({ arena: true }), []);
  assert.equal(r1.changed, true); assert.deepEqual(r1.bench, [3, 1]);
  assert.deepEqual(r1.slots.map((s, i) => s.charId === r0.slots[i].charId ? null : [i, s.charId]).filter(Boolean), [[9, "romain"]]);
  // le remplaçant entre à la place du sortant (même position affichée, pas de saut)
  const s = e.snapshot({ arena: true }).arena;
  assert.deepEqual(r1.snap.p[9].slice(0, 2), s.p[9].slice(0, 2));
});
