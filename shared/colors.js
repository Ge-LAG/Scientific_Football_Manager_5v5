// Couleurs et accessibilité (W-045) — module pur, sans DOM :
//  - contraste WCAG 2.x (luminance relative, ratio, seuils 4,5:1 / 3:1) ;
//  - simulation des daltonismes protanope, deutéranope (et tritanope) par les matrices de Machado, Oliveira et Fernandes
//    (2009, sévérité 1), appliquées en RGB linéaire ;
//  - distance perceptive dans l'espace OKLab (Björn Ottosson, 2020) ;
//  - couleur de secours d'une équipe quand les deux couleurs se confondent pour une vision protanope ou deutéranope.
// L'option « couleurs adaptées » est désactivée par défaut : teamColors(…, false) rend les couleurs telles quelles.

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;
const clamp01 = v => Math.max(0, Math.min(1, v));

/** "#0af" | "#00aaff" → [r, g, b] en 0..255 ; null si la chaîne n'est pas une couleur hexadécimale. */
export function parseHex(hex) {
  const m = HEX.exec(String(hex ?? "").trim()); if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map(c => c + c).join("") : m[1];
  return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
}
export const toHex = rgb => "#" + rgb.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");

// sRGB (0..255) ↔ RGB linéaire (0..1)
const lin = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const unlin = v => { v = clamp01(v); return 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055); };
const toLinear = rgb => rgb.map(lin);

/** Luminance relative WCAG (0 = noir, 1 = blanc). */
export function relLuminance(color) {
  const rgb = typeof color === "string" ? parseHex(color) : color; if (!rgb) return NaN;
  const [r, g, b] = toLinear(rgb);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** Ratio de contraste WCAG entre deux couleurs opaques (1..21). */
export function contrastRatio(a, b) {
  const la = relLuminance(a), lb = relLuminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}
// WCAG 1.4.3 : texte courant 4,5:1, grand texte (≥ 24 px, ou ≥ 18,66 px en gras) 3:1
export const AA_TEXT = 4.5, AA_LARGE = 3;
export const isLargeText = (px, weight = 400) => px >= 24 || (px >= 18.66 && weight >= 700);
export const contrastTarget = (px, weight) => (isLargeText(px, weight) ? AA_LARGE : AA_TEXT);

/** Couleur RGBA (0..255, alpha 0..1) posée sur un fond opaque : couleur opaque résultante (mélange en sRGB, comme le navigateur). */
export function composite([r, g, b, a = 1], [br, bg, bb]) {
  return [r * a + br * (1 - a), g * a + bg * (1 - a), b * a + bb * (1 - a)];
}

// ── daltonismes ──
const MACHADO = {
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]],
  tritan: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.303900]],
};
export const CVD_TYPES = Object.freeze(Object.keys(MACHADO));
// visions vérifiées pour les couleurs d'équipe (engagement de W-045 : protanope et deutéranope ; vision normale incluse)
export const TEAM_VISIONS = Object.freeze(["normal", "protan", "deutan"]);

/** Couleur telle que la perçoit une vision « type » (normal | protan | deutan | tritan), en hexadécimal. */
export function simulateCvd(hex, type) {
  const rgb = parseHex(hex); if (!rgb) return null;
  const M = MACHADO[type]; if (!M) return toHex(rgb);
  const v = toLinear(rgb);
  return toHex(M.map(row => unlin(row[0] * v[0] + row[1] * v[1] + row[2] * v[2])));
}

