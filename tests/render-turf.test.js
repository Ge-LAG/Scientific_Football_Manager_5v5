// W-057 A5 / A8 : gazon — masque d'usure, cicatrices dynamiques (tacles glissés, plongeons, dérapages) qui
// s'estompent, et leur branchement dans le stade (textures du terrain renvoyées au GPU seulement quand elles changent).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { FIELD, PEN_D } from "../shared/action/sim.js";
import { wearAt, buildWearMask, createScarField, slideScar, diveScar, createSkidDetector, createTurfMarks, SCAR_KINDS, SCAR_AT } from "../src/three/visual/turf.js";
import { ArenaSim } from "../shared/action/sim.js";

const HX = FIELD.HX, HZ = FIELD.HZ;
// moyenne de l'usure sur un disque (échantillonnage régulier)
const meanWear = (cx, cz, r) => { let s = 0, n = 0; for (let x = cx - r; x <= cx + r; x += r / 6) for (let z = cz - r; z <= cz + r; z += r / 6) if (Math.hypot(x - cx, z - cz) <= r) { s += wearAt(x, z); n++; } return s / n; };

test("usure : embouchures des buts, points de penalty et rond central bien plus usés que les ailes", () => {
  const wing = (meanWear(-10, 9, 1.5) + meanWear(10, -9, 1.5)) / 2;
  for (const s of [-1, 1]) {
    const mouth = meanWear(s * (HX - 0.8), 0, 1.2);
    assert.ok(mouth > 0.45, `embouchure ${s} : ${mouth.toFixed(2)}`);
    assert.ok(mouth > wing * 4, `embouchure ${mouth.toFixed(2)} vs aile ${wing.toFixed(2)}`);
    assert.ok(meanWear(s * (HX - PEN_D), 0, 0.4) > wing * 2.5, "point de penalty usé");
  }
  assert.ok(meanWear(0, 0, 1) > wing * 3, "point central usé");
  assert.ok(wing < 0.08, `ailes presque neuves (${wing.toFixed(3)})`);
  // valeurs bornées et déterministes (même gazon sur tous les écrans)
  for (let i = 0; i < 200; i++) { const x = (i * 7.31) % (2 * HX) - HX, z = (i * 3.77) % (2 * HZ) - HZ; const w = wearAt(x, z); assert.ok(w >= 0 && w <= 1); assert.equal(w, wearAt(x, z)); }
});

test("masque d'usure : size² octets, ligne 0 = z = −HZ, colonne 0 = x = −HX, identique d'un appel à l'autre", () => {
  const n = 128, m = buildWearMask(n);
  assert.equal(m.length, n * n);
  assert.deepEqual(m, buildWearMask(n));
  const at = (x, z) => m[Math.floor((z + HZ) / (2 * HZ) * n) * n + Math.floor((x + HX) / (2 * HX) * n)];
  // embouchure du but gauche (x ≈ −19,2) très usée, coin opposé presque intact
  assert.ok(at(-HX + 0.8, 0) > 120, `embouchure gauche ${at(-HX + 0.8, 0)}`);
  assert.ok(at(HX - 0.8, 0) > 120, `embouchure droite ${at(HX - 0.8, 0)}`);
  assert.ok(at(-12, -10) < 30 && at(12, 10) < 30, "ailes");
});

test("cicatrice de tacle glissé : sillon sombre le long de la glissade, rien à côté", () => {
  const f = createScarField({ size: 512 });
  assert.equal(f.empty, true);
  const m = slideScar(-4, 2, -1.5, 2, 0); // glissade de 2,5 m vers +x
  assert.deepEqual([m.x, m.z, m.dx, m.dz], [-2.75, 2, 1, 0]);
  assert.equal(m.len, 2.5);
  assert.ok(f.stamp(m) > 100, "texels touchés");
  assert.equal(f.dirty, true);
  assert.ok(f.sample(-2.75, 2) > 0.45, `centre ${f.sample(-2.75, 2)}`);
  assert.ok(f.sample(-3.6, 2) > 0.2 && f.sample(-1.9, 2) > 0.2, "sur toute la longueur");
  assert.equal(f.sample(-2.75, 3), 0, "à 1 m sur le côté : intact");
  assert.equal(f.sample(1, 2), 0, "au-delà de la fin de la glissade : intact");
  // marques cumulées, saturées
  for (let i = 0; i < 5; i++) f.stamp(m);
  assert.ok(f.sample(-2.75, 2) <= 1 && f.sample(-2.75, 2) > 0.9);
  // hors du terrain : rien
  assert.equal(f.stamp({ x: 50, z: 0, len: 2, width: 0.4, depth: 1 }), 0);
});

