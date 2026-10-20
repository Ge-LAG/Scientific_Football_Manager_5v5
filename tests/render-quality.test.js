// W-057 A4 / A8 : qualité adaptative sur le temps de travail des images (B10), sans WebGL.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createQualityManager, displayInterval } from "../src/three/render/quality.js";

// fait tourner le gestionnaire pendant `seconds` à `hz` images/s avec `work` ms de travail (CPU) par image
function run(qm, { seconds, hz, work, gpu = null, jitter = 0 }) {
  const n = Math.round(seconds * hz);
  for (let i = 0; i < n; i++) qm.sample(1 / hz * (1 + (i % 2 ? jitter : -jitter)), typeof work === "function" ? work(i) : work, gpu);
}
const watch = initial => { const changes = []; const qm = createQualityManager({ initial, onChange: s => changes.push(s) }); return { qm, changes }; };

test("intervalle d'affichage reconnu : 60, 30, 144 Hz ; images manquées → fréquence courante supérieure", () => {
  assert.ok(Math.abs(displayInterval(16.9) - 1000 / 60) < 1e-9);
  assert.ok(Math.abs(displayInterval(33.4) - 1000 / 30) < 1e-9);
  assert.ok(Math.abs(displayInterval(6.95) - 1000 / 144) < 1e-9);
  assert.ok(Math.abs(displayInterval(25) - 1000 / 50) < 1e-9, "40 i/s réguliers : écran ≥ 50 Hz, des images manquent");
});

test("B10 : écran plafonné à 30 Hz (économie d'énergie) et machine au repos → la qualité ne baisse pas", () => {
  const { qm, changes } = watch("high");
  run(qm, { seconds: 30, hz: 30, work: 6, jitter: 0.02 });
  assert.equal(qm.level, "high");
  assert.equal(qm.scale, 1);
  assert.equal(changes.length, 0);
  assert.ok(Math.abs(qm.stats.displayMs - 1000 / 30) < 0.5);
  assert.ok(qm.stats.load < 0.3);
});

test("travail CPU au-delà du budget à 60 Hz → baisse d'un niveau en ~2 s", () => {
  const { qm, changes } = watch("high");
  run(qm, { seconds: 4, hz: 60, work: 6 });
  assert.equal(changes.length, 0);
  run(qm, { seconds: 3.5, hz: 60, work: 17 }); // 17 ms > 0,9 × 16,7 ms
  assert.equal(changes.length, 1);
  assert.equal(changes[0].level, "medium"); assert.equal(changes[0].reason, "down");
});

test("images manquées par rapport à l'écran (GPU saturé, travail CPU faible) → baisse", () => {
  const { qm } = watch("high");
  run(qm, { seconds: 4, hz: 60, work: 5 });
  run(qm, { seconds: 3.5, hz: 40, work: 5 }); // l'écran sait faire 60 Hz, on n'en tient que 40
  assert.equal(qm.level, "medium");
});

test("cadence régulière hors fréquence d'écran dès le départ (40 i/s) → reconnue comme surcharge", () => {
  const { qm } = watch("medium");
  run(qm, { seconds: 3.5, hz: 40, work: 7 });
  assert.equal(qm.level, "low");
});

test("temps GPU mesuré au-delà du budget → baisse, même avec un CPU léger", () => {
  const { qm } = watch("ultra");
  run(qm, { seconds: 3.5, hz: 60, work: 4, gpu: 16.5 });
  assert.equal(qm.level, "high");
});

test("rendu très lent (logiciel) : on descend jusqu'à low puis on réduit la résolution", () => {
  const { qm } = watch("medium");
  run(qm, { seconds: 40, hz: 2, work: 480 });
  assert.equal(qm.level, "low");
  assert.equal(qm.scale, 0.6);
});

