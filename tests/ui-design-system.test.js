// W-062 A1 : système de design. Logique clavier pure (focus itinérant, piège de focus) et rendu réel des primitives,
// des icônes et des pages (JSX compilé par Vite, HTML produit par react-dom/server, navigateur minimal simulé) :
// rôles et attributs ARIA, un seul arrêt de tabulation par groupe, icônes SVG à la place des emoji dans la navigation,
// les surtitres, la barre de caméras, les commandes et les types de power-up, couleurs en color-mix().
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { rovingTarget, trapTarget, initialTarget } from "../src/ui/a11y.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const cacheDir = mkdtempSync(path.join(tmpdir(), "pss-vite-ds-"));
let vite, P, I, C, App, I18nProvider, CamBar, LoadoutPicker, ControlsPanel;

const store = new Map();
const storage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear(), key: i => [...store.keys()][i] ?? null, get length() { return store.size; } };
Object.assign(globalThis, {
  window: globalThis, localStorage: storage, sessionStorage: storage, addEventListener() {}, removeEventListener() {},
  location: { hash: "#/", href: "http://localhost/#/", protocol: "http:", host: "localhost", origin: "http://localhost", pathname: "/" },
  matchMedia: q => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }),
});
const html = el => renderToStaticMarkup(el);
const fr = el => html(h(I18nProvider, null, el));
const en = el => { store.set("ll.lang", "en"); try { return html(h(I18nProvider, null, el)); } finally { store.delete("ll.lang"); } };
const page = hash => { store.clear(); location.hash = hash; return html(h(App)); };
const EMOJI = /\p{Extended_Pictographic}/u;

before(async () => {
  vite = await createServer({ root: ROOT, configFile: false, cacheDir, logLevel: "error", appType: "custom", server: { middlewareMode: true, hmr: false, watch: null, ws: false }, optimizeDeps: { noDiscovery: true, include: [] } });
  P = await vite.ssrLoadModule("/src/ui/primitives.jsx");
  I = await vite.ssrLoadModule("/src/ui/icons.jsx");
  C = await vite.ssrLoadModule("/src/ui/components.jsx");
  ({ I18nProvider } = await vite.ssrLoadModule("/src/i18n/index.jsx"));
  ({ CamBar } = await vite.ssrLoadModule("/src/ui/CamBar.jsx"));
  ({ LoadoutPicker } = await vite.ssrLoadModule("/src/ui/LoadoutPicker.jsx"));
  ControlsPanel = await vite.ssrLoadModule("/src/ui/ControlsPanel.jsx");
  App = (await vite.ssrLoadModule("/src/App.jsx")).default;
});
after(async () => { await vite?.close(); rmSync(cacheDir, { recursive: true, force: true }); });

// ── logique clavier pure ──
test("focus itinérant : flèches selon l'orientation, bouclage, options désactivées sautées, Début / Fin, autres touches ignorées", () => {
  const H = { orientation: "horizontal" };
  assert.equal(rovingTarget("ArrowRight", 0, 4, H), 1);
  assert.equal(rovingTarget("ArrowRight", 3, 4, H), 0, "boucle à droite");
  assert.equal(rovingTarget("ArrowLeft", 0, 4, H), 3, "boucle à gauche");
  assert.equal(rovingTarget("ArrowDown", 0, 4, H), null, "onglets horizontaux : ↓ suit son cours (défilement)");
  assert.equal(rovingTarget("ArrowDown", 1, 4, { orientation: "vertical" }), 2);
  assert.equal(rovingTarget("ArrowRight", 1, 4, { orientation: "vertical" }), null);
  assert.equal(rovingTarget("ArrowDown", 1, 4, { orientation: "both" }), 2, "groupe radio : les deux axes");
  assert.equal(rovingTarget("ArrowUp", 1, 4, { orientation: "both" }), 0);
  const off = i => i === 1 || i === 2;
  assert.equal(rovingTarget("ArrowRight", 0, 4, { ...H, disabled: off }), 3, "options désactivées sautées");
  assert.equal(rovingTarget("ArrowLeft", 3, 4, { ...H, disabled: off }), 0);
  assert.equal(rovingTarget("Home", 2, 4, { ...H, disabled: i => i === 0 }), 1);
  assert.equal(rovingTarget("End", 0, 4, { ...H, disabled: i => i === 3 }), 2);
  assert.equal(rovingTarget("ArrowRight", 3, 4, { ...H, loop: false }), null, "sans bouclage, rien au bout");
  assert.equal(rovingTarget("ArrowRight", -1, 4, H), 0, "aucune option active : la première");
  assert.equal(rovingTarget("ArrowLeft", -1, 4, H), 3);
  assert.equal(rovingTarget("ArrowRight", 0, 3, { ...H, disabled: () => true }), null, "tout désactivé");
  assert.equal(rovingTarget("ArrowRight", 0, 0, H), null);
  for (const k of ["Enter", " ", "Tab", "a", "Escape"]) assert.equal(rovingTarget(k, 1, 4, { orientation: "both" }), null, k);
});

