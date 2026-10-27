// W-044 — Commandes tactiles repensées : joystick flottant (moitié gauche, suit le pouce), boutons contextuels identiques
// au clavier (Tir → Tacle / Plongeon, Passe maintenue → Pressing), tailles S / M / L (≥ 56 px en M) sans chevauchement
// sur un téléphone en paysage, vibration facultative, passe maintenue transmise au jeu (passHeld), rendu réel des
// commandes et du réglage (Vite + react-dom/server), FR / EN.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { TOUCH_SIZES, TOUCH_SIZE_IDS, touchSizeOf, touchVibrateOn, stickVector, stickOrigin, inStickZone, STICK_DEAD, STICK_FULL, touchContext, touchButtons, touchLayout, clusterBox, buzz, TOP_RESERVE, EDGE_MARGIN } from "../src/pages/arena/touchModel.js";
import { createInput } from "../src/three/input.js";
import { makeRng } from "../shared/rng.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

// ── tailles ──
test("tailles S / M / L : boutons ≥ 56 px en M, croissantes, réglage inconnu → M", () => {
  assert.deepEqual(TOUCH_SIZE_IDS, ["S", "M", "L"]);
  assert.ok(TOUCH_SIZES.M.btn >= 56 && TOUCH_SIZES.M.main >= 56, "M ≥ 56 px");
  for (const k of ["btn", "main", "stick"]) assert.ok(TOUCH_SIZES.S[k] < TOUCH_SIZES.M[k] && TOUCH_SIZES.M[k] < TOUCH_SIZES.L[k], k);
  assert.equal(touchSizeOf({}), "M"); assert.equal(touchSizeOf({ touchSize: "L" }), "L"); assert.equal(touchSizeOf({ touchSize: "XXL" }), "M"); assert.equal(touchSizeOf({ touchSize: "__proto__" }), "M");
  assert.equal(touchVibrateOn({}), true, "vibration par défaut"); assert.equal(touchVibrateOn({ touchVibrate: false }), false);
  assert.equal(touchVibrateOn({}, true), false, "effets réduits : pas de vibration");
});

// ── joystick flottant ──
test("joystick : vers le haut = avant, zone morte, amplitude ≤ 1, la base suit le pouce au-delà du rayon", () => {
  const up = stickVector(100, 300, 100, 240, 60);
  assert.equal(up.mz, 1); assert.equal(up.mx, 0); assert.equal(up.mag, 1);
  const right = stickVector(100, 300, 160, 300, 60); assert.equal(right.mx, 1); assert.equal(right.mz, 0);
  const small = stickVector(100, 300, 104, 302, 60); assert.deepEqual([small.mx, small.mz, small.mag], [0, 0, 0], "zone morte");
  const justOut = stickVector(100, 300, 100, 300 - 60 * (STICK_DEAD + 0.01), 60); assert.ok(justOut.mz > 0 && justOut.mz < 0.05, "pas de saut au seuil");
  const far = stickVector(100, 300, 400, 300, 60);
  assert.equal(far.mx, 1); assert.deepEqual([far.ox, far.oy], [340, 300], "la base est ramenée sous le pouce (rayon)"); assert.equal(far.dx, 60);
  assert.equal(stickVector(100, 300, 100, 300 - 60 * STICK_FULL, 60).mz, 1, "pleine vitesse à 85 % du rayon");
  assert.ok(stickVector(100, 300, 100, 260, 70).mz > 0.55, "40 px sur un joystick M : franchement en marche");
  // base au repos : s'y poser l'utilise comme un joystick fixe ; ailleurs, il apparaît sous le pouce
  assert.deepEqual(stickOrigin(110, 290, { x: 100, y: 300 }, 70), { x: 100, y: 300 });
  assert.deepEqual(stickOrigin(300, 200, { x: 100, y: 300 }, 70), { x: 300, y: 200 });
  assert.deepEqual(stickOrigin(300, 200, null, 70), { x: 300, y: 200 }, "base déjà déplacée : flottant");
  const rnd = makeRng(7);
  for (let i = 0; i < 500; i++) {
    const v = stickVector(200, 200, rnd() * 600, rnd() * 600, 20 + rnd() * 80);
    assert.ok(Math.hypot(v.mx, v.mz) <= 1.0015 && v.mag <= 1 && Math.hypot(v.dx, v.dy) <= 100.001, JSON.stringify(v));
  }
});

