// Test de charge du serveur (W-064 A4) : N salles Manager et Arène en même temps sur le NOUVEAU moteur (Manager sur
// ArenaSim, W-055 ; IA v2, W-056), mesure du retard de la boucle d'événements, du CPU, de la mémoire, du débit
// sortant et du « facteur temps réel » (pas de simulation réellement joués / pas attendus : 1,00 = le serveur suit).
//
//   node scripts/load-test.mjs                          # plan par défaut, en processus (≈ 4 min)
//   node scripts/load-test.mjs --quick                  # plan court (≈ 1 min)
//   node scripts/load-test.mjs --steps "arena=10;manager=10x4;manager3d=10" --duration 20 --out res.json
//   node scripts/load-test.mjs --mode ws --steps "arena=5;manager=5x4"   # serveur réel lancé à part + WebSocket
//
// Modes :
//  - inproc (défaut) : Lobby et salles dans CE processus, clients simulés qui sérialisent chaque message comme le
//    serveur (une sérialisation par message diffusé) — coût du moteur, de l'IA et de la sérialisation ;
//  - ws : `node server/index.js` lancé dans un processus séparé (données jetables), vrais clients WebSocket ici ;
//    mesures CÔTÉ SERVEUR lues sur /api/health (fenêtre de 5 s) — coût complet, trames et appels système compris.
// Étapes (--steps, séparées par « ; », composantes par « , ») : arena=N ou arena=NxH (N salles Arène avec H humains
// qui jouent, 1 par défaut, jusqu'à 10 ; bots en complément ; entrées à 30 Hz), manager=NxV (N salles Manager contre
// un bot, vitesse V = 1, 2 ou 4, vue 2D), manager3d=N (vitesse ×1, vue Stade 3D regardée : instantanés Arène complets
// et événements). Exemples : "arena=10,manager=10x4", "arena=2x10" (deux soirées de 10 collègues).
// Ne jamais viser le serveur de recette : le mode ws démarre son propre serveur sur un port libre.
import { performance, monitorEventLoopDelay } from "node:perf_hooks";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, cpus, totalmem, platform, release } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Lobby } from "../shared/lobby.js";
import { PROTOCOL_VERSION } from "../shared/protocol.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SIM_HZ = 30;
const sleep = ms => new Promise(r => setTimeout(r, ms));

export const DEFAULT_PLAN = ["idle", "arena=1", "arena=5", "arena=10", "arena=20", "arena=40", "arena=2x10", "manager=5x4", "manager=10x4", "manager=20x4", "manager3d=5", "manager3d=10", "manager3d=20", "arena=10,manager=10x4,manager3d=5"];
export const QUICK_PLAN = ["idle", "arena=5", "arena=1x10", "manager=5x4", "manager3d=5", "arena=5,manager=5x4"];

/** "arena=10x2,manager=5x4,manager3d=3" → { arena: 10, humans: 2, manager: 5, speed: 4, manager3d: 3, label } */
export function parseStep(spec) {
  const step = { arena: 0, humans: 1, manager: 0, speed: 4, manager3d: 0, label: String(spec).trim() || "idle" };
  for (const part of String(spec).split(",").map(s => s.trim()).filter(Boolean)) {
    if (part === "idle") continue;
    let m;
    if ((m = /^arena=(\d+)(?:x(10|[1-9]))?$/.exec(part))) { step.arena = Number(m[1]); if (m[2]) step.humans = Number(m[2]); }
    else if ((m = /^manager=(\d+)(?:x([124]))?$/.exec(part))) { step.manager = Number(m[1]); if (m[2]) step.speed = Number(m[2]); }
    else if ((m = /^manager3d=(\d+)$/.exec(part))) step.manager3d = Number(m[1]);
    else throw new Error(`étape illisible : « ${part} » (attendu arena=N, arena=NxH, manager=NxV, manager3d=N)`);
  }
  return step;
}

