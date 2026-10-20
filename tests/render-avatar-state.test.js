// W-057 A3 / A4 / A8 : début exact des gestes, frappe synchronisée au contact (B12), plongeon complet (B1),
// poke distinct du tacle (B2), ballon en main du gardien et relance, lissage de l'orientation, chorégraphie du ballon.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createActionTracker, resolveAction, actionPhase, smoothYaw, ACTION_TIMING, SKILLS } from "../src/three/render/avatarState.js";
import { choreoLocal, dribbleLocal, blendBall, CHOREO_MOVES } from "../src/three/render/ballChoreo.js";

// instantané minimal : 10 joueurs [x, z, vx, vz, regard, endurance, drapeaux, charge, action, cd1, côté, cd2, actifs]
function snap(t, { acts = {}, flags = {}, owner = -1 } = {}) {
  const p = Array.from({ length: 10 }, (_, i) => [i, 0, 0, 0, 0, 100, flags[i] || 0, 0, acts[i] || "", 0, 1, 0, 0]);
  return { t, b: [0, 0.11, 0, 0, 0, 0, owner], p };
}
// flux à 30 Hz envoyé 2 pas sur 3 (et à chaque pas qui porte un événement), comme arenaRoom
function stream(tracker, frames) {
  let prev = null;
  for (const f of frames) { const s = snap(f.t, f); tracker.observe(s, prev, !!f.ev); prev = s; }
}
const T = k => +(k / 30).toFixed(4);

test("B12 : le pied touche le ballon à l'instant où la simulation le libère (élan pris dans le tampon)", () => {
  const tr = createActionTracker();
  // le joueur 3 a le ballon puis frappe au pas 60 (t = 2 s, événement SHOT : instantané exact)
  const frames = [];
  for (let k = 50; k <= 75; k++) {
    if (k % 3 === 2 && k !== 60) continue;
    frames.push({ t: T(k), owner: k < 60 ? 3 : -1, acts: k >= 60 && k < 70 ? { 3: "kick" } : {}, ev: k === 60 });
  }
  stream(tr, frames);
  const tKick = T(60), { contact, lead } = ACTION_TIMING.kick;
  // 100 ms avant le départ du ballon, l'élan est déjà lancé (le rendu est en retard sur le tampon)
  const early = tr.activeAt(3, tKick - lead + 0.01);
  assert.equal(early?.action, "kick");
  assert.ok(early.tau < 0);
  const uEarly = actionPhase("kick", early.tau);
  assert.ok(uEarly < contact && uEarly >= 0);
  // à l'instant du départ du ballon : phase de contact de la pose
  const atRelease = tr.activeAt(3, tKick);
  assert.equal(actionPhase("kick", atRelease.tau), contact);
  // trop tôt : rien
  assert.equal(tr.activeAt(3, tKick - lead - 0.05), null);
  // l'action finie côté simulation : plus de geste
  assert.equal(tr.activeAt(3, T(72)), null);
  // la phase avance de façon monotone de l'élan au geste complet
  let last = -1;
  for (let rt = tKick - lead; rt < T(69); rt += 0.01) { const r = tr.activeAt(3, rt); const u = actionPhase(r.action, r.tau); assert.ok(u >= last - 1e-9); last = u; }
});

test("B1 : le plongeon reste un plongeon jusqu'à la réception et au relevé (pas d'étourdissement)", () => {
  const tr = createActionTracker();
  const frames = [];
  for (let k = 0; k <= 40; k++) {
    const t = T(k), dt = t - T(3);
    const diving = dt >= 0 && dt < 0.55, stun = dt >= 0 && dt < 0.9, act = dt >= 0 && dt < 0.9 ? "dive" : "";
    frames.push({ t, acts: { 0: act }, flags: { 0: (diving ? 4 : 0) | (stun ? 2 : 0) } });
  }
  stream(tr, frames);
  // après la fin de l'envol (drapeau 4 retombé, drapeau 2 « étourdi » encore là) : toujours le plongeon
  for (const rt of [T(3) + 0.3, T(3) + 0.6, T(3) + 0.85]) {
    const r = resolveAction({ run: tr.activeAt(0, rt), flags: 2, speed: 0 });
    assert.equal(r.action, "dive", `t = ${rt.toFixed(2)}`);
  }
  const land = resolveAction({ run: tr.activeAt(0, T(3) + 0.6), flags: 2 });
  assert.ok(land.u > 0.6 && land.u < 0.75, "phase de réception au sol");
  // sans action suivie mais drapeau 2 : étourdi (mis dans le vent, onde de choc)
  assert.equal(resolveAction({ run: null, flags: 2 }).action, "stunned");
});

