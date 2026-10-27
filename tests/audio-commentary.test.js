// W-041 A2 : file de priorités du commentaire (pure) et lignes tirées des événements de match.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCommentaryQueue, PRIO, subtitleMs, keyOf, normVoiceSettings, VOICE_DEFAULTS, MIN_GAP_MS, REST_GAP_MS, HOLD_PRIO, MAX_HOLD_MS, HALFTIME_GRACE_MS } from "../src/audio/commentary.js";
import { lineForEvent, varyKey } from "../src/audio/commentaryLines.js";
import { narrText } from "../shared/data/content.js";
import { NARRATION_DOMAINE_FR, NARRATION_DEFAULT_FR } from "../shared/data/narration.fr.js";
import fr from "../src/i18n/fr.js";
import en from "../src/i18n/en.js";
import { tOf } from "./fake-speech.js";

const L = (prio, text, extra = {}) => ({ prio, text, ...extra });

test("priorité : but > penalty / coup franc > arrêt > power-up > le reste ; à égalité, la plus ancienne", () => {
  const q = createCommentaryQueue({ max: 10 });
  q.push(L(PRIO.TACKLE, "tacle"), { now: 0 });
  q.push(L(PRIO.POWERUP, "power-up"), { now: 1 });
  q.push(L(PRIO.SAVE, "arrêt"), { now: 2 });
  q.push(L(PRIO.FREEKICK, "coup franc"), { now: 3 });
  q.push(L(PRIO.PENALTY, "penalty"), { now: 4 });
  assert.ok(PRIO.GOAL > PRIO.PENALTY && PRIO.PENALTY === PRIO.FREEKICK && PRIO.FREEKICK > PRIO.SAVE && PRIO.SAVE > PRIO.POWERUP && PRIO.POWERUP > PRIO.TACKLE);
  assert.deepEqual(q.items().map(i => i.text), ["coup franc", "penalty", "arrêt", "power-up", "tacle"]);
  assert.equal(q.next(5).text, "coup franc");
});

test("un but interrompt une ligne en cours ; rien d'autre ne coupe la parole", () => {
  const q = createCommentaryQueue();
  q.push(L(PRIO.SAVE, "arrêt"), { now: 0 });
  const save = q.next(0); q.started(save, 0);
  const r1 = q.push(L(PRIO.PENALTY, "penalty"), { now: 500 });
  assert.equal(r1.preempt, false);
  assert.equal(q.next(600, { speaking: true }), null, "un penalty attend la fin de la ligne");
  const r2 = q.push(L(PRIO.GOAL, "BUUUT"), { now: 700 });
  assert.equal(r2.preempt, true);
  assert.equal(q.next(700, { speaking: true }).text, "BUUUT", "le but passe tout de suite, même pendant la parole et sans écart");
  q.started({ prio: PRIO.GOAL, text: "BUUUT" }, 700);
  assert.equal(q.push(L(PRIO.GOAL, "second but"), { now: 800 }).preempt, false, "un but ne coupe pas un autre but");
});

test("écart minimal de 2,5 s entre deux débuts de ligne (6 s pour les lignes mineures) et respiration après la fin", () => {
  const q = createCommentaryQueue();
  q.push(L(PRIO.SAVE, "a"), { now: 0 });
  q.started(q.next(0), 0); q.ended(300);
  q.push(L(PRIO.SAVE, "b"), { now: 400 });
  assert.equal(q.next(2400), null);
  assert.equal(q.dueIn(2400), MIN_GAP_MS - 2400);
  assert.equal(q.next(MIN_GAP_MS).text, "b");
  q.started({ prio: 60, text: "b" }, 2500); q.ended(3000);
  q.push(L(PRIO.TACKLE, "mineure"), { now: 3100 });
  assert.equal(q.next(3200), null, "ligne mineure : 6 s depuis le dernier début");
  assert.equal(q.dueIn(3200), 2500 + REST_GAP_MS - 3200);
  // TTL d'une ligne mineure (2,5 s) écoulé avant son tour → abandonnée au lieu d'être dite en retard
  assert.equal(q.next(2500 + REST_GAP_MS), null);
  assert.equal(q.size, 0);
  // fin récente : 400 ms de respiration
  q.push(L(PRIO.SAVE, "c"), { now: 20000 }); q.started(q.next(20000), 20000); q.ended(23000);
  q.push(L(PRIO.SAVE, "d"), { now: 23000 });
  assert.equal(q.next(23100), null);
  assert.equal(q.next(23400).text, "d");
});

