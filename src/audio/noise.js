// Génération procédurale de signaux (module pur, sans WebAudio) : bruits blanc / rose / brun en boucles sans
// raccord audible, réponse impulsionnelle de stade générée (réverbération), et sons de foule pré-rendus
// (applaudissements rythmés « 3-2 », applaudissements nourris, sifflets de supporters, grosse caisse).
// Tous les tableaux sont des Float32Array ; `rng` injectable pour des résultats reproductibles (tests).

export function mulberry32(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function normalize(buf, peak = 0.9) {
  let m = 0;
  for (let i = 0; i < buf.length; i++) { const a = Math.abs(buf[i]); if (a > m) m = a; }
  if (m > 0) { const k = peak / m; for (let i = 0; i < buf.length; i++) buf[i] *= k; }
  return buf;
}

export function whiteNoise(n, rng = Math.random) {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = rng() * 2 - 1;
  return out;
}

// Bruit rose (-3 dB/octave) : filtre de Paul Kellet (version « refined »).
export function pinkNoise(n, rng = Math.random) {
  const out = new Float32Array(n);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < n; i++) {
    const w = rng() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
    out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
    b6 = w * 0.115926;
  }
  return out;
}

// Bruit brun (-6 dB/octave) : intégration à fuite du bruit blanc.
export function brownNoise(n, rng = Math.random) {
  const out = new Float32Array(n);
  let last = 0;
  for (let i = 0; i < n; i++) {
    last = (last + 0.02 * (rng() * 2 - 1)) / 1.02;
    out[i] = last * 3.5;
  }
  return out;
}

const GEN = { white: whiteNoise, pink: pinkNoise, brown: brownNoise };

// Boucle sans raccord : on génère `length + fade` échantillons puis on fond (puissance constante) la fin
// excédentaire dans le début ; l'échantillon 0 prolonge exactement le dernier → aucun clic au bouclage.
export function seamlessLoop(raw, length, fade) {
  const f = Math.max(0, Math.min(fade, raw.length - length));
  const out = raw.slice(0, length);
  for (let i = 0; i < f; i++) {
    const a = (i / f) * Math.PI / 2;
    out[i] = raw[i] * Math.sin(a) + raw[length + i] * Math.cos(a);
  }
  return out;
}

// Lit de bruit en boucle (8 s par défaut, canaux décorrélés), normalisé.
export function noiseBed(kind = "pink", { sampleRate = 48000, seconds = 8, channels = 2, fade = 0.5, rng = Math.random } = {}) {
  const gen = GEN[kind] || pinkNoise;
  const len = Math.max(1, Math.round(sampleRate * seconds)), f = Math.round(sampleRate * fade);
  const chans = [];
  for (let c = 0; c < channels; c++) chans.push(normalize(seamlessLoop(gen(len + f, rng), len, f), 0.9));
  return chans;
}

// Réponse impulsionnelle de stade : pré-délai, quelques réflexions précoces, queue de bruit à décroissance
// exponentielle (-60 dB à `duration`) qui s'assombrit avec le temps ; deux canaux décorrélés.
export function impulseResponse({ sampleRate = 48000, duration = 2.2, preDelay = 0.035, rng = Math.random } = {}) {
  const pre = Math.round(sampleRate * preDelay), n = pre + Math.round(sampleRate * duration);
  const chans = [new Float32Array(n), new Float32Array(n)];
  for (const ch of chans) {
    let lp = 0;
    for (let i = pre; i < n; i++) {
      const t = (i - pre) / sampleRate;
      const env = Math.exp((-6.9 * t) / duration);
      const a = Math.min(0.9, 0.08 + (0.75 * t) / duration); // passe-bas de plus en plus fermé
      lp = lp * a + (rng() * 2 - 1) * (1 - a);
      ch[i] = lp * env;
    }
    // réflexions précoces (tribunes proches) entre 6 et 80 ms après le pré-délai
    for (let k = 0; k < 6; k++) {
      const at = pre + Math.round(sampleRate * (0.006 + rng() * 0.074));
      if (at < n) ch[at] += (rng() < 0.5 ? -1 : 1) * (0.35 + rng() * 0.4) * (1 - k / 8);
    }
    normalize(ch, 0.9);
  }
  return chans;
}

