// W-064 A7 — porte de qualité locale scripts/ci-local.mjs : options, plan des étapes, arrêt à la première erreur,
// résumés des sorties, détection de Python et de npm, ports, attente de la santé, validation de la méthode (index
// « stale » d'une copie fraîche), vérifications HTTP/WebSocket contre le vrai serveur (dist minimal temporaire).
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { brotliCompressSync, gzipSync } from "node:zlib";
import {
  parseArgs, planSteps, runPipeline, summarizeTest, summarizeSmoke, findPython, npmCommand, portFree, freePort,
  waitForHealth, validateMethod, runCommand, httpChecks, main, UsageError, StepError, SMOKE_PRESETS, STEPS, METHOD_SAME_CONTENT,
} from "../scripts/ci-local.mjs";
import { createServer } from "../server/index.js";
import { PROTOCOL_VERSION } from "../shared/protocol.js";
import { createLogger } from "../server/log.js";

test("options : valeurs par défaut, formes --x valeur et --x=valeur, préréglages des parcours", () => {
  const d = parseArgs([]);
  assert.equal(d.port, null); assert.deepEqual(d.smoke, SMOKE_PRESETS.quick); assert.equal(d.slow, 2);
  assert.equal(d.keepGoing, false); assert.equal(d.retries, 0); assert.equal(d.timeoutMin, 60); assert.equal(d.strictMethod, false);
  const o = parseArgs(["--port", "8794", "--smoke", "full", "--slow=3", "--skip", "test,build", "--keep-going", "--retries", "1", "--report", "r.json", "--out=x", "--verbose", "--strict-method", "--timeout-min", "30"]);
  assert.equal(o.port, 8794); assert.deepEqual(o.smoke, SMOKE_PRESETS.full); assert.equal(o.slow, 3);
  assert.deepEqual([...o.skip], ["test", "build"]); assert.equal(o.keepGoing, true); assert.equal(o.retries, 1);
  assert.equal(o.report, "r.json"); assert.equal(o.out, "x"); assert.equal(o.verbose, true); assert.equal(o.strictMethod, true); assert.equal(o.timeoutMin, 30);
  assert.deepEqual(parseArgs(["--smoke", "legal,online,legal"]).smoke, ["legal", "online"]);
  assert.deepEqual(parseArgs(["--smoke", "none"]).smoke, []);
  assert.equal(parseArgs(["-h"]).help, true);
});

test("options invalides : refusées avec un message clair (8787 = serveur réel, jamais pris)", () => {
  for (const [argv, re] of [
    [["--port", "8787"], /serveur réel/], [["--port", "abc"], /entier/], [["--port", "70000"], /entier/],
    [["--smoke", "nope"], /parcours inconnu « nope »/], [["--skip", "lint"], /étape inconnue « lint »/], [["--only", "x"], /étape inconnue/],
    [["--slow", "0"], /--slow/], [["--retries", "9"], /0 à 3/], [["--frobnicate"], /option inconnue/], [["--port"], /valeur manquante/], [["--out", "--verbose"], /valeur manquante/],
  ]) assert.throws(() => parseArgs(argv), e => e instanceof UsageError && re.test(e.message), argv.join(" "));
});

test("plan : toutes les étapes dans l'ordre ; serveur ajouté pour http/smoke ; sans parcours, pas d'étape smoke", () => {
  assert.deepEqual(planSteps(parseArgs([])), [...STEPS]);
  assert.deepEqual(planSteps(parseArgs(["--smoke", "none"])), ["test", "build", "method", "server", "http"]);
  assert.deepEqual(planSteps(parseArgs(["--only", "http"])), ["server", "http"]);
  assert.deepEqual(planSteps(parseArgs(["--only", "smoke", "--smoke", "legal"])), ["server", "smoke"]);
  assert.deepEqual(planSteps(parseArgs(["--only", "test,method"])), ["test", "method"]);
  assert.deepEqual(planSteps(parseArgs(["--skip", "test,build,method"])), ["server", "http", "smoke"]);
  assert.throws(() => planSteps(parseArgs(["--skip", "server"])), /besoin du serveur/);
  assert.deepEqual(planSteps(parseArgs(["--skip", "server,http", "--smoke", "none"])), ["test", "build", "method"]);
});

