// W-062 A4 (accueil) et W-049 A1 (accès direct aux défis) : « Jouer maintenant » (dernier mode retenu, plan de
// lancement sans autre clic, intention à usage unique pour le coup d'envoi automatique de l'Arène), défis → mode et
// pré-sélection, « Continuer », scientifique du jour en date locale ; rendu réel de l'accueil (Vite + react-dom/server).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { sanitizePlayPrefs, loadPlayPrefs, savePlayPrefs, quickPlayPlan, playNowPlan, charForDomain, setPlayIntent, peekPlayIntent, takePlayIntent, launchPlan, INTENT_TTL_MS, PLAY_PREFS_KEY } from "../src/ui/quickPlay.js";
import { challengeLaunch, generate, DOMAINS } from "../shared/challenges.js";
import { PLAYERS, getPlayer } from "../shared/data/content.js";
import { newSeason } from "../shared/manager/season.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const cacheDir = mkdtempSync(path.join(tmpdir(), "pss-vite-home-"));
let vite, App, Home;
const store = new Map();
const storage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear(), key: i => [...store.keys()][i] ?? null, get length() { return store.size; } };
Object.assign(globalThis, {
  window: globalThis, localStorage: storage, sessionStorage: storage, addEventListener() {}, removeEventListener() {},
  location: { hash: "#/", href: "http://localhost/#/", protocol: "http:", host: "localhost", origin: "http://localhost", pathname: "/" },
  matchMedia: q => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }),
});
const memory = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m }; };
const home = (seed = {}) => { store.clear(); for (const [k, v] of Object.entries(seed)) store.set(k, typeof v === "string" ? v : JSON.stringify(v)); location.hash = "#/"; return renderToStaticMarkup(h(App)); };
const mainOf = out => out.match(/<main[^>]*>([\s\S]*)<\/main>/)[1];

before(async () => {
  vite = await createServer({ root: ROOT, configFile: false, cacheDir, logLevel: "error", appType: "custom", server: { middlewareMode: true, hmr: false, watch: null, ws: false }, optimizeDeps: { noDiscovery: true, include: [] } });
  App = (await vite.ssrLoadModule("/src/App.jsx")).default;
  Home = await vite.ssrLoadModule("/src/pages/Home.jsx");
});
after(async () => { await vite?.close(); rmSync(cacheDir, { recursive: true, force: true }); });

// ── dernier mode joué ──
test("dernier mode retenu (ll.lastMode) : Arène et match instantané par défaut, valeurs inconnues ou JSON abîmé ignorés", () => {
  assert.deepEqual(sanitizePlayPrefs(null), { mode: "arena", managerFlow: "instant" });
  assert.deepEqual(sanitizePlayPrefs({ mode: "manager", managerFlow: "draft" }), { mode: "manager", managerFlow: "draft" });
  assert.deepEqual(sanitizePlayPrefs({ mode: "__proto__", managerFlow: "x" }), { mode: "arena", managerFlow: "instant" });
  const s = memory();
  assert.deepEqual(loadPlayPrefs(s), { mode: "arena", managerFlow: "instant" });
  s.setItem(PLAY_PREFS_KEY, "{abîmé"); assert.deepEqual(loadPlayPrefs(s), { mode: "arena", managerFlow: "instant" });
  assert.equal(PLAY_PREFS_KEY, "ll.lastMode", "préfixe de compatibilité ll.");
  savePlayPrefs({ mode: "manager" }, s); assert.deepEqual(loadPlayPrefs(s), { mode: "manager", managerFlow: "instant" });
  savePlayPrefs({ managerFlow: "draft", evil: 1 }, s); assert.deepEqual(JSON.parse(s.getItem(PLAY_PREFS_KEY)), { mode: "manager", managerFlow: "draft" });
  savePlayPrefs({ mode: "tennis" }, s); assert.equal(loadPlayPrefs(s).mode, "manager", "mode inconnu refusé");
});

