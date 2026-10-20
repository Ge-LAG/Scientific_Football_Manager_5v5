// Pro Scientific Soccer — logo « Kinetic Formula » : source unique du dessin.
// Une cellule de graphène (hexagone de verre sombre, bord néon cyan → magenta) d'où jaillit un tir : le ballon
// (molécule C60, la « fullerène » dont le motif est celui du ballon de football) sort par le sommet haut-droit,
// porté par une traînée en double hélice (ADN) dont la courbe rappelle l'effet Magnus. Lettrage maison italique
// à 12° aux coins coupés à 45° (formes pleines, aucune police requise).
//
// Module pur (aucun DOM) : une liste d'affichage (« scène ») décrit l'emblème et le lettrage ; elle est rendue en
// arbre SVG (Logo.jsx ; fichiers de public/ et écran d'attente d'index.html via brandFiles.js, module de construction
// que le jeu n'embarque pas) et en canvas 2D (brandCanvas.js).
// Niveaux de détail selon la hauteur affichée de l'emblème : full > 72 px ≥ lite > 56 ≥ mid > 40 ≥ icon > 20 ≥ fav.
// Les fichiers autonomes portent ces règles en CSS (media queries internes) ; les logos en ligne et les icônes
// sont « figés » au bon niveau (aucune feuille de style).
import { BRAND } from "../../shared/brand.js";

// Couleurs de marque (néon, nuit, encre) : celles de shared/brand.js ; le reste sert au modelé du dessin.
export const PALETTE = Object.freeze({
  ...BRAND.colors, violet: "#7a7bff", white: "#f3f6ff", paper: "#eef1f7", ballShade: "#b4bfe0",
  glass0: "#161c36", glass1: "#0b0e1c", glass2: "#07080f", sheen: "#9fb4ff", sci0: "#ffffff", sci1: "#cfd8f5", spark: "#f7ffe0",
});
const { cyan: CYAN, magenta: MAGENTA, lime: LIME, ink: INK, white: WHITE } = PALETTE;

const rad = d => (d * Math.PI) / 180;
/** Nombre court pour les attributs (d décimales, sans zéro inutile). Un entier divisé par 10^d s'écrit déjà au plus
 * court (« 12.5 », « 3 ») : pas de toFixed ni d'expression régulière, c'est la fonction la plus appelée au rendu. */
export function fmt(v, d = 1) {
  const k = 10 ** d, r = Math.round(v * k) / k;
  return String(r === 0 ? 0 : r);
}

// ── Chemins : listes de commandes absolues [op, ...] (M, L, C, A, Z), sérialisées en SVG ou tracées en canvas ──
/** Commandes → attribut d (lettres répétées omises, L implicite après M). */
export function pathD(cmds, d = 1) {
  let out = "", cur = "";
  for (const [op, ...a] of cmds) {
    if (op === "Z") { out += "Z"; cur = ""; continue; }
    const nums = a.map((v, i) => (op === "A" && (i === 3 || i === 4) ? String(v) : fmt(v, d)));
    const implicit = op !== "M" && (op === cur || (op === "L" && cur === "M"));
    out += (implicit ? " " : op) + nums.join(" ");
    cur = op;
  }
  return out;
}
const polyCmds = pts => [["M", ...pts[0]], ...pts.slice(1).map(p => ["L", ...p]), ["Z"]];
/** Catmull-Rom → courbes de Bézier cubiques (chemin ouvert). */
function catmull(points) {
  const cmds = [["M", ...points[0]]], n = points.length;
  for (let i = 0; i < n - 1; i++) {
    const p0 = points[i > 0 ? i - 1 : i], p1 = points[i], p2 = points[i + 1], p3 = points[i + 2 < n ? i + 2 : i + 1];
    cmds.push(["C", p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6, p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6, p2[0], p2[1]]);
  }
  return cmds;
}