test("glissade sur place : sillon minimal devant le joueur ; plongeon : empreinte le long de z, côté réception", () => {
  const s = slideScar(3, 3, 3.1, 3, 0); // regard de la simulation : angle 0 = +x
  assert.equal(s.len, SCAR_KINDS.slide.minLen);
  assert.ok(Math.abs(s.dx - 1) < 1e-9 && Math.abs(s.dz) < 1e-9);
  assert.ok(s.x > 3.1, "devant le joueur");
  const long = slideScar(0, 0, 10, 0, 0);
  assert.equal(long.len, SCAR_KINDS.slide.maxLen, "longueur bornée");
  const d = diveScar(-18, 1, -1);
  assert.deepEqual([d.dx, d.dz], [0, 1]);
  assert.ok(d.z < 1, "plongeon vers −z : empreinte décalée vers −z");
  assert.ok(diveScar(-18, 1, 1).z > 1);
});

// instantané minimal : p[i] = [x, z, vx, vz, regard, endurance, drapeaux, charge, action, cd, sens du plongeon]
const snapOf = (t, rows, ph = "play") => ({ t, ph, p: rows.map(r => [r.x ?? 0, r.z ?? 0, r.vx ?? 0, r.vz ?? 0, r.f ?? 0, 100, r.flags ?? 0, 0, r.a ?? "", 0, r.dir ?? 0]) });

test("marques tirées des instantanés : une par tacle glissé (fin de glissade) ou plongeon (réception), datées", () => {
  const tm = createTurfMarks(); let prev = null; const marks = [];
  const feed = snap => { marks.push(...tm.observe(snap, prev)); prev = snap; };
  // joueur 1 : glissade de t = 10 à 10,5 s de x = 0 à 3 m (instantanés à 20 Hz) ; joueur 0 : plongeon vers −z
  for (let t = 9.9; t <= 11.01; t += 0.05) {
    const g = t >= 10 && t < 10.5, d = t >= 10.2 && t < 11.1;
    feed(snapOf(+t.toFixed(2), [{ x: -18, z: d ? 1 - (t - 10.2) * 3 : 1, a: d ? "dive" : "", dir: d ? -1 : 0 }, { x: g ? (t - 10) * 6 : t < 10 ? 0 : 3, z: 5, vx: g ? 6 : 0, a: g ? "tackle" : "" }]));
  }
  const slide = marks.filter(m => m.kind === "slide"), dive = marks.filter(m => m.kind === "dive");
  assert.equal(slide.length, 1); assert.equal(dive.length, 1);
  assert.ok(Math.abs(slide[0].t - (10 + SCAR_AT.tackle)) < 0.06, `sillon posé à t = ${slide[0].t}`);
  assert.ok(Math.abs(slide[0].len - 2.4) < 0.35 && slide[0].z === 5 && slide[0].dx > 0.99, JSON.stringify(slide[0]));
  assert.ok(dive[0].z < 0 && dive[0].dz === 1, `empreinte côté réception ${JSON.stringify(dive[0])}`);
  // tacle debout (poke), arrêt de jeu, rien de plus ; nouveau match (horloge revenue à 0) : état oublié
  const t2 = createTurfMarks(); let p2 = null;
  for (let t = 0; t < 1; t += 0.05) { const sn = snapOf(t, [{ a: t > 0.2 && t < 0.5 ? "poke" : "" }]); assert.deepEqual(t2.observe(sn, p2), []); p2 = sn; }
  assert.deepEqual(t2.observe(snapOf(0, [{}]), p2), []);
});