test("B2 : tacle debout (poke) et récupération au pressing jouent le poke, le tacle glissé reste glissé", () => {
  const tr = createActionTracker();
  stream(tr, [{ t: 1 }, { t: 1.034, acts: { 4: "poke" }, ev: true }, { t: 1.1, acts: { 4: "poke" } }, { t: 1.4 },
    { t: 2, acts: { 6: "press" }, ev: true }, { t: 2.1 }, { t: 3, acts: { 7: "tackle" }, ev: true }, { t: 3.4, acts: { 7: "tackle" } }]);
  assert.equal(resolveAction({ run: tr.activeAt(4, 1.05) }).action, "poke");
  assert.equal(resolveAction({ run: tr.activeAt(6, 2.02) }).action, "poke");
  assert.equal(resolveAction({ run: tr.activeAt(7, 3.1) }).action, "tackle");
});

test("gardien : ballon en main (drapeau 32) puis relance à la main ; passes enchaînées détectées", () => {
  const tr = createActionTracker();
  stream(tr, [
    { t: 4.9, flags: { 0: 32 }, owner: 0 }, { t: 5.0, flags: { 0: 32 }, owner: 0 }, { t: 5.033, flags: { 0: 32 }, owner: 0 },
    { t: 5.1, acts: { 0: "pass" }, owner: -1 }, { t: 5.2, acts: { 0: "pass" } }, { t: 5.4 },
  ]);
  assert.equal(resolveAction({ run: tr.activeAt(0, 4.96), flags: 32, speed: 0 }).action, "hold");
  assert.equal(resolveAction({ run: tr.activeAt(0, 5.02), flags: 32, speed: 0 }).action, "throw", "élan de la relance pris avant le lâcher");
  const thr = resolveAction({ run: tr.activeAt(0, 5.15) });
  assert.equal(thr.action, "throw", "passe du gardien qui tenait le ballon : relance à la main");
  // deux passes collées (même action d'un instantané à l'autre) : la seconde relance le geste
  const tr2 = createActionTracker();
  stream(tr2, [{ t: 1, owner: 2 }, { t: 1.033, acts: { 2: "pass" } }, { t: 1.2, acts: { 2: "pass" }, owner: 2 }, { t: 1.266, acts: { 2: "pass" }, owner: -1 }, { t: 1.6 }]);
  assert.equal(tr2.runsOf(2).length, 2);
  assert.ok(tr2.activeAt(2, 1.27).tau < 0.05, "la seconde passe repart de son propre début");
});

test("priorités : geste > étourdi > charge > ballon en main > pressing > course ; attentes seulement à l'arrêt", () => {
  assert.equal(resolveAction({ flags: 16, charge: 0.4 }).action, "charge");
  assert.equal(resolveAction({ flags: 16, charge: 0.4 }).actionT, 0.4);
  assert.equal(resolveAction({ flags: 256, speed: 3 }).action, "press");
  assert.equal(resolveAction({ flags: 1, speed: 8 }).action, "sprint");
  assert.equal(resolveAction({ flags: 0, speed: 3, owner: true }).dribble, true);
  assert.equal(resolveAction({ speed: 0.2, override: { action: "stop", variant: 0 } }).action, "stop");
  assert.equal(resolveAction({ speed: 4, override: { action: "stop", variant: 0 } }).action, "run");
  assert.equal(resolveAction({ speed: 4, override: { action: "celebrate", variant: 2, force: true } }).variant, 2);
  for (const s of SKILLS) assert.ok(ACTION_TIMING[s], s);
});

