// Chargeur paresseux de la banque d'échantillons (W-058 A3) : par paliers, au plus 3 téléchargements simultanés,
// dédupliqués, vérifiés (statut HTTP ET type : le repli HTML d'une application monopage n'est jamais décodé),
// décodés une fois (Map id → AudioBuffer[]). Toute erreur (réseau, hors ligne, CSP, décodage) marque l'identifiant
// « failed » : le moteur joue alors sa voix procédurale. Le jeu n'attend jamais un échantillon.
// Aucune dépendance au navigateur : fetch, décodage et URLs sont injectés (testable sous Node).
import { SAMPLES, tierIds } from "./manifest.js";

export const MAX_PARALLEL = 3;

// En-tête Content-Type acceptable pour un fichier audio (absent = toléré ; text/* et HTML refusés).
export function acceptableType(type) {
  if (!type) return true;
  const t = String(type).toLowerCase();
  return !t.startsWith("text/") && !t.includes("html") && !t.includes("json");
}

// data:…;base64,… → ArrayBuffer (Vite peut intégrer un très petit fichier ; fetch(data:) est bloqué par la CSP)
export function dataUrlToBuffer(url) {
  const m = /^data:([^,]*?)(;base64)?,(.*)$/s.exec(url || "");
  if (!m) return null;
  const bin = m[2] ? (typeof atob === "function" ? atob(m[3]) : Buffer.from(m[3], "base64").toString("binary")) : decodeURIComponent(m[3]);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i) & 255;
  return out.buffer;
}

/**
 * @param {{ urls: Record<string,string>, fetch?: Function, decode: (ab: ArrayBuffer, id: string) => Promise<any>,
 *           manifest?: object, rng?: () => number, onReady?: (id: string) => void, maxParallel?: number }} o
 */
