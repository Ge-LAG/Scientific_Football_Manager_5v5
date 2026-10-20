// W-059 : profils de voix des scientifiques (purs, déterministes, bornés), répliques FR / EN et ordonnanceur
// (jamais par-dessus le commentateur, écarts, pertinence, modes, portes, audio réduit, vitesse Manager).
import { test } from "node:test";
import assert from "node:assert/strict";
import { VOICE_PROFILES, voiceProfile, voiceProfileOf, hashId, BARK_LINES, barkLine, powerupBark, POWERUP_BARK_MAX, PITCH_MIN, PITCH_MAX, RATE_MIN, RATE_MAX, VOL_MIN, VOL_MAX, DEFAULT_VOICE_PROFILE } from "../shared/data/voices.js";
import { PLAYERS, pText, puText } from "../shared/data/content.js";
import { createBarkScheduler, barksForEvent, barkMode, kindAllowed, isRelevant, BARK_GAP_MS, BARK_CHAR_MS, BARK_TTL_MS, BUBBLE_SLOT_MS, FEW_KINDS, ALL_KINDS } from "../src/audio/barks.js";

test("profils : les 16 scientifiques, valeurs bornées, déterministes, variées ; personnage inconnu → profil neutre", () => {
  assert.equal(Object.keys(VOICE_PROFILES).length, 16);
  for (const p of PLAYERS) {
    const v = VOICE_PROFILES[p.id];
    assert.ok(v.pitch >= PITCH_MIN && v.pitch <= PITCH_MAX, p.id + " pitch " + v.pitch);
    assert.ok(v.rate >= RATE_MIN && v.rate <= RATE_MAX, p.id + " rate " + v.rate);
    assert.ok(v.vol >= VOL_MIN && v.vol <= VOL_MAX);
    assert.ok(Number.isInteger(v.voiceIdx) && v.voiceIdx >= 0 && v.voiceIdx < 4);
    assert.deepEqual(voiceProfileOf(p), v, "même calcul à chaque fois");
    assert.ok(Object.isFrozen(v));
  }
  // taille → hauteur : Romain (1,95 m) a la voix la plus grave, les petits ailiers les plus aiguës
  assert.equal(VOICE_PROFILES.romain.pitch, Math.min(...PLAYERS.map(p => VOICE_PROFILES[p.id].pitch)));
  assert.ok(VOICE_PROFILES.david.pitch > VOICE_PROFILES.roland.pitch);
  // profil de jeu → débit : « High risk-high reward » plus rapide que « Spécialiste »
  assert.ok(VOICE_PROFILES.mederic.rate > VOICE_PROFILES.patrice.rate);
  assert.ok(new Set(PLAYERS.map(p => VOICE_PROFILES[p.id].pitch)).size >= 10, "voix variées");
  assert.equal(hashId("roland"), hashId("roland"));
  assert.deepEqual(voiceProfile("inconnu"), DEFAULT_VOICE_PROFILE);
  assert.deepEqual(voiceProfile("__proto__"), DEFAULT_VOICE_PROFILE);
  assert.deepEqual(voiceProfile(42), DEFAULT_VOICE_PROFILE);
  // futur personnage invité (W-046) : profil tiré des mêmes champs, borné
  const guest = voiceProfileOf({ id: "invite", taille: 2.3, poste: "Ailier", profil: "High risk-high reward" });
  assert.ok(guest.pitch >= PITCH_MIN && guest.rate <= RATE_MAX);
});

