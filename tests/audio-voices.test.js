// W-041 A3 / B8 : classement des voix et adaptateur speechSynthesis (bizarreries de Chrome / iOS) ; sans synthèse,
// rien ne lève (sous-titres seuls).
import { test } from "node:test";
import assert from "node:assert/strict";
import { scoreVoice, rankVoices, pickVoice, playerVoicePool, assignVoice, voiceGender, createSpeech, VOICE_POLL_FOR_MS, WATCHDOG_MS, watchdogMs } from "../src/audio/voices.js";
import { MAX_SPEECH_CHARS } from "../src/audio/speech.js";
import { fakeTime, fakeSynth, FakeUtterance, voice } from "./fake-speech.js";

const CHROME = [
  voice("Microsoft Hortense - French (France)", "fr-FR", { local: true }),
  voice("Google français", "fr-FR"),
  voice("Microsoft Paul - French (France)", "fr-FR", { local: true }),
  voice("Microsoft Henri Online (Natural) - French (France)", "fr-FR"),
  voice("Microsoft Denise Online (Natural) - French (France)", "fr-FR"),
  voice("Google UK English Male", "en-GB"),
  voice("Google US English", "en-US"),
  voice("Microsoft David - English (United States)", "en-US", { local: true }),
  voice("Microsoft Zira - English (United States)", "en-US", { local: true }),
  voice("Microsoft Hazel - English (United Kingdom)", "en-GB", { local: true }),
  voice("Google Deutsch", "de-DE"),
];

test("classement : région exacte, voix de qualité (Natural / Online / Google), locale, masculine ; autres langues exclues", () => {
  const fr = rankVoices(CHROME, "fr");
  assert.equal(fr.length, 5, "seulement les voix françaises");
  assert.equal(fr[0].name, "Microsoft Henri Online (Natural) - French (France)");
  assert.ok(fr.every(v => v.lang.startsWith("fr")));
  const en = rankVoices(CHROME, "en");
  assert.equal(en[0].name, "Google UK English Male");
  assert.ok(!en.some(v => v.lang === "de-DE"));
  assert.equal(scoreVoice(voice("Google Deutsch", "de-DE"), "fr"), -Infinity);
  assert.equal(scoreVoice(null, "fr"), -Infinity);
  // région : fr-FR avant fr-CA ; en-GB avant en-US avant en-IN ; souligné Android accepté
  assert.ok(scoreVoice(voice("A", "fr-FR"), "fr") > scoreVoice(voice("A", "fr-CA"), "fr"));
  assert.ok(scoreVoice(voice("A", "en_GB"), "en") > scoreVoice(voice("A", "en-US"), "en"));
  assert.ok(scoreVoice(voice("A", "en-US"), "en") > scoreVoice(voice("A", "en-IN"), "en"));
});

test("listes difficiles : vide, fr-CA seulement, voix gadget macOS écartées derrière les vraies voix", () => {
  assert.deepEqual(rankVoices([], "fr"), []);
  assert.deepEqual(rankVoices(undefined, "fr"), []);
  assert.equal(pickVoice([], "fr"), null);
  const ca = [voice("Amélie", "fr-CA")];
  assert.equal(pickVoice(ca, "fr").name, "Amélie", "une voix fr-CA vaut mieux que rien");
  const mac = [voice("Bad News", "en-US"), voice("Zarvox", "en-US"), voice("Whisper", "en-US"), voice("Daniel", "en-GB")];
  assert.equal(pickVoice(mac, "en").name, "Daniel");
  assert.ok(scoreVoice(voice("Bad News", "en-US"), "en") < 0);
  assert.equal(playerVoicePool(mac, "en").length, 1, "les voix gadget ne servent pas aux joueurs");
});

test("voix du commentateur : choix enregistré (voiceURI) s'il existe encore dans la bonne langue, sinon la meilleure", () => {
  assert.equal(pickVoice(CHROME, "fr", "Google français").name, "Google français");
  assert.equal(pickVoice(CHROME, "fr", "voix-disparue").name, "Microsoft Henri Online (Natural) - French (France)");
  assert.equal(pickVoice(CHROME, "fr", "Google UK English Male").lang, "fr-FR", "une voix anglaise n'est jamais choisie pour le français");
});

