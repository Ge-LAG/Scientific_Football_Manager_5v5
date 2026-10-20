// Gazon (W-057 A5) : masque d'usure (embouchures des buts, points de penalty, rond central, couloir de jeu) et
// champ de cicatrices dynamiques (tacles glissés, plongeons, dérapages) qui s'estompent lentement.
// Module pur (aucun import three) : les données sont des Uint8Array envoyées telles quelles au GPU (texture R8,
// un octet par texel) ; testé sous Node.
// Repère : colonne = x de −HX à +HX, ligne = z de −HZ à +HZ (ligne 0 = z = −HZ), comme l'échantillonnage du shader
// du terrain (uv = ((x + HX) / 2HX, (z + HZ) / 2HZ)).
import { FIELD, PEN_D } from "../../../shared/action/sim.js";

const HX = FIELD.HX, HZ = FIELD.HZ;
const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);

// bruit de valeur déterministe (aucun Math.random : même gazon sur tous les écrans)
function hash2(ix, iz, seed) {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iz | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export function valueNoise(x, z, seed = 1) {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz, seed), b = hash2(ix + 1, iz, seed), c = hash2(ix, iz + 1, seed), d = hash2(ix + 1, iz + 1, seed);
  return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sz;
}

// tache elliptique douce (1 au centre, ≈ 0,2 au bord de l'ellipse)
const blob = (x, z, cx, cz, rx, rz) => Math.exp(-1.6 * (((x - cx) / rx) ** 2 + ((z - cz) / rz) ** 2));

/**
 * Usure du gazon (0 neuf … 1 pelé) au point (x, z) du terrain, en mètres : ligne du gardien et surface de but (les
 * plus usées), points de penalty, point et rond central, léger couloir de jeu dans l'axe ; plaques irrégulières.
 */
export function wearAt(x, z) {
  let keep = 1;
  const add = w => { keep *= 1 - clamp01(w); };
  for (const s of [-1, 1]) {
    const gx = s * HX;
    add(0.95 * blob(x, z, gx - s * 0.75, 0, 0.95, FIELD.GOAL_HW + 0.3)); // va-et-vient du gardien devant sa cage
    add(0.6 * blob(x, z, gx - s * 2.4, 0, 2.3, 3.2));                     // surface de but
    add(0.55 * blob(x, z, s * (HX - PEN_D), 0, 0.6, 0.6));               // point de penalty
  }
  add(0.6 * blob(x, z, 0, 0, 1.0, 1.0));   // point central (coups d'envoi)
  add(0.3 * blob(x, z, 0, 0, 4.4, 4.4));   // rond central
  add(0.14 * Math.exp(-((z / 6.5) ** 2))); // couloir de jeu dans l'axe
  const n = valueNoise(x * 0.9, z * 0.9, 7) * 0.6 + valueNoise(x * 2.3, z * 2.3, 11) * 0.4;
  return clamp01((1 - keep) * (0.5 + 0.95 * n));
}

/** Masque d'usure size × size (octets 0..255), statique. */
export function buildWearMask(size = 256) {
  const data = new Uint8Array(size * size);
  for (let v = 0; v < size; v++) {
    const z = ((v + 0.5) / size) * 2 * HZ - HZ;
    for (let u = 0; u < size; u++) {
      const x = ((u + 0.5) / size) * 2 * HX - HX;
      data[v * size + u] = Math.round(wearAt(x, z) * 255);
    }
  }
  return data;
}

/**
 * Champ de cicatrices (size × size octets) : marques sombres posées par stamp() puis effacées linéairement en
 * fadeSeconds (par paliers de `step` unités, pour ne renvoyer la texture au GPU que toutes les ~2 s).
 * @param {object} [o]
 * @param {number} [o.size=512]
 * @param {number} [o.fadeSeconds=150]  durée d'effacement complet d'une marque à pleine profondeur
 * @param {number} [o.step=3]           palier d'effacement (unités sur 255)
 */