export function parseArgs(argv) {
  const o = { mode: "inproc", steps: null, duration: 20, warmup: 4, out: null, quick: false, port: 0 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = () => argv[++i];
    if (a === "--mode") o.mode = v();
    else if (a === "--steps") o.steps = v();
    else if (a === "--duration") o.duration = Number(v());
    else if (a === "--warmup") o.warmup = Number(v());
    else if (a === "--out") o.out = v();
    else if (a === "--port") o.port = Number(v());
    else if (a === "--quick") o.quick = true;
    else throw new Error(`option inconnue : ${a}`);
  }
  if (!["inproc", "ws"].includes(o.mode)) throw new Error("--mode inproc|ws");
  const list = o.steps ? o.steps.split(";") : o.quick ? QUICK_PLAN : DEFAULT_PLAN;
  o.plan = list.map(parseStep);
  if (o.quick && !o.steps) { o.duration = Math.min(o.duration, 10); o.warmup = Math.min(o.warmup, 3); }
  return o;
}

// charge de TOUTE la machine pendant la mesure (autres programmes compris) : une machine déjà chargée allonge les
// retards et fait baisser le facteur temps réel ; le CPU du processus reste la mesure de coût fiable
export const machineTimes = () => cpus().reduce((a, c) => { const t = c.times; a.idle += t.idle; a.total += t.user + t.nice + t.sys + t.irq + t.idle; return a; }, { idle: 0, total: 0 });
export const machineBusyPct = (a, b) => { const total = b.total - a.total; return total > 0 ? Math.round((1 - (b.idle - a.idle) / total) * 1000) / 10 : null; };
const r2 = x => Math.round(x * 100) / 100;
const r1 = x => Math.round(x * 10) / 10;

// ── Clients simulés et salles en processus ─────────────────────────────────────────────────────────────────────
function inprocHarness() {
  const lobby = new Lobby({ closeDelayMs: 60 * 60 * 1000, maxRooms: 100000 });
  const cache = new WeakMap();
  const serialize = m => { let j = cache.get(m); if (j === undefined) { j = JSON.stringify(m); cache.set(m, j); } return j; };
  const traffic = { bytes: 0, msgs: 0, snaps: 0 };
  let seq = 0;
  const connect = () => {
    const id = "lt" + (++seq).toString(36);
    const client = { id, pseudo: "~LT" + seq, guestId: "loadtest" + String(seq).padStart(8, "0"), send: m => { traffic.bytes += serialize(m).length; traffic.msgs++; if (m.t === "a.snap" || m.t === "m.snap") traffic.snaps++; } };
    lobby.connect(client);
    return id;
  };
  const roomOf = id => lobby.clients.get(id)?.room || null;

  async function managerRoom({ speed, watched }) {
    const id = connect();
    lobby.handle(id, { t: "room.create", mode: "manager", opts: { bot: "chercheur", speed: watched ? 1 : speed, halfTicks: 2400 } });
    const room = roomOf(id);
    if (watched) lobby.handle(id, { t: "m.view", d3: true });
    room.startDraft();
    while (room.phase === "draft") { const side = room.draft.order[room.draft.turn]; room.pick(side, room.autoPickFor(side)); }
    const s = room.seats.home;
    room.setup("home", { lineup: s.lineup, formation: s.formation, strategy: s.strategy, ready: true });
    return { id, room, kind: watched ? "manager3d" : "manager", speed: watched ? 1 : speed };
  }

  async function arenaRoom({ humans = 1 } = {}) {
    const id = connect();
    lobby.handle(id, { t: "room.create", mode: "arena", opts: { halfSeconds: 300, botLevel: "normal" } });
    const room = roomOf(id);
    const ids = [id];
    for (let i = 1; i < humans; i++) { const j = connect(); lobby.handle(j, { t: "room.join", code: room.code }); ids.push(j); }
    lobby.handle(id, { t: "a.start" });
    // des humains qui jouent : stick qui tourne, sprint par moments, passe/tir/tacle de temps en temps (30 Hz)
    let k = 0;
    const timer = setInterval(() => {
      k++;
      ids.forEach((cid, n) => {
        const q = k + n * 17, a = q / 20;
        const b = (q % 90 < 40 ? 1 : 0) | (q % 47 === 0 ? 4 : 0) | (q % 113 === 0 ? 2 : 0) | (q % 71 === 0 ? 16 : 0);
        lobby.handle(cid, { t: "a.in", mx: Math.cos(a), mz: Math.sin(a * 0.7), aim: a, b });
      });
    }, 1000 / SIM_HZ);
    timer.unref?.();
    return { id, ids, room, kind: "arena", speed: 1, clients: ids.length, stop: () => clearInterval(timer) };
  }

  const ticksOf = r => (r.room.mode === "arena" ? r.room.sim?.tick : r.room.engine?.sim?.tick) ?? 0;
  const playing = r => r.room.phase === "playing";
  function close(rooms) {
    for (const r of rooms) { r.stop?.(); for (const id of r.ids || [r.id]) lobby.disconnect(id); if (!r.room.closed) lobby.closeRoom(r.room); }
  }
  return { lobby, traffic, managerRoom, arenaRoom, ticksOf, playing, close };
}

