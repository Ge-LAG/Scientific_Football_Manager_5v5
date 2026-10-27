// W-062 A6 : « Match instantané » du Labo Tactique (test de salle). Une salle privée créée avec l'option `instant`
// passe seule du lobby au coup d'envoi : draft automatique des deux camps (même choix que la draft automatique),
// composition automatique (autoLineup selon les répartitions du manager), formation et stratégie préférées du club
// validées, manager humain prêt. Sans l'option, la draft complète attend toujours le joueur. Horloge simulée.
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { ManagerRoom } from "../shared/rooms/managerRoom.js";
import { autoLineup } from "../shared/manager/ai.js";
import { FORMATIONS, getPlayer, withStats, PLAYERS } from "../shared/data/content.js";

beforeEach(() => mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1_000_000 }));
afterEach(() => mock.timers.reset());
const client = (id, extra = {}) => { const msgs = []; return { id, pseudo: id, guestId: "g" + id.padEnd(8, "0"), send: m => msgs.push(m), msgs, ...extra }; };
const states = c => c.msgs.filter(m => m.t === "room.state");

test("match instantané : du lobby au coup d'envoi sans autre message que l'arrivée du joueur (< 1 s)", () => {
  const room = new ManagerRoom({ code: "INST", opts: { bot: "chercheur", instant: true, formation: "1-2-1", strategy: "pressing" } });
  const c = client("solo");
  room.join(c);
  assert.equal(room.phase, "lobby");
  mock.timers.tick(250); // départ automatique de la salle (autostart)
  assert.equal(room.phase, "setup", "draft faite d'un coup");
  const H = room.seats.home, A = room.seats.away;
  assert.equal(H.picks.length, 8); assert.equal(A.picks.length, 8);
  assert.equal(new Set([...H.picks, ...A.picks]).size, 16, "16 scientifiques distincts");
  assert.equal(room.draft.turn, 16); assert.equal(room.draft.available.length, 0);
  assert.equal(H.formation, "1-2-1"); assert.equal(H.strategy, "pressing");
  assert.deepEqual(H.lineup, autoLineup(H.picks, "1-2-1", id => withStats(getPlayer(id), undefined)).lineup, "composition automatique");
  assert.equal(H.lineup.length, 5); assert.equal(H.bench.length, 3);
  assert.ok(H.ready && A.ready, "les deux camps prêts");
  assert.ok(A.bot, "adversaire : manager virtuel");
  mock.timers.tick(600);
  assert.equal(room.phase, "playing", "coup d'envoi");
  assert.ok(room.engine, "moteur lancé");
  assert.ok(c.msgs.some(m => m.t === "m.init"), "m.init envoyé");
  // l'état diffusé dit que c'est un match instantané, sans exposer les préférences
  const st = states(c).at(-1);
  assert.equal(st.opts.instant, true); assert.equal(st.opts.formation, undefined); assert.equal(st.opts.strategy, undefined);
  room.close();
});

test("match instantané : préférences invalides ou hostiles ignorées (meilleure formation, stratégie équilibrée)", () => {
  for (const [formation, strategy] of [["__proto__", "constructor"], ["9-9", "toString"], [{}, []], [undefined, undefined]]) {
    const room = new ManagerRoom({ code: "INST2", opts: { instant: true, formation, strategy } });
    room.join(client("p"));
    assert.deepEqual(room.prefs, { formation: null, strategy: null });
    mock.timers.tick(250);
    const H = room.seats.home;
    assert.ok(Object.hasOwn(FORMATIONS, H.formation), String(formation));
    assert.equal(H.strategy, "equilibre");
    mock.timers.tick(600); assert.equal(room.phase, "playing");
    room.close();
  }
});

test("sans « instant » (draft complète) : la draft attend le joueur ; salles publiques ou rapides : option refusée", () => {
  const room = new ManagerRoom({ code: "FULL", opts: { bot: "chercheur", autostart: true } });
  room.join(client("solo"));
  mock.timers.tick(250);
  assert.equal(room.phase, "draft");
  mock.timers.tick(5000);
  assert.equal(room.phase, "draft", "toujours en draft après 5 s");
  assert.ok(room.seats.home.picks.length <= 1, "le joueur choisit lui-même");
  room.close();
  for (const extra of [{ public: true }, { quick: true }]) {
    const r = new ManagerRoom({ code: "PUB", opts: { instant: true, ...extra } });
    assert.equal(r.opts.instant, false, JSON.stringify(extra)); assert.equal(r.prefs, null);
    r.close();
  }
  assert.ok(PLAYERS.length >= 16);
});
