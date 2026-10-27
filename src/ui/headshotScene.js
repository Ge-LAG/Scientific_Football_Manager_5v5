// Scène des portraits de carte (W-062 A5), commune au rendu dans un worker (headshotWorker.js, OffscreenCanvas : rien
// sur le fil principal) et au repli sur la page (headshotRenderer.js, navigateurs sans WebGL dans les workers).
// Avatar à la finesse « aperçu » (comme le vestiaire), cadrage tête et épaules de trois quarts, fond transparent (le
// cadre de la carte reste visible), éclairage studio (principale chaude, contre-jours cyan et magenta).
// N'importe que l'avatar (pas le stade, les effets ni l'audio de three/visual/index.js) : paquet plus léger.
import * as THREE from "three";
import { createAvatar } from "../three/visual/avatar.js";
import { PREVIEW_DETAIL } from "../three/visual/avatar/kit.js";
import { getPlayer } from "../../shared/data/content.js";

export const WEBP_QUALITY = 0.86;

const noWebgl = () => { const e = new Error("NO_WEBGL"); e.code = "NO_WEBGL"; return e; };

/** Contexte de rendu sur ce canevas (HTMLCanvasElement ou OffscreenCanvas) ; sans WebGL : erreur code NO_WEBGL. */
export function createHeadshotScene(canvas) {
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: "low-power" }); }
  catch { throw noWebgl(); }
  renderer.setPixelRatio(1);
  renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xcfe2ff, 0x1a1030, 0.75));
  const key = new THREE.DirectionalLight(0xfff1dd, 2.1); key.position.set(1.6, 2.6, 2.8); scene.add(key);
  const rim = new THREE.DirectionalLight(0x66e8ff, 2.6); rim.position.set(-2.6, 2.2, -2.2); scene.add(rim);
  const rim2 = new THREE.DirectionalLight(0xff66e5, 1.5); rim2.position.set(2.6, 1.4, -2.2); scene.add(rim2);
  const camera = new THREE.PerspectiveCamera(26, 1, 0.05, 20);
  return { canvas, renderer, scene, camera };
}

/** Dessine le portrait d'un scientifique dans le canevas du contexte ; faux si le scientifique est inconnu. */
export function drawHeadshot(ctx, { charId, look = null, color = "", size = 320 }) {
  const p = getPlayer(charId);
  if (!p) return false;
  const { renderer, scene, camera } = ctx;
  renderer.setSize(size, size, false);
  const avatar = createAvatar(p, { teamColor: color || p.color, teamColor2: "#10131f", isKeeper: false, quality: "high", appearance: look || undefined,
    teamMarker: false, detail: PREVIEW_DETAIL.high, outlineLod: false });
  try {
    avatar.setLabelVisible?.(false);
    avatar.setState({ speed: 0, action: "idle" }, 1 / 60);
    avatar.group.rotation.y = 0.38; // trois quarts
    scene.add(avatar.group);
    avatar.group.updateMatrixWorld(true);
    const h = p.taille || 1.8;
    const eye = h * 0.9; // hauteur des yeux (≈ 0,9 × taille)
    camera.position.set(0.1, eye, 1.75);
    camera.lookAt(0, eye - 0.13, 0); // marge au-dessus de la tête (coiffures, capuches, chapeaux)
    camera.aspect = 1; camera.updateProjectionMatrix();
    renderer.render(scene, camera);
    return true;
  } finally {
    scene.remove(avatar.group); avatar.dispose();
  }
}

/** Libère le contexte WebGL. */
export function disposeHeadshotScene(ctx) {
  if (!ctx) return;
  try { ctx.renderer.dispose(); ctx.renderer.forceContextLoss?.(); } catch { /* contexte déjà perdu */ }
}