/** Une étape en processus : crée les salles, attend qu'elles jouent, mesure pendant `duration` s. */
export async function runInprocStep(step, { duration = 20, warmup = 4, harness = inprocHarness() } = {}) {
  const rooms = [];
  for (let i = 0; i < step.arena; i++) rooms.push(await harness.arenaRoom({ humans: step.humans }));
  for (let i = 0; i < step.manager; i++) rooms.push(await harness.managerRoom({ speed: step.speed, watched: false }));
  for (let i = 0; i < step.manager3d; i++) rooms.push(await harness.managerRoom({ speed: 1, watched: true }));
  // départ des matchs Manager : 600 ms après la composition ; échauffement (rattrapages, compilation JIT)
  const t0w = performance.now();
  while (rooms.some(r => !harness.playing(r)) && performance.now() - t0w < 5000) await sleep(50);
  await sleep(warmup * 1000);
  const h = monitorEventLoopDelay({ resolution: 10 }); h.enable();
  const elu0 = performance.eventLoopUtilization(), cpu0 = process.cpuUsage(), tr0 = { ...harness.traffic };
  const ticks0 = rooms.map(harness.ticksOf), t0 = performance.now(), m0 = machineTimes();
  await sleep(duration * 1000);
  const wall = (performance.now() - t0) / 1000;
  h.disable();
  const cpu = process.cpuUsage(cpu0), elu = performance.eventLoopUtilization(elu0), machinePct = machineBusyPct(m0, machineTimes());
  const ticks = rooms.map(harness.ticksOf);
  const factors = rooms.map((r, i) => (ticks[i] - ticks0[i]) / (wall * SIM_HZ * r.speed)).filter(Number.isFinite);
  const ended = rooms.filter(r => !harness.playing(r)).length;
  const mem = process.memoryUsage();
  harness.close(rooms);
  const clients = rooms.reduce((a, r) => a + (r.clients || 1), 0);
  return {
    step: step.label, rooms: { arena: step.arena, humans: step.humans, manager: step.manager, speed: step.speed, manager3d: step.manager3d, ended }, clients, durationS: r1(wall),
    cpuPct: r1(((cpu.user + cpu.system) / 1000 / (wall * 1000)) * 100), eluPct: r1(elu.utilization * 100), machinePct,
    loop: h.count ? { meanMs: r2(h.mean / 1e6), p50Ms: r2(h.percentile(50) / 1e6), p99Ms: r2(h.percentile(99) / 1e6), maxMs: r2(h.max / 1e6) } : null,
    realtime: factors.length ? { min: r2(Math.min(...factors)), mean: r2(factors.reduce((a, b) => a + b, 0) / factors.length) } : null,
    outKBps: r1((harness.traffic.bytes - tr0.bytes) / 1024 / wall), perClientKBps: clients ? r1((harness.traffic.bytes - tr0.bytes) / 1024 / wall / clients) : 0,
    snapsPerRoomPerS: clients ? r1((harness.traffic.snaps - tr0.snaps) / wall / clients) : 0, // reçus par client
    rssMB: r1(mem.rss / 1048576), heapMB: r1(mem.heapUsed / 1048576),
  };
}