// ── Lettrage : glyphes polygonaux (hauteur de capitale 40), italique 12°, coins coupés à 45° ──
export const SLANT = Math.tan(rad(12));
const GH = 40, ST = 8, HB = 7, CH = 9, CI = CH - ((ST + HB) / 2) * (2 - Math.SQRT2);
const YM0 = GH / 2 - HB / 2, YM1 = GH / 2 + HB / 2;
function chamfer(poly) { // [x, y, c] : un coin c > 0 est coupé à 45° de c
  const out = [], n = poly.length;
  poly.forEach(([x, y, c = 0], i) => {
    if (c <= 0) { out.push([x, y]); return; }
    for (const j of [(i - 1 + n) % n, (i + 1) % n]) {
      const [ax, ay] = poly[j], d = Math.hypot(ax - x, ay - y);
      out.push([x + ((ax - x) / d) * c, y + ((ay - y) / d) * c]);
    }
  });
  return out;
}
const area = p => p.reduce((s, q, i) => { const r = p[(i + 1) % p.length]; return s + q[0] * r[1] - r[0] * q[1]; }, 0) / 2;
const orient = (p, hole) => ((area(p) > 0) === hole ? p.slice().reverse() : p);
function isect([x1, y1], [x2, y2], [x3, y3], [x4, y4]) {
  const d = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4), t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / d;
  return [x1 + t * (x2 - x1), y1 + t * (y2 - y1)];
}
function buildGlyphs() {
  const g = {}, out = (pts, hole = false) => orient(pts, hole);
  const counter = (w, h) => out(chamfer([[ST, HB, CI], [w - ST, HB], [w - ST, h - HB, CI], [ST, h - HB]]), true);
  g.P = { w: 27, c: [out(chamfer([[0, 0, CH], [27, 0], [27, 24, CH], [ST, 24], [ST, GH], [0, GH]])), counter(27, 24)] };
  { // R : panse + jambe en un seul contour, encoche où la jambe quitte la panse
    const w = 28, hb = 24, a = 11, dw = 9;
    const i1 = isect([w, hb - CH], [w - CH, hb], [a + dw, hb - HB], [w, GH]), i2 = isect([a, hb - HB], [w - dw, GH], [0, hb], [10, hb]);
    g.R = { w, c: [out([[0, CH], [CH, 0], [w, 0], [w, hb - CH], i1, [w, GH], [w - dw, GH], i2, [ST, hb], [ST, GH], [0, GH]]), counter(w, hb)] };
  }
  g.O = { w: 30, c: [out(chamfer([[0, 0, CH], [30, 0], [30, GH, CH], [0, GH]])), counter(30, GH)] };
  g.S = { w: 28, c: [out(chamfer([[0, 0, CH], [28, 0], [28, HB], [ST, HB, CI], [ST, YM0], [28, YM0], [28, GH, CH], [0, GH], [0, GH - HB], [28 - ST, GH - HB, CI], [28 - ST, YM1], [0, YM1]]))] };
  g.C = { w: 26, c: [out(chamfer([[0, 0, CH], [26, 0], [26, HB], [ST, HB, CI], [ST, GH - HB], [26, GH - HB], [26, GH], [0, GH]]))] };
  g.I = { w: ST, c: [out([[0, 0], [ST, 0], [ST, GH], [0, GH]])] };
  g.E = { w: 25, c: [out(chamfer([[0, 0, CH], [25, 0], [25, HB], [ST, HB, CI], [ST, YM0], [22, YM0], [22, YM1], [ST, YM1], [ST, GH - HB], [25, GH - HB], [25, GH], [0, GH]]))] };
  g.F = { w: 24, c: [out(chamfer([[0, 0, CH], [24, 0], [24, HB], [ST, HB, CI], [ST, YM0], [21, YM0], [21, YM1], [ST, YM1], [ST, GH], [0, GH]]))] };
  g.T = { w: 28, c: [out(chamfer([[0, 0, HB], [28, 0], [28, HB], [18, HB], [18, GH], [10, GH], [10, HB], [0, HB]]))] }; // bout de barre coupé à 45°
  g.N = { w: 30, c: [out(chamfer([[0, 0, CH], [14, 0], [22, GH - 12], [22, 0], [30, 0], [30, GH, CH], [16, GH], [ST, 12], [ST, GH], [0, GH]]))] };
  return g;
}
export const GLYPHS = Object.freeze(buildGlyphs());
export const CAP = GH;
/**
 * Crénage optique (unités de la capitale 40, approche de base 5). Deux fûts droits se voient serrés : un peu plus
 * d'air (IE, IF, IC) ; une forme ouverte (T, F, C, E, P, S) laisse du blanc : on rapproche, sans descendre sous un
 * jour de 2,5 entre la barre et le fût voisin (N–T, T–I, F–I).
 */
export const KERN = Object.freeze({
  SC: -1.2, CI: -2.1, IE: 0.6, EN: -2.2, NT: -2.75, TI: -2.5, IF: 0.6, FI: -2.5, IC: 0.4,
  SO: -1.2, OC: -0.3, CC: -2.4, CE: -2.4, ER: -2.2, PS: -2, SS: -1.6, PR: -0.8, RO: -0.4,
});
/** Mise en page d'un texte : glyphes placés (contours en coordonnées finales) et largeur d'avance. kern : table de crénage. */
export function layoutText(txt, { x = 0, base = GH, scale = 1, track = 5, space = 15, slant = SLANT, kern = KERN } = {}) {
  let cx = x, prev = null;
  const glyphs = [];
  for (const ch of String(txt).toUpperCase()) {
    if (ch === " ") { cx += space * scale; prev = null; continue; }
    const G = GLYPHS[ch];
    if (!G) throw new Error(`glyphe absent : ${ch}`);
    if (prev) cx += (kern[prev + ch] || 0) * scale;
    const contours = G.c.map(c => c.map(([gx, gy]) => {
      const X = cx + gx * scale, Y = base - (GH - gy) * scale;
      return [X - slant * (Y - base), Y];
    }));
    glyphs.push({ ch, x: cx, w: G.w * scale, contours });
    cx += (G.w + track) * scale; prev = ch;
  }
  return { glyphs, width: cx - track * scale - x };
}
const contourCmds = list => list.flatMap(polyCmds);

// ── Emblème (repère 128 × 128) ──
const HEX_C = [56.4, 64], HEX_R = 56, RIM = 8, HALO = 14, BALL_R = 20;
const hexpts = (cx, cy, r) => Array.from({ length: 6 }, (_, i) => [cx + r * Math.cos(rad(-90 + 60 * i)), cy + r * Math.sin(rad(-90 + 60 * i))]);
const VTX = [HEX_C[0] + HEX_R * Math.cos(rad(-30)), HEX_C[1] + HEX_R * Math.sin(rad(-30))];
const BALL = [VTX[0] - 2.5, VTX[1] + 1.5]; // posé sur le sommet haut-droit : le ballon sort de la cellule
const ANG = Math.atan2(BALL[1] - HEX_C[1], BALL[0] - HEX_C[0]);
const TAIL = [HEX_C[0] - HEX_R * Math.cos(ANG), HEX_C[1] - HEX_R * Math.sin(ANG)]; // traînée née au sommet opposé
// Mode favicon (≤ 20 px) : ballon agrandi (r 27, ≈ 7 px à 16 px), recentré pour rester dans le cadre, pentagone central
// grossi (× 1,3) et pièces du pourtour gardées (sans elles, le disque se lit comme un œil), liseré sombre épaissi.
const FAV_BALL = [98, 42], FAV_R = 27, FAV_RING = 3, FAV_PENT = 1.3, FAV_A = 13;
export const EMBLEM = Object.freeze({ HEX_C, HEX_R, RIM, HALO, BALL, BALL_R, TAIL, FAV_BALL, FAV_R, FAV_RING, FAV_PENT });

