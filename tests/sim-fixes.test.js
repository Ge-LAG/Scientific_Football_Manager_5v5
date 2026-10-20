// W-056 A6 — correctifs de la simulation de l'Arène (map arena-sim.md §6, B3–B16) : un test de comportement par bogue.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ArenaSim, statOf, FIELD, DT } from "../shared/action/sim.js";
import { ArenaBrain } from "../shared/action/bot.js";
import { getPlayer } from "../shared/data/content.js";

const IDS = ["djilani", "lucien", "thibault", "joffrey", "loic", "patrice", "roland", "theo", "aurelien", "mederic"];
const mk = (o = {}) => new ArenaSim({ slots: IDS.map((c, k) => ({ charId: o.chars?.[k] || c, human: !!o.human?.(k), loadout: o.loadouts?.[k] })), seed: o.seed ?? 5, halfSeconds: o.half ?? 60, ...(o.extra || {}) });
// range tous les joueurs (sauf ceux donnés) loin de l'action
const park = (sim, keep = []) => { for (const p of sim.players) if (!keep.includes(p.slot)) { p.x = p.team === 0 ? -16 : -12; p.z = (p.slot % 5) * 2 - 10; p.vx = p.vz = 0; } };
const puOf = (charId, effect) => getPlayer(charId).powerUps.find(u => u.arena.effect === effect).id;
const types = sim => sim.events.map(e => e.type);

test("B3 : le gardien sort dans les pieds d'un dribbleur et gagne souvent le ballon (sans être étourdi)", () => {
  let won = 0, smothers = 0;
  for (let i = 0; i < 40; i++) {
    const sim = mk({ seed: 50 + i, human: k => k !== 5 }); // seul le gardien adverse est piloté par le cerveau
    const brain = new ArenaBrain(sim, "normal"); sim.phase = "play";
    park(sim, [4, 5]);
    const c = sim.players[4], k = sim.players[5]; c.x = 10; c.z = 0.5; c.facing = 0; sim.ball.owner = 4; k.x = 18.3; k.z = 0;
    for (let s = 0; s < 90; s++) { // 3 s
      sim.setInput(4, { mx: 0.6, mz: 0 }); brain.update(); sim.step();
      const ev = sim.events.at(-1);
      if (ev?.type === "TACKLE" && ev.smother) { smothers++; assert.equal(ev.slot, 5); assert.ok(k.stunUntil <= sim.time, "gardien debout après la prise"); assert.equal(sim.ball.owner, 5); }
      if (sim.ball.owner === 5) { won++; break; }
      if (sim.phase !== "play") break;
    }
  }
  assert.ok(won >= 16, `gardien gagnant ${won}/40 (avant : ~2/40)`);
  assert.ok(smothers >= 10, `sorties réussies ${smothers}`);
});