// ── Mode WebSocket : serveur réel séparé ───────────────────────────────────────────────────────────────────────
async function startServerProcess(port) {
  const dir = mkdtempSync(path.join(tmpdir(), "pss-load-"));
  writeFileSync(path.join(dir, "vide.env"), ""); // pas le .env du dépôt : seulement les variables ci-dessous
  const env = { ...process.env, PORT: String(port), HOST: "127.0.0.1", DATA_FILE: path.join(dir, "load.json"), ENV_FILE: path.join(dir, "vide.env"), LOG_LEVEL: "warn", WS_PER_IP: "100000", WS_MAX: "100000", MAX_ROOMS: "100000", MAX_ROOMS_PER_IP: "100000", HEALTH_LIMIT_PER_MIN: "100000", HEALTH_WINDOW_S: "5" };
  const child = spawn(process.execPath, [path.join(ROOT, "server", "index.js")], { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let out = ""; child.stdout.on("data", b => { out += b; }); child.stderr.on("data", b => { out += b; });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error(`serveur arrêté au démarrage : ${out.slice(-500)}`);
    try { const r = await fetch(base + "/api/health"); if (r.ok) break; } catch { /* pas encore prêt */ }
    await sleep(100);
  }
  return { base, child, stop: async () => { child.kill("SIGTERM"); await new Promise(r => { const t = setTimeout(() => { child.kill("SIGKILL"); r(); }, 5000); child.on("exit", () => { clearTimeout(t); r(); }); }); rmSync(dir, { recursive: true, force: true }); } };
}

async function wsClient(url) {
  const { default: WebSocket } = await import("ws");
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const c = { ws, state: null, bytes: 0, snaps: 0, waiters: [] };
    c.send = m => ws.readyState === 1 && ws.send(JSON.stringify(m));
    c.until = (pred, ms = 30000) => new Promise((res, rej) => { if (pred(c)) return res(); const t = setTimeout(() => rej(new Error("délai dépassé")), ms); c.waiters.push({ pred, res: () => { clearTimeout(t); res(); } }); });
    ws.on("message", raw => {
      c.bytes += raw.length;
      const m = JSON.parse(raw.toString());
      if (m.t === "room.state") c.state = m;
      else if (m.t === "a.snap" || m.t === "m.snap") c.snaps++;
      else if (m.t === "welcome") c.welcome = m;
      c.waiters = c.waiters.filter(w => { if (w.pred(c)) { w.res(); return false; } return true; });
    });
    ws.on("open", () => { c.send({ t: "hello", proto: PROTOCOL_VERSION }); c.until(x => !!x.welcome).then(() => resolve(c), reject); });
    ws.on("error", reject);
  });
}

