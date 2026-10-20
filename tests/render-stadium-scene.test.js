// W-057 A1 / A2 / A4 (B7, B8, B9) : le stade construit sous Node (graphe de scène three, sans WebGL ni canvas réel).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { FIELD } from "../shared/action/sim.js";
import { CAPACITY, FLAGS } from "../src/three/visual/crowdLayout.js";
import { fanGeometry } from "../src/three/visual/crowd.js";

// DOM minimal : un canvas dont le contexte 2D accepte tout (les textures ne sont jamais envoyées à un GPU ici)
const any = () => new Proxy(function () {}, { get: (o, k) => (k === Symbol.toPrimitive ? () => 0 : k === "width" || k === "height" || k === "length" ? 0 : any()), apply: () => any(), set: () => true });
let createStadium;
before(async () => {
  globalThis.document ??= { createElement: () => ({ width: 0, height: 0, style: {}, getContext: () => any() }) };
  ({ createStadium } = await import("../src/three/visual/stadium.js"));
});

const LEVELS = ["low", "medium", "high", "ultra"];
const fanPositions = mesh => { const m = new THREE.Matrix4(), p = new THREE.Vector3(), out = []; for (let i = 0; i < mesh.count; i++) { mesh.getMatrixAt(i, m); out.push(p.setFromMatrixPosition(m).clone()); } return out; };

test("public : un seul appel pour tous les spectateurs (≈ 100 triangles chacun), sièges vides seulement, drapeaux en 1 appel", () => {
  const tris = fanGeometry().attributes.position.count / 3;
  assert.ok(tris <= 90, `silhouette ${tris} triangles`);
  const scene = new THREE.Scene();
  const st = createStadium(scene, { quality: "low" });
  const { crowd, seats, flags } = st.parts;
  assert.ok(crowd.isInstancedMesh && seats.isInstancedMesh && flags.isInstancedMesh);
  const specials = crowd.count - Math.min(CAPACITY.low, 1764);
  assert.ok(specials >= 12, "remplaçants, entraîneurs et photographes dans le même maillage instancié");
  const total = crowd.count + seats.count;
  let prev = 0;
  for (const q of LEVELS) {
    st.setQuality(q);
    assert.ok(crowd.count > prev, `${q} : plus de spectateurs`); prev = crowd.count;
    assert.equal(crowd.count + seats.count, total, `${q} : chaque place est soit un spectateur, soit un siège vide`);
    assert.equal(flags.count, 4 + FLAGS[q], `${q} : 4 drapeaux de coin + drapeaux de supporters`);
    // budget : spectateurs + sièges + drapeaux
    const t = crowd.count * tris + seats.count * 6 + flags.count * 40;
    assert.ok(t < { low: 40e3, medium: 90e3, high: 160e3, ultra: 200e3 }[q], `${q} : ${t} triangles pour le public`);
  }
  st.dispose();
  assert.equal(scene.children.length, 0, "dispose retire le stade");
});

test("flashs d'appareils photo seulement sur des places occupées au niveau courant (B7)", () => {
  const st = createStadium(new THREE.Scene(), { quality: "medium" });
  const fans = fanPositions(st.parts.crowd);
  const pos = st.parts.flashes.geometry.attributes.position;
  const start = st.parts.photographers, n = st.parts.flashes.geometry.drawRange.count - start;
  assert.ok(n > 50);
  for (let i = start; i < start + n; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const near = fans.some(f => Math.hypot(f.x - x, f.z - z) < 0.45);
    assert.ok(near, `flash ${i} (${x.toFixed(1)}, ${z.toFixed(1)}) sans spectateur`);
  }
  st.dispose();
});

test("banc de touche : remplaçants visibles selon l'effectif (0..4 par équipe)", () => {
  const st = createStadium(new THREE.Scene(), { quality: "medium" });
  const scaleOf = i => { const m = new THREE.Matrix4(); st.parts.crowd.getMatrixAt(i, m); return new THREE.Vector3().setFromMatrixScale(m).y; };
  const benchIdx = [...Array(st.parts.crowd.count).keys()].filter(i => st.parts.crowd.geometry.attributes.aLook.getZ(i) === 1);
  assert.equal(benchIdx.length, 8);
  assert.ok(benchIdx.every(i => scaleOf(i) > 0.5));
  st.setBench(0, 1);
  const visible = benchIdx.filter(i => scaleOf(i) > 0.5).length;
  assert.equal(visible, 5, "1 remplaçant pour l'équipe 0, 4 pour l'équipe 1");
  st.setBench(0, 9); st.setBench(1, -3);
  assert.equal(benchIdx.filter(i => scaleOf(i) > 0.5).length, 4, "bornes 0..4");
  st.dispose();
});

