// W-041 A1–A4 / W-059 A2–A3 : canal vocal (file de priorités + synthèse vocale + sous-titres + répliques + bulles)
// avec un faux speechSynthesis et un temps virtuel ; intégration d'un match (événements de l'Arène).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createVoiceChannel, createMatchCommentary, getVoiceChannel, LINGER_MS, TICK_MS, BARK_MAX_MS, barkEstMs } from "../src/audio/commentator.js";
import { ArenaSim, DT } from "../shared/action/sim.js";
import { ArenaBrain } from "../shared/action/bot.js";
import { createSpeech, pickVoice, playerVoicePool } from "../src/audio/voices.js";
import { PRIO, subtitleMs, MIN_GAP_MS, HALFTIME_GRACE_MS } from "../src/audio/commentary.js";
import { toSpeech } from "../src/audio/speech.js";
import { loadAudio, audioLoaded } from "../src/audio/loader.js";
import { bindMatchCommentary, PENDING_MAX } from "../src/audio/useCommentary.js";
import { VOICE_PROFILES } from "../shared/data/voices.js";
import { narrText } from "../shared/data/content.js";
import { BUBBLE_MS } from "../src/audio/barks.js";
import fr from "../src/i18n/fr.js";
import { fakeTime, fakeSynth, timedSynth, FakeUtterance, fakeEngine, voice, tOf } from "./fake-speech.js";

const VOICES = [
  voice("Microsoft Hortense - French (France)", "fr-FR", { local: true }),
  voice("Microsoft Paul - French (France)", "fr-FR", { local: true }),
  voice("Microsoft Henri Online (Natural) - French (France)", "fr-FR"),
  voice("Google français", "fr-FR"),
  voice("Google UK English Male", "en-GB"),
];
function setup({ voices = VOICES, settings = {}, vol = 0.8, synth: withSynth = true } = {}) {
  const time = fakeTime(), synth = fakeSynth(voices), engine = fakeEngine(vol);
  const speech = createSpeech({ window: null, synth: withSynth ? synth : null, Utterance: FakeUtterance, setTimeout: time.setTimeout, clearTimeout: time.clearTimeout, now: time.now });
  const ch = createVoiceChannel({ engine, speech, now: time.now, setInterval: time.setInterval, clearInterval: time.clearInterval, setTimeout: time.setTimeout, clearTimeout: time.clearTimeout });
  ch.setSettings({ ...settings });
  const subs = [], bubbles = [];
  ch.onSubtitle(s => subs.push(s));
  ch.onBubble((slot, text, ms) => bubbles.push({ slot, text, ms }));
  return { time, synth, engine, speech, ch, subs, bubbles, sub: () => subs.at(-1) ?? null };
}
const line = (prio, text, extra = {}) => ({ prio, text, lang: "fr", ...extra });

test("une ligne : voix la mieux classée (ou celle choisie), débit réglé, volume du moteur, foule atténuée pendant la parole, sous-titre", () => {
  const s = setup({ settings: { voiceRate: 1.3 } });
  const text = "SELECT * FROM goals → 1 row ! BUUUT !";
  assert.equal(s.ch.say(line(PRIO.SAVE, text)).accepted, true);
  const u = s.synth.last;
  assert.equal(u.text, toSpeech(text, "fr"), "texte prononcé normalisé");
  assert.equal(u.voice.name, pickVoice(VOICES, "fr").name);
  assert.equal(u.rate, 1.3); assert.equal(u.volume, 0.8);
  assert.deepEqual(s.sub().text, text, "le sous-titre garde le texte affiché");
  s.synth.start();
  assert.equal(s.engine.ducked, true);
  s.time.advance(1000); s.synth.end();
  assert.equal(s.engine.ducked, false);
  assert.ok(s.sub(), "le sous-titre reste un instant");
  s.time.advance(LINGER_MS);
  assert.equal(s.sub(), null);
  // voix choisie dans les réglages
  s.ch.setSettings({ voiceFr: "Google français" });
  s.time.advance(MIN_GAP_MS);
  s.ch.say(line(PRIO.SAVE, "Deuxième ligne !"));
  assert.equal(s.synth.last.voice.name, "Google français");
});

