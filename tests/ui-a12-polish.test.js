// W-062 A12 — retouches issues de la revue des captures (4 tailles, FR / EN) : publications à débloquer lisibles et
// annoncées, classement vide avec accès au mode, aide des commandes sans fausse touche « — », vue du match sans emoji
// (icônes). Rendu réel (Vite + react-dom/server). Les vérifications visuelles (chiffres des titres sans jeu stylistique,
// débordements, contraste, HUD tactile en portrait) sont dans scripts/smoke-screens.mjs.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement as h, isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import fr from "../src/i18n/fr.js";
import en from "../src/i18n/en.js";
import { ACHIEVEMENTS } from "../shared/progression.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const cacheDir = mkdtempSync(path.join(tmpdir(), "pss-vite-a12-"));
let vite, App, Profile, Leaderboard, translate;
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
  Profile = await vite.ssrLoadModule("/src/pages/Profile.jsx");
  Leaderboard = await vite.ssrLoadModule("/src/pages/Leaderboard.jsx");
  ({ translate } = await vite.ssrLoadModule("/src/i18n/index.jsx"));
});
after(async () => { await vite?.close(); rmSync(cacheDir, { recursive: true, force: true }); });
const T = lang => (k, p) => translate(lang, k, p);
const page = (hash, seed = {}) => { store.clear(); for (const [k, v] of Object.entries(seed)) store.set(k, typeof v === "string" ? v : JSON.stringify(v)); location.hash = hash; return renderToStaticMarkup(h(App)); };
// premier élément d'un arbre React dont les props vérifient pred (composants non rendus : on suit props.children)
const findEl = (node, pred) => {
  if (Array.isArray(node)) { for (const n of node) { const r = findEl(n, pred); if (r) return r; } return null; }
  if (!isValidElement(node)) return null;
  if (pred(node.props || {}, node)) return node;
  return findEl(node.props?.children, pred);
};

test("publications : obtenue (annoncée, bordure verte) ou à débloquer (cadenas annoncé « À débloquer », sans opacité globale), FR / EN", () => {
  const a = ACHIEVEMENTS[0];
  const locked = renderToStaticMarkup(h(Profile.AchievementTile, { a, on: false, lang: "fr", t: T("fr") }));
  assert.match(locked, /^<div class="card tight achievement" title="[^"]+">/, "pas de classe « on »");
  assert.match(locked, /<svg[^>]*class="icon icon-lock ach-lock"[^>]*role="img" aria-label="À débloquer"><title>À débloquer<\/title>/, "cadenas annoncé");
  assert.ok(locked.includes(a.fr.name) && locked.includes(a.fr.desc), "nom et condition affichés");
  assert.match(locked, /<span class="achievement-ic" aria-hidden="true">/, "l'emoji décoratif est masqué aux lecteurs d'écran");
  const on = renderToStaticMarkup(h(Profile.AchievementTile, { a, on: true, lang: "fr", t: T("fr") }));
  assert.match(on, /^<div class="card tight achievement on"/);
  assert.match(on, /<span class="sr-only">Obtenue, <\/span>/); assert.doesNotMatch(on, /ach-lock/);
  assert.match(renderToStaticMarkup(h(Profile.AchievementTile, { a, on: false, lang: "en", t: T("en") })), /aria-label="Locked"/);
  assert.match(renderToStaticMarkup(h(Profile.AchievementTile, { a, on: true, lang: "en", t: T("en") })), /<span class="sr-only">Unlocked, <\/span>/);
});

test("classement vide : trophée, phrase et bouton vers le mode affiché (Labo Tactique ou Arène), qui y mène", () => {
  for (const [mode, label, icon] of [["manager", fr["nav.manager"], "flask"], ["arena", fr["nav.arena"], "stadium"]]) {
    const out = renderToStaticMarkup(h(Leaderboard.LeaderboardEmpty, { mode, t: T("fr"), navigate() {} }));
    assert.match(out, /^<div class="empty-state"><svg[^>]*class="icon icon-trophy empty-ic"[^>]*aria-hidden="true"/, mode);
    assert.ok(out.replace(/&#x27;/g, "'").includes(fr["lb.empty"]), "phrase d'état vide");
    assert.match(out, new RegExp(`<button type="button" class="btn primary"><svg[^>]*class="icon icon-${icon}"[^>]*>.*<span class="btn-label">${label}</span><svg[^>]*class="icon icon-arrow-right"`), `bouton « ${label} »`);
    const went = [];
    const btn = findEl(Leaderboard.LeaderboardEmpty({ mode, t: T("fr"), navigate: p => went.push(p) }), p => typeof p.onClick === "function");
    btn.props.onClick(); assert.deepEqual(went, ["/" + mode], "le bouton ouvre le hub du mode");
    assert.equal(btn.props.icon, icon);
  }
  assert.ok(renderToStaticMarkup(h(Leaderboard.LeaderboardEmpty, { mode: "arena", t: T("en"), navigate() {} })).includes(en["nav.arena"]));
});

test("aide : sans souris (schéma « flèches »), la ligne Caméra / visée n'affiche pas une fausse touche « — » mais « aucune »", () => {
  const out = page("#/help");
  const row = out.slice(out.indexOf(fr["controls.camera"]), out.indexOf("</tr>", out.indexOf(fr["controls.camera"])));
  assert.ok(row.length > 0, "ligne Caméra / visée trouvée");
  assert.doesNotMatch(row, /<span class="kbd">—<\/span>/);
  // revue du lot : pas d'aria-label sur un <span> générique (mal exposé) ; tiret masqué, texte lisible « Aucune »
  assert.match(row, /<span class="muted"><span aria-hidden="true">—<\/span><span class="sr-only">Aucune<\/span><\/span>/);
  assert.doesNotMatch(row, /<span[^>]*aria-label=/);
});

test("vue du match (Labo Tactique) : libellés « Vue tactique » / « Vue Stade 3D » sans emoji (icônes SVG dans les boutons), FR / EN", () => {
  const emoji = /\p{Extended_Pictographic}/u;
  for (const cat of [fr, en]) for (const k of ["mr.view.2d", "mr.view.3d"]) assert.doesNotMatch(cat[k], emoji, k);
  assert.equal(fr["mr.view.3d"], "Vue Stade 3D", "libellé cherché par smoke-browser");
  assert.equal(en["mr.view.2d"], "Tactical view");
});

test("porte de qualité locale : parcours « ui » (U1–U34) et « screens » (A12) disponibles sur demande, hors préréglages quick / full", async () => {
  const { parseArgs, SMOKES, SMOKE_PRESETS } = await import("../scripts/ci-local.mjs");
  assert.deepEqual(parseArgs(["--smoke", "ui,screens"]).smoke, ["ui", "screens"]);
  assert.equal(SMOKES.screens.script, "scripts/smoke-screens.mjs"); assert.deepEqual(SMOKES.screens.args("http://x", "out"), ["http://x", "out"]);
  assert.equal(SMOKES.ui.script, "scripts/smoke-ui.mjs");
  for (const p of ["quick", "full"]) assert.ok(!SMOKE_PRESETS[p].includes("ui") && !SMOKE_PRESETS[p].includes("screens"), p);
});
