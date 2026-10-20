// Niveaux de qualité graphique + gestionnaire adaptatif (temps de travail par image : baisse vite, remonte
// prudemment) + détection GPU. Aucun import three : utilisable partout (stade, effets, page de banc d'essai).

export const QUALITY_LEVELS = ["low", "medium", "high", "ultra"];
const SCALES = [1, 0.85, 0.72, 0.6]; // échelles de résolution après le niveau « low »

// Normalise un niveau (accepte ultra) ; défaut « high » comme le reste de la couche visuelle
export const normLevel = q => (QUALITY_LEVELS.includes(q) ? q : "high");
export const levelIndex = q => QUALITY_LEVELS.indexOf(normLevel(q));
export const atLeast = (q, min) => levelIndex(q) >= levelIndex(min);

// Fréquences d'affichage courantes (Hz) : distinguent un affichage plafonné (30 Hz en économie d'énergie, 50/60/
// 120/144 Hz…) d'une image qui rate des rafraîchissements
export const DISPLAY_RATES = [30, 50, 60, 75, 90, 100, 120, 144, 165, 240];

/**
 * Intervalle de rafraîchissement de l'affichage (ms) déduit du plus court intervalle moyen observé : fréquence
 * courante la plus proche (±5 %), sinon la fréquence courante immédiatement supérieure (des images sont manquées).
 */
export function displayInterval(minIntervalMs) {
  if (!(minIntervalMs > 0)) return 1000 / 60;
  const hz = 1000 / minIntervalMs;
  for (const r of DISPLAY_RATES) if (Math.abs(hz - r) <= r * 0.05) return 1000 / r;
  const up = DISPLAY_RATES.find(r => r > hz);
  return 1000 / (up || DISPLAY_RATES[DISPLAY_RATES.length - 1]);
}

/**
 * Intervalle d'image « sur la grille » d'un affichage de période periodMs : multiple entier (≥ 1) de la période, à
 * ±6 % près. Les horodatages de requestAnimationFrame sont calés sur la synchronisation verticale : un écran à 30 Hz
 * ne produit que des intervalles de 33, 67, 100 ms… ; un intervalle de 17 ou de 50 ms prouve un écran plus rapide
 * (60 Hz) dont des images sont manquées (GPU saturé), ce qui lève l'ambiguïté « écran lent » / « GPU saturé ».
 */
export function onDisplayGrid(intervalMs, periodMs) {
  const r = intervalMs / periodMs, m = Math.round(r);
  return m >= 1 && Math.abs(r - m) <= 0.06;
}

/**
 * Changement reporté au DÉBUT de l'image suivante (W-057 étape 4). La qualité adaptative est échantillonnée après le
 * rendu (temps de travail de l'image, B10) et un redimensionnement (ResizeObserver) arrive entre deux images :
 * appliqués aussitôt, ils redimensionnent le canevas après son rendu, ce qui efface son tampon, et l'image présentée
 * est noire (jusqu'à plusieurs centaines de ms sous rendu logiciel). Reportés, ils sont appliqués juste avant le
 * rendu suivant, dans la même tâche. Seul le dernier état demandé est appliqué.
 * @template T
 * @param {(s:T)=>void} apply
 */
export function createFrameDeferred(apply) {
  let pending = null, has = false;
  return {
    /** @param {T} s */
    push(s) { pending = s; has = true; },
    /** Applique l'état en attente (à appeler en tête d'image, avant le rendu) ; true s'il y en avait un. */
    flush() { if (!has) return false; const s = pending; pending = null; has = false; apply(s); return true; },
    get pending() { return has; },
  };
}

const emptyBucket = () => ({ t: 0, n: 0, work: 0, gpu: 0, gn: 0, off: {} });

