// Vue du match Manager (W-055 A2/A3/A4, B14) : adaptateur passe-plat de la vue 3D (horloge de présentation
// selon la vitesse de lecture, vitesses en temps de jeu), instantané C2 (durées et recharges des power-ups),
// rapport → défis du jour (reportModel).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createManagerAdapter } from "../src/three/managerAdapter.js";
import { challengePayload, scorersOf } from "../src/pages/manager/reportModel.js";
import { ManagerEngine, TICKS_PER_SEC } from "../shared/manager/engine.js";
import { evaluate, applyMatch, dailyFor } from "../shared/challenges.js";
import { getPowerUp } from "../shared/data/content.js";
import { ManagerRoom, STEP_MS } from "../shared/rooms/managerRoom.js";
import { REPLAY, goalReplay } from "../src/three/render/matchMoments.js";

const A = { name: "Alpha", colors: ["#00F0FF", "#0A0A12"], lineup: ["djilani", "lucien", "thibault", "joffrey", "loic"], bench: ["mederic"], formation: "2-2", strategy: "equilibre", looks: { loic: { outfit: "rockstar" } }, loadouts: { loic: ["pu_physique_meca_vecteur", "pu_physique_meca_newton"] } };
const B = { name: "Beta", colors: ["#FF00E5", "#0A0A12"], lineup: ["patrice", "roland", "theo", "aurelien", "yacine"], bench: [], formation: "2-2", strategy: "equilibre", bot: "nobel" };

test("adaptateur 3D : horloge de présentation = temps de jeu / vitesse ; événements recalés ; vitesses inchangées", () => {
  for (const ts of [1, 2, 4]) {
    const e = new ManagerEngine({ home: A, away: B, seed: 5, halfTicks: 300 });
    const ad = createManagerAdapter({ home: A, away: B });
    let s = e.snapshot({ ts }); let r = ad.convert(s, []);
    assert.equal(r.changed, true); assert.equal(r.slots.length, 10);
    assert.equal(r.slots[4].charId, "loic"); assert.deepEqual(r.slots[4].look, A.looks.loic); assert.deepEqual(r.slots[4].loadout, A.loadouts.loic);
    const pt0 = r.snap.t, t0 = s.arena.t;
    let aevFrom = e.sim.events.length;
    for (let i = 0; i < 40; i++) e.tick();
    s = e.snapshot({ ts }); const aev = e.sim.events.slice(aevFrom);
    r = ad.convert(s, aev);
    assert.ok(Math.abs((r.snap.t - pt0) - (s.arena.t - t0) / ts) < 1e-9, `×${ts} : présentation`);
    assert.equal(r.changed, false); assert.equal(ad.timeScale(), ts);
    for (const ev of r.events) assert.ok(ev.t >= pt0 - 1e-9 && ev.t <= r.snap.t + 1e-9, "événement dans l'intervalle de présentation");
    for (let i = 0; i < 10; i++) { assert.equal(r.snap.p[i][2], s.arena.p[i][2]); assert.equal(r.snap.p[i][3], s.arena.p[i][3]); } // vitesses en temps de jeu
    assert.deepEqual(r.snap.b, s.arena.b);
  }
});

