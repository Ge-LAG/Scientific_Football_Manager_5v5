// W-064 A4 — trousse d'exploitation : PM2 (une instance, mode fork), service systemd, image Docker (contexte, arrêt,
// santé), Node ≥ 22 partout, précompression dans le build, copie hors site (modèle), test de charge (outils).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { SHUTDOWN_TIMEOUT_MS } from "../server/index.js";
import { planOffsiteBackup, packBackup, checkBackup, offsiteName, sourceFile } from "../scripts/backup-offsite.mjs";
import { parseStep, parseArgs, capacity, table, runInprocStep, DEFAULT_PLAN, QUICK_PLAN, machineBusyPct } from "../scripts/load-test.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = f => readFileSync(path.join(ROOT, f), "utf8");
const require = createRequire(import.meta.url);
const run = (args, env = {}) => new Promise(resolve => {
  const child = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let out = ""; child.stdout.on("data", b => { out += b; }); child.stderr.on("data", b => { out += b; });
  const k = setTimeout(() => child.kill(), 15000);
  child.on("exit", code => { clearTimeout(k); resolve({ code, out }); });
});

test("PM2 : une seule instance en mode fork (fichier JSON, un seul écrivain), arrêt laissé au serveur, écoute locale", () => {
  const cfg = require(path.join(ROOT, "deploy", "ecosystem.config.cjs"));
  assert.equal(cfg.apps.length, 1);
  const app = cfg.apps[0];
  assert.equal(app.name, "lableague", "identifiant d'exploitation historique");
  assert.equal(app.exec_mode, "fork"); assert.equal(app.instances, 1);
  assert.ok(existsSync(path.join(app.cwd, app.script)), "script résolu depuis la racine du dépôt");
  assert.ok(app.kill_timeout >= SHUTDOWN_TIMEOUT_MS + 1000, "PM2 attend la fin de l'arrêt propre");
  assert.equal(app.env.HOST, "127.0.0.1"); assert.equal(app.env.NODE_ENV, "production"); assert.ok(app.env.DATA_DIR);
  assert.doesNotMatch(read("deploy/ecosystem.config.cjs").replace(/\/\/.*$/gm, ""), /cluster|instances:\s*(?!1\b)\d|"max"/);
});

test("systemd : relance sur échec, arrêt SIGTERM avec délai > arrêt propre, seul le dossier de données inscriptible", () => {
  const unit = read("deploy/lableague.service");
  const sections = {};
  let cur = null;
  for (const raw of unit.split(/\r?\n/)) {
    const l = raw.trim();
    if (!l || l.startsWith("#")) continue;
    const s = /^\[(\w+)\]$/.exec(l); if (s) { cur = sections[s[1]] = {}; continue; }
    const [k, ...v] = l.split("="); (cur[k] ||= []).push(v.join("="));
  }
  const S = sections.Service;
  assert.match(S.ExecStart[0], /^\/usr\/bin\/node server\/index\.js$/);
  assert.equal(S.Restart[0], "on-failure"); assert.equal(S.KillSignal[0], "SIGTERM");
  assert.ok(Number(S.TimeoutStopSec[0]) * 1000 > SHUTDOWN_TIMEOUT_MS);
  assert.equal(S.User[0], "lableague"); assert.equal(S.ProtectSystem[0], "strict"); assert.equal(S.NoNewPrivileges[0], "true");
  assert.deepEqual(S.ReadWritePaths, ["/var/lib/lableague"]);
  assert.match(S.Environment[0], /HOST=127\.0\.0\.1/); assert.match(S.Environment[0], /DATA_DIR=\/var\/lib\/lableague/);
  assert.equal(S.EnvironmentFile[0], "-/etc/lableague.env", "fichier de variables facultatif");
  assert.equal(S.MemoryDenyWriteExecute, undefined, "le JIT de Node en a besoin");
  assert.equal(sections.Install.WantedBy[0], "multi-user.target");
});

