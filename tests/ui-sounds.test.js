// W-062 A11 — Sons d'interface branchés une fois pour toute l'application, par le moteur audio unique chargé à la
// demande : clic, confirmation (bouton principal, envoi), retour (fermer, quitter, B de la manette), bascule (cases,
// sélecteurs, onglets), survol (souris seulement, appels principaux et cartes, un son par élément), erreur (notification
// corail) ; rien pendant le jeu (HUD, commandes tactiles), data-sound pour imposer ou couper ; rien d'audio dans le
// module (le moteur reste hors du paquet initial).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { uiSoundFor, attachUiSounds, toastSound, playToastSound, UI_SOUND_KINDS } from "../src/ui/uiSounds.js";
import { UI_KINDS } from "../src/audio/engine.js";

// ── DOM minimal : arbre d'éléments ──
function el(tagName, { cls = "", attrs = {}, type, disabled = false, inner = [] } = {}, parent = null) {
  const classes = new Set(cls.split(/\s+/).filter(Boolean));
  return {
    tagName: tagName.toUpperCase(), type, disabled, parentElement: parent,
    classList: { contains: c => classes.has(c) },
    getAttribute: a => (a in attrs ? attrs[a] : null),
    querySelector: sel => (sel.split(",").map(s => s.trim().replace(/^\./, "")).some(c => inner.includes(c)) ? {} : null),
  };
}
const page = el("div", { cls: "page" }, el("main", { cls: "main" }));
const under = (parent, tag, o) => el(tag, o, parent);

test("même vocabulaire que le moteur (uiSound) : click, hover, confirm, back, toggle, error", () => {
  assert.deepEqual([...UI_SOUND_KINDS], [...UI_KINDS]);
});

test("clic : bouton ordinaire, appel principal, envoi, retour, bascules, lien", () => {
  assert.equal(uiSoundFor(under(page, "button", { cls: "btn ghost" })), "click");
  for (const c of ["primary", "lime", "magenta", "gold", "cyan"]) assert.equal(uiSoundFor(under(page, "button", { cls: "btn " + c })), "confirm", c);
  assert.equal(uiSoundFor(under(page, "input", { type: "submit" })), "confirm");
  assert.equal(uiSoundFor(under(page, "button", { cls: "btn ghost", attrs: { "data-pad-back": "" } })), "back");
  assert.equal(uiSoundFor(under(page, "button", { cls: "btn icon", attrs: { "data-dialog-close": "" } })), "back", "fermeture d'une fenêtre");
  assert.equal(uiSoundFor(under(page, "button", { cls: "btn small", inner: ["icon-close"] })), "back", "Quitter (icône croix)");
  assert.equal(uiSoundFor(under(page, "button", { cls: "btn", inner: ["icon-chevron-left"] })), "click", "précédent d'un carrousel : simple clic");
  assert.equal(uiSoundFor(under(page, "input", { type: "checkbox" })), "toggle");
  assert.equal(uiSoundFor(under(page, "button", { attrs: { role: "radio" } })), "toggle", "option d'un sélecteur segmenté");
  assert.equal(uiSoundFor(under(page, "button", { attrs: { role: "tab" } })), "toggle");
  assert.equal(uiSoundFor(under(page, "button", { attrs: { "aria-pressed": "false" } })), "toggle");
  assert.equal(uiSoundFor(under(page, "button", { attrs: { "aria-expanded": "false" } })), "toggle", "menu « Plus »");
  assert.equal(uiSoundFor(under(page, "a", { attrs: { href: "#/help" } })), "click");
  // l'icône ou le libellé à l'intérieur du bouton : on remonte au bouton
  const btn = under(page, "button", { cls: "btn primary" }); assert.equal(uiSoundFor(under(btn, "span", { cls: "btn-label" })), "confirm");
});

test("pas de son : élément inerte, bouton désactivé, étiquette (le clic de la case suit), menu déroulant au clic, pendant le jeu", () => {
  assert.equal(uiSoundFor(under(page, "p")), null);
  assert.equal(uiSoundFor(under(page, "button", { cls: "btn primary", disabled: true })), null);
  assert.equal(uiSoundFor(under(page, "button", { attrs: { "aria-disabled": "true" } })), null);
  assert.equal(uiSoundFor(under(page, "label")), null, "le clic synthétique sur la case jouera le son, une seule fois");
  assert.equal(uiSoundFor(under(page, "select")), null); assert.equal(uiSoundFor(under(page, "select"), "change"), "toggle", "son au changement de valeur");
  assert.equal(uiSoundFor(under(page, "input", { type: "range" }), "change"), "toggle");
  assert.equal(uiSoundFor(under(page, "button", { cls: "btn" }), "change"), null);
  const hud = el("div", { cls: "hud" }, el("div", { cls: "arena-root" }));
  assert.equal(uiSoundFor(under(hud, "button", { cls: "hud-pu" })), null, "power-up du HUD : c'est du jeu");
  const touch = under(hud, "div", { cls: "touch-ui" });
  assert.equal(uiSoundFor(under(touch, "button", { cls: "tbtn" })), null, "commandes tactiles");
  const menu = under(hud, "div", { cls: "hud-menu" });
  assert.equal(uiSoundFor(under(menu, "button", { cls: "btn primary" })), "confirm", "menu de pause : interface");
  assert.equal(uiSoundFor(under(menu, "button", { cls: "btn ghost", attrs: { "data-pad-back": "" } })), "back", "écran de fin : Retour");
});

