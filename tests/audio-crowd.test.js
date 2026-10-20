// W-058 A2 : directeur de foule (pur) — 8 couches L1–L8, réactions selon le camp des supporters, silence du
// penalty, issue d'un tir sans suite, chants spontanés, fin de match (B5) et mises à jour périmées.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCrowdDirector, teamSide, LEVELS, TIMING, CROWD_SOUNDS, LAYER_OF, REACTIONS } from "../src/audio/crowdLogic.js";
import { mulberry32 } from "../src/audio/noise.js";

const ids = list => list.map(s => s.id);
// avance l'horloge par pas de 0,25 s (cadence du moteur) en recueillant les sons déclenchés
function run(d, from, to, input) {
  const out = [];
  let last = null;
  for (let t = from; t <= to + 1e-9; t += 0.25) { if (input) d.update(input, t); last = d.tick(t); out.push(...last.triggers.map(s => ({ ...s, t }))); }
  return { out, levels: last.levels };
}

test("couches : chaque son ponctuel appartient à une couche L3–L8, toutes les réactions sont connues", () => {
  for (const id of CROWD_SOUNDS) assert.match(LAYER_OF[id], /^L[3-8]$/, id);
  assert.ok(REACTIONS.includes("goal") && REACTIONS.includes("hush") && REACTIONS.includes("foul"));
  assert.equal(teamSide(0), -1); assert.equal(teamSide(1), 1); assert.equal(teamSide(-1), 0); assert.equal(teamSide("x"), 0);
});

test("L1/L2 : le lit excité monte avec la tension (fondu à puissance constante), le murmure reste présent", () => {
  const d = createCrowdDirector({ rng: mulberry32(1) });
  const calm = run(d, 0, 4, { tension: 0, phase: "play" }).levels;
  const hot = run(d, 4.25, 10, { tension: 1, phase: "play" }).levels;
  assert.ok(calm.excited < 0.01 && calm.bed > 0.25);
  assert.ok(hot.excited > 0.35, `excité ${hot.excited}`);
  assert.ok(hot.bed >= LEVELS.bed * 0.6 - 1e-9, "L1 toujours présent");
  const mid = createCrowdDirector({ rng: mulberry32(1) });
  const m = run(mid, 0, 8, { tension: 0.5, phase: "play" }).levels;
  assert.ok(m.excited > calm.excited && m.excited < hot.excited);
});

test("L3 → L4 : tir dangereux = montée ; sans suite, « aww » après 1,4 s ; arrêt = « ooh » sans « aww »", () => {
  const d = createCrowdDirector({ rng: mulberry32(2) });
  d.update({ tension: 0.6, phase: "play" }, 0);
  const sw = d.react("shot", { team: 1, strength: 0.9 }, 0);
  assert.deepEqual(ids(sw), ["swell"]);
  assert.equal(sw[0].side, 1, "montée côté supporters de l'équipe qui tire");
  assert.deepEqual(ids(d.tick(1.0).triggers), []);
  const aww = d.tick(1.5).triggers;
  assert.deepEqual(ids(aww), ["aww"]);
  assert.equal(aww[0].side, 1);
  // tir arrêté
  d.react("shot", { team: 0, strength: 0.8 }, 5);
  const ooh = d.react("save", {}, 5.6);
  assert.deepEqual(ids(ooh), ["ooh"]);
  assert.equal(ooh[0].side, -1, "« ooh » des supporters de l'équipe qui a tiré");
  const after = ids(run(d, 6, 9).out);
  assert.ok(!after.includes("aww"), "pas de « aww » après un arrêt");
  assert.ok(after.includes("applause"), "belle parade applaudie");
  // tir faible : pas de montée
  assert.deepEqual(ids(d.react("shot", { strength: 0.2 }, 20)), []);
});

test("L4 but : clameur dans la tribune de l'équipe qui marque, lit excité relevé puis retombée, traîne d'applaudissements", () => {
  const d = createCrowdDirector({ rng: mulberry32(3) });
  run(d, 0, 2, { tension: 0.2, phase: "play" });
  const before = d.levels(2.25);
  const g = d.react("goal", { team: 0 }, 2.5);
  assert.deepEqual(ids(g), ["roar"]);
  assert.equal(g[0].side, -1, "supporters domicile (x<0)");
  assert.ok(d.levels(3).excited > before.excited + 0.3, "explosion");
  // B7 : les mises à jour continues de la vue (à chaque image) ne coupent plus la clameur
  const held = run(d, 2.75, 4, { tension: 0.2, phase: "goal" });
  assert.ok(held.levels.excited > before.excited * 2.5, `clameur maintenue malgré les mises à jour (${held.levels.excited})`);
  const r = run(d, 4.25, 7, { tension: 0.2, phase: "goal" });
  assert.ok(ids([...held.out, ...r.out]).includes("applause"), "traîne d'applaudissements");
  assert.ok(d.levels(2.5 + TIMING.goalBoost + 1).excited < 0.2, "retombée");
  assert.deepEqual(ids(d.react("goal", { team: 1 }, 3)), [], "anti-doublon (deux chemins d'événements)");
});