test("durée de vie : une ligne trop vieille est abandonnée (but 8 s, arrêt 4 s, le reste 2,5 s)", () => {
  const q = createCommentaryQueue();
  q.push(L(PRIO.SAVE, "arrêt"), { now: 0 });
  q.push(L(PRIO.GOAL, "but"), { now: 0 });
  q.push(L(PRIO.TACKLE, "tacle"), { now: 0 });
  assert.equal(q.next(4500, { speaking: false }).text, "but");
  assert.equal(q.size, 0, "arrêt (4 s) et tacle (2,5 s) expirés");
  const q2 = createCommentaryQueue();
  q2.push(L(PRIO.GOAL, "vieux but"), { now: 0 });
  assert.equal(q2.next(8001), null);
  // TTL propre à la ligne (mi-temps, fin : 8 s)
  const q3 = createCommentaryQueue();
  q3.push(L(PRIO.END, "fin", { ttl: 8000 }), { now: 0 });
  assert.equal(q3.next(7000).text, "fin");
  // durée de vie par défaut (le canal vocal l'allonge pour une ligne qui attend la fin d'une réplique de joueur)
  assert.deepEqual([PRIO.GOAL, PRIO.SAVE, PRIO.POWERUP, PRIO.TACKLE, undefined, -5, 1e9].map(q3.ttlFor), [8000, 4000, 2500, 2500, 2500, 2500, 8000]);
});

test("lignes majeures (but, mi-temps, fin) : elles ne vieillissent pas derrière l'annonce d'un but qu'elles ne peuvent pas couper (Manager ×4) ; borne TTL + MAX_HOLD_MS ; une ligne mineure vieillit", () => {
  const q = createCommentaryQueue();
  q.push(L(PRIO.GOAL, "premier but"), { now: 0 }); q.started(q.next(0), 0);
  q.push(L(PRIO.GOAL, "second but"), { now: 1000 });
  q.push(L(PRIO.END, "fin", { ttl: 8000 }), { now: 1500 });
  q.push(L(PRIO.SAVE, "arrêt"), { now: 1500 });
  assert.equal(q.next(9000, { speaking: true }), null, "un but ne coupe pas un autre but");
  q.ended(9500);                                              // annonce longue : 9,5 s
  const g2 = q.next(9900);
  assert.equal(g2?.text, "second but", "but marqué 8,9 s plus tôt : annoncé quand même");
  assert.deepEqual(q.items().map(i => i.text), ["fin"], "l'arrêt (4 s, ligne mineure) a vieilli et saute");
  q.started(g2, 9900);
  assert.equal(q.next(17000, { speaking: true }), null);
  q.ended(18000);
  assert.equal(q.next(18400)?.text, "fin", "coup de sifflet final dit après les deux annonces de but (16,9 s après)");
  // borne : au-delà de TTL + MAX_HOLD_MS après l'événement, même une ligne majeure est abandonnée
  const q2 = createCommentaryQueue();
  q2.push(L(PRIO.GOAL, "a"), { now: 0 }); q2.started(q2.next(0), 0);
  q2.push(L(PRIO.GOAL, "b"), { now: 100 });
  q2.ended(100 + 8000 + MAX_HOLD_MS);
  assert.equal(q2.next(100 + 8000 + MAX_HOLD_MS + 400), null);
  assert.equal(q2.size, 0);
  // sans ligne en cours, le TTL compte normalement
  const q3 = createCommentaryQueue();
  q3.push(L(PRIO.HALFTIME, "mi-temps", { ttl: 8000 }), { now: 0 });
  assert.equal(q3.next(8001), null);
  assert.ok(HOLD_PRIO === PRIO.HALFTIME && PRIO.END >= HOLD_PRIO && PRIO.PENALTY < HOLD_PRIO);
});

