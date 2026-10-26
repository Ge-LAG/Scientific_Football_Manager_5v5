// W-064 — API REST et données : blocage par pseudo (B2), proxy de confiance (B3), ELO adverse à jour (B5), encodage
// invalide (B6), historique des matchs sans pseudo et nettoyé à la suppression (B11), sessions révoquées (B13),
// classement de l'Arène sans ELO (B14), profil par différences et corps de 64 Kio (B1), version dans la santé (A2).
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { openDb } from "../server/db.js";
import { createAuth } from "../server/auth.js";
import { createApi, reportResults, clientIp } from "../server/api.js";
import { loadConfig, parseTrustProxy, clientAddress, peerTrusted } from "../server/config.js";
import { eloUpdate, defaultStats as progressionStats } from "../shared/progression.js";
import { PROTOCOL_VERSION } from "../shared/protocol.js";
import { PLAYERS } from "../shared/data/content.js";
import { fullProfile } from "./platform-fixtures.js";

// petit serveur HTTP autour de createApi ; horloge des limiteurs injectable
async function start(opts = {}) {
  const db = await openDb(":memory:");
  const auth = createAuth(db);
  const revoked = [];
  let now = Date.now();
  const api = createApi({ db, auth, config: { ...loadConfig({}), ...(opts.config || {}) }, build: { version: "4.0.0", commit: "abc1234def", proto: PROTOCOL_VERSION }, onSessionsRevoked: id => revoked.push(id), now: () => now });
  const server = http.createServer(async (req, res) => { if (!(await api(req, res))) { res.writeHead(200); res.end("static"); } });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, { body, token, headers = {}, raw } = {}) => {
    const h = { ...headers }; if (token) h.authorization = `Bearer ${token}`; if (body !== undefined || raw !== undefined) h["content-type"] = "application/json";
    const r = await fetch(base + path, { method, headers: h, body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined) });
    const text = await r.text();
    return { status: r.status, json: text ? JSON.parse(text) : null };
  };
  return { db, auth, api, call, revoked, advance: ms => { now += ms; }, stop: async () => { api.close(); await new Promise(r => server.close(r)); await db.close(); } };
}

test("B2 : pendant le blocage d'un pseudo, même le bon mot de passe est refusé ; la fenêtre passée, la connexion revient", async () => {
  const s = await start({ config: { authPerMin: 1000 } });
  try {
    assert.equal((await s.call("POST", "/api/auth/register", { body: { pseudo: "Curie", password: "polonium1" } })).status, 201);
    for (let i = 0; i < 10; i++) {
      const r = await s.call("POST", "/api/auth/login", { body: { pseudo: "curie", password: "radium" + i }, headers: { "x-forwarded-for": `10.1.0.${i}` } });
      assert.equal(r.status, 401, `échec ${i + 1}`);
    }
    const locked = await s.call("POST", "/api/auth/login", { body: { pseudo: "Curie", password: "polonium1" } });
    assert.equal(locked.status, 429, "bon mot de passe pendant le blocage : refusé (avant : 200 + jeton)");
    assert.equal(locked.json.token, undefined);
    assert.equal((await s.call("POST", "/api/auth/login", { body: { pseudo: " CURIE ", password: "polonium1" } })).status, 429, "casse et espaces : même pseudo");
    s.advance(15 * 60_000 + 1);
    const ok = await s.call("POST", "/api/auth/login", { body: { pseudo: "Curie", password: "polonium1" } });
    assert.equal(ok.status, 200, "fenêtre écoulée");
    assert.ok(ok.json.token);
  } finally { await s.stop(); }
});

test("B3 : X-Forwarded-For n'est cru que d'un proxy de confiance (par défaut : la même machine)", () => {
  const req = (peer, xff) => ({ socket: { remoteAddress: peer }, headers: xff ? { "x-forwarded-for": xff } : {} });
  const def = parseTrustProxy(undefined);
  assert.equal(def.mode, "loopback", "défaut");
  assert.equal(clientAddress(req("203.0.113.5", "1.2.3.4"), def), "203.0.113.5", "client direct : en-tête ignoré (avant : 1.2.3.4, plafonds contournés)");
  assert.equal(clientAddress(req("127.0.0.1", "6.6.6.6, 198.51.100.7"), def), "198.51.100.7", "Nginx local : entrée ajoutée par le proxy (la plus à droite)");
  assert.equal(clientAddress(req("::ffff:127.0.0.1", "198.51.100.7"), def), "198.51.100.7", "IPv4 mappée en IPv6");
  assert.equal(clientAddress(req("::1", "198.51.100.7"), def), "198.51.100.7");
  assert.equal(clientAddress(req("127.0.0.1", "pas-une-ip"), def), "127.0.0.1", "valeur invalide : adresse de la connexion");
  for (const v of ["0", "false", "off", "none", "n'importe quoi"]) assert.equal(clientAddress(req("127.0.0.1", "198.51.100.7"), parseTrustProxy(v)), "127.0.0.1", `TRUST_PROXY=${v}`);
  for (const v of ["1", "true", "all"]) assert.equal(clientAddress(req("203.0.113.5", "198.51.100.7"), parseTrustProxy(v)), "198.51.100.7", `TRUST_PROXY=${v}`);
  const priv = parseTrustProxy("private");
  assert.ok(peerTrusted(priv, "172.17.0.1") && peerTrusted(priv, "10.2.3.4") && peerTrusted(priv, "192.168.1.1") && peerTrusted(priv, "fd00::1"));
  assert.ok(!peerTrusted(priv, "172.32.0.1") && !peerTrusted(priv, "8.8.8.8"));
  const list = parseTrustProxy("10.0.0.5, 10.0.0.6");
  assert.equal(clientAddress(req("10.0.0.6", "198.51.100.7"), list), "198.51.100.7");
  assert.equal(clientAddress(req("10.0.0.7", "198.51.100.7"), list), "10.0.0.7");
  assert.equal(clientAddress(req("127.0.0.1", "6.6.6.6, 198.51.100.7, 203.0.113.9"), def, 2), "198.51.100.7", "2 proxys (CDN puis Nginx)");
  assert.equal(clientIp(req("203.0.113.5", "1.2.3.4"), { trustProxy: def, proxyHops: 1 }), "203.0.113.5");
});

