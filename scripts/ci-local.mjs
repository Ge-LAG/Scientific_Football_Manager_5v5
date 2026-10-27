#!/usr/bin/env node
// Porte de qualité locale (W-064 A7) : la CI GitHub n'a pas de crédits Actions, tout se vérifie sur ce poste.
// Enchaîne, en s'arrêtant à la première erreur : tests (npm test) → build (npm run build) → validation de la méthode
// (python .method/tools/method.py validate --project-ready) → serveur de test jetable (vrai point d'entrée
// server/index.js, données temporaires, port libre) → vérifications HTTP et WebSocket → parcours navigateur (smoke)
// → arrêt du serveur et nettoyage. Code de sortie : 0 si tout est vert, 1 sinon (2 : options invalides).
//
//   node scripts/ci-local.mjs [options]          (ou : npm run ci:local -- [options])
//     --port <n>          port du serveur de test (défaut : un port libre ; 8787, le serveur réel, est refusé)
//     --smoke <liste>     parcours navigateur : quick (défaut : legal,browser,online) | full | none
//                         | liste parmi legal, browser, online, uat2, brand, audio, input, ui, screens (ui et screens : hors préréglages)
//     --slow <x>          facteur d'attente SMOKE_SLOW des parcours (défaut 2 : Chrome sans GPU, 1 à 3 images/s)
//     --skip <étapes>     étapes à sauter parmi test, build, method, server, http, smoke (ex. --skip test,build)
//     --only <étapes>     n'exécuter que ces étapes (le serveur est ajouté si http ou smoke en ont besoin)
//     --keep-going        continuer après une erreur (le verdict reste « échec »)
//     --retries <n>       nouvel essai d'un parcours navigateur raté (0 par défaut ; signalé dans le bilan)
//     --timeout-min <n>   délai maximal par étape, en minutes (défaut 60)
//     --out <dossier>     journaux et captures (défaut : smoke-out/ci-<date>, ignoré par Git)
//     --report <fichier>  bilan JSON (étapes, durées, verdict, remarques)
//     --verbose           affiche toute la sortie des étapes (sinon : dans <out>/<étape>.log, fin affichée en cas d'erreur)
//     --strict-method     refuser un index de méthode dont seules les dates de fichiers diffèrent (copie fraîche)
//
// Prérequis : Node ≥ 22.12, Python 3 (python3.11 / python3 / python, ou variable PYTHON) pour la méthode,
// Chrome ou Edge pour les parcours (variable CHROME sinon). Documentation : docs/PRODUCTION.md (« Porte de qualité »).
import { spawn, spawnSync } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, openSync, closeSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const STEPS = Object.freeze(["test", "build", "method", "server", "http", "smoke"]);
export const LABELS = Object.freeze({
  test: "tests (npm test)", build: "build (npm run build)", method: "méthode (validate --project-ready)",
  server: "serveur de test", http: "vérifications HTTP et WebSocket", smoke: "parcours navigateur",
});
// Parcours navigateur : script et arguments (adresse du serveur, dossier de captures, options propres au script)
export const SMOKES = Object.freeze({
  legal: { script: "scripts/smoke-legal.mjs", args: (url, out) => [url, out] },
  browser: { script: "scripts/smoke-browser.mjs", args: (url, out) => [url, out] },
  online: { script: "scripts/smoke-online.mjs", args: (url, out) => [url, out] },
  uat2: { script: "scripts/smoke-uat2.mjs", args: (url, out) => [url, out, "td002,td003,td006,td007,td008,w033,w037,w038,w039"] }, // TD-004 : validation visuelle du PO
  brand: { script: "scripts/smoke-brand.mjs", args: (url, out) => [url, out] },
  audio: { script: "scripts/smoke-audio.mjs", args: (url, out) => [url, out, path.join(ROOT, "dist")] },
  input: { script: "scripts/smoke-input.mjs", args: (url, out) => [url, out] },
  // interface (W-062), sur demande seulement (longs) : parcours U1–U34 et captures A12 (4 tailles, FR / EN, débordements, contraste)
  ui: { script: "scripts/smoke-ui.mjs", args: (url, out) => [url, out] },
  screens: { script: "scripts/smoke-screens.mjs", args: (url, out) => [url, out] },
});
export const SMOKE_PRESETS = Object.freeze({ quick: ["legal", "browser", "online"], full: ["legal", "browser", "online", "uat2", "brand", "audio", "input"], none: [] });
export const RESERVED_PORTS = Object.freeze([8787]); // serveur réel (recette locale, production)