test("zone du joystick : moitié gauche, sous la rangée du haut ; la moitié droite reste aux boutons", () => {
  assert.equal(inStickZone(100, 300, 844, 390), true);
  assert.equal(inStickZone(421, 300, 844, 390), true); assert.equal(inStickZone(423, 300, 844, 390), false, "moitié droite");
  assert.equal(inStickZone(100, 40, 844, 390), false, "bandeau du haut (menu, caméra, score)");
  assert.equal(inStickZone(100, TOP_RESERVE + 1, 844, 390), true);
});

// ── boutons contextuels ──
const slots = Array.from({ length: 10 }, (_, i) => ({ slot: i, team: i < 5 ? 0 : 1 }));
const hud = (o = {}) => ({ phase: "play", owner: -1, me: { hasBall: false }, ...o });
test("contexte : adversaire au ballon en jeu → défense ; gardien sans le ballon → plongeon (même règle que la vue) ; touches contextuelles coupées → rien", () => {
  assert.deepEqual(touchContext({ hud: hud({ owner: 7 }), slots, mySlot: 2 }), { defending: true, keeper: false, hasBall: false });
  assert.deepEqual(touchContext({ hud: hud({ owner: 3 }), slots, mySlot: 2 }), { defending: false, keeper: false, hasBall: false }, "coéquipier au ballon");
  assert.equal(touchContext({ hud: hud({ owner: 7, phase: "kickoff" }), slots, mySlot: 2 }).defending, false, "hors jeu courant");
  assert.equal(touchContext({ hud: hud({ owner: 2, me: { hasBall: true } }), slots, mySlot: 2 }).defending, false);
  assert.equal(touchContext({ hud: hud({ owner: 7 }), slots, mySlot: 2, contextKeys: false }).defending, false);
  assert.equal(touchContext({ hud: hud({ owner: 3 }), slots, mySlot: 0 }).keeper, true, "gardien en jeu : Tir = plongeon (gkDive)");
  assert.equal(touchContext({ hud: hud({ phase: "setpiece", sp: { k: "penalty", tm: 1 } }), slots, mySlot: 0 }).keeper, true, "penalty adverse");
  assert.equal(touchContext({ hud: hud({ phase: "setpiece", sp: { k: "penalty", tm: 0 } }), slots, mySlot: 0 }).keeper, false, "penalty pour nous");
  assert.equal(touchContext({ hud: null, slots, mySlot: 2 }).defending, false);
});

test("boutons : Tir → Tacle / Plongeon, Passe → Pressing (maintenue, passHold), dédiés sans touches contextuelles, power-ups et changement", () => {
  const ids = l => l.map(b => b.id);
  const base = touchButtons({});
  assert.deepEqual(ids(base), ["shoot", "pass", "lob", "sprint", "skill", "call"]);
  const shoot = base[0], pass = base[1];
  assert.equal(shoot.label, "touch.shoot"); assert.equal(shoot.hold, true); assert.equal(shoot.main, true); assert.ok(!shoot.swapped);
  assert.equal(pass.label, "touch.pass"); assert.equal(pass.hold, true); assert.equal(pass.holdAs, "passHold");
  const def = touchButtons({ ctx: { defending: true } });
  assert.equal(def[0].label, "touch.tackle"); assert.equal(def[0].act, "shoot", "même action que le clavier : le tir déclenche le tacle"); assert.equal(def[0].swapped, true);
  assert.equal(def[1].label, "touch.press"); assert.equal(def[1].act, "pass"); assert.equal(def[1].swapped, true);
  assert.equal(touchButtons({ ctx: { keeper: true } })[0].label, "touch.dive");
  const noCtx = touchButtons({ contextKeys: false, ctx: { defending: true } });
  assert.deepEqual(ids(noCtx).slice(-2), ["tackle", "press"]); assert.equal(noCtx[0].label, "touch.tackle", "libellé selon le contexte transmis");
  const full = touchButtons({ canSwitch: true, pus: 2 });
  assert.deepEqual(ids(full).slice(-3), ["pu1", "pu2", "switch"]);
  assert.equal(touchButtons({ pus: 9 }).filter(b => b.pu != null).length, 2, "2 power-ups au plus");
});