export function createScarField({ size = 512, fadeSeconds = 150, step = 3 } = {}) {
  const data = new Uint8Array(size * size);
  const secPerStep = (fadeSeconds * step) / 255;
  let dirty = false, acc = 0, stamps = 0;
  let u0 = size, v0 = size, u1 = -1, v1 = -1; // rectangle englobant des texels non nuls
  const texU = x => ((x + HX) / (2 * HX)) * size, texV = z => ((z + HZ) / (2 * HZ)) * size;

  /**
   * Marque elliptique orientée : centre (x, z), direction (dx, dz), longueur et largeur (m), profondeur 0..1.
   * Les marques se cumulent (saturées à 255) ; bords irréguliers (bruit déterministe par texel).
   * @returns {number} nombre de texels modifiés (0 hors du terrain)
   */
  // rectangle de texels couvert par une marque (bornes incluses)
  function rectOf({ x, z, dx = 1, dz = 0, len = 1, width = 0.4 }) {
    const dl = Math.hypot(dx, dz) || 1; dx /= dl; dz /= dl;
    const L = Math.max(0.05, len / 2), W = Math.max(0.05, width / 2);
    const ex = Math.abs(dx) * L + Math.abs(dz) * W, ez = Math.abs(dz) * L + Math.abs(dx) * W;
    return {
      ua: Math.max(0, Math.floor(texU(x - ex))), ub: Math.min(size - 1, Math.ceil(texU(x + ex))),
      va: Math.max(0, Math.floor(texV(z - ez))), vb: Math.min(size - 1, Math.ceil(texV(z + ez))),
    };
  }
  function stamp({ x, z, dx = 1, dz = 0, len = 1, width = 0.4, depth = 0.8, seed = 0 } = {}) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return 0;
    const { ua, ub, va, vb } = rectOf({ x, z, dx, dz, len, width });
    const dl = Math.hypot(dx, dz) || 1; dx /= dl; dz /= dl;
    const L = Math.max(0.05, len / 2), W = Math.max(0.05, width / 2), D = clamp01(depth) * 255;
    let n = 0; const sd = (seed | 0) + 17 * ++stamps;
    for (let v = va; v <= vb; v++) {
      const pz = ((v + 0.5) / size) * 2 * HZ - HZ - z;
      for (let u = ua; u <= ub; u++) {
        const px = ((u + 0.5) / size) * 2 * HX - HX - x;
        const a = px * dx + pz * dz, b = -px * dz + pz * dx;
        const q = (a / L) ** 2 + (b / W) ** 2;
        if (q >= 1) continue;
        // profil : sillon plus marqué au centre, mottes arrachées irrégulières sur les bords
        const k = Math.pow(1 - q, 0.55) * (0.62 + 0.55 * hash2(u, v, sd));
        const i = v * size + u, val = data[i] + Math.round(D * Math.min(1, k));
        data[i] = val > 255 ? 255 : val; n++;
        if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v;
      }
    }
    if (n) dirty = true;
    return n;
  }

  /**
   * Comme stamp(), mais renvoie un jeton qui permet de retirer exactement la marque (restore) : utilisé pendant le
   * ralenti d'un but pour masquer les marques laissées APRÈS l'instant rejoué (revue de l'étape 5). null si aucun texel.
   * Les jetons se restaurent dans l'ordre inverse de la pose (marques superposées).
   */
  function stampUndoable(m = {}) {
    if (!Number.isFinite(m.x) || !Number.isFinite(m.z)) return null;
    const { ua, ub, va, vb } = rectOf(m);
    if (ub < ua || vb < va) return null;
    const w = ub - ua + 1, h = vb - va + 1, before = new Uint8Array(w * h);
    for (let v = 0; v < h; v++) before.set(data.subarray((va + v) * size + ua, (va + v) * size + ua + w), v * w);
    return stamp(m) ? { ua, va, w, h, before } : null;
  }
  /** Retire une marque posée par stampUndoable (rétablit les texels d'avant la pose). */
  function restore(tok) {
    if (!tok) return;
    for (let v = 0; v < tok.h; v++) data.set(tok.before.subarray(v * tok.w, (v + 1) * tok.w), (tok.va + v) * size + tok.ua);
    if (tok.ua < u0) u0 = tok.ua; if (tok.va < v0) v0 = tok.va;
    if (tok.ua + tok.w - 1 > u1) u1 = tok.ua + tok.w - 1; if (tok.va + tok.h - 1 > v1) v1 = tok.va + tok.h - 1;
    dirty = true;
  }

  /** Effacement lent ; true si les données ont changé (texture à renvoyer). */
  function fade(dt) {
    if (u1 < 0) { acc = 0; return false; }
    acc += Math.max(0, dt || 0);
    if (acc < secPerStep) return false;
    const k = Math.floor(acc / secPerStep); acc -= k * secPerStep;
    const sub = k * step;
    let any = false;
    for (let v = v0; v <= v1; v++) {
      for (let i = v * size + u0, e = v * size + u1; i <= e; i++) {
        const val = data[i]; if (!val) continue;
        data[i] = val > sub ? val - sub : 0;
        if (data[i]) any = true;
      }
    }
    if (!any) { u0 = v0 = size; u1 = v1 = -1; }
    dirty = true;
    return true;
  }

  /** Profondeur (0..1) au point (x, z). */
  function sample(x, z) {
    const u = Math.floor(texU(x)), v = Math.floor(texV(z));
    if (u < 0 || v < 0 || u >= size || v >= size) return 0;
    return data[v * size + u] / 255;
  }

  function clear() { data.fill(0); u0 = v0 = size; u1 = v1 = -1; acc = 0; dirty = true; }

  return {
    data, size, stamp, stampUndoable, restore, fade, sample, clear,
    get dirty() { return dirty; },
    markClean() { dirty = false; },
    get empty() { return u1 < 0; },
  };
}