export async function runWsStep(step, { duration = 20, warmup = 4, base }) {
  // mesures du serveur par fenêtres de 5 s (/api/health, HEALTH_WINDOW_S=5) : échauffement d'au moins une fenêtre
  warmup = Math.max(warmup, 6); duration = Math.max(duration, 10);
  const url = base.replace(/^http/, "ws") + "/ws";
  const clients = [], timers = [];
  const make = async (kind) => {
    const c = await wsClient(url); clients.push(c);
    if (kind === "arena") {
      c.send({ t: "room.create", mode: "arena", opts: { halfSeconds: 300, botLevel: "normal" } });
      await c.until(x => x.state?.mode === "arena");
      const group = [c];
      for (let i = 1; i < step.humans; i++) {
        const o = await wsClient(url); clients.push(o); group.push(o);
        o.send({ t: "room.join", code: c.state.code });
        await o.until(x => x.state?.code === c.state.code);
      }
      c.send({ t: "a.start" });
      await Promise.all(group.map(g => g.until(x => x.state?.phase === "playing")));
      let k = 0;
      const t = setInterval(() => { k++; group.forEach((g, n) => { const q = k + n * 17, a = q / 20; g.send({ t: "a.in", mx: Math.cos(a), mz: Math.sin(a * 0.7), aim: a, b: (q % 90 < 40 ? 1 : 0) | (q % 47 === 0 ? 4 : 0) }); }); }, 1000 / SIM_HZ);
      timers.push(t);
    } else {
      const watched = kind === "manager3d";
      c.send({ t: "room.create", mode: "manager", opts: { bot: "chercheur", autostart: true, speed: watched ? 1 : step.speed, halfTicks: 2400 } });
      await c.until(x => x.state?.mode === "manager" && x.state.phase === "draft");
      if (watched) c.send({ t: "m.view", d3: true });
      c.send({ t: "m.autodraft" });
      await c.until(x => x.state?.phase === "setup", 60000);
      const s = c.state.seats.home;
      c.send({ t: "m.setup", lineup: s.lineup, formation: s.formation, strategy: s.strategy, ready: true });
      await c.until(x => x.state?.phase === "playing", 15000);
    }
  };
  const jobs = [];
  for (let i = 0; i < step.arena; i++) jobs.push(make("arena"));
  for (let i = 0; i < step.manager; i++) jobs.push(make("manager"));
  for (let i = 0; i < step.manager3d; i++) jobs.push(make("manager3d"));
  await Promise.all(jobs);
  await sleep(warmup * 1000);
  const b0 = clients.reduce((a, c) => a + c.bytes, 0), s0 = clients.reduce((a, c) => a + c.snaps, 0), t0 = performance.now(), m0 = machineTimes();
  const samples = [];
  const end = t0 + duration * 1000;
  while (performance.now() < end) { await sleep(Math.min(5200, end - performance.now())); try { samples.push(await (await fetch(base + "/api/health")).json()); } catch { /* ignoré */ } }
  const wall = (performance.now() - t0) / 1000, machinePct = machineBusyPct(m0, machineTimes());
  const bytes = clients.reduce((a, c) => a + c.bytes, 0) - b0, snaps = clients.reduce((a, c) => a + c.snaps, 0) - s0;
  for (const t of timers) clearInterval(t);
  for (const c of clients) c.ws.close();
  await sleep(300);
  const avg = f => samples.length ? samples.reduce((a, h) => a + (f(h) || 0), 0) / samples.length : null;
  const last = samples.at(-1);
  return {
    step: step.label, rooms: { arena: step.arena, humans: step.humans, manager: step.manager, speed: step.speed, manager3d: step.manager3d }, clients: clients.length, durationS: r1(wall),
    cpuPct: r1(avg(h => h.cpuPct)), eluPct: r1(avg(h => h.elu)), machinePct,
    loop: last ? { meanMs: r2(avg(h => h.loop?.meanMs)), p50Ms: r2(avg(h => h.loop?.p50Ms)), p99Ms: r2(Math.max(...samples.map(h => h.loop?.p99Ms || 0))), maxMs: r2(Math.max(...samples.map(h => h.loop?.maxMs || 0))) } : null,
    realtime: null,
    outKBps: r1(bytes / 1024 / wall), perClientKBps: clients.length ? r1(bytes / 1024 / wall / clients.length) : 0,
    snapsPerRoomPerS: clients.length ? r1(snaps / wall / clients.length) : 0,
    rssMB: last?.memory?.rssMB ?? null, heapMB: last?.memory?.heapUsedMB ?? null,
  };
}

// ── Synthèse ───────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * Coût CPU par salle et par type, déduit des étapes « pures » (un seul type de salle) qui tiennent le temps réel,
 * et nombre de salles soutenables à `budgetPct` % d'un cœur (le serveur Node n'utilise qu'un cœur pour le jeu).
 */
