// W-064 — connexion en ligne du client (src/net/connection.js) avec une fausse WebSocket : welcome réinitialisé à la
// fermeture et file hors ligne (B8), profil découpé à chaque welcome (B1), version du protocole (A2), sessions
// révoquées (B13), pseudos traduits à la réception (B9). Délais de reconnexion injectés (quelques ms).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createWsConnection } from "../src/net/connection.js";
import { PROTOCOL_VERSION } from "../shared/protocol.js";
import { getVersionState, resetVersionState } from "../src/net/version.js";
import { fullProfile } from "./platform-fixtures.js";

class FakeWS {
  static all = [];
  constructor(url) { this.url = url; this.readyState = 0; this.sent = []; FakeWS.all.push(this); }
  send(s) { if (this.readyState !== 1) throw new Error("socket fermée"); this.sent.push(JSON.parse(s)); }
  close(code = 1000) { if (this.readyState === 3) return; this.readyState = 3; this.onclose?.({ code }); }
  // côté « serveur » du test
  open() { this.readyState = 1; this.onopen?.(); }
  push(m) { this.onmessage?.({ data: JSON.stringify(m) }); }
  drop(code = 1006) { this.readyState = 3; this.onclose?.({ code }); }
}
const tick = (ms = 15) => new Promise(r => setTimeout(r, ms));
const until = async (pred, ms = 2000) => { const t0 = Date.now(); while (!pred()) { if (Date.now() - t0 > ms) throw new Error("délai"); await tick(5); } };
const storage = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), m }; };
const make = (o = {}) => {
  FakeWS.all = [];
  const got = [];
  const conn = createWsConnection({ WebSocketImpl: FakeWS, location: { protocol: "https:", host: "jeu.example.fr" }, storage: storage(), backoff: () => 5, ...o });
  conn.subscribe(m => got.push(m));
  return { conn, got, ws: () => FakeWS.all.at(-1) };
};
const welcome = (extra = {}) => ({ t: "welcome", id: "c1", pseudo: "~Zoé", guest: true, guestId: "abcd1234abcd", proto: PROTOCOL_VERSION, version: "4.0.0", commit: "unknown", ...extra });

test("hello annonce le protocole et la version ; wss sur une page https", async () => {
  const { conn, ws } = make({ token: "tok", name: "Zoé" });
  assert.equal(ws().url, "wss://jeu.example.fr/ws");
  ws().open();
  assert.deepEqual(ws().sent[0], { t: "hello", token: "tok", guestId: null, name: "Zoé", proto: PROTOCOL_VERSION, app: "dev" });
  conn.close();
});

test("B8 : après une coupure, rien n'est écrit avant le nouveau welcome ; file sans entrées transitoires, rejouée dans l'ordre après profil et salle", async () => {
  const prof = fullProfile();
  const { conn, ws } = make({ getProfile: () => prof });
  const s1 = ws(); s1.open(); s1.push(welcome());
  assert.equal(conn.status, "open");
  s1.push({ t: "room.joined", code: "ROOM42", mode: "arena", seat: 0 });
  s1.drop();
  assert.equal(conn.welcome, null, "welcome réinitialisé à la fermeture");
  conn.send({ t: "a.in", mx: 1 }); conn.send({ t: "m.cmd", n: 1 }); conn.send({ t: "ping", c: 1 }); conn.send({ t: "m.cmd", n: 2 });
  assert.equal(conn.queued, 2, "seules les vraies commandes attendent");
  await until(() => FakeWS.all.length === 2);
  const s2 = ws(); s2.open();
  conn.send({ t: "m.cmd", n: 3 }); // socket ouverte mais hello pas encore traité : file
  assert.deepEqual(s2.sent.map(m => m.t), ["hello"], "rien d'autre avant welcome (l'ancienne version écrivait directement)");
  s2.push(welcome());
  assert.deepEqual(s2.sent.map(m => m.t), ["hello", "profile", "room.join", "m.cmd", "m.cmd", "m.cmd"]);
  assert.equal(s2.sent[1].delta, undefined, "profil complet en premier (remplace celui du serveur)");
  assert.equal(Object.keys(s2.sent[1].looks).length, 16, "les 16 apparences, en une trame de moins de 48 Kio");
  assert.equal(s2.sent[2].code, "ROOM42", "reprise de la salle");
  assert.deepEqual(s2.sent.slice(3).map(m => m.n), [1, 2, 3]);
  assert.equal(conn.queued, 0);
  conn.close();
});

test("A2 : protocole différent → état « outdated », bandeau signalé, aucune reconnexion, plus rien en file", async () => {
  resetVersionState();
  const { conn, got, ws } = make();
  const s1 = ws(); s1.open(); s1.push(welcome({ proto: PROTOCOL_VERSION + 1 }));
  assert.equal(conn.status, "outdated");
  assert.equal(conn.outdated, true);
  assert.equal(getVersionState().outdated, true, "bandeau « Nouvelle version — recharger »");
  assert.ok(got.some(m => m.t === "conn.status" && m.status === "outdated"));
  assert.equal(s1.readyState, 3, "socket fermée par le client");
  conn.send({ t: "m.cmd" });
  assert.equal(conn.queued, 0);
  await tick(40);
  assert.equal(FakeWS.all.length, 1, "pas de boucle de reconnexion");
  conn.close();
  assert.equal(conn.status, "outdated", "close() garde l'état");
  resetVersionState();

  const b = make(); const sb = b.ws(); sb.open(); sb.push({ t: "welcome", id: "c2", outdated: true, proto: PROTOCOL_VERSION });
  assert.equal(b.conn.status, "outdated", "refus explicite du serveur (welcome.outdated)");
  b.conn.close(); resetVersionState();
});

test("B13 : fermeture 4001 (sessions révoquées) → onRevoked, reconnexion avec le nouveau jeton", async () => {
  let revoked = 0;
  const { conn, ws } = make({ token: "ancien", onRevoked: () => { revoked++; } });
  const s1 = ws(); s1.open(); s1.push(welcome({ guest: false }));
  conn.setToken("nouveau");
  s1.drop(4001);
  assert.equal(revoked, 1);
  await until(() => FakeWS.all.length === 2, 3000);
  const s2 = ws(); s2.open();
  assert.equal(s2.sent[0].token, "nouveau");
  s2.drop(1006);
  assert.equal(revoked, 1, "une coupure ordinaire n'est pas une révocation");
  conn.close();
});

test("B9 : messages traduits à la réception (fonction localize), pong et statut jamais transformés", () => {
  const seen = [];
  const { conn, got, ws } = make({ localize: m => { seen.push(m.t); return m.t === "room.state" ? { ...m, seats: { home: { pseudo: "Zoé (invité)" } } } : m; } });
  const s = ws(); s.open(); s.push(welcome());
  s.push({ t: "room.state", seats: { home: { pseudo: "~Zoé" } } });
  s.push({ t: "pong", c: 0 });
  assert.equal(got.find(m => m.t === "room.state").seats.home.pseudo, "Zoé (invité)");
  assert.ok(!seen.includes("pong") && !seen.includes("conn.status"));
  conn.close();
});