test("score de la mi-temps (revue) : encore en attente derrière l'annonce d'un but quand la seconde période est relancée → plus annoncé passé HALFTIME_GRACE_MS (il le serait en plein jeu)", () => {
  const q = createCommentaryQueue();
  q.push(L(PRIO.GOAL, "but juste avant la pause"), { now: 0 }); q.started(q.next(0), 0);
  q.push(L(PRIO.HALFTIME, "mi-temps 2-0", { ttl: 8000, kind: "HALFTIME" }), { now: 500 });
  q.push(L(PRIO.SAVE, "arrêt", { kind: "SAVE" }), { now: 600 });
  assert.equal(q.expire("HALFTIME", 4000 + HALFTIME_GRACE_MS), 1, "reprise à 4 s : échéance posée sur la ligne en attente");
  assert.equal(q.next(5000, { speaking: true }), null);
  q.ended(4000 + HALFTIME_GRACE_MS + 100);                 // l'annonce du but finit après l'échéance
  assert.equal(q.next(4000 + HALFTIME_GRACE_MS + 600), null, "mi-temps abandonnée (l'arrêt a vieilli lui aussi)");
  assert.equal(q.size, 0);
  // annonce du but finie avant l'échéance : le score de la mi-temps est dit au coup d'envoi
  const q2 = createCommentaryQueue();
  q2.push(L(PRIO.GOAL, "but"), { now: 0 }); q2.started(q2.next(0), 0);
  q2.push(L(PRIO.HALFTIME, "mi-temps 1-0", { ttl: 8000, kind: "HALFTIME" }), { now: 500 });
  q2.expire("HALFTIME", 4000 + HALFTIME_GRACE_MS);
  q2.ended(4200);
  assert.equal(q2.next(4700)?.text, "mi-temps 1-0");
  // rien en attente : sans effet ; une échéance ne recule jamais
  const q3 = createCommentaryQueue();
  assert.equal(q3.expire("HALFTIME", 10), 0);
  q3.push(L(PRIO.HALFTIME, "mi-temps", { ttl: 8000, kind: "HALFTIME" }), { now: 0 });
  q3.expire("HALFTIME", 1000); q3.expire("HALFTIME", 9000);
  assert.equal(q3.next(1200), null, "échéance la plus proche gardée");
});

test("pas de répétition immédiate : même clé de narration ou même texte prononcé", () => {
  const q = createCommentaryQueue();
  const k = { c: "tacle_reussi", d: "Chimie", i: 2 };
  q.push(L(PRIO.SAVE, "Une ligne !", { key: k }), { now: 0 });
  q.started(q.next(0), 0); q.ended(100);
  assert.equal(q.push(L(PRIO.SAVE, "Autre texte", { key: { ...k } }), { now: 3000 }).reason, "repeat");
  assert.equal(q.push(L(PRIO.SAVE, "  une LIGNE ")).reason, "repeat", "même texte (casse, espaces, ponctuation)");
  assert.equal(q.push(L(PRIO.SAVE, "Encore autre", { key: "x" }), { now: 3000 }).accepted, true);
  assert.equal(q.push(L(PRIO.POWERUP, "Encore autre"), { now: 3001 }).reason, "duplicate");
  assert.equal(keyOf(k), "tacle_reussi:Chimie:2");
  // varyKey : indice suivant du même réservoir quand la clé vient d'être dite
  const v = varyKey(k, keyOf(k));
  assert.equal(v.i, (k.i + 1) % NARRATION_DOMAINE_FR.Chimie.tacle_reussi.length);
  assert.notEqual(keyOf(v), keyOf(k));
  assert.ok(narrText(v, { joueur: "X" }, "fr"));
  assert.deepEqual(varyKey(k, "autre"), k);
});

