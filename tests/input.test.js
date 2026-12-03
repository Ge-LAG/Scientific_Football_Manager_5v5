// W-060 — Contrôles fiables : tests de comportement des entrées de l'Arène (niveau A du plan de test de
// map/input.md §8) avec un DOM et des manettes simulés : clavier, souris (verrouillage, boutons 4/5, molette),
// manette (mapping standard, zone morte radiale, dérive, manette la plus récente, vibrations), tampon du geste
// technique, navigation à la manette dans l'interface, liaison avec le serveur (renvoi, entrée neutre), entrée périmée
// côté serveur (tir chargé annulé, jamais frappé).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

// ── DOM minimal ──────────────────────────────────────────────
class Target {
  constructor(extra = {}) { this.l = new Map(); Object.assign(this, extra); }
  addEventListener(t, f) { if (!this.l.has(t)) this.l.set(t, new Set()); this.l.get(t).add(f); }
  removeEventListener(t, f) { this.l.get(t)?.delete(f); }
  fire(t, e = {}) {
    const ev = { type: t, defaultPrevented: false, target: e.target ?? null, ...e };
    ev.preventDefault = () => { ev.defaultPrevented = true; };
    for (const f of [...(this.l.get(t) || [])]) f(ev);
    return ev;
  }
  listeners() { let n = 0; for (const s of this.l.values()) n += s.size; return n; }
}
let pads = [];
const env = {};
function setupDom() {
  env.win = new Target();
  env.doc = new Target({ pointerLockElement: null, hidden: false, exitPointerLock() { env.exits++; this.pointerLockElement = null; } });
  env.exits = 0; env.lockReqs = [];
  env.lockImpl = () => Promise.resolve();
  env.canvas = new Target({ focus() {}, requestPointerLock(opts) { env.lockReqs.push(opts); return env.lockImpl(opts); } });
  globalThis.window = env.win; globalThis.document = env.doc;
  Object.defineProperty(globalThis, "navigator", { configurable: true, writable: true, value: { language: "fr-FR", getGamepads: () => pads } });
  pads = [];
}
setupDom();
const { createInput, isTyping } = await import("../src/three/input.js");
const C = await import("../src/three/controls.js");
const { skillForDirection, expectedSkill, skillCooldown, createSkillBuffer, createSlotCooldowns, SKILL_MOVES } = await import("../src/three/skillAssist.js");
const { createPadNavState, pickInDirection, registerPadOwner, padNavIdle, matchViewOpen, historyDepth, trackHistoryDepth } = await import("../src/ui/padNav.js");
const { createInputLink, inputBits, takeReplaySkip, routeFrameEdges, inputDue, HELD_BITS, KEEPALIVE_MS } = await import("../src/three/inputLink.js");

beforeEach(() => setupDom());

const body = { tagName: "BODY" };
const key = (type, code, target = body) => env.win.fire(type, { code, target });
const press = (code, target) => { key("keydown", code, target); };
const release = (code, target) => { key("keyup", code, target); };
const lock = () => { env.doc.pointerLockElement = env.canvas; env.doc.fire("pointerlockchange"); };
const browserUnlock = () => { env.doc.pointerLockElement = null; env.doc.fire("pointerlockchange"); };
const mdown = button => env.canvas.fire("mousedown", { button, target: env.canvas });
const mup = button => env.win.fire("mouseup", { button });
const B = () => ({ pressed: false, touched: false, value: 0 });
function makePad({ id = "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 02ea)", index = 0, mapping = "standard" } = {}) {
  const pad = { id, index, mapping, connected: true, timestamp: 1, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, B),
    vibrationActuator: { effects: ["dual-rumble", "trigger-rumble"], calls: [], playEffect(type, p) { this.calls.push({ type, ...p }); return Promise.resolve("complete"); } } };
  pad.press = (i, v = 1) => { pad.buttons[i] = { pressed: v > 0.5, touched: v > 0, value: v }; pad.timestamp++; };
  pad.release = i => { pad.buttons[i] = B(); pad.timestamp++; };
  pad.stick = a => { pad.axes = a.slice(); pad.timestamp++; };
  return pad;
}
const close = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

// ── Clavier ─────────────────────────────────────────────────
test("clavier : valeurs maintenues, un seul front par appui (répétition ignorée), réaffectation", () => {
  const inp = createInput(env.canvas, { controls: { preset: "arrows" } });
  press("ArrowUp"); press("ArrowRight");
  let r = inp.read(1 / 60); assert.equal(r.fwd, 1); assert.equal(r.right, 1);
  press("KeyF"); press("KeyF"); press("KeyF"); // répétition automatique du clavier
  r = inp.read(1 / 60); assert.ok(r.edges.has("skill"));
  r = inp.read(1 / 60); assert.ok(!r.edges.has("skill"), "un seul front pour un appui maintenu");
  release("KeyF"); press("KeyF"); assert.ok(inp.read(1 / 60).edges.has("skill"), "nouvel appui = nouveau front");
  inp.setControls({ preset: "arrows", keys: { skill: ["KeyG"] } });
  press("KeyF"); assert.ok(!inp.read(1 / 60).edges.has("skill"), "l'ancienne touche ne fait plus rien");
  press("KeyG"); assert.ok(inp.read(1 / 60).edges.has("skill"));
  press("Digit1"); assert.ok(inp.read(1 / 60).edges.has("emote1"), "chiffres libres : émotes");
  inp.dispose();
});

test("clavier : relâchement jamais filtré (B9), Échap reçu sur un curseur (B12), saisie de texte ignorée", () => {
  const inp = createInput(env.canvas, { controls: { preset: "arrows" } });
  press("ArrowUp"); assert.equal(inp.read(1 / 60).fwd, 1);
  release("ArrowUp", { tagName: "INPUT", type: "text" }); // relâché alors que le focus est passé sur un champ
  assert.equal(inp.read(1 / 60).fwd, 0, "plus de course après un relâchement sur un champ");
  press("Escape", { tagName: "INPUT", type: "range" });
  assert.ok(inp.read(1 / 60).edges.has("menu"), "Échap sur un curseur du menu atteint le jeu");
  press("KeyF", { tagName: "INPUT", type: "text" });
  assert.ok(!inp.read(1 / 60).edges.has("skill"), "frappe dans un champ texte : ignorée");
  assert.equal(isTyping({ tagName: "INPUT", type: "checkbox" }), false);
  assert.equal(isTyping({ tagName: "TEXTAREA" }), true);
  inp.dispose();
});

test("clavier : Tab / Espace / flèches bloqués en jeu, libres dans les menus et en fin de match (B12)", () => {
  const inp = createInput(env.canvas, { controls: { preset: "arrows" } });
  assert.equal(key("keydown", "Tab").defaultPrevented, true);
  assert.equal(key("keydown", "KeyD").defaultPrevented, true, "touche affectée");
  release("Tab"); release("KeyD");
  inp.setUiMode(true);
  for (const c of ["Tab", "Space", "ArrowDown", "KeyD"]) { assert.equal(key("keydown", c).defaultPrevented, false, c + " libre dans le menu"); release(c); }
  inp.dispose();
});

test("clavier : Espace tenu au coup de sifflet final — sa répétition et son relâchement n'activent pas « Rejouer » (B12)", () => {
  const inp = createInput(env.canvas, { controls: { preset: "arrows" } }); // Espace = sprint, tenu en permanence
  assert.equal(key("keydown", "Space").defaultPrevented, true, "en jeu : Espace au jeu");
  inp.setUiMode(true); // fin du match : l'écran de fin prend le focus
  for (let k = 0; k < 3; k++) assert.equal(key("keydown", "Space").defaultPrevented, true, "répétition automatique : n'atteint pas le bouton");
  assert.equal(key("keyup", "Space").defaultPrevented, true, "relâchement : pas de clic sur le bouton qui a le focus");
  assert.equal(key("keydown", "Space").defaultPrevented, false, "nouvel appui, dans l'écran de fin : valide le bouton");
  release("Space");
  assert.equal(key("keydown", "Tab").defaultPrevented, false, "Tab libre (B12)"); release("Tab");
  // menu ouvert alors que la flèche est tenue : idem ; fermeture puis réouverture : seules les touches tenues comptent
  inp.setUiMode(false); press("ArrowUp"); inp.setUiMode(true);
  assert.equal(key("keydown", "ArrowUp").defaultPrevented, true); env.win.fire("blur");
  assert.equal(key("keydown", "ArrowUp").defaultPrevented, false, "perte de focus : plus rien de « tenu »");
  inp.dispose();
});