export class UsageError extends Error {}
/** Erreur d'étape : message court, fin de la sortie et journal pour le diagnostic. */
export class StepError extends Error {
  constructor(message, { tail = [], log = null } = {}) { super(message); this.tail = tail; this.log = log; }
}

// ── Options ──────────────────────────────────────────────────────────────────────────────────────────────────
export function parseArgs(argv) {
  const o = { port: null, smoke: [...SMOKE_PRESETS.quick], slow: 2, skip: new Set(), only: null, keepGoing: false, retries: 0, timeoutMin: 60, out: null, report: null, verbose: false, strictMethod: false, help: false };
  const list = v => String(v ?? "").split(",").map(s => s.trim()).filter(Boolean);
  const steps = (flag, v) => { const l = list(v); for (const s of l) if (!STEPS.includes(s)) throw new UsageError(`${flag} : étape inconnue « ${s} » (étapes : ${STEPS.join(", ")})`); return new Set(l); };
  for (let i = 0; i < argv.length; i++) {
    const a = String(argv[i]);
    const eq = a.startsWith("--") ? a.indexOf("=") : -1;
    const flag = eq > 0 ? a.slice(0, eq) : a;
    const val = () => {
      if (eq > 0) return a.slice(eq + 1);
      const v = argv[++i];
      if (v === undefined || String(v).startsWith("--")) throw new UsageError(`${flag} : valeur manquante`);
      return String(v);
    };
    switch (flag) {
      case "--port": {
        const n = Number(val());
        if (!Number.isInteger(n) || n < 1 || n > 65535) throw new UsageError("--port : entier entre 1 et 65535");
        if (RESERVED_PORTS.includes(n)) throw new UsageError(`--port ${n} : port du serveur réel, jamais utilisé par la porte de qualité`);
        o.port = n; break;
      }
      case "--smoke": {
        const l = list(val());
        if (l.length === 1 && Object.hasOwn(SMOKE_PRESETS, l[0])) o.smoke = [...SMOKE_PRESETS[l[0]]];
        else {
          for (const s of l) if (!Object.hasOwn(SMOKES, s)) throw new UsageError(`--smoke : parcours inconnu « ${s} » (${Object.keys(SMOKES).join(", ")}, ou quick / full / none)`);
          o.smoke = [...new Set(l)];
        }
        break;
      }
      case "--slow": { const n = Number(val()); if (!(n >= 0.5 && n <= 10)) throw new UsageError("--slow : nombre entre 0.5 et 10"); o.slow = n; break; }
      case "--skip": o.skip = steps(flag, val()); break;
      case "--only": o.only = steps(flag, val()); break;
      case "--keep-going": o.keepGoing = true; break;
      case "--retries": { const n = Number(val()); if (!Number.isInteger(n) || n < 0 || n > 3) throw new UsageError("--retries : 0 à 3"); o.retries = n; break; }
      case "--timeout-min": { const n = Number(val()); if (!(n >= 1 && n <= 600)) throw new UsageError("--timeout-min : 1 à 600"); o.timeoutMin = n; break; }
      case "--out": o.out = val(); break;
      case "--report": o.report = val(); break;
      case "--verbose": case "-v": o.verbose = true; break;
      case "--strict-method": o.strictMethod = true; break;
      case "--help": case "-h": o.help = true; break;
      default: throw new UsageError(`option inconnue : ${a} (voir --help)`);
    }
  }
  return o;
}

/** Étapes à exécuter, dans l'ordre ; le serveur est ajouté quand http ou smoke en ont besoin. */
export function planSteps(o) {
  let steps = STEPS.filter(s => (!o.only || o.only.has(s)) && !o.skip.has(s));
  if (!o.smoke.length) steps = steps.filter(s => s !== "smoke");
  const needsServer = steps.includes("http") || steps.includes("smoke");
  if (needsServer && !steps.includes("server")) {
    if (o.skip.has("server")) throw new UsageError("http et smoke ont besoin du serveur de test : ne sautez pas « server »");
    steps = STEPS.filter(s => s === "server" || steps.includes(s));
  }
  return steps;
}

// ── Résumés de sortie ────────────────────────────────────────────────────────────────────────────────────────
/** Compteurs du rapporteur de node:test (« ℹ pass 708 ») et noms des tests en échec. */
export function summarizeTest(lines) {
  const n = {};
  for (const l of lines) { const m = /^\s*ℹ (tests|pass|fail|cancelled|skipped|todo|duration_ms) ([\d.]+)/.exec(l); if (m) n[m[1]] = Number(m[2]); }
  const failed = lines.filter(l => /^\s*✖ /.test(l) && !/failing tests:/.test(l)).map(l => l.trim()).filter((v, i, a) => a.indexOf(v) === i).slice(0, 12);
  const ok = n.pass != null;
  return { ...n, failed, text: ok ? `${n.pass} réussis, ${n.fail || 0} en échec${n.cancelled ? `, ${n.cancelled} annulés` : ""}` : "résultat illisible" }; // durée : affichée par l'enchaînement
}

