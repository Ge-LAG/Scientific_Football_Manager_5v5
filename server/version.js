// Version de l'application (W-064 A2) : numéro de package.json + commit Git, figés au build du client (Vite écrit
// dist/version.json et injecte __APP_VERSION__ / __APP_COMMIT__) et relus par le serveur au démarrage.
// Exposés par /api/health et dans le message welcome, avec la version du protocole (shared/protocol.js).
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { PROTOCOL_VERSION } from "../shared/protocol.js";

const SHA_RE = /^[0-9a-f]{7,40}$/i;

/** Commit court : APP_COMMIT (ou SOURCE_COMMIT / GIT_COMMIT, ex. argument de build Docker), sinon `git rev-parse`. */
export function gitCommit(root, env = process.env) {
  const fromEnv = String(env.APP_COMMIT || env.SOURCE_COMMIT || env.GIT_COMMIT || "").trim();
  if (SHA_RE.test(fromEnv)) return fromEnv.slice(0, 10).toLowerCase();
  try {
    const out = execFileSync("git", ["rev-parse", "--short=10", "HEAD"], { cwd: root, timeout: 3000, stdio: ["ignore", "pipe", "ignore"], windowsHide: true }).toString().trim();
    return SHA_RE.test(out) ? out.toLowerCase() : null;
  } catch { return null; } // pas de dépôt Git (image Docker, archive) : commit inconnu
}

export function packageVersion(root) {
  try { const v = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version; return typeof v === "string" && v ? v : "0.0.0"; }
  catch { return "0.0.0"; }
}

/** Informations de build calculées maintenant (utilisées par Vite au build). */
export function buildInfo({ root, env = process.env, now = new Date() } = {}) {
  return { version: packageVersion(root), commit: gitCommit(root, env) || "unknown", builtAt: now.toISOString(), proto: PROTOCOL_VERSION };
}

/**
 * Informations du build servi : dist/version.json (écrit par Vite, donc identiques à celles du client servi) ;
 * à défaut (client non construit, développement), package.json et le commit courant.
 */
export function readBuildInfo({ root, distDir, env = process.env } = {}) {
  try {
    const v = JSON.parse(readFileSync(path.join(distDir, "version.json"), "utf8"));
    if (v && typeof v.version === "string") return { version: v.version, commit: typeof v.commit === "string" ? v.commit : "unknown", builtAt: typeof v.builtAt === "string" ? v.builtAt : null, proto: PROTOCOL_VERSION };
  } catch { /* pas de dist/version.json */ }
  return { version: packageVersion(root), commit: gitCommit(root, env) || "unknown", builtAt: null, proto: PROTOCOL_VERSION };
}
