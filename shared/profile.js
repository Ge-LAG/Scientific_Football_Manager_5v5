// Profil de jeu d'un client (apparences et sélections de power-ups de SES scientifiques).
// Toujours nettoyé : seules les clés des 16 personnages et des valeurs valides sont conservées.
import { PLAYERS, sanitizeLoadouts, sanitizeStatsMap } from "./data/content.js";
import { sanitizeAppearance } from "./data/appearance.js";
import { PROFILE_FRAME_BYTES } from "./protocol.js";

export const PROFILE_FIELDS = ["looks", "loadouts", "statAlloc"];

export function sanitizeLooks(obj) {
  const out = Object.create(null);
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return out;
  for (const p of PLAYERS) if (Object.hasOwn(obj, p.id)) out[p.id] = sanitizeAppearance(obj[p.id], p.id);
  return out;
}

export function sanitizeProfile(msg) {
  return { looks: sanitizeLooks(msg?.looks), loadouts: sanitizeLoadouts(msg?.loadouts), statAlloc: sanitizeStatsMap(msg?.statAlloc) }; // répartitions des points (≠ user.stats : progression)
}

// Objet ordinaire (sérialisable) à partir d'une table sans prototype.
export const plain = t => Object.fromEntries(Object.entries(t || {}));

// ── Profil par différences (W-064 B1) ─────────────────────────────────────────────────────────────────────────
// Un profil entièrement personnalisé dépassait la taille maximale d'une trame WebSocket (8 Kio) : le serveur fermait
// la connexion (1009), le client se reconnectait et renvoyait la même trame, sans fin. Désormais :
//  - message complet { t:"profile", looks, loadouts, statAlloc } : REMPLACE tout le profil (comme avant) ;
//  - message différentiel { t:"profile", delta:true, looks?, loadouts?, statAlloc? } : seuls les scientifiques cités
//    changent, null retire une entrée ; c'est ce qu'envoie le client après chaque modification ;
//  - à la connexion, le profil complet est découpé en trames de PROFILE_FRAME_BYTES au plus (une complète puis des
//    différentielles) : la taille du profil n'est plus bornée par celle d'une trame.

const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);
const SANITIZE_ONE = {
  looks: (id, v) => sanitizeAppearance(v, id),
  loadouts: (id, v) => sanitizeLoadouts({ [id]: v })[id],
  statAlloc: (id, v) => sanitizeStatsMap({ [id]: v })[id], // undefined si la répartition est invalide : ignorée
};

/** Différences nettoyées : { looks, loadouts, statAlloc } (tables sans prototype id → valeur, ou null = retirer). */
export function sanitizeProfileDelta(msg) {
  const out = {};
  for (const f of PROFILE_FIELDS) {
    const t = Object.create(null); out[f] = t;
    const src = isObj(msg) ? msg[f] : undefined;
    if (!isObj(src)) continue;
    for (const p of PLAYERS) {
      if (!Object.hasOwn(src, p.id)) continue;
      const v = src[p.id];
      if (v === null) { t[p.id] = null; continue; }
      const clean = SANITIZE_ONE[f](p.id, v);
      if (clean !== undefined) t[p.id] = clean;
    }
  }
  return out;
}

/** Mise à jour normalisée d'un message « profile » : { reset, looks, loadouts, statAlloc }. */
export function profileUpdate(msg) {
  return isObj(msg) && msg.delta === true ? { reset: false, ...sanitizeProfileDelta(msg) } : { reset: true, ...sanitizeProfile(msg) };
}

function mergeTable(a, b, dropNulls) {
  const t = Object.create(null);
  for (const [k, v] of Object.entries(a || {})) t[k] = v;
  for (const [k, v] of Object.entries(b || {})) { if (v === null && dropNulls) delete t[k]; else t[k] = v; }
  return t;
}

/** Deux mises à jour successives réunies en une seule (a puis b) : une complète efface ce qui précède. */
export function combineProfileUpdates(a, b) {
  if (!a || b.reset) return b;
  const out = { reset: a.reset };
  for (const f of PROFILE_FIELDS) out[f] = mergeTable(a[f], b[f], a.reset);
  return out;
}

/** Profil courant { looks, loadouts, statAlloc } après une mise à jour (null retire l'entrée). */
export function applyProfileUpdate(current, u) {
  const out = {};
  for (const f of PROFILE_FIELDS) out[f] = mergeTable(u.reset ? null : current?.[f], u[f], true);
  return out;
}

// ── Découpage côté client ─────────────────────────────────────────────────────────────────────────────────────
let encoder = null;
export const byteLength = s => (encoder ||= new TextEncoder()).encode(s).length;

// Entrées [champ, id, valeur] rangées en messages de maxBytes octets au plus (JSON) ; le premier est complet si
// `firstFull` (il remplace le profil côté serveur), les suivants sont différentiels.
function pack(entries, { firstFull, maxBytes }) {
  const frames = [];
  const fresh = full => (full ? { t: "profile", looks: {}, loadouts: {}, statAlloc: {} } : { t: "profile", delta: true, looks: {}, loadouts: {}, statAlloc: {} });
  let cur = fresh(firstFull), count = 0;
  for (const [f, id, v] of entries) {
    cur[f][id] = v;
    if (count > 0 && byteLength(JSON.stringify(cur)) > maxBytes) { // trame pleine : l'entrée passe à la suivante
      delete cur[f][id];
      frames.push(cur); cur = fresh(false); cur[f][id] = v; count = 0;
    }
    count++;
  }
  frames.push(cur);
  return frames;
}

/** Trames d'envoi du profil complet (connexion, reconnexion) : une complète puis, si besoin, des différentielles. */
export function profileFrames(profile, maxBytes = PROFILE_FRAME_BYTES) {
  const entries = [];
  for (const f of PROFILE_FIELDS) for (const [id, v] of Object.entries(profile?.[f] || {})) entries.push([f, id, v]);
  return pack(entries, { firstFull: true, maxBytes });
}

/** Trames différentielles pour les scientifiques modifiés : dirty = { looks?: Set|ids[], loadouts?, statAlloc? }. */
export function profileDeltaFrames(profile, dirty, maxBytes = PROFILE_FRAME_BYTES) {
  const entries = [];
  for (const f of PROFILE_FIELDS) for (const id of dirty?.[f] || []) {
    const v = profile?.[f] && Object.hasOwn(profile[f], id) ? profile[f][id] : null;
    entries.push([f, id, v ?? null]);
  }
  return entries.length ? pack(entries, { firstFull: false, maxBytes }) : [];
}
