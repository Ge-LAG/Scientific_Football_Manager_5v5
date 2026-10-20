// Voix de synthèse procédurale (WebAudio, aucun fichier) : ballon, corps, gardien, arbitre, gestes techniques,
// familles de power-ups, interface et sons ponctuels de foule. Elles servent seules aujourd'hui et resteront
// le repli de chaque échantillon CC0. Les métadonnées (bus, envoi de réverbération, limitation, atténuation
// selon la distance) et la table des familles de power-ups sont des données pures, importables sous Node.

// ── Données pures ───────────────────────────────────────────────
// bus : sortie ; send : envoi vers la réverbération de stade ; throttle : délai mini (ms) entre deux
// déclenchements, partagé par toutes les vues (évite les doublons) ; atten : atténuation selon la distance si
// une position (x, z) est fournie ; critical : jamais refusé par la limite de polyphonie ; queue : demandé
// avant le déverrouillage, joué dès que le contexte démarre (≤ 1,5 s plus tard).
export const VOICE_META = Object.freeze({
  kick: { bus: "sfx", send: 0.12, throttle: 35, atten: true },
  pass: { bus: "sfx", send: 0.08, throttle: 35, atten: true },
  trap: { bus: "sfx", send: 0.05, throttle: 40, atten: true },
  bounce: { bus: "sfx", send: 0.05, throttle: 45, atten: true },
  glass: { bus: "sfx", send: 0.15, throttle: 45, atten: true },
  post: { bus: "sfx", send: 0.25, throttle: 120, atten: true, critical: true },
  net: { bus: "sfx", send: 0.1, throttle: 200, atten: true },
  tackle: { bus: "sfx", send: 0.06, throttle: 60, atten: true },
  save: { bus: "sfx", send: 0.1, throttle: 120, atten: true },
  skill: { bus: "sfx", send: 0.06, throttle: 60, atten: true },
  powerUp: { bus: "sfx", send: 0.15, throttle: 150, atten: true },
  whistle: { bus: "sfx", send: 0.35, throttle: 150, atten: false, critical: true, queue: true },
  goal: { bus: "sfx", send: 0.3, throttle: 800, atten: false, critical: true },
  horn: { bus: "sfx", send: 0.3, throttle: 300, atten: false },
  "ui.click": { bus: "ui", send: 0, throttle: 25 },
  "ui.hover": { bus: "ui", send: 0, throttle: 40 },
  "ui.confirm": { bus: "ui", send: 0, throttle: 60 },
  "ui.back": { bus: "ui", send: 0, throttle: 60 },
  "ui.toggle": { bus: "ui", send: 0, throttle: 40 },
  "ui.error": { bus: "ui", send: 0, throttle: 120 },
  "crowd.swell": { bus: "crowd", send: 0, critical: true },
  "crowd.roar": { bus: "crowd", send: 0, critical: true },
  "crowd.ooh": { bus: "crowd", send: 0, critical: true },
  "crowd.aww": { bus: "crowd", send: 0, critical: true },
  "crowd.boo": { bus: "crowd", send: 0 },
  "crowd.whistles": { bus: "crowd", send: 0 },
  "crowd.claps": { bus: "crowd", send: 0 },
  "crowd.chant": { bus: "crowd", send: 0 },
  "crowd.drum": { bus: "crowd", send: 0 },
  "crowd.applause": { bus: "crowd", send: 0 },
  "crowd.ole": { bus: "crowd", send: 0 },
  // musique de repli (fichier absent ou illisible) : nappe des menus et jingles de résultat, sur le bus musique
  "music.pad": { bus: "music", send: 0 },
  "music.win": { bus: "music", send: 0.1, throttle: 600 },
  "music.lose": { bus: "music", send: 0.1, throttle: 600 },
  "music.draw": { bus: "music", send: 0.1, throttle: 600 },
  "music.levelup": { bus: "music", send: 0.1, throttle: 600 },
});
export const SYNTH_IDS = Object.freeze(Object.keys(VOICE_META));
export const voiceMeta = id => (typeof id === "string" && Object.prototype.hasOwnProperty.call(VOICE_META, id) ? VOICE_META[id] : null);

