// W-064 — correctifs de la revue indépendante du lot plateforme : trames WebSocket bornées AVANT l'analyse (débit en
// messages et en octets, profil réservé à un client identifié), blocage par pseudo tenu face à une rafale simultanée
// (B2, code LOGIN_LOCKED), jeton révoqué sans effacer le nouveau (B13 côté client), plafonds par préfixe IPv6, cible
// d'URL illisible (B6), X-Forwarded-Proto d'un proxy de confiance seulement, compression HTML budgétée, verrou des
// données tenu par un processus vivant et jamais réécrit après une reprise, fichiers 0600, santé publique réduite,
// demande de salle abandonnée sur protocole périmé, repli de la validation de méthode qui échoue franchement.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { mkdtemp, rm, writeFile, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import http from "node:http";
import WebSocket from "ws";
import { createServer, HTML_COMPRESS_BURST } from "../server/index.js";
import { createIngress, frameAllowance, isProfileFrame, HELLO_FRAME_BYTES, BYTE_BURST, BYTE_RATE_PER_S, MSG_BURST } from "../server/ingress.js";
import { loadConfig, parseTrustProxy, limitKey, ipv6Groups } from "../server/config.js";
import { clientIp, createApi } from "../server/api.js";
import { createLogger } from "../server/log.js";
import { openDb, writeAtomic, FILE_MODE } from "../server/db.js";
import { acquireLock, lockPathOf, readLock } from "../server/lock.js";
import { publicOrigin, viaHttps } from "../server/shareMeta.js";
import { PROTOCOL_VERSION, DEFAULT_FRAME_BYTES, MAX_FRAME_BYTES } from "../shared/protocol.js";
import { recheckSession, staleTokenCleanup } from "../src/net/session-check.js";
import { createWsConnection } from "../src/net/connection.js";
import { resetVersionState } from "../src/net/version.js";
import { METHOD_SAME_CONTENT, METHOD_FALLBACK_BROKEN, validateMethod } from "../scripts/ci-local.mjs";
import { planOffsiteBackup } from "../scripts/backup-offsite.mjs";
import { LEGAL_TEXTS } from "../src/pages/legal/texts.js";
import fr from "../src/i18n/fr.js";
import en from "../src/i18n/en.js";
import { fullProfile } from "./platform-fixtures.js";

const BUILD = { version: "4.0.0", commit: "abc1234def", proto: PROTOCOL_VERSION };
const servers = [];
async function serve(opts = {}) {
  const d = mkdtempSync(path.join(tmpdir(), "pss-hard-"));
  const s = await createServer({ port: 0, host: "127.0.0.1", dataFile: path.join(d, "db.json"), log: () => {}, build: BUILD, ...opts, config: { ...loadConfig({}), ...(opts.config || {}) } });
  servers.push({ s, d });
  return s;
}
after(async () => { for (const { s, d } of servers) { await s.close().catch(() => {}); rmSync(d, { recursive: true, force: true }); } });
const sleep = ms => new Promise(r => setTimeout(r, ms));

function connect(port, hello = {}, { headers } = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers });
    const c = { ws, msgs: [], closed: null, send: m => ws.send(typeof m === "string" ? m : JSON.stringify(m)) };
    c.wait = (pred, ms = 3000) => new Promise((res, rej) => {
      const t0 = Date.now(); const h = setInterval(() => { const f = c.msgs.find(pred); if (f) { clearInterval(h); res(f); } else if (Date.now() - t0 > ms) { clearInterval(h); rej(new Error("délai dépassé")); } }, 5);
    });
    c.closedP = new Promise(r => ws.on("close", code => { c.closed = { code }; r(c.closed); }));
    ws.on("message", raw => c.msgs.push(JSON.parse(raw.toString())));
    ws.on("open", () => {
      if (hello === null) return resolve(c);
      c.send({ t: "hello", proto: PROTOCOL_VERSION, ...hello });
      c.wait(m => m.t === "welcome").then(w => { c.welcome = w; resolve(c); }, reject);
    });
    ws.on("error", e => { if (!c.closed) reject(e); });
  });
}
const pong = async (c, ms = 1500) => { const n = Math.random(); c.send({ t: "ping", c: n }); try { await c.wait(m => m.t === "pong" && m.c === n, ms); return true; } catch { return false; } };

