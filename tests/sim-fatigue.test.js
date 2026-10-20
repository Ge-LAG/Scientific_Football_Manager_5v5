// W-055 A1 / A5 — infrastructure d'équipe de la simulation : formations (positions de base, rôles, tireur du
// coup d'envoi), modificateurs d'équipe dans statOf (stratégie, synergies, causerie), fatigue de match (énergie),
// remplacements (statistiques par scientifique), file de commandes bornée et validée.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ArenaSim, statOf, BASE, ROLES } from "../shared/action/sim.js";
import { ArenaBrain } from "../shared/action/bot.js";
import { FORMATION_SHAPES, kickoffIndex, FATIGUE, STRATEGY_TACTICS } from "../shared/action/tactics.js";
import { STRATEGIES, STRATEGY_BY_ID, TEAM_TALK_BY_ID, FORMATIONS, getPlayer } from "../shared/data/content.js";
import { isValidStats } from "../shared/data/stats.js";
import { GOAL_HW } from "../shared/action/xg.js";
import { FIELD } from "../shared/action/sim.js";

const IDS = ["djilani", "lucien", "thibault", "joffrey", "loic", "patrice", "roland", "theo", "aurelien", "mederic"];
const mk = (o = {}) => new ArenaSim({ slots: IDS.map(c => ({ charId: c })), seed: o.seed ?? 3, halfSeconds: o.half ?? 60, ...o });
const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
const field = (sim, team) => sim.players.filter(p => p.team === team && p.slot % 5);

test("formations : positions de base par équipe (miroir), rôles, tireur du coup d'envoi = attaquant le plus avancé", () => {
  // par défaut : l'Arène garde ses positions et rôles historiques
  const a = mk();
  assert.deepEqual(a.players.slice(0, 5).map(p => a.basePos(p)), BASE.map(b => ({ x: b.x, z: b.z })));
  assert.deepEqual(a.players.slice(0, 5).map(p => p.role), ROLES);
  assert.equal(a.ball.owner, 4); assert.equal(a.events[0].type, "KICKOFF"); assert.equal(a.events[0].slot, 4);
  for (const f of Object.keys(FORMATIONS)) {
    const s = mk({ teams: [{ formation: f }, { formation: f }] });
    const k = kickoffIndex(f);
    assert.deepEqual(s.players.slice(0, 5).map(p => p.role), FORMATIONS[f].roles, f);
    const shape = FORMATION_SHAPES[f].pos;
    for (let i = 1; i < 5; i++) {
      assert.ok(shape[i].x <= -0.5, `${f} : poste ${i} dans son camp`);
      assert.ok(shape[k].x >= shape[i].x, `${f} : le tireur est le plus avancé`);
      const p1 = s.players[5 + i], b1 = s.basePos(p1); assert.deepEqual(b1, { x: -shape[i].x, z: -shape[i].z }, "miroir x et z pour l'équipe 1");
    }
    assert.equal(s.ball.owner, k, `${f} : tireur du coup d'envoi`);
    assert.ok(Math.abs(s.players[k].x + 0.6) < 1e-9);
  }
  assert.equal(kickoffIndex("1-1-2"), 3, "1-1-2 : deux attaquants, égalité → poste le plus bas");
  // deux attaquants en 1-1-2, deux défenseurs en 2-1-1
  assert.equal(FORMATION_SHAPES["1-1-2"].duties.filter(d => d === "runner" || d === "target").length, 2);
  assert.equal(FORMATION_SHAPES["2-1-1"].duties.filter(d => d === "holder").length, 2);
  // changement de formation en cours de match : rôles et positions de base, sans téléportation
  const s = mk(); for (let i = 0; i < 40; i++) s.step();
  const before = s.players.map(p => [p.x, p.z]);
  assert.ok(s.setFormation(0, "1-1-2"));
  assert.deepEqual(s.players.map(p => [p.x, p.z]), before);
  assert.deepEqual(s.players.slice(0, 5).map(p => p.role), FORMATIONS["1-1-2"].roles);
  assert.equal(s.setFormation(0, "constructor"), false); assert.equal(s.setFormation(2, "2-2"), false);
  assert.equal(GOAL_HW, FIELD.GOAL_HW, "constante du modèle xG alignée sur le terrain");
  for (const st of STRATEGIES) assert.ok(STRATEGY_TACTICS[st.id], "profil tactique pour " + st.id);
});

