// W-056 A2 — les bots utilisent les 7 gestes techniques selon le contexte (sélecteur contextuel ai/gestures.js) :
// règles unitaires du sélecteur, concordance sélecteur ↔ classifieur de la sim sur des situations aléatoires,
// et répartition sur 20 matchs de bots (2 × 60 s, niveau Expert) : chaque geste apparaît, aucun ne dépasse 45 %.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ArenaSim, FIELD } from "../shared/action/sim.js";
import { ArenaBrain, BOT_LEVELS } from "../shared/action/bot.js";
import { MOVES, scoreGestures, chooseGestures, gestureContext, pickGesture } from "../shared/action/ai/gestures.js";
import { makeRng } from "../shared/rng.js";

const IDS = ["djilani", "lucien", "thibault", "joffrey", "loic", "patrice", "roland", "theo", "aurelien", "mederic"];
// contexte de base : porteur lancé vers +x, défenseur à 2 m droit devant qui avance, rien d'autre autour
const ctx = (o = {}) => ({ heading: 0, speed: 4, q: 0.8, d1: 2, a1: 0, v1: 3, closing1: 1, d2: 9, wall: { d: 8, nx: 0, nz: -1 },
  wallSideFree: true, oppPitchSide: false, backToGoal: false, freeSide: 1, lastMove: null, lastMove2: null, ...o });
const NO_NOISE = { gestureNoise: 0 };
const top = (c, knobs = NO_NOISE) => chooseGestures(c, knobs, () => 0.5)[0]?.move ?? null;

test("sélecteur : chaque situation type appelle le geste attendu", () => {
  const cases = [
    ["défenseur à l'arrêt droit devant, bon dribbleur → petit pont", ctx({ d1: 1.6, v1: 0.3, closing1: 0 }), "nutmeg"],
    ["défenseur qui arrive de face, dribbleur moyen → passement de jambes", ctx({ d1: 2.6, a1: 0.1, v1: 4, q: 0.5 }), "stepover"],
    ["défenseur devant mais décalé, côté libre → crochet", ctx({ d1: 2, a1: 0.55, v1: 4, freeSide: -1 }), "cut"],
    ["dos au but, défenseur au contact derrière → roulette", ctx({ d1: 1.2, a1: Math.PI, closing1: 2, backToGoal: true, freeSide: 0 }), "roulette"],
    ["défenseur qui fonce de face au contact (pas de petit pont) → roulette", ctx({ d1: 1.0, a1: 0.55, v1: 6, closing1: 5, freeSide: 0, q: 0.5 }), "roulette"],
    ["deux défenseurs proches → feinte de corps", ctx({ d1: 1.8, a1: 1.2, d2: 2.8, closing1: 1 }), "feint"],
    ["défenseur latéral, côté opposé libre → crochet", ctx({ d1: 2, a1: 1.2, closing1: 1, freeSide: -1 }), "cut"],
    ["poursuivant latéral qui arrive vite, pas de côté libre → feinte de corps", ctx({ d1: 1.6, a1: 1.4, closing1: 4, freeSide: 0 }), "feint"],
    ["poursuivant derrière à 2,4 m, porteur lancé → passement (accélération)", ctx({ d1: 2.4, a1: 2.8, speed: 5, closing1: 1, freeSide: 0 }), "stepover"],
    ["paroi à 2 m, défenseur devant, couloir libre le long de la paroi → une-deux avec la paroi", ctx({ d1: 2.4, a1: 0.3, wall: { d: 2, nx: 0, nz: -1 } }), "wallpass"],
    ["collé à la paroi, adversaire côté terrain, couloir fermé → appui mural", ctx({ d1: 1.5, a1: 1.6, wall: { d: 0.6, nx: 0, nz: -1 }, oppPitchSide: true, wallSideFree: false, freeSide: 0 }), "wallkick"],
  ];
  for (const [label, c, want] of cases) assert.equal(top(c), want, label);
  // aucun geste pertinent quand personne n'est proche
  assert.deepEqual(chooseGestures(ctx({ d1: 9, d2: 12, speed: 2 }), NO_NOISE, () => 0.5), []);
  // scores bornés dans [0, 1]
  for (const [, c] of cases) for (const m of MOVES) { const v = scoreGestures(c)[m]; assert.ok(v >= 0 && v <= 1, `${m} ${v}`); }
});

