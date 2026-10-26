// Sessions révoquées (W-064 B13, correctif de revue) : après un changement de mot de passe, le serveur ferme toutes
// les connexions de jeu du compte (code 4001). Chaque onglet revérifie alors son jeton — mais le jeton périmé de cet
// onglet n'est pas forcément le bon à tester : l'onglet qui a changé le mot de passe a écrit le NOUVEAU jeton dans
// le stockage partagé (ll.token), et dans ce même onglet la fermeture 4001 peut arriver avant que React ait rendu le
// nouveau jeton. Auparavant, le refus (401) de l'ancien jeton effaçait sans condition ll.token : le nouveau jeton
// disparaissait du stockage (déconnexion au rechargement suivant), voire de l'onglet qui venait de le recevoir.
//
// Règle : on essaie d'abord le jeton du stockage partagé, puis celui de l'onglet ; un refus ne fait effacer que le
// jeton qui a été refusé, et seulement s'il est toujours en place après la vérification (sinon on revérifie le
// nouveau). Fonction pure : current() / stored() lisent l'état à jour, check(token) appelle GET /api/me (rejette une
// erreur { status: 401 } si le jeton est refusé).

/**
 * @returns {Promise<{ action: "adopt", token: string, user: object|null } | { action: "drop", clearStored: boolean, clearCurrent: boolean } | { action: "keep" }>}
 *   adopt : jeton valide à utiliser (onglet + prochaine connexion) ; drop : jetons refusés à effacer ;
 *   keep : ne rien changer (erreur réseau, ou état changé pendant la vérification sans pouvoir conclure).
 */
export async function recheckSession({ current, stored, check, maxRounds = 3 }) {
  const refused = new Set();
  for (let round = 0; round < maxRounds; round++) {
    const candidates = [stored(), current()].filter((t, i, a) => typeof t === "string" && t && !refused.has(t) && a.indexOf(t) === i);
    if (!candidates.length) break;
    for (const tk of candidates) {
      try {
        const d = await check(tk);
        return { action: "adopt", token: tk, user: d?.user ?? null };
      } catch (e) {
        if (e?.status !== 401) return { action: "keep" }; // hors ligne, serveur en panne : on ne déconnecte personne
        refused.add(tk);
      }
    }
  }
  const cur = current(), st = stored();
  if ((cur && !refused.has(cur)) || (st && !refused.has(st))) return { action: "keep" }; // nouveau jeton arrivé, non vérifié
  return { action: "drop", clearStored: !!st, clearCurrent: !!cur };
}

/** Réponse 401 à GET /api/me pour le jeton `tk` : n'effacer que ce jeton-là, s'il est toujours en place. */
export function staleTokenCleanup(tk, { current, stored }) {
  return { clearStored: stored() === tk, clearCurrent: current() === tk };
}
