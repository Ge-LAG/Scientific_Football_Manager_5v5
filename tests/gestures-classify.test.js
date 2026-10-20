// W-056 A5 — classification des gestes techniques : la direction du stick est comparée au cap qu'avait le joueur
// quand il a orienté le stick (0 à 300 ms avant l'appui), pas au cap déjà tourné par le déplacement (B1 sim / B0 contrôles).
// Petit pont « sûr » : seulement avec sprint maintenu ou face à un défenseur à l'arrêt ; sinon passement de jambes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ArenaSim, classifyGesture, GESTURE, FIELD } from "../shared/action/sim.js";

const IDS = ["djilani", "lucien", "thibault", "joffrey", "loic", "patrice", "roland", "theo", "aurelien", "mederic"];
const ME = 4, DEF = 6;
const STICKS = {
  back: { s: { mx: -1, mz: 0 }, want: "roulette" },
  left: { s: { mx: 0, mz: 1 }, want: "cut" },
  right: { s: { mx: 0, mz: -1 }, want: "cut" },
  forward: { s: { mx: 1, mz: 0 }, want: "stepover" },
  forwardFlat: { s: { mx: 1, mz: 0 }, def: 0, want: "nutmeg" },          // défenseur à l'arrêt devant
  forwardMoving: { s: { mx: 1, mz: 0 }, def: -2.5, want: "stepover" },  // défenseur qui avance : pas de petit pont forcé
  forwardMovingSprint: { s: { mx: 1, mz: 0 }, def: -2.5, sprint: true, want: "nutmeg" },
  none: { s: { mx: 0, mz: 0 }, want: "feint" },
};

// joueur humain lancé à `speed` m/s vers +x ; stick orienté `leadMs` avant le front du bouton de geste
function gesture(speed, key, leadMs, seed = 1) {
  const c = STICKS[key];
  const sim = new ArenaSim({ slots: IDS.map((id, k) => ({ charId: id, human: k === ME })), seed, halfSeconds: 60 });
  sim.phase = "play";
  for (const p of sim.players) { p.x = p.team === 0 ? -17 : 17; p.z = (p.slot % 5) * 2.2 - 5; p.vx = p.vz = 0; }
  const me = sim.players[ME]; me.x = -6; me.z = 0; me.facing = 0; me.vx = speed; me.refStick = null; sim.ball.owner = ME;
  const steps = Math.round(leadMs / (1000 / 30));
  for (let i = 0; i < steps; i++) { sim.setInput(ME, { ...c.s }); sim.step(); }
  const d = sim.players[DEF];
  if (c.def !== undefined) { d.x = me.x + 1.7 + me.vx / 30; d.z = me.z; d.vx = c.def; d.vz = 0; } // devant, au moment du geste
  const n0 = sim.events.length;
  sim.setInput(ME, { ...c.s, skill: true, sprint: !!c.sprint }); sim.step();
  const sk = sim.events.slice(n0).filter(e => e.type === "SKILL");
  assert.equal(sk.length, 1, `un seul SKILL (${speed} m/s, ${key}, ${leadMs} ms)`);
  return sk[0].move;
}

test("matrice des gestes : vitesse × direction du stick × délai d'appui (0–300 ms)", () => {
  const bad = [];
  for (const speed of [0, 2, 4, 6]) for (const key of Object.keys(STICKS)) for (const lead of [0, 33, 100, 200, 300]) {
    const got = gesture(speed, key, lead);
    if (got !== STICKS[key].want) bad.push(`${speed} m/s ${key} ${lead} ms → ${got} (attendu ${STICKS[key].want})`);
  }
  assert.deepEqual(bad, []);
});