test("but : célébration du public toujours jouée, éclair lumineux retiré en effets réduits (B8), équipe explicite (B9)", () => {
  const st = createStadium(new THREE.Scene(), { quality: "high", homeColor: "#00F0FF", awayColor: "#00F0FF" });
  const flash = st.parts.lights.flash, d = st.crowdDirector;
  st.goal({ team: 1, color: "#00F0FF", side: -1, reduced: true });
  st.crowdEvent({ type: "GOAL", slot: 7, team: 1 }, { teamOf: s => (s < 5 ? 0 : 1) });
  st.update(0.016, 1);
  assert.equal(flash.intensity, 0, "effets réduits : pas d'éclair de scène");
  assert.equal(d.value(1, "cheer"), 1, "les supporters du buteur exultent malgré des couleurs identiques");
  assert.equal(d.value(0, "cheer"), 0);
  assert.equal(d.value(0, "dismay"), 1);
  const U = st.parts.crowdSystem.uniforms;
  assert.ok(U.uWaveT.value >= 0, "ola lancée");
  assert.equal(U.uWaveA0.value, Math.PI, "depuis le but marqué (x < 0)");
  assert.ok(U.uTA.value[1].x > 0.9 && U.uTA.value[0].z > 0.9, "uniformes par équipe alimentés");
  st.goal({ team: 0, color: "#00F0FF", side: 1, reduced: false });
  st.update(0.016, 1.1);
  assert.ok(flash.intensity > 1, "effets complets : éclair");
  // ancienne API flash() : la foule réagit aussi
  const st2 = createStadium(new THREE.Scene(), { quality: "low", homeColor: "#FF3366", awayColor: "#00F0FF" });
  st2.flash("#FF3366", { side: 1 });
  assert.equal(st2.crowdDirector.value(0, "cheer"), 1);
  st.dispose(); st2.dispose();
});

test("excitation propre à chaque équipe transmise aux uniformes de la foule", () => {
  const st = createStadium(new THREE.Scene(), { quality: "medium" });
  for (let i = 0; i < 80; i++) { st.update(0.05, i * 0.05); st.crowdTick(0.05, { ballX: FIELD.HX - 3, ownerTeam: 1, phase: "play" }); }
  st.update(0.05, 5);
  const TB = st.parts.crowdSystem.uniforms.uTB.value;
  assert.ok(TB[0].w < 0.36 && TB[1].w < 0.36, `équipe 1 ressort de sa surface : personne ne s'enflamme (${TB[0].w}, ${TB[1].w})`);
  for (let i = 0; i < 80; i++) { st.update(0.05, 5 + i * 0.05); st.crowdTick(0.05, { ballX: -(FIELD.HX - 3), ownerTeam: 1, phase: "play" }); }
  st.update(0.05, 10);
  assert.ok(TB[1].w > TB[0].w + 0.2, `équipe 1 près du but adverse : ${TB[1].w} > ${TB[0].w}`);
  assert.ok(st.crowdLoudness > 0.3 && st.crowdLoudness <= 0.95);
  st.dispose();
});

test("vitre : onde d'impact près des parois, jamais dans l'embouchure du but ni au milieu du terrain", () => {
  const st = createStadium(new THREE.Scene(), { quality: "medium" });
  st.update(0.016, 3);
  assert.equal(st.glassImpact({ x: 0, y: 0.5, z: 0 }), false);
  assert.equal(st.glassImpact({ x: FIELD.HX - 0.2, y: 0.4, z: 0 }), false, "embouchure du but");
  assert.equal(st.glassImpact({ x: 3, y: 0.8, z: FIELD.HZ - 0.2 }, 1), true, "paroi latérale");
  assert.equal(st.glassImpact({ x: 3.2, y: 0.8, z: FIELD.HZ - 0.2 }, 1), false, "même impact (anti-doublon)");
  assert.equal(st.glassImpact({ x: FIELD.HX - 0.2, y: 0.6, z: FIELD.GOAL_HW + 2 }, 1), true, "paroi du fond hors du but");
  assert.equal(st.glassImpact({ x: 3, y: 9, z: FIELD.HZ - 0.2 }), false, "au-dessus de la vitre");
  st.dispose();
});