test("clavier : touches encore enfoncées à la fermeture du menu ignorées jusqu'au relâchement", () => {
  const inp = createInput(env.canvas, { controls: { preset: "arrows" } });
  press("Space"); assert.equal(inp.read(1 / 60).sprint, true);
  inp.suppressHeld();
  assert.equal(inp.read(1 / 60).sprint, false, "Espace qui a validé « Reprendre » ne fait pas sprinter");
  release("Space"); press("Space"); assert.equal(inp.read(1 / 60).sprint, true);
  inp.dispose();
});

test("préréglages : plus de Ctrl (B2), déplacement et menu toujours affectés (B15), avertissement des touches de modification", () => {
  for (const name of Object.keys(C.KEY_PRESETS)) for (const a of C.ACTIONS) for (const k of C.KEY_PRESETS[name][a]) assert.ok(!C.MODIFIER_KEYS.has(k), `${name}.${a} = ${k}`);
  assert.deepEqual(C.KEY_PRESETS.wasd.tackle, ["KeyC"]);
  const b = C.resolveBindings({ preset: "arrows", keys: { menu: [], up: [], tackle: ["ControlLeft"] } });
  assert.deepEqual(b.keys.menu, ["Escape"]); assert.deepEqual(b.keys.up, ["ArrowUp"]);
  assert.deepEqual(C.modifierKeysIn(b.keys), ["ControlLeft"]);
  assert.ok(C.conflicts(C.resolveBindings({ keys: { cam: ["F1"] } }).keys).has("F1"), "F1 (aide) réservé");
  assert.ok(C.conflicts(C.resolveBindings({ keys: { cam: ["Semicolon"] } }).keys, ["Semicolon"]).has("Semicolon"), "raccourci fixe ajouté (touche « couper le son » de l'audio, AZERTY)");
  // sans raccourci fixe ajouté : seule une vraie double affectation compte. « Couper le son » est une action (mute) dont
  // la touche par défaut suit la disposition : Semicolon (lettre M) en AZERTY, KeyM en QWERTY (intégration vague 2)
  assert.ok(!C.conflicts(C.resolveBindings({ layout: "qwerty", keys: { cam: ["Semicolon"] } }).keys).has("Semicolon"), "QWERTY : Semicolon libre");
  assert.ok(C.conflicts(C.resolveBindings({ layout: "azerty", keys: { cam: ["Semicolon"] } }).keys).has("Semicolon"), "AZERTY : Semicolon = « couper le son », double affectation signalée");
  assert.ok(C.conflicts(C.resolveBindings({ layout: "qwerty", keys: { cam: ["KeyM"] } }).keys).has("KeyM"), "QWERTY : KeyM = « couper le son », double affectation signalée");
});

test("libellés : AZERTY / QWERTZ complets (B21), souris FR / EN, « ß » intact", () => {
  assert.equal(C.codeLabel("Digit6", "azerty"), "-"); assert.equal(C.codeLabel("Digit0", "azerty"), "À");
  assert.equal(C.codeLabel("IntlBackslash", "azerty"), "<"); assert.equal(C.codeLabel("BracketRight", "azerty"), "$");
  assert.equal(C.codeLabel("Minus", "qwertz"), "ß"); assert.equal(C.codeLabel("KeyZ", "qwertz"), "Y");
  assert.equal(C.codeLabel("Mouse3", "qwerty", "fr"), "Souris 4"); assert.equal(C.codeLabel("WheelDown", "qwerty", "en"), "Wheel ↓");
  const l = C.bindingLabels({ preset: "wasd", layout: "azerty" }, "fr");
  assert.equal(l.kbmOf("skill"), "A / Souris 4", "clavier + souris quand la souris joue");
  assert.equal(l.padOf("skill"), "Y / L3");
  assert.equal(C.bindingLabels({ preset: "arrows", layout: "qwerty" }, "fr").kbmOf("skill"), "F", "souris éteinte : touches seules");
});

// ── Souris ──────────────────────────────────────────────────
test("souris : le premier clic verrouille seulement (mouvements bruts demandés), puis clics, boutons 4/5", async () => {
  const inp = createInput(env.canvas, { controls: { preset: "wasd" } });
  mdown(0); mup(0);
  assert.equal(env.lockReqs.length, 1); assert.deepEqual(env.lockReqs[0], { unadjustedMovement: true });
  let r = inp.read(1 / 60); assert.equal(r.shoot, false, "le clic qui verrouille ne tire pas");
  lock();
  mdown(0); r = inp.read(1 / 60); assert.equal(r.shoot, true); assert.ok(r.edges.has("shootPress"));
  mup(0); assert.equal(inp.read(1 / 60).shoot, false);
  mdown(2); r = inp.read(1 / 60); assert.ok(r.edges.has("pass")); assert.equal(r.passHeld, true);
  mup(2); assert.equal(inp.read(1 / 60).passHeld, false);
  const mid = mdown(1); assert.equal(mid.defaultPrevented, true); assert.ok(inp.read(1 / 60).edges.has("switch")); mup(1);
  const back = mdown(3); assert.equal(back.defaultPrevented, true, "bouton latéral : pas de navigation");
  assert.ok(inp.read(1 / 60).edges.has("skill"), "bouton 4 = geste technique (par défaut)");
  assert.equal(mup(3).defaultPrevented, true, "relâchement du bouton précédent neutralisé (B17)");
  mdown(4); assert.ok(inp.read(1 / 60).edges.has("lob"), "bouton 5 = lob"); mup(4);
  inp.dispose();
});

test("souris : regard (0,24 rad pour 100 px), tangage borné, molette (zoom borné ou action affectée)", () => {
  let t = 0;
  const inp = createInput(env.canvas, { sensitivity: 1, controls: { preset: "wasd", mouse: { skill: ["WheelDown"], lob: ["Mouse4"] } }, now: () => t });
  lock();
  const y0 = inp.state.yaw; env.doc.fire("mousemove", { movementX: 100, movementY: 0 });
  assert.ok(close(inp.state.yaw - y0, 0.24));
  for (let i = 0; i < 50; i++) env.doc.fire("mousemove", { movementX: 0, movementY: 400 });
  assert.equal(inp.state.pitch, 0.9);
  for (let i = 0; i < 20; i++) env.canvas.fire("wheel", { deltaY: -120 });
  assert.equal(inp.state.zoom, -1, "molette vers le haut non affectée : zoom borné");
  const w = env.canvas.fire("wheel", { deltaY: 120 }); assert.equal(w.defaultPrevented, true);
  assert.ok(inp.read(1 / 60).edges.has("skill"), "cran vers le bas affecté au geste technique");
  assert.equal(inp.state.zoom, -1, "pas de zoom sur un cran affecté");
  t += 50; env.canvas.fire("wheel", { deltaY: 120 }); assert.ok(!inp.read(1 / 60).edges.has("skill"), "rafale de pavé tactile filtrée");
  t += 200; env.canvas.fire("wheel", { deltaY: 120 }); assert.ok(inp.read(1 / 60).edges.has("skill"));
  inp.dispose();
});

test("souris : perte de focus et perte du verrouillage relâchent tout (B8), Échap du navigateur ouvre le menu (B5)", () => {
  let lost = 0;
  const inp = createInput(env.canvas, { controls: { preset: "wasd" }, onLockLost: () => lost++ });
  lock(); mdown(2); press("KeyW");
  assert.equal(inp.read(1 / 60).passHeld, true);
  env.win.fire("blur");
  let r = inp.read(1 / 60); assert.equal(r.passHeld, false, "clic droit relâché"); assert.equal(r.fwd, 0);
  mdown(2); assert.equal(inp.read(1 / 60).passHeld, true);
  browserUnlock();
  assert.equal(inp.read(1 / 60).passHeld, false); assert.equal(lost, 1, "déverrouillage inattendu : menu");
  lock(); inp.unlock(); env.doc.fire("pointerlockchange");
  assert.equal(lost, 1, "déverrouillage demandé (menu, fin de match) : pas de second menu");
  inp.dispose();
});

