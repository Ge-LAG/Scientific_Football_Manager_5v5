// L'Arène du Labo : terrain stylisé (tonte, grain, lignes lumineuses), cage de verre à reflets, buts à filets souples,
// tribunes + foule animée (ola, variété d'attitudes, flashs), néons HDR pour le bloom, tours d'éclairage à faisceaux,
// bandeaux LED défilants, écran géant. Qualité réglable à chaud via setQuality().
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { NEON, rng, makeCanvas, canvasTexture, fadeTexture, glowTexture, disposeTree } from "./util.js";
import { normLevel, atLeast } from "../render/quality.js";
import { createCrowd } from "./crowd.js";
import { CAPACITY } from "./crowdLayout.js";
import { createCrowdDirector } from "./crowdReactions.js";
import { buildDressing, dressingPlaces } from "./dressing.js";
import { JUMBO, drawJumbotron, jumboKey } from "./jumbotron.js";
import { createEnvironment } from "./environment.js";
import { buildWearMask, createScarField } from "./turf.js";
import { FIELD, PEN_D } from "../../../shared/action/sim.js";
import { brandOf, drawLedRibbon, drawGoalBanner, drawCentreDecal } from "./brandTextures.js";

const HL = FIELD.HX, HW = FIELD.HZ;           // demi-longueur / demi-largeur du terrain (simulation)
const GOAL_HW = FIELD.GOAL_HW, GOAL_H = FIELD.GOAL_H, GOAL_D = FIELD.GOAL_D;
const WALL_H = 4;
const ROWS = 7, ROW_D = 0.9, ROW_RISE = 0.5, ROW_H0 = 0.9;
// intensités HDR (> 1 = capté par le bloom) : LEDs électriques et lignes plus nettes sur stade nocturne contrasté
const HDR = { strip: 2.75, team: 2.05, lamp: 4.8, led: 1.85, screen: 1.35, lines: 0.85 };
const FLASHES = { low: 0, medium: 140, high: 260, ultra: 360 };
const SHADOW = { high: [2048, 2.5], ultra: [3072, 3.5] };
const WEAR_SIZE = 256; // masque d'usure du gazon (texels)

const UP = new THREE.Vector3(0, 1, 0);

// ───────────────────────── Fragments GLSL partagés ─────────────────────────

const GLSL_NOISE = /* glsl */`
  float labH21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float labNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(labH21(i), labH21(i + vec2(1.0, 0.0)), f.x), mix(labH21(i + vec2(0.0, 1.0)), labH21(i + vec2(1.0, 1.0)), f.x), f.y);
  }`;

// ───────────────────────── Textures générées ─────────────────────────

// points peints (centre et penalties à PEN_D de la ligne de but, comme dans la simulation : B14) et rayon de l'arc
export const PITCH_SPOTS = [0, -(HL - PEN_D), HL - PEN_D];
const PEN_ARC = 2.4;

// Lignes du terrain (texture de base : alpha = couverture ; texture émissive : halo) et emblème du rond central
function drawMarkings(g, s, glow, brand) {
  const X = x => (x + HL) * s, Z = z => (z + HW) * s;
  const shapes = () => {
    g.beginPath();
    g.rect(X(-HL + 0.12), Z(-HW + 0.12), (2 * HL - 0.24) * s, (2 * HW - 0.24) * s);
    g.moveTo(X(0), Z(-HW)); g.lineTo(X(0), Z(HW));
    g.moveTo(X(3), Z(0)); g.arc(X(0), Z(0), 3 * s, 0, Math.PI * 2);
    for (const side of [-1, 1]) {
      const gx = side * HL, px = side * (HL - FIELD.BOX_D);
      g.moveTo(X(gx), Z(-FIELD.BOX_HW)); g.lineTo(X(px), Z(-FIELD.BOX_HW)); g.lineTo(X(px), Z(FIELD.BOX_HW)); g.lineTo(X(gx), Z(FIELD.BOX_HW));
      const sx = side * (HL - 2);
      g.moveTo(X(gx), Z(-3.5)); g.lineTo(X(sx), Z(-3.5)); g.lineTo(X(sx), Z(3.5)); g.lineTo(X(gx), Z(3.5));
      // arc de la surface : centré sur le point de penalty de la simulation (PEN_D, B14) ; seule la partie hors de
      // la surface est tracée
      const cx = side * (HL - PEN_D), r = PEN_ARC, h = Math.acos(Math.min(1, (FIELD.BOX_D - PEN_D) / r));
      const a0 = side > 0 ? Math.PI - h : -h, a1 = side > 0 ? Math.PI + h : h;
      g.moveTo(X(cx) + Math.cos(a0) * r * s, Z(0) + Math.sin(a0) * r * s);
      g.arc(X(cx), Z(0), r * s, a0, a1, false);
    }
    for (const cx of [-HL, HL]) for (const cz of [-HW, HW]) {
      const a = Math.atan2(-cz, -cx);
      g.moveTo(X(cx) + Math.cos(a - Math.PI / 4) * 0.7 * s, Z(cz) + Math.sin(a - Math.PI / 4) * 0.7 * s);
      g.arc(X(cx), Z(cz), 0.7 * s, a - Math.PI / 4, a + Math.PI / 4);
    }
    g.stroke();
    g.beginPath();
    for (const x of PITCH_SPOTS) { g.moveTo(X(x) + 0.16 * s, Z(0)); g.arc(X(x), Z(0), 0.16 * s, 0, Math.PI * 2); }
    g.fill();
  };
  g.save();
  g.lineCap = "round"; g.lineJoin = "round";
  // halo cyan
  g.strokeStyle = glow ? "rgba(0,240,255,0.4)" : "rgba(0,240,255,0.22)"; g.fillStyle = g.strokeStyle;
  g.lineWidth = 0.2 * s; g.shadowColor = NEON.cyan; g.shadowBlur = (glow ? 0.6 : 0.35) * s;
  shapes();
  // cœur blanc net
  g.shadowBlur = 0.12 * s; g.shadowColor = "#bffcff";
  g.strokeStyle = "rgba(242,255,255,0.98)"; g.fillStyle = "rgba(242,255,255,0.98)";
  g.lineWidth = 0.1 * s;
  shapes();
  g.restore();
  // emblème Pro Scientific Soccer peint dans le rond central (brandTextures.js), droit pour la caméra télé (z > 0)
  g.save(); g.shadowBlur = 0;
  drawCentreDecal(g, X(0), Z(0), CENTRE_MARK_M * s, { glow, brand });
  g.restore();
}
const CENTRE_MARK_M = 3.4; // côté de l'emblème du rond central (m) ; rond central : rayon 3 m

function pitchTextures(q, brand) {
  const W = q === "low" ? 1024 : 2048, H = Math.round(W * 0.6), s = W / (2 * HL);
  const base = makeCanvas(W, H), g = base.getContext("2d");
  const emi = makeCanvas(W, H), e = emi.getContext("2d");
  const paint = b => {
    g.clearRect(0, 0, W, H);
    drawMarkings(g, s, false, b);
    e.fillStyle = "#000"; e.fillRect(0, 0, W, H);
    drawMarkings(e, s, true, b);
  };
  paint(brand);
  const map = canvasTexture(base, { aniso: 8 }), emissiveMap = canvasTexture(emi, { aniso: 8 });
  // nouvelle marque injectée (setBrandDrawer) : terrain repeint, textures renvoyées au GPU
  return { map, emissiveMap, repaint: b => { paint(b); map.needsUpdate = true; emissiveMap.needsUpdate = true; } };
}

