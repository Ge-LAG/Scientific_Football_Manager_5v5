// Boucle de la salle Manager (W-055 A2/A7, B13) avec une horloge injectée et des intervalles déclenchés à la
// main : ×1/×2/×4 = 1/2/4 pas de simulation par intervalle de 33 ms, ≤ 20 instantanés par seconde quelle que
// soit la vitesse, rattrapage borné, phase de but rejouée à ×1 pour un spectateur 3D, pause, club adverse
// nettoyé et absent des options publiques, coût d'un match regardé à ×4.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ManagerRoom, STEP_MS, MAX_CATCHUP } from "../shared/rooms/managerRoom.js";
import { ManagerEngine, ROOM } from "../shared/manager/engine.js";
import { TEAM_TALKS } from "../shared/data/content.js";

const A = { lineup: ["djilani", "lucien", "thibault", "joffrey", "loic"], bench: ["mederic", "guillaume", "henry"] };
const B = { lineup: ["patrice", "roland", "theo", "aurelien", "yacine"], bench: ["romain", "franck", "david"] };
const client = id => { const msgs = []; return { id, pseudo: id, guestId: "g" + id.padEnd(8, "0"), send: m => msgs.push(m), msgs }; };

// salle en match contre un manager virtuel, boucle arrêtée : chaque pump() = un intervalle de 33 ms
function prep({ speed = 4, view = false, halfTicks = 300 } = {}) {
  const clk = { now: 1000 };
  const room = new ManagerRoom({ code: "MR", opts: { bot: "chercheur", speed, halfTicks }, clock: () => clk.now });
  const c = client("solo"); room.join(c);
  room.seats.away.bot = "chercheur";
  for (const [side, T] of [["home", A], ["away", B]]) Object.assign(room.seats[side], { lineup: [...T.lineup], bench: [...T.bench], picks: [...T.lineup, ...T.bench], formation: "2-2", strategy: "equilibre", ready: true, loadouts: {} });
  room.phase = "setup"; room.startMatch(); clearInterval(room.loop);
  if (view) room.handle("solo", { t: "m.view", d3: true });
  const pump = (ms = STEP_MS) => { clk.now += ms; room.pump(); };
  const snaps = () => c.msgs.filter(m => m.t === "m.snap");
  return { room, c, clk, pump, snaps, e: room.engine };
}

test("vitesse de lecture : ×1, ×2, ×4 = 1, 2, 4 pas de simulation par intervalle", () => {
  for (const speed of [1, 2, 4]) {
    const { room, pump, e } = prep({ speed });
    pump(); // premier intervalle : horloge de référence
    const s0 = e.steps; for (let i = 0; i < 30; i++) pump();
    assert.equal(e.steps - s0, 30 * speed, "×" + speed);
    room.close();
  }
});

test("diffusion : au plus 20 instantanés par seconde, avec l'instantané brut de l'Arène et ses événements pour la vue 3D", () => {
  const { room, pump, snaps } = prep({ speed: 4, view: true });
  const n0 = snaps().length;
  for (let i = 0; i < 30; i++) pump(); // 1 s
  const got = snaps().slice(n0);
  assert.ok(got.length <= 20 && got.length >= 18, "instantanés : " + got.length);
  const m = got.at(-1);
  assert.ok(m.s.arena && Array.isArray(m.s.arena.p) && m.s.arena.p.length === 10, "instantané Arène (vue 3D)");
  assert.equal(m.s.ts, 4); assert.ok(Array.isArray(m.aev) && Array.isArray(m.ev));
  assert.ok(got.flatMap(x => x.aev).some(ev => ev.type === "KICKOFF") || room.engine.sim.events.length > 0);
  assert.equal(Object.keys(m.s.p).length, 10);
  assert.ok(JSON.stringify(m.s).length < 2600, "taille de l'instantané : " + JSON.stringify(m.s).length);
  // personne ne regarde la vue 3D : pas d'instantané brut de l'Arène (bande passante) ; ses événements bruts restent
  // envoyés, chacun une fois et dans l'ordre (son du match et commentaire en direct de la vue 2D, intégration W-058/W-041)
  room.handle("solo", { t: "m.view", d3: false });
  const n1 = snaps().length, a0 = room.aevSent;
  for (let i = 0; i < 90; i++) pump();
  const got2 = snaps().slice(n1);
  assert.ok(got2.length >= 54 && got2.every(x => !x.s.arena && Array.isArray(x.aev)), "vue 2D seule : sans instantané brut");
  const ids = got2.flatMap(x => x.aev.map(e => e.id));
  assert.ok(ids.length > 0, "événements bruts en vue 2D");
  assert.deepEqual(ids, Array.from({ length: room.aevSent - a0 }, (_, i) => a0 + i), "chaque événement une fois, dans l'ordre");
  assert.ok(got2.flatMap(x => x.aev).every(e => Number.isFinite(e.pt) && e.ts > 0), "horloge de présentation jointe");
  // même instantané avec / sans l'instantané brut (le contenu grossit au fil du match : power-ups, recharges)
  const s2 = got2.at(-1).s, with3d = JSON.stringify({ ...s2, arena: room.engine.sim.snapshot() }).length;
  assert.ok(JSON.stringify(s2).length < with3d - 400, `instantané 2D plus léger : ${JSON.stringify(s2).length} / ${with3d}`);
  room.close();
});