test("voix des joueurs (16 hommes) : 4 voix au plus, masculines puis de genre inconnu, sans celle du commentateur ; jamais une voix féminine s'il existe une autre voix ; répartition stable", () => {
  assert.deepEqual(["Microsoft Paul - French (France)", "Google UK English Male", "Some Voice", "Microsoft Hortense - French (France)", "Google français", "Google US English", "Google UK English Female"].map(n => voiceGender(voice(n, "fr-FR"))), [0, 0, 1, 2, 2, 2, 2]);
  // Windows + Chrome : une seule voix masculine française hors commentateur → tous les joueurs la partagent (hauteur
  // et débit du profil font la différence) plutôt que d'emprunter Hortense ou Denise
  const com = pickVoice(CHROME, "fr");
  const pool = playerVoicePool(CHROME, "fr", com);
  assert.deepEqual(pool.map(v => v.name), ["Microsoft Paul - French (France)"]);
  assert.deepEqual(playerVoicePool(CHROME, "en", pickVoice(CHROME, "en")).map(v => v.name), ["Microsoft David - English (United States)"]);
  // beaucoup de voix : 4 au plus, masculines d'abord, puis genre inconnu, sans le commentateur
  const many = [voice("Microsoft Paul - French (France)", "fr-FR"), voice("Thomas", "fr-FR"), voice("Voix A", "fr-FR"), voice("Amélie", "fr-FR"), voice("Microsoft Henri Online (Natural) - French (France)", "fr-FR"), voice("Nicolas", "fr-FR"), voice("Voix B", "fr-FR")];
  const big = playerVoicePool(many, "fr", pickVoice(many, "fr"));
  assert.equal(big.length, 4);
  assert.ok(!big.includes(pickVoice(many, "fr")));
  assert.deepEqual(big.map(voiceGender), [0, 0, 0, 1]);
  assert.equal(assignVoice(big, 6), big[6 % 4]);
  assert.equal(assignVoice([], 2), null);
  // une seule voix : partagée avec le commentateur ; commentateur masculin choisi + voix féminines : partagée aussi
  const one = [voice("Google français", "fr-FR")];
  assert.deepEqual(playerVoicePool(one, "fr", one[0]), one);
  const paulHortense = [voice("Microsoft Paul - French (France)", "fr-FR"), voice("Microsoft Hortense - French (France)", "fr-FR")];
  assert.deepEqual(playerVoicePool(paulHortense, "fr", paulHortense[0]).map(v => v.name), ["Microsoft Paul - French (France)"]);
  // que des voix féminines : une autre que celle du commentateur (dernier recours)
  const women = [voice("Google français", "fr-FR"), voice("Microsoft Hortense - French (France)", "fr-FR")];
  assert.deepEqual(playerVoicePool(women, "fr", women[0]).map(v => v.name), ["Microsoft Hortense - French (France)"]);
  assert.deepEqual(playerVoicePool([], "fr"), []);
});

function setup(voices = CHROME, extra = {}) {
  const time = fakeTime(), synth = fakeSynth(voices);
  const sp = createSpeech({ window: null, synth, Utterance: FakeUtterance, setTimeout: time.setTimeout, clearTimeout: time.clearTimeout, now: time.now, ...extra });
  return { time, synth, sp };
}

test("adaptateur : énoncé configuré (langue, voix, débit, hauteur, volume bornés), onstart / onend relayés, ligne bornée", () => {
  const { synth, sp } = setup();
  const ev = [];
  const v = pickVoice(CHROME, "fr");
  const id = sp.speak("Bonjour ".repeat(60), { lang: "fr", voice: v, rate: 9, pitch: -3, volume: 1.7, onstart: () => ev.push("start"), onend: ok => ev.push("end:" + ok) });
  assert.ok(id);
  const u = synth.last;
  assert.equal(u.voice, v); assert.equal(u.lang, "fr-FR"); assert.equal(u.rate, 2); assert.equal(u.pitch, 0); assert.equal(u.volume, 1);
  assert.ok(u.text.length <= MAX_SPEECH_CHARS + 20);
  assert.ok(sp.speaking);
  synth.start(); synth.end();
  assert.deepEqual(ev, ["start", "end:true"]);
  assert.equal(sp.speaking, false);
  assert.equal(sp.speak("   ", {}), null, "rien à dire");
});

test("voix refusée par le navigateur (TypeError du setter, comme Chrome hors SpeechSynthesisVoice) : volume, débit et hauteur restent appliqués (B4)", () => {
  class StrictUtterance extends FakeUtterance {
    set voice(v) { if (v !== null) throw new TypeError("parameter 1 is not of type 'SpeechSynthesisVoice'"); }
    get voice() { return null; }
  }
  const { synth, sp } = setup(CHROME, { Utterance: StrictUtterance });
  assert.ok(sp.speak("Arrêt du gardien", { lang: "en", voice: voice("Ghost", "fr-FR"), rate: 1.3, pitch: 0.8, volume: 0.25 }));
  const u = synth.last;
  assert.equal(u.volume, 0.25); assert.equal(u.rate, 1.3); assert.equal(u.pitch, 0.8);
  assert.equal(u.lang, "en-GB", "langue de la ligne conservée quand la voix est refusée");
});

test("bizarrerie Chrome : après cancel(), speak() attend le tour suivant (setTimeout 0) ; l'ancien énoncé finit une seule fois", () => {
  const { time, synth, sp } = setup();
  const ends = [];
  sp.speak("Première ligne", { onend: ok => ends.push("a:" + ok) });
  synth.start();
  sp.cancel();
  assert.deepEqual(ends, ["a:false"]);
  sp.speak("BUUUT", { onend: ok => ends.push("b:" + ok) });
  assert.equal(synth.spoken.length, 1, "pas de speak() dans le même tour que cancel()");
  time.advance(0);
  assert.equal(synth.spoken.length, 2);
  assert.equal(synth.current.text, "BUUUT");
  synth.end();
  assert.deepEqual(ends, ["a:false", "b:true"], "onerror tardif de l'énoncé annulé ignoré");
});