test("B3 : limiteur de l'API — avec TRUST_PROXY=0, X-Forwarded-For ne crée plus de compteurs neufs", async () => {
  const s = await start({ config: { trustProxy: parseTrustProxy("0"), apiPerMin: 3 } });
  try {
    const st = [];
    for (let i = 0; i < 5; i++) st.push((await s.call("GET", "/api/rooms", { headers: { "x-forwarded-for": `10.9.0.${i}` } })).status);
    assert.deepEqual(st, [200, 200, 200, 429, 429]);
  } finally { await s.stop(); }
});

test("B5 : ELO de l'adversaire lu à jour au moment du résultat (revanche sur la même connexion)", async () => {
  const db = await openDb(":memory:");
  const a = db.createUser({ pseudo: "Alice", passHash: "x", salt: "y" }), b = db.createUser({ pseudo: "Bob", passHash: "x", salt: "y" });
  db.updateUser(a.id, u => { u.stats.manager.elo = 1098; }); db.updateUser(b.id, u => { u.stats.manager.elo = 902; });
  // la salle croit encore les classements du moment du hello : 1000 / 1000
  const entry = (result, gf, ga) => ({ mode: "manager", result, vsHuman: true, oppElo: 1000, goalsFor: gf, goalsAgainst: ga, goals: 0, assists: 0, saves: 0, tackles: 0, shots: 3, mvp: false, charId: null, clubName: "X", opponentName: "Y", abandoned: false });
  const out = await reportResults(db, [{ userId: a.id, entry: entry("W", 2, 0) }, { userId: b.id, entry: entry("L", 0, 2) }]);
  const [na] = eloUpdate(1098, 902, 1), [nb] = eloUpdate(902, 1098, 0);
  assert.equal(out.find(r => r.userId === a.id).eloDelta, na - 1098, "gain calculé contre 902 (+8), pas contre 1000 (+12)");
  assert.equal(db.getUserById(a.id).stats.manager.elo, na);
  assert.equal(db.getUserById(b.id).stats.manager.elo, nb, "les deux classements lus AVANT d'appliquer");
  assert.ok(na - 1098 < 12);
  // adversaire invité (pas d'ELO) : rien ne change
  const before = db.getUserById(a.id).stats.manager.elo;
  await reportResults(db, [{ userId: a.id, entry: { ...entry("W", 1, 0), oppElo: null } }]);
  assert.equal(db.getUserById(a.id).stats.manager.elo, before);
  await db.close();
});

test("B11 : l'historique des matchs ne garde que des identifiants ; la suppression du compte l'en retire (anciens enregistrements par pseudo compris)", async () => {
  const db = await openDb(":memory:");
  const a = db.createUser({ pseudo: "Alice", passHash: "x", salt: "y" }), b = db.createUser({ pseudo: "Bob", passHash: "x", salt: "y" });
  db.recordMatch({ mode: "arena", date: "2026-01-01", participants: [{ pseudo: "Alice", result: "W" }] }); // ancien format
  const entry = r => ({ mode: "arena", result: r, vsHuman: true, oppElo: null, goalsFor: 1, goalsAgainst: 0, goals: 1, assists: 0, saves: 0, tackles: 0, shots: 1, mvp: false, charId: PLAYERS[0].id, clubName: "A", opponentName: "B", abandoned: false });
  await reportResults(db, [{ userId: a.id, entry: entry("W") }, { userId: b.id, entry: entry("L") }]);
  const dump = () => JSON.parse(db.dump()).matches;
  assert.ok(!JSON.stringify(dump().at(-1)).includes("Alice"), "plus de pseudo dans les nouveaux enregistrements");
  assert.deepEqual(dump().at(-1).participants, [{ userId: a.id, result: "W" }, { userId: b.id, result: "L" }]);
  db.deleteUser(a.id);
  const m = dump();
  assert.ok(!JSON.stringify(m).includes("Alice") && !JSON.stringify(m).includes(a.id), "compte supprimé : plus aucune trace dans matches");
  assert.equal(m.length, 1, "le match d'Alice seule disparaît, celui avec Bob reste");
  assert.deepEqual(m[0].participants, [{ userId: b.id, result: "L" }]);
  await db.close();
});