/** Étapes réussies / ratées des scripts smoke-*.mjs (« ✔ / ✖ », « OK / ÉCHEC » ou « OK / FAIL » selon le script). */
export function summarizeSmoke(lines) {
  const ok = lines.filter(l => /^\s*(✔|OK\b)/.test(l)).length;
  const failed = lines.filter(l => /^\s*(✖|ÉCHEC|FAIL\b)/.test(l)).map(l => l.trim());
  return { ok, fail: failed.length, failed };
}

export const fmtMs = ms => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
};

// ── Processus ────────────────────────────────────────────────────────────────────────────────────────────────
/** Arrête un processus et ses descendants (npm → node --test → tests ; Windows : taskkill /T). */
export function killTree(child, signal = "SIGTERM") {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === "win32") { spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }); return; }
  try { process.kill(-child.pid, signal); } catch { try { child.kill(signal); } catch { /* déjà arrêté */ } }
}

/** npm sans passer par un shell : npm-cli.js de l'installation de Node (sinon « npm » via le shell). */
export function npmCommand(env = process.env, execPath = process.execPath) {
  const candidates = [env.npm_execpath, path.join(path.dirname(execPath), "node_modules", "npm", "bin", "npm-cli.js"), path.join(path.dirname(execPath), "..", "lib", "node_modules", "npm", "bin", "npm-cli.js")];
  const cli = candidates.find(c => c && /npm-cli\.js$/.test(c) && existsSync(c));
  return cli ? { cmd: execPath, args: [cli], shell: false } : { cmd: "npm", args: [], shell: true };
}

/** Python 3 (≥ 3.9) pour la méthode : PYTHON, puis python3.11, python3, python, py -3. */
export function findPython({ env = process.env, platform = process.platform, probe = (cmd, args) => spawnSync(cmd, [...args, "--version"], { encoding: "utf8", timeout: 15000, windowsHide: true }) } = {}) {
  const list = [...(env.PYTHON ? [[env.PYTHON, []]] : []), ["python3.11", []], ["python3", []], ["python", []], ...(platform === "win32" ? [["py", ["-3"]]] : [])];
  for (const [cmd, args] of list) {
    let r;
    try { r = probe(cmd, args); } catch { continue; }
    const m = /Python 3\.(\d+)/.exec(`${r?.stdout || ""}${r?.stderr || ""}`);
    if (r?.status === 0 && m && Number(m[1]) >= 9) return { cmd, args, version: `3.${m[1]}` };
  }
  return null;
}

/**
 * Lance une commande ; sortie copiée dans `logFile` (et à l'écran avec verbose), dernières lignes gardées.
 * Résout { code, signal, timedOut, error, lines } — ne rejette jamais.
 */
export function runCommand(cmd, args, { cwd = ROOT, env = process.env, logFile = null, verbose = false, timeoutMs = 0, shell = false, onChild = null } = {}) {
  return new Promise(resolve => {
    let child;
    try { child = spawn(cmd, args, { cwd, env, shell, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: process.platform !== "win32" }); }
    catch (error) { resolve({ code: null, signal: null, timedOut: false, error, lines: [String(error.message)] }); return; }
    onChild?.(child);
    const log = logFile ? createWriteStream(logFile) : null;
    const lines = []; let partial = "";
    const take = chunk => {
      const s = chunk.toString();
      log?.write(s);
      if (verbose) process.stdout.write(s);
      const parts = (partial + s).split(/\r?\n/);
      partial = parts.pop();
      for (const l of parts) { lines.push(l); if (lines.length > 4000) lines.splice(0, lines.length - 4000); }
    };
    child.stdout.on("data", take); child.stderr.on("data", take);
    let timedOut = false, error = null;
    const timer = timeoutMs ? setTimeout(() => { timedOut = true; killTree(child); }, timeoutMs) : null;
    child.on("error", e => { error = e; });
    child.on("close", (code, signal) => {
      if (timer) clearTimeout(timer);
      if (partial) lines.push(partial);
      onChild?.(null);
      const done = () => resolve({ code, signal, timedOut, error, lines });
      if (log) log.end(done); else done();
    });
  });
}

