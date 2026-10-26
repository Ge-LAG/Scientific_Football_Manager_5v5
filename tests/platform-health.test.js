// W-064 A3 — santé enrichie (/api/health) : version, sauvegardes (503 si la dernière a échoué), retard de la boucle
// d'événements, CPU, mémoire, salles, temps réel, erreurs ; limite propre ; identifiant de requête ; journal JSON du
// serveur (démarrage, erreurs internes sans secret, refus de connexions sans adresse en clair) ; fichier .env.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import { createServer } from "../server/index.js";
import { createApi } from "../server/api.js";
import { openDb, writeAtomic } from "../server/db.js";
import { createAuth } from "../server/auth.js";
import { loadConfig } from "../server/config.js";
import { createLogger } from "../server/log.js";
import { createRuntimeMonitor, memorySnapshot, slowLoop } from "../server/health.js";
import { healthReachable } from "../src/net/health.js";
import { PROTOCOL_VERSION } from "../shared/protocol.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BUILD = { version: "4.0.0", commit: "abc1234def", proto: PROTOCOL_VERSION };
const cleanup = [];
after(async () => { for (const f of cleanup.reverse()) await f(); });
async function serve(opts = {}) {
  const d = mkdtempSync(path.join(tmpdir(), "pss-health-"));
  const lines = [];
  const s = await createServer({ port: 0, host: "127.0.0.1", dataFile: path.join(d, "db.json"), build: BUILD, log: l => lines.push(l), ...opts, config: { ...loadConfig({}), ...(opts.config || {}) } });
  cleanup.push(async () => { await s.close().catch(() => {}); rmSync(d, { recursive: true, force: true }); });
  return { s, d, base: `http://127.0.0.1:${s.port}`, lines, json: () => lines.filter(l => l.startsWith("{")).map(l => JSON.parse(l)) };
}
const until = async (pred, ms = 4000) => { const t0 = Date.now(); for (;;) { const v = await pred(); if (v) return v; if (Date.now() - t0 > ms) throw new Error("délai dépassé"); await new Promise(r => setTimeout(r, 20)); } };

