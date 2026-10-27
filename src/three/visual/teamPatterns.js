// Motifs d'équipe pour l'option « couleurs adaptées au daltonisme » (W-045) : l'équipe 2 porte un anneau au sol en
// POINTILLÉS (l'équipe 1 garde l'anneau plein du calque instancié overlays.js), lisible même si les deux couleurs se
// confondent. Un seul appel de dessin supplémentaire, et seulement quand l'option est active (aucun effet sinon).
//
// Synchronisation sans toucher à la boucle de rendu de la vue : au début de chaque rendu de la scène
// (scene.onBeforeRender, appelé AVANT la projection et l'envoi des matrices d'instances au GPU), le calque place un
// anneau pointillé sous chaque joueur de l'équipe 2 et masque son anneau plein pour l'image en cours.
import * as THREE from "three";
import { makeCanvas, canvasTexture, cached } from "./util.js";

const MARKER = { y: 0.012, scale: 1.15, opacity: 0.62 }; // mêmes dimensions que les marqueurs pleins (overlays.js)
export const DASHES = 12, DUTY = 0.55;                    // 12 tirets, 55 % de plein
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const _m = new THREE.Matrix4(), _c = new THREE.Color();

/** Anneau en pointillés (blanc, teinté par instance), avec ou sans ombre douce, sur un canevas carré. */
export function drawDashedMarker(canvas, withBlob) {
  const g = canvas.getContext("2d"), W = canvas.width, c = W / 2;
  g.clearRect(0, 0, W, W);
  if (withBlob) {
    const gr = g.createRadialGradient(c, c, 0, c, c, c * 0.72);
    gr.addColorStop(0, "rgba(0,0,0,0.72)"); gr.addColorStop(0.55, "rgba(0,0,0,0.38)"); gr.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = gr; g.fillRect(0, 0, W, W);
  }
  g.fillStyle = "rgba(255,255,255,0.95)";
  const step = (Math.PI * 2) / DASHES;
  for (let i = 0; i < DASHES; i++) {
    const a0 = i * step, a1 = a0 + step * DUTY;
    g.beginPath(); g.arc(c, c, c * 0.98, a0, a1); g.arc(c, c, c * 0.72, a1, a0, true); g.closePath(); g.fill();
  }
  return { dashes: DASHES, duty: DUTY };
}

/**
 * @param {object} o
 * @param {number} o.max nombre d'avatars
 * @param {object} o.overlays calque des marqueurs pleins (createAvatarOverlays) : anneau plein masqué sous l'équipe 2
 * @param {THREE.Scene} [o.scene] scène de la vue : le calque s'y ajoute et se synchronise au début de chaque rendu
 * @param {() => { avatars: object[], slots: object[], teams: object[] }} o.source état courant de la vue
 */
export function createTeamPatternMarkers({ max = 10, overlays, scene = null, source }) {
  let blob = overlays?.blob !== false;
  const tex = b => cached(`av:marker:dashed:${b ? 1 : 0}`, () => { const cv = makeCanvas(128, 128); drawDashedMarker(cv, b); return canvasTexture(cv); });
  const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({ map: tex(blob), transparent: true, depthWrite: false, opacity: MARKER.opacity });
  const mesh = new THREE.InstancedMesh(geo, mat, max);
  mesh.name = "teamPatternMarkers"; mesh.frustumCulled = false; mesh.renderOrder = 1;
  for (let i = 0; i < max; i++) { mesh.setMatrixAt(i, ZERO); mesh.setColorAt(i, _c.set(0xffffff)); }
  const group = new THREE.Group(); group.name = "teamPatterns"; group.add(mesh);
  const colors = new Array(max).fill("");
  let shown = 0;

  function sync() {
    const { avatars = [], slots = [], teams = [] } = source?.() || {};
    if (overlays && overlays.blob !== blob) { blob = overlays.blob; mat.map = tex(blob); mat.needsUpdate = true; }
    let hid = false; shown = 0;
    for (let i = 0; i < max; i++) {
      const av = avatars[i]; const team = av ? slots[av.slot]?.team ?? av.team : -1;
      if (!av || team !== 1) { mesh.setMatrixAt(i, ZERO); continue; }
      const p = av.group.position;
      mesh.setMatrixAt(i, _m.makeScale(MARKER.scale, 1, MARKER.scale).setPosition(p.x, MARKER.y, p.z)); shown++;
      const col = teams[1]?.color || "#ffffff";
      if (colors[i] !== col) { colors[i] = col; mesh.setColorAt(i, _c.set(col)); mesh.instanceColor.needsUpdate = true; }
      if (overlays?.markers) { overlays.markers.setMatrixAt(i, ZERO); hid = true; } // anneau plein de l'équipe 2 masqué
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (hid) overlays.markers.instanceMatrix.needsUpdate = true;
  }

  // accroche au rendu de la scène (chaînée avec un éventuel crochet existant, rendue telle quelle à la libération)
  let prev = null, hook = null;
  if (scene) {
    scene.add(group);
    prev = scene.onBeforeRender;
    hook = function (...a) { prev?.apply(this, a); sync(); };
    scene.onBeforeRender = hook;
  }
  function dispose() {
    if (scene && scene.onBeforeRender === hook) scene.onBeforeRender = prev;
    group.parent?.remove(group); geo.dispose(); mat.dispose();
  }
  return { group, mesh, sync, dispose, get blob() { return blob; }, get shown() { return shown; } };
}
