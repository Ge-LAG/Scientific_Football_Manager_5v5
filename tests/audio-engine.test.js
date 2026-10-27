// W-058 A1/A2/A6 : moteur audio unique (faux WebAudio) et son de match (createMatchAudio) — la façade createSfx() de la
// vague 1 est supprimée depuis l'intégration (B11). Un seul AudioContext pour toutes les vues, déverrouillage
// idempotent (B6), sourdine + action « couper le son » des commandes (M par défaut, réaffectable, I6), suspension en
// onglet masqué, étouffement du menu, curseurs en dB, réverbération générée, panoramique, coup d'envoi sifflé même
// avant le déverrouillage (B2), un seul son pour le Manager 3D (B1), contexte fermé si le graphe échoue (B15), foule
// qui s'éteint en quittant le match (B5), toutes les voix procédurales valides.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createAudioEngine, crowdSession, MAX_VOICES, UI_KINDS } from "../src/audio/engine.js";
import { createMatchAudio } from "../src/audio/matchAudio.js";
import { matchFeed, playFrame } from "./match-feed.js";
import { SYNTH_IDS, VOICE_META, PU_FAMILY, PU_FAMILIES, puFamily, SKILL_MOVES, TACKLE_KINDS, SAVE_KINDS, WHISTLES, createSynth } from "../src/audio/synth.js";
import { masterGain, sliderToGain } from "../src/audio/mix.js";
import { ALL_POWER_UPS } from "../shared/data/content.js";
import { FakeAudioContext, fakeEnv, flush } from "./fake-webaudio.js";

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

function setup(opts) {
  const f = fakeEnv(opts);
  const eng = createAudioEngine(f.env);
  return { ...f, eng, ctx: () => FakeAudioContext.instances.at(-1) };
}
async function unlocked(opts) {
  const s = setup(opts);
  s.win.dispatch("pointerdown");
  await flush();
  assert.equal(s.ctx().state, "running");
  return s;
}

test("son de match : même API vivant, en attente du moteur et inerte (sans WebAudio : Node, vieux navigateurs) ; aucune exception, même avec des arguments hostiles", async () => {
  const { eng } = await unlocked();
  const inert = createMatchAudio();                                   // Node : ni moteur, ni WebAudio
  const live = createMatchAudio({ engine: eng });
  const later = createMatchAudio({ load: () => new Promise(() => {}) }); // pile audio pas encore chargée
  assert.equal(inert.available, false); assert.equal(live.available, true);
  const api = o => Object.keys(o).filter(k => k !== "available").sort();
  assert.deepEqual(api(inert), api(live)); assert.deepEqual(api(later), api(live));
  for (const a of [inert, live, later]) {
    for (const n of api(a).filter(n => n !== "dispose")) for (const arg of [undefined, null, NaN, "x", { type: "GOAL", team: 9, slot: "a" }, { type: 7 }, { k: "z", b: "x", p: null }, 99, -1]) assert.doesNotThrow(() => a[n](arg, { listener: { x: Infinity } }), n);
    a.dispose();
    assert.doesNotThrow(() => a.event({ id: 1, type: "GOAL", team: 0 })); // après dispose : silencieux
  }
  assert.equal(eng.debug().owners, 0, "foule rendue");
});

test("un seul AudioContext pour les menus et toutes les vues de match ; dispose d'une vue ne le ferme pas", async () => {
  const { eng, ctx } = await unlocked();
  const arena = matchFeed(eng), match = matchFeed(eng);
  arena.audio.event({ id: 1, type: "SHOT", slot: 0, power: 24 }); match.play(0.2, "kickoff"); match.play(0.2); // coup d'envoi sifflé
  assert.deepEqual(match.audio.debug().whistles, ["kickoff"]);
  arena.dispose();
  assert.equal(FakeAudioContext.instances.length, 1);
  assert.equal(ctx().closed, false);
  eng.uiSound("click");
  assert.equal(FakeAudioContext.instances.length, 1);
  match.dispose();
  assert.equal(ctx().state, "running", "le contexte de l'application survit aux matchs");
});

test("B6 : déverrouillage idempotent — aucun nœud créé à chaque touche une fois le contexte démarré", async () => {
  const { eng, win, ctx } = await unlocked();
  assert.equal(win.count("pointerdown") + win.count("keydown"), 0, "écouteurs de geste retirés une fois démarré");
  const n = ctx().nodes.length;
  for (let i = 0; i < 200; i++) eng.unlock();
  assert.equal(ctx().nodes.length, n);
  assert.equal(ctx().resumeCalls, 1);
});