test("B4 : porter le ballon au-delà de la ligne marque ; jamais au-delà du fond du filet ; but franchi = but", () => {
  // (a) l'attaquant entre dans le but avec le ballon
  const sim = mk({ human: k => k === 4 }); sim.phase = "play"; park(sim, [4]);
  const a = sim.players[4]; a.x = 19.2; a.z = 0; a.facing = 0; sim.ball.owner = 4;
  let maxX = 0;
  for (let s = 0; s < 30 && sim.score[0] === 0; s++) { sim.setInput(4, { mx: 1, mz: 0 }); sim.step(); maxX = Math.max(maxX, sim.ball.x); }
  assert.equal(sim.score[0], 1, "but en portant le ballon");
  const g = sim.events.find(e => e.type === "GOAL"); assert.equal(g.slot, 4); assert.equal(g.own, false);
  assert.ok(maxX <= FIELD.HX + FIELD.GOAL_D - 0.1 + 1e-9, `ballon jamais au-delà du fond du filet (${maxX})`);
  // (b) ballon conduit le long de la paroi du fond : il reste dans l'arène
  const s2 = mk({ human: k => k === 4 }); s2.phase = "play"; park(s2, [4]);
  const b = s2.players[4]; b.x = 18; b.z = 6; b.facing = 0; s2.ball.owner = 4;
  for (let s = 0; s < 30; s++) { s2.setInput(4, { mx: 1, mz: 0 }); s2.step(); assert.ok(s2.ball.x <= FIELD.HX - 0.1 + 1e-9, "pas dans la vitre"); }
  // (c) un gardien placé dans sa cage ne peut pas capter un ballon qui a déjà franchi la ligne pendant ce pas :
  // tir rapide en diagonale, hors de portée au moment du franchissement, à portée seulement en fin de pas
  const s3 = mk(); s3.phase = "play"; park(s3, [5]);
  const k = s3.players[5]; k.x = 20.75; k.z = 0;
  Object.assign(s3.ball, { owner: -1, last: 4, x: 19.873, y: 0.5, z: 1.327, vx: 12.73, vy: 0, vz: -12.73 }); // 18 m/s : contrôlable
  s3.step();
  assert.equal(s3.score[0], 1, "but : le ballon avait franchi la ligne avant d'être à portée du gardien");
  // (d) le même gardien devant sa ligne capte le ballon : pas de but, ballon dans le terrain
  const s4 = mk(); s4.phase = "play"; park(s4, [5]);
  const k4 = s4.players[5]; k4.x = 19.4; k4.z = 0;
  Object.assign(s4.ball, { owner: -1, last: 4, x: 17, y: 0.5, z: 0, vx: 15, vy: 0, vz: 0 });
  for (let s = 0; s < 20; s++) s4.step();
  assert.equal(s4.score[0], 0); assert.equal(s4.ball.owner, 5); assert.ok(s4.ball.x < FIELD.HX);
});

test("B5 : après un but, la passe en retrait vers le gardien encaisseur est contrôlée (pas de tir périmé)", () => {
  let ctrl = 0;
  for (let i = 0; i < 20; i++) {
    const sim = mk({ seed: 200 + i }); sim.phase = "play";
    // tir adverse qui a « battu » le gardien 5, puis but
    sim.pendingShot = { team: 0, from: 4, t: sim.time, onTarget: true, kind: "open", tried: { 5: false } };
    sim.ball.last = 4; sim.goal(0);
    assert.equal(sim.pendingShot, null, "tir en attente effacé au but");
    while (sim.phase !== "play") sim.step();
    park(sim, [5, 6]);
    const k = sim.players[5], d = sim.players[6]; k.x = 17; k.z = 0; d.x = 8; d.z = 0;
    Object.assign(sim.ball, { owner: -1, last: 6, x: 9, y: 0.11, z: 0, vx: 20, vy: 0, vz: 0 });
    for (let s = 0; s < 20 && sim.ball.owner < 0 && sim.phase === "play"; s++) sim.step();
    if (sim.ball.owner === 5) ctrl++;
  }
  assert.equal(ctrl, 20, `contrôles ${ctrl}/20`);
});

