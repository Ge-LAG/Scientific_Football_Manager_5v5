// Si un module chargé à la demande a disparu (nouvelle version déployée), on recharge la page — au plus une fois
// par minute (évite toute boucle, mais un déploiement ultérieur dans le même onglet est encore rattrapé).
// Le serveur répond désormais 404 pour un fichier manquant sous /assets/ (W-058 A4) au lieu de renvoyer l'index
// HTML : l'import dynamique échoue alors par une erreur réseau (« Failed to fetch dynamically imported module »,
// « Importing a module script failed », « error loading dynamically imported module ») au lieu d'une erreur de
// type MIME ; les deux formes sont reconnues, par leur message. Une autre erreur — y compris une TypeError levée
// pendant l'évaluation d'un module (bogue) — est relancée telle quelle (un bogue ne provoque jamais de rechargement).
export const RELOAD_KEY = "ll.reloaded";
export const RELOAD_COOLDOWN_MS = 60_000;
const CHUNK_RE = /dynamically imported module|importing a module script failed|loading (css )?chunk|unable to preload css|mime type/i;

export function isChunkError(err) {
  if (!err) return false;
  if (err.name === "ChunkLoadError") return true;
  return CHUNK_RE.test(String(err.message || err));
}

// vrai si un rechargement est permis maintenant (et le note) ; l'ancienne valeur « 1 » compte comme ancienne
export function claimReload(storage, now = Date.now()) {
  try {
    const last = Number(storage.getItem(RELOAD_KEY));
    if (Number.isFinite(last) && last > 1 && now - last >= 0 && now - last < RELOAD_COOLDOWN_MS) return false;
    storage.setItem(RELOAD_KEY, String(now));
    return true;
  } catch { return false; } // stockage indisponible : pas de rechargement automatique (aucune boucle possible)
}

export function reloadOnChunkError(err, env = {}) {
  const storage = "storage" in env ? env.storage : typeof sessionStorage !== "undefined" ? sessionStorage : null;
  const loc = "location" in env ? env.location : typeof location !== "undefined" ? location : null;
  const now = typeof env.now === "function" ? env.now() : Date.now();
  if (isChunkError(err) && storage && loc && claimReload(storage, now)) {
    loc.reload();
    return new Promise(() => {}); // la page se recharge : ne rien rendre entre-temps
  }
  throw err;
}