test("contexte suspendu par le système (iOS) : les gestes sont réarmés et le relancent", async () => {
  const { win, ctx } = await unlocked();
  ctx()._set("interrupted");
  assert.ok(win.count("pointerdown") > 0);
  win.dispatch("touchstart");
  await flush();
  assert.equal(ctx().state, "running");
});

test("curseurs en dB appliqués aux bus ; volume général", async () => {
  const { eng } = await unlocked();
  const G = eng.debug;
  eng.applySettings({ volume: 0.5, audio: { music: 0.2, sfx: 1, crowd: 0.4, ui: 0, voice: 0.9 } });
  const t = G().targets;
  assert.ok(near(t.master, masterGain(0.5)) && near(t.sfx, 1) && near(t.crowd, sliderToGain(0.4)) && t.ui === 0 && near(t.music, sliderToGain(0.2)));
  eng.setMix({ master: 0.9 });
  assert.ok(near(G().targets.master, masterGain(0.9)));
  assert.ok(near(G().graph.master.gain.last, masterGain(0.9)), "gain du nœud général programmé");
  eng.setMix({ crowd: 1, sfx: "fort" });
  assert.ok(near(G().targets.crowd, 1) && near(G().targets.sfx, 1), "valeur invalide ignorée");
});

test("sourdine globale + action « couper le son » en match (M par défaut, toutes dispositions), persistée via onMuteChange ; ignorée dans un champ, en répétition, avec Ctrl, si sa touche sert une action du jeu ; réaffectable (I6)", async () => {
  const { eng, win } = await unlocked();
  const seen = [];
  eng.onMuteChange(m => seen.push(m));
  win.dispatch("keydown", { key: "m", code: "KeyM" });
  assert.equal(eng.muted, false, "hors match : pas de raccourci");
  const view = matchFeed(eng);
  const e = win.dispatch("keydown", { key: "m", code: "KeyM" });
  assert.equal(eng.muted, true); assert.equal(e.defaultPrevented, true);
  assert.equal(eng.debug().targets.master, 0);
  assert.equal(eng.debug().graph.master.gain.last, 0);
  assert.equal(eng.speechVolume(), 0, "la voix se tait aussi");
  win.dispatch("keydown", { key: "m", code: "Semicolon" }); // AZERTY : M est sur la touche physique « ; »
  assert.equal(eng.muted, false);
  win.dispatch("keydown", { key: "M", code: "KeyM", repeat: true });
  win.dispatch("keydown", { key: "m", code: "KeyM", ctrlKey: true });
  win.dispatch("keydown", { key: "m", code: "KeyM", target: { tagName: "INPUT" } });
  win.dispatch("keydown", { key: ",", code: "KeyM" }); // AZERTY : KeyM produit « , »
  assert.equal(eng.muted, false);
  eng.applySettings({ controls: { layout: "qwerty", keys: { pass: ["KeyM"] } } });
  win.dispatch("keydown", { key: "m", code: "KeyM" });
  assert.equal(eng.muted, false, "touche réaffectée à une action : l'action garde la priorité");
  assert.deepEqual(seen, [true, false]);
  // action réaffectée par le joueur : la position physique choisie, plus la lettre M
  eng.applySettings({ controls: { layout: "qwerty", keys: { mute: ["KeyK"] } } });
  assert.deepEqual(eng.debug().muteKey, { custom: true, codes: ["KeyK"] });
  win.dispatch("keydown", { key: "m", code: "KeyM" });
  assert.equal(eng.muted, false, "M ne coupe plus le son");
  win.dispatch("keydown", { key: "k", code: "KeyK" });
  assert.equal(eng.muted, true, "la touche affectée le coupe");
  win.dispatch("keydown", { key: "x", code: "KeyK" }); // même position, autre disposition : la position compte
  assert.equal(eng.muted, false);
  eng.applySettings({ controls: { keys: { mute: [] } } });
  win.dispatch("keydown", { key: "m", code: "KeyM" }); win.dispatch("keydown", { key: "k", code: "KeyK" });
  assert.equal(eng.muted, false, "action sans touche : aucun raccourci");
  assert.deepEqual(seen, [true, false, true, false]);
  // réglage persistant appliqué sans renvoyer d'événement (pas de boucle avec la session)
  eng.applySettings({ muted: true });
  assert.equal(eng.muted, true); assert.deepEqual(seen, [true, false, true, false]);
  eng.applySettings({});
  view.dispose();
  win.dispatch("keydown", { key: "m", code: "KeyM" });
  assert.equal(eng.muted, false, "raccourci retiré quand la dernière vue de match disparaît");
});

