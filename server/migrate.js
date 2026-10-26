// Versions du fichier de données et migrations (W-064 A3) — socle pour la progression RPG à venir.
//
// Le fichier porte `version` (absent = 1, les tout premiers fichiers). Au démarrage, openDb (server/db.js) :
//   1. pose le verrou, lit le fichier ;
//   2. refuse un fichier d'une version PLUS RÉCENTE que le serveur (retour à une ancienne version du code) sans
//      jamais l'écrire : il faut mettre le serveur à jour ou restaurer une copie ;
//   3. si le fichier est plus ancien : copie INTÉGRALE du fichier tel quel dans backups/ (« …-avant-v<N>-<date>.json »,
//      jamais effacée par la rotation quotidienne) AVANT toute modification, puis migrations une à une, écriture.
//
// Ajouter une migration : incrémenter DATA_VERSION et ajouter MIGRATIONS[ancienne version] = data => nouvelle data.
// Une migration est du code figé : elle ne doit pas appeler de fonctions métier susceptibles d'évoluer ensuite.
export const DATA_VERSION = 2;

export const MIGRATIONS = Object.freeze({
  // 1 → 2 : historique des matchs par identifiant de compte seulement (W-064 B11). Les anciens enregistrements
  // citaient le pseudo ; il est remplacé par l'identifiant du compte, ou l'entrée disparaît si le compte n'existe
  // plus (et le match avec, s'il ne reste personne).
  1(data) {
    const byPseudo = new Map();
    for (const u of Object.values(data.users && typeof data.users === "object" ? data.users : {})) {
      if (u && typeof u.pseudo === "string" && typeof u.id === "string") byPseudo.set(String(u.pseudoLower || u.pseudo).toLowerCase(), u.id);
    }
    const one = p => {
      if (p && typeof p.userId === "string") return { userId: p.userId, result: p.result };
      const id = p && typeof p.pseudo === "string" ? byPseudo.get(p.pseudo.toLowerCase()) : undefined;
      return id ? { userId: id, result: p.result } : null;
    };
    data.matches = (Array.isArray(data.matches) ? data.matches : [])
      .map(m => (m && Array.isArray(m.participants) ? { ...m, participants: m.participants.map(one).filter(Boolean) } : m))
      .filter(m => !Array.isArray(m?.participants) || m.participants.length > 0);
    return data;
  },
});

/** Version d'un contenu lu : absent → 1 ; NaN si invalide. */
export function dataVersionOf(data) {
  const v = data?.version;
  if (v === undefined) return 1;
  return Number.isInteger(v) && v >= 1 ? v : NaN;
}

export function tooNewError(version, target = DATA_VERSION) {
  return Object.assign(new Error(`fichier de données en version ${version}, plus récente que celle de ce serveur (${target}) : mettez le serveur à jour, ou restaurez une copie compatible. Le fichier n'a pas été modifié.`), { code: "DATA_TOO_NEW" });
}

/**
 * Migre `data` jusqu'à `target` (copie : l'objet reçu n'est pas modifié).
 * @returns {{ data: object, from: number, to: number, applied: string[] }}
 */
export function migrate(data, { target = DATA_VERSION, migrations = MIGRATIONS } = {}) {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw Object.assign(new Error("contenu de données invalide"), { code: "DATA_INVALID" });
  const from = dataVersionOf(data);
  if (!Number.isInteger(from)) throw Object.assign(new Error(`version de données invalide : ${JSON.stringify(data.version)}`), { code: "DATA_INVALID" });
  if (from > target) throw tooNewError(from, target);
  let out = data, v = from;
  const applied = [];
  while (v < target) {
    const step = migrations[v];
    if (typeof step !== "function") throw Object.assign(new Error(`migration manquante : version ${v} → ${v + 1}`), { code: "MIGRATION_MISSING" });
    out = step(structuredClone(out));
    v++;
    out.version = v;
    applied.push(`${v - 1}→${v}`);
  }
  return { data: out, from, to: v, applied };
}
