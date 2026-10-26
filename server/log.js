// Journal du serveur (W-064 A3) : une ligne JSON par événement (« JSON Lines »), avec un niveau et un horodatage,
// lisible par PM2, journald, Docker ou un collecteur. Aucun secret : les champs dont le nom évoque un mot de passe,
// un jeton, un sel, une empreinte, un cookie ou une autorisation sont masqués, quelle que soit leur profondeur.
// Les adresses IP ne sont jamais écrites en clair : `ipTag(ip)` donne une étiquette courte, stable pendant la vie du
// processus (sel aléatoire), qui permet de recouper les lignes sans conserver l'adresse.
//
// LOG_LEVEL : debug | info (défaut) | warn | error | fatal | silent — LOG_FORMAT : json (défaut) | pretty (lisible).
import { format } from "node:util";
import { createHash, randomBytes } from "node:crypto";

export const LEVELS = Object.freeze({ debug: 10, info: 20, warn: 30, error: 40, fatal: 50, silent: Infinity });
const NAMES = ["debug", "info", "warn", "error", "fatal"];

export function parseLevel(value, fallback = "info") {
  const k = String(value ?? "").trim().toLowerCase();
  return Object.hasOwn(LEVELS, k) ? k : fallback;
}
export const parseFormat = value => (String(value ?? "").trim().toLowerCase() === "pretty" ? "pretty" : "json");

// noms de champs masqués (« passHash », « oldPassword », « authorization », « sessionToken », « api_key »…) ;
// « passes » (statistique de match) ou « compass » ne le sont pas
export const SECRET_KEY = /password|passwd|passhash|^pass$|^pwd$|token|secret|authori[sz]ation|cookie|salt$|hash$|credential|api[-_]?key|private[-_]?key|^sessions?$|sessionid/i;
const MAX_STRING = 4000, MAX_ITEMS = 50, MAX_DEPTH = 5;

/** Erreur → objet sérialisable (type, code, message, pile). */
export function serializeError(e) {
  if (!(e instanceof Error)) return redact(e);
  const out = { type: e.name || "Error", message: clip(String(e.message ?? "")) };
  if (e.code !== undefined) out.code = String(e.code);
  if (e.stack) out.stack = clip(String(e.stack));
  if (e.cause !== undefined) out.cause = e.cause instanceof Error ? { type: e.cause.name, code: e.cause.code, message: clip(String(e.cause.message ?? "")) } : redact(e.cause, 1);
  return out;
}
const clip = s => (s.length > MAX_STRING ? s.slice(0, MAX_STRING) + "…" : s);

/** Copie sans secrets, bornée (profondeur, longueur des textes et des listes, références circulaires). */
export function redact(value, depth = 0, seen = new WeakSet()) {
  if (value == null || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "string") return clip(value);
  if (typeof value === "function" || typeof value === "symbol") return undefined;
  if (value instanceof Error) return serializeError(value);
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (typeof value !== "object") return String(value);
  if (seen.has(value)) return "[circulaire]";
  if (depth >= MAX_DEPTH) return "[…]";
  seen.add(value);
  if (Buffer.isBuffer(value)) return `[${value.length} octets]`;
  if (Array.isArray(value)) {
    const arr = value.slice(0, MAX_ITEMS).map(v => redact(v, depth + 1, seen));
    if (value.length > MAX_ITEMS) arr.push(`[+${value.length - MAX_ITEMS}]`);
    return arr;
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (SECRET_KEY.test(k)) { out[k] = "[masqué]"; continue; }
    const r = redact(v, depth + 1, seen);
    if (r !== undefined) out[k] = r;
  }
  return out;
}

const pad = (n, w = 2) => String(n).padStart(w, "0");
function prettyLine(rec) {
  const d = new Date(rec.time);
  const time = Number.isNaN(d.getTime()) ? rec.time : `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
  const { time: _t, level, msg, err, ...rest } = rec;
  const kv = Object.entries(rest).map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`).join(" ");
  return `${time} ${level.toUpperCase().padEnd(5)} ${msg}${kv ? " " + kv : ""}${err ? `\n  ${err.stack || `${err.type}: ${err.message}`}` : ""}\n`;
}

const defaultWrite = (line, level) => (LEVELS[level] >= LEVELS.warn ? process.stderr : process.stdout).write(line);

/**
 * Journal à niveaux. `write(line, level)` reçoit chaque ligne terminée par « \n » (stdout/stderr par défaut).
 * log.info("message", { champ: valeur }) ; log.error("message", erreur) ou log.error("message", { err, … }).
 */
export function createLogger({ level = "info", format: fmt = "json", write = defaultWrite, now = () => new Date(), base = {} } = {}) {
  const min = LEVELS[parseLevel(level)];
  const emit = (name, msg, fields) => {
    if (LEVELS[name] < min) return;
    let extra = fields;
    if (extra instanceof Error) extra = { err: extra };
    const rec = { time: now().toISOString(), level: name, msg: clip(String(msg ?? "")), ...redact({ ...base, ...(extra && typeof extra === "object" ? extra : {}) }) };
    if (extra?.err !== undefined) rec.err = serializeError(extra.err);
    let line;
    try { line = fmt === "pretty" ? prettyLine(rec) : JSON.stringify(rec) + "\n"; }
    catch { line = JSON.stringify({ time: rec.time, level: name, msg: rec.msg }) + "\n"; }
    try { write(line, name); } catch { /* journal indisponible : jamais une raison de tomber */ }
  };
  const log = {};
  for (const n of NAMES) log[n] = (msg, fields) => emit(n, msg, fields);
  log.level = parseLevel(level);
  log.enabled = name => LEVELS[name] >= min;
  log.child = fields => createLogger({ level, format: fmt, write, now, base: { ...base, ...fields } });
  return log;
}

/** Journal selon l'environnement (LOG_LEVEL, LOG_FORMAT). */
export const loggerFromEnv = (env = process.env, opts = {}) => createLogger({ level: parseLevel(env.LOG_LEVEL), format: parseFormat(env.LOG_FORMAT), ...opts });

/** Journal muet (tests, outils). */
export const silentLogger = () => createLogger({ level: "silent" });

/**
 * Redirige console.* vers le journal (lancement direct seulement) : le code partagé avec le navigateur (salles,
 * lobby) écrit avec console.error ; ses lignes deviennent elles aussi du JSON. Renvoie la fonction de restauration.
 */
export function bridgeConsole(log, target = console) {
  const orig = { log: target.log, info: target.info, warn: target.warn, error: target.error, debug: target.debug };
  const route = lvl => (...args) => {
    const err = args.find(a => a instanceof Error);
    const rest = err ? args.filter(a => a !== err) : args;
    log[lvl](rest.length ? format(...rest) : err?.message || "", err ? { err } : undefined);
  };
  target.log = route("info"); target.info = route("info"); target.warn = route("warn"); target.error = route("error"); target.debug = route("debug");
  return () => Object.assign(target, orig);
}

/** Étiquette d'adresse IP : empreinte salée (sel propre au processus), jamais l'adresse elle-même. */
export function createIpTagger(salt = randomBytes(16)) {
  return ip => createHash("sha256").update(salt).update(String(ip ?? "")).digest("base64url").slice(0, 10);
}
