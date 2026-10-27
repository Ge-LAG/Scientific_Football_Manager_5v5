// Moteur audio unique de l'application : UN SEUL AudioContext pour les menus et les matchs (jamais recréé par
// match), déverrouillé au premier geste. Graphe :
//
//   voix ponctuelles ─► gain/pan ─► bus sfx ─┐            envoi ─► réverbération (RI générée) ─► bus sfx
//   lits + sons de foule ─────────► bus foule ─► compresseur doux ─┤
//                                             └─► étouffement (passe-bas du menu pause, -6 dB) ─┐
//   musique ─► bus musique ─┐                                                                    ├─► général ─► limiteur ─► écrêteur doux ─► sortie
//   interface ─► bus ui ────┼────────────────────────────────────────────────────────────────────┘
//   voix (échantillons) ─► bus voix
//
// Curseurs en dB (mix.js), sourdine globale (+ action « mute » des commandes en match, M par défaut), suspension quand l'onglet est masqué
// (`muteWhenHidden`, vrai par défaut), atténuation sous le commentaire (duck), mode réduit, panoramique selon la
// position dans l'espace caméra, directeur de foule (crowdLogic.js) à 8 couches avec lits procéduraux.
// Polyphonie : deux budgets séparés (effets ≤ MAX_VOICES, sons ponctuels de foule ≤ MAX_CROWD_VOICES) — un chant de
// tribune ne fait jamais taire une frappe. Mémoire : tampons générés à leur fréquence utile (noise.js GENERATED), sons
// de foule décodés à 24 kHz, repli procédural libéré dès que l'échantillon est prêt, et tout ce qui ne sert qu'aux
// matchs libéré après MENU_EVICT_MS passées dans les menus ; tampons restants pré-calculés au repos (pas d'à-coup).
//
// API (un `createMatchAudio` par match s'appuie dessus — matchAudio.js) :
//   const audio = getAudioEngine();
//   audio.unlock()                                   idempotent ; n'alloue rien quand le contexte tourne
//   audio.applySettings(settings)                    volume (= général), audio.{music,sfx,crowd,ui,voice}, muted,
//                                                    muteWhenHidden, reducedAudio, quality, controls (action « mute »)
//   audio.setMix({ master, music, sfx, crowd, ui, voice }) ; audio.setMuted(b) ; audio.toggleMute()
//   audio.onMuteChange(fn) → désabonnement           (persistance de la sourdine par la session)
//   audio.setMenuMuffle(b) ; audio.setReplay(b) ; audio.duck(b) ; audio.setReduced(b) ; audio.setListener({ x, z, yaw })
//   audio.play(id, { gain, pan, x, z, at, send, ...paramètres de la voix }) → bool   (ids : synth.js VOICE_META)
//   audio.crowd.update({ tension, attackTeam, phase, sp }) ; audio.crowd.react(kind, { team, strength })
//   audio.crowd.claim(owner) / release(owner) / end() / begin() ; crowdSession(audio) : foule tenue par la page de match
//   audio.attachHotkey(owner) / detachHotkey(owner) ; audio.uiSound(kind) ; audio.speechVolume() ; audio.debug()
//   audio.useSamples(urls)                           banque CC0 (manifest.js) : interface au 1er geste, palier 1 dès
//                                                    qu'une vue de match existe, palier 2 au repos (sauf économie)
//   audio.music.stinger("win"|"lose"|"draw"|"levelup") ; la boucle des menus suit seule la présence d'un match

import { BUSES, busTargets, settingsToMix, resolveReducedAudio, spatial, normListener, DEFAULT_LISTENER, speechVolume as speechVol } from "./mix.js";
import { createSynth, voiceMeta } from "./synth.js";
import { createCrowdBeds } from "./crowd.js";
import { createCrowdDirector } from "./crowdLogic.js";
import { impulseResponse, renderGenerated, IR_SECONDS } from "./noise.js";
import { isMuteHotkey, muteBinding } from "./hotkey.js";
import { SAMPLES, sampleFor, decodeRateOf } from "./manifest.js";
import { createSampleBank, loopPoints } from "./samples.js";
import { createMusic } from "./music.js";
import { BED_IDS } from "./crowd.js";
import { WHISTLES } from "./synth.js";
import { reducedFxOn } from "../ui/reducedFx.js";
import { controlsOf } from "../three/controls.js";

export const MAX_VOICES = 48;     // nœuds sources d'effets actifs au-delà desquels les effets non critiques sont ignorés
export const MAX_CROWD_VOICES = 96; // budget séparé des sons ponctuels de foule (un chant = 60 sources)
export const STAND_X = 22;        // tribunes derrière les buts (terrain de 40 m : ±20)
export const TICK_MS = 250;       // cadence du directeur de foule
export const QUEUE_MS = 1500;     // un coup de sifflet demandé avant le déverrouillage reste valable 1,5 s
export const UI_KINDS = Object.freeze(["click", "hover", "confirm", "back", "toggle", "error"]);
export const TIER2_DELAY_MS = 2000; // palier 2 : au repos (requestIdleCallback) ou 2 s après le palier 1
export const MENU_EVICT_MS = 60_000; // menus depuis 1 min : tampons générés et sons de match décodés libérés
export const MUSIC_START_DELAY_MS = 1200; // la boucle des menus attend 1,2 s (un clic qui lance un match ne la télécharge pas)
// repli procédural d'un son de foule (tampon généré) devenu inutile quand son échantillon est prêt
const FALLBACK_BUFFER = Object.freeze({ "crowd.applause": "applause", "crowd.claps": "claps", "crowd.whistles": "whistles" });
// tampons à pré-calculer au repos dès qu'un match commence (les lits « pink »/« brown » démarrent tout de suite)
const PREWARM = Object.freeze(["white", "drum"]), PREWARM_FALLBACK = Object.freeze(["applause", "claps", "whistles"]);
// bruits des lits de foule (8 s stéréo : rose ≈ 40 ms de calcul, brun ≈ 20 ms sur ce poste, 3 à 5 fois plus sur un
// téléphone modeste) : calculés au repos dès que la page de match réclame la foule — même avant le déverrouillage (les
// données PCM ne demandent pas de contexte) — puis GARDÉS dans les menus (1,5 Mo) : aucun match suivant ne les recalcule
export const BED_NOISE = Object.freeze(["pink", "brown"]);
const KEEP = new Set(BED_NOISE);