// ── plans de lancement ──
test("plans : Arène instantanée (coup d'envoi automatique), Manager instantané (préférences du club), draft complète, entraînement", () => {
  const a = quickPlayPlan({});
  assert.deepEqual(a, { mode: "arena", opts: { botLevel: "normal", halfSeconds: 180 }, intent: { mode: "arena", autostart: true } });
  const club = { formation: "1-2-1", strategy: "pressing" };
  const m = quickPlayPlan({ mode: "manager", club });
  assert.deepEqual(m.opts, { bot: "chercheur", speed: 1, autostart: true, instant: true, formation: "1-2-1", strategy: "pressing" });
  assert.equal(m.intent, null, "Manager : la salle fait tout (option instant)");
  const d = quickPlayPlan({ mode: "manager", flow: "draft", club, botLevel: "nobel", speed: 4, halfTicks: 600 });
  assert.deepEqual(d.opts, { bot: "nobel", speed: 4, autostart: true, halfTicks: 600 }, "draft complète : plus d'option instant");
  assert.deepEqual(quickPlayPlan({ mode: "manager" }).opts.formation, "2-2", "sans club : 2-2, équilibre");
  const tr = quickPlayPlan({ training: "skills" });
  assert.deepEqual(tr, { mode: "arena", opts: { training: true, module: "skills" }, intent: { mode: "arena", autostart: true } });
});

test("défi du jour → mode et pré-sélection (W-049 A1) ; défi réussi : plus de bouton", () => {
  assert.deepEqual(challengeLaunch({ kind: "a_goals", n: 2 }), { mode: "arena" });
  assert.deepEqual(challengeLaunch({ kind: "m_beat_bot", level: "nobel" }), { mode: "manager", level: "nobel" });
  assert.deepEqual(challengeLaunch({ kind: "m_beat_bot", level: "__proto__" }), { mode: "manager" }, "niveau inconnu ignoré");
  assert.deepEqual(challengeLaunch({ kind: "m_strategy_win", strategy: "possession" }), { mode: "manager", strategy: "possession" });
  assert.deepEqual(challengeLaunch({ kind: "m_strategy_win", strategy: "constructor" }), { mode: "manager" });
  assert.deepEqual(challengeLaunch({ kind: "sci_domain_score", domaine: "Chimie" }), { mode: "arena", domaine: "Chimie" });
  assert.deepEqual(challengeLaunch({ kind: "sci_domains3_win" }), { mode: "manager" });
  assert.equal(challengeLaunch({ kind: "a_win" }, true), null, "réussi");
  assert.equal(challengeLaunch({ kind: "inconnu" }), null); assert.equal(challengeLaunch(null), null);
  // tous les défis générés sur un an ont un accès direct
  const d0 = Date.UTC(2026, 0, 1);
  for (let i = 0; i < 365; i++) for (const def of generate(new Date(d0 + i * 86400000).toISOString().slice(0, 10))) assert.ok(challengeLaunch(def), def.kind);
  // plan correspondant : niveau / stratégie / scientifique du domaine
  assert.equal(quickPlayPlan({ launch: { mode: "manager", level: "nobel" } }).opts.bot, "nobel");
  assert.equal(quickPlayPlan({ launch: { mode: "manager", strategy: "counter" }, club: { strategy: "pressing" } }).opts.strategy, "counter", "la stratégie du défi passe avant celle du club");
  for (const dom of DOMAINS) {
    const id = charForDomain(dom); assert.ok(id && getPlayer(id).domaine.includes(dom), dom);
    assert.equal(quickPlayPlan({ launch: { mode: "arena", domaine: dom } }).intent.charId, id);
  }
  assert.equal(charForDomain("Astrologie"), null);
});

