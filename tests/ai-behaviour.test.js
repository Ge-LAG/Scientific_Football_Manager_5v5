// W-056 A1/A3/A4/A7/A8 — comportement de l'IA v2 des joueurs virtuels (matchs de bots déterministes, graines fixes) :
// tirs réalistes (35–65 % cadrés), tacles glissés en poursuite latérale, sorties du gardien selon le niveau, plongeon
// anticipé sur penalty, appels de balle, passes dans la course et lobs, power-ups aux bons moments (aucun en Manager),
// ligne défensive selon la stratégie, niveaux de difficulté différents TACTIQUEMENT, déterminisme du cerveau.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ArenaSim } from "../shared/action/sim.js";
import { ArenaBrain } from "../shared/action/bot.js";
import { planTeam, ROLE } from "../shared/action/ai/teamplan.js";
import { FIELD } from "../shared/action/sim.js";

const IDS = ["djilani", "lucien", "thibault", "joffrey", "loic", "patrice", "roland", "theo", "aurelien", "mederic"];
const newMatch = (seed, half, level, extra = {}, opts) => { const sim = new ArenaSim({ slots: IDS.map(c => ({ charId: c })), seed, halfSeconds: half, ...extra }); return { sim, brain: new ArenaBrain(sim, level, opts) }; };
const play = ({ sim, brain }, onStep) => { while (true) { brain.update(); const r = sim.step(); onStep?.(sim); if (!r) break; } return sim; };
const park = (sim, keep = []) => { for (const p of sim.players) if (!keep.includes(p.slot)) { p.x = p.team === 0 ? -17 : 17; p.z = (p.slot % 5) * 2.2 - 5; p.vx = p.vz = 0; } };
const SPEED = new Set(["speedBoost", "freeSprint", "dash", "ballGlue"]), SHOT_PU = new Set(["perfectShot", "powerShot", "curlShot"]);

// 8 matchs par niveau (2 × 60 s), joués une seule fois et partagés par plusieurs tests
const cache = new Map();
function matches(level) {
  if (!cache.has(level)) {
    const out = [];
    for (let s = 1; s <= 8; s++) {
      const m = newMatch(500 + s, 60, level), pu = [], plan = { dup: 0, marks: 0, cover: 0, defend: 0 }; let k = 0;
      play(m, sim => {
        // plan d'équipe courant : un adversaire n'a jamais deux marqueurs ; une couverture en phase défensive
        for (const pl of m.brain.plans) {
          if (pl.tick !== sim.tick - 1 && pl.tick !== sim.tick) continue;
          const seen = new Set(); for (const o of pl.mark) if (o >= 0) { plan.marks++; if (seen.has(o)) plan.dup++; seen.add(o); }
          if (pl.phase === "defend") { plan.defend++; if (pl.role.includes(4)) plan.cover++; }
        }
        // état du lanceur au pas où il déclenche son power-up
        for (; k < sim.events.length; k++) {
          const e = sim.events[k]; if (e.type !== "POWERUP") continue;
          const p = sim.players[e.slot];
          pu.push({ ...e, keeper: sim.isKeeper(p), carrier: sim.ball.owner === p.slot, speed: Math.hypot(p.vx, p.vz), possTeam: sim.lastPoss, team: p.team });
        }
      });
      out.push({ sim: m.sim, brain: m.brain, pu, plan });
    }
    cache.set(level, out);
  }
  return cache.get(level);
}

test("tirs réalistes : 35–65 % de tirs cadrés (Normal et Expert, 8 matchs de 2 × 60 s chacun), choix placement / force / brossé", () => {
  for (const level of ["normal", "hard"]) {
    const shots = matches(level).flatMap(m => m.sim.events.filter(e => e.type === "SHOT"));
    const on = shots.filter(e => e.onTarget).length, pct = on / shots.length * 100;
    assert.ok(shots.length >= 80, `${level} : ${shots.length} tirs`);
    assert.ok(pct >= 35 && pct <= 65, `${level} : ${pct.toFixed(1)} % cadrés (${on}/${shots.length})`);
    assert.ok(shots.some(e => e.curl), `${level} : frappes brossées`);
  }
});

