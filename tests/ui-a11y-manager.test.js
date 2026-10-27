// W-045 — option daltonisme étendue au Labo Tactique (Manager) : les clubs choisissent librement leurs couleurs, donc
// c'est là qu'elles se confondent le plus souvent. Pur : adaptSetup (setup du match ou équipes du rapport) ; terrain 2D :
// pions carrés pour l'équipe extérieure (canevas enregistreur) ; rendu réel du match (Vite + react-dom/server) :
// bandeau de score aux couleurs de secours, rien de changé sans l'option.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { adaptSetup, confusable, minVisionDistance, TEAM_MIN_DISTANCE } from "../shared/colors.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const club = (name, colors, lineup) => ({ name, colors, crest: "🧬", lineup, bench: [], formation: "2-2", strategy: "equilibre", pseudo: null, bot: null, loadouts: {}, looks: {}, stats: {} });
const HOME_IDS = ["djilani", "lucien", "thibault", "joffrey", "loic"], AWAY_IDS = ["patrice", "roland", "theo", "aurelien", "yacine"];
// violet contre magenta : confondus pour une vision deutéranope / protanope (cas mesuré par smoke-ui U24)
const SETUP = { home: club("Labo Alpha", ["#8B5CF6", "#0A0A12"], HOME_IDS), away: club("Labo Oméga", ["#FF00E5", "#101020"], AWAY_IDS) };
const DISTINCT = { home: club("Labo Alpha", ["#00F0FF", "#0A0A12"], HOME_IDS), away: club("Labo Oméga", ["#FF3366", "#0A0A12"], AWAY_IDS) };

test("adaptSetup : désactivé → même objet ; activé → motifs pour l'extérieur, couleur de secours seulement si les couleurs se confondent, objets jamais modifiés", () => {
  const frozen = JSON.stringify(SETUP);
  assert.equal(adaptSetup(SETUP, false), SETUP, "option désactivée : setup strictement inchangé (même référence)");
  assert.equal(adaptSetup(null, true), null); assert.deepEqual(adaptSetup({ home: SETUP.home }, true), { home: SETUP.home });
  assert.ok(confusable(SETUP.home.colors[0], SETUP.away.colors[0]), "cas de test : couleurs réellement confondues");
  const on = adaptSetup(SETUP, true);
  assert.equal(on.home, SETUP.home, "le club à domicile garde ses couleurs (même objet)");
  assert.equal(on.away.pattern, "square");
  assert.notEqual(on.away.colors[0].toUpperCase(), SETUP.away.colors[0]);
  assert.equal(on.away.colors[1], SETUP.away.colors[1], "couleur secondaire du club gardée");
  assert.ok(minVisionDistance(on.home.colors[0], on.away.colors[0]) >= TEAM_MIN_DISTANCE, "couleur de secours distincte dans les trois visions");
  assert.equal(on.away.name, "Labo Oméga"); assert.deepEqual(on.away.lineup, AWAY_IDS);
  assert.equal(JSON.stringify(SETUP), frozen, "setup d'origine jamais modifié");
  // couleurs déjà distinctes : motifs seulement, couleurs gardées
  const d = adaptSetup(DISTINCT, true);
  assert.equal(d.away.pattern, "square"); assert.deepEqual(d.away.colors, DISTINCT.away.colors);
  // équipes du rapport (même forme { home, away } avec colors) : autres champs recopiés
  const rep = { home: { ...SETUP.home, score: 2, stats: { shots: 9 } }, away: { ...SETUP.away, score: 1, stats: { shots: 4 } } };
  const r = adaptSetup(rep, true);
  assert.equal(r.away.score, 1); assert.deepEqual(r.away.stats, { shots: 4 }); assert.equal(r.home, rep.home);
});

// ── terrain 2D : canevas enregistreur (aucun DOM) ──
function recorder(log) {
  return new Proxy({}, {
    get(t, k) {
      if (k in t) return t[k];
      if (k === "createRadialGradient" || k === "createLinearGradient") return () => ({ addColorStop() {} });
      return (...a) => { log.push([k, a]); };
    },
    set(t, k, v) { t[k] = v; return true; },
  });
}
async function drawFrame(setup) {
  const frames = [];
  Object.assign(globalThis, { window: globalThis, devicePixelRatio: 1, requestAnimationFrame: cb => { frames.push(cb); return frames.length; }, cancelAnimationFrame() {} });
  globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => recorder([]) }) };
  const { createPitchRenderer } = await import("../src/render2d/pitch.js");
  const log = [];
  const r = createPitchRenderer({ width: 0, height: 0, getContext: () => recorder(log) });
  const meta = {};
  for (const side of ["home", "away"]) meta[side] = { ...setup[side], ids: new Set(setup[side].lineup), keeper: setup[side].lineup[0] };
  r.setMeta(meta);
  const p = {}; [...HOME_IDS, ...AWAY_IDS].forEach((id, i) => { p[id] = [10 + i * 8, 20 + (i % 3) * 10, 80]; });
  r.push({ p, ball: { x: 50, y: 30, o: null, h: 0 }, pu: [], debuff: [] }, 50);
  log.length = 0;
  frames.at(-1)(1000);
  r.destroy();
  return log;
}