// ── Trames WebSocket : tout est décidé avant JSON.parse ────────────────────────────────────────────────────────
test("garde d'entrée (pure) : 4 Kio avant hello, 8 Kio ensuite, 64 Kio pour un profil identifié ; débit en messages et en octets", () => {
  const buf = (s, n) => Buffer.from(s + " ".repeat(Math.max(0, n - s.length)));
  assert.equal(isProfileFrame(buf('{"t":"profile","looks":{}}', 10)), true);
  assert.equal(isProfileFrame(buf('{"t":"a.in","t":"profile"}', 10)), false, "le préfixe exact seulement");
  assert.equal(isProfileFrame(buf(' {"t":"profile"}', 10)), false);
  const big = buf('{"t":"profile"', 20_000), other = buf('{"t":"a.in"', 20_000);
  assert.equal(frameAllowance(big, { identified: false }), HELLO_FRAME_BYTES, "avant hello : même un profil est borné à 4 Kio");
  assert.equal(frameAllowance(big, { identified: true }), MAX_FRAME_BYTES);
  assert.equal(frameAllowance(other, { identified: true }), DEFAULT_FRAME_BYTES);

  let t = 0; const now = () => t;
  let admit = createIngress({ now });
  assert.equal(admit(buf('{"t":"hello"', 5000), { identified: false }), "oversized", "hello de 5 Kio : refusé sans analyse");
  assert.equal(admit(buf('{"t":"hello"', 300), { identified: false }), null);
  assert.equal(admit(other, { identified: true }), "oversized", "20 Kio d'un autre type : refusé sans analyse");
  assert.equal(admit(big, { identified: true }), null, "profil identifié de 20 Kio : admis");
  // budget d'octets : la rafale part, puis BYTE_RATE_PER_S octets par seconde
  admit = createIngress({ now });
  const seven = buf('{"t":"ping"', 7 * 1024);
  let ok = 0; while (admit(seven, { identified: true }) === null) ok++;
  assert.equal(ok, Math.floor(BYTE_BURST / seven.length), "rafale d'octets épuisée");
  assert.equal(admit(seven, { identified: true }), "bytes");
  t += Math.ceil(seven.length / BYTE_RATE_PER_S * 1000) + 1;
  assert.equal(admit(seven, { identified: true }), null, "rechargé au débit annoncé");
  // débit en messages (inchangé : rafale de 90, puis ~60/s)
  admit = createIngress({ now: () => 1e9 });
  const tiny = buf('{"t":"a.in"', 60);
  let n = 0; while (admit(tiny, { identified: true }) === null) n++;
  assert.equal(n, MSG_BURST);
  assert.equal(admit(tiny, { identified: true }), "rate");
});

test("serveur : trames trop grosses ignorées avant analyse (sans hello : 4 Kio), profil complet toujours accepté, inondation bornée en octets", async () => {
  const app = await serve();
  // sans hello, une trame de 6 Kio (même « hello ») n'est pas analysée ; un hello normal passe ensuite
  const raw = await connect(app.port, null);
  const before = app.stats.oversized;
  raw.send({ t: "hello", proto: PROTOCOL_VERSION, name: "Gros", pad: "x".repeat(6000) });
  await sleep(80);
  assert.equal(raw.msgs.length, 0, "aucune réponse à un hello surdimensionné");
  assert.equal(app.stats.oversized, before + 1, JSON.stringify(app.stats));
  raw.send({ t: "hello", proto: PROTOCOL_VERSION, name: "Gros" });
  assert.equal((await raw.wait(m => m.t === "welcome")).pseudo, "~Gros");
  raw.ws.close();
  // un « profil » de 9 Kio avant hello : refusé (le profil est réservé à un client identifié)
  const anon = await connect(app.port, null);
  anon.send({ t: "profile", ...fullProfile() });
  await sleep(80);
  assert.equal(app.stats.oversized, before + 2, JSON.stringify(app.stats));
  anon.ws.close();
  // après hello : profil complet (9 Ko) appliqué, autre type de 20 Kio ignoré, connexion gardée
  const c = await connect(app.port, { name: "Zoé" });
  c.send({ t: "profile", ...fullProfile() });
  c.send({ t: "ping", c: 1, pad: "x".repeat(20_000) });
  assert.equal(await pong(c), true);
  const client = () => app.lobby.clients.get(c.welcome.id)?.client;
  for (let i = 0; i < 100 && Object.keys(client()?.looks || {}).length < 16; i++) await sleep(10);
  assert.equal(Object.keys(client().looks).length, 16, "profil complet accepté");
  assert.ok(!c.msgs.some(m => m.t === "pong" && m.c === 1), "trame de 20 Kio sans effet");
  // inondation de trames de 7 Kio : au-delà de la rafale d'octets, les trames sont jetées (compteur throttled)
  const th = app.stats.throttled;
  for (let i = 0; i < 40; i++) c.send({ t: "ping", c: 1000 + i, pad: "x".repeat(7000) });
  const pongs = () => c.msgs.filter(m => m.t === "pong" && m.c >= 1000).length;
  for (let i = 0; i < 300 && pongs() + app.stats.throttled - th < 40; i++) await sleep(10);
  const answered = pongs();
  assert.equal(answered + app.stats.throttled - th, 40, `chaque trame est soit analysée, soit jetée et comptée (réponses ${answered}, jetées ${app.stats.throttled - th}, stats ${JSON.stringify(app.stats)})`);
  assert.ok(answered >= 5 && answered < 20, `seules les premières trames sont analysées (${answered}/40)`);
  await sleep(400);
  assert.equal(await pong(c), true, "connexion gardée ; le budget se recharge");
  const h = await fetch(`http://127.0.0.1:${app.port}/api/health`).then(r => r.json());
  assert.ok(h.ws.throttled > 0 && h.ws.oversized >= 3, `compteurs exposés à la santé (requête locale) : ${JSON.stringify(h.ws)}`);
  c.ws.close();
});