test("sélecteur : variété (le dernier geste est pénalisé), répertoire et bruit selon le niveau", () => {
  const c = ctx({ d1: 1.6, v1: 0.3, closing1: 0 });
  assert.equal(top(c), "nutmeg");
  assert.notEqual(top({ ...c, lastMove: "nutmeg" }), "nutmeg", "un joueur ne répète pas son geste à l'identique");
  // répertoire : un débutant ne connaît ni le petit pont ni l'appui mural
  for (const lv of ["training", "easy"]) {
    const rng = makeRng(3);
    for (let i = 0; i < 50; i++) { const m = chooseGestures(c, BOT_LEVELS[lv], rng)[0]?.move; assert.ok(!["nutmeg", "wallkick"].includes(m), `${lv} : ${m}`); }
  }
  // bruit : l'expert choisit le geste du contexte presque toujours, l'entraînement beaucoup moins souvent
  const share = (lv, cc, want) => { const rng = makeRng(9); let n = 0; for (let i = 0; i < 400; i++) if (chooseGestures(cc, { ...BOT_LEVELS[lv], repertoire: undefined }, rng)[0]?.move === want) n++; return n / 400; };
  const cutCtx = ctx({ d1: 2, a1: 1.2, closing1: 1, freeSide: -1 });
  assert.ok(share("hard", cutCtx, "cut") >= 0.95, "expert : crochet");
  assert.ok(share("training", cutCtx, "cut") < share("hard", cutCtx, "cut") - 0.2, "entraînement : choix plus bruité");
});

test("sélecteur ↔ classifieur : le geste choisi est celui que la sim exécute (200 situations aléatoires)", () => {
  const rnd = makeRng(2026);
  let picked = 0, agree = 0; const seen = new Set(), bad = [];
  for (let i = 0; i < 200; i++) {
    const sim = new ArenaSim({ slots: IDS.map(c => ({ charId: c })), seed: 900 + i, halfSeconds: 60 }); sim.phase = "play";
    for (const p of sim.players) { p.x = p.team === 0 ? -17 : 17; p.z = (p.slot % 5) * 2.2 - 5; p.vx = p.vz = 0; }
    const me = sim.players[1 + (i % 4)]; // porteur : un joueur de champ de l'équipe 0
    const nearWall = rnd() < 0.35, h = (rnd() - 0.5) * 2 * Math.PI, sp = rnd() * 5.5;
    me.x = (rnd() - 0.5) * 24; me.z = nearWall ? (rnd() < 0.5 ? -1 : 1) * (FIELD.HZ - 0.5 - rnd() * 2.2) : (rnd() - 0.5) * 14;
    me.facing = h; me.vx = Math.cos(h) * sp; me.vz = Math.sin(h) * sp; me.refStick = null; sim.ball.owner = me.slot;
    const nDef = 1 + Math.floor(rnd() * 2);
    for (let k = 0; k < nDef; k++) {
      const d = sim.players[6 + k], a = h + (rnd() - 0.5) * 2 * Math.PI, r = 0.9 + rnd() * 2.4, flat = rnd() < 0.3, va = rnd() * 2 * Math.PI, vs = flat ? rnd() * 0.5 : 1.5 + rnd() * 5;
      d.x = Math.max(-19.4, Math.min(19.4, me.x + Math.cos(a) * r)); d.z = Math.max(-11.5, Math.min(11.5, me.z + Math.sin(a) * r)); d.vx = Math.cos(va) * vs; d.vz = Math.sin(va) * vs;
    }
    const c = gestureContext(sim, me, me.facing);
    const g = pickGesture(sim, me, c, BOT_LEVELS.hard, sim.rng);
    if (!g) continue;
    picked++;
    const n0 = sim.events.length;
    sim.setInput(me.slot, { mx: g.x, mz: g.z, sprint: g.sprint, skill: true, aim: me.facing });
    sim.step();
    const sk = sim.events.slice(n0).find(e => e.type === "SKILL" && e.slot === me.slot);
    if (sk?.move === g.move) { agree++; seen.add(g.move); } else bad.push(`${g.move}→${sk?.move}`);
  }
  assert.ok(picked >= 120, `situations avec geste : ${picked}`);
  assert.ok(agree / picked >= 0.95, `concordance ${agree}/${picked} (écarts : ${bad.join(", ")})`);
  assert.ok(seen.size >= 6, `gestes exécutés : ${[...seen].join(", ")}`);
});

test("20 matchs de bots Expert (2 × 60 s) : les 7 gestes apparaissent, aucun ne dépasse 45 %", () => {
  const count = Object.fromEntries(MOVES.map(m => [m, 0]));
  for (let s = 1; s <= 20; s++) {
    const sim = new ArenaSim({ slots: IDS.map(c => ({ charId: c })), seed: s, halfSeconds: 60 });
    const brain = new ArenaBrain(sim, "hard");
    while (true) { brain.update(); if (!sim.step()) break; }
    for (const e of sim.events) if (e.type === "SKILL") count[e.move]++;
  }
  const total = Object.values(count).reduce((a, b) => a + b, 0);
  const pct = m => Math.round(count[m] / total * 1000) / 10;
  const detail = MOVES.map(m => `${m} ${count[m]} (${pct(m)} %)`).join(", ");
  assert.ok(total >= 300, `gestes : ${total}`);
  for (const m of MOVES) assert.ok(count[m] > 0, `${m} absent — ${detail}`);
  for (const m of MOVES) assert.ok(count[m] / total <= 0.45, `${m} > 45 % — ${detail}`);
});