test("un but coupe la ligne en cours (cancel, puis speak au tour suivant) ; un penalty attend la fin", () => {
  const s = setup();
  s.ch.say(line(PRIO.SAVE, "Quel arrêt de Djilani !")); s.synth.start();
  s.time.advance(300);
  s.ch.say(line(PRIO.PENALTY, "Penalty ! Franck s'avance."));
  assert.equal(s.synth.spoken.length, 1, "le penalty attend");
  s.ch.say(line(PRIO.GOAL, "BUUUT ! Loïc fait trembler les filets !"));
  assert.equal(s.synth.cancels, 1);
  s.time.advance(0);
  assert.equal(s.synth.current.text, "Buuut ! Loïc fait trembler les filets !");
  assert.match(s.sub().text, /BUUUT/);
  s.time.advance(4000); s.synth.end();
  s.time.advance(1000);
  assert.equal(s.synth.spoken.length, 2, "le penalty a expiré (4 s) pendant le but : il n'est pas dit en retard");
});

test("voix coupée ou synthèse absente : sous-titres seuls, rythmés par leur durée de lecture ; aucune erreur", () => {
  for (const opt of [{ settings: { voice: false } }, { synth: false }]) {
    const s = setup(opt);
    const a = "Intervention parfaite de Roland !", b = "Quel arrêt de Djilani !";
    s.ch.say(line(PRIO.SAVE, a));
    s.ch.say(line(PRIO.SAVE, b));
    assert.equal(s.synth.spoken.length, 0);
    assert.equal(s.sub().text, a);
    s.time.advance(subtitleMs(a) - 200);
    assert.equal(s.sub().text, a);
    s.time.advance(MIN_GAP_MS);
    assert.equal(s.sub().text, b, "la ligne suivante s'affiche après la première");
    assert.equal(s.engine.ducks.length, 0, "pas d'atténuation sans voix");
  }
  // sous-titres désactivés : la voix parle, aucun sous-titre
  const s = setup({ settings: { subtitles: false } });
  s.ch.say(line(PRIO.SAVE, "Une ligne"));
  assert.equal(s.synth.spoken.length, 1);
  assert.equal(s.subs.length, 0);
});

test("B4 : sourdine / volume 0 / onglet masqué pendant une phrase → la voix se tait, le sous-titre reste ; plus rien n'est dit", () => {
  const s = setup();
  const a = "Phrase coupée par la sourdine.";
  s.ch.say(line(PRIO.SAVE, a)); s.synth.start();
  s.engine.vol = 0;
  s.time.advance(TICK_MS);
  assert.equal(s.synth.cancels, 1);
  assert.equal(s.engine.ducked, false);
  assert.equal(s.sub().text, a);
  s.time.advance(MIN_GAP_MS + subtitleMs(a));
  s.ch.say(line(PRIO.GOAL, "BUUUT !"));
  assert.equal(s.synth.spoken.length, 1, "rien n'est dit à volume 0");
  assert.equal(s.sub().text, "BUUUT !", "mais le sous-titre s'affiche");
});

test("pause solo : parole coupée, sous-titre retiré, la file attend ; reprise ensuite", () => {
  const s = setup();
  s.ch.say(line(PRIO.SAVE, "Avant la pause")); s.synth.start();
  s.ch.setPaused(true);
  assert.equal(s.synth.cancels, 1); assert.equal(s.sub(), null);
  s.ch.say(line(PRIO.GOAL, "Pendant la pause"));
  s.time.advance(1000);
  assert.equal(s.synth.spoken.length, 1);
  s.ch.setPaused(false);
  s.time.advance(MIN_GAP_MS);
  assert.equal(s.synth.current.text, "Pendant la pause");
});

