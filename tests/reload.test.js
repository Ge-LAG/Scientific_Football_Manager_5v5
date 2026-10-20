// W-058 A4 : rechargement après un morceau JS disparu (nouvelle version déployée). Le serveur répond 404 pour un
// fichier manquant sous /assets/ : l'import dynamique échoue par une erreur réseau, reconnue comme avant l'erreur
// de type MIME ; rechargement au plus une fois par minute (aucune boucle), autres erreurs relancées.
import { test } from "node:test";
import assert from "node:assert/strict";
import { reloadOnChunkError, isChunkError, claimReload, RELOAD_KEY, RELOAD_COOLDOWN_MS } from "../src/net/reload.js";

function memStorage(init = {}) { const m = new Map(Object.entries(init)); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m }; }

test("erreurs de morceau reconnues (Chrome, Firefox, Safari, Vite) ; bogue ordinaire non", () => {
  for (const m of ["Failed to fetch dynamically imported module: http://x/assets/a.js", "Importing a module script failed.", "error loading dynamically imported module: http://x/assets/a.js", "Unable to preload CSS for /assets/a.css", "Expected a JavaScript module script but the server responded with a MIME type of \"text/html\""]) assert.equal(isChunkError(new Error(m)), true, m);
  // une TypeError quelconque est un bogue du module (évaluation), pas un morceau manquant
  assert.equal(isChunkError(new TypeError("Cannot read properties of undefined (reading 'x')")), false);
  assert.equal(isChunkError(new TypeError("Failed to fetch")), false, "fetch() d'une API en échec : pas un morceau JS");
  assert.equal(isChunkError(new TypeError("Failed to fetch dynamically imported module: http://x/assets/b.js")), true);
  assert.equal(isChunkError(Object.assign(new Error("y"), { name: "ChunkLoadError" })), true);
  assert.equal(isChunkError(new RangeError("index hors limites")), false);
  assert.equal(isChunkError(null), false);
});

test("rechargement : une fois, puis plus pendant une minute ; de nouveau ensuite (déploiement suivant)", () => {
  const storage = memStorage(), reloads = [];
  const location = { reload: () => reloads.push(1) };
  let now = 1_000_000;
  const err = new TypeError("Failed to fetch dynamically imported module");
  const p = reloadOnChunkError(err, { storage, location, now: () => now });
  assert.ok(p instanceof Promise, "rien n'est rendu pendant le rechargement");
  assert.equal(reloads.length, 1);
  assert.equal(storage.getItem(RELOAD_KEY), String(now));
  now += 5000;
  assert.throws(() => reloadOnChunkError(err, { storage, location, now: () => now }), TypeError, "dans la minute : erreur relancée (pas de boucle)");
  assert.equal(reloads.length, 1);
  now += RELOAD_COOLDOWN_MS;
  reloadOnChunkError(err, { storage, location, now: () => now });
  assert.equal(reloads.length, 2);
});

test("autre erreur relancée sans recharger ; stockage indisponible : relancée (aucune boucle possible)", () => {
  const reloads = [];
  const location = { reload: () => reloads.push(1) };
  assert.throws(() => reloadOnChunkError(new RangeError("bogue"), { storage: memStorage(), location }), RangeError);
  const broken = { getItem() { throw new Error("SecurityError"); }, setItem() { throw new Error("SecurityError"); } };
  assert.throws(() => reloadOnChunkError(new TypeError("Failed to fetch dynamically imported module"), { storage: broken, location }), TypeError);
  assert.throws(() => reloadOnChunkError(new TypeError("x"), { storage: null, location }), TypeError);
  assert.equal(reloads.length, 0);
});

test("ancienne valeur « 1 » (versions précédentes) : un nouveau rechargement est permis", () => {
  const s = memStorage({ [RELOAD_KEY]: "1" });
  assert.equal(claimReload(s, 5_000_000), true);
  assert.equal(claimReload(s, 5_000_001), false);
});

test("bogue dans un module chargé à la demande (TypeError à l'évaluation) : relancé, aucun rechargement", () => {
  const storage = memStorage(), reloads = [];
  const location = { reload: () => reloads.push(1) };
  const bug = new TypeError("x is not a function");
  for (let i = 0; i < 3; i++) assert.throws(() => reloadOnChunkError(bug, { storage, location, now: () => 1e6 + i * RELOAD_COOLDOWN_MS * 2 }), TypeError);
  assert.equal(reloads.length, 0);
  assert.equal(storage.getItem(RELOAD_KEY), null, "rien de noté");
});