test("enchaînement : arrêt à la première erreur, étapes suivantes « non lancées », verdict rouge ; --keep-going continue", async () => {
  const ran = [], printed = [];
  const handlers = {
    test: async () => { ran.push("test"); return { summary: "708 réussis" }; },
    build: async () => { ran.push("build"); throw new StepError("échec du build", { tail: ["", "ligne 1", "erreur : x"], log: "build.log" }); },
    method: async () => { ran.push("method"); return { summary: "OK", note: "remarque" }; },
    server: async () => { ran.push("server"); throw new Error("port pris"); },
    http: async () => { ran.push("http"); },
    smoke: async () => { ran.push("smoke"); },
  };
  let t = 0;
  const r = await runPipeline(STEPS, handlers, { print: l => printed.push(l), now: () => (t += 1000) });
  assert.equal(r.ok, false);
  assert.deepEqual(ran, ["test", "build"], "rien après l'échec");
  assert.deepEqual(r.results.map(x => [x.name, x.status]), [["test", "ok"], ["build", "fail"], ["method", "skip"], ["server", "skip"], ["http", "skip"], ["smoke", "skip"]]);
  assert.match(r.results[2].summary, /arrêt après l'échec de « build »/);
  assert.deepEqual(r.results[1].tail, ["ligne 1", "erreur : x"]);
  assert.equal(r.results[1].log, "build.log");
  assert.ok(printed.some(l => /^✔ tests \(npm test\) — 708 réussis \(1 s\)$/.test(l)), printed.join("\n"));
  assert.ok(printed.some(l => /^✖ build \(npm run build\) — échec du build/.test(l)));
  assert.ok(printed.some(l => /│ erreur : x/.test(l)) && printed.some(l => /journal : build\.log/.test(l)));
  // --keep-going : tout est tenté, sauf ce qui a besoin du serveur tombé
  ran.length = 0;
  const k = await runPipeline(STEPS, handlers, { keepGoing: true, print: () => {} });
  assert.deepEqual(ran, ["test", "build", "method", "server"]);
  assert.equal(k.ok, false);
  assert.deepEqual(k.results.slice(4).map(x => [x.name, x.status, x.summary]), [["http", "skip", "non lancé : serveur de test indisponible"], ["smoke", "skip", "non lancé : serveur de test indisponible"]]);
  assert.equal(k.results[2].note, "remarque");
  // tout vert
  const green = await runPipeline(["test", "method"], handlers, { print: () => {} });
  assert.equal(green.ok, true);
});

test("résumés : compteurs de node:test et tests en échec ; étapes des scripts smoke (✔/✖, OK/ÉCHEC, OK/FAIL)", () => {
  const out = ["✔ a (1ms)", "✖ b fait n'importe quoi (3ms)", "ℹ tests 710", "ℹ suites 0", "ℹ pass 709", "ℹ fail 1", "ℹ cancelled 0", "ℹ duration_ms 151234.5", "✖ failing tests:", "✖ b fait n'importe quoi (3ms)"];
  const s = summarizeTest(out);
  assert.equal(s.tests, 710); assert.equal(s.pass, 709); assert.equal(s.fail, 1);
  assert.deepEqual(s.failed, ["✖ b fait n'importe quoi (3ms)"]);
  assert.equal(s.text, "709 réussis, 1 en échec"); assert.equal(s.duration_ms, 151234.5);
  assert.equal(summarizeTest(["rien"]).text, "résultat illisible");
  assert.deepEqual(summarizeSmoke(["📸 x", "✔ Accueil", "✔ Arène", "✖ Réglages — délai", "ℹ info"]), { ok: 2, fail: 1, failed: ["✖ Réglages — délai"] });
  assert.deepEqual(summarizeSmoke(["OK   marque", "ÉCHEC logo — taille", "OK audio (3 s)", "FAIL bundle (1 s)"]), { ok: 2, fail: 2, failed: ["ÉCHEC logo — taille", "FAIL bundle (1 s)"] });
});

test("Python : variable PYTHON d'abord, raccourci du Microsoft Store et Python 2 écartés, py -3 sous Windows", () => {
  const answers = { "/opt/py": { status: 0, stdout: "Python 3.12.1" }, "python3.11": { status: 9009, stdout: "", stderr: "Python est introuvable" }, python3: { status: 0, stdout: "Python 2.7.18" }, python: null, "py -3": { status: 0, stdout: "Python 3.11.9" } };
  const probe = (cmd, args) => { const r = answers[[cmd, ...args].join(" ")]; if (r === null) throw new Error("ENOENT"); return r || { status: 1 }; };
  assert.deepEqual(findPython({ env: { PYTHON: "/opt/py" }, platform: "linux", probe }), { cmd: "/opt/py", args: [], version: "3.12" });
  assert.deepEqual(findPython({ env: {}, platform: "win32", probe }), { cmd: "py", args: ["-3"], version: "3.11" });
  assert.equal(findPython({ env: {}, platform: "linux", probe }), null);
  assert.deepEqual(findPython({ env: {}, platform: "linux", probe: cmd => (cmd === "python3" ? { status: 0, stdout: "", stderr: "Python 3.10.4" } : { status: 1 }) }), { cmd: "python3", args: [], version: "3.10" });
});

test("npm sans shell : npm-cli.js de l'installation de Node ; sinon « npm » par le shell", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "pss-npm-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cli = path.join(dir, "node_modules", "npm", "bin", "npm-cli.js");
  await mkdir(path.dirname(cli), { recursive: true }); await writeFile(cli, "");
  assert.deepEqual(npmCommand({}, path.join(dir, "node.exe")), { cmd: path.join(dir, "node.exe"), args: [cli], shell: false });
  assert.deepEqual(npmCommand({ npm_execpath: cli }, "/usr/bin/node"), { cmd: "/usr/bin/node", args: [cli], shell: false });
  assert.deepEqual(npmCommand({ npm_execpath: "/x/yarn.js" }, path.join(dir, "absent", "node")), { cmd: "npm", args: [], shell: true });
});

