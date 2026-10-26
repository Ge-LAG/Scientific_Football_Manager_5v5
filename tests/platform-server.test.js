// W-064 — serveur réel (HTTP + WebSocket) : profil complet accepté en ligne (B1), proxy de confiance pour les plafonds
// (B3), botClub et contre-pression (B4), encodage invalide (B6), quota de salles (B7), pseudos d'invités neutres (B9),
// erreur d'écoute claire (B10), HSTS derrière le proxy (B12), sockets fermées au changement de mot de passe (B13),
// version et protocole dans welcome et la santé (A2).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import net from "node:net";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import { createServer, makeSender, skippable, SOFT_BUFFER_BYTES, HARD_BUFFER_BYTES } from "../server/index.js";
import { loadConfig, parseTrustProxy } from "../server/config.js";
import { PROTOCOL_VERSION, MAX_FRAME_BYTES } from "../shared/protocol.js";
import { PLAYERS } from "../shared/data/content.js";
import { profileFrames } from "../shared/profile.js";
import { fullProfile } from "./platform-fixtures.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BUILD = { version: "4.0.0", commit: "abc1234def", proto: PROTOCOL_VERSION };
let app, base, dir;
const servers = [];
async function serve(opts = {}) {
  const d = mkdtempSync(path.join(tmpdir(), "pss-platform-"));
  const s = await createServer({ port: 0, host: "127.0.0.1", dataFile: path.join(d, "db.json"), log: () => {}, build: BUILD, ...opts, config: { ...loadConfig({}), ...(opts.config || {}) } });
  servers.push({ s, d });
  return s;
}
before(async () => { app = await serve(); base = `http://127.0.0.1:${app.port}`; dir = servers[0].d; });
after(async () => { for (const { s, d } of servers) { await s.close().catch(() => {}); rmSync(d, { recursive: true, force: true }); } });

function connect(port, hello = {}, { headers } = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers });
    const c = { ws, msgs: [], closed: null, send: m => ws.send(typeof m === "string" ? m : JSON.stringify(m)) };
    c.wait = (pred, ms = 5000) => new Promise((res, rej) => {
      const found = c.msgs.find(pred); if (found) return res(found);
      const t0 = Date.now(); const h = setInterval(() => { const f = c.msgs.find(pred); if (f) { clearInterval(h); res(f); } else if (Date.now() - t0 > ms) { clearInterval(h); rej(new Error("délai dépassé")); } }, 10);
    });
    c.closedP = new Promise(r => ws.on("close", (code, reason) => { c.closed = { code, reason: String(reason) }; r(c.closed); }));
    ws.on("message", raw => c.msgs.push(JSON.parse(raw.toString())));
    ws.on("open", () => {
      if (hello === null) return resolve(c);
      c.send({ t: "hello", proto: PROTOCOL_VERSION, ...hello });
      c.wait(m => m.t === "welcome").then(w => { c.welcome = w; resolve(c); }, reject);
    });
    ws.on("error", e => { if (!c.closed) reject(e); });
  });
}
const alive = async c => { const n = Math.random(); c.send({ t: "ping", c: n }); await c.wait(m => m.t === "pong" && m.c === n); return true; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const post = (p, body, token) => fetch(base + p, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}) }, body: JSON.stringify(body) }).then(r => r.json());

test("B1 : profil entièrement personnalisé (16 scientifiques, 9 Ko) accepté en ligne sans fermeture ; message ordinaire trop gros ignoré ; > 64 Kio refusé", async () => {
  const c = await connect(app.port, { name: "Zoé" });
  const prof = fullProfile();
  c.send({ t: "profile", ...prof }); // forme historique (une seule trame complète), 9 012 octets : fermée en 1009 avant
  const lobbyClient = () => app.lobby.clients.get(c.welcome.id)?.client;
  for (let i = 0; i < 100 && Object.keys(lobbyClient()?.looks || {}).length < PLAYERS.length; i++) await sleep(10);
  assert.equal(Object.keys(lobbyClient().looks).length, PLAYERS.length);
  assert.equal(Object.keys(lobbyClient().statAlloc).length, PLAYERS.length);
  assert.ok(await alive(c), "connexion toujours ouverte");
  // trames découpées du client : même résultat
  const frames = profileFrames(prof, 2048);
  assert.ok(frames.length > 3);
  await sleep(550);
  for (const f of frames) c.send(f);
  c.send({ t: "room.create", mode: "arena", opts: {} }); // applique le profil en attente avant d'entrer
  await c.wait(m => m.t === "room.joined");
  assert.equal(Object.keys(lobbyClient().looks).length, PLAYERS.length, "toutes les trames réunies");
  // un autre type de message garde sa limite de 8 Kio : ignoré, la connexion reste ouverte
  const before = app.stats.oversized;
  c.send({ t: "room.leave", pad: "x".repeat(9000) });
  await sleep(100);
  assert.equal(app.stats.oversized, before + 1);
  assert.ok(!c.msgs.some(m => m.t === "room.left"), "message trop gros pour son type : sans effet");
  assert.ok(await alive(c));
  // au-delà de maxPayload : fermeture 1009 par la bibliothèque WebSocket
  c.send({ t: "profile", pad: "x".repeat(MAX_FRAME_BYTES + 10) });
  assert.equal((await c.closedP).code, 1009);
});