test("onglet masqué : contexte suspendu (muteWhenHidden par défaut), repris au retour ; option désactivable", async () => {
  const { eng, doc, ctx } = await unlocked();
  doc.setHidden(true);
  assert.equal(ctx().state, "suspended");
  assert.equal(eng.speechVolume(), 0);
  assert.equal(eng.play("kick"), false, "rien ne joue en arrière-plan");
  assert.equal(eng.unlock(), false, "un geste ne relance pas un onglet masqué");
  doc.setHidden(false);
  await flush();
  assert.equal(ctx().state, "running");
  eng.applySettings({ muteWhenHidden: false });
  doc.setHidden(true);
  assert.equal(ctx().state, "running");
  eng.setMuteWhenHidden(true);
  assert.equal(ctx().state, "suspended", "activer l'option pendant que l'onglet est masqué suspend aussitôt");
});

test("retour d'un onglet masqué sous une politique stricte (iOS, Chrome « geste requis ») : resume() reste en attente → le geste suivant relance le contexte, même hors match", async () => {
  const { eng, doc, win, ctx } = await unlocked();
  const c = ctx();
  let allowed = false;
  // comme le navigateur : sans geste, la promesse de resume() ne se règle jamais (ni succès, ni échec)
  c.resume = () => { c.resumeCalls++; if (!allowed) return new Promise(() => {}); c._set("running"); return Promise.resolve(); };
  doc.setHidden(true);
  assert.equal(c.state, "suspended");
  doc.setHidden(false);
  await flush();
  assert.equal(c.state, "suspended", "refusé sans geste");
  assert.ok(win.count("pointerdown") > 0 && win.count("keydown") > 0, "gestes réarmés");
  allowed = true;
  win.dispatch("keydown", { key: "a", code: "KeyA" });
  await flush();
  assert.equal(c.state, "running", "le premier geste relance le son des menus");
  assert.equal(win.count("pointerdown") + win.count("keydown"), 0, "écouteurs retirés une fois relancé");
  assert.equal(eng.uiSound("click"), true);
  assert.equal(FakeAudioContext.instances.length, 1);
});

test("menu pause : passe-bas 900 Hz et -6 dB sur effets et foule, retiré à la fermeture ; atténuation sous la voix", async () => {
  const { eng } = await unlocked();
  const g = eng.debug().graph;
  eng.setMenuMuffle(true);
  assert.equal(g.muffle.frequency.last, 900);
  assert.ok(near(20 * Math.log10(g.muffleGain.gain.last), -6, 1e-9));
  eng.setMenuMuffle(false);
  assert.equal(g.muffle.frequency.last, 20000); assert.equal(g.muffleGain.gain.last, 1);
  const before = eng.debug().targets.crowd;
  eng.duck(true);
  assert.ok(near(g.bus.crowd.gain.last, before * 0.55));
  eng.duck(false);
  assert.ok(near(g.bus.crowd.gain.last, before));
});

test("réverbération de stade : réponse impulsionnelle générée (2,2 s, stéréo), 1,2 s en qualité basse ; envoi par voix", async () => {
  const { eng, ctx } = await unlocked();
  const conv = () => eng.debug().graph.reverb;
  assert.equal(conv().buffer.numberOfChannels, 2);
  assert.ok(near(conv().buffer.duration, 2.235, 0.01));
  eng.play("whistle", { kind: "start" });
  const sends = ctx().nodes.filter(n => n.kind === "gain" && n.outputs.includes(conv()));
  assert.ok(sends.some(s => near(s.gain.value, VOICE_META.whistle.send)), "envoi du sifflet vers la réverbération");
  eng.applySettings({ quality: "low" });
  assert.ok(near(conv().buffer.duration, 1.235, 0.01));
  eng.play("ui.click");
  assert.ok(!ctx().nodes.some(n => n.kind === "gain" && n.outputs.includes(conv()) && n.gain.value === 0), "pas d'envoi nul créé");
});

