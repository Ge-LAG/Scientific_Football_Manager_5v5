// Intégration W-058 / W-041 dans le Manager (vague 2, I1) : UN son de match par match, nourri par la page en vue 2D et
// par la vue 3D quand elle existe (même instance, B1). En vue 2D, la salle n'envoie pas l'instantané brut de l'Arène
// mais toujours ses événements bruts (aev) ; l'image du son (phase, ballon, porteur, positions, coup de pied arrêté,
// horloge) est reconstruite depuis l'instantané Manager (audio/managerFeed.js). Matchs complets joués par la vraie
// salle (horloge injectée), messages reçus rejoués comme le fait MatchView.jsx.
import { test } from "node:test";
import assert from "node:assert/strict";
import { managerAudioFrame, managerHud, managerSlots, pageAudioFeed, createAudioBackstop, VIEW_AUDIO_GRACE_MS, TV_LISTENER, UNIT, TICKS_PER_SEC, MAX_DT, toMetresX, toMetresZ } from "../src/audio/managerFeed.js";
import { createMatchAudio, crowdInput, eventAudioRoute, handoffEvents, AUDIO_STALE_S, LATE_S } from "../src/audio/matchAudio.js";
import { createEventTimeline } from "../src/three/render/eventTimeline.js";
import { DEFAULT_LISTENER } from "../src/audio/mix.js";
import { UNIT as T_UNIT, toMetresX as tmx, toMetresY as tmy } from "../shared/manager/translate.js";
import { ManagerEngine, TICKS_PER_SEC as E_TPS } from "../shared/manager/engine.js";
import { ManagerRoom, STEP_MS } from "../shared/rooms/managerRoom.js";
import { createManagerAdapter } from "../src/three/managerAdapter.js";

const A = { name: "Alpha", lineup: ["djilani", "lucien", "thibault", "joffrey", "loic"], bench: ["mederic", "guillaume", "henry"], formation: "2-2", strategy: "equilibre" };
const B = { name: "Beta", lineup: ["patrice", "roland", "theo", "aurelien", "yacine"], bench: ["romain", "franck", "david"], formation: "2-2", strategy: "equilibre" };

// faux moteur audio : enregistre tout ce que le son du match lui demande
function fakeEngine() {
  const log = { play: [], react: [], update: [], end: 0, claims: 0, releases: 0, listener: [] };
  const eng = {
    available: true,
    play: (id, o) => { log.play.push([id, o || {}]); return true; },
    crowd: { react: (k, o) => { log.react.push([k, o || {}]); return []; }, update: i => log.update.push(i), end: () => { log.end++; }, claim: () => { log.claims++; }, release: () => { log.releases++; }, state: { pendingShot: false } },
    attachHotkey() {}, detachHotkey() {}, setMenuMuffle() {}, setReplay() {}, setListener: l => log.listener.push(l), unlock: () => true,
  };
  return { eng, log };
}
const plays = (log, id, kind) => log.play.filter(([i, o]) => i === id && (kind == null || o.kind === kind)).length;

// salle Manager contre un manager virtuel, boucle arrêtée, horloge injectée ; joue le match jusqu'au bout
// (graine aléatoire de la salle : on rejoue jusqu'à un match avec au moins un but, 6 essais au plus)
function playRoom(o = {}) {
  let r = null;
  for (let i = 0; i < 6; i++) { r = playRoomOnce(o); if (r.sim.events.some(e => e.type === "GOAL")) return r; }
  return r;
}
function playRoomOnce({ speed = 4, view = false, halfTicks = 300 } = {}) {
  const clk = { now: 1000 };
  const room = new ManagerRoom({ code: "MA", opts: { bot: "chercheur", speed, halfTicks }, clock: () => clk.now });
  const msgs = [];
  room.join({ id: "solo", pseudo: "solo", guestId: "gsolo0000", send: m => msgs.push(m) });
  room.seats.away.bot = "chercheur";
  for (const [side, T] of [["home", A], ["away", B]]) Object.assign(room.seats[side], { lineup: [...T.lineup], bench: [...T.bench], picks: [...T.lineup, ...T.bench], formation: "2-2", strategy: "equilibre", ready: true, loadouts: {} });
  room.phase = "setup"; room.startMatch(); clearInterval(room.loop);
  if (view) room.handle("solo", { t: "m.view", d3: true });
  let guard = 0;
  while (room.phase !== "ended" && guard++ < 40000) { clk.now += STEP_MS; room.pump(); }
  room.close(); // minuteries de la salle (fermeture différée après la fin) : le processus de test doit pouvoir finir
  return { room, snaps: msgs.filter(m => m.t === "m.snap"), sim: room.engine.sim };
}

