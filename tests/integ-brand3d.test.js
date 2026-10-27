// Intégration vague 2, I3 : la marque Pro Scientific Soccer dans le stade 3D (ruban LED, bandeau « BUT ! », écran
// géant au repos, rond central) et en filigrane du terrain 2D du Manager ; textes des textures en FR / EN selon la
// langue, plus aucun « LAB LEAGUE » ni texte français figé. Rendu réel des modules (sans WebGL : contextes 2D
// enregistreurs, graphe de scène three construit sous Node).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { BRAND, brandTagline } from "../shared/brand.js";
import { drawLedRibbon, drawGoalBanner, drawCentreDecal, ledItems, brandOf, PSS_BRAND, DEFAULT_LED } from "../src/three/visual/brandTextures.js";
import { drawJumbotron, jumboMode, jumboKey, JUMBO, DEFAULT_LABELS } from "../src/three/visual/jumbotron.js";
import fr from "../src/i18n/fr.js";
import en from "../src/i18n/en.js";

// Contexte 2D enregistreur : textes écrits (fillText / strokeText), appels de tracé ; mesure ≈ 0,55 × corps × lettres
function recCtx(log = { texts: [], calls: 0 }) {
  let font = "10px sans-serif";
  const size = () => +(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] || 10);
  const grad = { addColorStop() {} };
  const target = {
    globalAlpha: 1,
    get font() { return font; }, set font(v) { font = String(v); },
    measureText: t => ({ width: String(t).length * size() * 0.55 }),
    fillText: t => { log.texts.push(String(t)); }, strokeText: t => { log.texts.push(String(t)); },
    createLinearGradient: () => grad, createRadialGradient: () => grad, createPattern: () => null,
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(Math.max(0, w * h * 4)) }), putImageData() {},
  };
  return new Proxy(target, {
    get: (o, k) => (k in o ? o[k] : () => { log.calls++; }),
    set: (o, k, v) => { o[k] = v; return true; },
  });
}
const LEGACY = /LAB\s*LEAGUE|ARÈNE DU LABO|SCIENTIFIC FOOTBALL/i;
// textes français qui ne doivent pas apparaître dans une texture en anglais
const FRENCH_ONLY = /\bBUT\b|\bADN\b|MI-TEMPS|EN DIRECT|RALENTI|Là où/;
const labelsOf = cat => ({ goal: cat["arena.jumbo.goal"], replay: cat["arena.replay"], halftime: cat["mr.halftime"].toUpperCase(), fullTime: cat["mr.fullTime"].toUpperCase(), live: cat["arena.jumbo.live"], half: [cat["arena.jumbo.half1"], cat["arena.jumbo.half2"]], ownGoal: cat["arena.jumbo.ownGoal"], tagline: brandTagline(cat === en ? "en" : "fr"), led: [cat["arena.led.goalDt"], cat["arena.led.chem"]] });

