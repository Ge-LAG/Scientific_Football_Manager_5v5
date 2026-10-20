// Moteur Manager = façade sur le moteur physique de l'Arène (D-002, W-055 A1/A3/A4/A5).
// Tests de comportement : déterminisme et rejeu, déroulé d'un match, équipe bien construite, stratégies et
// power-ups observables sur le terrain, remplacements, causerie, meilleure réponse issue de la matrice.
// (Le manager virtuel est testé dans manager-bots.test.js.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { ManagerEngine, simulateMatch, MATCHUP, TICKS_PER_SEC } from "../shared/manager/engine.js";
import { autoLineup, bestResponse } from "../shared/manager/ai.js";
import { TACTICS_MATRIX, matchupHint } from "../shared/manager/tactics-matrix.js";
import { STRATEGIES, STRATEGY_BY_ID, PLAYERS } from "../shared/data/content.js";

const A = { name: "Alpha", lineup: ["djilani", "lucien", "thibault", "joffrey", "loic"], bench: ["mederic", "guillaume", "henry"], formation: "2-2", strategy: "equilibre" };
const B = { name: "Beta", lineup: ["patrice", "roland", "theo", "aurelien", "yacine"], bench: ["romain", "franck", "david"], formation: "2-2", strategy: "equilibre" };
const H = 400; // mi-temps courtes pour des tests rapides

test("déterminisme : même graine + mêmes commandes ⇒ même match ; le journal de commandes rejoue le match", () => {
  const run = () => {
    const e = new ManagerEngine({ home: A, away: B, seed: 42, halfTicks: H });
    let i = 0;
    while (e.tick()) {
      if (++i === 150) e.command("home", { type: "powerup", pid: "loic" });
      if (i === 300) e.command("away", { type: "strategy", id: "pressing" });
      if (i === 420) e.command("home", { type: "sub", out: "joffrey", in: "mederic" });
    }
    return e;
  };
  const a = run(), b = run();
  assert.deepEqual(a.report().teams, b.report().teams);
  assert.deepEqual(a.events, b.events);
  assert.ok(a.cmdLog.length >= 3 && a.cmdLog.some(c => c[2].type === "sub" && c[3]), "commandes journalisées");
  const r = ManagerEngine.replay({ home: A, away: B, seed: 42, halfTicks: H }, a.cmdLog);
  assert.deepEqual(r.events, a.events, "rejeu (graine + journal) identique");
  assert.deepEqual(r.report().teams, a.report().teams);
});

test("match complet : deux mi-temps, chrono de jeu arrêté pendant les arrêts, fin, notes et homme du match", () => {
  const e = new ManagerEngine({ home: A, away: B, seed: 7, halfTicks: H, halftimeTicks: 20 });
  let stoppedTicks = 0, frozenWhileStopped = true;
  while (true) {
    const t0 = e.time, ph = e.phase;
    if (!e.tick()) break;
    if (ph === "goal" || ph === "halftime" || ph === "kickoff") { stoppedTicks++; if (e.phase === ph && e.time !== t0) frozenWhileStopped = false; }
  }
  assert.equal(e.phase, "ended");
  assert.ok(frozenWhileStopped, "le chrono ne tourne pas pendant les arrêts de jeu");
  assert.ok(stoppedTicks > 20, "mi-temps et arrêts de jeu ont eu lieu");
  assert.ok(e.events.some(x => x.type === "HALFTIME") && e.events.some(x => x.type === "SECOND_HALF") && e.events.at(-1).type === "END");
  const r = e.report();
  assert.equal(r.duration, 2 * H);
  assert.ok(r.players.every(p => p.rating >= 3 && p.rating <= 10));
  assert.ok(r.mvp);
  assert.equal(r.teams.home.stats.possession + r.teams.away.stats.possession, 100);
  assert.ok(r.events.every(x => !["YELLOW", "RED", "RETURN"].includes(x.type)), "aucun carton");
});

test("une équipe bien construite gagne nettement plus souvent et le score reste réaliste", () => {
  // bien construite : vrai gardien, défenseurs, créateur, finisseur ; mal construite : postes à contre-emploi
  const strong = { name: "S", lineup: ["djilani", "lucien", "henry", "joffrey", "loic"], bench: [], formation: "2-2", strategy: "equilibre" };
  const weak = { name: "W", lineup: ["mederic", "yacine", "franck", "roland", "patrice"], bench: [], formation: "2-2", strategy: "equilibre" };
  let sw = 0, ww = 0, goals = 0; const N = 16;
  for (let i = 0; i < N; i++) {
    const swap = i % 2;
    const r = simulateMatch({ home: swap ? weak : strong, away: swap ? strong : weak, halfTicks: 600 }, { seed: 100 + i }).report();
    const s = swap ? r.teams.away.score : r.teams.home.score, w = swap ? r.teams.home.score : r.teams.away.score;
    if (s > w) sw++; else if (w > s) ww++;
    goals += s + w;
  }
  assert.ok(sw > ww * 1.5, `fort ${sw} / faible ${ww}`);
  const avg = goals / N;
  assert.ok(avg >= 1.5 && avg <= 9, `moyenne ${avg}`);
});