export function createSampleBank(o) {
  const manifest = o.manifest || SAMPLES;
  const urls = o.urls || {};
  const doFetch = o.fetch || (typeof fetch === "function" ? (...a) => fetch(...a) : null);
  const rng = o.rng || Math.random;
  const maxParallel = Math.max(1, o.maxParallel || MAX_PARALLEL);
  const state = new Map();     // id → "loading" | "ready" | "failed"
  const buffers = new Map();   // id → AudioBuffer[]
  const lastPick = new Map();
  const queue = [];            // fichiers en attente { id, file }
  const pendingFiles = new Map(); // id → nombre de fichiers restants
  const listeners = new Set(o.onReady ? [o.onReady] : []);
  let active = 0, peak = 0, fetched = 0, bytes = 0;
  const loadedTiers = new Set();

  async function fetchOne(file) {
    const url = urls[file];
    if (!url) throw new Error("URL inconnue " + file);
    if (url.startsWith("data:")) return dataUrlToBuffer(url);
    if (!doFetch) throw new Error("fetch indisponible");
    const res = await doFetch(url, { credentials: "same-origin" });
    if (!res || !res.ok) throw new Error(`HTTP ${res && res.status}`);
    const type = res.headers && typeof res.headers.get === "function" ? res.headers.get("content-type") : null;
    if (!acceptableType(type)) throw new Error("type inattendu " + type);
    const ab = await res.arrayBuffer();
    fetched++; bytes += ab.byteLength || 0;
    return ab;
  }

  function settle(id) {
    const left = (pendingFiles.get(id) || 1) - 1;
    pendingFiles.set(id, left);
    if (left > 0) return;
    pendingFiles.delete(id);
    if ((buffers.get(id) || []).length) {
      state.set(id, "ready");
      for (const f of listeners) { try { f(id); } catch { /* abonné défaillant */ } }
    } else state.set(id, "failed");
  }

  function pump() {
    while (active < maxParallel && queue.length) {
      const job = queue.shift();
      active++; peak = Math.max(peak, active);
      Promise.resolve()
        .then(() => fetchOne(job.file))
        .then(ab => (ab ? o.decode(ab, job.id) : Promise.reject(new Error("vide"))))
        .then(buf => { if (buf && buf.length > 0) { const l = buffers.get(job.id) || []; l.push(buf); buffers.set(job.id, l); } })
        .catch(() => { /* fichier perdu : les autres variantes ou la synthèse prennent le relais */ })
        .finally(() => { active--; settle(job.id); pump(); });
    }
  }

  function loadIds(ids) {
    let n = 0;
    for (const id of ids) {
      const e = manifest[id];
      if (!e || e.kind === "stream" || state.has(id)) continue; // dédupliqué (en cours, prêt ou échoué)
      state.set(id, "loading");
      pendingFiles.set(id, e.files.length);
      for (const file of e.files) queue.push({ id, file });
      n++;
    }
    pump();
    return n;
  }

  return {
    // palier 1 | 2 | "ui" ; renvoie le nombre d'identifiants mis en file
    load(tier, opts = {}) { loadedTiers.add(tier); return loadIds(tierIds(tier, opts)); },
    loadIds,
    hasLoaded: tier => loadedTiers.has(tier),
    state: id => state.get(id) || "idle",
    ready: id => state.get(id) === "ready",
    // variante au hasard, sans répéter la précédente quand il y en a plusieurs
    get(id) {
      const l = buffers.get(id);
      if (!l || !l.length) return null;
      let i = Math.floor(rng() * l.length) % l.length;
      if (l.length > 1 && i === lastPick.get(id)) i = (i + 1) % l.length;
      lastPick.set(id, i);
      return l[i];
    },
    all: id => [...(buffers.get(id) || [])],
    // libère les sons décodés des paliers donnés (menus depuis longtemps) ; un nouveau load() les recharge (cache
    // HTTP immuable : pas de nouveau téléchargement). Les identifiants en cours de chargement sont conservés.
    evict(tiers = [1, 2]) {
      let n = 0;
      for (const [id, st] of [...state]) {
        if (st === "loading" || !tiers.includes(manifest[id]?.tier)) continue;
        state.delete(id); buffers.delete(id); lastPick.delete(id); n++;
      }
      for (const t of tiers) loadedTiers.delete(t);
      return n;
    },
    // octets PCM résidents (float32) des sons décodés
    bytes() { let b = 0; for (const l of buffers.values()) for (const x of l) b += (x.length || 0) * (x.numberOfChannels || 1) * 4; return b; },
    onReady(fn) { if (typeof fn !== "function") return () => {}; listeners.add(fn); return () => listeners.delete(fn); },
    stats() {
      const by = s => [...state.values()].filter(v => v === s).length;
      return { ready: by("ready"), failed: by("failed"), loading: by("loading"), queued: queue.length, active, peak, fetched, bytes, tiers: [...loadedTiers] };
    },
  };
}

// Début réel du son dans un tampon décodé (délai d'encodeur MP3 non retiré par certains décodeurs) : premier
// échantillon audible dans les 120 premières ms. Sert aux points de boucle des lits de foule (sans trou ni clic).
export function leadingSilence(buffer, threshold = 1e-4) {
  try {
    const d = buffer.getChannelData(0), sr = buffer.sampleRate || 48000, max = Math.min(d.length, Math.round(sr * 0.12));
    for (let i = 0; i < max; i++) if (Math.abs(d[i]) > threshold) return i / sr;
    return 0;
  } catch { return 0; }
}

// Points de boucle : [début audible, début + durée nominale], bornés au tampon.
export function loopPoints(buffer, loopDur) {
  const dur = buffer && buffer.duration > 0 ? buffer.duration : 0;
  const start = Math.min(leadingSilence(buffer), Math.max(0, dur - 0.05));
  const want = typeof loopDur === "number" && loopDur > 0 ? loopDur : dur - start;
  return { start, end: Math.min(dur, start + want) };
}
