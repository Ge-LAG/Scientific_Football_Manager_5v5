// W-061 : marque Pro Scientific Soccer — module de marque, logo « Kinetic Formula » (SVG en ligne, fichiers, canvas,
// icônes), index.html, textes visibles (FR/EN), pseudos réservés, journal du serveur, aperçus de partage.
// Rendu réel du composant Logo.jsx et du pied de page (translate) : tests/brand-ui.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BRAND, brandTagline, footerParams, shareLine, isBrandPseudo, BRAND_PSEUDOS } from "../shared/brand.js";
import {
  markTree, fullTree, compactTree, toSvg, emblemScene, applyDetail, fmt,
  LAYOUT, EMBLEM, HELIX, LEVELS, detailFor, layoutText, KERN, PALETTE, SMALL_LOCKUP_PX, wordScene, INTRO_CYCLES, SPLASH_CYCLES, SPARK_DUR,
} from "../src/ui/brandArt.js";
import { fitCurve, makeHelix, helixData, helixSource } from "../src/ui/brandHelix.js";
import { svgFiles, splashMarkup, injectSplash, tileTree, EMBLEM_HULL, TILE } from "../src/ui/brandFiles.js";
import { publicOrigin, absolutizeShareMeta, originFromUrl, viaHttps } from "../server/shareMeta.js";
import { parseTrustProxy } from "../server/config.js";
import { logoNode, treeToReact } from "../src/ui/logoElement.js";
import { drawBrandMark, drawWordmark, drawBrandLockup, brandMarkPathData, brandMarkPath2D, SPIN_PERIOD, SPARK_PERIOD } from "../src/ui/brandCanvas.js";
import fr from "../src/i18n/fr.js";
import en from "../src/i18n/en.js";
import { openDb } from "../server/db.js";
import { createAuth } from "../server/auth.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = rel => readFileSync(path.join(ROOT, rel), "utf8");
const LEGACY_RE = /lab\s*league|lableague/i;
const GEN = makeHelix(); // hélice complète (fonctions comprises), recalculée pour les tests ; le jeu lit brandHelix.data.js

