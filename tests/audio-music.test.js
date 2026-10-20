// W-058 A5 : musique des menus (élément <audio> diffusé sur le bus musique), jingles de résultat, sons d'interface.
// La boucle ne joue que dans les menus, contexte démarré et son audible (4 dB plus bas en mode réduit) ; elle
// s'efface en match, se met en pause (sourdine, onglet masqué, curseur à 0) ; un jingle l'atténue ; fichier illisible
// ou économie de données → nappe de repli ; premier départ différé (un clic qui lance un match ne télécharge rien).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createAudioEngine, UI_KINDS, MUSIC_START_DELAY_MS } from "../src/audio/engine.js";
import { createSfx } from "../src/audio/sfx.js";
import { SAMPLES, STINGERS } from "../src/audio/manifest.js";
import { LOOP_FILE, PAD_PERIOD_MS, PAUSE_AFTER_MS, DUCK_LEVEL, DUCK_MS } from "../src/audio/music.js";
import { dbToGain, REDUCED_DB } from "../src/audio/mix.js";
import { FakeAudioContext, fakeEnv, fakeAudioElement, flush } from "./fake-webaudio.js";

const settle = async (n = 4) => { for (let i = 0; i < n; i++) await flush(); };
const URLS = Object.fromEntries(Object.values(SAMPLES).flatMap(e => e.files).map(f => [f, "/assets/" + f]));
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

function setup({ urls = URLS, fail = null, ...rest } = {}) {
  const f = fakeEnv();
  const els = [];
  const eng = createAudioEngine({
    ...f.env, assetUrls: urls, fetch: () => new Promise(() => {}), idle: () => {}, musicDelayMs: 0,
    createAudio: () => { const el = fakeAudioElement(); el.fail = fail; els.push(el); return el; }, ...rest,
  });
  return { ...f, eng, els, ctx: () => FakeAudioContext.instances.at(-1), loopEl: () => els.find(e => e.loop) };
}
async function unlocked(o) { const s = setup(o); s.win.dispatch("pointerdown"); await settle(); return s; }
const lastTarget = el => el._source.outputs[0].gain.last; // gain du flux (rampe la plus récente)

test("menus : après le 1er geste, la boucle est diffusée (preload none, en boucle) sur le bus musique", async () => {
  const s = setup();
  assert.equal(s.els.length, 0, "rien avant le geste (aucun téléchargement)");
  s.win.dispatch("pointerdown"); await settle();
  const el = s.loopEl();
  assert.ok(el, "élément de boucle créé");
  assert.equal(el.preload, "none");
  assert.equal(el.src, URLS[LOOP_FILE]);
  assert.equal(el.paused, false);
  const g = el._source.outputs[0];
  assert.equal(g.outputs[0], s.eng.debug().graph.bus.music, "routé sur le bus musique (volume séparé)");
  assert.ok(near(lastTarget(el), SAMPLES["music.menu"].gain));
  assert.equal(s.eng.music.state.scene, "menu");
});

test("une vue de match fait taire la boucle (fondu puis pause) ; la quitter la relance", async () => {
  const s = await unlocked();
  const el = s.loopEl();
  const sfx = createSfx(s.eng);
  sfx.crowd(0.3);
  assert.equal(s.eng.music.state.scene, "match");
  assert.equal(lastTarget(el), 0, "fondu sortant");
  assert.equal(el.paused, false, "pas de coupure sèche");
  s.timers.runTimeouts(PAUSE_AFTER_MS);
  assert.equal(el.paused, true, "en pause : plus de flux pendant le match");
  sfx.dispose();
  assert.equal(s.eng.music.state.scene, "menu");
  assert.equal(el.paused, false);
  assert.ok(lastTarget(el) > 0);
  assert.equal(s.els.filter(e => e.loop).length, 1, "un seul élément réutilisé");
});

test("sourdine, onglet masqué, curseur musique à 0 : pause immédiate ; retour : reprise", async () => {
  const s = await unlocked();
  const el = s.loopEl();
  s.eng.setMuted(true);
  assert.equal(el.paused, true);
  s.eng.setMuted(false);
  assert.equal(el.paused, false);
  s.doc.setHidden(true); await settle();
  assert.equal(el.paused, true, "onglet masqué");
  s.doc.setHidden(false); await settle();
  assert.equal(el.paused, false);
  s.eng.setMix({ music: 0 });
  assert.equal(el.paused, true, "curseur à 0 : ne télécharge plus");
  s.eng.applySettings({ audio: { music: 0.6 } });
  assert.equal(el.paused, false);
});