test("ports : un port libre est libre, un port écouté ne l'est plus", async () => {
  const port = await freePort();
  assert.equal(await portFree(port), true);
  const srv = net.createServer(s => s.end());
  await new Promise(r => srv.listen(port, "127.0.0.1", r));
  try { assert.equal(await portFree(port), false); } finally { await new Promise(r => srv.close(r)); }
  assert.equal(await portFree(port), true);
});

test("santé : attend le 200 { ok:true }, refuse un autre build, signale un serveur arrêté ou muet", async () => {
  let calls = 0;
  const srv = http.createServer((req, res) => {
    calls++;
    if (calls < 3) { res.writeHead(503, { "content-type": "application/json" }).end('{"ok":false}'); return; }
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, version: "4.0.0", commit: "abc" }));
  });
  await new Promise(r => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const sleep = () => new Promise(r => setTimeout(r, 5));
  try {
    const body = await waitForHealth(base, { expect: { version: "4.0.0", commit: "abc" }, sleep, timeoutMs: 5000 });
    assert.equal(body.version, "4.0.0"); assert.ok(calls >= 3);
    await assert.rejects(waitForHealth(base, { expect: { version: "4.0.0", commit: "zzz" }, sleep }), e => e instanceof StepError && /un autre build répond/.test(e.message));
    await assert.rejects(waitForHealth(base, { isAlive: () => false, sleep }), /s'est arrêté au démarrage/);
  } finally { await new Promise(r => srv.close(r)); }
  const closed = await freePort();
  await assert.rejects(waitForHealth(`http://127.0.0.1:${closed}`, { timeoutMs: 300, sleep }), e => e instanceof StepError && /santé du serveur indisponible/.test(e.message));
});