test("statOf : stratégie + synergies + causerie appliquées exactement à l'équipe concernée", () => {
  const s = mk(); s.phase = "play";
  const theo = s.players[7], loic = s.players[4];
  const t0 = statOf(theo, "Tacle", s), l0 = statOf(loic, "Tacle", s), v0 = statOf(theo, "Vision", s);
  assert.ok(s.setTeamTactic(1, { strategy: "pressing" }));
  assert.equal(statOf(theo, "Tacle", s), Math.min(99, t0 + STRATEGY_BY_ID.pressing.modifiers.Tacle));
  assert.equal(statOf(loic, "Tacle", s), l0, "l'autre équipe n'est pas touchée");
  assert.ok(s.setTeamTactic(1, { synergy: { Vision: 3, "__proto__": 5, Force: "x" } }));
  assert.equal(statOf(theo, "Vision", s), Math.min(99, v0 + 3));
  assert.ok(s.setTeamTactic(1, { talk: "brainstorm" }));
  assert.equal(statOf(theo, "Vision", s), Math.min(99, v0 + 3 + TEAM_TALK_BY_ID.brainstorm.mods.Vision));
  // validation : tout ou rien
  assert.equal(s.setTeamTactic(1, { strategy: "attack", talk: "constructor" }), false);
  assert.equal(s.teamCfg[1].strategy.id, "pressing", "rien d'appliqué si une valeur est refusée");
  assert.equal(s.setTeamTactic(1, { strategy: "__proto__" }), false);
  // fatigue de match : au-dessous de 50 d'énergie, jusqu'à −10 %
  const base = statOf(loic, "Finition", s); loic.energy = 25; loic.stamina = 25;
  const want = base * (0.82 + 0.18 * 25 / 40) * (0.9 + 0.1 * 25 / 50); // endurance de sprint < 40 puis énergie < 50 (−5 %)
  assert.ok(Math.abs(statOf(loic, "Finition", s) - want) < 1e-9, "endurance + énergie basses pénalisent");
  loic.stamina = 100; loic.energy = 100;
  assert.equal(statOf(loic, "Finition", s), base, "aucun effet à pleine énergie");
});

