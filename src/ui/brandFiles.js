// Fichiers de la marque générés à partir du dessin (brandArt.js) : SVG autonomes de public/ (avec leurs règles de
// taille en CSS), tuiles d'icône, écran d'attente et message « noscript » d'index.html.
// Module de construction uniquement (scripts/build-brand.mjs, tests) : le jeu ne l'importe pas, rien de ce qui suit
// n'est donc chargé ni exécuté au démarrage de l'application.
import { BRAND } from "../../shared/brand.js";
import fr from "../i18n/fr.js";
import en from "../i18n/en.js";
import {
  EMBLEM, LEVELS, PALETTE, fmt, h, paintRef, nodeTree, buildTree, withDefaults, emblemScene, markTree, fullTree,
  compactTree, toSvg, detailFor, SPLASH_CYCLES,
} from "./brandArt.js";

const { HEX_C, HEX_R, HALO, BALL, BALL_R } = EMBLEM;

/** Points de contour de l'emblème (bord + halo arrondi, ballon et son liseré) : cadrage des icônes. */
export const EMBLEM_HULL = Object.freeze((() => {
  const pts = [], hw = HALO / 2;
  const hex = Array.from({ length: 6 }, (_, i) => { const t = ((-90 + 60 * i) * Math.PI) / 180; return [HEX_C[0] + HEX_R * Math.cos(t), HEX_C[1] + HEX_R * Math.sin(t)]; });
  for (const [x, y] of hex) for (let i = 0; i < 24; i++) pts.push([x + hw * Math.cos((i * Math.PI) / 12), y + hw * Math.sin((i * Math.PI) / 12)]);
  for (let i = 0; i < 72; i++) pts.push([BALL[0] + (BALL_R + 1.8) * Math.cos((i * Math.PI) / 36), BALL[1] + (BALL_R + 1.8) * Math.sin((i * Math.PI) / 36)]);
  return pts.map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]);
})());

/** Tuile d'icône (512) : fond sombre ; arrondie (icônes 192/512), pleine page (Apple : rounded false) ou « maskable »
 * (pleine page, contenu réduit pour tenir dans le cercle de sécurité de 80 %). */
export const TILE = Object.freeze((() => {
  const S = 512, xs = EMBLEM_HULL.map(q => q[0]), ys = EMBLEM_HULL.map(q => q[1]);
  const c = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  const far = Math.max(...EMBLEM_HULL.map(([x, y]) => Math.hypot(x - c[0], y - c[1])));
  const kTile = (0.8 * S) / Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const kMask = (0.39 * S) / far; // tout le contenu dans le cercle de sécurité (rayon 40 %), avec une marge
  return { size: S, radius: 112, center: c, far, kTile, kMask };
})());
export function tileTree(o = {}) {
  o = withDefaults({ prefix: "t-", maskable: false, rounded: !o.maskable, detail: "full", ...o });
  const S = TILE.size, k = o.maskable ? TILE.kMask : TILE.kTile, [cx, cy] = TILE.center;
  const scene = emblemScene({});
  const tf = `translate(${fmt(S / 2 - cx * k, 2)} ${fmt(S / 2 - cy * k, 2)}) scale(${fmt(k, 4)})`;
  scene.defs.grads.bg = { type: "radial", stops: [[0, "#10162c"], [1, PALETTE.night]] };
  const bg = { t: "rect", x: 0, y: 0, w: S, h: S, rx: o.rounded ? TILE.radius : 0, fill: { g: "bg" } };
  return buildTree({ W: S, H: S, scene, o, px: o.px || (o.standalone ? [S, S] : null), cssK: 1,
    wrap: body => [nodeTree(bg, o.prefix), h("g", { transform: tf }, body)] });
}

/** Feuille de style des fichiers autonomes : règles de LEVELS, seuils en largeur affichée (k = largeur / hauteur). */
export function levelCss(nodes, k, p) {
  const paintOf = cls => {
    let found;
    const walk = n => { if (String(n.cls || "").split(" ").includes(cls) && n.fill) found = n.fill; (n.kids || []).forEach(walk); };
    nodes.forEach(walk);
    return found;
  };
  return LEVELS.map(l => {
    const parts = [];
    if (l.hide.length) parts.push(`${l.hide.map(c => "." + c).join(",")}{display:none}`);
    if (l.show) parts.push(`${l.show.map(c => "." + c).join(",")}{display:inline}`);
    for (const [c, s] of Object.entries(l.set || {})) {
      const decl = [];
      if (s.stroke === "fill") { const pt = paintOf(c); if (pt) decl.push(`stroke:${paintRef(pt, p)}`); }
      if (s.sw != null) decl.push(`stroke-width:${s.sw}px`);
      if (s.lj) decl.push(`stroke-linejoin:${s.lj}`);
      parts.push(`.${c}{${decl.join(";")}}`);
    }
    return `@media (max-width:${Math.round(l.px * k)}px){${parts.join("")}}`;
  }).join("");
}

