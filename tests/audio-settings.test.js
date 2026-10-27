// W-058 A1/A7 (revue de l'étape 5) et intégration I6 : réglages audio persistés et raccourci « couper le son ».
// - ll.settings d'une version antérieure, partiel ou abîmé → volumes par bus complétés (fusion, pas remplacement) ;
// - « couper le son » est une action des commandes (`mute`, M par défaut, réaffectable, affichée dans l'aide) ; texte du
//   raccourci calculé d'après les commandes réelles (disposition affichée, réaffectations) : jamais une lettre affichée
//   alors que la touche est prise par une action du jeu, « aucun raccourci » si le joueur l'a retirée ;
// - contrat avec src/three/controls.js épinglé : resolveBindings(controlsOf(s)) → keys.mute et keyToActions (Map code
//   physique → actions) ; si leur forme change, la priorité des actions sur la touche du raccourci est vérifiée ici.
import { test } from "node:test";
import assert from "node:assert/strict";
import { withAudioDefaults } from "../src/audio/settings.js";
import { muteKeyInfo, isMuteHotkey, muteBinding } from "../src/audio/hotkey.js";
import { controlsOf, resolveBindings, codeLabel, ACTIONS, KEY_ONLY_ACTIONS, KEY_PRESETS, MUTE_DEFAULT_CODES, muteDefaultCode, mouseBindable, bindingLabels, conflicts, HELP_ACTIONS } from "../src/three/controls.js";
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

test("raccourci M par défaut : la touche qui produit « m » selon la disposition, inactif si elle est affectée à une action", () => {
  for (const layout of ["qwerty", "qwertz", "azerty"]) {
    const controls = controlsOf({ controls: { layout } });
    const label = c => codeLabel(c, layout, "fr");
    const free = muteKeyInfo(muteBinding(controls), label);
    assert.equal(free.label, "M", layout);
    assert.equal(free.active, true, layout + " : préréglage par défaut, M libre");
    assert.equal(free.code, layout === "azerty" ? "Semicolon" : "KeyM");
    assert.deepEqual(resolveBindings(controls).keys.mute, [free.code], layout + " : action des commandes, touche affichée = touche active");
    // le joueur affecte la touche M de SA disposition au tir
    const bound = controlsOf({ controls: { layout, keys: { shoot: [free.code] } } });
    const info = muteKeyInfo(muteBinding(bound), label);
    assert.equal(info.active, false, layout + " : touche prise → raccourci annoncé inactif");
    assert.ok(conflicts(resolveBindings(bound).keys).has(free.code), layout + " : conflit signalé dans les réglages des commandes");
    // … et le moteur lui laisse bien la priorité (même décision que le texte affiché)
    const e = { key: "m", code: info.code, target: null };
    assert.equal(isMuteHotkey(e, muteBinding(bound)), false);
    assert.equal(isMuteHotkey(e, muteBinding(controls)), true);
  }
  assert.deepEqual(MUTE_DEFAULT_CODES, ["KeyM", "Semicolon"]);
  assert.equal(muteDefaultCode("azerty"), "Semicolon"); assert.equal(muteDefaultCode("qwertz"), "KeyM");
  assert.equal(muteKeyInfo(null).active, true, "sans commandes : actif");
  assert.equal(muteKeyInfo(null, () => { throw new Error("x"); }).label, "M", "libellé défaillant : « M »");
  // par défaut, la lettre compte (disposition détectée fausse : la touche M reste la touche M) ; Ctrl+M, champ de saisie : non
  assert.equal(isMuteHotkey({ key: "m", code: "Semicolon" }, muteBinding(controlsOf({ controls: { layout: "qwerty" } }))), true);
  assert.equal(isMuteHotkey({ key: ",", code: "KeyM" }, muteBinding(controlsOf({ controls: { layout: "qwerty" } }))), false);
  assert.equal(isMuteHotkey({ key: "m", code: "KeyM", ctrlKey: true }), false);
  assert.equal(isMuteHotkey({ key: "m", code: "KeyM", target: { tagName: "TEXTAREA" } }), false);
});

