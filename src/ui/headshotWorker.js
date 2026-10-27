// Worker des portraits de carte (W-062 A5, revue du lot) : Three.js et le rendu de l'avatar tournent HORS du fil
// principal (OffscreenCanvas + WebGL), la page ne reçoit que l'image (data URL WebP). Protocole (headshot.js,
// createWorkerEngine) :
//   { id, t: "probe" }               → { id, ok: true } | { id, error: "NO_WEBGL" }
//   { id, t: "render", job }         → { id, url } (url null : scientifique inconnu) | { id, error }
// Un seul contexte WebGL, gardé entre deux rendus ; la page met fin au worker après un moment sans rendu.
import "./workerCanvas.js";
import { createHeadshotScene, drawHeadshot, WEBP_QUALITY } from "./headshotScene.js";

let ctx = null;
const scene = size => (ctx ||= createHeadshotScene(new OffscreenCanvas(size || 320, size || 320)));
const toDataUrl = blob => new Promise((resolve, reject) => { const fr = new FileReader(); fr.onload = () => resolve(fr.result); fr.onerror = () => reject(fr.error); fr.readAsDataURL(blob); });

self.onmessage = async e => {
  const m = e.data || {};
  const reply = data => self.postMessage({ id: m.id, ...data });
  try {
    if (m.t === "probe") { scene(m.size); reply({ ok: true }); return; }
    if (m.t !== "render") { reply({ error: "UNKNOWN" }); return; }
    const c = scene(m.job?.size);
    if (!drawHeadshot(c, m.job || {})) { reply({ url: null }); return; }
    const blob = await c.canvas.convertToBlob({ type: "image/webp", quality: WEBP_QUALITY });
    const url = await toDataUrl(blob);
    reply({ url: typeof url === "string" && url.length > 64 ? url : null });
  } catch (err) {
    reply({ error: err?.code || "FAILED" });
  }
};