// Ralenti d'un but dans la vue 3D d'un match Manager regardé : la vue (arenaView.js → matchMoments.goalReplay, la
// MÊME fonction qu'ici) rejoue [t − before/ts ; t + after/ts] du temps de PRÉSENTATION à speed/ts, ts étant porté par
// l'événement converti. Sans ce ts, à ×4 le « ralenti » montrait 4 fois plus de jeu en accéléré. Le temps de
// présentation est l'horloge de lecture de la salle (une tranche = 1/30 s), exacte même quand un intervalle de
// rattrapage (machine lente, partie locale) mêle des tranches à ×4 et à ×1 : sans elle, le ralenti ne montrait que la
// dernière demi-seconde. L'animation du ralenti (jambes, ballon) suit le rythme de la tranche AFFICHÉE (snap.ts de
// l'adaptateur × rate) : REPLAY.speed s de jeu par seconde réelle à toutes les vitesses (I5 ; avant, rate × échelle
// courante = ×1 pendant la phase de but : 4 fois trop lent à ×4).
// Chaîne réelle : salle à graine fixe (managers virtuels retirés : même déroulé à toutes les vitesses) → m.snap
// → adaptateur ; intervalles de 33 ms (gap 1) ou retard de 9 intervalles à chaque appel (gap 9 : 6 tranches).
test("ralenti d'un but : même durée de jeu avant le but, même rythme (jeu et animation), à ×1, ×2 et ×4, même en rattrapage", () => {
  const H = { ...A, bench: ["mederic", "guillaume", "henry"], strategy: "attack" }, W = { ...B, bench: ["romain", "franck", "david"], strategy: "attack", bot: null };
  let goalGameT = null;
  for (const gap of [1, 9]) for (const speed of [1, 2, 4]) {
    const tag = `×${speed}, retard ${gap}`;
    const clk = { now: 1000 }; const snaps = [];
    const room = new ManagerRoom({ code: "RP" + speed + gap, opts: { bot: "chercheur", speed, halfTicks: 600 }, clock: () => clk.now });
    room.join({ id: "solo", pseudo: "solo", guestId: "gsolo0000", send: m => { if (m.t === "m.snap") snaps.push(m); } });
    for (const [side, T] of [["home", H], ["away", W]]) Object.assign(room.seats[side], { lineup: [...T.lineup], bench: [...T.bench], picks: [...T.lineup, ...T.bench], formation: "2-2", strategy: "attack", ready: true, loadouts: {} });
    room.seats.away.bot = "chercheur";
    room.phase = "setup"; room.startMatch(); clearInterval(room.loop);
    room.engine = new ManagerEngine({ home: H, away: W, seed: 7, halfTicks: 600, halftimeTicks: 100 * speed }); room.bots = {};
    room.handle("solo", { t: "m.view", d3: true });
    const ad = createManagerAdapter(null); const conv = []; let goal = null;
    for (let i = 0; i < 20000 && room.phase === "playing"; i++) {
      clk.now += STEP_MS * gap; room.pump();
      for (const m of snaps.splice(0)) {
        const r = ad.convert(m.s, m.aev); conv.push([r.snap.t, m.s.arena.t, m.s.arena.ph, m.s.ts, !!goal, r.snap.ts]);
        const g = r.events.find(e => e.type === "GOAL"); if (g && !goal) goal = { ev: g, t: m.aev.find(e => e.type === "GOAL").t };
      }
      if (goal && conv.at(-1)[2] !== "goal") break;
    }
    assert.ok(goal, tag + " : un but");
    goalGameT ??= goal.t; assert.equal(goal.t, goalGameT, "même déroulé à toutes les vitesses");
    assert.equal(goal.ev.ts, speed, tag + " : échelle de la lecture qui a mené au but");
    // phase de but (6,2 s de jeu) lue à ×1 pour le spectateur 3D
    const after = conv.filter(c => c[4] && c[2] === "goal");
    assert.ok(after.length >= 3 && after.every(c => c[3] === 1), tag + " : phase de but à ×1");
    // règle de la vue, puis retour au temps de jeu (interpolation linéaire entre instantanés)
    const { start, end, rate, k, gameRate } = goalReplay(goal.ev, goal.ev.t, 0);
    assert.equal(k, speed); assert.equal(gameRate, REPLAY.speed);
    const game = pt => { for (let i = 1; i < conv.length; i++) if (conv[i][0] >= pt) { const [p0, g0] = conv[i - 1], [p1, g1] = conv[i]; return p1 > p0 ? g0 + (pt - p0) / (p1 - p0) * (g1 - g0) : g1; } return conv.at(-1)[1]; };
    const before = goal.t - game(start), real = (end - start) / rate, toGoal = (goal.ev.t - start) / rate;
    assert.ok(Math.abs(before - REPLAY.before) < 0.15, `${tag} : ${before.toFixed(2)} s de jeu avant le but`);
    assert.ok(Math.abs(real - (REPLAY.before + REPLAY.after) / REPLAY.speed) < 0.05, `${tag} : durée réelle ${real.toFixed(2)} s`);
    assert.ok(Math.abs(before / toGoal - REPLAY.speed) < 0.04, `${tag} : ${(before / toGoal).toFixed(2)} s de jeu par seconde réelle (ralenti)`);
    // rythme de l'animation au ralenti : tranches affichées pendant la fenêtre (avant le but) lues à `speed` par l'adaptateur
    const shown = conv.filter(c => c[0] > start + 0.02 && c[0] <= goal.ev.t && !c[4]);
    assert.ok(shown.length >= 1, tag + " : instantanés dans la fenêtre du ralenti");
    for (const c of shown) assert.ok(Math.abs(rate * c[5] - REPLAY.speed) < 0.02, `${tag} : animation ${(rate * c[5]).toFixed(2)} s de jeu par seconde réelle`);
    room.close();
  }
});

