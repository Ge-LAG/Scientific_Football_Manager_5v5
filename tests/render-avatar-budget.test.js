// W-057 A6 / A8 : budget des avatars et calques partagés (sous Node, sans WebGL ni canvas réel).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { getPlayer, PLAYERS } from "../shared/data/content.js";

const any = () => new Proxy(function () {}, { get: (o, k) => (k === Symbol.toPrimitive ? () => 0 : k === "width" || k === "height" || k === "length" ? 0 : any()), apply: () => any(), set: () => true });
let createAvatar, createAvatarOverlays, createEffects, DETAIL, PREVIEW_DETAIL, OUTLINE_DETAIL;
before(async () => {
  globalThis.document ??= { createElement: () => ({ width: 0, height: 0, style: {}, getContext: () => any() }) };
  ({ createAvatar } = await import("../src/three/visual/avatar.js"));
  ({ createAvatarOverlays } = await import("../src/three/visual/overlays.js"));
  ({ createEffects } = await import("../src/three/visual/effects.js"));
  ({ DETAIL, PREVIEW_DETAIL, OUTLINE_DETAIL } = await import("../src/three/visual/avatar/kit.js"));
});

const tris = g => (g?.index ? g.index.count : g?.attributes.position?.count || 0) / 3;
function meshes(av) { const out = []; av.group.traverse(o => { if (o.isMesh || o.isSprite || o.isPoints) out.push(o); }); return out; }

test("avatar en match : contour à finesse réduite qui porte aussi l'ombre (le corps complet n'est plus rendu deux fois)", () => {
  const p = getPlayer(PLAYERS[0].id);
  const av = createAvatar(p, { quality: "high", ownOverlays: false });
  const skinned = meshes(av).filter(m => m.isSkinnedMesh);
  const body = skinned.find(m => m.material.isMeshToonMaterial && m.material.vertexColors);
  const outline = skinned.find(m => m.material.isShaderMaterial);
  assert.ok(body && outline);
  assert.equal(body.castShadow, false, "le corps ne projette plus l'ombre");
  assert.equal(outline.castShadow, true, "la coque de contour projette l'ombre");
  assert.equal(outline.material.shadowSide, THREE.BackSide);
  assert.ok(tris(outline.geometry) < tris(body.geometry) * 0.5, `contour ${tris(outline.geometry)} / corps ${tris(body.geometry)}`);
  // même squelette : la coque suit le corps
  assert.equal(outline.skeleton, body.skeleton);
  // sans étiquette ni marqueur propres (calque partagé), mais avec ce qu'il faut pour les dessiner
  assert.equal(meshes(av).filter(m => m.isSprite).length, 0);
  assert.ok(av.labelHeight > p.taille && av.labelInfo.name && av.teamColor);
  av.dispose();
  // budget par avatar (corps + contour + ombre) à chaque niveau
  for (const [q, max] of [["high", 32e3], ["medium", 20e3], ["low", 12e3]]) {
    let worst = 0;
    for (const pl of PLAYERS.slice(0, 8)) {
      const a = createAvatar(getPlayer(pl.id), { quality: q, ownOverlays: false });
      const ms = meshes(a).filter(m => m.isSkinnedMesh);
      const t = ms.reduce((s, m) => s + tris(m.geometry) * (m.castShadow ? 2 : 1), 0);
      worst = Math.max(worst, t);
      a.dispose();
    }
    assert.ok(worst < max, `${q} : ${worst} triangles pour l'avatar le plus lourd`);
  }
});

test("éditeur d'apparence : finesse complète et contour à la même finesse que le corps", () => {
  assert.ok(PREVIEW_DETAIL.high > DETAIL.high && OUTLINE_DETAIL <= DETAIL.low);
  const p = getPlayer(PLAYERS[1].id);
  const prev = createAvatar(p, { quality: "high", teamMarker: false, detail: PREVIEW_DETAIL.high, outlineLod: false });
  const game = createAvatar(p, { quality: "high", ownOverlays: false });
  const bodyOf = a => meshes(a).find(m => m.isSkinnedMesh && m.material.isMeshToonMaterial && m.material.vertexColors);
  const outOf = a => meshes(a).find(m => m.isSkinnedMesh && m.material.isShaderMaterial);
  assert.ok(tris(bodyOf(prev).geometry) > tris(bodyOf(game).geometry));
  assert.ok(tris(outOf(prev).geometry) > tris(outOf(game).geometry) * 2);
  assert.equal(meshes(prev).filter(m => m.isSprite).length, 1, "l'aperçu garde son étiquette individuelle");
  prev.dispose(); game.dispose();
});