const smooth = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
const SAG = 18, LAM = 50, AMAX = 13.5, W0 = 5.6, TWIST = 0.1; // TWIST : 0,3 → 0,1, brins d'épaisseur égale aux croisements
function makeHelix() {
  const chord = Math.hypot(BALL[0] - TAIL[0], BALL[1] - TAIL[1]);
  const ux = (BALL[0] - TAIL[0]) / chord, uy = (BALL[1] - TAIL[1]) / chord, nx = -uy, ny = ux;
  const ctl = [(TAIL[0] + BALL[0]) / 2 + nx * SAG, (TAIL[1] + BALL[1]) / 2 + ny * SAG]; // axe courbe : l'effet du tir
  const bez = u => [(1 - u) ** 2 * TAIL[0] + 2 * u * (1 - u) * ctl[0] + u * u * BALL[0], (1 - u) ** 2 * TAIL[1] + 2 * u * (1 - u) * ctl[1] + u * u * BALL[1]];
  const tab = [[0, 0]];
  let prev = TAIL;
  for (let i = 1; i <= 800; i++) { const q = bez(i / 800); tab.push([tab[i - 1][0] + Math.hypot(q[0] - prev[0], q[1] - prev[1]), i / 800]); prev = q; }
  const L = tab[800][0], tend = L - BALL_R * 0.5;
  const ph = Math.PI - (2 * Math.PI * (L - BALL_R * 0.75)) / LAM; // un nœud caché sous le ballon : les brins y convergent
  const axis = t => {
    const tt = Math.min(Math.max(t, 0), L);
    let lo = 0, hi = 800;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (tab[m][0] < tt) lo = m; else hi = m; }
    const [l0, u0] = tab[lo], [l1, u1] = tab[hi], u = u0 + (u1 - u0) * (l1 > l0 ? (tt - l0) / (l1 - l0) : 0);
    const a = bez(Math.max(0, u - 1e-4)), b = bez(Math.min(1, u + 1e-4)), dl = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const tx = (b[0] - a[0]) / dl, ty = (b[1] - a[1]) / dl, q = bez(u);
    return { p: [q[0] + tx * (t - tt), q[1] + ty * (t - tt)], n: [-ty, tx] };
  };
  const th = t => (2 * Math.PI * t) / LAM + ph;
  const A = t => AMAX * (0.22 + 0.78 * smooth(t / (L * 0.82))); // l'hélice s'ouvre en approchant du ballon
  const taper = t => 0.3 + 0.7 * smooth((t - 4) / 40);
  const W = (t, k) => (k == null ? W0 * 1.3 * taper(t) : W0 * taper(t) * (1 + TWIST * Math.cos(th(t) + k * Math.PI)));
  const P = (t, k) => { const { p, n } = axis(t), off = A(t) * Math.sin(th(t) + k * Math.PI); return [p[0] + n[0] * off, p[1] + n[1] * off]; };
  const normal = (t, k) => { const a = P(t - 0.05, k), b = P(t + 0.05, k), dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy); return [-dy / d, dx / d]; };
  const sep = t => { const a = P(t, 0), b = P(t, 1); return Math.hypot(a[0] - b[0], a[1] - b[1]); };
  const ribbon = (t0, t1, k) => {
    const n = Math.max(4, Math.trunc((t1 - t0) / (LAM / 10))), left = [], right = [];
    for (let i = 0; i <= n; i++) {
      const t = t0 + ((t1 - t0) * i) / n, p = P(t, k), [qx, qy] = normal(t, k), hw = W(t, k) / 2;
      left.push([p[0] + qx * hw, p[1] + qy * hw]); right.push([p[0] - qx * hw, p[1] - qy * hw]);
    }
    right.reverse();
    return [...catmull(left), ["L", ...right[0]], ...catmull(right).slice(1), ["Z"]];
  };
  const center = (t0, t1, k) => {
    const n = Math.max(3, Math.trunc((t1 - t0) / (LAM / 10)));
    return catmull(Array.from({ length: n + 1 }, (_, i) => P(t0 + ((t1 - t0) * i) / n, k)));
  };
  // barreaux (paires de bases) là où les brins sont assez écartés
  const rungs = [];
  for (let t = LAM / 8; t < tend - 4; t += LAM / 8) if (sep(t) > 7.5) rungs.push(["M", ...P(t, 0)], ["L", ...P(t, 1)]);
  // croisements dessus/dessous : le brin avant est redessiné sur un halo couleur verre
  const crossings = [], gap = 1.8;
  for (let j = Math.ceil(ph / Math.PI); ; j++) {
    const tn = ((j * Math.PI - ph) * LAM) / (2 * Math.PI);
    if (tn < 25) continue; // pas de croisement dans la queue estompée
    if (tn > tend - 6) break;
    const k = Math.cos(th(tn)) > 0 ? 0 : 1;
    let dlt = 1;
    while (dlt < LAM / 4 && !(sep(tn - dlt) > W(tn) + gap * 2 + 1 && sep(tn + dlt) > W(tn) + gap * 2 + 1)) dlt += 0.5;
    crossings.push({ t: tn, k, halo: center(tn - dlt, tn + dlt, k), width: W(tn + dlt) + gap * 2, front: ribbon(tn - dlt - 1.5, tn + dlt + 1.5, k) });
  }
  // traînée du mode favicon : une seule onde épaisse (1,5 période), arrêtée avant le ballon agrandi
  let te = L;
  while (te > 30 && Math.hypot(axis(te).p[0] - FAV_BALL[0], axis(te).p[1] - FAV_BALL[1]) < FAV_R + FAV_RING + 6 + 4) te -= 0.25;
  const fpts = Array.from({ length: 25 }, (_, i) => {
    const t = 14 + ((te - 14) * i) / 24, off = FAV_A * (0.45 + (0.55 * i) / 24) * Math.sin((3 * Math.PI * (t - 14)) / (te - 14)), { p, n } = axis(t);
    return [p[0] + n[0] * off, p[1] + n[1] * off];
  });
  // trajet de l'étincelle animée : l'axe du tir, de la queue jusque sous le ballon
  const spark = catmull(Array.from({ length: 16 }, (_, i) => axis(6 + ((L - BALL_R + 4 - 6) * i) / 15).p));
  return {
    L, tend, ph, u: [ux, uy], chord, P, sep, W, th, axis, rungs, crossings, favEnd: te, spark,
    sa: ribbon(0, tend, 0), sb: ribbon(0, tend, 1), fav: catmull(fpts),
  };
}
export const HELIX = makeHelix();