test("méthode : commande officielle ; index « stale » d'une copie fraîche → même validation à dates ignorées ; --strict-method", async () => {
  const py = { cmd: "python3.11", args: [] };
  const fake = (...answers) => { const calls = []; return { calls, run: async (cmd, args) => { calls.push([cmd, ...args]); return answers.shift(); } }; };
  const ok = { code: 0, lines: ["OK: 112 HTML records; links, dependencies, lifecycle structure and generated views verified."] };
  const stale = { code: 1, lines: ["ERROR: Generated index/view stale; run reindex"] };
  let f = fake(ok);
  assert.deepEqual(await validateMethod({ python: py, run: f.run, root: "/repo" }), { ok: true, summary: ok.lines[0] });
  assert.deepEqual(f.calls, [["python3.11", "-B", path.join("/repo", ".method", "tools", "method.py"), "validate", "--project-ready"]], "-B : aucun __pycache__ écrit dans .method/tools");
  f = fake(stale, ok);
  const r = await validateMethod({ python: py, run: f.run, root: "/repo" });
  assert.equal(r.ok, true); assert.match(r.summary, /seules les dates de fichiers diffèrent/); assert.match(r.note, /reindex/);
  assert.deepEqual(f.calls[1], ["python3.11", "-B", "-c", METHOD_SAME_CONTENT, path.join("/repo", ".method")]);
  f = fake(stale);
  assert.equal((await validateMethod({ python: py, run: f.run, root: "/repo", strict: true })).ok, false);
  assert.equal(f.calls.length, 1, "strict : pas de seconde validation");
  f = fake({ code: 1, lines: ["ERROR: work/W-064.html: broken link x"] });
  const broken = await validateMethod({ python: py, run: f.run, root: "/repo" });
  assert.equal(broken.ok, false); assert.match(broken.summary, /broken link/); assert.equal(f.calls.length, 1, "vraie erreur : jamais contournée");
  f = fake(stale, { code: 1, lines: ["ERROR: Generated index/view stale; run reindex"] });
  const real = await validateMethod({ python: py, run: f.run, root: "/repo" });
  assert.equal(real.ok, false); assert.match(real.summary, /index de la méthode périmé/);
  // le programme de secours ne fait que remplacer les dates des sources inchangées, puis appelle la validation officielle
  assert.match(METHOD_SAME_CONTENT, /s\.get\('sha256'\) == e\['sha256'\] and s\.get\('size'\) == e\['size'\]/);
  assert.match(METHOD_SAME_CONTENT, /m\.main\(\['--root', str\(root\), 'validate', '--project-ready'\]\)/);
  assert.doesNotMatch(METHOD_SAME_CONTENT, /reindex|write_text|atomic_write/);
});

test("processus : sortie capturée et journalisée, code de sortie, délai dépassé = arrêt du processus", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "pss-run-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const log = path.join(dir, "x.log");
  const r = await runCommand(process.execPath, ["-e", "console.log('un'); console.error('deux'); process.exit(3)"], { logFile: log });
  assert.equal(r.code, 3); assert.deepEqual(r.lines.filter(Boolean).sort(), ["deux", "un"]);
  const { readFile } = await import("node:fs/promises");
  assert.match(await readFile(log, "utf8"), /un/);
  const t0 = Date.now();
  const slow = await runCommand(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { timeoutMs: 400 });
  assert.equal(slow.timedOut, true); assert.notEqual(slow.code, 0);
  assert.ok(Date.now() - t0 < 30000, "arrêté au délai, jamais laissé tourner (taskkill peut prendre quelques secondes sur un poste chargé)");
  const missing = await runCommand(path.join(dir, "introuvable.exe"), []);
  assert.ok(missing.error || missing.code !== 0);
});