test("B6 : passes déviées — ni interception ni passe réussie pour le coéquipier ; premier contrôle raté puis repris = passe réussie", () => {
  const setup = () => { const s = mk(); s.phase = "play"; park(s, []); return s; };
  // passe de 2 (équipe 0) déviée par 6 (équipe 1, trop rapide), puis reprise par le coéquipier 3
  let s = setup(); const p2 = s.players[2], p3 = s.players[3], o6 = s.players[6];
  p2.x = 0; p2.z = 0; o6.x = 5; o6.z = 0; p3.x = 3; p3.z = 2;
  s.pendingPass = { from: 2, t: s.time, x: 0, z: 0 }; s.ball.last = 2;
  Object.assign(s.ball, { owner: -1, x: 4.6, y: 0.11, z: 0, vx: 26, vy: 0, vz: 0 });
  s.touchBall(4.4, 0);
  assert.equal(s.ball.owner, -1, "déviation"); assert.equal(s.pendingPass?.deflected, true);
  Object.assign(s.ball, { x: 3, z: 1.7, vx: 0, vz: 1, y: 0.11 });
  s.touchBall();
  assert.equal(s.ball.owner, 3);
  assert.ok(!s.events.some(e => e.type === "INTERCEPT"), "pas d'interception pour un coéquipier");
  assert.equal(s.stats[2].passesOk, 0, "passe déviée non créditée");
  // premier contrôle trop lourd (coéquipier) puis contrôle : passe réussie
  s = setup(); const a = s.players[2], m = s.players[3];
  a.x = 0; a.z = 0; m.x = 8; m.z = 0;
  s.pendingPass = { from: 2, t: s.time, x: 0, z: 0 }; s.ball.last = 2;
  Object.assign(s.ball, { owner: -1, x: 7.6, y: 0.11, z: 0, vx: 28, vy: 0, vz: 0 });
  s.touchBall(7.4, 0);
  assert.equal(s.ball.owner, -1); assert.ok(s.pendingPass && !s.pendingPass.deflected, "passe toujours vivante");
  Object.assign(s.ball, { x: 8.3, z: 0, vx: -1, vz: 0 });
  s.touchBall();
  assert.equal(s.ball.owner, 3); assert.equal(s.stats[2].passesOk, 1, "passe réussie après un contrôle lourd");
  assert.equal(s.lastPass?.from, 2); assert.equal(s.lastPass?.to, 3);
  // contrôle adverse : interception
  s = setup(); s.players[2].x = 0; s.players[6].x = 5; s.players[6].z = 0;
  s.pendingPass = { from: 2, t: s.time, x: 0, z: 0 }; s.ball.last = 2;
  Object.assign(s.ball, { owner: -1, x: 4.8, y: 0.11, z: 0, vx: 4, vy: 0, vz: 0 });
  s.touchBall();
  assert.equal(s.ball.owner, 6); assert.ok(s.events.some(e => e.type === "INTERCEPT" && e.slot === 6));
});

test("B7 : le porteur protégé (« patch ») garde le ballon face à l'onde de choc, au gel et au pare-feu", () => {
  const immune = puOf("david", "tackleImmune");
  const cases = [["roland", "shockwave", 6], ["theo", "freezeNearest", 7], ["lucien", "firewall", 1]];
  for (const [who, effect, slot] of cases) {
    const chars = [...IDS]; chars[4] = "david"; chars[slot] = who;
    const loadouts = { 4: [immune], [slot]: [puOf(who, effect)] };
    const sim = new ArenaSim({ slots: chars.map((c, k) => ({ charId: c, loadout: loadouts[k] })), seed: 3, halfSeconds: 60 });
    sim.phase = "play"; park(sim, [4, slot]);
    const c = sim.players[4], o = sim.players[slot]; c.x = 0; c.z = 0; o.x = 1.5; o.z = 0; sim.ball.owner = 4;
    assert.ok(sim.activatePowerUp(c, 0), "patch activé");
    assert.ok(sim.activatePowerUp(o, 0), effect);
    for (let s = 0; s < 5; s++) { sim.setInput(4, {}); sim.setInput(slot, {}); sim.step(); }
    assert.equal(sim.ball.owner, 4, `${effect} : ballon conservé`);
    assert.ok(c.stunUntil <= sim.time, `${effect} : pas d'étourdissement`);
  }
});

test("B8 : un bot qui donne le coup d'envoi garde le ballon jusqu'à la fin du compte à rebours", () => {
  let kickoffs = 0;
  for (let i = 0; i < 30; i++) {
    const sim = mk({ seed: 400 + i }); const brain = new ArenaBrain(sim, i % 2 ? "hard" : "normal");
    const taker = sim.ball.owner; assert.ok(taker >= 0);
    while (sim.phase === "kickoff") { brain.update(); sim.step(); if (sim.phase === "kickoff") assert.equal(sim.ball.owner, taker, "ballon gardé pendant le compte à rebours"); }
    assert.ok(sim.time >= 2 - 1e-9, "le jeu démarre à la fin du compte à rebours");
    kickoffs++;
  }
  assert.equal(kickoffs, 30);
});

