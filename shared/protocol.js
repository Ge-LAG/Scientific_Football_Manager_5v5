// Protocole temps réel (WebSocket /ws) : version, limites de trames, format des pseudos d'invités.
// Isomorphe : importé par le serveur (server/index.js) et par le client (src/net/*).

// Version du protocole échangée dans hello / welcome (W-064 A2). L'incrémenter à chaque changement incompatible
// d'un message (forme, champs obligatoires, sémantique) : un onglet resté sur l'ancienne version affiche alors
// « Nouvelle version — recharger » au lieu de se casser sur des messages qu'il ne comprend plus.
//   1 : protocole implicite jusqu'au sprint 8 (hello sans version)
//   2 : moteur Manager unifié (D-002 : m.init/m.snap au format de l'Arène), profils par différences, pseudos
//       d'invités neutres (suffixe traduit côté client), version de l'application dans welcome
export const PROTOCOL_VERSION = 2;

// Taille maximale d'une trame reçue par le serveur, par type de message (octets UTF-8). Le profil (apparences,
// répartitions et power-ups de tous les scientifiques) est le seul message volumineux ; le client le découpe de
// toute façon en trames de PROFILE_FRAME_BYTES au plus (B1). Tout autre message reste sous 8 Kio, comme avant.
export const MAX_FRAME_BYTES = 64 * 1024; // maxPayload du serveur
export const PROFILE_FRAME_BYTES = 48 * 1024;
export const DEFAULT_FRAME_BYTES = 8 * 1024;
export const frameLimit = type => (type === "profile" ? MAX_FRAME_BYTES : DEFAULT_FRAME_BYTES);

// Pseudos d'invités (B9) : le serveur n'écrit plus « (invité) » en français. Un invité est marqué par un préfixe
// neutre que ni un pseudo de compte (lettres, chiffres, _ - .) ni un nom d'invité nettoyé ne peuvent contenir ;
// le client le remplace par « Alice (invité) » / « Alice (guest) », ou « Invité-A1B2 » / « Guest-A1B2 » sans nom.
export const GUEST_MARK = "~";
const ANON = "#";

/** Nom d'invité nettoyé (lettres, chiffres, _ - . espace ; 20 caractères au plus). */
export function cleanGuestName(name) {
  return typeof name === "string" ? name.replace(/[^\p{L}\p{N}_\-. ]/gu, "").replace(/\s+/g, " ").trim().slice(0, 20).trim() : "";
}

/** Pseudo diffusé pour un invité : « ~Alice », ou « ~#A1B2 » (4 premiers caractères de son identifiant) sans nom. */
export function guestPseudo(name, guestId) {
  const n = cleanGuestName(name);
  return n ? GUEST_MARK + n : GUEST_MARK + ANON + String(guestId || "").slice(0, 4).toUpperCase();
}

/** Analyse un pseudo diffusé : null si ce n'est pas un invité, sinon { name } ou { anon: "A1B2" }. */
export function parseGuestPseudo(p) {
  if (typeof p !== "string" || !p.startsWith(GUEST_MARK)) return null;
  const rest = p.slice(GUEST_MARK.length);
  return rest.startsWith(ANON) ? { anon: rest.slice(ANON.length) } : { name: rest };
}
