// W-064 — lobby (sans réseau) : room.list borné (B4), quotas et fermeture des salles abandonnées (B7), profil par
// différences appliqué sans perte et avant d'entrer dans une salle (B1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Lobby, LIST_INTERVAL_MS, PROFILE_INTERVAL_MS } from "../shared/lobby.js";
import { PLAYERS } from "../shared/data/content.js";
import { fullProfile } from "./platform-fixtures.js";

const client = (id, extra = {}) => { const msgs = []; return { id, pseudo: id, guestId: "g" + id.padEnd(8, "0"), send: m => msgs.push(m), msgs, ...extra }; };
const last = (c, t) => [...c.msgs].reverse().find(m => m.t === t);
const count = (c, t) => c.msgs.filter(m => m.t === t).length;
const sleep = ms => new Promise(r => setTimeout(r, ms));

test("B4 : room.list — une réponse toutes les 2 s par connexion, les demandes en rafale sont ignorées", () => {
  let now = 1_000_000;
  const lobby = new Lobby({ now: () => now });
  const a = client("a"); lobby.connect(a);
  for (let i = 0; i < 50; i++) lobby.handle("a", { t: "room.list" });
  assert.equal(count(a, "room.list"), 1);
  now += LIST_INTERVAL_MS - 1; lobby.handle("a", { t: "room.list" });
  assert.equal(count(a, "room.list"), 1);
  now += 1; lobby.handle("a", { t: "room.list" });
  assert.equal(count(a, "room.list"), 2);
  lobby.shutdown();
});

test("B7 : quota de salles vivantes par propriétaire (adresse IP), plafond global, l'identité sert hors serveur", () => {
  let now = 0;
  const lobby = new Lobby({ maxRoomsPerOwner: 2, maxRooms: 4, now: () => (now += 5000) });
  const mk = (id, ip) => { const c = client(id, ip ? { ip } : {}); lobby.connect(c); return c; };
  const [a, b, c] = [mk("a", "203.0.113.7"), mk("b", "203.0.113.7"), mk("c", "203.0.113.7")];
  lobby.handle("a", { t: "room.create", mode: "arena", opts: {} });
  lobby.handle("b", { t: "room.quick", mode: "manager", opts: {} });
  lobby.handle("c", { t: "room.create", mode: "arena", opts: {} });
  assert.equal(last(c, "error")?.code, "ROOM_QUOTA", "3e salle depuis la même adresse : refusée");
  assert.equal(lobby.rooms.size, 2);
  const d = mk("d", "198.51.100.1"); lobby.handle("d", { t: "room.create", mode: "arena", opts: {} });
  const e = mk("e"); lobby.handle("e", { t: "room.create", mode: "arena", opts: {} }); // sans IP (navigateur) : identité
  assert.equal(lobby.rooms.size, 4, "autre adresse, autre quota");
  const f = mk("f", "192.0.2.9"); lobby.handle("f", { t: "room.create", mode: "arena", opts: {} });
  assert.equal(last(f, "error")?.code, "SERVER_FULL", "plafond global");
  // rejoindre une salle existante n'est jamais limité par le quota
  lobby.handle("c", { t: "room.join", code: last(a, "room.joined").code });
  assert.equal(last(c, "room.joined")?.code, last(a, "room.joined").code);
  assert.ok(![...lobby.rooms.values()].some(r => JSON.stringify(r.info()).includes("203.0.113.7")), "l'adresse n'est jamais diffusée");
  lobby.shutdown();
});