test("répliques : voix et profil du personnage, jamais par-dessus le commentateur, bulle émise ; un but coupe une réplique", () => {
  const s = setup();
  s.ch.setContext({ mySlot: 2, myTeam: 0, owner: 2 });
  const r = s.ch.bark({ kind: "call", slot: 2, charId: "loic", team: 0, text: "Ici !", lang: "fr" });
  assert.equal(r.bubble, true);
  assert.deepEqual(s.bubbles, [{ slot: 2, text: "Ici !", ms: BUBBLE_MS }]);
  const u = s.synth.last;
  assert.equal(u.text, "Ici !");
  assert.equal(u.pitch, VOICE_PROFILES.loic.pitch);
  const pool = playerVoicePool(VOICES, "fr", pickVoice(VOICES, "fr"));
  assert.ok(pool.includes(u.voice), "voix de la réserve des joueurs");
  assert.ok(u.volume < 0.8, "un peu sous le commentateur");
  assert.equal(s.subs.length, 0, "pas de sous-titre pour une réplique");
  // une ligne ordinaire attend la fin de la réplique
  s.ch.say(line(PRIO.SAVE, "Ligne après la réplique"));
  assert.equal(s.synth.spoken.length, 1);
  s.synth.end(); s.time.advance(TICK_MS);
  assert.equal(s.synth.current.text, "Ligne après la réplique");
  // pendant une ligne : la réplique n'est que bulle (elle expire avant la fin de la ligne)
  s.ch.bark({ kind: "call", slot: 3, charId: "theo", team: 0, text: "Passe !", lang: "fr" });
  assert.equal(s.bubbles.length, 2);
  s.time.advance(2500); s.synth.end(); s.time.advance(3000);
  assert.equal(s.synth.spoken.length, 2, "réplique expirée : jamais dite en retard ni par-dessus");
  // un but coupe une réplique en cours
  s.time.advance(10000);
  s.ch.bark({ kind: "celebrate", slot: 2, charId: "loic", team: 0, text: "Ouiii !", lang: "fr" });
  assert.equal(s.synth.current.text, "Ouiii !");
  s.ch.say(line(PRIO.GOAL, "BUUUT !"));
  s.time.advance(0);
  assert.equal(s.synth.current.text, "Buuut !");
});

test("bulles (accessibilité) : en sourdine ou sans synthèse, la réplique reste visible via onBubble(slot, text, ms) ; désabonnement", () => {
  for (const o of [{ vol: 0 }, { synth: false }, { settings: { voice: false } }]) {
    const s = setup(o);
    s.ch.setContext({ mySlot: 2, myTeam: 0, owner: 2 });
    s.ch.bark({ kind: "powerup", slot: 4, charId: "franck", team: 0, text: "Protocole de Triage !", lang: "fr" });
    assert.deepEqual(s.bubbles, [{ slot: 4, text: "Protocole de Triage !", ms: BUBBLE_MS }], JSON.stringify(o));
    assert.equal(s.synth.spoken.length, 0);
  }
  const s = setup();
  const got = [];
  const off = s.ch.onBubble((slot, text) => got.push(slot + ":" + text));
  s.ch.setContext({ mySlot: null, owner: 7, focus: { x: 0, z: 0 } });
  s.ch.bark({ kind: "call", slot: 6, charId: "lucien", team: 1, text: "Loin !", lang: "fr", x: 30, z: 0 });
  s.ch.bark({ kind: "call", slot: 7, charId: "david", team: 1, text: "Ici !", lang: "fr", x: 5, z: 0 });
  assert.deepEqual(got, ["7:Ici !"], "spectateur : seulement les joueurs proches du point suivi");
  off();
  s.time.advance(5000);
  s.ch.bark({ kind: "call", slot: 7, charId: "david", team: 1, text: "Passe !", lang: "fr", x: 1, z: 0 });
  assert.equal(got.length, 1, "désabonné");
});

test("réglages : répliques « off » → ni voix ni bulle ; mode effectif plafonné en audio réduit", () => {
  const s = setup({ settings: { barks: "off" } });
  s.ch.setContext({ mySlot: 2, myTeam: 0, owner: 2 });
  s.ch.bark({ kind: "celebrate", slot: 2, charId: "loic", team: 0, text: "Ouiii !", lang: "fr" });
  assert.equal(s.bubbles.length, 0); assert.equal(s.synth.spoken.length, 0);
  s.ch.setSettings({ barks: "all", reducedAudio: true });
  assert.equal(s.ch.barkMode, "few");
  s.ch.setSettings({ barks: "all", reducedAudio: false });
  assert.equal(s.ch.barkMode, "all");
});

test("essai depuis les réglages : la ligne est dite tout de suite, même juste après une autre", () => {
  const s = setup();
  s.ch.say(line(PRIO.SAVE, "Une ligne")); s.synth.start();
  s.ch.test("Essai du commentaire", "fr");
  s.time.advance(0);
  assert.equal(s.synth.current.text, "Essai du commentaire");
  s.synth.end(); s.time.advance(100);
  s.ch.test("Essai du commentaire", "fr");
  s.time.advance(0);
  assert.equal(s.synth.current.text, "Essai du commentaire", "même texte : redit (pas une répétition de match)");
});