test("chien de garde : si onend ne vient jamais, la ligne se termine quand même (durée estimée + 2 s, plafond absolu)", () => {
  const { time, sp } = setup();
  const ends = [];
  sp.speak("Une ligne dont le moteur oublie la fin.", { rate: 1, onend: ok => ends.push(ok) });
  time.advance(WATCHDOG_MS + 1);
  assert.deepEqual(ends, [false]);
  assert.equal(sp.speaking, false);
});

test("liste des voix remplie en différé (Chrome) : interrogation pendant 2 s puis voiceschanged ; abonnés prévenus", () => {
  const time = fakeTime(), synth = fakeSynth([]);
  const sp = createSpeech({ window: null, synth, Utterance: FakeUtterance, setTimeout: time.setTimeout, clearTimeout: time.clearTimeout, now: time.now });
  const seen = [];
  sp.onVoices(l => seen.push(l.length));
  assert.equal(sp.voices().length, 0);
  synth._voices = CHROME.slice(0, 3);
  time.advance(300);
  assert.deepEqual(seen, [3], "trouvées par l'interrogation");
  time.advance(VOICE_POLL_FOR_MS);
  synth._voices = CHROME;
  synth.dispatch("voiceschanged");
  assert.deepEqual(seen, [3, CHROME.length]);
  assert.equal(sp.voices().length, CHROME.length);
  sp.dispose();
});

test("iOS : amorçage par un énoncé vide et muet au premier geste, une seule fois", () => {
  const time = fakeTime(), synth = fakeSynth(CHROME);
  const ls = new Map();
  const win = { addEventListener: (e, f) => ls.set(e, f), removeEventListener: e => ls.delete(e) };
  createSpeech({ window: win, synth, Utterance: FakeUtterance, setTimeout: time.setTimeout, clearTimeout: time.clearTimeout, now: time.now });
  assert.ok(ls.has("pointerdown") && ls.has("keydown") && ls.has("touchstart"));
  ls.get("touchstart")();
  assert.equal(synth.spoken.length, 1);
  assert.equal(synth.spoken[0].text, ""); assert.equal(synth.spoken[0].volume, 0);
  assert.equal(ls.size, 0, "écouteurs retirés après l'amorçage");
});

test("sans speechSynthesis (navigateur ancien, Node) : available = false, aucune exception", () => {
  for (const env of [{ window: null, synth: null, Utterance: null }, { window: null, synth: {}, Utterance: FakeUtterance }, { window: null, synth: fakeSynth([]), Utterance: null }]) {
    const sp = createSpeech(env);
    assert.equal(sp.available, false);
    assert.deepEqual(sp.voices(), []);
    assert.equal(sp.speak("bonjour", {}), null);
    assert.doesNotThrow(() => { sp.cancel(); sp.prime(); sp.dispose(); });
    assert.equal(sp.speaking, false);
  }
  // un moteur qui lève à speak() : la ligne se termine proprement
  const time = fakeTime(), synth = fakeSynth(CHROME);
  synth.speak = () => { throw new Error("not-allowed"); };
  const sp = createSpeech({ window: null, synth, Utterance: FakeUtterance, setTimeout: time.setTimeout, clearTimeout: time.clearTimeout, now: time.now });
  const ends = [];
  assert.doesNotThrow(() => sp.speak("x", { onend: ok => ends.push(ok) }));
  assert.deepEqual(ends, [false]);
});

test("chien de garde proportionnel au débit : une longue ligne de but dite à ×0,7 n'est pas coupée en pleine phrase", () => {
  const { time, sp } = setup();
  const ends = [];
  // ligne de but la plus longue (151 caractères) : à ≈ 14 caractères/s × 0,7, la parole dure ≈ 15,4 s
  const line = "Buuut ! Marie Curie reprend de volée au second poteau et trompe le gardien ; Labo Oméga égalise à deux partout dans les dernières secondes du match !".padEnd(151, ".").slice(0, 151);
  sp.speak(line, { rate: 0.7, onend: ok => ends.push(ok) });
  const spoken = (line.length / (14 * 0.7)) * 1000;
  time.advance(spoken + 500);
  assert.deepEqual(ends, [], "toujours en cours après la durée réelle de la parole");
  assert.ok(watchdogMs(151, 0.7) > spoken + 2000, "marge ≥ 2 s");
  assert.ok(watchdogMs(MAX_SPEECH_CHARS + 20, 0.5) <= WATCHDOG_MS, "plafond absolu");
  assert.ok(watchdogMs(40, 1) < 6000, "ligne courte : déblocage rapide");
  time.advance(WATCHDOG_MS);
  assert.deepEqual(ends, [false], "moteur muet : la ligne finit quand même");
});
