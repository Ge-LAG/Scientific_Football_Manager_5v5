// API REST JSON (/api/*) : comptes, profil, classements, salons.
import { publicUser } from './db.js';
import { sanitizeLooks, plain, sanitizeProfileDelta, applyProfileUpdate } from '../shared/profile.js';
import { sanitizeLoadouts, sanitizeStatsMap } from '../shared/data/content.js';
import { sanitizeCustomChars } from '../shared/data/customChars.js';
import { rateLimiter } from './ratelimit.js';
import { applyMatchResult } from '../shared/progression.js';
import { PROTOCOL_VERSION } from '../shared/protocol.js';
import { clientAddress, limitKey, isLoopback, loadConfig } from './config.js';
import { timingSafeEqual, createHash } from 'node:crypto';
import { createLogger } from './log.js';
import { RETENTION } from '../shared/retention.js';
import { randomBytes } from 'node:crypto';

const BODY_LIMIT = 16 * 1024;
// PATCH /api/me : somme des plafonds par champ (apparences 24 Kio + power-ups 8 + répartitions 8 + réglages 2 + club 4) ;
// à 16 Kio, un profil complet envoyé à la première connexion d'un compte pouvait être refusé en silence (B1)
const ME_BODY_LIMIT = 64 * 1024;
const FIELD_CAPS = { looks: 24576, loadouts: 8192, statAlloc: 8192 };
const STATUS = {
  PSEUDO_INVALID: 400, PSEUDO_RESERVED: 400, PASSWORD_INVALID: 400, BAD_INPUT: 400, BAD_JSON: 400,
  PSEUDO_TAKEN: 409, BAD_CREDENTIALS: 401, UNAUTHORIZED: 401, NOT_FOUND: 404,
};

class HttpError extends Error {
  constructor(status, code, headers = null) { super(code); this.status = status; this.code = code; this.headers = headers; }
}
const bad = () => new HttpError(400, 'BAD_INPUT');

function send(res, status, body, extra = {}) {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(json),
    'x-content-type-options': 'nosniff',
    ...extra,
  });
  res.end(json);
}

function readBody(req, limit = BODY_LIMIT) {
  return new Promise((resolve, reject) => {
    if (Number(req.headers['content-length']) > limit) {
      req.resume(); // vide le flux sans le stocker
      return reject(new HttpError(413, 'PAYLOAD_TOO_LARGE'));
    }
    const chunks = []; let size = 0, over = false;
    req.on('data', (c) => { size += c.length; if (size > limit) over = true; else chunks.push(c); });
    req.on('end', () => {
      if (over) return reject(new HttpError(413, 'PAYLOAD_TOO_LARGE'));
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) return resolve({});
      try {
        const v = JSON.parse(raw);
        if (!v || typeof v !== 'object' || Array.isArray(v)) return reject(bad());
        resolve(v);
      } catch { reject(new HttpError(400, 'BAD_JSON')); }
    });
    req.on('error', reject);
  });
}

// Adresse du client (W-064 B3) : X-Forwarded-For n'est lu que si la connexion vient d'un proxy de confiance
// (TRUST_PROXY, voir server/config.js : par défaut un proxy local seulement) ; sinon l'adresse de la connexion.
let envTrust = null, envKey = null;
function trustFromEnv() {
  const k = `${process.env.TRUST_PROXY ?? ''}|${process.env.TRUST_PROXY_HOPS ?? ''}|${process.env.IPV6_PREFIX ?? ''}`;
  if (k !== envKey) { envKey = k; const c = loadConfig(); envTrust = { trustProxy: c.trustProxy, proxyHops: c.proxyHops, ipv6Prefix: c.ipv6Prefix }; }
  return envTrust;
}
/** Clé de comptage du client pour les plafonds et limiteurs : son adresse, réduite au préfixe IPv6 (IPV6_PREFIX). */
export function clientIp(req, cfg = trustFromEnv()) {
  return limitKey(clientAddress(req, cfg.trustProxy, cfg.proxyHops), cfg.ipv6Prefix ?? 64);
}

function bearer(req) {
  const h = req.headers.authorization;
  const m = typeof h === 'string' && /^Bearer\s+(\S+)$/i.exec(h);
  return m ? m[1] : null;
}

// --- Validation du PATCH /api/me ---
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const jsonSize = (v) => Buffer.byteLength(JSON.stringify(v));
const clean = (s) => s.replace(/[\u0000-\u001f\u007f]/g, '').trim(); // retire les caractères de contrôle
const cp = (s) => [...s].length; // longueur en points de code (emojis)