test("marques sur une vraie simulation : glissade du joueur, plongeon du gardien, aucun dérapage fantôme au coup d'envoi", () => {
  const IDS = ["djilani", "lucien", "thibault", "joffrey", "loic", "patrice", "roland", "theo", "aurelien", "mederic"];
  const sim = new ArenaSim({ slots: IDS.map(c => ({ charId: c })), seed: 9, halfSeconds: 60 });
  const tm = createTurfMarks(); let prev = null; const marks = [];
  const step = (n = 1) => { for (let k = 0; k < n; k++) { sim.step(); const sn = sim.snapshot(); marks.push(...tm.observe(sn, prev)); prev = sn; } };
  step(90); // coup d'envoi : remises en place sans marque
  assert.deepEqual(marks.filter(m => m.kind === "skid"), [], "pas de dérapage aux remises en place");
  sim.phase = "play";
  const att = sim.players[6], def = sim.players[2];
  for (const p of sim.players) if (p !== att && p !== def) { p.x = -15 + p.slot; p.z = -10; }
  Object.assign(att, { x: 2, z: 0, vx: 0, vz: 0 }); sim.ball.owner = 6; Object.assign(sim.ball, { x: 2.4, z: 0 });
  Object.assign(def, { x: -0.5, z: 0, facing: 0 });
  sim.setInput(2, { tackle: true, sprint: true, mx: 1, mz: 0 }); step(1); sim.setInput(2, {});
  step(40);
  const slide = marks.find(m => m.kind === "slide");
  assert.ok(slide, `glissade marquée : ${JSON.stringify(marks)}`);
  assert.ok(slide.x > -1 && slide.x < 3 && Math.abs(slide.z) < 1, JSON.stringify(slide));
  // plongeon du gardien adverse (slot 5) vers −z dans sa surface
  const gk = sim.players[5]; Object.assign(gk, { x: 18.5, z: 0.5, vx: 0, vz: 0 }); gk.tackleCd = 0;
  sim.setInput(5, { tackle: true, mz: -1 }); step(1); sim.setInput(5, {});
  step(40);
  const dive = marks.find(m => m.kind === "dive");
  assert.ok(dive, `plongeon marqué : ${JSON.stringify(marks)}`);
  assert.ok(dive.x > 17 && dive.z < 0.5 && dive.dz === 1, JSON.stringify(dive));
  assert.equal(marks.filter(m => m.kind === "slide").length, 1, "une seule marque par glissade");
});

test("effacement lent : par paliers (texture renvoyée toutes les ~2 s, pas à chaque image), disparu après fadeSeconds", () => {
  const f = createScarField({ size: 256, fadeSeconds: 150, step: 3 });
  f.stamp({ x: 0, z: 0, len: 2, width: 0.6, depth: 1 }); f.markClean();
  const v0 = f.sample(0, 0);
  assert.equal(f.fade(1 / 60), false, "une image : aucun changement");
  assert.equal(f.dirty, false);
  let changes = 0;
  for (let t = 0; t < 10; t += 1 / 60) if (f.fade(1 / 60)) changes++;
  assert.ok(changes >= 4 && changes <= 6, `${changes} renvois en 10 s`);
  const v10 = f.sample(0, 0);
  assert.ok(v10 < v0 && v10 > v0 - 0.12, `10 s : ${v0.toFixed(3)} → ${v10.toFixed(3)} (lent)`);
  f.fade(60); assert.ok(f.sample(0, 0) > 0, "encore visible après 70 s");
  f.fade(100);
  assert.equal(f.sample(0, 0), 0);
  assert.equal(f.empty, true, "plus rien à effacer");
  f.markClean();
  assert.equal(f.fade(5), false, "champ vide : aucun travail ni renvoi");
});

test("dérapage : arrêt net ou crochet à pleine course seulement, une marque par joueur toutes les 6 s", () => {
  const d = createSkidDetector();
  // sprint à 8 m/s vers +x puis freinage (26 m/s²) jusqu'à l'arrêt, instantanés à 30 Hz
  let mark = null, t = 0;
  for (; t < 1; t += 1 / 30) d.check(1, t, 8, 0);
  for (let v = 8; v > -1 && !mark; v -= 26 / 30) { t += 1 / 30; mark = d.check(1, t, Math.max(0, v), 0); }
  assert.ok(mark, "freinage à pleine course");
  assert.deepEqual([mark.dx, mark.dz], [1, 0], "orientée dans le sens de la course");
  assert.equal(mark.depth, SCAR_KINDS.skid.depth);
  // crochet à 90° à pleine course, mais dans le délai de 6 s : rien ; après : marque
  assert.equal(d.check(1, t + 0.1, 0, 8), null);
  for (let u = 0; u < 0.5; u += 1 / 30) d.check(1, t + 6.2 + u, 8, 0);
  assert.ok(d.check(1, t + 6.75, 0.5, 7), "crochet");
  // course normale (6 m/s) et arrêt, ou léger changement de direction en sprint : rien
  const j = createSkidDetector(); let any = false, tt = 0;
  for (; tt < 1; tt += 1 / 30) j.check(2, tt, 6, 0);
  for (let v = 6; v >= 0; v -= 0.8) { tt += 1 / 30; any ||= !!j.check(2, tt, v, 0); }
  for (let u = 0; u < 1; u += 1 / 30) { tt += 1 / 30; any ||= !!j.check(2, tt, 8 * Math.cos(u * 0.6), 8 * Math.sin(u * 0.6)); }
  assert.equal(any, false);
  // horloge revenue en arrière (nouveau match) : historique oublié, aucune marque fantôme
  assert.equal(j.check(2, 0.1, 0, 0), null);
});