test("répliques : mêmes types en français et en anglais, courtes ; variables manquantes → ligne suivante", () => {
  assert.deepEqual(Object.keys(BARK_LINES.fr).sort(), Object.keys(BARK_LINES.en).sort());
  for (const lang of ["fr", "en"]) for (const [k, lines] of Object.entries(BARK_LINES[lang])) {
    assert.ok(lines.length >= 1, k);
    for (const l of lines) assert.ok(l.replace(/\{\w+\}/g, "").length <= 24, `${lang} ${k}: ${l}`);
  }
  assert.equal(barkLine("celebrate", "fr", { n: 2 }), "Ouiii !", "{slogan} absent → ligne suivante");
  assert.equal(barkLine("celebrate", "en", { n: 2, slogan: "The Wall of Code" }), "The Wall of Code!");
  assert.equal(barkLine("thanks", "fr", { name: "Loïc" }), "Merci Loïc !");
  assert.equal(barkLine("thanks", "fr", {}), "");
  assert.equal(barkLine("inconnu", "fr"), "");
  // cri du power-up : nom (d'après le catalogue), avec le slogan si l'ensemble tient en 45 caractères
  for (const p of PLAYERS) for (const lang of ["fr", "en"]) {
    const pu = puText(p.powerUp, lang).nom, slogan = pText(p, lang).slogan;
    const s = powerupBark(lang, { pu, slogan, withSlogan: true });
    assert.ok(s.includes(pu));
    assert.ok(s.length <= POWERUP_BARK_MAX || s === barkLine("powerup", lang, { pu }), s);
  }
  assert.equal(powerupBark("fr", { pu: "Hotfix de Production", slogan: "Le mur de code", withSlogan: true }), "Le mur de code ! Hotfix de Production !");
  assert.equal(powerupBark("en", { pu: "Production Hotfix", slogan: "The Wall of Code", withSlogan: false }), "Production Hotfix!");
});

// ── événements → répliques ──
const SLOTS = ["djilani", "roland", "loic", "theo", "franck", "henry", "lucien", "david", "yacine", "mederic"];
const evCtx = (extra = {}) => ({
  lang: "fr", charOf: s => SLOTS[s], teamOf: s => (s < 5 ? 0 : 1), nameOf: s => ({ loic: "Loïc", theo: "Théo" }[SLOTS[s]] || SLOTS[s]),
  posOf: s => ({ x: s, z: 0 }), puName: () => "Tir Vectoriel", slogan: id => (id === "loic" ? "Le sniper mécanique" : ""), rng: () => 0.9, used: new Set(), ...extra,
});