test("disposition : aucun chevauchement, ≥ 56 px en M, la grappe tient sous le bandeau du haut et dans la moitié droite (téléphones en paysage, tablettes)", () => {
  const overlap = (a, b) => a.x < b.x + b.d && b.x < a.x + a.d && a.y < b.y + b.d && b.y < a.y + a.d;
  for (const contextKeys of [true, false]) for (const size of TOUCH_SIZE_IDS) for (const height of [320, 360, 375, 390, 414, 600, 768, 1024]) {
    const buttons = touchButtons({ contextKeys, canSwitch: true, pus: 2 });
    const { cells, shape } = touchLayout({ buttons, size, height });
    assert.equal(cells.length, buttons.length);
    for (let i = 0; i < cells.length; i++) for (let j = i + 1; j < cells.length; j++) assert.ok(!overlap(cells[i], cells[j]), `${size} ${height} ${cells[i].id}/${cells[j].id}`);
    if (size === "M") for (const c of cells) assert.ok(c.d >= 56, `${c.id} ${c.d}px`);
    const box = clusterBox(cells);
    if (height >= 360) assert.ok(height - box.h >= TOP_RESERVE, `${size} ${height} : la grappe (${box.h}px) passe sous le bandeau`);
    if (height >= 360) assert.equal(shape, "tall");
    if (contextKeys && height >= 360) for (const width of [640, 740, 844, 896, 1024]) assert.ok(box.w <= width / 2, `${size} ${width}px : grappe dans la moitié droite`);
  }
  // plus petit qu'un téléphone courant : grappe large (2 rangées) au lieu de passer sous le bandeau
  assert.equal(touchLayout({ buttons: touchButtons({ canSwitch: true, pus: 2 }), size: "L", height: 300 }).shape, "wide");
  assert.equal(EDGE_MARGIN, 16);
});

test("vibration : courte au toucher (plus marquée pour le bouton principal), coupée par le réglage, sans erreur si non prise en charge", () => {
  const calls = []; const nav = { vibrate: ms => { calls.push(ms); return true; } };
  assert.equal(buzz(nav, "tap", true), true); assert.equal(buzz(nav, "strong", true), true);
  assert.deepEqual(calls, [12, 22]);
  assert.equal(buzz(nav, "tap", false), false); assert.equal(calls.length, 2);
  assert.equal(buzz({}, "tap", true), false); assert.equal(buzz(null, "tap", true), false);
  assert.equal(buzz({ vibrate() { throw new Error("bloqué"); } }, "tap", true), false);
});

// ── entrée : passe maintenue au toucher (pressing contextuel) ──
class Target { constructor() { this.l = new Map(); } addEventListener(t, f) { (this.l.get(t) || this.l.set(t, new Set()).get(t)).add(f); } removeEventListener(t, f) { this.l.get(t)?.delete(f); } fire(t, e = {}) { const ev = { type: t, preventDefault() {}, ...e }; for (const f of [...(this.l.get(t) || [])]) f(ev); } }
test("entrée : le bouton Passe tenu donne passHeld (pressing contextuel en défense) et une passe au premier appui ; relâché, flou ou menu = rien de coincé", () => {
  const win = new Target(), doc = new Target(); const old = { window: globalThis.window, document: globalThis.document };
  globalThis.window = win; globalThis.document = doc;
  try {
    const inp = createInput(Object.assign(new Target(), { focus() {} }));
    const T = inp.touch;
    T.btn.add("pass"); T.btn.add("passHold"); // ce que fait TouchControls au toucher du bouton Passe
    let r = inp.read(1 / 60);
    assert.equal(r.passHeld, true); assert.ok(r.edges.has("pass"), "la passe part au premier appui");
    r = inp.read(1 / 60);
    assert.equal(r.passHeld, true, "maintenu tant que le doigt reste posé"); assert.ok(!r.edges.has("pass"), "une seule passe");
    T.btn.delete("passHold"); assert.equal(inp.read(1 / 60).passHeld, false, "relâché");
    T.btn.add("passHold"); win.fire("blur"); assert.equal(inp.read(1 / 60).passHeld, false, "fenêtre quittée : plus rien de maintenu");
    T.btn.add("passHold"); inp.suppressHeld(); assert.equal(inp.read(1 / 60).passHeld, false, "fermeture du menu");
    T.btn.add("shoot"); r = inp.read(1 / 60); assert.equal(r.shoot, true); assert.ok(r.edges.has("shootPress"), "Tir : front qui devient tacle en défense (vue)");
    inp.dispose();
  } finally { globalThis.window = old.window; globalThis.document = old.document; }
});