// ── Branchement dans le stade (graphe three sous Node, sans WebGL) ──
const anyProxy = () => new Proxy(function () {}, { get: (o, k) => (k === Symbol.toPrimitive ? () => 0 : k === "width" || k === "height" || k === "length" ? 0 : anyProxy()), apply: () => anyProxy(), set: () => true });
let createStadium;
before(async () => {
  globalThis.document ??= { createElement: () => ({ width: 0, height: 0, style: {}, getContext: () => anyProxy() }) };
  ({ createStadium } = await import("../src/three/visual/stadium.js"));
});

test("stade : textures d'usure et de cicatrices sur le terrain, marques posées puis effacées, renvoi au GPU seulement si changement", () => {
  for (const q of ["low", "high"]) {
    const st = createStadium(new THREE.Scene(), { quality: q });
    const { wear, scar, field, uniforms } = st.parts.turf;
    assert.equal(uniforms.uWear.value, wear); assert.equal(uniforms.uScar.value, scar);
    assert.equal(wear.image.width, 256);
    assert.equal(scar.image.width, q === "low" ? 256 : 512, `${q} : résolution des cicatrices`);
    assert.equal(st.parts.pitch.material.customProgramCacheKey(), "labPitch3");
    st.update(0.016, 1);
    const v0 = scar.version;
    st.update(0.016, 1.02);
    assert.equal(scar.version, v0, "aucune marque : texture inchangée");
    assert.equal(st.scar(slideScar(2, -3, 4, -3, 0)), true);
    assert.equal(st.scar({ x: 80, z: 0, len: 1, width: 0.3, depth: 1 }), false, "hors terrain");
    st.update(0.016, 1.04);
    assert.ok(scar.version > v0, "marque envoyée au GPU");
    assert.ok(field.sample(3, -3) > 0.4);
    // 3 min de jeu (temps réel) : la marque a disparu
    let ups = 0, prev = scar.version;
    for (let t = 1.04; t < 190; t += 0.5) { st.update(0.05, t); if (scar.version !== prev) { ups++; prev = scar.version; } }
    assert.equal(field.sample(3, -3), 0);
    assert.ok(ups > 20 && ups < 140, `${ups} renvois en 190 s (paliers d'effacement)`);
    st.dispose();
  }
});

// Revue de l'étape 5 : pendant le ralenti d'un but, une marque laissée APRÈS l'instant rejoué (sillon d'un tacle
// glissé) ne doit pas être déjà sur le gazon quand le ralenti montre la glissade : marques réversibles, retirées dans
// l'ordre inverse de la pose puis reposées.
test("marques réversibles : retirées exactement (même superposées), reposées ensuite ; nouveau match : gazon propre", () => {
  const f = createScarField({ size: 256 });
  const a = f.stampUndoable(slideScar(-2, 1, 1, 1, 0));
  const snapA = f.data.slice();
  const b = f.stampUndoable(slideScar(-1, 0.6, 2, 1.4, 0.2)); // recouvre en partie la première
  const c = f.stampUndoable(diveScar(0, 1.1, 1));
  assert.ok(a && b && c);
  assert.equal(f.stampUndoable({ x: 90, z: 0, len: 1 }), null, "hors terrain : pas de jeton");
  assert.ok(f.sample(0, 1) > snapA[0] / 255);
  f.restore(c); f.restore(b); // ralenti : les deux marques postérieures à l'instant rejoué sont retirées
  assert.deepEqual(f.data, snapA, "état exact d'avant leur pose");
  const b2 = f.stampUndoable(slideScar(-1, 0.6, 2, 1.4, 0.2)); // le ralenti atteint la glissade : reposée
  assert.ok(b2 && f.sample(1.5, 1.3) > 0.3);
  f.restore(b2); f.restore(a);
  assert.ok(f.data.every(v => v === 0), "tout retiré");
  // stade : jeton par marque, retrait, puis remise à zéro complète au début d'un nouveau match
  const st = createStadium(new THREE.Scene(), { quality: "low" });
  const { field } = st.parts.turf;
  const tok = st.scarUndoable(slideScar(2, -3, 4, -3, 0));
  assert.ok(tok && field.sample(3, -3) > 0.4);
  st.unscar(tok);
  assert.equal(field.sample(3, -3), 0);
  st.scar(slideScar(2, -3, 4, -3, 0));
  st.resetMatch();
  assert.equal(field.sample(3, -3), 0, "revanche : gazon sans les marques du match précédent");
  st.dispose();
});