test("piège de focus : Tab boucle au premier, Maj+Tab au dernier, le focus revient dans la fenêtre, panneau sans élément", () => {
  const [a, b, c] = ["a", "b", "c"].map(id => ({ id }));
  assert.equal(trapTarget([a, b, c], c, false), a);
  assert.equal(trapTarget([a, b, c], a, true), c);
  assert.equal(trapTarget([a, b, c], b, false), null, "milieu : Tab normal");
  assert.equal(trapTarget([a, b, c], b, true), null);
  assert.equal(trapTarget([a, b, c], { id: "dehors" }, false), a, "focus sorti : ramené au début");
  assert.equal(trapTarget([a, b, c], { id: "dehors" }, true), c);
  assert.equal(trapTarget([], a, false), "container");
  const el = (tag, attrs = {}) => ({ tagName: tag, hasAttribute: k => k in attrs });
  const close = el("BUTTON", { "data-dialog-close": "" }), ok = el("BUTTON"), input = el("INPUT"), auto = el("BUTTON", { autofocus: "" });
  assert.equal(initialTarget([close, ok, input, auto]), auto, "autofocus d'abord");
  assert.equal(initialTarget([close, ok, input]), input, "puis le premier champ");
  assert.equal(initialTarget([close, ok]), ok, "jamais le bouton de fermeture s'il y a mieux");
  assert.equal(initialTarget([close]), close);
  assert.equal(initialTarget([]), "container");
});

// ── primitives rendues ──
test("Segmented : groupe radio, une seule option atteignable par Tab (la choisie), classes .seg / .on pour la manette", () => {
  const opts = [{ value: "a", label: "Alpha" }, { value: "b", label: "Bêta", icon: "flask" }, { value: "c", label: "Gamma", disabled: true }];
  const out = fr(h(P.Segmented, { value: "b", options: opts, label: "Choix", onChange() {} }));
  assert.match(out, /^<div class="seg" role="radiogroup" aria-label="Choix">/);
  const radios = [...out.matchAll(/<button[^>]*role="radio"[^>]*>/g)].map(m => m[0]);
  assert.equal(radios.length, 3);
  assert.deepEqual(radios.map(r => r.match(/tabindex="(-?\d)"/)[1]), ["-1", "0", "-1"]);
  assert.deepEqual(radios.map(r => /aria-checked="true"/.test(r)), [false, true, false]);
  assert.match(radios[1], /class="on"/);
  assert.match(radios[2], /disabled=""/);
  assert.match(out, /<svg[^>]*class="icon icon-flask" focusable="false" aria-hidden="true">/, "icône décorative");
  const none = fr(h(P.Segmented, { value: "zz", options: opts, onChange() {} }));
  assert.deepEqual([...none.matchAll(/tabindex="(-?\d)"/g)].map(m => m[1]), ["0", "-1", "-1"], "rien de choisi : la première reste atteignable");
  assert.equal(C.Seg, P.Segmented, "Seg (pages existantes) = Segmented");
});

