// Fatigue de match en Manager (W-055 A5) : l'énergie baisse en jeu (plus vite sous pressing), la causerie
// « Pause café » et les power-ups de récupération ont un effet mesurable, le remplaçant entre plein d'énergie.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ManagerEngine } from "../shared/manager/engine.js";

const A = { name: "Alpha", lineup: ["djilani", "lucien", "thibault", "joffrey", "loic"], bench: ["mederic"], formation: "2-2", strategy: "equilibre" };
const B = { name: "Beta", lineup: ["patrice", "roland", "theo", "aurelien", "yacine"], bench: [], formation: "2-2", strategy: "equilibre" };
const field = (e, side) => e.onPitch(side).filter(id => id !== e.keeperOf(side));
const meanE = (e, side) => field(e, side).reduce((s, id) => s + e.pl[id].stamina, 0) / 4;

test("énergie de match : elle baisse en jeu seulement, plus vite sous pressing que sous Effet Faraday", () => {
  const e = new ManagerEngine({ home: { ...A, strategy: "pressing" }, away: { ...B, strategy: "park_bus" }, seed: 11, halfTicks: 600 });
  const e0 = meanE(e, "home");
  for (let i = 0; i < 10; i++) e.tick();
  assert.equal(e.phase, "kickoff"); assert.equal(meanE(e, "home"), e0, "pas de fatigue pendant le coup d'envoi");
  while (e.phase !== "halftime") e.tick();
  const press = 100 - meanE(e, "home") + 18, bus = 100 - meanE(e, "away") + 18; // (+18 de récupération à la pause)
  assert.ok(press > 8 && bus > 4, `perte d'énergie pressing ${press.toFixed(1)} / Faraday ${bus.toFixed(1)}`);
  assert.ok(press > bus * 1.3, "le pressing fatigue davantage");
  const at = e.pl.loic.stamina; for (let i = 0; i < 20; i++) e.tick();
  assert.equal(e.pl.loic.stamina, at, "pas de fatigue pendant la mi-temps");
});

test("causerie « Pause café » : seconde période plus fraîche que « Brainstorming » (même graine)", () => {
  const run = talk => {
    const e = new ManagerEngine({ home: A, away: B, seed: 21, halfTicks: 600, halftimeTicks: 10 });
    while (e.phase !== "halftime") e.tick();
    assert.ok(e.applyCommand({ side: "home", type: "talk", id: talk }));
    let sum = 0, n = 0;
    while (e.tick()) if (e.half === 2 && e.phase === "play") { sum += meanE(e, "home"); n++; }
    return sum / n;
  };
  const coffee = run("coffee"), brain = run("brainstorm");
  assert.ok(coffee - brain >= 8, `énergie moyenne en 2e période : café ${coffee.toFixed(1)} / brainstorming ${brain.toFixed(1)}`);
});

test("power-up de récupération : l'énergie de toute l'équipe remonte immédiatement", () => {
  const home = { ...A, lineup: ["djilani", "lucien", "franck", "joffrey", "loic"], loadouts: { franck: ["pu_bio_medecine_triage", "pu_bio_medecine_defibrillateur"] } };
  const e = new ManagerEngine({ home, away: B, seed: 31, halfTicks: 600 });
  for (let i = 0; i < 500; i++) e.tick();
  while (e.phase !== "play") e.tick();
  const before = meanE(e, "home");
  assert.ok(before < 95, "équipe déjà fatiguée");
  assert.ok(e.activatePowerUp("home", "franck", "pu_bio_medecine_triage"));
  assert.ok(meanE(e, "home") >= Math.min(100, before + 15), `énergie ${before.toFixed(1)} → ${meanE(e, "home").toFixed(1)}`);
});

test("remplaçant : entre avec toute son énergie, le sortant garde la sienne au rapport", () => {
  const e = new ManagerEngine({ home: A, away: B, seed: 41, halfTicks: 600 });
  for (let i = 0; i < 700; i++) e.tick();
  const tired = e.pl.loic.stamina;
  assert.ok(tired < 90);
  assert.ok(e.applyCommand({ side: "home", type: "sub", out: "loic", in: "mederic" }));
  assert.equal(e.pl.mederic.stamina, 100);
  while (e.tick());
  const r = e.report();
  assert.equal(r.players.find(p => p.id === "loic").stamina, Math.round(tired));
  const m = r.players.find(p => p.id === "mederic"), l = r.players.find(p => p.id === "loic");
  assert.ok(m.stats.minutes > 0 && l.stats.minutes > 0 && Math.abs(m.stats.minutes + l.stats.minutes - 1200 / 60) <= 2, "minutes partagées entre le sortant et l'entrant");
});