// ── Réseau ───────────────────────────────────────────────────────────────────────────────────────────────────
/** Port libre ? (ni connexion possible, ni écoute refusée sur 127.0.0.1) */
export async function portFree(port, host = "127.0.0.1") {
  const answers = await new Promise(resolve => {
    const s = net.connect({ port, host });
    s.setTimeout(1500);
    s.once("connect", () => { s.destroy(); resolve(true); });
    s.once("timeout", () => { s.destroy(); resolve(false); });
    s.once("error", () => resolve(false));
  });
  if (answers) return false;
  return new Promise(resolve => {
    const srv = net.createServer();
    srv.once("error", () => resolve(false));
    srv.listen(port, host, () => srv.close(() => resolve(true)));
  });
}

/** Un port libre choisi par le système. */
export function freePort(host = "127.0.0.1") {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, host, () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}

/** Attend `GET /api/health` = 200 { ok:true } ; `expect` ({ version, commit }) vérifie que c'est bien ce build. */
export async function waitForHealth(base, { timeoutMs = 30000, expect = null, isAlive = () => true, fetchImpl = fetch, sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  const t0 = Date.now();
  let last = "aucune réponse";
  while (Date.now() - t0 < timeoutMs) {
    if (!isAlive()) throw new StepError("le serveur s'est arrêté au démarrage");
    try {
      const r = await fetchImpl(`${base}/api/health`, { signal: AbortSignal.timeout(3000) });
      const body = await r.json().catch(() => null);
      if (r.status === 200 && body?.ok === true) {
        if (expect && (body.version !== expect.version || body.commit !== expect.commit)) {
          throw new StepError(`un autre build répond sur ${base} (version ${body.version} ${body.commit}, attendu ${expect.version} ${expect.commit})`);
        }
        return body;
      }
      last = `HTTP ${r.status}`;
    } catch (e) {
      if (e instanceof StepError) throw e;
      last = e?.cause?.code || e?.name || "erreur";
    }
    await sleep(250);
  }
  throw new StepError(`santé du serveur indisponible après ${fmtMs(timeoutMs)} (${last})`);
}

/** Requête HTTP brute (en-têtes exacts, corps non décompressé). */
export function rawGet(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { headers }, res => {
      const chunks = [];
      res.on("data", c => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.setTimeout(10000, () => req.destroy(new Error("délai dépassé")));
    req.on("error", reject);
  });
}

// ── Méthode ──────────────────────────────────────────────────────────────────────────────────────────────────
// Dans une copie de travail fraîche (clone, worktree), les dates des fichiers de .method/ ne sont plus celles de
// l'index généré : la validation officielle répond « index stale » alors que le contenu est identique. Ce
// programme rejoue la MÊME validation (method.py, rien n'est écrit) en reprenant la date indexée des seules
// sources dont le contenu est inchangé (empreinte SHA-256 et taille) : un vrai changement non réindexé échoue.
// Garde-fous : rien n'est écrit (pas de __pycache__ dans .method/tools) ; si l'API interne de method.py change
// (scan/main absents, forme du résultat de scan inattendue), le repli s'arrête avec le code 3 et un message clair —
// jamais un faux vert (l'étape échoue ; « reindex » dans le dépôt principal, ou --strict-method).
export const METHOD_FALLBACK_BROKEN = 3;
export const METHOD_SAME_CONTENT = `import sys, json
sys.dont_write_bytecode = True
try:
    sys.stdout.reconfigure(encoding='utf-8')
except Exception:
    pass
from pathlib import Path
root = Path(sys.argv[1]).resolve()
sys.path.insert(0, str(root / 'tools'))
import method as m
def broken(why):
    print('repli « même contenu » indisponible : ' + why + ' — réindexer la méthode dans le dépôt principal')
    sys.exit(${METHOD_FALLBACK_BROKEN})
if not callable(getattr(m, 'scan', None)) or not callable(getattr(m, 'main', None)):
    broken('method.py ne fournit plus scan() / main()')
stored = {}
for name in ('index.json', 'archive-index.json'):
    try:
        for e in json.loads((root / name).read_text(encoding='utf-8'))['entries']:
            stored[e['path']] = e
    except (OSError, ValueError, KeyError, TypeError):
        pass
scan = m.scan
KEYS = {'path', 'sha256', 'size', 'mtime_ns'}
def same_content_scan(*args, **kwargs):
    out = scan(*args, **kwargs)
    if not (isinstance(out, tuple) and len(out) == 2 and isinstance(out[0], list)):
        broken('forme du résultat de scan() inattendue')
    entries, pages = out
    for e in entries:
        if not isinstance(e, dict) or not KEYS <= set(e):
            broken('entrées de scan() sans ' + ', '.join(sorted(KEYS)))
        s = stored.get(e['path'])
        if s and s.get('sha256') == e['sha256'] and s.get('size') == e['size']:
            e['mtime_ns'] = s['mtime_ns']
    return entries, pages
m.scan = same_content_scan
sys.exit(m.main(['--root', str(root), 'validate', '--project-ready']))
`;

/**
 * Validation de la méthode : commande officielle, puis — seulement si elle signale un index « stale » et que
 * `strict` est faux — la même validation où seules les dates de fichiers sont ignorées.
 */
export async function validateMethod({ python, run, root = ROOT, strict = false }) {
  const methodDir = path.join(root, ".method");
  const official = await run(python.cmd, [...python.args, "-B", path.join(methodDir, "tools", "method.py"), "validate", "--project-ready"]); // -B : aucun __pycache__ écrit dans .method/tools
  const out = official.lines.join("\n");
  if (official.code === 0) return { ok: true, summary: lastLine(official.lines) || "OK" };
  if (strict || !/stale/i.test(out)) return { ok: false, summary: lastLine(official.lines) || `code ${official.code}`, lines: official.lines };
  const again = await run(python.cmd, [...python.args, "-B", "-c", METHOD_SAME_CONTENT, methodDir]);
  if (again.code === 0) {
    return { ok: true, summary: `${lastLine(again.lines) || "OK"} — index identique au contenu (seules les dates de fichiers diffèrent : copie de travail fraîche)`, note: "méthode : lancer « python3.11 .method/tools/method.py reindex » dans le dépôt principal remettra les dates de l'index (aucun contenu à réindexer)." };
  }
  if (again.code === METHOD_FALLBACK_BROKEN) return { ok: false, summary: lastLine(again.lines) || "repli « même contenu » indisponible", lines: [...official.lines, ...again.lines] };
  return { ok: false, summary: `index de la méthode périmé : ${lastLine(again.lines) || lastLine(official.lines)} — lancer « reindex » après avoir modifié .method/`, lines: [...official.lines, ...again.lines] };
}
const lastLine = lines => [...lines].reverse().find(l => l.trim())?.trim() || "";

// ── Enchaînement ─────────────────────────────────────────────────────────────────────────────────────────────
/**
 * Exécute les étapes dans l'ordre : `handlers[nom]()` renvoie { summary, note? } ou lève une erreur. Arrêt à la
 * première erreur (sauf keepGoing) ; http et smoke ne sont jamais lancés sans serveur. Ne lève jamais.
 */
export async function runPipeline(steps, handlers, { keepGoing = false, print = console.log, now = Date.now } = {}) {
  const results = [];
  let failed = null;
  for (const name of steps) {
    const label = LABELS[name] || name;
    const serverDown = (name === "http" || name === "smoke") && results.some(r => r.name === "server" && r.status !== "ok");
    if ((failed && !keepGoing) || serverDown) {
      results.push({ name, status: "skip", ms: 0, summary: serverDown && (!failed || keepGoing) ? "non lancé : serveur de test indisponible" : `non lancé : arrêt après l'échec de « ${failed} »` });
      continue;
    }
    print(`▶ ${label}…`);
    const t0 = now();
    try {
      const r = (await handlers[name]()) || {};
      const ms = now() - t0;
      results.push({ name, status: "ok", ms, summary: r.summary || "", ...(r.note ? { note: r.note } : {}) });
      print(`✔ ${label} — ${r.summary || "OK"} (${fmtMs(ms)})`);
    } catch (e) {
      const ms = now() - t0;
      failed ??= name;
      const tail = Array.isArray(e?.tail) ? e.tail.filter(l => l.trim()).slice(-25) : [];
      results.push({ name, status: "fail", ms, summary: String(e?.message || e), ...(tail.length ? { tail } : {}), ...(e?.log ? { log: e.log } : {}) });
      print(`✖ ${label} — ${e?.message || e} (${fmtMs(ms)})`);
      for (const l of tail) print(`    │ ${l}`);
      if (e?.log) print(`    journal : ${e.log}`);
    }
  }
  return { ok: results.every(r => r.status === "ok"), results };
}

// ── Programme ────────────────────────────────────────────────────────────────────────────────────────────────
const stamp = d => d.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
const readJson = f => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };

