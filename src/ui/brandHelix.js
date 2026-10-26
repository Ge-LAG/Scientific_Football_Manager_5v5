// Pro Scientific Soccer — générateur de la traînée en double hélice de l'emblème (outil de construction).
// Le calcul (axe courbe échantillonné, rubans des brins, croisements, ajustement en courbes de Bézier) coûte plusieurs
// dizaines de millisecondes : il ne tourne jamais au démarrage du jeu. `npm run brand` (scripts/build-brand.mjs) en
// écrit le résultat, des nombres seulement, dans brandHelix.data.js, que le dessin (brandArt.js) importe tel quel ;
// tests/brand.test.js vérifie que ce fichier est à jour. Le jeu n'importe pas ce module-ci.
import { BALL, BALL_R, TAIL, FAV_BALL, FAV_R, FAV_RING, FAV_A } from "./brandEmblem.js";

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const unit = a => { const l = Math.hypot(a[0], a[1]) || 1; return [a[0] / l, a[1] / l]; };

// ── Ajustement de courbes de Bézier cubiques sur un tracé échantillonné finement (moindres carrés et reparamétrage
// de Newton, comme la méthode de Schneider, « Graphics Gems », 1990 ; découpe gloutonne). Les bords des brins de
// l'hélice tiennent ainsi en une dizaine de courbes chacun au lieu de ~50 : fichiers plus légers, dessin plus fidèle. ──
/**
 * Une courbe sur les points P[i0..i1] (tangente unitaire (ax, ay) au départ, (bx, by) à l'arrivée, tournée vers
 * l'arrière) : moindres carrés sur les longueurs des poignées, puis pas de Newton sur les paramètres des points.
 * → { c: [x1, y1, x2, y2], worst }
 */
function fitOne(P, i0, i1, ax, ay, bx, by, tol2, u) {
  const n = i1 - i0 + 1, [p0x, p0y] = P[i0], [p3x, p3y] = P[i1], seg = Math.hypot(p3x - p0x, p3y - p0y);
  if (n === 2) return { c: [p0x + ax * seg / 3, p0y + ay * seg / 3, p3x + bx * seg / 3, p3y + by * seg / 3], worst: 0 };
  u[0] = 0;
  for (let k = 1; k < n; k++) u[k] = u[k - 1] + Math.hypot(P[i0 + k][0] - P[i0 + k - 1][0], P[i0 + k][1] - P[i0 + k - 1][1]);
  for (let k = 1; k < n; k++) u[k] /= u[n - 1];
  let c1x = 0, c1y = 0, c2x = 0, c2y = 0, worst = 0;
  for (let it = 0; it < 8; it++) {
    let c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0;
    for (let k = 0; k < n; k++) {
      const t = u[k], s = 1 - t, b1 = 3 * s * s * t, b2 = 3 * s * t * t, e0 = s * s * s + b1, e3 = b2 + t * t * t;
      const rx = P[i0 + k][0] - p0x * e0 - p3x * e3, ry = P[i0 + k][1] - p0y * e0 - p3y * e3;
      c00 += b1 * b1; c01 += b1 * b2 * (ax * bx + ay * by); c11 += b2 * b2;
      x0 += b1 * (ax * rx + ay * ry); x1 += b2 * (bx * rx + by * ry);
    }
    const det = c00 * c11 - c01 * c01;
    let al = det ? (x0 * c11 - x1 * c01) / det : 0, ar = det ? (c00 * x1 - c01 * x0) / det : 0;
    if (!(al > 1e-6 * seg) || !(ar > 1e-6 * seg)) al = ar = seg / 3; // solution dégénérée : poignées au tiers
    c1x = p0x + ax * al; c1y = p0y + ay * al; c2x = p3x + bx * ar; c2y = p3y + by * ar;
    worst = 0;
    const newton = []; // pas de Newton (calculé seulement si utile)
    for (let k = 1; k < n - 1; k++) {
      const t = u[k], s = 1 - t;
      const qx = s * s * s * p0x + 3 * s * s * t * c1x + 3 * s * t * t * c2x + t * t * t * p3x - P[i0 + k][0];
      const qy = s * s * s * p0y + 3 * s * s * t * c1y + 3 * s * t * t * c2y + t * t * t * p3y - P[i0 + k][1];
      worst = Math.max(worst, qx * qx + qy * qy);
      const d1x = 3 * s * s * (c1x - p0x) + 6 * s * t * (c2x - c1x) + 3 * t * t * (p3x - c2x), d1y = 3 * s * s * (c1y - p0y) + 6 * s * t * (c2y - c1y) + 3 * t * t * (p3y - c2y);
      const d2x = 6 * s * (c2x - 2 * c1x + p0x) + 6 * t * (p3x - 2 * c2x + c1x), d2y = 6 * s * (c2y - 2 * c1y + p0y) + 6 * t * (p3y - 2 * c2y + c1y);
      const den = d1x * d1x + d1y * d1y + qx * d2x + qy * d2y;
      newton.push(den ? Math.min(1, Math.max(0, t - (qx * d1x + qy * d1y) / den)) : t);
    }
    if (worst < tol2 || worst > tol2 * 16) break; // tenu, ou trop loin pour qu'un reparamétrage suffise
    for (let k = 1; k < n - 1; k++) u[k] = newton[k - 1];
  }
  return { c: [c1x, c1y, c2x, c2y], worst };
}
/**
 * Points rapprochés d'un tracé lisse → commandes M + C (écart maximal tol, en unités du repère 128).
 * Découpe gloutonne : chaque courbe va aussi loin que la tolérance le permet (recherche de son point d'arrivée par
 * pas doublés puis dichotomie) ; aux jonctions, la tangente est celle du tracé (différence centrée) : aucun angle.
 */