test("I6 : « couper le son » est une action des commandes — préréglages (KeyM), clavier seulement, aide, réaffectation par position physique, retrait possible", () => {
  assert.ok(ACTIONS.includes("mute") && ACTIONS.at(-1) === "mute", "dernière ligne du tableau des commandes (les lignes existantes gardent leur rang)");
  assert.deepEqual(KEY_ONLY_ACTIONS, ["mute"]);
  for (const preset of Object.values(KEY_PRESETS)) assert.deepEqual(preset.mute, ["KeyM"]);
  // ni souris ni manette : le raccourci est celui de la page de match (Manager compris), pas de la saisie de l'Arène
  const r = resolveBindings({ layout: "qwerty", mouse: { mute: ["Mouse3"] }, pad: { mute: [3] } });
  assert.deepEqual(r.mouse.mute, []); assert.deepEqual(r.pad.mute, []);
  assert.equal(mouseBindable("mute", "Mouse3"), false);
  const L = bindingLabels({ layout: "azerty" }, "fr");
  assert.equal(L.keyOf("mute"), "M", "AZERTY : la touche gravée M"); assert.equal(L.padOf("mute"), "—");
  assert.equal(bindingLabels({ layout: "qwerty" }, "en").kbmOf("mute"), "M");
  assert.ok(HELP_ACTIONS.includes("mute"), "affichée dans l'aide (Help.jsx : CONTROLS = HELP_ACTIONS)");
  assert.deepEqual(HELP_ACTIONS.slice(0, -1), ["sprint", "shoot", "pass", "lob", "skill", "tackle", "press", "switch", "call", "pu1", "pu2", "cam", "board", "menu"], "aide inchangée par ailleurs");
  assert.ok(fr["controls.mute"] && en["controls.mute"], "libellé FR / EN");
  // réaffectée : la position physique choisie (comme toute commande), affichée selon la disposition
  const custom = controlsOf({ controls: { layout: "azerty", keys: { mute: ["Comma"] } } });
  const mb = muteBinding(custom);
  assert.deepEqual(mb, { custom: true, codes: ["Comma"], others: mb.others });
  assert.equal(muteKeyInfo(mb, c => codeLabel(c, "azerty", "fr")).label, ";", "AZERTY : la position Comma porte « ; »");
  assert.equal(isMuteHotkey({ key: ";", code: "Comma" }, mb), true);
  // réaffectée sur une touche déjà prise (KeyQ = changer de joueur) : conflit signalé, l'action du jeu garde la priorité
  const clash = muteBinding(controlsOf({ controls: { layout: "azerty", keys: { mute: ["KeyQ"] } } }));
  assert.equal(isMuteHotkey({ key: "a", code: "KeyQ" }, clash), false);
  assert.equal(muteKeyInfo(clash, c => codeLabel(c, "azerty", "fr")).active, false);
  assert.equal(isMuteHotkey({ key: "m", code: "Semicolon" }, mb), false, "la lettre M ne coupe plus le son");
  // retirée : aucun raccourci, texte dédié
  const none = muteBinding(controlsOf({ controls: { keys: { mute: [] } } }));
  const ni = muteKeyInfo(none);
  assert.equal(ni.bound, false); assert.equal(ni.active, false);
  assert.equal(isMuteHotkey({ key: "m", code: "KeyM" }, none), false);
  assert.ok(fr["settings.muteKeyNone"] && en["settings.muteKeyNone"]);
  // anciennes réaffectations enregistrées (sans « mute ») : M par défaut, adapté à la disposition
  assert.deepEqual(resolveBindings({ layout: "azerty", keys: { ...KEY_PRESETS.arrows, mute: undefined } }).keys.mute, ["Semicolon"]);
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

test("contrat avec les commandes : le moteur lit l'action « couper le son » et les touches affectées → la touche M réaffectée à une action ne coupe plus le son ; l'action réaffectée suit sa touche", async () => {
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
  eng.applySettings({ controls: { layout: "qwerty", keys: { pass: ["KeyM"], mute: ["KeyJ"] } } });
  f.win.dispatch("keydown", { key: "j", code: "KeyJ" });
  assert.equal(eng.muted, true, "« couper le son » déplacé sur J : J coupe le son, la passe garde M");
  f.win.dispatch("keydown", { key: "j", code: "KeyJ" });
  assert.equal(eng.muted, false);
  assert.deepEqual(resolveBindings(controlsOf({ controls: { layout: "qwerty" } })).keys.mute, ["KeyM"], "forme du contrat : keys.mute = [codes]");
  const m = resolveBindings(controlsOf({ controls: { keys: { pass: ["KeyM"] } } })).keyToActions;
  assert.ok(m instanceof Map && Array.isArray(m.get("KeyM")) && m.get("KeyM").includes("pass"), "forme du contrat : Map code → [actions]");
  eng.detachHotkey(owner);
  eng.dispose();
});

test("I6 (revue) : réaffecter une AUTRE action ne fige pas « couper le son » — la lettre M coupe toujours le son, même sur une disposition mal devinée ; changer de disposition ensuite la suit", async () => {
  const { keysWith, muteRemapped } = await import("../src/three/controls.js");
  const qwertyM = { key: "m", code: "KeyM" }, azertyM = { key: "m", code: "Semicolon" };
  for (const layout of ["azerty", "qwerty", "qwertz"]) {
    // comme les réglages des commandes (ControlsPanel, capture d'une touche) : Tir réaffecté à G, rien d'autre
    const c0 = controlsOf({ controls: { preset: "arrows", layout } });
    const c1 = controlsOf({ controls: { ...c0, keys: keysWith(c0, resolveBindings(c0).keys, "shoot", ["KeyG"]) } });
    assert.deepEqual(c1.keys.shoot, ["KeyG"]);
    assert.equal(Object.hasOwn(c1.keys, "mute"), false, layout + " : « couper le son » non enregistré");
    assert.equal(muteRemapped(c1), false);
    const after = muteBinding(c1);
    assert.equal(after.custom, false, layout);
    // M d'un vrai clavier QWERTY comme d'un vrai clavier AZERTY : reconnue par la lettre produite
    assert.equal(isMuteHotkey(qwertyM, after), true, layout + " / clavier QWERTY");
    assert.equal(isMuteHotkey(azertyM, after), true, layout + " / clavier AZERTY");
    assert.equal(muteKeyInfo(after, c => codeLabel(c, layout, "fr")).label, "M");
    // la disposition change ensuite (réglage) : la touche par défaut la suit, rien n'a été figé
    const c2 = controlsOf({ controls: { ...c1, layout: layout === "azerty" ? "qwerty" : "azerty" } });
    assert.deepEqual(resolveBindings(c2).keys.mute, [muteDefaultCode(c2.layout)]);
    assert.equal(isMuteHotkey(qwertyM, muteBinding(c2)), true);
  }
  // table enregistrée par une version précédente (toutes les actions, « couper le son » à sa touche par défaut) : non réaffectée
  const az = controlsOf({ controls: { preset: "arrows", layout: "azerty" } });
  const stale = controlsOf({ controls: { ...az, keys: { ...resolveBindings(az).keys, shoot: ["KeyG"] } } });
  assert.deepEqual(stale.keys.mute, ["Semicolon"]);
  assert.equal(muteRemapped(stale), false); assert.equal(muteBinding(stale).custom, false);
  assert.equal(isMuteHotkey(qwertyM, muteBinding(stale)), true, "M d'un clavier QWERTY (disposition AZERTY mal devinée)");
  // « couper le son » lui-même réaffecté (à N) : position physique, comme toute commande ; une autre réaffectation la garde
  const r1 = controlsOf({ controls: { ...az, keys: keysWith(az, resolveBindings(az).keys, "mute", ["KeyN"]) } });
  assert.equal(muteRemapped(r1), true);
  const r2 = controlsOf({ controls: { ...r1, keys: keysWith(r1, resolveBindings(r1).keys, "pass", ["KeyH"]) } });
  assert.deepEqual(r2.keys.mute, ["KeyN"]); assert.deepEqual(r2.keys.pass, ["KeyH"]);
  const mb = muteBinding(r2);
  assert.equal(mb.custom, true);
  assert.equal(isMuteHotkey({ key: "n", code: "KeyN" }, mb), true);
  assert.equal(isMuteHotkey(azertyM, mb), false, "réaffectée : la lettre M ne coupe plus le son");
  // raccourci retiré (liste vide) : gardé à travers une autre réaffectation
  const e1 = controlsOf({ controls: { ...az, keys: keysWith(az, resolveBindings(az).keys, "mute", []) } });
  const e2 = controlsOf({ controls: { ...e1, keys: keysWith(e1, resolveBindings(e1).keys, "lob", ["KeyJ"]) } });
  assert.deepEqual(e2.keys.mute, []); assert.equal(muteKeyInfo(muteBinding(e2)).bound, false);
});
