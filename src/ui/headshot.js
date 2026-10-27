// Portraits 3D des cartes de scientifique (W-062 A5) : la tête de l'avatar est rendue hors écran UNE fois par
// apparence (scientifique + look + couleur de maillot), puis gardée en mémoire et dans IndexedDB (base
// « ll.headshots ») ; tant qu'aucun portrait n'existe — ou sans WebGL — la carte garde les initiales.
// Ce module est PUR et léger (clé, cache, file de rendu en série, stockage et moteur de rendu injectables) : le rendu
// Three.js se fait dans un WORKER (headshotWorker.js : OffscreenCanvas + WebGL, rien sur le fil principal — revue du
// lot : sous rendu logiciel, 6 à 8 s de tâches longues sur l'accueil, le roster et la draft quand il tournait sur la
// page) ; repli sur la page (headshotRenderer.js) seulement si le navigateur n'a pas WebGL dans les workers. Les deux
// sont chargés à la demande, hors du paquet initial.
import { sanitizeAppearance, APPEARANCE_FIELDS } from "../../shared/data/appearance.js";

export const HEADSHOT_VERSION = 1; // à incrémenter si le cadrage ou le modèle d'avatar change (anciens portraits ignorés)
export const HEADSHOT_SIZE = 320;  // px (carré) : net jusqu'à la carte L sur un écran 2×
export const HEADSHOT_DB = "ll.headshots";
export const HEADSHOT_MAX = 64;    // portraits gardés (mémoire et IndexedDB), les plus anciens partent d'abord

// FNV-1a 32 bits → base 36
const fnv = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };

/** Clé d'un portrait : version + scientifique + empreinte de l'apparence COMPLÈTE (validée) et de la couleur. */
export function headshotKey(charId, look, color = "") {
  const id = typeof charId === "string" ? charId.slice(0, 64) : "";
  const app = sanitizeAppearance(look, id);
  const c = typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : "";
  return `hs${HEADSHOT_VERSION}:${id}:${fnv(APPEARANCE_FIELDS.map(f => app[f]).join("|") + "|" + c)}`;
}

// laisse respirer la page entre deux rendus (le rendu d'un avatar prend quelques dizaines de ms)
const defaultIdle = () => new Promise(r => (typeof requestIdleCallback === "function" ? requestIdleCallback(() => r(), { timeout: 400 }) : setTimeout(r, 16)));

/**
 * Cache de portraits.
 *  store : { get(key) → Promise<url|null>, set(key, url) → Promise } (IndexedDB en vrai, Map dans les tests) ou null ;
 *  load  : () → Promise<{ renderHeadshot({ charId, look, color, size }) → Promise<url|null> }> (import dynamique) ;
 *  max   : portraits gardés en mémoire ; idle : attente avant chaque rendu.
 * request() dédoublonne les demandes simultanées d'une même clé, lit le stockage puis rend en SÉRIE (un seul contexte
 * WebGL, un rendu à la fois). Échec du chargement du moteur ou absence de WebGL : plus aucune tentative (initiales).
 */
export function createHeadshotCache({ store = null, load = null, max = HEADSHOT_MAX, idle = defaultIdle, size = HEADSHOT_SIZE } = {}) {
  const mem = new Map(), pending = new Map(), bad = new Set();
  let failed = !load, engine = null, chain = Promise.resolve(), renders = 0, storeHits = 0;
  const remember = (k, url) => { mem.delete(k); mem.set(k, url); while (mem.size > max) mem.delete(mem.keys().next().value); };
  const fromStore = async k => { try { const u = await store?.get(k); return typeof u === "string" && u.startsWith("data:image/") ? u : null; } catch { return null; } };
  async function render(job) {
    if (failed) return null;
    if (!engine) {
      try { engine = await load(); } catch { engine = null; }
      if (typeof engine?.renderHeadshot !== "function") { failed = true; return null; }
    }
    await idle();
    try { renders++; const u = await engine.renderHeadshot({ ...job, size }); return typeof u === "string" && u.startsWith("data:image/") ? u : null; }
    catch (e) { if (e?.code === "NO_WEBGL") failed = true; return null; }
  }
  function request({ charId, look = null, color = "" } = {}) {
    const key = headshotKey(charId, look, color);
    if (mem.has(key)) return Promise.resolve(mem.get(key));
    if (pending.has(key)) return pending.get(key);
    if (bad.has(key)) return Promise.resolve(null);
    const p = (async () => {
      const stored = await fromStore(key);
      if (stored) { storeHits++; remember(key, stored); return stored; }
      if (failed) return null;
      const run = chain.then(() => render({ charId, look, color }));
      chain = run.catch(() => null);
      const url = await run;
      if (!url) { bad.add(key); return null; }
      remember(key, url);
      try { await store?.set(key, url); } catch { /* stockage plein ou indisponible : la mémoire suffit */ }
      return url;
    })().finally(() => pending.delete(key));
    pending.set(key, p);
    return p;
  }
  return {
    key: headshotKey, request,
    /** Portrait déjà en mémoire (rendu synchrone, sans clignotement), sinon null. */
    peek: key => mem.get(key) || null,
    /** Portrait déjà connu (préchargé) : gardé en mémoire comme un rendu. */
    prime: (key, url) => { if (typeof key === "string" && typeof url === "string" && url.startsWith("data:image/")) remember(key, url); },
    stats: () => ({ memory: mem.size, renders, storeHits, failed }),
    get failed() { return failed; },
  };
}