export function fitCurve(points, tol = 0.08) {
  const n = points.length, tol2 = tol * tol, out = [["M", ...points[0]]], u = new Float64Array(n);
  const tan = i => unit(i === 0 ? sub(points[1], points[0]) : i === n - 1 ? sub(points[n - 1], points[n - 2]) : sub(points[i + 1], points[i - 1]));
  const span = (i, j) => { const [ax, ay] = tan(i), [bx, by] = tan(j); return fitOne(points, i, j, ax, ay, -bx, -by, tol2, u); };
  for (let i = 0; i < n - 1;) {
    let lo = i + 1, best = span(i, lo), hi = -1;
    for (let step = 2; hi < 0; step *= 2) { // pas doublés jusqu'au premier échec (ou la fin du tracé)
      const j = Math.min(n - 1, i + step), f = span(i, j);
      if (f.worst < tol2) { lo = j; best = f; if (j === n - 1) break; } else hi = j;
    }
    while (hi > 0 && hi - lo > 1) {
      const mid = (lo + hi) >> 1, f = span(i, mid);
      if (f.worst < tol2) { lo = mid; best = f; } else hi = mid;
    }
    out.push(["C", ...best.c, ...points[lo]]);
    i = lo;
  }
  return out;
}

const smooth = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
// SAG : décalage du point de contrôle de l'axe (courbe du second degré : flèche visible SAG / 2 = 9 unités).
export const SAG = 18, LAM = 50, AMAX = 13.5, W0 = 5.6, TWIST = 0.1; // TWIST : 0,3 → 0,1, brins d'épaisseur égale aux croisements
/** Hélice complète (fonctions comprises : axe, largeur des brins, écart), pour la génération et les tests. */
export function makeHelix() {
  const chord = Math.hypot(BALL[0] - TAIL[0], BALL[1] - TAIL[1]);
  const ux = (BALL[0] - TAIL[0]) / chord, uy = (BALL[1] - TAIL[1]) / chord, nx = -uy, ny = ux;
  const ctl = [(TAIL[0] + BALL[0]) / 2 + nx * SAG, (TAIL[1] + BALL[1]) / 2 + ny * SAG]; // axe courbe : l'effet du tir
  const bez = u => [(1 - u) ** 2 * TAIL[0] + 2 * u * (1 - u) * ctl[0] + u * u * BALL[0], (1 - u) ** 2 * TAIL[1] + 2 * u * (1 - u) * ctl[1] + u * u * BALL[1]];
  const tab = [[0, 0]];
  let prev = TAIL;
  for (let i = 1; i <= 800; i++) { const q = bez(i / 800); tab.push([tab[i - 1][0] + Math.hypot(q[0] - prev[0], q[1] - prev[1]), i / 800]); prev = q; }
  const L = tab[800][0], tend = L - BALL_R * 0.5;
  const ph = Math.PI - (2 * Math.PI * (L - BALL_R * 0.75)) / LAM; // un nœud caché sous le ballon : les brins y convergent
  // axe échantillonné à pas d'abscisse curviligne constant (point et normale), interpolé ensuite : les tracés sont
  // échantillonnés finement pour l'ajustement de Bézier, l'axe est donc lu quelques milliers de fois
  const d1 = u => [2 * (1 - u) * (ctl[0] - TAIL[0]) + 2 * u * (BALL[0] - ctl[0]), 2 * (1 - u) * (ctl[1] - TAIL[1]) + 2 * u * (BALL[1] - ctl[1])];
  const AN = 480, AH = L / AN, AX = new Float64Array((AN + 1) * 4);
  for (let i = 0, j = 0; i <= AN; i++) {
    const s = i * AH;
    while (j < 799 && tab[j + 1][0] < s) j++;
    const [l0, u0] = tab[j], [l1, u1] = tab[j + 1], u = u0 + (u1 - u0) * (l1 > l0 ? Math.min(1, (s - l0) / (l1 - l0)) : 0);
    const q = bez(u), d = d1(u), dl = Math.hypot(d[0], d[1]);
    AX.set([q[0], q[1], -d[1] / dl, d[0] / dl], i * 4);
  }
  const axis = t => {
    const tt = Math.min(Math.max(t, 0), L), f = Math.min(AN - 1e-9, tt / AH), i = Math.floor(f), k = f - i, a = i * 4;
    let nx = AX[a + 2] + (AX[a + 6] - AX[a + 2]) * k, ny = AX[a + 3] + (AX[a + 7] - AX[a + 3]) * k;
    const nl = Math.hypot(nx, ny);
    nx /= nl; ny /= nl; // normale (-ty, tx) : tangente (ny, -nx), prolongée au-delà des extrémités
    return { p: [AX[a] + (AX[a + 4] - AX[a]) * k + ny * (t - tt), AX[a + 1] + (AX[a + 5] - AX[a + 1]) * k - nx * (t - tt)], n: [nx, ny] };
  };
  const th = t => (2 * Math.PI * t) / LAM + ph;
  const A = t => AMAX * (0.22 + 0.78 * smooth(t / (L * 0.82))); // l'hélice s'ouvre en approchant du ballon
  const taper = t => 0.3 + 0.7 * smooth((t - 4) / 40);
  const W = (t, k) => (k == null ? W0 * 1.3 * taper(t) : W0 * taper(t) * (1 + TWIST * Math.cos(th(t) + k * Math.PI)));
  const P = (t, k) => { const { p, n } = axis(t), off = A(t) * Math.sin(th(t) + k * Math.PI); return [p[0] + n[0] * off, p[1] + n[1] * off]; };
  const normal = (t, k) => { const a = P(t - 0.05, k), b = P(t + 0.05, k), dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy); return [-dy / d, dx / d]; };
  const sep = t => { const a = P(t, 0), b = P(t, 1); return Math.hypot(a[0] - b[0], a[1] - b[1]); };
  // tracés échantillonnés tous les ~0,8 (repère 128) puis ajustés en quelques courbes de Bézier (fitCurve)
  const steps = (t0, t1) => Math.max(8, Math.ceil((t1 - t0) / 0.8));
  const ribbon = (t0, t1, k) => {
    const n = steps(t0, t1), left = [], right = [];
    for (let i = 0; i <= n; i++) {
      const t = t0 + ((t1 - t0) * i) / n, p = P(t, k), [qx, qy] = normal(t, k), hw = W(t, k) / 2;
      left.push([p[0] + qx * hw, p[1] + qy * hw]); right.push([p[0] - qx * hw, p[1] - qy * hw]);
    }
    right.reverse();
    return [...fitCurve(left), ["L", ...right[0]], ...fitCurve(right).slice(1), ["Z"]];
  };
  const center = (t0, t1, k) => {
    const n = steps(t0, t1);
    return fitCurve(Array.from({ length: n + 1 }, (_, i) => P(t0 + ((t1 - t0) * i) / n, k)));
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
  const FN = 80, fpts = Array.from({ length: FN + 1 }, (_, i) => {
    const t = 14 + ((te - 14) * i) / FN, off = FAV_A * (0.45 + (0.55 * i) / FN) * Math.sin((3 * Math.PI * (t - 14)) / (te - 14)), { p, n } = axis(t);
    return [p[0] + n[0] * off, p[1] + n[1] * off];
  });
  // trajet de l'étincelle animée : l'axe du tir, de la queue jusque sous le ballon (points gardés pour le canvas)
  const sparkPts = Array.from({ length: 41 }, (_, i) => axis(6 + ((L - BALL_R + 4 - 6) * i) / 40).p);
  return {
    L, tend, ph, u: [ux, uy], chord, P, sep, W, th, axis, rungs, crossings, favEnd: te, sparkPts, spark: fitCurve(sparkPts, 0.15),
    sa: ribbon(0, tend, 0), sb: ribbon(0, tend, 1), fav: fitCurve(fpts, 0.4), // onde favicon : trait de 12, affichée à 20 px au plus
    glintFrom: axis(L - BALL_R).p, // reflet néon du ballon : côté d'où vient la traînée
  };
}

