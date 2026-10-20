// Banque d'échantillons CC0 (W-058 A3) : données pures, importables sous Node (tests) comme dans le navigateur.
// Chaque identifiant liste ses fichiers (sous src/audio/assets, générés par scripts/audio-build.mjs), son palier de
// chargement, son gain d'équilibrage et son REPLI procédural (voix de synth.js, ou lit de foule de crowd.js) :
// tant qu'un échantillon n'est pas décodé — ou s'il échoue (réseau, décodage, hors ligne) — le repli joue.
// Les crédits (source, auteur, licence CC0-1.0, date) sont dans assets/CREDITS.json ; un test vérifie la cohérence.
//
// Paliers : 1 = au premier déverrouillage dans une vue de match (lits, réactions, arbitre, ballon) ;
//           2 = au repos ensuite (foule secondaire, gardien, corps, power-ups) — sauté en mode économie ;
//           "ui" = au premier geste dans les menus ; "music" = diffusée en continu (<audio>), jamais décodée.
import { puFamily } from "./synth.js";

// Budgets compressés (octets) : palier 1 ≤ 700 Ko, palier 2 + interface ≤ 1,2 Mo, musique ≤ 2,5 Mo.
export const TIER_BUDGET = Object.freeze({ 1: 700_000, 2: 1_200_000, music: 2_500_000 });
// Mémoire audio résidente (PCM float32) : échantillons décodés + tampons générés par le moteur (noise.js GENERATED)
// + réponse impulsionnelle de la réverbération : ≤ 25 Mo, ≤ 12 Mo en qualité basse (lit « excité » et palier 2
// non chargés). Vérifié par tests/audio-assets.test.js (pire cas : contexte à 48 kHz).
export const DECODED_BUDGET = Object.freeze({ std: 25_000_000, low: 12_000_000 });
export const DECODE_RATE = 48000;       // fréquence du contexte (cas courant) : décodage par défaut
// Sons de foule décodés à 24 kHz (OfflineAudioContext dédié) : enregistrements déjà limités vers 12-15 kHz par les
// aperçus MP3 sources et l'encodage, joués sous le compresseur de la foule → moitié moins de mémoire, sans perte
// audible. Les sons du ballon, de l'arbitre et de l'interface restent à la fréquence du contexte.
export const CROWD_DECODE_RATE = 24000;
export const TIERS = Object.freeze([1, 2, "ui", "music"]);

const S = (files, tier, synth, o = {}) => Object.freeze({ files: Object.freeze(files), tier, synth, gain: 1, jitter: 0, kind: "oneshot", ...o });
const n = (base, k) => Array.from({ length: k }, (_, i) => `${base}_${i + 1}.mp3`);
const R = CROWD_DECODE_RATE;

export const SAMPLES = Object.freeze({
  // ── palier 1 ──
  "crowd.excited": S(["crowd/excited_1.mp3"], 1, "crowd.excited", { kind: "loop", loopDur: 12, gain: 0.9, low: false, rate: R }),
  "crowd.ooh": S(n("crowd/ooh", 2), 1, "crowd.ooh", { gain: 0.58, rate: R }),
  "crowd.aww": S(n("crowd/aww", 2), 1, "crowd.aww", { gain: 0.42, rate: R }),
  "ref.whistle": S(n("ref/whistle", 3), 1, "whistle", { gain: 0.55 }),
  "ball.kick": S(n("ball/kick", 3), 1, "kick", { gain: 1.07, jitter: 0.05 }),
  "ball.pass": S(n("ball/pass", 2), 1, "pass", { gain: 0.56, jitter: 0.05 }),
  "ball.glass": S(n("ball/glass", 3), 1, "glass", { gain: 0.44, jitter: 0.05 }),
  "ball.post": S(n("ball/post", 2), 1, "post", { gain: 0.7, jitter: 0.02 }),
  "ball.net": S(n("ball/net", 2), 1, "net", { gain: 0.34, jitter: 0.04 }),
  // ── palier 2 ──
  "crowd.applause": S(n("crowd/applause", 2), 2, "crowd.applause", { gain: 0.6, rate: R }),
  "crowd.boo": S(n("crowd/boo", 1), 2, "crowd.boo", { gain: 0.55, rate: R }),
  "crowd.whistles": S(n("crowd/whistles", 1), 2, "crowd.whistles", { gain: 0.55, rate: R }),
  "crowd.claps": S(n("crowd/claps", 1), 2, "crowd.claps", { gain: 0.5, rate: R }),
  "keeper.catch": S(n("keeper/catch", 2), 2, "save", { gain: 0.8, jitter: 0.04 }),
  "keeper.punch": S(n("keeper/punch", 2), 2, "save", { gain: 0.7, jitter: 0.04 }),
  "body.thud": S(n("body/thud", 2), 2, "tackle", { gain: 0.6, jitter: 0.05 }),
  "pu.shot": S(["pu/shot_1.mp3"], 2, "powerUp", { gain: 0.32 }),
  "pu.pass": S(["pu/pass_1.mp3"], 2, "powerUp", { gain: 0.36 }),
  "pu.shield": S(["pu/shield_1.mp3"], 2, "powerUp", { gain: 0.36 }),
  "pu.move": S(["pu/move_1.mp3"], 2, "powerUp", { gain: 0.36 }),
  "pu.team": S(["pu/team_1.mp3"], 2, "powerUp", { gain: 0.4 }),
  "pu.slowAura": S(["pu/slow_1.mp3"], 2, "powerUp", { gain: 0.4 }),
  "pu.shockwave": S(["pu/shockwave_1.mp3"], 2, "powerUp", { gain: 0.55 }),
  "pu.generic": S(["pu/generic_1.mp3"], 2, "powerUp", { gain: 0.4 }),
  // ── interface ──
  "ui.click": S(["ui/click.mp3"], "ui", "ui.click", { gain: 0.26 }),
  "ui.hover": S(["ui/hover.mp3"], "ui", "ui.hover", { gain: 0.17 }),
  "ui.confirm": S(["ui/confirm.mp3"], "ui", "ui.confirm", { gain: 0.25 }),
  "ui.back": S(["ui/back.mp3"], "ui", "ui.back", { gain: 0.25 }),
  "ui.toggle": S(["ui/toggle.mp3"], "ui", "ui.toggle", { gain: 0.25 }),
  "ui.error": S(["ui/error.mp3"], "ui", "ui.error", { gain: 0.25 }),
  // ── musique (bus musique, éléments <audio> diffusés) ──
  "music.menu": S(["music/menu.mp3"], "music", "music.pad", { kind: "stream", gain: 1.4 }),
  "music.win": S(["music/win.mp3"], "music", "music.win", { kind: "stream", gain: 0.8 }),
  "music.lose": S(["music/lose.mp3"], "music", "music.lose", { kind: "stream", gain: 0.8 }),
  "music.draw": S(["music/draw.mp3"], "music", "music.draw", { kind: "stream", gain: 0.8 }),
  "music.levelup": S(["music/levelup.mp3"], "music", "music.levelup", { kind: "stream", gain: 0.8 }),
});
export const SAMPLE_IDS = Object.freeze(Object.keys(SAMPLES));

