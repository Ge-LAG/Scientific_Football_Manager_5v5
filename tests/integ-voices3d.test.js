// Intégration vague 2, I2 : voix des joueurs dans la vue de match — bulles au-dessus des avatars (calque instancié,
// 1 appel de dessin au plus), journal accessible (role="log", FR/EN), bulle sur le terrain 2D du Manager, et
// synchronisation labiale (impulsions sur les os mouthO / mouthS à chaque frontière de mot de la synthèse vocale ;
// rien sans frontières). Canal vocal réel avec un faux speechSynthesis et un temps virtuel.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createVoiceChannel, lipStrength } from "../src/audio/commentator.js";
import { createSpeech } from "../src/audio/voices.js";
import { bindMatchCommentary } from "../src/audio/useCommentary.js";
import { createBubbleMirror, MIRROR_MAX } from "../src/audio/bubbleMirror.js";
import { BUBBLE_MS } from "../src/audio/barks.js";
import { getPlayer } from "../shared/data/content.js";
import fr from "../src/i18n/fr.js";
import en from "../src/i18n/en.js";
import { fakeTime, fakeSynth, FakeUtterance, fakeEngine, voice, tOf } from "./fake-speech.js";

const any = () => new Proxy(function () {}, { get: (o, k) => (k === Symbol.toPrimitive ? () => 0 : k === "width" || k === "height" || k === "length" ? 0 : any()), apply: () => any(), set: () => true });
// contexte 2D minimal pour les bulles : mesure ≈ 0,55 × corps × lettres, textes écrits relevés
function textCtx(texts = []) {
  let font = "10px sans-serif";
  const grad = { addColorStop() {} };
  const t = { get font() { return font; }, set font(v) { font = String(v); }, measureText: s => ({ width: String(s).length * (+(/(\d+)px/.exec(font)?.[1] || 10)) * 0.55 }), fillText: s => texts.push(String(s)), createLinearGradient: () => grad, createRadialGradient: () => grad };
  return new Proxy(t, { get: (o, k) => (k in o ? o[k] : any()), set: (o, k, v) => { o[k] = v; return true; } });
}
let createSpeechBubbles, wrapBubbleText, BUBBLE_FADE, BUBBLE_LIFT, createAvatar, bubbleTexts, TALK_S;
before(async () => {
  globalThis.document ??= { createElement: () => ({ width: 0, height: 0, style: {}, getContext: () => textCtx() }) };
  ({ createSpeechBubbles, wrapBubbleText, BUBBLE_FADE, BUBBLE_LIFT } = await import("../src/three/visual/overlays.js"));
  ({ createAvatar } = await import("../src/three/visual/avatar.js"));
  ({ TALK_S } = await import("../src/three/visual/avatar/anim.js"));
  ({ bubbleTexts } = await import("../src/three/arenaView.js"));
});

test("bulles 3D : coupe du texte en 2 lignes au plus, « … » au-delà", () => {
  const m = s => s.length * 10;
  assert.deepEqual(wrapBubbleText(m, "Ici !", 200), ["Ici !"]);
  assert.deepEqual(wrapBubbleText(m, "Protocole de Triage !", 120), ["Protocole de", "Triage !"]);
  const long = wrapBubbleText(m, "Le slogan de ce scientifique est vraiment beaucoup trop long pour une bulle", 120, 2);
  assert.equal(long.length, 2);
  assert.ok(long[1].endsWith("…") && long.every(l => m(l) <= 120), long.join(" / "));
  assert.deepEqual(wrapBubbleText(m, "   ", 120), []);
  assert.ok(wrapBubbleText(m, "Anticonstitutionnellement", 100)[0].endsWith("…"), "mot unique trop long tronqué");
});

