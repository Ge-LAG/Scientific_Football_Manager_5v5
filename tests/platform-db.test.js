// W-064 A3 — fichier de données : verrou (un seul serveur par fichier), écriture durable (fsync), migrations
// versionnées avec copie intégrale AVANT modification, fichier trop récent refusé, temporaires abandonnés nettoyés,
// sauvegarde ratée signalée puis retentée.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, readdir, rm, utimes, stat } from "node:fs/promises";
import { tmpdir, hostname } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { openDb, writeAtomic, DATA_VERSION } from "../server/db.js";
import { acquireLock, lockIsLive, lockPathOf, readLock, LOCK_STALE_MS } from "../server/lock.js";
import { migrate, MIGRATIONS, dataVersionOf } from "../server/migrate.js";
import { createLogger } from "../server/log.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
async function tmp(t) {
  const d = await mkdtemp(path.join(tmpdir(), "pss-db-"));
  t.after(() => rm(d, { recursive: true, force: true }));
  return d;
}
const quiet = { logger: createLogger({ level: "silent" }) };
const exists = p => stat(p).then(() => true, () => false);
// processus Node vivant le temps du test (verrou « d'un autre serveur »)
function sleeper() {
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore", windowsHide: true });
  return { pid: child.pid, stop: () => new Promise(r => { child.on("exit", r); child.kill(); }) };
}

test("verrou : une deuxième ouverture du même fichier est refusée (DATA_LOCKED) ; fermeture → verrou retiré, réouverture possible", async t => {
  const dir = await tmp(t);
  const file = path.join(dir, "db.json");
  const db = await openDb(file, quiet);
  const lock = await readLock(lockPathOf(file));
  assert.equal(lock.info.pid, process.pid); assert.equal(lock.info.host, hostname()); assert.match(lock.info.token, /^[0-9a-f]{16}$/);
  await assert.rejects(openDb(file, quiet), e => e.code === "DATA_LOCKED" && /déjà utilisé par un autre serveur/.test(e.message));
  await db.close();
  assert.equal(await exists(lockPathOf(file)), false, "verrou retiré à la fermeture");
  const again = await openDb(file, quiet);
  await again.close();
});

test("verrou d'un autre processus vivant → refus ; processus arrêté → verrou périmé repris (avertissement) ; autre machine : selon le battement", async t => {
  const dir = await tmp(t);
  const file = path.join(dir, "db.json");
  const lockFile = lockPathOf(file);
  const other = sleeper();
  try {
    await writeFile(lockFile, JSON.stringify({ pid: other.pid, host: hostname(), startedAt: "2026-10-20T08:00:00Z", token: "x" }));
    await assert.rejects(openDb(file, quiet), e => e.code === "DATA_LOCKED" && e.message.includes(String(other.pid)));
  } finally { await other.stop(); }
  const warnings = [];
  const db = await openDb(file, { logger: createLogger({ write: l => warnings.push(JSON.parse(l)) }) });
  assert.ok(warnings.some(w => w.level === "warn" && /verrou périmé/.test(w.msg) && w.oldPid === other.pid), "reprise signalée");
  await db.close();
  // autre machine (volume partagé) : refus tant que son battement est récent, reprise quand il s'est arrêté
  await writeFile(lockFile, JSON.stringify({ pid: 1, host: "autre-machine", token: "y" }));
  await assert.rejects(openDb(file, quiet), e => e.code === "DATA_LOCKED" && /autre-machine/.test(e.message));
  const old = new Date(Date.now() - LOCK_STALE_MS - 5000);
  await utimes(lockFile, old, old);
  const db2 = await openDb(file, quiet);
  await db2.close();
});