test("souris : repli sans mouvements bruts, avis si le verrouillage est refusé, clic milieu et préréglage flèches (M11)", async () => {
  const notes = [];
  const refusal = name => Object.assign(new Error("x"), { name });
  const settle = () => new Promise(r => setTimeout(r, 5));
  // comme Chrome sans mouvements bruts : promesse rejetée (NotSupportedError) ET événement pointerlockerror, avant
  // comme après le traitement du rejet ; le second essai, sans option, réussit
  env.lockImpl = opts => {
    if (!opts) return Promise.resolve().then(() => lock());
    env.doc.fire("pointerlockerror"); setTimeout(() => env.doc.fire("pointerlockerror"), 0);
    return Promise.reject(refusal("NotSupportedError"));
  };
  const inp = createInput(env.canvas, { controls: { preset: "wasd" }, onNotice: n => notes.push(n) });
  mdown(0); await settle();
  assert.deepEqual(env.lockReqs, [{ unadjustedMovement: true }, undefined], "second essai sans option");
  assert.equal(inp.state.locked, true, "repli : souris capturée");
  assert.deepEqual(notes.filter(n => n.kind === "lockError"), [], "repli réussi : aucun avis « souris non capturée »");
  inp.unlock(); env.doc.fire("pointerlockchange");
  // refus final (geste requis, document inactif…) : un seul avis, malgré l'événement qui l'accompagne
  env.lockImpl = () => { setTimeout(() => env.doc.fire("pointerlockerror"), 0); return Promise.reject(refusal("SecurityError")); };
  mdown(0); await settle();
  assert.equal(notes.filter(n => n.kind === "lockError").length, 1, "refus final : avis");
  env.doc.fire("pointerlockerror"); assert.equal(notes.filter(n => n.kind === "lockError").length, 1, "avis non répété");
  inp.dispose();
  // ancienne API (requestPointerLock sans promesse) : l'événement pointerlockerror est le seul signal
  const legacyNotes = [];
  env.lockImpl = () => undefined;
  const legacy = createInput(env.canvas, { controls: { preset: "wasd" }, onNotice: n => legacyNotes.push(n) });
  mdown(0); await settle(); assert.equal(legacyNotes.length, 0);
  env.doc.fire("pointerlockerror"); assert.deepEqual(legacyNotes.map(n => n.kind), ["lockError"], "ancienne API : avis sur l'événement");
  legacy.dispose();
  const arrows = createInput(env.canvas, { controls: { preset: "arrows" } });
  env.lockReqs = []; assert.equal(mdown(1).defaultPrevented, true, "clic milieu : pas de défilement automatique (B18)");
  mdown(0); assert.equal(env.lockReqs.length, 0, "flèches : la souris ne verrouille pas"); assert.equal(arrows.read(1 / 60).shoot, false);
  arrows.dispose();
  assert.equal(env.win.listeners() + env.doc.listeners() + env.canvas.listeners(), 0, "écouteurs retirés");
});

// ── Manette ─────────────────────────────────────────────────
test("manette : Y et L3 = un seul front de geste, RT maintenu = sprint, stick analogique avec zone morte radiale", () => {
  const pad = makePad(); pads = [pad];
  const inp = createInput(env.canvas, { controls: {} });
  inp.read(1 / 60); // manette au repos
  pad.press(3); assert.ok(inp.read(1 / 60).edges.has("skill"));
  assert.ok(!inp.read(1 / 60).edges.has("skill"), "maintenu : pas de second front");
  pad.release(3); pad.press(10); assert.ok(inp.read(1 / 60).edges.has("skill"), "L3"); pad.release(10);
  pad.press(7); assert.equal(inp.read(1 / 60).sprint, true); pad.release(7);
  pad.stick([0.6, 0, 0, 0]); let r = inp.read(1 / 60);
  assert.ok(close(r.right, (0.6 - 0.2) / 0.75), `droite ${r.right}`); assert.equal(r.fwd, 0);
  pad.stick([0.12, 0.12, 0, 0]); r = inp.read(1 / 60); assert.equal(r.right, 0); assert.equal(r.fwd, 0);
  pad.stick([0.7, -0.7, 0, 0]); r = inp.read(1 / 60);
  assert.ok(close(r.right, -r.fwd * -1) && r.fwd > 0.9 * Math.SQRT1_2, "diagonale conservée");
  assert.equal(inp.state.usingPad, true);
  inp.dispose();
});

test("manette non standard ou à la dérive : ignorée, jamais prioritaire sur le clavier (B1)", () => {
  const notes = [];
  const odd = makePad({ id: "Racing Wheel (Vendor: 046d)", mapping: "" }); odd.axes = [0, 0, -1, 0]; pads = [odd];
  const inp = createInput(env.canvas, { controls: {}, onNotice: n => notes.push(n) });
  const yaw0 = inp.state.yaw;
  for (let i = 0; i < 60; i++) inp.read(1 / 60);
  assert.equal(inp.state.yaw, yaw0, "gâchette au repos à -1 : la caméra ne tourne pas");
  assert.equal(notes.filter(n => n.kind === "padNonStandard").length, 1);
  assert.equal(inp.state.padStatus, "nonstandard");
  // manette standard qui dérive (0,3) : ni direction, ni glyphes manette, le clavier garde la main
  const drift = makePad(); drift.axes = [0.3, 0, 0.3, 0]; pads = [drift];
  press("ArrowUp");
  let r = inp.read(1 / 60); assert.equal(r.fwd, 1); assert.equal(r.right, 0); assert.equal(inp.state.usingPad, false);
  release("ArrowUp"); r = inp.read(1 / 60); assert.equal(r.right, 0, "dérive seule : immobile");
  for (let i = 0; i < 30; i++) inp.read(1 / 60); assert.equal(inp.state.yaw, yaw0, "dérive du stick droit : caméra immobile");
  drift.stick([0.9, 0, 0, 0]); r = inp.read(1 / 60); assert.ok(r.right > 0.9, "vrai mouvement : la manette prend la main"); assert.equal(inp.state.usingPad, true);
  press("ArrowUp"); r = inp.read(1 / 60); assert.equal(r.fwd, 1); assert.equal(r.right, 0, "le clavier reste prioritaire"); assert.equal(inp.state.usingPad, false);
  release("ArrowUp"); r = inp.read(1 / 60); assert.equal(r.right, 0, "stick resté poussé (bloqué ?) : ne reprend pas la main seul");
  drift.stick([0, 0, 0, 0]); inp.read(1 / 60); drift.stick([0.9, 0, 0, 0]);
  r = inp.read(1 / 60); assert.ok(r.right > 0.9, "nouvelle poussée : la manette reprend la main");
  inp.dispose();
});

test("manette : émote au clavier, F1 ou effleurement de la souris ne coupent pas la course au stick ; vraie activité clavier / souris oui (B19)", () => {
  let t = 0;
  const pad = makePad(); pads = [pad];
  const inp = createInput(env.canvas, { controls: { preset: "wasd" }, now: () => t });
  lock(); inp.read(1 / 60); // souris capturée (caméra à la souris), manette au repos
  pad.stick([0, -1, 0, 0]); let r = inp.read(1 / 60);
  assert.ok(close(r.fwd, 1)); assert.equal(inp.state.usingPad, true, "le stick prend la main");
  press("Digit1"); r = inp.read(1 / 60); release("Digit1");
  assert.ok(r.edges.has("emote1"), "émote envoyée"); assert.ok(close(r.fwd, 1), "la course continue"); assert.equal(inp.state.usingPad, true);
  press("F1"); release("F1"); press("KeyP"); release("KeyP"); // aide, touche libre
  r = inp.read(1 / 60); assert.ok(close(r.fwd, 1)); assert.equal(inp.state.usingPad, true);
  // « couper le son » (action du clavier seulement, traitée par le moteur audio) : pas une touche du jeu (intégration vague 2)
  const muteCode = C.resolveBindings({ preset: "wasd" }).keys.mute[0]; assert.ok(muteCode, "touche « couper le son » affectée");
  press(muteCode); release(muteCode);
  r = inp.read(1 / 60); assert.ok(close(r.fwd, 1), "couper le son : la course continue"); assert.equal(inp.state.usingPad, true, "couper le son : la manette garde la main");
  for (let k = 0; k < 8; k++) { t += 120; env.doc.fire("mousemove", { movementX: 2, movementY: 1 }); } // souris effleurée sur le bureau
  r = inp.read(1 / 60); assert.ok(close(r.fwd, 1), "effleurement : la manette garde la main"); assert.equal(inp.state.usingPad, true);
  t += 16; env.doc.fire("mousemove", { movementX: 40, movementY: 0 }); // vrai geste de la souris
  assert.equal(inp.state.usingPad, false, "souris utilisée : la manette rend la main (B19)");
  pad.stick([0, 0, 0, 0]); inp.read(1 / 60); pad.stick([0, -1, 0, 0]); assert.ok(close(inp.read(1 / 60).fwd, 1), "nouvelle poussée : reprise");
  press("KeyA"); r = inp.read(1 / 60); assert.equal(r.right, -1, "touche du jeu : le clavier a la main"); assert.equal(inp.state.usingPad, false);
  release("KeyA"); inp.dispose();
});