function ballParts(cx, cy, r, rot, kPent = 1) {
  const rp = 0.34 * r * kPent, rq = 0.33 * r, rc = 0.93 * r;
  const centre = Array.from({ length: 5 }, (_, i) => [cx + rp * Math.cos(rad(rot - 90 + 72 * i)), cy + rp * Math.sin(rad(rot - 90 + 72 * i))]);
  const outers = [], seams = [];
  for (let i = 0; i < 5; i++) {
    const t = rad(rot - 90 + 72 * i), ox = cx + rc * Math.cos(t), oy = cy + rc * Math.sin(t);
    const pts = Array.from({ length: 5 }, (_, j) => [ox + rq * Math.cos(t + Math.PI + rad(72 * j)), oy + rq * Math.sin(t + Math.PI + rad(72 * j))]);
    outers.push(pts); seams.push(["M", ...centre[i]], ["L", ...pts[0]]);
  }
  return { pent: polyCmds(centre), patches: outers.flatMap(polyCmds), seams };
}
const BALLP = ballParts(BALL[0], BALL[1], BALL_R - 0.6, 14);
const FAVP = ballParts(FAV_BALL[0], FAV_BALL[1], FAV_R - 0.6, 14, FAV_PENT);
// reflet néon sur le côté d'où vient le ballon (l'énergie de la traînée l'enveloppe)
const GLINT = (() => {
  const q = HELIX.axis(HELIX.L - BALL_R).p, back = Math.atan2(q[1] - BALL[1], q[0] - BALL[0]), rr = BALL_R - 1.1;
  const a0 = back - rad(62), a1 = back + rad(62);
  return { cx: BALL[0], cy: BALL[1], r: rr, a0, a1, cmds: [["M", BALL[0] + rr * Math.cos(a0), BALL[1] + rr * Math.sin(a0)], ["A", rr, rr, 0, 0, 1, BALL[0] + rr * Math.cos(a1), BALL[1] + rr * Math.sin(a1)]] };
})();
const HEX = hexpts(...HEX_C, HEX_R), HEX_IN = hexpts(...HEX_C, HEX_R - RIM / 2 - 0.2), HEX_BEVEL = hexpts(...HEX_C, HEX_R - RIM / 2 - 2.6);
const LATTICE = (() => { // réseau de graphène (motif SVG, grands formats seulement)
  const a = 6, wt = Math.sqrt(3) * a, ht = 3 * a, segs = [];
  for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) for (const [cx, cy] of [[i * wt, j * ht], [i * wt + wt / 2, j * ht + 1.5 * a]])
    segs.push(["M", cx, cy - a], ["L", cx + wt / 2, cy - a / 2], ["L", cx + wt / 2, cy + a / 2], ["L", cx, cy + a]);
  return { w: wt, h: ht, cmds: segs };
})();

// ── Niveaux de détail (seuils = hauteur affichée de l'emblème en px, cumulatifs) ──
export const LEVELS = Object.freeze([
  { name: "lite", px: 72, hide: ["k-lat", "k-fine"] },
  { name: "mid", px: 56, hide: ["k-rung"] },
  { name: "icon", px: 40, hide: ["k-seam", "k-x", "k-halo"], set: { "k-rim": { sw: 11 }, "k-sa": { stroke: "fill", sw: 3, lj: "round" }, "k-sb": { stroke: "fill", sw: 3, lj: "round" } } },
  { name: "fav", px: 20, hide: ["k-helix", "k-ball"], show: ["k-fav", "k-fball"], set: { "k-rim": { sw: 14 } } },
]);
export const DETAILS = Object.freeze(["full", ...LEVELS.map(l => l.name)]);
/** Niveau de détail d'après la hauteur affichée en px (même valeur pour les trois variantes : hauteur 128). */
export function detailFor(variant, sizePx) {
  if (!(sizePx > 0)) return "full";
  let d = "full";
  for (const l of LEVELS) if (sizePx <= l.px) d = l.name;
  return d;
}
function levelRules(detail) {
  const r = { hide: new Set(), show: new Set(), set: {} };
  for (const l of LEVELS) {
    for (const c of l.hide) r.hide.add(c);
    for (const c of l.show || []) { r.show.add(c); r.hide.delete(c); }
    for (const [c, s] of Object.entries(l.set || {})) r.set[c] = { ...r.set[c], ...s };
    if (l.name === detail) return r;
  }
  return { hide: new Set(), show: new Set(), set: {} };
}