test("constantes de la reconstruction identiques à celles du Manager et du mixage (unité, ticks, écoute « télé »)", () => {
  assert.equal(UNIT, T_UNIT); assert.equal(TICKS_PER_SEC, E_TPS);
  assert.deepEqual(TV_LISTENER, DEFAULT_LISTENER);
  for (const v of [0, 12.5, 50, 87.3, 100]) { assert.equal(toMetresX(v), tmx(v)); assert.equal(toMetresZ(v * 0.6), tmy(v * 0.6)); }
});

test("image reconstruite (vue 2D) = image brute de la simulation : phase, mi-temps, score, porteur, positions, coup de pied arrêté, horloge", () => {
  const e = new ManagerEngine({ home: A, away: B, seed: 11, halfTicks: 300 });
  let checked = 0, owned = 0, sps = 0;
  for (let i = 0; i < 900 && e.tick(); i++) {
    if (i % 7) continue;
    const s = JSON.parse(JSON.stringify(e.snapshot({ arena: true }))), raw = s.arena;
    const F = managerAudioFrame({ ...s, arena: undefined }, null, 0);
    assert.equal(F.ph, raw.ph); assert.equal(F.h, raw.h); assert.deepEqual(F.s, raw.s);
    assert.equal(F.b[6], raw.b[6], "porteur : place de la simulation");
    assert.ok(Math.abs(F.b[0] - raw.b[0]) <= 0.05 && Math.abs(F.b[2] - raw.b[2]) <= 0.05, "ballon (arrondi 0,1 unité = 0,04 m)");
    for (let k = 0; k < 10; k++) assert.ok(Math.abs(F.p[k][0] - raw.p[k][0]) <= 0.05 && Math.abs(F.p[k][1] - raw.p[k][1]) <= 0.05, "joueur " + k);
    assert.ok(Math.abs(F.c - raw.c) <= 1, `horloge ${F.c} / ${raw.c}`);
    if (raw.sp) { sps++; assert.deepEqual(F.sp, { k: raw.sp.k, tm: raw.sp.tm }); } else assert.equal(F.sp, null);
    // même lecture par la foule (tension, équipe qui attaque) hors frappe armée, absente de l'instantané Manager
    const a = crowdInput(F), b = crowdInput({ ...raw, b: [...raw.b.slice(0, 3), 0, 0, 0, raw.b[6]], p: raw.p.map(q => [...q.slice(0, 6), 0]) });
    assert.equal(a.attackTeam, b.attackTeam); assert.ok(Math.abs(a.tension - b.tension) < 0.01);
    if (F.b[6] >= 0) owned++;
    checked++;
  }
  assert.ok(checked > 100 && owned > 30, `${checked} images, ${owned} avec porteur, ${sps} coups de pied arrêtés`);
  assert.equal(managerAudioFrame(null), null); assert.equal(managerAudioFrame({ ball: null }), null);
});

