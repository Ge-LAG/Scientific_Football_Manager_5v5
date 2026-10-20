// W-057 A1 / A8 : réactions du public pilotées par les événements, par équipe (module pur, sans WebGL).
import { test } from "node:test";
import assert from "node:assert/strict";
import { FIELD } from "../shared/action/sim.js";
import { reactionsFor, createCrowdDirector, attackProgress, inFinalThird, CHANNELS, OLA_CALM } from "../src/three/visual/crowdReactions.js";

// équipe 0 : places 0..4 (attaque vers +x), équipe 1 : places 5..9 (attaque vers −x)
const teamOf = s => (s >= 0 && s < 5 ? 0 : s >= 5 && s < 10 ? 1 : -1);
const pick = (rs, team, kind) => rs.find(r => r.team === team && r.kind === kind);
const fixedRand = (...vals) => { let i = 0; return () => vals[Math.min(i++, vals.length - 1)]; };
const A = () => [0, 1, 2].map(() => ({ x: 0, y: 0, z: 0, w: 0 }));

test("progression offensive et dernier tiers : symétriques selon l'équipe", () => {
  assert.equal(attackProgress(0, FIELD.HX), 1);
  assert.equal(attackProgress(1, FIELD.HX), -1);
  assert.equal(attackProgress(1, -FIELD.HX), 1);
  assert.ok(inFinalThird(0, FIELD.HX * 0.8) && !inFinalThird(1, FIELD.HX * 0.8));
  assert.ok(inFinalThird(1, -FIELD.HX * 0.8) && !inFinalThird(0, -FIELD.HX * 0.8));
  assert.ok(!inFinalThird(0, 0) && !inFinalThird(0, undefined));
});

test("but : joie, écharpes et tifo chez les buteurs ; consternation chez les encaisseurs ; ola depuis le but marqué", () => {
  for (const team of [0, 1]) {
    const rs = reactionsFor({ type: "GOAL", slot: team * 5 + 3, team }, { teamOf });
    const o = 1 - team;
    assert.equal(pick(rs, team, "cheer").amount, 1);
    assert.equal(pick(rs, team, "scarf").amount, 1);
    assert.equal(pick(rs, team, "tifo").amount, 1);
    assert.equal(pick(rs, o, "dismay").amount, 1);
    assert.equal(pick(rs, o, "cheer"), undefined, "les encaisseurs ne célèbrent pas");
    assert.equal(pick(rs, o, "tifo"), undefined);
    // l'équipe 0 marque dans le but en +x : l'ola part de ce côté
    assert.equal(rs.ola, team === 0 ? 1 : -1);
  }
  // contre son camp (slot −1) : l'équipe créditée est celle de l'événement
  const own = reactionsFor({ type: "GOAL", slot: -1, team: 1, own: true }, { teamOf });
  assert.equal(pick(own, 1, "cheer").amount, 1);
  assert.equal(pick(own, 0, "dismay").amount, 1);
});

test("tir dans le dernier tiers : attente forte des supporters de l'attaquant, plus faible de loin", () => {
  const near = reactionsFor({ type: "SHOT", slot: 2, team: 0, onTarget: true }, { teamOf, x: FIELD.HX - 4 });
  const far = reactionsFor({ type: "SHOT", slot: 2, team: 0, onTarget: true }, { teamOf, x: -2 });
  assert.ok(pick(near, 0, "anticip").amount >= 0.85);
  assert.ok(pick(near, 1, "anticip").amount > 0, "les défenseurs retiennent aussi leur souffle");
  assert.ok(pick(far, 0, "anticip").amount < pick(near, 0, "anticip").amount);
  // équipe 1 : le dernier tiers est côté −x
  const away = reactionsFor({ type: "SHOT", slot: 8, team: 1, onTarget: false }, { teamOf, x: -(FIELD.HX - 3) });
  assert.ok(pick(away, 1, "anticip").amount >= 0.6);
});