test("manette : la plus récemment active prend la main ; branchement / débranchement signalés", () => {
  const notes = [];
  const a = makePad({ index: 0 }), b = makePad({ index: 1, id: "DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c)" });
  pads = [a, b];
  const inp = createInput(env.canvas, { controls: {}, onNotice: n => notes.push(n) });
  inp.read(1 / 60);
  a.press(0); assert.ok(inp.read(1 / 60).edges.has("pass")); assert.equal(inp.state.padIndex, 0); a.release(0);
  b.timestamp = a.timestamp + 10; b.press(2); // la seconde manette appuie (horodatage plus récent)
  assert.ok(inp.read(1 / 60).edges.has("lob")); assert.equal(inp.state.padIndex, 1);
  b.release(2); a.stick([0.3, 0, 0, 0]); a.timestamp = b.timestamp + 5; // l'autre bruisse sans vraie activité
  inp.read(1 / 60); assert.equal(inp.state.padIndex, 1, "pas de bascule sur une simple dérive");
  env.win.fire("gamepadconnected", { gamepad: b }); assert.ok(notes.some(n => n.kind === "padConnected" && /DualSense/.test(n.name)));
  pads = [a]; inp.read(1 / 60); assert.ok(notes.some(n => n.kind === "padDisconnected"));
  inp.dispose();
});

test("manette : vibrations seulement en jeu à la manette, dosées par l'intensité et les effets réduits", () => {
  const pad = makePad(); pads = [pad]; const calls = pad.vibrationActuator.calls;
  const inp = createInput(env.canvas, { controls: {} });
  inp.rumble(0.35, 0.5, 110); assert.equal(calls.length, 0, "clavier : pas de vibration");
  inp.read(1 / 60); pad.press(0); inp.read(1 / 60);
  inp.rumble(0.35, 0.5, 110); assert.deepEqual(calls.at(-1), { type: "dual-rumble", startDelay: 0, duration: 110, strongMagnitude: 0.35, weakMagnitude: 0.5 });
  inp.setReducedFx(true); inp.rumble(0.8, 0.6, 450); assert.ok(close(calls.at(-1).strongMagnitude, 0.4) && close(calls.at(-1).weakMagnitude, 0.3), "effets réduits : moitié");
  inp.setControls({ vibrationIntensity: 0.5 }); inp.setReducedFx(false); pad.release(0); pad.press(1); inp.read(1 / 60);
  inp.rumble(0.8, 0.6, 450); assert.ok(close(calls.at(-1).strongMagnitude, 0.4));
  inp.setControls({ vibration: false }); const n = calls.length; inp.rumble(1, 1, 100); assert.equal(calls.length, n);
  inp.dispose();
});

test("manette : première lecture — boutons déjà enfoncés (A ou Start qui ont lancé le match) ni front ni prise en main", () => {
  const pad = makePad(); pad.press(0); pad.press(9); pads = [pad];
  const inp = createInput(env.canvas, { controls: {} });
  let r = inp.read(1 / 60); assert.deepEqual([...r.edges], [], "pas de passe ni de menu fantômes"); assert.equal(inp.state.usingPad, false);
  r = inp.read(1 / 60); assert.deepEqual([...r.edges], [], "toujours tenus : rien");
  pad.release(0); pad.release(9); inp.read(1 / 60); pad.press(0);
  r = inp.read(1 / 60); assert.deepEqual([...r.edges], ["pass"], "nouvel appui : une passe"); assert.equal(inp.state.usingPad, true);
  inp.dispose();
});

test("manette : sprint à mi-course de la gâchette (option) — jamais un demi-sprint au prix d'un sprint complet", async () => {
  const { ArenaSim, stepMovement } = await import("../shared/action/sim.js");
  const { PLAYERS } = await import("../shared/data/content.js");
  const pad = makePad(); pads = [pad];
  const inp = createInput(env.canvas, { controls: { analogSprint: true } });
  inp.read(1 / 60); // manette au repos
  pad.stick([0, -1, 0, 0]); pad.press(7, 0.3); // stick poussé à fond, gâchette effleurée
  let r = inp.read(1 / 60); assert.equal(r.sprint, false, "pression légère : course normale"); assert.ok(close(r.fwd, 1), "à pleine vitesse de course");
  // dans la simulation : pas de fatigue à pression légère ; sprint complet au-delà de mi-course
  const sim = new ArenaSim({ slots: PLAYERS.slice(0, 10).map((c, i) => ({ charId: c.id, human: i === 2 })), seed: 3, halfSeconds: 60 });
  const run = sprint => { const p = { ...sim.players[2], x: 0, z: 0, vx: 0, vz: 0, stamina: 80 }; for (let k = 0; k < 60; k++) stepMovement(p, { mx: 1, mz: 0, sprint }, sim, 1 / 30); return p; };
  const light = run(r.sprint), base = run(false);
  assert.ok(light.stamina >= 80 && close(Math.hypot(light.vx, light.vz), Math.hypot(base.vx, base.vz)), "pression légère = course normale, endurance qui remonte");
  pad.press(7, 0.7); r = inp.read(1 / 60); assert.equal(r.sprint, true); assert.ok(close(r.fwd, 1), "au-delà de mi-course : sprint complet, jamais dosé");
  const deep = run(r.sprint); assert.ok(Math.hypot(deep.vx, deep.vz) > Math.hypot(base.vx, base.vz) * 1.3 && deep.stamina < 80, "sprint : plus vite, et il fatigue");
  pad.press(7, 0.5); assert.equal(inp.read(1 / 60).sprint, true, "hystérésis : pas de clignotement autour du seuil");
  pad.press(7, 0.4); assert.equal(inp.read(1 / 60).sprint, false);
  inp.setControls({}); pad.press(7, 0.4); assert.equal(inp.read(1 / 60).sprint, true, "sans l'option : gâchette effleurée (seuil commun) = sprint");
  inp.setControls({ analogSprint: true }); pad.release(7); inp.read(1 / 60);
  pad.press(7, 1); r = inp.read(1 / 60); assert.ok(close(r.fwd, 1), "gâchette à fond : sprint complet");
  pad.press(1); inp.read(1 / 60); // B (tir) ferme le menu…
  inp.suppressHeld();
  assert.equal(inp.read(1 / 60).shoot, false, "…et ne déclenche pas de tir en restant enfoncé");
  pad.release(1); inp.read(1 / 60); pad.press(1); assert.equal(inp.read(1 / 60).shoot, true);
  inp.dispose();
});

test("zone morte radiale : bornes, valeurs non numériques, réglage borné", () => {
  assert.deepEqual(C.radialDeadzone(0.1, 0.1, 0.2), { x: 0, y: 0, m: 0, raw: Math.hypot(0.1, 0.1) });
  const full = C.radialDeadzone(0, -1, 0.2); assert.ok(close(full.m, 1) && close(full.y, -1));
  assert.equal(C.radialDeadzone(NaN, undefined).m, 0);
  assert.equal(C.resolveBindings({ deadzone: 5 }).deadzone, C.DEADZONE_RANGE[1]);
  assert.equal(C.resolveBindings({ deadzone: "x" }).deadzone, 0.2);
  assert.equal(C.padPressed({ pressed: false, value: 0.36 }), true); assert.equal(C.padPressed({ pressed: false, value: 0.3 }), false);
});

