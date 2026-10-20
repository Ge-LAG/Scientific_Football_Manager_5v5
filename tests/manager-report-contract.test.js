// Contrat C1 du rapport de match Manager (map manager.md §1.7 / §4.4, backlog §3) — test « épingle ».
// Écrit AVANT le changement de moteur (W-055 A3) et maintenu vert ensuite : ReportView, défis du jour
// (recordMatchResult), saison (recordDay) et progression (entrées de la salle) lisent ces clés.
// Étape 4 (moteur de l'Arène) : mêmes clés, sans les cartons ni les corners (code mort retiré, B12).
import { test } from "node:test";
import assert from "node:assert/strict";
import { ManagerEngine } from "../shared/manager/engine.js";
import { FORMATIONS, STRATEGY_BY_ID, getPlayer } from "../shared/data/content.js";

const A = { name: "Alpha", colors: ["#00F0FF", "#0A0A12"], crest: "🧬", lineup: ["djilani", "lucien", "thibault", "joffrey", "loic"], bench: ["mederic", "guillaume", "henry"], formation: "2-2", strategy: "equilibre" };
const B = { name: "Beta", lineup: ["patrice", "roland", "theo", "aurelien", "yacine"], bench: ["romain", "franck", "david"], formation: "1-2-1", strategy: "pressing" };
const TEAM_KEYS = ["shots", "onTarget", "xg", "passes", "passesOk", "tackles", "fouls", "saves", "powerups", "subs", "possession"];
const PLAYER_KEYS = ["goals", "assists", "shots", "onTarget", "xg", "passes", "passesOk", "tackles", "interceptions", "dribbles", "saves", "conceded", "fouls", "powerups", "minutes"];
const decimals = v => (String(v).split(".")[1] || "").length;
const isInt = v => Number.isInteger(v);

// un match court avec un remplacement (Loïc → Médéric) dès que le chrono atteint 100 ticks
function play(seed) {
  const e = new ManagerEngine({ home: A, away: B, seed, halfTicks: 300, halftimeTicks: 20 });
  let subbed = false, guard = 0;
  while (guard++ < 50000) {
    if (!subbed && e.time >= 100 && e.phase !== "ended") { assert.equal(e.applyCommand({ side: "home", type: "sub", out: "loic", in: "mederic" }), true, "remplacement accepté"); subbed = true; }
    if (!e.tick()) break;
  }
  assert.equal(e.phase, "ended", "le match se termine");
  assert.ok(subbed, "remplacement effectué");
  return e;
}