test("vitesse du ballon déduite en temps de JEU (horloge de lecture × vitesse) ; trou trop long → inconnue (0)", () => {
  const base = { phase: "play", half: 1, max: 600, t: 100, score: [0, 0], teams: { home: { lineup: A.lineup }, away: { lineup: B.lineup } }, p: {} };
  const f0 = managerAudioFrame({ ...base, pt: 1, ts: 2, ball: { x: 50, y: 30, o: null, h: 0.5 } }, null);
  const f1 = managerAudioFrame({ ...base, pt: 1.1, ts: 2, ball: { x: 55, y: 30, o: null, h: 0.1 } }, f0);
  assert.equal(f1.b[3], 10, "2 m en 0,1 s de lecture à ×2 = 0,2 s de jeu → 10 m/s");
  assert.equal(f1.b[4], -2); assert.equal(f1.b[5], 0);
  const gap = managerAudioFrame({ ...base, pt: 1.1 + MAX_DT, ts: 2, ball: { x: 60, y: 30, o: null, h: 0.1 } }, f1);
  assert.equal(gap.b[3], 0, "pause / rattrapage : pas de vitesse inventée");
  // sans horloge de lecture : horloge locale × vitesse
  const g0 = managerAudioFrame({ ...base, ts: 1, ball: { x: 50, y: 30, o: null, h: 0 } }, null, 1000);
  const g1 = managerAudioFrame({ ...base, ts: 1, ball: { x: 50, y: 35, o: null, h: 0 } }, g0, 1100);
  assert.equal(g1.b[5], 20);
  // remplacement : la composition EN DIRECT donne les places (gardien en tête)
  const subbed = { ...base, teams: { home: { lineup: ["djilani", "mederic", "thibault", "joffrey", "loic"] }, away: { lineup: B.lineup } }, ball: { x: 50, y: 30, o: "mederic", h: 0 } };
  assert.equal(managerAudioFrame(subbed, null).b[6], 1);
  assert.deepEqual(managerSlots(subbed)[1], { slot: 1, team: 0, charId: "mederic" });
  const h = managerHud(f1, 4);
  assert.deepEqual(Object.keys(h).sort(), ["ball", "clock", "half", "mySlot", "owner", "phase", "players", "score", "speed"]);
  assert.equal(h.speed, 4); assert.equal(h.players.length, 10); assert.equal(managerHud(null), null);
});

test("Manager vue 2D, match complet joué par la salle (sans instantané brut) : un klaxon par but, un coup d'envoi sifflé par reprise, fautes sifflées, mi-temps et fin, foule tenue et finie, écoute « télé »", () => {
  const { snaps, sim } = playRoom({ view: false });
  assert.ok(snaps.length > 100 && snaps.every(m => !m.s.arena), "vue 2D : aucun instantané brut");
  const { eng, log } = fakeEngine();
  let now = 0;
  const a = createMatchAudio({ engine: eng, teamOf: s => (s < 5 ? 0 : 1), cueDelayMs: 150, now: () => now });
  let prev = null;
  for (const m of snaps) {                       // comme MatchView.jsx (useConnMessages « m.snap », sans vue 3D)
    now += 50;
    const F = m.s.arena || managerAudioFrame(m.s, prev, now); prev = F;
    a.frame(F, { listener: TV_LISTENER });
    for (const ev of m.aev) a.event(ev);
    for (const ev of m.ev) if (ev.type === "SUB") a.event(ev);
  }
  const count = type => sim.events.filter(e => e.type === type).length;
  const goals = count("GOAL");
  assert.ok(goals >= 1, "au moins un but");
  assert.equal(plays(log, "goal"), goals, `un klaxon par but (${goals})`);
  assert.equal(log.react.filter(([k]) => k === "goal").length, goals);
  assert.equal(plays(log, "whistle", "kickoff"), count("KICKOFF"), "coup d'envoi sifflé à chaque reprise (B2)");
  assert.equal(plays(log, "whistle", "foul"), count("FOUL"));
  assert.equal(plays(log, "whistle", "halftime"), 1); assert.equal(plays(log, "whistle", "end"), 1);
  assert.equal(log.end, 1, "foule finie au coup de sifflet final");
  assert.equal(plays(log, "kick"), count("SHOT"), "chaque tir frappé");
  // à ×4 et 20 instantanés/s, une passe courte tient souvent dans un seul intervalle (porteur → porteur : contrôle seul)
  assert.ok(plays(log, "pass") >= 2 && plays(log, "trap") >= 5, `passes et contrôles déduits des instantanés (${plays(log, "pass")} / ${plays(log, "trap")})`);
  assert.equal(log.claims, 1, "un seul propriétaire");
  assert.ok(log.listener.every(l => l === TV_LISTENER), "vue 2D : écoute « télé »");
  const ups = log.update.filter(u => u.phase === "play");
  assert.ok(ups.some(u => u.attackTeam === 0 && u.tension > 0.5) && ups.some(u => u.attackTeam === 1 && u.tension > 0.5), "pression des deux équipes entendue");
  assert.equal(a.debug().dup, 0, "chaque événement brut livré une seule fois en 2D");
  a.dispose(); assert.equal(log.releases, 1);
});