test("santé : version, sauvegardes, boucle d'événements, CPU, mémoire, salles, temps réel, erreurs — jamais de chemin ni de secret", async () => {
  const { base, d } = await serve();
  const r = await fetch(base + "/api/health");
  assert.equal(r.status, 200);
  assert.match(r.headers.get("x-request-id"), /^[0-9a-f]{12}$/);
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.equal(r.headers.get("cache-control"), "no-store");
  const h = await r.json();
  assert.equal(h.ok, true); assert.equal(h.status, "ok"); assert.equal(h.error, undefined);
  assert.equal(h.version, "4.0.0"); assert.equal(h.commit, "abc1234def"); assert.equal(h.proto, PROTOCOL_VERSION);
  assert.equal(typeof h.uptime, "number"); assert.equal(h.users, 0); assert.equal(h.online, 0); assert.equal(h.rooms, 0);
  assert.match(h.backup, /^\d{4}-\d\d-\d\d$/); assert.equal(h.backupError, null);
  assert.deepEqual(Object.keys(h.save).sort(), ["error", "errorAt", "failures", "lastSaveAt", "pending"]);
  assert.equal(h.save.error, null);
  for (const k of ["meanMs", "p50Ms", "p99Ms", "maxMs"]) assert.equal(typeof h.loop[k], "number", k);
  assert.equal(typeof h.elu, "number"); assert.equal(typeof h.cpuPct, "number"); assert.equal(typeof h.windowS, "number");
  assert.ok(h.memory.rssMB > 0 && h.memory.heapUsedMB > 0);
  assert.deepEqual(h.roomsDetail, { manager: 0, arena: 0, playing: 0 });
  assert.deepEqual(Object.keys(h.ws).sort(), ["clients", "oversized", "refused", "skipped", "terminated", "throttled"]);
  assert.deepEqual(h.http, { htmlUncompressed: 0 });
  assert.deepEqual(h.errors, { uncaught: 0, rejections: 0, http5xx: 0 });
  assert.ok(h.api.requests >= 1);
  const flat = JSON.stringify(h);
  assert.ok(!flat.includes(d) && !flat.includes(d.replace(/\\/g, "\\\\")) && !/[A-Za-z]:\\\\|\/tmp\//.test(flat), "aucun chemin");
});

test("santé : le retard de la boucle d'événements est mesuré (blocage de 150 ms → max ≥ 100 ms) ; fenêtre ralentie signalée", async () => {
  const windows = [];
  const mon = createRuntimeMonitor({ windowMs: 60_000, resolution: 10, onWindow: w => windows.push(w) });
  try {
    await new Promise(r => setTimeout(r, 50));
    const t0 = performance.now(); while (performance.now() - t0 < 150) { /* boucle bloquée */ }
    await new Promise(r => setTimeout(r, 40));
    const s = mon.snapshot();
    assert.ok(s.loop.maxMs >= 100, JSON.stringify(s.loop));
    // CPU : mesuré, mais le temps processeur compté par l'OS peut être nul sur 0,4 s quand le poste est saturé
    // (Windows, autres processus) — seule la forme est garantie ; le retard de boucle, lui, est certain
    assert.ok(s.elu > 0 && Number.isFinite(s.cpuPct) && s.cpuPct >= 0, JSON.stringify(s));
    mon.rotate();
    assert.equal(windows.length, 1); assert.ok(windows[0].loop.maxMs >= 100, "fenêtre complète transmise (journal)");
    assert.ok(mon.snapshot().loop.maxMs >= 100, "la fenêtre précédente complète reste lisible juste après la rotation");
  } finally { mon.stop(); }
  assert.equal(slowLoop({ loop: { maxMs: 1500, p99Ms: 20 } }), true, "blocage > 1 s");
  assert.equal(slowLoop({ loop: { maxMs: 400, p99Ms: 250 } }), true, "p99 > 200 ms");
  assert.equal(slowLoop({ loop: { maxMs: 400, p99Ms: 30 } }), false);
  assert.equal(slowLoop(null), false);
  const m = memorySnapshot({ rss: 104857600, heapUsed: 52428800, heapTotal: 62914560, external: 1048576 });
  assert.deepEqual(m, { rssMB: 100, heapUsedMB: 50, heapTotalMB: 60, externalMB: 1 });
});

test("santé : 503 « degraded » tant que la dernière sauvegarde a échoué (disque plein), puis 200 après la reprise ; le client reste en ligne", async () => {
  let fail = false;
  const writer = async (f, content) => { if (fail && f.endsWith("db.json")) throw Object.assign(new Error("plein"), { code: "ENOSPC" }); return writeAtomic(f, content); };
  const { base, json } = await serve({ dbOptions: { writer, saveDelayMs: 10, retryMs: [40] } });
  fail = true;
  const reg = await fetch(base + "/api/auth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pseudo: "Curie", password: "radium88" }) });
  assert.equal(reg.status, 201, "le jeu continue (données en mémoire)");
  const bad = await until(async () => { const r = await fetch(base + "/api/health"); return r.status === 503 ? r.json() : null; });
  assert.equal(bad.ok, false); assert.equal(bad.status, "degraded"); assert.equal(bad.error, "DEGRADED");
  assert.equal(bad.save.error, "ENOSPC"); assert.ok(bad.save.failures >= 1); assert.equal(bad.save.pending, true);
  assert.ok(json().some(l => l.level === "error" && l.msg === "échec de la sauvegarde des données" && l.component === "db" && l.err.code === "ENOSPC"));
  fail = false;
  const good = await until(async () => { const r = await fetch(base + "/api/health"); return r.status === 200 ? r.json() : null; });
  assert.equal(good.save.error, null); assert.match(good.save.lastSaveAt, /^\d{4}-/);
  // client : un 503 DEGRADED garde le serveur « joignable » ; toute autre erreur le ferme
  assert.equal(healthReachable({ status: 503, code: "DEGRADED" }), true);
  for (const e of [{ status: 503, code: "NETWORK" }, { status: 500, code: "SERVER_ERROR" }, { code: "NETWORK" }, null]) assert.equal(healthReachable(e), false, JSON.stringify(e));
});

test("journal du serveur : démarrage en JSON (version, commit, port) ; refus de connexion temps réel sans adresse en clair", async () => {
  const { s, json } = await serve({ config: { wsPerIp: 1 } });
  const start = json().find(l => /en ligne sur/.test(l.msg));
  assert.equal(start.level, "info"); assert.equal(start.version, "4.0.0"); assert.equal(start.commit, "abc1234def"); assert.equal(start.port, s.port); assert.match(start.time, /^\d{4}-\d\d-\d\dT/);
  const open = () => new Promise(r => { const ws = new WebSocket(`ws://127.0.0.1:${s.port}/ws`); ws.on("open", () => r(ws)); });
  const a = await open();
  const b = new WebSocket(`ws://127.0.0.1:${s.port}/ws`);
  const code = await new Promise(r => b.on("close", c => r(c)));
  assert.equal(code, 1013);
  a.close();
  const h = await (await fetch(`http://127.0.0.1:${s.port}/api/health`)).json();
  assert.equal(h.ws.refused, 1);
  const warn = json().find(l => l.msg === "connexion temps réel refusée : plafond atteint");
  assert.equal(warn.level, "warn"); assert.match(warn.ipTag, /^[A-Za-z0-9_-]{10}$/);
  assert.ok(!JSON.stringify(json()).includes("127.0.0.1\",") && !JSON.stringify(warn).includes("127.0.0.1"), "adresse jamais écrite");
});

test("API : erreur interne → 500 + x-request-id repris dans le journal, sans en-tête d'autorisation ; accès en debug avec pseudo masqué", async () => {
  const lines = [];
  const db = await openDb(":memory:");
  const api = createApi({ db, auth: createAuth(db), getRooms: () => { throw new Error("salles indisponibles"); }, config: loadConfig({}), logger: createLogger({ level: "debug", write: l => lines.push(JSON.parse(l)) }) });
  const server = http.createServer(async (req, res) => { if (!(await api(req, res))) res.writeHead(404).end(); });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const r = await fetch(base + "/api/rooms", { headers: { authorization: "Bearer jeton-secret-123" } });
    assert.equal(r.status, 500); assert.deepEqual(await r.json(), { error: "SERVER_ERROR" });
    const rid = r.headers.get("x-request-id");
    const err = lines.find(l => l.level === "error");
    assert.equal(err.rid, rid); assert.equal(err.route, "/api/rooms"); assert.equal(err.err.message, "salles indisponibles");
    await fetch(base + "/api/users/Marie%20Curie");
    const access = lines.filter(l => l.msg === "api");
    assert.ok(access.some(l => l.route === "/api/users/:pseudo" && l.status === 404 && typeof l.ms === "number"));
    const flat = JSON.stringify(lines);
    assert.ok(!flat.includes("jeton-secret-123") && !flat.includes("Marie"), "ni jeton ni pseudo dans le journal");
    assert.equal(api.health()[1].api.errors5xx, 1);
  } finally { api.close(); server.close(); }
});

test("lancement direct : fichier .env lu (ENV_FILE) sans écraser les variables déjà définies ; journal JSON", async () => {
  const { s, d } = await serve();
  const envFile = path.join(d, "test.env");
  writeFileSync(envFile, `PORT=${s.port}\nHOST=127.0.0.1\nLOG_LEVEL=info\n`); // port déjà pris : prouve que .env est lu
  const env = { ...process.env, ENV_FILE: envFile, DATA_FILE: path.join(d, "autre.json") };
  delete env.PORT; delete env.HOST;
  const child = spawn(process.execPath, [path.join(ROOT, "server", "index.js")], { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let out = ""; child.stdout.on("data", b => { out += b; }); child.stderr.on("data", b => { out += b; });
  const code = await new Promise(r => { const k = setTimeout(() => { child.kill(); r("timeout"); }, 15000); child.on("exit", c => { clearTimeout(k); r(c); }); });
  assert.equal(code, 1, out);
  const fatal = out.split("\n").filter(l => l.startsWith("{")).map(l => JSON.parse(l)).find(l => l.level === "fatal");
  assert.match(fatal.msg, new RegExp(`\\[démarrage impossible\\] le port ${s.port} est déjà utilisé`));
  assert.equal(fatal.code, "EADDRINUSE");
});