test("panoramique stéréo depuis la position (x, z) et la pose de l'auditeur", async () => {
  const { eng, clock, ctx } = await unlocked();
  const lastPan = () => ctx().nodes.filter(n => n.kind === "pan").at(-1)?.pan.value;
  eng.setListener({ x: 0, z: 12, yaw: 0 });
  eng.play("kick", { x: 10, z: 0, power: 0.8 }); assert.ok(lastPan() > 0.3);
  clock.advance(100);
  eng.play("kick", { x: -10, z: 0, power: 0.8 }); assert.ok(lastPan() < -0.3);
  clock.advance(100);
  eng.setListener({ x: 0, z: -12, yaw: Math.PI }); // caméra de l'autre côté
  eng.play("kick", { x: 10, z: 0, power: 0.8 }); assert.ok(lastPan() < -0.3);
  clock.advance(100);
  const n = ctx().count("pan");
  eng.play("whistle"); assert.equal(ctx().count("pan"), n, "son central : pas de panoramique");
});

test("B2 : un coup de sifflet demandé avant le déverrouillage joue au premier geste (sauf s'il est trop ancien)", async () => {
  const { eng, win, clock, ctx } = setup();
  const kickoff = a => { a.frame(playFrame(1, 0.1, "kickoff")); a.frame(playFrame(2, 0.1)); }; // kickoff → play (B2)
  kickoff(createMatchAudio({ engine: eng }));
  assert.equal(FakeAudioContext.instances.length, 0, "aucun contexte avant un geste");
  win.dispatch("pointerdown");
  await flush();
  const whistles = () => ctx().nodes.filter(n => n.kind === "osc" && n.frequency.value > 2800 && n.frequency.value < 3100).length;
  assert.equal(whistles(), 1, "le sifflet du coup d'envoi a joué");
  const s2 = setup();
  kickoff(createMatchAudio({ engine: s2.eng })); s2.clock.advance(3000);
  s2.win.dispatch("keydown", { key: "a", code: "KeyA" }); await flush();
  assert.equal(s2.ctx().nodes.filter(n => n.kind === "osc" && n.frequency.value > 2800 && n.frequency.value < 3100).length, 0);
  void clock;
});

test("B1 : un seul son pour le Manager 3D — la page et la vue 3D livrent le même but au MÊME son de match → un klaxon, une foule ; et même deux chaînes restent bornées par le moteur", async () => {
  const { eng, ctx, clock } = await unlocked();
  const page = matchFeed(eng);                      // MatchView : crée le son du match ; la vue 3D le reçoit (options.audio)
  page.play(0.4);
  const saws = () => ctx().count("osc", n => n.type === "sawtooth");
  const before = saws();
  const goal = { id: 40, type: "GOAL", slot: 2, team: 0 };
  page.audio.event(goal); page.audio.event({ ...goal, t: 12.3, ts: 2 }); // brut (vue 2D) + copie retimée (adaptateur 3D)
  assert.equal(saws() - before, 8, "un klaxon (2 coups × 4 oscillateurs), pas 16");
  assert.equal(eng.debug().owners, 1, "un seul propriétaire de la foule");
  assert.equal(page.audio.debug().dup, 1);
  // deux chaînes (comme en vague 1 : son de la page + son de la vue) : la limitation du moteur absorbe encore le doublon
  const other = matchFeed(eng);
  clock.advance(5000);
  const b2 = saws();
  page.audio.event({ id: 41, type: "GOAL", slot: 7, team: 1 }); other.audio.event({ id: 41, type: "GOAL", slot: 7, team: 1 });
  assert.equal(saws() - b2, 8, "un seul klaxon");
  const sines = () => ctx().count("osc", n => n.type === "sine");
  const sBefore = sines();
  page.audio.event({ id: 42, type: "SHOT", slot: 2, power: 27 }); other.audio.event({ id: 42, type: "SHOT", slot: 2, power: 27 });
  assert.equal(sines() - sBefore, 1, "un seul tir (un seul corps de frappe)");
  other.dispose(); page.dispose();
});

test("B15 : si le graphe échoue après la création du contexte, celui-ci est fermé (pas de fuite) et un geste suivant réessaie", async () => {
  const { eng, win } = setup();
  FakeAudioContext.failOn = "createConvolver";
  assert.equal(eng.unlock(), false);
  assert.equal(FakeAudioContext.instances.length, 1);
  assert.equal(FakeAudioContext.instances[0].closed, true);
  FakeAudioContext.failOn = null;
  win.dispatch("pointerdown");
  await flush();
  assert.equal(FakeAudioContext.instances.length, 2);
  assert.equal(FakeAudioContext.instances[1].state, "running");
});