test("B9 / A2 : welcome — pseudo d'invité neutre, version, commit et protocole ; un compte garde son pseudo", async () => {
  const z = await connect(app.port, { name: "Zoé" });
  assert.equal(z.welcome.pseudo, "~Zoé");
  assert.equal(z.welcome.guest, true);
  assert.deepEqual([z.welcome.proto, z.welcome.version, z.welcome.commit], [PROTOCOL_VERSION, "4.0.0", "abc1234def"]);
  const anon = await connect(app.port, { guestId: "beef0123cafe" });
  assert.equal(anon.welcome.pseudo, "~#BEEF");
  z.send({ t: "room.create", mode: "manager", opts: { public: true } });
  const st = await z.wait(m => m.t === "room.state");
  assert.equal(st.seats.home.pseudo, "~Zoé", "le marqueur voyage dans l'état ; le client le traduit (FR/EN)");
  const rooms = await fetch(base + "/api/rooms").then(r => r.json());
  assert.ok(rooms.rooms.some(r => r.host === "~Zoé"));
  const acc = await post("/api/auth/register", { pseudo: "Hopper", password: "cobol123" });
  const h = await connect(app.port, { token: acc.token });
  assert.equal(h.welcome.pseudo, "Hopper"); assert.equal(h.welcome.guest, false);
  for (const c of [z, anon, h]) c.ws.close();
});

test("A2 : un client d'un autre protocole reçoit welcome { outdated } puis la fermeture 4000 ; sans `proto` (ancien client), accepté", async () => {
  const old = await connect(app.port, null);
  old.send({ t: "hello", proto: PROTOCOL_VERSION - 1, name: "Vieux" });
  const w = await old.wait(m => m.t === "welcome");
  assert.equal(w.outdated, true); assert.equal(w.proto, PROTOCOL_VERSION); assert.equal(w.pseudo, undefined);
  assert.equal((await old.closedP).code, 4000);
  assert.ok(![...app.lobby.clients.values()].some(x => x.client.id === w.id), "jamais entré dans le lobby");
  const legacy = await connect(app.port, null);
  legacy.send({ t: "hello", name: "Ancien" });
  const lw = await legacy.wait(m => m.t === "welcome");
  assert.equal(lw.outdated, undefined); assert.equal(lw.pseudo, "~Ancien");
  legacy.ws.close();
  const h = await fetch(base + "/api/health").then(r => r.json());
  assert.deepEqual([h.version, h.commit, h.proto], ["4.0.0", "abc1234def", PROTOCOL_VERSION]);
});

test("B13 : changement de mot de passe → sockets du compte fermées (4001), pas celles des autres ; nouveau jeton accepté ; suppression idem", async () => {
  const acc = await post("/api/auth/register", { pseudo: "Lovelace", password: "analytique1" });
  const s1 = await connect(app.port, { token: acc.token }), s2 = await connect(app.port, { token: acc.token });
  const guest = await connect(app.port, { name: "Témoin" });
  const ch = await post("/api/me/password", { oldPassword: "analytique1", newPassword: "analytique2" }, acc.token);
  assert.ok(ch.ok && ch.token);
  assert.equal((await s1.closedP).code, 4001); assert.equal((await s2.closedP).code, 4001);
  assert.ok(await alive(guest), "les autres connexions ne sont pas touchées");
  const again = await connect(app.port, { token: ch.token });
  assert.equal(again.welcome.pseudo, "Lovelace", "reconnecté avec le nouveau jeton");
  const old = await connect(app.port, { token: acc.token });
  assert.equal(old.welcome.guest, true, "l'ancien jeton ne donne plus accès au compte");
  const del = await fetch(base + "/api/me", { method: "DELETE", headers: { "content-type": "application/json", authorization: "Bearer " + ch.token }, body: JSON.stringify({ password: "analytique2" }) });
  assert.equal(del.status, 200);
  assert.equal((await again.closedP).code, 4001, "compte supprimé : connexion fermée");
  for (const c of [guest, old]) c.ws.close();
});