test("tacles glissés : le défenseur qui poursuit le porteur par le côté tacle en glissant (plus souvent en Expert qu'en Facile)", () => {
  const slides = level => {
    let n = 0;
    for (let i = 0; i < 24; i++) {
      const sim = new ArenaSim({ slots: IDS.map((c, k) => ({ charId: c, human: k === 4 })), seed: 40 + i, halfSeconds: 60 });
      const brain = new ArenaBrain(sim, level); sim.phase = "play"; park(sim, [4, 7]);
      const c = sim.players[4], d = sim.players[7];
      c.x = -2; c.z = 0; c.facing = 0; c.vx = 5; sim.ball.owner = 4;                         // porteur lancé vers le but adverse
      d.x = -3.2; d.z = 1.7 + (i % 3) * 0.2; d.vx = 6; d.vz = 0; d.facing = 0; d.stamina = 100; // poursuivant sur le côté, légèrement derrière
      for (let s = 0; s < 45 && sim.phase === "play"; s++) {
        sim.setInput(4, { mx: 1, mz: 0 }); brain.update(); sim.step();
        if (sim.events.some(e => e.type === "TACKLE" && e.slot === 7 && e.slide) || sim.events.some(e => e.type === "FOUL" && e.slot === 7 && e.kind === "slide")) { n++; break; }
      }
    }
    return n;
  };
  const hard = slides("hard"), easy = slides("easy");
  assert.ok(hard >= 6, `Expert : ${hard}/24 tacles glissés`);
  assert.ok(hard > easy, `Expert ${hard} > Facile ${easy}`);
  assert.ok(matches("hard").reduce((s, m) => s + m.sim.events.filter(e => e.type === "TACKLE" && e.slide).length, 0) >= 8, "tacles glissés en match");
});

test("tacle glissé manqué : faute possible jusqu'à 2 m (coup franc ou penalty), jamais au-delà", () => {
  const fouls = dist => {
    let n = 0;
    for (let i = 0; i < 300; i++) {
      const sim = new ArenaSim({ slots: IDS.map((c, k) => ({ charId: k === 6 ? "david" : c })), seed: 1000 + i, halfSeconds: 60 }); sim.phase = "play";
      const t = sim.players[1], c = sim.players[6];
      c.x = 0; c.z = 0; c.facing = Math.PI; t.x = -dist; t.z = 0; t.facing = 0; sim.ball.owner = 6;
      sim.tackle(t, { sprint: true });
      if (sim.events.some(e => e.type === "FOUL" && e.kind === "slide")) n++;
    }
    return n;
  };
  const near = fouls(1.7), far = fouls(2.2);
  assert.ok(near >= 5, `fautes en glissé à 1,7 m : ${near}/300`);
  assert.equal(far, 0, "aucune faute au-delà de 2 m");
});

test("gardien : sortie dans les pieds plus fréquente et plus réussie en Expert qu'en Facile", () => {
  const claims = level => {
    let won = 0;
    for (let i = 0; i < 30; i++) {
      const sim = new ArenaSim({ slots: IDS.map((c, k) => ({ charId: c, human: k !== 5 })), seed: 70 + i, halfSeconds: 60 });
      const brain = new ArenaBrain(sim, level); sim.phase = "play"; park(sim, [4, 5]);
      const c = sim.players[4], k = sim.players[5]; c.x = 10.5; c.z = 0.5; c.facing = 0; sim.ball.owner = 4; k.x = 18.3; k.z = 0;
      for (let s = 0; s < 90 && sim.phase === "play"; s++) { sim.setInput(4, { mx: 0.6, mz: 0 }); brain.update(); sim.step(); if (sim.ball.owner === 5) { won++; break; } }
    }
    return won;
  };
  const hard = claims("hard"), easy = claims("easy");
  assert.ok(hard >= 12 && hard > easy, `Expert ${hard}/30, Facile ${easy}/30`);
});

test("penalty : le gardien plonge avant l'arrivée du ballon (≥ 30 sur 40), du bon côté plus souvent qu'au hasard", () => {
  let early = 0, right = 0;
  for (let i = 0; i < 40; i++) {
    const sim = new ArenaSim({ slots: IDS.map(c => ({ charId: c })), seed: 800 + i, halfSeconds: 60 });
    const brain = new ArenaBrain(sim, "hard"); sim.phase = "play";
    const f = sim.players[4]; f.x = 16; f.z = 0.4; sim.ball.owner = 4;
    sim.startSetPiece("penalty", f);
    const k = sim.players[5]; let diveAt = null, diveDir = 0, shot = null, shotZ = 0, arrive = null;
    for (let s = 0; s < 600 && arrive === null; s++) {
      brain.update(); sim.step();
      if (diveAt === null && k.diveUntil > sim.time) { diveAt = sim.time; diveDir = k.diveDir; }
      if (!shot) { shot = sim.events.find(e => e.type === "SHOT" && e.kind === "penalty") || null; if (shot) shotZ = sim.predictShot(0).zAt; } // côté visé (trajectoire à la frappe)
      if (shot && (Math.abs(sim.ball.x) >= 19.2 || sim.ball.owner === 5 || sim.phase !== "play")) arrive = sim.time;
    }
    assert.ok(shot, "le penalty est tiré");
    if (diveAt !== null && diveAt <= arrive) early++;
    if (diveAt !== null && Math.sign(diveDir) === Math.sign(shotZ)) right++;
  }
  assert.ok(early >= 30, `plongeons anticipés ${early}/40`);
  assert.ok(right >= 24, `bon côté ${right}/40 (hasard : 20)`);
});