test("au plus 3 lignes en attente : la moins prioritaire saute ; vitesse ×2 / ×4 : seulement priorité ≥ 60", () => {
  const q = createCommentaryQueue();
  q.push(L(PRIO.SAVE, "a"), { now: 0 }); q.push(L(PRIO.TACKLE, "b"), { now: 1 }); q.push(L(PRIO.POWERUP, "c"), { now: 2 });
  const r = q.push(L(PRIO.PENALTY, "d"), { now: 3 });
  assert.equal(r.accepted, true);
  assert.deepEqual(r.dropped.map(d => d.text), ["b"]);
  assert.equal(q.size, 3);
  assert.equal(q.push(L(PRIO.PASS, "e"), { now: 4 }).reason, "full");
  const f = createCommentaryQueue();
  assert.equal(f.push(L(PRIO.POWERUP, "x"), { now: 0, speed: 2 }).reason, "speed");
  assert.equal(f.push(L(PRIO.SAVE, "y"), { now: 0, speed: 4 }).accepted, true);
  assert.equal(f.push(L(PRIO.GOAL, "z"), { now: 0, speed: 4 }).accepted, true);
  assert.equal(f.push({ prio: 60, text: "   " }).reason, "invalid");
  assert.equal(f.push(null).reason, "invalid");
});

test("durée des sous-titres sans voix : bornée entre 2,5 s et 7 s", () => {
  assert.equal(subtitleMs(""), 2500);
  assert.equal(subtitleMs("x".repeat(30)), 3150);
  assert.equal(subtitleMs("x".repeat(500)), 7000);
});

test("réglages de voix persistés : valeurs hostiles → défauts, débit borné", () => {
  assert.deepEqual(normVoiceSettings({}), { ...VOICE_DEFAULTS });
  assert.deepEqual(normVoiceSettings(null), { ...VOICE_DEFAULTS });
  const n = normVoiceSettings({ voice: false, subtitles: false, voiceRate: 9, voiceFr: "Google français", voiceEn: 42, barks: "all" });
  assert.deepEqual(n, { voice: false, subtitles: false, voiceRate: 1.5, voiceFr: "Google français", voiceEn: null, barks: "all" });
  assert.equal(normVoiceSettings({ voiceRate: NaN, barks: "loud" }).barks, "few");
  assert.equal(normVoiceSettings({ voiceRate: 0.1 }).voiceRate, 0.7);
  assert.equal(normVoiceSettings({ voiceFr: "x".repeat(400) }).voiceFr, null);
  assert.equal(normVoiceSettings(JSON.parse('{"__proto__": {"voice": false}}')).voice, true);
});

// ── Lignes depuis les événements ──
const ctxFor = (lang, extra = {}) => ({
  t: tOf(lang === "en" ? en : fr), lang,
  nameOf: s => ["Djilani", "Roland", "Loïc", "Théo", "Franck", "Henry", "Lucien", "David", "Yacine", "Médéric"][s] || "",
  teamName: tm => ["Labo Alpha", "Bots"][tm], domainOf: () => "Chimie", puName: () => "Hotfix de Production", rng: () => 0.1, goals: new Map(), ...extra,
});

