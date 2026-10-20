// W-057 A4 / A8 : événements de match joués au temps de rendu (B4) et rejoués pendant le ralenti.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createEventTimeline, eventTime, REPLAY_TYPES } from "../src/three/render/eventTimeline.js";

const INTERP = 0.1; // retard d'interpolation de la vue

test("date d'un événement : pas exact de l'instantané porteur plutôt que ev.t arrondi au dixième", () => {
  assert.equal(eventTime({ t: 5.2 }, 5.233), 5.233);
  assert.equal(eventTime({ t: 5.2 }, undefined), 5.2);
  assert.equal(eventTime({}, 7.1), 7.1);
  assert.equal(eventTime({ t: 3 }, 9), 3, "instantané incohérent (rejoué, Manager) : ev.t");
});

test("B4 : l'effet part quand l'horloge de rendu atteint l'événement, pas à la réception", () => {
  const tl = createEventTimeline();
  // l'instantané de t = 10,033 s arrive avec un tir ; la vue affiche alors 10,033 − 0,1 s
  const shot = { id: 7, type: "SHOT", t: 10, slot: 3 };
  assert.equal(tl.push(shot, 10.033), true);
  assert.deepEqual(tl.due(10.033 - INTERP), [], "à la réception, l'image affichée précède encore la frappe");
  assert.deepEqual(tl.due(10.02), []);
  const fired = tl.due(10.04);
  assert.equal(fired.length, 1);
  assert.equal(fired[0].ev, shot);
  assert.equal(fired[0].late, false);
  assert.deepEqual(tl.due(10.5), [], "joué une seule fois");
});

test("ordre chronologique, doublons ignorés (même id, type, temps)", () => {
  const tl = createEventTimeline();
  tl.push({ id: 2, type: "TACKLE", t: 4.1 }, 4.133);
  tl.push({ id: 1, type: "SHOT", t: 4.0 }, 4.0);
  assert.equal(tl.push({ id: 1, type: "SHOT", t: 4.0 }, 4.0), false);
  assert.deepEqual(tl.due(5).map(e => e.ev.type), ["SHOT", "TACKLE"]);
});

test("très en retard (onglet masqué, horloge figée) : marqué « late » pour éviter une salve d'effets", () => {
  const tl = createEventTimeline({ staleAfter: 1 });
  tl.push({ id: 1, type: "BOUNCE", t: 2 }, 2);
  tl.push({ id: 2, type: "POST", t: 5.5 }, 5.5);
  const out = tl.due(6);
  assert.equal(out.find(e => e.ev.type === "BOUNCE").late, true);
  assert.equal(out.find(e => e.ev.type === "POST").late, false);
});

test("ralenti : les impacts de la séquence sont rejoués au temps du ralenti, pas le score ni les sifflets", () => {
  const tl = createEventTimeline();
  const evs = [
    { id: 1, type: "SKILL", t: 20.1, move: "roulette" }, { id: 2, type: "SHOT", t: 21.0 }, { id: 3, type: "POST", t: 21.4 },
    { id: 4, type: "FOUL", t: 21.5 }, { id: 5, type: "GOAL", t: 22.0, team: 0 }, { id: 6, type: "HALFTIME", t: 22.1 },
  ];
  for (const e of evs) tl.push(e, e.t);
  tl.due(30); // tout a été joué en direct
  // ralenti de 22 − 2,8 à 22 + 0,3 s, parcouru image par image
  const seen = [];
  let prev = 22 - 2.8;
  for (let rt = prev; rt <= 22.3 + 1e-9; rt += 0.05) { for (const e of tl.between(prev, rt)) seen.push(e.ev.type); prev = rt; }
  assert.deepEqual(seen, ["SKILL", "SHOT", "POST", "GOAL"]);
  assert.ok(!REPLAY_TYPES.has("FOUL") && !REPLAY_TYPES.has("HALFTIME"));
  // un second passage (ralenti relancé) rejoue à nouveau
  assert.equal(tl.between(19, 23).length, 4);
});

test("oubli des événements anciens déjà joués, remise à zéro au nouveau match", () => {
  const tl = createEventTimeline({ keep: 12 });
  tl.push({ id: 1, type: "SHOT", t: 1 }, 1);
  tl.push({ id: 2, type: "SHOT", t: 30 }, 30);
  tl.due(5);
  tl.trim(30);
  assert.equal(tl.size, 1, "le tir de t = 1 s est oublié (au-delà du tampon de ralenti)");
  assert.equal(tl.pending, 1, "le tir à venir est conservé");
  tl.reset();
  assert.equal(tl.size, 0);
  assert.equal(tl.push({ id: 1, type: "SHOT", t: 1 }, 1), true, "même id après une remise à zéro : nouveau match");
});
