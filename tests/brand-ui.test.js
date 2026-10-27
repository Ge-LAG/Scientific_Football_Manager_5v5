// W-061 : la marque dans la vraie interface. L'application (App.jsx → en-tête, accueil, pied de page) et le composant
// Logo.jsx sont chargés par Vite (JSX compilé à la volée, sans construction) et rendus en HTML par react-dom/server,
// avec un navigateur minimal simulé (stockage, ancre d'URL, préférence « réduire les animations »).
// Rien n'est lu dans le texte des sources : on vérifie ce que le joueur reçoit.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { BRAND, footerParams } from "../shared/brand.js";
import { LAYOUT } from "../src/ui/brandArt.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const cacheDir = mkdtempSync(path.join(tmpdir(), "pss-vite-"));
let vite, App, Logo, translate;

// Navigateur minimal : stockage (clés ll.*), ancre de l'URL, matchMedia (préférence système de mouvement réduit).
const store = new Map();
const storage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear(), key: i => [...store.keys()][i] ?? null, get length() { return store.size; } };
let systemReduced = false;
Object.assign(globalThis, {
  window: globalThis, localStorage: storage, sessionStorage: storage, addEventListener() {}, removeEventListener() {},
  location: { hash: "#/", href: "http://localhost/#/", protocol: "http:", host: "localhost", origin: "http://localhost", pathname: "/" },
  matchMedia: q => ({ matches: systemReduced && /prefers-reduced-motion:\s*reduce/.test(q), media: q, addEventListener() {}, removeEventListener() {} }),
});
const page = ({ lang, settings, reduced = false, hash = "#/" } = {}) => {
  store.clear(); systemReduced = reduced; location.hash = hash;
  if (lang) store.set("ll.lang", lang);
  if (settings) store.set("ll.settings", JSON.stringify(settings));
  return renderToStaticMarkup(createElement(App));
};

before(async () => {
  vite = await createServer({ root: ROOT, configFile: false, cacheDir, logLevel: "error", appType: "custom", server: { middlewareMode: true, hmr: false, watch: null, ws: false }, optimizeDeps: { noDiscovery: true, include: [] } });
  App = (await vite.ssrLoadModule("/src/App.jsx")).default;
  Logo = (await vite.ssrLoadModule("/src/ui/Logo.jsx")).default;
  ({ translate } = await vite.ssrLoadModule("/src/i18n/index.jsx"));
});
after(async () => { await vite?.close(); rmSync(cacheDir, { recursive: true, force: true }); });

