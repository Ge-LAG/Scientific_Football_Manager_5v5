// W-057 A5 / A8 : traînée du ballon — bande unique tournée vers la caméra, effilée, codée par type de frappe
// (enveloppée dorée, puissante rouge-orangé, passe parfaite cyan) ; classement des frappes et durée du style.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { TRAIL_STYLES, TRAIL_KINDS, classifyShot, classifyPass, createTrailStyler, shotContext, POWER_CHARGE } from "../src/three/render/trailStyle.js";
import { ArenaSim } from "../shared/action/sim.js";
import { ALL_POWER_UPS } from "../shared/data/content.js";

const hue = hex => { const c = new THREE.Color(hex), o = {}; c.getHSL(o, THREE.SRGBColorSpace); return o.h * 360; };

test("couleurs : enveloppée dorée, puissante rouge-orangé, passe parfaite cyan, neutre bleu pâle — toutes distinctes", () => {
  assert.deepEqual([...TRAIL_KINDS].sort(), ["curl", "perfectPass", "plain", "power"]);
  const h = Object.fromEntries(TRAIL_KINDS.map(k => [k, hue(TRAIL_STYLES[k].color)]));
  assert.ok(h.curl >= 38 && h.curl <= 52, `or ${h.curl}`);
  assert.ok(h.power >= 5 && h.power <= 25, `rouge-orangé ${h.power}`);
  assert.ok(h.perfectPass >= 175 && h.perfectPass <= 195, `cyan ${h.perfectPass}`);
  // les traînées « codées » s'allument plus tôt que la traînée neutre (passe parfaite visible aux vitesses de passe)
  for (const k of ["curl", "power", "perfectPass"]) assert.ok(TRAIL_STYLES[k].min < TRAIL_STYLES.plain.min && TRAIL_STYLES[k].hdr > TRAIL_STYLES.plain.hdr, k);
  assert.ok(TRAIL_STYLES.perfectPass.min <= 5, "passe de 8 m/s visible");
  assert.ok(TRAIL_STYLES.power.width > TRAIL_STYLES.plain.width, "comète plus large");
});

test("classement des tirs : power-up enveloppé ou puissant, sinon charge juste avant le départ, sinon vitesse annoncée", () => {
  assert.equal(classifyShot({ effects: ["curlShot"], charge: 0.3 }), "curl");
  assert.equal(classifyShot({ effects: ["powerShot"], charge: 0.2 }), "power");
  assert.equal(classifyShot({ effects: ["powerShot", "curlShot"] }), "curl", "la torsade prime (frappe enveloppée)");
  assert.equal(classifyShot({ charge: POWER_CHARGE }), "power");
  assert.equal(classifyShot({ charge: 0.6, power: 29 }), "plain", "la charge connue prime sur la vitesse");
  assert.equal(classifyShot({ charge: null, power: 29 }), "power", "tir de bot (charge inconnue) très appuyé");
  assert.equal(classifyShot({ charge: 0, power: 18 }), "plain");
  assert.equal(classifyShot({ effects: ["speedBoost"], power: 20 }), "plain");
  assert.equal(classifyShot(), "plain");
  assert.equal(classifyPass({ effects: ["perfectPass"] }), "perfectPass");
  assert.equal(classifyPass({ effects: ["passBoost"] }), null);
  // les effets reconnus existent bien parmi les power-ups du jeu (Arène et Manager)
  const effects = new Set(ALL_POWER_UPS.map(u => u.arena?.effect));
  for (const e of ["curlShot", "powerShot", "perfectPass"]) assert.ok(effects.has(e), e);
});

// Match réel de la simulation, flux d'instantanés reproduit comme la salle (2 pas sur 3, et chaque pas qui porte un
// événement) : le style est déduit au temps du tir, comme dans la vue (temps de l'instantané porteur)
const IDS = ["djilani", "lucien", "thibault", "joffrey", "loic", "patrice", "roland", "theo", "aurelien", "mederic"];
function shootWith({ pu = false, holdTicks = 3 } = {}) {
  const sim = new ArenaSim({ slots: IDS.map(c => ({ charId: c, loadout: c === "loic" ? ["pu_physique_meca_magnus"] : undefined })), seed: 3, halfSeconds: 60 });
  sim.phase = "play";
  const loic = sim.players[4];
  for (const p of sim.players) if (p !== loic) { p.x = -15; p.z = p.slot - 5; }
  Object.assign(loic, { x: 8, z: 0, facing: 0 }); sim.ball.owner = 4; Object.assign(sim.ball, { x: 8.5, z: 0 });
  const buffer = []; let n = 0, sent = 0, shot = null;
  const step = inp => {
    sim.setInput(4, { aim: 0, ...inp }); sim.step();
    const ev = sim.events.slice(sent); sent = sim.events.length;
    if (ev.length || n++ % 3 !== 2) { const snap = sim.snapshot(); buffer.push(snap); const e = ev.find(x => x.type === "SHOT"); if (e) shot = { ev: e, t: snap.t }; }
  };
  if (pu) { step({ pu: true }); step({}); }
  for (let i = 0; i < holdTicks; i++) step({ shoot: true });
  for (let i = 0; i < 4 && !shot; i++) step({ shoot: false });
  assert.ok(shot, "tir émis");
  const effectsOf = (slot, P) => { const m = P?.[12] || 0; return sim.players[slot].pus.filter((u, k) => m & (1 << k)).map(u => u.def.arena.effect); };
  const ctx = shotContext(buffer, shot.ev.slot, shot.t, effectsOf);
  return { ctx, kind: classifyShot({ ...ctx, power: shot.ev.power }) };
}