// ── rendu réel ──
const cacheDir = mkdtempSync(path.join(tmpdir(), "pss-vite-touch-"));
let vite, TC, Settings, I18nProvider, SessionProvider, ToastProvider, translate;
const store = new Map();
const storage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear(), key: i => [...store.keys()][i] ?? null, get length() { return store.size; } };
// fenêtre simulée : requêtes média évaluées (orientation, largeur min / max ; le reste ne correspond pas)
let vp = { w: 844, h: 390 };
const mq = q => q.split(/\s+and\s+/).every(c => { let m;
  if ((m = /\(orientation:\s*(portrait|landscape)\)/.exec(c))) return (vp.h >= vp.w) === (m[1] === "portrait");
  if ((m = /\(max-width:\s*(\d+)px\)/.exec(c))) return vp.w <= +m[1];
  if ((m = /\(min-width:\s*(\d+)px\)/.exec(c))) return vp.w >= +m[1];
  return false; });
before(async () => {
  Object.assign(globalThis, {
    window: globalThis, localStorage: storage, sessionStorage: storage, addEventListener() {}, removeEventListener() {}, innerHeight: 390, innerWidth: 844,
    location: { hash: "#/", href: "http://localhost/#/", protocol: "http:", host: "localhost", origin: "http://localhost", pathname: "/" },
    matchMedia: q => ({ matches: mq(q), media: q, addEventListener() {}, removeEventListener() {} }),
  });
  vite = await createServer({ root: ROOT, configFile: false, cacheDir, logLevel: "error", appType: "custom", server: { middlewareMode: true, hmr: false, watch: null, ws: false }, optimizeDeps: { noDiscovery: true, include: [] } });
  TC = await vite.ssrLoadModule("/src/pages/arena/TouchControls.jsx");
  Settings = (await vite.ssrLoadModule("/src/pages/Settings.jsx")).default;
  ({ I18nProvider, translate } = await vite.ssrLoadModule("/src/i18n/index.jsx"));
  ({ SessionProvider } = await vite.ssrLoadModule("/src/store/session.jsx"));
  ({ ToastProvider } = await vite.ssrLoadModule("/src/ui/components.jsx"));
});
after(async () => { await vite?.close(); rmSync(cacheDir, { recursive: true, force: true }); });

const touchState = () => ({ mx: 0, mz: 0, btn: new Set() });
const pus = [{ id: "pu_informatique_hotfix", cd: 12, active: false }, { id: "pu_physique_meca_vecteur", cd: 0, active: false }];
const render = (lang, props) => renderToStaticMarkup(h(TC.TouchControls, { touch: touchState(), t: (k, p) => translate(lang, k, p), lang, slots, mySlot: 2, canSwitch: true, onMenu() {}, ...props }));

