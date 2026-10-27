// Rendu tactique 2D du match Manager (canvas) : terrain néon, joueurs, ballon interpolé, effets, filigrane de la
// marque (emblème dans le rond central, nom dans la marge) et bulles des répliques des joueurs (+ journal accessible).
// Géométrie reprise de l'Arène (même moteur, D-002) : 1 unité = 0,4 m, terrain 40 × 24 m = 100 × 60 unités.
import { canvasFont } from "../ui/fonts.js"; // polices auto-hébergées (W-062)
import { getPlayer } from "../../shared/data/content.js";
import { FIELD, PEN_D } from "../../shared/action/sim.js";
import { createBubbleMirror } from "../audio/bubbleMirror.js";

const W = 100, H = 60, S = 10, M = 34; // unités terrain → pixels, marge
const U = 0.4; // m par unité
const GOAL_Y0 = 30 - FIELD.GOAL_HW / U, GOAL_Y1 = 30 + FIELD.GOAL_HW / U;   // cage : 23,75 → 36,25
const BOX_D = FIELD.BOX_D / U, BOX_Y0 = 30 - FIELD.BOX_HW / U, BOX_Y1 = 30 + FIELD.BOX_HW / U; // surface 15 × 30
const SPOT = PEN_D / U, CIRCLE = 3.2 / U, NET_D = FIELD.GOAL_D / U;
const CW = W * S + M * 2, CH = H * S + M * 2;
const px = x => M + x * S, py = y => M + y * S;
const lerp = (a, b, t) => a + (b - a) * t;