test("limite de polyphonie : les sons ordinaires sont ignorés au-delà, les sons critiques (sifflet, but) passent", async () => {
  const { eng, clock } = await unlocked();
  let ok = 0;
  for (let i = 0; i < 200; i++) { clock.advance(60); if (eng.play("tackle", { kind: "slide" })) ok++; }
  assert.ok(ok < 200 && ok > 5, `${ok} tacles joués`);
  assert.ok(eng.debug().live > MAX_VOICES);
  clock.advance(500);
  assert.equal(eng.play("whistle", { kind: "foul" }), true);
});

test("toutes les voix procédurales jouent avec des automatisations valides (gestes, familles de power-ups, sifflets, foule, interface)", async () => {
  const { eng, clock, ctx } = await unlocked();
  const cases = [];
  for (const id of SYNTH_IDS) cases.push([id, {}]);
  for (const move of SKILL_MOVES) for (const ok of [true, false]) cases.push(["skill", { move, ok }]);
  for (const kind of TACKLE_KINDS) cases.push(["tackle", { kind }]);
  for (const kind of SAVE_KINDS) cases.push(["save", { kind }]);
  for (const kind of Object.keys(WHISTLES)) cases.push(["whistle", { kind }]);
  for (const effect of [...Object.keys(PU_FAMILY), "inconnu", undefined]) cases.push(["powerUp", { effect }]);
  for (const power of [0, 0.2, 0.39, 0.4, 0.7, 1]) cases.push(["kick", { power }]);
  cases.push(["post", { bar: true }], ["glass", { k: 1 }], ["glass", { k: 0 }], ["net", { k: 0.5 }], ["horn", { dur: 2 }]);
  for (const k of UI_KINDS) cases.push(["ui." + k, { on: false }]);
  for (const [id, o] of cases) {
    clock.advance(1000); ctx().currentTime += 3; // les voix précédentes sont terminées
    const started = ctx().nodes.filter(n => n.startedAt != null).length;
    const played = eng.play(id, o);
    if (id === "glass" && o.k === 0) continue; // trop faible : silencieux
    assert.equal(played, true, `${id} ${JSON.stringify(o)}`);
    assert.ok(ctx().nodes.filter(n => n.startedAt != null).length > started, `${id} démarre au moins une source`);
  }
  // chaque source démarrée a un arrêt programmé (aucun nœud qui tourne indéfiniment, hors lits de foule ;
  // le tampon d'amorçage iOS d'un seul échantillon s'arrête de lui-même)
  const ponctual = ctx().nodes.filter(n => n.startedAt != null && n.buffer?.length !== 1 && !(n.kind === "src" && n.loop && n.stoppedAt == null && n.buffer?.duration === 8));
  assert.ok(ponctual.length > 100);
  assert.ok(ponctual.every(n => n.stoppedAt != null && n.stoppedAt > n.startedAt));
  assert.equal(eng.play("inconnu"), false);
  assert.equal(eng.play("__proto__"), false);
});

test("métadonnées des voix : chaque id a une voix et inversement ; familles des 22 effets de power-ups (aucun générique)", () => {
  const fake = new FakeAudioContext();
  const V = createSynth({ ctx: fake, rng: Math.random, buffer: () => fake.createBuffer(1, 8, 8000), track: () => {} });
  assert.deepEqual(Object.keys(V).sort(), [...SYNTH_IDS].sort());
  const effects = new Set();
  for (const pu of ALL_POWER_UPS) if (pu.arena?.effect) effects.add(pu.arena.effect);
  assert.equal(effects.size, 22, "22 effets Arène");
  for (const e of effects) { assert.notEqual(puFamily(e), "generic", e); assert.ok(PU_FAMILIES.includes(puFamily(e))); }
  assert.equal(puFamily("toString"), "generic");
  assert.equal(puFamily(undefined), "generic");
});