test("commandes tactiles (rendu) : grappe positionnée, libellés FR / EN, contexte défensif, power-ups et recharge, menu et caméra", () => {
  const atk = render("fr", { hud: hud({ owner: 2, me: { hasBall: true, pus, skill: { cd: 1, max: 2 } } }), size: "M" });
  assert.match(atk, /^<div class="touch-ui touch-m touch-tall" style="--tb:60px;--tm:76px;--ts:140px[^"]*" data-context="attack">/);
  assert.match(atk, /<div class="touch-zone" aria-hidden="true"><\/div>/);
  assert.match(atk, /<button type="button" class="touch-menu" data-act="menu" aria-label="Ouvrir le menu">/);
  assert.match(atk, /class="touch-cam" data-act="cam" aria-label="Changer de caméra"/);
  for (const [act, label] of [["shoot", "Tir"], ["pass", "Passe"], ["lob", "Lob"], ["sprint", "Sprint"], ["skill", "Geste"], ["call", "Appel"], ["switch", "Joueur"]]) assert.match(atk, new RegExp(`data-act="${act}"[^>]*aria-label="${label}"`), act);
  assert.match(atk, /data-act="shoot" data-id="shoot" data-hold="1" data-main="1" style="--x:0px;--y:0px;--d:76px/);
  assert.match(atk, /data-act="pass" data-id="pass" data-hold="1" data-hold-as="passHold"/);
  assert.match(atk, /class="tbtn cooling" data-act="pu1"[^>]*--pct:0\.\d+[^>]*aria-label="[^"]+"><svg[^>]*><\/svg>|class="tbtn cooling" data-act="pu1"/, "power-up en recharge");
  assert.match(atk, /<span class="tbtn-label">12s<\/span>/, "secondes de recharge");
  assert.match(atk, /class="tbtn cooling" data-act="skill"/, "geste en recharge (anneau)");
  assert.doesNotMatch(atk, /data-act="tackle"|data-act="press"/, "touches contextuelles : pas de boutons dédiés");
  const def = render("fr", { hud: hud({ owner: 7, me: { hasBall: false } }), size: "L" });
  assert.match(def, /data-context="defend"/); assert.match(def, /class="touch-ui touch-l touch-tall" style="--tb:72px/);
  assert.match(def, /class="tbtn main ctx" data-act="shoot"[^>]*aria-label="Tacle"/);
  assert.match(def, /class="tbtn ctx" data-act="pass"[^>]*aria-label="Pressing"/);
  const en = render("en", { hud: hud({ owner: 7, me: { hasBall: false } }), size: "S", contextKeys: false });
  assert.match(en, /aria-label="Open menu"/); assert.match(en, /data-act="tackle"[^>]*aria-label="Tackle"/); assert.match(en, /data-act="press"[^>]*aria-label="Press"/);
  assert.match(en, /data-act="shoot"[^>]*aria-label="Shoot"/, "sans touches contextuelles le Tir reste Tir");
});

test("invitation au paysage : téléphone en portrait seulement (pas en paysage, pas sur une tablette en portrait), FR / EN, bouton pour continuer", () => {
  const prompt = lang => renderToStaticMarkup(h(TC.RotatePrompt, { t: (k, p) => translate(lang, k, p) }));
  vp = { w: 844, h: 390 }; assert.equal(prompt("fr"), "", "téléphone en paysage");
  vp = { w: 768, h: 1024 }; assert.equal(prompt("fr"), "", "tablette en portrait : joystick et boutons ont la place (A12)");
  vp = { w: 1024, h: 768 }; assert.equal(prompt("fr"), "", "tablette en paysage");
  vp = { w: 390, h: 844 };
  const fr = prompt("fr");
  assert.match(fr, /class="rotate-prompt" role="dialog"/); assert.match(fr, /Tournez votre appareil/); assert.match(fr, /Continuer en portrait/);
  assert.match(prompt("en"), /Rotate your device/);
  vp = { w: 360, h: 740 }; assert.match(prompt("fr"), /Tournez votre appareil/, "petit téléphone en portrait");
  vp = { w: 844, h: 390 };
});

test("réglages : carte « Écran tactile » (S / M / L conservé dans ll.settings, vibration) en FR / EN", () => {
  store.clear(); store.set("ll.settings", JSON.stringify({ touchSize: "L", touchVibrate: false }));
  const out = renderToStaticMarkup(h(SessionProvider, null, h(I18nProvider, null, h(ToastProvider, null, h(Settings, {})))));
  const card = out.slice(out.indexOf('id="settings-touch"'));
  assert.match(card, /Écran tactile/);
  assert.match(card, /data-name="touchSize"/);
  assert.match(card, /role="radio" aria-checked="true" class="on" tabindex="0">Grands<\/button>/, "taille enregistrée relue");
  assert.match(card, /name="touchVibrate"\/>/); assert.doesNotMatch(card.slice(0, card.indexOf("touchVibrate") + 40), /name="touchVibrate" checked/);
  store.set("ll.lang", "en"); store.set("ll.settings", JSON.stringify({}));
  const en = renderToStaticMarkup(h(SessionProvider, null, h(I18nProvider, null, h(ToastProvider, null, h(Settings, {})))));
  const c2 = en.slice(en.indexOf('id="settings-touch"'));
  assert.match(c2, /Touch screen/); assert.match(c2, /aria-checked="true" class="on" tabindex="0">Medium<\/button>/, "M par défaut"); assert.match(c2, /name="touchVibrate" checked=""/);
  store.clear();
});
