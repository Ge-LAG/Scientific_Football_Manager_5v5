// W-057 A3 / A8 : célébrations déterministes (B3), joie collective, abattement, attentes d'arrêt de jeu.
import { test } from "node:test";
import assert from "node:assert/strict";
import { goalReaction, joinRun, stoppageIdle, endReaction, CELEBRATIONS, CHEERS, DEJECTIONS, hash32 } from "../src/three/visual/avatar/celebrations.js";

const team = s => (s < 5 ? 0 : 1), keeper = s => s % 5 === 0;
const reactionsFor = (goalKey, scorer, scoringTeam) =>
  Array.from({ length: 10 }, (_, s) => goalReaction({ goalKey, slot: s, team: team(s), keeper: keeper(s), scorer, scoringTeam }));

test("B3 : même but → mêmes célébrations sur tous les écrans, quel que soit l'ordre de calcul", () => {
  const a = reactionsFor(17, 3, 0);
  const b = reactionsFor(17, 3, 0).reverse().reverse();
  assert.deepEqual(a, b);
  // ordre différent (autre client qui parcourt les joueurs à l'envers)
  const c = Array.from({ length: 10 }, (_, k) => 9 - k).map(s => goalReaction({ goalKey: 17, slot: s, team: team(s), keeper: keeper(s), scorer: 3, scoringTeam: 0 })).reverse();
  assert.deepEqual(a, c);
  assert.equal(hash32(1, 2, 3), hash32(1, 2, 3));
  assert.notEqual(hash32(1, 2, 3), hash32(3, 2, 1));
});

test("rôles : buteur (célébration perso), coéquipiers (joie), gardien (joie sur place), adversaires (abattement)", () => {
  const r = reactionsFor(4, 2, 0);
  assert.equal(r[2].kind, "personal"); assert.equal(r[2].action, "celebrate");
  for (const s of [1, 3, 4]) { assert.equal(r[s].kind, "join"); assert.equal(r[s].action, "cheer"); assert.ok(CHEERS.includes(r[s].name)); }
  assert.equal(r[0].kind, "keeperCheer");
  for (let s = 5; s < 10; s++) { assert.equal(r[s].action, "dejected"); assert.ok(DEJECTIONS.includes(r[s].name)); }
  assert.ok(["kneel", "crouch"].includes(r[5].name), "gardien battu : à genoux ou accroupi");
});

test("variété d'un but à l'autre ; jamais de glissade à genoux pour un gardien ; choix cosmétique respecté", () => {
  const names = new Set();
  for (let g = 0; g < 40; g++) names.add(goalReaction({ goalKey: g, slot: 7, team: 1, scorer: 7, scoringTeam: 1 }).name);
  assert.equal(names.size, CELEBRATIONS.length, "les 4 célébrations apparaissent");
  for (let g = 0; g < 60; g++) assert.notEqual(goalReaction({ goalKey: g, slot: 0, team: 0, keeper: true, scorer: 0, scoringTeam: 0 }).name, "kneeSlide");
  assert.equal(goalReaction({ goalKey: 9, slot: 3, team: 0, scorer: 3, scoringTeam: 0, preferred: "robot" }).name, "robot");
});

test("course vers le buteur : départ décalé, arrivée près de lui, freinage sans à-coup, déterministe", () => {
  const scorer = { x: 15, z: 2 }, from = { x: 6, z: -4 };
  let prev = joinRun({ tSince: 0, from, scorer, goalKey: 3, slot: 4 });
  assert.deepEqual([prev.x, prev.z], [from.x, from.z]);
  let arrivedAt = null;
  for (let t = 0.02; t < 4; t += 0.02) {
    const r = joinRun({ tSince: t, from, scorer, goalKey: 3, slot: 4 });
    assert.ok(Math.hypot(r.x - prev.x, r.z - prev.z) <= 6.5 * 0.02 + 1e-6, "vitesse ≤ 6,5 m/s");
    if (r.arrived && arrivedAt == null) arrivedAt = t;
    prev = r;
  }
  assert.ok(arrivedAt > 1 && arrivedAt < 2.6, `arrivée en ${arrivedAt?.toFixed(2)} s`);
  const d = Math.hypot(prev.x - scorer.x, prev.z - scorer.z);
  assert.ok(d >= 0.95 && d <= 1.45, `autour du buteur (${d.toFixed(2)} m)`);
  assert.ok(Math.abs(Math.atan2(scorer.z - prev.z, scorer.x - prev.x) - prev.facing) < 1e-6, "tourné vers le buteur");
  assert.deepEqual(joinRun({ tSince: 1.3, from, scorer, goalKey: 3, slot: 4 }), joinRun({ tSince: 1.3, from, scorer, goalKey: 3, slot: 4 }));
  // trop loin : célèbre sur place
  const far = joinRun({ tSince: 2, from: { x: -18, z: 0 }, scorer, goalKey: 3, slot: 4 });
  assert.equal(far.arrived, true); assert.equal(far.x, -18);
});

test("arrêts de jeu : mur sur coup franc dangereux, mains sur les hanches ou les genoux, jamais en mouvement", () => {
  const sp = { k: "freekick", tm: 0, x: 10, z: 1, p: 2 };
  assert.deepEqual(stoppageIdle({ phase: "setpiece", sp, slot: 7, team: 1, x: 14.4, z: 1.4 }), { action: "wall", variant: 0 });
  assert.equal(stoppageIdle({ phase: "setpiece", sp, slot: 5, team: 1, keeper: true, x: 19.5, z: 0 }), null, "gardien : garde prête");
  assert.equal(stoppageIdle({ phase: "setpiece", sp, slot: 2, team: 0, x: 9.5, z: 1 }), null, "le tireur");
  assert.equal(stoppageIdle({ phase: "setpiece", sp, slot: 7, team: 1, x: 14.4, z: 1.4, speed: 2 }), null, "en mouvement");
  assert.equal(stoppageIdle({ phase: "play", slot: 3 }), null);
  assert.deepEqual(stoppageIdle({ phase: "halftime", slot: 3, stamina: 30 }), { action: "stop", variant: 1 }, "fatigué : mains sur les genoux");
  const many = Array.from({ length: 10 }, (_, s) => stoppageIdle({ phase: "kickoff", slot: s, team: team(s), keeper: keeper(s) }));
  assert.ok(many.filter(Boolean).length >= 3 && many.some(m => m === null), "attitudes variées");
  assert.equal(many[0], null, "gardien au coup d'envoi : garde");
});

test("fin de match : vainqueurs joyeux, vaincus abattus, nul en attente", () => {
  assert.equal(endReaction({ team: 0, slot: 1, score: [3, 1] }).action, "cheer");
  assert.equal(endReaction({ team: 1, slot: 6, score: [3, 1] }).action, "dejected");
  assert.equal(endReaction({ team: 1, slot: 6, score: [2, 2] }).action, "stop");
});
