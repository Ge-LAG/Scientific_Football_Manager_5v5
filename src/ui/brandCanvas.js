// Logo Pro Scientific Soccer en canvas 2D (rubans LED et écran géant du stade 3D, rond central, carte de partage).
// Dessin pur : n'utilise que le contexte 2D reçu (aucun accès au DOM). Même scène que le SVG (brandArt.js) : bord,
// hélice, croisements, ballon, lettrage. Différences : le motif de graphène (très fin) est omis ; en monochrome, le
// masque du ballon devient une découpe circulaire et les jours des croisements sont omis.
//
//   drawBrandMark(ctx, cx, cy, size, { theme, detail, color, time, alpha })     emblème centré, carré de côté size
//   drawWordmark(ctx, x, y, height, { layout, theme, align, color })            → { width, height }
//   drawBrandLockup(ctx, x, y, height, { variant, theme, align, time })         → { width, height }
//   brandMarkPathData() / brandMarkPath2D()                                     silhouette (pochoir, décalcomanie)
//
// theme : "dark" (fond sombre, par défaut) | "light" (fond clair) | "mono" (une couleur : opts.color).
// time (secondes, facultatif) : ballon qui tourne (période SPIN_PERIOD) et étincelle le long du tir (SPARK_PERIOD),
// comme l'animation SVG ; sans time, image fixe.
import { emblemScene, wordScene, applyDetail, detailFor, layoutText, LAYOUT, PALETTE, EMBLEM, HELIX, SLANT, CAP } from "./brandArt.js";

export const SPIN_PERIOD = 16, SPARK_PERIOD = 3.6;
const TAU = Math.PI * 2;
const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };

function paintOf(ctx, defs, p) {
  if (p == null) return null;
  if (typeof p === "string") return p;
  const g = p.g && defs.grads[p.g];
  if (!g || g.type !== "linear") return null; // motifs et dégradés radiaux : non dessinés en canvas
  const lg = ctx.createLinearGradient(g.x1, g.y1, g.x2, g.y2);
  for (const [o, c, op] of g.stops) lg.addColorStop(o, op == null || op === 1 ? c : rgba(c, op));
  return lg;
}
function trace(ctx, n) {
  ctx.beginPath();
  if (n.t === "circle") { ctx.arc(n.cx, n.cy, n.r, 0, TAU); return; }
  if (n.t === "rect") { ctx.rect(n.x, n.y, n.w, n.h); return; }
  if (n.arc) { const [cx, cy, r, a0, a1] = n.arc; ctx.arc(cx, cy, r, a0, a1); return; }
  for (const [op, ...a] of n.cmds) {
    if (op === "M") ctx.moveTo(a[0], a[1]);
    else if (op === "L") ctx.lineTo(a[0], a[1]);
    else if (op === "C") ctx.bezierCurveTo(a[0], a[1], a[2], a[3], a[4], a[5]);
    else if (op === "Z") ctx.closePath();
  }
}
/** Dessine des nœuds de scène (déjà filtrés au niveau de détail). st : { defs, time, mono, color }. */
function drawNodes(ctx, nodes, st, inherited = null) {
  for (const n of nodes) {
    if (n.t === "raw" || (n.t === "rect" && n.fill && n.fill.p)) continue; // animation SVG, motif de graphène
    if (n.t === "g") {
      ctx.save();
      if (n.op != null) ctx.globalAlpha *= n.op;
      if (n.clip) { ctx.beginPath(); for (const c of st.defs.clips[n.clip]) addShape(ctx, c); ctx.clip(); }
      if (n.mask) maskClip(ctx, st.defs.masks[n.mask]);
      if (String(n.cls || "").includes("k-spin") && Number.isFinite(st.time)) {
        const a = (TAU * st.time) / SPIN_PERIOD, [bx, by] = EMBLEM.BALL;
        ctx.translate(bx, by); ctx.rotate(a); ctx.translate(-bx, -by);
      }
      drawNodes(ctx, n.kids, st, n.fill !== undefined ? n.fill : inherited);
      ctx.restore();
      if (String(n.cls || "").includes("k-helix")) drawSpark(ctx, st);
      continue;
    }
    const fill = n.fill !== undefined ? n.fill : inherited;
    const doFill = () => { const f = paintOf(ctx, st.defs, fill); if (f) { ctx.fillStyle = f; ctx.fill(n.rule === "evenodd" ? "evenodd" : "nonzero"); } };
    const doStroke = () => {
      const s = paintOf(ctx, st.defs, n.stroke);
      if (!s) return;
      ctx.save();
      if (n.sop != null) ctx.globalAlpha *= n.sop;
      ctx.strokeStyle = s; ctx.lineWidth = n.sw ?? 1; ctx.lineCap = n.lc || "butt"; ctx.lineJoin = n.lj || "miter";
      ctx.stroke(); ctx.restore();
    };
    trace(ctx, n);
    if (n.po === "stroke") { doStroke(); doFill(); } else { doFill(); doStroke(); }
  }
}
// Masque SVG émulé par une découpe « evenodd » : seules ses pastilles noires circulaires (ballon) sont retirées.
function maskClip(ctx, kids) {
  const holes = (kids || []).filter(k => k.t === "circle" && k.fill === "#000");
  if (!holes.length) return;
  ctx.beginPath(); ctx.rect(-1e4, -1e4, 2e4, 2e4);
  for (const c of holes) addShape(ctx, c);
  ctx.clip("evenodd");
}
function addShape(ctx, c) {
  if (c.t === "circle") { ctx.moveTo(c.cx + c.r, c.cy); ctx.arc(c.cx, c.cy, c.r, 0, TAU); return; }
  for (const [op, ...a] of c.cmds) { if (op === "M") ctx.moveTo(a[0], a[1]); else if (op === "L") ctx.lineTo(a[0], a[1]); else if (op === "Z") ctx.closePath(); }
}
/** Étincelle le long de l'axe du tir (mêmes temps que l'animation SVG : trajet 60 %, apparition 8 %, extinction 50-60 %). */
function drawSpark(ctx, st) {
  if (!Number.isFinite(st.time) || st.mono || !st.spark) return;
  const ph = (((st.time % SPARK_PERIOD) + SPARK_PERIOD) % SPARK_PERIOD) / SPARK_PERIOD;
  if (ph >= 0.6) return;
  const a = ph < 0.08 ? ph / 0.08 : ph < 0.5 ? 1 : 1 - (ph - 0.5) / 0.1;
  // position sur l'axe du tir : points précalculés (HELIX.sparkPts, à pas réguliers de la queue jusque sous le ballon)
  const pts = HELIX.sparkPts, f = (ph / 0.6) * (pts.length - 1), i = Math.min(pts.length - 2, Math.floor(f)), k = f - i;
  const x = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * k, y = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * k;
  ctx.save();
  ctx.beginPath(); for (const c of st.defs.clips.in) addShape(ctx, c); ctx.clip();
  ctx.globalAlpha *= a;
  const g = ctx.createRadialGradient(x, y, 0, x, y, 7);
  g.addColorStop(0, rgba(PALETTE.lime, 0.9)); g.addColorStop(0.2, rgba(PALETTE.lime, 0.9)); g.addColorStop(1, rgba(PALETTE.lime, 0));
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 7, 0, TAU); ctx.fill();
  ctx.fillStyle = PALETTE.lime; ctx.beginPath(); ctx.arc(x, y, 2.6, 0, TAU); ctx.fill();
  ctx.restore();
}
const animated = time => Number.isFinite(time);
function emblemState(o, detail) {
  const mono = o.theme === "mono";
  const scene = emblemScene({ theme: mono ? "mono" : "dark", color: o.color || "#ffffff", animated: animated(o.time) && (detail === "full" || detail === "lite") });
  const masks = Object.fromEntries(Object.entries(scene.defs.masks).map(([k, v]) => [k, applyDetail(v, detail)]));
  return { scene, st: { defs: { ...scene.defs, masks }, time: o.time, mono, spark: detail === "full" || detail === "lite" } };
}