test("fatigue de match : l'énergie baisse seulement en jeu, plus vite avec peu d'Endurance et en pressing ; elle plafonne l'endurance de sprint", () => {
  const run = (extra, steps = 900) => {
    const s = new ArenaSim({ slots: IDS.map(c => ({ charId: c })), seed: 8, halfSeconds: 60, fatigue: true, ...extra });
    const b = new ArenaBrain(s, "hard");
    let kickoffDrop = 0;
    for (let i = 0; i < steps; i++) {
      const e0 = s.players.map(p => p.energy), ph = s.phase; b.update(); s.step();
      if (ph !== "play" && s.phase !== "play") kickoffDrop += s.players.reduce((m, p, k) => m + (e0[k] - p.energy), 0);
    }
    return { s, kickoffDrop };
  };
  const { s, kickoffDrop } = run({});
  assert.equal(kickoffDrop, 0, "aucune perte hors du jeu (coup d'envoi, buts, coups de pied arrêtés)");
  const fld = field(s, 0).concat(field(s, 1));
  assert.ok(fld.every(p => p.energy < 100 && p.energy > 50), "baisse modérée après 30 s");
  assert.ok(fld.every(p => p.stamina <= p.energy + 1e-9), "endurance de sprint ≤ énergie");
  assert.ok(s.players[0].energy > mean(field(s, 0).map(p => p.energy)), "le gardien se fatigue moins");
  // stratégie « pressing » (drain ×2) contre « park_bus » (×0,7), mêmes joueurs, même graine
  const press = run({ teams: [{ strategy: "pressing" }, { strategy: "pressing" }] }).s, bus = run({ teams: [{ strategy: "park_bus" }, { strategy: "park_bus" }] }).s;
  // perte par seconde de JEU : l'énergie ne baisse qu'en jeu, et un but (arrêt de jeu) raccourcit le temps joué
  // d'un des deux matchs selon la graine — la perte brute mesurait aussi ce temps de jeu, pas seulement le rythme
  const lost = sim => (100 - mean(field(sim, 0).concat(field(sim, 1)).map(p => p.energy))) / sim.playClock;
  assert.ok(lost(press) > lost(bus) * 1.8, `pressing ${lost(press).toFixed(2)} / bloc bas ${lost(bus).toFixed(2)} par seconde de jeu`);
  // peu d'Endurance ⇒ plus de fatigue (même joueur, répartition différente)
  // répartitions valides (budget commun de 612 points) : seule l'Endurance change de façon notable, la Vitesse est identique
  const loic = getPlayer("loic").attributs;
  const lowEnd = { ...loic, Endurance: 30, Tacle: 95, Finition: 95 }, hiEnd = { ...loic, Endurance: 90, Finition: 83 };
  assert.ok(isValidStats(lowEnd) && isValidStats(hiEnd));
  const one = st => { const q = new ArenaSim({ slots: IDS.map((c, k) => ({ charId: c, stats: k === 4 ? st : undefined })), seed: 8, halfSeconds: 60, fatigue: true }); q.phase = "play"; const p = q.players[4]; for (let i = 0; i < 300; i++) { q.setInput(4, { mx: i % 120 < 60 ? 1 : -1 }); q.step(); } return 100 - p.energy; };
  const lo = one(lowEnd), hi = one(hiEnd);
  assert.ok(lo > hi * 1.3, `l'Endurance ralentit la fatigue (${lo.toFixed(2)} / ${hi.toFixed(2)})`);
  // Arène (fatigue désactivée) : énergie toujours pleine
  const arena = new ArenaSim({ slots: IDS.map(c => ({ charId: c })), seed: 8, halfSeconds: 60 }); const ab = new ArenaBrain(arena, "hard");
  for (let i = 0; i < 600; i++) { ab.update(); arena.step(); }
  assert.ok(arena.players.every(p => p.energy === 100));
  assert.equal(arena.snapshot().p[4].length, 13, "instantané de l'Arène inchangé (13 champs)");
  assert.equal(s.snapshot().p[4][13], Math.round(s.players[4].energy), "énergie de match exposée quand la fatigue est active");
});

test("mi-temps (+18 et repos), causerie café (+12), power-up de récupération : effets mesurables sur l'énergie", () => {
  const s = new ArenaSim({ slots: IDS.map((c, k) => ({ charId: c, loadout: k === 1 ? ["pu_informatique_uptime"] : undefined })), seed: 4, halfSeconds: 20, fatigue: true });
  const chars = IDS.slice(); chars[1] = "henry";
  const h = new ArenaSim({ slots: chars.map((c, k) => ({ charId: c, loadout: k === 1 ? ["pu_informatique_uptime"] : undefined })), seed: 4, halfSeconds: 20, fatigue: true });
  for (const p of h.players) p.energy = 60;
  h.phase = "play";
  assert.ok(h.activatePowerUp(h.players[1], 0), "Uptime 99,99 %");
  assert.ok(h.players.filter(p => p.team === 0).every(p => p.energy === 72), "récupération d'énergie de l'équipe (+12)");
  assert.ok(h.players.filter(p => p.team === 1).every(p => p.energy === 60), "adversaires inchangés");
  // mi-temps automatique (Arène) avec fatigue : +18 et endurance = énergie
  const b = new ArenaBrain(s, "hard");
  let before = null;
  while (s.phase !== "halftime") { b.update(); s.step(); if (s.phase === "play") before = s.players.map(p => p.energy); }
  s.players.forEach((p, i) => { assert.ok(Math.abs(p.energy - Math.min(100, before[i] + FATIGUE.halftime)) < 0.2, "mi-temps +18"); assert.equal(p.stamina, p.energy); });
  // causerie café pendant la mi-temps (commande « energy ») : +12 pour l'équipe
  const e1 = s.players.map(p => p.energy);
  assert.ok(s.command({ type: "energy", team: 1, v: FATIGUE.coffee }));
  s.step();
  s.players.forEach((p, i) => assert.equal(p.energy, p.team === 1 ? Math.min(100, e1[i] + 12) : e1[i]));
  // mi-temps tenue par le Manager : rien ne bouge avant startSecondHalf()
  const m = new ArenaSim({ slots: IDS.map(c => ({ charId: c })), seed: 4, halfSeconds: 5, halftime: "hold", fatigue: true }); const mb = new ArenaBrain(m, "hard");
  while (m.phase !== "halftime") { mb.update(); m.step(); }
  for (let i = 0; i < 400; i++) { mb.update(); m.step(); }
  assert.equal(m.phase, "halftime", "mi-temps tenue");
  assert.ok(m.startSecondHalf()); assert.equal(m.half, 2); assert.equal(m.playClock, 5); assert.equal(m.phase, "kickoff");
  assert.equal(m.events.at(-2).type, "SECOND_HALF"); assert.equal(m.ball.owner, 5 + kickoffIndex("1-2-1"), "l'équipe 1 engage");
});