/** Fichier SVG lisible : un élément de premier niveau par ligne, fin de ligne LF. */
function doc(tree) {
  const open = toSvg({ ...tree, c: [] }).replace(/\/>$/, ">");
  return `${open}\n${tree.c.map(c => "  " + toSvg(c)).join("\n")}\n</svg>\n`;
}

/** Tous les fichiers SVG publiés (chemins relatifs à public/), préfixes d'identifiants distincts d'un fichier à l'autre. */
export function svgFiles() {
  const s = { standalone: true, levelCss };
  return {
    "favicon.svg": doc(markTree({ ...s, prefix: "fv-", detail: "fav" })),
    "brand/mark.svg": doc(markTree({ ...s, prefix: "m-" })),
    // version figée 32 px (niveau icône, sans CSS) : pour les rendus qui ignorent les media queries internes
    "brand/mark-32.svg": doc(markTree({ standalone: true, prefix: "m32-", detail: detailFor("mark", 32), px: [32, 32] })),
    "brand/full.svg": doc(fullTree({ ...s, prefix: "f-" })),
    "brand/compact.svg": doc(compactTree({ ...s, prefix: "c-" })),
    "brand/full-light.svg": doc(fullTree({ ...s, prefix: "fl-", theme: "light" })),
    "brand/compact-light.svg": doc(compactTree({ ...s, prefix: "cl-", theme: "light" })),
    "brand/mark-mono-white.svg": doc(markTree({ ...s, prefix: "mw-", theme: "mono", color: "#ffffff" })),
    "brand/mark-mono-dark.svg": doc(markTree({ ...s, prefix: "md-", theme: "mono", color: PALETTE.ink })),
    "brand/icon-tile.svg": doc(tileTree({ ...s, prefix: "t-" })),
    "brand/icon-maskable.svg": doc(tileTree({ ...s, prefix: "tm-", maskable: true })),
  };
}

// Textes d'avant le démarrage (aucun script : les deux langues sont affichées, français d'abord), tirés des catalogues
// FR/EN pour rester traduits et vérifiés comme le reste de l'interface.
const say = (cat, key) => toSvg(String(cat[key]).split("{brand}").join(BRAND.name));

/**
 * Écran d'attente inséré dans index.html (dans #root : React le remplace au premier rendu) :
 *  - logo complet animé pendant le chargement (SPLASH_CYCLES passages de l'étincelle, un tour du ballon : 18 s, au-delà
 *    du lien de secours ; une animation sans fin tournerait à vide si le démarrage échoue) ; mouvement réduit respecté
 *    par la feuille de style d'index.html ;
 *  - si l'application ne démarre pas (erreur au chargement, réseau très lent), un lien « Recharger la page » apparaît
 *    après 15 s, en CSS seul (aucun script en ligne : la CSP reste stricte) ;
 *  - message « noscript » (JavaScript désactivé) : logo statique et explication ; une règle « noscript » de l'en-tête
 *    d'index.html masque alors l'écran d'attente, qui ne tournerait jamais.
 */
export function splashMarkup() {
  const svg = toSvg(fullTree({ prefix: "s-", detail: "full", animated: true, cycles: SPLASH_CYCLES, decorative: true, className: "pss-anim" }));
  const line = (cat, lang) => `<span${lang ? ` lang="${lang}"` : ""}>${say(cat, "boot.slow")} <a href="">${say(cat, "boot.reload")}</a></span>`;
  const late = `<p class="pss-late">${line(fr)}${line(en, "en")}</p>`;
  const noscript = `<noscript><div class="pss-noscript"><img src="/brand/full.svg" width="404" height="128" alt="${toSvg(BRAND.name)}"/><p>${say(fr, "boot.noscript")}</p><p lang="en">${say(en, "boot.noscript")}</p></div></noscript>`;
  return `<div class="pss-splash" role="status" aria-label="${toSvg(BRAND.name)}">${svg}${late}</div>${noscript}`;
}
const SPLASH_RE = /<!-- pss:splash -->[\s\S]*?<!-- \/pss:splash -->/;
/** Remplace l'écran d'attente d'index.html (entre les marqueurs) par la version générée. */
export function injectSplash(html) {
  if (!SPLASH_RE.test(html)) throw new Error("marqueurs <!-- pss:splash --> absents d'index.html");
  return html.replace(SPLASH_RE, () => `<!-- pss:splash -->${splashMarkup()}<!-- /pss:splash -->`);
}
