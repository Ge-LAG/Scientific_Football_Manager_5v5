// Voix des joueurs (W-059) — données pures et déterministes, partagées.
//  - Profil de voix par scientifique (hauteur, débit, volume, indice de voix) calculé à partir de sa taille, de
//    son poste et de son profil de jeu (+ une petite variation stable tirée de son identifiant) : même résultat
//    sur tous les postes, valeurs bornées. Les 16 scientifiques d'origine sont des hommes : la réserve de voix
//    privilégie les voix masculines (src/audio/voices.js). Un futur personnage (W-046) obtient un profil
//    automatiquement à partir des mêmes champs.
//  - Répliques courtes (≤ ~1,2 s) en français et en anglais : appel de balle, célébration, remerciement,
//    cri du power-up (nom du power-up, parfois précédé du slogan), tacle gagné, faute subie, arrêt, geste réussi,
//    tir manqué.
// Aucune caractéristique de jeu n'est lue ni modifiée : c'est purement cosmétique.

import { PLAYERS, getPlayer } from "./content.js";

export const PITCH_MIN = 0.7, PITCH_MAX = 1.35, RATE_MIN = 0.85, RATE_MAX = 1.3, VOL_MIN = 0.6, VOL_MAX = 1;
export const VOICE_SLOTS = 4; // les voix des joueurs se répartissent sur les 4 meilleures voix disponibles

const PROFIL_RATE = { "Spécialiste": 0.97, "Équilibré": 1.04, "High risk-high reward": 1.18 };
// ajustements par poste (le plus spécifique d'abord)
const POSTE_ADJ = [
  ["gardien", { pitch: -0.06, rate: -0.05 }],
  ["milieu défensif", { pitch: -0.02, rate: -0.02 }],
  ["milieu offensif", { pitch: 0.03, rate: 0.03 }],
  ["défenseur", { pitch: -0.05, rate: -0.04 }],
  ["ailier", { pitch: 0.06, rate: 0.07 }],
  ["attaquant", { pitch: 0.02, rate: 0.04 }],
  ["milieu", { pitch: 0, rate: 0 }],
];
// tempérament (note de caractère) : volume relatif
const TEMPER = { roland: 0.85, henry: 0.85, djilani: 0.85, franck: 0.9, yacine: 0.95, mederic: 0.85, theo: 0.75 };

export const DEFAULT_VOICE_PROFILE = Object.freeze({ pitch: 1, rate: 1.04, vol: 0.8, voiceIdx: 0 });

// FNV-1a 32 bits : stable d'une plateforme à l'autre
export function hashId(s) {
  let h = 0x811c9dc5;
  for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const round2 = v => Math.round(v * 100) / 100;

export function voiceProfileOf(p) {
  if (!p || typeof p !== "object" || typeof p.id !== "string") return DEFAULT_VOICE_PROFILE;
  const h = hashId(p.id);
  const taille = typeof p.taille === "number" && Number.isFinite(p.taille) ? clamp(p.taille, 1.5, 2.2) : 1.8;
  const poste = String(p.poste || "").toLowerCase();
  const adj = (POSTE_ADJ.find(([k]) => poste.includes(k)) || [null, { pitch: 0, rate: 0 }])[1];
  const j1 = ((h & 0xff) / 255 - 0.5) * 0.08, j2 = (((h >>> 8) & 0xff) / 255 - 0.5) * 0.06;
  return Object.freeze({
    pitch: round2(clamp(1 + (1.84 - taille) * 2.2 + adj.pitch + j1, PITCH_MIN, PITCH_MAX)),
    rate: round2(clamp((PROFIL_RATE[p.profil] ?? 1.04) + adj.rate + j2, RATE_MIN, RATE_MAX)),
    vol: clamp(TEMPER[p.id] ?? 0.8, VOL_MIN, VOL_MAX),
    voiceIdx: (h >>> 16) % VOICE_SLOTS,
  });
}
// table sans prototype (clés fournies par les clients : « constructor », « __proto__ »… ne résolvent rien)
export const VOICE_PROFILES = Object.freeze(Object.assign(Object.create(null), Object.fromEntries(PLAYERS.map(p => [p.id, voiceProfileOf(p)]))));
export const voiceProfile = charId => (typeof charId === "string" && VOICE_PROFILES[charId]) || voiceProfileOf(getPlayer(charId));

// ── Répliques ──────────────────────────────────────────────────
export const BARK_KINDS = Object.freeze(["call", "celebrate", "thanks", "powerup", "tackleWon", "fouled", "save", "skill", "miss"]);
export const BARK_LINES = Object.freeze({
  fr: {
    call: ["Ici !", "Passe !", "Je suis seul !", "Dans la course !", "Deuxième poteau !"],
    celebrate: ["Ouiii !", "Et voilà !", "{slogan} !"],
    thanks: ["Merci {name} !", "Bien vu, {name} !"],
    powerup: ["{pu} !"],
    powerupSlogan: ["{slogan} ! {pu} !"],
    tackleWon: ["À moi !", "Merci bien !"],
    fouled: ["Arbitre !", "Hé !"],
    save: ["Je l'ai !", "Pour moi !"],
    relief: ["Ouf !", "Dégagé !"],
    skill: ["Trop facile !", "Olé !"],
    miss: ["Non !", "Raah !"],
  },
  en: {
    call: ["Here!", "Pass it!", "I'm open!", "In behind!", "Far post!"],
    celebrate: ["Yes!", "Get in!", "{slogan}!"],
    thanks: ["Cheers, {name}!", "Great ball, {name}!"],
    powerup: ["{pu}!"],
    powerupSlogan: ["{slogan}! {pu}!"],
    tackleWon: ["Mine!", "Thank you!"],
    fouled: ["Ref!", "Oi!"],
    save: ["Got it!", "Mine!"],
    relief: ["Phew!", "Cleared!"],
    skill: ["Too easy!", "Olé!"],
    miss: ["No!", "Argh!"],
  },
});
export const POWERUP_BARK_MAX = 45; // slogan + nom du power-up : au-delà, le nom seul

// Réplique n° n (modulo) d'un type ; les lignes dont une variable manque sont sautées. "" si aucune.
export function barkLine(pool, lang, { n = 0, name, pu, slogan } = {}) {
  const lines = (BARK_LINES[lang === "en" ? "en" : "fr"] || {})[pool];
  if (!Array.isArray(lines) || !lines.length) return "";
  const vars = { name, pu, slogan };
  const fill = l => {
    let ok = true;
    const s = l.replace(/\{(\w+)\}/g, (m, k) => { const v = vars[k]; if (typeof v !== "string" || !v.trim()) { ok = false; return ""; } return v.trim(); });
    return ok ? s : "";
  };
  const k = Math.abs(Math.floor(Number.isFinite(n) ? n : 0));
  for (let i = 0; i < lines.length; i++) { const s = fill(lines[(k + i) % lines.length]); if (s) return s; }
  return "";
}

// Cri du power-up : le nom du power-up ; avec le slogan devant si demandé et si l'ensemble reste court.
export function powerupBark(lang, { pu, slogan, withSlogan = false } = {}) {
  if (withSlogan) { const s = barkLine("powerupSlogan", lang, { pu, slogan }); if (s && s.length <= POWERUP_BARK_MAX) return s; }
  return barkLine("powerup", lang, { pu });
}