// ── B2 : rafale simultanée de tentatives de connexion ─────────────────────────────────────────────────────────
test("B2 : rafale SIMULTANÉE (vérifications en cours) — places réservées avant de vérifier : 10 vérifications au plus, le bon mot de passe arrivé pendant la rafale refusé (LOGIN_LOCKED + Retry-After)", async () => {
  // vérification du mot de passe retenue (scrypt réel : ~50 ms) pour reproduire la fenêtre de course sans dépendre du hasard
  const db = await openDb(":memory:");
  let inflight = 0, maxInflight = 0, verified = 0, open;
  const gate = new Promise(r => { open = r; });
  const auth = {
    userFromToken: () => null,
    async login(pseudo, pw) { inflight++; verified++; maxInflight = Math.max(maxInflight, inflight); await gate; inflight--; if (pw === "correct-horse") return { token: "t", user: { pseudo } }; throw Object.assign(new Error("BAD_CREDENTIALS"), { code: "BAD_CREDENTIALS" }); },
  };
  const api = createApi({ db, auth, config: { ...loadConfig({}), trustProxy: parseTrustProxy("1"), authPerMin: 100_000, apiPerMin: 100_000 } });
  const server = http.createServer(async (req, res) => { if (!(await api(req, res))) res.writeHead(404).end(); });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (password, ip) => fetch(base + "/api/auth/login", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify({ pseudo: "Victime", password }) });
  try {
    let answered = 0;
    const wrong = Array.from({ length: 39 }, (_, i) => post("faux" + i, `10.1.${i}.1`).then(r => { answered++; return r; }));
    for (let i = 0; i < 600 && (inflight < 10 || answered < 29); i++) await sleep(5);
    assert.equal(inflight, 10, "10 vérifications en cours (LOGIN_FAIL_LIMIT)");
    assert.equal(answered, 29, "les 29 autres refusées tout de suite, sans vérifier le mot de passe");
    const good = await post("correct-horse", "10.9.9.9"); // le bon mot de passe arrive PENDANT la rafale
    assert.equal(good.status, 429, "avant : la rafale passait toute le contrôle, puis le bon mot de passe → 200 + jeton");
    const body = await good.json();
    assert.equal(body.error, "LOGIN_LOCKED", "code propre : le client n'annonce plus « réessayez dans une minute »");
    assert.ok(Number(good.headers.get("retry-after")) >= 1);
    open();
    const st = await Promise.all(wrong).then(rs => rs.map(r => r.status));
    assert.equal(st.filter(s => s === 401).length, 10); assert.equal(st.filter(s => s === 429).length, 29);
    assert.equal(maxInflight, 10); assert.equal(verified, 10, "jamais plus de LOGIN_FAIL_LIMIT mots de passe vérifiés");
    const after = await post("correct-horse", "10.9.9.8");
    assert.equal(after.status, 429, "10 échecs comptés : blocage");
    assert.ok(Number(after.headers.get("retry-after")) > 60, "Retry-After annonce la fin de la fenêtre (≈ 15 min)");
  } finally { open(); api.close(); await new Promise(r => server.close(r)); await db.close(); }
});