const svgs = html => [...html.matchAll(/<svg\b[\s\S]*?<\/svg>/g)].map(m => m[0]);
const idsOf = s => [...s.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
const refsOf = s => [...s.matchAll(/url\(#([^)]+)\)/g)].map(m => m[1]);
const heroSvg = html => html.match(/<h1 class="hero-logo">(<svg[\s\S]*?<\/svg>)<\/h1>/)?.[1];
const footer = html => html.match(/<footer class="footer">([^<]*)/)?.[1]?.replace(/&#x27;/g, "'"); // texte de marque (la version et les liens suivent : W-064) ; apostrophe échappée par React

test("en-tête : logo complet 44 px (« PRO » lisible) et marque seule pour les petits écrans, nom accessible", () => {
  const html = page();
  const brand = html.match(/<a class="brand"[^>]*>([\s\S]*?)<\/a><nav/); // vrai lien vers l'accueil (W-062 A3)
  assert.ok(brand, "bloc de marque de l'en-tête");
  assert.match(brand[0], /^<a class="brand" href="#\/" aria-label="Pro Scientific Soccer" title="Pro Scientific Soccer">/);
  const [full, mark] = svgs(brand[1]);
  assert.match(full, new RegExp(`aria-hidden="true" focusable="false" class="pss-logo pss-logo--full" height="44" width="${Math.round((44 * LAYOUT.fullSmall.W) / 128)}"`));
  assert.match(mark, /class="pss-logo pss-logo--mark" height="38" width="38"/);
  assert.doesNotMatch(brand[1], /<title>|<animate|k-spin/, "décoratif et fixe");
  // version petites tailles : plaquette PRO de 25 unités de haut (≈ 8,6 px), lettres de 18 (≈ 6,2 px)
  const plate = full.match(/<path d="M([\d.]+) ([\d.]+) ([\d.]+) [\d.]+ ([\d.]+) ([\d.]+) [^"]*" fill="#b8ff00" fill-rule="evenodd"/);
  assert.ok(plate, "plaquette PRO");
  assert.ok(((+plate[2] - +plate[5]) * 44) / 128 >= 8.5, `plaquette ${(((+plate[2] - +plate[5]) * 44) / 128).toFixed(1)} px`);
  assert.doesNotMatch(html, /🧬|LAB LEAGUE/, "ancien en-tête retiré");
});

test("accueil : grand logo animé titré « Pro Scientific Soccer », figé avec « Effets réduits » ou le mouvement réduit du système", () => {
  const hero = heroSvg(page());
  assert.ok(hero, "logo dans le titre de l'accueil");
  assert.match(hero, /^<svg viewBox="0 0 404 128" role="img" aria-label="Pro Scientific Soccer" focusable="false" class="pss-logo pss-logo--full pss-anim">/);
  assert.match(hero, /<title>Pro Scientific Soccer<\/title>/);
  assert.match(hero, /class="k-spin"/); assert.match(hero, /<animateMotion /);
  for (const [why, opts] of [["réglage Effets réduits", { settings: { reducedFx: true } }], ["mouvement réduit du système", { reduced: true }]]) {
    const still = heroSvg(page(opts));
    assert.ok(still, why);
    assert.doesNotMatch(still, /pss-anim|k-spin|<animate/, `${why} : logo fixe`);
  }
  // le logo suit toujours la préférence du système, même si le joueur a désactivé « Effets réduits » pour le jeu
  assert.doesNotMatch(heroSvg(page({ settings: { reducedFx: false }, reduced: true })), /pss-anim|<animate/, "mouvement réduit du système toujours respecté");
  assert.match(heroSvg(page({ settings: { reducedFx: false } })), /pss-anim/);
});

test("page entière : aucun identifiant SVG en double, chaque référence url(#…) trouve sa définition dans son logo", () => {
  for (const hash of ["#/", "#/roster", "#/help"]) {
    const html = page({ hash });
    const all = svgs(html).filter(s => s.includes("pss-logo"));
    assert.ok(all.length >= 2, `${hash} : logos de l'en-tête`);
    const ids = all.flatMap(idsOf);
    assert.equal(new Set(ids).size, ids.length, `${hash} : identifiants uniques`);
    for (const s of all) for (const r of refsOf(s)) assert.ok(idsOf(s).includes(r), `${hash} : ${r}`);
  }
});

test("démarrage : l'application charge l'hélice précalculée, jamais son générateur ni les outils de fichiers de la marque", () => {
  // graphe des modules réellement chargés par Vite pour App.jsx (et tout ce qu'elle importe)
  const graph = vite.environments?.ssr?.moduleGraph ?? vite.moduleGraph;
  const loaded = [...graph.idToModuleMap.keys()].map(id => id.replace(/\\/g, "/"));
  const has = rel => loaded.some(id => id.endsWith(rel));
  assert.ok(has("/src/App.jsx") && has("/src/ui/brandArt.js"), "logo chargé par l'application");
  assert.ok(has("/src/ui/brandHelix.data.js"), "traînée en double hélice : données précalculées");
  for (const tool of ["/src/ui/brandHelix.js", "/src/ui/brandFiles.js"]) assert.ok(!has(tool), `${tool} : outil de construction, absent du jeu`);
});

test("pied de page : nom, ancien nom et slogan de shared/brand.js, traduits (FR par défaut, EN)", () => {
  assert.equal(footer(page()), "Pro Scientific Soccer (anciennement Lab League) · Là où la science rencontre le football · Aucune donnée d'identité demandée");
  assert.equal(footer(page({ lang: "en" })), "Pro Scientific Soccer (formerly Lab League) · Where science meets football · No identity data requested");
  for (const lang of ["fr", "en"]) {
    const s = translate(lang, "footer.text", footerParams(lang));
    assert.ok(s.startsWith(BRAND.name) && s.includes(BRAND.legacy) && s.includes(BRAND.tagline[lang]) && !/\{\w+\}/.test(s), lang);
  }
});

test("composant Logo : identifiants propres à chaque instance (useId) et animation coupée par le mouvement réduit du système", () => {
  const two = (reduced) => {
    systemReduced = reduced;
    return renderToStaticMarkup(createElement("div", null,
      createElement(Logo, { variant: "full", animated: true, title: BRAND.name }),
      createElement(Logo, { variant: "full", animated: true, title: BRAND.name })));
  };
  const html = two(false), [a, b] = svgs(html);
  assert.ok(idsOf(a).length > 5 && idsOf(a).every(id => !idsOf(b).includes(id)), "deux logos identiques, aucun identifiant commun");
  for (const s of [a, b]) for (const r of refsOf(s)) assert.ok(idsOf(s).includes(r), r);
  assert.match(a, /pss-anim/); assert.match(a, /<animateMotion /);
  assert.doesNotMatch(two(true), /pss-anim|<animate|k-spin/, "mouvement réduit : aucune animation");
  systemReduced = false;
  assert.doesNotMatch(renderToStaticMarkup(createElement(Logo, { variant: "full", animated: false })), /pss-anim|<animate/, "animated=false");
  assert.match(renderToStaticMarkup(createElement(Logo, { variant: "compact", size: 64, style: { opacity: 0.5 } })), /style="opacity:0.5"/, "style transmis");
});
