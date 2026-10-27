// W-058 A1/A2/A3 (revue de l'étape 5) : ressources du moteur audio.
// - polyphonie : budgets séparés effets / foule — un chant de tribune (60 sources) ne fait plus taire les frappes ;
// - mémoire : tampons générés à leur fréquence utile, sons de foule décodés à 24 kHz (contexte hors ligne dédié,
//   repli sur le contexte), repli procédural libéré quand l'échantillon est prêt, tout ce qui ne sert qu'aux matchs
//   libéré après une minute dans les menus (annulé par un nouveau match) ;
// - pré-calcul au repos des tampons restants dès qu'un match commence (pas d'à-coup pendant le jeu) ;
// - écrêteur doux après le limiteur (aucune crête au-delà de -0,2 dBFS, identité sous -1 dBFS) ;
// - son du match (createMatchAudio) : la foule reçoit la phase « en jeu » → chants / claps / tambour spontanés (L5) ;
// - vue figée (plus aucune image) : la foule se tait au lieu de garder un souffle permanent (B5) ;
// - son du match en attente du moteur (page Manager du premier écran) : rejoué une fois la pile chargée.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createAudioEngine, MAX_VOICES, MAX_CROWD_VOICES, MENU_EVICT_MS, SOFT_CLIP, softClip, softClipCurve, TICK_MS } from "../src/audio/engine.js";
import { createMatchAudio } from "../src/audio/matchAudio.js";
import { matchFeed, playFrame } from "./match-feed.js";
import { GENERATED, GENERATED_NAMES, renderGenerated } from "../src/audio/noise.js";
import { SAMPLES, SAMPLE_IDS, CROWD_DECODE_RATE, tierIds } from "../src/audio/manifest.js";
import { TIMING } from "../src/audio/crowdLogic.js";
import { FakeAudioContext, FakeOfflineAudioContext, fakeEnv, fakeAudioElement, flush } from "./fake-webaudio.js";