// ── Données figées (brandHelix.data.js) : les seuls nombres dont le dessin a besoin, arrondis à 1/10 000 ──
const round = v => { const r = Math.round(v * 1e4) / 1e4; return r === 0 ? 0 : r; };
const deep = x => (Array.isArray(x) ? x.map(deep) : typeof x === "number" ? round(x) : x);
/** Hélice → objet de données pur (commandes de tracé, points), sérialisable. */
export function helixData(H = makeHelix()) {
  return {
    chord: round(H.chord), u: deep(H.u),
    sa: deep(H.sa), sb: deep(H.sb), rungs: deep(H.rungs),
    crossings: H.crossings.map(x => ({ k: x.k, width: round(x.width), halo: deep(x.halo), front: deep(x.front) })),
    fav: deep(H.fav), spark: deep(H.spark), sparkPts: deep(H.sparkPts), glintFrom: deep(H.glintFrom),
  };
}
/** Texte du module brandHelix.data.js (une clé par ligne : différences lisibles). */
export function helixSource(data = helixData()) {
  const lines = Object.entries(data).map(([k, v]) => `  ${k}: ${JSON.stringify(v)},`);
  return "// Généré par `npm run brand` (scripts/build-brand.mjs) depuis src/ui/brandHelix.js : ne pas modifier à la main.\n"
    + "// Traînée en double hélice de l'emblème, précalculée (repère 128) : le jeu ne refait pas ce calcul au démarrage.\n"
    + `export default Object.freeze({\n${lines.join("\n")}\n});\n`;
}
