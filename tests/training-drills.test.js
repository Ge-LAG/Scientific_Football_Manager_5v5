// Entraînement guidé : mises en situation à la demande (W-050) — gestes face à un défenseur ou le long d'une paroi,
// défense face à un porteur adverse ; refusées hors salle d'entraînement et hors des phases de jeu (B4).
// Salle réelle (ArenaRoom + ArenaSim + cerveau des bots), entrées envoyées comme par le client (« a.in »).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { ArenaRoom, BTN } from "../shared/rooms/arenaRoom.js";
import { ArenaSim, classifyGesture, FIELD } from "../shared/action/sim.js";
import { ArenaBrain } from "../shared/action/bot.js";
import { DRILL, DRILL_KINDS, drillAllowed, drillKind, setupSituation, drillInputs } from "../shared/action/drills.js";
import { MODULES, newCtx, track, drillFor, drillMenu } from "../src/pages/arena/training.js";
import { PLAYERS } from "../shared/data/content.js";

// toutes les salles sont fermées en fin de fichier, même après un échec (leur minuterie garderait le processus en vie)
const rooms = []; after(() => { for (const r of rooms) r.close(); });
const client = id => { const msgs = []; return { id, pseudo: id, guestId: "g" + id.padEnd(8, "0"), send: m => msgs.push(m), msgs }; };
const hyp = Math.hypot;
function trainingRoom(module = "skills", extra = {}) {
  const room = new ArenaRoom({ code: "TR" + module, opts: { training: true, module, ...extra } }); rooms.push(room);
  room.join(client("p1")); room.handle("p1", { t: "a.start" });
  assert.equal(room.phase, "playing");
  return room;
}
const seat = room => room.members.get("p1").seat;
const me = room => room.sim.players[seat(room)];
const evsOf = (room, type, from = 0) => room.sim.events.slice(from).filter(e => e.type === type);
// une entrée client (comme inputLink) puis un pas de la salle
const send = (room, { mx = 0, mz = 0, aim = 0, b = 0 } = {}) => room.handle("p1", { t: "a.in", mx, mz, aim, b });
function steps(room, n, input = null) { for (let i = 0; i < n && room.phase === "playing"; i++) { if (input) send(room, typeof input === "function" ? input(i) : input); room.step(); } }
const wallInfo = (sim, p) => { const w = sim.nearWall(p); return { d: w.d, nx: w.nx, nz: w.nz }; };

test("situations : liste fermée, garde de phase (jeu, coup d'envoi, coup de pied arrêté), proposées par objectif", () => {
  assert.deepEqual(DRILL_KINDS, ["freekick", "penalty", "dribble", "wall", "defend"]);
  for (const k of ["__proto__", "constructor", "corner", "", null, 3, { kind: "wall" }]) assert.equal(drillKind(k), null, String(k));
  const sim = new ArenaSim({ seed: 3, slots: PLAYERS.slice(0, 10).map(p => ({ charId: p.id })) });
  assert.equal(sim.phase, "kickoff"); assert.equal(drillAllowed(sim), true);
  for (const ph of ["play", "setpiece"]) { sim.phase = ph; assert.equal(drillAllowed(sim), true, ph); }
  for (const ph of ["goal", "halftime", "ended"]) { sim.phase = ph; assert.equal(drillAllowed(sim), false, ph); }
  assert.equal(drillAllowed(null), false);
  // chaque objectif des modules Gestes et Défense propose sa mise en situation ; « bases » aucune
  for (const g of MODULES.skills) assert.equal(drillFor("skills", g).kind, g === "wallpass" || g === "wallkick" ? "wall" : "dribble", g);
  assert.equal(drillFor("skills", "stepover").far, true, "passement de jambes : champ libre devant soi");
  for (const g of MODULES.defense) assert.deepEqual(drillFor("defense", g), { kind: "defend" });
  assert.deepEqual(drillFor("setpieces", "pen_save"), { kind: "penalty", for: "against" });
  for (const g of MODULES.bases) assert.equal(drillFor("bases", g), null);
  assert.equal(drillFor("skills", "__proto__"), null); assert.equal(drillFor("__proto__", "cut"), null);
});