test("lockIsLive : même machine = processus vivant (même figé, sans battement) sauf redémarrage ; autre machine = battement ; notre propre PID non tenu = vie antérieure", () => {
  const now = 1_000_000, fresh = now - 1000, old = now - LOCK_STALE_MS - 1;
  const L = (info, mtimeMs = fresh) => ({ info, mtimeMs });
  const opts = { now, host: "h1", pid: 1, alive: pid => pid === 42, boot: 5000 };
  assert.equal(lockIsLive(null, opts), false);
  assert.equal(lockIsLive(L({ pid: 42, host: "h1" }), opts), true, "processus vivant sur cette machine");
  assert.equal(lockIsLive(L({ pid: 43, host: "h1" }), opts), false, "processus arrêté");
  // correctif de revue : un serveur suspendu > 30 s (veille, docker pause) garde son verrou tant que son processus vit
  assert.equal(lockIsLive(L({ pid: 42, host: "h1", boot: 5000 }, old), opts), true, "processus vivant mais figé : verrou gardé (avant : repris, deux écrivains au réveil)");
  assert.equal(lockIsLive(L({ pid: 42, host: "h1" }, old), opts), true, "ancien format sans `boot` : le processus vivant fait foi");
  assert.equal(lockIsLive(L({ pid: 42, host: "h1", boot: 5000 + 3600 }, old), opts), false, "machine redémarrée depuis : le PID appartient à un autre programme");
  assert.equal(lockIsLive(L({ pid: 42, host: "h1", boot: 5000 + 60 }, old), opts), true, "écart d'estimation du démarrage toléré");
  assert.equal(lockIsLive(L({ pid: 43, host: "h1", boot: 5000 }, old), opts), false, "processus arrêté et plus de battement");
  assert.equal(lockIsLive(L({ pid: 1, host: "h1" }), opts), false, "notre PID (1 dans un conteneur) d'une vie antérieure");
  assert.equal(lockIsLive(L({ pid: 7, host: "h2" }), opts), true, "autre machine qui bat");
  assert.equal(lockIsLive(L({ pid: 7, host: "h2" }, old), opts), false, "autre machine arrêtée");
  assert.equal(lockIsLive(L(null), opts), true, "illisible mais récent : prudence");
  assert.equal(lockIsLive(L(null, old), opts), false, "illisible et sans battement : périmé");
});

test("acquireLock : le battement rafraîchit la date du verrou ; release() idempotente ne supprime que SON verrou", async t => {
  const dir = await tmp(t);
  const file = path.join(dir, "x.lock");
  const release = await acquireLock(file, { beatMs: 30 });
  const old = new Date(Date.now() - 60_000); await utimes(file, old, old);
  // le battement vérifie d'abord que le verrou est toujours le nôtre (lecture), puis le rafraîchit : attente bornée
  for (let i = 0; i < 100 && Date.now() - (await stat(file)).mtimeMs >= 10_000; i++) await new Promise(r => setTimeout(r, 30));
  assert.ok(Date.now() - (await stat(file)).mtimeMs < 10_000, "battement");
  // un autre a repris le verrou entre-temps : release() ne le supprime pas
  await writeFile(file, JSON.stringify({ pid: 9, host: "h", token: "autre" }));
  await release(); await release();
  assert.equal(await exists(file), true);
});

