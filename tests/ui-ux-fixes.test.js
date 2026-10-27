// W-062 A7 — Correctifs UX de map/ui-brand.md §5 (tests de comportement ; les parcours navigateur sont dans
// scripts/smoke-ui.mjs, étapes stage4) : emoji cassé du conseil « fautes », revanche stylée, textes figés en français
// (banc d'essai, journées de saison), jonction par lien annulable avec échec visible, état « session en cours de
// chargement », formulaire Club qui reprend le club du compte, barre de la salle Manager dans le bandeau de score,
// aide des commandes de l'Arène avec la manette, code mort retiré. Rendu réel (Vite + react-dom/server).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import fr from "../src/i18n/fr.js";
import en from "../src/i18n/en.js";
import { newSeason, recordDay } from "../shared/manager/season.js";
import { bindingLabels, DEFAULT_CONTROLS } from "../src/three/controls.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const cacheDir = mkdtempSync(path.join(tmpdir(), "pss-vite-ux-"));
let vite, App, M = {};
const store = new Map();
const storage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear(), key: i => [...store.keys()][i] ?? null, get length() { return store.size; } };
Object.assign(globalThis, {
  window: globalThis, localStorage: storage, sessionStorage: storage, addEventListener() {}, removeEventListener() {},
  location: { hash: "#/", href: "http://localhost/#/", protocol: "http:", host: "localhost", origin: "http://localhost", pathname: "/" },
  matchMedia: q => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }),
});
globalThis.document ??= { createElement: () => ({ width: 0, height: 0, style: {}, getContext: () => null }) };
before(async () => {
  vite = await createServer({ root: ROOT, configFile: false, cacheDir, logLevel: "error", appType: "custom", server: { middlewareMode: true, hmr: false, watch: null, ws: false }, optimizeDeps: { noDiscovery: true, include: [] } });
  App = (await vite.ssrLoadModule("/src/App.jsx")).default;
  for (const [k, f] of Object.entries({ join: "/src/ui/JoinRoom.jsx", sess: "/src/ui/sessionState.js", club: "/src/pages/Club.jsx", rematch: "/src/ui/Rematch.jsx", mv: "/src/pages/manager/MatchView.jsx", i18n: "/src/i18n/index.jsx", session: "/src/store/session.jsx", game: "/src/game/GameProvider.jsx", comp: "/src/ui/components.jsx", bench: "/src/pages/Bench.jsx", season: "/src/pages/manager/SeasonPage.jsx", hub: "/src/pages/arena/ArenaHub.jsx" })) M[k] = await vite.ssrLoadModule(f);
});
after(async () => { await vite?.close(); rmSync(cacheDir, { recursive: true, force: true }); });
const page = (hash, seed = {}) => { store.clear(); for (const [k, v] of Object.entries(seed)) store.set(k, typeof v === "string" ? v : JSON.stringify(v)); location.hash = hash; return renderToStaticMarkup(h(App)); };
const wrap = el => renderToStaticMarkup(h(M.session.SessionProvider, null, h(M.i18n.I18nProvider, null, h(M.comp.ToastProvider, null, h(M.game.GameProvider, { navigate() {} }, el)))));

test("catalogues : aucun caractère de remplacement (U+FFFD), conseil « fautes » avec un vrai symbole, FR et EN", () => {
  for (const [lang, cat] of [["fr", fr], ["en", en]]) for (const [k, v] of Object.entries(cat)) assert.ok(!String(v).includes("�"), `${lang} ${k}`);
  assert.match(fr["report.tipFouls"], /^🚩 Beaucoup de fautes/); assert.match(en["report.tipFouls"], /^🚩 Lots of fouls/);
});