function str(v, max, { required = false } = {}) {
  if (v === undefined || v === null) { if (required) throw bad(); return undefined; }
  if (typeof v !== 'string') throw bad();
  const s = clean(v);
  if (cp(s) > max || (required && !s)) throw bad();
  return s;
}

function sanitizeClub(c) {
  if (c === null) return null;
  if (!isObj(c) || jsonSize(c) > 4096) throw bad();
  const club = { name: str(c.name, 24, { required: true }) };
  if (c.colors !== undefined) {
    if (!Array.isArray(c.colors) || c.colors.length !== 2) throw bad();
    club.colors = c.colors.map((x) => {
      if (typeof x !== 'string' || !/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(x)) throw bad();
      return x.toLowerCase();
    });
  }
  const crest = str(c.crest, 8); if (crest !== undefined) club.crest = crest;
  if (c.squad !== undefined) {
    if (!Array.isArray(c.squad) || c.squad.length > 8) throw bad();
    club.squad = c.squad.map((x) => str(x, 16, { required: true }));
  }
  const formation = str(c.formation, 8); if (formation !== undefined) club.formation = formation;
  const strategy = str(c.strategy, 16); if (strategy !== undefined) club.strategy = strategy;
  return club;
}

function sanitizePatch(body, user) {
  const patch = {};
  if (body.lang !== undefined) {
    if (body.lang !== 'fr' && body.lang !== 'en') throw bad();
    patch.lang = body.lang;
  }
  if (body.settings !== undefined) {
    if (!isObj(body.settings) || jsonSize(body.settings) > 2048) throw bad();
    patch.settings = JSON.parse(JSON.stringify(body.settings));
  }
  if (body.club !== undefined) patch.club = sanitizeClub(body.club);
  // différences (B1) : seuls les scientifiques cités changent, null retire l'entrée ; plafonds vérifiés après fusion
  if (body.delta === true) {
    const d = sanitizeProfileDelta(body);
    for (const f of Object.keys(FIELD_CAPS)) {
      if (body[f] === undefined) continue;
      if (!isObj(body[f]) || jsonSize(body[f]) > FIELD_CAPS[f]) throw bad();
      const merged = plain(applyProfileUpdate({ [f]: user?.[f] }, { reset: false, [f]: d[f] })[f]);
      if (jsonSize(merged) > FIELD_CAPS[f]) throw bad();
      patch[f] = merged;
    }
    body = { ...body, looks: undefined, loadouts: undefined, statAlloc: undefined };
  }
  // apparences (visibles de tous) et power-ups préférés de chaque scientifique : valeurs nettoyées
  if (body.looks !== undefined) {
    if (!isObj(body.looks) || jsonSize(body.looks) > 24576) throw bad();
    patch.looks = plain(sanitizeLooks(body.looks));
  }
  if (body.loadouts !== undefined) {
    if (!isObj(body.loadouts) || jsonSize(body.loadouts) > 8192) throw bad();
    patch.loadouts = plain(sanitizeLoadouts(body.loadouts));
  }
  // répartitions des points de caractéristiques (budget identique pour tous) ; ne pas confondre avec
  // user.stats (progression : ELO, victoires…) que le client ne peut jamais modifier
  if (body.statAlloc !== undefined) {
    if (!isObj(body.statAlloc) || jsonSize(body.statAlloc) > 8192) throw bad();
    patch.statAlloc = plain(sanitizeStatsMap(body.statAlloc));
  }
  if (body.customChars !== undefined) {
    if (!Array.isArray(body.customChars) || jsonSize(body.customChars) > 20480) throw bad();
    patch.customChars = sanitizeCustomChars(body.customChars);
  }
  if (!Object.keys(patch).length) throw bad();
  return patch;
}

function publicProfile(user) {
  const u = publicUser(user);
  delete u.settings; delete u.loadouts; delete u.statAlloc; delete u.customChars;
  return u;
}

// Chemin journalisé : jamais le pseudo d'un profil consulté (donnée personnelle)
const routeOf = p => p.replace(/^\/api\/users\/[^/]+$/, '/api/users/:pseudo');

