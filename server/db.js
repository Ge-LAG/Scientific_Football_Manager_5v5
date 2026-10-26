// Persistance JSON (sans module natif) : écriture atomique (fsync) + sauvegarde différée, verrou du fichier,
// migrations versionnées avec copie préalable, état des sauvegardes exposé à /api/health (W-064 A3).
import { randomBytes, createHash } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { defaultStats } from '../shared/progression.js';
import { acquireLock, lockPathOf } from './lock.js';
import { DATA_VERSION, dataVersionOf, migrate, tooNewError } from './migrate.js';
import { createLogger } from './log.js';
import { RETENTION } from '../shared/retention.js';

const DAY_MS = 24 * 3600 * 1000;
// fichiers de données et copies : lisibles du seul compte du serveur (hachages scrypt, sels, empreintes de sessions) ;
// recréés à chaque sauvegarde (renommage), un chmod manuel ne tiendrait pas
export const FILE_MODE = 0o600;
const SAVE_DELAY = 1500;
// durées de conservation : shared/retention.js (reprises telles quelles par la page « Confidentialité », W-064 A5)
const MAX_MATCHES = RETENTION.matchesMax;
const DEFAULT_TTL = RETENTION.sessionDays * DAY_MS;
// lu à l'usage (et non au chargement du module) : un fichier .env chargé au lancement direct est pris en compte
const backupKeepFromEnv = () => Math.max(1, Math.floor(Number(process.env.BACKUP_KEEP)) || RETENTION.backupDays);
// copie faite avant une mise à jour du format des données : effacée après N jours (0 = jamais), MIGRATION_BACKUP_DAYS
export function migrationDaysFromEnv(value = process.env.MIGRATION_BACKUP_DAYS) {
  if (value == null || String(value).trim() === '') return RETENTION.migrationBackupDays;
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n >= 0 ? n : RETENTION.migrationBackupDays;
}
// nouvelles tentatives après une sauvegarde ratée (disque plein, droits…) : 2 s, 5 s, 15 s puis toutes les 60 s
const SAVE_RETRY_MS = [2000, 5000, 15000, 60000];