/** Emblème centré en (cx, cy) dans un carré de côté size (même cadrage que mark.svg). */
export function drawBrandMark(ctx, cx, cy, size, opts = {}) {
  if (!ctx || !(size > 0)) return;
  const detail = opts.detail || detailFor("mark", size), { scene, st } = emblemState(opts, detail), s = size / 128;
  ctx.save();
  if (opts.alpha != null) ctx.globalAlpha = (ctx.globalAlpha ?? 1) * opts.alpha;
  ctx.translate(cx - size / 2, cy - size / 2); ctx.scale(s, s);
  drawNodes(ctx, applyDetail(scene.body, detail), st);
  ctx.restore();
}

// Bloc de mots du logo complet (plaquette PRO, SCIENTIFIC, SOCCER) et du monogramme : boîtes d'encre dans le repère 128.
const STACK_BOX = (() => { const L = LAYOUT.full; return { x0: L.socX[0], y0: L.plate[2][1], x1: L.W - 4, y1: 120 }; })();
const MONO_BOX = (() => { const L = LAYOUT.compact; return { x0: L.pss.glyphs[0].x, y0: 94 - CAP * 1.5, x1: L.W - 4, y1: 94 }; })();
const LINE_TEXT = "PRO SCIENTIFIC SOCCER";
// fond clair : mêmes couleurs que les variantes « -light » du SVG (néons foncés, contraste ≥ 3:1 par mot)
const lineColors = (o, i) => {
  if (o.theme === "mono") return o.color || "#ffffff";
  const light = o.theme === "light";
  return i < 3 ? (light ? PALETTE.limeInk : PALETTE.lime) : i < 13 ? (light ? PALETTE.ink : PALETTE.white) : "soc";
};

/**
 * Nom en lettrage plein. layout : "line" (PRO SCIENTIFIC SOCCER sur une ligne : rubans LED), "stack" (bloc du logo
 * complet : plaquette PRO, SCIENTIFIC, SOCCER), "monogram" (PSS). (x, y) = coin haut-gauche de l'encre (ou centre /
 * droite selon align). Renvoie { width, height } en px.
 */