test("bulles 3D : un seul maillage instancié, visible seulement pendant une réplique (0 appel de dessin sinon), fondu, place au-dessus de l'étiquette", () => {
  const b = createSpeechBubbles({ rows: 3 });
  assert.equal(b.mesh.isInstancedMesh, true); assert.equal(b.mesh.count, 3);
  assert.equal(b.mesh.visible, false, "aucune bulle : maillage masqué (aucun appel de dessin)");
  const pos = { 2: { x: 4, y: 2.3, z: -1 } };
  const posOf = s => pos[s] || null;
  b.show(2, "Ici !", BUBBLE_MS, 10);
  assert.equal(b.mesh.visible, true);
  b.update(10, posOf);
  assert.ok(b.alpha(0) < 0.05, "apparition en fondu");
  b.update(10 + BUBBLE_FADE, posOf);
  assert.equal(b.alpha(0), 1);
  const m = new THREE.Matrix4(), p = new THREE.Vector3(), sc = new THREE.Vector3(), q = new THREE.Quaternion();
  b.mesh.getMatrixAt(0, m); m.decompose(p, q, sc);
  assert.deepEqual([p.x, p.z], [4, -1]);
  assert.ok(Math.abs(p.y - sc.y / 2 - (2.3 + BUBBLE_LIFT * 0.4)) < 1e-6, "pointe de la bulle juste au-dessus de l'étiquette du joueur");
  assert.ok(sc.x > 1.2 && sc.y > 0.4);
  // taille selon la distance à la caméra : plus grande vue de loin (télé), plus petite tout près, bornée
  const sizeAt = d => { b.update(10.4, posOf, false, { x: 4, y: 2.3 + BUBBLE_LIFT, z: -1 + d }); b.mesh.getMatrixAt(0, m); m.decompose(p, q, sc); return sc.x; };
  const near = sizeAt(3), mid = sizeAt(14), far = sizeAt(30), veryFar = sizeAt(80);
  assert.ok(near < mid && mid < far, `${near.toFixed(2)} < ${mid.toFixed(2)} < ${far.toFixed(2)}`);
  assert.equal(far, veryFar, "plafonnée");
  assert.ok(Math.abs(mid - 1.5) < 0.05);
  // même joueur : la bulle est remplacée (même ligne d'atlas), pas dupliquée
  assert.equal(b.show(2, "Passe !", BUBBLE_MS, 10.5), 0);
  assert.deepEqual(b.active(10.5).map(x => x.text), ["Passe !"]);
  // joueur non affiché : bulle masquée sans erreur
  b.show(7, "Loin !", BUBBLE_MS, 10.6);
  assert.equal(b.update(10.7, posOf), true);
  b.mesh.getMatrixAt(1, m); assert.equal(m.elements[0], 0, "slot 7 absent : taille nulle, rien d'affiché");
  // fin : fondu de sortie puis maillage masqué
  b.update(10.5 + BUBBLE_MS / 1000 + BUBBLE_FADE / 2, posOf);
  assert.ok(b.alpha(0) > 0 && b.alpha(0) < 1, "disparition en fondu");
  assert.equal(b.update(12.5, posOf), false);
  assert.equal(b.mesh.visible, false, "plus de bulle : de nouveau 0 appel de dessin");
  assert.deepEqual(b.active(12.5), []);
  // plus de répliques simultanées que de lignes : la plus ancienne est remplacée
  for (const [i, s] of [0, 1, 2, 3].entries()) b.show(s, "R" + s, 3000, 20 + i * 0.1);
  assert.deepEqual(b.active(20.5).map(x => x.slot).sort(), [1, 2, 3]);
  b.dispose();
});

// DOM minimal : éléments avec attributs, enfants, texte
function fakeDoc() {
  const el = tag => ({
    tag, attrs: {}, childNodes: [], textContent: "", className: "", parentNode: null,
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k]; },
    appendChild(c) { c.parentNode = this; this.childNodes.push(c); return c; },
    removeChild(c) { this.childNodes.splice(this.childNodes.indexOf(c), 1); c.parentNode = null; return c; },
    get firstChild() { return this.childNodes[0] || null; },
    remove() { this.parentNode?.removeChild(this); },
  });
  return { createElement: el };
}