/**
 * Gestionnaire de qualité adaptatif piloté par le TEMPS DE TRAVAIL de l'image (W-057, bogue B10) et non par des
 * images/s absolues : un affichage plafonné à 30 Hz (économie d'énergie) avec une machine au repos ne fait plus
 * baisser la qualité. Trois signaux, mesurés par seaux de 0,5 s :
 *  - charge = travail de l'image (CPU : début de l'image → fin du rendu ; GPU quand une requête de minutage est
 *    disponible) / budget, avec budget = max(1 / targetFps, intervalle d'un écran plus lent retenu) ;
 *  - cadence = intervalle moyen / budget : images manquées par rapport à la cadence visée, ou à l'écran quand il est
 *    plus lent. Un écran 120 / 144 Hz ne rend PAS la cadence plus exigeante : 60 à 100 i/s sur un écran 144 Hz sont
 *    confortables (revue de l'étape 5 : comparée à l'intervalle de l'écran, la cadence faisait tomber ces machines
 *    jusqu'à low × 0,6) ;
 *  - plancher : sous floorFps, le jeu est injouable quel que soit l'affichage.
 * Un écran plus lent que la cadence visée (30 / 50 Hz) n'est retenu que si les intervalles d'image restent sur sa
 * grille (onDisplayGrid) sur les ~10 dernières secondes : sinon (GPU saturé à 28 ou 45 i/s sur un écran 60 Hz, que
 * le plus court intervalle moyen faisait passer pour un écran 30 / 50 Hz), le budget reste 1 / targetFps.
 * On baisse vite (moyenne sur downWindow), on remonte prudemment (upWindow, allongé après chaque échec du niveau visé).
 * Cas ambigu restant, assumé : sans minutage GPU, un GPU saturé verrouillé à exactement 30 i/s sur un écran 60 Hz
 * est indiscernable d'un écran 30 Hz (mêmes intervalles de 33 ms) ; le niveau initial (détection du GPU) couvre ce cas.
 * @param {object} o
 * @param {string} [o.initial="high"]  niveau de départ
 * @param {string} [o.max]             plafond (défaut = initial : on ne dépasse jamais le choix du joueur)
 * @param {(s:{level:string, scale:number, reason:string})=>void} [o.onChange]
 * @param {number} [o.targetFps=60]    cadence visée (le budget n'est jamais plus serré que 1 / targetFps)
 * @param {number} [o.downLoad=0.9]    charge moyenne au-delà de laquelle on baisse
 * @param {number} [o.upLoad=0.55]     charge à ne pas dépasser, seau après seau, pour remonter
 * @param {number} [o.downPacing=1.12] cadence moyenne au-delà de laquelle on baisse (images manquées)
 * @param {number} [o.floorFps=22]
 * @param {number} [o.downWindow=2] s
 * @param {number} [o.upWindow=6]   s
 * @param {number} [o.minScale=0.6]
 * @param {number} [o.warmup=0.8]  s de mesures ignorées au départ (chargement des textures, premiers programmes…)
 */