test("stratégie : ses modificateurs s'appliquent aux joueurs sur le terrain ; une stratégie inchangée n'émet rien (B9)", () => {
  const e = new ManagerEngine({ home: A, away: B, seed: 1, halfTicks: H });
  e.tick();
  const mods = STRATEGY_BY_ID.pressing.modifiers;
  const before = Object.fromEntries(Object.keys(mods).map(k => [k, e.attr("theo", k)]));
  e.command("away", { type: "strategy", id: "pressing" }); e.tick();
  for (const [k, v] of Object.entries(mods)) assert.equal(e.attr("theo", k), Math.max(1, Math.min(99, before[k] + v)), k);
  const n = e.events.filter(x => x.type === "STRATEGY").length;
  assert.equal(e.applyCommand({ side: "away", type: "strategy", id: "pressing" }), true);
  assert.equal(e.events.filter(x => x.type === "STRATEGY").length, n, "pas de nouvel événement");
  assert.equal(Object.keys(MATCHUP).length, STRATEGIES.length);
});

test("les 16 power-ups d'origine déclenchent leur effet de l'Arène et leurs bonus dans un match Manager", () => {
  for (const p of PLAYERS) {
    const home = { ...A, lineup: [p.id, ...A.lineup.filter(x => x !== p.id)].slice(0, 5), bench: [] };
    const away = { ...B, lineup: [...B.lineup, "david", "franck"].filter(x => !home.lineup.includes(x)).slice(0, 5), bench: [] };
    const eng = new ManagerEngine({ home, away, seed: 2, halfTicks: H });
    while (eng.phase !== "play") eng.tick();
    const pu = p.powerUp; const k = Object.keys(pu.buffs)[0];
    const v0 = eng.attr(p.id, k);
    assert.ok(eng.activatePowerUp("home", p.id), p.id);
    const ev = eng.events.filter(x => x.type === "POWERUP").at(-1);
    assert.equal(ev.pid, p.id); assert.equal(ev.pu, pu.id); assert.equal(ev.effect, pu.arena.effect, "effet Arène " + p.id);
    assert.equal(eng.attr(p.id, k), Math.max(1, Math.min(99, v0 + pu.buffs[k])), "bonus " + p.id);
    const s = eng.snapshot();
    const act = s.pu.find(a => a.id === pu.id);
    assert.ok(act && act.dur === Math.round(pu.arena.duration * TICKS_PER_SEC) && act.until > s.t, "durée exposée " + p.id);
    assert.ok(s.cd[pu.id] > s.t && s.cdl[pu.id] === Math.round(pu.arena.cooldown * TICKS_PER_SEC), "recharge exposée " + p.id);
    assert.equal(eng.activatePowerUp("home", p.id), false, "recharge " + p.id);
  }
});

test("remplacements : limite de 3, joueur entrant frais au même poste, l'ancien ne revient pas", () => {
  const e = new ManagerEngine({ home: A, away: B, seed: 3, halfTicks: H });
  for (let i = 0; i < 300; i++) e.tick();
  const slot = e.slotOf("loic"); const before = e.sim.players[slot];
  assert.ok(e.pl.loic.stamina < 100, "le titulaire s'est fatigué");
  assert.ok(e.substitute("home", "loic", "mederic"));
  const after = e.sim.players[slot];
  assert.equal(after.char.id, "mederic"); assert.equal(after.energy, 100);
  assert.ok(Math.abs(after.x - before.x) < 1e-9 && Math.abs(after.z - before.z) < 1e-9, "même position");
  assert.equal(e.pl.mederic.onPitch, true); assert.equal(e.pl.loic.onPitch, false);
  assert.equal(e.pl.mederic.stamina, 100);
  assert.ok(e.substitute("home", "joffrey", "guillaume"));
  assert.ok(e.substitute("home", "lucien", "henry"));
  assert.equal(e.teams.home.subsLeft, 0);
  assert.equal(e.substitute("home", "thibault", "loic"), false);
  while (e.tick());
  const r = e.report();
  for (const id of ["loic", "mederic", "joffrey", "guillaume"]) assert.ok(r.players.some(p => p.id === id), id + " au rapport");
  assert.equal(r.teams.home.stats.subs, 3);
});

test("composition automatique ; meilleure réponse = plus grande différence de buts de la matrice", () => {
  const { lineup, bench } = autoLineup(["loic", "djilani", "theo", "david", "patrice", "joffrey", "mederic"], "2-2");
  assert.equal(lineup[0], "djilani");
  assert.equal(lineup.length, 5);
  assert.equal(bench.length, 2);
  for (const opp of STRATEGIES.map(s => s.id)) {
    const br = bestResponse(opp); const g = TACTICS_MATRIX.gd[br][opp];
    for (const s of STRATEGIES) assert.ok(TACTICS_MATRIX.gd[s.id][opp] <= g + 1e-9, `${br} contre ${opp}`);
    if (matchupHint(br, opp) > 0) assert.ok(MATCHUP[br][opp] > 1, "indicateur ▲ cohérent avec la matrice (avantage établi)");
  }
});

test("causerie de mi-temps : seulement à la mi-temps, une fois ; Pause café rend de l'énergie", () => {
  const e = new ManagerEngine({ home: A, away: B, seed: 4, halfTicks: 200, halftimeTicks: 30 });
  assert.equal(e.applyCommand({ side: "home", type: "talk", id: "brainstorm" }), false, "refusée en première période");
  while (e.phase !== "halftime") e.tick();
  const v = e.attr("thibault", "Vision");
  assert.ok(e.applyCommand({ side: "home", type: "talk", id: "brainstorm" }));
  assert.equal(e.attr("thibault", "Vision"), Math.min(99, v + 3));
  assert.equal(e.applyCommand({ side: "home", type: "talk", id: "coffee" }), false, "une seule causerie");
  const st = e.pl.yacine.stamina;
  assert.ok(e.applyCommand({ side: "away", type: "talk", id: "coffee" }));
  assert.equal(e.pl.yacine.stamina, Math.min(100, st + 12));
  assert.ok(e.events.some(x => x.type === "TALK"));
});
