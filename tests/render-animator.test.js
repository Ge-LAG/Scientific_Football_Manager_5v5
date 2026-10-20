// W-057 A3 / A4 / A8 : animateur des avatars sous Node (squelette réel, sans WebGL) — pied d'appui sans glissement
// jusqu'au sprint bonifié, plongeon jusqu'au relevé, poke, variantes déterministes, qualité à chaud (B5).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { getPlayer, PLAYERS } from "../shared/data/content.js";

const any = () => new Proxy(function () {}, { get: (o, k) => (k === Symbol.toPrimitive ? () => 0 : k === "width" || k === "height" || k === "length" ? 0 : any()), apply: () => any(), set: () => true });
let createAvatar, CELEBRATIONS;
before(async () => {
  globalThis.document ??= { createElement: () => ({ width: 0, height: 0, style: {}, getContext: () => any() }) };
  ({ createAvatar } = await import("../src/three/visual/avatar.js"));
  ({ CELEBRATIONS } = await import("../src/three/visual/avatar/celebrations.js"));
});

const skel = av => { let s = null; av.group.traverse(o => { if (o.isSkinnedMesh && !s) s = o.skeleton; }); return s; };
const bone = (av, n) => skel(av).bones.find(b => b.name === n);

// glissement moyen du pied d'appui (au sol) rapporté à la vitesse, en courant tout droit à v m/s
function supportSlip(av, v, action) {
  const dt = 1 / 60, P = new THREE.Vector3(), feet = [bone(av, "footL"), bone(av, "footR")];
  av.group.position.set(0, 0, 0); av.group.rotation.y = 0;
  const rec = [];
  for (let f = 0; f < 480; f++) {
    av.group.position.z += v * dt;
    av.setState({ speed: v, action }, dt);
    av.group.updateMatrixWorld(true);
    if (f > 200) rec.push(feet.map(b => { b.getWorldPosition(P); return [P.y, P.z]; }));
  }
  let minY = Infinity; for (const r of rec) for (const [y] of r) minY = Math.min(minY, y);
  let s = 0, n = 0;
  for (let i = 1; i < rec.length; i++) {
    const sup = rec[i][0][0] < rec[i][1][0] ? 0 : 1, ps = rec[i - 1][0][0] < rec[i - 1][1][0] ? 0 : 1;
    if (sup !== ps || rec[i][sup][0] > minY + 0.015 || rec[i - 1][sup][0] > minY + 0.015) continue;
    s += (rec[i][sup][1] - rec[i - 1][sup][1]) / dt; n++;
  }
  return { slip: s / n / v, n };
}

test("A3 : pied d'appui planté de la course au sprint bonifié (jusqu'à 10,5 m/s)", () => {
  for (const id of [PLAYERS[0].id, PLAYERS[6].id]) {
    const av = createAvatar(getPlayer(id), { quality: "low", ownOverlays: false });
    for (const [v, action] of [[5, "run"], [7, "sprint"], [8.5, "sprint"], [10.5, "sprint"], [9.5, "run"]]) {
      const { slip, n } = supportSlip(av, v, action);
      assert.ok(n > 20, "appuis mesurés");
      assert.ok(Math.abs(slip) < 0.1, `${id} ${action} ${v} m/s : glissement ${(slip * 100).toFixed(1)} %`);
    }
    av.dispose();
  }
});

test("B1 / B2 : plongeon tenu jusqu'au relevé, poke joué comme poke (pose debout, pas de glissade)", () => {
  const av = createAvatar(getPlayer(PLAYERS[0].id), { quality: "low", ownOverlays: false, isKeeper: true });
  const hips = bone(av, "hips");
  for (let u = 0; u <= 1.0001; u += 0.05) { av.setState({ action: "dive", u, diveDir: 1 }, 1 / 60); assert.equal(av.animState, "dive"); }
  // au sol pendant la réception, puis relevé
  for (let k = 0; k < 20; k++) av.setState({ action: "dive", u: 0.62, diveDir: 1 }, 1 / 60);
  const lying = hips.position.y;
  for (let k = 0; k < 20; k++) av.setState({ action: "dive", u: 1, diveDir: 1 }, 1 / 60);
  assert.ok(hips.position.y > lying + 0.15, `relevé (${lying.toFixed(2)} → ${hips.position.y.toFixed(2)})`);
  // poke : le bassin reste haut ; le tacle glissé l'abaisse
  const pk = createAvatar(getPlayer(PLAYERS[2].id), { quality: "low", ownOverlays: false });
  for (let k = 0; k < 30; k++) pk.setState({ action: "poke", u: 0.35, speed: 3 }, 1 / 60);
  assert.equal(pk.animState, "poke");
  const pokeY = bone(pk, "hips").position.y;
  for (let k = 0; k < 30; k++) pk.setState({ action: "tackle", u: 0.4, speed: 3 }, 1 / 60);
  assert.ok(bone(pk, "hips").position.y < pokeY - 0.3, "le tacle glissé descend au sol, pas le poke");
  av.dispose(); pk.dispose();
});

