// W-045 — Accessibilité visuelle : contraste WCAG, simulation des daltonismes et couleur de secours d'équipe (pures),
// motifs d'équipe (anneau pointillé 3D, carrés sur la mini-carte), taille du texte 100 / 115 / 130 % (rem), jetons de
// couleur du texte secondaire ≥ 4,5:1, option désactivée par défaut sans aucun effet ; rendu réel (Vite + react-dom).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import * as THREE from "three";
import { parseHex, toHex, relLuminance, contrastRatio, composite, contrastTarget, simulateCvd, colorDistance, minVisionDistance, confusable, fallbackColor, teamColors, adaptTeams, patternOf, TEAM_MIN_DISTANCE, FALLBACK_PALETTE, CVD_TYPES } from "../shared/colors.js";
import { CLUB_COLORS, COLOR_UNLOCKS } from "../shared/data/content.js";
import { TEXT_SCALES, textScaleOf, colorBlindOn, applyTextScale } from "../src/ui/a11yPrefs.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

// ── contraste ──
test("contraste WCAG : luminance, ratios de référence, composition sur un fond, seuils texte / grand texte", () => {
  assert.deepEqual(parseHex("#0af"), [0, 170, 255]); assert.equal(parseHex("rouge"), null); assert.equal(toHex([0, 170, 255]), "#00aaff");
  assert.equal(relLuminance("#000000"), 0); assert.equal(relLuminance("#ffffff"), 1);
  assert.equal(contrastRatio("#000", "#fff"), 21); assert.equal(contrastRatio("#123456", "#123456"), 1);
  assert.equal(contrastRatio("#777777", "#ffffff").toFixed(2), "4.48", "valeur de référence WebAIM");
  assert.equal(contrastRatio("#fff", "#000"), contrastRatio("#000", "#fff"), "symétrique");
  assert.deepEqual(composite([255, 255, 255, 0.5], [0, 0, 0]), [127.5, 127.5, 127.5]);
  assert.equal(contrastTarget(16, 400), 4.5); assert.equal(contrastTarget(24, 400), 3); assert.equal(contrastTarget(19, 700), 3); assert.equal(contrastTarget(19, 400), 4.5);
});

test("jetons de texte (styles.css) : texte, secondaire et atténué ≥ 4,5:1 sur le fond et sur le verre des cartes", () => {
  const css = readFileSync(path.join(ROOT, "src/styles.css"), "utf8");
  const tok = n => css.match(new RegExp(`--${n}:\\s*([^;]+);`))[1].trim();
  const bg = tok("bg"), rgba = s => s.match(/rgba\(([^)]+)\)/)[1].split(",").map(Number);
  const bgRgb = parseHex(bg);
  const glass = toHex(composite(rgba(tok("glass-strong")), bgRgb)), glassSoft = toHex(composite(rgba(tok("glass")), bgRgb));
  for (const name of ["text", "muted", "faint"]) for (const [where, back] of [["fond", bg], ["verre", glass], ["verre léger", glassSoft]]) {
    const r = contrastRatio(tok(name), back);
    assert.ok(r >= 4.5, `--${name} sur ${where} : ${r.toFixed(2)}:1`);
  }
});

// ── daltonismes ──
test("simulation des daltonismes : gris inchangés, rouge et vert de même clarté confondus (deutéranope, protanope), pas en vision normale", () => {
  assert.deepEqual(CVD_TYPES, ["protan", "deutan", "tritan"]);
  for (const t of CVD_TYPES) for (const g of ["#000000", "#808080", "#ffffff"]) assert.ok(colorDistance(simulateCvd(g, t), g) < 0.01, `${t} ${g}`);
  const red = "#d62728", green = "#2ca02c";
  assert.ok(colorDistance(red, green) > 0.3, "vision normale : très différents");
  assert.ok(colorDistance(simulateCvd(red, "deutan"), simulateCvd(green, "deutan")) < 0.06, "deutéranope : confondus");
  assert.ok(colorDistance(simulateCvd(red, "protan"), simulateCvd(green, "protan")) < 0.25);
  assert.equal(confusable(red, green), true);
  assert.equal(confusable("#00F0FF", "#FF00E5"), false, "couleurs par défaut de l'Arène : distinctes");
  assert.equal(confusable("#0072B2", "#E69F00"), false, "bleu / orange (paire sûre)");
  assert.ok(minVisionDistance("#ff0000", "#ff0000") === 0);
});

