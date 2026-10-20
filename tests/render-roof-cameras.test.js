// W-057 A2 / A7 (D-001) : les auvents, treillis, rampes et l'anneau LED ne masquent jamais le jeu aux caméras d'origine
// (positions de src/three/cameraRig.js, inchangées). Lancer de rayons sur la géométrie réellement générée.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { FIELD } from "../shared/action/sim.js";
import { buildDressing, roofSpecs } from "../src/three/visual/dressing.js";

const HL = FIELD.HX, HW = FIELD.HZ;
// pièces en hauteur (les bancs de touche, au sol, font partie du décor bas comme les tribunes) : boîte englobante puis
// triangles, test de segment maison (rapide, sans dépendre de Raycaster)
function roofScene(roofs) {
  const d = buildDressing({ HL, HW, roofs });
  const parts = [];
  for (const geo of [...d.metal, ...d.led, ...d.lamp, ...d.neon]) {
    geo.computeBoundingBox();
    if (geo.boundingBox.min.y <= 3) continue;
    const p = geo.attributes.position, ix = geo.index, tris = [];
    const n = ix ? ix.count : p.count, at = i => new THREE.Vector3().fromBufferAttribute(p, ix ? ix.getX(i) : i);
    for (let i = 0; i < n; i += 3) tris.push([at(i), at(i + 1), at(i + 2)]);
    parts.push({ box: geo.boundingBox.clone().expandByScalar(0.01), tris });
  }
  return parts;
}
const _r = new THREE.Ray(), _hit = new THREE.Vector3();
function blocked(parts, from, to) {
  const dir = to.clone().sub(from), len = dir.length();
  _r.set(from, dir.normalize());
  for (const { box, tris } of parts) {
    if (!_r.intersectBox(box, _hit) || _hit.distanceTo(from) > len) continue;
    for (const [a, b, c] of tris) if (_r.intersectTriangle(a, b, c, false, _hit) && _hit.distanceTo(from) <= len) return true;
  }
  return false;
}

// caméras de jeu (cameraRig.js « near » / « far ») : tangage 0,05..0,9, recul (zoom) -1..1
function playerCamRays() {
  const out = [];
  for (const px of [-18, -6, 6, 18]) for (const pz of [-11, 0, 11]) for (let k = 0; k < 8; k++) {
    const yaw = (k / 8) * Math.PI * 2;
    for (const far of [false, true]) for (const pitch of [0.05, 0.9]) for (const zoom of [-1, 1]) {
      const Z = 1 + zoom * 0.6;
      const dist = (far ? 10 : 5.8) * Z, h = ((far ? 4.2 : 2.2) + pitch * (far ? 7 : 5)) * Math.sqrt(Z);
      const cam = new THREE.Vector3(px - Math.cos(yaw) * dist, h, pz - Math.sin(yaw) * dist);
      out.push([`${far ? "far" : "near"} p${pitch} z${zoom} (${px},${pz}) yaw${k}`, cam, new THREE.Vector3(px, 1, pz)]);
      out.push([`${far ? "far" : "near"} visée`, cam, new THREE.Vector3(px + Math.cos(yaw) * 4, 1.1, pz + Math.sin(yaw) * 4)]);
    }
  }
  return out;
}
// caméras spectateur (télé, broadcast, tactique, but) vers une grille du terrain
function spectatorRays() {
  const pts = [], out = [];
  for (let x = -19; x <= 19; x += 4.75) for (let z = -11; z <= 11; z += 5.5) for (const y of [0.3, 1.8]) pts.push(new THREE.Vector3(x, y, z));
  for (const bx of [-18, -9, 0, 9, 18]) for (const bz of [-10, 0, 10]) {
    const side = Math.sign(bx) || 1;
    const cams = { broadcast: [bx * 0.8, 17, 24], tv: [bx * 0.72, 12.5, 27], tactical: [bx * 0.35, 36, 21], goal: [side * (HL + 8.5), 5.2, bz * 0.25] };
    for (const [name, c] of Object.entries(cams)) for (const p of pts) out.push([`${name} (${bx},${bz})→(${p.x},${p.z})`, new THREE.Vector3(...c), p]);
  }
  return out;
}
let current = null; const currentRoofs = () => (current ??= roofScene());
const failures = (scene, rays) => rays.filter(([, a, b]) => blocked(scene, a, b)).map(([n]) => n);

test("auvents : jamais entre une caméra de jeu (proche / éloignée, tous réglages) et son joueur", () => {
  const f = failures(currentRoofs(), playerCamRays());
  assert.equal(f.length, 0, `${f.length} rayons masqués : ${f.slice(0, 5).join(" ; ")}`);
});

test("auvents : jamais entre une caméra spectateur (télé, broadcast, tactique, but) et le terrain", () => {
  const f = failures(currentRoofs(), spectatorRays());
  assert.equal(f.length, 0, `${f.length} rayons masqués : ${f.slice(0, 5).join(" ; ")}`);
});

test("auvents : la caméra « broadcast » passe sous l'auvent +z sans le voir, haut de cadre compris", () => {
  const scene = currentRoofs();
  const plusZ = roofSpecs({ HL, HW }).find(r => r.axis === "x" && r.side === 1);
  assert.ok(plusZ.yIn > 17 && plusZ.yOut > 17, "auvent côté caméra au-dessus de la caméra (y = 17)");
  const fails = [];
  for (const bx of [-18, 0, 18]) for (const bz of [-12, 0, 12]) {
    const cam = new THREE.Vector3(bx * 0.8, 17, 24), look = new THREE.Vector3(bx * 0.9, 0, bz * 0.3);
    const d = look.clone().sub(cam).normalize();
    const right = new THREE.Vector3().crossVectors(d, new THREE.Vector3(0, 1, 0)).normalize();
    const top = d.clone().applyAxisAngle(right, THREE.MathUtils.degToRad(22)); // haut du cadre (FOV vertical 44°)
    const to = cam.clone().addScaledVector(top, (cam.z - 13) / Math.max(0.01, -top.z)); // jusqu'au bord avant des tribunes −z
    if (blocked(scene, cam, to)) fails.push(`balle (${bx},${bz})`);
  }
  assert.equal(fails.length, 0, fails.join(" ; "));
});

test("contrôle : l'ancienne implantation des auvents (11,2–16,4 m) masquait bien le jeu (le test sait détecter)", () => {
  const old = roofSpecs({ HL, HW }).map(r => (r.axis === "x" && r.side === 1
    ? { ...r, inner: HW + 1, yIn: 16.4, yOut: 16.4 } : { ...r, yIn: 12.0, yOut: 11.2 }));
  const scene = roofScene(old);
  assert.ok(failures(scene, spectatorRays()).length > 0, "caméra tactique masquée par l'ancien auvent +z");
});