test("journal accessible des bulles : role=log poli, libellé, masqué à l'écran, lignes FR/EN, borné, retiré à la fermeture", () => {
  const doc = fakeDoc(), box = doc.createElement("div");
  const mirror = createBubbleMirror(box, { label: fr["comm.bubbles"], doc });
  const log = box.childNodes[0];
  assert.equal(log.attrs.role, "log"); assert.equal(log.attrs["aria-live"], "polite");
  assert.equal(log.attrs["aria-label"], "Répliques des joueurs");
  assert.match(log.attrs.style, /position:absolute;width:1px;height:1px/);
  const fmt = (cat, name, text) => tOf(cat)("comm.bubble", { name, text });
  mirror.show(fmt(fr, "Marie Curie", "Ici !"));
  assert.equal(log.childNodes[0].textContent, "Marie Curie : « Ici ! »");
  mirror.setLabel(en["comm.bubbles"]); assert.equal(log.attrs["aria-label"], "Player shouts");
  for (let i = 0; i < MIRROR_MAX + 3; i++) mirror.show(fmt(en, "Marie Curie", "Pass " + i));
  assert.equal(log.childNodes.length, MIRROR_MAX); assert.equal(mirror.lines.length, MIRROR_MAX);
  assert.equal(mirror.lines.at(-1), `Marie Curie: “Pass ${MIRROR_MAX + 2}”`);
  assert.equal(mirror.show("   "), false, "ligne vide ignorée");
  mirror.dispose();
  assert.equal(box.childNodes.length, 0, "journal retiré avec la vue");
  // sans DOM (serveur, tests) : aucune erreur
  const none = createBubbleMirror(null, { doc: null });
  assert.equal(none.show("x"), true); none.dispose();
  // la vue 3D formate la ligne dans la langue de l'interface (mêmes catalogues)
  assert.equal(bubbleTexts("fr").line("Loïc", "Ici !"), "Loïc : « Ici ! »");
  assert.equal(bubbleTexts("en").line("Loïc", "Here!"), "Loïc: “Here!”");
  assert.equal(bubbleTexts("en").label, en["comm.bubbles"]);
});

// ── Synchronisation labiale : canal vocal réel, faux speechSynthesis qui émet (ou non) des frontières de mots ──
const VOICES = [voice("Microsoft Paul - French (France)", "fr-FR", { local: true }), voice("Google français", "fr-FR")];
function setup(settings = {}) {
  const time = fakeTime(), synth = fakeSynth(VOICES), engine = fakeEngine(0.8);
  const speech = createSpeech({ window: null, synth, Utterance: FakeUtterance, setTimeout: time.setTimeout, clearTimeout: time.clearTimeout, now: time.now });
  const ch = createVoiceChannel({ engine, speech, now: time.now, setInterval: time.setInterval, clearInterval: time.clearInterval, setTimeout: time.setTimeout, clearTimeout: time.clearTimeout });
  ch.setSettings(settings);
  const lips = [], bubbles = [];
  ch.onLip((slot, w) => lips.push({ slot, w }));
  ch.onBubble((slot, text) => bubbles.push({ slot, text }));
  ch.setContext({ mySlot: 2, myTeam: 0, owner: 2 });
  return { time, synth, ch, lips, bubbles };
}
const word = (u, charIndex, charLength) => u.onboundary?.({ name: "word", charIndex, charLength });