test("but : narration d'origine + contexte (égalisation, prise d'avantage, doublé, triplé, dernières secondes)", () => {
  const n = { c: "but_marque", d: "Informatique", i: 0 };
  const g = (over, ctx) => lineForEvent({ id: 1, type: "GOAL", slot: 2, team: 0, n, score: [1, 0], ...over }, ctxFor("fr", ctx));
  const base = narrText(n, { joueur: "Loïc" }, "fr");
  const lead = g({});
  assert.equal(lead.prio, PRIO.GOAL);
  assert.equal(lead.text, `${base} Labo Alpha passe devant, 1-0 !`);
  assert.equal(g({ score: [2, 2] }).text, `${base} Égalisation : 2-2 !`);
  assert.equal(g({ score: [3, 0] }).text, base, "écart de 3 : pas de phrase de contexte");
  assert.equal(g({}, { goals: new Map([[2, 2]]) }).text, `${base} Doublé pour Loïc !`);
  assert.equal(g({}, { goals: new Map([[2, 3]]) }).text, `${base} Triplé ! Loïc est intenable !`);
  assert.equal(g({ score: [3, 0] }, { half: 2, clock: 9 }).text, `${base} Dans les dernières secondes !`);
  const own = lineForEvent({ id: 2, type: "GOAL", slot: -1, team: 1, own: true, score: [0, 1] }, ctxFor("en"));
  assert.match(own.text, /^Own goal! A gift for Bots!/);
  assert.equal(lineForEvent({ id: 3, type: "GOAL", slot: 2, team: 0, score: [1, 0] }, ctxFor("en")).text, "Goal for Loïc! Labo Alpha go in front, 1-0!");
});

test("B10 : les arrêts nomment le gardien (capté / repoussé, en alternance) ; penalty, coup franc, poteau, mi-temps, fin", () => {
  const s1 = lineForEvent({ id: 1, type: "SAVE", slot: 0, catch: true, n: { c: "arret", d: null, i: 0 } }, ctxFor("fr", { n: 1 }));
  const s2 = lineForEvent({ id: 2, type: "SAVE", slot: 0, parry: true, n: { c: "arret", d: null, i: 1 } }, ctxFor("fr", { n: 2 }));
  assert.equal(s1.prio, PRIO.SAVE);
  assert.match(s1.text, /Djilani/); assert.match(s2.text, /Djilani/);
  assert.notEqual(s1.key, s2.key);
  assert.equal(lineForEvent({ id: 3, type: "PENALTY", slot: 4 }, ctxFor("fr")).text, "Penalty ! Franck s'avance.");
  assert.equal(lineForEvent({ id: 3, type: "PENALTY", slot: 4 }, ctxFor("fr")).prio, PRIO.PENALTY);
  assert.equal(lineForEvent({ id: 4, type: "FREEKICK", slot: 4 }, ctxFor("en")).prio, PRIO.FREEKICK);
  assert.equal(lineForEvent({ id: 5, type: "POST", slot: 2 }, ctxFor("fr")).prio, PRIO.POST);
  const ht = lineForEvent({ id: 6, type: "HALFTIME" }, ctxFor("fr", { score: [1, 2] }));
  assert.equal(ht.text, "C'est la mi-temps ! Labo Alpha 1, Bots 2.");
  assert.equal(ht.ttl, 8000);
  assert.equal(lineForEvent({ id: 7, type: "END", score: [3, 1] }, ctxFor("en")).text, "Full time! Labo Alpha 3, Bots 1.");
  const pu = lineForEvent({ id: 8, type: "POWERUP", slot: 1, pu: "x", n: { c: "power_up", d: null, i: 0 } }, ctxFor("fr"));
  assert.equal(pu.prio, PRIO.POWERUP);
  assert.match(pu.text, /Roland.*Hotfix de Production/);
  const miss = lineForEvent({ id: 9, type: "SHOT", slot: 2, onTarget: false }, ctxFor("fr"));
  assert.equal(miss.prio, PRIO.MISS);
  assert.match(miss.text, /Loïc/);
  assert.equal(lineForEvent({ id: 10, type: "SHOT", slot: 2, onTarget: true }, ctxFor("fr")), null);
  assert.equal(lineForEvent({ id: 11, type: "SKILL", slot: 2, ok: false, move: "cut" }, ctxFor("fr")), null);
  assert.equal(lineForEvent({ id: 12, type: "BOUNCE" }, ctxFor("fr")), null);
  assert.equal(lineForEvent({ type: "EMOTE_KEY", local: true }, ctxFor("fr")), null);
  // Manager : identifiant de personnage (pid) au lieu d'un poste
  assert.match(lineForEvent({ id: 13, type: "TACKLE", pid: "theo", n: { c: "tacle_reussi", d: null, i: 0 } }, ctxFor("fr")).text, /Théo/);
});

