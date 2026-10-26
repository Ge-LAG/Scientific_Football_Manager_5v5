// Durées de conservation des données (W-064 A5) : source unique pour le serveur (server/db.js, server/config.js) et
// pour la page « Confidentialité » (src/pages/legal), qui affiche ainsi ce que le serveur applique réellement.
// Les deux durées réglables par l'exploitant (BACKUP_KEEP, MIGRATION_BACKUP_DAYS) sont renvoyées par GET /api/legal :
// la page montre les valeurs du serveur en service, et ces valeurs par défaut hors ligne.
export const RETENTION = Object.freeze({
  sessionDays: 30,          // jeton de connexion : au plus 30 jours après la dernière utilisation (renouvelé à l'usage)
  backupDays: 7,            // copies quotidiennes du fichier de données conservées (BACKUP_KEEP)
  migrationBackupDays: 30,  // copie complète faite avant une mise à jour du format des données (MIGRATION_BACKUP_DAYS ; 0 = jamais effacée)
  matchesMax: 2000,         // résultats des matchs en ligne conservés (les plus récents)
  historyMax: 30,           // derniers matchs gardés dans le profil (shared/progression.js)
});

/** Conservation affichée par la page « Confidentialité » : valeurs du serveur, bornées, sinon valeurs par défaut. */
export function retentionFrom(raw) {
  const out = { ...RETENTION };
  if (!raw || typeof raw !== "object") return out;
  for (const k of Object.keys(RETENTION)) {
    const n = Number(raw[k]);
    if (Number.isInteger(n) && n >= 0 && n <= 100000) out[k] = n;
  }
  return out;
}