test("B3 : la variante transmise fixe la célébration (deux écrans → même célébration)", () => {
  for (let v = 0; v < CELEBRATIONS.length; v++) {
    const names = [0, 1].map(() => { const a = createAvatar(getPlayer(PLAYERS[3].id), { quality: "low", ownOverlays: false }); a.setState({ action: "celebrate", variant: v }, 1 / 60); const n = a.celebration; a.dispose(); return n; });
    assert.equal(names[0], CELEBRATIONS[v]); assert.equal(names[1], CELEBRATIONS[v]);
  }
  // ancien nom du champ accepté
  const a = createAvatar(getPlayer(PLAYERS[3].id), { quality: "low", ownOverlays: false });
  a.setState({ action: "celebrate", celebrateSeed: 2 }, 1 / 60);
  assert.equal(a.celebration, CELEBRATIONS[2]);
  a.dispose();
});

test("nouvelles attitudes : joie, abattement, mur, mains sur les hanches, ballon en main, relance — poses finies", () => {
  const av = createAvatar(getPlayer(PLAYERS[1].id), { quality: "low", ownOverlays: false, isKeeper: true });
  const states = [["cheer", 0], ["cheer", 1], ["cheer", 2], ["dejected", 0], ["dejected", 1], ["dejected", 2], ["dejected", 3], ["stop", 0], ["stop", 1], ["wall", 0], ["hold", 0]];
  for (const [action, variant] of states) {
    for (let k = 0; k < 40; k++) av.setState({ action, variant, speed: action === "hold" ? 3 : 0 }, 1 / 30);
    assert.equal(av.animState, action);
    av.group.updateMatrixWorld(true);
    for (const b of skel(av).bones) assert.ok(Number.isFinite(b.rotation.x + b.rotation.y + b.rotation.z + b.position.y), `${action}/${variant} : ${b.name}`);
  }
  for (let u = 0; u <= 1; u += 0.1) { av.setState({ action: "throw", u }, 1 / 60); assert.equal(av.animState, "throw"); }
  av.dispose();
});

test("B11 : grand pas d'animation (rendu lent) — ressorts stables, foulée qui avance avec le temps réel", () => {
  const av = createAvatar(getPlayer(PLAYERS[4].id), { quality: "low", ownOverlays: false, appearance: { hairStyle: "long" } });
  const p0 = av.gaitPhase;
  for (let k = 0; k < 20; k++) { av.group.position.z += 7 * 0.25; av.setState({ speed: 7, action: "sprint" }, 0.25); }
  for (const b of skel(av).bones) assert.ok(Number.isFinite(b.rotation.x + b.rotation.z), b.name);
  assert.ok(Math.abs(skel(av).bones.find(b => b.name === "hairBack").rotation.x) < 1.4, "ressort borné");
  assert.notEqual(av.gaitPhase, p0);
  av.dispose();
});

test("B5 : la qualité courante pilote contour et ombre portée sans reconstruire l'avatar", () => {
  const av = createAvatar(getPlayer(PLAYERS[5].id), { quality: "high", ownOverlays: false });
  const skinned = []; av.group.traverse(o => { if (o.isSkinnedMesh) skinned.push(o); });
  const outline = skinned.find(m => m.material.isShaderMaterial), body = skinned.find(m => m.material.isMeshToonMaterial && m.material.vertexColors);
  const geo = body.geometry, mat = body.material;
  assert.equal(av.setQuality("high"), false); assert.equal(outline.castShadow, true); assert.equal(outline.visible, true);
  assert.equal(av.setQuality("medium"), true, "medium : ombre douce nécessaire");
  assert.equal(outline.castShadow, false); assert.equal(outline.visible, true);
  assert.equal(av.setQuality("low"), true); assert.equal(outline.visible, false);
  assert.equal(av.setQuality("ultra"), false); assert.equal(outline.castShadow, true);
  assert.equal(body.geometry, geo); assert.equal(body.material, mat, "ni géométrie ni matériau changés : aucune recompilation");
  assert.equal(av.markerBlob, false);
  av.dispose();
  // avatar créé sans ombres (medium) : jamais d'ombre portée, ombre douce toujours
  const m = createAvatar(getPlayer(PLAYERS[5].id), { quality: "medium", ownOverlays: false });
  assert.equal(m.setQuality("high"), true);
  m.dispose();
});