export async function main(argv = process.argv.slice(2)) {
  let o;
  try { o = parseArgs(argv); } catch (e) { if (e instanceof UsageError) { console.error(`ci-local : ${e.message}`); return 2; } throw e; }
  if (o.help) { // aide = commentaire d'en-tête de ce fichier
    const lines = readFileSync(fileURLToPath(import.meta.url), "utf8").split(/\r?\n/).slice(1);
    console.log(lines.slice(0, lines.findIndex(l => !l.startsWith("//"))).map(l => l.replace(/^\/\/ ?/, "")).join("\n"));
    return 0;
  }
  let steps;
  try { steps = planSteps(o); } catch (e) { console.error(`ci-local : ${e.message}`); return 2; }
  const startedAt = new Date();
  const out = path.resolve(ROOT, o.out || path.join("smoke-out", `ci-${stamp(startedAt)}`));
  mkdirSync(out, { recursive: true });
  const timeoutMs = o.timeoutMin * 60_000;
  const npm = npmCommand();
  const notes = [];
  let current = null, server = null, tmp = null, base = null, build = null, interrupted = false;

  const cleanup = () => {
    killTree(current);
    if (server && server.exitCode === null) killTree(server);
    if (tmp) { try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* fichiers encore ouverts (Windows) */ } }
  };
  const onSignal = sig => { interrupted = true; console.log(`\nci-local : interruption (${sig}), arrêt des processus…`); cleanup(); process.exit(130); };
  process.once("SIGINT", onSignal); process.once("SIGTERM", onSignal);

  const run = (name, cmd, args, extra = {}) => runCommand(cmd, args, { logFile: path.join(out, `${name}.log`), verbose: o.verbose, timeoutMs, onChild: c => { current = c; }, ...extra });
  const fail = (msg, r, name) => new StepError(`${msg}${r?.timedOut ? ` (délai de ${o.timeoutMin} min dépassé)` : ""}${r?.error ? ` (${r.error.code || r.error.message})` : ""}`, { tail: r?.lines?.slice(-25), log: path.join(out, `${name}.log`) });

  const handlers = {
    async test() {
      const r = await run("test", npm.cmd, [...npm.args, "test"], { shell: npm.shell });
      const s = summarizeTest(r.lines);
      if (r.code !== 0) throw fail(`${s.text}${s.failed.length ? ` — ${s.failed.slice(0, 3).join(" ; ")}` : ""}`, r, "test");
      return { summary: s.text };
    },
    async build() {
      const r = await run("build", npm.cmd, [...npm.args, "run", "build"], { shell: npm.shell });
      if (r.code !== 0) throw fail("échec du build", r, "build");
      const v = readJson(path.join(ROOT, "dist", "version.json"));
      if (!existsSync(path.join(ROOT, "dist", "index.html")) || !v) throw new StepError("dist/index.html ou dist/version.json absent après le build");
      build = v;
      return { summary: `dist/ prêt — version ${v.version} (${String(v.commit || "?").slice(0, 10)}), protocole ${v.proto}` };
    },
    async method() {
      const python = findPython();
      if (!python) throw new StepError("Python 3 introuvable (python3.11, python3, python, py -3 ou variable PYTHON)");
      const r = await validateMethod({ python, root: ROOT, strict: o.strictMethod, run: (cmd, args) => run("method", cmd, args) });
      if (!r.ok) throw new StepError(r.summary, { tail: r.lines?.slice(-15), log: path.join(out, "method.log") });
      if (r.note) notes.push(r.note);
      return { summary: `${r.summary} (Python ${python.version})`, note: r.note };
    },
    async server() {
      const port = o.port ?? await freePort();
      if (!(await portFree(port))) throw new StepError(`le port ${port} est déjà utilisé : arrêtez l'autre serveur ou choisissez --port`);
      build ??= readJson(path.join(ROOT, "dist", "version.json"));
      if (!build) throw new StepError("aucun build (dist/version.json absent) : lancez l'étape build");
      tmp = mkdtempSync(path.join(os.tmpdir(), "pss-ci-"));
      const envFile = path.join(tmp, "ci.env");
      writeFileSync(envFile, "# ci-local : environnement vide (le .env du dépôt n'est pas lu)\n");
      const env = { ...process.env, PORT: String(port), HOST: "127.0.0.1", DATA_FILE: path.join(tmp, "lableague.json"), ENV_FILE: envFile, LOG_FORMAT: "json", AUTH_LIMIT_PER_MIN: "60" };
      delete env.DATA_DIR;
      const logFile = path.join(out, "server.log");
      const fd = openSync(logFile, "a");
      try { server = spawn(process.execPath, [path.join(ROOT, "server", "index.js")], { cwd: ROOT, env, stdio: ["ignore", fd, fd], windowsHide: true }); }
      finally { closeSync(fd); }
      base = `http://localhost:${port}`;
      try { await waitForHealth(base, { expect: { version: build.version, commit: build.commit }, isAlive: () => server.exitCode === null }); }
      catch (e) { const tail = (() => { try { return readFileSync(logFile, "utf8").split(/\r?\n/).slice(-15); } catch { return []; } })(); throw new StepError(e.message, { tail, log: logFile }); }
      return { summary: `${base} — vrai point d'entrée server/index.js, données jetables (${tmp})` };
    },
    async http() {
      const checks = await httpChecks(base, build);
      const bad = checks.filter(c => !c.ok);
      if (bad.length) throw new StepError(`${bad.length} vérification(s) en échec`, { tail: checks.map(c => `${c.ok ? "✔" : "✖"} ${c.name}${c.detail ? ` — ${c.detail}` : ""}`) });
      return { summary: `${checks.length} vérifications : ${checks.map(c => c.short).join(", ")}` };
    },
    async smoke() {
      const parts = [];
      for (const name of o.smoke) {
        const def = SMOKES[name];
        if (!existsSync(path.join(ROOT, def.script))) throw new StepError(`${def.script} introuvable`);
        const dir = path.join(out, name);
        mkdirSync(dir, { recursive: true });
        let r, s, attempt = 0;
        for (;;) {
          attempt++;
          console.log(`  · ${name} (${def.script})${attempt > 1 ? ` — essai ${attempt}` : ""}…`);
          r = await run(`smoke-${name}`, process.execPath, [path.join(ROOT, def.script), ...def.args(base, dir)], { env: { ...process.env, SMOKE_SLOW: String(o.slow), SMOKE_URL: base } });
          s = summarizeSmoke(r.lines);
          if (r.code === 0 && !s.fail) break;
          if (attempt > o.retries) throw fail(`${name} : ${s.fail} étape(s) en échec${s.failed.length ? ` — ${s.failed.slice(0, 2).join(" ; ")}` : ""}`, r, `smoke-${name}`);
        }
        if (attempt > 1) notes.push(`parcours ${name} : réussi à l'essai n° ${attempt} (instable au premier essai : à examiner, journal ${path.join(out, `smoke-${name}.log`)})`);
        parts.push(`${name} ${s.ok} ✔${attempt > 1 ? ` (essai ${attempt})` : ""}`);
      }
      return { summary: parts.join(" · ") };
    },
  };

  console.log(`ci-local — ${STEPS.filter(s => steps.includes(s)).map(s => s).join(" → ")}${o.smoke.length && steps.includes("smoke") ? ` (parcours : ${o.smoke.join(", ")}, SMOKE_SLOW=${o.slow})` : ""}`);
  console.log(`journaux et captures : ${out}`);
  const skipped = STEPS.filter(s => !steps.includes(s));
  if (skipped.length) console.log(`étapes non demandées : ${skipped.join(", ")}`);
  let res;
  try { res = await runPipeline(steps, handlers, { keepGoing: o.keepGoing }); }
  finally { process.off("SIGINT", onSignal); process.off("SIGTERM", onSignal); if (!interrupted) cleanup(); }

  // Remarques non bloquantes : pages légales encore en brouillon (identité à fournir par le PO)
  try {
    const { missingFields, isDraft } = await import("../src/pages/legal/identity.js");
    const missing = missingFields();
    if (isDraft()) notes.push(`pages légales : brouillon — ${missing.length} élément(s) à fournir par le PO dans src/pages/legal/identity.js (docs/PRODUCTION.md)`);
  } catch { /* module absent : rien à signaler */ }

  const finishedAt = new Date();
  console.log("\nBilan :");
  for (const r of res.results) console.log(`  ${r.status === "ok" ? "✔" : r.status === "fail" ? "✖" : "–"} ${(LABELS[r.name] || r.name).padEnd(34)} ${r.status === "skip" ? r.summary : fmtMs(r.ms)}`);
  for (const n of notes) console.log(`  ℹ ${n}`);
  console.log(res.ok ? `\nVERT : tout est passé en ${fmtMs(finishedAt - startedAt)}.` : `\nROUGE : échec de « ${res.results.find(r => r.status === "fail")?.name} » (journaux : ${out}).`);
  if (o.report) {
    const report = { tool: "scripts/ci-local.mjs", startedAt: startedAt.toISOString(), finishedAt: finishedAt.toISOString(), ok: res.ok, node: process.version, platform: `${process.platform} ${os.release()}`, base, build, smoke: o.smoke, slow: o.slow, out, steps: res.results, notes };
    const file = path.resolve(process.cwd(), o.report);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(report, null, 2) + "\n");
    console.log(`bilan JSON : ${file}`);
  }
  return res.ok ? 0 : 1;
}