test("mises en situation refusées hors salle d'entraînement (salle normale, salle publique)", () => {
  for (const opts of [{}, { training: true, public: true }]) {
    const room = new ArenaRoom({ code: "NT", opts }); rooms.push(room);
    room.join(client("p1")); room.handle("p1", { t: "a.start" });
    assert.equal(room.opts.training, false, "une salle publique n'est jamais une salle d'entraînement");
    const before = room.sim.players.map(p => [p.x, p.z]), owner = room.sim.ball.owner, n = room.sim.events.length;
    for (const kind of ["dribble", "wall", "defend", "freekick", "penalty"]) room.handle("p1", { t: "a.drill", kind });
    assert.deepEqual(room.sim.players.map(p => [p.x, p.z]), before, "personne n'est déplacé");
    assert.equal(room.sim.ball.owner, owner); assert.equal(room.drillState, null);
    assert.deepEqual(room.sim.events.slice(n).filter(e => ["DRILL", "FREEKICK", "PENALTY"].includes(e.type)), []);
    room.close();
  }
});

test("garde de phase (B4) : rien pendant un but ni à la mi-temps ; le coup d'envoi suit le but, HALFTIME une seule fois", () => {
  const room = trainingRoom("setpieces");
  const sim = room.sim;
  steps(room, 3);
  // but : la situation (y compris coup franc / penalty) est refusée et le coup d'envoi a bien lieu ensuite
  sim.phase = "play"; sim.goal(0); assert.equal(sim.phase, "goal");
  const n0 = sim.events.length;
  for (const kind of DRILL_KINDS) room.handle("p1", { t: "a.drill", kind });
  assert.equal(sim.phase, "goal"); assert.equal(sim.setPiece, null); assert.equal(room.drillState, null);
  steps(room, Math.ceil(6.4 * 30));
  assert.equal(evsOf(room, "KICKOFF", n0).length, 1, "le coup d'envoi après le but a lieu");
  assert.deepEqual(evsOf(room, "DRILL", n0).concat(evsOf(room, "FREEKICK", n0), evsOf(room, "PENALTY", n0)), []);
  // mi-temps : refusée, HALFTIME n'est pas émis une seconde fois, la 2e période démarre
  sim.startHalftime(); const n1 = sim.events.length;
  for (const kind of DRILL_KINDS) room.handle("p1", { t: "a.drill", kind });
  assert.equal(sim.phase, "halftime");
  steps(room, Math.ceil((sim.halftimeSeconds + 0.5) * 30));
  assert.equal(evsOf(room, "HALFTIME", n1 - 1).length, 1, "HALFTIME une seule fois");
  assert.equal(evsOf(room, "SECOND_HALF", n1).length, 1);
  // coup d'envoi : acceptée, le jeu démarre aussitôt sur la situation
  assert.equal(sim.phase, "kickoff");
  room.handle("p1", { t: "a.drill", kind: "wall" });
  assert.equal(sim.phase, "play"); assert.equal(sim.ball.owner, seat(room));
  // coup de pied arrêté en cours : remplacé par la situation
  room.handle("p1", { t: "a.drill", kind: "freekick" }); assert.equal(sim.phase, "setpiece");
  room.handle("p1", { t: "a.drill", kind: "dribble" });
  assert.equal(sim.phase, "play"); assert.equal(sim.setPiece, null); assert.equal(sim.ball.owner, seat(room));
  room.close();
});