test("B2 (serveur réel, scrypt) : 40 tentatives simultanées depuis 40 adresses → au plus 10 mots de passe vérifiés", async () => {
  const app = await serve({ config: { trustProxy: parseTrustProxy("1"), authPerMin: 100_000, apiPerMin: 100_000 } });
  const base = `http://127.0.0.1:${app.port}`;
  const post = (body, ip) => fetch(base + "/api/auth/login", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify(body) });
  const reg = await fetch(base + "/api/auth/register", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "10.9.0.1" }, body: JSON.stringify({ pseudo: "Victime", password: "correct-horse" }) });
  assert.equal(reg.status, 201);
  const N = 40;
  const st = await Promise.all(Array.from({ length: N }, (_, i) => post({ pseudo: "Victime", password: i === N - 1 ? "correct-horse" : "faux" + i }, `10.1.${i}.1`).then(r => r.status)));
  const verifiedCount = st.filter(s => s === 401 || s === 200).length;
  assert.ok(verifiedCount <= 10, `au plus LOGIN_FAIL_LIMIT vérifications (avant : 40) — ${JSON.stringify(st)}`);
  assert.equal(st.filter(s => s === 429).length, N - verifiedCount);
  assert.equal((await post({ pseudo: "Victime", password: "correct-horse" }, "10.9.9.9")).status, 429, "le blocage tient ensuite");
});