test("bande passante sur un match complet (messages réels, événements bruts compris) : la vue 2D reste nettement plus légère que la vue 3D ; les événements bruts envoyés en 2D pèsent peu", () => {
  const traffic = view => {
    const { room, pump, snaps } = prep({ speed: 4, view });
    let guard = 0; while (room.phase !== "ended" && guard++ < 40000) pump();
    const msgs = snaps(); room.close();
    const bytes = msgs.reduce((s, m) => s + JSON.stringify(m).length, 0), aev = msgs.reduce((s, m) => s + JSON.stringify(m.aev).length, 0);
    return { n: msgs.length, avg: bytes / msgs.length, aevShare: aev / bytes, events: msgs.reduce((s, m) => s + m.aev.length, 0), arena: msgs.every(m => !!m.s.arena) };
  };
  const d2 = traffic(false), d3 = traffic(true);
  assert.equal(d3.arena, true); assert.ok(d2.n > 300 && d3.n > 300);
  assert.ok(d2.events > 20, "événements bruts envoyés en 2D : " + d2.events);
  assert.ok(d2.avg < 0.8 * d3.avg, `message moyen 2D ${Math.round(d2.avg)} o / 3D ${Math.round(d3.avg)} o`);
  assert.ok(d2.aevShare < 0.03, `événements bruts : ${(100 * d2.aevShare).toFixed(2)} % du trafic 2D`);
});

test("vue 3D retenue par identité : après une reconnexion (nouveau client, même invité), le but reste joué à ×1", () => {
  const { room, pump, e } = prep({ speed: 4, view: true });
  pump();
  room.leave("solo");
  const back = client("solo"); back.id = "solo-bis"; room.join(back); // même identité d'invité, nouvel identifiant de connexion
  assert.ok(room.any3d(), "spectateur 3D reconnu après reconnexion");
  while (e.phase !== "play") pump();
  e.sim.goal(0);
  const s0 = e.steps; pump();
  assert.equal(e.steps - s0, 1, "phase de but à ×1 après reconnexion");
  room.handle("solo-bis", { t: "m.view", d3: false });
  assert.equal(room.any3d(), false);
  room.close();
});

test("rattrapage borné : un retard d'une seconde ne rejoue que " + MAX_CATCHUP + " intervalles", () => {
  const { room, pump, e } = prep({ speed: 2 });
  pump();
  const s0 = e.steps; pump(1000);
  assert.equal(e.steps - s0, MAX_CATCHUP * 2, "rattrapage plafonné");
  const s1 = e.steps; pump();
  assert.ok(e.steps - s1 <= 3 * 2, "dette résiduelle bornée");
  room.close();
});

test("phase de but : lecture à ×1 seulement si quelqu'un regarde la vue 3D (ralenti visible)", () => {
  for (const view of [false, true]) {
    const { room, pump, e } = prep({ speed: 4, view });
    pump();
    while (e.phase !== "play") pump();
    e.sim.goal(0); // but de l'équipe à domicile
    assert.equal(e.phase, "goal");
    const s0 = e.steps; pump();
    assert.equal(e.steps - s0, view ? 1 : 4, view ? "spectateur 3D : ×1" : "vue 2D : ×4");
    assert.equal(room.ts, view ? 1 : 4);
    room.handle("solo", { t: "m.view", d3: false });
    const s1 = e.steps; pump();
    assert.equal(e.steps - s1, 4, "plus de spectateur 3D : vitesse choisie");
    room.close();
  }
});