test("L6 : faute → huées des supporters de l'équipe fautée ; temps de recharge ; sans équipe, tout le stade plus bas", () => {
  const d = createCrowdDirector({ rng: mulberry32(4) });
  const b = d.react("foul", { team: 1 }, 0);
  assert.deepEqual(ids(b), ["boo"]); assert.equal(b[0].side, 1);
  assert.deepEqual(ids(d.react("foul", { team: 1 }, 2)), [], "recharge 4 s");
  const any = d.react("foul", {}, 10);
  assert.equal(any[0].side, 0); assert.ok(any[0].gain < b[0].gain);
  assert.deepEqual(ids(d.react("whistles", { team: 0 }, 20)), ["whistles"]);
});

test("L7 : silence avant un penalty (lits à 10 %), relâché quand le tir part", () => {
  const d = createCrowdDirector({ rng: mulberry32(5) });
  const normal = run(d, 0, 3, { tension: 0.5, phase: "play" }).levels;
  const hushed = run(d, 3.25, 6, { tension: 0.5, phase: "setpiece", sp: "penalty" }).levels;
  assert.ok(d.state.hush);
  assert.ok(hushed.bed <= normal.bed * LEVELS.hush * 1.02 && hushed.excited <= normal.excited * LEVELS.hush * 1.02, JSON.stringify({ normal, hushed }));
  d.react("shot", { team: 0, strength: 1 }, 6.25);
  assert.equal(d.state.hush, false, "relâchement au tir");
  // relâchement aussi si la phase quitte le coup de pied arrêté
  d.react("hush", {}, 7); assert.ok(d.state.hush);
  d.update({ phase: "setpiece", sp: "freekick" }, 7.1); d.update({ phase: "play" }, 7.2);
  assert.equal(d.state.hush, false);
});

test("L5 : chants spontanés toutes les 40–90 s de jeu calme, jamais en audio réduit ; pression → applaudissements rythmés", () => {
  const d = createCrowdDirector({ rng: mulberry32(6) });
  const { out } = run(d, 0, 400, { tension: 0.3, attackTeam: 0, phase: "play" });
  const chants = out.filter(s => ["chant", "claps", "drum"].includes(s.id));
  assert.ok(chants.length >= 4 && chants.length <= 10, `${chants.length} chants en 400 s`);
  for (let i = 1; i < chants.length; i++) { const gap = chants[i].t - chants[i - 1].t; assert.ok(gap >= TIMING.chantMin - 0.3 && gap <= TIMING.chantMax + 0.3, `écart ${gap}`); }
  const r = createCrowdDirector({ rng: mulberry32(6), reduced: true });
  assert.equal(run(r, 0, 400, { tension: 0.3, phase: "play" }).out.length, 0, "audio réduit : pas de chants aléatoires");
  // pression soutenue de l'équipe 1
  const p = createCrowdDirector({ rng: mulberry32(7) });
  const pr = run(p, 0, 12, { tension: 0.9, attackTeam: 1, phase: "play" }).out.filter(s => s.id === "claps");
  assert.ok(pr.length >= 1 && pr[0].side === 1 && pr[0].t >= TIMING.pressureFor);
  // pendant un silence de penalty : rien
  const h = createCrowdDirector({ rng: mulberry32(6) });
  assert.equal(run(h, 0, 200, { tension: 0.3, phase: "setpiece", sp: "penalty" }).out.length, 0);
});

