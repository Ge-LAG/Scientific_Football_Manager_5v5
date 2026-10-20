// W-056 A4 — matchs complets de bots de l'Arène au niveau Normal (2 × 180 s, 10 graines) : entre 3 et 10 buts par
// match en moyenne, 35–65 % de tirs cadrés, vitesses de course réalistes (la forme d'équipe ne fige pas les joueurs).
// Fichier séparé : ~10 matchs complets, exécutés en parallèle des autres fichiers de test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ArenaSim } from "../shared/action/sim.js";
import { ArenaBrain } from "../shared/action/bot.js";

const IDS = ["djilani", "lucien", "thibault", "joffrey", "loic", "patrice", "roland", "theo", "aurelien", "mederic"];

test("Arène, niveau Normal, 10 matchs de 2 × 180 s : 3–10 buts en moyenne, 35–65 % de tirs cadrés, joueurs vraiment en course", () => {
  let goals = 0, shots = 0, on = 0; const speeds = [], per = [];
  for (let seed = 1; seed <= 10; seed++) {
    const sim = new ArenaSim({ slots: IDS.map(c => ({ charId: c })), seed, halfSeconds: 180 });
    const brain = new ArenaBrain(sim, "normal");
    for (let k = 0; ; k++) {
      brain.update(); const r = sim.step();
      if (sim.phase === "play" && k % 9 === 0) for (const p of sim.players) if (p.slot % 5) speeds.push(Math.hypot(p.vx, p.vz));
      if (!r) break;
    }
    assert.equal(sim.phase, "ended");
    const sh = sim.events.filter(e => e.type === "SHOT");
    goals += sim.score[0] + sim.score[1]; shots += sh.length; on += sh.filter(e => e.onTarget).length;
    per.push(`${sim.score.join("-")} (${sh.length} tirs)`);
  }
  const mean = goals / 10, pct = on / shots * 100;
  speeds.sort((a, b) => a - b);
  const med = speeds[speeds.length >> 1], fast = speeds.filter(v => v > 5.5).length / speeds.length;
  const msg = `buts/match ${mean}, cadrés ${pct.toFixed(1)} %, vitesse médiane ${med.toFixed(2)} m/s, > 5,5 m/s ${(fast * 100).toFixed(0)} % — ${per.join(", ")}`;
  assert.ok(mean >= 3 && mean <= 10, msg);
  assert.ok(pct >= 35 && pct <= 65, msg);
  assert.ok(med >= 4 && fast >= 0.2, msg);
});
