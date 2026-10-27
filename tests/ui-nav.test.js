// W-062 A3 : en-tête et navigation. Modèle pur (paliers de largeur, page active, menu « Plus », défilement et
// transitions du routeur), rendu réel de l'en-tête et de la barre d'onglets (JSX compilé par Vite, HTML produit par
// react-dom/server, navigateur minimal simulé) et touche Start de la manette sur la barre visible.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { NAV, NAV_BREAKPOINTS, activeNav, navTier, inBar, overflowNav, hasOverflow, resetScrollOn, transitionKind, sectionOf, navFitSteps, fitNav, routeTitle } from "../src/ui/nav.js";
import { applyPadAction } from "../src/ui/padNav.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const cacheDir = mkdtempSync(path.join(tmpdir(), "pss-vite-nav-"));
let vite, App;
const store = new Map();
const storage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear(), key: i => [...store.keys()][i] ?? null, get length() { return store.size; } };
Object.assign(globalThis, {
  window: globalThis, localStorage: storage, sessionStorage: storage, addEventListener() {}, removeEventListener() {},
  location: { hash: "#/", href: "http://localhost/#/", protocol: "http:", host: "localhost", origin: "http://localhost", pathname: "/" },
  matchMedia: q => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }),
});
const page = (hash, lang) => { store.clear(); if (lang) store.set("ll.lang", lang); location.hash = hash; return renderToStaticMarkup(h(App)); };

before(async () => {
  vite = await createServer({ root: ROOT, configFile: false, cacheDir, logLevel: "error", appType: "custom", server: { middlewareMode: true, hmr: false, watch: null, ws: false }, optimizeDeps: { noDiscovery: true, include: [] } });
  App = (await vite.ssrLoadModule("/src/App.jsx")).default;
});
after(async () => { await vite?.close(); rmSync(cacheDir, { recursive: true, force: true }); });

// ── modèle pur ──
test("paliers de largeur : barre d'onglets ≤ 680 px, « Plus » entre 681 et 1250 px, tout dans la barre au-delà", () => {
  assert.deepEqual([320, 360, 390, 680].map(navTier), ["tab", "tab", "tab", "tab"]);
  assert.deepEqual([681, 768, 999].map(navTier), ["sm", "sm", "sm"]);
  assert.deepEqual([1000, 1024, 1250].map(navTier), ["md", "md", "md"]);
  assert.deepEqual([1251, 1366, 1440, 2560].map(navTier), ["lg", "lg", "lg", "lg"]);
  assert.equal(NAV_BREAKPOINTS.tabbar, 680); assert.equal(NAV_BREAKPOINTS.md, 1250);
  assert.equal(hasOverflow("lg"), false, "≥ 1251 px : pas de menu « Plus »");
  for (const tier of ["md", "sm", "tab"]) assert.ok(hasOverflow(tier), tier);
});

test("chaque page reste atteignable à chaque palier (barre + « Plus »), sans doublon, dans l'ordre de la navigation", () => {
  assert.equal(NAV.length, 9);
  assert.equal(new Set(NAV.map(n => n.id)).size, 9); assert.equal(new Set(NAV.map(n => n.to)).size, 9);
  for (const tier of ["lg", "md", "sm", "xs", "tab"]) {
    const bar = NAV.filter(n => inBar(n, tier)).map(n => n.id), more = overflowNav(tier).map(n => n.id);
    assert.deepEqual([...bar, ...more].sort(), NAV.map(n => n.id).sort(), tier);
    assert.equal(bar.filter(id => more.includes(id)).length, 0, tier + " : pas de doublon");
  }
  assert.deepEqual(overflowNav("md").map(n => n.id), ["powerups", "club", "leaderboard", "help"]);
  assert.deepEqual(overflowNav("sm").map(n => n.id), ["home", "powerups", "club", "look", "leaderboard", "help"]);
  assert.deepEqual(NAV.filter(n => inBar(n, "tab")).map(n => n.id), ["home", "manager", "arena", "roster"], "barre d'onglets : 4 pages + « Plus »");
  assert.deepEqual(overflowNav("tab").map(n => n.id), ["powerups", "club", "look", "leaderboard", "help"]);
  assert.deepEqual(overflowNav("xs").map(n => n.id), NAV.map(n => n.id), "palier xs (mesure) : toutes les pages dans « Plus »");
  // les plus étroites gardent les pages principales
  for (const id of ["manager", "arena", "roster"]) assert.ok(inBar(NAV.find(n => n.id === id), "sm"), id);
});