// ── Scène : nœuds { t, cls, fill, stroke, sw, ... } ; peinture = couleur, { g: dégradé } ou { p: motif } ──
const grad = (x1, y1, x2, y2, stops) => ({ type: "linear", x1, y1, x2, y2, stops });
const GLASS_TAIL = "#0c0f1f"; // verre de la cellule autour de la queue de l'hélice
/** Couleur a posée avec l'opacité k sur le fond b (résultat opaque). */
export function mix(a, b, k) {
  const c = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)), A = c(a), B = c(b);
  return "#" + A.map((v, i) => Math.round(v * k + B[i] * (1 - k)).toString(16).padStart(2, "0")).join("");
}
const atU = d => [TAIL[0] + HELIX.u[0] * d, TAIL[1] + HELIX.u[1] * d];
function emblemDefs() {
  const [sx, sy] = atU(60), [rx, ry] = atU(HELIX.chord * 0.85);
  return {
    grads: {
      glass: grad(30, 10, 86, 122, [[0, PALETTE.glass0], [0.55, PALETTE.glass1], [1, PALETTE.glass2]]),
      rim: grad(14, 20, 104, 116, [[0, CYAN], [0.5, PALETTE.violet], [1, MAGENTA]]),
      // brins : estompés vers la queue par un mélange opaque avec le verre (et non par transparence) — le brin avant
      // redessiné aux croisements se superpose alors sans laisser de raccord visible
      sa: grad(TAIL[0], TAIL[1], sx, sy, [[0, mix(CYAN, GLASS_TAIL, 0.3)], [1, CYAN]]),
      sb: grad(TAIL[0], TAIL[1], sx, sy, [[0, mix(MAGENTA, GLASS_TAIL, 0.3)], [1, MAGENTA]]),
      rg: grad(TAIL[0], TAIL[1], rx, ry, [[0, LIME, 0.1], [1, LIME]]), // barreaux : opacité 1 près du ballon
      sheen: grad(0, 8, 0, 70, [[0, PALETTE.sheen, 0.1], [1, PALETTE.sheen, 0]]),
      latfade: grad(10, 10, 90, 110, [[0, "#fff", 0.5], [0.7, "#fff", 0]]),
      spark: { type: "radial", stops: [[0.2, LIME, 0.9], [1, LIME, 0]] },
    },
    clips: {
      in: [{ t: "path", cmds: polyCmds(HEX_IN) }],
      bc: [{ t: "circle", cx: BALL[0], cy: BALL[1], r: BALL_R }],
      fbc: [{ t: "circle", cx: FAV_BALL[0], cy: FAV_BALL[1], r: FAV_R }],
    },
    masks: { lm: [{ t: "rect", x: 0, y: 0, w: 128, h: 128, fill: { g: "latfade" } }] },
    patterns: { lat: { w: LATTICE.w, h: LATTICE.h, x: HEX_C[0], y: HEX_C[1], kids: [{ t: "path", cmds: LATTICE.cmds, fill: null, stroke: CYAN, sw: 0.6 }] } },
  };
}
const ballNodes = (animated, mono, c) => {
  const patches = [
    { t: "path", cls: "k-pent", cmds: BALLP.pent },
    { t: "path", cls: "k-patch", cmds: BALLP.patches },
    { t: "path", cls: "k-seam", cmds: BALLP.seams, fill: null, stroke: mono ? c : INK, sw: 1.3 },
  ];
  // animation : rotation lente du ballon (effet Magnus) ; le cadre invisible centre la rotation sur le ballon
  const spin = animated ? { t: "g", cls: "k-spin", kids: [{ t: "rect", x: BALL[0] - 26, y: BALL[1] - 26, w: 52, h: 52, fill: null }, ...patches] } : null;
  if (mono) return [{ t: "g", cls: "k-ball", kids: [
    { t: "circle", cx: BALL[0], cy: BALL[1], r: BALL_R - 1.3, fill: null, stroke: c, sw: 2.6 },
    { t: "g", clip: "bc", fill: c, kids: patches },
  ] }];
  return [{ t: "g", cls: "k-ball", kids: [
    { t: "circle", cx: BALL[0], cy: BALL[1], r: BALL_R + 1.8, fill: INK },
    { t: "circle", cx: BALL[0], cy: BALL[1], r: BALL_R, fill: PALETTE.ballShade },
    { t: "g", clip: "bc", kids: [
      { t: "circle", cls: "k-lit", cx: BALL[0] - 3.2, cy: BALL[1] - 3.6, r: BALL_R, fill: WHITE },
      spin ? { ...spin, fill: INK } : { t: "g", fill: INK, kids: patches },
      { t: "path", cls: "k-glint", cmds: GLINT.cmds, arc: [GLINT.cx, GLINT.cy, GLINT.r, GLINT.a0, GLINT.a1], fill: null, stroke: CYAN, sw: 2.6, lc: "round" },
    ] },
  ] }];
};
const favBallNodes = (mono, c) => {
  const k = FAV_R / BALL_R;
  if (mono) return [{ t: "g", cls: "k-fball", hidden: true, kids: [
    { t: "circle", cx: FAV_BALL[0], cy: FAV_BALL[1], r: FAV_R - 1.6, fill: null, stroke: c, sw: 3.2 },
    { t: "g", clip: "fbc", fill: c, kids: [{ t: "path", cmds: FAVP.pent }, { t: "path", cmds: FAVP.patches }] },
  ] }];
  return [{ t: "g", cls: "k-fball", hidden: true, kids: [
    { t: "circle", cx: FAV_BALL[0], cy: FAV_BALL[1], r: FAV_R + FAV_RING, fill: INK },
    { t: "circle", cx: FAV_BALL[0], cy: FAV_BALL[1], r: FAV_R, fill: PALETTE.ballShade },
    { t: "g", clip: "fbc", kids: [
      { t: "circle", cx: FAV_BALL[0] - 3.2 * k, cy: FAV_BALL[1] - 3.6 * k, r: FAV_R, fill: WHITE },
      { t: "g", fill: INK, kids: [{ t: "path", cmds: FAVP.pent }, { t: "path", cmds: FAVP.patches }] }, // lu « ballon » même à 16 px
    ] },
  ] }];
};
/** Étincelle animée le long de l'axe du tir (SVG seulement). */
const sparkNode = () => ({ t: "raw", make: p => h("g", { class: "pss-e-anim", opacity: "0" },
  h("circle", { r: 7, fill: `url(#${p}spark)` }), h("circle", { r: 2.6, fill: LIME }), h("circle", { r: 1.1, fill: PALETTE.spark }),
  h("animate", { attributeName: "opacity", values: "0;1;1;0;0", keyTimes: "0;.08;.5;.6;1", dur: "3.6s", repeatCount: "indefinite" }),
  h("animateMotion", { dur: "3.6s", repeatCount: "indefinite", calcMode: "linear", keyPoints: "0;1;1", keyTimes: "0;.6;1", path: pathD(HELIX.spark) })) });

