// Écran géant en direct (W-057 A2) : score, chrono, dernier buteur, « RALENTI », mi-temps / fin, emplacement de la
// marque (dessinée par un « brand drawer » injectable : setBrandDrawer(fn) en vague 2). Dessin canvas pur : seul un
// contexte 2D est requis (testé sous Node avec un contexte factice).

export const JUMBO = Object.freeze({ W: 1536, H: 416, FRONT_W: 1024 });
const FONT = `"Segoe UI", "Arial Black", Arial, sans-serif`;

/** Libellés par défaut (bilingues) si la vue ne fournit pas les siens. */
export const DEFAULT_LABELS = Object.freeze({ goal: "BUT !", replay: "REPLAY", halftime: "MI-TEMPS", fullTime: "FIN", live: "LIVE", half: ["1", "2"], ownGoal: "CSC" });

export function fmtClock(sec) {
  if (!Number.isFinite(sec)) return "--:--";
  const s = Math.max(0, Math.ceil(sec));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}
// chrono affiché : absent (null) quand la source n'en fournit pas (adaptateur Manager de la vague 1 : c toujours 0)
const clockText = sec => (sec == null ? "" : fmtClock(sec));

/**
 * Ligne du buteur : « Nom », « Nom (CSC) » pour un but contre son camp dont l'auteur est connu, sinon « CSC » seul.
 * @param {{name?:string, own?:boolean}|null} sc
 */
export function scorerText(sc, L = DEFAULT_LABELS) {
  if (!sc) return "";
  if (sc.own) return sc.name ? `${sc.name} (${L.ownGoal})` : L.ownGoal;
  return sc.name || "";
}

/**
 * Mode d'affichage selon l'état du match.
 * @param {{phase?:string, replay?:boolean, goalUntil?:number, now?:number}} s
 */
export function jumboMode(s) {
  if (s.replay) return "replay";
  if (s.goalUntil != null && s.now != null && s.now < s.goalUntil) return "goal";
  if (s.phase === "halftime") return "halftime";
  if (s.phase === "ended" || s.phase === "end") return "ended";
  return "live";
}

/** Clé de contenu : l'écran n'est redessiné (et la texture renvoyée au GPU) que si elle change. */
export function jumboKey(s) {
  const mode = jumboMode(s);
  const blink = mode === "goal" && s.now != null ? Math.floor(s.now * 3) % 2 : 0;
  const sc = s.scorer ? `${s.scorer.name}|${s.scorer.team}|${s.scorer.own ? 1 : 0}` : "";
  return [mode, blink, (s.score || []).join("-"), fmtClock(s.clock), s.half, sc, (s.teams || []).map(t => t.name + t.color).join("/"), s.brandRev || 0, s.labelsRev || 0].join("§");
}

/** Marque provisoire (vague 2 : remplacée par le logo via setBrandDrawer) : ballon hexagonal et orbite, sans texte. */
export function drawPlaceholderMark(g, cx, cy, size) {
  const r = size / 2;
  g.save();
  g.lineWidth = Math.max(1, size * 0.05);
  g.strokeStyle = "#00F0FF"; g.shadowColor = "#00F0FF"; g.shadowBlur = size * 0.15;
  g.beginPath();
  for (let k = 0; k <= 6; k++) { const a = Math.PI / 6 + (k * Math.PI) / 3; const x = cx + r * 0.62 * Math.cos(a), y = cy + r * 0.62 * Math.sin(a); if (k === 0) g.moveTo(x, y); else g.lineTo(x, y); }
  g.stroke();
  g.strokeStyle = "#FF00E5"; g.shadowColor = "#FF00E5";
  g.beginPath(); g.ellipse(cx, cy, r * 0.98, r * 0.34, -0.5, 0, Math.PI * 2); g.stroke();
  g.fillStyle = "#B8FF00"; g.shadowColor = "#B8FF00";
  g.beginPath(); g.arc(cx + r * 0.84, cy - r * 0.2, Math.max(1.5, size * 0.07), 0, Math.PI * 2); g.fill();
  g.restore();
}

function fitFont(g, text, weight, size, maxW, min = 18) {
  let s = size;
  g.font = `${weight} ${s}px ${FONT}`;
  while (s > min && g.measureText(String(text)).width > maxW) { s -= 4; g.font = `${weight} ${s}px ${FONT}`; }
  return s;
}

function glowText(g, text, x, y, color, blur) {
  g.shadowColor = color; g.shadowBlur = blur; g.fillStyle = color;
  g.fillText(String(text), x, y);
  g.shadowBlur = 0;
}

function background(g, x0, w, h, tint) {
  const gr = g.createLinearGradient(0, 0, 0, h);
  gr.addColorStop(0, "#070a22"); gr.addColorStop(1, "#12052a");
  g.fillStyle = gr; g.fillRect(x0, 0, w, h);
  if (tint) { g.globalAlpha = 0.28; g.fillStyle = tint; g.fillRect(x0, 0, w, h); g.globalAlpha = 1; }
  g.strokeStyle = "rgba(0,240,255,0.07)"; g.lineWidth = 1;
  g.beginPath();
  for (let x = x0; x <= x0 + w; x += 32) { g.moveTo(x, 0); g.lineTo(x, h); }
  for (let y = 0; y <= h; y += 32) { g.moveTo(x0, y); g.lineTo(x0 + w, y); }
  g.stroke();
}

/**
 * Dessine les deux zones de l'écran : face avant (0..FRONT_W) et faces latérales (FRONT_W..W).
 * @param {CanvasRenderingContext2D} g
 * @param {object} s  { score:[a,b], clock, half, phase, replay, goalUntil, now, goalTeam, teams:[{name,color}],
 *                      scorer:{name, team, own}|null, labels }
 * @param {{brandDrawer?:Function}} [opts]
 */