test("Manager vue 3D (B1) : la page puis la vue livrent les mêmes événements au MÊME son de match → un klaxon par but, un coup de sifflet final, un seul propriétaire", () => {
  const { snaps, sim } = playRoom({ view: true, halfTicks: 200 });
  assert.ok(snaps.every(m => m.s.arena), "vue 3D : instantané brut");
  const { eng, log } = fakeEngine();
  const a = createMatchAudio({ engine: eng, teamOf: s => (s < 5 ? 0 : 1), cueDelayMs: 0 });
  const adapter = createManagerAdapter(null);
  snaps.forEach((m, i) => {
    const r = adapter.convert(m.s, m.aev);
    if (i < snaps.length / 3) { a.frame(m.s.arena); for (const ev of m.aev) a.event(ev); } // vue 3D en cours de chargement : la page
    else { a.frame(r.snap); for (const ev of r.events) a.event(ev); }                       // vue 3D : copies retimées
    for (const ev of m.aev) if (ev.type === "END") a.event(ev);                            // la page siffle la fin dès réception
  });
  const goals = sim.events.filter(e => e.type === "GOAL").length;
  assert.ok(goals >= 1, "au moins un but");
  assert.equal(plays(log, "goal"), goals, `un klaxon par but (${goals})`);
  assert.equal(plays(log, "whistle", "end"), 1);
  assert.equal(log.end, 1);
  assert.equal(log.claims, 1, "un seul propriétaire de la foule");
});

