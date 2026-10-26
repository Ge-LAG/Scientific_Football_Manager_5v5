// Garde d'entrée des trames WebSocket (W-064 B1/B4, correctif de revue) : tout est décidé AVANT JSON.parse, dont le
// coût croît avec la taille de la trame (≈ 2,8 ms pour 64 Kio denses contre 0,4 ms pour 8 Kio). Auparavant la limite
// propre à chaque type n'était vérifiée qu'APRÈS l'analyse : n'importe quelle connexion, même sans hello, pouvait
// faire analyser des trames de 64 Kio à 60 messages/s et bloquer la boucle d'événements de toutes les salles.
//
// Règles, par connexion :
//  - débit en messages : ~60/s en régime, rafale de 90 (inchangé) ;
//  - taille : HELLO_FRAME_BYTES avant hello ; ensuite DEFAULT_FRAME_BYTES pour tout message, sauf un profil
//    (trame qui COMMENCE exactement par {"t":"profile", forme produite par JSON.stringify côté client) admis
//    jusqu'à MAX_FRAME_BYTES — le profil n'est donc accepté que d'un client identifié (compte ou invité) ;
//  - débit en octets : BYTE_RATE octets/s, rafale BYTE_BURST — budget d'analyse borné quel que soit le mélange de
//    petites et de grosses trames (une connexion fraîche peut envoyer son profil complet, ≤ 40 Kio après les
//    plafonds du serveur, puis l'Arène à 30 Hz n'utilise que ~5 Kio/s).
// Une trame refusée est ignorée sans fermer la connexion (compteurs exposés par /api/health).
import { DEFAULT_FRAME_BYTES, MAX_FRAME_BYTES } from "../shared/protocol.js";

export const HELLO_FRAME_BYTES = 4 * 1024;
export const MSG_RATE_PER_S = 60, MSG_BURST = 90;
export const BYTE_RATE_PER_S = 24 * 1024, BYTE_BURST = 96 * 1024;
const PROFILE_PREFIX = Buffer.from('{"t":"profile"');

/** La trame brute est-elle un message de profil (préfixe exact, sans analyse) ? */
export function isProfileFrame(raw) {
  return Buffer.isBuffer(raw) && raw.length >= PROFILE_PREFIX.length && raw.subarray(0, PROFILE_PREFIX.length).equals(PROFILE_PREFIX);
}

/** Taille admise pour cette trame : avant hello, après hello, ou profil d'un client identifié. */
export function frameAllowance(raw, { identified }) {
  if (!identified) return HELLO_FRAME_BYTES;
  return isProfileFrame(raw) ? MAX_FRAME_BYTES : DEFAULT_FRAME_BYTES;
}

/**
 * Garde d'une connexion : admit(raw, { identified }) → null (à analyser) ou la raison du refus :
 * "rate" (trop de messages), "oversized" (trop grande pour son type), "bytes" (budget d'octets épuisé).
 */
export function createIngress({ now = Date.now, msgRate = MSG_RATE_PER_S, msgBurst = MSG_BURST, byteRate = BYTE_RATE_PER_S, byteBurst = BYTE_BURST } = {}) {
  let msgs = msgBurst, bytes = byteBurst, last = now();
  return function admit(raw, { identified = false } = {}) {
    const t = now(), dt = Math.max(0, t - last); last = t;
    msgs = Math.min(msgBurst, msgs + dt * msgRate / 1000);
    bytes = Math.min(byteBurst, bytes + dt * byteRate / 1000);
    if (msgs < 1) return "rate";
    msgs -= 1;
    const size = raw?.length ?? 0;
    if (size > frameAllowance(raw, { identified })) return "oversized";
    if (size > bytes) return "bytes";
    bytes -= size;
    return null;
  };
}