test("curseur musique à 0 dès le départ : aucun élément créé (aucun octet téléchargé)", async () => {
  const s = setup();
  s.eng.applySettings({ audio: { music: 0 } });
  s.win.dispatch("pointerdown"); await settle();
  assert.equal(s.els.length, 0);
});

test("mode audio réduit (suit les effets réduits / prefers-reduced-motion) : la boucle joue 4 dB plus bas, pas coupée ; jingle 4 dB plus bas ; survol d'interface muet", async () => {
  const s = setup();
  s.eng.applySettings({ reducedAudio: true });
  s.win.dispatch("pointerdown"); await settle();
  const el = s.loopEl();
  assert.ok(el, "la musique des menus n'est pas supprimée par le mode réduit");
  assert.equal(el.paused, false);
  assert.ok(near(lastTarget(el), SAMPLES["music.menu"].gain * dbToGain(REDUCED_DB)), "boucle -4 dB");
  s.eng.applySettings({ reducedAudio: false });
  assert.ok(near(lastTarget(el), SAMPLES["music.menu"].gain), "mode réduit retiré : niveau normal");
  s.eng.applySettings({ reducedAudio: true });
  assert.equal(s.eng.music.stinger("win"), true);
  const st = s.els.find(e => !e.loop);
  assert.ok(near(st._source.outputs[0].gain.value, SAMPLES["music.win"].gain * dbToGain(REDUCED_DB)));
  assert.equal(s.eng.uiSound("hover"), false);
  assert.equal(s.eng.uiSound("click"), true);
});

test("jingles : atténuent la boucle puis la rétablissent ; un seul élément réutilisé ; type inconnu refusé", async () => {
  const s = await unlocked();
  const el = s.loopEl(), base = lastTarget(el);
  for (const k of STINGERS) {
    assert.equal(s.eng.music.stinger(k), true, k);
    const st = s.els.find(e => !e.loop);
    assert.equal(st.src, URLS[`music/${k}.mp3`]);
    assert.equal(st.paused, false);
    assert.ok(near(lastTarget(el), base * DUCK_LEVEL), "boucle atténuée");
  }
  assert.equal(s.els.filter(e => !e.loop).length, 1);
  s.timers.runTimeouts(DUCK_MS);
  assert.ok(near(lastTarget(el), base), "rétablie");
  for (const bad of ["victory", "", null, "__proto__"]) assert.equal(s.eng.music.stinger(bad), false);
  s.eng.setMuted(true);
  assert.equal(s.eng.music.stinger("win"), false, "sourdine : rien");
});

test("fichier de musique illisible : nappe procédurale de repli répétée tant que la boucle est voulue", async () => {
  const s = await unlocked({ fail: "network" });
  await settle();
  const st = s.eng.music.state;
  assert.equal(st.failed, true);
  assert.equal(st.pad, true);
  const c = s.ctx(), osc = c.count("osc");
  s.clock.advance(PAD_PERIOD_MS); c.currentTime += PAD_PERIOD_MS / 1000;
  s.timers.fire();
  assert.ok(c.count("osc") > osc, "nouvelle phrase de nappe (bus musique)");
  s.eng.crowd.claim("m");
  assert.equal(s.eng.music.state.pad, false, "en match : plus de nappe");
});

test("lecture interrompue par une pause (AbortError, changement de scène rapide) : pas d'échec, reprise ensuite", async () => {
  const s = await unlocked({ fail: "abort" });
  await settle();
  assert.equal(s.eng.music.state.failed, false);
  assert.equal(s.eng.music.state.pad, false, "aucune nappe de repli");
  const el = s.loopEl();
  el.fail = null;
  s.eng.crowd.claim("m"); s.eng.crowd.release("m");
  assert.equal(el.paused, false, "retour au menu : la boucle repart");
});