// ── Match de l'Arène ──
function matchSetup(o = {}) {
  const s = setup(o);
  const slots = ["djilani", "roland", "loic", "theo", "franck", "henry", "lucien", "david", "yacine", "mederic"].map((charId, i) => ({ slot: i, charId, team: i < 5 ? 0 : 1 }));
  const m = createMatchCommentary(s.ch, {
    getT: () => tOf(fr), getLang: () => "fr", rng: () => 0.5,
    charOf: i => slots[i]?.charId, teamOf: i => slots[i]?.team ?? null,
    teamName: tm => ["Labo Alpha", "Bots"][tm],
  });
  m.hud({ mySlot: 2, owner: 2, phase: "play", clock: 50, half: 1, score: [0, 0], players: slots.map((_, i) => ({ x: i, z: 0 })), ball: [0, 0] });
  return { ...s, m, slots };
}

test("match : but → ligne de narration + contexte et célébration du buteur ; noms lus dans la composition en direct (B12)", () => {
  const s = matchSetup();
  const n = { c: "but_marque", d: "Physique et Mécanique", i: 0 };
  s.m.event({ id: 1, type: "GOAL", slot: 2, team: 0, n, score: [1, 0], assist: 3 });
  assert.equal(s.sub().text, `${narrText(n, { joueur: "Loïc" }, "fr")} Labo Alpha passe devant, 1-0 !`);
  assert.equal(s.sub().prio, PRIO.GOAL);
  assert.equal(s.bubbles[0].slot, 2, "bulle de célébration du buteur");
  // remplacement de personnage sur le poste 0 : le commentaire suit la composition en direct
  s.slots[0].charId = "patrice";
  s.time.advance(9000); s.synth.end(); s.time.advance(MIN_GAP_MS);
  s.m.event({ id: 2, type: "SAVE", slot: 0, team: 0, catch: true, n: { c: "arret", d: null, i: 0 } });
  assert.match(s.sub().text, /Patrice/);
  s.m.event({ type: "EMOTE_KEY", local: true });
  s.m.dispose();
  assert.equal(s.sub(), null);
  assert.ok(s.synth.cancels >= 1, "fin du match : parole coupée");
});

test("match : seconde période relancée pendant l'annonce d'un but → le score de la mi-temps encore en attente n'est plus dit passé le coup d'envoi (revue) ; dit s'il passe à temps", () => {
  for (const late of [true, false]) {
    const s = matchSetup();
    s.m.event({ id: 1, type: "GOAL", slot: 2, team: 0, n: { c: "but_marque", d: null, i: 0 }, score: [1, 0] });
    s.synth.start();
    s.m.event({ id: 2, type: "HALFTIME", score: [1, 0] });           // attend la fin de l'annonce du but (sans vieillir)
    s.time.advance(2000);
    s.m.event({ id: 3, type: "SECOND_HALF" });                       // reprise : échéance HALFTIME_GRACE_MS
    s.time.advance(late ? HALFTIME_GRACE_MS + 500 : 500);
    s.synth.end();
    s.time.advance(MIN_GAP_MS + 1000);
    assert.equal(s.subs.some(x => x?.kind === "HALFTIME"), !late, late ? "plus annoncée en plein jeu" : "annoncée au coup d'envoi");
    s.m.dispose();
  }
});

test("match (Manager vague 2) : vitesse ×4 → seules les lignes importantes et les répliques célébration / power-up", () => {
  const s = matchSetup({ settings: { barks: "all" } });
  s.m.hud({ mySlot: 2, owner: 2, speed: 4, players: [], ball: [0, 0] });
  s.m.event({ id: 3, type: "TACKLE", slot: 2, team: 0, victim: 7, n: { c: "tacle_reussi", d: null, i: 0 } });
  assert.equal(s.subs.length, 0, "tacle ignoré à ×4");
  assert.equal(s.bubbles.length, 0, "réplique de tacle ignorée à ×4");
  s.m.event({ id: 4, type: "POWERUP", slot: 2, team: 0, pu: "pu_physique_meca_vecteur", n: { c: "power_up", d: null, i: 0 } });
  assert.equal(s.bubbles.length, 1);
});