test("ruban LED : logo PSS (emblème + nom en lettrage plein), formules dans la langue, tout tient dans la largeur", () => {
  for (const [cat, lang] of [[fr, "fr"], [en, "en"]]) {
    const log = { texts: [], calls: 0 }, marks = [], words = [];
    const brand = { mark: (g, cx, cy, size) => marks.push({ cx, cy, size }), wordmark: (g, x, y, h, o) => { words.push({ x, y, h, layout: o?.layout }); return { width: h * 14, height: h }; } };
    const info = drawLedRibbon(recCtx(log), 2048, 128, { labels: labelsOf(cat), brand });
    assert.equal(marks.length, 1, "un emblème par répétition du ruban");
    assert.ok(marks[0].size > 60 && marks[0].size <= 128, `emblème ${marks[0].size}px`);
    assert.ok(words.some(w => w.layout === "line" && w.h > 20), "nom « PRO SCIENTIFIC SOCCER » en lettrage vectoriel");
    assert.ok(info.texts.includes(BRAND.name.toUpperCase()));
    assert.ok(log.texts.includes("E = mc²"));
    assert.ok(log.texts.includes(cat["arena.led.goalDt"]) && log.texts.includes(cat["arena.led.chem"]), lang);
    assert.ok(!log.texts.some(t => LEGACY.test(t)), log.texts.join("|"));
    if (lang === "en") assert.ok(!log.texts.some(t => FRENCH_ONLY.test(t)), "EN : " + log.texts.join("|"));
    assert.ok(info.scale > 0.3 && info.scale <= 1);
    assert.ok(marks[0].cx - marks[0].size / 2 >= 0 && marks[0].cx + marks[0].size / 2 <= 2048);
  }
  // marque réelle (brandCanvas.js) : dessinée sans erreur, sans texte (lettrage = tracés)
  const log = { texts: [], calls: 0 };
  drawLedRibbon(recCtx(log), 2048, 128, { labels: labelsOf(en) });
  assert.ok(log.calls > 100, "tracés du logo");
  assert.ok(!log.texts.some(t => LEGACY.test(t) || FRENCH_ONLY.test(t)), log.texts.join("|"));
  // dessinateur défaillant : le ruban garde ses formules
  const broken = { texts: [], calls: 0 };
  assert.doesNotThrow(() => drawLedRibbon(recCtx(broken), 2048, 128, { labels: labelsOf(fr), brand: () => { throw new Error("logo"); } }));
  assert.ok(broken.texts.includes("E = mc²"));
  // libellés absents : français par défaut
  assert.deepEqual(ledItems().filter(i => i.kind === "text").map(i => i.text), ["E = mc²", ...DEFAULT_LED.led]);
});

test("bandeau « BUT ! » des LED : libellé de la langue courante, deux fois par texture", () => {
  const f = { texts: [] }, e = { texts: [] };
  assert.deepEqual(drawGoalBanner(recCtx(f), 1024, 128, fr["arena.jumbo.goal"]), [fr["arena.jumbo.goal"], fr["arena.jumbo.goal"]]);
  assert.deepEqual(drawGoalBanner(recCtx(e), 1024, 128, en["arena.jumbo.goal"]), [en["arena.jumbo.goal"], en["arena.jumbo.goal"]]);
  assert.ok(!e.texts.some(t => /BUT/.test(t)), "plus de « BUT ! » figé dans la texture anglaise");
  assert.ok(!f.texts.some(t => /GOAL/.test(t)));
});

test("écran géant au repos : logo complet + slogan dans la langue + affiche du match, avant le premier coup d'envoi", () => {
  assert.equal(jumboMode({ idle: true, phase: "kickoff" }), "idle");
  assert.equal(jumboMode({ idle: true, replay: true }), "replay", "le ralenti passe avant");
  assert.equal(jumboMode({ idle: true, goalUntil: 5, now: 1 }), "goal");
  assert.notEqual(jumboKey({ idle: true, phase: "kickoff" }), jumboKey({ phase: "kickoff" }), "repos → direct : redessin");
  const teams = [{ name: "Labo Alpha", color: "#00F0FF" }, { name: "Labo Oméga", color: "#FF00E5" }];
  for (const [cat, lang] of [[fr, "fr"], [en, "en"]]) {
    const log = { texts: [] }, lockups = [];
    const mode = drawJumbotron(recCtx(log), { idle: true, phase: "kickoff", score: [0, 0], teams, labels: labelsOf(cat) }, {
      brandLockup: (g, x, y, h, o) => { lockups.push({ x, y, h, variant: o.variant }); return { width: h * 3, height: h }; },
    });
    assert.equal(mode, "idle");
    assert.deepEqual(lockups.map(l => l.variant).sort(), ["compact", "full"], "logo complet (face avant) et compact (faces latérales)");
    const full = lockups.find(l => l.variant === "full");
    assert.equal(full.x, JUMBO.FRONT_W / 2); assert.ok(full.h >= 150, "logo bien visible");
    assert.ok(log.texts.includes(brandTagline(lang)), `slogan ${lang}`);
    assert.ok(log.texts.includes("LABO ALPHA") && log.texts.includes("LABO OMÉGA"));
    assert.ok(!log.texts.some(t => /\d\s+–\s+\d/.test(t)), "pas de tableau de score au repos");
  }
  // sans logo complet (dessinateur absent ou défaillant) : emblème + nom en texte
  const log = { texts: [] }, marks = [];
  drawJumbotron(recCtx(log), { idle: true, teams }, { brandDrawer: (g, cx, cy, s) => marks.push(s), brandLockup: () => { throw new Error("x"); } });
  assert.ok(log.texts.includes(BRAND.name.toUpperCase()) && log.texts.includes(BRAND.short));
  assert.ok(marks.length >= 2);
  // libellés par défaut : slogan français
  assert.equal(DEFAULT_LABELS.tagline, brandTagline("fr"));
});