test("B9 : le malus de Sang-froid de Catalyse Sociale ne touche que les adversaires dans son rayon (9 m)", () => {
  const chars = [...IDS]; chars[2] = "aurelien"; chars[8] = "thibault";
  const sim = new ArenaSim({ slots: chars.map(c => ({ charId: c })), seed: 3, halfSeconds: 60 }); sim.phase = "play";
  const au = sim.players[2], near = sim.players[6], far = sim.players[7];
  au.x = -14; au.z = 0; near.x = -8; near.z = 0; far.x = 18; far.z = 11; // proche : 6 m ; lointain : ≈ 34 m
  const sfNear = statOf(near, "Sang-froid", sim), sfFar = statOf(far, "Sang-froid", sim);
  assert.ok(sim.activatePowerUp(au, 0));
  assert.ok(Math.hypot(far.x - au.x, far.z - au.z) > 30);
  assert.equal(statOf(far, "Sang-froid", sim), sfFar, "adversaire lointain inchangé");
  assert.equal(statOf(near, "Sang-froid", sim), Math.max(1, sfNear - 8), "adversaire proche : −8");
  assert.deepEqual(sim.events.at(-1).debuff, [6]);
  // la zone suit le lanceur
  au.x = 16; au.z = 9;
  assert.equal(statOf(far, "Sang-froid", sim), Math.max(1, sfFar - 8));
});

test("B10 : le drapeau « gardien tient le ballon » disparaît dès la relance", () => {
  const sim = mk(); sim.phase = "play"; park(sim, [0, 2]);
  const k = sim.players[0], m = sim.players[2]; k.x = -18; k.z = 0; m.x = -10; m.z = 0;
  Object.assign(sim.ball, { owner: -1, x: -17.5, y: 0.5, z: 0, vx: -3, vy: 0, vz: 0 });
  sim.step(); assert.equal(sim.ball.owner, 0);
  assert.ok(sim.snapshot().p[0][6] & 32, "tient le ballon");
  sim.setInput(0, { pass: true, aim: 0 }); sim.step();
  assert.equal(sim.ball.owner, -1);
  assert.equal(sim.snapshot().p[0][6] & 32, 0, "drapeau effacé à la relance");
});

test("B11 : pas de protection fantôme — un tacle juste après la reprise d'un coup franc peut réussir", () => {
  let won = 0;
  for (let i = 0; i < 30; i++) {
    const sim = mk({ seed: 600 + i }); sim.phase = "play"; park(sim, [4, 6]);
    assert.ok(!("protectedUntil" in sim.players[4]), "champ mort supprimé");
    const v = sim.players[4], f = sim.players[6]; v.x = 0; v.z = 3; f.x = 0.8; f.z = 3; sim.ball.owner = 4;
    sim.foul(f, v, "tackle");
    while (sim.phase === "setpiece") { sim.setInput(4, {}); sim.step(); } // passe automatique à l'expiration
    // le porteur suivant est attaqué dès la reprise
    Object.assign(sim.ball, { owner: 4, x: v.x + 0.5, z: v.z }); f.x = v.x + 1; f.z = v.z; f.tackleCd = 0; f.stunUntil = 0;
    sim.tackle(f, {});
    if (sim.ball.owner === 6) won++;
  }
  assert.ok(won > 5, `tacles réussis ${won}/30`);
});