test("synchronisation labiale : une impulsion par mot de la réplique en cours (frontières de la synthèse vocale), pour le joueur qui parle", () => {
  const s = setup();
  s.ch.bark({ kind: "call", slot: 2, charId: "loic", team: 0, text: "Passe-moi le ballon !", lang: "fr" });
  const u = s.synth.current;
  assert.equal(u.text, "Passe-moi le ballon !");
  s.synth.start();
  word(u, 0, 9); word(u, 10, 2); word(u, 13, 6);
  u.onboundary?.({ name: "sentence", charIndex: 0, charLength: 21 }); // phrase : pas une syllabe
  assert.deepEqual(s.lips.map(l => l.slot), [2, 2, 2]);
  assert.ok(s.lips[0].w > s.lips[1].w, "mot long : bouche plus ouverte");
  assert.ok(s.lips.every(l => l.w >= 0.45 && l.w <= 1));
  assert.equal(s.ch.lips, 3);
  s.synth.end();
  word(u, 13, 6);
  assert.equal(s.lips.length, 3, "après la fin de la réplique : plus rien");
  // ligne du commentateur : pas une bouche de joueur
  s.time.advance(6000);
  s.ch.say({ prio: 60, text: "Quel arrêt du gardien !", lang: "fr" });
  word(s.synth.current, 0, 4);
  assert.equal(s.lips.length, 3, "le commentateur n'anime aucun avatar");
});

test("synchronisation labiale : sans frontières de mots (voix en ligne), en sourdine ou sans synthèse → aucune impulsion, la bulle reste", () => {
  const s = setup();
  s.ch.bark({ kind: "celebrate", slot: 4, charId: "franck", team: 0, text: "Ouiii !", lang: "fr" });
  s.synth.start(); s.time.advance(800); s.synth.end();
  assert.deepEqual(s.lips, [], "voix sans frontières : aucun effet (pas d'animation inventée)");
  assert.deepEqual(s.bubbles, [{ slot: 4, text: "Ouiii !" }]);
  const muted = setup({ muted: true });
  muted.ch.bark({ kind: "celebrate", slot: 4, charId: "franck", team: 0, text: "Ouiii !", lang: "fr" });
  assert.equal(muted.synth.spoken.length, 0); assert.equal(muted.lips.length, 0);
  assert.equal(muted.bubbles.length, 1, "en sourdine : bulle seule (accessibilité)");
  // force : longueur du mot lue dans le texte quand charLength manque
  assert.equal(lipStrength({ charIndex: 0 }, "Ici !"), lipStrength({ charLength: 3 }));
  assert.ok(lipStrength({}) >= 0.45 && lipStrength({ charLength: 40 }) === 1);
});

test("useMatchCommentary transmet bulles et impulsions à la vue (onBubble, onLip relus en direct), plus rien après dispose", async () => {
  const s = setup();
  const got = { bubbles: [], lips: [] };
  const live = { t: tOf(fr), lang: "fr", getSlots: () => [], teams: [{ name: "A" }, { name: "B" }], onBubble: (slot, text) => got.bubbles.push(slot + ":" + text), onLip: (slot, w) => got.lips.push(slot) };
  const mods = { voice: s.ch, commentator: { createMatchCommentary: () => ({ event() {}, hud() {}, setPaused() {}, dispose() {} }) } };
  const b = bindMatchCommentary(() => live, { loaded: () => mods });
  s.ch.bark({ kind: "call", slot: 3, charId: "theo", team: 0, text: "À moi !", lang: "fr" });
  s.synth.start(); word(s.synth.current, 0, 1);
  assert.deepEqual(got.bubbles, ["3:À moi !"]); assert.deepEqual(got.lips, [3]);
  live.onLip = (slot) => got.lips.push("new" + slot); // la page change de vue : relu à chaque appel
  word(s.synth.current, 2, 4);
  assert.deepEqual(got.lips, [3, "new3"]);
  b.dispose();
  word(s.synth.current, 2, 4);
  assert.equal(got.lips.length, 2, "désabonné");
});