// ── distance perceptive (OKLab) ──
export function toOklab(hex) {
  const rgb = parseHex(hex); if (!rgb) return null;
  const [r, g, b] = toLinear(rgb);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s, 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
}
/** Distance OKLab (0 = identiques ; ~0,02 = juste perceptible ; noir–blanc = 1). */
export function colorDistance(a, b) {
  const p = toOklab(a), q = toOklab(b); if (!p || !q) return NaN;
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}
/** Distance la plus faible des deux couleurs parmi les visions données (par défaut : normale, protanope, deutéranope). */
export function minVisionDistance(a, b, visions = TEAM_VISIONS) {
  return Math.min(...visions.map(v => (v === "normal" ? colorDistance(a, b) : colorDistance(simulateCvd(a, v), simulateCvd(b, v)))));
}
// Deux marqueurs d'équipe (anneaux au sol, points de la mini-carte) se distinguent d'un coup d'œil au-delà de ce seuil
// (≈ 7 écarts juste perceptibles ; rouge et vert de même clarté tombent à ~0,04 pour une vision deutéranope, orange et
// vert vifs à ~0,08 ; cyan et magenta, couleurs par défaut de l'Arène, restent à ~0,18).
export const TEAM_MIN_DISTANCE = 0.15;
export const confusable = (a, b, threshold = TEAM_MIN_DISTANCE) => minVisionDistance(a, b) < threshold;

// Couleurs de secours : palette d'Okabe et Ito (sûre pour les daltonismes), éclaircie pour rester lisible sur le terrain sombre
export const FALLBACK_PALETTE = Object.freeze(["#FFB000", "#56B4E9", "#F0E442", "#FFFFFF", "#CC79A7", "#00C08B", "#FF6E3A"]);

/** Couleur de secours pour l'équipe qui doit changer : la plus éloignée de `other` dans toutes les visions vérifiées. */
export function fallbackColor(other, palette = FALLBACK_PALETTE) {
  let best = null, bestD = -1;
  for (const c of palette) { const d = minVisionDistance(c, other); if (d > bestD + 1e-9) { best = c; bestD = d; } }
  return best;
}

/**
 * Couleurs des deux équipes affichées en match. Option désactivée (par défaut) : inchangées. Activée : si les deux
 * couleurs se confondent (vision normale, protanope ou deutéranope), l'équipe 2 prend une couleur de secours.
 * @returns {{ colors: string[], changed: boolean }}
 */
export function teamColors(colors, on) {
  const out = [colors?.[0], colors?.[1]];
  if (!on || !parseHex(out[0]) || !parseHex(out[1]) || !confusable(out[0], out[1])) return { colors: out, changed: false };
  return { colors: [out[0], fallbackColor(out[0])], changed: true };
}
/** Même chose sur des équipes { name, color, … } (Arène) : objets recopiés, jamais modifiés. */
export function adaptTeams(teams, on) {
  if (!Array.isArray(teams) || teams.length < 2) return teams;
  const { colors, changed } = teamColors([teams[0]?.color, teams[1]?.color], on);
  return changed ? [{ ...teams[0] }, { ...teams[1], color: colors[1] }, ...teams.slice(2)] : teams;
}
// motifs d'équipe (option daltonisme) : anneau au sol plein / pointillé, point rond / carré sur la mini-carte
export const TEAM_PATTERNS = Object.freeze([{ ring: "solid", marker: "circle" }, { ring: "dashed", marker: "square" }]);
export const patternOf = team => TEAM_PATTERNS[team === 1 ? 1 : 0];

/**
 * Match du Labo Tactique : clubs { home, away } ({ colors: [principale, secondaire], … }, setup ou équipes du rapport).
 * Option désactivée : le MÊME objet est rendu (rien ne change). Activée : l'équipe extérieure porte les motifs
 * (`pattern: "square"` : pions carrés sur le terrain 2D) et prend une couleur principale de secours si les couleurs
 * principales des deux clubs se confondent. Objets recopiés, jamais modifiés.
 */
export function adaptSetup(setup, on) {
  const home = setup?.home, away = setup?.away;
  if (!on || !home || !away) return setup;
  const { colors, changed } = teamColors([home.colors?.[0], away.colors?.[0]], true);
  const next = { ...away, pattern: TEAM_PATTERNS[1].marker };
  if (changed) next.colors = [colors[1], ...(Array.isArray(away.colors) ? away.colors.slice(1) : [])];
  return { ...setup, away: next };
}
