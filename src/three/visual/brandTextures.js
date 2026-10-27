// Marque Pro Scientific Soccer dans le stade 3D (intégration vague 2, I3) : ruban LED défilant, bandeau « BUT ! »
// des LED, emblème du rond central et dessinateurs de l'écran géant (setBrandDrawer). Le logo est celui de
// src/ui/brandCanvas.js (lettrage vectoriel : aucune police requise) ; les textes du ruban et du bandeau suivent la
// langue de l'interface (libellés fournis par la vue, français par défaut). Dessin canvas pur : seul un contexte 2D
// est requis (testé sous Node avec un contexte factice).
import { drawBrandMark, drawWordmark, drawBrandLockup } from "../../ui/brandCanvas.js";
import { BRAND, brandTagline } from "../../../shared/brand.js";

const FONT = `"Segoe UI", "Arial Black", Arial, sans-serif`;
const NEON = { cyan: "#00F0FF", magenta: "#FF00E5", lime: "#B8FF00", gold: "#FFD700", coral: "#FF3366", violet: "#8B5CF6" };

/** Dessinateurs de la marque : emblème, nom en lettrage plein, logo complet (mêmes signatures que brandCanvas.js). */
export const PSS_BRAND = Object.freeze({
  mark: (g, cx, cy, size, o) => drawBrandMark(g, cx, cy, size, o),
  wordmark: (g, x, y, h, o) => drawWordmark(g, x, y, h, o),
  lockup: (g, x, y, h, o) => drawBrandLockup(g, x, y, h, o),
});

/**
 * Dessinateurs normalisés. Une fonction remplace l'emblème seul (API historique de setBrandDrawer : fn(ctx, cx, cy,
 * size)) ; un objet { mark, wordmark, lockup } remplace ce qu'il fournit ; null / undefined : la marque PSS.
 */
export function brandOf(b) {
  if (b === PSS_BRAND) return PSS_BRAND;
  if (typeof b === "function") return { ...PSS_BRAND, mark: b, custom: true };
  if (b && typeof b === "object") {
    const pick = k => (typeof b[k] === "function" ? b[k] : PSS_BRAND[k]);
    return { mark: pick("mark"), wordmark: pick("wordmark"), lockup: pick("lockup"), custom: true };
  }
  return PSS_BRAND;
}

// Libellés par défaut (français, langue par défaut de l'interface) ; la vue fournit ceux de la langue courante
// (catalogues i18n : arena.led.*, arena.jumbo.goal) et le slogan (shared/brand.js)
export const DEFAULT_LED = Object.freeze({ goal: "BUT !", led: Object.freeze(["∫ BUT · dt", "H₂O · NaCl · ADN"]), tagline: brandTagline("fr") });

/**
 * Éléments du ruban LED : la marque (emblème + nom), puis des formules (universelles ou traduites).
 * @param {{led?:string[]}} [labels]
 */
export function ledItems(labels = {}) {
  const extra = Array.isArray(labels?.led) && labels.led.length ? labels.led : DEFAULT_LED.led;
  const colors = [NEON.lime, NEON.gold, NEON.violet, NEON.coral, NEON.magenta];
  const texts = ["E = mc²", ...extra.map(String).filter(Boolean).slice(0, 3)];
  return [{ kind: "brand" }, ...texts.map((text, i) => ({ kind: "text", text, color: colors[i % colors.length] }))];
}

// garde un appel de dessin injecté sans casser la texture (un logo défaillant ne doit pas vider le ruban)
function safe(fn, fallback) { try { return fn(); } catch { return fallback?.(); } }

/**
 * Ruban LED (texture répétée le long des tribunes et sous les auvents) : fond sombre, marque PSS, formules séparées
 * par des losanges, liserés cyan. Tous les éléments sont réduits ensemble pour tenir dans ~84 % de la largeur.
 * @returns {{texts:string[], scale:number, brandWidth:number}}
 */
export function drawLedRibbon(g, W, H, { labels = null, brand = null } = {}) {
  const B = brandOf(brand);
  const items = ledItems(labels || {});
  const bg = g.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, "#06061a"); bg.addColorStop(0.5, "#030309"); bg.addColorStop(1, "#08041a");
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  // tailles nominales : emblème 0,8 H, nom (hauteur de capitale) 0,36 H, formules 0,5 H
  const MARK = H * 0.8, CAPH = H * 0.36, PAD = H * 0.12;
  let size = H * 0.5;
  g.font = `900 italic ${size}px ${FONT}`;
  // largeur du nom : mesurée sur un contexte factice qui ne dessine rien (drawWordmark sans contexte renvoie 0)
  const wordW = safe(() => B.wordmark(measureOnly(), 0, 0, CAPH, { layout: "line" })?.width, () => 0) || CAPH * 13;
  const brandW = MARK + PAD + wordW;
  const widths = items.map(it => (it.kind === "brand" ? brandW : g.measureText(it.text).width));
  const total = widths.reduce((a, b) => a + b, 0);
  const k = Math.min(1, (W * 0.84) / Math.max(1, total));
  size = Math.max(18, Math.round(size * k));
  const gap = (W - total * k) / items.length;
  const texts = [];
  let x = gap / 2;
  g.textBaseline = "middle"; g.textAlign = "left";
  items.forEach((it, i) => {
    const w = widths[i] * k;
    if (it.kind === "brand") {
      const m = MARK * k;
      safe(() => B.mark(g, x + m / 2, H / 2, m, { theme: "dark" }));
      safe(() => B.wordmark(g, x + m + PAD * k, H / 2 - (CAPH * k) / 2, CAPH * k, { layout: "line", theme: "dark" }));
      texts.push(BRAND.name.toUpperCase());
    } else {
      g.font = `900 italic ${size}px ${FONT}`;
      g.shadowColor = it.color; g.shadowBlur = 16; g.fillStyle = it.color;
      g.fillText(it.text, x, H / 2 + 4);
      g.shadowBlur = 0;
      texts.push(it.text);
    }
    // séparateur (losange) au milieu de l'espace suivant
    g.fillStyle = "rgba(255,255,255,0.75)";
    const cx = x + w + gap / 2;
    g.beginPath(); g.moveTo(cx - 7, H / 2); g.lineTo(cx, H / 2 - 7); g.lineTo(cx + 7, H / 2); g.lineTo(cx, H / 2 + 7); g.fill();
    x += w + gap;
  });
  g.fillStyle = "rgba(0,240,255,0.5)"; g.fillRect(0, 2, W, 3); g.fillRect(0, H - 5, W, 3);
  return { texts, scale: k, brandWidth: brandW * k };
}