test("Manager vue 2D : commentaire en direct et sous-titres nourris par les événements bruts et l'état reconstruit (but de chaque équipe annoncé avec son buteur, mi-temps, fin ; ×4 : lignes majeures seulement)", async () => {
  const { createVoiceChannel, createMatchCommentary } = await import("../src/audio/commentator.js");
  const { createSpeech } = await import("../src/audio/voices.js");
  const { bindMatchCommentary } = await import("../src/audio/useCommentary.js");
  const { PRIO } = await import("../src/audio/commentary.js");
  const { getPlayer } = await import("../shared/data/content.js");
  const { fakeTime, timedSynth, FakeUtterance, fakeEngine: fakeVoiceEngine, voice, tOf } = await import("./fake-speech.js");
  const fr = (await import("../src/i18n/fr.js")).default;
  const { snaps, sim, room } = playRoom({ view: false });
  const time = fakeTime(0);
  const synth = timedSynth(time, [voice("Microsoft Paul - French (France)", "fr-FR", { local: true })]);
  const speech = createSpeech({ window: null, synth, Utterance: FakeUtterance, setTimeout: time.setTimeout, clearTimeout: time.clearTimeout, now: time.now });
  const ch = createVoiceChannel({ engine: fakeVoiceEngine(0.8), speech, now: time.now, setInterval: time.setInterval, clearInterval: time.clearInterval, setTimeout: time.setTimeout, clearTimeout: time.clearTimeout });
  ch.setSettings({ subtitles: true });
  const subs = [];
  ch.onSubtitle(x => { if (x) subs.push(x); });
  // score de la mi-temps encore en attente à la reprise (derrière l'annonce d'un but) : il a une échéance (revue, étape 6)
  const expire0 = ch.expire.bind(ch); let htWaiting = 0;
  ch.expire = (kind, ms) => { const n = expire0(kind, ms); if (kind === "HALFTIME") htWaiting += n; return n; };
  let slots = [];
  const live = { t: tOf(fr), lang: "fr", getSlots: () => slots, teams: [{ name: "Alpha" }, { name: "Beta" }], onBubble() {} };
  const b = bindMatchCommentary(() => live, { loaded: () => ({ voice: ch, commentator: { createMatchCommentary } }) });
  let prev = null;
  for (const m of snaps) {                       // comme MatchView.jsx : composition, événements bruts, état du HUD
    slots = managerSlots(m.s);
    const F = managerAudioFrame(m.s, prev, time.now()); prev = F;
    for (const ev of m.aev) b.event(ev);
    b.hud(managerHud(F, 4));
    time.advance(50);
  }
  time.advance(20000);
  const goals = sim.events.filter(e => e.type === "GOAL");
  const goalSubs = subs.filter(x => x.prio === PRIO.GOAL);
  assert.ok(goals.length >= 1);
  assert.equal(goalSubs.length, goals.length, "chaque but annoncé (préemption)");
  // buteur au moment du but (traduction Manager : pid) — un remplaçant a pu prendre sa place ensuite
  for (const g of room.engine.events.filter(e => e.type === "GOAL" && e.pid)) assert.ok(goalSubs.some(x => x.text.includes(getPlayer(g.pid).nom)), "buteur nommé : " + g.pid + " " + JSON.stringify(goalSubs.map(x => x.text)));
  // mi-temps annoncée — sauf si sa ligne attendait encore derrière l'annonce d'un but à la reprise (≈ 1 match sur 300 à ×4)
  assert.ok(subs.some(x => x.kind === "HALFTIME") || htWaiting === 1, "mi-temps annoncée");
  assert.ok(subs.some(x => x.kind === "END"), "fin annoncée");
  assert.ok(subs.every(x => x.prio >= 60 || x.bark), "×4 : seulement les lignes majeures (≥ 60)");
  assert.equal(synth.overlaps, 0, "jamais deux voix en même temps");
  b.dispose(); ch.dispose();
});

test("vue 3D, événement joué au temps de rendu : voie du son — ralenti (sons du ballon), en direct, en retard encore entendu jusqu'à 4 s page visible (rendu lent : klaxon jamais perdu), muet au-delà ou onglet masqué, sauf END", () => {
  const goal = { id: 1, type: "GOAL", team: 0 };
  assert.equal(eventAudioRoute(goal, { replay: true }), "replay");
  assert.equal(eventAudioRoute(goal, {}), "live");
  assert.equal(eventAudioRoute(goal, { late: true, lag: 1.6 }), "live", "image à 1 image/s : le but sonne");
  assert.equal(eventAudioRoute(goal, { late: true, lag: AUDIO_STALE_S + 0.1 }), null, "onglet masqué puis rendu : pas de salve");
  assert.equal(eventAudioRoute(goal, { late: true, lag: 1.2, hidden: true }), null);
  assert.equal(eventAudioRoute({ type: "END" }, { late: true, lag: 60, hidden: true }), "live", "la fin éteint toujours la foule");
  assert.equal(eventAudioRoute(goal, { late: true, lag: NaN }), null);
  assert.equal(eventAudioRoute(null), null);
});