test("tirs réels : power-up d'effet enroulé → spirale dorée ; tir chargé à fond → comète ; tir bref → neutre", () => {
  const curl = shootWith({ pu: true, holdTicks: 4 });
  assert.ok(curl.ctx.effects.includes("curlShot"), `effets vus : ${curl.ctx.effects}`);
  assert.equal(curl.kind, "curl");
  const full = shootWith({ holdTicks: 80 });
  assert.ok(full.ctx.charge >= POWER_CHARGE, `charge ${full.ctx.charge}`);
  assert.equal(full.kind, "power");
  const tap = shootWith({ holdTicks: 3 });
  assert.ok(tap.ctx.charge > 0 && tap.ctx.charge < 0.5, `charge ${tap.ctx.charge}`);
  assert.equal(tap.kind, "plain");
  // tampon vide ou tireur inconnu : rien de connu, repli sur la vitesse
  assert.deepEqual(shotContext([], 4, 1, () => []), { effects: [], charge: null });
});

test("durée du style : jusqu'à la reprise du ballon (après un court délai) ou un ballon resté lent", () => {
  const s = createTrailStyler({ grace: 0.3, hold: 0.6, slow: 3.5 });
  assert.equal(s.kind, "plain");
  assert.equal(s.kick("power"), "power");
  // à l'instant du contact, le tireur est encore porteur dans l'image affichée : style conservé
  assert.equal(s.update(0.1, { speed: 25, owned: true }), "power");
  for (let i = 0; i < 20; i++) assert.equal(s.update(0.05, { speed: 20, owned: false }), "power", "en vol");
  assert.equal(s.update(0.05, { speed: 12, owned: true }), "plain", "repris par le gardien");
  s.kick("curl");
  for (let i = 0; i < 10; i++) s.update(0.05, { speed: 2, owned: false });
  assert.equal(s.kind, "curl", "lent depuis 0,5 s (dont 0,3 s de délai) : encore");
  for (let i = 0; i < 12; i++) s.update(0.05, { speed: 2, owned: false });
  assert.equal(s.kind, "plain", "lent plus de 0,6 s : neutre");
  assert.equal(s.kick("inconnu"), "plain");
  s.kick("perfectPass"); s.reset(); assert.equal(s.kind, "plain");
});

// ── Ballon (graphe three sous Node) ──
const anyProxy = () => new Proxy(function () {}, { get: (o, k) => (k === Symbol.toPrimitive ? () => 0 : k === "width" || k === "height" || k === "length" ? 0 : anyProxy()), apply: () => anyProxy(), set: () => true });
let createBall, TRAIL_N;
before(async () => {
  globalThis.document ??= { createElement: () => ({ width: 0, height: 0, style: {}, getContext: () => anyProxy() }) };
  ({ createBall, TRAIL_N } = await import("../src/three/visual/ball.js"));
});
const strip = b => b.trail.getObjectByName("ballTrailStrip");
// vol en ligne droite (vx, vz) pendant `secs`, 60 images/s
function fly(b, { x = 0, z = 0, vx = 20, vz = 0, secs = 0.6, owned = false } = {}) {
  const dt = 1 / 60;
  for (let t = 0; t <= secs; t += dt) { x += vx * dt; z += vz * dt; b.update({ x, y: 0.4, z }, { x: vx, y: 0, z: vz }, dt, { owned }); }
  return { x, z };
}

