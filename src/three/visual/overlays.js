// Calques instanciés des joueurs (W-057 A6) : étiquettes de nom (atlas canvas, toujours face caméra, sans test de
// profondeur) et marqueurs au sol (anneau d'équipe + ombre douce) pour tous les avatars en 2 appels de dessin au lieu
// de 2 par avatar. Même rendu que les Sprite / Mesh individuels qu'ils remplacent dans la vue de match.
// Bulles de parole des joueurs (createSpeechBubbles, intégration vague 2) : même technique, 1 appel de dessin au plus.
import * as THREE from "three";
import { makeCanvas, canvasTexture, cached } from "./util.js";
import { drawLabel, drawMarker } from "./avatar/labels.js";

const LW = 512, LH = 128;
const LABEL_SCALE = [1.3, 0.325];
const MARKER = { y: 0.012, scale: 1.15, opacity: 0.62 };
const _m = new THREE.Matrix4(), _c = new THREE.Color();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

/**
 * @param {object} o
 * @param {number} [o.max=10]   nombre maximal de joueurs
 * @param {boolean} [o.blob=true] ombre douce sous l'anneau (sans carte d'ombre)
 */
export function createAvatarOverlays({ max = 10, blob = true } = {}) {
  const group = new THREE.Group(); group.name = "playerOverlays";

  // ── étiquettes : une ligne d'atlas par joueur ──
  const atlas = makeCanvas(LW, LH * max), ag = atlas.getContext("2d"), cell = makeCanvas(LW, LH);
  const tex = canvasTexture(atlas);
  const lGeo = new THREE.PlaneGeometry(1, 1);
  const aRow = new THREE.InstancedBufferAttribute(new Float32Array(max), 1);
  for (let i = 0; i < max; i++) aRow.setX(i, max - 1 - i); // texture retournée (flipY) : la ligne 0 est en haut
  lGeo.setAttribute("aRow", aRow);
  const lMat = new THREE.ShaderMaterial({
    uniforms: { uMap: { value: tex }, uRows: { value: max } },
    vertexShader: /* glsl */`
      attribute float aRow; uniform float uRows; varying vec2 vUv;
      void main() {
        // panneau face caméra : centre et taille lus dans la matrice d'instance (taille nulle = masqué)
        vec3 c = instanceMatrix[3].xyz;
        vec2 s = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
        vec4 mv = modelViewMatrix * vec4(c, 1.0);
        mv.xy += position.xy * s;
        gl_Position = projectionMatrix * mv;
        vUv = vec2(uv.x, (aRow + uv.y) / uRows);
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap; varying vec2 vUv;
      void main() {
        vec4 t = texture2D(uMap, vUv);
        if (t.a < 0.01) discard;
        gl_FragColor = t;
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true, depthTest: false, depthWrite: false,
  });
  const labels = new THREE.InstancedMesh(lGeo, lMat, max);
  labels.name = "playerLabels"; labels.frustumCulled = false; labels.renderOrder = 20;
  for (let i = 0; i < max; i++) labels.setMatrixAt(i, ZERO);
  group.add(labels);

  // ── marqueurs au sol ──
  const markerTex = b => cached(`av:marker:${b ? 1 : 0}`, () => { const c = makeCanvas(128, 128); drawMarker(c, b); return canvasTexture(c); });
  const mGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const mMat = new THREE.MeshBasicMaterial({ map: markerTex(blob), transparent: true, depthWrite: false, opacity: MARKER.opacity });
  /** Ombre douce sous l'anneau (quand les avatars ne projettent pas d'ombre : qualité adaptative, B5). */
  function setBlob(v) { v = !!v; if (v === blob) return; blob = v; mMat.map = markerTex(blob); }
  const markers = new THREE.InstancedMesh(mGeo, mMat, max);
  markers.name = "playerMarkers"; markers.frustumCulled = false; markers.renderOrder = 1;
  for (let i = 0; i < max; i++) { markers.setMatrixAt(i, ZERO); markers.setColorAt(i, _c.set(0xffffff)); }
  group.add(markers);

  const drawn = new Array(max).fill("");
  /** Dessine l'étiquette du joueur i (redessinée seulement si le texte change). */
  function setLabel(i, { name, num, accent }) {
    if (i < 0 || i >= max) return;
    const key = `${name}|${num}|${accent}`;
    if (drawn[i] === key) return;
    drawn[i] = key;
    drawLabel(cell, name, num, accent);
    ag.clearRect(0, i * LH, LW, LH);
    ag.drawImage(cell, 0, i * LH);
    tex.needsUpdate = true;
  }
  function setMarkerColor(i, color) {
    if (i < 0 || i >= max) return;
    markers.setColorAt(i, _c.set(color));
    markers.instanceColor.needsUpdate = true;
  }
  /** Position du joueur i (pieds en x, z), hauteur de l'étiquette, visibilité de l'étiquette et du marqueur. */
  function place(i, x, z, labelY, labelVisible = true, markerVisible = true) {
    if (i < 0 || i >= max) return;
    labels.setMatrixAt(i, labelVisible ? _m.makeScale(LABEL_SCALE[0], LABEL_SCALE[1], 1).setPosition(x, labelY, z) : ZERO);
    markers.setMatrixAt(i, markerVisible ? _m.makeScale(MARKER.scale, 1, MARKER.scale).setPosition(x, MARKER.y, z) : ZERO);
    labels.instanceMatrix.needsUpdate = true; markers.instanceMatrix.needsUpdate = true;
  }
  function hide(i) { place(i, 0, 0, 0, false, false); drawn[i] = drawn[i] && ""; }
  function dispose() {
    group.parent?.remove(group);
    lGeo.dispose(); lMat.dispose(); tex.dispose(); mGeo.dispose(); mMat.dispose();
  }
  return { group, labels, markers, setLabel, setMarkerColor, place, hide, setBlob, dispose, get blob() { return blob; } };
}

// ── Bulles de parole des joueurs (W-059 A3, intégration vague 2 : I2) ─────────────────────────────────────────────
// Réplique d'un joueur (« À moi ! », cri du power-up…) affichée ~1,5 s au-dessus de sa tête, face caméra, sans test
// de profondeur (comme les étiquettes). Un seul maillage instancié pour toutes les bulles : 1 appel de dessin pendant
// qu'une bulle est visible, AUCUN sinon (maillage masqué) — budgets de rendu inchangés hors répliques.
const BW = 512, BH = 168;                       // cellule de l'atlas : bulle + queue
export const BUBBLE_SCALE = Object.freeze([1.5, 1.5 * (BH / BW)]); // taille dans le monde à BUBBLE_REF_M de la caméra (m)
// lisibilité : la bulle grandit avec la distance à la caméra (télé, tribune), rapetisse tout près (caméra proche)
export const BUBBLE_REF_M = 14, BUBBLE_K = Object.freeze([0.7, 1.8]);
export const bubbleDistanceScale = d => (Number.isFinite(d) ? Math.min(BUBBLE_K[1], Math.max(BUBBLE_K[0], d / BUBBLE_REF_M)) : 1);
export const BUBBLE_LIFT = 0.55;                // au-dessus de l'étiquette de nom (m)
export const BUBBLE_FADE = 0.18;                // apparition / disparition (s)
const BFONT = `"Segoe UI", "Helvetica Neue", Arial, sans-serif`;

/**
 * Coupe un texte en au plus maxLines lignes de largeur maxW (measure(text) → largeur) ; ce qui ne tient pas est
 * tronqué avec « … ». Pur (testé sous Node).
 */
export function wrapBubbleText(measure, text, maxW, maxLines = 2) {
  const words = String(text || "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const lines = [];
  let cur = "", rest = null;
  for (let i = 0; i < words.length; i++) {
    const w = words[i], next = cur ? cur + " " + w : w;
    if (!cur || measure(next) <= maxW) { cur = next; continue; }
    lines.push(cur); cur = w;
    if (lines.length === maxLines - 1) { rest = words.slice(i).join(" "); cur = ""; break; }
  }
  if (rest != null) cur = rest;
  if (cur) lines.push(cur);
  // ligne trop large (dernière ligne qui regroupe le reste, ou mot unique très long) : tronquée avec « … »
  for (let i = 0; i < lines.length; i++) {
    if (measure(lines[i]) <= maxW) continue;
    let l = lines[i];
    while (l.length > 1 && measure(l + "…") > maxW) l = l.slice(0, -1).trimEnd();
    lines[i] = l + "…";
  }
  return lines;
}

/** Dessine une bulle (corps arrondi, liseré à la couleur de l'équipe, queue vers le joueur) dans une cellule BW × BH. */
export function drawBubble(g, x0, y0, text, color = "#00F0FF") {
  const W = BW, H = BH, tail = 30, bodyH = H - tail - 8, r = 34;
  g.clearRect(x0, y0, W, H);
  g.save();
  g.translate(x0, y0);
  g.beginPath();
  g.moveTo(8 + r, 4); g.lineTo(W - 8 - r, 4); g.quadraticCurveTo(W - 8, 4, W - 8, 4 + r);
  g.lineTo(W - 8, 4 + bodyH - r); g.quadraticCurveTo(W - 8, 4 + bodyH, W - 8 - r, 4 + bodyH);
  g.lineTo(W / 2 + 26, 4 + bodyH); g.lineTo(W / 2, 4 + bodyH + tail); g.lineTo(W / 2 - 22, 4 + bodyH);
  g.lineTo(8 + r, 4 + bodyH); g.quadraticCurveTo(8, 4 + bodyH, 8, 4 + bodyH - r);
  g.lineTo(8, 4 + r); g.quadraticCurveTo(8, 4, 8 + r, 4);
  g.closePath();
  g.fillStyle = "rgba(250,252,255,0.96)"; g.fill();
  g.lineWidth = 7; g.strokeStyle = color; g.stroke();
  g.fillStyle = "#0b0f24"; g.textAlign = "center"; g.textBaseline = "middle";
  let size = 50, lines = [];
  const maxW = W - 64;
  for (; size >= 30; size -= 4) {
    g.font = `800 ${size}px ${BFONT}`;
    lines = wrapBubbleText(t => g.measureText(t).width, text, maxW, 2);
    if (lines.length === 1 || size <= 34) break;
  }
  const lh = size * 1.08, cy = 4 + bodyH / 2;
  lines.forEach((l, i) => g.fillText(l, W / 2, cy + (i - (lines.length - 1) / 2) * lh + 2));
  g.restore();
  return lines;
}

/**
 * @param {object} [o]
 * @param {number} [o.rows=4] bulles simultanées au plus (une de plus remplace la plus ancienne)
 */
export function createSpeechBubbles({ rows = 4 } = {}) {
  const atlas = makeCanvas(BW, BH * rows), ag = atlas.getContext("2d");
  const tex = canvasTexture(atlas);
  const geo = new THREE.PlaneGeometry(1, 1);
  const aRow = new THREE.InstancedBufferAttribute(new Float32Array(rows), 1);
  for (let i = 0; i < rows; i++) aRow.setX(i, rows - 1 - i); // texture retournée (flipY) : la ligne 0 est en haut
  const aAlpha = new THREE.InstancedBufferAttribute(new Float32Array(rows), 1);
  aAlpha.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("aRow", aRow); geo.setAttribute("aAlpha", aAlpha);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uMap: { value: tex }, uRows: { value: rows } },
    vertexShader: /* glsl */`
      attribute float aRow; attribute float aAlpha; uniform float uRows; varying vec2 vUv; varying float vA;
      void main() {
        vec3 c = instanceMatrix[3].xyz;
        vec2 s = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
        vec4 mv = modelViewMatrix * vec4(c, 1.0);
        mv.xy += position.xy * s;
        gl_Position = projectionMatrix * mv;
        vUv = vec2(uv.x, (aRow + uv.y) / uRows); vA = aAlpha;
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap; varying vec2 vUv; varying float vA;
      void main() {
        vec4 t = texture2D(uMap, vUv);
        float a = t.a * vA;
        if (a < 0.01) discard;
        gl_FragColor = vec4(t.rgb, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true, depthTest: false, depthWrite: false,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, rows);
  mesh.name = "speechBubbles"; mesh.frustumCulled = false; mesh.renderOrder = 21; mesh.visible = false;
  for (let i = 0; i < rows; i++) mesh.setMatrixAt(i, ZERO);
  const live = new Array(rows).fill(null); // { slot, text, lines, born, until }

  /** Affiche la réplique de slot pendant ms (la bulle déjà ouverte du même joueur est remplacée). Renvoie la ligne d'atlas. */
  function show(slot, text, ms, now, { color } = {}) {
    let row = live.findIndex(b => b && b.slot === slot);
    if (row < 0) row = live.findIndex(b => !b);
    if (row < 0) { row = 0; for (let i = 1; i < rows; i++) if (live[i].born < live[row].born) row = i; }
    const lines = drawBubble(ag, 0, row * BH, text, color);
    tex.needsUpdate = true;
    const keep = live[row] && live[row].slot === slot && now < live[row].until; // même joueur : pas de nouvelle apparition
    live[row] = { slot, text, lines, born: keep ? live[row].born : now, until: now + Math.max(0.3, ms / 1000) };
    mesh.visible = true;
    return row;
  }
  /**
   * Place les bulles : posOf(slot) → { x, y, z } (haut de l'étiquette du joueur) ou null s'il n'est pas affiché ;
   * reduced : effets réduits (fondu seul, sans rebond) ; cam : position de la caméra ({ x, y, z }, taille selon la
   * distance). Renvoie true si au moins une bulle est visible.
   */
  function update(now, posOf, reduced = false, cam = null) {
    let any = false;
    for (let i = 0; i < rows; i++) {
      const b = live[i];
      if (b && now >= b.until + BUBBLE_FADE) live[i] = null;
      const p = live[i] ? posOf(b.slot) : null;
      if (!live[i] || !p) { mesh.setMatrixAt(i, ZERO); aAlpha.setX(i, 0); continue; }
      any = true;
      const age = Math.max(0, now - b.born), fadeIn = Math.min(1, age / BUBBLE_FADE), fadeOut = Math.min(1, Math.max(0, (b.until + BUBBLE_FADE - now) / BUBBLE_FADE));
      const pop = reduced ? 1 : 0.82 + 0.18 * Math.min(1, age / 0.14) + 0.05 * Math.sin(Math.min(1, age / 0.3) * Math.PI);
      const k = pop * (cam ? bubbleDistanceScale(Math.hypot(p.x - cam.x, p.y + BUBBLE_LIFT - cam.y, p.z - cam.z)) : 1);
      aAlpha.setX(i, Math.min(fadeIn, fadeOut));
      // bas de la bulle (pointe de la queue) à BUBBLE_LIFT au-dessus de l'étiquette, quelle que soit sa taille
      mesh.setMatrixAt(i, _m.makeScale(BUBBLE_SCALE[0] * k, BUBBLE_SCALE[1] * k, 1).setPosition(p.x, p.y + BUBBLE_LIFT * 0.4 + (BUBBLE_SCALE[1] * k) / 2, p.z));
    }
    mesh.instanceMatrix.needsUpdate = true; aAlpha.needsUpdate = true;
    mesh.visible = any;
    return any;
  }
  function clear() { live.fill(null); for (let i = 0; i < rows; i++) { mesh.setMatrixAt(i, ZERO); aAlpha.setX(i, 0); } mesh.visible = false; }
  function dispose() { mesh.parent?.remove(mesh); geo.dispose(); mat.dispose(); tex.dispose(); }
  return {
    mesh, show, update, clear, dispose,
    /** bulles ouvertes : [{ slot, text, lines, left (s) }] (diagnostic, tests) */
    active(now) { return live.filter(Boolean).map(b => ({ slot: b.slot, text: b.text, lines: b.lines, left: Math.max(0, +(b.until - now).toFixed(2)) })); },
    alpha: i => aAlpha.getX(i),
  };
}