test("B12 : la récupération d'endurance utilise l'Endurance effective (bonus de power-up compris)", () => {
  const rec = withPu => {
    const sim = new ArenaSim({ slots: IDS.map((c, k) => ({ charId: c, loadout: k === 4 ? [puOf("loic", "noStaminaDrain")] : undefined })), seed: 3, halfSeconds: 60 });
    sim.phase = "play"; const p = sim.players[4]; p.stamina = 50;
    if (withPu) assert.ok(sim.activatePowerUp(p, 0));
    for (let s = 0; s < 30; s++) { sim.setInput(4, {}); sim.step(); }
    return p.stamina - 50;
  };
  const a = rec(false), b = rec(true);
  assert.ok(b > a + 0.2, `récupération ${a.toFixed(2)} → ${b.toFixed(2)} avec +10 Endurance`);
});

test("B13 : l'aléa cosmétique (narration, rebonds) n'influence pas le jeu", () => {
  const run = fxSeed => {
    const sim = new ArenaSim({ slots: IDS.map(c => ({ charId: c })), seed: 77, fxSeed, halfSeconds: 30 });
    const brain = new ArenaBrain(sim, "hard");
    while (true) { brain.update(); if (!sim.step()) break; }
    return sim;
  };
  const a = run(1), b = run(999);
  const strip = s => JSON.stringify(s.events.filter(e => e.type !== "BOUNCE").map(({ n, id, ...e }) => e));
  assert.equal(strip(a), strip(b), "mêmes événements de jeu");
  assert.deepEqual(a.score, b.score); assert.equal(a.tick, b.tick);
  assert.deepEqual(a.players.map(p => [p.x, p.z, p.stamina]), b.players.map(p => [p.x, p.z, p.stamina]));
  assert.notEqual(JSON.stringify(a.events.map(e => e.n || null)), JSON.stringify(b.events.map(e => e.n || null)), "narration différente");
});

test("B14 : SAVE seulement pour un tir cadré, BLOCK pour un contre de joueur de champ, tacle debout = une touche", () => {
  // (a) tir non cadré capté par le gardien : pas d'arrêt, tir manqué
  let s = mk(); s.phase = "play"; park(s, [5]);
  s.players[5].x = 18.6; s.players[5].z = -2.4;
  s.pendingShot = { team: 0, from: 4, t: s.time, onTarget: false, kind: "open", tried: {} }; s.ball.last = 4;
  Object.assign(s.ball, { owner: -1, x: 18.2, y: 0.5, z: -2.9, vx: 4, vy: 0, vz: 0 });
  s.touchBall();
  assert.equal(s.ball.owner, 5);
  assert.ok(!types(s).includes("SAVE"), "pas d'arrêt sur un tir non cadré"); assert.equal(s.stats[5].saves, 0);
  assert.ok(types(s).includes("MISS"));
  // (b) déviation d'un tir par un défenseur : BLOCK
  s = mk(); s.phase = "play"; park(s, [6]);
  const d = s.players[6]; d.x = 10; d.z = 0;
  s.pendingShot = { team: 0, from: 4, t: s.time, onTarget: true, kind: "open", tried: {} }; s.ball.last = 4;
  Object.assign(s.ball, { owner: -1, x: 9.6, y: 0.4, z: 0, vx: 28, vy: 0, vz: 0 });
  s.touchBall(9.2, 0);
  const blk = s.events.find(e => e.type === "BLOCK"); assert.ok(blk, "contre"); assert.equal(blk.slot, 6); assert.equal(blk.shooter, 4);
  assert.equal(s.pendingShot, null); assert.equal(s.cstat(d).blocks, 1);
  // (c) tacle debout réussi : une seule touche pour le tacleur
  let done = false;
  for (let i = 0; i < 40 && !done; i++) {
    const t = mk({ seed: 700 + i }); t.phase = "play"; park(t, [4, 6]);
    const c = t.players[4], f = t.players[6]; c.x = 0; c.z = 0; f.x = 1; f.z = 0; t.ball.owner = 4;
    const before = t.stats[6].touches; t.tackle(f, {});
    if (t.ball.owner === 6) { assert.equal(t.stats[6].touches - before, 1, "une touche"); done = true; }
  }
  assert.ok(done);
});

