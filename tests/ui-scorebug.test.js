// W-062 A6 : un seul bandeau de score (ScoreBug) pour le match Manager, le rapport, le HUD et la fin de match de
// l'Arène ; le rapport n'affiche le score qu'une fois. Rendu réel (Vite + react-dom/server) avec un vrai rapport de
// match produit par le moteur.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { ManagerEngine } from "../shared/manager/engine.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const cacheDir = mkdtempSync(path.join(tmpdir(), "pss-vite-sb-"));
let vite, SB, MV, I18nProvider, SessionProvider, GameProvider, ToastProvider;
const store = new Map();
const storage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear(), key: i => [...store.keys()][i] ?? null, get length() { return store.size; } };
Object.assign(globalThis, {
  window: globalThis, localStorage: storage, sessionStorage: storage, addEventListener() {}, removeEventListener() {},
  location: { hash: "#/manager/play", href: "http://localhost/#/manager/play", protocol: "http:", host: "localhost", origin: "http://localhost", pathname: "/" },
  matchMedia: q => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }),
});
const wrap = el => renderToStaticMarkup(h(SessionProvider, null, h(I18nProvider, null, h(ToastProvider, null, h(GameProvider, { navigate() {} }, el)))));
const count = (s, re) => (s.match(re) || []).length;

const HOME = { name: "Labo Alpha", colors: ["#00F0FF", "#0A0A12"], crest: "🧬", lineup: ["djilani", "lucien", "thibault", "joffrey", "loic"], bench: ["mederic", "guillaume", "henry"], formation: "2-2", strategy: "equilibre", pseudo: "Ada", bot: null, loadouts: {}, looks: {}, stats: {} };
const AWAY = { name: "Labo Oméga", colors: ["#FF00E5", "#0A0A12"], crest: "⚛️", lineup: ["patrice", "roland", "theo", "aurelien", "yacine"], bench: ["romain", "franck", "david"], formation: "1-2-1", strategy: "pressing", pseudo: null, bot: "chercheur", loadouts: {}, looks: {}, stats: {} };
let report;

before(async () => {
  vite = await createServer({ root: ROOT, configFile: false, cacheDir, logLevel: "error", appType: "custom", server: { middlewareMode: true, hmr: false, watch: null, ws: false }, optimizeDeps: { noDiscovery: true, include: [] } });
  SB = await vite.ssrLoadModule("/src/ui/ScoreBug.jsx");
  MV = await vite.ssrLoadModule("/src/pages/manager/MatchView.jsx");
  ({ I18nProvider } = await vite.ssrLoadModule("/src/i18n/index.jsx"));
  ({ SessionProvider } = await vite.ssrLoadModule("/src/store/session.jsx"));
  ({ GameProvider } = await vite.ssrLoadModule("/src/game/GameProvider.jsx"));
  ({ ToastProvider } = await vite.ssrLoadModule("/src/ui/components.jsx"));
  const e = new ManagerEngine({ home: HOME, away: AWAY, seed: 7, halfTicks: 300, halftimeTicks: 20 });
  for (let i = 0; i < 50000 && e.tick(); i++);
  report = e.report();
});
after(async () => { await vite?.close(); rmSync(cacheDir, { recursive: true, force: true }); });

const home = { name: "Labo Alpha", color: "#00F0FF", crest: "🧬", sub: "Ada" }, away = { name: "Labo Oméga", color: "#FF00E5", crest: "⚛️", sub: "Bot" };
test("ScoreBug : trois variantes, une seule phrase pour les lecteurs d'écran, mise en forme cachée, score en chiffres tabulaires", () => {
  const live = renderToStaticMarkup(h(SB.ScoreBug, { home, away, score: [2, 1], clock: "34'", extra: "Possession 55 % – 45 %" }));
  assert.match(live, /^<div class="scorebug scorebug--live">/);
  assert.match(live, /<span class="sr-only">Labo Alpha 2, Labo Oméga 1 — 34&#x27;<\/span>/);
  assert.match(live, /<div class="sb-row" aria-hidden="true">/);
  assert.match(live, /<span class="score num sb-h">2<\/span><span class="sb-sep">–<\/span><span class="score num sb-a">1<\/span>/);
  assert.match(live, /<div class="sb-clock num">34&#x27;<\/div>/);
  assert.equal(count(live, /class="crest"/g), 2, "écussons");
  assert.match(live, /style="--tc:#00F0FF"/); assert.match(live, /<div class="sb-extra">Possession/);
  const hud = renderToStaticMarkup(h(SB.ScoreBug, { variant: "hud", home, away, score: [0, 3], clock: "1:05" }, h("div", { className: "sb-mute" }, "🔇")));
  assert.match(hud, /^<div class="scorebug scorebug--hud hud-top" role="status">/, "HUD : zone d'état (classe .hud-top gardée)");
  assert.match(hud, /<span class="sr-only">Labo Alpha 0, Labo Oméga 3<\/span>/, "HUD : pas d'horloge dans la phrase (pas d'annonce chaque seconde)");
  assert.match(hud, /<div class="sb-clock num c">1:05<\/div>/, "horloge lisible par les scripts (.hud-top .c)");
  assert.equal(count(hud, /class="crest"/g), 0); assert.match(hud, /🔇/);
  const fin = renderToStaticMarkup(h(SB.ScoreBug, { variant: "final", home, away, score: [1, 1], kicker: "Match nul", tone: "var(--gold)" }));
  assert.match(fin, /^<div class="scorebug scorebug--final" style="--tone:var\(--gold\)"><div class="sb-kicker">Match nul<\/div>/);
  assert.equal(SB.scoreLabel(home, away, [4, 0]), "Labo Alpha 4, Labo Oméga 0");
});

const room = phase => ({ code: "R", mode: "manager", phase, you: { seat: "home", host: true }, seats: { home: { bot: null }, away: { bot: "chercheur" } }, opts: { speed: 1, halfTicks: 300, instant: true }, paused: false });
const init = { setup: { home: HOME, away: AWAY }, events: [] };
test("match Manager en direct : un bandeau « live » dans la zone du match", () => {
  const out = wrap(h(MV.MatchView, { room: room("playing"), init, report: null, navigate() {}, onLeave() {} }));
  assert.equal(count(out, /class="scorebug /g), 1);
  assert.match(out, /<div class="card elevated mb16 mv-top" role="region" tabindex="-1" aria-label="Match en direct : score et terrain"><div class="scorebug scorebug--live">/);
  assert.match(out, /<div class="sb-sub">Ada · vous<\/div>/i);
});

test("rapport de fin : le score n'apparaît qu'une fois (bandeau final avec le résultat), plus de tableau de score en double", () => {
  const out = wrap(h(MV.MatchView, { room: room("ended"), init, report: { report, progression: {} }, navigate() {}, onLeave() {} }));
  assert.equal(count(out, /class="scorebug /g), 1, "un seul bandeau");
  assert.doesNotMatch(out, /mv-top/, "pas de bandeau du match au-dessus du rapport");
  const [h0, a0] = [report.teams.home.score, report.teams.away.score];
  const res = h0 > a0 ? "Victoire" : h0 < a0 ? "Défaite" : "Match nul";
  assert.match(out, new RegExp(`<div class="scorebug scorebug--final" style="--tone:[^"]+"><div class="sb-kicker">${res}`));
  assert.match(out, new RegExp(`<span class="sr-only">Labo Alpha ${h0}, Labo Oméga ${a0} — Terminé</span>`));
  assert.equal(count(out, new RegExp(`<span class="score num sb-h">${h0}</span>`, "g")), 1);
});