// Paramètres des marques par geste (m) : tacle glissé = sillon long, plongeon = empreinte du corps, dérapage = trace
// courte et légère
export const SCAR_KINDS = Object.freeze({
  slide: Object.freeze({ width: 0.42, depth: 0.85, minLen: 0.9, maxLen: 3.2 }),
  dive: Object.freeze({ len: 1.8, width: 0.62, depth: 0.8, offset: 0.4 }),
  skid: Object.freeze({ len: 0.75, width: 0.26, depth: 0.32 }),
});

/**
 * Marque d'un tacle glissé entre le début (x0, z0) et la fin (x1, z1) de la glissade ; si le joueur n'a presque pas
 * glissé, sillon minimal dans la direction du regard (facing : angle de la simulation, direction (cos, sin)).
 */
export function slideScar(x0, z0, x1, z1, facing = 0) {
  const K = SCAR_KINDS.slide;
  let dx = x1 - x0, dz = z1 - z0, d = Math.hypot(dx, dz);
  if (d < 0.3) { dx = Math.cos(facing); dz = Math.sin(facing); d = 0; }
  const len = Math.min(K.maxLen, Math.max(K.minLen, d));
  const dl = Math.hypot(dx, dz) || 1;
  // sillon centré sur la glissade (ou devant le joueur s'il n'a pas bougé)
  const cx = d > 0 ? (x0 + x1) / 2 : x1 + (dx / dl) * len * 0.35, cz = d > 0 ? (z0 + z1) / 2 : z1 + (dz / dl) * len * 0.35;
  return { x: cx, z: cz, dx: dx / dl, dz: dz / dl, len, width: K.width, depth: K.depth };
}

/** Empreinte d'un plongeon du gardien : le long de z (sens du plongeon dirZ = ±1, monde), décalée côté réception. */
export function diveScar(x, z, dirZ) {
  const K = SCAR_KINDS.dive, s = dirZ < 0 ? -1 : 1;
  return { x, z: z + s * K.offset, dx: 0, dz: 1, len: K.len, width: K.width, depth: K.depth };
}

/**
 * Détecteur de dérapages : changement brusque du vecteur vitesse (freinage ou crochet) à pleine course.
 * check(slot, t, vx, vz) → marque { x?, dx, dz, len, width, depth } (sans position : l'appelant la fournit) ou null.
 * @param {object} [o]
 * Réglage mesuré sur des matchs de bots (2 × 90 s) : ≈ 50 marques par match (≈ 10 visibles à la fois).
 * @param {number} [o.minSpeed=7.5]  vitesse minimale avant le dérapage (m/s : sprint)
 * @param {number} [o.dv=7.5]        variation de vitesse (vecteur, m/s) dans la fenêtre : arrêt net ou crochet ≥ 60°
 * @param {number} [o.window=0.35]   fenêtre d'observation (s)
 * @param {number} [o.cooldown=6]    délai minimal entre deux marques d'un même joueur (s)
 */