test("réaffectation souris : boutons valides seulement, molette pour les actions ponctuelles, conflits détectés", () => {
  const b = C.resolveBindings({ mouse: { up: ["Mouse3"], sprint: ["WheelUp", "Mouse4"], skill: ["WheelDown", "Mouse9", 3, "__proto__"], shoot: ["Mouse0"], pass: ["Mouse0"] } });
  assert.deepEqual(b.mouse.up, [], "déplacement : clavier seulement");
  assert.deepEqual(b.mouse.sprint, ["Mouse4"], "la molette ne peut pas être maintenue");
  assert.deepEqual(b.mouse.skill, ["WheelDown"]);
  assert.ok(C.bindingConflicts(b.mouse).has("Mouse0"));
  assert.deepEqual(C.resolveBindings({}).mouse.skill, ["Mouse3"], "défaut : bouton 4 = geste technique");
  assert.ok(!C.resolveBindings({ keys: { skill: ["Mouse3"] } }).keys.skill.includes("Mouse3"), "pas de code souris dans les touches");
});

// ── Visée envoyée (B6, B7) ───────────────────────────────────
test("visée : souris = caméra, manette = stick gauche ; stick au neutre, le regard du serveur n'est jamais forcé", async () => {
  const { composeAim } = await import("../src/three/input.js");
  const { ArenaSim } = await import("../shared/action/sim.js");
  const { PLAYERS } = await import("../shared/data/content.js");
  assert.deepEqual(composeAim({ locked: true, usingPad: true, mx: 1, mz: 0, yaw: 0.7 }), { aim: 0.7, aimFace: true }, "souris verrouillée : caméra");
  const st = composeAim({ usingPad: true, mx: 0, mz: -1, yaw: 0.7, facing: 2 });
  assert.ok(Math.abs(st.aim + Math.PI / 2) < 1e-9 && st.aimFace, "manette, stick incliné : direction du stick (B6)");
  assert.deepEqual(composeAim({ usingPad: true, mx: 0.1, mz: 0, yaw: 0.7, facing: 2 }), { aim: 2, aimFace: false }, "manette au neutre : regard du serveur");
  assert.deepEqual(composeAim({ usingPad: true, yaw: 0.7 }), { aim: 0.7, aimFace: false }, "regard inconnu : la caméra");
  assert.deepEqual(composeAim({ mx: 0, mz: 0, yaw: 0.7 }), { aim: 0.7, aimFace: false }, "clavier à l'arrêt : la caméra");
  // régression (smoke P7) : le serveur remet le joueur face au but adverse (regard 0) alors que le client croit encore
  // regarder à -π/2 ; la manette au neutre ne doit pas le retourner, et passe/tir partent dans son regard réel
  const ids = PLAYERS.slice(0, 10).map(p => p.id);
  const sim = new ArenaSim({ slots: ids.map((c, i) => ({ charId: c, human: i === 2 })), seed: 9, halfSeconds: 60 });
  sim.phase = "play"; const p = sim.players[2]; Object.assign(p, { x: 0, z: 0, vx: 0, vz: 0, facing: 0 });
  for (const o of sim.players) if (o !== p) { o.x = o.team === p.team ? -15 : 15; o.z = 8; }
  for (let k = 0; k < 30; k++) { sim.setInput(2, { ...composeAim({ usingPad: true, yaw: 1.2, facing: p.facing }) }); sim.step(); }
  assert.ok(Math.abs(p.facing) < 1e-9, "regard conservé : " + p.facing);
  // l'ancien calcul (regard prédit périmé + aimFace) retournait le joueur : c'est bien ce que le correctif évite
  sim.setInput(2, { aim: -Math.PI / 2, aimFace: true }); sim.step();
  assert.ok(Math.abs(p.facing + Math.PI / 2) < 1e-9, "aimFace force bien le regard côté simulation");
});

// ── Gestes techniques : direction relative à la course, recharge, tampon ──
test("gestes : correspondance attendue direction (relative à la course) → geste", () => {
  assert.equal(skillForDirection(null), "feint");
  assert.equal(skillForDirection(Math.PI), "roulette"); assert.equal(skillForDirection(-2.5), "roulette");
  assert.equal(skillForDirection(Math.PI / 2), "cut"); assert.equal(skillForDirection(-1.2), "cut");
  assert.equal(skillForDirection(0), "stepover");
  // petit pont : défenseur juste devant ET (sprint ou défenseur arrêté) — même règle que classifyGesture du moteur
  assert.equal(skillForDirection(0.3, { defenderAhead: true }), "stepover", "défenseur en mouvement, sans sprint");
  assert.equal(skillForDirection(0.3, { defenderAhead: true, sprint: true }), "nutmeg");
  assert.equal(skillForDirection(-0.3, { defenderAhead: true, defenderStill: true }), "nutmeg");
  assert.equal(skillForDirection(0.3, { sprint: true }), "rainbow", "personne devant en sprint : arc-en-ciel");
  assert.equal(skillForDirection(Math.PI / 2, { sprint: true }), "elastico", "côté en sprint : elastico");
  // la direction compte par rapport à la course, pas au monde : course vers +z, stick vers -z = roulette
  assert.equal(expectedSkill({ mx: 0, mz: -1, heading: Math.PI / 2 }), "roulette");
  assert.equal(expectedSkill({ mx: 1, mz: 0, heading: Math.PI / 2 }), "cut");
  const wall = { d: 2, nx: 0, nz: -1 }; // paroi à z = +12, normale vers l'intérieur
  assert.equal(expectedSkill({ mx: 0, mz: 1, heading: 0, wall }), "wallpass", "vers la paroi");
  assert.equal(expectedSkill({ mx: 0, mz: -1, heading: 0, wall: { ...wall, d: 0.8 } }), "wallkick", "collé, en s'éloignant");
  assert.equal(expectedSkill({ hasBall: false, wall: { ...wall, d: 1 } }), "wallkick");
  assert.equal(expectedSkill({ hasBall: false }), null);
  const seen = new Set([null, Math.PI, Math.PI / 2, 0].map(r => skillForDirection(r)));
  for (const m of ["feint", "roulette", "cut", "stepover"]) assert.ok(seen.has(m) && SKILL_MOVES.includes(m));
});

const ENGINE = await import("../shared/action/sim.js");
test("gestes : table attendue = classifyGesture du moteur (toutes directions, parois, défenseur, sprint)", { skip: typeof ENGINE.classifyGesture !== "function" && "moteur sans classifyGesture (lot engine non fusionné)" }, () => {
  const sticks = [null, ...Array.from({ length: 16 }, (_, k) => k * Math.PI / 8)];
  const walls = [null, { d: 2, nx: 0, nz: -1 }, { d: 0.8, nx: 0, nz: 1 }, { d: 1.2, nx: -1, nz: 0 }, { d: 5, nx: 1, nz: 0 }];
  const aheads = [null, { speed: 0.4 }, { speed: 3 }];
  let n = 0;
  for (const a of sticks) for (const heading of [0, 1.1, -2.6]) for (const wall of walls) for (const ahead of aheads) for (const sprint of [false, true]) for (const own of [true, false]) {
    const stick = a == null ? { x: 0.05, z: 0 } : { x: Math.cos(a), z: Math.sin(a) };
    const engine = ENGINE.classifyGesture({ own, stick, heading, wall, ahead, sprint });
    const mine = expectedSkill({ mx: stick.x, mz: stick.z, heading, hasBall: own, wall, defenderAhead: !!ahead, sprint, defenderStill: !!ahead && ahead.speed < 1 });
    assert.equal(mine, engine, JSON.stringify({ a, heading, wall, ahead, sprint, own })); n++;
  }
  assert.ok(n > 3000);
});

test("gestes : la recharge estimée est celle de la simulation (feinte, indépendant de B0)", async () => {
  const { ArenaSim, statOf } = await import("../shared/action/sim.js");
  const { PLAYERS } = await import("../shared/data/content.js");
  const ids = PLAYERS.slice(0, 10).map(p => p.id);
  const sim = new ArenaSim({ slots: ids.map((c, i) => ({ charId: c, human: i === 2 })), seed: 5, halfSeconds: 60 });
  sim.phase = "play"; const p = sim.players[2]; sim.ball.owner = 2; p.x = 0; p.z = 0; p.vx = 0; p.vz = 0; p.facing = 0;
  for (const o of sim.players) if (o !== p) { o.x = o.team === p.team ? -15 : 15; o.z = 8; }
  const t0 = sim.time; sim.setInput(2, { skill: true }); sim.step();
  const ev = sim.events.filter(e => e.type === "SKILL" && e.slot === 2).at(-1);
  assert.ok(ev, "geste joué"); assert.equal(ev.move, "feint");
  assert.ok(Math.abs((p.skillCd - t0) - skillCooldown(ev.move, statOf(p, "Dribble", sim))) < 0.05);
  assert.ok(skillCooldown("roulette", 60) > skillCooldown("cut", 60) && skillCooldown("cut", 99) < skillCooldown("cut", 20));
});

