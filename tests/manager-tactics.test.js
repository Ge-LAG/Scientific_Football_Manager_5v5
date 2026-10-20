// Tactique Manager jouée sur le terrain (W-055 A1/A4/A8) : la formation et la stratégie changent le placement
// des joueurs virtuels ; les power-ups déclenchés par le manager produisent leur effet de l'Arène ; un malus
// adverse ne bloque pas les power-ups de la victime (B11).
import { test } from "node:test";
import assert from "node:assert/strict";
import { ManagerEngine } from "../shared/manager/engine.js";
import { BotManager } from "../shared/manager/ai.js";
import { makeRng } from "../shared/rng.js";

const A = { name: "Alpha", lineup: ["djilani", "lucien", "thibault", "joffrey", "loic"], bench: [], formation: "2-2", strategy: "equilibre" };
const B = { name: "Beta", lineup: ["patrice", "roland", "theo", "aurelien", "yacine"], bench: [], formation: "2-2", strategy: "equilibre" };

// placement mesuré pour l'équipe réglée (alternativement à domicile et à l'extérieur) contre une équipe 2-2 équilibre
function shape(cfg, seeds = [1, 2]) {
  let poss = 0, high = 0, back = 0, def = 0, line = 0;
  for (const seed of seeds) for (const swap of [0, 1]) {
    const e = new ManagerEngine({ home: { ...A, ...(swap ? {} : cfg) }, away: { ...B, ...(swap ? cfg : {}) }, seed, halfTicks: 300 });
    const t = swap; const u = x => (t === 0 ? x + 20 : 20 - x); // distance à sa propre ligne de but (m)
    while (e.step()) {
      const s = e.sim; if (s.phase !== "play") continue;
      const o = s.owner(); if (!o) continue;
      let nHigh = 0, nBack = 0, deepest = 99;
      for (const p of s.players) if (p.team === t && p.slot % 5) { const v = u(p.x); if (v > 26.7) nHigh++; if (v < 12) nBack++; if (v < deepest) deepest = v; }
      if (o.team === t) { poss++; if (nHigh >= 2) high++; if (nBack >= 2) back++; } else { def++; line += deepest; }
    }
  }
  return { high: high / poss, back: back / poss, line: line / def };
}

test("formations : 2-1-1 garde deux défenseurs derrière, 1-1-2 pousse davantage de joueurs devant", () => {
  const holders = shape({ formation: "2-1-1" }), strikers = shape({ formation: "1-1-2" });
  assert.ok(holders.back > strikers.back + 0.1, `2 joueurs derrière : 2-1-1 ${holders.back.toFixed(2)} / 1-1-2 ${strikers.back.toFixed(2)}`);
  assert.ok(strikers.high > holders.high, `2 joueurs dans le dernier tiers : 1-1-2 ${strikers.high.toFixed(2)} / 2-1-1 ${holders.high.toFixed(2)}`);
});

test("stratégies : le pressing défend nettement plus haut que l'Effet Faraday (bloc bas)", () => {
  const press = shape({ strategy: "pressing" }), bus = shape({ strategy: "park_bus" });
  assert.ok(press.line > bus.line + 4, `ligne défensive : pressing ${press.line.toFixed(1)} m / Faraday ${bus.line.toFixed(1)} m`);
  assert.ok(bus.back > press.back, "le bloc bas garde plus de joueurs derrière");
});

// match prêt à jouer, phase de jeu, loadouts imposés
function ready(home, away, seed = 5) {
  const e = new ManagerEngine({ home, away, seed, halfTicks: 300 });
  while (e.phase !== "play") e.tick();
  return e;
}

test("power-up déclenché par le manager : pare-feu (perte du ballon) et onde de choc (adversaires repoussés)", () => {
  // pare-feu de Lucien : le porteur adverse qui entre dans la zone perd le ballon
  const e = ready({ ...A, loadouts: { lucien: ["pu_informatique_antiddos", "pu_informatique_loadbalancer"] } }, B);
  const sim = e.sim; const lu = sim.players[e.slotOf("lucien")], carrier = sim.players[e.slotOf("yacine")];
  const k = lu.pus.findIndex(u => u.def.arena.effect === "firewall");
  assert.ok(k >= 0, "pare-feu emporté");
  assert.ok(e.activatePowerUp("home", "lucien", lu.pus[k].def.id));
  carrier.x = lu.x + 1.5; carrier.z = lu.z; sim.ball.owner = carrier.slot; sim.pendingPass = null;
  sim.checkFirewalls(); // contrôle du pas de simulation suivant (sans laisser le cerveau du porteur réagir)
  assert.ok(sim.events.some(x => x.type === "FIREWALL" && x.victim === carrier.slot), "pare-feu déclenché");
  assert.notEqual(sim.ball.owner, carrier.slot, "le porteur a perdu le ballon");

  // onde de choc de Roland : les adversaires proches sont repoussés et étourdis
  const f = ready(A, { ...B, loadouts: { roland: ["pu_informatique_ctrlz", "pu_informatique_hotfix"] } });
  const ro = f.sim.players[f.slotOf("roland")];
  const near = [f.sim.players[f.slotOf("thibault")], f.sim.players[f.slotOf("joffrey")]];
  near.forEach((q, i) => { q.x = ro.x + 1.2; q.z = ro.z + (i ? 1 : -1); });
  const wave = ro.pus.find(u => u.def.arena.effect === "shockwave");
  assert.ok(f.applyCommand({ side: "away", type: "powerup", pid: "roland", pu: wave.def.id }));
  const ev = f.events.filter(x => x.type === "POWERUP").at(-1);
  assert.equal(ev.effect, "shockwave");
  const hit = f.sim.events.filter(x => x.type === "POWERUP").at(-1).hit;
  for (const q of near) { assert.ok(hit.includes(q.slot), "touché " + q.char.id); assert.ok(q.stunUntil > f.sim.time); }
});

test("malus adverse : visible pour la victime sans bloquer ses propres power-ups (B11)", () => {
  const e = ready(A, { ...B, loadouts: { aurelien: ["pu_chimie_catalyse", "pu_chimie_redox"] } });
  const au = e.sim.players[e.slotOf("aurelien")], th = e.sim.players[e.slotOf("thibault")];
  th.x = au.x + 2; th.z = au.z;
  assert.ok(e.activatePowerUp("away", "aurelien", "pu_chimie_catalyse"));
  assert.ok(e.activeDebuffs.includes("thibault"), "thibault subit le malus");
  assert.ok(!e.activePU.some(a => a.pid === "thibault"), "le malus n'est pas un power-up actif de la victime");
  assert.ok(e.canActivate("home", "thibault", e.pl.thibault.pus[0].id), "ses power-ups restent disponibles");
  const s = e.snapshot();
  assert.ok(s.debuff.includes("thibault") && !s.pu.some(a => a.pid === "thibault"));
  // le manager virtuel peut toujours déclencher un power-up de la victime
  const bot = new BotManager("home", "stagiaire", makeRng(1));
  let fired = false;
  for (let i = 0; i < 400 && !fired; i++) { bot.nextPu = 0; const c = bot.powerUp(e); if (c?.pid === "thibault") { fired = e.applyCommand({ side: "home", ...c }); } }
  assert.ok(fired, "power-up de la victime déclenché");
});