test("remplacement : énergie pleine, power-ups neufs, statistiques par scientifique, ballon conservé par le poste", () => {
  const s = new ArenaSim({ slots: IDS.map(c => ({ charId: c })), seed: 6, halfSeconds: 60, fatigue: true });
  const b = new ArenaBrain(s, "hard");
  for (let i = 0; i < 1200; i++) { b.update(); s.step(); }
  const old = s.players[4]; const oldStats = { ...s.statsOf(0, "loic") };
  assert.ok(old.energy < 100);
  s.ball.owner = 4;
  const np = s.substitute(4, { charId: "mederic", loadout: ["pu_elec_bancaire_condensateur"] });
  assert.equal(np.char.id, "mederic"); assert.equal(np.energy, 100); assert.equal(np.stamina, 100);
  assert.deepEqual([np.x, np.z], [old.x, old.z]); assert.equal(s.ball.owner, 4, "le poste garde le ballon");
  assert.equal(np.pus[0].def.id, "pu_elec_bancaire_condensateur"); assert.equal(np.pus[0].cd, 0);
  assert.deepEqual(s.statsOf(0, "mederic").shots, 0, "statistiques propres au remplaçant");
  assert.deepEqual(s.statsOf(0, "loic"), oldStats, "celles du remplacé sont conservées");
  assert.throws(() => s.substitute(4, { charId: "inconnu" }));
  // via la file de commandes : refus propre
  assert.ok(s.command({ type: "sub", slot: 4, charId: "inconnu" })); s.step();
  assert.equal(s.cmdLog.at(-1)[2], false);
});

test("file de commandes : bornée à 64, entrées hostiles refusées, refusée après la fin", () => {
  const s = mk({ half: 1 });
  for (let i = 0; i < 100; i++) s.command({ type: "energy", team: 0, v: 1 });
  assert.equal(s.cmdQueue.length, 64);
  s.step(); assert.equal(s.cmdQueue.length, 0); assert.equal(s.cmdLog.length, 64);
  const bad = [null, "x", { type: "tactic", team: 0, strategy: "constructor" }, { type: "tactic", team: 3, strategy: "pressing" }, { type: "tactic", team: 0, talk: "__proto__" },
    { type: "formation", team: 0, id: "toString" }, { type: "powerup", slot: 99, k: 0 }, { type: "powerup", slot: 2, k: 2 }, { type: "powerup", slot: "2", k: 0 },
    { type: "sub", slot: -1, charId: "henry" }, { type: "energy", team: 0, v: Infinity }, { type: "hack" }];
  for (const c of bad) assert.equal(s.applyCommand(c), false, JSON.stringify(c));
  while (s.step()) {}
  assert.equal(s.phase, "ended");
  assert.equal(s.command({ type: "energy", team: 0, v: 1 }), false, "plus de commande après la fin");
  assert.equal(s.applyCommand({ type: "formation", team: 0, id: "2-2" }), false);
});