test("couleur de secours : toujours distincte de l'équipe 1 dans les trois visions (nuancier entier et couleurs de club)", () => {
  let worst = Infinity;
  for (let r = 0; r < 256; r += 51) for (let g = 0; g < 256; g += 51) for (let b = 0; b < 256; b += 51) {
    const home = toHex([r, g, b]); const f = fallbackColor(home);
    assert.ok(FALLBACK_PALETTE.includes(f)); worst = Math.min(worst, minVisionDistance(f, home));
  }
  assert.ok(worst >= TEAM_MIN_DISTANCE, `pire écart ${worst.toFixed(3)}`);
  const clubs = [...CLUB_COLORS, ...COLOR_UNLOCKS.map(u => u.color)];
  for (const a of clubs) for (const b of clubs) {
    const { colors } = teamColors([a, b], true);
    assert.ok(!confusable(colors[0], colors[1]), `${a} / ${b} → ${colors}`);
    assert.equal(colors[0], a, "l'équipe 1 garde sa couleur");
  }
});

test("option désactivée (par défaut) : couleurs et objets d'équipe strictement inchangés ; activée : seule l'équipe 2 change, et seulement si nécessaire", () => {
  const same = ["#d62728", "#2ca02c"];
  assert.deepEqual(teamColors(same, false), { colors: same, changed: false });
  assert.deepEqual(teamColors(same, undefined), { colors: same, changed: false });
  const on = teamColors(same, true);
  assert.equal(on.changed, true); assert.equal(on.colors[0], "#d62728"); assert.notEqual(on.colors[1], "#2ca02c");
  assert.deepEqual(teamColors(["#00F0FF", "#FF00E5"], true), { colors: ["#00F0FF", "#FF00E5"], changed: false }, "déjà distinctes : rien ne change");
  assert.deepEqual(teamColors(["pas une couleur", "#2ca02c"], true).changed, false);
  const teams = [{ name: "A", color: "#B8FF00" }, { name: "B", color: "#39FF14" }];
  assert.equal(adaptTeams(teams, false), teams, "même tableau : aucun nouveau rendu");
  const t2 = adaptTeams(teams, true);
  assert.notEqual(t2, teams); assert.equal(teams[1].color, "#39FF14", "entrée jamais modifiée");
  assert.equal(t2[0].color, "#B8FF00"); assert.equal(t2[1].name, "B"); assert.ok(!confusable(t2[0].color, t2[1].color));
  assert.equal(colorBlindOn({}), false); assert.equal(colorBlindOn({ colorBlind: true }), true); assert.equal(colorBlindOn({ colorBlind: "true" }), false);
  assert.deepEqual([patternOf(0).ring, patternOf(1).ring, patternOf(0).marker, patternOf(1).marker], ["solid", "dashed", "circle", "square"]);
});

// ── taille du texte ──
test("taille du texte : 100 / 115 / 130 %, valeurs inconnues ignorées, aucune propriété posée à 100 % (rendu inchangé)", () => {
  assert.deepEqual(TEXT_SCALES, [1, 1.15, 1.3]);
  assert.equal(textScaleOf({}), 1); assert.equal(textScaleOf({ textScale: 1.3 }), 1.3); assert.equal(textScaleOf({ textScale: "1.15" }), 1.15); assert.equal(textScaleOf({ textScale: 3 }), 1);
  const props = new Map(), cls = new Set();
  const root = { style: { setProperty: (k, v) => props.set(k, v), removeProperty: k => props.delete(k) }, classList: { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)) } };
  applyTextScale(root, 1.3); assert.equal(props.get("--text-scale"), "1.3"); assert.ok(cls.has("text-scaled"));
  applyTextScale(root, 1); assert.equal(props.has("--text-scale"), false); assert.ok(!cls.has("text-scaled"));
  applyTextScale(null, 1.3); // sans document : sans erreur
  const css = readFileSync(path.join(ROOT, "src/styles.css"), "utf8");
  assert.match(css, /html \{ font-size: calc\(100% \* var\(--text-scale, 1\)\);/, "toute l'interface suit la taille de base (rem)");
  // plus aucune taille de police en pixels dans les feuilles de l'interface (les tailles suivent le réglage)
  for (const f of ["src/styles.css", "src/ui/fonts.css", "src/ui/logo.css"]) {
    const src = readFileSync(path.join(ROOT, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const px = [...src.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g), ...src.matchAll(/font:\s*(?:\d{3}\s+)?(\d+(?:\.\d+)?)px/g)].map(m => m[0]);
    assert.deepEqual(px, [], f);
  }
});