/** Vérifications HTTP et WebSocket du build servi (rapides, sans navigateur). */
export async function httpChecks(base, build, { WebSocketImpl = null } = {}) {
  const checks = [];
  const check = async (name, short, fn) => { try { const detail = await fn(); checks.push({ name, short, ok: true, detail: detail || "" }); } catch (e) { checks.push({ name, short, ok: false, detail: e.message }); } };
  const expectEq = (a, b, what) => { if (a !== b) throw new Error(`${what} : ${JSON.stringify(a)} au lieu de ${JSON.stringify(b)}`); };
  let html = "";
  await check("page d'accueil : 200, HTML, en-têtes de sécurité", "en-têtes", async () => {
    const r = await rawGet(`${base}/`, { "accept-encoding": "identity" });
    expectEq(r.status, 200, "statut");
    if (!/text\/html/.test(r.headers["content-type"] || "")) throw new Error(`type ${r.headers["content-type"]}`);
    for (const h of ["content-security-policy", "x-content-type-options", "referrer-policy", "x-frame-options", "permissions-policy", "cross-origin-opener-policy"]) if (!r.headers[h]) throw new Error(`en-tête ${h} absent`);
    html = r.body.toString("utf8");
    if (!html.includes('id="root"')) throw new Error("conteneur #root absent");
  });
  await check("santé : 200, version et protocole du build", "santé", async () => {
    const r = await fetch(`${base}/api/health`); const b = await r.json();
    expectEq(r.status, 200, "statut"); expectEq(b.ok, true, "ok"); expectEq(b.version, build?.version, "version"); expectEq(b.commit, build?.commit, "commit"); expectEq(b.proto, build?.proto, "protocole");
    return `version ${b.version}`;
  });
  await check("durées de conservation publiées (/api/legal)", "conservation", async () => {
    const r = await fetch(`${base}/api/legal`); const b = await r.json();
    expectEq(r.status, 200, "statut");
    for (const k of ["sessionDays", "backupDays", "migrationBackupDays", "matchesMax", "historyMax"]) if (!Number.isInteger(b?.retention?.[k])) throw new Error(`retention.${k} absent`);
  });
  await check("script principal servi précompressé (Brotli) et en cache immuable", "brotli", async () => {
    const src = /<script[^>]+src="(\/assets\/[^"]+\.js)"/.exec(html)?.[1];
    if (!src) throw new Error("script principal introuvable dans la page");
    const r = await rawGet(`${base}${src}`, { "accept-encoding": "br, gzip" });
    expectEq(r.status, 200, "statut"); expectEq(r.headers["content-encoding"], "br", "content-encoding");
    if (!/immutable/.test(r.headers["cache-control"] || "")) throw new Error(`cache-control ${r.headers["cache-control"]}`);
    return `${src} : ${r.body.length} octets transférés`;
  });
  await check("fichier absent sous /assets : 404 (jamais la page HTML)", "404 assets", async () => {
    const r = await rawGet(`${base}/assets/ci-local-absent-${Date.now()}.js`);
    expectEq(r.status, 404, "statut");
  });
  await check("API inconnue : 404 JSON", "404 API", async () => {
    const r = await fetch(`${base}/api/ci-local-absent`); const b = await r.json().catch(() => null);
    expectEq(r.status, 404, "statut"); expectEq(b?.error, "NOT_FOUND", "code");
  });
  await check("WebSocket /ws : hello → welcome (protocole et version du build)", "WebSocket", async () => {
    const WS = WebSocketImpl || (await import("ws")).default;
    const { PROTOCOL_VERSION } = await import("../shared/protocol.js");
    const welcome = await new Promise((resolve, reject) => {
      const ws = new WS(`${base.replace(/^http/, "ws")}/ws`);
      const t = setTimeout(() => { try { ws.close(); } catch { /* fermé */ } reject(new Error("pas de welcome en 10 s")); }, 10000);
      ws.on("open", () => ws.send(JSON.stringify({ t: "hello", proto: PROTOCOL_VERSION, name: "ci-local" })));
      ws.on("message", raw => { let m; try { m = JSON.parse(raw.toString()); } catch { return; } if (m.t === "welcome") { clearTimeout(t); ws.close(); resolve(m); } });
      ws.on("error", e => { clearTimeout(t); reject(e); });
    });
    expectEq(welcome.proto, PROTOCOL_VERSION, "protocole"); expectEq(welcome.version, build?.version, "version");
    if (welcome.outdated) throw new Error("welcome { outdated }");
    if (!welcome.guest) throw new Error("connexion invitée attendue");
  });
  return checks;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(code => process.exit(code), e => { console.error(e); process.exit(1); });
}