test("rond central : emblème PSS peint (couche de base) et en halo (couche émissive), centré", () => {
  const calls = [];
  const spy = (g, cx, cy, size, o) => calls.push({ cx, cy, size, theme: o?.theme, alpha: o?.alpha });
  drawCentreDecal(recCtx(), 1024, 614, 174, { brand: spy });
  drawCentreDecal(recCtx(), 1024, 614, 174, { glow: true, brand: spy });
  assert.equal(calls.length, 2);
  assert.ok(calls.every(c => c.cx === 0 && c.cy === 0 && c.size === 174), "dessiné au centre du repère translaté");
  assert.equal(calls[0].theme, "dark"); assert.equal(calls[1].theme, "mono");
  assert.ok(calls[1].alpha < calls[0].alpha, "halo plus discret que la peinture");
  assert.doesNotThrow(() => drawCentreDecal(recCtx(), 10, 10, 50, { brand: () => { throw new Error("x"); } }));
  // normalisation des dessinateurs (API historique : fonction = emblème)
  const fn = () => {};
  assert.equal(brandOf(fn).mark, fn); assert.equal(brandOf(fn).wordmark, PSS_BRAND.wordmark);
  assert.equal(brandOf(null), PSS_BRAND); assert.equal(brandOf(PSS_BRAND), PSS_BRAND); assert.equal(brandOf({ lockup: fn }).lockup, fn);
});

// ── Stade complet sous Node (graphe de scène three, canvas enregistreurs) ──
const allTexts = [];
let createStadium;
before(async () => {
  globalThis.document ??= { createElement: () => ({ width: 0, height: 0, style: {}, getContext: () => recCtx({ texts: allTexts, calls: 0 }) }) };
  ({ createStadium } = await import("../src/three/visual/stadium.js"));
});

test("stade : marque dans les textures 3D (ruban, bandeau, écran géant), suit la langue, aucun ancien nom", () => {
  allTexts.length = 0;
  const st = createStadium(new THREE.Scene(), { quality: "low", labels: labelsOf(en) });
  assert.ok(st.brand.led.includes(BRAND.name.toUpperCase()));
  assert.ok(st.brand.led.includes(en["arena.led.goalDt"]));
  assert.deepEqual(st.brand.goalBanner, [en["arena.jumbo.goal"], en["arena.jumbo.goal"]]);
  assert.ok(!allTexts.some(t => LEGACY.test(t)), "aucune texture du stade n'écrit l'ancien nom : " + allTexts.filter(t => LEGACY.test(t)).join("|"));
  assert.ok(!allTexts.some(t => FRENCH_ONLY.test(t)), "stade en anglais : aucun texte français figé : " + allTexts.filter(t => FRENCH_ONLY.test(t)).join("|"));
  // changement de langue : ruban et bandeau redessinés
  st.setLabels(labelsOf(fr));
  assert.ok(st.brand.led.includes(fr["arena.led.chem"]));
  assert.deepEqual(st.brand.goalBanner, [fr["arena.jumbo.goal"], fr["arena.jumbo.goal"]]);
  st.dispose();
});