// ── motifs d'équipe en 3D (calque instancié) ──
function fakeCanvas() {
  const calls = { arc: 0, fill: 0 };
  const ctx = new Proxy({ calls }, { get: (o, k) => (k in o ? o[k] : k === "createRadialGradient" ? () => ({ addColorStop() {} }) : k === "arc" ? () => { calls.arc++; } : k === "fill" ? () => { calls.fill++; } : () => {}), set: () => true });
  return { width: 128, height: 128, style: {}, getContext: () => ctx, ctx };
}
test("anneau pointillé de l'équipe 2 : 12 tirets, placé sous chaque joueur de l'équipe 2 au début du rendu, anneau plein masqué ; libération propre", async () => {
  globalThis.document ??= { createElement: () => fakeCanvas() };
  const { drawDashedMarker, createTeamPatternMarkers, DASHES } = await import("../src/three/visual/teamPatterns.js");
  const cv = fakeCanvas(); drawDashedMarker(cv, true);
  assert.equal(DASHES, 12); assert.equal(cv.ctx.calls.fill, DASHES, "12 tirets pleins"); assert.equal(cv.ctx.calls.arc, DASHES * 2);
  const scene = new THREE.Scene(); const before = scene.onBeforeRender; let prevCalls = 0; scene.onBeforeRender = () => { prevCalls++; };
  const markers = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial(), 10);
  const one = new THREE.Matrix4().makeScale(1.15, 1, 1.15);
  for (let i = 0; i < 10; i++) markers.setMatrixAt(i, one);
  const overlays = { blob: true, markers };
  const avatars = Array.from({ length: 10 }, (_, i) => ({ slot: i, team: i < 5 ? 0 : 1, group: { position: new THREE.Vector3(i, 0, -i) } }));
  const slots = avatars.map(a => ({ slot: a.slot, team: a.team }));
  const teams = [{ color: "#d62728" }, { color: "#ffb000" }];
  const p = createTeamPatternMarkers({ max: 10, overlays, scene, source: () => ({ avatars, slots, teams }) });
  assert.ok(scene.getObjectByName("teamPatternMarkers"), "calque ajouté à la scène");
  scene.onBeforeRender(null, scene, null, null); // début d'un rendu
  assert.equal(prevCalls, 1, "crochet existant conservé");
  assert.equal(p.shown, 5);
  const m = new THREE.Matrix4(), pos = new THREE.Vector3(), sc = new THREE.Vector3();
  for (let i = 0; i < 10; i++) {
    p.mesh.getMatrixAt(i, m); sc.setFromMatrixScale(m); pos.setFromMatrixPosition(m);
    markers.getMatrixAt(i, m); const plain = new THREE.Vector3().setFromMatrixScale(m).x;
    if (i < 5) { assert.equal(sc.x, 0, `équipe 1 #${i} : pas de pointillés`); assert.ok(plain > 1, "anneau plein gardé"); }
    else { assert.ok(sc.x > 1 && Math.abs(pos.x - i) < 1e-6 && Math.abs(pos.z + i) < 1e-6, `équipe 2 #${i} sous le joueur`); assert.equal(plain, 0, "anneau plein masqué"); }
  }
  const col = new THREE.Color(); p.mesh.getColorAt(7, col); assert.equal("#" + col.getHexString(), "#ffb000", "couleur de l'équipe 2");
  overlays.blob = false; scene.onBeforeRender(null, scene, null, null); assert.equal(p.blob, false, "suit l'ombre douce du calque plein");
  p.dispose();
  assert.equal(scene.getObjectByName("teamPatternMarkers"), undefined);
  scene.onBeforeRender(); assert.equal(prevCalls, 3, "crochet d'origine rendu");
  scene.onBeforeRender = before;
});