test("pause : plus aucun pas de simulation ; reprise sans rattrapage", () => {
  const { room, pump, e } = prep({ speed: 4 });
  pump(); pump();
  room.handle("solo", { t: "m.pause", paused: true });
  const s0 = e.steps; for (let i = 0; i < 10; i++) pump();
  assert.equal(e.steps, s0);
  room.handle("solo", { t: "m.pause", paused: false });
  pump(5000);
  assert.equal(e.steps - s0, 4, "reprise : un intervalle, pas de rattrapage de la pause");
  room.close();
});

test("club adverse du championnat : nettoyé à la création, jamais dans les options publiques (B13)", () => {
  const room = new ManagerRoom({ code: "BC", opts: { bot: "nobel", season: { id: 3, day: 1 }, botClub: { name: "<b>Évil</b>" + "x".repeat(60), colors: ["red", "#00FF00"], crest: "🏆🏆🏆", extra: "y".repeat(5000) } } });
  assert.equal(room.botClub.name.includes("<"), false); assert.ok(room.botClub.name.length <= 24);
  assert.match(room.botClub.colors[0], /^#[0-9a-fA-F]{6}$/); assert.equal(room.botClub.colors[1], "#00FF00");
  assert.equal(room.botClub.extra, undefined);
  const c = client("solo"); room.join(c);
  const st = c.msgs.filter(m => m.t === "room.state").at(-1);
  assert.equal(st.opts.botClub, undefined, "absent de room.state");
  assert.equal(room.info().opts.botClub, undefined, "absent de /api/rooms");
  assert.deepEqual(st.opts.season, { id: 3, day: 1 });
  room.close();
});

test("coût : match regardé à ×4 ≤ 2 ms de calcul par tick de jeu (0,1 s), instantanés compris", () => {
  const { room, pump, e } = prep({ speed: 4, view: true, halfTicks: 300 });
  pump();
  const c0 = process.cpuUsage(); const t0 = performance.now(); let guard = 0;
  while (room.phase === "playing" && guard++ < 20000) pump();
  const cu = process.cpuUsage(c0); const wall = performance.now() - t0;
  const ticks = e.steps / 3;
  const msPerTick = Math.min(wall, cu.user / 1000) / ticks; // temps CPU (robuste à une machine chargée)
  assert.equal(room.phase, "ended");
  assert.ok(room.report && room.report.teams.home.stats, "rapport diffusé");
  assert.ok(msPerTick <= 2, `${msPerTick.toFixed(3)} ms par tick`);
  room.close();
});

// W-055 A1 : un match réellement joué en salle (manager virtuel, causerie qui écourte la mi-temps, vitesse changée
// en cours de match) se rejoue à l'identique depuis sa graine et son journal : les réglages de la salle qui changent
// le déroulé (durée de la mi-temps) passent par le moteur et sont journalisés.
test("rejeu d'un match de salle : graine + journal (commandes et réglages de la salle) ⇒ mêmes événements", () => {
  const { room, pump, e } = prep({ speed: 4, halfTicks: 300 });
  const setup = { ...room.matchSetup(), seed: e.seed, halfTicks: 300, halftimeTicks: 400 };
  let changed = false, talked = false, guard = 0;
  while (room.phase === "playing" && guard++ < 20000) {
    pump();
    if (!changed && e.time > 150) { room.handle("solo", { t: "m.speed", speed: 2 }); changed = true; }
    if (!talked && e.phase === "halftime") { room.handle("solo", { t: "m.cmd", cmd: { type: "talk", id: TEAM_TALKS[0].id } }); talked = true; }
  }
  assert.equal(room.phase, "ended");
  const ctl = e.cmdLog.filter(c => c[1] === ROOM).map(c => c[2].type);
  assert.ok(ctl.includes("halftimeTicks") && ctl.includes("halftimeLeft"), "réglages de la salle journalisés : " + ctl);
  assert.ok(e.cmdLog.some(c => c[2].type === "talk" && c[3]), "causerie appliquée");
  const r = ManagerEngine.replay(setup, e.cmdLog);
  assert.deepEqual(r.score, e.score);
  assert.deepEqual(r.events, e.events, "rejeu identique");
  // un client ne peut pas se servir d'une commande pour régler la mi-temps
  assert.equal(r.applyCommand({ side: "home", type: "halftimeLeft", ticks: 0 }), false);
  room.close();
});