test("retour sur l'onglet (revue) : un événement en retard n'est entendu que si la page est restée visible pendant tout son retard — pas de salve de sons accumulés", () => {
  const goal = { id: 1, type: "GOAL", team: 0 };
  assert.equal(eventAudioRoute(goal, { late: true, lag: 1.6, visibleFor: 30 }), "live", "rendu lent, page visible : le klaxon sonne");
  assert.equal(eventAudioRoute(goal, { late: true, lag: 1.6, visibleFor: 0.05 }), null, "page de nouveau visible depuis 50 ms : retard accumulé onglet masqué");
  assert.equal(eventAudioRoute(goal, { late: true, lag: 3, visibleFor: 2 }), null);
  assert.equal(eventAudioRoute(goal, { late: false, visibleFor: 0 }), "live", "à l'heure : toujours joué");
  assert.equal(eventAudioRoute({ type: "END" }, { late: true, lag: 3, visibleFor: 0 }), "live");
  // scénario de la revue (vraie file d'événements) : 12 événements reçus pendant 3,5 s onglet masqué, sans image ;
  // première image au retour (visible depuis 0 s) → seuls les événements de moins de LATE_S sont entendus
  const types = ["SHOT", "SAVE", "TACKLE", "FOUL", "SHOT", "GOAL", "BOUNCE", "TACKLE", "SKILL", "POST", "SHOT", "SAVE"];
  const tl = createEventTimeline();
  types.forEach((type, i) => tl.push({ id: i, type, t: 10 + i * 0.3 }, 10 + i * 0.3));
  const rt = 13.5, due = tl.due(rt);
  assert.equal(due.length, 12);
  const heard = due.filter(e => eventAudioRoute(e.ev, { late: e.late, lag: rt - e.t, hidden: false, visibleFor: 0 }) === "live");
  assert.ok(heard.every(e => rt - e.t <= LATE_S), "aucun son en retard au retour");
  assert.ok(!heard.some(e => e.ev.type === "GOAL" || e.ev.type === "FOUL"), "ni klaxon ni coup de sifflet accumulés");
  assert.ok(heard.length <= 4, `au plus la dernière seconde (${heard.length})`);
  // vue 3D, onglet masqué (arenaView pushSnapshot) : les événements échus sont joués à la réception — rien ne
  // s'accumule pour la première image du retour
  const tl2 = createEventTimeline(); let k = 0;
  for (let i = 0; i < 70; i++) {                       // 3,5 s d'instantanés à 20 Hz
    const t = 10 + i * 0.05;
    if (i % 6 === 0) tl2.push({ id: 100 + k++, type: "SHOT", t }, t);
    for (const e of tl2.due(t - 0.15)) assert.equal(eventAudioRoute(e.ev, { late: e.late, lag: e.late ? 0.15 : 0, hidden: true }), "live", "à l'heure, à la réception");
  }
  assert.ok(tl2.pending <= 1, "au retour, au plus l'événement du dernier instantané reste à jouer");
});

test("vue 3D fermée en plein match (revue : passage 3D → 2D) : les événements reçus mais pas encore joués à l'image reviennent au son du match (handoffEvents)", () => {
  const tl = createEventTimeline();
  tl.push({ id: 1, type: "SHOT", t: 20.0 }, 20.0);
  tl.push({ id: 2, type: "GOAL", team: 0, t: 20.1 }, 20.1);
  tl.push({ id: 9, type: "TACKLE", t: 12.0 }, 12.0);   // très en retard (onglet masqué puis fermeture)
  tl.push({ id: 3, type: "END", t: 9.0 }, 9.0);
  assert.deepEqual(tl.due(11).map(e => e.ev.type), ["END"], "l'image a déjà joué ce qui précède 11 s");
  const pending = tl.due(Number.MAX_VALUE);
  assert.deepEqual(pending.map(e => e.ev.type), ["TACKLE", "SHOT", "GOAL"]);
  assert.deepEqual(handoffEvents(pending, { rt: 19.95 }).map(e => e.type), ["SHOT", "GOAL"], "en avance de l'image : joués tout de suite ; 8 s de retard : muet");
  assert.deepEqual(handoffEvents(pending, { rt: 19.95, hidden: true }).map(e => e.type), ["SHOT", "GOAL"], "pas en retard : joués même onglet masqué");
  assert.deepEqual(handoffEvents([{ ev: { type: "END" }, t: 1 }], { rt: 30, hidden: true }).map(e => e.type), ["END"]);
  assert.deepEqual(handoffEvents(null), []); assert.deepEqual(handoffEvents([null, {}, { ev: 3 }]), []);
  assert.equal(tl.pending, 0, "plus rien à jouer dans la vue fermée");
});

