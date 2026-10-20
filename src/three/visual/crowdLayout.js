// Composition du public (W-057 A1) : capacité par qualité, silhouettes, tenues bicolores, peau et cheveux, zones et
// couleurs du tifo, porte-drapeaux. Module pur (aucun import three, aléa déterministe) : testé sous Node.

export const CAPACITY = Object.freeze({ low: 260, medium: 680, high: 1450, ultra: 1800 });
export const FLAGS = Object.freeze({ low: 16, medium: 44, high: 84, ultra: 104 });
// silhouettes (même géométrie, parties activées dans le shader) : cheveux courts, longs, casquette, bonnet,
// capuche, crâne rasé, coiffure volumineuse ; corpulence (mince ↔ trapu) et enfants en plus
export const VARIANTS = Object.freeze(["short", "long", "cap", "beanie", "hood", "bald", "afro"]);
export const SPECIAL = Object.freeze({ fan: 0, bench: 1, photographer: 2, coach: 3 });
// zones de tifo : 0 = virage et aile du domicile (x < 0), 1 = extérieur (x > 0), 2 = hors tifo
export const ZONE = Object.freeze({ home: 0, away: 1, none: 2 });

// Générateur pseudo-aléatoire déterministe (mulberry32), identique à visual/util.js mais sans dépendance three
export function prng(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Part des supporters du domicile selon x (domicile côté x < 0, derrière le but qu'il défend). */
export const homeShare = x => 0.5 - Math.tanh(x / 12) * 0.42;

/**
 * Zone de tifo d'une place : le virage (tribune courte) et l'aile de la tribune longue du côté de l'équipe.
 * @param {{kind:"long"|"short", x:number}} seat
 */
export function zoneOf(seat) {
  if (seat.kind === "short") return seat.x < 0 ? ZONE.home : ZONE.away;
  if (seat.x < -9) return ZONE.home;
  if (seat.x > 9) return ZONE.away;
  return ZONE.none;
}

/**
 * Apparence de chaque spectateur (indépendante des couleurs d'équipe, qui sont appliquées à la peinture).
 * @param {{x:number}[]} seats  places dans l'ordre de remplissage
 * @param {number} [seed]
 * @returns {{team:number, variant:number, build:number, skin:number, hair:number, scarf:boolean, child:boolean,
 *   style:number, shade:number, phase:number}[]}  team : 0 domicile, 1 extérieur, 2 neutre ; style : 0 maillot + écharpe
 *   claire, 1 maillot clair + écharpe d'équipe, 2 veste sombre + écharpe d'équipe
 */
export function assignFans(seats, seed = 99) {
  const r = prng(seed);
  return seats.map(s => {
    const v = r();
    const team = v < 0.78 ? (r() < homeShare(s.x) ? 0 : 1) : 2;
    const vr = r();
    // répartition des silhouettes : variété visible dès quelques dizaines de spectateurs
    const variant = vr < 0.24 ? 0 : vr < 0.4 ? 1 : vr < 0.56 ? 2 : vr < 0.68 ? 3 : vr < 0.8 ? 4 : vr < 0.9 ? 5 : 6;
    return {
      team, variant,
      build: Math.round((r() * 2 - 1) * 100) / 100,           // −1 mince … +1 trapu
      skin: Math.round(Math.pow(r(), 1.3) * 100) / 100,       // 0 clair … 1 foncé
      hair: Math.floor(r() * HAIR.length),
      scarf: team !== 2 && r() < 0.66,
      child: r() < 0.06,
      style: team === 2 ? 0 : (() => { const k = r(); return k < 0.55 ? 0 : k < 0.8 ? 1 : 2; })(),
      shade: Math.round((0.62 + r() * 0.33) * 100) / 100,
      phase: r() * 100,
    };
  });
}

export const HAIR = Object.freeze(["#1a1210", "#2e1d14", "#4a2f1d", "#6b4a2b", "#a87a45", "#d8b878", "#3a3a40", "#b8b8bc", "#8c2b1c"]);
export const NEUTRALS = Object.freeze(["#e8e8f0", "#2a2a38", "#8B5CF6", "#FFD700", "#B8FF00", "#555566", "#FF00E5", "#3b6ea8", "#c8553d"]);
export const JACKETS = Object.freeze(["#1c1f2b", "#2b2b30", "#232a3d", "#3a2f2a"]);

const hexRgb = h => { const n = parseInt(String(h).replace("#", "").slice(0, 6), 16) || 0; return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
const lum = c => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
/** Couleur secondaire d'une équipe (une seule couleur de club) : blanc cassé sur couleur sombre, bleu nuit sinon. */
export function secondaryOf(primary) {
  const c = Array.isArray(primary) ? primary : hexRgb(primary);
  return lum(c) > 0.55 ? [0.08, 0.09, 0.15] : [0.94, 0.95, 0.98];
}

/**
 * Couleurs (0..1) d'un spectateur pour des couleurs d'équipe données.
 * @returns {{shirt:number[], second:number[]}}  maillot et écharpe / accessoire
 */
export function fanColors(fan, home, away, rand = Math.random) {
  if (fan.team === 2) {
    const shirt = hexRgb(NEUTRALS[Math.floor(rand() * NEUTRALS.length)]);
    const second = hexRgb(NEUTRALS[Math.floor(rand() * NEUTRALS.length)]);
    return { shirt: shirt.map(v => v * fan.shade), second: second.map(v => v * fan.shade) };
  }
  const p = hexRgb(fan.team === 0 ? home : away), s = secondaryOf(p);
  let shirt, second;
  if (fan.style === 1) { shirt = s; second = p; }
  else if (fan.style === 2) { shirt = hexRgb(JACKETS[Math.floor(rand() * JACKETS.length)]); second = p; }
  else { shirt = p; second = s; }
  return { shirt: shirt.map(v => v * fan.shade), second: second.map(v => v * Math.min(1, fan.shade + 0.15)) };
}

/**
 * Couleur du carton de tifo d'une place (mosaïque aux couleurs de l'équipe, emblème au centre du virage — emplacement
 * réservé au logo). u : position le long de la zone (0..1), v : rang (0 devant … 1 au fond).
 * @param {"short"|"long"} kind
 * @returns {number[]} rgb 0..1
 */
export function tifoColor(kind, u, v, primary, secondary) {
  const p = Array.isArray(primary) ? primary : hexRgb(primary);
  const s = secondary ? (Array.isArray(secondary) ? secondary : hexRgb(secondary)) : secondaryOf(p);
  const W = [1, 1, 1];
  if (kind === "short") {
    // virage : fond couleur d'équipe, deux bandes diagonales, hexagone blanc (emblème) au centre
    const x = (u - 0.5) * 2.6, y = (v - 0.5) * 2;           // stand de 26 m sur 7 rangs : on étire l'emblème
    const ax = Math.abs(x), ay = Math.abs(y);
    const hex = Math.max(ax * 0.866 + ay * 0.5, ay);       // distance hexagonale
    if (hex < 0.45) return W.slice();
    if (hex < 0.62) return s.slice();
    const band = Math.abs(((u * 3 + v * 0.8) % 1) - 0.5) < 0.12;
    return band ? s.slice() : p.slice();
  }
  // aile de tribune longue : bandes horizontales alternées, liseré blanc au rang du milieu
  const row = Math.round(v * 6);
  if (row === 3) return W.slice();
  return row % 2 ? s.slice() : p.slice();
}

/**
 * Indices de places (ordre de remplissage) portant un drapeau : répartis régulièrement et toujours occupés au niveau
 * de qualité qui les affiche (le i-ème drapeau tient dans la capacité de tout niveau où count > i).
 * @param {number} nSeats  nombre de places
 * @param {(i:number) => boolean} [allowed]  places autorisées (ex. pas devant la caméra de but, D-001)
 * @returns {number[]}  indices distincts, longueur FLAGS.ultra (ou moins si peu de places)
 */
export function flagSeats(nSeats, flags = FLAGS, capacity = CAPACITY, allowed = () => true) {
  const out = [], used = new Set();
  const levels = Object.keys(flags).sort((a, b) => flags[a] - flags[b]);
  let prevF = 0, prevCap = 0;
  // place autorisée et libre la plus proche de i dans [lo, cap)
  const near = (i, lo, cap) => {
    for (let d = 0; d < cap - lo; d++) for (const j of [i + d, i - d]) if (j >= lo && j < cap && !used.has(j) && allowed(j)) return j;
    return -1;
  };
  for (const q of levels) {
    const cap = Math.min(nSeats, capacity[q]), n = flags[q] - prevF;
    if (n <= 0) continue;
    // drapeaux supplémentaires de ce niveau : répartis dans les places ajoutées par ce niveau (sinon dans toutes)
    const lo = prevF === 0 ? 0 : prevCap, span = Math.max(1, cap - lo), step = span / n;
    for (let k = 0; k < n; k++) {
      const j = near(Math.min(cap - 1, Math.floor(lo + step * (k + 0.5))), lo, cap);
      if (j >= 0) { out.push(j); used.add(j); }
    }
    prevF = flags[q]; prevCap = cap;
  }
  return out;
}