export function drawJumbotron(g, s, opts = {}) {
  const { W, H, FRONT_W: FW } = JUMBO;
  const L = { ...DEFAULT_LABELS, ...(s.labels || {}) };
  const teams = s.teams && s.teams.length >= 2 ? s.teams : [{ name: "", color: "#00F0FF" }, { name: "", color: "#FF00E5" }];
  const score = s.score || [0, 0];
  const mode = jumboMode(s);
  const blink = mode === "goal" && s.now != null ? Math.floor(s.now * 3) % 2 : 0;
  const goalCol = teams[s.goalTeam === 1 ? 1 : 0].color;
  const brand = (cx, cy, size) => {
    try { (opts.brandDrawer || drawPlaceholderMark)(g, cx, cy, size); }
    catch { drawPlaceholderMark(g, cx, cy, size); }
  };
  g.save();
  g.textAlign = "center"; g.textBaseline = "middle";
  // ── face avant ──
  background(g, 0, FW, H, mode === "goal" ? goalCol : null);
  const scoreTxt = `${score[0]}  –  ${score[1]}`;
  if (mode === "goal") {
    if (blink) { g.globalAlpha = 0.18; g.fillStyle = goalCol; g.fillRect(0, 0, FW, H); g.globalAlpha = 1; }
    fitFont(g, L.goal, "900 italic", 190, FW - 80);
    glowText(g, L.goal, FW / 2, H * 0.4, "#ffffff", 34);
    const who = scorerText(s.scorer, L);
    if (who) { fitFont(g, who.toUpperCase(), "800", 58, FW - 120); glowText(g, who.toUpperCase(), FW / 2, H * 0.78, goalCol, 18); }
  } else if (mode === "replay") {
    g.font = `800 64px ${FONT}`; glowText(g, scoreTxt, FW / 2, H * 0.2, "#e9fbff", 14);
    fitFont(g, L.replay, "900 italic", 150, FW - 220);
    glowText(g, L.replay, FW / 2 + 30, H * 0.6, "#ffffff", 28);
    g.fillStyle = "#ff2244"; g.shadowColor = "#ff2244"; g.shadowBlur = 20;
    g.beginPath(); g.arc(FW / 2 - g.measureText(L.replay).width / 2 - 40, H * 0.6, 22, 0, Math.PI * 2); g.fill(); g.shadowBlur = 0;
  } else {
    // en direct / mi-temps / fin : équipes, score, chrono ou statut, dernier buteur, marque
    const nameW = FW * 0.3;
    for (const [i, x] of [[0, FW * 0.17], [1, FW * 0.83]]) {
      const name = String(teams[i].name || "").toUpperCase();
      fitFont(g, name, "800", 46, nameW);
      glowText(g, name, x, H * 0.2, teams[i].color, 16);
      g.fillStyle = teams[i].color; g.fillRect(x - nameW / 2, H * 0.29, nameW, 6);
    }
    g.font = `900 150px ${FONT}`;
    glowText(g, scoreTxt, FW / 2, H * 0.46, "#ffffff", 26);
    const status = mode === "halftime" ? L.halftime : mode === "ended" ? L.fullTime : clockText(s.clock);
    if (status) {
      fitFont(g, status, "800", 66, FW * 0.5);
      glowText(g, status, FW / 2, H * 0.74, mode === "live" ? "#00F0FF" : "#FFD700", 16);
    }
    if (mode === "live" && (s.half === 1 || s.half === 2)) {
      g.font = `700 30px ${FONT}`; glowText(g, Array.isArray(L.half) ? L.half[s.half - 1] : String(s.half), FW / 2 + (status ? 190 : 0), H * 0.74, "#9fb4ff", 6);
    }
    if (scorerText(s.scorer, L)) {
      const txt = "⚽ " + scorerText(s.scorer, L);
      fitFont(g, txt, "700", 34, FW * 0.55);
      glowText(g, txt, FW / 2, H * 0.91, teams[s.scorer.team === 1 ? 1 : 0].color, 8);
    }
    brand(78, H * 0.88, 92);
    if (mode === "live") {
      // indicateur « en direct » calé à droite de la face avant (« EN DIRECT » débordait sur la face latérale)
      g.font = `800 28px ${FONT}`;
      const lw = Math.min(220, g.measureText(L.live).width), lx = FW - 24 - lw;
      g.fillStyle = "#ff2244"; g.beginPath(); g.arc(lx - 18, H * 0.9, 9, 0, Math.PI * 2); g.fill();
      g.textAlign = "left"; glowText(g, L.live, lx, H * 0.905, "#ffdbe1", 4); g.textAlign = "center";
    }
  }
  // ── faces latérales (compact) ──
  const SW = W - FW, sx = FW + SW / 2;
  background(g, FW, SW, H, mode === "goal" ? goalCol : null);
  if (mode === "goal") {
    fitFont(g, L.goal, "900 italic", 120, SW - 40);
    glowText(g, L.goal, sx, H * 0.5, blink ? goalCol : "#ffffff", 26);
  } else {
    brand(sx, H * 0.2, 120);
    g.font = `900 104px ${FONT}`; glowText(g, `${score[0]}–${score[1]}`, sx, H * 0.56, "#ffffff", 18);
    const st = mode === "replay" ? L.replay : mode === "halftime" ? L.halftime : mode === "ended" ? L.fullTime : clockText(s.clock) || L.live;
    fitFont(g, st, "800", 58, SW - 40);
    glowText(g, st, sx, H * 0.84, mode === "live" ? "#00F0FF" : "#FFD700", 12);
  }
  g.restore();
  return mode;
}