test("Gestes : ballon au pied face à un défenseur à l'arrêt, dans l'axe, champ dégagé autour", () => {
  const room = trainingRoom("skills");
  const sim = room.sim, n0 = sim.events.length;
  room.handle("p1", { t: "a.drill", kind: "dribble" });
  const p = me(room), d = room.drillState;
  assert.equal(sim.phase, "play"); assert.equal(sim.ball.owner, p.slot); assert.equal(sim.pendingPass, null); assert.equal(sim.pendingShot, null);
  assert.equal(Math.abs(sim.goalX(p.team) - p.x), DRILL.dribbleFromGoal, "dans le camp adverse, à 15 m du but");
  const fresh = new ArenaSim({ seed: 1, slots: PLAYERS.slice(0, 10).map(q => ({ charId: q.id })) });
  assert.equal(sim.ball.y, fresh.ball.y, "ballon posé au sol (rayon du ballon de la simulation)");
  assert.ok(hyp(sim.ball.x - p.x, sim.ball.z - p.z) < 0.6 && Math.abs(sim.ball.vx) + Math.abs(sim.ball.vz) === 0, "au pied, immobile");
  const def = sim.players[d.opp];
  assert.notEqual(def.team, p.team); assert.equal(sim.isKeeper(def), false); assert.equal(def.human, false);
  assert.equal(sim.defenderAhead(p), def, "défenseur devant soi (petit pont possible)");
  assert.ok(Math.abs(hyp(def.x - p.x, def.z - p.z) - DRILL.gap) < 1e-9);
  assert.ok(Math.abs(Math.cos(def.facing - Math.atan2(p.z - def.z, p.x - def.x)) - 1) < 1e-9, "il fait face au porteur");
  for (const q of sim.players) if (q !== p && q !== def && !sim.isKeeper(q)) assert.ok(hyp(q.x - p.x, q.z - p.z) > 4.5 && hyp(q.x - def.x, q.z - def.z) > 4.5, "champ dégagé");
  assert.deepEqual(evsOf(room, "DRILL", n0).map(e => [e.slot, e.kind, e.opp]), [[p.slot, "dribble", def.slot]]);
  // les gestes du module sont accessibles d'emblée (cap de référence = regard vers le but)
  const g = (x, z, sprint = false) => classifyGesture({ own: true, stick: { x, z }, heading: p.facing, wall: sim.nearWall(p), ahead: { speed: hyp(def.vx, def.vz) }, sprint });
  const fwd = Math.cos(p.facing);
  assert.equal(g(fwd, 0), "nutmeg", "défenseur à l'arrêt devant : petit pont sans sprint");
  assert.equal(g(0, 0), "feint"); assert.equal(g(0, 1), "cut"); assert.equal(g(-fwd, 0), "roulette");
  // fenêtre : le défenseur reste planté (pas de tacle, pas de pressing) jusqu'au geste du joueur (temps de passer au clavier)
  steps(room, Math.round(DRILL.hold * 30) - 3);
  assert.equal(room.drillState?.kind, "dribble", "toujours en place");
  for (const q of sim.players) if (q !== p && q !== def && !sim.isKeeper(q)) assert.ok(hyp(q.x - p.x, q.z - p.z) > 4.5, "personne ne vient presser le porteur pendant la fenêtre");
  assert.equal(sim.ball.owner, p.slot, "le joueur a toujours le ballon");
  assert.ok(hyp(def.vx, def.vz) < 0.2 && sim.defenderAhead(p) === def, "défenseur toujours à l'arrêt devant");
  assert.equal(evsOf(room, "TACKLE", n0).length, 0);
  // geste joué comme par le client : stick vers l'avant + bouton de geste → petit pont du joueur
  const ns = sim.events.length;
  steps(room, 1, { mx: fwd, mz: 0, aim: p.facing, b: BTN.skill });
  const sk = evsOf(room, "SKILL", ns).filter(e => e.slot === p.slot);
  assert.deepEqual(sk.map(e => e.move), ["nutmeg"]);
  // objectif coché si le geste réussit (le petit pont peut échouer : interception)
  assert.deepEqual(track("skills", sk[0], p.slot, s => sim.players[s].team, newCtx()), sk[0].ok ? ["nutmeg"] : []);
  // après la fenêtre, les bots reprennent la main
  steps(room, 40); assert.equal(room.drillState, null);
  room.close();
});