test("bande unique (un appel) : 2 sommets par point, effilée de la tête (u = 0) à la queue (u = 1), orientée selon la trajectoire", () => {
  const b = createBall({ quality: "low" });
  const m = strip(b);
  assert.ok(m && m.material.isShaderMaterial, "matériau de bande");
  assert.equal(m.material.blending, THREE.AdditiveBlending);
  const g = m.geometry;
  assert.equal(g.attributes.position.count, TRAIL_N * 2);
  assert.equal(g.index.count / 3, (TRAIL_N - 1) * 2, "deux fois moins de triangles que l'ancien ruban croisé");
  const side = g.attributes.aSide.array, u = g.attributes.aU.array;
  for (let i = 0; i < TRAIL_N; i++) { assert.deepEqual([side[2 * i], side[2 * i + 1]], [1, -1]); assert.equal(u[2 * i], Math.fround(i / (TRAIL_N - 1))); }
  assert.equal(m.visible, false, "ballon arrêté : rien");
  fly(b, { vx: 20, vz: 0 });
  assert.equal(m.visible, true, "tir à 20 m/s : visible");
  const P = g.attributes.position.array, D = g.attributes.aDir.array;
  // la paire de sommets d'un point partage la même position (l'écartement est fait face à la caméra, dans le shader)
  for (let i = 0; i < TRAIL_N; i++) for (let c = 0; c < 3; c++) assert.equal(P[i * 6 + c], P[i * 6 + 3 + c]);
  // directions : unitaires, vers la tête (+x)
  for (let i = 0; i < TRAIL_N; i++) { const d = [D[i * 6], D[i * 6 + 1], D[i * 6 + 2]]; assert.ok(Math.abs(Math.hypot(...d) - 1) < 1e-5); assert.ok(d[0] > 0.99, `point ${i} : ${d}`); }
  assert.ok(P[0] > P[(TRAIL_N - 1) * 6], "la tête est en avant de la queue");
  b.dispose();
});

test("style de frappe : couleur et intensité de la bande, repris → neutre ; halo de power-up sur la traînée neutre seulement", () => {
  const b = createBall({ quality: "high" });
  const U = strip(b).material.uniforms;
  b.setTrailStyle("power");
  let at = fly(b, { vx: 22, vz: 3 });
  assert.equal(b.trailInfo.kind, "power");
  assert.equal(b.trailInfo.color, new THREE.Color(TRAIL_STYLES.power.color).getHexString().replace(/^/, "#"));
  assert.ok(U.uColor.value.equals(new THREE.Color(TRAIL_STYLES.power.color)));
  assert.ok(U.uIntensity.value > 1.5, `comète HDR ${U.uIntensity.value}`);
  assert.equal(U.uHot.value, TRAIL_STYLES.power.hot);
  // repris par un joueur : neutre ; le halo d'un power-up colore alors la traînée neutre
  at = fly(b, { ...at, vx: 6, vz: 0, secs: 0.5, owned: true });
  assert.equal(b.trailKind, "plain");
  b.setGlow("#39FF14");
  fly(b, { ...at, vx: 18, vz: 0, secs: 0.4 });
  assert.equal(b.trailInfo.color, "#39ff14");
  // passe parfaite : cyan, déjà visible à 8 m/s (la neutre ne l'est pas encore)
  b.setGlow(null);
  const c = createBall({ quality: "low" });
  c.setTrailStyle("perfectPass"); fly(c, { vx: 8, secs: 0.5 });
  assert.equal(strip(c).visible, true);
  assert.equal(c.trailInfo.color, "#00f0ff");
  const d = createBall({ quality: "low" }); fly(d, { vx: 8, secs: 0.5 });
  assert.equal(strip(d).visible, false, "neutre à 8 m/s : invisible");
  for (const x of [b, c, d]) x.dispose();
});

test("longueur ≈ vitesse × durée du style, indépendante de la cadence d'affichage ; deux fois plus longue au ralenti", () => {
  const len = ({ replay = false, fps = 60, kind = "plain" } = {}) => {
    const b = createBall({ quality: "low" }); b.setReplay(replay); b.setTrailStyle(kind);
    const dt = 1 / fps; let x = 0;
    for (let t = 0; t <= 1.2; t += dt) { x += 20 * dt; b.update({ x, y: 0.4, z: 0 }, { x: 20, y: 0, z: 0 }, dt); }
    const P = strip(b).geometry.attributes.position.array; const L = P[0] - P[(TRAIL_N - 1) * 6]; b.dispose(); return L;
  };
  const live = len();
  assert.ok(Math.abs(live - 20 * TRAIL_STYLES.plain.time) < 0.25, `${live.toFixed(2)} m à 20 m/s`);
  const slowFps = len({ fps: 12 });
  assert.ok(Math.abs(slowFps - live) < 0.4, `12 i/s : ${slowFps.toFixed(2)} m vs ${live.toFixed(2)} m`);
  const replay = len({ replay: true });
  assert.ok(replay > live * 1.8 && replay < live * 2.2, `ralenti ${replay.toFixed(2)} m`);
  const hiHz = len({ replay: true, fps: 240 });
  assert.ok(Math.abs(hiHz - replay) < 0.4, `écran 240 Hz, ralenti : ${hiHz.toFixed(2)} m (historique suffisant)`);
  assert.ok(len({ kind: "curl" }) > live * 1.3, "frappe enveloppée : traînée plus longue (la courbe se voit)");
});