test("stade : écran géant au repos jusqu'au premier jeu (Arène), directement en direct pour un spectateur arrivé en cours de match", () => {
  const teams = [{ name: "A", color: "#f00" }, { name: "B", color: "#0ff" }];
  const st = createStadium(new THREE.Scene(), { quality: "low" });
  assert.equal(st.brand.jumboMode, "idle", "à la création : écran de repos");
  st.setScoreboard({ score: [0, 0], clock: 180, half: 1, phase: "kickoff", teams });
  assert.equal(st.brand.jumboMode, "idle", "coup d'envoi initial : toujours la marque");
  st.setScoreboard({ score: [0, 0], clock: 179, half: 1, phase: "play", teams });
  assert.equal(st.brand.jumboMode, "live");
  st.setScoreboard({ score: [1, 0], clock: 150, half: 1, phase: "kickoff", teams });
  assert.equal(st.brand.jumboMode, "live", "coup d'envoi après un but : tableau de score");
  st.resetMatch();
  assert.equal(st.brand.jumboMode, "idle", "revanche : de nouveau la marque");
  st.dispose();
  const spec = createStadium(new THREE.Scene(), { quality: "low" });
  spec.setScoreboard({ score: [0, 0], clock: 0, half: 2, phase: "kickoff", teams });
  assert.equal(spec.brand.jumboMode, "live", "spectateur arrivé à la reprise : pas d'écran de repos");
  spec.dispose();
});

test("stade : marque injectée (setBrandDrawer) appliquée à l'écran géant, au ruban LED et au rond central ; null = logo PSS", () => {
  const sizes = [];
  const spy = (g, cx, cy, size) => sizes.push(size);
  // à la construction : rond central (base + halo) et ruban LED dessinés avec la marque fournie
  const st = createStadium(new THREE.Scene(), { quality: "high", brand: spy });
  const s = 2048 / (2 * 20); // px par mètre de la texture du terrain (high)
  assert.equal(sizes.filter(v => Math.abs(v - 3.4 * s) < 1e-6).length, 2, "emblème de 3,4 m au rond central (base + halo)");
  assert.ok(sizes.some(v => v > 60 && v <= 128), "emblème du ruban LED");
  assert.equal(st.brand.custom, true);
  sizes.length = 0;
  const rev = st.brand.rev;
  st.setBrandDrawer(spy);
  assert.equal(st.brand.rev, rev + 1);
  assert.ok(sizes.filter(v => Math.abs(v - 3.4 * s) < 1e-6).length === 2, "rond central repeint");
  assert.ok(sizes.some(v => v > 60 && v <= 128), "ruban LED redessiné");
  assert.ok(sizes.some(v => v >= 90 && v < 130), "emblème de l'écran géant (logo complet au repos : compact, emblème en repli)");
  st.setBrandDrawer(null);
  assert.equal(st.brand.custom, false, "null : logo Pro Scientific Soccer");
  st.dispose();
});

test("terrain 2D du Manager : filigrane (emblème dans le rond central, nom dans la marge basse à droite)", async () => {
  const { drawWatermark } = await import("../src/render2d/pitch.js");
  const marks = [], words = [];
  drawWatermark(recCtx(), { drawBrandMark: (g, cx, cy, size, o) => marks.push({ cx, cy, size, o }), drawWordmark: (g, x, y, h, o) => words.push({ x, y, h, o }) });
  // repère du canevas : marge 34 px, 10 px par unité, terrain 100 × 60 unités → centre (534, 334), canevas 1068 × 668
  assert.equal(marks.length, 1);
  assert.deepEqual([marks[0].cx, marks[0].cy], [534, 334]);
  assert.ok(marks[0].size >= 100 && marks[0].size <= 160, "dans le rond central (rayon 80 px)");
  assert.equal(marks[0].o.theme, "mono"); assert.ok(marks[0].o.alpha <= 0.2, "discret");
  assert.equal(words.length, 1);
  assert.equal(words[0].o.align, "right"); assert.equal(words[0].o.layout, "line");
  assert.ok(words[0].x === 1068 - 34 && words[0].y > 668 - 34 && words[0].y + words[0].h < 668, "dans la marge basse");
  // logo indisponible : aucun effet, aucune erreur
  assert.doesNotThrow(() => drawWatermark(recCtx(), { drawBrandMark: () => { throw new Error("x"); }, drawWordmark: () => { throw new Error("y"); } }));
});