const settle = async (n = 6) => { for (let i = 0; i < n; i++) await flush(); };
const ALL_FILES = SAMPLE_IDS.flatMap(id => SAMPLES[id].files);
const URLS = Object.fromEntries(ALL_FILES.map(f => [f, "/assets/" + f.replace(/\//g, "-")]));
// faux serveur : chaque fichier = 400 octets (1 octet = 1 trame décodée)
const okFetch = async () => ({ ok: true, status: 200, headers: { get: () => "audio/mpeg" }, arrayBuffer: async () => new Uint8Array(400).fill(7).buffer });

function setup({ samples = false, offline = false, idleWork = null, ...opts } = {}) {
  const f = fakeEnv(opts);
  const idles = [], works = [];
  const env = { ...f.env, idle: fn => idles.push(fn), idleWork: idleWork || (fn => works.push(fn)), createAudio: () => fakeAudioElement(), musicDelayMs: 0, ...opts };
  if (samples) Object.assign(env, { assetUrls: URLS, fetch: okFetch });
  if (offline) env.OfflineAudioContext = FakeOfflineAudioContext;
  const eng = createAudioEngine(env);
  return { ...f, eng, idles, works, ctx: () => FakeAudioContext.instances.at(-1) };
}
async function unlocked(o) { const s = setup(o); s.win.dispatch("pointerdown"); await settle(); assert.equal(s.ctx().state, "running"); return s; }

test("polyphonie : un chant de tribune (60 sources) ne bloque plus frappe, passe ni tacle ; chaque budget reste borné", async () => {
  const { eng, clock, ctx } = await unlocked();
  assert.equal(eng.play("crowd.chant"), true);
  const d = eng.debug();
  assert.ok(d.liveCrowd >= 60, `chant : ${d.liveCrowd} sources`);
  assert.equal(d.liveFx, 0, "rien sur le budget des effets");
  clock.advance(100);
  assert.equal(eng.play("kick", { power: 0.9 }), true, "frappe jouée pendant le chant");
  assert.equal(eng.play("pass"), true);
  assert.equal(eng.play("tackle", { kind: "slide" }), true);
  assert.equal(eng.play("crowd.ole"), true, "« olé » par-dessus le chant (96 sources au plus)");
  // la foule a son propre plafond : au-delà, ses sons non critiques sont ignorés, les effets passent toujours
  let refused = 0;
  for (let i = 0; i < 6; i++) if (!eng.play("crowd.chant")) refused++;
  assert.ok(refused > 0, "plafond de la foule atteint");
  assert.ok(eng.debug().liveCrowd <= MAX_CROWD_VOICES * 2);
  clock.advance(100);
  assert.equal(eng.play("pass"), true, "les effets restent jouables quand la foule est saturée");
  // et réciproquement : les effets saturés ne coupent pas la clameur (critique) ni les sons de foule
  for (let i = 0; i < 200; i++) { clock.advance(70); eng.play("tackle", { kind: "slide" }); }
  assert.ok(eng.debug().liveFx > MAX_VOICES);
  ctx().currentTime += 30; // tout est terminé
  assert.equal(eng.play("crowd.claps"), true, "foule jouable quand les effets sont saturés");
});

test("mémoire : tampons générés à leur fréquence utile (≤ 24 kHz), réponse impulsionnelle à celle du contexte", async () => {
  const { eng, ctx } = await unlocked();
  for (const id of ["crowd.applause", "crowd.claps", "crowd.whistles", "crowd.drum", "kick", "crowd.roar", "skill"]) eng.play(id, { move: "nutmeg" });
  const cached = ctx().nodes.filter(n => n.kind === "src" && n.buffer).map(n => n.buffer);
  for (const name of ["pink", "brown", "white", "applause", "claps", "whistles", "drum"]) {
    assert.ok(eng.debug().buffers.includes(name), name);
    const b = cached.find(x => x.sampleRate === GENERATED[name].rate && (name !== "white" || x.numberOfChannels === 1));
    assert.ok(b, `${name} à ${GENERATED[name].rate} Hz`);
  }
  for (const n of GENERATED_NAMES) assert.ok(GENERATED[n].rate <= 24000 && GENERATED[n].rate >= 8000, n);
  const ir = eng.debug().graph.reverb.buffer;
  assert.equal(ir.sampleRate, ctx().sampleRate, "ConvolverNode : fréquence du contexte exigée");
  const m = eng.debug().memory;
  assert.ok(m.generated > 0 && m.total === m.generated + m.decoded);
});

test("mémoire : sons de foule décodés à 24 kHz par un contexte hors ligne, autres sons au contexte ; décodeur défaillant → repli", async () => {
  const s = await unlocked({ samples: true, offline: true });
  s.eng.crowd.claim("m");
  await settle(60);
  s.idles.forEach(f => f()); await settle(60);
  const bank = s.eng.samples;
  for (const id of ["crowd.excited", "crowd.ooh", "crowd.applause"]) {
    assert.equal(bank.state(id), "ready", id);
    assert.equal(bank.get(id).sampleRate, CROWD_DECODE_RATE, id);
  }
  assert.equal(SAMPLES["ball.kick"].rate, undefined);
  assert.equal(bank.get("ball.kick").sampleRate, s.ctx().sampleRate, "ballon : fréquence du contexte");
  assert.equal(FakeOfflineAudioContext.instances.length, 1, "un seul décodeur dédié (24 kHz)");
  assert.ok(s.eng.debug().memory.decoded > 0);
  // décodeur dédié défaillant (navigateur ancien) : les sons de foule sont décodés par le contexte
  const t = await unlocked({ samples: true, offline: true });
  FakeOfflineAudioContext.fail = true;
  t.eng.crowd.claim("m");
  await settle(60);
  assert.equal(t.eng.samples.state("crowd.excited"), "ready");
  assert.equal(t.eng.samples.get("crowd.excited").sampleRate, t.ctx().sampleRate);
});

test("mémoire : repli procédural libéré quand l'échantillon arrive ; menus depuis 1 min → tout ce qui sert aux matchs est libéré ; un nouveau match annule", async () => {
  const s = await unlocked({ samples: true });
  const sfx = matchFeed(s.eng);
  sfx.play(0.4);
  s.eng.play("crowd.applause"); // avant le palier 2 : repli procédural
  assert.ok(s.eng.debug().buffers.includes("applause"));
  await settle(60);
  s.idles.forEach(f => f()); await settle(60);
  assert.equal(s.eng.samples.state("crowd.applause"), "ready");
  assert.ok(!s.eng.debug().buffers.includes("applause"), "repli libéré");
  sfx.dispose();
  assert.equal(s.eng.debug().evictPending, true);
  // retour dans un match avant l'échéance : rien n'est libéré
  s.eng.crowd.claim("m2");
  assert.equal(s.eng.debug().evictPending, false);
  s.timers.runTimeouts(MENU_EVICT_MS);
  assert.equal(s.eng.samples.state("crowd.excited"), "ready");
  s.eng.crowd.release("m2");
  const before = s.eng.debug().memory;
  assert.ok(before.generated > 0 && before.decoded > 0);
  s.timers.runTimeouts(MENU_EVICT_MS);
  const after = s.eng.debug();
  assert.deepEqual([...after.buffers].sort(), ["brown", "pink"], "tampons générés libérés, sauf les bruits des lits (gardés : aucun match suivant ne les recalcule)");
  assert.equal(after.memory.decoded, s.eng.samples.bytes());
  for (const id of [...tierIds(1), ...tierIds(2)]) assert.equal(s.eng.samples.state(id), "idle", id);
  for (const id of tierIds("ui")) assert.equal(s.eng.samples.state(id), "ready", "interface conservée : " + id);
  assert.ok(after.memory.total < before.total);
  // nouveau match : rechargé
  s.eng.crowd.claim("m3"); await settle(60);
  assert.equal(s.eng.samples.state("crowd.excited"), "ready");
});

test("pré-calcul au repos dès qu'un match commence, un tampon par rappel ; palier 2 sauté (économie, qualité basse) → replis aussi", async () => {
  const s = await unlocked();
  s.eng.crowd.claim("m");
  assert.ok(s.works.length >= 1, "travail planifié au repos");
  assert.ok(!s.eng.debug().buffers.includes("drum"));
  let guard = 0;
  while (s.works.length && guard++ < 20) s.works.shift()();
  for (const n of ["white", "drum"]) assert.ok(s.eng.debug().buffers.includes(n), n);
  assert.ok(!s.eng.debug().buffers.includes("applause"), "palier 2 attendu : son repli n'est pas pré-calculé");
  const t = await unlocked({ saveData: true });
  t.eng.crowd.claim("m");
  guard = 0;
  while (t.works.length && guard++ < 20) t.works.shift()();
  for (const n of ["white", "drum", "applause", "claps", "whistles"]) assert.ok(t.eng.debug().buffers.includes(n), n);
});

test("écrêteur doux après le limiteur : identité sous -1 dBFS, monotone, jamais au-delà de -0,2 dBFS, même à +6 dBFS", async () => {
  for (const u of [0, 0.1, -0.5, 0.88, -0.89]) assert.equal(softClip(u), u);
  for (const u of [0.95, 1, 1.5, 2, 10, -3]) assert.ok(Math.abs(softClip(u)) <= SOFT_CLIP.ceil, String(u));
  const c = softClipCurve();
  assert.equal(c.length % 2, 1, "longueur impaire : 0 ↦ 0");
  assert.equal(c[(c.length - 1) / 2], 0);
  for (let i = 1; i < c.length; i++) assert.ok(c[i] >= c[i - 1], "monotone");
  assert.ok(Math.max(...c.map(Math.abs)) <= SOFT_CLIP.ceil + 1e-6, "float32");
  // dans le graphe : limiteur → ×1/2 → courbe → sortie
  const { eng, ctx } = await unlocked();
  const g = eng.debug().graph;
  assert.ok(g.clip, "écrêteur présent");
  assert.equal(g.clip.outputs[0], ctx().destination);
  const pre = g.limiter.outputs[0];
  assert.equal(pre.gain.value, 1 / SOFT_CLIP.range);
  assert.equal(pre.outputs[0], g.clip);
  assert.equal(g.clip.curve.length, c.length);
  // sortie bornée par la courbe : pas de suréchantillonnage (son filtre de rééchantillonnage dépasse le plafond —
  // crête 0,9875 à 1,007 mesurée dans Chrome au volume général maximal avec "2x")
  assert.equal(g.clip.oversample, "none");
});

test("son du match : la foule passe « en jeu » → chants, claps ou tambour spontanés (L5) ; jamais en audio réduit", async () => {
  for (const reduced of [false, true]) {
    const { eng, timers, clock } = await unlocked();
    eng.setReduced(reduced);
    const sfx = matchFeed(eng);
    sfx.play(0.5);
    assert.equal(eng.crowd.state.phase, "play");
    const t0 = eng.crowd.state.nextChant;
    for (let i = 0; i < (TIMING.chantMax + 5) * 4; i++) { clock.advance(TICK_MS); sfx.play(0.5); timers.fire(); }
    // aucun tir ni réaction dans ce scénario : toute source de foule ponctuelle vient de la couche L5
    const l5 = eng.debug().liveCrowd;
    if (reduced) { assert.equal(l5, 0, "audio réduit : pas de chants aléatoires"); assert.equal(eng.crowd.state.nextChant, t0); }
    else { assert.ok(l5 > 0, "au moins un chant / claps / tambour en 95 s de jeu"); assert.ok(eng.crowd.state.nextChant > t0, "prochain chant reprogrammé"); }
    sfx.dispose();
  }
});

test("vue figée (pause prolongée, vue qui ne reçoit plus d'instantanés) : après 12 s sans mise à jour, la foule se tait et ses sources s'arrêtent ; reprise à la mise à jour suivante", async () => {
  const { eng, timers, clock } = await unlocked();
  const sfx = matchFeed(eng);
  for (let i = 0; i < 8; i++) { clock.advance(TICK_MS); sfx.play(0.5); timers.fire(); }
  assert.equal(eng.debug().beds, true);
  for (let i = 0; i < (TIMING.idleAfter + 1) * 4; i++) { clock.advance(TICK_MS); timers.fire(); }
  assert.equal(eng.debug().beds, false, "plus de souffle permanent");
  assert.equal(eng.debug().owners, 1, "la vue tient toujours la foule");
  sfx.play(0.5); clock.advance(TICK_MS); timers.fire();
  assert.equal(eng.debug().beds, true, "le match reprend : la foule aussi");
  sfx.dispose();
});

test("rendu des tampons générés : bornés, finis, durées attendues", () => {
  let s = 1;
  const rng = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (const n of GENERATED_NAMES) {
    const r = renderGenerated(n, { rng });
    assert.equal(r.rate, GENERATED[n].rate);
    for (const ch of r.chans) { assert.ok(ch.length > r.rate * 1.5, n); for (let i = 0; i < ch.length; i += 97) assert.ok(Number.isFinite(ch[i]) && Math.abs(ch[i]) <= 1, n); }
  }
});

test("son du match en attente du moteur (page Manager du premier écran, pile audio chargée à la demande) sur le vrai moteur : faute sifflée et dernière image rejouées, foule réclamée une fois, rien après dispose", async () => {
  const s = await unlocked();
  let release;
  const gate = new Promise(r => { release = r; });
  const a = createMatchAudio({ load: () => gate.then(() => ({ engine: s.eng })) });
  a.frame(playFrame(1, 0.3)); a.frame(playFrame(2, 0.6));
  a.event({ id: 7, type: "FOUL", slot: 6, victim: 1 });
  assert.equal(s.eng.debug().owners, 0, "rien avant le chargement");
  release(); await settle();
  assert.equal(s.eng.debug().owners, 1, "foule réclamée une fois chargé");
  assert.ok(s.eng.crowd.state.target > 0.5, "dernière image rejouée (tension 0,6)");
  assert.ok(s.ctx().nodes.some(n => n.kind === "osc" && n.frequency.events.some(e => e[1] > 2500)), "coup de sifflet de la faute rejoué (≈ 2,9 kHz)");
  assert.deepEqual(a.debug().whistles, ["foul"]);
  a.dispose();
  assert.equal(s.eng.debug().owners, 0);
  // vue fermée avant la fin du chargement : rien n'est rejoué ; échec du chargement : silencieux
  const t = await unlocked();
  let rel2; const g2 = new Promise(r => { rel2 = r; });
  const early = createMatchAudio({ load: () => g2.then(() => ({ engine: t.eng })) });
  for (let i = 0; i < 50; i++) early.event({ id: i, type: "SHOT", slot: 0, power: 20 });
  early.frame(playFrame(1, 0.5)); early.dispose(); rel2(); await settle();
  assert.equal(t.eng.debug().owners, 0);
  const failed = createMatchAudio({ load: () => Promise.reject(new Error("hors ligne")) });
  failed.frame(playFrame(1, 0.5)); await settle();
  assert.doesNotThrow(() => { for (const n of ["event", "frame", "setMenu", "setReplay", "replayEvent", "unlock", "end", "reset", "debug", "dispose"]) failed[n]({ id: 1, type: "GOAL", team: 0 }); });
});

// Étape 6 (revue) : les bruits des lits (rose ≈ 40 ms, brun ≈ 20 ms de calcul ici, 3 à 5 fois plus sur un téléphone)
// étaient calculés de façon synchrone à la première image du match, et de nouveau après chaque éviction.
test("bruits des lits : calculés au repos dès que la page réclame la foule, même AVANT le déverrouillage ; au déverrouillage, simple copie ; gardés après l'éviction", async () => {
  let n = 0, x = 7;
  const rng = () => { n++; x = (x * 1664525 + 1013904223) >>> 0; return x / 4294967296; };
  const s = setup({ rng });
  s.eng.crowd.claim("page"); // useMatchCrowd au montage, page ouverte par un lien direct : pas encore de geste
  assert.equal(FakeAudioContext.instances.length, 0, "aucun contexte créé avant un geste");
  assert.ok(s.works.length >= 1, "calcul planifié au repos");
  let guard = 0;
  while (s.works.length && guard++ < 10) s.works.shift()();
  const m = s.eng.debug().memory.generated;
  assert.ok(m >= 1_500_000, `données PCM prêtes avant le geste : ${m} o`);
  assert.deepEqual(s.eng.debug().buffers, [], "pas de tampon sans contexte");
  const n0 = n;
  s.win.dispatch("pointerdown"); await settle();
  assert.equal(s.eng.debug().beds, true, "lits démarrés au déverrouillage");
  assert.ok(["pink", "brown"].every(k => s.eng.debug().buffers.includes(k)));
  assert.ok(n - n0 < 100_000, `au déverrouillage : copie, pas de recalcul (${n - n0} tirages, réponse impulsionnelle de la réverbération comprise ; les bruits rose et brun en demandent 384 000)`);
  // match quitté puis menus depuis 1 min : bruits des lits gardés, nouveau match sans recalcul
  s.eng.crowd.release("page");
  s.timers.runTimeouts(MENU_EVICT_MS);
  assert.deepEqual([...s.eng.debug().buffers].sort(), ["brown", "pink"]);
  const n1 = n;
  s.eng.crowd.claim("page2");
  assert.equal(s.eng.debug().beds, true);
  assert.ok(n - n1 < 20_000, `match suivant : aucun recalcul (${n - n1} tirages)`);
});