test("arrêt, poteau, faute, penalty, fin de match", () => {
  // arrêt du gardien de l'équipe 1 (place 5) : ses supporters applaudissent, ceux du tireur se prennent la tête
  const save = reactionsFor({ type: "SAVE", slot: 5, team: 1 }, { teamOf });
  assert.ok(pick(save, 1, "applause").amount > 0.5);
  assert.ok(pick(save, 0, "dismay").amount > 0.3);
  const post = reactionsFor({ type: "POST", slot: 3, team: 0 }, { teamOf });
  assert.ok(pick(post, 0, "dismay").amount > 0.5 && pick(post, 1, "applause"));
  // faute contre l'équipe à domicile (victime place 2) : sifflets du domicile, à pleine intensité
  const fh = reactionsFor({ type: "FOUL", slot: 7, team: 1, victim: 2 }, { teamOf });
  assert.equal(pick(fh, 0, "boo").amount, 1);
  assert.equal(pick(fh, 1, "boo"), undefined);
  // faute contre l'équipe extérieure : sifflets des visiteurs, un peu moins forts
  const fa = reactionsFor({ type: "FOUL", slot: 2, team: 0, victim: 7 }, { teamOf });
  assert.ok(pick(fa, 1, "boo").amount > 0.5 && pick(fa, 1, "boo").amount < 1);
  const pen = reactionsFor({ type: "PENALTY", slot: 4, team: 0 }, { teamOf });
  assert.ok(pick(pen, 0, "anticip").amount > 0.9 && pick(pen, 1, "boo"));
  const win = reactionsFor({ type: "END", slot: -1, team: -1, score: [1, 3] }, { teamOf });
  assert.equal(pick(win, 1, "cheer").amount, 1);
  assert.ok(pick(win, 0, "dismay") && pick(win, 0, "applause"), "les perdants applaudissent tout de même");
  const draw = reactionsFor({ type: "END", slot: -1, team: -1, score: [2, 2] }, { teamOf });
  assert.ok(pick(draw, 0, "applause") && pick(draw, 1, "applause") && !pick(draw, 0, "cheer"));
  // événement inconnu ou sans équipe : aucune réaction, aucune erreur
  assert.deepEqual([...reactionsFor({ type: "CALL", slot: 3, team: 0 }, { teamOf })], []);
  assert.deepEqual([...reactionsFor({ type: "SAVE", slot: -1, team: -1 }, {})], []);
});

test("directeur : maintien puis décroissance ; l'attente retombe après l'arrêt", () => {
  const d = createCrowdDirector({ rand: () => 0.5 });
  d.event({ type: "SHOT", slot: 2, team: 0, onTarget: true }, { teamOf, x: FIELD.HX - 3 });
  assert.ok(d.value(0, "anticip") > 0.85);
  d.event({ type: "SAVE", slot: 5, team: 1 }, { teamOf });
  assert.equal(d.value(0, "anticip"), 0, "l'arrêt coupe l'attente");
  assert.ok(d.value(0, "dismay") > 0.3 && d.value(1, "applause") > 0.5);
  const dismay0 = d.value(0, "dismay");
  d.update(0.5, { phase: "play" });
  assert.equal(d.value(0, "dismay"), dismay0, "maintenu pendant le hold");
  for (let i = 0; i < 40; i++) d.update(0.25, { phase: "play" });
  assert.ok(d.value(0, "dismay") < 0.05 && d.value(1, "applause") < 0.05, "retour au calme");
});

test("directeur : excitation propre à chaque équipe (et non |ballon.x|)", () => {
  const run = (ballX, ownerTeam) => { const d = createCrowdDirector({ rand: () => 0.5 }); d.update(0.1, { phase: "kickoff" }); for (let i = 0; i < 60; i++) d.update(0.1, { ballX, ownerTeam, phase: "play" }); return [...d.excite]; };
  // équipe 0 porte le ballon près du but adverse (+x) : ses supporters s'enflamment, pas ceux de l'équipe 1
  const a = run(FIELD.HX - 3, 0);
  assert.ok(a[0] > 0.75, `domicile ${a[0]}`);
  assert.ok(a[1] < 0.6 && a[0] - a[1] > 0.2);
  // situation miroir : l'équipe 1 attaque vers −x
  const b = run(-(FIELD.HX - 3), 1);
  assert.ok(Math.abs(b[1] - a[0]) < 1e-9 && Math.abs(b[0] - a[1]) < 1e-9, "symétrique");
  // |ballon.x| identique mais possession inverse : l'excitation change d'équipe (l'ancienne formule était symétrique)
  const c = run(FIELD.HX - 3, 1);
  assert.ok(c[0] < a[0] - 0.2, "le domicile ne s'enflamme pas quand l'adversaire ressort de sa surface");
  // uniformes : (joie, attente, consternation, sifflets) et (applaudissements, écharpes, tifo, excitation), neutres en 3e
  const d = createCrowdDirector({ rand: () => 0.5 });
  d.event({ type: "GOAL", slot: 3, team: 0 }, { teamOf });
  d.update(0.1, { ballX: FIELD.HX, phase: "goal" });
  const TA = A(), TB = A();
  d.fill(TA, TB);
  assert.equal(TA[0].x, 1); assert.equal(TA[1].z, 1); assert.equal(TB[0].y, 1); assert.equal(TB[0].z, 1);
  assert.ok(TA[2].x > 0 && TA[2].x < 1, "les neutres applaudissent un peu");
  assert.equal(TA[2].z, 0);
  assert.ok(d.loudness > 0.3 && d.loudness <= 0.95);
});