// Échantillons RETENUS hors du jeu (dossier src/audio/assets-held, que assetUrls.js n'empaquette pas ; crédits dans
// CREDITS.json « held ») : enregistrements du Millerntor (FC St. Pauli) — la licence CC0 couvre l'enregistrement, pas
// une musique de la sono ni un chant reconnaissable captés par le micro, et seul un contrôle automatique de
// périodicité a été fait (LICENCES.md). Tant que le PO ne les a pas écoutés, le lit L1 et la clameur du but sont
// procéduraux (crowd.js, synth.js). Pour les réintégrer après écoute : déplacer les fichiers dans assets/ et remettre
// ces entrées dans SAMPLES (crédits de « held » vers « ids »).
export const HELD = Object.freeze({
  "crowd.bed": S(["crowd/bed_1.mp3"], 1, "crowd.bed", { kind: "loop", loopDur: 16, gain: 1, rate: R }),
  "crowd.roar": S(n("crowd/roar", 2), 1, "crowd.roar", { gain: 0.64, rate: R }),
});
export const HELD_DIR = "assets-held";
// fréquence de décodage d'un identifiant (null = celle du contexte)
export const decodeRateOf = id => (Object.prototype.hasOwnProperty.call(SAMPLES, id) && SAMPLES[id].rate) || null;
export const STINGERS = Object.freeze(["win", "lose", "draw", "levelup"]);

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const c01 = (v, d) => (typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : d);

// Voix demandée au moteur (+ paramètres) → échantillon qui la remplace et gain relatif, ou null (synthèse seule).
// Gains équilibrés par mesure (crête après le limiteur dans Chrome, même appel en synthèse puis en échantillon) :
// frappe ≈ -3 dBFS, passe ≈ -10, vitre ≈ -12, filet ≈ -14, power-ups ≈ -14, interface ≈ -26 (survol ≈ -34).
export function sampleFor(voice, o = {}) {
  const x = o && typeof o === "object" ? o : {};
  switch (voice) {
    case "kick": {
      const p = c01(x.power, 0.7);
      return p < 0.4 ? { id: "ball.pass", gain: 0.9 + 1.5 * p } : { id: "ball.kick", gain: 0.55 + 0.45 * p };
    }
    case "pass": return { id: "ball.pass", gain: 1 };
    case "glass": return { id: "ball.glass", gain: c01(x.k, 0.5) * 1.4 };
    case "post": return { id: "ball.post", gain: 1, rate: x.bar ? 0.88 : 1 };
    case "net": return { id: "ball.net", gain: c01(x.k, 1) };
    case "save": return { id: x.kind === "parry" ? "keeper.punch" : "keeper.catch", gain: 1 };
    case "tackle": return x.kind === "slide" ? null : { id: "body.thud", gain: x.kind === "poke" ? 0.7 : 1 };
    case "powerUp": { const id = "pu." + puFamily(x.effect); return has(SAMPLES, id) ? { id, gain: 1 } : null; }
    case "whistle": return { id: "ref.whistle", gain: 1 };
    default: return has(SAMPLES, voice) && SAMPLES[voice].kind === "oneshot" ? { id: voice, gain: 1 } : null;
  }
}

// Identifiants à charger pour un palier (les flux musicaux ne sont jamais décodés ; qualité basse : sans `low: false`).
export function tierIds(tier, { quality = "auto" } = {}) {
  return SAMPLE_IDS.filter(id => {
    const e = SAMPLES[id];
    return e.tier === tier && e.kind !== "stream" && !(quality === "low" && e.low === false);
  });
}