test("vérifications HTTP/WebSocket contre le vrai serveur (dist minimal) : en-têtes, santé, conservation, Brotli, 404, welcome", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "pss-ci-http-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const dist = path.join(dir, "dist");
  await mkdir(path.join(dist, "assets"), { recursive: true });
  const js = "console.log('Pro Scientific Soccer');".repeat(50);
  await writeFile(path.join(dist, "index.html"), '<!doctype html><html><head><script type="module" crossorigin src="/assets/index-AbCd1234.js"></script></head><body><div id="root"></div></body></html>');
  await writeFile(path.join(dist, "assets", "index-AbCd1234.js"), js);
  await writeFile(path.join(dist, "assets", "index-AbCd1234.js.br"), brotliCompressSync(js));
  await writeFile(path.join(dist, "assets", "index-AbCd1234.js.gz"), gzipSync(js));
  const build = { version: "4.0.0", commit: "abcdef1234", proto: PROTOCOL_VERSION };
  const app = await createServer({ port: 0, host: "127.0.0.1", dataFile: path.join(dir, "data.json"), distDir: dist, build, logger: createLogger({ level: "silent" }) });
  try {
    const checks = await httpChecks(`http://127.0.0.1:${app.port}`, build);
    assert.deepEqual(checks.filter(c => !c.ok).map(c => `${c.name} : ${c.detail}`), []);
    assert.equal(checks.length, 7);
    // un autre build répond : la santé le signale
    const other = await httpChecks(`http://127.0.0.1:${app.port}`, { ...build, commit: "0000000000" });
    assert.deepEqual(other.filter(c => !c.ok).map(c => c.short), ["santé"]);
  } finally { await app.close(); }
});

test("programme : options invalides → code 2 sans rien lancer ; --help → 0", async () => {
  const errors = [], logs = [];
  const e0 = console.error, l0 = console.log;
  console.error = m => errors.push(String(m)); console.log = m => logs.push(String(m));
  try {
    assert.equal(await main(["--port", "8787"]), 2);
    assert.equal(await main(["--only", "http", "--skip", "server"]), 2);
    assert.equal(await main(["--help"]), 0);
  } finally { console.error = e0; console.log = l0; }
  assert.match(errors[0], /serveur réel/); assert.match(errors[1], /besoin du serveur/);
  assert.match(logs.join("\n"), /Porte de qualité locale/); assert.match(logs.join("\n"), /--smoke <liste>/);
});

test("smoke-legal.mjs suit les règles communes des scripts smoke (SMOKE_SLOW, SMOKE_URL, une seule attente, PAGELOAD)", async () => {
  const { readFile } = await import("node:fs/promises");
  const s = await readFile(new URL("../scripts/smoke-legal.mjs", import.meta.url), "utf8");
  assert.match(s, /process\.env\.SMOKE_SLOW/); assert.match(s, /process\.env\.SMOKE_URL/);
  assert.equal((s.match(/const SLOW =/g) || []).length, 1);
  assert.match(s, /const waitMs = ms => ms \* SLOW/);
  assert.equal((s.match(/waitFor\s*[:=]\s*async/g) || []).length, 1);
  assert.match(s, /Date\.now\(\) - t0 < waitMs\(ms\)/);
  assert.match(s, /const sleep = ms => new Promise\(r => setTimeout\(r, waitMs\(ms\)\)\)/);
  assert.equal((s.match(/new Promise\(r => setTimeout/g) || []).length, 2);
  assert.match(s, /PAGELOAD = 60000/); assert.match(s, /waitFor\([^;]*PAGELOAD/);
  assert.doesNotMatch(s, /localhost:8787/, "jamais le serveur réel par défaut");
});