test("jingle sans fichier : version synthétisée sur le bus musique", async () => {
  const s = await unlocked({ urls: { ...URLS, "music/lose.mp3": undefined } });
  const c = s.ctx(), n = c.count("osc");
  assert.equal(s.eng.music.stinger("lose"), true);
  assert.ok(c.count("osc") > n);
});

test("lecture refusée faute de geste (NotAllowedError) : pas de repli, nouvel essai au déverrouillage suivant", async () => {
  const s = await unlocked({ fail: "notallowed" });
  await settle();
  assert.equal(s.eng.music.state.failed, false);
  assert.equal(s.eng.music.state.playing, false);
  assert.equal(s.eng.music.state.blocked, true, "état exposé (diagnostic, vérification navigateur)");
  const el = s.loopEl();
  assert.ok(s.win.count("pointerdown") > 0, "écouteurs de geste réarmés");
  el.fail = null;
  s.win.dispatch("pointerdown"); await settle();
  assert.equal(el.paused, false, "le geste suivant relance la boucle");
  assert.equal(s.eng.music.state.blocked, false);
  assert.equal(s.win.count("pointerdown"), 0, "puis les écouteurs sont retirés");
});

test("sons d'interface : les 6 types jouent (bus ui) ; uiSound inconnu refusé ; sans URL de musique, pas de boucle", async () => {
  const s = await unlocked({ urls: null });
  for (const k of UI_KINDS) { s.clock.advance(500); assert.equal(s.eng.uiSound(k), true, k); }
  assert.equal(s.eng.uiSound("boom"), false);
  assert.equal(s.els.length, 0);
  assert.equal(s.eng.music.stinger("draw"), true, "jingle synthétisé");
});

test("dispose : éléments mis en pause, plus rien ne joue", async () => {
  const s = await unlocked();
  s.eng.music.stinger("levelup");
  s.eng.dispose();
  for (const el of s.els) assert.equal(el.paused, true);
  assert.equal(s.eng.music.stinger("win"), false);
});

test("premier départ différé : un clic qui lance aussitôt un match ne télécharge pas la boucle ; sinon elle démarre après le délai", async () => {
  const s = setup({ musicDelayMs: MUSIC_START_DELAY_MS });
  s.win.dispatch("pointerdown"); await settle();
  assert.equal(s.els.length, 0, "rien pendant le délai");
  assert.equal(s.eng.music.state.waiting, true);
  s.eng.crowd.claim("match"); // le clic a ouvert un match
  s.timers.runTimeouts(MUSIC_START_DELAY_MS);
  assert.equal(s.els.length, 0, "en match à l'échéance : aucun élément, aucun octet");
  s.eng.crowd.release("match");
  assert.equal(s.loopEl()?.paused, false, "retour au menu : la boucle démarre (délai déjà écoulé)");
  const t = setup({ musicDelayMs: MUSIC_START_DELAY_MS });
  t.win.dispatch("pointerdown"); await settle();
  t.timers.runTimeouts(MUSIC_START_DELAY_MS);
  assert.equal(t.loopEl()?.paused, false, "resté dans les menus : la boucle démarre");
});

test("banque branchée APRÈS le déverrouillage (geste avant la fin de l'import des URLs) : la boucle démarre quand même", async () => {
  const s = setup({ urls: null, musicDelayMs: MUSIC_START_DELAY_MS });
  s.win.dispatch("pointerdown"); await settle();
  assert.equal(s.eng.state, "running");
  s.timers.runTimeouts(MUSIC_START_DELAY_MS);
  assert.equal(s.els.length, 0, "sans URL : pas encore de boucle");
  s.eng.useSamples(URLS); // import dynamique de assetUrls.js terminé après le geste
  assert.equal(s.eng.music.state.waiting, true, "premier départ différé, comme d'habitude");
  s.timers.runTimeouts(MUSIC_START_DELAY_MS);
  assert.equal(s.loopEl()?.paused, false, "aucun autre geste ni réglage nécessaire");
});

test("économie de données (saveData) : la boucle de 2,2 Mo n'est jamais téléchargée, la nappe procédurale la remplace ; jingles conservés", async () => {
  const s = await unlocked({ saveData: true });
  assert.equal(s.loopEl(), undefined, "aucun élément <audio> de boucle");
  assert.equal(s.eng.music.state.pad, true, "nappe de repli");
  assert.equal(s.eng.music.stinger("win"), true);
});
