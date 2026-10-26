// Configuration du serveur lue dans l'environnement : toutes les variables sont facultatives (valeurs par défaut sûres).
// Documentation : .env.example et deploy/HOSTINGER.md.
import { isIP } from "node:net";
import { parseLevel, parseFormat } from "./log.js";
import { RETENTION } from "../shared/retention.js";

const num = (v, def, { min = 0, max = Infinity } = {}) => {
  if (v == null || String(v).trim() === "") return def;
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : def;
};

// ── Proxy de confiance (W-064 B3) ─────────────────────────────────────────────────────────────────────────────
// X-Forwarded-For n'est lu que si la connexion vient d'un proxy de confiance ; sinon l'adresse retenue est celle de
// la connexion TCP. Exposé directement sur Internet, aucun client ne peut donc choisir son adresse (limiteurs et
// plafonds par IP contournables auparavant : l'en-tête était cru par défaut).
// TRUST_PROXY :
//   (vide, défaut) | loopback : seul un proxy sur la même machine (127.0.0.0/8, ::1) est cru — Nginx local ;
//   0 | false | off | none    : jamais (serveur exposé directement, ou Docker publié sans proxy) ;
//   private                   : proxy sur le réseau privé (10/8, 172.16/12, 192.168/16, fc00::/7, liens locaux) ;
//   1 | true | all            : n'importe quelle connexion (seulement si le port Node n'est joignable QUE par le proxy) ;
//   liste d'adresses          : « 172.17.0.1,10.0.0.5 » (proxys exacts).
// TRUST_PROXY_HOPS (défaut 1) : nombre de proxys de confiance enchaînés (2 = CDN puis Nginx).
const mapped = ip => (typeof ip === "string" && ip.startsWith("::ffff:") && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip);
export const isLoopback = ip => /^127\./.test(ip) || ip === "::1";
export const isPrivate = ip => isLoopback(ip) || /^10\./.test(ip) || /^192\.168\./.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip)
  || /^169\.254\./.test(ip) || /^f[cd][0-9a-f]{0,2}:/i.test(ip) || /^fe80:/i.test(ip);

export function parseTrustProxy(value) {
  const v = String(value ?? "").trim().toLowerCase();
  if (v === "" || v === "loopback" || v === "local") return { mode: "loopback" };
  if (["0", "false", "off", "no", "none"].includes(v)) return { mode: "none" };
  if (["1", "true", "on", "yes", "all"].includes(v)) return { mode: "all" };
  if (v === "private") return { mode: "private" };
  const list = v.split(",").map(s => mapped(s.trim())).filter(s => isIP(s));
  return list.length ? { mode: "list", list: new Set(list) } : { mode: "none" }; // valeur illisible : rien n'est cru
}

export function peerTrusted(trust, peer) {
  const ip = mapped(peer || "");
  switch (trust?.mode) {
    case "all": return true;
    case "loopback": return isLoopback(ip);
    case "private": return isPrivate(ip);
    case "list": return trust.list.has(ip);
    default: return false;
  }
}

/** Adresse du client : celle de la connexion, ou l'entrée de X-Forwarded-For posée par le dernier proxy de confiance. */
export function clientAddress(req, trust = { mode: "loopback" }, hops = 1) {
  const peer = mapped(req?.socket?.remoteAddress || "") || "unknown";
  const xff = req?.headers?.["x-forwarded-for"];
  if (!peerTrusted(trust, peer) || typeof xff !== "string" || !xff.trim()) return peer;
  // chaque proxy ajoute à droite l'adresse dont il a reçu la requête : avec N proxys de confiance, le client est la
  // N-ième entrée en partant de la droite (les entrées plus à gauche viennent du client et sont falsifiables)
  const parts = xff.split(",").map(s => s.trim()).filter(Boolean);
  const ip = mapped(parts[Math.max(0, parts.length - Math.max(1, hops))] || "");
  return isIP(ip) ? ip : peer;
}