/** Scène de l'emblème. theme "dark" | "light" (identique : la cellule est sombre) | "mono" (une couleur, color). */
export function emblemScene({ theme = "dark", color = "#ffffff", animated = false } = {}) {
  const defs = emblemDefs();
  if (theme === "mono") {
    const c = color, bulk = { stroke: c, sw: 1.6, lj: "round" }; // brins un peu plus gras : lisibles en gaufrage
    defs.masks.mb = [ // le ballon découpe ce qu'il recouvre
      { t: "rect", x: -8, y: -8, w: 144, h: 144, fill: "#fff" },
      { t: "circle", cls: "k-ball", cx: BALL[0], cy: BALL[1], r: BALL_R + 3.6, fill: "#000" },
      { t: "circle", cls: "k-fball", hidden: true, cx: FAV_BALL[0], cy: FAV_BALL[1], r: FAV_R + 4, fill: "#000" },
    ];
    defs.masks.mx = [ // jours des croisements
      { t: "rect", x: -8, y: -8, w: 144, h: 144, fill: "#fff" },
      { t: "g", cls: "k-x", kids: HELIX.crossings.map(x => ({ t: "path", cmds: x.halo, fill: null, stroke: "#000", sw: x.width })) },
    ];
    return { defs, body: [
      { t: "g", mask: "mb", kids: [
        { t: "path", cls: "k-rim", cmds: polyCmds(HEX), fill: null, stroke: c, sw: RIM },
        { t: "g", cls: "k-helix", clip: "in", kids: [
          { t: "g", mask: "mx", kids: [
            { t: "path", cls: "k-rung", cmds: HELIX.rungs, fill: null, stroke: c, sw: 2.4, lc: "round" },
            { t: "path", cls: "k-sb", cmds: HELIX.sb, fill: c, ...bulk },
            { t: "path", cls: "k-sa", cmds: HELIX.sa, fill: c, ...bulk },
          ] },
          { t: "g", cls: "k-x", fill: c, kids: HELIX.crossings.map(x => ({ t: "path", cmds: x.front, ...bulk })) },
        ] },
        { t: "path", cls: "k-fav", hidden: true, cmds: HELIX.fav, fill: null, stroke: c, sw: 12, lc: "round" },
      ] },
      ...ballNodes(false, true, c), ...favBallNodes(true, c),
    ] };
  }
  const helix = [
    { t: "path", cls: "k-rung", cmds: HELIX.rungs, fill: null, stroke: { g: "rg" }, sw: 2.4, lc: "round" },
    { t: "path", cls: "k-sb", cmds: HELIX.sb, fill: { g: "sb" } },
    { t: "path", cls: "k-sa", cmds: HELIX.sa, fill: { g: "sa" } },
    { t: "g", cls: "k-x", kids: HELIX.crossings.flatMap(x => [
      { t: "path", cmds: x.halo, fill: null, stroke: { g: "glass" }, sw: x.width },
      { t: "path", cmds: x.front, fill: { g: x.k === 0 ? "sa" : "sb" } },
    ]) },
  ];
  if (animated) helix.push(sparkNode());
  return { defs, body: [
    { t: "path", cmds: polyCmds(HEX), fill: { g: "glass" } },
    { t: "rect", cls: "k-lat", x: 0, y: 0, w: 128, h: 128, fill: { p: "lat" }, clip: "in", mask: "lm", op: 0.55 },
    { t: "path", cls: "k-fine", cmds: polyCmds(HEX_IN), fill: { g: "sheen" } },
    { t: "path", cls: "k-fine", cmds: polyCmds(HEX_BEVEL), fill: null, stroke: "#fff", sop: 0.12, sw: 0.8 },
    // lueur sans filtre : second tracé du bord, large et transparent, sous le bord
    { t: "path", cls: "k-halo", cmds: polyCmds(HEX), fill: null, stroke: CYAN, sop: 0.16, sw: HALO, lj: "round" },
    { t: "path", cls: "k-rim", cmds: polyCmds(HEX), fill: null, stroke: { g: "rim" }, sw: RIM },
    { t: "g", cls: "k-helix", clip: "in", kids: helix },
    { t: "path", cls: "k-fav", hidden: true, cmds: HELIX.fav, fill: null, stroke: LIME, sw: 12, lc: "round" },
    ...ballNodes(animated, false), ...favBallNodes(false),
  ] };
}

// ── Mises en page des logos complet et compact (emblème en 0..128, texte à droite) ──
// small : version des petites tailles (en-tête, ≤ SMALL_LOCKUP_PX) — compensation optique : la plaquette « PRO » passe
// de 17 à 25 de haut (lettres × 0,45 au lieu de × 0,3, plus espacées) en resserrant les interlignes, pour que « PRO »
// reste lisible (≈ 6 px de capitale à 44 px) ; même largeur, mêmes mots, même ordre de lecture.
export const SMALL_LOCKUP_PX = 48;
function fullLayout(small = false) {
  const X0 = 132, base2 = 120, base1 = base2 - GH - (small ? 8 : 11), tagH = small ? 25 : 17, tagBase = base1 - GH - (small ? 6 : 9);
  const sciX = X0 + SLANT * (base2 - base1);
  const sci = layoutText("SCIENTIFIC", { x: sciX, base: base1 }), soc = layoutText("SOCCER", { x: X0, base: base2 });
  const ts = small ? 0.45 : 0.3, tx = X0 + SLANT * (base2 - tagBase);
  const pro = layoutText("PRO", { x: tx + 7, base: tagBase - (tagH - GH * ts) / 2, scale: ts, track: small ? 10 : 6 });
  const plate = [[tx, tagBase], [tx + pro.width + 14, tagBase], [tx + pro.width + 14 + SLANT * tagH, tagBase - tagH], [tx + SLANT * tagH, tagBase - tagH]];
  const ruleY = tagBase - tagH / 2, ruleX0 = plate[1][0] + 8;
  const sciRight = sciX + sci.width + SLANT * (base1 - ruleY); // bord droit (penché) de SCIENTIFIC à la hauteur du filet
  const dot = { cx: sciRight - 3, cy: ruleY, r: 3 }; // filet terminé par un atome citron
  const W = Math.ceil(Math.max(dot.cx + dot.r, X0 + soc.width + SLANT * GH, sciX + sci.width + SLANT * GH) + 4);
  return { W, H: 128, sci, soc, pro, plate, rule: { x0: ruleX0, x1: dot.cx, y: ruleY }, dot, socX: [X0, X0 + soc.width + 8], sciTop: base1 - GH, sciBase: base1, proCap: GH * ts, tagH };
}
function compactLayout() {
  const cx0 = 134, s = 1.5, pss = layoutText("PSS", { x: cx0, base: 94, scale: s });
  const W = Math.ceil(cx0 + pss.width + SLANT * GH * s + 4), g = pss.glyphs[2];
  return { W, H: 128, pss, gradX: [g.x, g.x + g.w + SLANT * GH * s] };
}
export const LAYOUT = Object.freeze({ full: fullLayout(), fullSmall: fullLayout(true), compact: compactLayout() });

