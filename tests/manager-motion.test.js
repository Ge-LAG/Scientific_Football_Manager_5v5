// Le match Manager est joué par le moteur physique de l'Arène (W-055 A2, B3/B4/B5) : les joueurs courent
// vraiment (vitesses de la vue 3D), le ballon franchit la ligne avant la célébration, pas de téléportation
// pendant le jeu, le coup d'envoi revient à l'attaquant le plus avancé, le penalty se joue sur le terrain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ManagerEngine } from "../shared/manager/engine.js";
import { kickoffIndex } from "../shared/action/tactics.js";
import { FIELD, PEN_D } from "../shared/action/sim.js";
import { FORMATIONS } from "../shared/data/content.js";

const A = { name: "Alpha", lineup: ["djilani", "lucien", "thibault", "joffrey", "loic"], bench: ["mederic", "guillaume", "henry"], formation: "2-2", strategy: "equilibre" };
const B = { name: "Beta", lineup: ["patrice", "roland", "theo", "aurelien", "yacine"], bench: ["romain", "franck", "david"], formation: "1-2-1", strategy: "pressing" };

test("vue 3D : les joueurs de champ courent vraiment (médiane ≥ 4 m/s, ≥ 20 % au-dessus de 5,5 m/s en jeu)", () => {
  const speeds = [];
  for (const seed of [1, 2]) {
    const e = new ManagerEngine({ home: A, away: B, seed, halfTicks: 600 });
    while (e.tick()) {
      const a = e.snapshot().arena; // instantané envoyé à la vue 3D (vitesses en temps de jeu)
      if (a.ph !== "play") continue;
      for (let i = 0; i < 10; i++) if (i % 5) speeds.push(Math.hypot(a.p[i][2], a.p[i][3]));
    }
  }
  speeds.sort((x, y) => x - y);
  const median = speeds[speeds.length >> 1], fast = speeds.filter(v => v > 5.5).length / speeds.length;
  assert.ok(speeds.length > 5000, "échantillons " + speeds.length);
  assert.ok(median >= 4, `médiane ${median.toFixed(2)} m/s`);
  assert.ok(fast >= 0.2, `${(fast * 100).toFixed(1)} % au-dessus de 5,5 m/s`);
});

test("but : le ballon franchit la ligne, célébration sans téléportation, puis coup d'envoi (B3/B4)", () => {
  let checked = 0;
  for (const seed of [3, 4, 5, 6, 7, 8]) {
    if (checked >= 2) break;
    const e = new ManagerEngine({ home: A, away: B, seed, halfTicks: 600 });
    let prev = null, inGoal = false, crossed = false;
    while (e.step()) {
      const s = e.sim;
      const pos = s.players.map(p => [p.x, p.z]);
      if (s.phase === "goal" && !inGoal) { inGoal = true; crossed = Math.abs(s.ball.x) > FIELD.HX; }
      if (inGoal && s.phase === "goal" && prev) for (let i = 0; i < 10; i++) assert.ok(Math.hypot(pos[i][0] - prev[i][0], pos[i][1] - prev[i][1]) < 1, "pas de saut pendant la célébration");
      if (inGoal && s.phase !== "goal") {
        assert.ok(crossed, "ballon vu derrière la ligne au moment du but");
        assert.ok(["kickoff", "halftime", "ended"].includes(s.phase), "coup d'envoi (ou fin de période) après la célébration : " + s.phase);
        checked++; inGoal = false;
        const ev = e.events.filter(x => x.type === "GOAL").at(-1);
        assert.ok(ev && Array.isArray(ev.score));
        break; // un but vérifié par match suffit
      }
      // en jeu, aucun déplacement de plus d'un mètre par pas (fin des dribbles « téléportés », B4)
      if (s.phase === "play" && prev && e.events.at(-1)?.type !== "FREEKICK") for (let i = 0; i < 10; i++) assert.ok(Math.hypot(pos[i][0] - prev[i][0], pos[i][1] - prev[i][1]) < 1.2, "déplacement continu en jeu");
      prev = pos;
    }
  }
  assert.ok(checked >= 2, "buts observés : " + checked);
});

test("coup d'envoi : l'attaquant le plus avancé de chaque formation", () => {
  for (const f of Object.keys(FORMATIONS)) {
    const e = new ManagerEngine({ home: { ...A, formation: f }, away: { ...B, formation: f }, seed: 1, halfTicks: 300 });
    const idx = kickoffIndex(f);
    assert.equal(e.sim.ball.owner, idx, f);
    assert.equal(FORMATIONS[f].roles[idx], "att", f + " : un attaquant donne le coup d'envoi");
    assert.equal(e.ball.owner, A.lineup[idx]);
  }
});