function apronTexture() {
  const c = makeCanvas(256, 256), g = c.getContext("2d");
  g.fillStyle = "#08080f"; g.fillRect(0, 0, 256, 256);
  g.strokeStyle = "rgba(139,92,246,0.3)"; g.lineWidth = 2; g.strokeRect(1, 1, 254, 254);
  g.strokeStyle = "rgba(139,92,246,0.1)"; g.lineWidth = 1;
  g.beginPath(); g.moveTo(128, 0); g.lineTo(128, 256); g.moveTo(0, 128); g.lineTo(256, 128); g.stroke();
  const t = canvasTexture(c, { aniso: 8 });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function hexGrid(g, W, H, r) {
  const hw = Math.sqrt(3) * r, vh = 1.5 * r;
  g.beginPath();
  for (let row = 0, y = 0; y < H + r * 2; row++, y += vh) {
    for (let x = (row % 2) * hw / 2; x < W + hw; x += hw) {
      for (let k = 0; k <= 6; k++) {
        const a = Math.PI / 6 + (k * Math.PI) / 3, px = x + r * Math.cos(a), py = y + r * Math.sin(a);
        if (k === 0) g.moveTo(px, py); else g.lineTo(px, py);
      }
    }
  }
  g.stroke();
}

function glassTexture() {
  const c = makeCanvas(256, 256), g = c.getContext("2d");
  const gr = g.createLinearGradient(0, 0, 0, 256);
  gr.addColorStop(0, "rgba(160,235,255,0.24)"); gr.addColorStop(0.07, "rgba(160,235,255,0.07)");
  gr.addColorStop(0.5, "rgba(160,235,255,0.02)"); gr.addColorStop(0.9, "rgba(160,235,255,0.08)");
  gr.addColorStop(1, "rgba(160,235,255,0.3)");
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  g.strokeStyle = "rgba(160,235,255,0.045)"; g.lineWidth = 1;
  hexGrid(g, 256, 256, 18);
  g.fillStyle = "rgba(255,255,255,0.04)";
  g.beginPath(); g.moveTo(40, 0); g.lineTo(90, 0); g.lineTo(30, 256); g.lineTo(-20, 256); g.fill();
  const t = canvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

// Bandeau LED défilant : marque Pro Scientific Soccer et formules dans la langue de l'interface (brandTextures.js) ;
// redessiné sur place (changement de langue ou de marque), la texture est seulement renvoyée au GPU
function ledTexture(labels, brand) {
  const W = 2048, H = 128, c = makeCanvas(W, H), g = c.getContext("2d");
  const t = canvasTexture(c, { aniso: 8 });
  t.wrapS = THREE.RepeatWrapping;
  t.userData.draw = (l, b) => { t.userData.info = drawLedRibbon(g, W, H, { labels: l, brand: b }); t.needsUpdate = true; };
  t.userData.draw(labels, brand);
  return t;
}

// Message « BUT ! » blanc (teinté par le shader à la couleur de l'équipe), dans la langue de l'interface
function goalLedTexture(label) {
  const W = 1024, H = 128, c = makeCanvas(W, H), g = c.getContext("2d");
  const t = canvasTexture(c, { aniso: 8 });
  t.wrapS = THREE.RepeatWrapping;
  t.userData.draw = l => { t.userData.texts = drawGoalBanner(g, W, H, l); t.needsUpdate = true; };
  t.userData.draw(label);
  return t;
}

function lampTexture() {
  const W = 256, H = 128, c = makeCanvas(W, H), g = c.getContext("2d");
  g.fillStyle = "#0b0b12"; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) {
    const x = 24 + i * 41.5, y = 22 + j * 42;
    const rg = g.createRadialGradient(x, y, 0, x, y, 19);
    rg.addColorStop(0, "#ffffff"); rg.addColorStop(0.5, "#e4f9ff"); rg.addColorStop(1, "rgba(120,220,255,0)");
    g.fillStyle = rg; g.beginPath(); g.arc(x, y, 19, 0, Math.PI * 2); g.fill();
  }
  return canvasTexture(c);
}

function skyTexture() {
  const c = makeCanvas(4, 256), g = c.getContext("2d");
  const gr = g.createLinearGradient(0, 0, 0, 256);
  gr.addColorStop(0, "#040409"); gr.addColorStop(0.4, "#07071c"); gr.addColorStop(0.49, "#1b0d38");
  gr.addColorStop(0.53, "#0d0a26"); gr.addColorStop(0.6, "#06061a"); gr.addColorStop(1, "#050508");
  g.fillStyle = gr; g.fillRect(0, 0, 4, 256);
  return canvasTexture(c);
}

// Maille de filet en losanges (alpha), répétée
function netTexture() {
  const S = 64, c = makeCanvas(S, S), g = c.getContext("2d");
  g.clearRect(0, 0, S, S);
  g.strokeStyle = "rgba(255,255,255,1)"; g.lineWidth = 3.2; g.lineCap = "square";
  g.beginPath();
  g.moveTo(0, S / 2); g.lineTo(S / 2, 0); g.lineTo(S, S / 2); g.lineTo(S / 2, S); g.closePath();
  g.stroke();
  const t = canvasTexture(c, { aniso: 4 });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// ───────────────────────── Aides géométriques ─────────────────────────

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);
const Z_AXIS = new THREE.Vector3(0, 0, 1);

function colorize(geo, color) {
  const c = new THREE.Color(color), n = geo.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  geo.setAttribute("color", new THREE.BufferAttribute(a, 3));
  return geo;
}

// Barre (boîte) entre deux points
function bar(a, b, t, color) {
  const dir = _v.subVectors(b, a), len = dir.length();
  const geo = new THREE.BoxGeometry(t, t, len);
  _q.setFromUnitVectors(Z_AXIS, dir.normalize());
  _m.compose(new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5), _q, _s);
  geo.applyMatrix4(_m);
  return color ? colorize(geo, color) : geo;
}

// Plan orienté (normale donnée), largeur le long de cross(up, normal)
function planeFacing(w, h, center, normal, uvScaleX = 1, uvRange = null, segW = 1, segH = 1) {
  const geo = new THREE.PlaneGeometry(w, h, segW, segH);
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setX(i, uv.getX(i) * uvScaleX);
    if (uvRange) uv.setY(i, uvRange[0] + uv.getY(i) * (uvRange[1] - uvRange[0]));
  }
  const n = normal.clone().normalize();
  const xAxis = new THREE.Vector3().crossVectors(UP, n);
  if (xAxis.lengthSq() < 1e-6) xAxis.set(1, 0, 0); else xAxis.normalize();
  const yAxis = new THREE.Vector3().crossVectors(n, xAxis).normalize();
  _m.makeBasis(xAxis, yAxis, n).setPosition(center);
  geo.applyMatrix4(_m);
  return geo;
}

function V(x, y, z) { return new THREE.Vector3(x, y, z); }

// Matériau émissif HDR (néons) : couleurs par sommet × intensité
function neonMaterial(k) {
  return new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(k, k, k) });
}