test("pile audio chargée à la demande (loader.js) : le canal vocal partagé est la même instance que celle du module chargé (Arène et Manager : useMatchCommentary)", async () => {
  const ch = getVoiceChannel();
  assert.equal(audioLoaded(), null, "pile audio pas encore chargée");
  await loadAudio(); await new Promise(r => setImmediate(r));
  assert.equal(audioLoaded().voice, ch, "même canal vocal (même instance du module)");
  assert.equal(typeof audioLoaded().commentator.createMatchCommentary, "function");
  assert.equal(audioLoaded().commentator.sayLegacy, undefined, "façade historique supprimée (audio B11)");
});

test("longue ligne de but au débit le plus lent (×0,7, ≈ 15 s de parole) : ni le canal ni l'adaptateur ne la coupent, la ligne suivante attend sa fin", () => {
  const s = setup({ settings: { voiceRate: 0.7 } });
  const goal = "BUUUT ! Marie Curie reprend de volée au second poteau et trompe le gardien ; Labo Oméga égalise à deux partout dans les toutes dernières secondes du match !";
  assert.equal(s.ch.say(line(PRIO.GOAL, goal, { kind: "GOAL" })).accepted, true);
  const u = s.synth.last;
  assert.equal(u.rate, 0.7);
  s.synth.start();
  s.ch.say(line(PRIO.SAVE, "Arrêt réflexe du gardien !", { kind: "SAVE" }));
  const spokenMs = (u.text.length / (14 * 0.7)) * 1000;
  s.time.advance(spokenMs - 200);
  assert.equal(s.synth.current, u, "toujours la ligne de but, pas coupée");
  assert.equal(s.synth.cancels, 0, "aucune annulation");
  assert.ok(spokenMs > 12000, "plus longue que l'ancien plafond fixe de 12-13 s");
  s.synth.end();
  s.time.advance(MIN_GAP_MS + 1000);
  assert.ok(/gardien/.test(s.synth.last.text), "la ligne suivante passe après la fin réelle");
});

// ── W-059 A2 : les répliques sont vraiment dites (et jamais par-dessus le commentateur) ──
test("même événement : la réaction du joueur d'abord (cri du power-up), puis la ligne du commentateur qui l'attend sans expirer ; un but passe toujours en premier (célébration en bulle)", () => {
  const s = matchSetup();
  const n = { c: "power_up", d: null, i: 0 };
  s.m.event({ id: 5, type: "POWERUP", slot: 2, team: 0, pu: "pu_physique_meca_vecteur", n });
  assert.equal(s.synth.spoken.length, 1, "une seule voix à la fois");
  const bark = s.synth.last;
  assert.equal(bark.pitch, VOICE_PROFILES.loic.pitch, "voix du joueur (profil de Loïc)");
  assert.equal(bark.text, "Le sniper mécanique ! Tir Vectoriel !", "première utilisation du match : slogan + nom du power-up");
  assert.equal(s.subs.length, 0, "la ligne du commentateur attend la fin de la réplique");
  s.synth.start();
  s.time.advance(3000);                                   // plus que la durée de vie d'une ligne de power-up (2,5 s)
  assert.equal(s.synth.spoken.length, 1, "jamais par-dessus la réplique");
  s.synth.end(); s.time.advance(TICK_MS);
  const lineText = narrText(n, { joueur: "Loïc", pu: "Tir Vectoriel" }, "fr");
  assert.equal(s.synth.last.text, toSpeech(lineText, "fr"), "la ligne passe ensuite, elle n'a pas expiré derrière la réplique");
  assert.equal(s.synth.last.pitch, 1);
  assert.equal(s.sub().text, lineText);
  // un but : la ligne d'abord, la célébration du buteur n'est qu'une bulle (elle expire pendant la ligne)
  s.synth.start(); s.time.advance(5000); s.synth.end(); s.time.advance(MIN_GAP_MS);
  const before = s.synth.spoken.length;
  s.m.event({ id: 6, type: "GOAL", slot: 2, team: 0, n: { c: "but_marque", d: "Physique et Mécanique", i: 1 }, score: [1, 0] });
  assert.equal(s.synth.spoken.length, before + 1);
  assert.equal(s.synth.last.pitch, 1, "le but passe en premier");
  assert.equal(s.bubbles.at(-1).slot, 2, "célébration du buteur en bulle");
  s.synth.start(); s.time.advance(6000); s.synth.end(); s.time.advance(5000);
  assert.equal(s.synth.spoken.length, before + 1, "la célébration n'est pas dite en retard");
});