test("événements → répliques : appel, célébration (+ merci en mode « all »), power-up, tacle, faute subie, arrêt, olé, tir manqué", () => {
  const one = (ev, c) => barksForEvent(ev, evCtx(c));
  assert.equal(one({ type: "CALL", slot: 3 })[0].kind, "call");
  const goal = one({ type: "GOAL", slot: 2, team: 0, assist: 3 });
  assert.equal(goal.length, 1);
  assert.equal(goal[0].kind, "celebrate"); assert.equal(goal[0].charId, "loic"); assert.doesNotMatch(goal[0].text, /Merci/);
  assert.match(one({ type: "GOAL", slot: 2, team: 0, assist: 3 }, { mode: "all" })[0].text, /Merci Théo !$/);
  assert.deepEqual(one({ type: "GOAL", slot: -1, team: 1, own: true }), []);
  const used = new Set();
  const pu1 = one({ type: "POWERUP", slot: 2, pu: "pu_physique_meca_vecteur" }, { used });
  assert.equal(pu1[0].text, "Le sniper mécanique ! Tir Vectoriel !", "première utilisation : slogan + nom");
  const pu2 = one({ type: "POWERUP", slot: 2, pu: "pu_physique_meca_vecteur" }, { used });
  assert.equal(pu2[0].text, "Tir Vectoriel !", "ensuite (2 fois sur 3) : le nom seul");
  assert.equal(one({ type: "TACKLE", slot: 6, victim: 2 })[0].slot, 6);
  const foul = one({ type: "FOUL", slot: 6, victim: 2 });
  assert.equal(foul[0].kind, "fouled"); assert.equal(foul[0].slot, 2, "la victime proteste");
  assert.match(one({ type: "SAVE", slot: 0, catch: true })[0].text, /Je l'ai|Pour moi/);
  assert.match(one({ type: "SAVE", slot: 0, parry: true })[0].text, /Ouf|Dégagé/);
  assert.equal(one({ type: "SKILL", slot: 7, move: "nutmeg", ok: true })[0].kind, "skill");
  assert.deepEqual(one({ type: "SKILL", slot: 7, move: "cut", ok: true }), []);
  assert.deepEqual(one({ type: "SKILL", slot: 7, move: "roulette", ok: false }), []);
  assert.equal(one({ type: "SHOT", slot: 9, onTarget: false })[0].kind, "miss");
  assert.deepEqual(one({ type: "SHOT", slot: 9, onTarget: true }), []);
  assert.deepEqual(one({ type: "EMOTE_KEY", local: true }), []);
  assert.deepEqual(barksForEvent(null), []);
  const en = barksForEvent({ type: "CALL", slot: 3 }, evCtx({ lang: "en", rng: () => 0 }));
  assert.equal(en[0].text, "Here!");
  assert.deepEqual([en[0].x, en[0].z, en[0].team], [3, 0, 0]);
});

test("modes : off / few (appel, célébration, power-up) / all ; audio réduit plafonné à « few » ; ×2 / ×4 : célébration et power-up", () => {
  assert.equal(barkMode("all", true), "few");
  assert.equal(barkMode("off", true), "off");
  assert.equal(barkMode("n'importe quoi"), "few");
  for (const k of ALL_KINDS) {
    assert.equal(kindAllowed(k, "off"), false);
    assert.equal(kindAllowed(k, "few"), FEW_KINDS.includes(k), k);
    assert.equal(kindAllowed(k, "all"), true);
    assert.equal(kindAllowed(k, "all", 4), k === "celebrate" || k === "powerup", k);
  }
});

test("pertinence : joueur contrôlé, coéquipiers, porteur du ballon, buteur ; spectateur : à moins de 15 m du point suivi", () => {
  const me = { mySlot: 2, myTeam: 0, owner: 8 };
  assert.ok(isRelevant({ kind: "call", slot: 2, team: 0 }, me));
  assert.ok(isRelevant({ kind: "call", slot: 3, team: 0 }, me));
  assert.ok(isRelevant({ kind: "tackleWon", slot: 8, team: 1 }, me), "porteur adverse");
  assert.equal(isRelevant({ kind: "call", slot: 7, team: 1 }, me), false);
  assert.ok(isRelevant({ kind: "celebrate", slot: 7, team: 1 }, me), "le buteur, même adverse");
  const spec = { mySlot: null, owner: 4, focus: { x: 0, z: 0 } };
  assert.ok(isRelevant({ kind: "call", slot: 1, team: 0, x: 10, z: 5 }, spec));
  assert.equal(isRelevant({ kind: "call", slot: 1, team: 0, x: 14, z: 8 }, spec), false);
  assert.ok(isRelevant({ kind: "call", slot: 4, team: 0 }, { mySlot: null, owner: 4 }));
});

const ok = (now, extra = {}) => ({ now, mode: "few", speech: true, voiceOn: true, muted: false, volume: 0.8, mySlot: 2, myTeam: 0, owner: 2, speaking: false, commentary: { maxPrio: -Infinity, dueInMs: Infinity }, ...extra });
const bark = (kind, slot = 2, charId = SLOTS[slot], extra = {}) => ({ kind, slot, charId, team: slot < 5 ? 0 : 1, text: kind + "!", ...extra });

test("ordonnanceur : jamais par-dessus le commentateur (parole en cours, ligne ≥ 50 en attente, ligne imminente < 1,5 s)", () => {
  const s = createBarkScheduler();
  assert.equal(s.offer(bark("call"), ok(0)).pending, true);
  assert.equal(s.poll(ok(10, { speaking: true })), null);
  assert.equal(s.poll(ok(20, { commentary: { maxPrio: 60, dueInMs: 3000 } })), null);
  assert.equal(s.poll(ok(30, { commentary: { maxPrio: 20, dueInMs: 1000 } })), null);
  const b = s.poll(ok(40, { commentary: { maxPrio: 20, dueInMs: 2000 } }));
  assert.equal(b.kind, "call");
});

test("ordonnanceur : 5 s entre deux répliques, 12 s pour un même personnage, durée de vie 1,5 s, une seule en attente", () => {
  const s = createBarkScheduler();
  s.offer(bark("call", 2), ok(0)); const a = s.poll(ok(0)); s.spoke(a, 0);
  s.offer(bark("call", 3), ok(1000));
  assert.equal(s.poll(ok(1000)), null, "écart global");
  assert.equal(s.poll(ok(1000 + BARK_TTL_MS + 1)), null, "trop vieille : abandonnée");
  assert.equal(s.pending, null);
  s.offer(bark("call", 3), ok(BARK_GAP_MS));
  assert.equal(s.poll(ok(BARK_GAP_MS)).slot, 3);
  s.spoke({ charId: "theo" }, BARK_GAP_MS);
  // même personnage avant 12 s : bulle seulement
  const r = s.offer(bark("call", 2), ok(BARK_CHAR_MS - 1));
  assert.equal(r.pending, false); assert.equal(r.reason, "char"); assert.equal(r.bubble, true);
  assert.equal(s.offer(bark("call", 2), ok(BARK_CHAR_MS + 10)).pending, true);
  // une réplique plus importante remplace celle en attente, pas l'inverse
  const s2 = createBarkScheduler();
  s2.offer(bark("call", 2), ok(0));
  s2.offer(bark("celebrate", 3), ok(10));
  assert.equal(s2.pending.kind, "celebrate");
  assert.equal(s2.offer(bark("call", 4), ok(20)).reason, "busy");
});

test("portes : sourdine, volume 0, voix coupée, synthèse absente → bulle seulement ; mode off → ni voix ni bulle ; non pertinent → rien", () => {
  for (const g of [{ muted: true }, { volume: 0 }, { voiceOn: false }, { speech: false }]) {
    const s = createBarkScheduler();
    const r = s.offer(bark("call"), ok(0, g));
    assert.deepEqual([r.bubble, r.pending, r.reason], [true, false, "silent"], JSON.stringify(g));
    assert.equal(s.poll(ok(10, g)), null);
  }
  const off = createBarkScheduler().offer(bark("celebrate"), ok(0, { mode: "off" }));
  assert.deepEqual([off.bubble, off.pending, off.reason], [false, false, "off"]);
  assert.equal(createBarkScheduler().offer(bark("miss"), ok(0)).reason, "kind", "« few » : pas de tir manqué");
  assert.equal(createBarkScheduler().offer(bark("call", 7), ok(0, { owner: 2 })).reason, "irrelevant");
  // bulles : au plus une toutes les 2,5 s par joueur
  const s = createBarkScheduler();
  assert.equal(s.offer(bark("call"), ok(0, { muted: true })).bubble, true);
  assert.equal(s.offer(bark("call"), ok(1000, { muted: true })).bubble, false);
  assert.equal(s.offer(bark("call"), ok(BUBBLE_SLOT_MS, { muted: true })).bubble, true);
  // une porte qui se ferme pendant l'attente : la réplique est abandonnée
  const s3 = createBarkScheduler();
  s3.offer(bark("call"), ok(0));
  assert.equal(s3.poll(ok(10, { volume: 0 })), null);
  assert.equal(s3.pending, null);
});

test("audio réduit : écarts doublés (10 s global, 24 s par personnage) ; vitesse ×4 : célébration et power-up seulement", () => {
  const s = createBarkScheduler();
  s.offer(bark("call", 2), ok(0, { reduced: true })); s.spoke(s.poll(ok(0, { reduced: true })), 0);
  s.offer(bark("call", 3), ok(BARK_GAP_MS + 100, { reduced: true }));
  assert.equal(s.poll(ok(BARK_GAP_MS + 100, { reduced: true })), null);
  assert.equal(s.offer(bark("call", 2), ok(BARK_CHAR_MS + 100, { reduced: true })).reason, "char");
  assert.equal(createBarkScheduler().offer(bark("tackleWon"), ok(0, { mode: "all", reduced: true })).reason, "kind");
  assert.equal(createBarkScheduler().offer(bark("call"), ok(0, { mode: "all", speed: 4 })).reason, "kind");
  assert.equal(createBarkScheduler().offer(bark("powerup"), ok(0, { mode: "all", speed: 4 })).pending, true);
});