test("terrain 2D du Labo : pions ronds sans l'option ; avec l'option, les 5 joueurs de l'équipe extérieure en carrés (corps et contour)", async () => {
  const off = await drawFrame(SETUP);
  assert.equal(off.filter(([k]) => k === "roundRect").length, 0, "option désactivée : aucun pion carré");
  const on = await drawFrame(adaptSetup(SETUP, true));
  const squares = on.filter(([k]) => k === "roundRect");
  assert.equal(squares.length, 10, "5 pions × (remplissage + contour)");
  // les carrés sont centrés sur les joueurs de l'équipe extérieure (x = 10 + i × 8 unités, i = 5…9 → px 34 + x × 10)
  const centres = new Set(squares.map(([, a]) => Math.round(a[0] + a[2] / 2)));
  assert.deepEqual([...centres].sort((a, b) => a - b), [5, 6, 7, 8, 9].map(i => 34 + (10 + i * 8) * 10));
  // autant de disques au total : seuls les pions de l'équipe extérieure ont changé de forme
  const arcs = log => log.filter(([k]) => k === "arc").length;
  assert.equal(arcs(off) - arcs(on), 10);
});

// ── rendu réel du match ──
const cacheDir = mkdtempSync(path.join(tmpdir(), "pss-vite-cbm-"));
let vite, M = {};
const store = new Map();
const storage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear(), key: i => [...store.keys()][i] ?? null, get length() { return store.size; } };
before(async () => {
  Object.assign(globalThis, {
    window: globalThis, localStorage: storage, sessionStorage: storage, addEventListener() {}, removeEventListener() {},
    location: { hash: "#/", href: "http://localhost/#/", protocol: "http:", host: "localhost", origin: "http://localhost", pathname: "/" },
    matchMedia: q => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }),
  });
  vite = await createServer({ root: ROOT, configFile: false, cacheDir, logLevel: "error", appType: "custom", server: { middlewareMode: true, hmr: false, watch: null, ws: false }, optimizeDeps: { noDiscovery: true, include: [] } });
  for (const [k, f] of Object.entries({ mv: "/src/pages/manager/MatchView.jsx", i18n: "/src/i18n/index.jsx", session: "/src/store/session.jsx", game: "/src/game/GameProvider.jsx", comp: "/src/ui/components.jsx" })) M[k] = await vite.ssrLoadModule(f);
});
after(async () => { await vite?.close(); rmSync(cacheDir, { recursive: true, force: true }); });
const wrap = el => renderToStaticMarkup(h(M.session.SessionProvider, null, h(M.i18n.I18nProvider, null, h(M.comp.ToastProvider, null, h(M.game.GameProvider, { navigate() {} }, el)))));
const room = { code: "R", mode: "manager", phase: "playing", you: { seat: "home", host: true }, seats: { home: { bot: null }, away: { bot: "chercheur" } }, opts: { speed: 1, halfTicks: 300 }, paused: false };
const tcOf = (html, side) => html.match(new RegExp(`class="sb-team sb-${side}"[^>]*style="--tc:(#[0-9A-Fa-f]{6})"`))?.[1]?.toUpperCase();

test("match du Labo (rendu réel) : bandeau de score aux couleurs des clubs sans l'option ; couleur de secours pour l'extérieur avec l'option", () => {
  store.clear();
  const off = wrap(h(M.mv.MatchView, { room, init: { setup: SETUP, events: [] }, report: null, navigate() {}, onLeave() {} }));
  assert.equal(tcOf(off, "home"), "#8B5CF6"); assert.equal(tcOf(off, "away"), "#FF00E5");
  store.set("ll.settings", JSON.stringify({ colorBlind: true }));
  const on = wrap(h(M.mv.MatchView, { room, init: { setup: SETUP, events: [] }, report: null, navigate() {}, onLeave() {} }));
  assert.equal(tcOf(on, "home"), "#8B5CF6", "domicile inchangé");
  assert.equal(tcOf(on, "away"), adaptSetup(SETUP, true).away.colors[0].toUpperCase(), "extérieur : couleur de secours");
  store.clear();
});