export function createSkidDetector({ minSpeed = 7.5, dv = 7.5, window = 0.35, cooldown = 6 } = {}) {
  const st = [];
  function check(slot, t, vx, vz) {
    if (!Number.isFinite(t)) return null;
    const s = (st[slot] ||= { h: [], last: -Infinity });
    // horloge revenue en arrière (nouveau match, ralenti) : historique oublié
    if (s.h.length && t < s.h[s.h.length - 1].t) { s.h.length = 0; s.last = -Infinity; }
    s.h.push({ t, vx, vz });
    while (s.h.length > 1 && s.h[0].t < t - window) s.h.shift();
    if (t - s.last < cooldown) return null;
    let best = null, bestDv = 0;
    for (const o of s.h) {
      if (Math.hypot(o.vx, o.vz) < minSpeed) continue;
      const d = Math.hypot(vx - o.vx, vz - o.vz);
      if (d > bestDv) { bestDv = d; best = o; }
    }
    if (!best || bestDv < dv) return null;
    s.last = t; s.h.length = 0;
    const K = SCAR_KINDS.skid, sp = Math.hypot(best.vx, best.vz) || 1;
    return { dx: best.vx / sp, dz: best.vz / sp, len: K.len, width: K.width, depth: K.depth };
  }
  function reset() { st.length = 0; }
  return { check, reset };
}

// durée (s) après le début de l'action à laquelle la marque est posée : fin de la glissade, réception du plongeon
export const SCAR_AT = Object.freeze({ tackle: 0.4, dive: 0.42 });

/**
 * Marques du gazon tirées du flux d'instantanés de la simulation (indépendant de la cadence d'affichage : rien n'est
 * manqué sous rendu lent). Un tacle glissé (action « tackle » ; le tacle debout est « poke ») laisse un sillon du début
 * à la fin de la glissade, un plongeon (« dive ») une empreinte côté réception, un dérapage à pleine course une trace
 * légère. Chaque marque porte le temps de simulation t où elle apparaît : l'appelant la pose quand son horloge
 * d'affichage atteint t.
 * observe(snap, prev) → [{ kind: "slide"|"dive"|"skid", t, x, z, dx, dz, len, width, depth }]
 */
export function createTurfMarks(o = {}) {
  const skids = createSkidDetector(o.skid);
  let st = [];
  const markOf = s => ({ kind: s.action === "dive" ? "dive" : "slide", t: s.t1,
    ...(s.action === "dive" ? diveScar(s.x1, s.z1, s.dir) : slideScar(s.x0, s.z0, s.x1, s.z1, s.facing)) });
  function observe(snap, prev) {
    const out = [];
    if (!snap?.p) return out;
    if (prev && snap.t < prev.t - 0.5) reset(); // nouveau match
    const play = snap.ph === "play" && (!prev || prev.ph === "play");
    for (let i = 0; i < snap.p.length; i++) {
      const P = snap.p[i]; if (!P) continue;
      const s = (st[i] ||= { action: "", done: true });
      const kind = SCAR_AT[P[8]] != null ? P[8] : "";
      // geste terminé (ou remplacé) avant sa phase de marque : marque à la dernière position connue
      if (s.action && !s.done && kind !== s.action) { out.push(markOf(s)); s.done = true; }
      if (kind && kind !== s.action) Object.assign(s, { t0: snap.t, x0: P[0], z0: P[1], dir: P[10] || 1, done: false });
      s.action = kind;
      if (kind && !s.done) {
        Object.assign(s, { x1: P[0], z1: P[1], t1: snap.t, facing: P[4] || 0 });
        if (P[10]) s.dir = P[10];
        if (snap.t - s.t0 >= SCAR_AT[kind]) { out.push(markOf(s)); s.done = true; }
      }
      // dérapage : en jeu, hors geste et hors plongeon
      if (play && !kind && !(P[6] & 4)) {
        const m = skids.check(i, snap.t, P[2], P[3]);
        if (m) out.push({ kind: "skid", t: snap.t, ...m, x: P[0] + m.dx * 0.25, z: P[1] + m.dz * 0.25 });
      }
    }
    return out;
  }
  function reset() { st = []; skids.reset(); }
  return { observe, reset };
}
