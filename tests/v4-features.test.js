import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { ArenaSim } from "../shared/action/sim.js";
import { createTournament, recordTournamentMatch } from "../shared/tournament.js";

const IDS = ["djilani", "lucien", "thibault", "joffrey", "loic", "patrice", "roland", "theo", "aurelien", "mederic"];
const ROOT = process.cwd();

test("T-007 : prolongation But en or démarre en cas d'égalité et couronne dès le premier but", () => {
  const sim = new ArenaSim({ slots: IDS.map(id => ({ charId: id })), seed: 42, halfSeconds: 60, tiebreak: "golden" });
  sim.half = 2;
  sim.phase = "play";
  sim.playClock = 120;
  sim.score = [1, 1];
  const alive = sim.step();
  assert.equal(alive, true, "le match continue en prolongation But en or");
  assert.equal(sim.goldenGoal, true);
  assert.equal(sim.half, 3);
  assert.ok(sim.events.some(e => e.type === "OVERTIME" && e.mode === "golden"));

  // Un but en prolongation termine le match après la célébration
  sim.goal(0);
  assert.equal(sim.goldenWinner, 0);
  let after = true;
  for (let i = 0; i < 300; i++) { after = sim.step(); if (!after) break; }
  assert.equal(after, false);
  assert.equal(sim.phase, "ended");
  const endEv = sim.events.at(-1);
  assert.equal(endEv.type, "END");
  assert.equal(endEv.goldenGoal, true);
});

test("T-007 : séance de tirs au but départage proprement une égalité", () => {
  const sim = new ArenaSim({ slots: IDS.map(id => ({ charId: id })), seed: 77, halfSeconds: 60, tiebreak: "penalties" });
  sim.half = 2;
  sim.phase = "play";
  sim.playClock = 120;
  sim.score = [2, 2];
  const alive = sim.step();
  assert.equal(alive, false);
  assert.equal(sim.phase, "ended");
  assert.ok(sim.shootout);
  assert.ok(sim.shootout.winner === 0 || sim.shootout.winner === 1);
  assert.notEqual(sim.shootout.score[0], sim.shootout.score[1]);
  assert.ok(sim.events.some(e => e.type === "SHOOTOUT"));
});

test("T-008 : série BO3 et coupe à 4 / 8 équipes propagent les vainqueurs jusqu'au champion", () => {
  let bo3 = createTournament({ name: "Duel", format: "bo3", teams: ["Alpha", "Oméga"] });
  assert.equal(bo3.champion, null);
  bo3 = recordTournamentMatch(bo3, "m1", 2, 1);
  assert.equal(bo3.series.wins[0], 1);
  assert.equal(bo3.champion, null);
  bo3 = recordTournamentMatch(bo3, "m2", 3, 0);
  assert.equal(bo3.series.wins[0], 2);
  assert.equal(bo3.champion, "Alpha");

  let cup4 = createTournament({ name: "Coupe 4", format: "cup4", teams: ["A", "B", "C", "D"] });
  cup4 = recordTournamentMatch(cup4, "r0m0", 2, 0);
  cup4 = recordTournamentMatch(cup4, "r0m1", 1, 3);
  assert.equal(cup4.rounds[1][0].a, "A");
  assert.equal(cup4.rounds[1][0].b, "D");
  cup4 = recordTournamentMatch(cup4, "r1m0", 0, 1);
  assert.equal(cup4.champion, "D");

  const cup8 = createTournament({ name: "Coupe 8", format: "cup8" });
  assert.equal(cup8.rounds.length, 3);
  assert.equal(cup8.rounds[0].length, 4);
  assert.equal(cup8.rounds[1].length, 2);
  assert.equal(cup8.rounds[2].length, 1);
});

test("T-011 : Service Worker PWA hors ligne présent, exclut /api/ et /ws, enregistré en prod", () => {
  const swPath = join(ROOT, "public/sw.js");
  assert.ok(existsSync(swPath));
  const sw = readFileSync(swPath, "utf8");
  assert.match(sw, /\/api\//);
  assert.match(sw, /\/ws/);
  assert.match(sw, /manifest\.webmanifest/);
  const main = readFileSync(join(ROOT, "src/main.jsx"), "utf8");
  assert.match(main, /serviceWorker\.register\("\/sw\.js"\)/);
});

test("Micro-finition : ME_BODY_LIMIT porté à 80 Kio dans server/api.js", () => {
  const api = readFileSync(join(ROOT, "server/api.js"), "utf8");
  assert.match(api, /ME_BODY_LIMIT\s*=\s*80\s*\*\s*1024/);
});