// Écrêteur doux après le limiteur (le DynamicsCompressorNode laisse passer les transitoires pendant son attaque et
// ajoute un gain de compensation) : identité jusqu'à SOFT_CLIP.knee (≈ -1 dBFS), puis saturation tanh vers
// SOFT_CLIP.ceil (≈ -0,2 dBFS) ; l'entrée est divisée par 2 avant la courbe, ce qui couvre ±2 (+6 dBFS).
export const SOFT_CLIP = Object.freeze({ knee: 0.89, ceil: 0.98, range: 2 });
export function softClip(u, { knee, ceil } = SOFT_CLIP) {
  const a = Math.abs(u);
  if (!(a > knee)) return Number.isFinite(u) ? u : 0;
  return Math.sign(u) * (knee + (ceil - knee) * Math.tanh((a - knee) / (ceil - knee)));
}
export function softClipCurve(n = 2049, o = SOFT_CLIP) {
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) c[i] = softClip(((i / (n - 1)) * 2 - 1) * o.range, o);
  return c;
}
const GESTURES = ["pointerdown", "mousedown", "keydown", "touchstart"];

export function createAudioEngine(env = {}) {
  const win = "window" in env ? env.window : typeof window !== "undefined" ? window : null;
  const doc = "document" in env ? env.document : typeof document !== "undefined" ? document : null;
  const AC = "AudioContext" in env ? env.AudioContext : win ? win.AudioContext || win.webkitAudioContext || null : null;
  const nowMs = env.now || (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
  const nowS = () => nowMs() / 1000;
  const rng = env.rng || Math.random;
  const timers = {
    setInterval: env.setInterval || ((f, ms) => setInterval(f, ms)), clearInterval: env.clearInterval || (h => clearInterval(h)),
    setTimeout: env.setTimeout || ((f, ms) => setTimeout(f, ms)), clearTimeout: env.clearTimeout || (h => clearTimeout(h)),
  };
  const doFetch = "fetch" in env ? env.fetch : typeof fetch === "function" ? (...a) => fetch(...a) : null;
  const createAudio = "createAudio" in env ? env.createAudio : doc && typeof doc.createElement === "function" ? () => doc.createElement("audio") : null;
  const idle = env.idle || (f => (win && typeof win.requestIdleCallback === "function" ? win.requestIdleCallback(f, { timeout: 4000 }) : timers.setTimeout(f, TIER2_DELAY_MS)));
  // petits travaux au repos (pré-calcul des tampons, un par rappel)
  const idleWork = env.idleWork || (f => (win && typeof win.requestIdleCallback === "function" ? win.requestIdleCallback(f, { timeout: 3000 }) : timers.setTimeout(f, 200)));
  const OAC = "OfflineAudioContext" in env ? env.OfflineAudioContext : win ? win.OfflineAudioContext || win.webkitOfflineAudioContext || null : null;
  const musicDelayMs = typeof env.musicDelayMs === "number" ? env.musicDelayMs : MUSIC_START_DELAY_MS;
  const evictMs = typeof env.evictMs === "number" ? env.evictMs : MENU_EVICT_MS;
  const saveData = () => {
    try {
      if (typeof env.saveData === "function") return !!env.saveData();
      if (env.saveData != null) return !!env.saveData;
      return !!(typeof navigator !== "undefined" && navigator.connection && navigator.connection.saveData);
    } catch { return false; }
  };

  const st = { mix: settingsToMix({}).mix, muted: false, muteWhenHidden: true, reduced: false, muffled: false, tv: false, ducked: false, hidden: false, quality: "auto", listener: { ...DEFAULT_LISTENER }, muteKeys: null };
  let ctx = null, g = null, synth = null, beds = null, primed = false, suspendedByUs = false, disposed = false, tickH = null, irQuality = null, gesturesOn = false, seenRunning = false;
  let urls = env.assetUrls && typeof env.assetUrls === "object" ? env.assetUrls : null, bank = null, music = null, tier2Asked = false;
  const buffers = new Map();
  const raw = new Map();             // données PCM générées sans contexte (pré-calcul avant le déverrouillage)
  const lastAt = new Map();          // limitation partagée par toutes les façades (déduplique les doubles chemins)
  const liveEnds = { fx: [], crowd: [] };
  let trackPool = "fx";              // budget de polyphonie de la voix en cours de programmation
  let evictT = null, prewarmQ = [], prewarmOn = false;
  const decoders = new Map();        // fréquence → OfflineAudioContext de décodage
  const pending = [];
  const muteListeners = new Set();
  const crowdOwners = new Set();
  const hotkeyOwners = new Set();
  const director = createCrowdDirector({ rng, now: nowS() });

  // ── Contexte et graphe ──
  function ensure() {
    if (ctx || disposed || !AC) return ctx;
    let c = null;
    try { c = new AC({ latencyHint: "interactive" }); } catch { try { c = new AC(); } catch { return null; } }
    try {
      build(c);
      ctx = c;
      if ("onstatechange" in c || typeof c.addEventListener !== "function") c.onstatechange = onState;
      else c.addEventListener("statechange", onState);
    } catch {
      // B15 : graphe impossible à construire → on ferme le contexte au lieu de le laisser fuir
      g = null; synth = null; beds = null; buffers.clear(); irQuality = null;
      try { const p = c.close(); if (p && p.catch) p.catch(() => {}); } catch { /* déjà fermé */ }
      return null;
    }
    return ctx;
  }

  function build(c) {
    const limiter = c.createDynamicsCompressor();
    limiter.threshold.value = -6; limiter.knee.value = 0; limiter.ratio.value = 12; limiter.attack.value = 0.002; limiter.release.value = 0.12;
    const master = c.createGain();
    master.connect(limiter);
    let clip = null;
    if (typeof c.createWaveShaper === "function") {
      const pre = c.createGain(); pre.gain.value = 1 / SOFT_CLIP.range;
      // sans suréchantillonnage : le filtre de rééchantillonnage de "2x" / "4x" oscille au-delà de la courbe
      // (crête de sortie 0,9875 à 1,007 mesurée dans Chrome pour un plafond de 0,98) ; ici elle ne dépasse jamais
      // SOFT_CLIP.ceil (le repliement des harmoniques ne concerne que les rares transitoires au-delà de -1 dBFS)
      clip = c.createWaveShaper(); clip.curve = softClipCurve(); clip.oversample = "none";
      limiter.connect(pre); pre.connect(clip); clip.connect(c.destination);
    } else limiter.connect(c.destination);
    const muffle = c.createBiquadFilter();
    muffle.type = "lowpass"; muffle.frequency.value = 20000; muffle.Q.value = 0.7;
    const muffleGain = c.createGain();
    muffle.connect(muffleGain); muffleGain.connect(master);
    const bus = {};
    for (const k of BUSES) bus[k] = c.createGain();
    bus.sfx.connect(muffle);
    const crowdComp = c.createDynamicsCompressor();
    crowdComp.threshold.value = -14; crowdComp.knee.value = 12; crowdComp.ratio.value = 2.5; crowdComp.attack.value = 0.03; crowdComp.release.value = 0.5;
    bus.crowd.connect(crowdComp); crowdComp.connect(muffle);
    bus.music.connect(master); bus.ui.connect(master); bus.voice.connect(master);
    const reverbReturn = c.createGain();
    reverbReturn.gain.value = 0.8;
    reverbReturn.connect(bus.sfx);
    g = { master, limiter, clip, muffle, muffleGain, bus, crowdComp, reverb: null, reverbReturn };
    setIR(c);
    const kit = { ctx: c, rng, buffer: name => buffer(c, name), track: (node, end) => track(c, node, end) };
    synth = createSynth(kit);
    beds = createCrowdBeds(kit, bus.crowd);
    music = createMusic({
      ctx: () => live(), dest: () => g.bus.music, url: file => (urls && typeof urls[file] === "string" ? urls[file] : null), createAudio,
      synth: (id, o) => play(id, o), gainOf: id => SAMPLES[id]?.gain ?? 1, onBlocked: () => armGestures(), saveData, startDelayMs: musicDelayMs, ...timers,
    });
    applyGains(c, true);
  }
  const capOf = pool => (pool === "crowd" ? MAX_CROWD_VOICES : MAX_VOICES);
  function track(c, node, end) {
    const pool = trackPool, l = liveEnds[pool];
    if (l.length > capOf(pool) * 4) liveEnds[pool] = l.filter(e => e > c.currentTime); // borné même sans son ordinaire
    liveEnds[pool].push(end); node.stop(end);
  }

  function toBuffer(c, chans, rate = c.sampleRate || 48000) {
    const b = c.createBuffer(chans.length, chans[0].length, rate);
    chans.forEach((d, i) => { if (typeof b.copyToChannel === "function") b.copyToChannel(d, i); else b.getChannelData(i).set(d); });
    return b;
  }

  // Tampons générés à la demande (une fois, puis gardés jusqu'au retour prolongé dans les menus) : bruits 8 s sans
  // boucle audible, sons de foule pré-rendus — chacun à sa fréquence utile (noise.js GENERATED).
  function rawOf(name) {
    if (!raw.has(name)) raw.set(name, renderGenerated(name, { rng }));
    return raw.get(name);
  }
  function buffer(c, name) {
    if (buffers.has(name)) return buffers.get(name);
    const r = rawOf(name);
    const b = toBuffer(c, r.chans, r.rate);
    raw.delete(name); // copié dans le tampon
    buffers.set(name, b);
    return b;
  }
  // pré-calcul au repos, un tampon par rappel (évite un à-coup de calcul pendant le jeu au premier usage) ; contexte
  // pas encore démarré : seules les données PCM sont calculées (le tampon n'est plus qu'une copie au déverrouillage)
  function prewarm(names, { first = false } = {}) {
    const add = names.filter(n => !buffers.has(n) && !raw.has(n) && !prewarmQ.includes(n));
    prewarmQ = first ? [...add, ...prewarmQ] : [...prewarmQ, ...add];
    if (prewarmOn || !prewarmQ.length) return;
    prewarmOn = true;
    const step = () => {
      if (disposed || !crowdOwners.size) { prewarmOn = false; prewarmQ = []; return; }
      const c = live(), n = prewarmQ.shift();
      if (n && !buffers.has(n)) { try { if (c) buffer(c, n); else rawOf(n); } catch { /* repli : calcul au premier usage */ } }
      if (prewarmQ.length) idleWork(step); else prewarmOn = false;
    };
    idleWork(step);
  }
  const tier2Skipped = () => saveData() || st.quality === "low";
  // retour prolongé dans les menus : tout ce qui ne sert qu'aux matchs est libéré (tampons générés, sons décodés des
  // paliers 1 et 2 ; l'interface reste). Un nouveau match recharge (cache HTTP) et régénère au besoin.
  function scheduleEvict() {
    if (evictT != null) timers.clearTimeout(evictT);
    evictT = timers.setTimeout(() => {
      evictT = null;
      if (crowdOwners.size || disposed) return;
      for (const k of [...buffers.keys()]) if (!KEEP.has(k)) buffers.delete(k);
      for (const k of [...raw.keys()]) if (!KEEP.has(k)) raw.delete(k);
      if (bank) bank.evict([1, 2]);
      if (beds) beds.dropSamples(); // sinon les lits gardaient les tampons décodés (≈ 5 Mo) et le match suivant les doublait
      tier2Asked = false;
    }, evictMs);
  }
  function cancelEvict() { if (evictT != null) { timers.clearTimeout(evictT); evictT = null; } }
  const bufferBytes = () => {
    let b = 0;
    for (const x of buffers.values()) b += x.length * x.numberOfChannels * 4;
    for (const r of raw.values()) for (const ch of r.chans) b += ch.length * 4;
    const ir = g?.reverb?.buffer; if (ir) b += ir.length * ir.numberOfChannels * 4;
    return b;
  };

  // Réverbération de stade : réponse impulsionnelle générée (2,2 s, 1,2 s en qualité basse).
  function setIR(c) {
    const q = st.quality === "low" ? "low" : "std";
    if (!g || irQuality === q) return;
    irQuality = q;
    const conv = c.createConvolver();
    conv.buffer = toBuffer(c, impulseResponse({ sampleRate: c.sampleRate || 48000, duration: IR_SECONDS[q], rng })); // fréquence du contexte (exigée)
    conv.connect(g.reverbReturn);
    if (g.reverb) { try { g.reverb.disconnect(); } catch { /* rien */ } }
    g.reverb = conv;
  }

  function setParam(c, p, v, immediate, tau = 0.03) {
    if (immediate) { p.value = v; return; }
    try { p.setTargetAtTime(v, c.currentTime, tau); } catch { p.value = v; }
  }
  function applyGains(c = ctx, immediate = false) {
    if (!g || !c) return;
    const tg = targets();
    setParam(c, g.master.gain, tg.master, immediate);
    for (const k of BUSES) setParam(c, g.bus[k].gain, tg[k], immediate, k === "crowd" || k === "music" ? 0.25 : 0.03);
    setParam(c, g.muffleGain.gain, tg.muffleGain, immediate, 0.08);
    setParam(c, g.muffle.frequency, tg.muffleHz, immediate, 0.08);
    syncMusic();
  }
  // la boucle des menus suit l'état du moteur (contexte démarré, son audible, mode réduit, présence d'un match)
  function syncMusic() {
    if (!music) return;
    music.setScene(crowdOwners.size ? "match" : "menu");
    music.update({ running: !!live(), audible: !st.muted && !hiddenMuted() && st.mix.music > 0 && st.mix.master > 0, reduced: st.reduced });
  }
  const targets = () => busTargets(st.mix, { muted: st.muted, ducked: st.ducked, muffled: st.muffled, reduced: st.reduced, tv: st.tv });

  const live = () => (ctx && !disposed && ctx.state === "running" ? ctx : null);
  const hiddenMuted = () => st.hidden && st.muteWhenHidden;

  // ── Déverrouillage (geste utilisateur) ──
  const onGesture = () => { unlock(); };
  function armGestures() {
    if (gesturesOn || !win || !AC || disposed) return;
    gesturesOn = true;
    for (const e of GESTURES) win.addEventListener(e, onGesture, { capture: true, passive: true });
  }
  function disarmGestures() {
    if (!gesturesOn || !win) return;
    gesturesOn = false;
    for (const e of GESTURES) win.removeEventListener(e, onGesture, { capture: true });
  }
  function prime(c) {
    primed = true;
    try { const b = c.createBuffer(1, 1, c.sampleRate || 22050), s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start(0); } catch { /* iOS seulement */ }
  }
  // B6 : idempotent ; quand le contexte tourne déjà (et que son démarrage a été traité), retour immédiat : ni nœud,
  // ni rechargement de la banque, ni mise à jour de la musique (ArenaGame l'appelle à CHAQUE touche, répétition
  // automatique comprise, ≈ 30/s)
  function unlock() {
    if (disposed || !AC || hiddenMuted()) return false;
    // (des gestes réarmés = quelqu'un attend un geste, ex. musique refusée faute de geste : chemin complet)
    if (ctx && seenRunning && !gesturesOn && ctx.state === "running") return true;
    const c = ensure();
    if (!c) return false;
    if (c.state === "running") { if (!primed) prime(c); onState(); return true; }
    if (c.state !== "closed") {
      try { const p = c.resume(); if (p && p.then) p.then(onState, () => {}); } catch { /* geste non valide : on réessaiera */ }
    }
    if (!primed) prime(c);
    return false;
  }
  function onState() {
    if (!ctx || disposed) return;
    if (ctx.state === "running") {
      seenRunning = true;
      disarmGestures();
      flushPending();
      loadSamples();
      if (crowdOwners.size) startTick();
    } else {
      seenRunning = false; // suspendu (onglet masqué, interruption système) : le prochain geste refait le démarrage
      if (!suspendedByUs && ctx.state !== "closed") armGestures(); // interruption système (iOS) : attendre un geste
    }
    syncMusic();
  }

  // ── Banque d'échantillons CC0 (paresseuse, par paliers ; la synthèse joue tant qu'un son n'est pas décodé) ──
  function decodeAudio(c, ab) {
    return new Promise((res, rej) => {
      try { const p = c.decodeAudioData(ab, res, rej); if (p && typeof p.then === "function") p.then(res, rej); } catch (e) { rej(e); }
    });
  }
  // décodeur d'un identifiant : OfflineAudioContext à la fréquence du manifeste (foule : 24 kHz), sinon le contexte
  function decoderFor(c, id) {
    const rate = decodeRateOf(id);
    if (!rate || !OAC || rate === c.sampleRate) return c;
    if (!decoders.has(rate)) {
      let d = null;
      try { d = new OAC(1, 1, rate); } catch { try { d = new OAC({ numberOfChannels: 1, length: 1, sampleRate: rate }); } catch { d = null; } }
      decoders.set(rate, d);
    }
    return decoders.get(rate) || c;
  }
  // décodage à la fréquence voulue ; si le décodeur dédié échoue, nouvel essai avec le contexte (copie : le premier
  // décodage a pu détacher le tampon)
  function decodeFor(c, ab, id) {
    const d = decoderFor(c, id);
    if (d === c) return decodeAudio(c, ab);
    const copy = ab.slice(0);
    return decodeAudio(d, ab).catch(() => decodeAudio(c, copy));
  }
  function onSampleReady(id) {
    // le repli procédural de ce son (tampon généré) ne servira plus
    if (FALLBACK_BUFFER[id]) buffers.delete(FALLBACK_BUFFER[id]);
    if (!beds || !BED_IDS.includes(id)) return;
    const buf = bank.get(id);
    if (buf) beds.useSample(id, buf, loopPoints(buf, SAMPLES[id].loopDur), SAMPLES[id].gain);
  }
  function loadSamples() {
    const c = live();
    if (!c || !urls || disposed) return;
    if (!bank) bank = createSampleBank({ urls, fetch: doFetch, decode: (ab, id) => decodeFor(live() || c, ab, id), rng, onReady: onSampleReady });
    bank.load("ui"); // sons d'interface : dès le premier geste dans les menus
    if (!crowdOwners.size) return;
    const q = { quality: st.quality };
    bank.load(1, q); // palier 1 : dès qu'une vue de match existe
    // palier 2 au repos, sauf économie de données ou qualité basse
    if (!tier2Asked && !saveData() && st.quality !== "low") { tier2Asked = true; idle(() => { if (bank && !disposed) bank.load(2, { quality: st.quality }); }); }
  }
  function flushPending() {
    const now = nowMs(), items = pending.splice(0);
    for (const p of items) if (now - p.at <= QUEUE_MS) play(p.id, p.o);
  }

  // ── Onglet masqué ──
  function onVisibility() {
    st.hidden = !!doc && (doc.visibilityState === "hidden" || doc.hidden === true);
    syncSuspend();
  }
  function syncSuspend() {
    if (!ctx || disposed) return;
    if (hiddenMuted()) {
      if (ctx.state === "running" && !suspendedByUs) {
        suspendedByUs = true; stopTick();
        try { const p = ctx.suspend(); if (p && p.catch) p.catch(() => {}); } catch { /* rien */ }
      }
    } else if (suspendedByUs) {
      suspendedByUs = false;
      // sous une politique d'autolecture stricte (iOS, Chrome « geste requis »), resume() sans geste peut rester en
      // attente sans jamais échouer : les gestes sont réarmés d'avance (onState les retire dès que le contexte tourne),
      // sinon les menus et le Manager restaient muets jusqu'au prochain match de l'Arène
      armGestures();
      try { const p = ctx.resume(); if (p && p.then) p.then(onState, () => {}); } catch { /* le geste suivant relancera */ }
    }
    syncMusic();
  }

  // ── Lecture ──
  function busy(c, pool) {
    if (liveEnds[pool].length > capOf(pool)) liveEnds[pool] = liveEnds[pool].filter(e => e > c.currentTime);
    return liveEnds[pool].length > capOf(pool);
  }
  function out(c, meta, o) {
    const v = c.createGain();
    let gain = typeof o.gain === "number" && Number.isFinite(o.gain) ? Math.min(4, Math.max(0, o.gain)) : 1;
    let pan = typeof o.pan === "number" && Number.isFinite(o.pan) ? Math.min(1, Math.max(-1, o.pan)) : 0;
    if (Number.isFinite(o.x) && Number.isFinite(o.z)) { const s = spatial(o.x, o.z, st.listener, { atten: !!meta.atten }); pan = s.pan; gain *= s.gain; }
    v.gain.value = gain;
    let head = v;
    if (pan && typeof c.createStereoPanner === "function") { const p = c.createStereoPanner(); p.pan.value = pan; v.connect(p); head = p; }
    head.connect(g.bus[meta.bus] || g.bus.sfx);
    const send = typeof o.send === "number" && Number.isFinite(o.send) ? o.send : meta.send || 0;
    if (send > 0 && g.reverb) { const s = c.createGain(); s.gain.value = Math.min(1, send); v.connect(s); s.connect(g.reverb); }
    return v;
  }
  function play(id, opts) {
    if (disposed) return false;
    const meta = voiceMeta(id);
    if (!meta) return false;
    const o = opts && typeof opts === "object" ? opts : {};
    const now = nowMs();
    const c = live();
    if (!c) {
      // B2 : un coup de sifflet demandé avant le déverrouillage est joué dès que le contexte démarre
      if (meta.queue && AC && !hiddenMuted()) { pending.push({ id, o, at: now }); if (pending.length > 4) pending.shift(); }
      return false;
    }
    if (meta.throttle) { const l = lastAt.get(id); if (l != null && now - l < meta.throttle) return false; lastAt.set(id, now); }
    const pool = meta.bus === "crowd" ? "crowd" : "fx";
    if (!meta.critical && busy(c, pool)) return false;
    const voice = synth[id];
    if (!voice) return false;
    const at = typeof o.at === "number" && Number.isFinite(o.at) && o.at > 0 ? Math.min(o.at, 10) : 0;
    trackPool = pool;
    try {
      if (bank) {
        const pick = sampleFor(id, o);
        if (pick && bank.ready(pick.id)) {
          try { if (id === "whistle" ? playWhistle(c, c.currentTime + at, meta, o) : playSample(c, c.currentTime + at, meta, o, pick)) return true; } catch { /* repli : synthèse */ }
        }
      }
      try { voice(c.currentTime + at, o, out(c, meta, o)); return true; } catch { return false; }
    } finally { trackPool = "fx"; }
  }
  // échantillon décodé (variante au hasard, légère variation de hauteur) à travers la même chaîne gain/pan/bus/réverb
  function playSample(c, t, meta, o, pick) {
    const e = SAMPLES[pick.id], buf = bank.get(pick.id);
    if (!buf) return false;
    const src = c.createBufferSource();
    src.buffer = buf;
    const rate = (pick.rate || 1) * (e.jitter ? 1 + (rng() * 2 - 1) * e.jitter : 1);
    src.playbackRate.value = rate;
    const gn = c.createGain();
    gn.gain.value = Math.min(4, Math.max(0, e.gain * (pick.gain ?? 1)));
    src.connect(gn); gn.connect(out(c, meta, o));
    src.start(t);
    track(c, src, t + buf.duration / rate + 0.05);
    return true;
  }
  // sifflet réel : chaque coup du motif (WHISTLES : coup d'envoi, faute, mi-temps 2 coups, fin 3 coups) est un
  // extrait de la variante assez longue, coupé net avec un relâchement de 60 ms
  function playWhistle(c, t, meta, o) {
    const seq = WHISTLES[o.kind] || WHISTLES.start, all = bank.all("ref.whistle"), e = SAMPLES["ref.whistle"];
    if (!all.length) return false;
    const dest = out(c, meta, o);
    for (const [at, dur, peak = 0.22] of seq) {
      const fit = all.filter(b => b.duration >= dur + 0.04);
      const buf = fit.length ? fit[Math.floor(rng() * fit.length) % fit.length] : all.reduce((a, b) => (b.duration > a.duration ? b : a));
      const len = Math.min(dur, buf.duration), t0 = t + at, lvl = Math.min(4, e.gain * (peak / 0.22));
      const src = c.createBufferSource(); src.buffer = buf;
      const gn = c.createGain();
      gn.gain.setValueAtTime(lvl, t0);
      gn.gain.setValueAtTime(lvl, t0 + Math.max(0.01, len - 0.06));
      gn.gain.linearRampToValueAtTime(0, t0 + len);
      src.connect(gn); gn.connect(dest);
      src.start(t0);
      track(c, src, t0 + len + 0.02);
    }
    return true;
  }

  // ── Foule ──
  const recentCrowd = [];             // derniers sons ponctuels de foule demandés (diagnostic des vérifications navigateur)
  function playCrowd(list) {
    for (const s of list || []) {
      recentCrowd.push([s.id, Math.round(nowMs())]); if (recentCrowd.length > 24) recentCrowd.shift();
      play("crowd." + s.id, { gain: s.gain, x: s.side * STAND_X, z: 0 });
    }
  }
  function tick() {
    const c = live();
    if (!c) { stopTick(); return; }
    const t = nowS(), r = director.tick(t);
    // vue figée depuis longtemps (aucune mise à jour) : la foule se tait, ses sources s'arrêtent jusqu'à la reprise
    // fin de match passée (applaudissements, murmure, puis fondu au silence) : idem
    if (crowdOwners.size && !director.state.silent && (director.idle(t) || director.quiet(t))) { if (beds.running) beds.stop(1.5); }
    else if (crowdOwners.size && !director.state.silent) { beds.start(); beds.apply(r.levels); beds.walla(); }
    playCrowd(r.triggers);
    if (!crowdOwners.size) stopTick();
  }
  function startTick() {
    if (tickH != null || !live()) return;
    tickH = timers.setInterval(tick, TICK_MS);
    tick();
  }
  function stopTick() { if (tickH != null) { timers.clearInterval(tickH); tickH = null; } }

  const crowd = {
    update(input) { if (disposed) return; director.update(input && typeof input === "object" ? input : {}, nowS()); if (crowdOwners.size) startTick(); },
    react(kind, o) { if (disposed) return []; const tr = director.react(kind, o && typeof o === "object" ? o : {}, nowS()); playCrowd(tr); return tr; },
    // fin du match : applaudissements, murmure pendant la traîne (12 s), puis fondu au silence et arrêt des lits ;
    // mises à jour suivantes ignorées
    end() { if (disposed) return; playCrowd(director.end(nowS())); if (crowdOwners.size) startTick(); },
    begin() { director.begin(nowS()); },
    // Un nouveau match ne commence (begin) que si AUCUNE vue ne tenait la foule : une vue qui la réclame alors que
    // la page du match l'a déjà mise en fin (écran de fin au montage, vue 3D du Manager ouverte au rapport) ne relance
    // ni les lits ni les chants.
    claim(owner) {
      if (crowdOwners.has(owner)) return;
      if (!crowdOwners.size) director.begin(nowS());
      crowdOwners.add(owner);
      cancelEvict();
      prewarm(BED_NOISE, { first: true });
      startTick();
      loadSamples();
      syncMusic();
      if (live()) prewarm(tier2Skipped() ? [...PREWARM, ...PREWARM_FALLBACK] : PREWARM);
    },
    // plus aucun propriétaire (match quitté) : la foule s'éteint et ses sources s'arrêtent
    release(owner) {
      if (!crowdOwners.delete(owner) || crowdOwners.size) return;
      director.silence();
      if (beds) beds.stop(0.5);
      stopTick();
      syncMusic();
      scheduleEvict();
    },
    get state() { return director.state; },
  };

  // ── Réglages ──
  function setMuted(v, notify = true) {
    const m = !!v;
    if (m === st.muted) return;
    st.muted = m;
    applyGains();
    if (notify) for (const f of muteListeners) { try { f(m); } catch { /* abonné défaillant */ } }
  }
  function applySettings(s) {
    if (!s || typeof s !== "object") return;
    const m = settingsToMix(s);
    st.mix = m.mix;
    st.muteWhenHidden = m.muteWhenHidden;
    let rfx = false;
    try { rfx = reducedFxOn(s); } catch { /* matchMedia indisponible */ }
    st.reduced = resolveReducedAudio(s, rfx);
    director.setReduced(st.reduced);
    st.quality = typeof s.quality === "string" ? s.quality : "auto";
    // raccourci « couper le son » = action des commandes (réaffectable) ; il cède le pas aux actions du jeu
    try { st.muteKeys = muteBinding(controlsOf(s)); } catch { st.muteKeys = null; }
    setMuted(m.muted, false);
    applyGains();
    if (ctx) setIR(ctx);
    syncSuspend();
  }

  // ── Raccourci « couper le son » (action `mute` des commandes, M par défaut ; actif tant qu'une vue de match le demande) ──
  const onKey = e => {
    if (!isMuteHotkey(e, st.muteKeys)) return;
    try { e.preventDefault(); } catch { /* rien */ }
    setMuted(!st.muted);
  };

  if (win && AC) armGestures();
  if (doc && typeof doc.addEventListener === "function") {
    doc.addEventListener("visibilitychange", onVisibility);
    st.hidden = doc.visibilityState === "hidden" || doc.hidden === true;
  }

  return {
    get available() { return !!AC && !disposed; },
    get state() { return ctx ? ctx.state : AC ? "locked" : "unavailable"; },
    unlock, play, applySettings,
    // volumes partiels (0..1) ; une valeur invalide garde la précédente
    setMix(patch) {
      if (!patch || typeof patch !== "object") return;
      const n = { ...st.mix };
      for (const k of ["master", ...BUSES]) { const v = patch[k]; if (Object.prototype.hasOwnProperty.call(patch, k) && typeof v === "number" && Number.isFinite(v)) n[k] = Math.min(1, Math.max(0, v)); }
      st.mix = n; applyGains();
    },
    setMuted: v => setMuted(v),
    toggleMute() { setMuted(!st.muted); return st.muted; },
    get muted() { return st.muted; },
    onMuteChange(fn) { if (typeof fn !== "function") return () => {}; muteListeners.add(fn); return () => muteListeners.delete(fn); },
    setMuteWhenHidden(v) { st.muteWhenHidden = v !== false; syncSuspend(); },
    setReduced(v) { st.reduced = !!v; director.setReduced(st.reduced); applyGains(); },
    // banque d'échantillons : { "crowd/bed_1.mp3": url, … } (assetUrls.js) ; chargée selon les paliers. Les URLs
    // peuvent arriver APRÈS le déverrouillage (geste rapide, réseau lent) : la boucle des menus, qui n'avait pas
    // d'URL au premier essai, est alors relancée ici (aucun autre geste ni réglage ne la réveillerait).
    useSamples(map) { if (disposed || !map || typeof map !== "object") return; urls = map; loadSamples(); syncMusic(); },
    get samples() { return bank; },
    music: {
      stinger: kind => (music ? music.stinger(kind) : false),
      get state() { return music ? music.state : null; },
    },
    setMenuMuffle(v) { if (st.muffled === !!v) return; st.muffled = !!v; applyGains(); },
    // ralenti : filtre « télé » sur les effets et la foule (matchAudio.setReplay)
    setReplay(v) { if (st.tv === !!v) return; st.tv = !!v; applyGains(); },
    duck(v) { if (st.ducked === !!v) return; st.ducked = !!v; applyGains(); },
    setListener(l) { st.listener = normListener(l); },
    get listener() { return { ...st.listener }; },
    speechVolume: () => speechVol(st.mix, { muted: st.muted, hidden: hiddenMuted() }),
    // sons d'interface (bus ui) ; en mode audio réduit, le survol se tait
    uiSound: kind => (UI_KINDS.includes(kind) && !(st.reduced && kind === "hover") ? play("ui." + kind) : false),
    crowd,
    attachHotkey(owner) { if (!win || hotkeyOwners.has(owner)) return; hotkeyOwners.add(owner); if (hotkeyOwners.size === 1) win.addEventListener("keydown", onKey); },
    detachHotkey(owner) { if (!hotkeyOwners.delete(owner) || hotkeyOwners.size || !win) return; win.removeEventListener("keydown", onKey); },
    debug() {
      return {
        state: ctx ? ctx.state : AC ? "locked" : "unavailable", muted: st.muted, hidden: st.hidden, suspendedByUs, muffled: st.muffled, tv: st.tv, ducked: st.ducked,
        reduced: st.reduced, quality: st.quality, mix: { ...st.mix }, targets: targets(), owners: crowdOwners.size, hotkeys: hotkeyOwners.size, muteKey: st.muteKeys ? { custom: st.muteKeys.custom, codes: [...st.muteKeys.codes] } : null,
        recentCrowd: recentCrowd.slice(), live: liveEnds.fx.length + liveEnds.crowd.length, liveFx: liveEnds.fx.length, liveCrowd: liveEnds.crowd.length, pending: pending.length, gestures: gesturesOn, ticking: tickH != null, beds: !!beds?.running, crowd: director.state,
        buffers: [...buffers.keys()], ir: irQuality, listener: { ...st.listener }, evictPending: evictT != null,
        // mémoire audio résidente (octets PCM float32) : tampons générés + réponse impulsionnelle, sons décodés
        memory: (() => { const generated = bufferBytes(), decoded = bank ? bank.bytes() : 0; return { generated, decoded, total: generated + decoded }; })(),
        samples: bank ? bank.stats() : null, sampled: beds ? beds.sampled : null, music: music ? music.state : null,
        graph: g, // nœuds du graphe (diagnostic et tests)
      };
    },
    // tests / rechargement à chaud uniquement : l'application garde le moteur pour toute la session
    dispose() {
      disposed = true; stopTick(); disarmGestures(); cancelEvict();
      if (music) music.dispose();
      if (doc && typeof doc.removeEventListener === "function") doc.removeEventListener("visibilitychange", onVisibility);
      if (win && hotkeyOwners.size) win.removeEventListener("keydown", onKey);
      hotkeyOwners.clear(); crowdOwners.clear(); muteListeners.clear();
      if (ctx) { const c = ctx; ctx = null; try { const p = c.close(); if (p && p.catch) p.catch(() => {}); } catch { /* déjà fermé */ } }
    },
  };
}

// Foule d'une PAGE de match (ArenaGame) : la page en est propriétaire tant qu'elle est montée, AVANT que la vue 3D ne
// la réclame à sa première image. Une fin de match signalée au montage (page rechargée ou reconnexion sur l'écran de
// fin, spectateur arrivé après la fin) s'applique donc à cette session : la façade qui réclame ensuite la foule ne
// relance pas le match (claim ne fait begin() que sans aucun propriétaire). setEnded(false) après une fin (revanche
// dans la même page) relance la foule ; dispose() la libère (match quitté).
export function crowdSession(engine) {
  const owner = { page: true };
  let ended = null, dead = false;
  try { engine.crowd.claim(owner); } catch { /* moteur indisponible */ }
  return {
    setEnded(v) {
      const e = !!v;
      if (dead || e === ended) return;
      const first = ended === null;
      ended = e;
      try { if (e) engine.crowd.end(); else if (!first) engine.crowd.begin(); } catch { /* silencieux */ }
    },
    dispose() { if (dead) return; dead = true; try { engine.crowd.release(owner); } catch { /* silencieux */ } },
  };
}

let shared = null;
export function getAudioEngine() {
  if (!shared) {
    shared = createAudioEngine();
    // diagnostic (scripts de vérification navigateur), comme window.__ll3d pour la vue 3D
    if (typeof window !== "undefined") { try { window.__llAudio = shared; } catch { /* lecture seule */ } }
    // URLs hachées des échantillons (module Vite chargé à part ; hors Vite l'import échoue → synthèse seule)
    const eng = shared;
    import("./assetUrls.js").then(m => eng.useSamples(m.ASSET_URLS), () => { /* sans banque : synthèse seule */ });
  }
  return shared;
}
export const uiSound = kind => getAudioEngine().uiSound(kind);
export const stinger = kind => getAudioEngine().music.stinger(kind);
