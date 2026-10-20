// Minutage GPU d'une image (EXT_disjoint_timer_query_webgl2) quand le navigateur l'expose : alimente la qualité
// adaptative (W-057 B10) avec le temps GPU réel, en plus du temps CPU. Les résultats arrivent quelques images plus
// tard ; au plus MAX_PENDING requêtes en vol. Sans l'extension, last reste null (la qualité se contente du temps CPU).
//
// Revue de l'étape 5 : les résultats n'étaient relevés qu'en fin d'image ET seulement si une requête venait d'être
// ouverte ; dès que 4 requêtes attendaient leur résultat (GPU en retard de 4 images, à-coup du pilote), plus aucune
// requête ne s'ouvrait, donc plus aucun relevé : last restait figé pour tout le match (14,5 ms pendant 20 s
// observés sous Chrome). Désormais les résultats sont relevés à CHAQUE image, une requête sans résultat au bout de
// STALE_FRAMES images est abandonnée, et une mesure plus vieille que STALE_FRAMES images n'est plus rendue (null).

export const MAX_PENDING = 4;
export const STALE_FRAMES = 60;

export function createGpuTimer(renderer) {
  let gl = null, ext = null;
  try {
    gl = renderer?.getContext?.();
    const webgl2 = typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext;
    ext = webgl2 ? gl.getExtension("EXT_disjoint_timer_query_webgl2") : null;
  } catch { ext = null; }
  const pending = [], free = []; // pending : { q, frame } dans l'ordre d'émission
  let active = null, last = null, lastFrame = -Infinity, frame = 0, dropped = 0;

  function begin() {
    if (!ext) return;
    frame++;
    poll(); // relevé à chaque image, qu'une nouvelle requête puisse s'ouvrir ou non
    if (active || pending.length >= MAX_PENDING) return;
    try { active = free.pop() || gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, active); } catch { active = null; ext = null; }
  }
  function end() {
    if (!active) return;
    try { gl.endQuery(ext.TIME_ELAPSED_EXT); pending.push({ q: active, frame }); } catch { ext = null; }
    active = null;
  }
  function poll() {
    if (!ext) return;
    let disjoint = false;
    try { disjoint = !!gl.getParameter(ext.GPU_DISJOINT_EXT); } catch { return; }
    while (pending.length) {
      const p = pending[0];
      let ready = false;
      try { ready = !!gl.getQueryParameter(p.q, gl.QUERY_RESULT_AVAILABLE); } catch { ready = false; }
      if (!ready) {
        // résultat qui n'arrive jamais (pilote, contexte restauré…) : abandonnée pour ne pas bloquer les suivantes
        if (frame - p.frame > STALE_FRAMES) { pending.shift(); try { gl.deleteQuery(p.q); } catch { /* contexte perdu */ } dropped++; continue; }
        break;
      }
      pending.shift();
      const ns = gl.getQueryParameter(p.q, gl.QUERY_RESULT);
      // horloge GPU discontinue (changement de fréquence, autre application) : mesure invalide, ignorée
      if (!disjoint && Number.isFinite(ns)) { last = ns / 1e6; lastFrame = frame; }
      free.push(p.q);
    }
  }
  function dispose() {
    if (!gl) return;
    for (const q of [...pending.map(p => p.q), ...free, ...(active ? [active] : [])]) { try { gl.deleteQuery(q); } catch { /* contexte perdu */ } }
    pending.length = 0; free.length = 0; active = null;
  }
  return {
    begin, end, poll, dispose,
    get available() { return !!ext; },
    /** Dernier temps GPU mesuré (ms), ou null s'il n'y en a pas de récent (aucune mesure depuis STALE_FRAMES images). */
    get last() { return frame - lastFrame <= STALE_FRAMES ? last : null; },
    get pending() { return pending.length; },
    get dropped() { return dropped; },
  };
}