// Filtre passe-bande biquadratique (RBJ, gain de crête 0 dB) appliqué en place.
export function bandpass(buf, sampleRate, freq, Q = 1) {
  const w = (2 * Math.PI * Math.min(freq, sampleRate * 0.45)) / sampleRate, alpha = Math.sin(w) / (2 * Q), cos = Math.cos(w);
  const a0 = 1 + alpha, b0 = alpha / a0, b2 = -alpha / a0, a1 = (-2 * cos) / a0, a2 = (1 - alpha) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i], y = b0 * x + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y; buf[i] = y;
  }
  return buf;
}

// Un claquement de mains : 2-3 micro-impulsions de bruit filtré (1-2,5 kHz), ~8 ms, ajouté dans `out`.
function addClap(out, sampleRate, at, gain, freq, rng) {
  const n = Math.round(sampleRate * 0.012), burst = new Float32Array(n);
  const spikes = 2 + Math.floor(rng() * 2);
  for (let s = 0; s < spikes; s++) {
    const off = Math.round(sampleRate * (s * 0.0012 + rng() * 0.0006));
    for (let i = off; i < n; i++) burst[i] += (rng() * 2 - 1) * Math.exp(-(i - off) / (sampleRate * 0.0022)) * (s === spikes - 1 ? 1 : 0.6);
  }
  bandpass(burst, sampleRate, freq, 1.1);
  const start = Math.round(at * sampleRate);
  for (let i = 0; i < n && start + i < out.length; i++) if (start + i >= 0) out[start + i] += burst[i] * gain;
}

// Applaudissements rythmés « 3-2 » : N spectateurs, décalage ±15 ms, deux mesures.
export const CLAP_PATTERN = [0, 0.22, 0.44, 0.88, 1.1];
export function renderClaps({ sampleRate = 48000, clappers = 12, bars = 2, bar = 1.6, rng = Math.random } = {}) {
  const out = new Float32Array(Math.round(sampleRate * (bars * bar + 0.2)));
  for (let c = 0; c < clappers; c++) {
    const f = 1000 + rng() * 1500, g = 0.6 + rng() * 0.4;
    for (let b = 0; b < bars; b++) for (const p of CLAP_PATTERN) addClap(out, sampleRate, 0.03 + b * bar + p + (rng() * 2 - 1) * 0.015, g, f, rng);
  }
  return normalize(out, 0.9);
}

// Applaudissements nourris (sans rythme), stéréo, montée rapide puis extinction.
export function renderApplause({ sampleRate = 48000, seconds = 4, clappers = 28, rng = Math.random } = {}) {
  const chans = [new Float32Array(Math.round(sampleRate * seconds)), new Float32Array(Math.round(sampleRate * seconds))];
  for (let c = 0; c < clappers; c++) {
    const rate = 3 + rng() * 2.5, f = 900 + rng() * 1700, side = rng(), g = 0.5 + rng() * 0.5;
    let t = rng() * 0.25;
    while (t < seconds - 0.05) {
      const env = Math.min(1, t / 0.3) * Math.min(1, (seconds - t) / (seconds * 0.45));
      addClap(chans[0], sampleRate, t, g * env * (1 - side * 0.7), f, rng);
      addClap(chans[1], sampleRate, t, g * env * (0.3 + side * 0.7), f, rng);
      t += (1 / rate) * (0.85 + rng() * 0.3);
    }
  }
  for (const ch of chans) normalize(ch, 0.85);
  return chans;
}

// Sifflets de supporters : 8 sinusoïdes 2,2-3,8 kHz, glissandos et vibratos aléatoires, départs décalés.
export function renderFanWhistles({ sampleRate = 48000, voices = 8, seconds = 2, rng = Math.random } = {}) {
  const out = new Float32Array(Math.round(sampleRate * seconds));
  for (let v = 0; v < voices; v++) {
    const f0 = 2200 + rng() * 1600, glide = (rng() * 2 - 1) * 0.15, vib = 5 + rng() * 2, depth = 0.01 + rng() * 0.015;
    const start = rng() * 0.4, dur = 1 + rng() * (seconds - 1.2), g = 0.5 + rng() * 0.5;
    const s0 = Math.round(start * sampleRate), n = Math.round(dur * sampleRate);
    let ph = 0;
    for (let i = 0; i < n && s0 + i < out.length; i++) {
      const t = i / sampleRate, k = t / dur;
      const f = f0 * (1 + glide * k) * (1 + depth * Math.sin(2 * Math.PI * vib * t));
      ph += (2 * Math.PI * f) / sampleRate;
      const env = Math.min(1, t / 0.04) * Math.min(1, (dur - t) / 0.08);
      out[s0 + i] += Math.sin(ph) * env * g;
    }
  }
  return normalize(out, 0.8);
}