export function createQualityManager({
  initial = "high", max, onChange, targetFps = 60, downLoad = 0.9, upLoad = 0.55, downPacing = 1.12, floorFps = 22,
  downWindow = 2, upWindow = 6, minScale = 0.6, warmup = 0.8,
} = {}) {
  let li = levelIndex(initial), ceil = Math.max(li, levelIndex(max || initial));
  let si = 0, locked = null;
  const scales = SCALES.filter(s => s >= minScale - 1e-6);
  const fails = new Array(QUALITY_LEVELS.length).fill(0);
  const BUCKET = 0.5, MIN_HIST = 60; // seaux de 0,5 s ; plus court intervalle moyen retenu sur 30 s
  const GRID_HIST = 20, GRID_OFF_MAX = 0.05; // grille de l'écran lent vérifiée sur 10 s ; ≤ 5 % d'images hors grille
  const targetMs = 1000 / targetFps;
  const slowRates = DISPLAY_RATES.filter(r => 1000 / r > targetMs + 1e-6); // écrans plus lents que la cadence visée
  let b = emptyBucket(), cooldown = warmup, goodT = 0, lastT = 0;
  const hist = [];    // seaux de la fenêtre de baisse
  const minHist = []; // intervalle moyen des derniers seaux (apprentissage de l'affichage)
  const gridHist = []; // derniers seaux : images hors de la grille de chaque écran lent candidat
  let stats = { fps: 0, load: 0, pacing: 1, workMs: 0, gpuMs: null, displayMs: 1000 / 60, budgetMs: targetMs, slowDisplay: false };

  const state = () => ({ level: QUALITY_LEVELS[li], scale: scales[si] });
  function emit(reason) { const s = state(); onChange?.({ ...s, reason }); }
  function resetStats(cd = 1) { b = emptyBucket(); hist.length = 0; goodT = 0; cooldown = cd; }

  function stepDown() {
    if (li > 0) { fails[li]++; li--; }
    else if (si < scales.length - 1) si++;
    else return false;
    resetStats(1.2); emit("down"); return true;
  }
  function stepUp() {
    if (si > 0) si--;
    else if (li < ceil) li++;
    else return false;
    resetStats(1.2); emit("up"); return true;
  }

  /**
   * À appeler une fois par image.
   * @param {number} [dt]          intervalle depuis l'image précédente (s) ; mesuré si absent
   * @param {number} [workMs]      temps de travail CPU de l'image (ms) ; à défaut l'intervalle (ancien comportement)
   * @param {number|null} [gpuMs]  temps GPU mesuré (ms) quand il est disponible
   */
  function sample(dt, workMs, gpuMs = null) {
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (!(dt > 0)) dt = lastT ? (now - lastT) / 1000 : 0;
    lastT = now;
    if (!(dt > 0)) return;
    if (dt > 3) { b = emptyBucket(); return; } // onglet masqué / gel prolongé : ignoré
    if (cooldown > 0) { cooldown -= dt; return; } // compilation éventuelle juste après un changement
    b.t += dt; b.n++; b.work += workMs >= 0 ? workMs : dt * 1000;
    if (gpuMs != null && gpuMs >= 0) { b.gpu += gpuMs; b.gn++; }
    for (const r of slowRates) if (!onDisplayGrid(dt * 1000, 1000 / r)) b.off[r] = (b.off[r] || 0) + 1;
    if (b.t < BUCKET) return;
    hist.push(b);
    minHist.push((b.t / b.n) * 1000); if (minHist.length > MIN_HIST) minHist.shift();
    gridHist.push(b); if (gridHist.length > GRID_HIST) gridHist.shift();
    b = emptyBucket();
    const vsync = displayInterval(Math.min(...minHist));
    // écran plus lent que la cadence visée : retenu seulement si les images restent sur sa grille
    let slowDisplay = false;
    if (vsync > targetMs + 1e-6) {
      const r = Math.round(1000 / vsync); let n = 0, off = 0;
      for (const h of gridHist) { n += h.n; off += h.off[r] || 0; }
      slowDisplay = n > 0 && off / n <= GRID_OFF_MAX;
    }
    let tt = 0, nn = 0, ww = 0, gg = 0, gn = 0;
    for (const h of hist) { tt += h.t; nn += h.n; ww += h.work; gg += h.gpu; gn += h.gn; }
    while (hist.length > 1 && tt - hist[0].t >= downWindow) { const h = hist.shift(); tt -= h.t; nn -= h.n; ww -= h.work; gg -= h.gpu; gn -= h.gn; }
    const budget = slowDisplay ? vsync : targetMs;
    const workAvg = ww / nn, gpuAvg = gn > 0 ? gg / gn : null;
    const load = Math.max(workAvg, gpuAvg ?? 0) / budget, pacing = (tt / nn) * 1000 / budget, fps = nn / tt;
    stats = { fps, load, pacing, workMs: workAvg, gpuMs: gpuAvg, displayMs: vsync, budgetMs: budget, slowDisplay };
    if (locked) return;
    if (tt >= downWindow - 1e-3 && (load > downLoad || pacing > downPacing || fps < floorFps)) { stepDown(); return; }
    // remontée : chaque seau doit rester confortable (charge, aucune image manquée)
    const h = hist[hist.length - 1];
    const hLoad = Math.max(h.work / h.n, h.gn ? h.gpu / h.gn : 0) / budget, hPacing = (h.t / h.n) * 1000 / budget;
    goodT = hLoad < upLoad && hPacing < 1.05 && h.n / h.t >= floorFps ? goodT + h.t : 0;
    const target = si > 0 ? li : li + 1;
    const need = upWindow * Math.min(4, 1 + (si > 0 ? 0 : fails[target] || 0));
    if (goodT >= need) stepUp();
  }

  /** Verrouille un niveau (échelle 1) ou reprend l'adaptation avec null. */
  function lock(level) {
    if (level == null) { locked = null; resetStats(0.5); return; }
    locked = normLevel(level);
    const changed = QUALITY_LEVELS[li] !== locked || si !== 0;
    li = levelIndex(locked); si = 0;
    resetStats(0.5);
    if (changed) emit("lock");
  }

  /** Change le plafond (ex. réglage joueur modifié) ; redescend si besoin. */
  function setMax(level) {
    ceil = levelIndex(level);
    if (li > ceil) { li = ceil; si = 0; resetStats(0.8); emit("max"); }
  }

  return {
    sample, lock, setMax,
    reset: () => { fails.fill(0); resetStats(0.5); },
    get level() { return QUALITY_LEVELS[li]; },
    get scale() { return scales[si]; },
    get fps() { return stats.fps; },
    /** Dernières mesures : { fps, load, pacing, workMs, gpuMs, displayMs } */
    get stats() { return { ...stats }; },
    get locked() { return locked; },
    get max() { return QUALITY_LEVELS[ceil]; },
  };
}

