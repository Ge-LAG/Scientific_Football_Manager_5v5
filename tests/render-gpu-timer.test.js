// W-057 A4 / A8 (revue de l'étape 5) : minutage GPU des images, sans WebGL — contexte WebGL2 factice dont les
// résultats de requête n'arrivent qu'au bout de `lat` images (GPU en retard, à-coup du pilote).
import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.WebGL2RenderingContext ??= class {};
const { createGpuTimer, MAX_PENDING, STALE_FRAMES } = await import("../src/three/render/gpuTimer.js");

// contexte factice : la requête terminée à l'image f vaut gpuMs(f) ms, disponible quand frame - f >= lat(frame)
function fakeGl({ lat, gpuMs = f => 10 + (f % 7), disjoint = () => false }) {
  const ext = { TIME_ELAPSED_EXT: 0x88bf, GPU_DISJOINT_EXT: 0x8fbb };
  const ended = new Map();
  let open = null, created = 0, deleted = 0;
  const gl = Object.assign(new globalThis.WebGL2RenderingContext(), {
    frame: 0, QUERY_RESULT_AVAILABLE: 0x8867, QUERY_RESULT: 0x8866,
    getExtension: n => (n === "EXT_disjoint_timer_query_webgl2" ? ext : null),
    createQuery: () => ({ id: ++created }),
    deleteQuery: () => { deleted++; },
    beginQuery: (_t, q) => { assert.equal(open, null, "une seule requête ouverte à la fois"); open = q; },
    endQuery: () => { ended.set(open, gl.frame); open = null; },
    getParameter: p => (p === ext.GPU_DISJOINT_EXT ? disjoint(gl.frame) : null),
    getQueryParameter(q, p) {
      const f = ended.get(q);
      if (p === gl.QUERY_RESULT_AVAILABLE) return f != null && gl.frame - f >= lat(gl.frame);
      return gpuMs(f) * 1e6;
    },
  });
  return { gl, renderer: { getContext: () => gl }, stats: () => ({ created, deleted }) };
}
// une image de jeu : début de mesure, rendu, fin de mesure ; renvoie la valeur lue par la qualité adaptative
function frames(t, gl, n, fn) { const seen = []; for (let i = 0; i < n; i++) { gl.frame++; t.begin(); t.end(); seen.push(t.last); fn?.(gl.frame); } return seen; }

test("résultats en retard de 1 à 10 images : la mesure suit le temps GPU (jamais figée)", () => {
  for (const lat of [1, 2, 3, MAX_PENDING, MAX_PENDING + 1, 6, 10]) {
    const { gl, renderer } = fakeGl({ lat: () => lat, gpuMs: f => 10 + (f % 7) });
    const t = createGpuTimer(renderer);
    assert.equal(t.available, true);
    const seen = frames(t, gl, 120);
    const tail = seen.slice(60);
    assert.ok(tail.every(v => v != null), `retard ${lat} : une mesure est disponible`);
    assert.ok(new Set(tail).size >= 5, `retard ${lat} : la mesure change (${[...new Set(tail)].join(",")})`);
    assert.ok(t.pending <= MAX_PENDING);
  }
});

test("retard qui passe de 2 à 5 images en cours de match : la mesure continue de suivre (bogue de l'étape 5)", () => {
  // avant correction : 4 requêtes en attente → plus de requête ouverte → plus de relevé → valeur figée à jamais
  const { gl, renderer } = fakeGl({ lat: f => (f < 20 ? 2 : 5), gpuMs: f => (f < 40 ? 8 : 18) });
  const t = createGpuTimer(renderer);
  const seen = frames(t, gl, 90);
  assert.equal(seen[30], 8);
  assert.equal(seen.at(-1), 18, "le GPU devenu plus lent est bien vu");
});

test("requête dont le résultat n'arrive jamais : abandonnée, les suivantes reprennent ; mesure périmée → null", () => {
  let stuck = true;
  const { gl, renderer } = fakeGl({ lat: f => (stuck ? 1e9 : 1), gpuMs: () => 12 });
  const t = createGpuTimer(renderer);
  const seen = frames(t, gl, STALE_FRAMES + 10);
  assert.ok(seen.every(v => v === null), "aucune mesure inventée");
  stuck = false;
  const after = frames(t, gl, STALE_FRAMES + 10);
  assert.equal(after.at(-1), 12, "les mesures reprennent");
  assert.ok(t.dropped >= 1, "les requêtes bloquées ont été abandonnées");
  // le GPU cesse de répondre : la dernière mesure n'est plus servie au-delà de STALE_FRAMES images
  stuck = true;
  const later = frames(t, gl, STALE_FRAMES + 5);
  assert.equal(later[0], 12);
  assert.equal(later.at(-1), null, "mesure périmée retirée (la qualité retombe sur le temps CPU)");
});

test("horloge GPU discontinue : mesures ignorées ; sans l'extension : null, sans erreur", () => {
  const { gl, renderer } = fakeGl({ lat: () => 1, gpuMs: () => 30, disjoint: () => true });
  const t = createGpuTimer(renderer);
  assert.ok(frames(t, gl, 20).every(v => v === null));
  const none = createGpuTimer({ getContext: () => ({}) });
  none.begin(); none.end();
  assert.equal(none.available, false);
  assert.equal(none.last, null);
  none.dispose();
});

test("libération : toutes les requêtes créées sont supprimées", () => {
  const { gl, renderer, stats } = fakeGl({ lat: () => 3 });
  const t = createGpuTimer(renderer);
  frames(t, gl, 30);
  t.dispose();
  const s = stats();
  assert.equal(s.deleted, s.created);
});