test("tampon du geste : un appui ~150 ms avant la fin de la recharge part dès qu'elle finit, renvoyé jusqu'à confirmation, sinon abandonné", () => {
  const buf = createSkillBuffer();
  assert.equal((buf.press(0), buf.take(0, 0)), true, "prêt : part aussitôt");
  assert.equal(buf.take(0.033, 0.033), true, "non confirmé : renvoyé au message suivant");
  buf.cooldown(1.2, 1.2); assert.equal(buf.pending, false, "événement SKILL reçu : appui consommé");
  assert.equal(buf.take(0.066, 0.066), false);
  buf.cooldown(10.1, 1.2); buf.press(1);
  assert.equal(buf.take(1.0, 10.0), false); assert.equal(buf.pending, true);
  assert.equal(buf.take(1.05, 10.05), false);
  assert.equal(buf.take(1.11, 10.11), true, "fin de recharge dans la fenêtre : envoyé");
  assert.equal(buf.take(1.14, 10.14), true, "…et renvoyé tant que la fenêtre court");
  assert.equal(buf.take(1.16, 10.16), false, "fenêtre écoulée"); assert.equal(buf.pending, false);
  buf.cooldown(20.5, 1.2); buf.press(2);
  for (let k = 1; k <= 6; k++) assert.equal(buf.take(2 + k * 0.033, 20 + k * 0.033), false);
  assert.equal(buf.pending, false, "recharge trop longue : appui abandonné (rien n'est envoyé)");
  assert.ok(close(buf.left(20), 0.5)); assert.equal(buf.length, 1.2);
});

test("tampon du geste : prendre la main sur un coéquipier qui vient de faire un geste reprend SA recharge", () => {
  const cds = createSlotCooldowns(), buf = createSkillBuffer();
  cds.note(2, 5.0, 1.2); // son joueur : geste à 3,8 s
  cds.note(3, 10.5, 1.4); // coéquipier virtuel : geste à 9,1 s, recharge jusqu'à 10,5 s
  cds.seed(buf, 3, 10.0); // le joueur prend la main sur lui à 10,0 s
  assert.ok(close(buf.left(10.0), 0.5), "anneau : 0,5 s de recharge, pas « prêt »"); assert.equal(buf.length, 1.4);
  buf.press(0); assert.equal(buf.take(0, 10.0), false, "appui tenu, pas envoyé pendant la recharge");
  cds.seed(buf, 2, 10.0); assert.equal(buf.left(10.0), 0, "recharge passée : prêt"); assert.equal(buf.pending, false, "appui de l'autre joueur oublié");
  cds.seed(buf, 4, 10.0); buf.press(1); assert.equal(buf.take(1, 10.0), true, "aucun geste connu : prêt");
  cds.clear(); cds.seed(buf, 3, 10.0); assert.equal(buf.left(10.0), 0);
});

test("tampon du geste avec le vrai serveur : estimation de la recharge en avance de 60 ms — l'appui n'est pas perdu, un seul geste", async () => {
  const { ArenaRoom, BTN } = await import("../shared/rooms/arenaRoom.js");
  const room = new ArenaRoom({ code: "SKB", opts: { halfSeconds: 60 } });
  let now = 1000; room.inputClock = () => now;
  const slot = room.join({ id: "c1", pseudo: "Testeur", guestId: "g1234567", send() {} }); room.handle("c1", { t: "a.start" }); room.clearTimers();
  const sim = room.sim; sim.phase = "play"; const p = sim.players[slot];
  for (const o of sim.players) if (o !== p) { o.x = o.team === p.team ? -15 : 15; o.z = 8; }
  Object.assign(p, { x: 0, z: 0, vx: 0, vz: 0 }); sim.ball.owner = slot;
  p.skillCd = sim.time + 0.1; // recharge réelle : encore 100 ms
  const buf = createSkillBuffer(); buf.cooldown(sim.time + 0.04, 1.2); // estimation du client : 60 ms trop tôt
  const ev0 = sim.events.length; buf.press(0);
  for (let k = 0; k < 8; k++) { // messages à 30 Hz, un pas de simulation par message
    const t = k / 30; const bits = buf.take(t, sim.time) ? BTN.skill : 0;
    room.handle("c1", { t: "a.in", mx: 0, mz: 0, aim: 0, b: bits }); now += 33; room.step();
    const evs = sim.events.slice(ev0).filter(e => e.type === "SKILL" && e.slot === slot);
    if (evs.length) buf.cooldown(evs.at(-1).t + skillCooldown(evs.at(-1).move, 50), 1.2); // confirmation (pushSnapshot)
  }
  const skills = sim.events.slice(ev0).filter(e => e.type === "SKILL" && e.slot === slot);
  assert.equal(skills.length, 1, "un geste, ni perdu ni doublé");
  room.close();
});

// ── Liaison avec le serveur (inputLink) ─────────────────────
test("liaison : bits envoyés — menu ouvert / fin de match = aucun bouton (B10) ; ralenti passé = touche consommée (B11)", () => {
  const E = new Set(["pass", "lob", "tackle", "pu1", "pu2", "call", "cam"]);
  const all = inputBits({ sprint: true, press: true, shoot: true, edges: E, skill: true, aimFace: true });
  assert.equal(all, 2047, "tous les bits");
  assert.equal(inputBits({ sprint: true, press: true, shoot: true, edges: E, skill: true, aimFace: false, uiBlocked: true }), 0, "menu : rien");
  assert.equal(HELD_BITS & (2 | 1 | 1024 | 64), HELD_BITS);
  const edges = new Set(["pass", "shootPress", "menu", "cam"]);
  assert.equal(takeReplaySkip(edges), true); assert.deepEqual([...edges], ["cam"], "passe, tir et menu consommés : ni passe, ni menu rouvert");
  assert.equal(takeReplaySkip(new Set(["cam"])), false);
});

test("liaison : ordre des fronts d'une image — ralenti, caméra, menu ; jamais de ralenti passé menu ouvert ou après la fin", () => {
  let e = new Set(["menu"]);
  assert.deepEqual(routeFrameEdges(e, { replaying: true }), { skipReplay: true, cycleCam: false, toggleMenu: false, uiBlocked: false }, "ralenti : Échap le passe, sans ouvrir le menu (B11)");
  assert.equal(e.size, 0);
  e = new Set(["menu"]); // menu ouvert pendant le ralenti (perte du verrouillage, onglet masqué, ☰) : Échap / Start le ferment
  assert.deepEqual(routeFrameEdges(e, { replaying: true, menuOpen: true }), { skipReplay: false, cycleCam: false, toggleMenu: true, uiBlocked: true });
  e = new Set(["pass", "shootPress"]); // A sur « Reprendre » : ni ralenti passé, ni passe envoyée
  assert.deepEqual(routeFrameEdges(e, { replaying: true, menuOpen: true }), { skipReplay: false, cycleCam: false, toggleMenu: false, uiBlocked: true });
  e = new Set(["menu", "pass", "cam"]);
  assert.deepEqual(routeFrameEdges(e, { replaying: true, ended: true }), { skipReplay: false, cycleCam: true, toggleMenu: false, uiBlocked: true }, "après la fin : ni ralenti, ni menu, entrées neutres");
  assert.equal(routeFrameEdges(new Set(["menu"]), { menuReady: false }).toggleMenu, false, "menu tout juste ouvert par la perte du verrouillage : l'Échap qui suit ne le referme pas");
  assert.deepEqual(routeFrameEdges(new Set(["menu"]), {}), { skipReplay: false, cycleCam: false, toggleMenu: true, uiBlocked: true }, "ouverture : neutre dès cette image");
  e = new Set(["pass", "cam"]);
  assert.deepEqual(routeFrameEdges(e, { replaying: false }), { skipReplay: false, cycleCam: true, toggleMenu: false, uiBlocked: false }); assert.deepEqual([...e], ["pass", "cam"], "hors ralenti : rien de consommé");
});