export function drawWordmark(ctx, x, y, height, opts = {}) {
  const o = { theme: "dark", layout: "line", align: "left", ...opts };
  if (o.layout === "line") {
    const lay = layoutText(LINE_TEXT, { x: 0, base: CAP }), s = height / CAP, width = (lay.width + SLANT * CAP) * s;
    if (!ctx || !(height > 0)) return { width: 0, height: 0 };
    const x0 = o.align === "center" ? x - width / 2 : o.align === "right" ? x - width : x;
    ctx.save(); ctx.translate(x0, y); ctx.scale(s, s);
    const socG = lay.glyphs.slice(13), gx0 = socG[0].x, gx1 = socG[socG.length - 1].x + socG[socG.length - 1].w + SLANT * CAP;
    lay.glyphs.forEach((g, i) => {
      const c = lineColors(o, i);
      let fill = c;
      if (c === "soc") {
        const light = o.theme === "light";
        fill = ctx.createLinearGradient(gx0, 0, gx1, 0);
        fill.addColorStop(0, light ? PALETTE.cyanInk : PALETTE.cyan); fill.addColorStop(1, light ? PALETTE.magentaInk : PALETTE.magenta);
      }
      ctx.beginPath();
      for (const ct of g.contours) { ctx.moveTo(ct[0][0], ct[0][1]); for (const p of ct.slice(1)) ctx.lineTo(p[0], p[1]); ctx.closePath(); }
      ctx.fillStyle = fill; ctx.fill();
    });
    ctx.restore();
    return { width, height };
  }
  const box = o.layout === "monogram" ? MONO_BOX : STACK_BOX, k = height / (box.y1 - box.y0), width = (box.x1 - box.x0) * k;
  if (!ctx || !(height > 0)) return { width: 0, height: 0 };
  const x0 = o.align === "center" ? x - width / 2 : o.align === "right" ? x - width : x;
  const ws = wordScene(o.layout === "monogram" ? "compact" : "full", o.theme === "light" ? "light" : "dark");
  ctx.save(); ctx.translate(x0, y); ctx.scale(k, k); ctx.translate(-box.x0, -box.y0);
  drawNodes(ctx, o.theme === "mono" ? monoWords(ws.body, o.color || "#ffffff") : ws.body, { defs: { grads: ws.grads, clips: {}, masks: {} } });
  ctx.restore();
  return { width, height };
}
const monoWords = (nodes, c) => nodes.map(n => (n.t === "g" ? { ...n, kids: monoWords(n.kids, c) } : { ...n, ...(n.fill != null ? { fill: c } : {}), ...(n.stroke ? { stroke: c } : {}) }));

/** Logo complet ("full") ou compact ("compact") : même mise en page que full.svg / compact.svg. Renvoie { width, height }. */
export function drawBrandLockup(ctx, x, y, height, opts = {}) {
  const o = { theme: "dark", variant: "full", align: "left", ...opts }, kind = o.variant === "compact" ? "compact" : "full", lay = LAYOUT[kind];
  const k = height / lay.H, width = lay.W * k;
  if (!ctx || !(height > 0)) return { width: 0, height: 0 };
  const x0 = o.align === "center" ? x - width / 2 : o.align === "right" ? x - width : x;
  const detail = o.detail || detailFor(kind, height), { scene, st } = emblemState({ ...o, theme: o.theme === "mono" ? "mono" : "dark" }, detail);
  const ws = wordScene(kind, o.theme === "light" ? "light" : "dark");
  ctx.save(); ctx.translate(x0, y); ctx.scale(k, k);
  drawNodes(ctx, applyDetail(scene.body, detail), st);
  drawNodes(ctx, o.theme === "mono" ? monoWords(ws.body, o.color || "#ffffff") : ws.body, { defs: { grads: ws.grads, clips: {}, masks: {} } });
  ctx.restore();
  return { width, height };
}

/** Silhouette de la marque (cellule hexagonale et ballon), repère 128 × 128, remplissage « nonzero ». */
export function brandMarkPathData() {
  const { HEX_C: [hx, hy], HEX_R, RIM, BALL: [bx, by], BALL_R } = EMBLEM, f = v => Math.round(v * 100) / 100;
  const R = HEX_R + RIM / 2 / Math.sin(Math.PI / 3); // bord extérieur du trait (angles en onglet)
  const hex = Array.from({ length: 6 }, (_, i) => { const a = ((-90 + 60 * i) * Math.PI) / 180; return `${f(hx + R * Math.cos(a))} ${f(hy + R * Math.sin(a))}`; });
  const r = BALL_R + 1.8;
  return `M${hex.join("L")}Z` + `M${f(bx - r)} ${f(by)}A${f(r)} ${f(r)} 0 1 1 ${f(bx + r)} ${f(by)}A${f(r)} ${f(r)} 0 1 1 ${f(bx - r)} ${f(by)}Z`;
}
/** Path2D de la silhouette (null hors navigateur). Usage : ctx.scale(size / 128, size / 128); ctx.fill(brandMarkPath2D()). */
export function brandMarkPath2D() {
  return typeof Path2D === "function" ? new Path2D(brandMarkPathData()) : null;
}