test("répartition page / vue 3D (MatchView pageAudioFeed) : vue 2D → la page (image + événements) ; vue 3D en mise en route → la page livre les événements ; vue 3D affichée → seulement END", () => {
  const aev = [{ id: 1, type: "SHOT" }, { id: 2, type: "GOAL" }, { id: 3, type: "END" }, null];
  assert.deepEqual(pageAudioFeed(aev, { toView: false }), { frame: true, events: aev.slice(0, 3), viewEvents: [] });
  assert.deepEqual(pageAudioFeed(aev, { toView: true, viewLive: false }), { frame: false, events: aev.slice(0, 3), viewEvents: [] });
  assert.deepEqual(pageAudioFeed(aev, { toView: true, viewLive: true }), { frame: false, events: [aev[2]], viewEvents: aev.slice(0, 2) });
  assert.deepEqual(pageAudioFeed(undefined, {}), { frame: true, events: [], viewEvents: [] });
  // filet : un événement confié à la vue est rendu au son du match après VIEW_AUDIO_GRACE_MS (doublon s'il a été joué)
  const b = createAudioBackstop();
  b.hold([aev[0], null, 4], 1000); b.hold([aev[1]], 1200);
  assert.deepEqual(b.due(1000 + VIEW_AUDIO_GRACE_MS - 1), []);
  assert.deepEqual(b.due(1000 + VIEW_AUDIO_GRACE_MS), [aev[0]]);
  assert.equal(b.size, 1); assert.deepEqual(b.due(5000), [aev[1]]); assert.equal(b.size, 0);
  for (let i = 0; i < 400; i++) b.hold([{ id: i, type: "SHOT" }], 0);
  assert.equal(b.size, 256, "borné"); b.clear(); assert.equal(b.size, 0);
});