test("B7 : salle vide jamais lancée fermée dès que son créateur la quitte (ou en crée une autre) ; une déconnexion garde le délai de grâce", async () => {
  let now = 0;
  const lobby = new Lobby({ closeDelayMs: 40, now: () => (now += 5000) });
  const a = client("a"); lobby.connect(a);
  for (let i = 0; i < 10; i++) lobby.handle("a", { t: "room.create", mode: "arena", opts: {} });
  assert.equal(lobby.rooms.size, 1, "enchaîner les créations ne garde plus chaque salle 30 s");
  lobby.handle("a", { t: "room.leave" });
  assert.equal(lobby.rooms.size, 0, "départ volontaire : fermée tout de suite");
  // déconnexion (réseau) : la salle attend le retour du joueur
  lobby.handle("a", { t: "room.create", mode: "arena", opts: {} });
  const code = last(a, "room.joined").code;
  lobby.disconnect("a");
  assert.equal(lobby.rooms.size, 1, "déconnexion : salle conservée");
  const a2 = client("a2", { guestId: a.guestId }); lobby.connect(a2);
  lobby.handle("a2", { t: "room.join", code });
  assert.equal(last(a2, "room.joined")?.code, code, "le même invité retrouve sa salle");
  lobby.disconnect("a2");
  await sleep(80);
  assert.equal(lobby.rooms.size, 0, "personne n'est revenu : fermée après le délai");
  // une salle lancée ou avec d'autres membres n'est jamais fermée par un départ
  const b = client("b"), c = client("c"); lobby.connect(b); lobby.connect(c);
  lobby.handle("b", { t: "room.create", mode: "arena", opts: {} });
  lobby.handle("c", { t: "room.join", code: last(b, "room.joined").code });
  lobby.handle("b", { t: "room.leave" });
  assert.equal(lobby.rooms.size, 1, "il reste un membre");
  lobby.shutdown();
});

test("B7 : la revanche respecte le plafond global (refus SERVER_FULL envoyé aux votants)", () => {
  const lobby = new Lobby({ maxRooms: 1 });
  const a = client("a"), b = client("b"); lobby.connect(a); lobby.connect(b);
  const room = lobby.createRoom("arena", {});
  lobby.enter(lobby.clients.get("a"), room); lobby.enter(lobby.clients.get("b"), room);
  assert.equal(lobby.createRoom("arena", {}), null, "plafond atteint");
  room.phase = "ended";
  room.handle("a", { t: "a.rematch" }); room.handle("b", { t: "a.rematch" });
  assert.equal(lobby.rooms.size, 1, "aucune salle au-delà du plafond");
  assert.equal(last(a, "error")?.code, "SERVER_FULL");
  assert.equal(lobby.clients.get("a").room, room);
  lobby.shutdown();
});

test("B1 : profil par différences dans le lobby — deux différences rapprochées appliquées toutes les deux ; profil appliqué avant d'entrer", async () => {
  const lobby = new Lobby();
  const a = client("a"); lobby.connect(a);
  const prof = fullProfile();
  lobby.handle("a", { t: "profile", ...prof });
  assert.equal(Object.keys(a.looks).length, PLAYERS.length, "profil complet (9 Ko) appliqué");
  const [p1, p2, p3] = PLAYERS.map(p => p.id);
  lobby.handle("a", { t: "profile", delta: true, looks: { [p1]: { ...prof.looks[p1], glasses: "none" } } });
  lobby.handle("a", { t: "profile", delta: true, looks: { [p2]: null }, loadouts: { [p3]: prof.loadouts[p3] } });
  assert.equal(a.looks[p1].glasses, "round", "limite de 2/s : en attente");
  await sleep(PROFILE_INTERVAL_MS + 60);
  assert.equal(a.looks[p1].glasses, "none", "première différence appliquée");
  assert.equal(a.looks[p2], undefined, "seconde différence appliquée aussi (retrait)");
  assert.equal(Object.keys(a.looks).length, PLAYERS.length - 1);
  // différence suivie immédiatement d'une création : appliquée avant l'entrée dans la salle
  lobby.handle("a", { t: "profile", delta: true, looks: { [p3]: { ...prof.looks[p3], glasses: "none" } } });
  lobby.handle("a", { t: "room.create", mode: "manager", opts: {} });
  assert.equal(a.looks[p3].glasses, "none");
  lobby.shutdown();
});