test("Tabs / TabPanel : tablist, aria-selected, onglet ↔ panneau reliés par identifiants", () => {
  const items = [{ value: "hair", label: "Cheveux" }, { value: "face", label: "Visage" }];
  const out = fr(h("div", null, h(P.Tabs, { idBase: "lk", value: "face", items, label: "Apparence", onChange() {} }), h(P.TabPanel, { idBase: "lk", value: "face" }, "contenu")));
  assert.match(out, /<div class="tabs" role="tablist" aria-label="Apparence">/);
  const tabs = [...out.matchAll(/<button[^>]*role="tab"[^>]*>/g)].map(m => m[0]);
  assert.equal(tabs.length, 2);
  assert.match(tabs[1], /id="lk-tab-face" aria-controls="lk-panel-face" aria-selected="true" class="tab on" tabindex="0"/);
  assert.match(tabs[0], /aria-selected="false" class="tab" tabindex="-1"/);
  assert.match(out, /<div role="tabpanel" id="lk-panel-face" aria-labelledby="lk-tab-face" tabindex="0" class="tab-panel">contenu<\/div>/);
});

test("Dialog : role=dialog sur le panneau (pas sur le fond), titre relié, bouton Fermer traduit ; Modal = Dialog", () => {
  const out = fr(h(P.Dialog, { title: "Supprimer le compte", onClose() {} }, h("p", null, "Sûr ?")));
  assert.match(out, /^<div class="modal-back">/, "fond sans rôle");
  const panel = out.match(/<div class="card elevated modal" role="dialog" aria-modal="true" aria-labelledby="([^"]+)" tabindex="-1">/);
  assert.ok(panel, "panneau modal");
  assert.match(out, new RegExp(`<h2 id="${panel[1]}" class="h2">Supprimer le compte</h2>`));
  assert.match(out, /<button type="button" class="btn icon subtle small" aria-label="Fermer" title="Fermer" data-dialog-close="">/);
  assert.match(en(h(P.Dialog, { title: "X", onClose() {} })), /aria-label="Close"/);
  const untitled = fr(h(P.Dialog, { label: "Choix" }, "…"));
  assert.match(untitled, /role="dialog" aria-modal="true" aria-label="Choix"/);
  assert.doesNotMatch(untitled, /data-dialog-close/, "sans onClose : pas de bouton de fermeture");
  assert.equal(C.Modal, P.Dialog);
});