test("B3 : plafond de connexions par adresse — X-Forwarded-For ignoré sans proxy de confiance, cru d'un proxy local", async () => {
  const strict = await serve({ config: { trustProxy: parseTrustProxy("0"), wsPerIp: 2 } });
  const open = [];
  for (let i = 0; i < 3; i++) open.push(await connect(strict.port, null, { headers: { "x-forwarded-for": `198.51.100.${i}` } }));
  assert.equal((await open[2].closedP).code, 1013, "3e connexion de la même machine refusée malgré des en-têtes différents");
  assert.equal(open[0].closed, null);
  for (const c of open) c.ws.close();
  const proxied = await serve({ config: { wsPerIp: 2 } }); // défaut : proxy local cru
  const ok = [];
  for (let i = 0; i < 3; i++) ok.push(await connect(proxied.port, {}, { headers: { "x-forwarded-for": `198.51.100.${i}` } }));
  assert.ok(ok.every(c => c.welcome), "derrière Nginx local : une adresse par joueur");
  for (const c of ok) c.ws.close();
  assert.equal(loadConfig({}).wsPerIp, 16, "16 connexions par adresse par défaut (soirée entre collègues)");
});

test("B7 (en ligne) : quota de salles par adresse — 3e salle refusée (ROOM_QUOTA), rejoindre reste possible", async () => {
  const s = await serve({ config: { roomsPerIp: 2 } });
  const cs = [];
  for (let i = 0; i < 3; i++) cs.push(await connect(s.port, { name: "P" + i }));
  cs[0].send({ t: "room.create", mode: "arena", opts: {} }); const j = await cs[0].wait(m => m.t === "room.joined");
  cs[1].send({ t: "room.create", mode: "arena", opts: {} }); await cs[1].wait(m => m.t === "room.joined");
  cs[2].send({ t: "room.create", mode: "arena", opts: {} });
  assert.equal((await cs[2].wait(m => m.t === "error")).code, "ROOM_QUOTA");
  cs[2].send({ t: "room.join", code: j.code });
  assert.equal((await cs[2].wait(m => m.t === "room.joined")).code, j.code);
  for (const c of cs) c.ws.close();
});

test("B4 : botClub nettoyé et absent des options publiques (room.state, /api/rooms)", async () => {
  const c = await connect(app.port, { name: "Club" });
  c.send({ t: "room.create", mode: "manager", opts: { public: true, botClub: { name: "Nobel", junk: "x".repeat(6000) } } });
  const st = await c.wait(m => m.t === "room.state");
  assert.equal(st.opts.botClub, undefined);
  assert.ok(!JSON.stringify(st).includes("xxxxxxxx"));
  const body = await fetch(base + "/api/rooms").then(r => r.text());
  assert.ok(!body.includes("xxxxxxxx") && body.length < 4000, `/api/rooms : ${body.length} o`);
  c.ws.close();
});