test("Gestes : passement de jambes en champ libre (défenseur à 5 m) ; feinte, crochet et roulette réussis comme objectifs", () => {
  const room = trainingRoom("skills");
  const sim = room.sim; const ctx = newCtx(); const got = new Set();
  room.handle("p1", { t: "a.drill", kind: "dribble", far: true });
  const p = me(room), def = sim.players[room.drillState.opp];
  assert.ok(Math.abs(hyp(def.x - p.x, def.z - p.z) - DRILL.farGap) < 1e-9);
  assert.equal(sim.defenderAhead(p), null, "aucun défenseur à portée de petit pont");
  const fwd = Math.cos(p.facing), n = sim.events.length;
  steps(room, 1, { mx: fwd, mz: 0, aim: p.facing, b: BTN.skill });
  assert.deepEqual(evsOf(room, "SKILL", n).filter(e => e.slot === p.slot).map(e => e.move), ["stepover"]);
  // chaque geste face au défenseur à l'arrêt, objectif coché par le suivi du module (jusqu'à 12 situations)
  const stick = { feint: [0, 0], cut: [0, 1], roulette: [-1, 0] };
  for (let i = 0; i < 12 && got.size < 3; i++) {
    for (const [move, [x, z]] of Object.entries(stick)) {
      if (got.has(move)) continue;
      room.handle("p1", { t: "a.drill", kind: "dribble" });
      const q = me(room), f = Math.cos(q.facing), k = sim.events.length;
      steps(room, 1, { mx: x * f, mz: z, aim: q.facing, b: BTN.skill });
      for (const e of sim.events.slice(k)) for (const goal of track("skills", e, q.slot, s => sim.players[s].team, ctx)) got.add(goal);
    }
  }
  assert.deepEqual([...got].sort(), ["cut", "feint", "roulette"]);
  room.close();
});

test("Gestes : le long d'une paroi (1 m), une-deux et appui mural accessibles d'emblée", () => {
  const room = trainingRoom("skills");
  const sim = room.sim;
  room.handle("p1", { t: "a.drill", kind: "wall" });
  const p = me(room), w = wallInfo(sim, p);
  assert.equal(sim.phase, "play"); assert.equal(sim.ball.owner, p.slot);
  assert.ok(Math.abs(w.d - DRILL.wallD) < 1e-9 && w.nx === 0, "paroi latérale à 1 m");
  assert.ok(Math.abs(Math.abs(p.z) - (FIELD.HZ - DRILL.wallD)) < 1e-9);
  for (const q of sim.players) if (q !== p && !sim.isKeeper(q)) assert.ok(hyp(q.x - p.x, q.z - p.z) > 4.5, "personne à proximité");
  // fenêtre : le temps de passer au clavier sans être pressé (les autres restent en place jusqu'au geste, au plus 4 s)
  steps(room, 90);
  assert.equal(sim.ball.owner, p.slot); assert.equal(room.drillState?.kind, "wall");
  for (const q of sim.players) if (q !== p && !sim.isKeeper(q)) assert.ok(hyp(q.x - p.x, q.z - p.z) > 4.5, "toujours personne à proximité après 3 s");
  const g = (x, z) => classifyGesture({ own: true, stick: { x, z }, heading: p.facing, wall: sim.nearWall(p), ahead: null });
  assert.equal(g(-w.nx, -w.nz), "wallpass", "stick vers la paroi"); assert.equal(g(w.nx, w.nz), "wallkick", "dos à la paroi, en s'en éloignant");
  const n = sim.events.length;
  steps(room, 1, { mx: -w.nx, mz: -w.nz, aim: p.facing, b: BTN.skill });
  const sk = evsOf(room, "SKILL", n).filter(e => e.slot === p.slot);
  assert.deepEqual(sk.map(e => e.move), ["wallpass"]);
  assert.deepEqual(track("skills", sk[0], p.slot, s => sim.players[s].team, newCtx()), ["wallpass"]);
  // appui mural ballon au pied, dans une nouvelle situation
  room.handle("p1", { t: "a.drill", kind: "wall" });
  const q = me(room), w2 = wallInfo(sim, q), n2 = sim.events.length;
  steps(room, 1, { mx: w2.nx, mz: w2.nz, aim: q.facing, b: BTN.skill });
  assert.deepEqual(evsOf(room, "SKILL", n2).filter(e => e.slot === q.slot).map(e => e.move), ["wallkick"]);
  room.close();
});