// Grosse caisse de tribune : ~2 coups/s, accent sur le premier de chaque mesure.
export function renderDrum({ sampleRate = 48000, beats = 8, bpm = 120, rng = Math.random } = {}) {
  const step = 60 / bpm, out = new Float32Array(Math.round(sampleRate * (beats * step + 0.5)));
  for (let b = 0; b < beats; b++) {
    const s0 = Math.round((0.02 + b * step + (rng() * 2 - 1) * 0.008) * sampleRate), acc = b % 4 === 0 ? 1 : 0.7;
    let ph = 0;
    const n = Math.round(sampleRate * 0.35);
    for (let i = 0; i < n && s0 + i < out.length; i++) {
      const t = i / sampleRate, f = 55 + 40 * Math.exp(-t / 0.03);
      ph += (2 * Math.PI * f) / sampleRate;
      out[s0 + i] += (Math.sin(ph) * Math.exp(-t / 0.12) + (rng() * 2 - 1) * Math.exp(-t / 0.006) * 0.25) * acc;
    }
  }
  return normalize(out, 0.9);
}

// ── Tampons générés par le moteur (engine.js) ───────────────────────────────────────────────────────────────
// Chacun a sa propre fréquence d'échantillonnage, choisie d'après son contenu utile (le contexte rééchantillonne à
// la lecture) : bruit rose filtré ≤ 3,2 kHz → 16 kHz ; bruit brun passe-bas ≤ 1,2 kHz → 8 kHz ; transitoires du
// bruit blanc (passe-haut 3-5 kHz) → 24 kHz ; claquements 0,9-2,6 kHz, sifflets ≤ 4,4 kHz, grosse caisse → 16 kHz.
// Mémoire résidente et temps de calcul ÷ 3 environ par rapport à 48 kHz. La réponse impulsionnelle de la
// réverbération (ConvolverNode) doit, elle, avoir la fréquence du contexte : elle n'est pas dans cette table.
export const GENERATED = Object.freeze({
  pink: Object.freeze({ rate: 16000 }),
  brown: Object.freeze({ rate: 8000 }),
  white: Object.freeze({ rate: 24000 }),
  applause: Object.freeze({ rate: 16000 }),
  claps: Object.freeze({ rate: 16000 }),
  whistles: Object.freeze({ rate: 16000 }),
  drum: Object.freeze({ rate: 16000 }),
});
export const GENERATED_NAMES = Object.freeze(Object.keys(GENERATED));
// durée de la réponse impulsionnelle selon la qualité (s)
export const IR_SECONDS = Object.freeze({ std: 2.2, low: 1.2 });

// name → { rate, chans: Float32Array[] } ; nom inconnu : bruit blanc
export function renderGenerated(name, { rng = Math.random } = {}) {
  const spec = GENERATED[name] || GENERATED.white, sampleRate = spec.rate;
  let chans;
  if (name === "pink" || name === "brown") chans = noiseBed(name, { sampleRate, seconds: 8, channels: 2, rng });
  else if (name === "claps") chans = [renderClaps({ sampleRate, rng })];
  else if (name === "applause") chans = renderApplause({ sampleRate, rng });
  else if (name === "whistles") chans = [renderFanWhistles({ sampleRate, rng })];
  else if (name === "drum") chans = [renderDrum({ sampleRate, rng })];
  else chans = [whiteNoise(Math.round(sampleRate * 2), rng)];
  return { rate: sampleRate, chans };
}
// octets résidents (float32) d'un rendu
export const pcmBytes = chans => chans.reduce((a, c) => a + c.length * 4, 0);