test("réplique : texte prononcé normalisé (Ctrl+Z, 100 %), bulle avec le texte affiché ; une longue réplique n'est pas coupée au bout de 3 s par la ligne qui attend", () => {
  const s = setup();
  s.ch.setContext({ mySlot: 0, myTeam: 0, owner: 0 });
  const shown = "Le mur de code ! Couverture de Code 100 % !";
  const r = s.ch.bark({ kind: "powerup", slot: 0, charId: "roland", team: 0, text: shown, lang: "fr" });
  assert.equal(r.spoken, true);
  assert.equal(s.synth.last.text, "Le mur de code ! Couverture de Code 100 pour cent !");
  assert.deepEqual(s.bubbles.at(-1), { slot: 0, text: shown, ms: BUBBLE_MS });
  s.synth.start();
  const est = barkEstMs(s.synth.last.text.length, s.synth.last.rate);
  assert.ok(est > BARK_MAX_MS, "réplique plus longue que l'ancien plafond fixe de 3 s");
  s.ch.say(line(PRIO.SAVE, "Arrêt réflexe !"));
  s.time.advance(BARK_MAX_MS + 500);
  assert.equal(s.synth.cancels, 0, "la réplique n'est pas coupée");
  assert.equal(s.synth.spoken.length, 1);
  s.time.advance(est - BARK_MAX_MS - 600); s.synth.end(); s.time.advance(TICK_MS);
  assert.equal(s.synth.last.text, "Arrêt réflexe !", "la ligne passe après la réplique (durée de vie allongée)");
  // deux répliques du même mode : la seconde n'est dite qu'après l'écart global
  const r2 = s.ch.bark({ kind: "powerup", slot: 1, charId: "loic", team: 0, text: "Tir Vectoriel !", lang: "fr" });
  assert.equal(r2.spoken, false);
});

test("vrai match de bots (2 × 90 s, réglage « few » par défaut) : des répliques sont dites, jamais deux voix en même temps, aucune réplique coupée sauf par un but", () => {
  const time = fakeTime(0);
  const synth = timedSynth(time, VOICES);
  const speech = createSpeech({ window: null, synth, Utterance: FakeUtterance, setTimeout: time.setTimeout, clearTimeout: time.clearTimeout, now: time.now });
  const ch = createVoiceChannel({ engine: fakeEngine(0.8), speech, now: time.now, setInterval: time.setInterval, clearInterval: time.clearInterval, setTimeout: time.setTimeout, clearTimeout: time.clearTimeout });
  ch.setSettings({});
  assert.equal(ch.barkMode, "few");
  const subs = [];
  ch.onSubtitle(x => { if (x) subs.push({ t: time.now(), prio: x.prio }); });
  const IDS = ["djilani", "lucien", "thibault", "joffrey", "loic", "patrice", "roland", "theo", "aurelien", "mederic"];
  const slots = IDS.map((c, i) => ({ charId: c, team: i < 5 ? 0 : 1 }));
  const m = createMatchCommentary(ch, { getT: () => tOf(fr), getLang: () => "fr", rng: () => 0.4, charOf: i => slots[i]?.charId, teamOf: i => slots[i]?.team, teamName: tm => ["Labo Alpha", "Labo Oméga"][tm] });
  const sim = new ArenaSim({ slots: IDS.map(c => ({ charId: c })), seed: 7, halfSeconds: 90 });
  const brain = new ArenaBrain(sim, "normal");
  let sent = 0;
  for (let k = 0; k < 400 * 30; k++) {
    brain.update();
    if (!sim.step()) break;
    for (const ev of sim.events.slice(sent)) m.event(ev);
    sent = sim.events.length;
    if (sim.tick % 3 === 0) {
      const sn = sim.snapshot();
      m.hud({ mySlot: 4, owner: sn.b[6], phase: sn.ph, clock: sn.c, half: sn.h, score: sn.s, players: sn.p.map(p => ({ x: p[0], z: p[1] })), ball: [sn.b[0], sn.b[2]] });
    }
    time.advance(DT * 1000);
  }
  time.advance(15000);
  const barks = synth.log.filter(u => u.pitch !== 1), lines = synth.log.filter(u => u.pitch === 1);
  assert.ok(sim.events.some(e => e.type === "POWERUP"), "des power-ups dans le match");
  assert.ok(barks.length >= 1, `des répliques sont dites (${barks.length}) — avant le correctif : aucune`);
  assert.ok(lines.length >= 25, `le commentaire reste nourri (${lines.length} lignes)`);
  assert.equal(synth.overlaps, 0, "jamais deux voix en même temps");
  for (const c of synth.cut.filter(c => c.pitch !== 1)) assert.ok(subs.some(x => x.t === c.t && x.prio >= PRIO.GOAL), "réplique coupée seulement par un but : " + c.text);
  m.dispose(); ch.dispose();
});