test("intention à usage unique : lue sans être consommée, prise une seule fois, par mode, périmée après " + INTENT_TTL_MS / 1000 + " s", () => {
  setPlayIntent({ mode: "arena", autostart: true }, 1000);
  assert.equal(peekPlayIntent("manager", 1000), null);
  assert.equal(peekPlayIntent("arena", 2000).autostart, true);
  assert.equal(takePlayIntent("manager", 2000), null, "autre mode : rien");
  assert.equal(takePlayIntent("arena", 2000).autostart, true);
  assert.equal(takePlayIntent("arena", 2000), null, "une seule fois");
  setPlayIntent({ mode: "arena", autostart: true }, 0);
  assert.equal(peekPlayIntent("arena", INTENT_TTL_MS + 1), null); assert.equal(takePlayIntent("arena", INTENT_TTL_MS + 1), null, "périmée");
  setPlayIntent({ mode: "arena" }, 0); setPlayIntent(null); assert.equal(takePlayIntent("arena", 1), null, "effacée");
  setPlayIntent({ mode: "golf" }, 0); assert.equal(peekPlayIntent("golf", 1), null, "mode inconnu refusé");
});

test("lancement : intention posée (ou effacée), mode retenu, salle locale créée — un seul appel", () => {
  const calls = []; const game = { create: (...a) => calls.push(a) };
  launchPlan(game, quickPlayPlan({ mode: "manager" }));
  assert.deepEqual(calls[0], ["local", "manager", { bot: "chercheur", speed: 1, autostart: true, instant: true, formation: "2-2", strategy: "equilibre" }]);
  assert.deepEqual(JSON.parse(store.get("ll.lastMode")), { mode: "manager", managerFlow: "instant" });
  assert.equal(peekPlayIntent("arena"), null);
  launchPlan(game, quickPlayPlan({ mode: "arena" }));
  assert.equal(calls[1][1], "arena"); assert.ok(peekPlayIntent("arena")?.autostart);
  assert.equal(JSON.parse(store.get("ll.lastMode")).mode, "arena");
  launchPlan(game, { mode: "arena", opts: { training: true, module: "bases" }, intent: null }, { remember: false });
  assert.equal(peekPlayIntent("arena"), null, "salon normal : intention effacée");
  assert.equal(JSON.parse(store.get("ll.lastMode")).mode, "arena");
  store.clear();
});

test("« Jouer maintenant » garde le parcours du Labo retenu (draft complète) ; défi du jour et entraînement ne le changent pas (revue du lot)", () => {
  store.clear(); const calls = []; const game = { create: (...a) => calls.push(a) };
  savePlayPrefs({ mode: "manager", managerFlow: "draft" }); // « Lancer la draft complète » choisi dans le hub du Labo
  launchPlan(game, playNowPlan(loadPlayPrefs(), { club: { formation: "1-2-1", strategy: "pressing" } }));
  assert.equal(calls[0][1], "manager"); assert.equal(calls[0][2].instant, undefined, "draft complète, pas un match instantané");
  assert.deepEqual(loadPlayPrefs(), { mode: "manager", managerFlow: "draft" }, "parcours retenu inchangé");
  // défi du jour du Labo (« Go ») : match instantané, mais le parcours retenu reste « draft »
  launchPlan(game, quickPlayPlan({ launch: { mode: "manager", level: "nobel" } }), { keepFlow: true });
  assert.equal(calls[1][2].instant, true); assert.deepEqual(loadPlayPrefs(), { mode: "manager", managerFlow: "draft" });
  // « Continuer » un module d'entraînement : rien n'est retenu
  launchPlan(game, quickPlayPlan({ training: "skills" }), { remember: false });
  assert.deepEqual(loadPlayPrefs(), { mode: "manager", managerFlow: "draft" });
  // un match d'Arène est retenu ; le parcours du Labo reste pour la prochaine fois
  launchPlan(game, quickPlayPlan({ mode: "arena" }));
  assert.deepEqual(loadPlayPrefs(), { mode: "arena", managerFlow: "draft" });
  assert.equal(playNowPlan(loadPlayPrefs()).mode, "arena");
  assert.equal(playNowPlan({ mode: "manager", managerFlow: "instant" }).opts.instant, true);
  assert.equal(playNowPlan(null).mode, "arena", "préférences absentes : Arène");
  // la note sous le bouton dit ce qui va se lancer
  assert.match(mainOf(home({ "ll.lastMode": { mode: "manager", managerFlow: "draft" } })), /id="hero-now-note">[\s\S]*?Labo Tactique · draft complète contre un bot/);
  store.clear();
});