// ── Clé des plafonds par adresse (correctif de revue) ─────────────────────────────────────────────────────────
// Un abonné IPv6 reçoit en général tout un /64 (2^64 adresses : box, VPS) : compter par adresse complète laissait
// un seul attaquant ouvrir 16 connexions et 16 salles PAR adresse, jusqu'à épuiser MAX_ROOMS et WS_MAX. Les
// plafonds (connexions, salles, limiteurs de l'API et des connexions aux comptes) comptent donc par préfixe IPv6
// (IPV6_PREFIX, défaut 64 ; 48 ou 56 si les abonnés de vos visiteurs reçoivent des blocs plus larges) ; une
// adresse IPv4 reste comptée seule. Le journal ne voit jamais l'adresse (étiquette salée, server/log.js).
/** Développe une adresse IPv6 en 8 groupes de 16 bits (null si ce n'est pas une adresse IPv6). */
export function ipv6Groups(ip) {
  if (isIP(ip) !== 6) return null;
  let s = String(ip).split("%")[0].toLowerCase(); // sans zone (fe80::1%eth0)
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(s); // forme mixte ::ffff:1.2.3.4, 64:ff9b::1.2.3.4
  if (v4) { const b = v4[1].split(".").map(Number); s = s.slice(0, -v4[1].length) + ((b[0] << 8) | b[1]).toString(16) + ":" + ((b[2] << 8) | b[3]).toString(16); }
  const [head, tail] = s.includes("::") ? s.split("::") : [s, null];
  const h = head ? head.split(":") : [], t = tail ? tail.split(":") : [];
  const groups = tail === null ? h : [...h, ...Array(8 - h.length - t.length).fill("0"), ...t];
  return groups.length === 8 ? groups.map(g => parseInt(g || "0", 16)) : null;
}
/** Clé de comptage d'une adresse : IPv4 telle quelle, IPv6 réduite à son préfixe (« 2001:db8:0:1::/64 »). */
export function limitKey(ip, prefix = 64) {
  const m = mapped(ip);
  const g = ipv6Groups(m);
  if (!g) return m;
  const bits = Math.min(128, Math.max(16, prefix | 0));
  const out = g.map((v, i) => { const keep = Math.max(0, Math.min(16, bits - i * 16)); return keep === 16 ? v : keep === 0 ? 0 : v & (0xffff << (16 - keep)) & 0xffff; });
  return out.map(v => v.toString(16)).join(":") + "/" + bits;
}

// ── Plafonds et limites (W-064 A3, configurables) ─────────────────────────────────────────────────────────────
export function loadConfig(env = process.env) {
  return {
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    proxyHops: num(env.TRUST_PROXY_HOPS, 1, { min: 1, max: 5 }),
    ipv6Prefix: num(env.IPV6_PREFIX, 64, { min: 16, max: 128 }), // plafonds par adresse : préfixe IPv6 compté comme une adresse
    healthToken: String(env.HEALTH_TOKEN ?? "").trim() || null,  // détail de /api/health hors de la machine (supervision)
    wsPerIp: num(env.WS_PER_IP, 16, { min: 1 }),          // sockets par adresse (soirée entre collègues derrière un NAT)
    wsTotal: num(env.WS_MAX, 3000, { min: 1 }),           // sockets au total
    maxRooms: num(env.MAX_ROOMS, 500, { min: 1 }),        // salles ouvertes au total
    roomsPerIp: num(env.MAX_ROOMS_PER_IP, 16, { min: 1 }), // salles vivantes créées depuis une même adresse (B7)
    apiPerMin: num(env.API_LIMIT_PER_MIN, 120, { min: 1 }),     // requêtes /api par minute et par adresse
    authPerMin: num(env.AUTH_LIMIT_PER_MIN, 10, { min: 1 }),    // inscriptions + connexions par minute et par adresse
    loginFails: num(env.LOGIN_FAIL_LIMIT, 10, { min: 1 }),      // échecs de connexion par pseudo avant blocage (B2)
    loginLockMs: num(env.LOGIN_LOCK_MINUTES, 15, { min: 1 }) * 60_000, // durée de la fenêtre de blocage
    // /api/health a sa propre limite (A3) : une supervision ou un onglet ouvert ne consomme plus la limite de l'API
    healthPerMin: num(env.HEALTH_LIMIT_PER_MIN, 600, { min: 1 }),
    healthWindowMs: num(env.HEALTH_WINDOW_S, 60, { min: 1, max: 3600 }) * 1000, // fenêtre des mesures de /api/health
    backupKeep: num(env.BACKUP_KEEP, RETENTION.backupDays, { min: 1 }), // copies quotidiennes conservées
    // copie faite avant une mise à jour du format des données : jours de conservation (0 = jamais effacée)
    migrationBackupDays: num(env.MIGRATION_BACKUP_DAYS, RETENTION.migrationBackupDays, { min: 0, max: 3650 }),
    logLevel: parseLevel(env.LOG_LEVEL),                        // debug | info | warn | error | fatal | silent
    logFormat: parseFormat(env.LOG_FORMAT),                     // json (une ligne JSON par événement) | pretty
  };
}