test("classifyGesture : table pure (référence pour les contrôles et le cerveau des bots)", () => {
  const H = 0; // cap vers +x
  const c = (stick, extra = {}) => classifyGesture({ own: true, stick, heading: H, wall: null, ahead: null, sprint: false, ...extra });
  assert.equal(c({ x: 0, z: 0 }), "feint");
  assert.equal(c({ x: 0.15, z: 0.1 }), "feint", "zone morte");
  assert.equal(c({ x: -1, z: 0 }), "roulette");
  assert.equal(c({ x: -0.6, z: 0.75 }), "roulette", "arrière-diagonale > 2,2 rad");
  assert.equal(c({ x: 0, z: 1 }), "cut"); assert.equal(c({ x: 0.5, z: -0.8 }), "cut");
  assert.equal(c({ x: 1, z: 0 }), "stepover");
  assert.equal(c({ x: 1, z: 0 }, { ahead: { speed: 0.5 } }), "nutmeg", "défenseur à l'arrêt");
  assert.equal(c({ x: 1, z: 0 }, { ahead: { speed: 3 } }), "stepover", "défenseur en mouvement");
  assert.equal(c({ x: 1, z: 0 }, { ahead: { speed: 3 }, sprint: true }), "nutmeg", "sprint maintenu");
  assert.equal(GESTURE.FLAT_FOOTED, 1);
  // relatif au cap : cap vers +z, stick vers −x = côté → crochet
  assert.equal(classifyGesture({ own: true, stick: { x: -1, z: 0 }, heading: Math.PI / 2, wall: null, ahead: null }), "cut");
  // paroi proche
  const wall = { d: 1, nx: 0, nz: -1 }; // paroi en +z, normale vers l'intérieur
  assert.equal(c({ x: 0, z: 1 }, { wall }), "wallpass", "stick vers la paroi");
  assert.equal(c({ x: 0, z: -1 }, { wall }), "wallkick", "dos à la paroi, stick vers l'intérieur");
  assert.equal(c({ x: 0, z: -1 }, { wall: { ...wall, d: 2 } }), "cut", "trop loin pour l'appui mural");
  assert.equal(classifyGesture({ own: false, stick: { x: 1, z: 0 }, heading: H, wall }), "wallkick", "sans ballon contre la paroi");
  assert.equal(classifyGesture({ own: false, stick: { x: 1, z: 0 }, heading: H, wall: { ...wall, d: 3 } }), null, "sans ballon loin d'une paroi : rien");
});

test("un seul événement SKILL par geste, appui mural compris (B2) ; recharge propre de l'appui mural", () => {
  // appui mural avec ballon : dos à la paroi latérale, stick vers l'intérieur
  const sim = new ArenaSim({ slots: IDS.map((id, k) => ({ charId: id, human: k === ME })), seed: 2, halfSeconds: 60 });
  sim.phase = "play";
  for (const p of sim.players) { p.x = p.team === 0 ? -17 : 17; p.z = (p.slot % 5) * 2 - 4; }
  const me = sim.players[ME]; me.x = 0; me.z = FIELD.HZ - 0.8; me.facing = 0; me.vx = 3; sim.ball.owner = ME;
  const n0 = sim.events.length;
  sim.setInput(ME, { mx: 0, mz: -1, skill: true }); sim.step();
  const sk = sim.events.slice(n0).filter(e => e.type === "SKILL");
  assert.equal(sk.length, 1); assert.equal(sk[0].move, "wallkick");
  const q = sim.players[ME].char.attributs.Dribble / 99;
  assert.ok(Math.abs(me.skillCd - (sim.time + 1.2 - 0.4 * q)) < 1e-9, "recharge de l'appui mural");
  // sans ballon
  const s2 = new ArenaSim({ slots: IDS.map((id, k) => ({ charId: id, human: k === 3 })), seed: 2, halfSeconds: 60 }); s2.phase = "play";
  const p3 = s2.players[3]; p3.x = 0; p3.z = FIELD.HZ - 0.6; p3.vx = 4;
  const m0 = s2.events.length; s2.setInput(3, { mx: 1, mz: 0, skill: true }); s2.step();
  assert.equal(s2.events.slice(m0).filter(e => e.type === "SKILL").length, 1);
});

test("feinte de corps : réussie seulement si un défenseur est mis dans le vent", () => {
  const sim = new ArenaSim({ slots: IDS.map(id => ({ charId: id })), seed: 4, halfSeconds: 60 }); sim.phase = "play";
  for (const p of sim.players) { p.x = p.team === 0 ? -17 : 17; p.z = (p.slot % 5) * 2 - 4; }
  const me = sim.players[ME]; me.x = 0; me.z = 0; sim.ball.owner = ME;
  sim.skillMove(me, {});
  let ev = sim.events.at(-1); assert.equal(ev.move, "feint"); assert.equal(ev.ok, false, "personne autour"); assert.equal(ev.n, undefined, "pas de narration");
  let ok = 0;
  for (let i = 0; i < 30; i++) {
    const s = new ArenaSim({ slots: IDS.map(id => ({ charId: id })), seed: 50 + i, halfSeconds: 60 }); s.phase = "play";
    for (const p of s.players) { p.x = p.team === 0 ? -17 : 17; p.z = (p.slot % 5) * 2 - 4; }
    const a = s.players[ME], d = s.players[DEF]; a.x = 0; a.z = 0; d.x = 1.8; d.z = 0.4; s.ball.owner = ME;
    s.skillMove(a, {});
    ev = s.events.at(-1);
    assert.equal(ev.ok, d.feintedUntil > s.time, "ok ⇔ défenseur feinté");
    if (ev.ok) { ok++; assert.equal(ev.beat, DEF); }
  }
  assert.ok(ok > 5);
});
