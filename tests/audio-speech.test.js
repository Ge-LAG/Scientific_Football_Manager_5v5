// W-041 A2 : normalisation du texte prononcé (toSpeech) sur TOUTES les lignes de narration (FR et EN) et les
// phrases du commentateur ; le texte affiché reste inchangé.
import { test } from "node:test";
import assert from "node:assert/strict";
import { toSpeech, MAX_SPEECH_CHARS } from "../src/audio/speech.js";
import { NARRATION_DOMAINE_FR, NARRATION_DEFAULT_FR } from "../shared/data/narration.fr.js";
import { NARRATION_DOMAINE_EN, NARRATION_DEFAULT_EN } from "../shared/data/narration.en.js";
import fr from "../src/i18n/fr.js";
import en from "../src/i18n/en.js";

const all = (dom, def) => [...Object.values(dom).flatMap(d => Object.values(d).flat()), ...Object.values(def).flat()];
const LINES = { fr: all(NARRATION_DOMAINE_FR, NARRATION_DEFAULT_FR), en: all(NARRATION_DOMAINE_EN, NARRATION_DEFAULT_EN) };
const fill = s => s.replaceAll("{joueur}", "Médéric").replaceAll("{pu}", "Hotfix de Production");
const HOSTILE = /[*→⇒=×÷%()[\]{}<>_#|\\`$@"«»]|\p{Extended_Pictographic}|\u{FE0F}|\u{200D}/u;
const SHOUTED = /(?<![\p{L}\p{N}])\p{Lu}{5,}(?![\p{L}\p{N}])/u;

test("toutes les lignes de narration (2 × 165) deviennent prononçables : ni symboles, ni émojis, ni mots criés, longueur bornée", () => {
  for (const lang of ["fr", "en"]) {
    assert.equal(LINES[lang].length, 165, lang);
    for (const raw of LINES[lang]) {
      const display = fill(raw);
      const before = display;
      const s = toSpeech(display, lang);
      assert.equal(display, before, "le texte affiché n'est pas modifié");
      assert.ok(s.length > 0 && s.length <= MAX_SPEECH_CHARS, `${lang}: ${raw}`);
      assert.doesNotMatch(s, HOSTILE, `${lang}: ${s}`);
      assert.doesNotMatch(s, SHOUTED, `${lang}: ${s}`);
      assert.doesNotMatch(s, /BUU+T|GOO+A+L/, s);
      assert.doesNotMatch(s, /\s[,.!?;:]?\s{2,}|^\s|\s$/, "espaces propres : " + s);
      assert.ok(s.includes("Médéric") || !raw.includes("{joueur}"), "le nom du joueur est conservé : " + s);
    }
  }
});

test("réécritures attendues : symboles, scores, ordinaux, mots criés, sigles conservés", () => {
  const sql = "SELECT * FROM goals WHERE shooter = 'Loïc' → 1 row returned ! BUUUT !";
  assert.equal(toSpeech(sql, "fr"), "Select étoile From goals Where shooter égale Loïc, 1 row returned ! Buuut !");
  assert.equal(toSpeech("SELECT * FROM goals WHERE shooter = 'Loïc' → 1 row returned! GOOOAL!", "en"), "Select star From goals Where shooter equals Loïc, 1 row returned! Gooal!");
  assert.match(toSpeech("F = m × accélération", "fr"), /F égale m fois accélération/);
  assert.match(toSpeech("F = m × acceleration", "en"), /F equals m times acceleration/);
  assert.equal(toSpeech("Un fork() parfait", "fr"), "Un fork parfait");
  assert.equal(toSpeech("Taux de conversion 100% !", "fr"), "Taux de conversion 100 pour cent !");
  assert.equal(toSpeech("100% conversion rate!", "en"), "100 percent conversion rate!");
  assert.equal(toSpeech("ça fait 1-0 !", "fr"), "ça fait un à zéro !");
  assert.equal(toSpeech("that's 1-0!", "en"), "that's one-nil!");
  assert.equal(toSpeech("Égalisation : 2-2 !", "fr"), "Égalisation : deux partout !");
  assert.equal(toSpeech("All square: 2-2!", "en"), "All square: two-all!");
  assert.equal(toSpeech("Score final 3 – 1", "fr"), "Score final trois à un");
  assert.equal(toSpeech("le 3e principe de Newton", "fr"), "le troisième principe de Newton");
  assert.equal(toSpeech("le 1er but", "fr"), "le premier but");
  assert.equal(toSpeech("vote OUI ! ALERTE ! POTEAU !", "fr"), "vote Oui ! Alerte ! Poteau !");
  assert.equal(toSpeech("votes YES! ALERT!", "en"), "votes Yes! Alert!");
  // sigles courts : épelés par la voix, donc conservés
  for (const w of ["URL", "TCP", "CQFD", "ADN", "SSH", "VPN", "ROI", "PDG", "QED"]) assert.ok(toSpeech(`Le ${w} parfait`, "fr").includes(w), w);
  assert.equal(toSpeech("pH = 7 !", "fr"), "pH égale 7 !");
});

test("émojis, pictogrammes, sélecteurs de variante et liants retirés ; parenthèses → pause courte", () => {
  assert.equal(toSpeech("⚽🔥 BUUUT ! 🅰️ 👨‍🔬 ✅ ⏸ Mi-temps !", "fr"), "Buuut ! Mi-temps !");
  assert.equal(toSpeech("🏁 Coup de sifflet final !", "fr"), "Coup de sifflet final !");
  assert.equal(toSpeech("Loïc marque ! (passe de Théo)", "fr"), "Loïc marque ! passe de Théo");
  assert.equal(toSpeech("Crochet ✗ — raté", "fr"), "Crochet — raté");
  assert.equal(toSpeech("", "fr"), "");
  assert.equal(toSpeech(null, "fr"), "");
  assert.equal(toSpeech("🔥🔥", "en"), "");
});

test("lignes longues : coupées à une fin de phrase sous ~200 caractères (les voix Google s'arrêtent sinon)", () => {
  const long = "Une phrase assez longue pour remplir l'espace disponible sans fin. ".repeat(6);
  const s = toSpeech(long, "fr");
  assert.ok(s.length <= MAX_SPEECH_CHARS && s.length > 100, s.length);
  assert.match(s, /[.!?]$/);
  const noStop = "mot ".repeat(80);
  assert.ok(toSpeech(noStop, "fr").length <= MAX_SPEECH_CHARS);
});

test("phrases du commentateur (comm.*, mi-temps, poteau, penalty) prononçables dans les deux langues", () => {
  for (const [lang, cat] of [["fr", fr], ["en", en]]) {
    for (const k of Object.keys(cat).filter(k => k.startsWith("comm.") || ["ev.post", "arena.penaltyFor", "arena.freekickFor", "ev.halftime", "ev.end"].includes(k))) {
      const s = toSpeech(cat[k].replace(/\{(\w+)\}/g, (m, p) => ({ score: "2-1", a: "2", b: "1" }[p] || "Roland")), lang);
      assert.ok(s.length > 0, k);
      assert.doesNotMatch(s, HOSTILE, `${lang} ${k}: ${s}`);
      assert.doesNotMatch(s, SHOUTED, `${lang} ${k}: ${s}`);
    }
  }
});