test("Button, IconButton, Chip, Tooltip, Progress, LevelBadge, TableWrap, SectionHeader : sémantique et jetons", () => {
  assert.equal(html(h(P.Button, { variant: "primary", icon: "play" }, "Jouer")), '<button type="button" class="btn primary"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="icon icon-play" focusable="false" aria-hidden="true"><path fill="currentColor" stroke="none" d="M8 5.2v13.6L18.8 12 8 5.2Z"></path></svg><span class="btn-label">Jouer</span></button>');
  assert.match(html(h(P.Button, { href: "#/arena", size: "sm" }, "Arène")), /^<a class="btn ghost small" href="#\/arena">/, "lien réel");
  assert.match(html(h(P.Button, { size: "lg", block: true, type: "submit" }, "OK")), /^<button type="submit" class="btn ghost big block">/);
  const ib = html(h(P.IconButton, { icon: "settings", label: "Réglages" }));
  assert.match(ib, /^<button type="button" class="btn icon ghost" aria-label="Réglages" title="Réglages">/);
  assert.match(html(h(P.Chip, { tone: "lime", icon: "flame" }, "3 j")), /^<span class="chip" style="--tone:var\(--lime\)">/);
  assert.match(html(h(P.Chip, { tone: "#123456" }, "x")), /style="--tone:#123456"/);
  const tip = html(h(P.Tooltip, { content: "Aide" }, h("button", null, "?")));
  const id = tip.match(/aria-describedby="([^"]+)"/)[1];
  assert.match(tip, new RegExp(`<span role="tooltip" id="${id}" class="tip-bubble">Aide</span>`));
  const pr = html(h(P.Progress, { value: 150, max: 100, label: "XP" }));
  assert.match(pr, /role="progressbar" aria-label="XP" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100"/, "borné au maximum");
  assert.match(pr, /--p:100\.00%/);
  assert.match(html(h(P.Progress, { value: -5, label: "XP" })), /aria-valuenow="0"/);
  assert.match(html(h(P.Progress, { value: 1, max: 4, showValue: true })), /--p:25\.00%[\s\S]*<span class="progress-value num">25%<\/span>/);
  assert.match(fr(h(P.LevelBadge, { level: 7 })), /role="img" aria-label="Niveau 7"/);
  assert.match(en(h(P.LevelBadge, { level: 12.8, size: "lg" })), /class="level-badge lg"[^>]*aria-label="Level 12"/);
  assert.match(html(h(P.TableWrap, { label: "Classement" }, h("table"))), /^<div class="table-wrap" role="region" aria-label="Classement" tabindex="0">/);
  assert.equal(html(h(P.TableWrap, null, "t")), '<div class="table-wrap">t</div>');
  const sh = html(h(P.SectionHeader, { kicker: "Défis", icon: "target", tone: "gold", title: "Aujourd'hui", action: h("a", { href: "#/" }, "Tout") }));
  assert.match(sh, /<div class="kicker" style="color:var\(--gold\)"><svg[^>]*icon-target[\s\S]*Défis<\/div><h2 class="h2">Aujourd&#x27;hui<\/h2>/);
});

test("StatBar et Avatar : couleurs en color-mix() via variables CSS (plus de concaténation hexadécimale)", () => {
  for (const [v, tone] of [[85, "var(--lime)"], [70, "var(--cyan)"], [40, "var(--coral)"]]) {
    const out = fr(h(C.StatBar, { label: "Vitesse", value: v }));
    assert.match(out, new RegExp(`class="statbar" style="--tone:${tone.replace(/[()]/g, "\\$&")}"`));
    assert.doesNotMatch(out, /#[0-9a-f]{6}[0-9a-f]{2}|linear-gradient/i, "dégradé dans la feuille de style, pas en ligne");
  }
  assert.match(fr(h(C.StatBar, { label: "x", value: 50, color: "var(--gold)" })), /--tone:var\(--gold\)/);
  assert.match(fr(h(C.StatBar, { label: "x", value: 50, color: "gold" })), /--tone:var\(--gold\)/);
  const av = html(h(C.Avatar, { player: { nom: "Marie", numero: 7, color: "#FF00E5" }, size: 50 }));
  assert.match(av, /class="avatar" style="--pc:#FF00E5;--ring:#FF00E5;--size:50px"/);
  const css = readFileSync(path.join(ROOT, "src", "styles.css"), "utf8");
  assert.match(css, /\.statbar \.fill \{[^}]*color-mix\(in srgb, var\(--tone\)/);
  assert.match(css, /\.avatar \{[^}]*color-mix\(in srgb, var\(--pc\)/);
});

// ── icônes ──
test("icônes : chaque icône est un SVG 24 × 24 décoratif (ou titré), tracés valides, nom inconnu → rien", () => {
  assert.ok(I.ICON_NAMES.length >= 60);
  for (const name of I.ICON_NAMES) {
    const out = html(h(I.Icon, { name }));
    assert.match(out, new RegExp(`^<svg viewBox="0 0 24 24"[^>]*class="icon icon-${name}" focusable="false" aria-hidden="true">`), name);
    assert.ok((out.match(/<(path|circle|ellipse|rect)\b/g) || []).length >= 1, name);
    for (const d of out.matchAll(/ d="([^"]*)"/g)) assert.match(d[1], /^[MLHVCSQTAZmlhvcsqtaz0-9 .,-]+$/, `${name} : tracé`);
    assert.doesNotMatch(out, /NaN|undefined/, name);
  }
  const titled = html(h(I.Icon, { name: "trophy", label: "Classement", size: 32 }));
  assert.match(titled, /width="32" height="32" role="img" aria-label="Classement"><title>Classement<\/title>/);
  assert.equal(html(h(I.Icon, { name: "toString" })), "", "nom hors liste (prototype) → rien");
  assert.equal(html(h(I.Icon, { name: "inexistant" })), "");
});

test("icônes des caméras, des commandes et des types de power-up : toutes définies, aucun emoji", async () => {
  const { CAM_ICONS } = await vite.ssrLoadModule("/src/ui/CamBar.jsx");
  const { TYPE_ICON } = await vite.ssrLoadModule("/src/ui/LoadoutPicker.jsx");
  for (const [k, n] of [...Object.entries(CAM_ICONS), ...Object.entries(ControlsPanel.ACTION_ICONS), ...Object.entries(TYPE_ICON)]) assert.ok(I.ICON_NAMES.includes(n), `${k} → ${n}`);
  const bar = fr(h(CamBar, { mode: "tv", slots: [], onMode() {}, onFollow() {}, onZoom() {}, onFullscreen() {}, fullscreen: false }));
  assert.equal((bar.match(/<svg/g) || []).length, Object.keys(CAM_ICONS).length + 3, "7 caméras + zoom ± + plein écran");
  assert.doesNotMatch(bar.replace(/<[^>]+>/g, ""), EMOJI, "barre de caméras sans emoji");
  assert.match(bar, /aria-pressed="true"[^>]*><svg[^>]*icon-tv/);
  const lo = fr(h(LoadoutPicker, { charId: "roland", value: null, onChange() {} }));
  assert.ok((lo.match(/<span class="lo-type"><svg/g) || []).length === 4, "type de chaque power-up en icône");
  for (const m of lo.matchAll(/<span class="lo-(?:type|key)">([\s\S]*?)<\/span>/g)) assert.doesNotMatch(m[1].replace(/<[^>]+>/g, ""), EMOJI);
});

// ── pages réelles ──
const kickers = out => [...out.matchAll(/<(?:div|span) class="kicker[^"]*"[^>]*>([\s\S]*?)<\/(?:div|span)>/g)].map(m => m[1]);
const textOf = s => s.replace(/<[^>]+>/g, "");
test("pages : en-tête, navigation, surtitres, cartes de mode et commandes sans emoji ; icônes SVG à la place", () => {
  const home = page("#/");
  const header = home.match(/<header class="header">([\s\S]*?)<\/header>/)[1];
  assert.doesNotMatch(textOf(header), EMOJI, "en-tête");
  const nav = header.match(/<nav class="nav"[^>]*>([\s\S]*?)<\/nav>/)[1];
  const links = [...nav.matchAll(/<a href="#[^"]*" class="nav-link[^"]*"[^>]*>([\s\S]*?)<\/a>/g)].map(m => m[1]);
  assert.equal(links.length, 9, "9 rubriques, en liens");
  for (const l of links) assert.match(l, /^<svg[^>]*aria-hidden="true"/, "une icône par rubrique");
  assert.match(nav, /class="nav-link pri-2 active" aria-current="page"><svg[^>]*icon-home/);
  assert.match(header, /aria-label="Réglages" title="Réglages"><svg[^>]*icon-settings/);
  const modes = [...home.matchAll(/<div class="poster-kicker">([\s\S]*?)<\/div>/g)].map(m => m[1]);
  assert.equal(modes.length, 2, "deux affiches de mode");
  for (const m of modes) { assert.match(m, /^<svg/); assert.doesNotMatch(textOf(m), EMOJI); }
  for (const hash of ["#/", "#/manager", "#/arena", "#/help", "#/settings", "#/powerups", "#/club", "#/leaderboard", "#/manager/season", "#/account"]) {
    const out = page(hash);
    const ks = kickers(out);
    if (["#/", "#/manager", "#/arena", "#/help", "#/settings"].includes(hash)) assert.ok(ks.length >= 3, `${hash} : surtitres`);
    for (const k of ks) assert.doesNotMatch(textOf(k), EMOJI, `${hash} : surtitre « ${textOf(k)} »`);
    for (const t of out.matchAll(/<h1 class="h1[^"]*">([\s\S]*?)<\/h1>/g)) assert.doesNotMatch(textOf(t[1]), EMOJI, `${hash} : titre`);
  }
  const settings = page("#/settings");
  const bind = settings.match(/<table class="table bind-table">([\s\S]*?)<\/table>/)[1];
  for (const cell of bind.matchAll(/<span class="bind-action">([\s\S]*?)<\/span><\/td>/g)) { assert.match(cell[1], /<svg/); assert.doesNotMatch(textOf(cell[1]), EMOJI); }
  assert.match(settings, /<div class="table-wrap">/, "tableau des commandes défilant dans son cadre");
  const lb = page("#/leaderboard");
  assert.match(lb, /role="radio" aria-checked="true" class="on" tabindex="0"><svg[^>]*icon-flask/);
});

test("anglais : mêmes icônes, libellés traduits (fermeture de fenêtre, badge de niveau)", () => {
  store.clear(); store.set("ll.lang", "en"); location.hash = "#/settings";
  const out = html(h(App));
  assert.match(out, /aria-label="Settings" title="Settings"><svg/);
  for (const k of kickers(out)) assert.doesNotMatch(textOf(k), EMOJI);
  store.clear();
});