export function capacity(results, { budgetPct = 70, idleCpu = null } = {}) {
  const idle = idleCpu ?? results.find(r => r.step === "idle")?.cpuPct ?? 0;
  const out = {};
  for (const kind of ["arena", "manager", "manager3d"]) {
    const pure = results.filter(r => r.rooms[kind] > 0 && ["arena", "manager", "manager3d"].every(k => k === kind || !r.rooms[k]) && (kind !== "arena" || (r.rooms.humans ?? 1) === 1) && (!r.realtime || r.realtime.min >= 0.97));
    if (!pure.length) continue;
    const best = pure.reduce((a, b) => (b.rooms[kind] > a.rooms[kind] ? b : a));
    const n = best.rooms[kind];
    const perRoom = Math.max(0.01, (best.cpuPct - idle) / n);
    out[kind] = { measuredWith: n, cpuPctPerRoom: r2(perRoom), roomsAtBudget: Math.floor((budgetPct - idle) / perRoom), budgetPct, kBpsPerClient: best.perClientKBps };
  }
  return out;
}

export function table(results) {
  const head = "| étape | salles A (humains) / M (×v) / M3D | CPU % cœur | machine % | ELU % | boucle p50 / p99 / max (ms) | temps réel min | sortie Ko/s (par client) | inst./s/salle | RSS Mo |";
  const sep = "|---|---|---|---|---|---|---|---|---|---|";
  const rows = results.map(r => `| ${r.step} | ${r.rooms.arena} (${r.rooms.humans ?? 1}) / ${r.rooms.manager} (×${r.rooms.speed}) / ${r.rooms.manager3d} | ${r.cpuPct} | ${r.machinePct ?? "–"} | ${r.eluPct} | ${r.loop ? `${r.loop.p50Ms} / ${r.loop.p99Ms} / ${r.loop.maxMs}` : "–"} | ${r.realtime ? r.realtime.min : "–"} | ${r.outKBps} (${r.perClientKBps}) | ${r.snapsPerRoomPerS} | ${r.rssMB} |`);
  return [head, sep, ...rows].join("\n");
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const machine = { cpus: cpus().length, cpuModel: cpus()[0]?.model?.trim() || "?", memGB: r1(totalmem() / 1073741824), os: `${platform()} ${release()}`, node: process.version };
  console.log(`Test de charge (${o.mode}) — ${o.plan.length} étapes × ${o.warmup}+${o.duration} s — ${machine.cpuModel}, ${machine.cpus} cœurs, Node ${machine.node}`);
  const results = [];
  let srv = null;
  if (o.mode === "ws") srv = await startServerProcess(o.port || 8794);
  try {
    for (const step of o.plan) {
      const r = o.mode === "ws" ? await runWsStep(step, { duration: o.duration, warmup: o.warmup, base: srv.base }) : await runInprocStep(step, { duration: o.duration, warmup: o.warmup });
      results.push(r);
      console.log(`  ${r.step.padEnd(36)} CPU ${String(r.cpuPct).padStart(6)} %  boucle p99 ${r.loop ? r.loop.p99Ms : "–"} ms  temps réel ${r.realtime ? r.realtime.min : "–"}  sortie ${r.outKBps} Ko/s`);
      await sleep(1000);
    }
  } finally { await srv?.stop(); }
  const report = { date: new Date().toISOString(), mode: o.mode, machine, durationS: o.duration, warmupS: o.warmup, results, capacity: capacity(results) };
  console.log("\n" + table(results) + "\n");
  console.log("Capacité estimée (70 % d'un cœur) :", JSON.stringify(report.capacity, null, 1));
  if (o.out) { writeFileSync(o.out, JSON.stringify(report, null, 2) + "\n"); console.log(`Résultats écrits : ${o.out}`); }
  process.exit(0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(e); process.exit(1); });
}