// ── rendu réel ──
const cacheDir = mkdtempSync(path.join(tmpdir(), "pss-vite-a11y-"));
let vite, Settings, AG, I18nProvider, SessionProvider, ToastProvider;
const store = new Map();
const storage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear(), key: i => [...store.keys()][i] ?? null, get length() { return store.size; } };
before(async () => {
  Object.assign(globalThis, {
    window: globalThis, localStorage: storage, sessionStorage: storage, addEventListener() {}, removeEventListener() {},
    location: { hash: "#/settings", href: "http://localhost/#/settings", protocol: "http:", host: "localhost", origin: "http://localhost", pathname: "/" },
    matchMedia: q => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }),
  });
  vite = await createServer({ root: ROOT, configFile: false, cacheDir, logLevel: "error", appType: "custom", server: { middlewareMode: true, hmr: false, watch: null, ws: false }, optimizeDeps: { noDiscovery: true, include: [] } });
  Settings = (await vite.ssrLoadModule("/src/pages/Settings.jsx")).default;
  AG = await vite.ssrLoadModule("/src/pages/arena/ArenaGame.jsx");
  ({ I18nProvider } = await vite.ssrLoadModule("/src/i18n/index.jsx"));
  ({ SessionProvider } = await vite.ssrLoadModule("/src/store/session.jsx"));
  ({ ToastProvider } = await vite.ssrLoadModule("/src/ui/components.jsx"));
});
after(async () => { await vite?.close(); rmSync(cacheDir, { recursive: true, force: true }); });
const settingsPage = () => renderToStaticMarkup(h(SessionProvider, null, h(I18nProvider, null, h(ToastProvider, null, h(Settings, {})))));

test("réglages : carte Accessibilité (taille du texte 100/115/130 %, daltonisme désactivé par défaut) relue depuis ll.settings, FR / EN", () => {
  store.clear();
  let card = settingsPage(); card = card.slice(card.indexOf('id="settings-a11y"'), card.indexOf('id="settings-a11y"') + 4000);
  assert.match(card, /Accessibilité/); assert.match(card, /data-name="textScale"/);
  assert.match(card, />100 %<\/button><button[^>]*>115 %<\/button><button[^>]*>130 %<\/button>/);
  assert.match(card, /aria-checked="true" class="on" tabindex="0">100 %/, "100 % par défaut");
  assert.match(card, /<input type="checkbox" name="colorBlind"\/>/, "daltonisme désactivé par défaut");
  store.set("ll.settings", JSON.stringify({ textScale: 1.3, colorBlind: true })); store.set("ll.lang", "en");
  card = settingsPage(); card = card.slice(card.indexOf('id="settings-a11y"'), card.indexOf('id="settings-a11y"') + 4000);
  assert.match(card, /Accessibility/); assert.match(card, /Colour-blind friendly team colours/);
  assert.match(card, /aria-checked="true" class="on" tabindex="0">130 %/); assert.match(card, /name="colorBlind" checked=""/);
  store.clear();
});

test("mini-carte : ronds pour tous sans l'option ; avec l'option, l'équipe 2 en carrés (équipe 1 en ronds)", () => {
  const hud = { players: Array.from({ length: 10 }, (_, i) => ({ x: i - 5, z: 0 })), ball: [0, 0] };
  const slots = Array.from({ length: 10 }, (_, i) => ({ slot: i, team: i < 5 ? 0 : 1 }));
  const teams = [{ color: "#d62728" }, { color: "#ffb000" }];
  const off = renderToStaticMarkup(h(AG.MiniMap, { hud, slots, teams, mySlot: 2 }));
  assert.equal((off.match(/class="mm-dot"/g) || []).length, 10); assert.doesNotMatch(off, /mm-square|patterned/);
  const on = renderToStaticMarkup(h(AG.MiniMap, { hud, slots, teams, mySlot: 7, patterns: true }));
  assert.match(on, /class="minimap patterned"/);
  assert.equal((on.match(/class="mm-dot"/g) || []).length, 5); assert.equal((on.match(/class="mm-square"/g) || []).length, 5);
  assert.match(on, /<rect class="mm-square"[^>]*fill="#ffb000" stroke="#fff" stroke-width="2"/, "mon joueur (équipe 2) : carré cerclé de blanc");
});