// contexte qui accepte tout et ne dessine rien (mesure du lettrage vectoriel)
function measureOnly() {
  const noop = () => {};
  const grad = { addColorStop: noop };
  return new Proxy({ globalAlpha: 1 }, { get: (o, k) => (k in o ? o[k] : k === "createLinearGradient" || k === "createRadialGradient" ? () => grad : noop), set: (o, k, v) => { o[k] = v; return true; } });
}

/**
 * Bandeau « BUT ! » des LED (blanc, teinté par le shader à la couleur de l'équipe) : le libellé de la langue courante
 * deux fois par texture, avec des chevrons.
 * @returns {string[]} textes dessinés
 */
export function drawGoalBanner(g, W, H, label = DEFAULT_LED.goal) {
  const text = String(label || DEFAULT_LED.goal);
  g.fillStyle = "#000"; g.fillRect(0, 0, W, H);
  g.textBaseline = "middle"; g.textAlign = "center";
  let size = Math.round(H * 0.72);
  g.font = `900 italic ${size}px ${FONT}`;
  while (size > 24 && g.measureText(text).width > W * 0.4) { size -= 4; g.font = `900 italic ${size}px ${FONT}`; }
  g.shadowColor = "#fff"; g.shadowBlur = 14; g.fillStyle = "#fff";
  const out = [];
  for (const cx of [W * 0.25, W * 0.75]) { g.fillText(text, cx, H / 2 + 5); out.push(text); }
  g.shadowBlur = 0;
  for (const cx of [0, W / 2]) for (let k = 0; k < 3; k++) {
    const x0 = cx - 26 + k * 18;
    g.globalAlpha = 0.5 + k * 0.2;
    g.beginPath(); g.moveTo(x0, H / 2 - 22); g.lineTo(x0 + 14, H / 2); g.lineTo(x0, H / 2 + 22); g.lineTo(x0 + 6, H / 2); g.fill();
  }
  g.globalAlpha = 1;
  return out;
}

/**
 * Emblème peint dans le rond central (texture du terrain) : l'emblème PSS couché sur le gazon, en couleurs (couche
 * de base : peinture, alpha = couverture) ou en halo (couche émissive : néon discret, capté par le bloom).
 * @param {number} size côté du carré de l'emblème (px) ; angle : rotation (rad) pour le cadrage de la caméra télé
 */
export function drawCentreDecal(g, cx, cy, size, { glow = false, brand = null, angle = 0 } = {}) {
  const B = brandOf(brand);
  g.save();
  g.translate(cx, cy); if (angle) g.rotate(angle);
  // disque sombre discret sous l'emblème (lisibilité sur les bandes de tonte), absent de la couche émissive
  if (!glow) {
    const r = size * 0.62, gr = g.createRadialGradient(0, 0, r * 0.2, 0, 0, r);
    gr.addColorStop(0, "rgba(5,5,12,0.42)"); gr.addColorStop(1, "rgba(5,5,12,0)");
    g.fillStyle = gr; g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.fill();
  }
  safe(() => B.mark(g, 0, 0, size, glow ? { theme: "mono", color: "#00F0FF", alpha: 0.5 } : { theme: "dark", alpha: 0.8 }));
  g.restore();
}

/**
 * Écran géant au repos (avant le premier coup d'envoi) : logo complet centré, slogan dans la langue, équipes.
 * Utilisé par jumbotron.js (mode « idle ») ; repli sans logo complet : emblème + nom en texte.
 */
export function drawIdleLockup(g, cx, cy, height, brand = null) {
  const B = brandOf(brand);
  const done = safe(() => { const r = B.lockup(g, cx, cy - height / 2, height, { variant: "full", align: "center" }); return r && r.width > 0; }, () => false);
  if (done) return true;
  safe(() => B.mark(g, cx - height * 0.9, cy, height * 0.8));
  g.font = `900 italic ${Math.round(height * 0.3)}px ${FONT}`; g.textAlign = "left"; g.textBaseline = "middle";
  g.fillStyle = "#ffffff"; g.fillText(BRAND.name.toUpperCase(), cx - height * 0.4, cy);
  g.textAlign = "center";
  return false;
}
