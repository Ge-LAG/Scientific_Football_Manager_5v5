// Estimateur des matchs de fond de la carrière (W-055 A7) : déterministe, rapide, sensible au niveau des
// équipes, du même ordre de grandeur que les matchs simulés ; la saison l'utilise.
import { test } from "node:test";
import assert from "node:assert/strict";
import { estimateMatch, expectedGoals, teamRatings } from "../shared/manager/estimate.js";
import { ESTIMATE } from "../shared/manager/estimate.data.js";
import { buildBotSquad } from "../shared/manager/ai.js";
import { newSeason, recordDay } from "../shared/manager/season.js";
import { makeRng } from "../shared/rng.js";

const strong = { lineup: ["djilani", "lucien", "henry", "joffrey", "loic"], formation: "2-2", strategy: "equilibre" };
const weak = { lineup: ["mederic", "yacine", "franck", "roland", "patrice"], formation: "2-2", strategy: "equilibre" };

test("déterministe : même graine ⇒ même score ; graines différentes ⇒ scores variés", () => {
  assert.deepEqual(estimateMatch({ home: strong, away: weak }, { seed: 5 }), estimateMatch({ home: strong, away: weak }, { seed: 5 }));
  const scores = new Set(); for (let s = 0; s < 40; s++) { const r = estimateMatch({ home: strong, away: weak }, { seed: s }); scores.add(r.teams.home.score + "-" + r.teams.away.score); }
  assert.ok(scores.size >= 5, "scores variés : " + scores.size);
});

test("une équipe bien construite gagne nettement plus souvent ; les notes reflètent les postes", () => {
  let sw = 0, ww = 0;
  for (let s = 0; s < 200; s++) {
    const swap = s % 2; const r = estimateMatch(swap ? { home: weak, away: strong } : { home: strong, away: weak }, { seed: 1000 + s });
    const a = swap ? r.teams.away.score : r.teams.home.score, b = swap ? r.teams.home.score : r.teams.away.score;
    if (a > b) sw++; else if (b > a) ww++;
  }
  assert.ok(sw >= ww * 1.5, `fort ${sw} / faible ${ww}`);
  const rs = teamRatings(strong), rw = teamRatings(weak);
  assert.ok(rs.gk > rw.gk && rs.def > rw.def, "gardien et défense");
  assert.ok(expectedGoals(strong, weak) > expectedGoals(weak, strong));
});

test("ordre de grandeur : buts moyens proches de ceux des matchs simulés, coût ≪ 1 ms", () => {
  const rng = makeRng(77); let goals = 0; const N = 120;
  for (let i = 0; i < N; i++) {
    const h = buildBotSquad(rng, [], ["stagiaire", "chercheur", "nobel"][i % 3]); const a = buildBotSquad(rng, [...h.lineup, ...h.bench], ["nobel", "stagiaire", "chercheur"][i % 3]);
    const r = estimateMatch({ home: h, away: a }, { seed: i }); goals += r.teams.home.score + r.teams.away.score;
  }
  const mean = goals / N;
  assert.ok(mean >= ESTIMATE.meanGoals * 0.6 && mean <= ESTIMATE.meanGoals * 1.6, `moyenne ${mean.toFixed(2)} (référence ${ESTIMATE.meanGoals})`);
  // coût : temps CPU du processus (le temps mural explose quand d'autres processus chargent la machine)
  const t1 = performance.now(), c1 = process.cpuUsage(); for (let i = 0; i < 1000; i++) estimateMatch({ home: strong, away: weak }, { seed: i });
  const cu = process.cpuUsage(c1), ms = Math.min(performance.now() - t1, (cu.user + cu.system) / 1000);
  assert.ok(ms / 1000 < 1, `coût par estimation : ${(ms / 1000).toFixed(3)} ms`);
  assert.ok(Math.abs(expectedGoals(strong, weak, 1200) / expectedGoals(strong, weak, 600) - 2) < 1e-9, "proportionnel à la durée");
});

test("championnat : une saison complète (15 matchs de fond) se calcule en un instant", () => {
  const c0 = process.cpuUsage();
  let s = newSeason(42, 2);
  while (!s.done) s = recordDay(s, 1, 1);
  const cpu = process.cpuUsage(c0).user / 1000; // temps de calcul (robuste à une machine chargée)
  assert.ok(cpu < 1500, "saison en " + cpu.toFixed(0) + " ms de calcul");
  const others = s.results.filter(r => r.home !== "me" && r.away !== "me");
  assert.equal(others.length, 10);
  assert.ok(others.every(r => r.score.every(g => Number.isInteger(g) && g >= 0 && g < 15)));
});