test("foule : la première vue de match la réveille (lits de bruit rose/brun 8 s), la fin la ramène à un murmure (B5), quitter le match l'éteint", async () => {
  const { eng, timers, clock, ctx } = await unlocked();
  const sfx = matchFeed(eng);
  sfx.play(0.3);
  assert.equal(timers.active, 1, "directeur cadencé");
  assert.equal(eng.debug().beds, true);
  const bufs = eng.debug().buffers;
  assert.ok(bufs.includes("pink") && bufs.includes("brown"));
  const loops = ctx().nodes.filter(n => n.kind === "src" && n.loop && n.buffer?.duration === 8);
  assert.equal(loops.length, 3, "deux lectures de bruit rose + une de bruit brun");
  assert.ok(new Set(loops.map(n => n.playbackRate.value)).size >= 2, "vitesses différentes : pas de périodicité commune");
  for (let i = 0; i < 20; i++) { clock.advance(250); sfx.play(0.8); timers.fire(); }
  const bedGain = eng.debug().graph && ctx().nodes.find(n => n.kind === "gain" && n.outputs.includes(eng.debug().graph.bus.crowd) && n.gain.events.some(e => e[0] === "target"));
  assert.ok(bedGain, "niveau des lits piloté");
  eng.crowd.end();
  for (let i = 0; i < 8; i++) { clock.advance(250); sfx.play(0.8); timers.fire(); }
  assert.equal(eng.crowd.state.ended, true, "les mises à jour de l'écran de fin sont ignorées");
  sfx.dispose();
  assert.equal(eng.debug().owners, 0);
  assert.equal(timers.active, 0, "directeur arrêté");
  assert.equal(eng.debug().beds, false);
  assert.ok(loops.every(n => n.stoppedAt != null), "sources des lits arrêtées après le fondu");
  // nouveau match : la foule repart
  const next = matchFeed(eng);
  next.play(0.3);
  assert.equal(eng.crowd.state.ended, false);
  assert.equal(eng.debug().beds, true);
  assert.ok(Math.abs(eng.crowd.state.target - 0.3) < 1e-9, "tension tirée de l'image (distance au but attaqué)");
  next.dispose();
});

test("réactions de la foule par le son du match : tir dangereux → montée ; but → clameur ; faute → huées", async () => {
  const { eng, ctx, clock } = await unlocked();
  const sfx = matchFeed(eng);
  sfx.play(0.5);
  const pinkNoise = () => ctx().nodes.filter(n => n.kind === "src" && n.buffer === ctx().nodes.find(m => m.kind === "src" && m.buffer?.numberOfChannels === 2 && m.buffer?.duration === 8)?.buffer).length;
  const before = pinkNoise();
  sfx.audio.event({ id: 1, type: "SHOT", slot: 0, power: 27, onTarget: true });
  assert.ok(pinkNoise() > before, "montée d'anticipation (bruit rose formanté)");
  clock.advance(5000);
  sfx.audio.event({ id: 2, type: "GOAL", slot: 6, team: 1 });
  assert.equal(eng.crowd.state.pendingShot, false);
  clock.advance(5000);
  const r = eng.crowd.react("foul", { team: 0 });
  assert.equal(r[0].id, "boo"); assert.equal(r[0].side, -1);
});