// options : config (server/config.js : limites et proxy de confiance), build (version servie, server/version.js),
// onSessionsRevoked(userId) (sockets à fermer après un changement de mot de passe ou une suppression : B13),
// now (horloge injectable des limiteurs, tests), logger (server/log.js), healthInfo() (mesures d'exécution ajoutées
// à /api/health par le serveur : boucle d'événements, mémoire, salles, WebSocket…)
export function createApi({ db, auth, getRooms, getOnline, config = loadConfig(), build = null, onSessionsRevoked = null, now, logger = createLogger({ level: 'warn' }), healthInfo = null } = {}) {
  const authLimit = rateLimiter({ windowMs: 60_000, max: config.authPerMin, now });
  const pseudoFailLimit = rateLimiter({ windowMs: config.loginLockMs, max: config.loginFails, now }); // échecs de connexion par pseudo
  // B2 (correctif de revue) : vérifications EN COURS par pseudo. Le mot de passe se vérifie de façon asynchrone
  // (scrypt) : sans réservation, toute une rafale simultanée passait le contrôle du blocage avant que le premier échec
  // soit compté (39 essais faux et le bon acceptés d'un coup). Une tentative réserve donc sa place avant de vérifier :
  // échecs comptés + vérifications en cours ne dépassent jamais LOGIN_FAIL_LIMIT.
  const loginInflight = new Map();
  const loginSlots = key => pseudoFailLimit.count(key) + (loginInflight.get(key) || 0);
  const apiLimit = rateLimiter({ windowMs: 60_000, max: config.apiPerMin, now });
  // A3 : la santé a sa propre limite (supervision, onglets ouverts) et ne consomme plus celle de l'API
  const healthLimit = rateLimiter({ windowMs: 60_000, max: config.healthPerMin ?? 600, now });
  const ipOf = req => clientIp(req, config);
  const revoked = id => { try { onSessionsRevoked?.(id); } catch (e) { logger.error('révocation des connexions impossible', { err: e }); } };
  const started = Date.now();
  const counters = { requests: 0, errors5xx: 0, limited: 0 };

  // Santé (A3) : 503 tant que la dernière sauvegarde des données a échoué (disque plein, droits…) — le jeu reste
  // jouable mais la progression ne serait plus conservée ; la supervision doit alerter. Jamais de chemin, de message
  // d'erreur ou d'adresse : des codes et des nombres.
  // une mesure indisponible ne fait jamais tomber la santé (null à la place)
  const safe = f => { try { return f(); } catch { return null; } };
  function health() {
    const save = db.saveStatus ? db.saveStatus() : null;
    const degraded = !!save?.error;
    const body = {
      ok: !degraded, status: degraded ? 'degraded' : 'ok', ...(degraded ? { error: 'DEGRADED' } : {}),
      uptime: Math.round((Date.now() - started) / 1000), users: db.userCount(), online: safe(() => (getOnline ? getOnline() : 0)), rooms: safe(() => (getRooms ? getRooms().length : 0)),
      backup: db.lastBackup || null, backupError: db.lastBackupError || null,
      // version servie (A2) : le client compare son build et son protocole à ceux du serveur
      version: build?.version ?? null, commit: build?.commit ?? null, proto: PROTOCOL_VERSION,
      save: save ? { lastSaveAt: save.lastSaveAt, error: save.error, errorAt: save.errorAt, failures: save.failures, pending: save.pending } : null,
      api: { ...counters },
    };
    let extra = null;
    try { extra = healthInfo ? healthInfo() : null; } catch (e) { logger.error('mesures de santé indisponibles', { err: e }); }
    return [degraded ? 503 : 200, extra ? { ...body, ...extra } : body];
  }
  // Vue publique de la santé (correctif de revue) : depuis Internet, seulement l'état, la version (déjà publique dans
  // le client et dist/version.json), le protocole et les compteurs affichés par l'accueil. Le détail (mémoire, CPU,
  // boucle, compteurs WebSocket et d'erreurs, sauvegardes) donnerait à un attaquant une mesure en direct de l'effet
  // de ses requêtes : il est réservé aux requêtes de la machine elle-même (curl localhost, healthcheck Docker,
  // ci-local, load-test) et aux requêtes portant le jeton HEALTH_TOKEN (Authorization: Bearer … ou X-Health-Token).
  const PUBLIC_HEALTH = ['ok', 'status', 'error', 'version', 'commit', 'proto', 'online', 'rooms'];
  const tokenHash = config.healthToken ? createHash('sha256').update(config.healthToken).digest() : null;
  function healthDetailAllowed(req) {
    if (isLoopback(clientAddress(req, config.trustProxy, config.proxyHops))) return true; // requête locale directe
    if (!tokenHash) return false;
    const given = bearer(req) || (typeof req.headers['x-health-token'] === 'string' ? req.headers['x-health-token'].trim() : null);
    return !!given && timingSafeEqual(createHash('sha256').update(given).digest(), tokenHash);
  }
  function healthRoute({ req }) {
    const [st, body] = health();
    if (healthDetailAllowed(req)) return [st, body];
    return [st, Object.fromEntries(PUBLIC_HEALTH.filter(k => body[k] !== undefined).map(k => [k, body[k]]))];
  }

  function requireUser(req) {
    const user = auth.userFromToken(bearer(req));
    if (!user) throw new HttpError(401, 'UNAUTHORIZED');
    return user;
  }

  // Table des routes : [méthode, motif, handler(ctx) -> [status, body] | body]
  const routes = [
    ['GET', /^\/api\/health$/, healthRoute, 'health'],
    ['POST', /^\/api\/auth\/register$/, async ({ req }) => {
      const b = await readBody(req);
      return [201, await auth.register(b.pseudo, b.password)];
    }, 'auth'],
    ['POST', /^\/api\/auth\/login$/, async ({ req }) => {
      const b = await readBody(req);
      const key = 'p:' + String(b.pseudo || '').trim().normalize('NFC').toLowerCase().slice(0, 40);
      // B2 : pendant le blocage, TOUTE tentative est refusée, même avec le bon mot de passe (sinon le blocage ne
      // protège de rien : il suffisait de continuer à essayer) ; le compteur ne monte qu'en cas d'échec. Code propre
      // LOGIN_LOCKED (le client affiche « réessayez plus tard », pas « dans une minute ») et Retry-After.
      if (loginSlots(key) >= config.loginFails) {
        const wait = Math.max(1, Math.ceil(pseudoFailLimit.retryAfterMs(key) / 1000) || 1);
        throw new HttpError(429, 'LOGIN_LOCKED', { 'retry-after': String(wait) });
      }
      loginInflight.set(key, (loginInflight.get(key) || 0) + 1); // place réservée AVANT la vérification
      try { return await auth.login(b.pseudo, b.password); }
      catch (e) { if (e.code === 'BAD_CREDENTIALS') pseudoFailLimit(key); throw e; } // échec compté avant de libérer
      finally { const n = (loginInflight.get(key) || 1) - 1; if (n > 0) loginInflight.set(key, n); else loginInflight.delete(key); }
    }, 'auth'],
    ['POST', /^\/api\/auth\/logout$/, ({ req }) => {
      const t = bearer(req);
      if (t) auth.logout(t);
      return { ok: true };
    }],
    ['GET', /^\/api\/me$/, ({ req }) => ({ user: publicUser(requireUser(req)) })],
    ['PATCH', /^\/api\/me$/, async ({ req }) => {
      const user = requireUser(req);
      const patch = sanitizePatch(await readBody(req, ME_BODY_LIMIT), user);
      return { user: publicUser(db.updateUser(user.id, patch)) };
    }],
    ['DELETE', /^\/api\/me$/, async ({ req }) => {
      const user = requireUser(req);
      const b = await readBody(req);
      await auth.deleteAccount(user.id, b.password);
      revoked(user.id); // ses connexions de jeu ouvertes sont fermées (B13)
      return { ok: true };
    }],
    ['POST', /^\/api\/me\/password$/, async ({ req }) => {
      const user = requireUser(req);
      const b = await readBody(req);
      await auth.changePassword(user.id, b.oldPassword, b.newPassword);
      // toutes les sessions existantes sont révoquées ; une nouvelle est remise à l'appelant
      db.deleteUserSessions(user.id);
      revoked(user.id); // les connexions de jeu déjà authentifiées sont fermées aussi (B13)
      return { ok: true, token: db.createSession(user.id) };
    }],
    ['GET', /^\/api\/leaderboard$/, ({ url }) => {
      const mode = url.searchParams.get('mode') || 'manager';
      if (mode !== 'manager' && mode !== 'arena') throw bad();
      return { mode, rows: db.leaderboard(mode) };
    }],
    ['GET', /^\/api\/users\/([^/]+)$/, ({ match }) => {
      let pseudo;
      try { pseudo = decodeURIComponent(match[1]); } catch { throw bad(); }
      const user = db.getUserByPseudo(pseudo);
      if (!user) throw new HttpError(404, 'NOT_FOUND');
      return { user: publicProfile(user) };
    }],
    ['GET', /^\/api\/rooms$/, () => ({ rooms: getRooms ? getRooms() : [] })],
    // A5 : durées de conservation réellement appliquées par ce serveur (page « Confidentialité ») — rien de personnel
    ['GET', /^\/api\/legal$/, () => ({ retention: { ...RETENTION, backupDays: config.backupKeep ?? RETENTION.backupDays, migrationBackupDays: config.migrationBackupDays ?? RETENTION.migrationBackupDays } })],
  ];

  async function handle(req, res) {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch { return false; }
    if (url.pathname !== '/api' && !url.pathname.startsWith('/api/')) return false;

    // identifiant de requête : renvoyé dans x-request-id et repris dans le journal (rapprocher un signalement)
    const rid = randomBytes(6).toString('hex'), t0 = Date.now();
    const path = url.pathname.replace(/\/+$/, '') || '/';
    let status = 500;
    counters.requests++;
    try {
      const ip = ipOf(req);
      const isHealth = path === '/api/health';
      if (!(isHealth ? healthLimit(ip) : apiLimit(ip))) { counters.limited++; throw new HttpError(429, 'RATE_LIMITED'); }

      let pathMatched = false;
      for (const [method, re, fn, group] of routes) {
        const match = re.exec(path);
        if (!match) continue;
        pathMatched = true;
        if (method !== req.method) continue;
        if (group === 'auth' && !authLimit(ip)) { counters.limited++; throw new HttpError(429, 'RATE_LIMITED'); }
        const out = await fn({ req, url, match });
        const [st, body] = Array.isArray(out) ? out : [200, out];
        status = st;
        send(res, status, body, { 'x-request-id': rid });
        return true;
      }
      throw pathMatched ? new HttpError(405, 'METHOD_NOT_ALLOWED') : new HttpError(404, 'NOT_FOUND');
    } catch (err) {
      const known = err instanceof HttpError ? err.status : STATUS[err?.code];
      status = known || 500;
      if (known) send(res, status, { error: err.code }, { 'x-request-id': rid, ...(err.headers || {}) });
      else {
        counters.errors5xx++;
        logger.error("erreur interne de l'API", { rid, method: req.method, route: routeOf(path), err });
        send(res, 500, { error: 'SERVER_ERROR' }, { 'x-request-id': rid });
      }
    } finally {
      if (logger.enabled?.('debug')) logger.debug('api', { rid, method: req.method, route: routeOf(path), status, ms: Date.now() - t0 });
    }
    return true;
  }

  handle.close = () => { authLimit.stop(); apiLimit.stop(); pseudoFailLimit.stop(); healthLimit.stop(); };
  handle.health = health;
  return handle;
}