test("remontée prudente après une charge confortable, jamais au-dessus du plafond ; verrouillage", () => {
  const { qm, changes } = watch("high");
  run(qm, { seconds: 3, hz: 60, work: 18 });
  assert.equal(qm.level, "medium");
  run(qm, { seconds: 5, hz: 60, work: 4 });
  assert.equal(qm.level, "medium", "pas avant la fenêtre de remontée (allongée après un échec)");
  run(qm, { seconds: 20, hz: 60, work: 4 });
  assert.equal(qm.level, "high");
  run(qm, { seconds: 60, hz: 60, work: 3 });
  assert.equal(qm.level, "high", "plafond = choix du joueur");
  assert.deepEqual(changes.map(c => c.reason), ["down", "up"]);
  qm.lock("medium");
  run(qm, { seconds: 10, hz: 60, work: 30 });
  assert.equal(qm.level, "medium", "verrouillé : plus d'adaptation");
  qm.lock(null);
  run(qm, { seconds: 4, hz: 60, work: 30 });
  assert.equal(qm.level, "low");
});

// W-057 étape 4 : redimensionner le canevas efface son tampon. Appliqué depuis sample() (après le rendu), un
// changement de niveau ou d'échelle faisait présenter une image noire ; reporté en tête d'image, jamais.
test("changement de qualité reporté en tête d'image : aucune image présentée effacée, dernier état seul appliqué", async () => {
  const { createFrameDeferred } = await import("../src/three/render/quality.js");
  // modèle du canevas : rendre remplit le tampon, redimensionner (changement de niveau / d'échelle) le vide
  function loop(deferred) {
    const canvas = { buffer: null, applied: [] };
    const apply = s => { canvas.buffer = null; canvas.applied.push(s.level + "@" + s.scale); };
    const d = createFrameDeferred(apply);
    const qm = createQualityManager({ initial: "high", onChange: deferred ? s => d.push(s) : apply });
    let blank = 0;
    for (let i = 0; i < 60 * 25; i++) {
      d.flush();                                   // tête d'image
      canvas.buffer = "image " + i;                // rendu
      qm.sample(1 / 60, 30);                       // travail de 30 ms : la qualité descend jusqu'à l'échelle minimale
      if (canvas.buffer == null) blank++;          // ce que le compositeur affiche à la fin de la tâche
    }
    return { blank, applied: canvas.applied, level: qm.level, scale: qm.scale };
  }
  const before = loop(false), after = loop(true);
  assert.equal(before.blank, before.applied.length, "ancien ordre : une image noire par changement");
  assert.equal(before.applied.length, 5, "high → medium → low → échelles 0,85 / 0,72 / 0,6");
  assert.equal(after.blank, 0, "changements appliqués avant le rendu");
  assert.deepEqual(after.applied, before.applied, "mêmes changements, dans le même ordre");
  assert.deepEqual([after.level, after.scale], ["low", 0.6]);
  // plusieurs demandes entre deux images : seule la dernière est appliquée, une fois
  const got = []; const d = createFrameDeferred(s => got.push(s));
  assert.equal(d.flush(), false); d.push({ level: "medium", scale: 1 }); d.push({ level: "low", scale: 1 });
  assert.equal(d.pending, true); assert.equal(d.flush(), true); assert.equal(d.flush(), false);
  assert.deepEqual(got, [{ level: "low", scale: 1 }]);
});

// ── Revue de l'étape 5 : écrans à haute fréquence et GPU saturé dès le départ ──
// Intervalles réels d'un affichage synchronisé à `hz` : chaque image est présentée à la synchro suivant son échéance
// (horodatages de requestAnimationFrame calés sur la synchro verticale), cadence moyenne `fps`.
function vsyncRun(qm, { seconds, hz, fps, work, gpu = null }) {
  const P = 1000 / hz, n = Math.round(seconds * fps);
  let prev = 0;
  for (let i = 1; i <= n; i++) {
    const t = Math.ceil((i * 1000) / fps / P - 1e-9) * P;
    qm.sample((t - prev) / 1000, work, gpu); prev = t;
  }
}

test("écrans 120 / 144 / 165 / 240 Hz : 60 à 100 i/s avec peu de travail restent en qualité maximale", () => {
  for (const hz of [120, 144, 165, 240]) {
    for (const fps of [60, 100]) {
      const { qm, changes } = watch("high");
      vsyncRun(qm, { seconds: 5, hz, fps: hz, work: 4 });         // menu léger : l'écran est appris
      vsyncRun(qm, { seconds: 30, hz, fps, work: 6 });            // match : 60 ou 100 i/s, 6 ms de travail
      assert.deepEqual([qm.level, qm.scale, changes.length], ["high", 1, 0], `${hz} Hz à ${fps} i/s : ${JSON.stringify(qm.stats)}`);
      assert.ok(qm.stats.pacing <= 1.02 && qm.stats.load < 0.5);
    }
  }
});

