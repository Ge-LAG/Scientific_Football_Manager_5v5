// W-056 A7 / W-055 A1 — déterminisme : même graine + mêmes entrées ⇒ mêmes événements et même état final ;
// les commandes (tactique, formation, power-up, remplacement, énergie) sont appliquées au début d'un pas et
// journalisées : rejouer le journal reproduit le match à l'identique.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ArenaSim } from "../shared/action/sim.js";
import { ArenaBrain } from "../shared/action/bot.js";

const IDS = ["djilani", "lucien", "thibault", "joffrey", "loic", "patrice", "roland", "theo", "aurelien", "mederic"];
const state = sim => JSON.stringify({ t: sim.tick, c: sim.playClock, s: sim.score, ph: sim.phase, b: sim.ball, p: sim.players.map(p => [p.char.id, p.x, p.z, p.vx, p.vz, p.facing, p.stamina, p.energy, p.pus.map(u => [u.until, u.cd])]), poss: sim.possSteps, cs: [...sim.cstats] });

// un humain scripté (entrées fonction du pas) + 9 bots
function play(seed, extra = {}, onStep = null) {
  const sim = new ArenaSim({ slots: IDS.map((c, k) => ({ charId: c, human: k === 3 })), seed, halfSeconds: 30, ...extra });
  const brain = new ArenaBrain(sim, "hard");
  for (let i = 0; ; i++) {
    onStep?.(sim, i);
    const a = i * 0.07;
    sim.setInput(3, { mx: Math.cos(a), mz: Math.sin(a * 0.6), sprint: i % 90 < 30, pass: i % 47 === 0, shoot: i % 120 > 100, skill: i % 73 === 0, tackle: i % 61 === 0, press: i % 200 < 50, aim: a });
    brain.update();
    if (!sim.step()) break;
  }
  return sim;
}

test("même graine et mêmes entrées ⇒ mêmes événements et même état final (2 × 30 s, 9 bots + 1 humain)", () => {
  const a = play(31), b = play(31);
  assert.equal(a.phase, "ended");
  assert.equal(JSON.stringify(a.events), JSON.stringify(b.events));
  assert.equal(state(a), state(b));
  const c = play(32);
  assert.notEqual(JSON.stringify(c.events), JSON.stringify(a.events), "une autre graine donne un autre match");
});

test("journal de commandes : rejouer (graine, options, journal) reproduit le match à l'identique", () => {
  const opts = { fatigue: true, teams: [{ formation: "2-2", strategy: "possession" }, { formation: "1-2-1", strategy: "counter", talk: null }] };
  const script = {
    90: { type: "tactic", team: 1, strategy: "pressing" },
    150: { type: "tactic", team: 0, strategy: "constructor" },                 // refusée (clé hostile) mais journalisée
    210: { type: "formation", team: 0, id: "1-1-2" },
    300: { type: "powerup", slot: 3, k: 0 },
    420: { type: "energy", team: 1, v: 10 },
    600: { type: "sub", slot: 2, charId: "henry", loadout: ["pu_informatique_uptime"] },
    700: { type: "tactic", team: 0, talk: "brainstorm", synergy: { Vision: 3, x: 1 } },
  };
  // Commandes envoyées dans l'ordre, au plus tôt au pas prévu ; le power-up attend une phase de jeu (il est
  // légitimement refusé pendant un but ou un coup arrêté), pour que le test ne dépende pas du déroulé du match
  // (donc du comportement des bots).
  const plan = Object.entries(script).map(([i, c]) => [+i, c]); let k = 0;
  const a = play(44, opts, (sim, i) => {
    while (k < plan.length && i >= plan[k][0] && (plan[k][1].type !== "powerup" || sim.phase === "play")) assert.ok(sim.command(plan[k++][1]));
  });
  assert.equal(k, plan.length, "toutes les commandes ont été envoyées");
  assert.equal(a.cmdLog.length, Object.keys(script).length);
  assert.deepEqual(a.cmdLog.map(x => x[2]), [true, false, true, true, true, true, true], "résultats d'application journalisés");
  assert.equal(a.players[2].char.id, "henry", "remplacement appliqué");
  assert.equal(a.teamCfg[0].formation, "1-1-2");
  // rejeu : chaque commande est remise dans la file avant le pas où elle avait été appliquée
  const log = a.cmdLog.map(([tick, cmd]) => [tick, cmd]); let j = 0;
  const b = play(44, opts, sim => { while (j < log.length && log[j][0] === sim.tick) sim.command(log[j++][1]); });
  assert.equal(JSON.stringify(b.events), JSON.stringify(a.events));
  assert.equal(state(b), state(a));
  assert.deepEqual(b.cmdLog, a.cmdLog);
});

// Mesure en temps CPU du processus (et non en temps mural) : quand d'autres processus chargent la machine
// (tests en parallèle, navigateur à rendu logiciel), le temps mural explose alors que le coût réel du pas ne
// change pas. On garde le plus petit des deux (le temps CPU peut dépasser le temps mural à cause des fils du
// ramasse-miettes).
test("garde-fou de performance : sim + 10 bots ≤ 0,5 ms par pas en moyenne (cible 0,12 ms)", () => {
  play(5); // chauffe JIT
  let best = Infinity, detail = "";
  for (let r = 0; r < 3 && best > 0.5; r++) {
    const c0 = process.cpuUsage(), t0 = process.hrtime.bigint(); const sim = play(60 + r);
    const wall = Number(process.hrtime.bigint() - t0) / 1e6, cu = process.cpuUsage(c0), cpu = (cu.user + cu.system) / 1e3;
    const ms = Math.min(wall, cpu) / sim.tick;
    if (ms < best) { best = ms; detail = `mural ${(wall / sim.tick).toFixed(3)}, CPU ${(cpu / sim.tick).toFixed(3)}`; }
  }
  assert.ok(best <= 0.5, `${best.toFixed(3)} ms par pas (${detail})`);
});