test("calque partagé : étiquettes et marqueurs de 10 joueurs en 2 maillages instanciés", () => {
  const ov = createAvatarOverlays({ max: 10, blob: true });
  const draws = []; ov.group.traverse(o => { if (o.isMesh) draws.push(o); });
  assert.equal(draws.length, 2);
  assert.ok(ov.labels.isInstancedMesh && ov.markers.isInstancedMesh);
  assert.equal(ov.labels.material.depthTest, false, "étiquettes lisibles à travers le décor, comme les sprites");
  const m = new THREE.Matrix4(), pos = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  ov.place(3, 4, -2, 2.3, true, true);
  ov.labels.getMatrixAt(3, m); m.decompose(pos, q, s);
  assert.ok(Math.abs(pos.x - 4) < 1e-5 && Math.abs(pos.y - 2.3) < 1e-5 && Math.abs(pos.z + 2) < 1e-5);
  assert.ok(s.x > 1 && s.y > 0.2);
  ov.markers.getMatrixAt(3, m); m.decompose(pos, q, s);
  assert.ok(Math.abs(pos.y) < 0.05 && pos.x === 4 && s.x > 1);
  ov.place(3, 4, -2, 2.3, false, true);
  ov.labels.getMatrixAt(3, m); s.setFromMatrixScale(m);
  assert.equal(s.x, 0, "étiquette masquée (près de la caméra ou son propre joueur)");
  ov.setMarkerColor(3, "#ff0000");
  const c = new THREE.Color(); ov.markers.getColorAt(3, c);
  assert.ok(c.r > 0.9 && c.g < 0.1);
  assert.doesNotThrow(() => { ov.setLabel(3, { name: "Marie", num: 7, accent: "#0ff" }); ov.setLabel(99, { name: "x", num: 1, accent: "#fff" }); ov.place(-1, 0, 0, 0); });
  ov.dispose();
});

test("effets : les ondes au sol partagent un seul appel de dessin et disparaissent au repos (B15)", () => {
  const scene = new THREE.Scene();
  const fx = createEffects(scene, { quality: "medium" });
  const rings = []; fx.group.traverse(o => { if (o.name === "fxRings") rings.push(o); });
  assert.equal(rings.length, 1);
  const r = rings[0];
  assert.equal(r.visible, false);
  for (let i = 0; i < 5; i++) fx.ring({ x: i, y: 0, z: 0 }, "#00F0FF", { radius: 2, duration: 0.5 });
  fx.update(0.1, null);
  assert.equal(r.visible, true);
  const m = new THREE.Matrix4(), s = new THREE.Vector3();
  r.getMatrixAt(2, m); s.setFromMatrixScale(m);
  assert.ok(s.x > 0.1, "onde en cours d'expansion");
  for (let i = 0; i < 10; i++) fx.update(0.1, null);
  assert.equal(r.visible, false, "plus soumis au rendu une fois terminé");
  // flashs (un but en déclenche plusieurs) : une seule réserve instanciée
  const fl = []; fx.group.traverse(o => { if (o.name === "fxFlashes") fl.push(o); });
  assert.equal(fl.length, 1);
  for (let i = 0; i < 6; i++) fx.flash({ x: i, y: 1, z: 0 }, "#ffffff", 3, 0.3);
  fx.update(0.05, null);
  assert.equal(fl[0].visible, true);
  for (let i = 0; i < 10; i++) fx.update(0.1, null);
  assert.equal(fl[0].visible, false);
  let visibleDraws = 0; fx.group.traverse(o => { if ((o.isMesh || o.isPoints || o.isLine || o.isSprite) && o.visible && o.parent?.visible !== false) visibleDraws++; });
  assert.ok(visibleDraws <= 1, `${visibleDraws} objets d'effets visibles au repos`);
  fx.dispose();
});