// ── palier mesuré (revue du lot : texte à 115 / 130 %, pseudo de 20 caractères, anglais) ──
test("palier mesuré : la largeur donne le palier maximal, la mesure ne fait que resserrer (sm, compact, puis xs)", () => {
  const fmt = st => st.map(x => x.tier + (x.icons ? "+icônes" : "") + (x.compact ? "+compact" : ""));
  assert.deepEqual(fmt(navFitSteps(1440)), ["lg+icônes", "lg", "md", "sm", "sm+compact", "xs+compact"]);
  assert.deepEqual(fmt(navFitSteps(1366)), ["lg", "md", "sm", "sm+compact", "xs+compact"]);
  assert.deepEqual(fmt(navFitSteps(1100)), ["md", "sm", "sm+compact", "xs+compact"]);
  assert.deepEqual(fmt(navFitSteps(681)), ["sm", "sm+compact", "xs+compact"]);
  assert.deepEqual(fmt(navFitSteps(680)), ["tab"], "barre d'onglets : pas de mesure");
  // contenu simulé : largeur nécessaire par palier ; place disponible variable
  const need = { lg: 900, md: 640, sm: 420, xs: 150 }, right = { full: 260, compact: 90 };
  const fits = room => st => need[st.tier] + (st.icons ? 120 : 0) + (st.compact ? right.compact : right.full) <= room;
  assert.deepEqual(fitNav(1440, fits(1400)), { tier: "lg", icons: true, compact: false }, "tout tient");
  assert.deepEqual(fitNav(1440, fits(1200)), { tier: "lg", icons: false, compact: false }, "icônes retirées d'abord");
  assert.deepEqual(fitNav(1440, fits(1000)), { tier: "md", icons: false, compact: false }, "texte agrandi : « Plus » à 1440 px");
  assert.deepEqual(fitNav(681, fits(600)), { tier: "sm", icons: false, compact: true }, "pages principales gardées, langue et libellé du compte retirés");
  assert.deepEqual(fitNav(681, fits(300)), { tier: "xs", icons: false, compact: true }, "toutes les pages dans « Plus »");
  assert.deepEqual(fitNav(681, () => false), { tier: "xs", icons: false, compact: true }, "rien ne tient : le plus serré");
  // la largeur reste un plafond : jamais plus large que son palier, même si tout tiendrait
  assert.equal(fitNav(1100, () => true).tier, "md");
});

test("palier mesuré : l'en-tête reçoit data-nav / data-navicons / data-compact du premier essai qui tient", async () => {
  const { applyNavFit } = await import("../src/ui/navFit.js");
  const attrs = new Map();
  const header = { setAttribute: (k, v) => attrs.set(k, String(v)), toggleAttribute: (k, on) => { if (on) attrs.set(k, ""); else attrs.delete(k); }, hasAttribute: k => attrs.has(k) };
  const tried = [];
  // mesure simulée : le contenu ne tient qu'au palier sm compact (texte à 130 %, pseudo long, 681 px)
  const best = applyNavFit(header, 1440, h => { const st = attrs.get("data-nav") + (h.hasAttribute("data-navicons") ? "+i" : "") + (h.hasAttribute("data-compact") ? "+c" : ""); tried.push(st); return st === "sm+c"; });
  assert.deepEqual(tried, ["lg+i", "lg", "md", "sm", "sm+c"]);
  assert.deepEqual(best, { tier: "sm", icons: false, compact: true });
  assert.equal(attrs.get("data-nav"), "sm"); assert.ok(attrs.has("data-compact")); assert.ok(!attrs.has("data-navicons"));
  // plus de place (fenêtre agrandie, texte à 100 %) : retour au palier large, attributs retirés
  applyNavFit(header, 1440, () => true);
  assert.equal(attrs.get("data-nav"), "lg"); assert.ok(attrs.has("data-navicons")); assert.ok(!attrs.has("data-compact"));
  applyNavFit(header, 390, () => false);
  assert.equal(attrs.get("data-nav"), "tab", "téléphone : barre d'onglets, sans mesure");
});