test("revanche prête : bouton « Rejoindre » stylé (classe primaire existante)", () => {
  const out = wrap(h(M.rematch.Rematch, { rematch: { code: "QX42" }, onVote() {}, onJoin() {} }));
  assert.match(out, /<button type="button" class="btn small primary rematch-join">Rejoindre<\/button>/);
  assert.match(readFileSync(path.join(ROOT, "src/styles.css"), "utf8"), /\.btn\.primary, \.btn\.cyan \{ background:/);
});

test("jonction par lien : attente annulable, puis échec visible (serveur injoignable ou délai dépassé) avec « Réessayer »", () => {
  const { joinState, JOIN_TIMEOUT_MS } = M.join;
  assert.equal(joinState({ elapsedMs: 0 }), "joining");
  assert.equal(joinState({ elapsedMs: JOIN_TIMEOUT_MS - 1, serverUp: null }), "joining");
  assert.equal(joinState({ elapsedMs: JOIN_TIMEOUT_MS }), "timeout");
  assert.equal(joinState({ elapsedMs: 10, serverUp: false }), "unreachable");
  assert.equal(joinState({ elapsedMs: JOIN_TIMEOUT_MS * 9, joined: true }), "joined");
  assert.ok(JOIN_TIMEOUT_MS <= 15000, "échec annoncé en moins de 15 s");
  const out = page("#/join/abcd");
  assert.match(out, /<h1 class="h2">Salle ABCD<\/h1>/);
  assert.match(out, /role="status"><div class="spinner"><\/div><span class="muted">Connexion à la salle…/);
  assert.match(out, /<button type="button" class="btn ghost" data-pad-back="true">(?:(?!<\/button>)[^])*Annuler<\/span><\/button>/, "bouton Annuler (B de la manette)");
});

test("session en cours de chargement : ni « Connexion » ni « connectez-vous » tant que le compte n'est pas reçu", () => {
  const { sessionPhase, SESSION_LOADING_MAX_MS } = M.sess;
  assert.equal(sessionPhase({}), "guest"); assert.equal(sessionPhase({ token: "t" }), "loading");
  assert.equal(sessionPhase({ token: "t", user: { pseudo: "a" } }), "user"); assert.equal(sessionPhase({ token: "t", serverUp: false }), "guest", "serveur injoignable");
  assert.equal(sessionPhase({ token: "t" }, SESSION_LOADING_MAX_MS), "guest", "jamais d'attente infinie");
  assert.equal(sessionPhase({ token: "t", loading: false }), "guest", "la session fait foi si elle expose loading"); assert.equal(sessionPhase({ loading: true }), "loading");
  const guest = page("#/profile");
  assert.match(guest, /<a class="btn ghost small user-btn" href="#\/account"[^>]*aria-label="Connexion"/); assert.match(guest, new RegExp(fr["profile.needAccount"].slice(0, 20)));
  const loading = page("#/profile", { "ll.token": JSON.stringify("jeton-de-test") });
  assert.match(loading, /<a class="btn ghost small user-btn is-loading" href="#\/profile" aria-busy="true"[^>]*aria-label="Connexion à votre compte…"/);
  assert.doesNotMatch(loading.slice(loading.indexOf("<header"), loading.indexOf("</header>")), /aria-label="Connexion"/);
  const main = loading.slice(loading.indexOf("<main"), loading.indexOf("</main>"));
  assert.match(main, /Chargement du profil…/); assert.doesNotMatch(main, new RegExp(fr["profile.needAccount"].slice(0, 20)));
});

test("formulaire Club : reprend le club du compte reçu après le montage tant qu'il n'est pas modifié", () => {
  const { syncClubDraft } = M.club;
  const local = { name: "Labo Alpha" }, server = { name: "Labo de Curie" }, edited = { name: "Mon nom" };
  assert.equal(syncClubDraft(local, server, false), server, "pas encore modifié : le club du compte remplace les données locales");
  assert.equal(syncClubDraft(edited, server, true), edited, "modifié : la saisie est gardée");
  assert.equal(syncClubDraft(local, null, false), local);
});

test("textes figés en français : banc d'essai et journées de saison traduits (catalogues), plus de dictionnaire propre au banc", () => {
  const bench = readFileSync(path.join(ROOT, "src/pages/Bench.jsx"), "utf8");
  assert.doesNotMatch(bench, /const TXT\b/, "dictionnaire FR / EN retiré de la page");
  store.clear(); store.set("ll.lang", "en");
  const b = wrap(h(M.bench.default, { navigate() {} }));
  assert.match(b, /Graphics benchmark/); assert.match(b, /Warming up/); assert.match(b, /Cancel/); assert.doesNotMatch(b, /Banc d|i\/s/);
  for (const k of ["bench.fps", "bench.fpsLive"]) { assert.match(fr[k], /i\/s/); assert.match(en[k], /fps/); }
  let s = newSeason(5); s = recordDay(s, 2, 1);
  store.set("ll.season", JSON.stringify(s));
  const se = wrap(h(M.season.default, { navigate() {} }));
  assert.match(se, /title="Matchday 1">MD1<\/span>/); assert.doesNotMatch(se, />J1</);
  store.set("ll.lang", "fr");
  assert.match(wrap(h(M.season.default, { navigate() {} })), /title="Journée 1">J1<\/span>/);
  store.clear();
});

test("salle Manager : pendant le match, la barre de la salle (code, Quitter) est dans le bandeau de score recadré au coup d'envoi", () => {
  const HOME = { name: "Labo Alpha", colors: ["#00F0FF", "#0A0A12"], crest: "🧬", lineup: ["djilani", "lucien", "thibault", "joffrey", "loic"], bench: ["mederic"], formation: "2-2", strategy: "equilibre", pseudo: "Ada", bot: null, loadouts: {}, looks: {}, stats: {} };
  const AWAY = { ...HOME, name: "Labo Oméga", colors: ["#FF00E5", "#0A0A12"], lineup: ["patrice", "roland", "theo", "aurelien", "yacine"], bench: ["romain"], pseudo: null, bot: "chercheur" };
  const room = { code: "R", mode: "manager", phase: "playing", you: { seat: "home", host: true }, seats: { home: { bot: null }, away: { bot: "chercheur" } }, opts: { speed: 1, halfTicks: 300 }, paused: false };
  const bar = h("div", { className: "row between room-bar" }, h("button", { type: "button" }, "Quitter"));
  store.clear();
  const out = wrap(h(M.mv.MatchView, { room, init: { setup: { home: HOME, away: AWAY }, events: [] }, report: null, navigate() {}, onLeave() {}, bar }));
  assert.match(out, /<div class="card elevated mb16 mv-top"[^>]*><div class="mv-bar"><div class="row between room-bar"><button type="button">Quitter<\/button><\/div><\/div><div class="scorebug scorebug--live">/);
  const page2 = readFileSync(path.join(ROOT, "src/pages/manager/ManagerRoomPage.jsx"), "utf8");
  assert.doesNotMatch(page2, /onClick=\{leave\}/, "le clic n'est jamais passé comme destination (#[object Object])");
});

test("Arène : la carte des commandes du hub montre clavier ET manette (glyphes selon le style de manette), FR / EN", () => {
  store.clear();
  const out = wrap(h(M.hub.default, { navigate() {} }));
  const L = bindingLabels(DEFAULT_CONTROLS, "fr");
  assert.match(out, /<table class="table controls-table">/);
  for (const a of ["sprint", "shoot", "pass", "tackle", "press", "pu1"]) assert.ok(out.includes(`<td><span class="kbd">${L.kbmOf(a)}</span></td><td><span class="kbd">${L.padOf(a)}</span></td>`), a);
  assert.match(out, /Stick gauche/);
  store.set("ll.lang", "en"); assert.match(wrap(h(M.hub.default, { navigate() {} })), /Left stick/); store.clear();
});

test("code mort retiré : composant PlayerRow, réexport attrName du match, clés de catalogue inutilisées", () => {
  const comp = readFileSync(path.join(ROOT, "src/ui/components.jsx"), "utf8");
  assert.doesNotMatch(comp, /function PlayerRow/);
  assert.doesNotMatch(readFileSync(path.join(ROOT, "src/pages/manager/MatchView.jsx"), "utf8"), /export \{ attrName \}/);
  for (const k of ["roster.sortOverall", "roster.overall", "roster.overallNote", "player.tier", "player.powerup", "look.mullets", "controls.power"]) assert.equal(fr[k], undefined, k);
});
