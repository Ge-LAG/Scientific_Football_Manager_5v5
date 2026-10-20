// Statistiques du rapport Manager (W-055 A3) : un « dribble » est un geste technique réussi qui élimine un défenseur,
// exactement ce que le fil du match annonce (événement DRIBBLE). Les gestes réussis sans adversaire à éliminer
// (crochet, roulette, une-deux ou appui sur la paroi dans le vide) ne gonflent plus le compteur ni les notes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ManagerEngine } from "../shared/manager/engine.js";

const A = { name: "Alpha", lineup: ["djilani", "lucien", "thibault", "joffrey", "loic"], bench: [], formation: "2-2", strategy: "equilibre" };
const B = { name: "Beta", lineup: ["patrice", "roland", "theo", "aurelien", "yacine"], bench: [], formation: "2-2", strategy: "equilibre" };

test("rapport : dribbles d'un scientifique = ses événements DRIBBLE (gestes qui éliminent un défenseur)", () => {
  let total = 0, okNoBeat = 0;
  for (const seed of [1, 2]) {
    const e = new ManagerEngine({ home: A, away: B, seed, halfTicks: 600 });
    while (e.tick());
    const r = e.report();
    for (const p of r.players) {
      const n = r.events.filter(x => x.type === "DRIBBLE" && x.pid === p.id).length;
      assert.equal(p.stats.dribbles, n, `${p.id} (graine ${seed})`);
      total += n;
    }
    okNoBeat += e.sim.events.filter(x => x.type === "SKILL" && x.ok && x.beat < 0).length;
  }
  assert.ok(total > 0, "des dribbles ont eu lieu");
  assert.ok(okNoBeat > 0, "des gestes réussis sans défenseur éliminé ont eu lieu (non comptés)");
});