test("useMatchCommentary sans import statique de la pile audio (MatchView est dans le paquet initial) : HUD et événements gardés jusqu'au chargement puis rejoués, noms lus en direct, file bornée, désabonnement", async () => {
  const s = setup();
  const slots = ["djilani", "roland", "loic", "theo", "franck", "henry", "lucien", "david", "yacine", "mederic"].map((charId, i) => ({ slot: i, charId, team: i < 5 ? 0 : 1 }));
  const subs = [], bubbles = [];
  const live = { t: tOf(fr), lang: "fr", getSlots: () => slots, teams: [{ name: "Labo Alpha" }, { name: "Bots" }], onBubble: slot => bubbles.push(slot) };
  let resolve = null, created = 0;
  const mods = { voice: s.ch, commentator: { createMatchCommentary: (ch, o) => { created++; return createMatchCommentary(ch, o); } } };
  const b = bindMatchCommentary(() => live, { loaded: () => null, load: () => new Promise(r => { resolve = r; }), onSubtitle: x => subs.push(x) });
  b.hud({ mySlot: 2, owner: 2, phase: "play", clock: 50, half: 1, score: [0, 0], players: slots.map((_, i) => ({ x: i, z: 0 })), ball: [0, 0] });
  b.event({ id: 1, type: "GOAL", slot: 2, team: 0, n: { c: "but_marque", d: "Physique et Mécanique", i: 0 }, score: [1, 0], assist: 3 });
  assert.equal(b.ready, false); assert.equal(b.pending, 1); assert.equal(created, 0);
  resolve(mods); await new Promise(r => setImmediate(r));
  s.time.advance(0);
  assert.equal(b.ready, true); assert.equal(created, 1);
  const goal = subs.filter(Boolean).at(-1);
  assert.equal(goal.prio, PRIO.GOAL, "but rejoué après le chargement");
  assert.match(goal.text, /Loïc/); assert.match(goal.text, /Labo Alpha/);
  assert.ok(bubbles.includes(2), "bulle de célébration du buteur (HUD appliqué avant l'événement)");
  slots[0].charId = "patrice";                                        // composition lue en direct (B12)
  s.time.advance(9000); s.synth.end(); s.time.advance(MIN_GAP_MS);
  b.event({ id: 2, type: "SAVE", slot: 0, team: 0, catch: true, n: { c: "arret", d: null, i: 0 } });
  assert.match(subs.filter(Boolean).at(-1).text, /Patrice/);
  const n = subs.length;
  b.dispose(); b.dispose();
  assert.ok(s.synth.cancels >= 1, "vue détruite : parole coupée");
  b.event({ id: 3, type: "GOAL", slot: 2, team: 0, score: [2, 0] });
  assert.equal(subs.length, n, "désabonné, plus rien après dispose");
  // déjà chargé : branché tout de suite ; file bornée ; vue détruite avant le chargement ; chargement en échec
  const now = bindMatchCommentary(() => live, { loaded: () => mods, load: () => { throw new Error("pas d'appel"); } });
  assert.equal(now.ready, true); now.dispose();
  let late = null;
  const never = bindMatchCommentary(() => live, { loaded: () => null, load: () => new Promise(r => { late = r; }) });
  for (let i = 0; i < PENDING_MAX + 9; i++) never.event({ id: 100 + i, type: "INTERCEPT", slot: 1 });
  assert.equal(never.pending, PENDING_MAX);
  const before = created;
  never.dispose(); late(mods); await new Promise(r => setImmediate(r));
  assert.equal(created, before, "vue détruite avant le chargement : aucun commentaire créé");
  const off = bindMatchCommentary(() => live, { loaded: () => null, load: () => Promise.reject(new Error("hors ligne")) });
  await new Promise(r => setImmediate(r));
  assert.doesNotThrow(() => { off.event({ id: 1, type: "GOAL" }); off.hud({}); off.setPaused(true); off.dispose(); });
});