test("appels de balle des bots (CALL) en possession ; passes dans la course et lobs par-dessus la ligne", () => {
  let calls = 0, inPoss = 0, throughs = 0, lobs = 0;
  for (const { sim, brain } of matches("hard")) {
    for (const t of [0, 1]) { throughs += brain.metrics[t].throughs; lobs += brain.metrics[t].lobs; }
    calls += sim.events.filter(e => e.type === "CALL").length;
    inPoss += brain.metrics[0].calls + brain.metrics[1].calls;
  }
  assert.ok(calls >= 30, `appels ${calls}`);
  assert.equal(inPoss, calls, "chaque appel vient d'un bot de l'équipe en possession");
  assert.ok(throughs >= 30, `passes dans la course ${throughs}`);
  assert.ok(lobs >= 15, `lobs ${lobs}`);
  // passes dans la course réussies (le receveur contrôle le ballon)
  let done = 0;
  for (let s = 1; s <= 3; s++) { const m = newMatch(600 + s, 60, "hard"); let seq = 0; play(m, sim => { const lp = sim.lastPass; if (lp && lp.seq !== seq) { seq = lp.seq; if (lp.through) done++; } }); }
  assert.ok(done >= 3, `passes dans la course réussies ${done}`);
});

test("plan d'équipe : marquage dédoublonné, couverture, courses en profondeur / appui / dédoublement / 3e homme", () => {
  let dup = 0, marks = 0, cover = 0, defend = 0; const kinds = {};
  for (const { brain, plan } of matches("hard")) {
    dup += plan.dup; marks += plan.marks; cover += plan.cover; defend += plan.defend;
    for (const t of [0, 1]) for (const [k, v] of Object.entries(brain.metrics[t].runKinds)) kinds[k] = (kinds[k] || 0) + v;
  }
  assert.ok(marks > 1000, `marquages ${marks}`);
  assert.equal(dup, 0, "deux bots ne marquent jamais le même adversaire");
  assert.ok(cover / defend >= 0.5, `couverture présente dans ${cover}/${defend} plans défensifs`);
  for (const k of ["inBehind", "checkBack", "overlap", "thirdMan"]) assert.ok(kinds[k] > 0, `course « ${k} » absente : ${JSON.stringify(kinds)}`);
});

test("power-ups : aux bons moments en Arène (jamais un power-up de vitesse à l'arrêt ni par le gardien, power-up de tir au moment de la frappe) ; aucun en Manager", () => {
  let speed = 0, moving = 0, shotPu = 0, followed = 0, team = 0, teamOk = 0;
  for (const { sim, pu } of [...matches("normal"), ...matches("hard")]) {
    for (const e of pu) {
      if (SPEED.has(e.effect)) { speed++; assert.ok(!e.keeper, "pas de power-up de vitesse pour le gardien"); if (e.carrier || e.speed > 1.5) moving++; }
      if (SHOT_PU.has(e.effect)) { shotPu++; if (sim.events.some(x => x.type === "SHOT" && x.slot === e.slot && x.id > e.id && x.t === e.t)) followed++; }
      if (e.effect === "teamSpeed") { team++; if (e.possTeam === e.team) teamOk++; }
    }
  }
  assert.ok(speed >= 10 && shotPu >= 10, `vitesse ${speed}, tir ${shotPu}`);
  assert.ok(moving / speed >= 0.9, `power-up de vitesse utilisé en course ou ballon au pied : ${moving}/${speed}`);
  assert.ok(followed / shotPu >= 0.95, `power-up de tir déclenché à la frappe : ${followed}/${shotPu}`);
  assert.ok(teamOk >= team * 0.9, `accélération d'équipe en possession : ${teamOk}/${team}`);
  // Manager : c'est le manager qui décide, le cerveau n'en déclenche aucun
  const mgr = play(newMatch(31, 60, "hard", { fatigue: true }, { manager: true }));
  assert.equal(mgr.events.filter(e => e.type === "POWERUP").length, 0);
});

