// Rendu des portraits de carte SUR LA PAGE (W-062 A5) — repli seulement : le rendu normal se fait dans un worker
// (headshotWorker.js, rien sur le fil principal). Sert aux navigateurs sans WebGL dans les workers (OffscreenCanvas).
// Chargé à la demande par headshot.js (Three.js hors du paquet initial). Un seul contexte WebGL, réutilisé pour toute
// la file puis libéré après RELEASE_MS d'inactivité.
import { createHeadshotScene, drawHeadshot, disposeHeadshotScene, WEBP_QUALITY } from "./headshotScene.js";

const RELEASE_MS = 8000;
let ctx = null, releaseTimer = 0;

/** Portrait d'un scientifique : data URL (WebP si le navigateur sait l'encoder, sinon PNG), ou null. */
export async function renderHeadshot({ charId, look = null, color = "", size = 320 }) {
  clearTimeout(releaseTimer);
  try {
    ctx ||= createHeadshotScene(document.createElement("canvas"));
    if (!drawHeadshot(ctx, { charId, look, color, size })) return null;
    const url = ctx.canvas.toDataURL("image/webp", WEBP_QUALITY);
    return url && url.length > 64 ? url : null;
  } finally {
    releaseTimer = setTimeout(release, RELEASE_MS);
  }
}

/** Libère le contexte WebGL (rappelé automatiquement après RELEASE_MS sans rendu). */
export function release() {
  clearTimeout(releaseTimer);
  disposeHeadshotScene(ctx);
  ctx = null;
}