/** Scène du lettrage. theme "dark" | "light" (SCIENTIFIC et S blanc en encre ; éléments citron cernés d'encre). */
export function wordScene(kind, theme = "dark") {
  const light = theme === "light", lay = LAYOUT[kind];
  const limeEdge = light ? { stroke: INK, sw: 1.6, po: "stroke", lj: "round" } : {};
  if (kind === "compact") {
    const [P, S1, S2] = lay.pss.glyphs;
    return {
      grads: { pss: grad(lay.gradX[0], 0, lay.gradX[1], 0, [[0, CYAN], [1, MAGENTA]]) },
      body: [{ t: "g", id: "monogram", cls: "pss-wordmark", kids: [
        { t: "path", cmds: contourCmds(P.contours), fill: LIME, ...limeEdge },
        { t: "path", cmds: contourCmds(S1.contours), fill: light ? INK : WHITE },
        { t: "path", cmds: contourCmds(S2.contours), fill: { g: "pss" } },
      ] }],
    };
  }
  const proCmds = contourCmds(lay.pro.glyphs.flatMap(g => g.contours));
  const plate = light
    ? [{ t: "path", cmds: polyCmds(lay.plate), fill: LIME, ...limeEdge }, { t: "path", cmds: proCmds, fill: INK }]
    : [{ t: "path", cmds: [...polyCmds(lay.plate), ...proCmds], fill: LIME, rule: "evenodd" }]; // lettres évidées
  const { x0, x1, y } = lay.rule;
  return {
    grads: {
      soc: grad(lay.socX[0], 0, lay.socX[1], 0, [[0, CYAN], [1, MAGENTA]]),
      sci: grad(0, lay.sciTop, 0, lay.sciBase, [[0, PALETTE.sci0], [1, PALETTE.sci1]]),
      rule: grad(x0, 0, x1, 0, light ? [[0, INK, 0.9], [1, INK, 0.35]] : [[0, LIME], [1, LIME, 0.35]]),
    },
    body: [{ t: "g", id: "wordmark", cls: "pss-wordmark", kids: [
      ...plate,
      { t: "path", cmds: [["M", x0, y], ["L", x1, y]], fill: null, stroke: { g: "rule" }, sw: 2 },
      { t: "circle", cx: lay.dot.cx, cy: lay.dot.cy, r: lay.dot.r, fill: LIME, ...limeEdge },
      { t: "path", cmds: contourCmds(lay.sci.glyphs.flatMap(g => g.contours)), fill: light ? INK : { g: "sci" } },
      { t: "path", cmds: contourCmds(lay.soc.glyphs.flatMap(g => g.contours)), fill: { g: "soc" } },
    ] }],
  };
}