// Correspondance simplifiée des motifs .dockerignore (ordre, « ! », « * » sans « / », dossiers parents)
function dockerIgnored(patterns, file) {
  let ignored = false;
  for (const p of patterns) {
    const neg = p.startsWith("!"), pat = neg ? p.slice(1) : p;
    const re = new RegExp("^" + pat.split("*").map(s => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*") + "(/.*)?$");
    if (re.test(file) || (!pat.includes("/") && re.test(path.posix.basename(file)))) ignored = !neg;
  }
  return ignored;
}

test("Docker : contexte sans données, secrets, tests ni outillage ; tout ce que le build utilise reste ; santé qui suit PORT ; arrêt propre", () => {
  const patterns = read(".dockerignore").split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith("#"));
  for (const f of [".env", ".env.production", "data/lableague.json", ".test-data/test-8794.json", "tests/api.test.js", "smoke-uat2/x.jpg", "smoke-out/a.png", ".claude/launch.json", ".git/HEAD", ".method/README.html", "node_modules/ws/index.js", "dist/index.html", "Vision/Vision.md", "scripts/load-test.mjs", "scripts/smoke-browser.mjs", "deploy/nginx.conf", "server.log"])
    assert.equal(dockerIgnored(patterns, f), true, `exclu : ${f}`);
  for (const f of ["scripts/compress-dist.mjs", "server/index.js", "server/compress.js", "shared/lobby.js", "src/main.jsx", "public/favicon.svg", "index.html", "vite.config.js", "package.json", "package-lock.json", "LICENCES.md", "README.md"])
    assert.equal(dockerIgnored(patterns, f), false, `gardé : ${f}`);
  const df = read("Dockerfile");
  assert.match(df, /HEALTHCHECK [^\n]*--start-period=\d+s[^\n]*http:\/\/127\.0\.0\.1:\$\{PORT\}\/api\/health/);
  assert.match(df, /^STOPSIGNAL SIGTERM$/m);
  assert.match(df, /^USER node$/m);
  assert.match(df, /RUN npm run build && npm prune --omit=dev/);
  for (const dirName of ["dist", "server", "shared", "node_modules"]) assert.match(df, new RegExp(`COPY --from=build /app/${dirName} \\./${dirName}`));
  assert.match(df, /--stop-timeout 15/, "délai d'arrêt documenté");
});

test("Node ≥ 22 partout : engines (paquet et verrou), .nvmrc, image Docker, CI ; build = Vite + précompression", () => {
  const pkg = JSON.parse(read("package.json")), lock = JSON.parse(read("package-lock.json"));
  const min = /^>=(\d+)(?:\.(\d+))?/.exec(pkg.engines.node);
  assert.ok(min && Number(min[1]) >= 22, pkg.engines.node);
  assert.equal(lock.packages[""].engines.node, pkg.engines.node);
  // Vite exige Node ^20.19 || >= 22.12 : le minimum annoncé ne doit pas être plus bas
  assert.ok(Number(min[1]) > 22 || Number(min[2] || 0) >= 12, "≥ 22.12 (Vite)");
  assert.equal(read(".nvmrc").trim(), "22");
  assert.match(read("Dockerfile"), /^FROM node:22-alpine AS build$/m);
  assert.match(read(".github/workflows/ci.yml"), /node-version: 22/);
  assert.equal(pkg.scripts.build, "vite build && node scripts/compress-dist.mjs");
  assert.equal(pkg.scripts["load-test"], "node scripts/load-test.mjs");
});

test(".env.example documente le journal, la santé, le fichier .env et la copie hors site ; le guide renvoie aux fichiers d'exploitation", () => {
  const env = read(".env.example");
  for (const v of ["LOG_LEVEL", "LOG_FORMAT", "HEALTH_LIMIT_PER_MIN", "HEALTH_WINDOW_S", "ENV_FILE", "OFFSITE_REMOTE", "OFFSITE_TOOL", "BACKUP_KEEP"]) assert.match(env, new RegExp(v), v);
  assert.doesNotMatch(env, /^(OFFSITE_REMOTE|AWS_SECRET_ACCESS_KEY)=\S/m, "aucune destination ni secret réels");
  const guide = read("deploy/HOSTINGER.md");
  for (const f of ["deploy/ecosystem.config.cjs", "deploy/lableague.service", "scripts/backup-offsite.mjs", "scripts/load-test.mjs", "LOG_LEVEL", "/api/health"]) assert.ok(guide.includes(f), f);
});

test("copie hors site : plan rclone (copie immuable + rétention) ou aws (s3://), configuration manquante refusée", () => {
  const now = new Date("2026-10-20T03:30:05.123Z");
  assert.equal(offsiteName(now), "lableague-20261020T033005Z.json.gz");
  const r = planOffsiteBackup({ env: { OFFSITE_REMOTE: "b2:bucket/lableague/" }, now, file: "/tmp/x.gz" });
  assert.deepEqual(r.commands, [["rclone", ["copyto", "/tmp/x.gz", "b2:bucket/lableague/lableague-20261020T033005Z.json.gz", "--immutable"]], ["rclone", ["delete", "b2:bucket/lableague", "--min-age", "30d", "--include", "lableague-*.json.gz"]]]);
  assert.equal(planOffsiteBackup({ env: { OFFSITE_REMOTE: "r:b", OFFSITE_KEEP_DAYS: "0" }, now }).commands.length, 1, "0 = jamais de suppression");
  assert.equal(planOffsiteBackup({ env: { OFFSITE_REMOTE: "r:b", OFFSITE_KEEP_DAYS: "7" }, now }).commands[1][1][3], "7d");
  assert.deepEqual(planOffsiteBackup({ env: { OFFSITE_TOOL: "aws", OFFSITE_REMOTE: "s3://b/p" }, now, file: "f.gz" }).commands, [["aws", ["s3", "cp", "f.gz", "s3://b/p/lableague-20261020T033005Z.json.gz", "--only-show-errors"]]]);
  assert.throws(() => planOffsiteBackup({ env: { OFFSITE_TOOL: "aws", OFFSITE_REMOTE: "b2:x" } }), e => e.code === "CONFIG");
  assert.throws(() => planOffsiteBackup({ env: {} }), e => e.code === "CONFIG" && /OFFSITE_REMOTE/.test(e.message));
  assert.throws(() => planOffsiteBackup({ env: { OFFSITE_TOOL: "ftp", OFFSITE_REMOTE: "x" } }), e => e.code === "CONFIG");
  assert.equal(sourceFile({ DATA_DIR: "/var/lib/lableague" }), path.join("/var/lib/lableague", "lableague.json"));
  assert.equal(sourceFile({ DATA_FILE: "/d/x.json", DATA_DIR: "/ignoré" }), "/d/x.json");
});

test("copie hors site : copie compressée vérifiée, test de restauration ; essai (--dry-run) sans rien envoyer ; données illisibles refusées", async () => {
  const d = mkdtempSync(path.join(tmpdir(), "pss-offsite-"));
  try {
    const src = path.join(d, "lableague.json");
    writeFileSync(src, JSON.stringify({ version: 2, users: { a: { pseudo: "Ada" }, b: { pseudo: "Bob" } }, sessions: {}, matches: [{}] }));
    const p = await packBackup(src, d, { now: new Date("2026-10-20T03:30:00Z") });
    assert.equal(p.users, 2); assert.equal(p.version, 2); assert.match(p.sha256, /^[0-9a-f]{64}$/); assert.ok(p.gzBytes > 0);
    assert.deepEqual(await checkBackup(p.file), { version: 2, users: 2, matches: 1 });
    const dry = await run(["scripts/backup-offsite.mjs", "--dry-run", "--source", src], { OFFSITE_REMOTE: "essai:bucket/lableague", OFFSITE_TOOL: "rclone" });
    assert.equal(dry.code, 0, dry.out);
    assert.match(dry.out, /\[essai\] rclone copyto \S+lableague-\d{8}T\d{6}Z\.json\.gz essai:bucket\/lableague\/lableague-\d{8}T\d{6}Z\.json\.gz --immutable/);
    assert.match(dry.out, /rien n'a été envoyé/); assert.match(dry.out, /2 comptes/);
    const check = await run(["scripts/backup-offsite.mjs", "--check", p.file]);
    assert.equal(check.code, 0); assert.deepEqual(JSON.parse(check.out), { version: 2, users: 2, matches: 1 });
    const missing = await run(["scripts/backup-offsite.mjs", "--dry-run", "--source", src], { OFFSITE_REMOTE: "" });
    assert.equal(missing.code, 1); assert.match(missing.out, /\[copie hors site impossible\] OFFSITE_REMOTE manquant/);
    writeFileSync(src, "{ corrompu");
    await assert.rejects(packBackup(src, d), e => e.code === "DATA_UNREADABLE");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("test de charge : étapes, options, synthèse de capacité ; une courte étape réelle en processus (Arène + Manager ×4)", async () => {
  assert.deepEqual(parseStep("arena=10,manager=5x2,manager3d=3"), { arena: 10, humans: 1, manager: 5, speed: 2, manager3d: 3, label: "arena=10,manager=5x2,manager3d=3" });
  assert.deepEqual(parseStep("arena=2x10"), { arena: 2, humans: 10, manager: 0, speed: 4, manager3d: 0, label: "arena=2x10" }, "deux soirées de 10 collègues");
  assert.throws(() => parseStep("arena=1x11"), /étape illisible/); assert.throws(() => parseStep("manager3d=2x4"), /étape illisible/);
  assert.deepEqual(parseStep("idle"), { arena: 0, humans: 1, manager: 0, speed: 4, manager3d: 0, label: "idle" });
  assert.throws(() => parseStep("arena=x"), /étape illisible/); assert.throws(() => parseStep("manager=2x3"), /étape illisible/);
  const o = parseArgs(["--quick"]);
  assert.equal(o.plan.length, QUICK_PLAN.length); assert.ok(o.duration <= 10);
  assert.equal(parseArgs(["--steps", "arena=1;manager=2x4", "--duration", "5"]).plan.length, 2);
  assert.ok(DEFAULT_PLAN.length >= 8);
  assert.throws(() => parseArgs(["--mode", "udp"])); assert.throws(() => parseArgs(["--inconnu"]));
  assert.equal(machineBusyPct({ idle: 50, total: 100 }, { idle: 125, total: 200 }), 25);
  const synthetic = [
    { step: "idle", rooms: { arena: 0, manager: 0, manager3d: 0, speed: 4 }, cpuPct: 1, realtime: null, perClientKBps: 0 },
    { step: "arena=10", rooms: { arena: 10, manager: 0, manager3d: 0, speed: 4 }, cpuPct: 21, realtime: { min: 1, mean: 1 }, perClientKBps: 12 },
    { step: "arena=20", rooms: { arena: 20, manager: 0, manager3d: 0, speed: 4 }, cpuPct: 60, realtime: { min: 0.8, mean: 0.9 }, perClientKBps: 12 },
    { step: "arena=12x10", rooms: { arena: 12, humans: 10, manager: 0, manager3d: 0, speed: 4 }, cpuPct: 30, realtime: { min: 1, mean: 1 }, perClientKBps: 12 },
    { step: "manager=10x4", rooms: { arena: 0, manager: 10, manager3d: 0, speed: 4 }, cpuPct: 41, realtime: { min: 0.99, mean: 1 }, perClientKBps: 9 },
    { step: "mix", rooms: { arena: 5, manager: 5, manager3d: 0, speed: 4 }, cpuPct: 50, realtime: { min: 1, mean: 1 }, perClientKBps: 10 },
  ];
  const cap = capacity(synthetic);
  assert.deepEqual(cap.arena, { measuredWith: 10, cpuPctPerRoom: 2, roomsAtBudget: 34, budgetPct: 70, kBpsPerClient: 12 }, "étape décrochée (temps réel 0,8) et salles à 10 humains ignorées (coût moteur seul)");
  assert.equal(cap.manager.cpuPctPerRoom, 4); assert.equal(cap.manager3d, undefined);
  assert.match(table(synthetic), /^\| étape \|/);
  // étape réelle très courte (le plan complet se lance à la main : node scripts/load-test.mjs)
  const r = await runInprocStep(parseStep("arena=1x3,manager=1x4"), { duration: 1, warmup: 0 });
  assert.equal(r.rooms.arena, 1); assert.equal(r.rooms.humans, 3); assert.equal(r.rooms.manager, 1); assert.equal(r.rooms.ended, 0);
  assert.equal(r.clients, 4, "3 humains dans la salle Arène + 1 manager");
  assert.ok(r.realtime && r.realtime.min > 0.3 && r.realtime.mean <= 1.2, JSON.stringify(r.realtime));
  assert.ok(r.snapsPerRoomPerS > 3, String(r.snapsPerRoomPerS)); assert.ok(r.outKBps > 0); assert.ok(r.cpuPct >= 0);
  assert.equal(typeof r.loop.p99Ms, "number"); assert.ok(r.rssMB > 0);
});
