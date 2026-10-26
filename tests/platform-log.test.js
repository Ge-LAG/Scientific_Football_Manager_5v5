// W-064 A3 — journal JSON (une ligne par événement) : niveaux, champs, secrets masqués, erreurs, redirection de
// console.*, étiquettes d'adresse IP sans l'adresse.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createLogger, parseLevel, parseFormat, redact, serializeError, bridgeConsole, createIpTagger, loggerFromEnv, SECRET_KEY } from "../server/log.js";

const capture = (opts = {}) => {
  const lines = [];
  const log = createLogger({ now: () => new Date("2026-10-20T08:00:00.000Z"), write: (l, lvl) => lines.push({ l, lvl }), ...opts });
  return { log, lines, json: () => lines.map(x => JSON.parse(x.l)) };
};

test("une ligne JSON par événement : time, level, msg et champs ; niveaux filtrés ; flux d'erreur pour warn et plus", () => {
  const { log, lines, json } = capture({ level: "info" });
  log.debug("détail");
  log.info("démarrage", { port: 8787 });
  log.warn("attention");
  log.error("échec");
  assert.equal(lines.length, 3, "debug filtré au niveau info");
  for (const { l } of lines) { assert.ok(l.endsWith("\n")); assert.equal(l.trim().split("\n").length, 1, "une seule ligne"); }
  assert.deepEqual(json()[0], { time: "2026-10-20T08:00:00.000Z", level: "info", msg: "démarrage", port: 8787 });
  assert.deepEqual(lines.map(x => x.lvl), ["info", "warn", "error"]);
  assert.equal(log.enabled("debug"), false); assert.equal(log.enabled("error"), true);
  const silent = capture({ level: "silent" }); silent.log.fatal("rien"); assert.equal(silent.lines.length, 0);
  const all = capture({ level: "debug" }); all.log.debug("x"); assert.equal(all.lines.length, 1);
});

test("aucun secret : mots de passe, jetons, sels, empreintes, autorisations masqués à toute profondeur ; « passes » conservé", () => {
  const { log, json } = capture();
  log.info("connexion", { pseudo: "Ada", password: "secret12", body: { oldPassword: "a", newPassword: "b", token: "t0k", nested: { authorization: "Bearer xyz", passHash: "abc", salt: "s", sessionToken: "q" } }, cookie: "c=1", stats: { passes: 12, shots: 3 } });
  const rec = json()[0];
  const flat = JSON.stringify(rec);
  for (const secret of ["secret12", "t0k", "Bearer xyz", "abc\"", "\"s\"", "\"q\"", "c=1"]) assert.ok(!flat.includes(secret), `fuite : ${secret}`);
  assert.equal(rec.password, "[masqué]"); assert.equal(rec.body.nested.authorization, "[masqué]"); assert.equal(rec.body.nested.passHash, "[masqué]");
  assert.equal(rec.stats.passes, 12, "statistique de match conservée");
  assert.equal(rec.pseudo, "Ada");
  for (const k of ["password", "passwd", "oldPassword", "passHash", "token", "accessToken", "secret", "Authorization", "cookie", "salt", "hash", "apiKey", "api_key", "sessions"]) assert.ok(SECRET_KEY.test(k), k);
  for (const k of ["passes", "compass", "pseudo", "sessionCount", "users", "rooms", "lastSaveAt"]) assert.ok(!SECRET_KEY.test(k), k);
});

test("erreurs : type, code, message, pile ; cause ; Error en second argument ; valeurs bornées (circulaire, longueur, profondeur)", () => {
  const { log, json } = capture();
  const e = Object.assign(new Error("disque plein"), { code: "ENOSPC" });
  e.cause = new TypeError("bas niveau");
  log.error("sauvegarde", e);
  log.error("sauvegarde", { err: e, failures: 2 });
  const [a, b] = json();
  assert.equal(a.err.type, "Error"); assert.equal(a.err.code, "ENOSPC"); assert.equal(a.err.message, "disque plein"); assert.match(a.err.stack, /disque plein/);
  assert.equal(a.err.cause.type, "TypeError");
  assert.equal(b.failures, 2); assert.equal(b.err.code, "ENOSPC");
  const circ = { a: 1 }; circ.self = circ;
  assert.equal(redact(circ).self, "[circulaire]");
  assert.ok(redact("x".repeat(10000)).length < 4100);
  assert.equal(redact({ a: { b: { c: { d: { e: { f: 1 } } } } } }).a.b.c.d.e, "[…]");
  assert.equal(redact(Buffer.alloc(5)), "[5 octets]");
  assert.equal(serializeError("texte"), "texte");
});

test("niveau et format depuis l'environnement ; enfant avec champs fixes ; format lisible", () => {
  assert.equal(parseLevel("WARN"), "warn"); assert.equal(parseLevel("bavard"), "info"); assert.equal(parseLevel(undefined), "info");
  assert.equal(parseFormat("pretty"), "pretty"); assert.equal(parseFormat("xml"), "json");
  const lines = [];
  const log = loggerFromEnv({ LOG_LEVEL: "error" }, { write: l => lines.push(l) });
  log.warn("non"); log.error("oui");
  assert.equal(lines.length, 1);
  const { log: root, json } = capture();
  root.child({ component: "db" }).info("copie", { date: "2026-10-20" });
  assert.deepEqual(json()[0], { time: "2026-10-20T08:00:00.000Z", level: "info", msg: "copie", component: "db", date: "2026-10-20" });
  const pretty = capture({ format: "pretty" });
  pretty.log.warn("plafond", { n: 3 });
  assert.match(pretty.lines[0].l, /^\d\d:\d\d:\d\d\.\d{3} WARN  plafond n=3\n$/);
});

test("console.* redirigé vers le journal (code partagé des salles), Error extraite ; restauration", () => {
  const { log, json } = capture({ level: "debug" });
  const fake = { log() {}, info() {}, warn() {}, error() {}, debug() {} };
  const restore = bridgeConsole(log, fake);
  fake.error("[room]", "ABC123", new Error("boum"));
  fake.log("info", 3);
  const [a, b] = json();
  assert.equal(a.level, "error"); assert.equal(a.msg, "[room] ABC123"); assert.equal(a.err.message, "boum");
  assert.equal(b.level, "info"); assert.equal(b.msg, "info 3");
  const before = fake.error; restore(); assert.notEqual(fake.error, before);
});

test("étiquette d'adresse IP : stable dans le processus, différente d'une adresse à l'autre, jamais l'adresse elle-même", () => {
  const tag = createIpTagger();
  assert.equal(tag("203.0.113.9"), tag("203.0.113.9"));
  assert.notEqual(tag("203.0.113.9"), tag("203.0.113.10"));
  assert.ok(!tag("203.0.113.9").includes("203"));
  assert.notEqual(createIpTagger()("203.0.113.9"), tag("203.0.113.9"), "sel propre à chaque processus");
});