test("B15 : prolongation de fin de période — un tir en l'air à la dernière seconde est résolu avant la pause", () => {
  // tir à 59,95 s qui rentre : le but compte avant la mi-temps
  const s = mk({ human: k => k === 4 }); s.phase = "play"; park(s, [4]);
  s.players[5].x = 10; s.players[5].z = 11;               // gardien hors de sa cage
  const a = s.players[4]; a.x = 8; a.z = 0; a.facing = 0; s.ball.owner = 4;
  s.playClock = 60 - 0.05;
  s.shoot(a, 0, 0.2);
  while (s.phase === "play") s.step();
  const order = types(s).filter(x => x === "GOAL" || x === "HALFTIME");
  assert.deepEqual(order, ["GOAL"], "but compté pendant la prolongation");
  while (s.phase === "goal") s.step();
  assert.equal(s.phase, "halftime", "la mi-temps suit le but (sans coup d'envoi)");
  assert.equal(s.score[0], 1);
  // coup franc tiré à la limite : sa frappe est résolue (but, arrêt, contre ou tir manqué) avant la fin du match
  const f = mk({ seed: 9, half: 30 }); f.half = 2; f.phase = "play";
  const v = f.players[4], o = f.players[6]; v.x = 8; v.z = 0; o.x = 8.6; o.z = 0; f.ball.owner = 4;
  f.playClock = 60 - 0.02; f.foul(o, v, "tackle");
  const brain = new ArenaBrain(f, "normal");
  while (true) { brain.update(); if (!f.step()) break; }
  const tl = types(f); const iShot = tl.indexOf("SHOT"), iEnd = tl.indexOf("END");
  assert.ok(iShot >= 0, "le coup franc est frappé");
  const after = tl.slice(iShot + 1, iEnd);
  assert.ok(["GOAL", "SAVE", "BLOCK", "MISS"].some(x => after.includes(x)), `issue du coup franc avant la fin : ${after.join(",")}`);
});

test("B16 : effet symétrique (±) et pas d'effet tunnel sur les montants", () => {
  const curve = c => {
    const s = mk(); s.phase = "play"; park(s, []); for (const p of s.players) { p.x = -18; p.z = p.slot - 5; }
    Object.assign(s.ball, { owner: -1, x: -5, y: 1, z: 0, vx: 18, vy: 2, vz: 0, curl: c });
    const zs = []; for (let i = 0; i < 25; i++) { s.step(); zs.push(s.ball.z); }
    return zs;
  };
  const p = curve(6), m = curve(-6);
  assert.ok(Math.abs(p.at(-1)) > 0.5, "le ballon s'enroule");
  p.forEach((z, i) => assert.ok(Math.abs(z + m[i]) < 1e-9, `trajectoires miroir (pas ${i})`));
  // ballon latéral très rapide le long de la ligne de but : il rebondit sur le montant
  const s = mk(); s.phase = "play"; park(s, []);
  Object.assign(s.ball, { owner: -1, x: FIELD.HX - 0.05, y: 0.5, z: 1.8, vx: 0, vy: 0, vz: 30, last: 4 });
  s.step();
  assert.ok(types(s).includes("POST"), "montant touché");
  assert.ok(s.ball.vz < 0, "rebond (pas de traversée)");
  assert.ok(Math.abs(DT - 1 / 30) < 1e-12);
});