// opts : bubbleLabel() → libellé du journal des répliques ; bubbleLine(name, text) → ligne lue (i18n de la page)
export function createPitchRenderer(canvas, opts = {}) {
  const ctx = canvas.getContext("2d");
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = CW * dpr; canvas.height = CH * dpr; ctx.scale(dpr, dpr);
  let prev = null, cur = null, curAt = 0, interval = 100, meta = null, raf = 0, particles = [], rings = [], trail = [], flash = 0, alive = true;
  const bg = makeBackground();
  // filigrane de la marque : dessin du logo chargé à la demande (hors du paquet initial, où se trouve cette vue)
  let wm = null;
  import("../ui/brandCanvas.js").then(m => { if (alive) wm = makeWatermark(m); }, () => { /* filigrane facultatif */ });
  // répliques des joueurs (I2) : bulle au-dessus du jeton ~1,5 s + journal accessible (lecteurs d'écran)
  const bubbles = new Map(); // id du personnage → { text, born, until }
  const mirror = createBubbleMirror(canvas.parentElement, { label: safeText(opts.bubbleLabel) });
  function bubble(id, text, ms = 1500) {
    const p = id && getPlayer(id), txt = String(text || "").replace(/\s+/g, " ").trim().slice(0, 60);
    if (!p || !txt) return false;
    const now = performance.now(), b = bubbles.get(id);
    bubbles.set(id, { text: txt, born: b && now < b.until ? b.born : now, until: now + Math.max(400, Math.min(6000, Number(ms) || 1500)) });
    const line = typeof opts.bubbleLine === "function" ? safeText(() => opts.bubbleLine(p.nom, txt)) : "";
    mirror.show(line || `${p.nom}: ${txt}`);
    if (opts.bubbleLabel) mirror.setLabel(safeText(opts.bubbleLabel));
    return true;
  }

  function setMeta(m) { meta = m; }
  function push(snap, tickMs) {
    prev = cur || snap; cur = snap; interval = tickMs; curAt = performance.now();
  }
  function fx(ev) {
    if (!cur || !meta) return;
    const pos = id => cur.p[id] ? { x: cur.p[id][0], y: cur.p[id][1] } : { x: cur.ball.x, y: cur.ball.y };
    const colorOf = id => getPlayer(id)?.color || "#fff";
    const teamColor = side => meta[side]?.colors?.[0] || "#fff";
    switch (ev.type) {
      case "GOAL": { flash = 1; const gx = ev.side === "home" ? 100 : 0; for (let i = 0; i < 90; i++) particles.push(part(gx, 30, teamColor(ev.side), 1.6)); rings.push({ x: gx, y: 30, r: 0, max: 26, c: teamColor(ev.side), life: 1 }); break; }
      case "SAVE": { const p = pos(ev.pid); rings.push({ ...p, r: 0, max: 7, c: "#00F0FF", life: 1 }); break; }
      case "POWERUP": { const p = pos(ev.pid); rings.push({ ...p, r: 0, max: 12, c: colorOf(ev.pid), life: 1 }); for (let i = 0; i < 26; i++) particles.push(part(p.x, p.y, colorOf(ev.pid), 0.7)); break; }
      case "TACKLE": case "INTERCEPT": { const p = pos(ev.pid); for (let i = 0; i < 10; i++) particles.push(part(p.x, p.y, "#8B5CF6", 0.45)); break; }
      case "FOUL": { const p = pos(ev.pid); rings.push({ ...p, r: 0, max: 5, c: "#FFD700", life: 1 }); break; }
      case "PENALTY": case "FREEKICK": { const p = pos(ev.pid); rings.push({ ...p, r: 0, max: 6, c: ev.type === "PENALTY" ? "#FF3366" : "#FFD700", life: 1 }); break; }
      case "POST": case "BLOCK": { for (let i = 0; i < 12; i++) particles.push(part(cur.ball.x, cur.ball.y, "#ffffff", 0.5)); break; }
    }
  }

  function frame(now) {
    if (!alive) return;
    raf = requestAnimationFrame(frame);
    const dt = 1 / 60;
    ctx.clearRect(0, 0, CW, CH);
    ctx.drawImage(bg, 0, 0, CW, CH);
    if (wm) ctx.drawImage(wm, 0, 0, CW, CH);
    if (!cur || !meta) return;
    const t = Math.min(1, (now - curAt) / Math.max(16, interval));
    // cages aux couleurs des équipes
    goal(ctx, 0, meta.home?.colors?.[0] || "#00F0FF"); goal(ctx, 100, meta.away?.colors?.[0] || "#FF00E5");
    const b = { x: lerp(prev.ball.x, cur.ball.x, t), y: lerp(prev.ball.y, cur.ball.y, t), h: lerp(prev.ball.h || 0, cur.ball.h || 0, t) };
    // coup de pied arrêté : point du coup franc / penalty
    if (cur.sp) { ctx.save(); ctx.setLineDash([4, 4]); ctx.lineWidth = 2; ctx.strokeStyle = cur.sp.k === "penalty" ? "rgba(255,51,102,.8)" : "rgba(255,215,0,.8)"; ctx.beginPath(); ctx.arc(px(cur.sp.x), py(cur.sp.y), 2.2 * S, 0, Math.PI * 2); ctx.stroke(); ctx.restore(); }
    // trajectoire de passe / tir
    if (cur.ball.tx != null && !cur.ball.o) {
      ctx.save(); ctx.setLineDash([6, 6]); ctx.lineWidth = cur.ball.k === "shot" ? 2.5 : 1.5;
      ctx.strokeStyle = cur.ball.k === "shot" ? "rgba(255,215,0,.55)" : "rgba(0,240,255,.35)";
      ctx.beginPath(); ctx.moveTo(px(b.x), py(b.y)); ctx.lineTo(px(cur.ball.tx), py(cur.ball.ty)); ctx.stroke(); ctx.restore();
    }
    // auras de power-up
    const active = new Set((cur.pu || []).map(p => p.pid));
    const debuff = new Set(cur.debuff || []);
    // joueurs
    const shown = new Map(); // positions affichées (bulles)
    for (const side of ["home", "away"]) {
      const team = meta[side]; if (!team) continue;
      for (const id of Object.keys(cur.p)) {
        if (!team.ids.has(id)) continue;
        const a = prev.p[id] || cur.p[id], c = cur.p[id];
        const x = lerp(a[0], c[0], t), y = lerp(a[1], c[1], t);
        drawPlayer(ctx, getPlayer(id), x, y, c[2], team, cur.ball.o === id, active.has(id), debuff.has(id), id === team.keeper, now);
        shown.set(id, { x, y, color: team.colors[0] });
      }
    }
    // ballon + traînée
    trail.push({ ...b }); if (trail.length > 10) trail.shift();
    for (let i = 0; i < trail.length - 1; i++) { const q = trail[i]; ctx.fillStyle = `rgba(255,255,255,${(i / trail.length) * 0.25})`; ctx.beginPath(); ctx.arc(px(q.x), py(q.y), 3 + i * 0.3, 0, Math.PI * 2); ctx.fill(); }
    const shot = cur.ball.k === "shot";
    // ballon en l'air (lob, tir enlevé) : ombre au sol, ballon décalé et un peu plus gros
    const lift = Math.min(3, b.h > 0.2 ? b.h : 0); const by = py(b.y) - lift * 6;
    if (lift > 0) { ctx.fillStyle = "rgba(0,0,0,.35)"; ctx.beginPath(); ctx.ellipse(px(b.x), py(b.y), 6, 3.5, 0, 0, Math.PI * 2); ctx.fill(); }
    ctx.save(); ctx.shadowColor = shot ? "#FFD700" : "#ffffff"; ctx.shadowBlur = shot ? 22 : 12;
    const bg2 = ctx.createRadialGradient(px(b.x) - 2, by - 2, 1, px(b.x), by, 7);
    bg2.addColorStop(0, "#fff"); bg2.addColorStop(1, "#bbb"); ctx.fillStyle = bg2;
    ctx.beginPath(); ctx.arc(px(b.x), by, (shot ? 7.5 : 6.5) + lift * 0.6, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    // effets
    for (const r of rings) { r.r += (r.max - r.r) * 0.12; r.life -= dt * 1.4; ctx.strokeStyle = hexA(r.c, Math.max(0, r.life)); ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(px(r.x), py(r.y), r.r * S, 0, Math.PI * 2); ctx.stroke(); }
    rings = rings.filter(r => r.life > 0);
    for (const p of particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.97; p.vy *= 0.97; p.life -= dt / p.dur; ctx.fillStyle = hexA(p.c, Math.max(0, p.life)); ctx.fillRect(px(p.x) - 2, py(p.y) - 2, 4, 4); }
    particles = particles.filter(p => p.life > 0);
    if (flash > 0) { ctx.fillStyle = `rgba(184,255,0,${flash * 0.18})`; ctx.fillRect(0, 0, CW, CH); flash -= dt * 1.2; }
    // bulles des répliques, au-dessus de tout (fondu d'entrée et de sortie)
    for (const [id, b] of bubbles) {
      if (now > b.until + 200) { bubbles.delete(id); continue; }
      const q = shown.get(id); if (!q) continue;
      const a = Math.min(1, (now - b.born) / 150, (b.until + 200 - now) / 200);
      drawBubble2d(ctx, px(q.x), py(q.y) - 30, b.text, q.color, Math.max(0, a));
    }
  }
  raf = requestAnimationFrame(frame);
  return { push, fx, setMeta, bubble, get bubbles() { return [...bubbles.entries()].map(([id, b]) => ({ id, text: b.text })); }, get mirror() { return mirror.lines; },
    destroy: () => { alive = false; cancelAnimationFrame(raf); mirror.dispose(); } };
}

const safeText = f => { try { return typeof f === "function" ? String(f() ?? "") : ""; } catch { return ""; } };

// bulle d'une réplique au-dessus du jeton (pointe vers le joueur) ; texte coupé à la largeur maximale
function drawBubble2d(ctx, x, y, text, color, alpha) {
  if (alpha <= 0) return;
  ctx.save(); ctx.globalAlpha = alpha;
  ctx.font = "800 13px Rajdhani, sans-serif";
  let t = text; const maxW = 190;
  while (t.length > 1 && ctx.measureText(t).width > maxW) t = t.slice(0, -2) + "…";
  const w = Math.min(maxW, ctx.measureText(t).width) + 18, h = 22, x0 = Math.max(4, Math.min(CW - w - 4, x - w / 2)), y0 = Math.max(4, y - h - 8);
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x0, y0, w, h, 9); else ctx.rect(x0, y0, w, h);
  ctx.moveTo(x - 6, y0 + h); ctx.lineTo(x, y0 + h + 7); ctx.lineTo(x + 6, y0 + h);
  ctx.fillStyle = "rgba(250,252,255,.95)"; ctx.fill();
  ctx.lineWidth = 2; ctx.strokeStyle = color; ctx.stroke();
  ctx.fillStyle = "#0b0f24"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText(t, x0 + w / 2, y0 + h / 2 + 1);
  ctx.restore();
}