test("B4 : contre-pression — au-delà de 256 Kio en attente, instantanés sans événement sautés ; au-delà de 2 Mio, connexion coupée", () => {
  const ws = { readyState: 1, bufferedAmount: 0, sent: [], terminated: false, send(s) { this.sent.push(s); }, terminate() { this.terminated = true; } };
  const drops = [];
  const send = makeSender(ws, JSON.stringify, { onDrop: k => drops.push(k) });
  assert.equal(send({ t: "a.snap", s: {} }), true);
  ws.bufferedAmount = SOFT_BUFFER_BYTES + 1;
  assert.equal(send({ t: "a.snap", s: {}, ev: [] }), false, "instantané sans événement : sauté");
  assert.equal(send({ t: "m.snap", s: {}, ev: [], aev: [] }), false);
  assert.equal(send({ t: "room.list", rooms: [] }), false);
  assert.equal(send({ t: "a.snap", s: {}, ev: [{ k: "GOAL" }] }), true, "un but n'est jamais perdu");
  assert.equal(send({ t: "room.state" }), true, "état de salle : toujours envoyé");
  assert.equal(send({ t: "m.report" }), true);
  ws.bufferedAmount = HARD_BUFFER_BYTES + 1;
  assert.equal(send({ t: "room.state" }), false);
  assert.equal(ws.terminated, true, "lecteur trop lent : connexion coupée (il se reconnecte et reprend sa place)");
  assert.deepEqual(drops, ["skip", "skip", "skip", "terminate"]);
  assert.equal(skippable({ t: "emote" }), true); assert.equal(skippable({ t: "a.end" }), false);
  ws.readyState = 3; ws.terminated = false; ws.bufferedAmount = 0;
  assert.equal(send({ t: "room.state" }), false, "socket fermée : rien");
});

test("B6 / B12 : encodage invalide ou cible illisible → 400 sans trace d'erreur ; HSTS seulement derrière un proxy HTTPS", async () => {
  const d = mkdtempSync(path.join(tmpdir(), "pss-dist-"));
  mkdirSync(path.join(d, "assets")); writeFileSync(path.join(d, "index.html"), "<!doctype html><title>t</title>"); writeFileSync(path.join(d, "assets", "a.js"), "x");
  const lines = []; // le serveur journalise par son journal JSON (option log), pas par console.error : c'est lui qu'on écoute
  const s = await serve({ distDir: d, log: l => lines.push(l) });
  try {
    const u = `http://127.0.0.1:${s.port}`;
    assert.equal((await fetch(u + "/%E0%A4%A")).status, 400);
    assert.equal((await fetch(u + "/api/users/%E0%A4%A")).status, 400);
    // cible que new URL() ne sait pas lire (revue : 500 + pile d'erreur, sur une route statique non limitée)
    const raw = target => new Promise((res, rej) => {
      const sock = net.connect(s.port, "127.0.0.1", () => sock.write(`GET ${target} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`));
      let data = ""; sock.on("data", c => { data += c; }); sock.on("end", () => res(data.split("\r\n")[0])); sock.on("error", rej);
    });
    for (const target of ["//[", "//[::1", "/%"]) assert.match(await raw(target), /^HTTP\/1\.1 400 /, target);
    assert.equal(s.errors.http5xx, 0, "aucune erreur 500 comptée");
    assert.ok(lines.length > 0, "le journal du serveur est bien écouté (annonce de démarrage)");
    assert.deepEqual(lines.filter(l => /"level":"(error|fatal)"/.test(l)), [], "aucune pile d'erreur journalisée (vecteur d'inondation des journaux)");
    const https = await fetch(u + "/assets/a.js", { headers: { "x-forwarded-proto": "https" } });
    assert.match(https.headers.get("strict-transport-security") || "", /max-age=\d+/);
    assert.equal((await fetch(u + "/assets/a.js")).headers.get("strict-transport-security"), null);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("B10 : port déjà utilisé → démarrage refusé avec un message clair (et code de sortie 1 en lancement direct)", async () => {
  await assert.rejects(
    createServer({ port: app.port, host: "127.0.0.1", dataFile: path.join(dir, "autre.json"), log: () => {}, build: BUILD }),
    e => e.code === "EADDRINUSE" && /déjà utilisé/.test(e.message) && e.message.includes(String(app.port)),
  );
  const d = mkdtempSync(path.join(tmpdir(), "pss-b10-"));
  try {
    const child = spawn(process.execPath, [path.join(ROOT, "server", "index.js")], { env: { ...process.env, PORT: String(app.port), HOST: "127.0.0.1", DATA_FILE: path.join(d, "db.json") }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let out = ""; child.stdout.on("data", b => { out += b; }); child.stderr.on("data", b => { out += b; });
    const code = await new Promise(r => { const t = setTimeout(() => { child.kill(); r("timeout"); }, 15000); child.on("exit", c => { clearTimeout(t); r(c); }); });
    assert.equal(code, 1, out);
    assert.match(out, /\[démarrage impossible\] le port \d+ est déjà utilisé/);
    assert.doesNotMatch(out, /fatal évité|unsettled top-level await/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