const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const emptyData = () => ({ version: DATA_VERSION, users: {}, sessions: {}, matches: [] });
export { DATA_VERSION };
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Copies quotidiennes : <dossier>/backups/<base>-AAAA-MM-JJ.json
const backupBase = file => path.basename(file).replace(/\.[^.]+$/, "");
const backupDirOf = file => path.join(path.dirname(path.resolve(file)), "backups");
const backupRe = file => new RegExp(`^${escapeRe(backupBase(file))}-\\d{4}-\\d{2}-\\d{2}\\.json$`);
// copies d'avant migration : <base>-avant-v2-depuis-v1-20261020T081500Z.json (horodatage UTC dans le nom)
const migrationRe = file => new RegExp(`^${escapeRe(backupBase(file))}-avant-v\\d+-depuis-v\\d+-(\\d{8}T\\d{6}Z)\\.json$`);
const stampTime = s => Date.parse(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(9, 11)}:${s.slice(11, 13)}:${s.slice(13, 15)}Z`);

// Copie datée du fichier de données ; une seule par jour, rotation sur `keep` copies. Les copies faites avant une
// migration sont gardées `migrationDays` jours (0 = jamais effacées) : au-delà, elles ne contiendraient plus que des
// données périmées, dont celles de comptes supprimés depuis (durée annoncée par la page « Confidentialité »).
export async function runBackup(file, { now = new Date(), keep = backupKeepFromEnv(), migrationDays = migrationDaysFromEnv() } = {}) {
  const dir = backupDirOf(file);
  const date = now.toISOString().slice(0, 10);
  const name = `${backupBase(file)}-${date}.json`;
  await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
  let created = false;
  try { await fsp.access(path.join(dir, name)); }
  catch { await writeAtomic(path.join(dir, name), await fsp.readFile(file)); created = true; }
  const names = await fsp.readdir(dir);
  const re = backupRe(file);
  const copies = names.filter(f => re.test(f)).sort();
  for (const f of copies.slice(0, Math.max(0, copies.length - keep))) await fsp.rm(path.join(dir, f), { force: true });
  let migrationPruned = 0;
  if (migrationDays > 0) {
    const mre = migrationRe(file), limit = now.getTime() - migrationDays * DAY_MS;
    for (const f of names) {
      const m = mre.exec(f);
      const at = m ? stampTime(m[1]) : NaN;
      if (Number.isFinite(at) && at < limit) { await fsp.rm(path.join(dir, f), { force: true }); migrationPruned++; }
    }
  }
  return { name, date, created, migrationPruned };
}

// Nom de la dernière copie disponible pour ce fichier de données, ou null.
export async function latestBackup(file) {
  const re = backupRe(file);
  const copies = await fsp.readdir(backupDirOf(file)).then(fs => fs.filter(f => re.test(f)).sort(), () => []);
  return copies.at(-1) || null;
}

// Utilisateur public : sans secrets ni champs internes
export function publicUser(user) {
  if (!user) return null;
  const { passHash, salt, pseudoLower, ...rest } = user;
  return structuredClone(rest);
}

// Copie intégrale du fichier AVANT une migration (hors rotation quotidienne ; effacée après MIGRATION_BACKUP_DAYS).
export async function preMigrationBackup(file, raw, fromVersion, { now = new Date(), toVersion = DATA_VERSION } = {}) {
  const dir = backupDirOf(file);
  await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z'); // 20261020T081500Z
  const name = `${backupBase(file)}-avant-v${toVersion}-depuis-v${fromVersion}-${stamp}.json`;
  await writeAtomic(path.join(dir, name), raw);
  return name;
}

// Fichiers temporaires laissés par un arrêt brutal pendant une écriture (le verrou est déjà tenu : aucun autre
// processus n'écrit ce fichier) — dossier des données et dossier des copies.
const TMP_TAIL = "\\.\\d+\\.[0-9a-f]{8}\\.tmp$";
async function cleanStaleTmp(file) {
  let removed = 0;
  const targets = [
    [path.dirname(path.resolve(file)), new RegExp(`^\\.${escapeRe(path.basename(file))}${TMP_TAIL}`)],
    [backupDirOf(file), new RegExp(`^\\.${escapeRe(backupBase(file))}-\\d{4}-\\d{2}-\\d{2}\\.json${TMP_TAIL}|^\\.${escapeRe(backupBase(file))}-avant-v[^/\\\\]+${TMP_TAIL}`)],
  ];
  for (const [dir, re] of targets) {
    const names = await fsp.readdir(dir).catch(() => []);
    for (const n of names) if (re.test(n)) { await fsp.rm(path.join(dir, n), { force: true }).catch(() => {}); removed++; }
  }
  return removed;
}

/**
 * options : logger (server/log.js), now() (horloge), saveDelayMs, retryMs (liste de délais), writer(file, content)
 * (écriture atomique injectable : tests de panne disque), lock (false : pas de verrou), lockStaleMs, backupKeep,
 * migrationBackupDays (conservation des copies d'avant migration, 0 = jamais effacées).
 */
export async function openDb(filePath, opts = {}) {
  const { logger = createLogger({ level: process.env.LOG_LEVEL || 'warn' }), now = () => new Date(), saveDelayMs = SAVE_DELAY, retryMs = SAVE_RETRY_MS, writer = writeAtomic, lock = true, lockStaleMs, backupKeep = backupKeepFromEnv(), migrationBackupDays = migrationDaysFromEnv() } = opts;
  const memory = filePath === ':memory:';
  let data = emptyData();
  let releaseLock = null;

  if (!memory) {
    await fsp.mkdir(path.dirname(path.resolve(filePath)), { recursive: true, mode: 0o700 });
    // un seul serveur par fichier (verrou posé AVANT la lecture : jamais deux migrations ni deux écrivains)
    if (lock) releaseLock = await acquireLock(lockPathOf(filePath), { logger, ...(lockStaleMs ? { staleMs: lockStaleMs } : {}) });
    try {
      const stale = await cleanStaleTmp(filePath);
      if (stale) logger.warn('fichiers temporaires abandonnés supprimés', { count: stale });
      let raw = null;
      try { raw = await fsp.readFile(filePath, 'utf8'); } catch (err) { if (err.code !== 'ENOENT') throw await unreadable(filePath, err); }
      if (raw === null) {
        await writer(filePath, JSON.stringify(data));
      } else {
        let parsed;
        try { parsed = JSON.parse(raw); } catch (err) { throw await unreadable(filePath, err); }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw await unreadable(filePath, new Error('contenu non objet'));
        const from = dataVersionOf(parsed);
        if (!Number.isInteger(from)) throw await unreadable(filePath, new Error(`version invalide : ${JSON.stringify(parsed.version)}`));
        // fichier écrit par un serveur plus récent : refusé, jamais réécrit (retour arrière du code)
        if (from > DATA_VERSION) throw tooNewError(from);
        if (from < DATA_VERSION) {
          // ordre imposé : copie intégrale d'abord, migration ensuite, écriture enfin
          const backup = await preMigrationBackup(filePath, raw, from, { now: now() });
          const r = migrate(parsed);
          data = { ...emptyData(), ...r.data };
          await writer(filePath, JSON.stringify(data));
          logger.info('données migrées', { from: r.from, to: r.to, steps: r.applied, backup: `backups/${backup}` });
        } else {
          data = { ...emptyData(), ...parsed };
        }
      }
    } catch (e) {
      await releaseLock?.();
      throw e;
    }
  }

  // Index pseudo (minuscules) -> id
  const byPseudo = new Map();
  for (const u of Object.values(data.users)) byPseudo.set(u.pseudoLower, u.id);

  let timer = null, retryTimer = null, dirty = false, writing = false, closed = false, saving = Promise.resolve();
  // état des sauvegardes (A3) : /api/health répond 503 tant que la dernière écriture a échoué
  const save = { lastSaveAt: null, error: null, errorAt: null, failures: 0 };

  function markDirty() {
    if (memory) return;
    dirty = true;
    if (!timer && !closed) {
      timer = setTimeout(() => { timer = null; flush().catch(() => {}); }, saveDelayMs); // échec journalisé par flush
      timer.unref?.();
    }
  }

  function scheduleRetry() {
    if (closed || retryTimer || memory) return;
    const ms = retryMs[Math.min(save.failures - 1, retryMs.length - 1)] ?? 60000;
    retryTimer = setTimeout(() => { retryTimer = null; flush().catch(() => {}); }, ms);
    retryTimer.unref?.();
  }

  // Sérialise les sauvegardes pour éviter deux écritures concurrentes
  function flush() {
    if (memory) return Promise.resolve();
    if (timer) { clearTimeout(timer); timer = null; }
    saving = saving.catch(() => {}).then(async () => {
      if (!dirty) return;
      dirty = false; writing = true; // pendant l'écriture, les changements restent « en attente » (santé)
      try {
        // verrou repris par un autre serveur (suspension prolongée, disque partagé) : ne jamais écraser son fichier
        if (releaseLock?.owned && !(await releaseLock.owned())) throw Object.assign(new Error('verrou du fichier de données perdu'), { code: 'LOCK_LOST' });
        await writer(filePath, JSON.stringify(data)); // JSON.stringify peut lui-même échouer (données énormes)
        if (save.error) logger.info('sauvegarde rétablie', { after: save.failures });
        Object.assign(save, { lastSaveAt: now().toISOString(), error: null, errorAt: null, failures: 0 });
      } catch (e) {
        dirty = true;
        Object.assign(save, { error: String(e?.code || e?.name || 'ERROR'), errorAt: now().toISOString(), failures: save.failures + 1 });
        logger.error('échec de la sauvegarde des données', { err: e, failures: save.failures });
        scheduleRetry();
        throw e;
      } finally { writing = false; }
    });
    return saving;
  }

  function newId() {
    let id;
    do id = randomBytes(9).toString('base64url'); while (data.users[id]);
    return id;
  }

  function purgeExpired(now = Date.now()) {
    for (const [h, s] of Object.entries(data.sessions)) if (s.expires <= now) { delete data.sessions[h]; dirty = true; }
  }

  const db = {
    createUser({ pseudo, passHash, salt }) {
      const lower = pseudo.toLowerCase();
      if (byPseudo.has(lower)) throw Object.assign(new Error('pseudo taken'), { code: 'PSEUDO_TAKEN' });
      const user = {
        id: newId(), pseudo, pseudoLower: lower, passHash, salt, createdAt: new Date().toISOString(),
        lang: 'fr', settings: {}, club: null, xp: 0, achievements: [], stats: defaultStats(), history: [],
      };
      data.users[user.id] = user;
      byPseudo.set(lower, user.id);
      markDirty();
      return user;
    },
    getUserById: (id) => (typeof id === 'string' && Object.hasOwn(data.users, id) ? data.users[id] : null),
    getUserByPseudo(pseudo) {
      if (typeof pseudo !== 'string') return null;
      const id = byPseudo.get(pseudo.trim().normalize('NFC').toLowerCase());
      return id ? data.users[id] : null;
    },
    // patch : fonction (mute l'utilisateur) ou objet fusionné ; renvoie l'utilisateur ou null
    updateUser(id, patch) {
      const user = db.getUserById(id);
      if (!user) return null;
      const oldLower = user.pseudoLower;
      if (typeof patch === 'function') patch(user);
      else Object.assign(user, patch);
      user.id = id;
      user.pseudoLower = user.pseudo.toLowerCase();
      if (user.pseudoLower !== oldLower) { byPseudo.delete(oldLower); byPseudo.set(user.pseudoLower, id); }
      markDirty();
      return user;
    },
    deleteUser(id) {
      const user = db.getUserById(id);
      if (!user) return false;
      delete data.users[id];
      byPseudo.delete(user.pseudoLower);
      for (const [h, s] of Object.entries(data.sessions)) if (s.userId === id) delete data.sessions[h];
      // B11 : le compte disparaît aussi de l'historique des matchs (identifiant, et pseudo des anciens enregistrements)
      const gone = p => p?.userId === id || (typeof p?.pseudo === 'string' && p.pseudo.toLowerCase() === user.pseudoLower);
      data.matches = data.matches
        .map(m => (Array.isArray(m?.participants) && m.participants.some(gone) ? { ...m, participants: m.participants.filter(p => !gone(p)) } : m))
        .filter(m => !Array.isArray(m?.participants) || m.participants.length > 0);
      markDirty();
      return true;
    },
    deleteUserSessions(id) {
      for (const [h, s] of Object.entries(data.sessions)) if (s.userId === id) delete data.sessions[h];
      markDirty();
    },
    createSession(userId, ttlMs = DEFAULT_TTL) {
      purgeExpired();
      const token = randomBytes(32).toString('base64url');
      data.sessions[sha256(token)] = { userId, expires: Date.now() + ttlMs, ttl: ttlMs };
      markDirty();
      return token;
    },
    getSession(rawToken) {
      if (typeof rawToken !== 'string' || !rawToken || rawToken.length > 200) return null;
      const h = sha256(rawToken);
      const s = Object.hasOwn(data.sessions, h) ? data.sessions[h] : null;
      if (!s) return null;
      const now = Date.now();
      if (s.expires <= now || !data.users[s.userId]) { delete data.sessions[h]; markDirty(); return null; }
      const ttl = s.ttl || DEFAULT_TTL;
      if (s.expires - now < ttl / 2) { s.expires = now + ttl; markDirty(); } // renouvellement glissant
      return s.userId;
    },
    deleteSession(rawToken) {
      if (typeof rawToken !== 'string') return false;
      const h = sha256(rawToken);
      if (!Object.hasOwn(data.sessions, h)) return false;
      delete data.sessions[h];
      markDirty();
      return true;
    },
    recordMatch(record) {
      data.matches.push(record);
      if (data.matches.length > MAX_MATCHES) data.matches.splice(0, data.matches.length - MAX_MATCHES);
      markDirty();
    },
    leaderboard(mode = 'manager', limit = 50) {
      const m = mode === 'arena' ? 'arena' : 'manager';
      const rows = [];
      for (const u of Object.values(data.users)) {
        const s = u.stats?.[m];
        if (!s || s.played < 1) continue;
        // Arène : pas d'ELO (D-003 f, Vision §6) — classement par victoires puis par buts (B14)
        const row = m === 'arena'
          ? { pseudo: u.pseudo, played: s.played, won: s.won, drawn: s.drawn, lost: s.lost, goals: s.goals || 0, assists: s.assists || 0, xp: u.xp }
          : { pseudo: u.pseudo, elo: s.elo, played: s.played, won: s.won, drawn: s.drawn, lost: s.lost, xp: u.xp };
        rows.push(row);
      }
      if (m === 'arena') rows.sort((a, b) => b.won - a.won || b.goals - a.goals || b.assists - a.assists || a.played - b.played || a.pseudo.localeCompare(b.pseudo));
      else rows.sort((a, b) => b.elo - a.elo || b.won - a.won);
      return rows.slice(0, Math.max(0, limit));
    },
    userCount: () => Object.keys(data.users).length,
    matchCount: () => data.matches.length,
    dump: () => JSON.stringify(data), // debug / tests
    flush,
    lastBackup: null, // date AAAA-MM-JJ de la dernière copie (jamais de chemin)
    lastBackupError: null, // code de la dernière copie ratée, ou null
    /** État des sauvegardes : { lastSaveAt, error (code), errorAt, failures, pending } — jamais de chemin ni de message. */
    saveStatus: () => ({ ...save, pending: dirty || writing }),
    async backupNow(at = now()) { // horloge injectable (tests) : date de la copie et âge des copies de migration
      if (memory) return null;
      await flush(); // écrire l'état courant avant de copier
      try {
        const r = await runBackup(filePath, { now: at, keep: backupKeep, migrationDays: migrationBackupDays });
        db.lastBackup = r.date; db.lastBackupError = null;
        if (r.created) logger.info('copie quotidienne des données', { date: r.date });
        if (r.migrationPruned) logger.info("copie d'avant migration expirée supprimée", { count: r.migrationPruned, days: migrationBackupDays });
        return r;
      } catch (e) { db.lastBackupError = String(e?.code || 'ERROR'); throw e; }
    },
    async close() {
      closed = true;
      if (timer) { clearTimeout(timer); timer = null; }
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
      if (backupTimer) { clearInterval(backupTimer); backupTimer = null; }
      try { await flush(); }
      finally { await releaseLock?.(); releaseLock = null; }
    },
  };
  // copie quotidienne : au démarrage, puis toutes les 24 h (une par date)
  let backupTimer = null;
  if (!memory) {
    try { await db.backupNow(); } catch (e) { logger.error('échec de la copie quotidienne', { err: e }); }
    backupTimer = setInterval(() => db.backupNow().catch(e => logger.error('échec de la copie quotidienne', { err: e })), DAY_MS);
    backupTimer.unref?.();
  }
  return db;
}

async function unreadable(filePath, cause) {
  // fichier corrompu : on refuse d'écraser et on indique la dernière copie
  const last = await latestBackup(filePath);
  return Object.assign(new Error(`fichier de données illisible : ${path.basename(filePath)} — dernière copie : ${last ? `backups/${last}` : "aucune copie"}`), { code: 'DATA_UNREADABLE', cause });
}

/**
 * Écriture atomique et durable : fichier temporaire du même dossier, écrit puis synchronisé sur le disque (fsync),
 * renommé sur la cible, puis synchronisation du dossier (POSIX ; Windows n'ouvre pas un dossier). Une coupure de
 * courant laisse donc l'ancien fichier OU le nouveau complet, jamais un fichier vide ou tronqué.
 * `fs` et `platform` sont injectables (tests de l'ordre des opérations).
 */
export async function writeAtomic(file, content, { fs = fsp, platform = process.platform } = {}) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`);
  const fh = await fs.open(tmp, 'w', FILE_MODE); // 0600 : hachages et sels lisibles du seul compte du serveur
  try {
    await fh.writeFile(content, 'utf8');
    await fh.sync();
  } catch (e) {
    await fh.close().catch(() => {});
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
  await fh.close();
  for (let i = 0; ; i++) {
    try { await fs.rename(tmp, file); break; }
    catch (e) {
      // Windows : le fichier cible peut être brièvement verrouillé
      if (i >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) { await fs.rm(tmp, { force: true }); throw e; }
      await new Promise((r) => setTimeout(r, 20 * (i + 1)));
    }
  }
  if (platform !== 'win32') {
    let dh = null;
    try { dh = await fs.open(path.dirname(file), 'r'); await dh.sync(); } catch { /* système de fichiers sans fsync de dossier */ }
    finally { await dh?.close().catch(() => {}); }
  }
}