export const WHISTLES = Object.freeze({
  start: [[0, 0.6]], kickoff: [[0, 0.55]],
  foul: [[0, 0.16, 0.25], [0.22, 0.42, 0.25]],
  penalty: [[0, 0.9, 0.26]],
  halftime: [[0, 0.3], [0.42, 0.75]],
  end: [[0, 0.28], [0.38, 0.28], [0.76, 0.95]],
});
export const SKILL_MOVES = Object.freeze(["cut", "feint", "roulette", "stepover", "nutmeg", "wallpass", "wallkick"]);
export const TACKLE_KINDS = Object.freeze(["slide", "poke", "press"]);
export const SAVE_KINDS = Object.freeze(["catch", "parry"]);

// Familles sonores des 22 effets de power-ups de l'Arène (audio.md §4a.4).
export const PU_FAMILY = Object.freeze({
  perfectShot: "shot", powerShot: "shot", curlShot: "shot",
  perfectPass: "pass", passBoost: "pass",
  tackleImmune: "shield", sureTackle: "shield", tackleRange: "shield", keeperWall: "shield", firewall: "shield",
  speedBoost: "move", freeSprint: "move", noStaminaDrain: "move", dash: "move", teamSpeed: "move",
  teamStamina: "team", teamAura: "team",
  slowAura: "slowAura", magnet: "magnet", ballGlue: "ballGlue", freezeNearest: "freeze", shockwave: "shockwave",
});
export const PU_FAMILIES = Object.freeze(["shot", "pass", "shield", "move", "team", "slowAura", "magnet", "ballGlue", "freeze", "shockwave", "generic"]);
export const puFamily = effect => (typeof effect === "string" && Object.prototype.hasOwnProperty.call(PU_FAMILY, effect) ? PU_FAMILY[effect] : "generic");

const c01 = (v, d) => (typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : d);