test("titre de la page : document.title et annonce du changement de page (lecteurs d'écran)", () => {
  const cases = { "/": { home: true }, "/manager": { key: "nav.manager" }, "/manager/season": { key: "season.title" }, "/manager/play": { key: "nav.manager" },
    "/arena/play": { key: "nav.arena" }, "/player/curie": { player: "curie" }, "/look/roland/stats": { key: "nav.look" }, "/settings": { key: "nav.settings" },
    "/account": { key: "nav.login" }, "/profile": { key: "nav.login" }, "/u/Ada%20L": { key: "nav.profileOf", params: { pseudo: "Ada L" } }, "/u/%E0%A4%A": { key: "nav.profileOf", params: { pseudo: "%E0%A4%A" } },
    "/legal/privacy": { key: "legal.privacy" }, "/legal/x": { key: "legal.notice" }, "/bench": { key: "bench.title" }, "/join/ABC123": { key: "mr.room" }, "/nimporte": { home: true } };
  for (const [p, want] of Object.entries(cases)) assert.deepEqual(routeTitle(p), want, p);
  assert.deepEqual(routeTitle("/profile", { user: "ada" }), { key: "nav.profileOf", params: { pseudo: "ada" } });
});

test("page active : sous-pages comprises (fiche → Scientifiques, profil d'un joueur → Classement), réglages hors navigation", () => {
  const cases = { "/": "home", "/manager": "manager", "/manager/season": "manager", "/manager/play": "manager", "/arena": "arena", "/arena/play": "arena",
    "/roster": "roster", "/player/curie": "roster", "/powerups": "powerups", "/club": "club", "/look": "look", "/look/roland/stats": "look",
    "/leaderboard": "leaderboard", "/u/ada": "leaderboard", "/help": "help", "/settings": null, "/profile": null, "/account": null, "/managerx": null };
  for (const [p, id] of Object.entries(cases)) assert.equal(activeNav(p), id, p);
});

test("routeur : défilement gardé à l'intérieur d'une même page, transition seulement entre pages hors match, jamais avec les effets réduits", () => {
  assert.equal(sectionOf("/look/roland/stats"), "look"); assert.equal(sectionOf("/"), "");
  assert.equal(resetScrollOn("/look/roland", "/look/roland/stats"), false, "onglets du vestiaire (A7)");
  assert.equal(resetScrollOn("/look/roland", "/look/curie"), false, "autre scientifique du vestiaire");
  assert.equal(resetScrollOn("/player/a", "/player/b"), false, "fiche suivante");
  assert.equal(resetScrollOn("/", "/roster"), true); assert.equal(resetScrollOn("/manager", "/manager/season"), true);
  const on = { supported: true };
  assert.equal(transitionKind("/", "/roster", on), "page");
  assert.equal(transitionKind("/manager", "/manager/season", on), "page");
  assert.equal(transitionKind("/", "/roster", { supported: true, reduced: true }), "none", "effets réduits");
  assert.equal(transitionKind("/", "/roster", { supported: false }), "none", "navigateur sans l'API : repli CSS");
  for (const [a, b] of [["/", "/arena/play"], ["/arena/play", "/arena"], ["/manager", "/manager/play"], ["/", "/join/ABC123"], ["/look/a", "/look/a/stats"], ["/help", "/help"]]) assert.equal(transitionKind(a, b, on), "none", `${a} → ${b}`);
});