// Étape 6 (revue) : la page de match tient la foule dès son montage (useMatchCrowd → crowdSession). Avant, une page
// montée sur l'écran de fin (rechargement, reconnexion, spectateur arrivé après la fin) appelait crowd.end() AVANT que
// la vue 3D ne réclame la foule ; la réclamation suivante (sans propriétaire, ou foule « finie ») relançait le match :
// lits au niveau du jeu, chants / claps / tambour toutes les 40-90 s sous l'écran de fin.
test("B5 : page de match montée sur l'écran de fin — la vue qui réclame ensuite la foule ne relance PAS le match ; murmure puis silence ; revanche → la foule repart", async () => {
  const { eng, timers, clock } = await unlocked();
  const sfx = matchFeed(eng);              // createArenaView : son du match (réclame la foule à sa création)
  const page = crowdSession(eng);          // useMatchCrowd au montage de la page
  page.setEnded(true);                     // room.phase === "ended" dès le montage
  assert.equal(eng.crowd.state.ended, true);
  const recent = () => eng.debug().recentCrowd.map(x => x[0]);
  const n0 = recent().length;
  for (let i = 0; i < 40; i++) { clock.advance(250); sfx.play(0.7); timers.fire(); } // 10 s d'écran de fin
  assert.equal(eng.crowd.state.ended, true, "la vue ne relance pas le match");
  assert.equal(eng.debug().beds, true, "murmure pendant la traîne");
  // vue 3D ouverte au rapport (Manager) ou deuxième vue : nouvelle réclamation, toujours fini
  const other = matchFeed(eng);
  other.play(0.8);
  assert.equal(eng.crowd.state.ended, true, "un nouveau propriétaire ne relance pas non plus");
  for (let i = 0; i < 400; i++) { clock.advance(250); sfx.play(0.7); other.play(0.7); timers.fire(); } // 100 s de plus
  const d = eng.debug();
  assert.equal(d.crowd.ended, true);
  assert.equal(d.beds, false, "après la traîne et le fondu : lits arrêtés (silence sous l'écran de fin)");
  assert.equal(d.owners, 3);
  const later = recent().slice(n0);
  for (const id of ["chant", "claps", "drum", "swell", "roar"]) assert.ok(!later.includes(id), `${id} sous l'écran de fin : ${later}`);
  // revanche dans la même page : la foule repart
  page.setEnded(false);
  assert.equal(eng.crowd.state.ended, false);
  for (let i = 0; i < 8; i++) { clock.advance(250); sfx.play(0.7); timers.fire(); }
  assert.equal(eng.debug().beds, true);
  assert.equal(eng.crowd.state.phase, "play");
  // page quittée : plus aucun propriétaire, foule éteinte ; le match suivant repart normalement
  other.dispose(); sfx.dispose(); page.dispose(); page.dispose();
  assert.equal(eng.debug().owners, 0);
  assert.equal(eng.debug().beds, false);
  const next = crowdSession(eng);
  next.setEnded(false);
  assert.equal(eng.crowd.state.ended, false);
  next.dispose();
});

test("B5 : fin de match normale (vue déjà là) — applaudissements, murmure ~12 s, puis fondu et arrêt des lits ; aucune source ne reste active", async () => {
  const { eng, timers, clock, ctx } = await unlocked();
  const page = crowdSession(eng);
  page.setEnded(false);
  const sfx = matchFeed(eng);
  for (let i = 0; i < 20; i++) { clock.advance(250); sfx.play(0.6); timers.fire(); }
  const loops = ctx().nodes.filter(n => n.kind === "src" && n.loop && n.buffer?.duration === 8);
  assert.equal(loops.length, 3);
  page.setEnded(true);
  for (let i = 0; i < 40; i++) { clock.advance(250); sfx.play(0.6); timers.fire(); }
  assert.equal(eng.debug().beds, true, "murmure pendant la traîne (10 s)");
  for (let i = 0; i < 40; i++) { clock.advance(250); sfx.play(0.6); timers.fire(); }
  assert.equal(eng.debug().beds, false, "20 s après : lits arrêtés");
  assert.ok(loops.every(n => n.stoppedAt != null), "sources des lits arrêtées");
  assert.equal(eng.debug().owners, 2, "la page reste ouverte (écran de fin)");
  sfx.dispose(); page.dispose();
});

test("B6 : une fois le contexte démarré, unlock() à chaque touche ne fait plus rien (ni banque, ni musique) ; après une suspension, le geste suivant refait le démarrage", async () => {
  const f = fakeEnv();
  const okFetch = async () => ({ ok: true, status: 200, headers: { get: () => "audio/mpeg" }, arrayBuffer: async () => new Uint8Array(400).fill(7).buffer });
  const eng = createAudioEngine({ ...f.env, assetUrls: { "ui/click.mp3": "/assets/click.mp3" }, fetch: okFetch });
  f.win.dispatch("pointerdown"); await flush(); await flush();
  const bank = eng.samples;
  assert.ok(bank, "banque créée au démarrage");
  let loads = 0;
  const orig = bank.load.bind(bank);
  bank.load = (...a) => { loads++; return orig(...a); };
  for (let i = 0; i < 300; i++) assert.equal(eng.unlock(), true);
  assert.equal(loads, 0, "300 touches : aucun passage par la banque");
  // onglet masqué puis visible : le démarrage est refait une fois
  f.doc.setHidden(true); await flush();
  f.doc.setHidden(false); await flush(); await flush();
  assert.equal(FakeAudioContext.instances.at(-1).state, "running");
  const after = loads;
  assert.ok(after >= 1, "reprise traitée");
  for (let i = 0; i < 300; i++) eng.unlock();
  assert.equal(loads, after);
});