test("avatar : impulsion de parole → bouche « O » ouverte, puis « S » étirée, puis neutre (os mouthO / mouthS)", () => {
  const av = createAvatar(getPlayer("loic"), { quality: "low", ownOverlays: false });
  const step = dt => av.setState({ speed: 0, action: "idle" }, dt);
  step(0.05);
  assert.equal(av.mouth, "N", "au repos : bouche neutre");
  av.mouthPulse(1);
  step(0.02);
  assert.equal(av.mouth, "O"); assert.equal(av.talking, true);
  const skel = (() => { let k = null; av.group.traverse(o => { if (o.isSkinnedMesh && !k) k = o.skeleton; }); return k; })();
  const open = skel.bones.find(b => b.name === "mouthO").scale.y;
  assert.ok(open > 0.5, "os mouthO déployé");
  step(TALK_S * 0.55);
  assert.equal(av.mouth, "S", "lèvres étirées en fin de syllabe");
  step(TALK_S);
  assert.equal(av.mouth, "N"); assert.equal(av.talking, false);
  // syllabe suivante plus petite : la bouche s'ouvre moins (alternance)
  av.mouthPulse(1); step(0.02);
  const second = skel.bones.find(b => b.name === "mouthO").scale.y;
  assert.ok(second < open, `deuxième syllabe moins ouverte (${second.toFixed(2)} < ${open.toFixed(2)})`);
  // impulsions répétées (mots enchaînés) : jamais d'état invalide
  for (let i = 0; i < 30; i++) { av.mouthPulse(Math.random()); step(0.016 + Math.random() * 0.1); assert.ok(["O", "S", "N"].includes(av.mouth)); }
  // rendu lent (pas de 0,25 s, plus long qu'une impulsion) : la bouche s'ouvre quand même pendant une image
  step(1); assert.equal(av.mouth, "N");
  av.mouthPulse(1); step(0.25);
  assert.equal(av.mouth, "O", "impulsion neuve toujours montrée");
  step(0.25); assert.equal(av.mouth, "N");
  av.dispose();
});

test("terrain 2D du Manager : bulle au-dessus du jeton du joueur (fondu), journal accessible dans la langue de la page", async () => {
  const { createPitchRenderer } = await import("../src/render2d/pitch.js");
  const texts = [];
  let rafCb = null;
  globalThis.window ??= { devicePixelRatio: 1 };
  globalThis.requestAnimationFrame = f => { rafCb = f; return 1; };
  globalThis.cancelAnimationFrame = () => {};
  const canvas = { width: 0, height: 0, getContext: () => textCtx(texts), parentElement: null };
  const t = tOf(en);
  const rend = createPitchRenderer(canvas, { bubbleLabel: () => t("comm.bubbles"), bubbleLine: (name, text) => t("comm.bubble", { name, text }) });
  const meta = { home: { colors: ["#00F0FF", "#111"], ids: new Set(["loic"]), keeper: "x" }, away: { colors: ["#FF00E5", "#111"], ids: new Set(["theo"]), keeper: "y" } };
  rend.setMeta(meta);
  const snap = { p: { loic: [40, 30, 90], theo: [60, 30, 80] }, ball: { x: 50, y: 30, h: 0, o: null }, pu: [], debuff: [] };
  rend.push(snap, 100); rend.push(snap, 100);
  assert.equal(rend.bubble("loic", "  Here!  ", 1500), true);
  assert.equal(rend.bubble("inconnu", "x"), false, "personnage inconnu : rien");
  assert.equal(rend.bubble("theo", "   "), false, "texte vide : rien");
  assert.deepEqual(rend.bubbles, [{ id: "loic", text: "Here!" }]);
  assert.deepEqual(rend.mirror, [`${getPlayer("loic").nom}: “Here!”`], "ligne lue dans la langue de la page");
  const now = performance.now();
  texts.length = 0; rafCb(now + 400);
  assert.ok(texts.includes("Here!"), "bulle dessinée au-dessus du jeton : " + texts.join("|"));
  texts.length = 0; rafCb(now + 2000);
  assert.ok(!texts.includes("Here!"), "expirée après ~1,5 s");
  assert.deepEqual(rend.bubbles, []);
  rend.destroy();
});