test("B2 : messages FR/EN du blocage distincts de la limite par minute ; plus aucune promesse « aucune donnée personnelle »", () => {
  assert.match(fr["error.LOGIN_LOCKED"], /plus tard/); assert.doesNotMatch(fr["error.LOGIN_LOCKED"], /une minute/);
  assert.match(en["error.LOGIN_LOCKED"], /later/); assert.doesNotMatch(en["error.LOGIN_LOCKED"], /a minute/);
  // la page « Confidentialité » liste des données personnelles (pseudo, IP…) : aucun texte de l'interface ne doit
  // affirmer le contraire (pied de page de chaque écran, page de compte, accueil)
  for (const [lang, cat, re] of [["fr", fr, /aucune donnée personnelle|sans donnée perso/i], ["en", en, /no personal data/i]]) {
    const bad = Object.entries(cat).filter(([, v]) => typeof v === "string" && re.test(v)).map(([k]) => k);
    assert.deepEqual(bad, [], `${lang} : ${bad.join(", ")}`);
  }
  assert.match(fr["footer.text"], /Aucune donnée d'identité demandée/); assert.match(en["footer.text"], /No identity data requested/);
  assert.doesNotMatch(fr["account.privacy"], /chiffré/, "mot de passe haché, pas chiffré");
});

// ── B13 côté client : jeton revérifié sans effacer le nouveau ──────────────────────────────────────────────────
test("B13 (client) : onglet B révoqué — le NOUVEAU jeton du stockage partagé est adopté, rien n'est effacé", async () => {
  const valid = new Set(["NEW"]);
  const checked = [];
  const check = async tk => { checked.push(tk); if (valid.has(tk)) return { user: { pseudo: "Lovelace" } }; throw Object.assign(new Error("UNAUTHORIZED"), { status: 401 }); };
  const r = await recheckSession({ current: () => "OLD", stored: () => "NEW", check });
  assert.deepEqual(r, { action: "adopt", token: "NEW", user: { pseudo: "Lovelace" } });
  assert.deepEqual(checked, ["NEW"], "le jeton le plus récent d'abord ; l'ancien n'est même pas testé");
});

test("B13 (client) : même onglet, fermeture 4001 avant le rendu du nouveau jeton — l'ancien est refusé, puis le nouveau arrivé entre-temps est adopté", async () => {
  let cur = "OLD", st = "OLD";
  const check = async tk => {
    await sleep(5);
    if (tk === "OLD") { cur = "NEW"; st = "NEW"; throw Object.assign(new Error("x"), { status: 401 }); } // la réponse HTTP du changement arrive pendant la vérification
    return { user: { pseudo: "Lovelace" } };
  };
  const r = await recheckSession({ current: () => cur, stored: () => st, check });
  assert.equal(r.action, "adopt"); assert.equal(r.token, "NEW");
});

test("B13 (client) : jetons tous refusés → effacés ; erreur réseau → rien n'est touché ; 401 tardif d'un ancien jeton → n'efface pas le nouveau", async () => {
  const refuse = async () => { throw Object.assign(new Error("x"), { status: 401 }); };
  assert.deepEqual(await recheckSession({ current: () => "A", stored: () => "A", check: refuse }), { action: "drop", clearStored: true, clearCurrent: true });
  assert.deepEqual(await recheckSession({ current: () => "A", stored: () => null, check: refuse }), { action: "drop", clearStored: false, clearCurrent: true }, "autre onglet déconnecté : rien à effacer dans le stockage");
  assert.deepEqual(await recheckSession({ current: () => "A", stored: () => "B", check: async () => { throw Object.assign(new Error("NETWORK"), { status: 0 }); } }), { action: "keep" });
  // GET /api/me d'un ancien jeton répond 401 alors qu'un nouveau a été écrit : seul l'ancien serait effacé (aucun ici)
  assert.deepEqual(staleTokenCleanup("OLD", { current: () => "NEW", stored: () => "NEW" }), { clearStored: false, clearCurrent: false });
  assert.deepEqual(staleTokenCleanup("OLD", { current: () => "OLD", stored: () => "NEW" }), { clearStored: false, clearCurrent: true });
  assert.deepEqual(staleTokenCleanup("OLD", { current: () => "OLD", stored: () => "OLD" }), { clearStored: true, clearCurrent: true });
});

// ── Plafonds par préfixe IPv6 ──────────────────────────────────────────────────────────────────────────────────
test("plafonds par adresse : un /64 IPv6 compte comme une adresse (IPV6_PREFIX) ; IPv4 et IPv4 mappée inchangées", () => {
  assert.deepEqual(ipv6Groups("2001:db8::1"), [0x2001, 0xdb8, 0, 0, 0, 0, 0, 1]);
  assert.deepEqual(ipv6Groups("::ffff:1.2.3.4"), [0, 0, 0, 0, 0, 0xffff, 0x102, 0x304]);
  assert.equal(ipv6Groups("1.2.3.4"), null);
  assert.equal(limitKey("2001:db8:1:2:aaaa:bbbb:cccc:dddd"), "2001:db8:1:2:0:0:0:0/64");
  assert.equal(limitKey("2001:db8:1:2::ffff"), limitKey("2001:DB8:1:2:1234::1"), "même /64, même clé");
  assert.notEqual(limitKey("2001:db8:1:2::1"), limitKey("2001:db8:1:3::1"));
  assert.equal(limitKey("2001:db8:1:2::1", 48), limitKey("2001:db8:1:ffff::1", 48), "IPV6_PREFIX=48");
  assert.equal(limitKey("fe80::1%eth0"), "fe80:0:0:0:0:0:0:0/64");
  assert.equal(limitKey("203.0.113.7"), "203.0.113.7");
  assert.equal(limitKey("::ffff:203.0.113.7"), "203.0.113.7");
  assert.equal(loadConfig({}).ipv6Prefix, 64); assert.equal(loadConfig({ IPV6_PREFIX: "56" }).ipv6Prefix, 56);
  const req = (peer, xff) => ({ socket: { remoteAddress: peer }, headers: xff ? { "x-forwarded-for": xff } : {} });
  assert.equal(clientIp(req("2001:db8:5:6::77"), { trustProxy: parseTrustProxy("0"), proxyHops: 1, ipv6Prefix: 64 }), "2001:db8:5:6:0:0:0:0/64");
  assert.equal(clientIp(req("127.0.0.1", "2001:db8:5:6::99"), { trustProxy: parseTrustProxy(""), proxyHops: 1, ipv6Prefix: 64 }), "2001:db8:5:6:0:0:0:0/64", "derrière Nginx");
});

test("serveur : connexions et salles d'un même /64 IPv6 comptées ensemble (avant : 2^64 adresses = plafonds sans effet)", async () => {
  const app = await serve({ config: { wsPerIp: 2, roomsPerIp: 1 } }); // défaut : X-Forwarded-For cru du proxy local
  const ip = i => `2001:db8:42:7::${(i + 1).toString(16)}`;
  const a = await connect(app.port, { name: "A" }, { headers: { "x-forwarded-for": ip(0) } });
  const b = await connect(app.port, { name: "B" }, { headers: { "x-forwarded-for": ip(1) } });
  a.send({ t: "room.create", mode: "arena", opts: {} }); await a.wait(m => m.t === "room.joined");
  b.send({ t: "room.create", mode: "arena", opts: {} });
  assert.equal((await b.wait(m => m.t === "error")).code, "ROOM_QUOTA", "2e salle du même /64 refusée");
  const c = await connect(app.port, null, { headers: { "x-forwarded-for": ip(2) } });
  assert.equal((await c.closedP).code, 1013, "3e connexion du même /64 refusée");
  const other = await connect(app.port, { name: "Voisin" }, { headers: { "x-forwarded-for": "2001:db8:42:8::1" } });
  assert.ok(other.welcome, "un autre /64 n'est pas touché");
  for (const x of [a, b, other]) x.ws.close();
});

// ── X-Forwarded-Proto, compression HTML, santé publique ────────────────────────────────────────────────────────
test("X-Forwarded-Proto cru d'un proxy de confiance seulement (HSTS, og:url), comme X-Forwarded-For", async () => {
  const r = (peer, xfp, extra = {}) => ({ socket: { remoteAddress: peer, ...extra }, headers: { host: "jeu.example.fr", ...(xfp ? { "x-forwarded-proto": xfp } : {}) } });
  assert.equal(viaHttps(r("127.0.0.1", "https"), parseTrustProxy("")), true, "Nginx local");
  assert.equal(viaHttps(r("203.0.113.9", "https"), parseTrustProxy("")), false, "client direct : en-tête ignoré");
  assert.equal(viaHttps(r("127.0.0.1", "https"), parseTrustProxy("off")), false, "TRUST_PROXY=off (avant : cru, seul « 0 » l'écartait)");
  assert.equal(viaHttps(r("203.0.113.9", null, { encrypted: true }), parseTrustProxy("off")), true, "TLS direct");
  assert.equal(publicOrigin({}), null, "sans PUBLIC_URL : aucune origine — l'en-tête Host n'est jamais recopié (W-061)");
  const d = mkdtempSync(path.join(tmpdir(), "pss-xfp-"));
  mkdirSync(path.join(d, "assets")); writeFileSync(path.join(d, "index.html"), "<!doctype html><title>t</title>"); writeFileSync(path.join(d, "assets", "a.js"), "x");
  try {
    const strict = await serve({ distDir: d, config: { trustProxy: parseTrustProxy("none") } });
    const h = await fetch(`http://127.0.0.1:${strict.port}/assets/a.js`, { headers: { "x-forwarded-proto": "https" } });
    assert.equal(h.headers.get("strict-transport-security"), null, "serveur exposé directement : un client ne déclenche pas HSTS");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("page HTML : des Host aléatoires donnent la même page (PUBLIC_URL seul), toujours compressée depuis le cache", async () => {
  const d = mkdtempSync(path.join(tmpdir(), "pss-html-"));
  const page = `<!doctype html><html><head><meta property="og:url" content="/" /><title>t</title></head><body>${"<p>Pro Scientific Soccer</p>".repeat(200)}</body></html>`;
  writeFileSync(path.join(d, "index.html"), page);
  const saved = process.env.PUBLIC_URL; delete process.env.PUBLIC_URL;
  try {
    const app = await serve({ distDir: d, htmlCompress: { everyMs: 3_600_000 } }); // budget sans recharge pendant le test (machine chargée)
    const get = host => new Promise((res, rej) => {
      http.get({ host: "127.0.0.1", port: app.port, path: "/", headers: { host, "accept-encoding": "br" } }, r => { r.resume(); r.on("end", () => res(r.headers["content-encoding"] || null)); }).on("error", rej);
    });
    const encs = [];
    for (let i = 0; i < HTML_COMPRESS_BURST + 6; i++) encs.push(await get(`h${i}.example.fr`));
    assert.ok(encs.every(e => e === "br"), `l'hôte ne change pas la page : toujours compressée (${encs.join(",")})`);
    const h = await fetch(`http://127.0.0.1:${app.port}/api/health`).then(r => r.json());
    assert.equal(h.http.htmlUncompressed || 0, 0, "aucune page servie sans compression : un seul corps en cache");
  } finally { if (saved === undefined) delete process.env.PUBLIC_URL; else process.env.PUBLIC_URL = saved; rmSync(d, { recursive: true, force: true }); }
});

test("santé : depuis Internet, état et version seulement ; détail pour une requête locale ou avec HEALTH_TOKEN", async () => {
  const app = await serve({ config: { healthToken: "s3cret-token" } });
  const u = `http://127.0.0.1:${app.port}/api/health`;
  const local = await fetch(u).then(r => r.json());
  assert.ok(local.memory && local.loop && local.ws && local.errors && local.save, "requête locale directe : détail");
  const viaProxy = await fetch(u, { headers: { "x-forwarded-for": "198.51.100.7" } }); // Nginx local qui relaie un visiteur
  assert.equal(viaProxy.status, 200);
  const pub = await viaProxy.json();
  assert.deepEqual(Object.keys(pub).sort(), ["commit", "ok", "online", "proto", "rooms", "status", "version"]);
  assert.deepEqual([pub.version, pub.proto, pub.status], ["4.0.0", PROTOCOL_VERSION, "ok"]);
  const wrong = await fetch(u, { headers: { "x-forwarded-for": "198.51.100.7", authorization: "Bearer nope" } }).then(r => r.json());
  assert.equal(wrong.memory, undefined);
  for (const headers of [{ authorization: "Bearer s3cret-token" }, { "x-health-token": "s3cret-token" }]) {
    const full = await fetch(u, { headers: { "x-forwarded-for": "198.51.100.7", ...headers } }).then(r => r.json());
    assert.ok(full.memory && full.cpuPct !== undefined && full.ws, "jeton valide : détail");
  }
});

// ── Verrou des données ─────────────────────────────────────────────────────────────────────────────────────────
test("verrou repris par un autre serveur → plus aucune écriture (LOCK_LOST, santé 503) au lieu d'écraser son fichier", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "pss-fence-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "db.json");
  const lost = [];
  const db = await openDb(file, { logger: createLogger({ level: "warn", write: l => lost.push(JSON.parse(l).msg) }), saveDelayMs: 5, retryMs: [60_000] });
  await db.flush();
  // un second serveur (autre machine, disque partagé) a repris le verrou pendant que celui-ci était figé
  await writeFile(lockPathOf(file), JSON.stringify({ pid: 999999, host: "autre-machine", token: "pas-le-mien" }));
  const theirs = JSON.stringify({ version: 2, users: { autre: { id: "autre" } }, sessions: {}, matches: [] });
  await writeFile(file, theirs);
  db.recordMatch({ mode: "arena", date: new Date().toISOString(), participants: [{ userId: "u", result: "W" }] });
  await assert.rejects(db.flush(), e => e.code === "LOCK_LOST");
  assert.equal(await readFile(file, "utf8"), theirs, "le fichier de l'autre serveur est intact");
  assert.equal(db.saveStatus().error, "LOCK_LOST");
  assert.ok(lost.some(m => /verrou du fichier de données perdu/.test(m)));
  await db.close().catch(() => {});
  assert.equal((await readLock(lockPathOf(file)))?.info?.token, "pas-le-mien", "on ne supprime pas le verrou de l'autre");
});

test("acquireLock : owned() suit la propriété du verrou ; onLost appelé une fois", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "pss-own-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const f = path.join(dir, "x.lock");
  const calls = [];
  const release = await acquireLock(f, { onLost: info => calls.push(info) });
  assert.equal(await release.owned(), true);
  const info = JSON.parse(await readFile(f, "utf8"));
  assert.ok(Number.isFinite(info.boot), "heure de démarrage du système enregistrée (redémarrage détecté)");
  await writeFile(f, JSON.stringify({ pid: 1, host: "h", token: "autre" }));
  assert.equal(await release.owned(), false);
  assert.equal(await release.owned(), false);
  assert.equal(calls.length, 1);
  await release();
  assert.ok(existsSync(f), "le verrou d'un autre n'est pas supprimé");
});

test("fichier de données et copies écrits en 0600 (hachages, sels) : y compris après une réécriture", async t => {
  const calls = [];
  const fakeFh = { writeFile: async () => {}, sync: async () => {}, close: async () => {} };
  const fs = { open: async (p, flags, mode) => { calls.push([path.basename(p).endsWith(".tmp"), flags, mode]); return fakeFh; }, rename: async () => {}, rm: async () => {} };
  await writeAtomic("/d/x.json", "{}", { fs, platform: "win32" });
  assert.deepEqual(calls[0], [true, "w", FILE_MODE]);
  assert.equal(FILE_MODE, 0o600);
  if (process.platform === "win32") { t.diagnostic("droits POSIX non vérifiables sous Windows (mode passé à open() vérifié ci-dessus)"); return; }
  const dir = await mkdtemp(path.join(tmpdir(), "pss-mode-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "x.json");
  await writeFile(file, "{}", { mode: 0o644 });
  await writeAtomic(file, '{"a":1}');
  assert.equal((await stat(file)).mode & 0o777, 0o600);
});

// ── Protocole périmé, copie hors site, méthode ─────────────────────────────────────────────────────────────────
test("A2 : welcome { outdated } → la demande de salle en attente est abandonnée (room.closed), plus de « Connexion à la salle… » sans fin", async () => {
  resetVersionState();
  class FakeWS {
    static last = null;
    constructor() { this.readyState = 0; this.sent = []; FakeWS.last = this; }
    send(s) { this.sent.push(JSON.parse(s)); }
    close() { this.readyState = 3; this.onclose?.({ code: 1000 }); }
  }
  const conn = createWsConnection({ WebSocketImpl: FakeWS, location: { protocol: "http:", host: "x" }, storage: null, backoff: () => 5 });
  const got = []; conn.subscribe(m => got.push(m));
  conn.send({ t: "room.join", code: "ABCD" }); // GameProvider.start() : pending = true, demande en file
  FakeWS.last.readyState = 1; FakeWS.last.onopen();
  FakeWS.last.onmessage({ data: JSON.stringify({ t: "welcome", outdated: true, proto: PROTOCOL_VERSION + 1 }) });
  await sleep(5);
  assert.equal(conn.status, "outdated");
  assert.ok(got.some(m => m.t === "room.closed" && m.reason === "outdated"), "événement qui remet pending à false (GameProvider)");
  assert.ok(!FakeWS.last.sent.some(m => m.t === "room.join"), "la demande n'est jamais envoyée");
  resetVersionState();
});

test("copie hors site : « chiffrée » n'est jamais affirmé par défaut (page Confidentialité) ; avertissement tant que la destination n'est pas déclarée chiffrée", () => {
  const blocks = [];
  const walk = x => { if (Array.isArray(x)) x.forEach(walk); else if (x && typeof x === "object") { if (x.when === "offsiteBackup") blocks.push(x.text); Object.values(x).forEach(walk); } };
  walk(LEGAL_TEXTS);
  assert.equal(blocks.length, 2, "FR et EN");
  for (const b of blocks) assert.doesNotMatch(b, /chiffr|encrypt/i, b);
  assert.equal(planOffsiteBackup({ env: { OFFSITE_REMOTE: "b2:x/y" } }).encrypted, false);
  assert.equal(planOffsiteBackup({ env: { OFFSITE_REMOTE: "b2:x/y", OFFSITE_ENCRYPTED: "1" } }).encrypted, true);
  assert.equal(planOffsiteBackup({ env: { OFFSITE_REMOTE: "s3://b/y", OFFSITE_TOOL: "aws", OFFSITE_ENCRYPTED: "true" } }).encrypted, true);
});

const PYTHON = (() => { for (const cmd of ["python3.11", "python3", "python"]) { const r = spawnSync(cmd, ["--version"], { encoding: "utf8" }); if (r.status === 0) return cmd; } return null; })();
test("ci-local, méthode : si l'API interne de method.py change, le repli échoue franchement (code 3) sans écrire de __pycache__", { skip: !PYTHON && "Python introuvable" }, async t => {
  const root = await mkdtemp(path.join(tmpdir(), "pss-method-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const m = path.join(root, ".method");
  mkdirSync(path.join(m, "tools"), { recursive: true });
  writeFileSync(path.join(m, "index.json"), JSON.stringify({ entries: [] }));
  writeFileSync(path.join(m, "tools", "helper.py"), "X = 1\n");
  // scan() renvoie désormais autre chose qu'un couple (entrées, pages) ; la validation officielle dit « stale »
  writeFileSync(path.join(m, "tools", "method.py"), "import sys, helper\ndef scan(r, incremental=False, overrides=None):\n    return {'entries': []}\ndef main(argv):\n    scan(None)\n    return 0\nif __name__ == '__main__':\n    print('ERROR: Generated index/view stale; run reindex'); sys.exit(1)\n");
  const run = async (cmd, args) => { const r = spawnSync(cmd, args, { encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8" } }); return { code: r.status, lines: `${r.stdout}${r.stderr}`.split(/\r?\n/) }; };
  const r = await validateMethod({ python: { cmd: PYTHON, args: [] }, run, root });
  assert.equal(r.ok, false, "jamais un faux vert");
  assert.match(r.summary, /repli « même contenu » indisponible : forme du résultat de scan\(\) inattendue/);
  const direct = spawnSync(PYTHON, ["-B", "-c", METHOD_SAME_CONTENT, m], { encoding: "utf8" });
  assert.equal(direct.status, METHOD_FALLBACK_BROKEN);
  assert.equal(readdirSync(path.join(m, "tools")).includes("__pycache__"), false, "rien d'écrit dans .method/tools");
});
