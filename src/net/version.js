// Version de l'application côté client (W-064 A2) : numéro et commit figés au build (vite.config.js), comparés à ceux
// du serveur (welcome, /api/health). Deux situations affichent « Nouvelle version — recharger » :
//  - "outdated" : protocole différent — le jeu en ligne s'arrête proprement (plus de reconnexion) ;
//  - "update"   : autre build, même protocole — on peut continuer, mais recharger est conseillé (build de production).
import { PROTOCOL_VERSION } from "../../shared/protocol.js";

/* global __APP_VERSION__, __APP_COMMIT__, __APP_BUILT_AT__ */
export const APP_VERSION = typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "dev";
export const APP_COMMIT = typeof __APP_COMMIT__ !== "undefined" ? __APP_COMMIT__ : "unknown";
export const APP_BUILT_AT = typeof __APP_BUILT_AT__ !== "undefined" ? __APP_BUILT_AT__ : null;
const PROD = (() => { try { return !!import.meta.env?.PROD; } catch { return false; } })();

const SHA_RE = /^[0-9a-f]{7,40}$/i;
/** Libellé court : « 4.0.0 (2ee265a) ». */
export const versionLabel = (v = APP_VERSION, c = APP_COMMIT) => (SHA_RE.test(c || "") ? `${v} (${String(c).slice(0, 7)})` : v);

/** "outdated" | "update" | null selon le build annoncé par le serveur. */
export function compareBuild(server, client = { version: APP_VERSION, commit: APP_COMMIT, proto: PROTOCOL_VERSION }) {
  if (!server || typeof server !== "object") return null;
  if (server.outdated || (typeof server.proto === "number" && server.proto !== client.proto)) return "outdated";
  if (SHA_RE.test(server.commit || "") && SHA_RE.test(client.commit || "")) return String(server.commit).slice(0, 7).toLowerCase() === String(client.commit).slice(0, 7).toLowerCase() ? null : "update";
  if (typeof server.version === "string" && server.version && client.version !== "dev" && server.version !== client.version) return "update";
  return null;
}

// État observable (useSyncExternalStore) : instantané immuable, remplacé à chaque changement.
let state = { outdated: false, update: false, dismissed: false, server: null };
const subs = new Set();
export const getVersionState = () => state;
export const subscribeVersion = fn => { subs.add(fn); return () => subs.delete(fn); };
function set(patch) { state = { ...state, ...patch }; for (const f of [...subs]) { try { f(state); } catch { /* abonné défaillant */ } } }

/** Note le build du serveur ; `prod` : seul un build de production signale "update" (le serveur de dev a son propre build). */
export function noteServerBuild(server, { prod = PROD, client } = {}) {
  const r = compareBuild(server, client);
  if (r === "outdated" && !state.outdated) set({ outdated: true, server });
  else if (r === "update" && prod && !state.update && !state.dismissed && !state.outdated) set({ update: true, server });
  return r;
}
export function dismissUpdate() { if (state.update) set({ update: false, dismissed: true }); }
export function resetVersionState() { state = { outdated: false, update: false, dismissed: false, server: null }; } // tests