test("orientation lissée : vitesse angulaire bornée, sans dépassement, par le plus court chemin", () => {
  let y = 0;
  const dt = 1 / 60;
  let steps = 0;
  while (Math.abs(Math.atan2(Math.sin(Math.PI - y), Math.cos(Math.PI - y))) > 0.01 && steps < 200) {
    const n = smoothYaw(y, Math.PI, dt);
    assert.ok(Math.abs(n - y) <= 14 * dt + 1e-9, "≤ 14 rad/s");
    y = n; steps++;
  }
  assert.ok(steps * dt > 0.2 && steps * dt < 0.6, `demi-tour en ${(steps * dt).toFixed(2)} s`);
  const wrap = smoothYaw(3.1, -3.1, 0.1);
  assert.ok(wrap > 3.1, "passe par ±π, pas par 0");
});

test("chorégraphie du ballon : au pied pendant les 7 gestes, rendu à la simulation à la fin", () => {
  const root = { x: 2, z: -1, yaw: 0.7 }, sim = { x: 2.3, y: 0.11, z: -0.6 };
  for (const move of CHOREO_MOVES) {
    const c = ACTION_TIMING[move].contact;
    const a = choreoLocal(move, 0, 1, { contact: c }), z = choreoLocal(move, 1, 1, { contact: c });
    assert.ok(a.w < 0.05 && z.w < 0.05, `${move} : départ et fin sur la position de la simulation`);
    const mid = choreoLocal(move, Math.min(0.4, c || 0.4), 1, { contact: c });
    assert.ok(mid.w > 0.5, `${move} : ballon chorégraphié en cours de geste`);
    // continuité (pas de saut du ballon d'une image à l'autre)
    let prev = blendBall(sim, root, choreoLocal(move, 0, 1, { contact: c }), {});
    for (let u = 0.01; u <= 1.0001; u += 0.01) {
      const p = blendBall(sim, root, choreoLocal(move, u, 1, { contact: c }), {});
      assert.ok(Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z) < 0.12, `${move} continu à u = ${u.toFixed(2)}`);
      prev = p;
    }
    const end = blendBall(sim, root, z, {});
    assert.ok(Math.hypot(end.x - sim.x, end.z - sim.z) < 0.03, `${move} : revenu à la simulation`);
  }
  // roulette : le ballon fait le tour des appuis (passe derrière le joueur)
  const behind = [0.3, 0.45, 0.6].some(u => choreoLocal("roulette", u).z < -0.1);
  assert.ok(behind);
  // crochet : le ballon part du côté du geste
  assert.ok(choreoLocal("cut", 0.7, 1).x > 0.3 && choreoLocal("cut", 0.7, -1).x < -0.3);
  // petit pont / une-deux : tenu jusqu'au contact puis rendu à la trajectoire de la simulation
  const c = ACTION_TIMING.nutmeg.contact;
  assert.equal(choreoLocal("nutmeg", c - 0.01, 1, { contact: c }).w, 1);
  assert.ok(choreoLocal("nutmeg", c + 0.13, 1, { contact: c }).w === 0);
});

test("ballon en main et conduite de balle : poids et repère local corrects", () => {
  const h = choreoLocal("hold", 1, 1, { height: 1.9 });
  assert.equal(h.w, 1); assert.ok(h.y > 1 && h.y < 1.3);
  // repère : z local = devant le joueur ; regard vers +x monde (rotation.y = π/2)
  const p = blendBall({ x: 0, y: 0, z: 0 }, { x: 0, z: 0, yaw: Math.PI / 2 }, { x: 0, y: 0.11, z: 1, w: 1 }, {});
  assert.ok(Math.abs(p.x - 1) < 1e-9 && Math.abs(p.z) < 1e-9);
  // conduite : une poussée par cycle de foulée, ballon toujours devant
  const zs = []; for (let ph = 0; ph < Math.PI * 2; ph += 0.1) zs.push(dribbleLocal(ph).z);
  assert.ok(Math.min(...zs) >= 0.5 && Math.max(...zs) > 0.6);
});