test("liaison : rien n'est envoyé après la fin du match ; sinon à chaque changement, bouton ou toutes les ~150 ms", () => {
  assert.equal(inputDue({ ended: true, changed: true, bits: 2, sinceLastMs: 10_000 }), false, "écran de fin : l'entrée neutre reste la dernière");
  assert.equal(inputDue({ changed: true }), true);
  assert.equal(inputDue({ bits: 1024 }), true);
  assert.equal(inputDue({ sinceLastMs: KEEPALIVE_MS + 1 }), true, "renvoi pour rester frais");
  assert.equal(inputDue({ sinceLastMs: KEEPALIVE_MS - 1 }), false);
});

test("liaison : renvoi des bits maintenus toutes les 150 ms, entrée neutre (idle) si l'onglet est masqué ou la page quittée (B4)", () => {
  let t = 0; const sent = [], timers = { cb: null, cleared: 0, setInterval(f, ms) { this.cb = f; this.ms = ms; return 7; }, clearInterval(h) { if (h === 7) this.cleared++; } };
  let can = true, keep = true; const hidden = [], neutral = [];
  const link = createInputLink({ send: m => sent.push(m), canSend: () => can, keepAliveOn: () => keep, now: () => t, timers, doc: env.doc, win: env.win,
    onNeutral: m => neutral.push(m), onHidden: () => hidden.push(t) });
  assert.equal(timers.ms, KEEPALIVE_MS);
  link.send({ mx: 1, mz: 0, aim: 0.5, b: 1 | 2 | 4 }); // sprint + tir + passe (front)
  t = 100; assert.equal(link.keepAlive(), false, "frais : pas de renvoi");
  t = 160; timers.cb(); assert.deepEqual(sent.at(-1), { mx: 1, mz: 0, aim: 0.5, b: 1 | 2 }, "minuterie (entre deux images) : maintenus seulement, pas de seconde passe");
  t = 200; assert.equal(link.keepAlive(), false); env.doc.hidden = true; t = 400; timers.cb(); assert.equal(sent.length, 2, "onglet masqué : pas de renvoi");
  env.doc.fire("visibilitychange");
  assert.deepEqual(sent.at(-1), { mx: 0, mz: 0, aim: 0.5, b: 0, idle: true }, "onglet masqué : entrée neutre"); assert.deepEqual(hidden, [400]); assert.equal(neutral.length, 1);
  env.doc.hidden = false; t = 1000; assert.equal(link.keepAlive(), false, "après une entrée neutre : rien à renvoyer");
  link.send({ mx: 0, mz: 1, aim: 0, b: 1024 }); t = 1200; keep = false; assert.equal(link.keepAlive(), false, "fin de match : plus de renvoi"); keep = true;
  env.win.fire("pagehide"); assert.equal(sent.at(-1).idle, true, "page quittée : entrée neutre");
  can = false; assert.equal(link.neutral(), null, "sans joueur contrôlé : rien");
  can = true; link.dispose(); assert.equal(timers.cleared, 1); assert.equal(env.win.listeners() + env.doc.listeners(), 0, "écouteurs retirés");
  assert.equal(link.neutral(), null, "vue fermée : plus rien");
});

// ── Navigation à la manette dans l'interface ───────────────
test("navigation manette : fronts, répétition des directions, reprise sans appui fantôme", () => {
  const nav = createPadNavState({ repeatDelay: 0.4, repeatEvery: 0.1 });
  const pad = makePad();
  pad.press(0); assert.deepEqual(nav.step(pad, 0), [], "reprise : A déjà enfoncé ignoré");
  assert.deepEqual(nav.step(pad, 0.016), []);
  pad.release(0); nav.step(pad, 0.03); pad.press(0);
  assert.deepEqual(nav.step(pad, 0.05), [{ type: "activate" }]);
  pad.release(0); pad.press(13);
  assert.deepEqual(nav.step(pad, 0.1), [{ type: "move", dir: "down" }]);
  assert.deepEqual(nav.step(pad, 0.3), [], "pas de répétition avant le délai");
  assert.deepEqual(nav.step(pad, 0.51), [{ type: "move", dir: "down" }]);
  assert.deepEqual(nav.step(pad, 0.62), [{ type: "move", dir: "down" }]);
  pad.release(13); pad.stick([-0.9, 0.1, 0, 0]);
  assert.deepEqual(nav.step(pad, 0.7), [{ type: "move", dir: "left" }], "stick gauche");
  pad.stick([0, 0, 0, 0]); pad.press(1); pad.press(5); pad.press(9);
  const acts = nav.step(pad, 0.8).map(a => a.type + (a.delta ?? ""));
  assert.deepEqual(acts.sort(), ["back", "menu", "tab1"]);
  pad.release(1); pad.release(5); pad.release(9); pad.press(4);
  assert.deepEqual(nav.step(pad, 0.9), [{ type: "tab", delta: -1 }]);
});

test("navigation manette : stick droit — zone morte du joueur, défilement seulement après une vraie poussée (dérive : rien)", () => {
  const nav = createPadNavState(); const pad = makePad();
  const scrolled = (axes, from, to, dz = 0.2) => { pad.stick(axes); let px = 0, n = 0; for (let t = from; t <= to + 1e-9; t += 1 / 60) for (const a of nav.step(pad, t, { deadzone: dz })) if (a.type === "scroll") { px += a.dy; n++; } return { px, n }; };
  nav.step(pad, 0); // reprise
  assert.deepEqual(scrolled([0, 0, 0, 0.3], 0.02, 1), { px: 0, n: 0 }, "stick qui dérive à 0,3 : la page ne défile pas");
  assert.deepEqual(scrolled([0, 0, 0, 0.4], 1.02, 2, 0.45), { px: 0, n: 0 }, "zone morte du joueur (0,45) respectée");
  const push = scrolled([0, 0, 0, 0.9], 2.02, 2.5); assert.ok(push.px > 300 && push.n > 20, "vraie poussée : défilement " + push.px);
  const hold = scrolled([0, 0, 0, 0.3], 2.52, 3); assert.ok(hold.px > 0 && hold.px < push.px, "poussée relâchée en partie : défilement plus lent");
  assert.equal(scrolled([0, 0, 0, 0], 3.02, 3.2).n, 0, "retour au repos : arrêt");
  assert.equal(scrolled([0, 0, 0, 0.3], 3.22, 4).n, 0, "dérive après le repos : toujours rien");
  assert.ok(scrolled([0, 0, 0, -0.95], 4.02, 4.3).px < 0, "vers le haut");
  // stick gauche bloqué depuis le branchement : aucun déplacement du focus tant qu'il n'est pas revenu au repos
  const nav2 = createPadNavState(); const p2 = makePad(); p2.stick([0.8, 0, 0, 0]);
  const moves = []; for (let t = 0; t < 1.5; t += 1 / 60) moves.push(...nav2.step(p2, t));
  assert.equal(moves.length, 0, "stick bloqué : rien");
  p2.stick([0, 0, 0, 0]); nav2.step(p2, 1.6); p2.stick([0.8, 0, 0, 0]);
  assert.deepEqual(nav2.step(p2, 1.62), [{ type: "move", dir: "right" }], "après le repos : la poussée déplace le focus");
});

test("navigation manette : B ne quitte jamais le site (profondeur d'historique de l'application)", () => {
  const win = new Target(); let st = null; const calls = [];
  win.history = { get state() { return st; }, replaceState(s) { st = s; calls.push(s.llDepth); } };
  const stop = trackHistoryDepth(win);
  assert.equal(historyDepth(win), 0, "arrivée par un lien direct : profondeur 0 (B → accueil)");
  st = null; win.fire("hashchange"); assert.equal(historyDepth(win), 1, "navigation dans l'application : 1");
  st = null; win.fire("hashchange"); assert.equal(historyDepth(win), 2);
  st = { llDepth: 1 }; win.fire("hashchange"); assert.equal(historyDepth(win), 1, "retour arrière : profondeur de l'entrée retrouvée");
  st = null; win.fire("hashchange"); assert.equal(historyDepth(win), 2, "nouvelle page depuis là : 2");
  stop(); assert.equal(win.listeners(), 0);
  assert.equal(historyDepth({ history: { state: { llDepth: -3 } } }), 0); assert.equal(historyDepth({}), 0);
  // rechargement : la profondeur enregistrée est conservée
  const win2 = new Target(); win2.history = { state: { llDepth: 4, other: 1 }, replaceState() { throw new Error("pas d'écriture"); } };
  trackHistoryDepth(win2)(); assert.equal(historyDepth(win2), 4);
});

