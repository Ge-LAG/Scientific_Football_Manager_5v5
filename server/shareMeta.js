// Aperçus de partage (Open Graph / cartes X) : les robots qui affichent un lien partagé exigent des adresses absolues
// pour og:image et og:url, que le fichier index.html construit ne peut pas connaître (le domaine dépend du déploiement).
// Le serveur les complète à l'envoi de la page : adresse publique PUBLIC_URL si elle est définie (recommandé en
// production), sinon l'hôte de la requête, accepté seulement s'il a la forme d'un nom d'hôte (pas d'injection possible).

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

/**
 * Origine publique d'une requête : PUBLIC_URL d'abord ; sinon en-tête Host (forme de nom d'hôte obligatoire) et
 * protocole https si la connexion est chiffrée ou si le proxy l'indique (X-Forwarded-Proto, comme pour HSTS).
 */
export function publicOrigin(req, env = process.env) {
  const configured = originFromUrl(env.PUBLIC_URL);
  if (configured) return configured;
  const host = String(req?.headers?.host || "").trim();
  if (!host || host.length > 255 || !HOST_RE.test(host)) return null;
  const forwarded = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  const https = req.socket?.encrypted || (env.TRUST_PROXY !== "0" && forwarded === "https");
  return `${https ? "https" : "http"}://${host.toLowerCase()}`;
}

/** Rend absolus les chemins des balises de partage d'une page HTML (inchangée si l'origine est inconnue). */
export function absolutizeShareMeta(html, origin) {
  if (!origin) return html;
  return html.replace(META_RE, (_, a, rel, b) => a + origin + rel + b);
}