test("data-sound : impose un son (sur l'élément ou un parent) ou le coupe (none)", () => {
  assert.equal(uiSoundFor(under(page, "button", { cls: "btn magenta", attrs: { "data-sound": "confirm" } })), "confirm");
  assert.equal(uiSoundFor(under(page, "button", { cls: "btn primary", attrs: { "data-sound": "none" } })), null);
  const quiet = under(page, "div", { attrs: { "data-sound": "none" } });
  assert.equal(uiSoundFor(under(quiet, "button", { cls: "btn" })), null);
  assert.equal(uiSoundFor(under(page, "button", { cls: "btn", attrs: { "data-sound": "inconnu" } })), "click", "valeur inconnue ignorée");
});

test("survol : appels principaux et cartes cliquables seulement", () => {
  assert.equal(uiSoundFor(under(page, "button", { cls: "btn primary" }), "hover"), "hover");
  assert.equal(uiSoundFor(under(page, "div", { cls: "card clickable", attrs: { role: "button" } }), "hover"), "hover");
  assert.equal(uiSoundFor(under(page, "a", { cls: "sc-hit", attrs: { href: "#/player/x" } }), "hover"), "hover", "carte de scientifique");
  assert.equal(uiSoundFor(under(page, "button", { cls: "btn ghost" }), "hover"), null);
  assert.equal(uiSoundFor(under(page, "button", { cls: "btn primary", attrs: { "data-sound": "back" } }), "hover"), null);
});

class Doc { constructor() { this.l = new Map(); } addEventListener(t, f, c) { assert.equal(c, true, "phase de capture"); (this.l.get(t) || this.l.set(t, new Set()).get(t)).add(f); } removeEventListener(t, f) { this.l.get(t)?.delete(f); } fire(t, e) { for (const f of [...(this.l.get(t) || [])]) f({ type: t, ...e }); } count() { let n = 0; for (const s of this.l.values()) n += s.size; return n; } }
test("branchement : clic, changement et survol délégués au document ; un seul son par élément survolé, pas au doigt ; débranchement", () => {
  const doc = new Doc(), played = []; let now = 0;
  const off = attachUiSounds(doc, k => played.push(k), () => now);
  assert.equal(doc.count(), 3);
  doc.fire("click", { target: under(page, "button", { cls: "btn primary" }) });
  doc.fire("click", { target: under(page, "p") });
  doc.fire("change", { target: under(page, "select") });
  const cta = under(page, "button", { cls: "btn lime" });
  doc.fire("pointerover", { target: cta, pointerType: "mouse" }); now += 200;
  doc.fire("pointerover", { target: cta, pointerType: "mouse" }); now += 200;
  doc.fire("pointerover", { target: under(page, "div", { cls: "card clickable", attrs: { role: "button" } }), pointerType: "touch" });
  doc.fire("pointerover", { target: under(page, "span"), pointerType: "mouse" }); now += 10;
  doc.fire("pointerover", { target: cta, pointerType: "mouse" }); now += 10;
  doc.fire("pointerover", { target: under(page, "button", { cls: "btn gold" }), pointerType: "mouse" });
  assert.deepEqual(played, ["confirm", "toggle", "hover", "hover"], "survols : 1 pour l'appel, re-survol après en être sorti, le suivant à moins de 70 ms ignoré");
  off(); assert.equal(doc.count(), 0);
  assert.doesNotThrow(() => attachUiSounds(null)());
});

test("erreur : une notification corail joue le son d'erreur, les autres rien", () => {
  assert.equal(toastSound("var(--coral)"), "error"); assert.equal(toastSound("var(--lime)"), null); assert.equal(toastSound(undefined), null);
  const played = []; playToastSound("var(--coral)", k => played.push(k)); playToastSound("var(--gold)", k => played.push(k));
  assert.deepEqual(played, ["error"]);
});

test("paquet initial : les sons passent par le chargeur à la demande (aucun import du moteur audio)", () => {
  const src = readFileSync(new URL("../src/ui/uiSounds.js", import.meta.url), "utf8");
  const imports = [...src.matchAll(/^import .* from "([^"]+)";$/gm)].map(m => m[1]);
  assert.deepEqual(imports, ["react", "../audio/lazy.js"]);
});