// ── accueil : données ──
test("scientifique du jour : même jour local que les défis, change chaque jour, tous les scientifiques en 16 jours", () => {
  const n = PLAYERS.length, seen = new Set();
  let prev = null;
  for (let i = 0; i < n; i++) {
    const d = new Date(Date.UTC(2026, 9, 20 + i)).toISOString().slice(0, 10);
    const k = Home.starIndex(d, n); assert.ok(k >= 0 && k < n); seen.add(k);
    if (prev != null) assert.equal(k, (prev + 1) % n, d);
    prev = k;
  }
  assert.equal(seen.size, n);
  assert.equal(Home.starIndex("2026-10-20", n), Home.starIndex("2026-10-20", n));
});

test("« Continuer » : match en cours, journée de championnat, module d'entraînement entamé (sinon les bases) ; deux lignes au plus", () => {
  const C = Home.continueItems;
  assert.deepEqual(C({}), [{ kind: "training", module: "bases", n: 0, total: 9 }]);
  assert.deepEqual(C({ training: { bases: { control: true, sprint: true }, skills: {} } })[0], { kind: "training", module: "bases", n: 2, total: 9 });
  const allBases = Object.fromEntries(["control", "sprint", "skill", "pass", "shoot", "tackle", "power", "switch", "score"].map(k => [k, true]));
  assert.deepEqual(C({ training: { bases: allBases, setpieces: { fk_frame: true } } })[0], { kind: "training", module: "setpieces", n: 1, total: 3 }, "module entamé, pas fini");
  const s = newSeason(42);
  const it = C({ joined: { mode: "manager" }, season: s });
  assert.equal(it.length, 2); assert.deepEqual(it[0], { kind: "match", mode: "manager" });
  assert.equal(it[1].kind, "season"); assert.equal(it[1].day, 1); assert.ok(it[1].opponent);
});