test("fin du match (B5) : applaudissements, murmure pendant la traîne, puis silence ; les mises à jour suivantes (écran de fin) sont ignorées ; begin() relance", () => {
  const d = createCrowdDirector({ rng: mulberry32(8) });
  run(d, 0, 3, { tension: 0.9, phase: "play" });
  const e = d.end(3.1);
  assert.deepEqual(ids(e), ["applause"]);
  assert.ok(d.state.ended);
  const after = run(d, 3.25, 3.1 + TIMING.endTail - 0.5, { tension: 1, phase: "play" });
  assert.equal(after.levels.excited, 0); assert.equal(after.levels.bed, LEVELS.murmur, "murmure pendant la traîne");
  assert.ok(after.levels.tau >= 1, "retombée lente (≈ 4 s)");
  assert.equal(d.quiet(3.1 + TIMING.endTail - 0.5), false);
  // la traîne écoulée : fondu au silence (la foule s'éteint sous l'écran de fin), puis lits arrêtables
  const fade = run(d, 3.1 + TIMING.endTail, 30, { tension: 1, phase: "play" });
  assert.deepEqual([fade.levels.bed, fade.levels.excited], [0, 0], "silence après la traîne");
  assert.ok(fade.levels.tau >= 1, "fondu, pas une coupure");
  assert.equal(d.quiet(3.1 + TIMING.endTail + TIMING.endFade - 0.1), false, "fondu en cours");
  assert.equal(d.quiet(3.1 + TIMING.endTail + TIMING.endFade), true, "fondu terminé : les lits peuvent s'arrêter");
  assert.deepEqual(ids([...after.out, ...fade.out]), [], "plus de chants ni de réactions de jeu");
  assert.deepEqual(ids(d.react("goal", { team: 0 }, 31)), []);
  assert.deepEqual(d.end(32), [], "fin idempotente");
  d.silence();
  assert.deepEqual(d.tick(33).levels, { bed: 0, excited: 0, tau: 0.6 });
  d.begin(40);
  assert.equal(d.state.ended, false);
  assert.equal(d.quiet(80), false, "nouveau match : plus « fini »");
  assert.ok(run(d, 40.25, 44, { tension: 0.9, phase: "play" }).levels.excited > 0.3);
  // la phase « ended » transmise par la vue déclenche aussi la fin
  const v = createCrowdDirector({ rng: mulberry32(9) });
  v.update({ phase: "ended" }, 1);
  assert.deepEqual(ids(v.tick(1.25).triggers), ["applause"]);
});

test("mises à jour périmées (vue figée, rapport du Manager) : les lits retombent au plancher puis reviennent", () => {
  const d = createCrowdDirector({ rng: mulberry32(10) });
  run(d, 0, 2, { tension: 0.8, phase: "play" });
  const stale = run(d, 2.25, 2 + TIMING.staleAfter + 1).levels;
  assert.equal(stale.bed, LEVELS.floor); assert.equal(stale.excited, 0);
  assert.ok(run(d, 7, 10, { tension: 0.8, phase: "play" }).levels.excited > 0.3);
});

test("entrées hostiles ou incomplètes : bornées, sans exception", () => {
  const d = createCrowdDirector({ rng: mulberry32(11) });
  d.update({ tension: 99, attackTeam: 7, phase: "<script>", sp: "corner" }, 0);
  assert.equal(d.state.target, 1); assert.equal(d.state.attackTeam, -1); assert.equal(d.state.phase, "kickoff"); assert.equal(d.state.sp, null);
  d.update({ tension: NaN }, 0.1); assert.equal(d.state.target, 0);
  assert.deepEqual(d.react("unknown", null ?? {}, 1), []);
  const s = d.react("applause", { strength: 50 }, 2);
  assert.ok(s[0].gain <= 1.5);
  const lv = d.tick(3).levels;
  assert.ok(Object.values(lv).every(Number.isFinite));
});

test("fin du match : un seul applaudissement quand le coup de sifflet final vient d'en déclencher un (pas d'empilement à +6 dB)", () => {
  const d = createCrowdDirector({ rng: mulberry32(9) });
  run(d, 0, 2, { tension: 0.5, phase: "play" });
  assert.deepEqual(ids(d.react("applause", { strength: 0.7 }, 2.1)), ["applause"], "façade : sifflet final → applaudissements");
  const e = d.end(2.2);
  assert.deepEqual(ids(e), [], "fin aussitôt après : pas de second applaudissement");
  assert.ok(d.state.ended, "la foule est bien en fin de match (murmure)");
  const f = createCrowdDirector({ rng: mulberry32(9) });
  run(f, 0, 2, { tension: 0.5, phase: "play" });
  assert.deepEqual(ids(f.end(2.1)), ["applause"], "sans applaudissement récent : la fin applaudit");
});

test("vue figée : plancher après 3 s sans mise à jour, silence complet après 12 s (écran de rapport) ; avant toute mise à jour : pas de silence", () => {
  const d = createCrowdDirector({ rng: mulberry32(10) });
  assert.equal(d.idle(5), false, "jamais mis à jour : pas « figé »");
  run(d, 0, 2, { tension: 0.4, phase: "play" });
  assert.equal(d.tick(2 + TIMING.staleAfter + 0.5).levels.bed, LEVELS.floor);
  assert.equal(d.idle(2 + TIMING.idleAfter - 0.5), false);
  const lv = d.tick(2 + TIMING.idleAfter + 0.5).levels;
  assert.equal(d.idle(2 + TIMING.idleAfter + 0.5), true);
  assert.deepEqual([lv.bed, lv.excited], [0, 0]);
  d.update({ tension: 0.4, phase: "play" }, 20);
  assert.equal(d.idle(20.25), false);
  assert.ok(d.tick(20.25).levels.bed > 0, "reprise");
  d.end(21);
  assert.equal(d.idle(60), false, "fin de match : murmure (géré par end)");
});