test("écran géant : redessiné quand le score ou le chrono change, marque injectée par setBrandDrawer", () => {
  const st = createStadium(new THREE.Scene(), { quality: "low" });
  const teams = [{ name: "A", color: "#f00" }, { name: "B", color: "#0ff" }];
  assert.equal(st.setScoreboard({ score: [0, 0], clock: 170, half: 1, phase: "play", teams }), true);
  assert.equal(st.setScoreboard({ score: [0, 0], clock: 169.6, half: 1, phase: "play", teams }), false, "même affichage");
  assert.equal(st.setScoreboard({ score: [1, 0], clock: 169.6, half: 1, phase: "play", teams }), true);
  const calls = [];
  st.setBrandDrawer((ctx, cx, cy, size) => calls.push(size));
  assert.ok(calls.length >= 2, "logo dessiné sur la face avant et les faces latérales");
  st.setBrandDrawer(null);
  st.dispose();
});

test("habillage : auvents, anneau LED, bancs, photographes et drapeaux de coin sans multiplier les appels", () => {
  const st = createStadium(new THREE.Scene(), { quality: "high" });
  const names = new Set(); let draws = 0;
  st.group.traverse(o => { if ((o.isMesh || o.isPoints || o.isLine || o.isSprite) && o.visible) { draws++; if (o.name) names.add(o.name); } });
  for (const n of ["crowd", "seats", "flags", "structure", "lamps", "led", "jumbotronScreen", "goalPosts", "goalFrames", "goalGlow", "flashes", "halos"]) assert.ok(names.has(n), n);
  // halos des deux buts dans un seul maillage : couleur d'équipe par sommet, suivie par setTeamColors
  const col = st.parts.goalGlow.geometry.attributes.color, n = col.count;
  st.setTeamColors("#ff0000", "#0000ff");
  const first = [col.getX(0), col.getZ(0)], last = [col.getX(n - 1), col.getZ(n - 1)];
  assert.ok(first[0] > 0.9 && first[1] < 0.1 && last[0] < 0.1 && last[1] > 0.9, "domicile rouge, extérieur bleu");
  assert.ok(draws <= 30, `${draws} objets dessinés pour tout le stade`);
  // PMREM : sans renderer (Node), pas de carte d'environnement et aucune erreur
  assert.equal(st.environment, null);
  st.dispose();
});

test("drapeaux de supporters : aucun au centre des virages, dans le champ de la caméra de but (D-001)", async () => {
  const { FLAG_CLEAR_Z } = await import("../src/three/visual/crowd.js");
  const st = createStadium(new THREE.Scene(), { quality: "ultra" });
  const flags = st.parts.flags, m = new THREE.Matrix4(), p = new THREE.Vector3();
  let inShort = 0;
  for (let i = 4; i < flags.count; i++) {
    flags.getMatrixAt(i, m); p.setFromMatrixPosition(m);
    if (Math.abs(p.x) > FIELD.HX + 2.5) { inShort++; assert.ok(Math.abs(p.z) >= FLAG_CLEAR_Z - 0.6, `drapeau en (${p.x.toFixed(1)}, ${p.z.toFixed(1)})`); }
  }
  assert.ok(inShort > 0, "il reste des drapeaux dans les virages, sur les côtés");
  st.dispose();
});

test("D-001 : le halo du but s'atténue quand la caméra est tout près du but (aide de lisibilité conservée)", () => {
  const st = createStadium(new THREE.Scene(), { quality: "high" });
  const col = st.parts.goalGlow.geometry.attributes.color;
  const homePanelAlpha = () => col.getW(0); // premières sommets : panneau du but domicile (x < 0)
  st.update(0.016, 2, null, new THREE.Vector3(0, 10, 20));
  const far = homePanelAlpha();
  st.update(0.016, 2, null, new THREE.Vector3(-(FIELD.HX + 0.8), 2, 0));
  const near = homePanelAlpha();
  assert.ok(far > 0.3 && near < far * 0.5, `loin ${far}, près ${near}`);
  st.dispose();
});