test("B14 : classement de l'Arène sans ELO, trié par victoires puis buts (D-003 f) ; le Manager garde l'ELO", async () => {
  const db = await openDb(":memory:");
  const mk = (pseudo, arena, manager) => { const u = db.createUser({ pseudo, passHash: "x", salt: "y" }); db.updateUser(u.id, x => { Object.assign(x.stats.arena, arena); Object.assign(x.stats.manager, manager || {}); }); };
  mk("Ada", { played: 5, won: 3, goals: 4, elo: 1500 });
  mk("Bob", { played: 5, won: 3, goals: 9, elo: 900 });
  mk("Cyd", { played: 9, won: 5, goals: 1, elo: 1000 }, { played: 1, won: 1, elo: 1016 });
  mk("Dee", { played: 0, won: 0 });
  const rows = db.leaderboard("arena");
  assert.deepEqual(rows.map(r => r.pseudo), ["Cyd", "Bob", "Ada"], "victoires puis buts (l'ELO de l'Arène, jamais mis à jour, ne compte plus)");
  assert.ok(rows.every(r => !("elo" in r)), "aucun ELO dans les lignes de l'Arène");
  assert.deepEqual(Object.keys(rows[0]).sort(), ["assists", "drawn", "goals", "lost", "played", "pseudo", "won", "xp"]);
  assert.deepEqual(db.leaderboard("manager").map(r => [r.pseudo, r.elo]), [["Cyd", 1016]]);
  assert.equal(progressionStats().arena.played, 0);
  await db.close();
});

test("B1 (API) : profil complet au-delà de 16 Kio accepté ; différences fusionnées, null retire ; plafonds par champ", async () => {
  const s = await start();
  try {
    const { json: { token } } = await s.call("POST", "/api/auth/register", { body: { pseudo: "Turing", password: "enigma42" } });
    const prof = fullProfile();
    // apparences enrichies de champs inconnus (ignorés au nettoyage) : corps de ~24 Kio, sous les plafonds par champ
    // (24 Kio d'apparences) mais au-delà de l'ancienne limite de corps de 16 Kio, qui refusait la requête en silence
    const looks = Object.fromEntries(Object.entries(prof.looks).map(([id, l]) => [id, { ...l, futur: "x".repeat(900) }]));
    const big = { ...prof, looks, settings: { a: "x".repeat(1500) }, club: { name: "Bletchley", squad: [] } };
    assert.ok(JSON.stringify(big).length > 16 * 1024, `corps de ${JSON.stringify(big).length} o`);
    const r = await s.call("PATCH", "/api/me", { token, body: big });
    assert.equal(r.status, 200);
    assert.equal(Object.keys(r.json.user.looks).length, 16);
    const [p1, p2] = PLAYERS.map(p => p.id);
    const d = await s.call("PATCH", "/api/me", { token, body: { delta: true, looks: { [p1]: { ...prof.looks[p1], glasses: "none" }, [p2]: null } } });
    assert.equal(d.status, 200);
    assert.equal(d.json.user.looks[p1].glasses, "none");
    assert.equal(d.json.user.looks[p2], undefined);
    assert.equal(Object.keys(d.json.user.looks).length, 15, "les autres scientifiques sont conservés");
    assert.equal(Object.keys(d.json.user.loadouts).length, 16, "champ absent de la différence : inchangé");
    assert.equal((await s.call("PATCH", "/api/me", { token, body: { delta: true } })).status, 400, "différence vide");
    assert.equal((await s.call("PATCH", "/api/me", { token, raw: JSON.stringify({ looks: prof.looks, pad: "x".repeat(70 * 1024) }) })).status, 413, "au-delà de 64 Kio");
  } finally { await s.stop(); }
});

test("B6 / A2 / B13 : encodage invalide → 400 ; santé avec version, commit et protocole ; sessions révoquées signalées", async () => {
  const s = await start();
  try {
    assert.equal((await s.call("GET", "/api/users/%E0%A4%A")).status, 400);
    const h = await s.call("GET", "/api/health");
    assert.equal(h.status, 200);
    assert.equal(h.json.version, "4.0.0"); assert.equal(h.json.commit, "abc1234def"); assert.equal(h.json.proto, PROTOCOL_VERSION);
    const { json: { token, user } } = await s.call("POST", "/api/auth/register", { body: { pseudo: "Noether", password: "symetrie1" } });
    const ch = await s.call("POST", "/api/me/password", { token, body: { oldPassword: "symetrie1", newPassword: "symetrie2" } });
    assert.equal(ch.status, 200);
    assert.deepEqual(s.revoked, [user.id], "changement de mot de passe : connexions de jeu à fermer");
    assert.equal((await s.call("DELETE", "/api/me", { token: ch.json.token, body: { password: "symetrie2" } })).status, 200);
    assert.deepEqual(s.revoked, [user.id, user.id], "suppression du compte aussi");
  } finally { await s.stop(); }
});