// ───────────────────────── Détection du matériel ─────────────────────────

const RX = {
  software: /swiftshader|llvmpipe|softpipe|lavapipe|software|basic render|microsoft basic|mesa offscreen|gdi generic/,
  discrete: /nvidia|geforce|rtx|gtx|quadro|radeon rx|radeon pro|rx ?\d{3,4}|arc\(tm\)? ?[ab]\d|arc [ab]\d|firepro|radeon r9|radeon hd [78]\d{3}/,
  integrated: /intel|uhd|iris|hd graphics|mali|adreno|powervr|videocore|apple gpu|radeon\(tm\) graphics|radeon graphics|vega \d+ graphics|radeon \d{3}m|tegra/,
  appleSilicon: /apple m\d/,
  highEnd: /rtx ?(20[78]0|30[6-9]0|40[6-9]0|50[6-9]0)|rx ?(6[789]\d0|7[6-9]\d0|90[67]0)|apple m\d (pro|max|ultra)/,
};

/** Informations GPU / appareil (chaînes brutes + classement). */
export function getGpuInfo(renderer) {
  let vendor = "", name = "";
  try {
    const gl = renderer?.getContext?.();
    if (gl) {
      const ext = gl.getExtension("WEBGL_debug_renderer_info");
      if (ext) { vendor = String(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) || ""); name = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || ""); }
      if (!name) name = String(gl.getParameter(gl.RENDERER) || "");
      if (!vendor) vendor = String(gl.getParameter(gl.VENDOR) || "");
    }
  } catch { /* extension indisponible */ }
  const nav = typeof navigator !== "undefined" ? navigator : {};
  const ua = String(nav.userAgent || "");
  const s = `${name} ${vendor}`.toLowerCase();
  const mobile = /mobi|android|iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && (nav.maxTouchPoints || 0) > 1);
  const software = RX.software.test(s);
  const appleSilicon = RX.appleSilicon.test(s);
  const discrete = !software && (RX.discrete.test(s) || appleSilicon);
  const integrated = !software && !discrete && RX.integrated.test(s);
  return {
    name, vendor, mobile, software, discrete, integrated, appleSilicon,
    highEnd: discrete && RX.highEnd.test(s),
    memory: nav.deviceMemory || null, // Go (Chrome seulement, plafonné à 8)
    cores: nav.hardwareConcurrency || null,
  };
}

/** Niveau de départ conseillé : logiciel → low, intégré → medium/low, dédié → high (ultra si très haut de gamme). */
export function detectInitialQuality(renderer) {
  const g = getGpuInfo(renderer);
  const mem = g.memory ?? 8, cores = g.cores ?? 4;
  let q;
  if (g.software) q = "low";
  else if (g.mobile) q = /adreno \(tm\) [6-9]\d\d|apple gpu|mali-g7\d|mali-g[6-9]\d\d|immortalis/i.test(g.name) && mem >= 4 ? "medium" : "low";
  else if (g.discrete) q = g.highEnd && cores >= 8 && mem >= 8 ? "ultra" : "high";
  else if (g.integrated) q = mem <= 4 || cores <= 4 ? "low" : "medium";
  else q = "medium";
  if (mem <= 2 || cores <= 2) q = "low";
  return q;
}