// ── accueil : rendu ──
test("héros : logo, UN appel principal « Jouer maintenant » + « Choisir un mode » ; il annonce le dernier mode joué", () => {
  const out = mainOf(home());
  const hero = out.match(/<section class="hero">([\s\S]*?)<\/section>/)[1];
  assert.match(hero, /<h1 class="hero-logo"><svg/);
  assert.equal((hero.match(/class="btn primary/g) || []).length, 1, "un seul appel principal");
  assert.match(hero, /<button type="button" class="btn primary big cta-now" aria-describedby="hero-now-note">[\s\S]*?<span class="btn-label">Jouer maintenant<\/span><\/button>/);
  assert.match(hero, /<span class="btn-label">Choisir un mode<\/span>/);
  assert.match(hero, /id="hero-now-note">[\s\S]*Arène contre des bots/);
  assert.match(mainOf(home({ "ll.lastMode": { mode: "manager" } })), /id="hero-now-note">[\s\S]*?Labo Tactique · match instantané/);
  const en = mainOf(home({ "ll.lang": "en" }));
  assert.match(en, /Play now<\/span>/); assert.match(en, /Choose a mode<\/span>/);
});

test("affiches des deux modes : contre des bots (un clic), en ligne rapide (désactivé tant que le serveur n'a pas répondu), plus d'options (lien)", () => {
  const out = mainOf(home());
  const posters = [...out.matchAll(/<article class="poster poster--(\w+)[^"]*" aria-labelledby="poster-\w+">([\s\S]*?)<\/article>/g)];
  assert.deepEqual(posters.map(p => p[1]), ["lab", "arena"]);
  for (const [, id, body] of posters) {
    assert.match(body, /<div class="poster-art"><svg class="poster-svg"[^>]*aria-hidden="true"/, id + " : visuel");
    const cta = body.match(/<div class="poster-cta">([\s\S]*)<\/div>/)[1];
    assert.match(cta, new RegExp(`data-cta="${id === "lab" ? "manager" : "arena"}-bots"[^>]*>[\\s\\S]*?Contre des bots`));
    assert.match(cta, /<button type="button" class="btn ghost" disabled="">[\s\S]*?En ligne rapide/);
    assert.match(cta, new RegExp(`<a class="linkbtn" href="#/${id === "lab" ? "manager" : "arena"}" data-nav="\\w+">Plus d&#x27;options`));
  }
  assert.match(out, /<section id="modes" class="grid g2 split modes stagger"/);
});

test("bandeau de statut : compte, défis du jour avec « Go » (sauf défi réussi), « Continuer » ; carrousel accessible des 16 scientifiques", () => {
  const d = new Date(); const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const defs = [{ id: `${today}:a`, mode: "arena", kind: "a_win", n: 1 }, { id: `${today}:m`, mode: "manager", kind: "m_beat_bot", n: 1, level: "nobel" }, { id: `${today}:s`, mode: "science", kind: "sci_domain_match", n: 1, domaine: "Physique" }];
  const out = mainOf(home({ "ll.challenges": { v: 1, date: today, defs, progress: { [`${today}:a`]: { n: 1, done: true } }, streak: { count: 1, last: today } } }));
  const strip = out.match(/<section class="status-strip[^"]*" aria-label="[^"]+">([\s\S]*?)<\/section>/)[1];
  assert.match(strip, /Créer un compte/);
  const rows = [...strip.matchAll(/<div class="row nowrap small challenge-row( done)?">([\s\S]*?)<\/div>/g)];
  assert.equal(rows.length, 3);
  assert.ok(rows[0][1] && !/chal-go/.test(rows[0][2]), "défi réussi : pas de bouton");
  for (const r of rows.slice(1)) assert.match(r[2], /<button class="btn small gold chal-go" aria-label="Relever ce défi : [^"]+">Go<\/button>/);
  assert.match(strip, /Continuer[\s\S]*Entraînement guidé « Bases » · 9 objectifs/);
  // carrousel
  const car = out.match(/<section class="roster-strip" aria-labelledby="([^"]+)">([\s\S]*?)<\/section>/);
  assert.ok(car, "carrousel");
  assert.match(car[2], new RegExp(`<h2 class="kicker m0" id="${car[1]}">`));
  const list = car[2].match(/<ul class="carousel" id="([^"]+)" aria-label="[^"]+">([\s\S]*)<\/ul>/);
  assert.ok(list);
  assert.equal((car[2].match(new RegExp(`aria-controls="${list[1]}"`, "g")) || []).length, 2, "précédent / suivant reliés à la liste");
  // mini-cartes de scientifique (W-062 A5) : un lien par carte, nom accessible = résumé de la carte
  const links = [...list[2].matchAll(/<li><div class="sc sc--S fluid is-action"[^>]*data-char="([a-z]+)"[\s\S]*?<a class="sc-hit" href="#\/player\/([a-z]+)"><span class="sr-only">([^<]+)<\/span><\/a>/g)];
  assert.deepEqual(links.map(m => m[2]), PLAYERS.map(p => p.id), "16 liens vers les fiches");
  assert.ok(links.every(m => m[1] === m[2] && m[3].startsWith(getPlayer(m[2]).nom + " — ") && /affinité \d+ %/.test(m[3])), "nom accessible complet");
  assert.doesNotMatch(out, /class="ticker"/, "ancien bandeau tronqué retiré");
  // scientifique du jour : carte M (reflet holo) avec un vrai lien vers la fiche
  const star = out.match(/<section class="card star-card" aria-labelledby="star-title"[\s\S]*?<\/section>/);
  assert.ok(star, "scientifique du jour");
  assert.match(star[0], /<div class="sc sc--M is-action" data-foil="holo" data-char="([a-z]+)"[\s\S]*<a class="sc-hit" href="#\/player\/\1">/);
});