test("tirs : xG calculé à la frappe (position, pression, défenseurs), cadrage prédit avec l'effet, options réservées aux bots", async () => {
  const { shotXg, blockersBetween } = await import("../shared/action/xg.js");
  // modèle pur
  const near = shotXg({ dist: 6, angle: 0, pressure: 1, blockers: 0, kind: "open" }, 0.8);
  const far = shotXg({ dist: 15, angle: 0.5, pressure: 1, blockers: 0, kind: "open" }, 0.8);
  assert.ok(near > 0.4 && near < 0.6 && far < near / 2, `${near} / ${far}`);
  assert.ok(shotXg({ dist: 6, angle: 0, pressure: 0.7, blockers: 2, kind: "open" }, 0.8) < near * 0.4, "pression et défenseurs");
  assert.equal(shotXg({ dist: 5.2, angle: 0, kind: "penalty" }, 0.5), 0.7);
  assert.equal(blockersBetween({ x: 10, z: 0 }, 20, [{ x: 15, z: 0 }, { x: 15, z: 8 }, { x: 5, z: 0 }]), 1);
  // événement SHOT enrichi et xG cumulé par scientifique
  const s = mk({ human: k => k === 4 }); s.phase = "play"; park(s, [4, 5]);
  const a = s.players[4]; a.x = 12; a.z = 0; a.facing = 0; s.ball.owner = 4;
  s.shoot(a, 0, 0.5);
  const ev = s.events.at(-1);
  assert.equal(ev.type, "SHOT"); assert.equal(ev.kind, "open"); assert.equal(ev.dist, 8); assert.equal(ev.blockers, 0);
  assert.ok(ev.xg > 0.2 && ev.xg <= 0.85); assert.ok(Math.abs(s.cstat(a).xg - ev.xg) < 0.005);
  assert.equal(s.pendingShot.kind, "open");
  // penalty : xG 0,7 et nature « penalty »
  const p = mk(); p.phase = "play"; park(p, [4, 5, 6]);
  const v = p.players[4], f = p.players[6]; v.x = 16; v.z = 0.5; f.x = 16.6; f.z = 0.5; p.ball.owner = 4;
  p.foul(f, v, "tackle"); while (p.phase === "setpiece") p.step();
  const pe = p.events.find(e => e.type === "SHOT"); assert.equal(pe.kind, "penalty"); assert.equal(pe.xg, 0.7);
  // cadrage prédit en intégrant l'effet : visé hors du cadre mais enroulé vers l'intérieur ⇒ cadré
  const c = mk(); c.phase = "play"; park(c, []);
  const dir = Math.atan2(3.6 - -5, 20 - 10);
  Object.assign(c.ball, { owner: -1, x: 10, y: 0.6, z: -5, vx: Math.cos(dir) * 22, vy: 1, vz: Math.sin(dir) * 22, curl: -9 });
  const curled = c.predictShot(0); c.ball.curl = 0; const straight = c.predictShot(0);
  assert.ok(straight.onTarget === false && Math.abs(straight.zAt - 3.6) < 0.4, "tout droit : à côté");
  assert.ok(curled.onTarget === true, `enroulé : cadré (z ${curled.zAt.toFixed(2)})`);
  // options de frappe et de passe réservées aux bots (les entrées réseau des humains ne les portent jamais)
  const chip = human => { const q = mk({ human: k => human && k === 4 }); q.phase = "play"; park(q, [4]); const b = q.players[4]; b.x = 8; b.z = 0; b.facing = 0; q.ball.owner = 4; q.shoot(b, 0, 0.5, { chip: true }); return q; };
  assert.ok(chip(false).ball.vy >= 4.5 && chip(false).events.at(-1).chip === true, "lob du bot");
  assert.ok(chip(true).ball.vy < 4.5 && !chip(true).events.at(-1).chip, "ignoré pour un humain");
  const through = human => { const q = mk({ human: k => human && k === 2 }); q.phase = "play"; park(q, [2, 3]); const b = q.players[2], m = q.players[3]; b.x = 0; b.z = 0; m.x = 0; m.z = 6; q.ball.owner = 2; q.pass(b, 0, false, { target: { x: 10, z: 3 } }); return q; };
  const tb = through(false); assert.ok(Math.abs(Math.atan2(tb.ball.vz, tb.ball.vx) - Math.atan2(3, 10)) < 0.15 && tb.pendingPass.through, "passe dans l'espace");
  const th = through(true); assert.equal(th.pendingPass.through, false, "humain : cible ignorée");
});
