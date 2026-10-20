// W-058 A1/A7 (revue de l'étape 5) : réglages audio persistés et raccourci « couper le son ».
// - ll.settings d'une version antérieure, partiel ou abîmé → volumes par bus complétés (fusion, pas remplacement) ;
// - texte du raccourci calculé d'après les commandes réelles (disposition affichée, réaffectations) : jamais une
//   lettre affichée alors que la touche est prise par une action du jeu ;
// - contrat avec src/three/controls.js (lot commandes) épinglé : resolveBindings(controlsOf(s)).keyToActions est une
//   Map code physique → actions ; si sa forme change, la priorité des actions sur la touche M est vérifiée ici.
import { test } from "node:test";
import assert from "node:assert/strict";
import { withAudioDefaults } from "../src/audio/settings.js";
import { muteKeyInfo, isMuteHotkey, MUTE_KEY_CODES } from "../src/audio/hotkey.js";
import { controlsOf, resolveBindings, codeLabel } from "../src/three/controls.js";
import { createAudioEngine } from "../src/audio/engine.js";
import { DEFAULT_AUDIO } from "../src/audio/mix.js";
import fr from "../src/i18n/fr.js";
import en from "../src/i18n/en.js";

// même substitution {param} que src/i18n/index.jsx (module JSX, non importable sous Node)
const translate = (lang, key, params = {}) => Object.entries(params).reduce((s, [k, v]) => s.split("{" + k + "}").join(String(v)), (lang === "en" ? en : fr)[key] ?? key);
import { fakeEnv, flush } from "./fake-webaudio.js";

const DEFAULTS = { volume: 0.7, voice: true, muted: false, audio: { ...DEFAULT_AUDIO } };

test("réglages enregistrés : volumes par bus absents complétés, valeurs enregistrées gardées, sauvegarde abîmée ignorée", () => {
  assert.deepEqual(withAudioDefaults({ volume: 0.4 }, DEFAULTS), { ...DEFAULTS, volume: 0.4 }, "ancienne version (sans audio)");
  const partial = withAudioDefaults({ audio: { music: 0.1 }, muted: true }, DEFAULTS);
  assert.equal(partial.audio.music, 0.1);
  assert.equal(partial.audio.crowd, DEFAULT_AUDIO.crowd, "bus absent : défaut");
  assert.equal(partial.muted, true);
  for (const bad of [null, "texte", 42, [], { audio: "x" }, { audio: [1, 2] }]) {
    const r = withAudioDefaults(bad, DEFAULTS);
    assert.deepEqual(r.audio, DEFAULT_AUDIO, JSON.stringify(bad));
    assert.equal(r.volume, 0.7);
    assert.ok(!("0" in r), "une chaîne n'est pas étalée en clés « 0 », « 1 »…");
  }
  assert.notEqual(withAudioDefaults({}, DEFAULTS).audio, DEFAULTS.audio, "copie : les défauts ne sont jamais modifiés");
});

test("raccourci M : libellé de la touche qui produit « m » selon la disposition, inactif si elle est affectée à une action", () => {
  for (const layout of ["qwerty", "qwertz", "azerty"]) {
    const controls = controlsOf({ controls: { layout } });
    const label = c => codeLabel(c, layout, "fr");
    const free = muteKeyInfo(new Set(resolveBindings(controls).keyToActions.keys()), label);
    assert.equal(free.label, "M", layout);
    assert.equal(free.active, true, layout + " : préréglage par défaut, M libre");
    assert.equal(free.code, layout === "azerty" ? "Semicolon" : "KeyM");
    // le joueur affecte la touche M de SA disposition au tir
    const bound = controlsOf({ controls: { layout, keys: { shoot: [free.code] } } });
    const info = muteKeyInfo(new Set(resolveBindings(bound).keyToActions.keys()), label);
    assert.equal(info.active, false, layout + " : touche prise → raccourci annoncé inactif");
    // … et le moteur lui laisse bien la priorité (même décision que le texte affiché)
    const e = { key: "m", code: info.code, target: null };
    assert.equal(isMuteHotkey(e, new Set(resolveBindings(bound).keyToActions.keys())), false);
    assert.equal(isMuteHotkey(e, new Set(resolveBindings(controls).keyToActions.keys())), true);
  }
  assert.deepEqual(MUTE_KEY_CODES, ["KeyM", "Semicolon"]);
  assert.equal(muteKeyInfo(null).active, true, "sans commandes : actif");
  assert.equal(muteKeyInfo(new Set(), () => { throw new Error("x"); }).label, "M", "libellé défaillant : « M »");
});

test("texte i18n du raccourci (FR / EN) : la touche vient du paramètre {key}, jamais d'une lettre écrite en dur", () => {
  for (const lang of ["fr", "en"]) {
    for (const k of ["settings.muteKey", "settings.muteKeyOff"]) {
      const s = translate(lang, k, { key: "§" });
      assert.ok(s.includes("§"), `${lang} ${k} : ${s}`);
      assert.ok(!/\bM\b/.test(s.replace("§", "")), `${lang} ${k} : pas de « M » en dur`);
    }
  }
  assert.notEqual(translate("fr", "settings.muteKeyOff", { key: "M" }), translate("fr", "settings.muteKey", { key: "M" }));
});

test("contrat avec les commandes (lot commandes) : le moteur lit les touches affectées → la touche M réaffectée ne coupe plus le son", async () => {
  const f = fakeEnv();
  const eng = createAudioEngine(f.env);
  f.win.dispatch("pointerdown"); await flush();
  const owner = {};
  eng.attachHotkey(owner);
  const press = code => f.win.dispatch("keydown", { key: "m", code });
  eng.applySettings({ controls: { layout: "qwerty" } });
  press("KeyM");
  assert.equal(eng.muted, true, "M libre : sourdine");
  press("KeyM");
  assert.equal(eng.muted, false);
  eng.applySettings({ controls: { layout: "qwerty", keys: { pass: ["KeyM"] } } });
  press("KeyM");
  assert.equal(eng.muted, false, "M affectée à la passe : l'action garde la priorité");
  const m = resolveBindings(controlsOf({ controls: { keys: { pass: ["KeyM"] } } })).keyToActions;
  assert.ok(m instanceof Map && Array.isArray(m.get("KeyM")) && m.get("KeyM").includes("pass"), "forme du contrat : Map code → [actions]");
  eng.detachHotkey(owner);
  eng.dispose();
});
