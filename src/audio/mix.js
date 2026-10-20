// Mixage audio (module pur, testable sous Node) : courbes des curseurs en décibels, cibles de gain des bus
// (sourdine, atténuation sous la voix, étouffement du menu pause, mode réduit), volume de la synthèse vocale,
// panoramique stéréo et atténuation selon la position dans l'espace caméra.

export const BUSES = ["music", "sfx", "crowd", "ui", "voice"];
// volumes par défaut des bus (curseurs 0..1) ; `settings.volume` reste le volume général (sans migration)
export const DEFAULT_AUDIO = Object.freeze({ music: 0.5, sfx: 0.9, crowd: 0.8, ui: 0.6, voice: 0.9 });
export const DEFAULT_MASTER = 0.7;

// Courbes : un curseur à 0 coupe ; sinon décibels linéaires (pas égaux = écarts de volume perçus égaux).
// Général : -40 dB..0 dB + 10 dB de gain de compensation avant le limiteur (le défaut 0,7 ≈ -2 dB, proche de
// l'ancien réglage linéaire à 0,7 ≈ -3 dB). Bus : -30 dB..0 dB.
export const MASTER_RANGE_DB = 40, MASTER_TRIM_DB = 10, BUS_RANGE_DB = 30;
// atténuation sous la voix (commentaire), menu pause (passe-bas + -6 dB), mode audio réduit (-4 dB de crête)
export const DUCK = Object.freeze({ crowd: 0.55, sfx: 0.8, music: 0.35 });
export const MUFFLE = Object.freeze({ hz: 900, db: -6, openHz: 20000 });
// ralenti (replay) : rendu « télé », bande passante réduite et un peu plus bas (le menu pause l'emporte)
export const TV = Object.freeze({ hz: 3200, db: -3 });
export const REDUCED_DB = -4;

const has = (o, k) => o != null && typeof o === "object" && Object.prototype.hasOwnProperty.call(o, k);
const own = (o, k) => (has(o, k) ? o[k] : undefined);
export const num01 = (v, d) => (typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : d);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export const dbToGain = db => (db === -Infinity ? 0 : 10 ** (db / 20));
export const gainToDb = g => (g > 0 ? 20 * Math.log10(g) : -Infinity);
export function sliderToDb(v, rangeDb = BUS_RANGE_DB) {
  const x = num01(v, 0);
  return x <= 0 ? -Infinity : -rangeDb * (1 - x);
}
export const sliderToGain = (v, rangeDb = BUS_RANGE_DB) => dbToGain(sliderToDb(v, rangeDb));
export function masterGain(v) {
  const db = sliderToDb(v, MASTER_RANGE_DB);
  return db === -Infinity ? 0 : dbToGain(db + MASTER_TRIM_DB);
}

// Réglages persistés (ll.settings) → mixage. Valeurs invalides ou hostiles : défauts (rétrocompatible).
export function settingsToMix(s) {
  const a = has(s, "audio") && s.audio && typeof s.audio === "object" ? s.audio : null;
  const mix = { master: num01(own(s, "volume"), DEFAULT_MASTER) };
  for (const k of BUSES) mix[k] = num01(own(a, k), DEFAULT_AUDIO[k]);
  return { mix, muted: own(s, "muted") === true, muteWhenHidden: own(s, "muteWhenHidden") !== false };
}

// Mode audio réduit : choix explicite (true/false), sinon suit les effets réduits (null / absent).
export function resolveReducedAudio(s, reducedFx = false) {
  const r = own(s, "reducedAudio");
  return r === true || r === false ? r : !!reducedFx;
}

// Cibles de gain des bus et du filtre d'étouffement.
export function busTargets(mix, { muted = false, ducked = false, muffled = false, reduced = false, tv = false } = {}) {
  const m = mix || {};
  const r = reduced ? dbToGain(REDUCED_DB) : 1;
  const d = k => (ducked ? DUCK[k] ?? 1 : 1);
  return {
    master: muted ? 0 : masterGain(num01(m.master, DEFAULT_MASTER)),
    music: sliderToGain(num01(m.music, DEFAULT_AUDIO.music)) * d("music"),
    sfx: sliderToGain(num01(m.sfx, DEFAULT_AUDIO.sfx)) * d("sfx") * r,
    crowd: sliderToGain(num01(m.crowd, DEFAULT_AUDIO.crowd)) * d("crowd") * r,
    ui: sliderToGain(num01(m.ui, DEFAULT_AUDIO.ui)) * r,
    voice: sliderToGain(num01(m.voice, DEFAULT_AUDIO.voice)),
    muffleHz: muffled ? MUFFLE.hz : tv ? TV.hz : MUFFLE.openHz,
    muffleGain: muffled ? dbToGain(MUFFLE.db) : tv ? dbToGain(TV.db) : 1,
  };
}

// Volume de la synthèse vocale (hors WebAudio) : suit le général, le bus voix, la sourdine et l'onglet masqué.
export function speechVolume(mix, { muted = false, hidden = false } = {}) {
  if (muted || hidden) return 0;
  const m = mix || {};
  return Math.min(1, masterGain(num01(m.master, DEFAULT_MASTER)) * sliderToGain(num01(m.voice, DEFAULT_AUDIO.voice)));
}

// ── Spatialisation ──────────────────────────────────────────────
// Auditeur = caméra : position au sol (x, z) et lacet `yaw` (convention three.js : rotation.y, regard vers -z
// pour yaw = 0, droite = +x). Défaut : caméra « TV » au bord du terrain, regard vers le centre.
export const DEFAULT_LISTENER = Object.freeze({ x: 0, z: 26, yaw: 0 });
export const PAN_WIDTH = 0.75, ATTEN_DIST = 18, ATTEN_REF = 6;

export function normListener(l) {
  const n = (v, d) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  if (!l || typeof l !== "object") return { ...DEFAULT_LISTENER };
  let yaw = n(l.yaw, NaN);
  // variante : vecteur de regard (fx, fz) dans le plan du sol
  if (!Number.isFinite(yaw) && Number.isFinite(l.fx) && Number.isFinite(l.fz) && (l.fx || l.fz)) yaw = Math.atan2(-l.fx, -l.fz);
  return { x: n(l.x, DEFAULT_LISTENER.x), z: n(l.z, DEFAULT_LISTENER.z), yaw: Number.isFinite(yaw) ? yaw : DEFAULT_LISTENER.yaw };
}

// pan = x dans l'espace caméra / max(2, distance) × 0,75 ; gain = atténuation douce (1 jusqu'à 6 m)
export function spatial(px, pz, listener = DEFAULT_LISTENER, { atten = true } = {}) {
  const L = normListener(listener);
  const dx = px - L.x, dz = pz - L.z, dist = Math.hypot(dx, dz);
  const camX = dx * Math.cos(L.yaw) - dz * Math.sin(L.yaw);
  const pan = clamp(camX / Math.max(2, dist), -1, 1) * PAN_WIDTH;
  const gain = atten ? Math.min(1, (1 + ATTEN_REF / ATTEN_DIST) / (1 + dist / ATTEN_DIST)) : 1;
  return { pan: Number.isFinite(pan) ? pan : 0, gain: Number.isFinite(gain) ? gain : 1, dist };
}
