// Calques instanciés des joueurs (W-057 A6) : étiquettes de nom (atlas canvas, toujours face caméra, sans test de
// profondeur) et marqueurs au sol (anneau d'équipe + ombre douce) pour tous les avatars en 2 appels de dessin au lieu
// de 2 par avatar. Même rendu que les Sprite / Mesh individuels qu'ils remplacent dans la vue de match.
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