// ── Voix (navigateur) ───────────────────────────────────────────
// kit : { ctx, rng, buffer(name) → AudioBuffer, track(node, endTime) }. Chaque voix reçoit (t, opts, dest).
export function createSynth(kit) {
  const { ctx } = kit;
  const R = kit.rng || Math.random;
  const jit = amt => 1 + (R() * 2 - 1) * amt;

  function env(p, t, a, peak, d) {
    p.setValueAtTime(0.0001, t);
    p.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + Math.max(0.0005, a));
    p.exponentialRampToValueAtTime(0.0001, t + Math.max(0.0005, a) + Math.max(0.005, d));
  }
  // attaque, maintien, relâchement (voix chantées, nappes)
  function envHold(p, t, a, peak, hold, r) {
    p.setValueAtTime(0, t);
    p.linearRampToValueAtTime(peak, t + a);
    p.setValueAtTime(peak, t + a + hold);
    p.linearRampToValueAtTime(0, t + a + hold + r);
  }
  function tone(dest, type, f0, f1, t, dur, peak, { attack = 0.004, detune = 0 } = {}) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + attack + dur);
    if (detune) o.detune.value = detune;
    const g = ctx.createGain();
    env(g.gain, t, attack, peak, dur);
    o.connect(g); g.connect(dest);
    o.start(t);
    kit.track(o, t + attack + dur + 0.05);
    return o;
  }
  function noise(dest, t, dur, peak, { type = "bandpass", freq = 1000, f1 = 0, Q = 1, attack = 0.003, buf = "white", rate = 1 } = {}) {
    const s = ctx.createBufferSource();
    s.buffer = kit.buffer(buf);
    s.loop = true;
    if (rate !== 1) s.playbackRate.value = rate;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (f1) f.frequency.exponentialRampToValueAtTime(f1, t + attack + dur);
    f.Q.value = Q;
    const g = ctx.createGain();
    env(g.gain, t, attack, peak, dur);
    s.connect(f); f.connect(g); g.connect(dest);
    const len = s.buffer?.duration || 1;
    s.start(t, R() * Math.max(0, len - dur - 0.1));
    kit.track(s, t + attack + dur + 0.05);
    return s;
  }
  // synthèse modale (poteau métallique, cloche, verre) : une sinusoïde amortie par partiel
  function modal(dest, t, f0, ratios, decays, peaks) {
    ratios.forEach((r, i) => tone(dest, "sine", f0 * r, 0, t, decays[i], peaks[i], { attack: 0.0015 }));
  }
  // échantillon pré-rendu (applaudissements, sifflets, tambour) joué une fois
  function sample(dest, t, name, peak, { attack = 0.01, rate = 1 } = {}) {
    const s = ctx.createBufferSource();
    s.buffer = kit.buffer(name);
    s.playbackRate.value = rate;
    const g = ctx.createGain();
    const dur = (s.buffer?.duration || 1) / rate;
    envHold(g.gain, t, attack, peak, Math.max(0, dur - attack - 0.15), 0.15);
    s.connect(g); g.connect(dest);
    s.start(t);
    kit.track(s, t + dur + 0.05);
    return s;
  }
  // syllabe chantée par un groupe : grappe de dents de scie désaccordées → deux formants de voyelle
  function sung(dest, t, dur, f, f1, [fa, fb], peak) {
    const mix = ctx.createGain();
    const A = ctx.createBiquadFilter(); A.type = "bandpass"; A.frequency.value = fa; A.Q.value = 5;
    const B = ctx.createBiquadFilter(); B.type = "bandpass"; B.frequency.value = fb; B.Q.value = 6;
    const g = ctx.createGain();
    envHold(g.gain, t, 0.06, peak, Math.max(0.02, dur - 0.16), 0.1);
    mix.connect(A); mix.connect(B); A.connect(g); B.connect(g); g.connect(dest);
    for (let i = 0; i < 5; i++) {
      const o = ctx.createOscillator();
      o.type = "sawtooth";
      o.frequency.setValueAtTime(f * jit(0.012), t);
      if (f1 && f1 !== f) o.frequency.exponentialRampToValueAtTime(f1 * jit(0.012), t + dur);
      o.detune.value = (i - 2) * 9;
      o.connect(mix);
      o.start(t);
      kit.track(o, t + dur + 0.1);
    }
    noise(g, t, dur, 0.25, { freq: fa, Q: 3, attack: 0.05, buf: "pink" }); // souffle
  }
  // suite de notes [décalage s, note MIDI, durée s]
  function notes(dest, t, seq, type, peak) {
    for (const [at, midi, dur] of seq) tone(dest, type, 440 * 2 ** ((midi - 69) / 12), 0, t + at, dur, peak, { attack: 0.006 });
  }
  function whistleBlast(dest, t, dur, peak = 0.22) {
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.value = 2950 * jit(0.01);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 26;
    const lg = ctx.createGain(); lg.gain.value = 110;
    lfo.connect(lg); lg.connect(o.frequency);
    const trem = ctx.createGain(); trem.gain.value = 0.75;
    const tl = ctx.createGain(); tl.gain.value = 0.25;
    lfo.connect(tl); tl.connect(trem.gain);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.02);
    g.gain.setValueAtTime(peak, t + Math.max(0.03, dur - 0.05));
    g.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(trem); trem.connect(g); g.connect(dest);
    o.start(t); lfo.start(t);
    kit.track(o, t + dur + 0.05);
    kit.track(lfo, t + dur + 0.05);
    noise(dest, t, dur, peak * 0.25, { freq: 3000, Q: 6, attack: 0.02 });
  }
  function horn(dest, t, dur, peak = 0.16) {
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass"; lp.frequency.value = 1500; lp.Q.value = 0.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.08);
    g.gain.setValueAtTime(peak, t + Math.max(0.09, dur - 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    lp.connect(g); g.connect(dest);
    for (const f of [220, 277.18, 329.63, 110]) {
      const o = ctx.createOscillator();
      o.type = "sawtooth";
      o.frequency.setValueAtTime(f * 0.97, t);
      o.frequency.linearRampToValueAtTime(f, t + 0.12);
      o.connect(lp);
      o.start(t);
      kit.track(o, t + dur + 0.05);
    }
  }
  // toucher de balle léger (base des gestes techniques)
  const touch = (dest, t, k = 1) => { tone(dest, "sine", 230 * jit(0.05), 120, t, 0.05, 0.25 * k); noise(dest, t, 0.018, 0.08 * k, { freq: 2400, Q: 1.2 }); };
  const swish = (dest, t, f0, f1, dur, peak) => noise(dest, t, dur, peak, { freq: f0, f1, Q: 1.6, attack: Math.min(0.05, dur / 3), buf: "pink" });

  function glass(dest, t, k) {
    tone(dest, "sine", 90 * jit(0.04), 60, t, 0.1, 0.4 * k);
    noise(dest, t, 0.03, 0.25 * k, { freq: 1800, Q: 1.5 });
    modal(dest, t, 1200 * jit(0.03), [1, 2.9 / 1.2], [0.12, 0.09], [0.12 * k, 0.08 * k]);
  }

  const PU = {
    shot(d, t) {
      const o = ctx.createOscillator(); o.type = "sawtooth";
      o.frequency.setValueAtTime(160, t); o.frequency.exponentialRampToValueAtTime(900, t + 0.3);
      const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.Q.value = 8;
      f.frequency.setValueAtTime(400, t); f.frequency.exponentialRampToValueAtTime(3000, t + 0.3);
      const g = ctx.createGain(); env(g.gain, t, 0.03, 0.13, 0.32);
      o.connect(f); f.connect(g); g.connect(d); o.start(t); kit.track(o, t + 0.4);
      modal(d, t + 0.28, 1760, [1, 2.76, 5.4], [0.5, 0.25, 0.12], [0.1, 0.05, 0.025]);
    },
    pass(d, t) { [1318.5, 1661.2, 1975.5, 2637].forEach((f, i) => { tone(d, "sine", f, 0, t + i * 0.055, 0.25, 0.09, { attack: 0.002 }); tone(d, "sine", f * 2.76, 0, t + i * 0.055, 0.12, 0.025, { attack: 0.002 }); }); },
    shield(d, t) {
      const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 600;
      const g = ctx.createGain(); envHold(g.gain, t, 0.08, 0.09, 0.45, 0.3); lp.connect(g); g.connect(d);
      for (const dt of [-14, 0, 14]) { const o = ctx.createOscillator(); o.type = "sawtooth"; o.frequency.value = 110; o.detune.value = dt; o.connect(lp); o.start(t); kit.track(o, t + 0.9); }
      tone(d, "sine", 220, 0, t, 0.6, 0.06, { attack: 0.06 });
    },
    move(d, t) { swish(d, t, 600, 2500, 0.35, 0.16); tone(d, "sine", 300, 900, t + 0.05, 0.3, 0.08, { attack: 0.02 }); },
    team(d, t) {
      const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 2200;
      const g = ctx.createGain(); envHold(g.gain, t, 0.12, 0.06, 0.5, 0.4); lp.connect(g); g.connect(d);
      for (const f of [220, 277.18, 329.63, 440]) { const o = ctx.createOscillator(); o.type = "triangle"; o.frequency.value = f; o.connect(lp); o.start(t); kit.track(o, t + 1.1); }
    },
    slowAura(d, t) {
      const o = ctx.createOscillator(); o.type = "sawtooth";
      o.frequency.setValueAtTime(600, t); o.frequency.exponentialRampToValueAtTime(110, t + 0.6);
      const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 1500;
      const g = ctx.createGain(); env(g.gain, t, 0.02, 0.1, 0.62); o.connect(lp); lp.connect(g); g.connect(d); o.start(t); kit.track(o, t + 0.7);
      tone(d, "sine", 400, 80, t, 0.6, 0.1);
    },
    magnet(d, t) {
      const o = ctx.createOscillator(); o.type = "sine"; o.frequency.value = 140;
      const am = ctx.createGain(); am.gain.value = 0.4;
      const lfo = ctx.createOscillator(); lfo.frequency.value = 12; const lg = ctx.createGain(); lg.gain.value = 0.6;
      lfo.connect(lg); lg.connect(am.gain);
      const g = ctx.createGain(); envHold(g.gain, t, 0.05, 0.3, 0.45, 0.2);
      o.connect(am); am.connect(g); g.connect(d); o.start(t); lfo.start(t); kit.track(o, t + 0.75); kit.track(lfo, t + 0.75);
      tone(d, "sine", 280, 0, t, 0.6, 0.04, { attack: 0.05 });
    },
    ballGlue(d, t) { tone(d, "sine", 300, 1400, t, 0.08, 0.2, { attack: 0.002 }); noise(d, t, 0.03, 0.06, { type: "highpass", freq: 2000 }); },
    freeze(d, t) {
      for (let i = 0; i < 10; i++) noise(d, t + R() * 0.5, 0.004, 0.12 + R() * 0.1, { type: "highpass", freq: 5000, attack: 0.0008 });
      modal(d, t, 2093, [1, 2.76, 5.4], [0.8, 0.4, 0.2], [0.07, 0.035, 0.02]);
    },
    shockwave(d, t) { tone(d, "sine", 70, 40, t, 0.6, 0.7, { attack: 0.005 }); noise(d, t, 0.4, 0.35, { type: "lowpass", freq: 1200, f1: 200, Q: 0.7, buf: "brown" }); },
    generic(d, t) {
      const o = ctx.createOscillator(); o.type = "sawtooth";
      o.frequency.setValueAtTime(180, t); o.frequency.exponentialRampToValueAtTime(1400, t + 0.38);
      const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.Q.value = 9;
      f.frequency.setValueAtTime(400, t); f.frequency.exponentialRampToValueAtTime(5000, t + 0.38);
      const g = ctx.createGain(); env(g.gain, t, 0.03, 0.14, 0.4);
      o.connect(f); f.connect(g); g.connect(d); o.start(t); kit.track(o, t + 0.5);
      [880, 1108.73, 1318.51, 1760].forEach((fr, i) => tone(d, "triangle", fr, fr, t + 0.2 + i * 0.065, 0.16, 0.13));
    },
  };

  const SKILL = {
    cut(d, t) { touch(d, t); tone(d, "sine", 1800, 2400, t + 0.01, 0.06, 0.12, { attack: 0.003 }); noise(d, t + 0.01, 0.04, 0.06, { type: "highpass", freq: 3000 }); },
    feint(d, t) { swish(d, t, 700, 1400, 0.18, 0.12); },
    roulette(d, t) { touch(d, t, 0.8); swish(d, t, 500, 1800, 0.22, 0.14); swish(d, t + 0.22, 1800, 500, 0.23, 0.12); touch(d, t + 0.42, 0.7); },
    stepover(d, t) { swish(d, t, 900, 1800, 0.09, 0.11); swish(d, t + 0.14, 900, 1800, 0.09, 0.1); },
    nutmeg(d, t) { touch(d, t); noise(d, t + 0.03, 0.4, 0.18, { freq: 250, Q: 1.5, attack: 0.02, buf: "brown" }); },
    wallpass(d, t) { touch(d, t); glass(d, t + 0.12, 0.5); noise(d, t + 0.3, 0.3, 0.12, { type: "lowpass", freq: 350, attack: 0.02, buf: "brown" }); },
    wallkick(d, t) { tone(d, "sine", 1800, 2400, t, 0.06, 0.12, { attack: 0.003 }); glass(d, t + 0.05, 0.7); },
  };

  const V = {
    kick(t, o, d) {
      const p = c01(o.power, 0.7), j = jit(0.06);
      if (p < 0.4) { // intérieur du pied : corps plus sourd, clic à 1,2 kHz
        tone(d, "sine", 180 * j, 70, t, 0.09, 0.45 + p * 0.3);
        noise(d, t, 0.025, 0.18 + p * 0.2, { freq: 1200, Q: 1.1 });
      } else { // coup de cou-de-pied
        tone(d, "sine", (170 + p * 40) * j, 45, t, 0.13 + p * 0.06, 0.55 + p * 0.45);
        noise(d, t, 0.035, 0.25 + p * 0.3, { freq: 1800, Q: 0.9 });
      }
      noise(d, t, 0.004, 0.3 + p * 0.25, { type: "highpass", freq: 4000, Q: 0.7, attack: 0.0008 }); // transitoire
      if (p > 0.6) noise(d, t + 0.01, 0.22, 0.12 * p, { type: "highpass", freq: 900, f1: 3500, Q: 0.5, attack: 0.03 });
    },
    pass(t, o, d) {
      const j = jit(0.06);
      tone(d, "sine", 240 * j, 110, t, 0.08, 0.35);
      noise(d, t, 0.025, 0.13, { freq: 2600, Q: 1.2 });
      noise(d, t, 0.003, 0.15, { type: "highpass", freq: 4000, attack: 0.0008 });
    },
    trap(t, o, d) { tone(d, "sine", 200 * jit(0.05), 120, t, 0.04, 0.3); noise(d, t, 0.03, 0.12, { type: "lowpass", freq: 900 }); },
    bounce(t, o, d) {
      const k = c01(o.k, 0.5); if (k < 0.03) return;
      tone(d, "sine", 120, 55, t, 0.08, 0.35 * k);
      noise(d, t, 0.02, 0.08 * k, { type: "highpass", freq: 2200, Q: 0.7 });
    },
    glass(t, o, d) { const k = c01(o.k, 0.5); if (k < 0.03) return; glass(d, t, k); },
    post(t, o, d) {
      const f0 = (o.bar ? 520 * 0.85 : 520) * jit(0.02);
      modal(d, t, f0, [1, 2.76, 5.4, 8.93], [0.9, 0.5, 0.3, 0.15], [0.22, 0.14, 0.09, 0.05]);
      noise(d, t, 0.015, 0.3, { freq: 3000, Q: 0.8, attack: 0.001 });
      tone(d, "sine", 140, 70, t, 0.06, 0.25);
    },
    net(t, o, d) {
      const am = ctx.createGain(); am.gain.value = 0.85;
      const lfo = ctx.createOscillator(); lfo.frequency.value = 30; const lg = ctx.createGain(); lg.gain.value = 0.15;
      lfo.connect(lg); lg.connect(am.gain); am.connect(d); lfo.start(t); kit.track(lfo, t + 0.45);
      noise(am, t, 0.35, 0.22 * c01(o.k, 1), { type: "lowpass", freq: 3000, f1: 600, Q: 0.7, attack: 0.01 });
    },
    tackle(t, o, d) {
      if (o.kind === "slide") {
        noise(d, t, 0.38, 0.32, { freq: 420, f1: 180, Q: 0.8, attack: 0.02, buf: "pink" });
        tone(d, "sine", 95, 45, t + 0.05, 0.15, 0.4);
        noise(d, t + 0.04, 0.15, 0.12, { type: "highpass", freq: 2500, Q: 0.6 });
      } else if (o.kind === "poke") {
        tone(d, "sine", 260, 140, t, 0.05, 0.3);
        noise(d, t, 0.02, 0.15, { freq: 1500, Q: 1 });
        tone(d, "sine", 110, 60, t + 0.01, 0.08, 0.25);
      } else if (o.kind === "press") {
        tone(d, "sine", 85, 45, t, 0.18, 0.5);
        noise(d, t, 0.12, 0.25, { type: "lowpass", freq: 600 });
        noise(d, t + 0.02, 0.1, 0.1, { freq: 380, f1: 220, Q: 0.8 });
      } else {
        noise(d, t, 0.22, 0.35, { freq: 380, f1: 200, Q: 0.8, attack: 0.01 });
        tone(d, "sine", 95, 45, t, 0.15, 0.45);
        noise(d, t + 0.02, 0.12, 0.12, { type: "highpass", freq: 2500, Q: 0.6 });
      }
    },
    save(t, o, d) {
      if (o.kind === "parry") { // poing : impact puis souffle
        tone(d, "sine", 120, 50, t, 0.1, 0.6);
        noise(d, t, 0.05, 0.35, { freq: 900, Q: 0.6 });
        noise(d, t + 0.03, 0.18, 0.1, { type: "highpass", freq: 1500, f1: 600, Q: 0.5, attack: 0.02 });
      } else { // gants : claque nette + tissu
        noise(d, t, 0.045, o.kind === "catch" ? 0.45 : 0.35, { freq: 1200, Q: 0.7 });
        tone(d, "sine", 150, 60, t, 0.14, 0.55);
        noise(d, t + 0.02, 0.1, 0.2, { type: "lowpass", freq: 600, buf: "pink" });
      }
    },
    skill(t, o, d) {
      (SKILL[o.move] || ((dd, tt) => touch(dd, tt)))(d, t);
      if (o.ok === false) noise(d, t + 0.05, 0.12, 0.2, { freq: 300, Q: 0.8 }); // raté : frottement sourd
    },
    powerUp(t, o, d) { PU[puFamily(o.effect)](d, t); },
    whistle(t, o, d) {
      const seq = WHISTLES[o.kind] || WHISTLES.start;
      for (const [at, dur, peak] of seq) whistleBlast(d, t + at, dur, peak);
    },
    goal(t, o, d) { horn(d, t, 0.45); horn(d, t + 0.55, 1.5); },
    horn(t, o, d) { horn(d, t, typeof o.dur === "number" && o.dur > 0.2 && o.dur < 4 ? o.dur : 1); },
    "ui.click"(t, o, d) { tone(d, "sine", 1600, 1150, t, 0.035, 0.14, { attack: 0.002 }); },
    "ui.hover"(t, o, d) { tone(d, "sine", 2400, 2200, t, 0.018, 0.05, { attack: 0.002 }); },
    "ui.confirm"(t, o, d) { tone(d, "triangle", 880, 0, t, 0.06, 0.1, { attack: 0.002 }); tone(d, "triangle", 1320, 0, t + 0.07, 0.1, 0.1, { attack: 0.002 }); },
    "ui.back"(t, o, d) { tone(d, "triangle", 1100, 0, t, 0.06, 0.09, { attack: 0.002 }); tone(d, "triangle", 740, 0, t + 0.07, 0.09, 0.09, { attack: 0.002 }); },
    "ui.toggle"(t, o, d) { tone(d, "sine", 1300, 0, t, 0.025, 0.08, { attack: 0.002 }); tone(d, "sine", o.on === false ? 1100 : 1700, 0, t + 0.03, 0.03, 0.08, { attack: 0.002 }); },
    "ui.error"(t, o, d) { tone(d, "square", 196, 180, t, 0.12, 0.05); tone(d, "square", 185, 170, t + 0.15, 0.14, 0.05); },
    // ── foule (ponctuel) ──
    "crowd.swell"(t, o, d) { noise(d, t, 1.4, 0.2, { freq: 300, f1: 650, Q: 3, attack: 0.8, buf: "pink" }); noise(d, t, 1.4, 0.1, { freq: 800, f1: 1300, Q: 3, attack: 0.8, buf: "pink" }); },
    "crowd.roar"(t, o, d) {
      noise(d, t + 0.05, 3.4, 0.5, { freq: 650, Q: 0.5, attack: 0.3, buf: "pink" });
      noise(d, t + 0.1, 3.0, 0.28, { freq: 1700, Q: 0.9, attack: 0.35, buf: "pink" });
      noise(d, t + 0.15, 2.6, 0.16, { freq: 3200, Q: 1.2, attack: 0.4, buf: "pink" });
      noise(d, t + 0.1, 2.8, 0.2, { freq: 800, Q: 4, attack: 0.25, buf: "pink" }); // « aaah » (formant /a/)
      noise(d, t + 0.1, 2.8, 0.12, { freq: 1200, Q: 4, attack: 0.25, buf: "pink" });
    },
    "crowd.ooh"(t, o, d) { noise(d, t, 1.1, 0.28, { freq: 320, f1: 520, Q: 4, attack: 0.2, buf: "pink" }); noise(d, t, 1.1, 0.14, { freq: 750, f1: 950, Q: 4, attack: 0.2, buf: "pink" }); },
    "crowd.aww"(t, o, d) { noise(d, t, 1.4, 0.26, { freq: 700, f1: 380, Q: 3.5, attack: 0.15, buf: "pink" }); noise(d, t, 1.4, 0.12, { freq: 1200, f1: 760, Q: 4, attack: 0.15, buf: "pink" }); },
    "crowd.boo"(t, o, d) {
      noise(d, t, 2, 0.3, { freq: 250, Q: 3, attack: 0.4, buf: "pink" });
      noise(d, t, 2, 0.15, { freq: 560, Q: 4, attack: 0.4, buf: "pink" });
      const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 420;
      const hg = ctx.createGain(); envHold(hg.gain, t, 0.4, 0.05, 1.2, 0.5); lp.connect(hg); hg.connect(d);
      for (let i = 0; i < 5; i++) { const s = ctx.createOscillator(); s.type = "sawtooth"; s.frequency.setValueAtTime(105 + R() * 45, t); s.frequency.linearRampToValueAtTime(95 + R() * 35, t + 2); s.connect(lp); s.start(t); kit.track(s, t + 2.2); }
    },
    "crowd.whistles"(t, o, d) { sample(d, t, "whistles", 0.35, { attack: 0.05 }); },
    "crowd.claps"(t, o, d) { sample(d, t, "claps", 0.5, { attack: 0.005 }); },
    "crowd.drum"(t, o, d) { sample(d, t, "drum", 0.5, { attack: 0.005 }); },
    "crowd.applause"(t, o, d) { sample(d, t, "applause", 0.45, { attack: 0.2 }); },
    "crowd.chant"(t, o, d) { // motif générique « oh-oh-oh » (aucune mélodie connue), deux fois
      const base = 196, notes = [[0, 0.35], [0, 0.35], [3, 0.7], [0, 0.35], [-2, 0.9]];
      let at = t;
      for (let rep = 0; rep < 2; rep++) for (const [semi, dur] of notes) { const f = base * 2 ** (semi / 12); sung(d, at, dur, f, 0, [500, 900], 0.07); at += dur + 0.05; }
    },
    "crowd.ole"(t, o, d) { sung(d, t, 0.35, 220, 0, [500, 900], 0.09); sung(d, t + 0.38, 0.75, 294, 277, [400, 2000], 0.09); },
    // ── musique de repli ──
    // nappe : une phrase de 8 s par appel (la, fa, do, sol), dents de scie désaccordées sous un passe-bas doux
    "music.pad"(t, o, d) {
      const CH = [[220, 261.63, 329.63, 392], [174.61, 220, 261.63, 349.23], [130.81, 196, 261.63, 329.63], [196, 246.94, 293.66, 392]];
      const ch = CH[Math.abs(Math.trunc(Number(o.step) || 0)) % CH.length], dur = 8;
      const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 900; lp.Q.value = 0.5;
      const g = ctx.createGain(); envHold(g.gain, t, 1.6, 0.045, dur - 3.2, 1.6);
      lp.connect(g); g.connect(d);
      for (const f of ch) for (const det of [-7, 7]) { const x = ctx.createOscillator(); x.type = "sawtooth"; x.frequency.value = f; x.detune.value = det; x.connect(lp); x.start(t); kit.track(x, t + dur + 0.05); }
    },
    "music.win"(t, o, d) { notes(d, t, [[0, 72, 0.1], [0.1, 76, 0.1], [0.2, 79, 0.1], [0.3, 84, 0.7]], "triangle", 0.16); notes(d, t + 0.3, [[0, 76, 0.7], [0, 79, 0.7]], "sine", 0.05); },
    "music.lose"(t, o, d) { notes(d, t, [[0, 67, 0.28], [0.32, 66, 0.28], [0.64, 65, 0.28], [0.96, 64, 0.8]], "triangle", 0.14); },
    "music.draw"(t, o, d) { notes(d, t, [[0, 72, 0.22], [0.24, 79, 0.7]], "triangle", 0.14); notes(d, t + 0.24, [[0, 72, 0.7]], "sine", 0.05); },
    "music.levelup"(t, o, d) { notes(d, t, [[0, 74, 0.08], [0.08, 76, 0.08], [0.16, 78, 0.08], [0.24, 79, 0.08], [0.32, 86, 0.55]], "triangle", 0.15); modal(d, t + 0.32, 2349.3, [1, 2.76], [0.5, 0.25], [0.04, 0.02]); },
  };
  return V;
}
