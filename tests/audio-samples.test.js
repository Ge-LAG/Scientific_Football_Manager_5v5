// W-058 A3 : chargeur paresseux de la banque CC0 et branchement dans le moteur (faux WebAudio, faux fetch).
// Paliers (interface au 1er geste, palier 1 avec une vue de match, palier 2 au repos sauf économie), au plus 3
// téléchargements simultanés et dédupliqués, repli HTML / 404 / décodage → synthèse, échantillon joué dès qu'il
// est décodé, sifflet réel découpé selon le motif, lit de foule échantillonné en fondu enchaîné.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSampleBank, acceptableType, dataUrlToBuffer, leadingSilence, loopPoints, MAX_PARALLEL } from "../src/audio/samples.js";
import { SAMPLES, SAMPLE_IDS, tierIds } from "../src/audio/manifest.js";
import { createAudioEngine, MENU_EVICT_MS } from "../src/audio/engine.js";
import { createSfx } from "../src/audio/sfx.js";
import { WHISTLES } from "../src/audio/synth.js";
import { SAMPLE_XFADE_S } from "../src/audio/crowd.js";
import { FakeAudioContext, fakeEnv, fakeAudioElement, flush } from "./fake-webaudio.js";

const settle = async (n = 6) => { for (let i = 0; i < n; i++) await flush(); };
const ALL_FILES = SAMPLE_IDS.flatMap(id => SAMPLES[id].files);
const URLS = Object.fromEntries(ALL_FILES.map(f => [f, "/assets/" + f.replace(/\//g, "-").replace(".mp3", "-h4sh.mp3")]));
const fileOf = url => ALL_FILES.find(f => URLS[f] === url);

// faux serveur : corps = octets (1 octet = 1 trame décodée) ; options par fichier
function fakeFetch({ html = [], missing = [], corrupt = [], hold = false, len = 400 } = {}) {
  const calls = [];
  let inFlight = 0, peak = 0;
  const waiting = [];
  const respond = (url, resolve) => {
    inFlight--;
    const f = fileOf(url);
    if (missing.includes(f)) return resolve({ ok: false, status: 404, headers: { get: () => "text/plain" }, arrayBuffer: async () => new ArrayBuffer(0) });
    if (html.includes(f)) return resolve({ ok: true, status: 200, headers: { get: () => "text/html; charset=utf-8" }, arrayBuffer: async () => new TextEncoder().encode("<!doctype html>").buffer });
    const u8 = new Uint8Array(len).fill(7); if (corrupt.includes(f)) u8[0] = 0xee;
    resolve({ ok: true, status: 200, headers: { get: () => "audio/mpeg" }, arrayBuffer: async () => u8.buffer });
  };
  const fetch = url => new Promise(resolve => { calls.push(url); inFlight++; peak = Math.max(peak, inFlight); if (hold) waiting.push(() => respond(url, resolve)); else setImmediate(() => respond(url, resolve)); });
  return { fetch, calls, get peak() { return peak; }, release() { const w = waiting.splice(0); w.forEach(f => f()); return w.length; } };
}
const fakeDecode = ab => { const u8 = new Uint8Array(ab); if (!u8.length || u8[0] === 0xee) return Promise.reject(new Error("EncodingError")); return Promise.resolve({ length: u8.length, duration: u8.length / 8000, sampleRate: 8000, numberOfChannels: 1, getChannelData: () => new Float32Array(u8.length) }); };

test("type de contenu : le repli HTML d'une application monopage n'est jamais décodé ; data: décodé sans fetch (CSP)", () => {
  for (const t of ["audio/mpeg", "audio/ogg", "application/octet-stream", null, ""]) assert.equal(acceptableType(t), true, String(t));
  for (const t of ["text/html; charset=utf-8", "TEXT/HTML", "text/plain", "application/json"]) assert.equal(acceptableType(t), false, t);
  const ab = dataUrlToBuffer("data:audio/mpeg;base64," + Buffer.from([1, 2, 255]).toString("base64"));
  assert.deepEqual([...new Uint8Array(ab)], [1, 2, 255]);
  assert.equal(dataUrlToBuffer("https://x/y.mp3"), null);
});

test("palier 1 : uniquement ses fichiers, au plus 3 en parallèle, dédupliqués ; prêt après décodage", async () => {
  const net = fakeFetch({ hold: true });
  const ready = [];
  const bank = createSampleBank({ urls: URLS, fetch: net.fetch, decode: fakeDecode, onReady: id => ready.push(id) });
  const n = bank.load(1);
  assert.equal(n, tierIds(1).length);
  assert.equal(bank.load(1), 0, "deuxième demande : rien de plus");
  assert.equal(bank.loadIds(["crowd.excited"]), 0, "identifiant déjà en cours : dédupliqué");
  const files1 = tierIds(1).flatMap(id => SAMPLES[id].files);
  for (let guard = 0; guard < 100 && net.calls.length < files1.length; guard++) { net.release(); await settle(); }
  net.release(); await settle();
  assert.ok(net.peak <= MAX_PARALLEL, `pic ${net.peak}`);
  assert.equal(net.peak, MAX_PARALLEL);
  assert.deepEqual([...net.calls].sort(), files1.map(f => URLS[f]).sort(), "chaque fichier une seule fois");
  for (const id of tierIds(1)) assert.equal(bank.state(id), "ready", id);
  assert.deepEqual([...ready].sort(), [...tierIds(1)].sort());
  assert.equal(bank.state("crowd.applause"), "idle", "palier 2 non demandé");
  const b = bank.get("ball.kick"), b2 = bank.get("ball.kick");
  assert.ok(b && b2 && b !== b2, "variantes alternées (pas deux fois la même de suite)");
  assert.equal(bank.stats().fetched, files1.length);
});

test("erreurs : HTML 200, 404, décodage impossible → échec (synthèse) ; une variante perdue n'empêche pas les autres", async () => {
  const net = fakeFetch({ html: ["ball/net_1.mp3", "ball/net_2.mp3"], missing: ["ball/post_1.mp3", "ball/post_2.mp3"], corrupt: ["ref/whistle_1.mp3", "ref/whistle_2.mp3", "ref/whistle_3.mp3"].concat("ball/kick_1.mp3") });
  const bank = createSampleBank({ urls: { ...URLS, "crowd/excited_1.mp3": undefined }, fetch: net.fetch, decode: fakeDecode });
  bank.load(1);
  await settle(40);
  assert.equal(bank.state("ball.net"), "failed", "corps HTML refusé");
  assert.equal(bank.state("ball.post"), "failed", "404");
  assert.equal(bank.state("ref.whistle"), "failed", "illisible");
  assert.equal(bank.state("crowd.excited"), "failed", "URL inconnue");
  assert.equal(bank.state("ball.kick"), "ready");
  assert.equal(bank.all("ball.kick").length, SAMPLES["ball.kick"].files.length - 1);
  assert.equal(bank.get("ball.net"), null);
});

test("hors ligne (fetch rejeté) ou fetch absent : tout échoue proprement, sans exception", async () => {
  const bank = createSampleBank({ urls: URLS, fetch: () => Promise.reject(new TypeError("Failed to fetch")), decode: fakeDecode });
  bank.load("ui");
  await settle(10);
  for (const id of tierIds("ui")) assert.equal(bank.state(id), "failed");
  const none = createSampleBank({ urls: URLS, fetch: null, decode: fakeDecode });
  assert.doesNotThrow(() => none.load(2));
  await settle(10);
  assert.ok(tierIds(2).every(id => none.state(id) === "failed"));
});

test("points de boucle : délai d'encodeur MP3 (silence de tête) sauté, durée nominale respectée", () => {
  const sr = 8000, d = new Float32Array(sr * 3);
  for (let i = 200; i < d.length; i++) d[i] = 0.2;
  const buf = { duration: d.length / sr, sampleRate: sr, getChannelData: () => d };
  assert.equal(leadingSilence(buf), 200 / sr);
  const p = loopPoints(buf, 2.5);
  assert.equal(p.start, 200 / sr);
  assert.ok(Math.abs(p.end - (200 / sr + 2.5)) < 1e-9);
  assert.deepEqual(loopPoints(buf, 99).end, buf.duration, "borné au tampon");
});

// ── moteur ──
function engineWith(opts = {}) {
  const f = fakeEnv(opts);
  const net = fakeFetch(opts.net);
  const idles = [];
  const eng = createAudioEngine({ ...f.env, assetUrls: URLS, fetch: net.fetch, idle: fn => idles.push(fn), saveData: opts.saveData, createAudio: () => fakeAudioElement() });
  return { ...f, eng, net, idles, ctx: () => FakeAudioContext.instances.at(-1) };
}
const startedBuffers = (c, pred = () => true) => c.nodes.filter(n => n.kind === "src" && n.startedAt != null && n.buffer && n.buffer.numberOfChannels === 1 && n.buffer.length === 400 && pred(n));

test("moteur : rien avant le geste ; interface au 1er geste (menus) ; palier 1 avec une vue de match ; palier 2 au repos", async () => {
  const s = engineWith();
  assert.equal(s.net.calls.length, 0, "aucun téléchargement avant le déverrouillage");
  s.win.dispatch("pointerdown");
  await settle(20);
  const uiFiles = tierIds("ui").flatMap(id => SAMPLES[id].files).map(f => URLS[f]).sort();
  assert.deepEqual([...s.net.calls].sort(), uiFiles, "menus : seulement les sons d'interface");
  const sfx = createSfx(s.eng);
  sfx.crowd(0.3); // une vue de match réclame la foule
  await settle(60);
  for (const id of tierIds(1)) assert.equal(s.eng.samples.state(id), "ready", id);
  assert.equal(s.eng.samples.state("crowd.applause"), "idle");
  assert.equal(s.idles.length, 1, "palier 2 planifié au repos");
  s.idles[0]();
  await settle(40);
  for (const id of tierIds(2)) assert.equal(s.eng.samples.state(id), "ready", id);
  sfx.crowd(0.4); await settle();
  assert.equal(s.idles.length, 1, "palier 2 demandé une seule fois");
  sfx.dispose();
});

test("économie de données ou qualité basse : palier 2 sauté ; qualité basse : un seul lit échantillonné", async () => {
  for (const [opts, settings] of [[{ saveData: true }, {}], [{}, { quality: "low" }]]) {
    const s = engineWith(opts);
    s.eng.applySettings(settings);
    s.win.dispatch("pointerdown"); await settle();
    s.eng.crowd.claim("m");
    await settle(60);
    assert.equal(s.idles.length, 0, JSON.stringify(opts) + JSON.stringify(settings));
    assert.equal(s.eng.samples.state("crowd.excited"), settings.quality === "low" ? "idle" : "ready");
    s.eng.crowd.release("m");
  }
});

test("lecture : échantillon décodé joué (variante, gain selon la puissance) ; avant décodage ou en échec : synthèse", async () => {
  const s = engineWith({ net: { hold: true } });
  s.win.dispatch("pointerdown"); await settle();
  s.eng.crowd.claim("m");
  const c = s.ctx();
  const osc0 = c.count("osc");
  assert.equal(s.eng.play("kick", { power: 0.9 }), true);
  assert.ok(c.count("osc") > osc0, "pas encore décodé : synthèse");
  for (let i = 0; i < 40; i++) { s.net.release(); await settle(); }
  assert.equal(s.eng.samples.state("ball.kick"), "ready");
  s.clock.advance(1000); c.currentTime += 1;
  const osc1 = c.count("osc"), src1 = startedBuffers(c).length;
  assert.equal(s.eng.play("kick", { power: 0.9, x: 5, z: 0 }), true);
  assert.equal(c.count("osc"), osc1, "échantillon : aucun oscillateur");
  const played = startedBuffers(c);
  assert.equal(played.length, src1 + 1);
  const src = played.at(-1);
  assert.ok(src.playbackRate.value >= 0.95 && src.playbackRate.value <= 1.05, "variation de hauteur ±5 %");
  const gain = src.outputs[0];
  assert.ok(Math.abs(gain.gain.value - SAMPLES["ball.kick"].gain * (0.55 + 0.45 * 0.9)) < 1e-9, "gain du manifeste × puissance");
  // glissade : toujours la synthèse (herbe), même palier 2 prêt
  s.idles.forEach(f => f()); for (let i = 0; i < 40; i++) { s.net.release(); await settle(); }
  s.clock.advance(1000); c.currentTime += 1;
  const n0 = c.count("osc") + c.count("src");
  s.eng.play("tackle", { kind: "slide" });
  assert.ok(c.count("osc") + c.count("src") > n0);
  assert.equal(startedBuffers(c).length, played.length, "glissade : pas d'échantillon");
  s.clock.advance(1000); c.currentTime += 1;
  s.eng.play("save", { kind: "parry" });
  assert.equal(startedBuffers(c).length, played.length + 1, "parade : échantillon « poing »");
});

test("sifflet réel : le motif de fin (3 coups) découpe les extraits aux bons instants", async () => {
  const s = engineWith();
  s.win.dispatch("pointerdown"); await settle();
  s.eng.crowd.claim("m"); await settle(60);
  const c = s.ctx();
  c.currentTime = 10; s.clock.advance(5000);
  const before = startedBuffers(c).length;
  assert.equal(s.eng.play("whistle", { kind: "end" }), true);
  const blasts = startedBuffers(c).slice(before);
  assert.equal(blasts.length, WHISTLES.end.length);
  assert.deepEqual(blasts.map(b => Math.round((b.startedAt - 10) * 100) / 100), WHISTLES.end.map(([at]) => at));
  for (const [i, b] of blasts.entries()) assert.ok(Math.abs(b.stoppedAt - (10 + WHISTLES.end[i][0] + Math.min(WHISTLES.end[i][1], b.buffer.duration) + 0.02)) < 1e-9, "coupé à la durée du coup");
});

test("lit de foule échantillonné : fondu enchaîné de 2 s depuis le lit procédural, boucle sur les points détectés (lit « excité » publié ; lit L1 retenu → procédural)", async () => {
  const s = engineWith({ net: { hold: true } });
  s.win.dispatch("pointerdown"); await settle();
  const sfx = createSfx(s.eng);
  sfx.crowd(0.3);
  s.timers.fire(); // le directeur démarre les lits procéduraux
  const c = s.ctx();
  const beds = s.eng.debug().beds;
  assert.equal(beds, true);
  c.currentTime = 4;
  for (let i = 0; i < 40; i++) { s.net.release(); await settle(); }
  assert.deepEqual(s.eng.debug().sampled, { bed: false, excited: true }, "crowd.bed retenu (HELD) : lit L1 procédural");
  const loops = c.nodes.filter(n => n.kind === "src" && n.loop && n.buffer?.length === 400);
  assert.equal(loops.length, 1, "un échantillon en boucle, sur le lit excité");
  for (const l of loops) {
    assert.ok(l.loopEnd > l.loopStart, "points de boucle");
    const g = l.outputs[0];
    assert.deepEqual(g.gain.events.slice(0, 2).map(e => e[0]), ["set", "lin"]);
    assert.equal(g.gain.events[1][2], 4 + SAMPLE_XFADE_S, "fondu entrant de 2 s");
  }
  const proc = c.nodes.filter(n => n.kind === "src" && n.loop && n.buffer && n.buffer.length !== 400 && n.startedAt != null);
  assert.equal(proc.length, 3, "deux lectures de bruit rose + une de bruit brun");
  const stopped = proc.filter(p => p.stoppedAt != null);
  assert.equal(stopped.length, 1, "seule la source procédurale du lit excité s'arrête ; le murmure L1 reste procédural");
  assert.ok(stopped[0].stoppedAt <= 4 + SAMPLE_XFADE_S + 0.1, "arrêtée après le fondu");
  sfx.dispose();
  for (const l of loops) assert.ok(l.stoppedAt != null, "quitter le match arrête aussi les boucles échantillonnées");
});

test("éviction (menus depuis 1 min) : les lits oublient leurs échantillons ; le match suivant rattache le NOUVEAU tampon de la banque (jamais deux copies résidentes)", async () => {
  const s = engineWith();
  s.win.dispatch("pointerdown"); await settle();
  let sfx = createSfx(s.eng);
  sfx.crowd(0.3); s.timers.fire(); await settle(60);
  const old = s.eng.samples.all("crowd.excited")[0];
  assert.ok(old);
  assert.deepEqual(s.eng.debug().sampled, { bed: false, excited: true });
  sfx.dispose();
  s.timers.runTimeouts(MENU_EVICT_MS);
  assert.equal(s.eng.samples.state("crowd.excited"), "idle", "banque libérée");
  assert.deepEqual(s.eng.debug().sampled, { bed: false, excited: false }, "lits libérés aussi (avant : gardés, ≈ 5 Mo hors comptage)");
  // nouveau match : lits procéduraux jusqu'au nouveau décodage, puis le nouveau tampon en boucle
  const c = s.ctx();
  const before = c.nodes.length;
  sfx = createSfx(s.eng);
  sfx.crowd(0.3); s.timers.fire();
  const reattachedOld = c.nodes.slice(before).filter(n => n.kind === "src" && n.buffer === old);
  assert.equal(reattachedOld.length, 0, "l'ancien tampon n'est jamais rattaché");
  await settle(60);
  const fresh = s.eng.samples.all("crowd.excited")[0];
  assert.ok(fresh && fresh !== old, "décodé de nouveau");
  const loops = c.nodes.slice(before).filter(n => n.kind === "src" && n.loop && n.buffer?.length === 400);
  assert.deepEqual(loops.map(l => l.buffer === fresh), [true], "la boucle joue le tampon de la banque");
  sfx.dispose();
});

test("sans URLs (Node, tests, module Vite absent) : moteur inchangé, aucune requête, synthèse seule", async () => {
  const f = fakeEnv();
  let calls = 0;
  const eng = createAudioEngine({ ...f.env, fetch: () => { calls++; return Promise.reject(new Error("x")); } });
  f.win.dispatch("pointerdown"); await settle();
  eng.crowd.claim("m");
  assert.equal(eng.play("kick", { power: 0.8 }), true);
  await settle();
  assert.equal(calls, 0);
  assert.equal(eng.samples, null);
  eng.useSamples(URLS);
  await settle();
  assert.ok(calls > 0, "branchée plus tard : la banque démarre aussitôt");
});