test("Défense : un porteur adverse face au joueur le provoque ; tacle ou pressing coché, « sans faute » jugé par situation", () => {
  const room = trainingRoom("defense");
  const sim = room.sim;
  room.handle("p1", { t: "a.drill", kind: "defend" });
  const p = me(room), d = room.drillState, att = sim.players[d.opp];
  assert.equal(sim.phase, "play"); assert.equal(sim.ball.owner, att.slot);
  assert.notEqual(att.team, p.team); assert.equal(sim.isKeeper(att), false); assert.equal(att.human, false); assert.equal(sim.isKeeper(p), false);
  const ogx = sim.ownGoalX(p.team);
  assert.ok(Math.abs(p.x - ogx) < Math.abs(att.x - ogx), "le joueur est entre l'attaquant et son but");
  assert.ok(Math.abs(hyp(att.x - p.x, att.z - p.z) - DRILL.defendGap) < 1e-9);
  assert.ok(Math.cos(att.facing - Math.atan2(p.z - att.z, p.x - att.x)) > 0.99 && Math.cos(p.facing - Math.atan2(att.z - p.z, att.x - p.x)) > 0.99, "face à face");
  // sans réaction du joueur : l'attaquant attend un instant (mise en place), puis conduit vers lui sans passer ni tirer
  const d0 = hyp(att.x - p.x, att.z - p.z), n0 = sim.events.length;
  steps(room, Math.floor(DRILL.ready * 30) - 2);
  assert.ok(Math.abs(hyp(att.x - p.x, att.z - p.z) - d0) < 0.1 && sim.ball.owner === att.slot, "mise en place : ballon au pied, à l'arrêt");
  steps(room, 25);
  assert.equal(sim.ball.owner, att.slot); assert.ok(hyp(att.x - p.x, att.z - p.z) < d0 - 1, "il se rapproche");
  assert.equal(evsOf(room, "SHOT", n0).length, 0); assert.equal(sim.pendingPass, null, "ni tir ni passe");
  // pressing maintenu (comme le client) puis tacle : récupérations cochées par le suivi du module Défense
  const ctx = newCtx(); const got = new Set(); const teamOf = s => sim.players[s].team;
  for (let i = 0; i < 40 && got.size < 3; i++) {
    for (let w = 0; w < 400 && !drillAllowed(sim); w++) room.step(); // but encaissé : attendre le coup d'envoi
    const k = sim.events.length; // l'événement DRILL compris : « sans faute » repart de zéro à chaque situation
    room.handle("p1", { t: "a.drill", kind: "defend" });
    const q = me(room);
    const press = !got.has("press");
    steps(room, 4 * 30, j => {
      const o = sim.owner(); const aim = o ? Math.atan2(o.z - q.z, o.x - q.x) : q.facing;
      return press ? { aim, b: BTN.press } : { mx: o ? Math.cos(aim) : 0, mz: o ? Math.sin(aim) : 0, aim, b: j % 6 === 0 ? BTN.tackle : 0 };
    });
    for (const e of sim.events.slice(k)) for (const g of track("defense", e, q.slot, teamOf, ctx)) got.add(g);
  }
  assert.deepEqual([...got].sort(), ["nofoul", "press", "tackle"]);
  room.close();
});

test("« sans faute » se juge par situation : une nouvelle mise en situation efface la faute précédente", () => {
  const ctx = newCtx(); const teamOf = s => (s < 5 ? 0 : 1);
  track("defense", { type: "FOUL", slot: 3, victim: 7 }, 3, teamOf, ctx);
  assert.deepEqual(track("defense", { type: "TACKLE", slot: 3, victim: 7 }, 3, teamOf, ctx), ["tackle"]);
  assert.deepEqual(track("defense", { type: "DRILL", slot: 7, kind: "defend" }, 3, teamOf, ctx), [], "situation d'un autre joueur : sans effet");
  assert.equal(ctx.fouled, true);
  assert.deepEqual(track("defense", { type: "DRILL", slot: 3, kind: "defend" }, 3, teamOf, ctx), []);
  assert.deepEqual(track("defense", { type: "TACKLE", slot: 3, victim: 7 }, 3, teamOf, ctx).sort(), ["nofoul", "tackle"]);
  // coups arrêtés : une mise en situation abandonne le coup franc en cours
  const c2 = newCtx();
  track("setpieces", { type: "FREEKICK", slot: 2, t: 10 }, 2, teamOf, c2);
  track("setpieces", { type: "DRILL", slot: 2, kind: "dribble", t: 11 }, 2, teamOf, c2);
  assert.deepEqual(track("setpieces", { type: "SHOT", slot: 2, onTarget: true, t: 12 }, 2, teamOf, c2), []);
});