// Panneau LED / écran : défilement, grille de diodes estompée au loin, mode « BUT ! » teinté
function ledMaterial(map, goalMap, { grid, bright, goalRepeat = 1 }) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: map }, uGoalMap: { value: goalMap }, uOffset: { value: 0 }, uGoalOffset: { value: 0 },
      uGoal: { value: 0 }, uGoalColor: { value: new THREE.Color(1, 1, 1) }, uBright: { value: bright },
      uGrid: { value: new THREE.Vector2(grid[0], grid[1]) }, uTime: { value: 0 }, uGoalRepeat: { value: goalRepeat },
    },
    vertexShader: /* glsl */`
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap, uGoalMap;
      uniform float uOffset, uGoalOffset, uGoal, uBright, uTime, uGoalRepeat;
      uniform vec3 uGoalColor; uniform vec2 uGrid;
      varying vec2 vUv;
      void main() {
        vec3 a = texture2D(uMap, vec2(vUv.x + uOffset, vUv.y)).rgb;
        vec3 gt = texture2D(uGoalMap, vec2(vUv.x * uGoalRepeat + uGoalOffset, vUv.y)).rgb;
        float blink = 0.72 + 0.28 * step(0.5, fract(uTime * 2.5));
        vec3 g = gt * uGoalColor * blink * 1.6 + uGoalColor * 0.07;
        vec3 col = mix(a, g, uGoal);
        vec2 cell = vUv * uGrid;
        float fw = max(fwidth(cell.x), fwidth(cell.y));
        float amt = 1.0 - smoothstep(0.22, 0.6, fw);
        vec2 f = fract(cell) - 0.5;
        float dotm = 1.0 - smoothstep(0.28, 0.52, length(f));
        col *= mix(1.0, 0.3 + 0.95 * dotm, amt);
        gl_FragColor = vec4(col * uBright, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

// ───────────────────────── Stade ─────────────────────────

// brand : dessinateurs de la marque (brandTextures.js brandOf : fonction = emblème seul, objet { mark, wordmark, lockup }) ;
// par défaut le logo Pro Scientific Soccer (ruban LED, rond central, écran géant)
export function createStadium(scene, { quality = "high", homeColor = NEON.coral, awayColor = NEON.cyan, renderer = null, labels = null, brand: brandIn = null } = {}) {
  let brand = brandOf(brandIn);
  let q = normLevel(quality);
  const q0 = q; // niveau initial : décide des options fixes (jamais modifiées ensuite → aucune recompilation)
  const group = new THREE.Group();
  group.name = "stadium";
  const parts = {};
  const extraTex = [];   // textures référencées par des uniforms (libérées à la main)
  const prevFog = scene.fog, prevBg = scene.background;
  scene.background = new THREE.Color(NEON.bg);
  scene.fog = new THREE.Fog(NEON.bg, 70, 190);

  const stripGeos = [];   // barres néon fusionnées (couleurs par sommet)
  const addStrip = g => stripGeos.push(g);
  const clockU = { value: 0 };  // horloge partagée par les shaders du stade
  // habillage (auvents, anneau LED, bancs, photographes, drapeaux de coin) : fusionné dans les maillages existants
  const dress = buildDressing({ HL, HW, neon: NEON });
  const places = dressingPlaces({ HL, HW });
  for (const g of dress.neon) addStrip(g);

  // ── Terrain : gazon procédural (A5) ──
  // Bandes de tonte à lustre anisotrope (les brins de deux bandes voisines sont couchés en sens opposés : clair et
  // sombre s'inversent selon l'angle de vue, comme une vraie pelouse), grain fin, masque d'usure (embouchures des buts,
  // points de penalty, rond central) et cicatrices dynamiques (tacles glissés, plongeons, dérapages) qui s'estompent.
  const { map: pitchMap, emissiveMap: pitchEmi, repaint: repaintPitch } = pitchTextures(q, brand);
  const wearTex = new THREE.DataTexture(buildWearMask(WEAR_SIZE), WEAR_SIZE, WEAR_SIZE, THREE.RedFormat, THREE.UnsignedByteType);
  const scars = createScarField({ size: q === "low" ? 256 : 512 });
  const scarTex = new THREE.DataTexture(scars.data, scars.size, scars.size, THREE.RedFormat, THREE.UnsignedByteType);
  for (const t of [wearTex, scarTex]) { t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.generateMipmaps = false; t.needsUpdate = true; }
  extraTex.push(wearTex, scarTex);
  const pitchU = {
    uTime: clockU, uDetail: { value: q === "low" ? 0 : 1 },
    uGrassA: { value: new THREE.Color("#1a7d4f") }, uGrassB: { value: new THREE.Color("#0f5a3a") },
    uPulse: { value: 0 }, uPulseColor: { value: new THREE.Color(NEON.cyan) }, uScan: { value: 1 },
    uWear: { value: wearTex }, uScar: { value: scarTex },
    // lustre : direction de la lumière principale (comme le soleil de la scène), teinte et intensité
    uSheenDir: { value: new THREE.Vector3(15, 26, 16).normalize() }, uSheenTint: { value: new THREE.Color("#d8f5b0") }, uSheen: { value: 0.22 },
  };
  const pitchMat = new THREE.MeshStandardMaterial({
    map: pitchMap, emissiveMap: pitchEmi, emissive: 0xffffff, emissiveIntensity: HDR.lines,
    roughness: 0.86, metalness: 0.0,
  });
  pitchMat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, pitchU);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vLabW;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvLabW = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>
        varying vec3 vLabW;
        uniform float uTime, uDetail, uPulse, uScan, uSheen;
        uniform vec3 uGrassA, uGrassB, uPulseColor, uSheenDir, uSheenTint;
        uniform sampler2D uWear, uScar;
        ${GLSL_NOISE}
        // distance au bord d'une cellule hexagonale (0 sur l'arête)
        float labHex(vec2 p) {
          const vec2 s = vec2(1.0, 1.7320508);
          vec4 hc = floor(vec4(p, p - vec2(0.5, 1.0)) / s.xyxy) + 0.5;
          vec4 h = vec4(p - hc.xy * s, p - (hc.zw + 0.5) * s);
          vec2 q = dot(h.xy, h.xy) < dot(h.zw, h.zw) ? h.xy : h.zw;
          q = abs(q);
          return 0.5 - max(dot(q, s * 0.5), q.x);
        }
        // w : position au sol (x, z) ; sheenK : poids du lustre anisotrope (nul sur la terre et l'herbe pelée)
        vec3 labGrass(vec2 w, out float sheenK) {
          vec2 puv = vec2((w.x + ${HL.toFixed(1)}) / ${(2 * HL).toFixed(1)}, (w.y + ${HW.toFixed(1)}) / ${(2 * HW).toFixed(1)});
          float wear = texture2D(uWear, puv).r;
          float scar = texture2D(uScar, puv).r;
          // bandes de tonte de 4 m le long de x (la tondeuse roule en z) + damier discret (z)
          float sx = w.x * 0.125, fwx = max(fwidth(sx) * 2.0, 1e-4);
          float bx = smoothstep(0.5 - fwx, 0.5 + fwx, abs(fract(sx + 0.25) - 0.5) * 2.0);
          float sz = w.y * 0.125, fwz = max(fwidth(sz) * 2.0, 1e-4);
          float bz = smoothstep(0.5 - fwz, 0.5 + fwz, abs(fract(sz + 0.25) - 0.5) * 2.0);
          float par = bx * 2.0 - 1.0; // sens de couchage des brins de la bande (±z)
          // vue : brins couchés vers la caméra = pointes sombres, couchés à l'opposé = faces claires ; l'effet s'inverse
          // de part et d'autre de la caméra et s'affaiblit quand on regarde dans l'axe des bandes (le long de x)
          vec3 V = normalize(cameraPosition - vec3(w.x, 0.0, w.y));
          float hz = V.z / max(length(V.xz), 1e-3);
          float graze = 1.0 - V.y;
          float flip = -clamp(hz * 3.0, -1.0, 1.0);
          float amt = (0.42 + 0.58 * abs(hz)) * (0.72 + 0.28 * graze);
          float tone = 0.5 + 0.5 * par * flip * amt * (1.0 - 0.65 * wear);
          vec3 c = mix(uGrassB, uGrassA, tone * 0.85 + bz * 0.15);
          // variations lentes (teinte) + grain fin estompé au loin
          float big = labNoise(w * 0.16);
          c *= vec3(0.94 + 0.1 * big, 0.95 + 0.08 * big, 0.97);
          if (uDetail > 0.5) {
            vec2 gp = w * 9.0;
            float fade = 1.0 - smoothstep(0.35, 1.2, fwidth(gp.x) + fwidth(gp.y));
            float n = labNoise(gp) * 0.6 + labNoise(gp * 2.7 + 3.1) * 0.4;
            c *= 1.0 + (n - 0.5) * 0.26 * fade;
          }
          // usure : herbe pâle et sèche, plaques de terre dans les zones les plus piétinées
          // bruit des plaques (seulement là où il y a de l'usure ou des marques : coût nul sur l'herbe neuve ; pas en
          // « low » : bords lisses, ~0,12 ms de GPU par image en moins sur Iris Xe, mesure de l'étape 6)
          float patchN = 0.5;
          if (uDetail > 0.5 && (wear > 0.2 || scar > 0.004)) patchN = labNoise(w * 1.9) * 0.65 + labNoise(w * 5.3 + 7.0) * 0.35;
          c = mix(c, vec3(0.15, 0.16, 0.045) * (0.85 + 0.3 * big), wear * 0.7);
          float dirt = smoothstep(0.4, 0.8, wear * (0.55 + 0.9 * patchN));
          c = mix(c, vec3(0.055, 0.034, 0.016), dirt * 0.75);
          // cicatrices : gazon arraché, terre sombre aux bords irréguliers
          float sc = clamp(scar * (0.7 + 0.6 * patchN) * 1.2, 0.0, 1.0);
          c = mix(c, vec3(0.022, 0.014, 0.007), sc * 0.92);
          // lustre anisotrope : lobe de Kajiya-Kay le long des brins couchés (±z, légèrement relevés)
          sheenK = 0.0;
          if (uDetail > 0.5) {
            vec3 T = normalize(vec3(0.0, 0.5, par));
            vec3 H = normalize(uSheenDir + V);
            float th = dot(T, H);
            sheenK = pow(max(1.0 - th * th, 0.0), 10.0) * (0.3 + 0.7 * graze) * (1.0 - wear * 0.85) * (1.0 - sc);
          }
          // assombrissement au pied de la cage
          float edge = smoothstep(0.0, 2.5, min(${HL.toFixed(1)} - abs(w.x), ${HW.toFixed(1)} - abs(w.y)));
          return c * (0.72 + 0.28 * edge);
        }
        vec3 labHolo(vec2 w) {
          float hx = labHex(w / 0.9);
          float fw = fwidth(w.x / 0.9) + fwidth(w.y / 0.9);
          float line = (1.0 - smoothstep(0.0, fw * 1.5 + 0.02, hx)) * (1.0 - smoothstep(0.08, 0.3, fw));
          // balayage holographique lent + onde de but depuis le centre
          float sp = fract(uTime / 11.0) * 64.0 - 32.0;
          float d = w.x - sp;
          float scan = exp(-d * d * 0.35) * uScan;
          float r = length(w) - (1.0 - uPulse) * 34.0;
          float ring = exp(-r * r * 0.25) * uPulse;
          return line * (vec3(0.0, 0.94, 1.0) * (0.022 + scan * 0.45) + uPulseColor * ring * 2.2) + vec3(0.0, 0.3, 0.35) * scan * 0.05;
        }`)
      .replace("#include <map_fragment>", `
        float labSheenK = 0.0;
        #ifdef USE_MAP
          vec4 labMk = texture2D(map, vMapUv);
          diffuseColor.rgb *= mix(labGrass(vLabW.xz, labSheenK), labMk.rgb, labMk.a);
          labSheenK *= 1.0 - labMk.a;
        #endif`)
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += labHolo(vLabW.xz);")
      // lustre : proportionnel à l'éclairement diffus reçu (ombres et projecteurs compris), ajouté avant la sortie
      .replace("#include <opaque_fragment>", `outgoingLight += totalDiffuse / max(diffuseColor.rgb, vec3(0.04)) * uSheenTint * (labSheenK * uSheen);
        #include <opaque_fragment>`);
  };
  pitchMat.customProgramCacheKey = () => "labPitch3";
  const pitch = new THREE.Mesh(new THREE.PlaneGeometry(2 * HL, 2 * HW).rotateX(-Math.PI / 2), pitchMat);
  pitch.receiveShadow = true;
  pitch.name = "pitch";
  group.add(pitch);
  parts.pitch = pitch;
  parts.turf = { wear: wearTex, scar: scarTex, field: scars, uniforms: pitchU };

  // Parvis autour du terrain
  const apronTex = apronTexture();
  apronTex.repeat.set(80 / 2, 64 / 2);
  const apron = new THREE.Mesh(
    new THREE.PlaneGeometry(80, 64).rotateX(-Math.PI / 2).translate(0, -0.015, 0),
    new THREE.MeshStandardMaterial({ map: apronTex, roughness: 0.45, metalness: 0.55, color: 0x9a9ab0, emissive: NEON.violet, emissiveMap: apronTex, emissiveIntensity: 0.35 }),
  );
  apron.receiveShadow = true;
  group.add(apron);

  // ── Cage de verre : reflet de Fresnel sur les bords + balayage lent ──
  const glassGeos = [];
  const panel = (w, h, cx, cy, cz, normal, uvRange) =>
    glassGeos.push(planeFacing(w, h, V(cx, cy + h / 2, cz), normal, w / 4, uvRange));
  for (const sz of [-1, 1]) panel(2 * HL, WALL_H, 0, 0, sz * HW, V(0, 0, -sz));
  const segLen = HW - GOAL_HW, segC = (HW + GOAL_HW) / 2;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) panel(segLen, WALL_H, sx * HL, 0, sz * segC, V(-sx, 0, 0));
    panel(2 * GOAL_HW, WALL_H - GOAL_H, sx * HL, GOAL_H, 0, V(-sx, 0, 0), [GOAL_H / WALL_H, 1]);
  }
  const glassTex = glassTexture();
  // impacts du ballon sur la vitre : 4 derniers (position, instant) → onde et éclat hexagonal
  const glassU = {
    uMap: { value: glassTex }, uColor: { value: new THREE.Color(0x8feaff) }, uTime: clockU, uFlash: { value: 0 }, uFlashColor: { value: new THREE.Color(1, 1, 1) },
    uHits: { value: [0, 1, 2, 3].map(() => new THREE.Vector4(0, -50, 0, -99)) }, uHitAmp: { value: [0, 0, 0, 0] }, uHitOn: { value: 0 },
  };
  const glassMat = new THREE.ShaderMaterial({
    uniforms: glassU,
    vertexShader: /* glsl */`
      varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vW;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xyz; vUv = uv; vN = normalize(mat3(modelMatrix) * normal); vV = cameraPosition - wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap; uniform vec3 uColor, uFlashColor; uniform float uTime, uFlash;
      uniform vec4 uHits[4]; uniform float uHitAmp[4]; uniform float uHitOn;
      varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vW;
      void main() {
        float ndv = clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0);
        float y = vW.y / ${WALL_H.toFixed(1)};
        float fres = pow(max(1.0 - ndv, 0.0), 5.0) * smoothstep(0.35, 1.0, y);
        vec4 t = texture2D(uMap, vUv);
                float bb = (fract(y * 0.5 - uTime * 0.08) - 0.5) * 9.0;
        float band = exp(-bb * bb) * 0.035;
        float f = fract((vW.x + vW.z) * 0.012 + vW.y * 0.05 - uTime * 0.03);
        float diag = (1.0 - smoothstep(0.0, 0.025, abs(f - 0.5))) * 0.06;
        vec3 col = uColor * (t.rgb * t.a * 0.9 + fres * 0.12 + band + diag) + uFlashColor * uFlash * (0.08 + fres * 0.5);
        // ondes d'impact du ballon : anneau qui s'élargit en allumant la trame hexagonale + éclat au point d'impact
        float rip = 0.0, core = 0.0;
        if (uHitOn > 0.5) for (int i = 0; i < 4; i++) { // branche uniforme : aucun coût sans impact récent
          float age = uTime - uHits[i].w;
          if (age < 0.0 || age > 1.6) continue;
          float d = distance(vW, uHits[i].xyz);
          float fr = (d - age * 5.5) * 2.6;
          rip += exp(-fr * fr) * exp(-age * 2.4) * uHitAmp[i];
          core += exp(-d * d * 3.0) * exp(-age * 7.0) * uHitAmp[i];
        }
        col += uColor * (0.55 + t.a * 3.5) * rip + vec3(0.85, 0.97, 1.0) * core * 1.1;
        col *= smoothstep(0.6, 3.5, length(vV)); // paroi collée à la caméra : presque invisible (lisibilité)
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true,
  });
  const glass = new THREE.Mesh(mergeGeometries(glassGeos), glassMat);
  glass.renderOrder = 2;
  glass.name = "glass";
  glass.userData.noAO = true;
  group.add(glass);
  parts.glass = glass;
  extraTex.push(glassTex);

  // arêtes néon de la cage (haut et bas)
  const T = 0.07;
  for (const sz of [-1, 1]) {
    addStrip(bar(V(-HL, WALL_H, sz * HW), V(HL, WALL_H, sz * HW), T, NEON.cyan));
    addStrip(bar(V(-HL, 0.04, sz * HW), V(HL, 0.04, sz * HW), T, NEON.cyan));
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      addStrip(bar(V(sx * HL, WALL_H, sz * HW), V(sx * HL, WALL_H, sz * GOAL_HW), T, NEON.cyan));
      addStrip(bar(V(sx * HL, 0.04, sz * HW), V(sx * HL, 0.04, sz * GOAL_HW), T, NEON.cyan));
      addStrip(bar(V(sx * HL, 0, sz * HW), V(sx * HL, WALL_H, sz * HW), 0.1, NEON.cyan)); // coins
    }
    addStrip(bar(V(sx * HL, WALL_H, -GOAL_HW), V(sx * HL, WALL_H, GOAL_HW), T, NEON.cyan));
  }
  // montants de la cage (instanciés)
  const mullMat = new THREE.MeshStandardMaterial({ color: 0x1a2030, emissive: NEON.cyan, emissiveIntensity: 0.6, metalness: 0.6, roughness: 0.4 });
  {
    const pos = [];
    for (let x = -HL + 4; x <= HL - 4; x += 4) for (const sz of [-1, 1]) pos.push([x, sz * HW]);
    for (const sx of [-1, 1]) for (const z of [-8, -4, 4, 8]) pos.push([sx * HL, z]);
    const mull = new THREE.InstancedMesh(new THREE.BoxGeometry(0.06, WALL_H, 0.06), mullMat, pos.length);
    pos.forEach(([x, z], i) => { _m.makeTranslation(x, WALL_H / 2, z); mull.setMatrixAt(i, _m); });
    group.add(mull);
  }

  // ── Buts ──
  const postMat = new THREE.MeshStandardMaterial({ color: 0xf4fbff, emissive: 0xe6fdff, emissiveIntensity: 0.3, roughness: 0.25, metalness: 0.35 });
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x9aa4b8, roughness: 0.35, metalness: 0.75 });
  const netTex = netTexture();
  extraTex.push(netTex);
  const NET_CELL = 0.13;
  // Filet : 3 nappes subdivisées (fond, côtés, toit) ; aW = ancrage (0 sur le cadre), aN = normale sortante
  const netGeo = (() => {
    const gs = [];
    const addSheet = (w, h, center, normal, sw, shh, out) => {
      const g = planeFacing(w, h, center, normal, 1, null, sw, shh);
      const uv = g.attributes.uv, n = uv.count;
      const aW = new Float32Array(n), aN = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const u = uv.getX(i), v = uv.getY(i);
        aW[i] = Math.sin(Math.PI * u) * Math.sin(Math.PI * v);
        aN[i * 3] = out.x; aN[i * 3 + 1] = out.y; aN[i * 3 + 2] = out.z;
        uv.setXY(i, (u * w) / NET_CELL, (v * h) / NET_CELL);
      }
      g.setAttribute("aW", new THREE.BufferAttribute(aW, 1));
      g.setAttribute("aN", new THREE.BufferAttribute(aN, 3));
      gs.push(g);
    };
    const x1 = HL + GOAL_D;
    addSheet(2 * GOAL_HW, GOAL_H, V(x1, GOAL_H / 2, 0), V(-1, 0, 0), 26, 12, V(1, 0, 0));
    for (const sz of [-1, 1]) addSheet(GOAL_D, GOAL_H, V(HL + GOAL_D / 2, GOAL_H / 2, sz * GOAL_HW), V(0, 0, -sz), 7, 12, V(0, 0, sz));
    addSheet(GOAL_D, 2 * GOAL_HW, V(HL + GOAL_D / 2, GOAL_H, 0), V(0, -1, 0), 7, 26, V(0, 1, 0));
    return mergeGeometries(gs);
  })();
  const makeNetMaterial = color => new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: netTex }, uColor: { value: new THREE.Color(0xe8fbff) }, uGlow: { value: new THREE.Color(color) },
      uImp: { value: new THREE.Vector3(HL + GOAL_D, 1, 0) }, uT: { value: 99 }, uAmp: { value: 0 }, uTime: clockU,
    },
    vertexShader: /* glsl */`
      attribute float aW; attribute vec3 aN;
      uniform vec3 uImp; uniform float uT, uAmp, uTime;
      varying vec2 vUv; varying float vGlow; varying float vFade; varying float vNear;
      void main() {
        vec3 p = position;
        float sway = sin(uTime * 1.3 + p.z * 1.7 + p.y * 0.9) * 0.012;
        float d = distance(position, uImp);
        float env = exp(-uT * 2.4);
        float bulge = exp(-d * d * 0.9) * env * cos(uT * 10.0);
        float front = uT * 3.2;
        float ripple = sin((d - front) * 7.0) * exp(-abs(d - front) * 1.6) * exp(-uT * 2.2);
        p += aN * aW * (0.07 + sway + uAmp * (0.75 * bulge + 0.12 * ripple));
        vGlow = exp(-d * d * 1.2) * exp(-uT * 2.5) * uAmp;
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vFade = 1.0 - smoothstep(30.0, 90.0, -mv.z);
        vNear = smoothstep(1.0, 3.5, -mv.z); // filet au premier plan (caméra dans l'axe du but) : estompé
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap; uniform vec3 uColor, uGlow;
      varying vec2 vUv; varying float vGlow; varying float vFade; varying float vNear;
      void main() {
        float a = texture2D(uMap, vUv).a * vNear;
        if (a < 0.02) discard;
        vec3 col = uColor * 0.85 + uGlow * vGlow * 4.0;
        gl_FragColor = vec4(col, a * (0.55 + 0.25 * vFade));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
  });

  const postGeo = (() => {
    const r = 0.06, gs = [];
    for (const sz of [-1, 1]) gs.push(new THREE.CylinderGeometry(r, r, GOAL_H + r, 16).translate(HL, (GOAL_H + r) / 2, sz * GOAL_HW));
    gs.push(new THREE.CylinderGeometry(r, r, 2 * GOAL_HW + 2 * r, 16).rotateX(Math.PI / 2).translate(HL, GOAL_H, 0));
    return mergeGeometries(gs);
  })();
  const frameGeo = (() => {
    const t = 0.05, x1 = HL + GOAL_D, gs = [];
    for (const sz of [-1, 1]) {
      gs.push(bar(V(x1, 0, sz * GOAL_HW), V(x1, GOAL_H, sz * GOAL_HW), t));
      gs.push(bar(V(HL, GOAL_H, sz * GOAL_HW), V(x1, GOAL_H, sz * GOAL_HW), t));
      gs.push(bar(V(HL, 0.025, sz * GOAL_HW), V(x1, 0.025, sz * GOAL_HW), t));
    }
    gs.push(bar(V(x1, GOAL_H, -GOAL_HW), V(x1, GOAL_H, GOAL_HW), t));
    gs.push(bar(V(x1, 0.025, -GOAL_HW), V(x1, 0.025, GOAL_HW), t));
    return mergeGeometries(gs);
  })();

  const teamMats = { home: [], away: [] };
  const teamLights = { home: null, away: null };
  const nets = {};
  const postMeshes = [];
  function buildGoal(side /* -1 domicile, +1 extérieur */, key, color) {
    const g = new THREE.Group();
    if (side < 0) g.rotation.y = Math.PI;
    // (poteaux et cadres des deux buts : fusionnés plus bas, 1 appel chacun au lieu de 2)
    const netMat = makeNetMaterial(color);
    const net = new THREE.Mesh(netGeo, netMat);
    net.renderOrder = 3; net.frustumCulled = false; net.userData.noAO = true;
    g.add(net);
    nets[key] = { mesh: net, mat: netMat, group: g, armed: true };
    // (panneau lumineux derrière le filet et zone lumineuse au sol : fusionnés pour les deux buts plus bas, 1 appel)
    // barres néon à la couleur de l'équipe (cadre arrière + haut du mur derrière)
    const stripMat = new THREE.MeshBasicMaterial({ color });
    stripMat.color.multiplyScalar(HDR.team); stripMat.userData.hdr = HDR.team;
    const tg = [];
    const xb = HL + GOAL_D + 0.08, t = 0.11;
    for (const sz of [-1, 1]) tg.push(bar(V(xb, 0, sz * (GOAL_HW + 0.1)), V(xb, GOAL_H + 0.1, sz * (GOAL_HW + 0.1)), t));
    tg.push(bar(V(xb, GOAL_H + 0.1, -GOAL_HW - 0.1), V(xb, GOAL_H + 0.1, GOAL_HW + 0.1), t));
    tg.push(bar(V(xb, 0.04, -GOAL_HW - 0.1), V(xb, 0.04, GOAL_HW + 0.1), t));
    tg.push(bar(V(HL + 0.02, 0.02, -GOAL_HW), V(HL + 0.02, 0.02, GOAL_HW), 0.05)); // ligne de but
    for (const sz of [-1, 1]) tg.push(bar(V(HL, WALL_H - 0.12, sz * (GOAL_HW + 0.2)), V(HL, WALL_H - 0.12, sz * 8), 0.09));
    // liseré du banc de touche de l'équipe (géométrie monde ramenée dans le repère du but, tourné de π côté domicile)
    for (const dg of dress.team[key]) tg.push(side < 0 ? dg.applyMatrix4(new THREE.Matrix4().makeRotationY(Math.PI)) : dg);
    g.add(new THREE.Mesh(mergeGeometries(tg), stripMat));
    teamMats[key].push(stripMat, netMat);
    const L = new THREE.PointLight(color, 10, 10, 2);
    L.position.set(HL + GOAL_D + 0.4, 1.8, 0);
    g.add(L);
    teamLights[key] = L;
    group.add(g);
    return g;
  }
  parts.homeGoal = buildGoal(-1, "home", homeColor);
  parts.awayGoal = buildGoal(1, "away", awayColor);
  parts.nets = nets;
  // Halos des buts (panneau dégradé derrière le filet + sol du but) des deux équipes en UN maillage additif : couleur
  // d'équipe et opacité par sommet (RGBA), mises à jour par but (pulsation, atténuation près de la caméra : D-001)
  const goalGlow = (() => {
    const list = [];
    for (const side of [-1, 1]) {
      const panel = planeFacing(7, 3.2, V(HL + GOAL_D + 0.25, 1.6, 0), V(-1, 0, 0));
      const floor = new THREE.PlaneGeometry(GOAL_D, 2 * GOAL_HW).rotateX(-Math.PI / 2).translate(HL + GOAL_D / 2, 0.012, 0);
      const fuv = floor.attributes.uv; for (let i = 0; i < fuv.count; i++) fuv.setXY(i, 0.5, 0.01); // bas du dégradé : opaque
      for (const [geo, kind] of [[panel, "panel"], [floor, "floor"]]) { if (side < 0) geo.rotateY(Math.PI); list.push({ geo, side, kind }); }
    }
    let o = 0;
    for (const it of list) { it.from = o; it.n = it.geo.attributes.position.count; o += it.n; it.geo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(it.n * 4), 4)); }
    const geo = mergeGeometries(list.map(it => it.geo));
    for (const it of list) it.geo.dispose();
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: fadeTexture(), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true }));
    mesh.name = "goalGlow"; mesh.renderOrder = 3;
    group.add(mesh);
    const col = geo.attributes.color, c = new THREE.Color();
    const setColor = (side, color) => { c.set(color); for (const it of list) if (it.side === side) for (let i = it.from; i < it.from + it.n; i++) col.setXYZ(i, c.r, c.g, c.b); col.needsUpdate = true; };
    const setAlpha = (side, kind, a) => { for (const it of list) if (it.side === side && it.kind === kind) for (let i = it.from; i < it.from + it.n; i++) col.setW(i, a); col.needsUpdate = true; };
    setColor(-1, homeColor); setColor(1, awayColor);
    for (const side of [-1, 1]) { setAlpha(side, "panel", 0.55); setAlpha(side, "floor", 0.2); }
    return { mesh, setColor, setAlpha };
  })();
  parts.goalGlow = goalGlow.mesh;
  {
    const both = geo => mergeGeometries([geo, geo.clone().rotateY(Math.PI)]);
    const posts = new THREE.Mesh(both(postGeo), postMat); posts.name = "goalPosts";
    const frames = new THREE.Mesh(both(frameGeo), frameMat); frames.name = "goalFrames";
    postMeshes.push(posts);
    group.add(posts, frames);
    postGeo.dispose(); frameGeo.dispose();
  }

  // ── Tribunes ──
  const stands = [
    { o: V(0, 0, HW + 1.4), a: V(1, 0, 0), n: V(0, 0, 1), len: 46 },
    { o: V(0, 0, -HW - 1.4), a: V(-1, 0, 0), n: V(0, 0, -1), len: 46 },
    { o: V(HL + 2.8, 0, 0), a: V(0, 0, -1), n: V(1, 0, 0), len: 26 },
    { o: V(-HL - 2.8, 0, 0), a: V(0, 0, 1), n: V(-1, 0, 0), len: 26 },
  ];
  const standGeos = [], ledGeos = [], slots = [];
  const P = (st, u, d, y) => st.o.clone().addScaledVector(st.a, u).addScaledVector(st.n, d).setY(y);
  const topRowY = ROW_H0 + (ROWS - 1) * ROW_RISE, backD = ROWS * ROW_D;
  for (const st of stands) {
    const basis = new THREE.Matrix4().makeBasis(st.a, UP, st.n);
    const place = (geo, u, y, d) => { geo.applyMatrix4(basis); geo.translate(...P(st, u, d, y).toArray()); return geo; };
    for (let i = 0; i < ROWS; i++) {
      const top = ROW_H0 + i * ROW_RISE;
      standGeos.push(place(new THREE.BoxGeometry(st.len, top, ROW_D), 0, top / 2, (i + 0.5) * ROW_D));
      const col = i === ROWS - 1 ? NEON.magenta : i % 2 ? NEON.violet : "#3b2a7a";
      addStrip(bar(P(st, -st.len / 2, i * ROW_D, top), P(st, st.len / 2, i * ROW_D, top), 0.045, col));
      // place : spectateur debout devant son siège (p), siège au fond de la rangée (seat)
      for (let u = -st.len / 2 + 0.45, k = 0; u <= st.len / 2 - 0.45; u += 0.56, k++) {
        const p = P(st, u, (i + 0.36) * ROW_D, top);
        slots.push({ p, seat: P(st, u, (i + 0.68) * ROW_D, top), n: st.n, x: p.x, row: i, kind: st.len > 30 ? "long" : "short", u: (u + st.len / 2) / st.len, k });
      }
    }
    const backH = topRowY + 3.4;
    standGeos.push(place(new THREE.BoxGeometry(st.len, backH, 0.4), 0, backH / 2, backD + 0.2));
    ledGeos.push(planeFacing(st.len, 1.1, P(st, 0, backD - 0.02, topRowY + 2.2), st.n.clone().negate(), st.len / (16 * 1.1)));
    addStrip(bar(P(st, -st.len / 2, backD - 0.05, backH), P(st, st.len / 2, backD - 0.05, backH), 0.09, NEON.cyan));
    addStrip(bar(P(st, -st.len / 2, backD - 0.05, topRowY + 1.55), P(st, st.len / 2, backD - 0.05, topRowY + 1.55), 0.05, NEON.magenta));
    ledGeos.push(planeFacing(st.len, 0.6, P(st, 0, -0.03, 0.32), st.n.clone().negate(), st.len / (16 * 0.6)));
    addStrip(bar(P(st, -st.len / 2, -0.05, 0.64), P(st, st.len / 2, -0.05, 0.64), 0.04, NEON.cyan));
  }
  const standMesh = new THREE.Mesh(mergeGeometries(standGeos), new THREE.MeshStandardMaterial({ color: 0x131626, roughness: 0.75, metalness: 0.3 }));
  standMesh.name = "stands";
  group.add(standMesh);
  const ledTex = ledTexture(labels, brand), goalLedTex = goalLedTexture(labels?.goal);
  extraTex.push(ledTex, goalLedTex);
  const ledMat = ledMaterial(ledTex, goalLedTex, { grid: [16 * 26, 26], bright: HDR.led, goalRepeat: 2 });
  for (const g of dress.led) ledGeos.push(g); // anneau LED sous les auvents (même matériau défilant, aucun appel en plus)
  const led = new THREE.Mesh(mergeGeometries(ledGeos), ledMat);
  led.name = "led";
  group.add(led);
  parts.stands = standMesh;
  parts.led = led;

  // ── Public : silhouettes variées, sièges, drapeaux, banc de touche, photographes (crowd.js) ──
  {
    const r = rng(1234);
    // remplissage prioritaire des premiers rangs (qualité basse = moins de spectateurs)
    for (const s of slots) s.prio = s.row + r() * ROWS * 1.6;
    slots.sort((a, b) => a.prio - b.prio);
  }
  const crowdSys = createCrowd({ seats: slots, specials: places.specials, benchSeats: places.benchSeats, cornerFlags: places.cornerFlags, homeColor, awayColor, quality: q, clock: clockU });
  group.add(crowdSys.group);
  const crowd = crowdSys.mesh;
  parts.crowd = crowd; parts.seats = crowdSys.seats; parts.flags = crowdSys.flags; parts.crowdSystem = crowdSys;
  const director = createCrowdDirector();

  // Flashs d'appareils photo / téléphones : uniquement sur des places occupées au niveau qui les affiche (B7),
  // et en rafale chez les photographes derrière les buts
  const flashU = { uClock: { value: 0 }, uRate: { value: 0 }, uSize: { value: 5 }, uColor: { value: new THREE.Color(3.2, 3.4, 3.8) } };
  const photos = places.specials.filter(s => s.special === 2);
  const crowdFlashes = (() => {
    const r = rng(77), n = photos.length + FLASHES.ultra, pos = new Float32Array(n * 3), seed = new Float32Array(n), rate = new Float32Array(n);
    photos.forEach((ph, i) => {
      pos[i * 3] = ph.p.x + Math.sin(ph.yaw) * 0.3; pos[i * 3 + 1] = 0.72; pos[i * 3 + 2] = ph.p.z + Math.cos(ph.yaw) * 0.3;
      seed[i] = r(); rate[i] = 3.2;
    });
    for (let j = 0; j < FLASHES.ultra; j++) {
      const lvl = j < FLASHES.medium ? "medium" : j < FLASHES.high ? "high" : "ultra";
      const cap = Math.min(slots.length, CAPACITY[lvl]);
      const s = slots[Math.floor(r() * cap)], i = photos.length + j;
      pos[i * 3] = s.p.x + (r() - 0.5) * 0.3; pos[i * 3 + 1] = s.p.y + 1.25; pos[i * 3 + 2] = s.p.z + (r() - 0.5) * 0.3;
      seed[i] = r(); rate[i] = 1;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
    g.setAttribute("aRate", new THREE.BufferAttribute(rate, 1));
    const m = new THREE.ShaderMaterial({
      uniforms: flashU,
      vertexShader: /* glsl */`
        attribute float aSeed; attribute float aRate; uniform float uClock, uRate, uSize; varying float vB;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float ph = fract(uClock * (0.05 + 0.06 * fract(aSeed * 3.7)) * aRate + aSeed * 13.0);
          float w = 0.01 + 0.02 * uRate;
          float b = 1.0 - smoothstep(0.0, w, ph);
          vB = b;
          gl_PointSize = b > 0.002 ? uSize * (0.5 + b) * (40.0 / max(1.0, -mv.z)) : 0.0;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */`
        uniform vec3 uColor; varying float vB;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float a = exp(-dot(c, c) * 22.0);
          gl_FragColor = vec4(uColor * a * vB, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const pts = new THREE.Points(g, m);
    pts.frustumCulled = false; pts.renderOrder = 5;
    return pts;
  })();
  crowdFlashes.name = "flashes";
  group.add(crowdFlashes);
  parts.flashes = crowdFlashes; parts.photographers = photos.length;

  // ── Tours d'éclairage (fusionnées) + faisceaux volumétriques ──
  const lampTex = lampTexture();
  const towerMat = new THREE.MeshStandardMaterial({ color: 0x151826, roughness: 0.45, metalness: 0.75 });
  const lampMat = new THREE.MeshBasicMaterial({ map: lampTex, color: new THREE.Color(HDR.lamp, HDR.lamp, HDR.lamp) });
  const beamU = { uTime: clockU, uIntensity: { value: 0.1 }, uColor: { value: new THREE.Color(0xcdeeff) } };
  const beamMat = new THREE.ShaderMaterial({
    uniforms: beamU,
    vertexShader: /* glsl */`
      varying vec3 vN; varying vec3 vV; varying vec3 vW; varying float vY;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xyz; vY = uv.y; vN = normalize(mat3(modelMatrix) * normal); vV = cameraPosition - wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime, uIntensity; uniform vec3 uColor;
      varying vec3 vN; varying vec3 vV; varying vec3 vW; varying float vY;
      ${GLSL_NOISE}
      void main() {
        float dist = length(vV);
        float ndv = abs(dot(normalize(vN), vV / dist));
        float soft = pow(clamp(ndv, 0.0, 1.0), 2.2);
        float fall = pow(clamp(vY, 0.0, 1.0), 1.6);
        vec2 np = vec2(vW.x + vW.z, vW.y) * 0.35 + vec2(uTime * 0.05, -uTime * 0.12);
        float dust = 0.6 + 0.55 * labNoise(np) + 0.25 * labNoise(np * 3.1);
        float a = soft * fall * dust * uIntensity * smoothstep(3.0, 14.0, dist);
        gl_FragColor = vec4(uColor * a, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true,
  });
  const towerH = 17;
  const towerGeos = [], lampGeos = [], beamGeos = [], lampSpots = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const base = V(sx * 26.5, 0, sz * 18.5);
    towerGeos.push(new THREE.BoxGeometry(0.8, towerH, 0.8).translate(base.x, towerH / 2, base.z));
    const inward = V(-sx, 0, -sz).normalize();
    const sp = base.clone().addScaledVector(inward, 0.45);
    addStrip(bar(sp.clone().setY(0.2), sp.clone().setY(towerH - 1), 0.1, sx * sz > 0 ? NEON.magenta : NEON.cyan));
    const head = new THREE.Object3D();
    head.position.set(base.x, towerH + 0.8, base.z);
    const target = V(sx * 9, 0, sz * 4);
    head.lookAt(target);
    head.updateMatrix();
    towerGeos.push(new THREE.BoxGeometry(3.6, 2, 0.5).applyMatrix4(head.matrix));
    lampGeos.push(new THREE.PlaneGeometry(3.3, 1.7).translate(0, 0, 0.26).applyMatrix4(head.matrix));
    lampSpots.push(new THREE.Vector3(0, 0, 0.6).applyMatrix4(head.matrix));
    const from = head.position.clone(), dir = from.clone().sub(target), len = dir.length();
    const cone = new THREE.CylinderGeometry(1.4, 7.5, len, 28, 1, true); // uv.y = 1 côté projecteur
    _q.setFromUnitVectors(UP, dir.normalize());
    _m.compose(from.clone().add(target).multiplyScalar(0.5), _q, _s);
    beamGeos.push(cone.applyMatrix4(_m));
  }
  // ── Écran géant au-dessus du milieu : écran canvas en direct (score, chrono, buteur, ralenti, marque) ──
  // une seule surface d'écran (faces avant : zone gauche du canvas, faces latérales : zone droite) ; caisson, néons et
  // câbles fusionnés dans les maillages des tours et des néons (B15/budget : 1 appel au lieu de 5)
  const jumbo = new THREE.Group();
  jumbo.position.set(0, 13, 0);
  const jumboCanvas = makeCanvas(JUMBO.W, JUMBO.H), jumboCtx = jumboCanvas.getContext("2d");
  const jumboTex = canvasTexture(jumboCanvas, { aniso: 4 });
  extraTex.push(jumboTex);
  const FU = JUMBO.FRONT_W / JUMBO.W;
  const scrMat = ledMaterial(jumboTex, jumboTex, { grid: [(7 * 40 / 2.8) / FU, 40], bright: HDR.screen });
  {
    const W = 7, H = 2.8, D = 4, J = jumbo.position;
    towerGeos.push(new THREE.BoxGeometry(W + 0.3, H + 0.3, D + 0.3).translate(J.x, J.y, J.z));
    const faces = [];
    const remapU = (g, u0, u1) => { const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, u0 + uv.getX(i) * (u1 - u0)); return g; };
    for (const s of [-1, 1]) {
      faces.push(remapU(planeFacing(W, H, V(0, 0, s * (D / 2 + 0.16)), V(0, 0, s)), 0, FU));
      faces.push(remapU(planeFacing(D, H, V(s * (W / 2 + 0.16), 0, 0), V(s, 0, 0)), FU, 1));
    }
    const screen = new THREE.Mesh(mergeGeometries(faces), scrMat);
    screen.name = "jumbotronScreen";
    jumbo.add(screen);
    const w = W / 2 + 0.17, h = H / 2 + 0.17, d = D / 2 + 0.17;
    const jg = [];
    for (const y of [-h, h]) for (const s of [-1, 1]) {
      jg.push(bar(V(-w, y, s * d), V(w, y, s * d), 0.08, NEON.cyan));
      jg.push(bar(V(s * w, y, -d), V(s * w, y, d), 0.08, NEON.cyan));
    }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) jg.push(bar(V(sx * w, -h, sz * d), V(sx * w, h, sz * d), 0.08, NEON.magenta));
    jg.push(colorize(new THREE.TorusGeometry(1.4, 0.06, 6, 40).rotateX(Math.PI / 2).translate(0, -h - 0.35, 0), NEON.magenta));
    // câbles : couleur sombre non HDR (divisée par l'intensité du matériau néon)
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const cg = bar(V(sx * (w - 0.3), h, sz * (d - 0.3)), V(sx * 2.5, 40, sz * 2), 0.03);
      const n = cg.attributes.position.count, c = new THREE.Color("#3a3f55").multiplyScalar(1 / HDR.strip), arr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
      cg.setAttribute("color", new THREE.BufferAttribute(arr, 3));
      jg.push(cg);
    }
    for (const g of jg) addStrip(g.translate(J.x, J.y, J.z));
  }
  group.add(jumbo);
  parts.jumbotron = jumbo;

  for (const g of dress.metal) towerGeos.push(g); // auvents, treillis, haubans, bancs de touche
  for (const g of dress.lamp) lampGeos.push(g);   // rampes de projecteurs sous les auvents
  const towers = new THREE.Mesh(mergeGeometries(towerGeos), towerMat);
  towers.name = "structure";
  group.add(towers);
  const lamps = new THREE.Mesh(mergeGeometries(lampGeos), lampMat);
  lamps.name = "lamps";
  group.add(lamps);
  const beams = new THREE.Mesh(mergeGeometries(beamGeos), beamMat);
  beams.renderOrder = 4; beams.userData.noAO = true;
  group.add(beams);
  parts.beams = beams;
  // halos des projecteurs (faux bloom, surtout utile en « low ») : un seul nuage de points (1 appel au lieu de 4)
  const haloMat = new THREE.PointsMaterial({ map: glowTexture(), color: 0xdff6ff, size: 3.3, sizeAttenuation: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.5 });
  const halos = new THREE.Points(new THREE.BufferGeometry().setFromPoints(lampSpots), haloMat);
  halos.renderOrder = 6; halos.frustumCulled = false; halos.name = "halos";
  group.add(halos);

  // Barres néon au sol autour de la cage
  for (const sz of [-1, 1]) addStrip(bar(V(-HL - 1, 0.01, sz * (HW + 0.7)), V(HL + 1, 0.01, sz * (HW + 0.7)), 0.06, NEON.violet));

  const strips = new THREE.Mesh(mergeGeometries(stripGeos), neonMaterial(HDR.strip));
  strips.name = "neonStrips";
  group.add(strips);

  // ── Ciel + étoiles ──
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(220, 24, 16),
    new THREE.MeshBasicMaterial({ map: skyTexture(), side: THREE.BackSide, fog: false, depthWrite: false }),
  );
  sky.renderOrder = -10;
  group.add(sky);
  const stars = (() => {
    const r = rng(5), n = 900, p = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const th = r() * Math.PI * 2, ph = Math.acos(0.15 + r() * 0.85);
      p[i * 3] = 200 * Math.sin(ph) * Math.cos(th); p[i * 3 + 1] = 200 * Math.cos(ph); p[i * 3 + 2] = 200 * Math.sin(ph) * Math.sin(th);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute("position", new THREE.BufferAttribute(p, 3));
    return new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xaab8ff, size: 1.6, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.7 }));
  })();
  group.add(stars);

  // ── Éclairage nocturne compétitif : clé blanche nette, ombres profondes, contre-jours cyan & magenta électriques ──
  const hemi = new THREE.HemisphereLight(0x90b4ff, 0x101524, 0.72);
  const sun = new THREE.DirectionalLight(0xf6f8ff, 2.95);
  sun.position.set(15, 26, 16);
  sun.target.position.set(0, 0, 0);
  const rim = new THREE.DirectionalLight(0x38e8ff, 1.55); rim.position.set(-18, 11, -24);
  const fill = new THREE.DirectionalLight(0xffa66b, 0.38); fill.position.set(-12, 6, 22);
  const accent = new THREE.DirectionalLight(NEON.magenta, 0.55); accent.position.set(22, 8, -26);
  const flashLight = new THREE.HemisphereLight(0xffffff, 0x000000, 0);
  group.add(hemi, sun, sun.target, rim, fill, accent, flashLight);
  parts.sun = sun;
  parts.lights = { hemi, sun, rim, fill, accent, flash: flashLight, home: teamLights.home, away: teamLights.away };

  // Caméra d'ombre serrée autour du terrain (+ buts, hauteur des joueurs)
  function fitShadowCamera() {
    const cam = sun.shadow.camera;
    const eye = sun.position.clone(), tgt = sun.target.position.clone();
    const view = new THREE.Matrix4().lookAt(eye, tgt, UP).setPosition(eye).invert();
    const mn = V(Infinity, Infinity, Infinity), mx = V(-Infinity, -Infinity, -Infinity), p = V(0, 0, 0);
    for (const x of [-HL - GOAL_D - 0.6, HL + GOAL_D + 0.6]) for (const y of [0, 3.2]) for (const z of [-HW - 0.4, HW + 0.4]) {
      p.set(x, y, z).applyMatrix4(view); mn.min(p); mx.max(p);
    }
    cam.left = mn.x - 0.5; cam.right = mx.x + 0.5; cam.bottom = mn.y - 0.5; cam.top = mx.y + 0.5;
    cam.near = Math.max(0.5, -mx.z - 8); cam.far = -mn.z + 4;
    cam.updateProjectionMatrix();
    sun.shadow.bias = -0.00035;
    sun.shadow.normalBias = 0.025;
  }
  fitShadowCamera();

  // ── Environnement (reflets) : carte PMREM générée une fois, assignée aux matériaux métalliques / vernis ──
  // (jamais modifiée avec la qualité ensuite ; décidée par le niveau initial : à partir de « medium », pour ne pas
  // alourdir le rendu logiciel / les petits GPU démarrant en « low »)
  let env = null;
  if (renderer && atLeast(q0, "medium")) {
    env = createEnvironment(renderer, { homeColor, awayColor });
    const reflect = (m, k) => { if (!env.texture || !m) return; m.envMap = env.texture; m.envMapIntensity = k; m.needsUpdate = true; };
    reflect(postMat, 0.9); reflect(frameMat, 1.0); reflect(towerMat, 0.85); reflect(mullMat, 0.7);
    reflect(apron.material, 0.45);
  }

  scene.add(group);

  // ── Qualité à chaud ──
  // Aucune recompilation de shaders au changement de niveau (B6) : le nombre de lumières et d'ombres vu par chaque
  // programme est fixé par le niveau INITIAL. Le soleil garde castShadow (projecteurs d'ombre retirés et carte
  // d'ombre figée vide sous « high ») ; les lumières des buts restent dans la scène (intensité 0 sous « medium »).
  const shadowRig = atLeast(q0, "high"), pointRig = atLeast(q0, "medium");
  sun.castShadow = shadowRig;
  for (const k of ["home", "away"]) if (teamLights[k]) teamLights[k].visible = pointRig;
  function setQuality(nq) {
    q = normLevel(nq);
    const hi = atLeast(q, "high"), mid = atLeast(q, "medium");
    crowdSys.setQuality(q);
    crowdFlashes.visible = mid;
    crowdFlashes.geometry.setDrawRange(0, photos.length + FLASHES[q]);
    if (shadowRig) {
      const [size, radius] = hi ? SHADOW[q] : [256, 1];
      if (sun.shadow.mapSize.x !== size) {
        sun.shadow.mapSize.set(size, size);
        if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
      }
      sun.shadow.radius = radius;
      // sous « high » : plus aucun projecteur, carte d'ombre rendue une dernière fois (vide) puis figée
      if (renderer) { renderer.shadowMap.autoUpdate = hi; renderer.shadowMap.needsUpdate = true; }
    }
    for (const m of postMeshes) m.castShadow = hi;
    beams.visible = mid;
    beamU.uIntensity.value = q === "ultra" ? 0.17 : hi ? 0.16 : 0.13;
    haloMat.size = (mid ? 5 : 9) * 0.55;
    haloMat.opacity = mid ? 0.35 : 0.6;
    for (const k of ["home", "away"]) if (teamLights[k]) teamLights[k].intensity = mid ? 10 : 0;
    stars.visible = mid;
    pitchU.uDetail.value = mid ? 1 : 0;
  }
  setQuality(q);

  // ── État animé ──
  let excite = 0, flashI = 0, goalPulse = 0, clockT = 0, flashClock = 0, flashRate = 0;
  let goalLed = 0, goalLedT = 0, waveT = -1, olaSeq = 0, crowdTicked = false, nowT = 0; // nowT : temps réel (s) de la dernière image
  const _c1 = new THREE.Color(), _c2 = new THREE.Color();

  function setTeamColors(home, away) {
    for (const [k, col] of [["home", home], ["away", away]]) {
      if (!col) continue;
      for (const m of teamMats[k]) {
        if (m.uniforms?.uGlow) m.uniforms.uGlow.value.set(col);
        else m.color.set(col).multiplyScalar(m.userData.hdr || 1);
      }
      if (teamLights[k]) teamLights[k].color.set(col);
      goalGlow.setColor(k === "home" ? -1 : 1, col);
    }
    crowdSys.paint(home || homeColor, away || awayColor);
    if (home) homeColor = home;
    if (away) awayColor = away;
    jumboPrev = "";
  }

  // ── Écran géant : état du match → canvas (redessiné seulement si le contenu change) ──
  let jumboPrev = "", brandRev = 0, jumboLabels = labels || null, labelsRev = 0, goalUntil = -1, goalTeam = 0;
  // écran de repos (marque) jusqu'au premier jeu vu (coup d'envoi initial) ; une vue ouverte en cours de match
  // (spectateur Manager) passe directement au tableau de score
  let started = false;
  let board = { score: [0, 0], clock: NaN, half: 1, phase: "kickoff", teams: [{ name: "", color: homeColor }, { name: "", color: awayColor }], scorer: null, replay: false };
  function redrawJumbo(force) {
    const st = { ...board, idle: !started, goalUntil, goalTeam, now: nowT, labels: jumboLabels, brandRev, labelsRev };
    const key = jumboKey(st);
    if (!force && key === jumboPrev) return false;
    jumboPrev = key;
    drawJumbotron(jumboCtx, st, { brandDrawer: brand.mark, brandLockup: brand.lockup });
    jumboTex.needsUpdate = true;
    return true;
  }
  /** État affiché par l'écran géant : { score, clock, half, phase, teams:[{name,color}], scorer:{name,team,own}|null, replay }. */
  function setScoreboard(s = {}) {
    board = { ...board, ...s };
    if (!started && ((board.phase && board.phase !== "kickoff") || board.half > 1 || (board.score || []).some(v => v > 0))) started = true;
    return redrawJumbo(false);
  }
  /**
   * Marque injectée : fn(ctx2d, cx, cy, size) remplace l'emblème, { mark, wordmark, lockup } ce qu'il fournit, null
   * rétablit le logo Pro Scientific Soccer (brandTextures.js). Écran géant, ruban LED et rond central sont redessinés.
   */
  function setBrandDrawer(fn) {
    brand = brandOf(fn); brandRev++;
    redrawJumbo(true);
    ledTex.userData.draw(jumboLabels, brand);
    repaintPitch(brand);
  }
  /** Libellés de la langue courante : écran géant, formules du ruban LED, bandeau « BUT ! ». */
  function setLabels(l) {
    jumboLabels = l || null; labelsRev++;
    redrawJumbo(true);
    ledTex.userData.draw(jumboLabels, brand);
    goalLedTex.userData.draw(jumboLabels?.goal);
  }
  redrawJumbo(true);

  // ── Public : directeur de réactions (événements + contexte de jeu) ──
  /** Événement de match → réactions par équipe. ctx : { teamOf(slot), x }. */
  function crowdEvent(ev, ctx) { return director.event(ev, ctx); }
  /** Contexte de jeu à chaque image : { ballX, ownerTeam, phase }. */
  function crowdTick(dt, ctx) { director.update(dt, ctx); crowdTicked = true; }
  function setBench(team, n) { crowdSys.setBench(team, Math.max(0, Math.min(4, n | 0))); }

  // ── Cicatrices du gazon (A5) : tacles glissés, plongeons, dérapages ; effacées lentement dans update() ──
  /** Pose une marque { x, z, dx, dz, len, width, depth } (m, profondeur 0..1) ; true si elle touche le terrain. */
  function scar(m) { return scars.stamp(m) > 0; }
  /** Comme scar(), mais renvoie un jeton (ou null) qui permet de retirer la marque avec unscar (ralenti d'un but). */
  function scarUndoable(m) { return scars.stampUndoable(m); }
  function unscar(tok) { scars.restore(tok); }
  /**
   * Nouveau match dans la même vue (revanche) : foule au calme (le tifo du coup d'envoi rejouera), écran géant sans
   * buteur ni mode « BUT ! », gazon sans marques (revue de l'étape 5).
   */
  function resetMatch() {
    director.reset?.();
    goalUntil = -1; board = { ...board, score: [0, 0], scorer: null, replay: false, phase: "kickoff" }; started = false;
    redrawJumbo(true);
    scars.clear();
  }
  let scarClock = null;
  function updateScars(time) {
    const sdt = scarClock == null ? 0 : Math.min(2, Math.max(0, time - scarClock)); scarClock = time;
    scars.fade(sdt);
    if (scars.dirty) { scarTex.needsUpdate = true; scars.markClean(); }
  }

  // But : célébration du stade (LED et écran « BUT ! », onde sur le terrain, flashs des photographes, foule) toujours
  // jouée ; seul l'éclair lumineux de la scène (et de la vitre) est retiré en effets réduits (B8). Équipe explicite (B9).
  function goal({ team = -1, color = "#ffffff", side, reduced = false, crowd: viaCrowd = false } = {}) {
    _c1.set(color);
    if (!reduced) {
      flashLight.color.set(color);
      flashLight.groundColor.set(color).multiplyScalar(0.3);
      flashI = 2.2;
    }
    excite = 1;
    goalPulse = 1;
    goalLed = 1; goalLedT = 4.5;
    goalTeam = team === 1 ? 1 : 0; goalUntil = nowT + 4.5; // temps réel : 4,5 s même sous rendu lent
    ledMat.uniforms.uGoalColor.value.copy(_c1);
    pitchU.uPulseColor.value.copy(_c1);
    glassU.uFlashColor.value.copy(_c1);
    flashRate = 1;
    // appelant sans directeur d'événements (ancienne API) : la foule réagit quand même
    if (viaCrowd) director.event({ type: "GOAL", team: team === 0 || team === 1 ? team : side > 0 ? 0 : 1 }, {});
    redrawJumbo(false);
  }
  // Ancienne API (compatibilité) : équipe déduite de la couleur si absente
  function flash(color = "#ffffff", opts = {}) {
    let team = opts.team;
    if (team == null) {
      _c1.set(color);
      const dH = colorDist(_c2.set(homeColor), _c1), dA = colorDist(_c2.set(awayColor), _c1);
      team = dH < 0.06 && dH <= dA ? 0 : dA < 0.06 ? 1 : -1;
    }
    goal({ team, color, side: opts.side ?? 1, reduced: !!opts.reduced, crowd: true });
  }

  // ── Impacts sur la vitre (ondes) ──
  const hits = glassU.uHits.value, hitAmp = glassU.uHitAmp.value;
  let hitCursor = 0;
  /** Impact du ballon sur la paroi vitrée la plus proche (ignoré loin des parois ou dans l'embouchure du but). */
  function glassImpact(pos, strength = 1) {
    if (!pos) return false;
    const ax = Math.abs(pos.x), az = Math.abs(pos.z), y = pos.y ?? 0.5;
    if (y > WALL_H) return false;
    let px = pos.x, pz = pos.z;
    const dz = HW - az, dx = HL - ax;
    if (dz < 0.7 && dz <= dx) pz = Math.sign(pos.z) * HW;
    else if (dx < 0.7 && (az > GOAL_HW || y > GOAL_H)) px = Math.sign(pos.x) * HL;
    else return false;
    const now = clockU.value;
    for (let i = 0; i < 4; i++) { const h = hits[i]; if (now - h.w < 0.35 && Math.hypot(h.x - px, h.y - y, h.z - pz) < 1.2) return false; }
    hits[hitCursor].set(px, Math.max(0.15, y), pz, now);
    hitAmp[hitCursor] = Math.min(1.5, Math.max(0.3, strength));
    hitCursor = (hitCursor + 1) % 4;
    glassU.uHitOn.value = 1;
    return true;
  }

  // Impact du ballon dans un filet (side : -1 but gauche/domicile, +1 but droit/extérieur)
  const _lp = new THREE.Vector3();
  function netImpact(side, pos, strength = 1) {
    const n = side < 0 ? nets.home : nets.away;
    if (!n || !pos) return;
    n.group.updateWorldMatrix(true, false);
    _lp.set(pos.x, pos.y, pos.z);
    n.group.worldToLocal(_lp);
    _lp.x = Math.min(HL + GOAL_D, Math.max(HL, _lp.x));
    _lp.y = Math.min(GOAL_H, Math.max(0.1, _lp.y));
    _lp.z = Math.min(GOAL_HW, Math.max(-GOAL_HW, _lp.z));
    const u = n.mat.uniforms;
    u.uImp.value.copy(_lp);
    u.uT.value = 0;
    u.uAmp.value = 0.6 * Math.min(1.6, Math.max(0.25, strength));
  }

  // détection automatique (si update reçoit la position du ballon) : filets, et rebonds sur la vitre (le ballon
  // repart vers le terrain près d'une paroi) — fonctionne aussi pendant les ralentis
  const prevBall = new THREE.Vector3(), prevVel = new THREE.Vector3(); let hasPrev = false;
  const _bv = new THREE.Vector3();
  function trackBall(b, dt) {
    const spd = hasPrev && dt > 0 ? prevBall.distanceTo(b) / dt : 0;
    if (hasPrev && dt > 0) {
      _bv.set(b.x - prevBall.x, b.y - prevBall.y, b.z - prevBall.z).divideScalar(dt);
      const sz = Math.sign(b.z), sx = Math.sign(b.x);
      if (HW - Math.abs(b.z) < 0.6 && prevVel.z * sz > 2 && _bv.z * sz < 0) glassImpact(b, Math.abs(prevVel.z) / 10);
      else if (HL - Math.abs(b.x) < 0.6 && prevVel.x * sx > 2 && _bv.x * sx < 0) glassImpact(b, Math.abs(prevVel.x) / 10);
      prevVel.copy(_bv);
    }
    prevBall.set(b.x, b.y, b.z); hasPrev = true;
    for (const [key, s] of [["home", -1], ["away", 1]]) {
      const ax = s * b.x, n = nets[key];
      const inside = ax > HL && Math.abs(b.z) < GOAL_HW + 0.1 && b.y < GOAL_H + 0.1;
      const touching = inside && (ax > HL + GOAL_D - 0.2 || Math.abs(b.z) > GOAL_HW - 0.25 || b.y > GOAL_H - 0.25);
      if (touching && n.armed && spd > 1.2) { netImpact(s, b, spd / 14); n.armed = false; }
      else if (!touching) n.armed = true;
    }
  }

  function update(dt, time, ball, cam) {
    dt = Math.min(dt || 0, 0.1);
    clockT += dt;
    if (!Number.isFinite(time)) time = clockT;
    clockU.value = time; nowT = time;
    if (!crowdTicked) director.update(dt, { phase: "play" }); // sans contexte de jeu : excitation de base
    crowdTicked = false;
    excite *= Math.exp(-dt * 0.3);
    crowdSys.applyReactions(director);
    if (director.ola.seq !== olaSeq) { olaSeq = director.ola.seq; waveT = 0; crowdSys.uniforms.uWaveA0.value = director.ola.a0; }
    if (waveT >= 0) { waveT += dt; if (waveT > 8) waveT = -1; }
    crowdSys.uniforms.uWaveT.value = waveT;
    flashI *= Math.exp(-dt * 2.6);
    flashLight.intensity = flashI;
    goalPulse *= Math.exp(-dt * 1.2);
    flashRate *= Math.exp(-dt * 0.35);
    flashClock += dt * (1 + flashRate * 7);
    flashU.uClock.value = flashClock;
    flashU.uRate.value = flashRate;
    // LED : défilement ; mode « BUT ! » pendant quelques secondes
    ledMat.uniforms.uOffset.value = (ledMat.uniforms.uOffset.value + dt * 0.035) % 1;
    if (goalLedT > 0) goalLedT -= dt; else goalLed = Math.max(0, goalLed - dt * 1.5);
    ledMat.uniforms.uGoal.value = goalLed;
    ledMat.uniforms.uTime.value = time;
    ledMat.uniforms.uGoalOffset.value = (ledMat.uniforms.uGoalOffset.value + dt * 0.25) % 1;
    scrMat.uniforms.uTime.value = time;
    if (goalUntil > 0 && nowT < goalUntil + 0.5) redrawJumbo(false); // clignotement « BUT ! » puis retour au direct
    const pulse = 0.5 + 0.1 * Math.sin(time * 2.2) + goalPulse * 0.45;
    // halo derrière le filet : atténué quand la caméra est tout près du but (il ne doit pas masquer le jeu)
    for (const side of [-1, 1]) { const d = cam ? Math.hypot(cam.x - side * (HL + 0.6), cam.z) : 99; goalGlow.setAlpha(side, "panel", pulse * (0.35 + 0.65 * THREE.MathUtils.smoothstep(d, 3, 10))); }
    pitchU.uPulse.value = goalPulse > 0.02 ? goalPulse : 0;
    pitchMat.emissiveIntensity = HDR.lines * (1 + goalPulse * 0.8);
    glassU.uFlash.value = flashI * 0.25;
    if (glassU.uHitOn.value && hits.every(h => time - h.w > 1.7)) glassU.uHitOn.value = 0;
    for (const k of ["home", "away"]) { const u = nets[k].mat.uniforms.uT; u.value = Math.min(99, u.value + dt); }
    if (ball) trackBall(ball, dt);
    updateScars(time);
  }

  // Ancienne API : ambiance globale (0..1) — sans effet quand le directeur reçoit le contexte de jeu (crowdTick)
  function setCrowdExcitement(v) { void v; }

  function dispose() {
    scene.remove(group);
    disposeTree(group);
    crowdSys.dispose();
    for (const t of extraTex) t.dispose();
    env?.dispose();
    scene.fog = prevFog;
    scene.background = prevBg;
  }

  return {
    group, parts, update, setTeamColors, flash, goal, setCrowdExcitement, setQuality, netImpact, glassImpact, dispose,
    crowdEvent, crowdTick, setBench, setScoreboard, setBrandDrawer, setLabels, scar, scarUndoable, unscar, resetMatch,
    get quality() { return q; },
    get crowdLoudness() { return director.loudness; },
    get crowdDirector() { return director; },
    get environment() { return env?.texture || null; },
    // marque (diagnostic, tests) : mode de l'écran géant, textes du ruban LED et du bandeau « BUT ! », marque injectée
    get brand() { return { jumboMode: jumboPrev.split("§")[0], led: ledTex.userData.info?.texts || [], goalBanner: goalLedTex.userData.texts || [], custom: !!brand.custom, rev: brandRev }; },
  };
}

function colorDist(a, b) { return Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b); }