test("Manager, bascules 2D ↔ 3D et rendu figé en plein match (revue) : retour à la 2D juste après un but reçu par la vue, but pendant la mise en route de la vue 3D, rendu figé 5 s juste après un but → un klaxon par but, un sifflet final, un propriétaire", () => {
  // plan : 0 = vue 2D, 1 = vue 3D créée sans image rendue (compilation des shaders), 2 = vue 3D qui rend ses images,
  // 3 = vue 3D au rendu figé (processus GPU) ; fermeture après réception d'un instantané (avant son image)
  const kinds = ["closeAfterGoal", "goalDuringStartup", "stallAfterGoal"];
  function planFor(snaps) {
    const gIdx = snaps.map((m, i) => (m.aev.some(e => e.type === "GOAL") ? i : -1)).filter(i => i >= 0);
    const plan = new Array(snaps.length).fill(0), closeAt = new Set(), done = { closeAfterGoal: 0, goalDuringStartup: 0, stallAfterGoal: 0 };
    let lastEnd = -1;
    for (const g of gIdx) {
      for (const kind of [...kinds].sort((x, y) => done[x] - done[y])) {
        if (kind === "closeAfterGoal" && g - 8 > lastEnd) {
          for (let i = g - 8; i <= g; i++) plan[i] = i < g - 5 ? 1 : 2;
          closeAt.add(g); lastEnd = g;
        } else if (kind === "goalDuringStartup" && g - 1 > lastEnd && g + 12 < snaps.length) {
          for (let i = g - 1; i <= g + 12; i++) plan[i] = i < g + 2 ? 1 : 2;
          closeAt.add(g + 12); lastEnd = g + 12;
        } else if (kind === "stallAfterGoal" && g - 6 > lastEnd && g + 110 < snaps.length) {
          for (let i = g - 6; i <= g + 110; i++) plan[i] = i < g ? 2 : i <= g + 100 ? 3 : 2; // figé 100 instantanés (5 s)
          closeAt.add(g + 110); lastEnd = g + 110;
        } else continue;
        done[kind]++; break;
      }
    }
    return { plan, closeAt, done };
  }
  // salle rejouée (graine aléatoire) jusqu'à ce que les trois scénarios trouvent chacun un but
  let room = null, P = null;
  for (let k = 0; k < 20 && !(P && kinds.every(x => P.done[x] >= 1)); k++) { room = playRoomOnce({ view: true, halfTicks: 600 }); P = planFor(room.snaps); }
  const { snaps, sim } = room, { plan, closeAt, done } = P;
  const goals = sim.events.filter(e => e.type === "GOAL").length;
  assert.ok(kinds.every(k => done[k] >= 1), JSON.stringify(done));
  function run({ handoff = true, backstop = true } = {}) {
    const { eng, log } = fakeEngine();
    const a = createMatchAudio({ engine: eng, teamOf: s => (s < 5 ? 0 : 1), cueDelayMs: 0 });
    const bs = createAudioBackstop();
    let view = null, goalPendingAtClose = 0, now = 0;
    // vue 3D réduite à sa logique de son (arenaView.js) : image donnée à la réception, événements (copies retimées par
    // l'adaptateur) dans la file de rendu, joués à l'image ~150 ms plus tard ; « à l'heure » (audioLive) tant qu'elle rend
    // des images ; fermeture → handoffEvents
    const makeView = () => {
      const tl = createEventTimeline(), adapter = createManagerAdapter(null);
      let frames = 0, lastFrameAt = -Infinity, lastT = 0;
      return {
        get audioLive() { return frames > 0 && now - lastFrameAt < 400; },
        push(m) { const r = adapter.convert(m.s, m.aev); a.frame(r.snap); for (const ev of r.events) tl.push(ev, r.snap.t); lastT = r.snap.t; },
        render() {
          frames++; lastFrameAt = now;
          const rt = lastT - 0.15;
          for (const e of tl.due(rt)) if (eventAudioRoute(e.ev, { late: e.late, lag: e.late ? rt - e.t : 0, visibleFor: Infinity }) === "live") a.event(e.ev);
        },
        dispose() {
          const left = tl.due(Number.MAX_VALUE);
          if (left.some(e => e.ev.type === "GOAL")) goalPendingAtClose++;
          if (handoff) for (const ev of handoffEvents(left, { rt: lastT - 0.15 })) a.event(ev);
        },
      };
    };
    snaps.forEach((m, i) => {
      now = i * 50;                                       // 20 instantanés par seconde
      if (plan[i] && !view) view = makeView();
      if (view) view.push(m);
      // comme MatchView.jsx (useConnMessages « m.snap »)
      const feed = pageAudioFeed(m.aev, { toView: !!view, viewLive: !!view?.audioLive });
      if (backstop) bs.hold(feed.viewEvents, now);
      if (feed.frame) a.frame(m.s.arena, { listener: TV_LISTENER });
      for (const ev of [...feed.events, ...(backstop ? bs.due(now) : [])]) a.event(ev);
      if (view && (closeAt.has(i) || i === snaps.length - 1)) { view.dispose(); view = null; }
      else if (view && plan[i] === 2) view.render();
    });
    return { log, goalPendingAtClose, dup: a.debug().dup };
  }
  const fixed = run();
  assert.ok(fixed.goalPendingAtClose >= 1, "un but reçu par la vue et pas encore joué à sa fermeture");
  assert.equal(plays(fixed.log, "goal"), goals, `un klaxon par but (${goals})`);
  assert.equal(fixed.log.react.filter(([k]) => k === "goal").length, goals, "une clameur par but");
  assert.equal(plays(fixed.log, "whistle", "end"), 1); assert.equal(fixed.log.end, 1);
  assert.equal(plays(fixed.log, "whistle", "kickoff"), sim.events.filter(e => e.type === "KICKOFF").length, "coups d'envoi sifflés une fois chacun");
  assert.ok(fixed.dup >= 1, "événements livrés deux fois (page puis vue), joués une fois");
  assert.equal(fixed.log.claims, 1);
  // contre-épreuves : sans le retour des événements à la fermeture, ou sans le filet de la page, un klaxon est perdu
  assert.ok(plays(run({ handoff: false, backstop: false }).log, "goal") < goals, "sans les deux correctifs : klaxon perdu");
  assert.ok(plays(run({ handoff: true, backstop: false }).log, "goal") < goals, "rendu figé sans filet : klaxon perdu");
});