test("gardien humain : la situation le replace joueur de champ ; déterminisme (même graine, même situation ⇒ mêmes événements)", () => {
  const room = trainingRoom("defense");
  room.members.get("p1").lastSwitch = 0;
  assert.ok(room.switchTo("p1", me(room).team * 5), "passe gardien");
  assert.equal(room.sim.isKeeper(me(room)), true);
  room.handle("p1", { t: "a.drill", kind: "defend" });
  assert.equal(room.sim.isKeeper(me(room)), false, "joueur de champ pour défendre");
  assert.equal(room.drillState?.kind, "defend");
  room.close();
  const run = () => {
    const sim = new ArenaSim({ seed: 11, halfSeconds: 300, slots: PLAYERS.slice(0, 10).map((p, i) => ({ charId: p.id, human: i === 3 })) });
    const brain = new ArenaBrain(sim, "training");
    for (let i = 0; i < 40; i++) { brain.update(); sim.step(); }
    const d = setupSituation(sim, "defend", sim.players[3], { side: -1 });
    for (const s of d.moved) brain.forget(s);
    for (let i = 0; i < 150; i++) { brain.update(); const ov = drillInputs(sim, d); if (ov) for (const [s, inp] of ov) sim.setInput(s, inp); sim.step(); }
    return JSON.stringify({ ev: sim.events.map(e => [e.type, e.slot, e.t]), p: sim.players.map(q => [q.x.toFixed(4), q.z.toFixed(4)]) });
  };
  assert.equal(run(), run());
});

test("menu de jeu (revue : clavier et manette) : chaque situation du module une seule fois, avec son libellé ; chacune acceptée par la vraie salle", () => {
  assert.deepEqual(drillMenu("skills").map(x => [x.drill.kind, !!x.drill.far, x.hint]), [["dribble", false, "dribble"], ["dribble", true, "space"], ["wall", false, "wall"]]);
  assert.deepEqual(drillMenu("defense").map(x => x.hint), ["defend"]);
  assert.deepEqual(drillMenu("setpieces").map(x => [x.goal, x.drill.kind, x.drill.for, x.hint]), [["fk_frame", "freekick", "me", null], ["pen_score", "penalty", "me", null], ["pen_save", "penalty", "against", null]]);
  assert.deepEqual(drillMenu("bases"), []); assert.deepEqual(drillMenu("__proto__"), []); assert.deepEqual(drillMenu(undefined), []);
  for (const mod of ["skills", "defense", "setpieces"]) for (const { drill } of drillMenu(mod)) {
    const room = trainingRoom(mod); steps(room, 3); room.sim.phase = "play";
    const n0 = room.sim.events.length;
    room.handle("p1", { t: "a.drill", ...drill });              // même message que le bouton du menu
    const evs = room.sim.events.slice(n0).map(e => e.type);
    assert.ok(evs.includes(drill.kind === "freekick" ? "FREEKICK" : drill.kind === "penalty" ? "PENALTY" : "DRILL"), mod + " " + JSON.stringify(drill) + " " + JSON.stringify(evs));
    room.close();
  }
});

test("menu de jeu à la manette : la croix vers le bas passe de « Reprendre » à la mise en situation puis aux réglages (rectangles mesurés dans le navigateur)", async () => {
  const { pickInDirection } = await import("../src/ui/padNav.js");
  // relevé de verify-s6 (1280 × 800, module Défense) : Reprendre, mise en situation, curseur de sensibilité, Quitter
  const R = { resume: { x: 439, y: 108, w: 402, h: 45 }, drill: { x: 439, y: 200, w: 402, h: 50 }, sens: { x: 439, y: 286, w: 402, h: 16 }, quit: { x: 439, y: 701, w: 402, h: 45 } };
  const cands = from => Object.entries(R).filter(([k]) => k !== from).map(([k, rect]) => ({ el: k, rect }));
  assert.equal(pickInDirection(R.resume, cands("resume"), "down").el, "drill");
  assert.equal(pickInDirection(R.drill, cands("drill"), "down").el, "sens");
  assert.equal(pickInDirection(R.sens, cands("sens"), "up").el, "drill");
  assert.equal(pickInDirection(R.drill, cands("drill"), "up").el, "resume");
});
