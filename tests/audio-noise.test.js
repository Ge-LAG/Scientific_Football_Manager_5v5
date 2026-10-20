// W-058 A2 / §4a.4 : signaux procéduraux purs — lits de bruit rose/brun de 8 s sans boucle audible ni clic au
// raccord, réponse impulsionnelle de stade, sons de foule pré-rendus (applaudissements « 3-2 », sifflets, tambour).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mulberry32, whiteNoise, pinkNoise, brownNoise, seamlessLoop, noiseBed, impulseResponse,
  renderClaps, renderApplause, renderFanWhistles, renderDrum, CLAP_PATTERN,
} from "../src/audio/noise.js";

const SR = 8000;
const rms = (a, from = 0, to = a.length) => { let s = 0; for (let i = from; i < to; i++) s += a[i] * a[i]; return Math.sqrt(s / Math.max(1, to - from)); };
const peak = a => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
// part de l'énergie dans les hautes fréquences : énergie de la dérivée / énergie du signal (≈ 2 pour un bruit blanc)
const tilt = a => { let d = 0, e = 0; for (let i = 1; i < a.length; i++) { d += (a[i] - a[i - 1]) ** 2; e += a[i] * a[i]; } return d / e; };
const corr = (a, lag, n) => { let ab = 0, aa = 0, bb = 0; for (let i = 0; i < n; i++) { ab += a[i] * a[i + lag]; aa += a[i] ** 2; bb += a[i + lag] ** 2; } return ab / Math.sqrt(aa * bb); };

test("bruits blanc, rose, brun : pente spectrale décroissante, valeurs finies, reproductibles avec une graine", () => {
  const n = 40000;
  const w = whiteNoise(n, mulberry32(1)), p = pinkNoise(n, mulberry32(1)), b = brownNoise(n, mulberry32(1));
  assert.ok(tilt(w) > 1.6, "blanc ≈ 2");
  assert.ok(tilt(p) < tilt(w) * 0.6, "rose plus sombre que blanc");
  assert.ok(tilt(b) < tilt(p) * 0.2, "brun plus sombre que rose");
  for (const a of [w, p, b]) assert.ok(a.every(Number.isFinite));
  assert.deepEqual(pinkNoise(64, mulberry32(9)), pinkNoise(64, mulberry32(9)));
});

test("boucle sans raccord : l'échantillon 0 prolonge le dernier (aucun clic), niveau constant dans le fondu", () => {
  const len = 16000, fade = 2000;
  const raw = brownNoise(len + fade, mulberry32(3));
  const loop = seamlessLoop(raw, len, fade);
  assert.equal(loop.length, len);
  let maxStep = 0;
  for (let i = 1; i < len; i++) maxStep = Math.max(maxStep, Math.abs(loop[i] - loop[i - 1]));
  assert.ok(Math.abs(loop[0] - loop[len - 1]) <= maxStep, "saut au raccord pas plus grand qu'un pas ordinaire");
  assert.equal(loop[0], raw[len], "continuité exacte");
  // fondu à puissance constante : pas de creux de niveau au début de la boucle
  assert.ok(rms(loop, 0, fade) > rms(loop, fade, 2 * fade) * 0.5);
});

test("lits de foule de 8 s stéréo : canaux décorrélés et aucune périodicité de 2 s (l'ancien tampon bouclait toutes les 2 s)", () => {
  const [l, r] = noiseBed("pink", { sampleRate: SR, seconds: 8, channels: 2, rng: mulberry32(5) });
  assert.equal(l.length, 8 * SR); assert.equal(r.length, 8 * SR);
  assert.ok(peak(l) <= 0.9 + 1e-6 && peak(l) > 0.85);
  assert.ok(Math.abs(corr(l, 0, 2 * SR) - 1) < 1e-9);
  assert.ok(Math.abs(corr(l, 2 * SR, 4 * SR)) < 0.15, "pas de répétition à 2 s");
  let lr = 0, ll = 0, rr = 0; for (let i = 0; i < l.length; i++) { lr += l[i] * r[i]; ll += l[i] ** 2; rr += r[i] ** 2; }
  assert.ok(Math.abs(lr / Math.sqrt(ll * rr)) < 0.2, "stéréo décorrélée");
  const [bm] = noiseBed("brown", { sampleRate: SR, seconds: 8, channels: 1, rng: mulberry32(6) });
  assert.equal(bm.length, 8 * SR);
});

test("réponse impulsionnelle de stade : pré-délai muet, décroissance exponentielle, deux canaux, plus courte en qualité basse", () => {
  const ir = impulseResponse({ sampleRate: SR, duration: 2.2, preDelay: 0.035, rng: mulberry32(2) });
  assert.equal(ir.length, 2);
  const pre = Math.round(SR * 0.035);
  assert.equal(ir[0].length, pre + Math.round(SR * 2.2));
  assert.equal(rms(ir[0], 0, pre), 0, "pré-délai silencieux");
  const n = ir[0].length, head = rms(ir[0], pre, pre + SR * 0.2), tail = rms(ir[0], n - SR * 0.2, n);
  assert.ok(tail < head / 100, `queue à -40 dB ou moins (${(20 * Math.log10(tail / head)).toFixed(1)} dB)`);
  assert.ok(peak(ir[0]) <= 0.9 + 1e-6 && ir.every(c => c.every(Number.isFinite)));
  assert.notDeepEqual(ir[0].slice(pre, pre + 200), ir[1].slice(pre, pre + 200));
  const low = impulseResponse({ sampleRate: SR, duration: 1.2, rng: mulberry32(2) });
  assert.ok(low[0].length < ir[0].length);
});

test("applaudissements rythmés « 3-2 » : impulsions alignées sur le motif, silence entre les groupes", () => {
  const bar = 1.6, claps = renderClaps({ sampleRate: SR, clappers: 12, bars: 2, bar, rng: mulberry32(4) });
  assert.ok(peak(claps) > 0.5 && claps.every(Number.isFinite));
  const at = s => rms(claps, Math.round((s - 0.01) * SR), Math.round((s + 0.05) * SR));
  for (const p of CLAP_PATTERN) assert.ok(at(0.03 + p) > 0.05, `clap à ${p}s`);
  const gap = rms(claps, Math.round(0.6 * SR), Math.round(0.85 * SR)); // entre « 3 » et « 2 »
  assert.ok(gap < at(0.03) / 10, "pause du motif");
});

test("applaudissements nourris, sifflets de supporters et tambour : non vides, finis, bornés", () => {
  const ap = renderApplause({ sampleRate: SR, seconds: 3, clappers: 16, rng: mulberry32(8) });
  assert.equal(ap.length, 2);
  for (const c of ap) { assert.ok(peak(c) > 0.5 && peak(c) <= 0.85 + 1e-6); assert.ok(c.every(Number.isFinite)); }
  assert.ok(rms(ap[0], 0, 400) < rms(ap[0], SR, 2 * SR), "montée progressive");
  const wh = renderFanWhistles({ sampleRate: 16000, rng: mulberry32(8) });
  assert.ok(peak(wh) > 0.5 && wh.every(Number.isFinite));
  assert.ok(tilt(wh) > 0.5, "sifflets aigus (2,2-3,8 kHz)");
  const dr = renderDrum({ sampleRate: SR, beats: 4, bpm: 120, rng: mulberry32(8) });
  assert.ok(peak(dr) > 0.5 && dr.every(Number.isFinite));
  assert.ok(rms(dr, Math.round(0.02 * SR), Math.round(0.12 * SR)) > rms(dr, Math.round(0.4 * SR), Math.round(0.5 * SR)) * 3, "coups détachés");
});