test("directeur : tifo et écharpes au coup d'envoi (début et reprise), pas après un but", () => {
  const d = createCrowdDirector({ rand: () => 0.5 });
  d.update(0.05, { phase: "kickoff" });
  assert.equal(d.value(0, "tifo"), 1); assert.equal(d.value(1, "tifo"), 1);
  for (let i = 0; i < 100; i++) d.update(0.1, { phase: "play" });
  assert.equal(d.value(0, "tifo"), 0);
  d.event({ type: "GOAL", slot: 7, team: 1 }, { teamOf });
  d.update(0.05, { phase: "goal" });
  d.update(0.05, { phase: "kickoff" });
  assert.equal(d.value(0, "tifo"), 0, "le coup d'envoi après un but ne relance pas le tifo des encaisseurs");
  assert.equal(d.value(1, "tifo"), 1, "tifo des buteurs");
  d.update(0.05, { phase: "halftime" });
  for (let i = 0; i < 100; i++) d.update(0.1, { phase: "halftime" });
  d.update(0.05, { phase: "kickoff" });
  assert.equal(d.value(0, "tifo"), 1, "reprise de la 2e mi-temps");
});

test("directeur : ola spontanée après un long calme, jamais pendant une action ni à l'arrêt", () => {
  // aléa fixé : premier calme tiré à 60 + 0.25 × 60 = 75 s
  const d = createCrowdDirector({ rand: fixedRand(0.25, 0.5, 0.5) });
  assert.equal(d.nextOla, OLA_CALM[0] + 0.25 * (OLA_CALM[1] - OLA_CALM[0]));
  d.update(0.1, { phase: "kickoff" });
  for (let t = 0; t < 70; t += 0.5) d.update(0.5, { phase: "play" });
  assert.equal(d.ola.seq, 0, "pas encore");
  // une action marquante relance l'attention : le compteur de calme repart de zéro
  d.event({ type: "SHOT", slot: 2, team: 0 }, { teamOf, x: 0 });
  for (let t = 0; t < 70; t += 0.5) d.update(0.5, { phase: "play" });
  assert.equal(d.ola.seq, 0, "le tir a remis le calme à zéro");
  for (let t = 0; t < 10; t += 0.5) d.update(0.5, { phase: "play" });
  assert.equal(d.ola.seq, 1, "ola partie après ~75 s de calme");
  assert.equal(d.ola.spontaneous, true);
  // hors jeu (mi-temps) : le calme ne s'accumule pas
  const h = createCrowdDirector({ rand: () => 0 });
  for (let t = 0; t < 200; t += 0.5) h.update(0.5, { phase: "halftime" });
  assert.equal(h.ola.seq, 0);
  // un but déclenche l'ola côté buteur (non spontanée)
  const g = createCrowdDirector({ rand: () => 0.5 });
  g.event({ type: "GOAL", slot: 8, team: 1 }, { teamOf });
  assert.equal(g.ola.seq, 1); assert.equal(g.ola.spontaneous, false); assert.equal(g.ola.a0, Math.PI);
});

test("canaux : tous bornés à [0, 1] quelle que soit la séquence d'événements", () => {
  const d = createCrowdDirector({ rand: () => 0.3 });
  const types = ["GOAL", "SHOT", "SAVE", "POST", "MISS", "BLOCK", "FOUL", "PENALTY", "FREEKICK", "TACKLE", "INTERCEPT", "SKILL", "POWERUP", "HALFTIME", "SECOND_HALF", "END", "BOUNCE"];
  let seed = 7;
  const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 400; i++) {
    const slot = Math.floor(r() * 10);
    d.event({ type: types[Math.floor(r() * types.length)], slot, team: teamOf(slot), victim: Math.floor(r() * 10), onTarget: r() < 0.5, score: [1, 2] }, { teamOf, x: (r() * 2 - 1) * FIELD.HX });
    d.update(r() * 0.3, { ballX: (r() * 2 - 1) * FIELD.HX, ownerTeam: Math.floor(r() * 3) - 1, phase: "play" });
    for (const t of [0, 1, 2]) for (const k of CHANNELS) { const v = d.value(t, k); assert.ok(v >= 0 && v <= 1, `${t} ${k} ${v}`); }
    for (const e of d.excite) assert.ok(e >= 0 && e <= 1);
  }
});

// Revue de l'étape 5 : revanche dans la même vue — la foule repart au calme et le tifo du coup d'envoi rejoue
test("directeur de foule : remise à zéro pour un nouveau match (réactions éteintes, tifo du coup d'envoi rejoué)", () => {
  const d = createCrowdDirector({ rand: () => 0.5 });
  d.update(0.1, { phase: "kickoff" });
  assert.ok(d.value(0, "tifo") > 0, "tifo au premier coup d'envoi");
  d.event({ type: "GOAL", team: 0, slot: 2 }, { teamOf, x: 18 });
  for (let i = 0; i < 20; i++) d.update(0.1, { phase: "goal" });
  assert.ok(d.value(0, "cheer") > 0 && d.value(1, "dismay") > 0);
  d.reset();
  for (const t of [0, 1]) for (const k of CHANNELS) assert.equal(d.value(t, k), 0, `${t}/${k}`);
  assert.deepEqual([...d.excite], [0.3, 0.3]);
  d.update(0.1, { phase: "kickoff" });
  assert.ok(d.value(0, "tifo") > 0 && d.value(1, "tifo") > 0, "tifo rejoué au coup d'envoi du nouveau match");
});