// ELO de l'adversaire lu À JOUR (B5) : la salle ne connaît que celui du moment de la connexion (hello), faux dès le
// deuxième match sur la même connexion (revanche). L'adversaire est `oppUserId` s'il est fourni, sinon, en Manager
// 1 contre 1, l'autre entrée du même match. Les deux classements sont lus AVANT d'appliquer le résultat.
function withCurrentOppElo(db, entries) {
  return entries.map((e, i) => {
    const en = e?.entry;
    if (!en || !en.vsHuman || en.oppElo == null) return e;
    const oppId = e.oppUserId ?? (entries.length === 2 && en.mode === 'manager' ? entries[1 - i]?.userId : null);
    const elo = oppId ? db.getUserById(oppId)?.stats?.[en.mode]?.elo : undefined;
    return Number.isFinite(elo) ? { ...e, entry: { ...en, oppElo: elo } } : e;
  });
}

// Applique les résultats d'un match aux comptes existants (appelé par les salons)
export async function reportResults(db, entries) {
  const out = [];
  const participants = [];
  for (const { userId, entry } of withCurrentOppElo(db, entries || [])) {
    let r = null;
    const user = db.updateUser(userId, (u) => { r = applyMatchResult(u, entry); });
    if (!user || !r) continue;
    out.push({ userId, ...r });
    participants.push({ userId, result: entry.result }); // identifiant seulement (B11) : retiré avec le compte
  }
  if (entries?.length) {
    const first = entries[0].entry || {};
    db.recordMatch({ mode: first.mode, date: first.date || new Date().toISOString(), participants });
  }
  return out;
}