test("penalty : joué sur le terrain par le meilleur tireur, même à la fin d'une période (B5)", () => {
  const e = new ManagerEngine({ home: A, away: B, seed: 9, halfTicks: 300 });
  while (e.phase !== "play") e.tick();
  e.time = 300 - 1; // la période se termine pendant le penalty
  const sim = e.sim; const att = sim.players[3], def = sim.players[6];
  att.x = FIELD.HX - 3; att.z = 1; sim.ball.owner = 3; def.x = FIELD.HX - 2.5; def.z = 1;
  sim.foul(def, att, "tackle");
  e.tick();
  const s = e.snapshot();
  assert.equal(s.sp?.k, "penalty"); assert.equal(s.sp.side, "home");
  assert.ok(Math.abs(s.arena.b[0] - (FIELD.HX - PEN_D)) < 1e-6 && Math.abs(s.arena.b[2]) < 1e-6, "ballon sur le point de penalty");
  assert.ok(Math.abs(s.ball.x - (100 - PEN_D / 0.4)) < 0.11, "point de penalty sur le terrain 2D");
  const pen = e.events.filter(x => x.type === "PENALTY").at(-1);
  assert.ok(pen && pen.side === "home" && A.lineup.includes(pen.pid));
  while (e.phase !== "halftime") e.tick();
  const shotT = sim.events.findIndex(x => x.type === "SHOT" && x.kind === "penalty"), htT = sim.events.findIndex(x => x.type === "HALFTIME");
  assert.ok(shotT >= 0 && shotT < htT, "le penalty est tiré avant la mi-temps");
  assert.ok(e.xgTimeline.some(x => x[2] === 0.7), "xG du penalty");
});

// Fin de match (B5, B15) : le moteur Manager ne coupe plus la prolongation de la simulation au coup de sifflet final.
// Penalty sifflé à la dernière seconde de la 2e période : il est tiré et RÉSOLU (but, arrêt, tir manqué ou contré)
// avant END ; un but est célébré (phase de but complète, ralenti de la vue 3D) avant la fin. Le fil du match
// nomme le joueur fauché (pid2) et le tireur désigné (pid).
test("penalty de la dernière seconde du match : tiré et résolu avant le coup de sifflet final, but célébré (B5, B15)", () => {
  const outcomes = new Set(); let goals = 0, otherTaker = 0;
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const e = new ManagerEngine({ home: A, away: B, seed, halfTicks: 200, halftimeTicks: 5 });
    while (!(e.half === 2 && e.phase === "play")) assert.ok(e.tick());
    e.time = e.maxTime - 1; // 0,1 s avant la fin
    const sim = e.sim; const att = sim.players[1], def = sim.players[6]; // un défenseur monté, fauché dans la surface
    att.x = FIELD.HX - 3; att.z = 1; sim.ball.owner = 1; def.x = FIELD.HX - 2.5; def.z = 1;
    sim.foul(def, att, "tackle");
    const n0 = sim.events.length;
    while (e.tick());
    assert.equal(e.phase, "ended");
    const evs = sim.events.slice(n0).filter(x => x.type !== "BOUNCE" && x.type !== "CALL");
    const types = evs.map(x => x.type);
    const shot = types.indexOf("SHOT"), end = types.indexOf("END");
    const res = types.findIndex((x, i) => i > shot && ["GOAL", "SAVE", "MISS", "BLOCK"].includes(x));
    assert.ok(shot >= 0 && evs[shot].kind === "penalty", `seed ${seed} : penalty tiré (${types})`);
    assert.ok(res > shot && res < end, `seed ${seed} : penalty résolu avant la fin (${types})`);
    outcomes.add(types[res]);
    if (types[res] === "GOAL") { goals++; assert.ok(evs[end].t - evs[res].t >= 6, `seed ${seed} : but célébré avant la fin`); }
    // fil du match : tireur (pid) et joueur fauché (pid2) quand ce n'est pas lui
    const simPen = sim.events.filter(x => x.type === "PENALTY").at(-1), pen = e.events.filter(x => x.type === "PENALTY").at(-1);
    assert.equal(pen.pid, sim.players[simPen.slot].char.id, "tireur");
    assert.equal(pen.pid2 ?? pen.pid, att.char.id, "joueur fauché nommé");
    if (pen.pid2) otherTaker++;
    assert.equal(e.report().teams.home.score + e.report().teams.away.score, sim.score[0] + sim.score[1]);
  }
  assert.ok(goals >= 1 && outcomes.size >= 2, "issues variées : " + [...outcomes]);
  assert.ok(otherTaker >= 1, "tireur désigné ≠ joueur fauché au moins une fois");
});