test("identité tactique : un bloc « pressing » défend nettement plus haut qu'un bloc « park_bus » et presse plus souvent à deux", () => {
  const line = { pressing: [0, 0, 0], park_bus: [0, 0, 0] };
  for (const [s, teams] of [[1, ["pressing", "park_bus"]], [2, ["park_bus", "pressing"]]]) {
    const m = newMatch(700 + s, 45, "hard", { teams: teams.map(strategy => ({ strategy })) });
    play(m);
    teams.forEach((st, t) => { const mt = m.brain.metrics[t]; line[st][0] += mt.lineSum; line[st][1] += mt.defPlans; line[st][2] += mt.press2; });
  }
  const P = line.pressing[0] / line.pressing[1], B = line.park_bus[0] / line.park_bus[1];
  assert.ok(P > B + 5, `ligne moyenne (m depuis son but) : pressing ${P.toFixed(1)}, park_bus ${B.toFixed(1)}`);
  const P2 = line.pressing[2] / line.pressing[1], B2 = line.park_bus[2] / line.park_bus[1];
  assert.ok(P2 > B2 * 1.5, `2e presseur (part des plans défensifs) : pressing ${P2.toFixed(2)}, park_bus ${B2.toFixed(2)}`);
});

test("niveaux : Expert et Facile diffèrent tactiquement (2e presseur, marquage, bloc, gestes, choix des tirs), pas seulement en réaction", () => {
  const agg = { hard: { p2: 0, def: 0, mk: 0, mkb: 0, sp: 0, xg: 0, sh: 0, moves: new Set() }, easy: { p2: 0, def: 0, mk: 0, mkb: 0, sp: 0, xg: 0, sh: 0, moves: new Set() } };
  for (let s = 1; s <= 4; s++) {
    const lv = s % 2 ? ["hard", "easy"] : ["easy", "hard"];
    const { sim, brain } = newMatch(300 + s, 60, lv); play({ sim, brain });
    lv.forEach((l, t) => {
      const m = brain.metrics[t], a = agg[l];
      a.p2 += m.press2; a.def += m.defPlans; a.mk += m.marked; a.mkb += m.markable; a.sp += m.spacing;
      for (const e of sim.events) { if (e.team !== t) continue; if (e.type === "SHOT" && e.kind === "open") { a.xg += e.xg; a.sh++; } if (e.type === "SKILL") a.moves.add(e.move); }
    });
  }
  const r = l => ({ press2: agg[l].p2 / agg[l].def, marked: agg[l].mk / agg[l].mkb, spacing: agg[l].sp / agg[l].def, xg: agg[l].xg / agg[l].sh, moves: agg[l].moves.size });
  const H = r("hard"), E = r("easy"), msg = JSON.stringify({ H, E });
  assert.ok(H.press2 > E.press2 * 2, "2e presseur sur déclencheur : " + msg);
  assert.ok(H.marked > E.marked + 0.1, "marquage tenu : " + msg);
  assert.ok(H.spacing > E.spacing + 0.5, "bloc structuré (pas d'agglutinement autour du ballon) : " + msg);
  assert.ok(H.moves > E.moves, "répertoire de gestes : " + msg);
  assert.ok(H.xg > E.xg + 0.02, "sélection des tirs (xG moyen) : " + msg);
});

test("déterminisme du cerveau : même graine ⇒ mêmes décisions et mêmes événements (niveaux mixtes, stratégies)", () => {
  const run = () => play(newMatch(77, 30, ["hard", "easy"], { teams: [{ strategy: "counter", formation: "1-1-2" }, { strategy: "possession", formation: "2-1-1" }] }));
  const a = run(), b = run();
  assert.equal(JSON.stringify(a.events), JSON.stringify(b.events));
  assert.deepEqual(a.score, b.score);
});

// Passe en retrait au gardien (chasseur 0 = le gardien) : dans sa surface il la prend seul ; hors de la surface, un
// joueur de champ y va aussi (avant : personne de l'équipe ne courait vers le ballon tant que la passe était « en cours »).
test("passe en retrait au gardien : hors de la surface, un joueur de champ va au ballon ; dans la surface, le gardien seul", () => {
  const { sim, brain } = newMatch(3, 60, "hard"); sim.phase = "play";
  const gx = sim.ownGoalX(0);
  const loose = (x, z) => { Object.assign(sim.ball, { owner: -1, x, z, y: 0.11, vx: -Math.sign(x - gx) * 5, vy: 0, vz: 0 }); brain.passTo[0] = { slot: 0, until: sim.time + 2 }; brain.cache(); planTeam(brain, 0); return brain.plans[0]; };
  let pl = loose(gx + Math.sign(-gx) * (FIELD.BOX_D + 5), 3); // 5 m devant la surface
  assert.equal(pl.phase, "loose");
  assert.ok(pl.chaser > 0 && pl.role[pl.chaser] === ROLE.CHASE, "un joueur de champ chasse la passe en retrait hors de la surface");
  pl = loose(gx + Math.sign(-gx) * 2, 1); // dans la surface
  assert.equal(pl.chaser, 0, "dans la surface : le gardien la prend");
  assert.ok(!pl.role.includes(ROLE.CHASE));
});