// ── rendu réel ──
const idsOf = s => [...s.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
test("en-tête : logo et 9 pages en vrais liens <a href=\"#/…\">, page active marquée, menu « Plus » relié à sa liste, lien d'évitement", () => {
  const out = page("#/player/curie");
  const header = out.match(/<header class="header">([\s\S]*?)<\/header>/)[1];
  assert.match(header, /^<button type="button" class="skip-link">Aller au contenu<\/button><a class="brand" href="#\/"/);
  const nav = header.match(/<nav class="nav" aria-label="Navigation principale">([\s\S]*?)<\/nav>/)[1];
  const links = [...nav.matchAll(/<a href="(#[^"]*)" class="nav-link pri-(\d)( active)?"( aria-current="page")?>/g)];
  assert.deepEqual(links.map(m => m[1]), NAV.map(n => "#" + n.to));
  assert.deepEqual(links.filter(m => m[3]).map(m => m[1]), ["#/roster"], "fiche d'un scientifique : Scientifiques actif");
  assert.ok(links.every(m => !!m[3] === !!m[4]), "aria-current seulement sur la page active");
  assert.deepEqual(links.map(m => +m[2]), NAV.map(n => n.pri), "priorité reprise en classe (media queries)");
  assert.doesNotMatch(header, /role="link"|<div[^>]*onclick/i, "plus de faux liens");
  const btn = nav.match(/<button type="button" class="nav-more-btn[^"]*" aria-expanded="false" aria-controls="([^"]+)">/);
  assert.ok(btn, "bouton « Plus » de divulgation");
  const menu = nav.match(new RegExp(`<div id="${btn[1]}" class="nav-more-menu" hidden="">([\\s\\S]*?)</div>`));
  assert.ok(menu, "liste reliée (aria-controls), fermée");
  assert.deepEqual([...menu[1].matchAll(/<a href="(#[^"]*)" class="nav-menu-link/g)].map(m => m[1]), NAV.map(n => "#" + n.to), "toutes les pages (le palier mesuré choisit lesquelles s'affichent)");
  assert.match(header, /<a class="btn ghost small user-btn" href="#\/account" title="Connexion" aria-label="Connexion">/, "compte : lien");
  assert.match(header, /<a class="btn icon ghost small" href="#\/settings" aria-label="Réglages" title="Réglages"><svg/, "réglages : lien");
  assert.match(out, /<main class="main" id="main" tabindex="-1">/);
  // changement de page annoncé poliment aux lecteurs d'écran (région vide au premier affichage) — revue du lot
  assert.match(out, /<\/main><div class="sr-only" role="status" aria-live="polite" aria-atomic="true" data-route-announcer=""><\/div>/);
  const ids = idsOf(out); assert.equal(new Set(ids).size, ids.length, "identifiants uniques");
});

test("barre d'onglets du téléphone : 4 pages + « Plus » (volet), absente dans une salle de jeu ; anglais", () => {
  const out = page("#/club");
  const tab = out.match(/<nav class="tabbar" aria-label="[^"]+">([\s\S]*?)<\/nav>/)?.[1];
  assert.ok(tab, "barre d'onglets");
  assert.deepEqual([...tab.matchAll(/<a href="(#[^"]*)" class="tab-link/g)].map(m => m[1]), ["#/", "#/manager", "#/arena", "#/roster"]);
  assert.match(tab, /<button type="button" class="tab-link active" aria-haspopup="dialog" aria-expanded="false">/, "Mon club est dans « Plus » : « Plus » actif");
  assert.match(out, /<div class="app has-tabbar">/);
  for (const hash of ["#/manager/play", "#/arena/play", "#/join/ABCD12"]) {
    const o = page(hash);
    assert.doesNotMatch(o, /class="tabbar"/, hash); assert.doesNotMatch(o, /has-tabbar/, hash);
  }
  const en = page("#/", "en");
  assert.match(en, /class="skip-link">Skip to content</); assert.match(en, /<span class="nav-label">More<\/span>/);
  assert.match(en, /<nav class="tabbar" aria-label="Main navigation \(shortcuts\)">/);
});