for (const seed of [11, 12, 13]) {
  test(`contrat C1 du rapport (graine ${seed}) : clés, types et invariants`, () => {
    const e = play(seed);
    const r = e.report();
    assert.deepEqual(Object.keys(r.teams).sort(), ["away", "home"]);

    // ── équipes ──
    for (const side of ["home", "away"]) {
      const T = r.teams[side], setup = side === "home" ? A : B;
      assert.equal(typeof T.name, "string"); assert.equal(T.name, setup.name);
      assert.ok(Array.isArray(T.colors) && T.colors.length === 2 && T.colors.every(c => typeof c === "string"), "couleurs");
      assert.equal(typeof T.crest, "string");
      assert.ok(isInt(T.score) && T.score >= 0, "score entier");
      assert.ok(FORMATIONS[T.formation], "formation valide");
      assert.ok(STRATEGY_BY_ID[T.strategy], "stratégie finale (id)");
      assert.ok(Array.isArray(T.synergies), "synergies");
      for (const k of TEAM_KEYS) assert.equal(typeof T.stats[k], "number", `${side}.stats.${k}`);
      assert.ok(isInt(T.stats.possession) && T.stats.possession >= 0 && T.stats.possession <= 100);
      assert.ok(T.stats.onTarget <= T.stats.shots, "cadrés ≤ tirs");
      assert.ok(T.stats.passesOk <= T.stats.passes, "passes réussies ≤ passes");
      assert.ok(decimals(T.stats.xg) <= 2 && T.stats.xg >= 0, "xG à 2 décimales");
      for (const k of ["yellow", "red", "corners"]) assert.equal(T.stats[k], undefined, "pas de " + k + " (B12, Vision §3)");
    }
    assert.equal(r.teams.home.stats.possession + r.teams.away.stats.possession, 100, "possession = 100 %");
    assert.equal(r.teams.home.stats.subs, 1, "un remplacement compté");

    // ── joueurs (minutes > 0, remplaçants compris) ──
    const ids = r.players.map(p => p.id);
    assert.equal(new Set(ids).size, ids.length, "joueurs uniques");
    for (const p of r.players) {
      assert.ok(getPlayer(p.id), "charId valide " + p.id);
      assert.ok(p.side === "home" || p.side === "away");
      const setup = p.side === "home" ? A : B;
      assert.ok([...setup.lineup, ...setup.bench].includes(p.id), "joueur de son équipe " + p.id);
      assert.ok(p.rating >= 3 && p.rating <= 10 && decimals(p.rating) <= 1, "note 3..10 " + p.id);
      assert.ok(isInt(p.stamina) && p.stamina >= 0 && p.stamina <= 100, "endurance entière 0..100 " + p.id);
      for (const k of PLAYER_KEYS) assert.equal(typeof p.stats[k], "number", `${p.id}.stats.${k}`);
      assert.ok(isInt(p.stats.minutes) && p.stats.minutes > 0, "minutes > 0 " + p.id);
      assert.ok(p.stats.onTarget <= p.stats.shots && p.stats.passesOk <= p.stats.passes);
      assert.ok(decimals(p.stats.xg) <= 2);
      assert.equal(p.stats.yellow, undefined); assert.equal(p.stats.red, undefined);
    }
    assert.ok(ids.includes("loic") && ids.includes("mederic"), "remplacé et remplaçant présents");
    for (const id of [...A.lineup, ...B.lineup]) assert.ok(ids.includes(id), "titulaire présent " + id);

    // ── homme du match ──
    const mvp = r.players.find(p => p.id === r.mvp);
    assert.ok(mvp, "mvp parmi les joueurs");
    assert.equal(mvp.rating, Math.max(...r.players.map(p => p.rating)), "mvp = meilleure note");

    // ── événements ──
    assert.ok(Array.isArray(r.events) && r.events.length > 0);
    for (const ev of r.events) {
      assert.ok(isInt(ev.t) && ev.t >= 0, "t entier ≥ 0");
      assert.equal(typeof ev.type, "string");
      assert.ok(ev.side === "home" || ev.side === "away" || ev.side === null, "side");
      assert.ok(!["YELLOW", "RED", "RETURN"].includes(ev.type), "aucun carton");
    }
    for (const side of ["home", "away"]) {
      const goals = r.events.filter(x => x.type === "GOAL" && x.side === side);
      assert.equal(goals.length, r.teams[side].score, "un événement GOAL par but " + side);
      const own = goals.filter(g => g.pid == null || g.own).length;
      const byPlayers = r.players.filter(p => p.side === side).reduce((s, p) => s + p.stats.goals, 0);
      assert.equal(byPlayers + own, r.teams[side].score, "buts des joueurs + c.s.c. = score " + side);
      const pl = r.players.filter(p => p.side === side);
      assert.equal(pl.reduce((s, p) => s + p.stats.shots, 0), r.teams[side].stats.shots, "tirs joueurs = tirs équipe " + side);
      assert.equal(pl.reduce((s, p) => s + p.stats.onTarget, 0), r.teams[side].stats.onTarget, "cadrés joueurs = équipe " + side);
    }
    assert.ok(r.events.some(x => x.type === "HALFTIME") && r.events.some(x => x.type === "SUB" && x.pid === "mederic" && x.pid2 === "loic"));

    // ── durée et chronologie xG ──
    assert.equal(r.duration, e.maxTime, "durée = temps réglementaire");
    const tl = r.xgTimeline; assert.ok(Array.isArray(tl));
    let prev = -1;
    for (const x of tl) {
      assert.ok(Array.isArray(x) && x.length === 3 && isInt(x[0]) && (x[1] === 0 || x[1] === 1) && typeof x[2] === "number" && x[2] >= 0);
      assert.ok(x[0] >= prev, "chronologie triée"); prev = x[0];
      assert.ok(x[0] <= r.duration);
    }
    for (const [k, side] of [[0, "home"], [1, "away"]]) {
      const pts = tl.filter(x => x[1] === k); const sum = pts.reduce((s, x) => s + x[2], 0);
      assert.ok(Math.abs(sum - r.teams[side].stats.xg) <= 0.05 + 0.005 * pts.length, `somme xG ${side} ${sum} ≈ ${r.teams[side].stats.xg}`);
    }
  });
}