test("écran 144 Hz, GPU saturé à 40 i/s (travail CPU faible) → baisse ; puis remontée quand la cadence revient", () => {
  const { qm } = watch("high");
  vsyncRun(qm, { seconds: 5, hz: 144, fps: 144, work: 4 });
  vsyncRun(qm, { seconds: 3, hz: 144, fps: 40, work: 5 });
  assert.equal(qm.level, "medium");
  vsyncRun(qm, { seconds: 40, hz: 144, fps: 90, work: 5 });
  assert.equal(qm.level, "high");
});

test("GPU saturé dès le départ sur un écran 60 Hz, sans minutage GPU : 28, 35 ou 45 i/s → baisse", () => {
  // avant correction : le plus court intervalle moyen faisait passer l'écran pour un 30 / 50 Hz → jamais de baisse
  for (const fps of [28, 35, 45]) {
    const real = watch("high");
    vsyncRun(real.qm, { seconds: 4, hz: 60, fps, work: 8 });      // intervalles 33/50 ms ou 17/33 ms
    assert.notEqual(real.qm.level, "high", `${fps} i/s calés sur la synchro 60 Hz : ${JSON.stringify(real.qm.stats)}`);
    assert.equal(real.qm.stats.slowDisplay, false);
    const regular = watch("high");
    run(regular.qm, { seconds: 4, hz: fps, work: 8 });            // cadence régulière (horodatages non calés)
    assert.notEqual(regular.qm.level, "high", `${fps} i/s réguliers`);
  }
});

test("B10 conservé : écran réellement lent (30 Hz avec images parfois manquées, 50 Hz) et machine au repos → aucune baisse", () => {
  const thirty = watch("high");
  // 30 Hz : intervalles de 33 ms, une image manquée (67 ms) toutes les 3 s
  for (let i = 0; i < 40 * 30; i++) thirty.qm.sample(i % 90 === 89 ? 2 / 30 : 1 / 30, 7);
  assert.deepEqual([thirty.qm.level, thirty.qm.scale, thirty.changes.length], ["high", 1, 0]);
  assert.equal(thirty.qm.stats.slowDisplay, true);
  const fifty = watch("high");
  vsyncRun(fifty.qm, { seconds: 40, hz: 50, fps: 50, work: 6 });
  assert.deepEqual([fifty.qm.level, fifty.changes.length], ["high", 0]);
  assert.ok(Math.abs(fifty.qm.stats.budgetMs - 20) < 0.01);
});

test("cas ambigu restant (documenté) : verrouillé à exactement 30 i/s sur 60 Hz ressemble à un écran 30 Hz ; le minutage GPU tranche", () => {
  const blind = watch("high");
  vsyncRun(blind.qm, { seconds: 10, hz: 60, fps: 30, work: 5 });
  assert.equal(blind.qm.level, "high", "sans minutage GPU : indiscernable d'un écran 30 Hz");
  const timed = watch("high");
  vsyncRun(timed.qm, { seconds: 4, hz: 60, fps: 30, work: 5, gpu: 31 });
  assert.equal(timed.qm.level, "medium", "temps GPU proche de l'intervalle : baisse");
});

test("mise en route : un pic de GPU au coup d'envoi (pendant warmup) ne fait pas baisser la qualité pour tout le match", () => {
  const spike = warmup => {
    const changes = []; const qm = createQualityManager({ initial: "high", warmup, onChange: s => changes.push(s) });
    run(qm, { seconds: 2, hz: 30, work: 6, gpu: 32 });   // envois de textures, environnement : 2 s lourdes
    run(qm, { seconds: 30, hz: 60, work: 6, gpu: 10 });  // ensuite : charge 0,6, confortable mais sans grande marge
    return { level: qm.level, changes: changes.length };
  };
  assert.deepEqual(spike(2.5), { level: "high", changes: 0 }, "mise en route ignorée : niveau conservé");
  assert.equal(spike(0.8).level, "medium", "sans mise en route : baisse au départ, jamais rattrapée (charge 0,6 > 0,55)");
});