test("navigation manette : choix spatial du voisin, propriétaires (jeu, capture)", () => {
  const r = (x, y, w = 100, h = 40) => ({ x, y, w, h });
  const cur = r(100, 100); const right = { id: "r", rect: r(240, 104) }, below = { id: "b", rect: r(100, 180) }, far = { id: "f", rect: r(600, 100) }, diag = { id: "d", rect: r(260, 300) };
  const c = [right, below, far, diag];
  assert.equal(pickInDirection(cur, c, "right").id, "r");
  assert.equal(pickInDirection(cur, c, "down").id, "b");
  assert.equal(pickInDirection(cur, c, "up"), null);
  assert.equal(pickInDirection(r(240, 104), [{ id: "x", rect: cur }], "left").id, "x");
  // réglages : depuis un curseur pleine largeur, ↓ va à la case à cocher juste dessous (à gauche),
  // pas au bouton d'un sélecteur plus bas mais centré sous le curseur (smoke « réglages »)
  const slider = r(20, 400, 600, 20), check = { id: "cb", rect: r(20, 432, 16, 16) }, seg = { id: "seg", rect: r(260, 520, 120, 32) };
  assert.equal(pickInDirection(slider, [seg, check], "down").id, "cb");
  assert.equal(pickInDirection(check.rect, [{ id: "s", rect: slider }, seg], "up").id, "s");
  // même ligne : le voisin le plus proche à droite, pas un élément plus loin et décalé
  assert.equal(pickInDirection(r(0, 0, 50, 30), [{ id: "near", rect: r(60, 0, 50, 30) }, { id: "lowfar", rect: r(200, 10, 50, 30) }], "right").id, "near");
  assert.equal(padNavIdle(), false);
  const view = registerPadOwner("view"); assert.equal(matchViewOpen(), true); assert.equal(padNavIdle(), false, "menu ouvert : la manette navigue");
  view.set(true); assert.equal(padNavIdle(), true, "en jeu : la manette pilote le joueur");
  view.set(false); const cap = registerPadOwner("capture"); cap.set(true); assert.equal(padNavIdle(), true);
  cap.release(); view.release(); assert.equal(padNavIdle(), false); assert.equal(matchViewOpen(), false);
});

// ── Serveur : entrée périmée ────────────────────────────────
test("serveur : entrée sans nouvelle depuis ~500 ms considérée neutre (B4) ; un front reçu reste joué une fois", async () => {
  const { ArenaRoom, BTN, STALE_INPUT_MS } = await import("../shared/rooms/arenaRoom.js");
  assert.equal(STALE_INPUT_MS, 500);
  const room = new ArenaRoom({ code: "ST1", opts: { halfSeconds: 60 } });
  let now = 1000; room.inputClock = () => now;
  const c = { id: "c1", pseudo: "Testeur", guestId: "g1234567", send() {} };
  const slot = room.join(c); room.handle("c1", { t: "a.start" }); room.clearTimers();
  const seen = []; const set = room.sim.setInput.bind(room.sim);
  room.sim.setInput = (s, i) => { if (s === slot) seen.push(i); return set(s, i); };
  room.handle("c1", { t: "a.in", mx: 1, mz: 0, aim: 0, b: BTN.sprint | BTN.press });
  room.step(); assert.equal(seen.at(-1).mx, 1); assert.equal(seen.at(-1).sprint, true);
  now += 400; room.step(); assert.equal(seen.at(-1).mx, 1, "toujours frais à 400 ms");
  now += 200; room.step();
  assert.equal(seen.at(-1).mx, 0); assert.equal(seen.at(-1).sprint, false); assert.equal(seen.at(-1).press, false, "périmée : neutre");
  room.handle("c1", { t: "a.in", mx: 0, mz: 1, aim: 0, b: BTN.pass }); now += 900; room.step();
  assert.equal(seen.at(-1).pass, true, "le front est joué"); assert.equal(seen.at(-1).mz, 0);
  room.handle("c1", { t: "a.in", mx: -1, mz: 0, aim: 0, b: 0 }); room.step(); assert.equal(seen.at(-1).mx, -1, "nouvelle entrée : de nouveau active");
  room.handle("c1", { t: "a.in", mx: 1, mz: 0, aim: 0, b: BTN.sprint, idle: true }); room.step();
  assert.equal(seen.at(-1).mx, 0, "entrée « idle » du client : neutre aussitôt"); assert.equal(seen.at(-1).sprint, false);
  room.close();
});

test("serveur : entrée neutre ou périmée pendant un tir chargé — le tir est annulé, pas frappé ; relâcher normalement frappe", async () => {
  const { ArenaRoom, BTN } = await import("../shared/rooms/arenaRoom.js");
  const charged = (endWith) => {
    const room = new ArenaRoom({ code: "CHG", opts: { halfSeconds: 60 } });
    let now = 1000; room.inputClock = () => now;
    const slot = room.join({ id: "c1", pseudo: "Testeur", guestId: "g1234567", send() {} }); room.handle("c1", { t: "a.start" }); room.clearTimers();
    const sim = room.sim; sim.phase = "play"; sim.ball.owner = slot; const p = sim.players[slot];
    for (const o of sim.players) if (o !== p) { o.x = 20; o.z = 8; }
    Object.assign(p, { kickCd: 0, shootLock: false });
    const ev0 = sim.events.length;
    for (let k = 0; k < 10; k++) { room.handle("c1", { t: "a.in", mx: 0, mz: 0, aim: 0, b: BTN.shoot }); now += 33; room.step(); }
    const wasCharging = p.charging;
    endWith(room, () => { now += 33; room.step(); });
    const out = { wasCharging, shots: sim.events.slice(ev0).filter(e => e.type === "SHOT").length, owner: sim.ball.owner === slot, charging: p.charging };
    room.close(); return out;
  };
  const stale = charged((room, tick) => { for (let k = 0; k < 18; k++) tick(); }); // ~600 ms sans nouvelle
  assert.deepEqual(stale, { wasCharging: true, shots: 0, owner: true, charging: false }, "entrée périmée : charge annulée, ballon gardé");
  const idle = charged((room, tick) => { room.handle("c1", { t: "a.in", mx: 0, mz: 0, aim: 0, b: 0, idle: true }); tick(); tick(); });
  assert.deepEqual(idle, { wasCharging: true, shots: 0, owner: true, charging: false }, "onglet masqué / page quittée : charge annulée");
  const released = charged((room, tick) => { room.handle("c1", { t: "a.in", mx: 0, mz: 0, aim: 0, b: 0 }); tick(); });
  assert.equal(released.shots, 1, "relâchement normal : le tir part");
});

test("serveur figé (boucle bloquée ≥ 100 ms) : le retard ne compte pas dans l'âge des entrées ; un client parti reste neutralisé", async () => {
  const { ArenaRoom, BTN } = await import("../shared/rooms/arenaRoom.js");
  const room = new ArenaRoom({ code: "STL", opts: { halfSeconds: 60 } });
  let now = 1000; room.inputClock = () => now;
  const slot = room.join({ id: "c1", pseudo: "Testeur", guestId: "g1234567", send() {} }); room.handle("c1", { t: "a.start" }); room.clearTimers();
  const seen = []; const set = room.sim.setInput.bind(room.sim);
  room.sim.setInput = (s, i) => { if (s === slot) seen.push(i); return set(s, i); };
  room.handle("c1", { t: "a.in", mx: 1, mz: 0, aim: 0, b: BTN.sprint });
  now += 300; room.step();
  now += 700; room.holdInputAge(700); room.step(); // 700 ms de blocage : les a.in envoyés entre-temps ne sont pas encore lus
  assert.equal(seen.at(-1).mx, 1, "pas de neutralisation à tort"); assert.equal(seen.at(-1).sprint, true);
  now += 40; room.holdInputAge(40); room.step(); assert.equal(seen.at(-1).mx, 1, "retard ordinaire : rien à compenser");
  now += 600; room.step(); assert.equal(seen.at(-1).mx, 0, "sans nouvelle ensuite : neutre"); assert.equal(seen.at(-1).sprint, false);
  room.handle("c1", { t: "a.in", mx: 1, mz: 0, aim: 0, b: 0, idle: true }); room.holdInputAge(900); room.step();
  assert.equal(seen.at(-1).mx, 0, "entrée idle : toujours neutre");
  room.close();
});