test("serveur lancé directement sur des données verrouillées : refus clair, code de sortie 1", async t => {
  const dir = await tmp(t);
  const file = path.join(dir, "db.json");
  // ce processus de test est vivant, sur la même machine, avec un autre PID que le serveur lancé
  await writeFile(lockPathOf(file), JSON.stringify({ pid: process.pid, host: hostname(), startedAt: new Date().toISOString(), token: "t" }));
  const child = spawn(process.execPath, [path.join(ROOT, "server", "index.js")], { env: { ...process.env, PORT: "0", HOST: "127.0.0.1", DATA_FILE: file, ENV_FILE: path.join(dir, "absent.env") }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let out = ""; child.stdout.on("data", b => { out += b; }); child.stderr.on("data", b => { out += b; });
  const code = await new Promise(r => { const k = setTimeout(() => { child.kill(); r("timeout"); }, 15000); child.on("exit", c => { clearTimeout(k); r(c); }); });
  assert.equal(code, 1, out);
  assert.match(out, /\[démarrage impossible\] fichier de données déjà utilisé par un autre serveur/);
  const line = out.split("\n").find(l => l.includes("démarrage impossible"));
  assert.equal(JSON.parse(line).level, "fatal", "journal JSON");
  assert.equal(JSON.parse(line).code, "DATA_LOCKED");
});

test("écriture atomique et durable : open → écriture → fsync → fermeture → renommage → fsync du dossier (POSIX) ; échec → temporaire supprimé", async () => {
  const calls = [];
  const fh = name => ({ writeFile: async () => calls.push(`write:${name}`), sync: async () => calls.push(`sync:${name}`), close: async () => calls.push(`close:${name}`) });
  const fs = {
    open: async (p, flags) => { const name = p.endsWith(".tmp") ? "tmp" : "dir"; calls.push(`open:${name}:${flags}`); return fh(name); },
    rename: async (a, b) => calls.push(`rename:${path.basename(b)}`),
    rm: async () => calls.push("rm"),
  };
  await writeAtomic(path.join("d", "data.json"), "{}", { fs, platform: "linux" });
  assert.deepEqual(calls, ["open:tmp:w", "write:tmp", "sync:tmp", "close:tmp", "rename:data.json", "open:dir:r", "sync:dir", "close:dir"]);
  calls.length = 0;
  await writeAtomic(path.join("d", "data.json"), "{}", { fs, platform: "win32" });
  assert.deepEqual(calls, ["open:tmp:w", "write:tmp", "sync:tmp", "close:tmp", "rename:data.json"], "Windows : pas d'ouverture de dossier");
  calls.length = 0;
  const failing = { ...fs, open: async () => ({ writeFile: async () => { throw Object.assign(new Error("plein"), { code: "ENOSPC" }); }, sync: async () => {}, close: async () => calls.push("close") }) };
  await assert.rejects(writeAtomic("data.json", "{}", { fs: failing, platform: "linux" }), e => e.code === "ENOSPC");
  assert.deepEqual(calls, ["close", "rm"], "temporaire fermé puis supprimé, jamais renommé sur la cible");
});

test("migration v1 → v2 : copie intégrale du fichier AVANT toute écriture, puis historique des matchs par identifiant seulement", async t => {
  const dir = await tmp(t);
  const file = path.join(dir, "lableague.json");
  const v1 = {
    version: 1,
    users: { u1: { id: "u1", pseudo: "Ada", pseudoLower: "ada", stats: {} } },
    sessions: {},
    matches: [
      { mode: "manager", date: "2026-01-01", participants: [{ pseudo: "ADA", result: "W" }, { pseudo: "Fantome", result: "L" }] },
      { mode: "arena", date: "2026-01-02", participants: [{ pseudo: "Fantome", result: "D" }] },
      { mode: "arena", date: "2026-01-03", participants: [{ userId: "u1", result: "W" }] },
    ],
  };
  const raw = JSON.stringify(v1, null, 1);
  await writeFile(file, raw);
  const order = [];
  const writer = async (f, content) => {
    if (path.resolve(f) === path.resolve(file)) {
      const copies = await readdir(path.join(dir, "backups")).catch(() => []);
      const pre = copies.find(n => /^lableague-avant-v2-depuis-v1-\d{8}T\d{6}Z\.json$/.test(n));
      order.push(pre ? "données (copie déjà faite)" : "données SANS copie");
      if (pre) assert.equal(await readFile(path.join(dir, "backups", pre), "utf8"), raw, "copie octet pour octet du fichier d'origine");
    }
    return writeAtomic(f, content);
  };
  const lines = [];
  const db = await openDb(file, { writer, logger: createLogger({ write: l => lines.push(JSON.parse(l)) }), now: () => new Date("2026-10-20T08:15:00Z") });
  await db.close();
  assert.deepEqual(order, ["données (copie déjà faite)"], "une seule écriture des données (la migration), après la copie");
  const after = JSON.parse(await readFile(file, "utf8"));
  assert.equal(after.version, DATA_VERSION);
  assert.deepEqual(after.matches, [
    { mode: "manager", date: "2026-01-01", participants: [{ userId: "u1", result: "W" }] },
    { mode: "arena", date: "2026-01-03", participants: [{ userId: "u1", result: "W" }] },
  ], "pseudo remplacé par l'identifiant ; compte disparu retiré ; match sans participant retiré");
  assert.ok(!JSON.stringify(after.matches).includes("pseudo"));
  assert.ok(lines.some(l => l.msg === "données migrées" && l.from === 1 && l.to === 2 && /backups\/lableague-avant-v2/.test(l.backup)));
  const copies = await readdir(path.join(dir, "backups"));
  assert.equal(copies.filter(n => n.includes("avant-v2")).length, 1);
  const daily = copies.find(n => /^lableague-\d{4}-\d{2}-\d{2}\.json$/.test(n));
  assert.equal(JSON.parse(await readFile(path.join(dir, "backups", daily), "utf8")).version, 2, "copie quotidienne prise APRÈS la migration");
  // réouverture : déjà à jour, aucune nouvelle copie de migration
  const db2 = await openDb(file, { ...quiet, now: () => new Date("2026-10-21T08:15:00Z") }); await db2.close();
  assert.equal((await readdir(path.join(dir, "backups"))).filter(n => n.includes("avant-v")).length, 1);
});

test("fichier d'une version plus récente : refusé sans être modifié (retour arrière du code) ; verrou libéré", async t => {
  const dir = await tmp(t);
  const file = path.join(dir, "db.json");
  const raw = JSON.stringify({ version: DATA_VERSION + 5, users: {}, sessions: {}, matches: [] });
  await writeFile(file, raw);
  await assert.rejects(openDb(file, quiet), e => e.code === "DATA_TOO_NEW" && /plus récente/.test(e.message) && /n'a pas été modifié/.test(e.message));
  assert.equal(await readFile(file, "utf8"), raw);
  assert.equal(await exists(lockPathOf(file)), false, "verrou libéré après le refus");
  assert.equal(await exists(path.join(dir, "backups")), false, "aucune copie ni rotation");
  // version illisible : traité comme un fichier illisible (jamais écrasé)
  await writeFile(file, JSON.stringify({ version: "deux", users: {} }));
  await assert.rejects(openDb(file, quiet), e => e.code === "DATA_UNREADABLE");
});

test("migrate() : pure (entrée intacte), enchaîne les étapes, version absente = 1, erreurs explicites", () => {
  const input = { users: {}, matches: [{ participants: [{ pseudo: "x", result: "W" }] }] };
  const snapshot = JSON.stringify(input);
  const r = migrate(input);
  assert.equal(JSON.stringify(input), snapshot, "entrée non modifiée");
  assert.deepEqual(r.applied, ["1→2"]); assert.equal(r.from, 1); assert.equal(r.to, DATA_VERSION); assert.deepEqual(r.data.matches, []);
  assert.equal(dataVersionOf({}), 1); assert.ok(Number.isNaN(dataVersionOf({ version: 0 })));
  const chain = migrate({ version: 1, n: 0 }, { target: 3, migrations: { 1: d => ({ ...d, n: d.n + 1 }), 2: d => ({ ...d, n: d.n * 10 }) } });
  assert.deepEqual(chain.data, { version: 3, n: 10 }); assert.deepEqual(chain.applied, ["1→2", "2→3"]);
  assert.throws(() => migrate({ version: 1 }, { target: 3, migrations: { 1: d => d } }), e => e.code === "MIGRATION_MISSING");
  assert.throws(() => migrate({ version: 9 }), e => e.code === "DATA_TOO_NEW");
  assert.throws(() => migrate([]), e => e.code === "DATA_INVALID");
  assert.equal(typeof MIGRATIONS[DATA_VERSION - 1], "function", "chaque version a sa migration");
  assert.ok(Object.isFrozen(MIGRATIONS));
});

test("démarrage : fichiers temporaires abandonnés (arrêt brutal pendant une écriture) supprimés, ceux d'un autre fichier conservés", async t => {
  const dir = await tmp(t);
  const file = path.join(dir, "db.json");
  await writeFile(file, JSON.stringify({ version: DATA_VERSION, users: {}, sessions: {}, matches: [] }));
  const { mkdir } = await import("node:fs/promises");
  await mkdir(path.join(dir, "backups"));
  const mine = [path.join(dir, ".db.json.4242.deadbeef.tmp"), path.join(dir, "backups", ".db-2026-01-01.json.4242.cafebabe.tmp")];
  const foreign = [path.join(dir, ".autre.json.4242.deadbeef.tmp"), path.join(dir, "notes.tmp")];
  for (const f of [...mine, ...foreign]) await writeFile(f, "x");
  const db = await openDb(file, quiet); await db.close();
  for (const f of mine) assert.equal(await exists(f), false, f);
  for (const f of foreign) assert.equal(await exists(f), true, f);
});

test("sauvegarde ratée : état exposé (code, date, échecs), nouvelles tentatives automatiques, puis rétablie", async t => {
  const dir = await tmp(t);
  const file = path.join(dir, "db.json");
  let failures = 2;
  const writer = async (f, content) => {
    if (path.resolve(f) === path.resolve(file) && content.includes("Fermat") && failures > 0) { failures--; throw Object.assign(new Error("disque plein"), { code: "ENOSPC" }); }
    return writeAtomic(f, content);
  };
  const lines = [];
  const db = await openDb(file, { writer, saveDelayMs: 10, retryMs: [30, 30], logger: createLogger({ write: l => lines.push(JSON.parse(l)) }) });
  t.after(() => db.close().catch(() => {}));
  assert.deepEqual({ ...db.saveStatus(), lastSaveAt: null }, { lastSaveAt: null, error: null, errorAt: null, failures: 0, pending: false });
  db.createUser({ pseudo: "Fermat", passHash: "h", salt: "s" });
  const until = async (pred, ms = 3000) => { const t0 = Date.now(); while (!pred()) { if (Date.now() - t0 > ms) throw new Error("délai dépassé"); await new Promise(r => setTimeout(r, 5)); } };
  await until(() => db.saveStatus().error === "ENOSPC");
  const s1 = db.saveStatus();
  assert.equal(s1.pending, true); assert.ok(s1.failures >= 1); assert.match(s1.errorAt, /^\d{4}-\d\d-\d\dT/);
  await until(() => db.saveStatus().error === null && db.saveStatus().lastSaveAt);
  assert.equal(db.saveStatus().failures, 0); assert.equal(db.saveStatus().pending, false);
  assert.equal(Object.values(JSON.parse(await readFile(file, "utf8")).users)[0].pseudo, "Fermat", "données écrites après la reprise, sans nouvelle modification");
  const errs = lines.filter(l => l.msg === "échec de la sauvegarde des données");
  assert.equal(errs.length, 2); assert.equal(errs[0].err.code, "ENOSPC"); assert.equal(errs[0].level, "error");
  assert.ok(lines.some(l => l.msg === "sauvegarde rétablie" && l.after === 2));
});