// ── IndexedDB (navigateur) : { key, url, at } ; éviction des plus anciens au-delà de max ──
export function idbStore({ name = HEADSHOT_DB, max = HEADSHOT_MAX, idb = globalThis.indexedDB } = {}) {
  if (!idb || typeof idb.open !== "function") return null;
  let dbp = null;
  const open = () => (dbp ||= new Promise((res, rej) => {
    const r = idb.open(name, 1);
    r.onupgradeneeded = () => { const db = r.result; if (!db.objectStoreNames.contains("shots")) db.createObjectStore("shots", { keyPath: "key" }).createIndex("at", "at"); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); r.onblocked = () => rej(new Error("blocked"));
  }).catch(e => { dbp = null; throw e; }));
  const tx = async (mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => { const t = db.transaction("shots", mode); let out = null; fn(t.objectStore("shots"), v => { out = v; }); t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); });
  };
  return {
    get: key => tx("readonly", (s, done) => { const r = s.get(key); r.onsuccess = () => done(r.result?.url || null); }),
    set: (key, url) => tx("readwrite", s => {
      s.put({ key, url, at: Date.now() });
      const c = s.count();
      c.onsuccess = () => { let extra = c.result - max; if (extra <= 0) return; const cur = s.index("at").openCursor(); cur.onsuccess = () => { const k = cur.result; if (k && extra-- > 0) { k.delete(); k.continue(); } }; };
    }),
  };
}

// ── moteur de rendu dans un worker ──
const codeErr = code => Object.assign(new Error(code), { code });
/**
 * Moteur { renderHeadshot(job) → Promise<url|null>, ready(), release() } qui délègue le rendu à un worker.
 *  spawn : () → Worker (headshotWorker.js) ; probeMs / renderMs : délais de réponse ; releaseMs : fin du worker (mémoire
 *  et contexte WebGL rendus) après ce temps sans rendu, relancé à la demande suivante ; timers : injectables (tests).
 * ready() rejette (code NO_WEBGL, WORKER, TIMEOUT) si le worker ne sait pas rendre : l'appelant passe alors au repli.
 */
export function createWorkerEngine({ spawn, probeMs = 20000, renderMs = 20000, releaseMs = 8000, timers = { set: (f, ms) => setTimeout(f, ms), clear: h => clearTimeout(h) } } = {}) {
  let worker = null, alive = null, seq = 0, releaseTimer = 0;
  const waits = new Map();
  const kill = () => {
    if (worker) { try { worker.terminate(); } catch { /* déjà arrêté */ } }
    worker = null; alive = null;
    for (const w of waits.values()) { timers.clear(w.timer); w.reject(codeErr("WORKER")); }
    waits.clear();
  };
  const start = () => {
    worker = spawn();
    worker.onmessage = e => {
      const m = e?.data || {}, w = waits.get(m.id);
      if (!w) return;
      waits.delete(m.id); timers.clear(w.timer);
      if (m.error) w.reject(codeErr(String(m.error))); else w.resolve(m);
    };
    worker.onerror = ev => { ev?.preventDefault?.(); kill(); };
  };
  const call = (msg, ms) => new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = timers.set(() => { if (waits.delete(id)) { reject(codeErr("TIMEOUT")); kill(); } }, ms);
    waits.set(id, { resolve, reject, timer });
    try { worker.postMessage({ ...msg, id }); } catch { waits.delete(id); timers.clear(timer); reject(codeErr("WORKER")); }
  });
  const ready = () => {
    if (alive) return alive;
    try { start(); } catch { kill(); return Promise.reject(codeErr("WORKER")); }
    const p = call({ t: "probe" }, probeMs).then(() => true);
    alive = p;
    p.catch(() => { if (alive === p) kill(); });
    return p;
  };
  return {
    ready,
    async renderHeadshot(job) {
      timers.clear(releaseTimer);
      try {
        await ready();
        const m = await call({ t: "render", job }, renderMs);
        return typeof m.url === "string" ? m.url : null;
      } finally {
        releaseTimer = timers.set(kill, releaseMs);
      }
    },
    release: kill,
  };
}

/** Le navigateur peut-il essayer le rendu dans un worker ? (WebGL dans OffscreenCanvas : vérifié par la sonde) */
export const workerHeadshotsPossible = (g = globalThis) => typeof g.Worker === "function" && typeof g.OffscreenCanvas === "function";

/**
 * Chargement du moteur : worker si possible et si sa sonde répond (WebGL disponible dans le worker), sinon rendu sur la
 * page. spawn / fallback injectables (tests).
 */
export async function loadHeadshotEngine({ spawn, fallback, possible = workerHeadshotsPossible() } = {}) {
  if (possible && spawn) {
    const eng = createWorkerEngine({ spawn });
    try { await eng.ready(); return eng; } catch { eng.release(); /* pas de WebGL dans les workers : repli */ }
  }
  return fallback();
}

// ── instance de l'application (portraits partagés par toutes les cartes) ──
let shared = null;
export function headshots() {
  if (!shared) {
    shared = createHeadshotCache({
      store: idbStore(),
      load: () => loadHeadshotEngine({
        spawn: () => new Worker(new URL("./headshotWorker.js", import.meta.url), { type: "module" }),
        fallback: () => import("./headshotRenderer.js"),
      }),
    });
    // sonde de vérification (scripts/smoke-ui.mjs) : nombre de rendus et de lectures IndexedDB
    try { Object.defineProperty(globalThis, "__llHeadshots", { value: shared, configurable: true }); } catch { /* sans objet global */ }
  }
  return shared;
}