// ── outils ──
function wellFormed(xml) { // XML bien formé : balises équilibrées, attributs entre guillemets, & échappés
  const stack = [];
  const body = xml.replace(/<!--[\s\S]*?-->/g, "").replace(/<style>[\s\S]*?<\/style>/g, "<style></style>");
  for (const m of body.matchAll(/<(\/?)([A-Za-z][\w:-]*)((?:\s+[\w:-]+="[^"<]*")*)\s*(\/?)>/g)) {
    if (m[1]) assert.equal(stack.pop(), m[2], "balise fermante inattendue " + m[2]);
    else if (!m[4]) stack.push(m[2]);
  }
  assert.deepEqual(stack, [], "balises non fermées");
  const stripped = body.replace(/<(\/?)([A-Za-z][\w:-]*)((?:\s+[\w:-]+="[^"<]*")*)\s*(\/?)>/g, "");
  assert.doesNotMatch(stripped, /</, "chevron hors balise");
  assert.doesNotMatch(body, /&(?!amp;|lt;|gt;|quot;|#\d+;)/, "& non échappé");
}
const idsOf = s => [...s.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
const refsOf = s => [...s.matchAll(/url\(#([^)]+)\)/g)].map(m => m[1]);
const pngSize = buf => { assert.equal(buf.toString("latin1", 1, 4), "PNG"); return [buf.readUInt32BE(16), buf.readUInt32BE(20)]; };
const render = props => renderToStaticMarkup(treeToReact(createElement, logoNode(props)));
const nodesWith = (nodes, cls) => { const out = []; const walk = n => { if (String(n.cls || "").split(" ").includes(cls)) out.push(n); (n.kids || []).forEach(walk); }; nodes.forEach(walk); return out; };

test("module de marque : nom, sigle, ancien nom, slogans, ligne de partage", () => {
  assert.equal(BRAND.name, "Pro Scientific Soccer");
  assert.equal(BRAND.short, "PSS");
  assert.equal(BRAND.legacy, "Lab League");
  assert.ok(BRAND.tagline.fr && BRAND.tagline.en && BRAND.tagline.fr !== BRAND.tagline.en);
  assert.equal(brandTagline("en"), BRAND.tagline.en);
  assert.equal(brandTagline("de"), BRAND.tagline.fr, "français par défaut");
  assert.ok(Object.isFrozen(BRAND));
  assert.equal(shareLine({ name: "Labo Alpha", score: 2 }, { name: "Labo Oméga", score: 1 }), "Pro Scientific Soccer — Labo Alpha 2-1 Labo Oméga");
  assert.equal(shareLine(null, { name: "X" }), "Pro Scientific Soccer — ? 0-0 X", "entrée incomplète : pas d'exception ni de « undefined »");
  assert.deepEqual(footerParams("en"), { brand: BRAND.name, legacy: BRAND.legacy, tagline: BRAND.tagline.en });
  assert.equal(footerParams("xx").tagline, BRAND.tagline.fr);
});

test("couleurs de marque : une seule source (logo, fond d'avant démarrage, theme-color, icônes)", () => {
  for (const [k, v] of Object.entries(BRAND.colors)) assert.equal(PALETTE[k], v, `PALETTE.${k} = BRAND.colors.${k}`);
  assert.equal(BRAND.colors.night, "#050508");
  const html = read("index.html");
  assert.match(html, new RegExp(`<meta name="theme-color" content="${BRAND.colors.night}" />`));
  assert.ok(html.includes(`body { background: ${BRAND.colors.night}; }`), "fond de body avant le montage de l'application");
  assert.match(toSvg(tileTree({ standalone: true })), new RegExp(`stop-color="${BRAND.colors.night}"`), "fond des icônes");
});

test("nombres des attributs : écriture la plus courte, arrondi inchangé", () => {
  for (const [v, d, out] of [[12.34, 1, "12.3"], [12.25, 1, "12.3"], [3, 1, "3"], [-0.04, 1, "0"], [-2.25, 1, "-2.2"], [0.125, 2, "0.13"], [1e-9, 2, "0"], [7.5, 0, "8"], [123456.75, 1, "123456.8"], [0.1 + 0.2, 1, "0.3"]])
    assert.equal(fmt(v, d), out, `${v} (${d})`);
});

test("catalogues FR/EN : plus d'ancien nom en dur, pied de page paramétré par la marque", () => {
  for (const [lang, cat] of [["fr", fr], ["en", en]]) {
    for (const [k, v] of Object.entries(cat)) assert.doesNotMatch(v, LEGACY_RE, `${lang}:${k}`);
    for (const p of ["{brand}", "{legacy}", "{tagline}"]) assert.ok(cat["footer.text"].includes(p), `${lang} footer.text : ${p}`);
    assert.ok(!cat["footer.text"].includes(BRAND.tagline[lang]), `${lang} : slogan tiré de shared/brand.js, pas recopié`);
    assert.ok(cat["boot.noscript"].includes("{brand}"));
  }
  // rendu réel du pied de page (translate() d'i18n/index.jsx) : tests/brand-ui.test.js
});

// Règles d'une feuille de style simple : [sélecteurs, déclarations] (les règles internes des @media sont incluses).
const cssRules = css => [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .map(m => [m[1].trim().split(",").map(x => x.trim()), m[2].trim()]);
const say = (cat, key) => cat[key].split("{brand}").join(BRAND.name);

test("index.html : titre, description, partage, icônes, écran d'attente (mouvement réduit, échec de démarrage) et noscript", () => {
  const html = read("index.html");
  const meta = (attr, name) => html.match(new RegExp(`<meta ${attr}="${name}" content="([^"]*)"`))?.[1];
  assert.equal(html.match(/<title>([^<]*)<\/title>/)[1], BRAND.name, "titre d'onglet : le nom seul, identique en FR et en EN");
  assert.equal(meta("name", "application-name"), BRAND.name);
  assert.equal(meta("name", "apple-mobile-web-app-title"), BRAND.short);
  assert.equal(meta("property", "og:title"), BRAND.name);
  assert.equal(meta("property", "og:site_name"), BRAND.name);
  assert.match(meta("name", "description"), /^Pro Scientific Soccer \(anciennement Lab League\)/);
  assert.deepEqual(html.replace(/anciennement Lab League/g, "").match(LEGACY_RE), null, "l'ancien nom n'apparaît que dans « anciennement »");
  // partage : chemins relatifs dans le fichier, rendus absolus par le serveur (test « aperçus de partage » plus bas)
  assert.equal(meta("property", "og:url"), "/");
  assert.equal(meta("property", "og:image"), "/og-image.png");
  for (const href of [...html.matchAll(/(?:href|content|src)="(\/[^"]+\.(?:png|svg|ico))"/g)].map(m => m[1])) assert.ok(existsSync(path.join(ROOT, "public", href)), href);
  assert.deepEqual(pngSize(readFileSync(path.join(ROOT, "public", meta("property", "og:image")))), [1200, 630]);
  // écran d'attente : dans #root (remplacé par React au premier rendu), à jour avec le générateur, sans script en ligne (CSP)
  assert.match(html, /<div id="root"><!-- pss:splash --><div class="pss-splash"/);
  assert.equal(injectSplash(html), html, "écran d'attente à régénérer : npm run brand -- --svg-only");
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/, "aucun script en ligne");
  const splash = splashMarkup();
  wellFormed(splash);
  assert.match(splash, /class="k-spin"/, "ballon qui tourne");
  assert.match(splash, /<animateMotion /, "étincelle le long du tir");
  const rules = cssRules(html.match(/<style>([\s\S]*?)<\/style>/)[1]);
  const decl = sel => rules.filter(([s]) => s.includes(sel)).map(([, d]) => d).join(" ");
  // html garde un fond transparent : le fond de body passe au canevas et le décor d'ambiance (body::before / ::after,
  // z-index -1) reste visible sur toutes les pages une fois l'application montée
  for (const [sels, d] of rules) if (sels.some(s => /^html\b/.test(s))) assert.doesNotMatch(d, /background/, `règle ${sels.join(", ")}`);
  assert.match(decl("body"), /background: #050508/);
  // démarrage en échec ou très lent : lien « Recharger la page » révélé après 15 s, en CSS seul, FR puis EN
  const reload = (cat, lang) => `<span${lang ? ` lang="${lang}"` : ""}>${say(cat, "boot.slow")} <a href="">${say(cat, "boot.reload")}</a></span>`;
  assert.ok(splash.includes(`<p class="pss-late">${reload(fr)}${reload(en, "en")}</p>`), "lien de rechargement dans l'écran d'attente");
  assert.match(decl(".pss-late"), /animation: pss-late \.4s ease 15s both/);
  assert.match(html, /@keyframes pss-late \{ from \{ opacity: 0; visibility: hidden; \} to \{ opacity: 1; visibility: visible; \} \}/, "invisible et non cliquable avant 15 s");
  // mouvement réduit : rotation et étincelle coupées, le lien de secours apparaît quand même (délai gardé)
  const reduced = html.match(/@media \(prefers-reduced-motion: reduce\) \{(.*)\}\n/)[1];
  assert.match(reduced, /\.pss-splash svg, \.pss-splash \.k-spin \{ animation: none; \}/);
  assert.match(reduced, /\.pss-e-anim \{ display: none; \}/);
  assert.match(reduced, /\.pss-late \{ animation-duration: 1ms; \}/);
  // JavaScript désactivé : l'écran d'attente (qui ne serait jamais retiré) est masqué, le message s'affiche
  const head = html.slice(0, html.indexOf("</head>"));
  assert.match(head, /<noscript><style>\.pss-splash \{ display: none; \}<\/style><\/noscript>/);
  const ns = html.match(/<noscript><div class="pss-noscript">([\s\S]*?)<\/div><\/noscript>/);
  assert.ok(ns, "message noscript généré dans #root");
  assert.ok(ns[1].includes(`<p>${say(fr, "boot.noscript")}</p>`) && ns[1].includes(`<p lang="en">${say(en, "boot.noscript")}</p>`), "FR et EN");
  assert.match(ns[1], /<img src="\/brand\/full\.svg" width="404" height="128" alt="Pro Scientific Soccer"\/>/);
  assert.match(decl(".pss-noscript"), /min-height: 100vh/);
});

test("fichiers SVG publiés : à jour, XML valide, LF, < 14 Ko, sans filtre, identifiants uniques y compris entre fichiers", () => {
  const files = svgFiles();
  assert.deepEqual(Object.keys(files).sort(), ["brand/compact-light.svg", "brand/compact.svg", "brand/full-light.svg", "brand/full.svg", "brand/icon-maskable.svg",
    "brand/icon-tile.svg", "brand/mark-32.svg", "brand/mark-mono-dark.svg", "brand/mark-mono-white.svg", "brand/mark.svg", "favicon.svg"]);
  // poids demandés par le jury : marque ≤ 8 Ko, logo complet ≤ 12 Ko (1 Ko = 1000 octets, la lecture la plus stricte)
  for (const [rel, max] of [["brand/mark.svg", 8000], ["brand/full.svg", 12000], ["brand/full-light.svg", 12000]])
    assert.ok(Buffer.byteLength(files[rel]) <= max, `${rel} : ${Buffer.byteLength(files[rel])} o (max ${max})`);
  const seen = new Map();
  for (const [rel, svg] of Object.entries(files)) {
    assert.equal(read(path.join("public", rel)), svg, `${rel} à régénérer : npm run brand`);
    wellFormed(svg);
    assert.doesNotMatch(svg, /\r/, `${rel} : fins de ligne LF`);
    assert.ok(Buffer.byteLength(svg) < 14 * 1024, `${rel} : ${Buffer.byteLength(svg)} o`);
    assert.doesNotMatch(svg, /<filter|feGaussianBlur|filter=|xlink:/, `${rel} : aucun filtre`);
    for (const css of svg.match(/<style>([\s\S]*?)<\/style>/g) || []) assert.doesNotMatch(css, /[{;]\s*(r|cx|cy)\s*:/, `${rel} : géométrie modifiée en CSS`);
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 \d+ \d+"/, rel);
    const ids = idsOf(svg);
    for (const id of ids) {
      assert.ok(!seen.has(id), `identifiant ${id} en double (${rel} et ${seen.get(id)})`);
      seen.set(id, rel);
    }
    for (const r of refsOf(svg)) assert.ok(ids.includes(r), `${rel} : référence ${r}`);
  }
  assert.ok(seen.has("f-emblem") && seen.has("c-emblem") && !seen.has("emblem"), "groupe emblème préfixé par fichier");
  assert.ok(seen.has("c-monogram") && seen.has("f-wordmark"));
});

test("favicon.svg : géométrie favicon figée (sans CSS) — ballon agrandi lisible à 16 px, onde citron qui ne touche pas le ballon", () => {
  const fav = svgFiles()["favicon.svg"];
  assert.doesNotMatch(fav, /<style|display="none"|@media/, "aucune règle CSS ni élément masqué");
  assert.doesNotMatch(fav, /class="k-(helix|ball|sa|sb|rung|x)"/, "hélice et ballon détaillé absents");
  const { FAV_BALL: [fx, fy], FAV_R, FAV_RING } = EMBLEM;
  assert.equal(FAV_R, 27);
  assert.match(fav, new RegExp(`<circle cx="${fx}" cy="${fy}" r="${FAV_R + FAV_RING}" fill="${PALETTE.ink}"/><circle cx="${fx}" cy="${fy}" r="${FAV_R}"`), "ballon r 27 cerné d'encre");
  assert.ok(fx + FAV_R + FAV_RING <= 128 && fy - FAV_R - FAV_RING >= 0, "ballon dans le cadre 128");
  assert.match(fav, /class="k-rim"[^>]*stroke-width="14"/, "bord épais");
  assert.match(fav, /class="k-fav"[^>]*stroke="#b8ff00"/, "onde citron");
  const end = GEN.axis(GEN.favEnd).p;
  assert.ok(Math.hypot(end[0] - fx, end[1] - fy) >= FAV_R + FAV_RING + 6 + 3, "l'onde (trait rond de 12) s'arrête avant le ballon");
  // pentagone central grossi 1,3× (rayon du pentagone = 0,34 r × 1,3) + pièces du pourtour. Le jury demandait ≈ 1,6×
  // sur un ballon de r 24 : sur le ballon de r 27, le pentagone atteint 92 % de cette cible (écart consigné)
  const pent = fav.match(/<g fill="#0a0c18"><path d="M([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+)/);
  assert.ok(pent, "pentagone central présent");
  const r0 = Math.hypot(+pent[1] - fx, +pent[2] - fy);
  assert.ok(Math.abs(r0 - 0.34 * (FAV_R - 0.6) * 1.3) < 0.2, `rayon du pentagone ${r0}`);
  assert.ok(r0 >= 0.9 * 0.34 * (24 - 0.6) * 1.6, `pentagone ${r0.toFixed(1)} : au moins 90 % de la cible du jury`);
});

test("mark-32.svg : version figée 32 px pour les rendus qui ignorent les media queries (niveau icône, sans CSS)", () => {
  const m = svgFiles()["brand/mark-32.svg"];
  assert.match(m, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 128 128" width="32" height="32"/);
  assert.doesNotMatch(m, /<style|@media|display="none"/, "aucune règle CSS ni élément masqué");
  assert.equal(detailFor("mark", 32), "icon");
  assert.match(m, /class="k-rim"[^>]*stroke-width="11"/, "bord épaissi du niveau icône");
  assert.match(m, /class="k-sa"[^>]*stroke="url\(#m32-sa\)" stroke-width="3"/, "brins épaissis");
  assert.doesNotMatch(m, /class="k-(lat|fine|rung|seam|x|halo|fav|fball)"/, "détails des grands formats et du favicon absents");
  assert.match(m, /class="k-ball"/);
});

test("marque : règles de taille (72/56/40/20 px), rendu sans CSS lisible (détail complet, favicon masqué)", () => {
  const mark = svgFiles()["brand/mark.svg"];
  assert.deepEqual(LEVELS.map(l => l.px), [72, 56, 40, 20]);
  assert.match(mark, /@media \(max-width:72px\)\{\.k-lat,\.k-fine\{display:none\}\}/);
  assert.match(mark, /@media \(max-width:56px\)\{\.k-rung\{display:none\}\}/);
  assert.match(mark, /@media \(max-width:40px\)\{\.k-seam,\.k-x,\.k-halo\{display:none\}\.k-rim\{stroke-width:11px\}\.k-sa\{stroke:url\(#m-sa\);stroke-width:3px;stroke-linejoin:round\}/);
  assert.match(mark, /@media \(max-width:20px\)\{\.k-helix,\.k-ball\{display:none\}\.k-fav,\.k-fball\{display:inline\}\.k-rim\{stroke-width:14px\}\}/);
  // sans CSS : les éléments favicon portent display="none", le détail complet reste visible
  assert.match(mark, /class="k-fav" display="none"|class="k-fav"[^>]*display="none"/);
  assert.match(mark, /class="k-fball"[^>]*display="none"/);
  assert.doesNotMatch(mark.replace(/class="k-f(av|ball)"[^>]*display="none"/g, ""), /display="none"/);
  // logo complet : seuils en largeur affichée (rapport largeur / hauteur)
  assert.match(svgFiles()["brand/full.svg"], new RegExp(`max-width:${Math.round((40 * LAYOUT.full.W) / 128)}px`));
  for (const [px, d] of [[16, "fav"], [20, "fav"], [24, "icon"], [32, "icon"], [40, "icon"], [48, "mid"], [64, "lite"], [128, "full"], [undefined, "full"]]) assert.equal(detailFor("mark", px), d, `${px} px`);
});

test("emblème : lueur sans filtre, barreaux 2,4 opaques près du ballon, brins égaux aux croisements qui alternent", () => {
  const { defs, body } = emblemScene();
  const [halo] = nodesWith(body, "k-halo"), [rim] = nodesWith(body, "k-rim");
  assert.ok(body.indexOf(halo) < body.indexOf(rim), "le halo est sous le bord");
  assert.equal(halo.stroke, PALETTE.cyan); assert.equal(halo.sw, 14); assert.ok(halo.sop >= 0.15 && halo.sop <= 0.18);
  assert.deepEqual(halo.cmds, rim.cmds, "même tracé que le bord");
  const [rung] = nodesWith(body, "k-rung");
  assert.equal(rung.sw, 2.4);
  assert.equal(defs.grads[rung.stroke.g].stops.at(-1)[2] ?? 1, 1, "barreaux à opacité 1 côté ballon");
  // croisements : au moins deux, nets (halo plus large que le brin), alternés devant / derrière
  assert.ok(GEN.crossings.length >= 2);
  for (let i = 1; i < GEN.crossings.length; i++) assert.notEqual(GEN.crossings[i].k, GEN.crossings[i - 1].k, "alternance");
  for (const x of GEN.crossings) {
    const front = GEN.W(x.t, x.k), back = GEN.W(x.t, 1 - x.k);
    assert.ok(front / back <= 1.25, `brin avant ${front.toFixed(2)} / arrière ${back.toFixed(2)}`);
    assert.ok(x.width > front + 3, "jour autour du brin avant");
  }
  // reflet de verre (jury) : trait de 1,2, blanc à 50 % au plus, bouts estompés, en haut à gauche de la cellule,
  // grands formats seulement (classe k-fine, retirée à 72 px et moins)
  const { HEX_C, HEX_R, BALL, TAIL } = EMBLEM;
  const hl = nodesWith(body, "k-fine").find(n => n.stroke?.g === "hl");
  assert.ok(hl, "reflet présent");
  assert.equal(hl.sw, 1.2);
  const ops = defs.grads.hl.stops.map(st => st[2] ?? 1);
  assert.equal(Math.max(...ops), 0.5); assert.equal(ops[0], 0); assert.equal(ops.at(-1), 0);
  for (const [, ...a] of hl.cmds) for (let i = 0; i < a.length; i += 2) assert.ok(a[i] < HEX_C[0] - 10 && a[i + 1] < HEX_C[1], `point du reflet (${a[i]}, ${a[i + 1]})`);
  assert.equal(nodesWith(applyDetail(body, "lite"), "k-fine").length, 0, "reflet retiré à 72 px et moins");
  // brins de l'hélice : une dizaine de courbes de Bézier par bord (jury : ~10 au lieu de ~100 points)
  for (const k of ["sa", "sb"]) {
    const edges = HELIX[k].filter(c => c[0] === "C").length;
    assert.ok(edges >= 8 && edges <= 2 * 14, `${k} : ${edges} courbes pour deux bords`);
  }
  // le ballon sort par le sommet haut-droit, la traînée part du sommet opposé
  assert.ok(Math.abs(Math.hypot(TAIL[0] - HEX_C[0], TAIL[1] - HEX_C[1]) - HEX_R) < 1e-9);
  assert.ok(BALL[0] > HEX_C[0] + 40 && BALL[1] < HEX_C[1] - 20);
});

test("hélice précalculée : brandHelix.data.js à jour avec le générateur, des nombres seulement, dessin inchangé", () => {
  // le jeu lit ces nombres au lieu de refaire au démarrage les ajustements de courbes (plusieurs dizaines de ms)
  assert.equal(read("src/ui/brandHelix.data.js"), helixSource(), "hélice à régénérer : npm run brand -- --svg-only");
  assert.deepEqual(JSON.parse(JSON.stringify(HELIX)), helixData(GEN), "données importées = données recalculées");
  const nums = [];
  const walk = v => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === "object") Object.values(v).forEach(walk); else nums.push(v); };
  walk(HELIX);
  assert.ok(nums.every(v => typeof v === "string" ? /^[MLCZ]$/.test(v) : Number.isFinite(v)), "commandes de tracé et nombres finis");
  assert.ok(Object.isFrozen(HELIX));
  // précision gardée (1/10 000) : à 1 décimale près (écriture des SVG), le tracé arrondi est celui du calcul complet
  const flat = cmds => cmds.flatMap(([, ...a]) => a);
  for (const k of ["sa", "sb", "fav", "spark"]) {
    const a = flat(HELIX[k]), b = flat(GEN[k]);
    assert.equal(a.length, b.length, k);
    assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= 5e-5), k);
  }
  // l'étincelle du canvas suit les points de l'axe ; le chemin SVG de l'étincelle passe par eux
  assert.equal(HELIX.sparkPts.length, 41);
  assert.deepEqual(HELIX.spark[0].slice(1), HELIX.sparkPts[0]);
  assert.deepEqual(HELIX.spark.at(-1).slice(-2), HELIX.sparkPts.at(-1));
});

test("lettrage : crénage optique plus régulier que le concept (N–T resserré), aucun contact, italique 12°", () => {
  const C3 = { CI: -2, CC: -1, CE: -1, TI: -1, FI: -1 };
  const span = (contours, y) => { // étendue horizontale de l'encre à la hauteur y
    let lo = Infinity, hi = -Infinity;
    for (const c of contours) for (let i = 0; i < c.length; i++) {
      const [x1, y1] = c[i], [x2, y2] = c[(i + 1) % c.length];
      if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) { const x = x1 + ((y - y1) / (y2 - y1)) * (x2 - x1); lo = Math.min(lo, x); hi = Math.max(hi, x); }
    }
    return [lo, hi];
  };
  const pairs = (word, kern) => {
    const { glyphs } = layoutText(word, { kern, slant: 0 });
    return glyphs.slice(1).map((g, i) => {
      const gaps = [];
      for (let y = 0.25; y < 40; y += 0.5) { const gap = span(g.contours, y)[0] - span(glyphs[i].contours, y)[1]; if (Number.isFinite(gap)) gaps.push(gap); }
      const min = Math.min(...gaps);
      return { pair: glyphs[i].ch + g.ch, min, white: gaps.reduce((s, v) => s + Math.min(v, min + 6), 0) / gaps.length };
    });
  };
  const cv = xs => { const m = xs.reduce((a, b) => a + b, 0) / xs.length; return Math.sqrt(xs.reduce((s, v) => s + (v - m) ** 2, 0) / xs.length) / m; };
  const now = [...pairs("SCIENTIFIC", KERN), ...pairs("SOCCER", KERN)], before = [...pairs("SCIENTIFIC", C3), ...pairs("SOCCER", C3)];
  assert.ok(cv(now.map(p => p.white)) < 0.1 && cv(now.map(p => p.white)) < cv(before.map(p => p.white)) / 2, "blancs optiques réguliers");
  assert.ok(now.every(p => p.min >= 2.45), "aucune lettre ne touche sa voisine");
  const nt = w => w.find(p => p.pair === "NT").white;
  assert.ok(nt(now) < nt(before) * 0.8, "N–T resserré");
  assert.ok(KERN.IE > 0 && KERN.IF > 0, "deux fûts droits : un peu plus d'air");
  // italique 12° : le fût du I est penché de tan(12°)
  const I = layoutText("I").glyphs[0].contours[0], top = I.filter(p => p[1] === 0), bottom = I.filter(p => p[1] === 40);
  assert.ok(Math.abs(Math.min(...top.map(p => p[0])) - Math.min(...bottom.map(p => p[0])) - 40 * Math.tan((12 * Math.PI) / 180)) < 1e-9);
  // filet après la plaquette PRO terminé par un atome citron r 3, aligné sur le bord penché de SCIENTIFIC
  const { rule, dot } = LAYOUT.full;
  assert.equal(dot.r, 3); assert.equal(rule.x1, dot.cx);
  assert.match(svgFiles()["brand/full.svg"], new RegExp(`<circle cx="${dot.cx.toFixed(1).replace(/\.0$/, "")}" cy="${dot.cy}" r="3" fill="#b8ff00"/>`));
});

// Contraste WCAG 2 entre deux couleurs #rrggbb.
function contrast(a, b) {
  const lum = hex => {
    const [r, g, bl] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
const mixHex = (c0, c1, k) => "#" + [1, 3, 5].map(i => Math.round(parseInt(c0.slice(i, i + 2), 16) * (1 - k) + parseInt(c1.slice(i, i + 2), 16) * k).toString(16).padStart(2, "0")).join("");

// Couleurs d'une peinture de scène : couleur unie, ou dégradé échantillonné (interpolation sRGB, extrémités comprises).
const paintColors = (paint, grads) => {
  if (typeof paint === "string") return [paint];
  const [[, c0], [, c1]] = grads[paint.g].stops;
  return Array.from({ length: 11 }, (_, k) => mixHex(c0, c1, k / 10));
};

test("fond clair : chaque lettre à 3:1 au moins sur #eef1f7 et sur blanc (néons foncés pour SOCCER et PSS, P compris), fond sombre inchangé", () => {
  assert.ok(contrast(PALETTE.cyan, PALETTE.paper) < 1.5, "le cyan néon serait illisible sur fond clair (≈ 1,3:1)");
  assert.ok(contrast(PALETTE.lime, PALETTE.paper) < 1.5, "le citron néon aussi (≈ 1,1:1)");
  for (const kind of ["full", "compact"]) {
    const light = wordScene(kind, "light"), dark = wordScene(kind, "dark");
    // tous les tracés remplis du lettrage clair, sauf la plaquette PRO (fond des lettres PRO, cernée d'encre) et l'atome
    const kids = light.body[0].kids, plate = kids.find(n => n.t === "path" && n.fill === PALETTE.lime && n.stroke === PALETTE.ink);
    const letters = kids.filter(n => n.t === "path" && n.fill && n !== plate);
    assert.equal(letters.length, 3, `${kind} : PRO, SCIENTIFIC, SOCCER / P, S, S`);
    for (const n of letters) {
      const bgs = plate && kids.indexOf(n) === kids.indexOf(plate) + 1 ? [PALETTE.lime] : [PALETTE.paper, "#ffffff"]; // lettres PRO : sur la plaquette
      for (const c of paintColors(n.fill, light.grads)) for (const bg of bgs)
        assert.ok(contrast(c, bg) >= 3, `${kind} clair : ${c} sur ${bg} = ${contrast(c, bg).toFixed(2)}:1`);
    }
    const g = kind === "full" ? "soc" : "pss";
    assert.deepEqual(dark.grads[g].stops.map(st => st[1]), [PALETTE.cyan, PALETTE.magenta], `${kind} sombre : néons d'origine`);
  }
  assert.equal(wordScene("compact", "light").body[0].kids[0].fill, PALETTE.limeInk, "P de PSS en citron foncé sur fond clair");
  assert.equal(wordScene("compact", "dark").body[0].kids[0].fill, PALETTE.lime, "P de PSS citron néon sur fond sombre");
  const f = svgFiles();
  assert.match(f["brand/full-light.svg"], new RegExp(`<linearGradient id="fl-soc"[^>]*><stop offset="0" stop-color="${PALETTE.cyanInk}"/><stop offset="1" stop-color="${PALETTE.magentaInk}"/>`));
  assert.match(f["brand/compact-light.svg"], new RegExp(`<linearGradient id="cl-pss"[^>]*><stop offset="0" stop-color="${PALETTE.cyanInk}"/>`));
});

test("ajustement de Bézier : peu de courbes, écart maximal tenu, extrémités et tangentes exactes", () => {
  const pts = Array.from({ length: 401 }, (_, i) => { const x = i / 4; return [x, 13 * Math.sin((2 * Math.PI * x) / 50)]; });
  const cmds = fitCurve(pts, 0.08);
  assert.deepEqual(cmds[0], ["M", ...pts[0]]);
  assert.deepEqual(cmds.at(-1).slice(5), pts.at(-1), "dernier point exact");
  const segs = cmds.slice(1);
  assert.ok(segs.every(c => c[0] === "C") && segs.length <= 10, `${segs.length} courbes pour deux périodes`);
  // écart : chaque point échantillonné est à moins de 0,08 de la courbe (distance à une subdivision fine)
  const curve = [];
  let p0 = cmds[0].slice(1);
  for (const [, ax, ay, bx, by, x, y] of segs) {
    for (let k = 0; k <= 1000; k++) { const t = k / 1000, s = 1 - t; curve.push([s * s * s * p0[0] + 3 * s * s * t * ax + 3 * s * t * t * bx + t * t * t * x, s * s * s * p0[1] + 3 * s * s * t * ay + 3 * s * t * t * by + t * t * t * y]); }
    p0 = [x, y];
  }
  const worst = Math.max(...pts.map(([x, y]) => Math.min(...curve.map(([u, v]) => Math.hypot(u - x, v - y)))));
  assert.ok(worst <= 0.085, `écart maximal ${worst.toFixed(3)}`);
  // tangente de départ conservée (direction du premier pas)
  const [, c1x, c1y] = segs[0], d0 = [pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]];
  assert.ok(Math.abs(Math.atan2(c1y - pts[0][1], c1x - pts[0][0]) - Math.atan2(d0[1], d0[0])) < 1e-9);
  assert.equal(fitCurve([[0, 0], [3, 4]]).length, 2, "deux points : une seule courbe");
});

test("variantes fond clair et monochromes : encre #0a0c18, SOCCER en dégradé de néons foncés, une seule couleur sans dégradé", () => {
  const f = svgFiles();
  const wm = s => s.slice(s.indexOf('class="pss-wordmark"'));
  assert.match(wm(f["brand/full-light.svg"]), /fill="#0a0c18"\/>\s*<path d="[^"]+" fill="url\(#fl-soc\)"\/>/, "SCIENTIFIC en encre puis SOCCER en dégradé");
  assert.match(wm(f["brand/full.svg"]), /fill="url\(#f-sci\)"\/>\s*<path d="[^"]+" fill="url\(#f-soc\)"\/>/);
  assert.match(wm(f["brand/full-light.svg"]), /fill="#b8ff00" stroke="#0a0c18"/, "plaquette PRO citron, cernée sur fond clair");
  const pssDark = [...wm(f["brand/compact.svg"]).matchAll(/fill="([^"]+)"/g)].map(m => m[1]), pssLight = [...wm(f["brand/compact-light.svg"]).matchAll(/fill="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(pssDark, ["#b8ff00", PALETTE.white, "url(#c-pss)"]);
  assert.deepEqual(pssLight, [PALETTE.limeInk, PALETTE.ink, "url(#cl-pss)"]);
  for (const [rel, c] of [["brand/mark-mono-white.svg", "#ffffff"], ["brand/mark-mono-dark.svg", PALETTE.ink]]) {
    const s = f[rel].replace(/<mask[\s\S]*?<\/mask>/g, "").replace(/<clipPath[\s\S]*?<\/clipPath>/g, "");
    assert.doesNotMatch(f[rel], /Gradient|<pattern/, `${rel} : sans dégradé`);
    const colors = new Set([...s.matchAll(/(?:fill|stroke)="(#[0-9a-f]{3,6})"/gi)].map(m => m[1].toLowerCase()));
    assert.deepEqual([...colors], [c], `${rel} : une seule couleur`);
  }
});

test("icônes : tuile arrondie, Apple pleine page, « maskable » dans le cercle de sécurité de 80 %, PNG aux bonnes tailles", () => {
  const S = TILE.size, k = TILE.kMask, [cx, cy] = TILE.center;
  const far = Math.max(...EMBLEM_HULL.map(([x, y]) => Math.hypot((x - cx) * k, (y - cy) * k)));
  assert.ok(far <= 0.4 * S, `contenu à ${far.toFixed(1)} px du centre (max ${0.4 * S})`);
  assert.ok(TILE.kTile * 126 <= 0.82 * S, "tuile : marge autour de l'emblème");
  assert.match(toSvg(tileTree({ standalone: true })), /<rect x="0" y="0" width="512" height="512" rx="112"/);
  assert.match(toSvg(tileTree({ standalone: true, maskable: true })), /<rect x="0" y="0" width="512" height="512" fill="url\(#t-bg\)"\/>/, "maskable : pleine page");
  const png = rel => readFileSync(path.join(ROOT, "public", rel));
  for (const [rel, s] of [["icons/favicon-16.png", 16], ["icons/favicon-32.png", 32], ["icons/favicon-48.png", 48], ["icons/icon-192.png", 192], ["icons/icon-512.png", 512], ["icons/icon-maskable-512.png", 512], ["apple-touch-icon.png", 180]])
    assert.deepEqual(pngSize(png(rel)), [s, s], rel);
  const ico = png("favicon.ico");
  assert.equal(ico.readUInt16LE(2), 1); assert.equal(ico.readUInt16LE(4), 3);
  const sizes = [0, 1, 2].map(i => ico.readUInt8(6 + 16 * i));
  assert.deepEqual(sizes, [16, 32, 48]);
  for (let i = 0; i < 3; i++) { const off = ico.readUInt32LE(6 + 16 * i + 12); assert.deepEqual(pngSize(ico.subarray(off)), [sizes[i], sizes[i]]); }
});

test("logo en ligne (React) : accessible, identifiants uniques, sans feuille de style, détail selon la taille, animation optionnelle", () => {
  const errors = [], orig = console.error;
  console.error = (...a) => errors.push(a.join(" "));
  try {
    const hero = render({ variant: "full", title: BRAND.name, animated: true, idBase: ":r1:" });
    assert.match(hero, /^<svg viewBox="0 0 \d+ 128" role="img" aria-label="Pro Scientific Soccer" focusable="false" class="pss-logo pss-logo--full pss-anim">/);
    assert.match(hero, /<title>Pro Scientific Soccer<\/title>/);
    assert.match(hero, /class="k-spin"/, "ballon qui tourne");
    assert.match(hero, /<animateMotion /, "étincelle le long du tir");
    // entrée en scène, pas de boucle : une animation SVG sans fin coûtait 40-55 % du fil principal à l'accueil
    const anims = [...hero.matchAll(/<(animate|animateMotion) ([^>]*?)\/?>/g)].map(m => m[2]);
    assert.equal(anims.length, 2);
    for (const a of anims) {
      assert.doesNotMatch(a, /indefinite/, "aucune répétition sans fin");
      assert.equal(+a.match(/repeatCount="(\d+)"/)[1] * parseFloat(a.match(/dur="([\d.]+)s"/)[1]), INTRO_CYCLES * SPARK_DUR, "durée totale de l'entrée");
    }
    assert.ok(INTRO_CYCLES * SPARK_DUR <= 8, "logo fixe au bout de 8 s au plus");
    assert.doesNotMatch(hero, /<style|display="none"/, "aucune règle CSS globale ni élément masqué depuis un SVG en ligne");
    for (const ref of refsOf(hero)) assert.ok(idsOf(hero).includes(ref), ref);
    const head = render({ variant: "full", size: 44, decorative: true, animated: true, idBase: ":r2:" });
    assert.match(head, /aria-hidden="true"/);
    assert.doesNotMatch(head, /<title>|<animate|k-spin/, "décoratif, petit : ni titre ni animation");
    assert.match(head, new RegExp(`height="44" width="${Math.round((44 * LAYOUT.fullSmall.W) / 128)}"`));
    assert.equal(detailFor("full", 44), "mid");
    assert.ok(!/class="k-rung"/.test(head) && /class="k-x"/.test(head), "en-tête 44 px : niveau moyen (sans barreaux, croisements gardés)");
    // en-tête : version petites tailles du logo complet, « PRO » lisible (≥ 6 px de capitale, plaquette ≥ 8 px)
    const S = LAYOUT.fullSmall, F = LAYOUT.full, px = 44 / 128;
    assert.equal(SMALL_LOCKUP_PX, 48);
    assert.ok(S.proCap * px >= 6 && S.tagH * px >= 8.5, `PRO ${(S.proCap * px).toFixed(1)} px, plaquette ${(S.tagH * px).toFixed(1)} px`);
    assert.ok(F.proCap * px < 4.5, "le logo normal à cette taille rendrait PRO illisible (< 4,5 px)");
    assert.ok(Math.abs(S.W - F.W) <= 2, `même largeur (${S.W} / ${F.W})`);
    assert.ok(S.plate[3][1] >= 0 && S.sciTop - S.plate[0][1] >= 5 && S.socX[0] === F.socX[0], "plaquette dans le cadre, interligne gardé");
    const plateOf = svg => svg.match(/<path d="([^"]+)" fill="#b8ff00" fill-rule="evenodd"/)?.[1];
    assert.ok(plateOf(head) && plateOf(head) !== plateOf(hero), "plaquette PRO agrandie dans l'en-tête, normale dans le grand logo");
    assert.equal(plateOf(render({ variant: "full", size: 49, idBase: ":r9:" })), plateOf(hero), "au-dessus de 48 px : logo normal");
    const fav = render({ variant: "mark", size: 16, idBase: ":r3:" });
    assert.match(fav, /class="k-fball"/); assert.doesNotMatch(fav, /class="k-helix"/);
    const a = idsOf(hero), b = idsOf(head), c = idsOf(fav);
    assert.equal(new Set([...a, ...b, ...c]).size, a.length + b.length + c.length, "aucun identifiant partagé entre logos");
    assert.ok(a.every(id => /^[A-Za-z0-9-]+$/.test(id)), "identifiants sûrs pour url(#…)");
    assert.match(render({ variant: "compact", title: "PSS" }), /aria-label="PSS"/);
    assert.match(render({ variant: "full", theme: "light" }), /fill="#0a0c18"/, "version fond clair");
    assert.doesNotMatch(render({ variant: "full", animated: false }), /<animate|k-spin/);
  } finally { console.error = orig; }
  assert.deepEqual(errors, [], "aucun avertissement React (attributs SVG valides)");
  // mouvement réduit, « Effets réduits », filtre CSS absent, rotation CSS terminée : vérifiés sur la page réelle
  // (tests/brand-ui.test.js pour le rendu, scripts/smoke-brand.mjs dans Chrome)
});

test("écran d'attente : animation bornée (au-delà du lien de secours de 15 s, puis fixe)", () => {
  const anims = [...splashMarkup().matchAll(/<(animate|animateMotion) ([^>]*?)\/?>/g)].map(m => m[2]);
  assert.equal(anims.length, 2);
  for (const a of anims) {
    assert.doesNotMatch(a, /indefinite/);
    assert.equal(a.match(/repeatCount="(\d+)"/)[1], String(SPLASH_CYCLES));
  }
  assert.ok(SPLASH_CYCLES * SPARK_DUR >= 15 && SPLASH_CYCLES * SPARK_DUR <= 20, `${SPLASH_CYCLES * SPARK_DUR} s`);
});

// Contexte 2D factice : suit la matrice courante et relève les points tracés hors découpe (ce qui est dessiné sous une
// découpe active ne peut pas en sortir ; le contour de la découpe, lui, est relevé avant clip()).
function stubCtx() {
  let m = [1, 0, 0, 1, 0, 0], clipped = false; const stack = [], pts = [], ops = [], fills = [];
  const at = (x, y) => { const p = [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; return p; };
  const add = (...ps) => { if (!clipped) pts.push(...ps); };
  const grad = () => ({ stops: [], addColorStop(o, c) { assert.ok(o >= 0 && o <= 1 && typeof c === "string"); this.stops.push(c); } });
  const ctx = {
    globalAlpha: 1, lineWidth: 1, lineCap: "butt", lineJoin: "miter", strokeStyle: "#000", fillStyle: "#000",
    save() { stack.push([m.slice(), clipped]); }, restore() { assert.ok(stack.length, "restore sans save"); [m, clipped] = stack.pop(); },
    translate(x, y) { m = [m[0], m[1], m[2], m[3], m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; },
    scale(sx, sy) { m = [m[0] * sx, m[1] * sx, m[2] * sy, m[3] * sy, m[4], m[5]]; },
    rotate(a) { const c = Math.cos(a), s = Math.sin(a); m = [m[0] * c + m[2] * s, m[1] * c + m[3] * s, -m[0] * s + m[2] * c, -m[1] * s + m[3] * c, m[4], m[5]]; ops.push("rotate"); },
    beginPath() {}, closePath() {}, rect() {}, clip() { ops.push("clip"); clipped = true; },
    moveTo(x, y) { add(at(x, y)); }, lineTo(x, y) { add(at(x, y)); },
    bezierCurveTo(a, b, c, d, x, y) { add(at(x, y)); },
    arc(x, y, r) { add(at(x - r, y), at(x + r, y), at(x, y - r), at(x, y + r)); },
    fill() { ops.push("fill"); fills.push(ctx.fillStyle); }, stroke() { ops.push("stroke"); },
    createRadialGradient: grad, createLinearGradient: grad,
  };
  return { ctx, pts, ops, fills, depth: () => stack.length };
}

test("canvas : drawBrandMark dessine dans son carré pour chaque thème, taille et instant d'animation", () => {
  for (const theme of ["dark", "light", "mono"]) for (const size of [16, 48, 256]) for (const time of [undefined, 0, 1.3, 7.9]) {
    const s = stubCtx();
    drawBrandMark(s.ctx, 500, 300, size, { theme, time, color: "#ffffff" });
    assert.equal(s.depth(), 0, "save/restore équilibrés");
    assert.ok(s.ops.includes("fill") && s.ops.includes("stroke"));
    const tol = size * 0.01;
    for (const [x, y] of s.pts) assert.ok(x >= 500 - size / 2 - tol && x <= 500 + size / 2 + tol && y >= 300 - size / 2 - tol && y <= 300 + size / 2 + tol, `${theme} ${size} t=${time} : point hors du carré (${x.toFixed(1)}, ${y.toFixed(1)})`);
    if (size === 256 && time !== undefined && theme !== "mono") assert.ok(s.ops.includes("rotate"), "ballon qui tourne");
  }
  assert.equal(SPIN_PERIOD, 16); assert.equal(SPARK_PERIOD, 3.6);
  const none = stubCtx(); drawBrandMark(none.ctx, 0, 0, 0); assert.equal(none.ops.length, 0, "taille nulle : rien");
  assert.doesNotThrow(() => drawBrandMark(null, 0, 0, 10));
});

test("canvas : nom (ligne, bloc, monogramme) et logos complet / compact aux bonnes proportions", () => {
  const s = stubCtx();
  const line = drawWordmark(s.ctx, 10, 20, 50, { layout: "line" });
  const lay = layoutText("PRO SCIENTIFIC SOCCER");
  assert.ok(Math.abs(line.width / line.height - (lay.width + 40 * Math.tan((12 * Math.PI) / 180)) / 40) < 1e-9);
  for (const [x, y] of s.pts) assert.ok(x >= 10 - 0.01 && x <= 10 + line.width + 0.01 && y >= 20 - 0.01 && y <= 70.01, "nom dans sa boîte");
  const c = stubCtx(); const mono = drawWordmark(c.ctx, 400, 0, 30, { layout: "monogram", align: "center" });
  for (const [x] of c.pts) assert.ok(x >= 400 - mono.width / 2 - 0.5 && x <= 400 + mono.width / 2 + 0.5);
  const st = stubCtx(); const stack = drawWordmark(st.ctx, 0, 0, 80, { layout: "stack", theme: "light" });
  for (const [x, y] of st.pts) assert.ok(x >= -0.5 && x <= stack.width + 0.5 && y >= -0.5 && y <= 80.5, `bloc : (${x.toFixed(1)}, ${y.toFixed(1)})`);
  for (const variant of ["full", "compact"]) {
    const l = stubCtx(); const r = drawBrandLockup(l.ctx, 0, 0, 96, { variant, time: 1 });
    assert.ok(Math.abs(r.width - (LAYOUT[variant].W * 96) / 128) < 1e-9);
    assert.equal(l.depth(), 0);
    for (const [x, y] of l.pts) assert.ok(x >= -1 && x <= r.width + 1 && y >= -1 && y <= 97, `${variant} : (${x.toFixed(1)}, ${y.toFixed(1)})`);
  }
  // fond clair : le nom sur une ligne prend les néons foncés du SVG clair (PRO citron foncé, SOCCER cyan → magenta foncés)
  for (const [theme, ok] of [["light", c => contrast(c, PALETTE.paper) >= 3 && contrast(c, "#ffffff") >= 3], ["dark", c => contrast(c, PALETTE.night) >= 3]]) {
    const w = stubCtx(); drawWordmark(w.ctx, 0, 0, 40, { layout: "line", theme });
    const colors = w.fills.flatMap(f => (typeof f === "string" ? [f] : f.stops));
    assert.equal(w.fills.length, 19, "une forme par lettre");
    for (const c of colors) assert.ok(ok(c), `ligne ${theme} : ${c}`);
    if (theme === "light") assert.ok(colors.includes(PALETTE.limeInk) && colors.includes(PALETTE.cyanInk) && colors.includes(PALETTE.magentaInk));
  }
  assert.deepEqual(drawBrandLockup(null, 0, 0, 10), { width: 0, height: 0 });
  assert.match(brandMarkPathData(), /^M[\d. L]+ZM[\d. ]+A[\d. ]+A[\d. ]+Z$/);
  assert.equal(brandMarkPath2D(), null, "hors navigateur : pas de Path2D");
});

test("arbres SVG : chaque niveau de détail est cohérent (rien de masqué ne reste, favicon seulement au plus petit)", () => {
  for (const d of ["full", "lite", "mid", "icon", "fav"]) {
    const s = toSvg(markTree({ detail: d, prefix: "x-" }));
    wellFormed(s);
    assert.doesNotMatch(s, /display="none"|<style/, d);
    assert.equal(/class="k-fball"/.test(s), d === "fav", `${d} : ballon favicon`);
    assert.equal(/class="k-lat"/.test(s), d === "full", `${d} : réseau de graphène`);
    for (const r of refsOf(s)) assert.ok(idsOf(s).includes(r), `${d} : ${r}`);
  }
  const body = applyDetail(emblemScene().body, "icon");
  assert.equal(nodesWith(body, "k-rim")[0].sw, 11);
  assert.ok(toSvg(compactTree({ detail: "full" })).includes('aria-label="PSS, Pro Scientific Soccer"'));
  assert.ok(toSvg(fullTree({ detail: "mid", animated: true })).indexOf("animate") < 0, "pas d'animation en petit");
});

test("pseudos réservés : nouvelle et ancienne marque, sans casse ni séparateurs", async () => {
  const auth = createAuth(await openDb(":memory:"));
  for (const p of ["proscientificsoccer", "ProScientific_Soccer", "Pro-ScientificSoccer", "PSS", "p.s.s", "ProSoccer", "LabLeague", "lab_league"])
    await assert.rejects(auth.register(p, "secret12"), e => e.code === "PSEUDO_RESERVED", p);
  for (const p of ["Pssst", "Prosper", "Labo_Alpha"]) assert.ok((await auth.register(p, "secret12")).user, p);
  assert.ok(BRAND_PSEUDOS.every(isBrandPseudo));
});

test("journal du serveur : annonce Pro Scientific Soccer au démarrage", async () => {
  const { createServer } = await import("../server/index.js");
  const dir = mkdtempSync(path.join(tmpdir(), "lableague-"));
  const lines = [];
  const app = await createServer({ port: 0, host: "127.0.0.1", dataFile: path.join(dir, "test.json"), log: m => lines.push(m) });
  try {
    assert.ok(lines.some(l => /^Pro Scientific Soccer en ligne sur http:\/\/127\.0\.0\.1:\d+$/.test(l)), lines.join(" | "));
  } finally { await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("aperçus de partage : origine publique = PUBLIC_URL seulement (jamais l'en-tête Host), réécriture des seules balises de partage", () => {
  assert.equal(publicOrigin({ PUBLIC_URL: "https://pss.example.org/chemin?q=1" }), "https://pss.example.org");
  assert.equal(publicOrigin({ PUBLIC_URL: " http://localhost:8796 " }), "http://localhost:8796");
  assert.equal(publicOrigin({}), null, "sans configuration : aucune origine (chemins relatifs gardés)");
  for (const bad of ["javascript:alert(1)", "ftp://pss.example.org", "pas une adresse", "https://exa_mple.org", 'https://e.com"><script>', ""])
    assert.equal(originFromUrl(bad), null, bad);
  // HTTPS (HSTS des pages de partage) : X-Forwarded-Proto cru seulement d'un proxy de confiance (W-064)
  const rq = (extra = {}, socket = {}) => ({ headers: { ...extra }, socket });
  const trust = parseTrustProxy(undefined);
  assert.equal(viaHttps(rq({ "x-forwarded-proto": "https, http" }, { remoteAddress: "127.0.0.1" }), trust), true, "proxy local de confiance");
  assert.equal(viaHttps(rq({ "x-forwarded-proto": "https" }, { remoteAddress: "203.0.113.9" }), trust), false, "client direct : en-tête ignoré");
  assert.equal(viaHttps(rq({}, { encrypted: true }), trust), true, "connexion TLS directe");
  const page = read("index.html");
  const abs = absolutizeShareMeta(page, "https://pss.example.org");
  assert.match(abs, /<meta property="og:url" content="https:\/\/pss\.example\.org\/" \/>/);
  assert.match(abs, /<meta property="og:image" content="https:\/\/pss\.example\.org\/og-image\.png" \/>/);
  assert.equal(abs.split("https://pss.example.org").length - 1, 2, "deux adresses seulement");
  assert.equal(abs.replace(/https:\/\/pss\.example\.org/g, ""), page, "rien d'autre ne change (icônes, scripts, écran d'attente)");
  assert.equal(absolutizeShareMeta(page, null), page, "origine inconnue : page inchangée");
});

test("aperçus de partage : pages servies avec og:url / og:image absolus (PUBLIC_URL), corps exact, ETag, sans plages ; le reste aux fichiers statiques", async () => {
  const { createServer } = await import("../server/index.js");
  const dir = mkdtempSync(path.join(tmpdir(), "pss-og-")), dist = path.join(dir, "dist");
  mkdirSync(path.join(dist, "manager"), { recursive: true });
  writeFileSync(path.join(dist, "index.html"), read("index.html"));
  writeFileSync(path.join(dist, "notes.txt"), "bonjour");
  writeFileSync(path.join(dist, "LICENSE"), "CC0");
  const saved = process.env.PUBLIC_URL;
  delete process.env.PUBLIC_URL;
  const app = await createServer({ port: 0, host: "127.0.0.1", dataFile: path.join(dir, "test.json"), distDir: dist, log: () => {} });
  const get = (pathname, headers = {}, method = "GET") => new Promise((resolve, reject) => {
    http.request({ host: "127.0.0.1", port: app.port, path: pathname, method, headers }, res => {
      const chunks = []; res.on("data", c => chunks.push(c));
      res.on("end", () => { const buf = Buffer.concat(chunks); resolve({ status: res.statusCode, headers: res.headers, length: buf.length, body: buf.toString("utf8") }); });
    }).on("error", reject).end();
  });
  const og = body => [body.match(/property="og:url" content="([^"]*)"/)?.[1], body.match(/property="og:image" content="([^"]*)"/)?.[1]];
  const ABS = ["https://pss.example.org/", "https://pss.example.org/og-image.png"];
  try {
    // sans PUBLIC_URL : l'hôte de la requête n'entre jamais dans la page (pas d'injection d'hôte)
    const plain = await get("/", { host: "evil.example" });
    assert.equal(plain.status, 200);
    assert.deepEqual(og(plain.body), ["/", "/og-image.png"]);
    assert.equal(plain.body, read("index.html"), "fichier envoyé tel quel");
    process.env.PUBLIC_URL = "https://pss.example.org";
    for (const p of ["/", "/index.html", "/manager/play", "/manager/"]) {
      const r = await get(p, { host: "evil.example", "x-forwarded-proto": "https" });
      assert.equal(r.status, 200, p); assert.match(r.headers["content-type"], /^text\/html/);
      assert.deepEqual(og(r.body), ABS, p + " : origine configurée, Host ignoré");
      assert.equal(+r.headers["content-length"], r.length, p + " : longueur du texte réécrit");
      assert.equal(r.headers["cache-control"], "no-cache");
      assert.equal(r.headers["x-content-type-options"], "nosniff", "en-têtes de sécurité du serveur");
      assert.match(r.headers["content-security-policy"], /default-src 'self'/);
      assert.match(r.headers["strict-transport-security"], /max-age=/, "HSTS derrière un proxy https");
    }
    const first = await get("/");
    assert.match(first.headers.etag, /^"[\w-]+"$/, "ETag fort, calculé sur le texte envoyé");
    const ranged = await get("/", { range: "bytes=0-9" });
    assert.equal(ranged.status, 200, "plage d'octets ignorée : page entière");
    assert.equal(ranged.length, first.length); assert.equal(ranged.headers["accept-ranges"], "none");
    const again = await get("/", { "if-none-match": first.headers.etag });
    assert.equal(again.status, 304); assert.equal(again.length, 0);
    const head = await get("/", {}, "HEAD");
    assert.equal(head.status, 200); assert.equal(head.length, 0); assert.equal(+head.headers["content-length"], first.length);
    // fichiers : laissés au service statique (texte d'origine, aucun index réécrit)
    assert.equal((await get("/notes.txt")).body, "bonjour");
    assert.equal((await get("/LICENSE")).body, "CC0", "fichier sans extension");
    assert.ok(!(await get("/assets/absent-123.js")).body.includes("pss.example.org"), "/assets/ : jamais la page réécrite");
    // index.html remplacé (nouveau déploiement) : relu, nouvel ETag
    writeFileSync(path.join(dist, "index.html"), read("index.html").replace("<title>", "<title>v2 "));
    const v2 = await get("/");
    assert.match(v2.body, /<title>v2 /); assert.deepEqual(og(v2.body), ABS); assert.notEqual(v2.headers.etag, first.headers.etag);
    process.env.PUBLIC_URL = "https://autre.example.org";
    assert.deepEqual(og((await get("/")).body), ["https://autre.example.org/", "https://autre.example.org/og-image.png"], "PUBLIC_URL relu");
  } finally {
    if (saved === undefined) delete process.env.PUBLIC_URL; else process.env.PUBLIC_URL = saved;
    await app.close(); rmSync(dir, { recursive: true, force: true });
  }
});

test("paquet : nom pro-scientific-soccer, version 4.0.0, verrou cohérent, attente du smoke en ligne sur la marque", () => {
  const pkg = JSON.parse(read("package.json")), lock = JSON.parse(read("package-lock.json"));
  assert.equal(pkg.name, "pro-scientific-soccer"); assert.equal(pkg.version, "4.0.0");
  assert.match(pkg.description, /^Pro Scientific Soccer \(anciennement Lab League\)/);
  assert.equal(lock.name, pkg.name); assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[""].name, pkg.name); assert.equal(lock.packages[""].version, pkg.version);
  assert.match(read("scripts/smoke-online.mjs"), /P\.has\("Pro Scientific Soccer"\)/);
});