test("adaptateur 3D : un remplacement reconstruit les joueurs affichés", () => {
  const e = new ManagerEngine({ home: A, away: B, seed: 6, halfTicks: 300 });
  const ad = createManagerAdapter({ home: A, away: B });
  ad.convert(e.snapshot(), []);
  for (let i = 0; i < 20; i++) e.tick();
  assert.ok(e.applyCommand({ side: "home", type: "sub", out: "loic", in: "mederic" }));
  const r = ad.convert(e.snapshot(), []);
  assert.equal(r.changed, true); assert.equal(r.slots[4].charId, "mederic");
  assert.equal(r.snap.p.length, 10);
});

test("instantané C2 : power-ups (durée, recharge, vitesse de lecture), joueurs, coups de pied arrêtés, sans cartons (B12/B14)", () => {
  const e = new ManagerEngine({ home: A, away: B, seed: 7, halfTicks: 300 });
  while (e.phase !== "play") e.tick();
  assert.ok(e.activatePowerUp("home", "loic", "pu_physique_meca_newton"));
  const s = e.snapshot({ ts: 2 });
  const pu = getPowerUp("pu_physique_meca_newton");
  const act = s.pu.find(a => a.id === pu.id);
  assert.equal(act.pid, "loic"); assert.equal(act.dur, pu.arena.duration * TICKS_PER_SEC);
  assert.ok(act.until - s.t > 0 && act.until - s.t <= act.dur);
  assert.equal(s.cdl[pu.id], pu.arena.cooldown * TICKS_PER_SEC);
  assert.ok(s.cd[pu.id] - s.t > 0 && s.cd[pu.id] - s.t <= s.cdl[pu.id]);
  assert.equal(s.ts, 2);
  assert.equal(Object.keys(s.p).length, 10);
  for (const row of Object.values(s.p)) { assert.ok(row[0] >= 0 && row[0] <= 100 && row[1] >= 0 && row[1] <= 60); assert.ok(row[2] >= 0 && row[2] <= 100); }
  for (const side of ["home", "away"]) assert.equal(s.teams[side].cards, undefined);
  assert.equal(s.sp, null);
  assert.ok(["pass", "shot", "loose", null].includes(s.ball.k));
});

test("rapport → défis du jour : la charge utile du rapport fait progresser les défis Manager", () => {
  const e = new ManagerEngine({ home: A, away: B, seed: 8, halfTicks: 300 });
  while (e.tick());
  const r = e.report();
  const p = challengePayload(r, { home: A, away: B }, "home", "ABCD");
  assert.equal(p.id, "m:ABCD:home"); assert.equal(p.mode, "manager"); assert.equal(p.bot, "nobel");
  assert.equal(p.goalsFor, r.teams.home.score); assert.equal(p.possession, r.teams.home.stats.possession);
  assert.equal(p.onTarget, r.teams.home.stats.onTarget); assert.equal(p.strategy, "equilibre");
  assert.ok(p.domaines.length >= 5);
  // les défis Manager lisent la charge utile : tirs cadrés, buts, possession (meilleur match), domaines
  assert.equal(evaluate({ kind: "m_shots", n: 99 }, p), p.onTarget);
  assert.equal(evaluate({ kind: "m_goals", n: 99 }, p), p.goalsFor);
  assert.equal(evaluate({ kind: "m_possession", n: 30 }, p), Math.min(30, p.possession));
  assert.equal(evaluate({ kind: "sci_domain_match", domaine: "Informatique" }, p), 1, "Djilani et Lucien alignés");
  const st = { ...dailyFor("2026-10-20", null), defs: [{ id: "x", mode: "manager", kind: "m_possession", n: 30 }] };
  const after = applyMatch(st, p);
  assert.equal(after.progress.x.n, Math.min(30, p.possession)); assert.ok(after.seen.includes(p.id), "match compté une seule fois");
  const goals = r.events.filter(x => x.type === "GOAL" && x.side === "home" && x.pid);
  assert.equal(scorersOf(r, "home").length, new Set(goals.map(g => g.pid)).size, "buteurs (sans les c.s.c.)");
});
