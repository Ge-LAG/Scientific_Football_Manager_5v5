// Aperçus de partage (Open Graph / cartes X) : les robots qui affichent un lien partagé exigent des adresses absolues
// pour og:image et og:url, que le fichier index.html construit ne peut pas connaître (le domaine dépend du déploiement).
// Quand l'adresse publique PUBLIC_URL est configurée, le serveur envoie les pages de l'application (index.html : « / »,
// « /index.html » et les routes de l'application monopage) avec ces balises complétées. Sans PUBLIC_URL, rien n'est
// réécrit (chemins relatifs) : l'en-tête Host, fourni par le client, n'entre jamais dans la page envoyée (pas
// d'injection d'hôte ni d'empoisonnement d'un cache partagé).
//
// Ce module ne touche pas au service des fichiers statiques (serveStatic de server/index.js : flux, plages d'octets,
// ETag) : il répond lui-même aux seules pages HTML, avec un corps en mémoire (longueur exacte du texte réécrit, ETag
// calculé sur ce texte, pas de plages d'octets), et laisse tout le reste à serveStatic.
import { readFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";

import { parseTrustProxy, peerTrusted } from "./config.js";

const HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?::\d{1,5})?$/i;
// og:url, og:image (et variantes og:image:url / og:image:secure_url), twitter:image : contenu relatif « /… » seulement
const META_RE = /(<meta\s+(?:property|name)="(?:og:url|og:image(?::url|:secure_url)?|twitter:image)"\s+content=")(\/[^"]*)(")/g;

/** Origine publique validée (« https://exemple.fr ») depuis une valeur de configuration, sinon null. */
export function originFromUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const u = new URL(value.trim());
    return (u.protocol === "https:" || u.protocol === "http:") && HOST_RE.test(u.host) ? u.origin : null;
  } catch { return null; }
}

/** La requête est-elle arrivée en HTTPS ? Connexion chiffrée, ou X-Forwarded-Proto posé par un proxy de CONFIANCE
 *  (TRUST_PROXY, server/config.js — même règle que X-Forwarded-For ; un client direct ne peut pas l'imposer). */
export function viaHttps(req, trust = parseTrustProxy(process.env.TRUST_PROXY)) {
  if (req?.socket?.encrypted) return true;
  const forwarded = String(req?.headers?.["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  return forwarded === "https" && peerTrusted(trust, req?.socket?.remoteAddress);
}

/** Origine publique des aperçus de partage : PUBLIC_URL seulement (null sans configuration valide). */
export const publicOrigin = (env = process.env) => originFromUrl(env.PUBLIC_URL);

/** Rend absolus les chemins des balises de partage d'une page HTML (inchangée si l'origine est inconnue). */
export function absolutizeShareMeta(html, origin) {
  if (!origin) return html;
  return html.replace(META_RE, (_, a, rel, b) => a + origin + rel + b);
}

const pages = new Map(); // distDir → { mtimeMs, size, origin, body, etag } (index.html réécrit, relu s'il change)
const isFile = async f => { try { return (await stat(f)).isFile(); } catch { return false; } };

/**
 * Répond à une requête de page de l'application avec index.html aux balises de partage absolues.
 * → true si la réponse est envoyée ; false pour laisser la requête au service des fichiers statiques (PUBLIC_URL non
 * défini, méthode autre que GET/HEAD, fichier existant ou portant une extension, /assets/, chemin invalide ou hors du
 * dossier, application non construite).
 * headers : en-têtes de sécurité communs du serveur ; HSTS ajouté derrière un proxy https, comme pour serveStatic.
 */
export async function serveSharePage(req, res, distDir, headers = {}, env = process.env) {
  const origin = publicOrigin(env);
  if (!origin || (req.method !== "GET" && req.method !== "HEAD")) return false;
  let rel;
  try { rel = decodeURIComponent(new URL(req.url, "http://x").pathname); } catch { return false; }
  if (rel.includes("\0") || rel.startsWith("/assets/")) return false;
  if (rel !== "/" && rel !== "/index.html") {
    if (path.extname(rel)) return false; // icône, image, script… (ou fichier absent : 404 / repli de serveStatic)
    const file = path.normalize(path.join(distDir, rel));
    if (!file.startsWith(distDir + path.sep) || (await isFile(file))) return false;
  }
  const index = path.join(distDir, "index.html");
  let st;
  try { st = await stat(index); } catch { return false; } // non construit : message de serveStatic
  let page = pages.get(distDir);
  if (!page || page.mtimeMs !== st.mtimeMs || page.size !== st.size || page.origin !== origin) {
    const body = Buffer.from(absolutizeShareMeta(await readFile(index, "utf8"), origin));
    page = { mtimeMs: st.mtimeMs, size: st.size, origin, body, etag: `"${createHash("sha256").update(body).digest("base64url").slice(0, 32)}"` };
    pages.set(distDir, page);
  }
  const hsts = viaHttps(req, parseTrustProxy(env?.TRUST_PROXY)) ? { "strict-transport-security": "max-age=15552000" } : {}; // proxy de confiance seulement (W-064)
  const head = { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache", etag: page.etag, "accept-ranges": "none", ...headers, ...hsts };
  const inm = req.headers["if-none-match"];
  if (typeof inm === "string" && inm.split(",").some(t => { const v = t.trim(); return v === "*" || v.replace(/^W\//, "") === page.etag; })) {
    res.writeHead(304, head).end();
    return true;
  }
  res.writeHead(200, { ...head, "content-length": page.body.length });
  res.end(req.method === "HEAD" ? undefined : page.body);
  return true;
}
