// W-057 A2 / A3 / A4 (revue de l'étape 5) : chronologie d'un but (célébration en direct puis ralenti), retour
// immédiat des actions du joueur local, auteur des buts contre son camp. Modules purs, sans WebGL.
import { test } from "node:test";
import assert from "node:assert/strict";
import { REPLAY, replayPlan, goalTimeline, ownFeedback, createFeedbackGate, createTouchTracker } from "../src/three/render/matchMoments.js";
import { joinRun, goalReaction } from "../src/three/visual/avatar/celebrations.js";
import { ArenaSim, GOAL_PAUSE, FIELD } from "../shared/action/sim.js";

test("but : célébration de groupe et abattement visibles EN DIRECT avant le ralenti, ralenti fini avant le coup d'envoi", () => {
  const tl = goalTimeline();
  assert.ok(tl.liveCelebration >= 2.5, `célébration en direct ${tl.liveCelebration} s (avant : 0,9 s)`);
  assert.ok(tl.replayEnd <= tl.kickoff - 0.4, `ralenti fini ${tl.replayEnd.toFixed(2)} s, coup d'envoi ${tl.kickoff} s`);
  assert.ok(tl.liveAfter >= 0.4, "encore un peu de direct après le ralenti");
  assert.ok(REPLAY.before >= 2 && REPLAY.speed < 1, "le ralenti montre bien l'action (≥ 2 s avant le but)");
  // un coéquipier à 9 m du buteur l'a rejoint (célébration de groupe) avant le début du ralenti
  const scorer = { x: 15, z: 0 };
  for (let slot = 1; slot < 5; slot++) {
    const from = { x: 15 - 9 * Math.cos(slot), z: 9 * Math.sin(slot) };
    const r = joinRun({ tSince: tl.liveCelebration - 0.25, from, scorer, goalKey: 42, slot });
    assert.equal(r.arrived, true, `place ${slot} arrivée avant le ralenti`);
  }
  // l'équipe qui encaisse est abattue pendant tout ce temps (réaction déterministe)
  assert.equal(goalReaction({ goalKey: 42, slot: 7, team: 1, scoringTeam: 0, scorer: 3 }).kind, "dejected");
  // plan d'un but au temps de simulation 30 s, joué à l'horloge locale 100 s
  assert.deepEqual(replayPlan(30, 100), { start: 30 - REPLAY.before, end: 30 + REPLAY.after, beginAt: 100 + REPLAY.delay });
  // l'ancien réglage (0,9 s après le but, 2,8 s avant / 0,3 s après à 65 %) recouvrait presque toute la pause
  const old = goalTimeline({ o: { before: 2.8, after: 0.3, speed: 0.65, delay: 0.9 } });
  assert.ok(old.liveCelebration < 1 && old.liveAfter < 0.5);
  assert.equal(tl.kickoff, GOAL_PAUSE - 0.1);
});

test("retour immédiat du joueur local : son et vibration à la réception, pas une deuxième fois au rendu", () => {
  const me = 3;
  const shot = { type: "SHOT", slot: me, power: 30 };
  assert.deepEqual(ownFeedback(shot, me), { sound: ["kick", 1], rumble: [0.35, 0.5, 110] });
  assert.equal(ownFeedback({ type: "SHOT", slot: 6, power: 30 }, me), null, "tir d'un autre joueur : au rendu");
  assert.deepEqual(ownFeedback({ type: "TACKLE", slot: 6, victim: me }, me), { rumble: [0.9, 0.4, 220] }, "taclé : vibration seule");
  assert.deepEqual(ownFeedback({ type: "TACKLE", slot: me, victim: 6 }, me).sound, ["tackle"]);
  assert.deepEqual(ownFeedback({ type: "POWERUP", slot: me, effect: "dash" }, me).sound, ["powerUp"]);
  assert.deepEqual(ownFeedback({ type: "POWERUP", slot: 6, effect: "freezeNearest", victim: me }, me), { rumble: [0.6, 0.6, 300] });
  assert.deepEqual(ownFeedback({ type: "SKILL", slot: me, move: "nutmeg" }, me), { sound: ["pass"] });
  assert.equal(ownFeedback({ type: "GOAL", slot: me, team: 0 }, me), null, "le but suit l'image (célébration du stade)");
  assert.equal(ownFeedback(shot, null), null, "spectateur : rien d'immédiat");
  const gate = createFeedbackGate();
  assert.equal(gate.given(shot), null);
  assert.deepEqual(gate.receipt(shot, me).sound, ["kick", 1]);
  assert.deepEqual(gate.given(shot).rumble, [0.35, 0.5, 110], "au rendu : déjà donné, ni son ni vibration rejoués");
  const other = { type: "SHOT", slot: 6 };
  assert.equal(gate.receipt(other, me), null);
  assert.equal(gate.given(other), null, "tir d'un autre : son au rendu, avec l'image");
});

test("but contre son camp (simulation réelle) : la simulation l'émet sans buteur, l'auteur est retrouvé au fil des touches", () => {
  const IDS = ["djilani", "lucien", "thibault", "joffrey", "loic", "patrice", "roland", "theo", "aurelien", "mederic"];
  const sim = new ArenaSim({ slots: IDS.map(c => ({ charId: c })), seed: 5, halfSeconds: 60 });
  sim.phase = "play";
  // un défenseur de l'équipe 1 (place 6) frappe vers son propre but (x = +HX, attaqué par l'équipe 0)
  const p6 = sim.players[6];
  for (const p of sim.players) if (p !== p6) { p.x = -15; p.z = p.slot - 5; }
  Object.assign(p6, { x: FIELD.HX - 4, z: 0, facing: 0 }); Object.assign(sim.ball, { owner: 6, last: 6, x: FIELD.HX - 3.5, z: 0 }); // ballon pris (comme touch())
  const tracker = createTouchTracker(s => sim.players[s]?.team ?? -1);
  let sent = 0, goal = null, author;
  for (let i = 0; i < 200 && !goal; i++) {
    sim.setInput(6, { aim: 0, shoot: i < 4 }); sim.step();
    const evs = sim.events.slice(sent); sent = sim.events.length;
    const found = tracker.observe(evs, sim.snapshot());
    const g = evs.find(e => e.type === "GOAL");
    if (g) { goal = g; author = found.get(g); }
  }
  assert.ok(goal, "but marqué");
  assert.equal(goal.own, true); assert.equal(goal.slot, -1, "la simulation n'indique pas l'auteur");
  assert.equal(goal.team, 0);
  assert.equal(author, 6, "auteur retrouvé : le défenseur qui a frappé");
  // l'auteur n'est retenu que s'il est de l'équipe qui encaisse ; remis à zéro au coup d'envoi
  const t2 = createTouchTracker(s => (s < 5 ? 0 : 1));
  t2.observe([{ type: "SHOT", slot: 2 }], { b: [0, 0, 0, 0, 0, 0, -1] });
  assert.equal(t2.observe([{ type: "GOAL", slot: -1, own: true, team: 0 }], null).size, 0, "dernier toucher de l'équipe qui marque : inconnu");
  t2.observe([{ type: "BLOCK", slot: 8 }], null);
  assert.equal([...t2.observe([{ type: "GOAL", slot: -1, own: true, team: 0 }], null).values()][0], 8, "contre du défenseur");
  t2.observe([{ type: "KICKOFF" }], null);
  assert.equal(t2.last, -1);
});
