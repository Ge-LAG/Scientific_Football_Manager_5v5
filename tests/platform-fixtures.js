// Données partagées des tests de la plateforme (W-064) — pas un fichier de test.
import { PLAYERS, defaultLoadout, defaultStats } from "../shared/data/content.js";
import { sanitizeAppearance } from "../shared/data/appearance.js";

// profil « entièrement personnalisé » : les 16 scientifiques avec apparence, 2 power-ups et répartition (9 012 octets :
// la trame qui faisait fermer la connexion en 1009 avant le correctif B1)
export function fullProfile() {
  const looks = {}, loadouts = {}, statAlloc = {};
  for (const p of PLAYERS) { looks[p.id] = sanitizeAppearance({ glasses: "round", headwear: "headset" }, p.id); loadouts[p.id] = defaultLoadout(p.id); statAlloc[p.id] = defaultStats(p.id); }
  return { looks, loadouts, statAlloc };
}
export const plainProfile = p => JSON.parse(JSON.stringify(p));