function part(x, y, c, dur) { const a = Math.random() * Math.PI * 2, s = 6 + Math.random() * 26; return { x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, c, life: 1, dur: dur * (0.6 + Math.random() * 0.8) }; }
function hexA(hex, a) { const h = hex.replace("#", ""); const n = parseInt(h.length === 3 ? h.split("").map(c => c + c).join("") : h, 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`; }

function goal(ctx, x, c) {
  ctx.save(); ctx.shadowColor = c; ctx.shadowBlur = 18; ctx.strokeStyle = c; ctx.lineWidth = 3;
  const w = NET_D * S, top = py(GOAL_Y0), h = (GOAL_Y1 - GOAL_Y0) * S;
  const gx = x === 0 ? px(0) - w : px(100);
  ctx.fillStyle = hexA(c, 0.12); ctx.fillRect(gx, top, w, h); ctx.strokeRect(gx, top, w, h);
  ctx.restore();
}

// pion : rond, ou carré arrondi pour l'équipe qui porte les motifs de l'option daltonisme (W-045, team.pattern)
function bodyPath(ctx, X, Y, r, square) {
  ctx.beginPath();
  if (!square) { ctx.arc(X, Y, r, 0, Math.PI * 2); return; }
  const a = r * 0.9;
  if (typeof ctx.roundRect === "function") ctx.roundRect(X - a, Y - a, a * 2, a * 2, 4); else ctx.rect(X - a, Y - a, a * 2, a * 2);
}

function drawPlayer(ctx, p, x, y, stamina, team, hasBall, pu, debuff, keeper, now) {
  const X = px(x), Y = py(y), r = 15;
  const tc = team.colors[0], dc = p.color;
  if (pu) { const k = (Math.sin(now / 120) + 1) / 2; ctx.save(); ctx.shadowColor = dc; ctx.shadowBlur = 25; ctx.strokeStyle = hexA(dc, 0.5 + k * 0.5); ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(X, Y, r + 7 + k * 4, 0, Math.PI * 2); ctx.stroke(); ctx.restore(); }
  if (debuff) { ctx.strokeStyle = "rgba(255,0,229,.5)"; ctx.setLineDash([3, 4]); ctx.beginPath(); ctx.arc(X, Y, r + 5, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); }
  if (hasBall) { ctx.strokeStyle = "rgba(255,255,255,.5)"; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(X, Y, r + 4 + Math.sin(now / 150) * 1.5, 0, Math.PI * 2); ctx.stroke(); }
  // corps
  ctx.save(); ctx.shadowColor = tc; ctx.shadowBlur = hasBall ? 20 : 10;
  const g = ctx.createRadialGradient(X - 4, Y - 5, 2, X, Y, r);
  g.addColorStop(0, hexA(tc, 1)); g.addColorStop(1, hexA(team.colors[1] || "#0a0a12", 1));
  const square = team.pattern === "square";
  ctx.fillStyle = g; bodyPath(ctx, X, Y, r, square); ctx.fill(); ctx.restore();
  ctx.lineWidth = 3; ctx.strokeStyle = keeper ? "#FFD700" : dc; bodyPath(ctx, X, Y, r, square); ctx.stroke();
  // endurance
  ctx.lineWidth = 3; ctx.strokeStyle = stamina > 55 ? "#B8FF00" : stamina > 30 ? "#FFD700" : "#FF3366";
  ctx.beginPath(); ctx.arc(X, Y, r + 3.5, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * stamina) / 100); ctx.stroke();
  // texte
  ctx.fillStyle = "#fff"; ctx.font = canvasFont(800, 12); ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.shadowColor = "#000"; ctx.shadowBlur = 4; ctx.fillText(p.nom.slice(0, 2).toUpperCase(), X, Y + 0.5);
  ctx.font = canvasFont(700, 11); ctx.fillText(p.nom, X, Y + r + 12); ctx.shadowBlur = 0;
}

function makeBackground() {
  const c = document.createElement("canvas"); c.width = CW; c.height = CH; const g = c.getContext("2d");
  const grd = g.createLinearGradient(0, 0, 0, CH); grd.addColorStop(0, "#03180f"); grd.addColorStop(0.5, "#06281a"); grd.addColorStop(1, "#03180f");
  g.fillStyle = grd; g.fillRect(0, 0, CW, CH);
  for (let i = 0; i < 10; i++) if (i % 2 === 0) { g.fillStyle = "rgba(0,0,0,.12)"; g.fillRect(px(i * 10), py(0), 10 * S, 60 * S); }
  // grille hexagonale discrète
  g.strokeStyle = "rgba(0,240,255,.05)"; g.lineWidth = 1;
  for (let y = 0; y < CH; y += 26) for (let x = (y / 26) % 2 ? 15 : 0; x < CW; x += 30) { g.beginPath(); for (let k = 0; k < 6; k++) { const a = Math.PI / 3 * k; g.lineTo(x + 9 * Math.cos(a), y + 9 * Math.sin(a)); } g.closePath(); g.stroke(); }
  g.save(); g.shadowColor = "#00F0FF"; g.shadowBlur = 10; g.strokeStyle = "rgba(220,255,255,.75)"; g.lineWidth = 2.5;
  g.strokeRect(px(0), py(0), W * S, H * S);
  g.beginPath(); g.moveTo(px(50), py(0)); g.lineTo(px(50), py(60)); g.stroke();
  g.beginPath(); g.arc(px(50), py(30), CIRCLE * S, 0, Math.PI * 2); g.stroke();
  for (const side of [0, 1]) {
    const x0 = side ? px(100) : px(0), d = side ? -1 : 1;
    g.beginPath(); g.moveTo(x0, py(BOX_Y0)); g.lineTo(x0 + d * BOX_D * S, py(BOX_Y0)); g.lineTo(x0 + d * BOX_D * S, py(BOX_Y1)); g.lineTo(x0, py(BOX_Y1)); g.stroke();
    g.beginPath(); g.arc(x0 + d * SPOT * S, py(30), 2.5, 0, Math.PI * 2); g.fillStyle = "#fff"; g.fill();
  }
  g.beginPath(); g.arc(px(50), py(30), 3, 0, Math.PI * 2); g.fill();
  g.restore();
  return c;
}
function makeWatermark(brand) {
  const c = document.createElement("canvas"); c.width = CW; c.height = CH;
  drawWatermark(c.getContext("2d"), brand);
  return c;
}

// Filigrane de la marque (I3) : emblème Pro Scientific Soccer discret dans le rond central (sous les joueurs) et nom en
// lettrage plein dans la marge basse, à droite. Lettrage vectoriel : aucune police requise.
// brand : { drawBrandMark, drawWordmark } (src/ui/brandCanvas.js)
export function drawWatermark(g, { drawBrandMark, drawWordmark }) {
  try { drawBrandMark(g, px(50), py(30), CIRCLE * S * 1.5, { theme: "mono", color: "#bffcff", alpha: 0.13 }); } catch { /* filigrane facultatif */ }
  try {
    g.save(); g.globalAlpha = 0.42;
    drawWordmark(g, CW - M, CH - M / 2 - 5.5, 11, { layout: "line", align: "right" });
    g.restore();
  } catch { /* filigrane facultatif */ }
}