// ── Arbre SVG neutre { t, a, c } ──
export function h(t, a = {}, ...c) {
  return { t, a, c: c.flat(Infinity).filter(x => x !== null && x !== undefined && x !== false && x !== "") };
}
/** Peinture d'un nœud de scène → valeur d'attribut (couleur ou url(#préfixe+id)). */
export const paintRef = (paint, p) => (typeof paint === "string" ? paint : `url(#${p}${paint.g || paint.p})`);
function styleAttrs(n, p) {
  const a = {};
  if (n.fill !== undefined) a.fill = n.fill === null ? "none" : paintRef(n.fill, p);
  if (n.rule) a["fill-rule"] = n.rule;
  if (n.stroke) a.stroke = paintRef(n.stroke, p);
  if (n.sop != null) a["stroke-opacity"] = fmt(n.sop, 2);
  if (n.sw != null) a["stroke-width"] = fmt(n.sw, 2);
  if (n.lc) a["stroke-linecap"] = n.lc;
  if (n.lj) a["stroke-linejoin"] = n.lj;
  if (n.po) a["paint-order"] = n.po;
  if (n.op != null) a.opacity = fmt(n.op, 2);
  if (n.hidden) a.display = "none";
  return a;
}
/** Nœud de scène → arbre SVG neutre (identifiants et références préfixés par p). */
export function nodeTree(n, p) {
  if (n.t === "raw") return n.make(p);
  const a = {};
  if (n.id) a.id = p + n.id;
  if (n.cls) a.class = n.cls;
  if (n.t === "path") a.d = pathD(n.cmds);
  else if (n.t === "circle") Object.assign(a, { cx: fmt(n.cx), cy: fmt(n.cy), r: fmt(n.r) });
  else if (n.t === "rect") Object.assign(a, { x: fmt(n.x), y: fmt(n.y), width: fmt(n.w), height: fmt(n.h), ...(n.rx ? { rx: fmt(n.rx) } : {}) });
  if (n.clip) a["clip-path"] = `url(#${p}${n.clip})`;
  if (n.mask) a.mask = `url(#${p}${n.mask})`;
  Object.assign(a, styleAttrs(n, p));
  return h(n.t, a, n.t === "g" ? n.kids.map(k => nodeTree(k, p)) : []);
}
/** Applique un niveau de détail à des nœuds de scène (suppression, affichage, épaisseurs). "auto" : inchangé. */
export function applyDetail(nodes, detail) {
  if (detail === "auto") return nodes;
  const r = levelRules(detail);
  const walk = n => {
    const cls = String(n.cls || "").split(/\s+/).filter(Boolean);
    if (cls.some(c => r.hide.has(c))) return null;
    if (n.hidden && !cls.some(c => r.show.has(c))) return null;
    let m = { ...n, hidden: false };
    for (const c of cls) if (r.set[c]) {
      const s = r.set[c];
      m = { ...m, ...(s.sw != null ? { sw: s.sw } : {}), ...(s.lj ? { lj: s.lj } : {}), ...(s.stroke === "fill" ? { stroke: n.fill } : {}) };
    }
    if (n.t === "g") m.kids = n.kids.map(walk).filter(Boolean);
    return m;
  };
  return nodes.map(walk).filter(Boolean);
}
function defsTree(defs, p) {
  const out = [];
  for (const [key, g] of Object.entries(defs.grads)) {
    const stops = g.stops.map(([o, c, op]) => h("stop", { offset: fmt(o, 2), "stop-color": c, ...(op != null && op !== 1 ? { "stop-opacity": fmt(op, 2) } : {}) }));
    out.push(g.type === "radial" ? h("radialGradient", { id: p + key }, stops)
      : h("linearGradient", { id: p + key, x1: fmt(g.x1), y1: fmt(g.y1), x2: fmt(g.x2), y2: fmt(g.y2), gradientUnits: "userSpaceOnUse" }, stops));
  }
  for (const [key, kids] of Object.entries(defs.clips)) out.push(h("clipPath", { id: p + key }, kids.map(k => nodeTree(k, p))));
  for (const [key, kids] of Object.entries(defs.masks)) out.push(h("mask", { id: p + key, maskUnits: "userSpaceOnUse", x: -8, y: -8, width: 144, height: 144 }, kids.map(k => nodeTree(k, p))));
  for (const [key, pt] of Object.entries(defs.patterns)) out.push(h("pattern", { id: p + key, width: fmt(pt.w), height: fmt(pt.h), patternUnits: "userSpaceOnUse", x: fmt(pt.x), y: fmt(pt.y) }, pt.kids.map(k => nodeTree(k, p))));
  return out;
}
/** Identifiants cités par url(#…) dans un arbre (parcours des attributs, sans sérialiser l'arbre). */
function refsOf(node, out = []) {
  if (typeof node === "string") return out;
  for (const v of Object.values(node.a)) if (typeof v === "string" && v.includes("url(#")) for (const m of v.matchAll(/url\(#([^)]+)\)/g)) out.push(m[1]);
  for (const c of node.c) refsOf(c, out);
  return out;
}
/** Ne garde que les définitions référencées (directement ou par une autre définition). */
function pruneDefs(defNodes, body) {
  const byId = new Map(defNodes.map(n => [n.a.id, n]));
  const used = new Set(), pending = [];
  for (const n of body) refsOf(n, pending);
  while (pending.length) {
    const id = pending.pop();
    if (used.has(id)) continue;
    used.add(id);
    const d = byId.get(id);
    if (d) refsOf(d, pending);
  }
  return defNodes.filter(n => used.has(n.a.id));
}

function root({ W, H, title, decorative, standalone, px, className }) {
  const a = standalone ? { xmlns: "http://www.w3.org/2000/svg" } : {};
  a.viewBox = `0 0 ${W} ${H}`;
  if (px) Object.assign(a, { width: px[0], height: px[1] });
  if (className) a.class = className;
  if (decorative) a["aria-hidden"] = "true"; else Object.assign(a, { role: "img", "aria-label": title });
  if (!standalone) a.focusable = "false";
  return a;
}
/** Options par défaut des arbres. prefix : préfixe des identifiants ; levelCss : feuille de style des fichiers autonomes
 * (fournie par brandFiles.js : le jeu n'en a pas besoin, ses logos en ligne sont figés à un niveau de détail). */
export const withDefaults = o => ({ theme: "dark", detail: "auto", animated: false, title: BRAND.name, decorative: false, standalone: false, ...o });
const animOk = o => !!o.animated && (o.detail === "full" || o.detail === "lite");

export function buildTree({ W, H, scene, o, extraGrads = {}, wrap = x => x, px, cssK }) {
  const p = o.prefix;
  const nodes = applyDetail(scene.body, o.detail);
  const body = wrap(nodes.map(n => nodeTree(n, p)));
  const masks = Object.fromEntries(Object.entries(scene.defs.masks).map(([k, v]) => [k, applyDetail(v, o.detail)]));
  const defNodes = pruneDefs(defsTree({ ...scene.defs, masks, grads: { ...scene.defs.grads, ...extraGrads } }, p), body);
  const css = o.detail === "auto" && o.standalone && o.levelCss ? o.levelCss(scene.body, cssK, p) : null;
  return h("svg", root({ W, H, title: o.title, decorative: o.decorative, standalone: o.standalone, px, className: o.className }),
    !o.decorative && h("title", {}, o.title), css && h("style", {}, css), h("defs", {}, defNodes), body);
}

/** Marque seule (emblème) dans un carré 0 0 128 128. theme "dark" | "light" | "mono" (color). */
export function markTree(o = {}) {
  o = withDefaults({ prefix: "m-", ...o });
  const scene = emblemScene({ theme: o.theme, color: o.color, animated: animOk(o) });
  return buildTree({ W: 128, H: 128, scene, o, px: o.px || (o.standalone ? [128, 128] : null), cssK: 1 });
}
function lockupTree(kind, o) {
  const lay = LAYOUT[kind], em = emblemScene({ theme: o.theme === "light" ? "light" : "dark", animated: animOk(o) }), ws = wordScene(kind, o.theme);
  const scene = { defs: em.defs, body: [{ t: "g", id: "emblem", kids: em.body }, ...ws.body] };
  const w0 = kind === "compact" ? 240 : 600;
  return buildTree({ W: lay.W, H: lay.H, scene, o, extraGrads: ws.grads, px: o.px || (o.standalone ? [w0, Math.round((w0 * lay.H) / lay.W)] : null), cssK: lay.W / lay.H });
}
/** Logo complet : emblème + plaquette « PRO », « SCIENTIFIC » / « SOCCER ». small : version des petites tailles. */
export const fullTree = (o = {}) => lockupTree(o.small ? "fullSmall" : "full", withDefaults({ prefix: "f-", ...o }));
/** Logo compact : emblème + monogramme « PSS ». */
export const compactTree = (o = {}) => lockupTree("compact", withDefaults({ prefix: "c-", title: `${BRAND.short}, ${BRAND.name}`, ...o }));

/** Construit l'arbre d'une variante : "full" | "compact" | "mark". */
export function logoTree(variant, o = {}) {
  return variant === "mark" ? markTree(o) : variant === "compact" ? compactTree(o) : fullTree(o);
}

// ── Sérialisation (fichiers, tests, outils) ──
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export function toSvg(n) {
  if (typeof n === "string") return esc(n);
  const attrs = Object.entries(n.a).map(([k, v]) => ` ${k}="${esc(v)}"`).join("");
  if (!n.c.length) return `<${n.t}${attrs}/>`;
  const inner = n.t === "style" ? n.c.join("") : n.c.map(toSvg).join("");
  return `<${n.t}${attrs}>${inner}</${n.t}>`;
}