test("manette : Start donne le focus à la page active de la barre VISIBLE (barre d'onglets sur téléphone)", () => {
  const prevCS = globalThis.getComputedStyle; globalThis.getComputedStyle = () => ({ visibility: "visible" });
  try {
    const doc = { activeElement: null, documentElement: { setAttribute() {}, removeAttribute() {} } };
    const el = (name, shown) => ({ name, getClientRects: () => (shown ? [1] : []), getBoundingClientRect: () => ({ left: 0, top: 0, width: shown ? 80 : 0, height: shown ? 40 : 0 }), scrollIntoView() {}, focus() { doc.activeElement = this; } });
    const headerActive = el("en-tête (masqué)", false), tabActive = el("onglet actif", true), tabFirst = el("premier onglet", true);
    let asked = "";
    doc.querySelectorAll = sel => { asked = sel; return [headerActive, tabActive, tabFirst]; };
    assert.equal(applyPadAction({ type: "menu" }, { doc, win: {} }), "focus");
    assert.equal(doc.activeElement, tabActive);
    assert.match(asked, /\.nav \[aria-current="page"\]/); assert.match(asked, /\.tabbar \[aria-current="page"\]/); assert.match(asked, /\.nav a/);
    // rien de visible : pas de focus
    doc.activeElement = null; doc.querySelectorAll = () => [headerActive];
    assert.equal(applyPadAction({ type: "menu" }, { doc, win: {} }), null);
  } finally { globalThis.getComputedStyle = prevCS; }
});

// ── routeur : transition, repli, garde-fou ──
test("routeur : transition de page par l'API, jamais d'attente au-delà de " + "100 ms (capture lente : affichage immédiat, transition abandonnée), effets réduits sans transition", async () => {
  const { changeRoute, VT_GUARD_MS } = await import("../src/ui/router.js");
  assert.equal(VT_GUARD_MS, 100);
  const mk = ({ api = true, capture = "never" } = {}) => {
    const cls = new Set(), log = [], timers = [];
    let fin; const finished = new Promise(r => { fin = r; });
    const doc = { documentElement: { classList: { add: c => cls.add(c), remove: c => cls.delete(c) } } };
    if (api) doc.startViewTransition = cb => { log.push("vt"); if (capture === "now") { cb(); fin(); } return { finished, skipTransition() { log.push("skip"); fin(); }, cb }; };
    const env = { doc, cls, log, render: p => log.push("render " + p), scrollTop: () => log.push("top"),
      schedule: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, cancel: () => {}, timers };
    return env;
  };
  // capture immédiate : rendu dans le rappel, classe retirée à la fin
  let e = mk({ capture: "now" });
  assert.equal(changeRoute("/", "/roster", e), "page");
  assert.deepEqual(e.log, ["vt", "render /roster", "top"]);
  await Promise.resolve(); await Promise.resolve();
  assert.equal(e.cls.has("vt-page"), false, "classe retirée");
  // capture jamais faite : le garde-fou (100 ms) affiche la page et abandonne la transition ; un rappel tardif ne refait rien
  e = mk({ capture: "never" });
  changeRoute("/", "/help", e);
  assert.deepEqual(e.log, ["vt"]); assert.ok(e.cls.has("vt-page"));
  const guard = e.timers.find(t => t.ms === VT_GUARD_MS); assert.ok(guard);
  guard.fn();
  assert.deepEqual(e.log, ["vt", "render /help", "top", "skip"]);
  await Promise.resolve(); await Promise.resolve();
  assert.equal(e.cls.has("vt-page"), false);
  e.timers.find(t => t.ms === 1500).fn();
  // pas d'API, effets réduits, salle de jeu, onglets internes : rendu immédiat, sans transition
  for (const [prev, next, opts, top] of [["/", "/roster", { api: false }, true], ["/", "/roster", { reduced: true }, true], ["/arena", "/arena/play", {}, true], ["/look/a", "/look/a/stats", {}, false]]) {
    const x = mk(opts);
    assert.equal(changeRoute(prev, next, { ...x, reduced: !!opts.reduced }), "none", `${prev} → ${next}`);
    assert.deepEqual(x.log, top ? ["render " + next, "top"] : ["render " + next], `${prev} → ${next}`);
    assert.equal(x.cls.size, 0);
  }
});
