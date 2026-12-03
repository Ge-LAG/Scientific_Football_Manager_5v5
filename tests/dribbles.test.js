import { test } from "node:test";
import assert from "node:assert/strict";
import { ArenaSim, classifyGesture } from "../shared/action/sim.js";
import { expectedSkill, skillCooldown, SKILL_MOVES } from "../src/three/skillAssist.js";
import { SKILLS, ACTION_TIMING } from "../src/three/render/avatarState.js";
import { choreoLocal, CHOREO_MOVES } from "../src/three/render/ballChoreo.js";

const IDS = ["djilani", "lucien", "thibault", "joffrey", "loic", "patrice", "roland", "theo", "aurelien", "mederic"];
const ME = 4, DEF = 6;

test("classifyGesture et expectedSkill concordent pour elastico, rainbow et tous les gestes", () => {
  const cases = [
    { stick: { x: 0, z: 1 }, sprint: true, ahead: null, want: "elastico" },
    { stick: { x: 0, z: -1 }, sprint: true, ahead: null, want: "elastico" },
    { stick: { x: 0, z: 1 }, sprint: false, ahead: null, want: "cut" },
    { stick: { x: 1, z: 0 }, sprint: true, ahead: null, want: "rainbow" },
    { stick: { x: 1, z: 0 }, sprint: false, ahead: null, want: "stepover" },
    { stick: { x: 1, z: 0 }, sprint: true, ahead: { speed: 2.5 }, want: "nutmeg" },
    { stick: { x: -1, z: 0 }, sprint: true, ahead: null, want: "roulette" },
    { stick: { x: 0, z: 0 }, sprint: true, ahead: null, want: "feint" },
  ];
  for (const c of cases) {
    const g = classifyGesture({ own: true, stick: c.stick, heading: 0, wall: null, ahead: c.ahead, sprint: c.sprint });
    const e = expectedSkill({ mx: c.stick.x, mz: c.stick.z, heading: 0, hasBall: true, wall: null, defenderAhead: !!c.ahead, sprint: c.sprint, defenderStill: !!c.ahead && c.ahead.speed < 1 });
    assert.equal(g, c.want, `classifyGesture ${JSON.stringify(c)}`);
    assert.equal(e, c.want, `expectedSkill ${JSON.stringify(c)}`);
  }
});

test("elastico : déclenche le geste, élan latéral explosif et recharge synchronisée", () => {
  const sim = new ArenaSim({ slots: IDS.map((id, k) => ({ charId: id, human: k === ME })), seed: 11, halfSeconds: 60 });
  sim.phase = "play";
  for (const p of sim.players) { p.x = p.team === 0 ? -17 : 17; p.z = (p.slot % 5) * 2 - 4; p.vx = p.vz = 0; }
  const me = sim.players[ME]; me.x = 0; me.z = 0; me.facing = 0; sim.ball.owner = ME;
  const n0 = sim.events.length;
  sim.setInput(ME, { mx: 0, mz: 1, sprint: true, skill: true });
  sim.step();
  const sk = sim.events.slice(n0).filter(e => e.type === "SKILL");
  assert.equal(sk.length, 1);
  assert.equal(sk[0].move, "elastico");
  assert.equal(me.action, "elastico");
  assert.ok(me.dashUntil > sim.time);
  const q = me.char.attributs.Dribble;
  assert.ok(Math.abs(me.skillCd - (sim.time + skillCooldown("elastico", q))) < 1e-6);
});

test("rainbow (arc-en-ciel) : lob vertical au-dessus de la tête et accélération", () => {
  const sim = new ArenaSim({ slots: IDS.map((id, k) => ({ charId: id, human: k === ME })), seed: 12, halfSeconds: 60 });
  sim.phase = "play";
  for (const p of sim.players) { p.x = p.team === 0 ? -17 : 17; p.z = (p.slot % 5) * 2 - 4; p.vx = p.vz = 0; }
  const me = sim.players[ME]; me.x = 0; me.z = 0; me.facing = 0; sim.ball.owner = ME;
  const n0 = sim.events.length;
  sim.setInput(ME, { mx: 1, mz: 0, sprint: true, skill: true });
  sim.step();
  const sk = sim.events.slice(n0).filter(e => e.type === "SKILL");
  assert.equal(sk.length, 1);
  assert.equal(sk[0].move, "rainbow");
  assert.equal(me.action, "rainbow");
  assert.equal(sim.ball.owner, -1, "le ballon est lobé en l'air");
  assert.ok(sim.ball.vy > 4.5, "impulsion verticale suffisante pour passer par-dessus la tête");
  assert.ok(me.boostUntil > sim.time);
});

test("fakeshot (feinte de frappe) : annule une frappe en cours de charge sans tirer ni passer", () => {
  const sim = new ArenaSim({ slots: IDS.map((id, k) => ({ charId: id, human: k === ME })), seed: 13, halfSeconds: 60 });
  sim.phase = "play";
  for (const p of sim.players) { p.x = p.team === 0 ? -17 : 17; p.z = (p.slot % 5) * 2 - 4; p.vx = p.vz = 0; }
  const me = sim.players[ME]; me.x = 0; me.z = 0; me.facing = 0; sim.ball.owner = ME;
  const def = sim.players[DEF]; def.x = 2.0; def.z = 0.2;

  // Charger le tir 4 ticks
  for (let i = 0; i < 4; i++) { sim.setInput(ME, { shoot: true, mx: 1, mz: 0 }); sim.step(); }
  assert.equal(me.charging, true);
  assert.ok(me.charge > 0);

  // Appuyer sur passe pendant la charge → feinte de frappe
  const n0 = sim.events.length;
  sim.setInput(ME, { shoot: true, pass: true, mx: 0, mz: 1 });
  sim.step();
  const evs = sim.events.slice(n0);
  const sk = evs.filter(e => e.type === "SKILL");
  assert.equal(sk.length, 1);
  assert.equal(sk[0].move, "fakeshot");
  assert.equal(me.charging, false, "la charge de tir est annulée");
  assert.equal(me.charge, 0);
  assert.equal(sim.ball.owner, ME, "le porteur conserve le ballon après sa feinte de tir");
  assert.equal(evs.filter(e => e.type === "SHOT" || e.type === "PASS").length, 0);
});

test("avatarState, skillAssist et ballChoreo couvrent elastico, rainbow et fakeshot", () => {
  for (const mv of ["elastico", "rainbow", "fakeshot"]) {
    assert.ok(SKILL_MOVES.includes(mv), `SKILL_MOVES inclut ${mv}`);
    assert.ok(SKILLS.has(mv), `avatarState.SKILLS inclut ${mv}`);
    assert.ok(ACTION_TIMING[mv], `ACTION_TIMING inclut ${mv}`);
    assert.ok(CHOREO_MOVES.includes(mv), `CHOREO_MOVES inclut ${mv}`);
    for (const u of [0, 0.25, 0.5, 0.75, 1]) {
      const c = choreoLocal(mv, u, 1);
      assert.ok(c && Number.isFinite(c.x) && Number.isFinite(c.y) && Number.isFinite(c.z) && Number.isFinite(c.w));
    }
  }
});
