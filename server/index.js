// Serveur Pro Scientific Soccer : fichiers statiques (dist/), API REST (/api) et temps réel WebSocket (/ws) sur un seul port.
// Conçu pour Hostinger (application Node.js) ou un VPS derrière un proxy.
import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes, createHash } from "node:crypto";
import { brotliCompressSync, gzipSync, constants as zc } from "node:zlib";
import { WebSocketServer } from "ws";
import { openDb, publicUser } from "./db.js";
import { createAuth } from "./auth.js";
import { createApi, reportResults, clientIp } from "./api.js";
import { Lobby } from "../shared/lobby.js";
import { BRAND } from "../shared/brand.js";
import { PROTOCOL_VERSION, MAX_FRAME_BYTES, frameLimit, guestPseudo } from "../shared/protocol.js";
import { publicOrigin, absolutizeShareMeta, viaHttps, serveSharePage } from "./shareMeta.js";
import { loadConfig } from "./config.js";
import { readBuildInfo } from "./version.js";
import { createLogger, bridgeConsole, createIpTagger } from "./log.js";
import { createRuntimeMonitor, memorySnapshot, slowLoop } from "./health.js";
import { acceptedEncodings, isCompressible, MIN_COMPRESS_BYTES } from "./compress.js";
import { createIngress } from "./ingress.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif", ".gif": "image/gif", ".ico": "image/x-icon",
  ".woff2": "font/woff2", ".woff": "font/woff", ".txt": "text/plain; charset=utf-8", ".md": "text/markdown; charset=utf-8", ".webmanifest": "application/manifest+json", ".wasm": "application/wasm",
  // audio et médias (W-058 : échantillons CC0, musique diffusée ; sans type correct + nosniff, Safari refuse de les lire)
  ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".oga": "audio/ogg", ".opus": "audio/ogg", ".webm": "audio/webm", ".m4a": "audio/mp4", ".mp4": "video/mp4", ".wav": "audio/wav", ".flac": "audio/flac",
};

// En-tête Range (RFC 9110) pour un fichier de `size` octets : null = ignorer (réponse 200 complète : absent, autre
// unité, plusieurs plages, syntaxe invalide), "unsatisfiable" = 416, sinon { start, end } inclusifs.
export function parseRange(header, size) {
  if (typeof header !== "string") return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === "" && m[2] === "")) return null;
  if (m[1] === "") { // suffixe : les n derniers octets
    const n = Number(m[2]);
    if (!Number.isSafeInteger(n)) return null;
    if (n === 0 || size === 0) return "unsatisfiable";
    return { start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(m[1]), last = m[2] === "" ? Infinity : Number(m[2]);
  if (!Number.isSafeInteger(start) || (last !== Infinity && !Number.isSafeInteger(last)) || last < start) return null;
  if (start >= size) return "unsatisfiable";
  return { start, end: Math.min(last, size - 1) };
}
const etagOf = st => `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
// If-Range : absent → la plage s'applique ; étiquette d'entité (faible ou forte) → jamais (nos ETag sont faibles et la
// comparaison doit être forte) ; date HTTP → seulement si elle est identique à Last-Modified.
export function ifRangeAllows(header, lastModified) {
  if (header == null || header === "") return true;
  const v = String(header).trim();
  if (/^(W\/)?"/.test(v)) return false;
  return v === lastModified;
}
// En-têtes de sécurité complémentaires (W-064 A3), envoyés avec chaque fichier et chaque page :
//  - Permissions-Policy : aucune fonction sensible du navigateur n'est utilisée (caméra, micro, position, capteurs,
//    paiement, USB) ; plein écran (vue Stade) et lecture audio restent permis au site lui-même ; la manette n'est pas
//    restreinte ;
//  - Cross-Origin-Opener-Policy : la fenêtre du jeu n'est jamais partagée avec une fenêtre d'une autre origine.
// (La Content-Security-Policy ci-dessous n'autorise que les polices et feuilles de style du site : polices auto-hébergées, W-062.)
export const POLICY_HEADERS = {
  "permissions-policy": "accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=(), fullscreen=(self), autoplay=(self)",
  "cross-origin-opener-policy": "same-origin",
};
// Validation conditionnelle : If-None-Match prime ; sinon If-Modified-Since (à la seconde près, RFC 9110 §13.1.3).
export function notModified(headers, etag, mtimeMs) {
  if (headers["if-none-match"] != null) return etagMatch(headers["if-none-match"], etag);
  const ims = headers["if-modified-since"];
  if (typeof ims !== "string") return false;
  const t = Date.parse(ims);
  return Number.isFinite(t) && Math.floor(mtimeMs / 1000) <= Math.floor(t / 1000);
}
const etagMatch = (header, etag) => typeof header === "string" && header.split(",").some(t => { const v = t.trim(); return v === "*" || v.replace(/^W\//, "") === etag.replace(/^W\//, ""); });
const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "SAMEORIGIN",
  // polices auto-hébergées (W-062) : plus aucun domaine Google Fonts ; ws:/wss: autorisés pour le temps réel en ligne
  "content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'",
};

// Pages HTML : transformées à chaque requête avant l'envoi — la marque (W-061) y rend absolues les balises de partage
// og:url / og:image selon l'origine publique de la requête (server/shareMeta.js). Le corps envoyé dépend donc de la
// requête : serveHtml calcule longueur et ETag sur ce corps et ne sert jamais de plage d'octets (audio W-058 A4).
export const identityHtml = html => html;
export const shareMetaHtml = html => absolutizeShareMeta(html, publicOrigin()); // PUBLIC_URL seulement (jamais l'en-tête Host)
// HSTS seulement si la requête est arrivée en HTTPS : connexion chiffrée ou X-Forwarded-Proto d'un proxy de confiance
const hstsFor = (req, trust) => (viaHttps(req, trust) ? { "strict-transport-security": "max-age=15552000" } : {});

// Contre-pression WebSocket (B4) : un client qui lit trop lentement faisait gonfler sans limite la mémoire tampon du
// serveur (instantanés à 20 Hz, listes de salles). Au-delà de `soft` octets en attente, les messages remplaçables
// (instantanés SANS événement, listes, pong, emotes) sont sautés — le suivant les remplace ; au-delà de `hard`, la
// connexion est coupée (le client se reconnecte et reprend sa place).
export const SOFT_BUFFER_BYTES = 256 * 1024, HARD_BUFFER_BYTES = 2 * 1024 * 1024;
export const HTML_COMPRESS_BURST = 8, HTML_COMPRESS_EVERY_MS = 1250; // compressions HTML hors cache : 8 d'affilée, puis ~0,8/s
export function skippable(msg) {
  switch (msg?.t) {
    case "a.snap": return !msg.ev?.length;
    case "m.snap": return !msg.ev?.length && !msg.aev?.length;
    case "room.list": case "pong": case "emote": return true;
    default: return false;
  }
}
export function makeSender(ws, serialize = JSON.stringify, { soft = SOFT_BUFFER_BYTES, hard = HARD_BUFFER_BYTES, onDrop } = {}) {
  return msg => {
    if (ws.readyState !== 1) return false;
    const buffered = ws.bufferedAmount || 0;
    if (buffered > hard) { onDrop?.("terminate"); ws.terminate(); return false; }
    if (buffered > soft && skippable(msg)) { onDrop?.("skip"); return false; }
    ws.send(serialize(msg));
    return true;
  };
}

// options : config (server/config.js, lue dans l'environnement par défaut), build (version servie : dist/version.json),
// htmlCompress ({ burst, everyMs } : budget des compressions HTML hors cache ; tests),
// logger (journal JSON, server/log.js ; par défaut selon LOG_LEVEL / LOG_FORMAT), log(texte) (facultatif : reçoit
// l'annonce de démarrage en clair ET les lignes du journal — tests, outils), dbOptions (options d'openDb)
export async function createServer({ port = 8787, host = "0.0.0.0", dataFile = path.join(ROOT, "data", "lableague.json"), distDir = path.join(ROOT, "dist"), log = null, logger = null, htmlTransform = shareMetaHtml, config = loadConfig(), build = readBuildInfo({ root: ROOT, distDir }), dbOptions = {}, htmlCompress = {} } = {}) {
  const L = logger || createLogger({ level: config.logLevel, format: config.logFormat, ...(typeof log === "function" ? { write: line => log(line.replace(/\n$/, "")) } : {}) });
  const db = await openDb(dataFile, { logger: L.child({ component: "db" }), backupKeep: config.backupKeep, migrationBackupDays: config.migrationBackupDays, ...dbOptions });
  const auth = createAuth(db);
  const lobby = new Lobby({ onResults: entries => reportResults(db, entries), maxRooms: config.maxRooms, maxRoomsPerOwner: config.roomsPerIp });
  const monitor = createRuntimeMonitor({ windowMs: config.healthWindowMs || 60_000, onWindow: w => { if (slowLoop(w)) L.warn("boucle d'événements ralentie (serveur saturé ou machine surchargée)", { ...w.loop, cpuPct: w.cpuPct, elu: w.elu, windowS: w.windowS, rooms: lobby.rooms.size }); } });
  const errors = { uncaught: 0, rejections: 0, http5xx: 0 }; // compteurs exposés par /api/health
  const httpStats = { htmlUncompressed: 0 }; // pages HTML envoyées sans compression (budget de compression épuisé)
  const ipTag = createIpTagger();
  // mesures ajoutées à /api/health (A3) : boucle d'événements, CPU, mémoire, salles par mode, temps réel, erreurs
  const healthInfo = () => {
    const roomsDetail = { manager: 0, arena: 0, playing: 0 };
    for (const r of lobby.rooms.values()) { if (r.closed) continue; roomsDetail[r.mode] = (roomsDetail[r.mode] || 0) + 1; if (r.phase === "playing") roomsDetail.playing++; }
    const rt = monitor.snapshot();
    return { roomsDetail, loop: rt.loop, elu: rt.elu, cpuPct: rt.cpuPct, windowS: rt.windowS, memory: memorySnapshot(), ws: { clients: wss.clients.size, ...stats }, http: { ...httpStats }, errors: { ...errors } };
  };
  const api = createApi({ db, auth, getRooms: () => lobby.publicRooms(), getOnline: () => lobby.clients.size, config, build, onSessionsRevoked: id => revokeUser(id), logger: L.child({ component: "api" }), healthInfo });

  const fileStat = async f => { try { return await stat(f); } catch { return null; } };
  // Fichiers statiques : types MIME (audio compris), plages d'octets (206/416, lecture des médias et reprise),
  // validation (ETag faible → 304), 404 pour un fichier manquant sous /assets/ (jamais l'index HTML : un morceau
  // JS d'une ancienne version ou un échantillon audio absent doit échouer franchement), sinon application monopage.
  // Les pages .html ne passent PAS par ce chemin en flux (corps transformé par requête : serveHtml ci-dessous).
  async function serveStatic(req, res) {
    let url;
    try { url = new URL(req.url, "http://x"); } catch { res.writeHead(400).end(); return; } // cible illisible (« //[ ») : 400, jamais 500 (B6)
    let rel;
    try { rel = decodeURIComponent(url.pathname); } catch { res.writeHead(400).end(); return; }
    if (rel.includes("\0")) { res.writeHead(400).end(); return; }
    let file = path.normalize(path.join(distDir, rel));
    if (file !== distDir && !file.startsWith(distDir + path.sep)) { res.writeHead(403).end(); return; }
    const hsts = hstsFor(req, config.trustProxy);
    let st = await fileStat(file);
    if (st && st.isDirectory()) { file = path.join(file, "index.html"); st = await fileStat(file); }
    if (!st || !st.isFile()) {
      if (rel.startsWith("/assets/")) {
        res.writeHead(404, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", ...SECURITY_HEADERS, ...hsts }).end("Fichier introuvable.");
        return;
      }
      file = path.join(distDir, "index.html"); // application monopage
      st = await fileStat(file);
      if (!st || !st.isFile()) { res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("Client non construit : lancez « npm run build »."); return; }
    }
    const ext = path.extname(file).toLowerCase();
    if (ext === ".html") { await serveHtml(req, res, file, hsts); return; }
    const immutable = file.includes(`${path.sep}assets${path.sep}`);
    const negotiable = isCompressible(ext);
    // A3 : variante précompressée (.br / .gz) si le client l'accepte ET ne demande pas de plage (une plage porte
    // toujours sur les octets d'origine, chemin ci-dessous inchangé)
    if (negotiable && req.headers.range == null && await serveEncoded(req, res, file, st, ext, immutable, hsts)) return;
    const etag = etagOf(st);
    const head = {
      "content-type": MIME[ext] || "application/octet-stream", "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
      "accept-ranges": "bytes", etag, "last-modified": new Date(st.mtimeMs).toUTCString(), ...(negotiable ? { vary: "accept-encoding" } : {}), ...SECURITY_HEADERS, ...POLICY_HEADERS, ...hsts,
    };
    if (notModified(req.headers, etag, st.mtimeMs)) { res.writeHead(304, head).end(); return; }
    // If-Range (RFC 9110 §13.1.5) : comparaison FORTE exigée ; notre ETag est faible, donc une étiquette ne
    // correspond jamais (réponse complète) ; seule une date égale à Last-Modified autorise la plage
    const range = req.method === "GET" && ifRangeAllows(req.headers["if-range"], head["last-modified"]) ? parseRange(req.headers.range, st.size) : null;
    if (range === "unsatisfiable") { res.writeHead(416, { ...head, "content-range": `bytes */${st.size}`, "content-length": 0 }).end(); return; }
    const { start, end } = range || { start: 0, end: st.size - 1 };
    const length = st.size === 0 ? 0 : end - start + 1;
    res.writeHead(range ? 206 : 200, { ...head, "content-length": length, ...(range ? { "content-range": `bytes ${start}-${end}/${st.size}` } : {}) });
    if (req.method === "HEAD" || length === 0) { res.end(); return; }
    try { await pipeline(createReadStream(file, { start, end }), res); }
    catch { if (!res.writableEnded) res.destroy(); } // client parti ou fichier remplacé pendant l'envoi
  }

  // Variante précompressée au build (scripts/compress-dist.mjs) : servie seulement si elle existe et n'est pas plus
  // ancienne que l'original. Étiquette propre à l'encodage, Accept-Ranges: none (jamais de reprise par plage d'une
  // réponse compressée), Vary: Accept-Encoding. Renvoie false si aucune variante acceptée n'est disponible.
  async function serveEncoded(req, res, file, st, ext, immutable, hsts) {
    for (const enc of acceptedEncodings(req.headers["accept-encoding"])) {
      const variant = file + (enc === "br" ? ".br" : ".gz");
      const vst = await fileStat(variant);
      if (!vst || !vst.isFile() || vst.mtimeMs < st.mtimeMs) continue;
      const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}-${enc}"`;
      const head = {
        "content-type": MIME[ext] || "application/octet-stream", "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
        "accept-ranges": "none", etag, "last-modified": new Date(st.mtimeMs).toUTCString(), vary: "accept-encoding", ...SECURITY_HEADERS, ...POLICY_HEADERS, ...hsts,
      };
      if (notModified(req.headers, etag, st.mtimeMs)) { res.writeHead(304, head).end(); return true; }
      res.writeHead(200, { ...head, "content-encoding": enc, "content-length": vst.size });
      if (req.method === "HEAD") { res.end(); return true; }
      try { await pipeline(createReadStream(variant), res); }
      catch { if (!res.writableEnded) res.destroy(); }
      return true;
    }
    return false;
  }

  // HTML compressé à la volée (corps différent selon l'origine, donc pas de variante au build) ; quelques corps
  // compressés sont gardés en mémoire (même page, même origine → même empreinte). Sans PUBLIC_URL, l'origine vient
  // de l'en-tête Host : des Host aléatoires videraient ce cache et forceraient une compression Brotli synchrone
  // (~1,7 ms) à chaque requête. Les compressions hors cache sont donc budgétées (HTML_COMPRESS_BURST, puis une
  // toutes les HTML_COMPRESS_EVERY_MS) ; au-delà, la page part non compressée (≈ 17 Kio). Avec PUBLIC_URL
  // (recommandé en production), une seule origine : le cache sert toujours.
  const htmlCache = new Map();
  const { burst: htmlBurst = HTML_COMPRESS_BURST, everyMs: htmlEveryMs = HTML_COMPRESS_EVERY_MS } = htmlCompress;
  const htmlBudget = { tokens: htmlBurst, last: Date.now() };
  function htmlCompressAllowed() {
    const t = Date.now();
    htmlBudget.tokens = Math.min(htmlBurst, htmlBudget.tokens + (t - htmlBudget.last) / htmlEveryMs); htmlBudget.last = t;
    if (htmlBudget.tokens < 1) return false;
    htmlBudget.tokens -= 1; return true;
  }
  function encodeHtml(body, hash, enc) {
    const key = `${hash}:${enc}`;
    let out = htmlCache.get(key);
    if (!out) {
      out = enc === "br" ? brotliCompressSync(body, { params: { [zc.BROTLI_PARAM_QUALITY]: 6, [zc.BROTLI_PARAM_SIZE_HINT]: body.length } }) : gzipSync(body, { level: 6 });
      if (htmlCache.size >= 16) htmlCache.delete(htmlCache.keys().next().value);
      htmlCache.set(key, out);
    }
    return out;
  }

  // HTML : le corps envoyé dépend de la requête (htmlTransform) ; il est donc lu en mémoire puis transformé, et
  // tout ce qui décrit le corps est calculé sur le corps ENVOYÉ : longueur, ETag fort = empreinte de ce corps (deux
  // origines → deux étiquettes, un 304 ne renvoie jamais la page réécrite pour une autre origine). Jamais de plage
  // d'octets (Accept-Ranges: none, Range ignoré → 200 complet) : les octets du fichier ne sont pas ceux envoyés.
  // Compression (A3) : au-delà de 1 Kio, br ou gzip selon Accept-Encoding, avec une étiquette propre à l'encodage.
  async function serveHtml(req, res, file, hsts) {
    let html = await readFile(file, "utf8");
    try { html = String(htmlTransform(html, req, { trustProxy: config.trustProxy })); } catch (e) { L.error("transformation de la page impossible (page d'origine servie)", { err: e }); } // page d'origine plutôt qu'une erreur
    const body = Buffer.from(html, "utf8");
    const hash = createHash("sha256").update(body).digest("base64url").slice(0, 27);
    let enc = body.length >= MIN_COMPRESS_BYTES ? acceptedEncodings(req.headers["accept-encoding"])[0] || null : null;
    if (enc && !htmlCache.has(`${hash}:${enc}`) && !htmlCompressAllowed()) { enc = null; httpStats.htmlUncompressed++; } // budget épuisé
    const etag = enc ? `"${hash}-${enc}"` : `"${hash}"`;
    const head = { "content-type": MIME[".html"], "cache-control": "no-cache", "accept-ranges": "none", etag, vary: "accept-encoding", ...SECURITY_HEADERS, ...POLICY_HEADERS, ...hsts };
    if (etagMatch(req.headers["if-none-match"], etag)) { res.writeHead(304, head).end(); return; }
    const out = enc ? encodeHtml(body, hash, enc) : body;
    res.writeHead(200, { ...head, ...(enc ? { "content-encoding": enc } : {}), "content-length": out.length });
    res.end(req.method === "HEAD" ? undefined : out);
  }

  const server = http.createServer(async (req, res) => {
    try {
      if (await api(req, res)) return;
      if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405).end(); return; }
      if (await serveSharePage(req, res, distDir, SECURITY_HEADERS)) return; // pages : og:url / og:image absolus (PUBLIC_URL)
      await serveStatic(req, res);
    } catch (e) {
      errors.http5xx++;
      L.error("erreur HTTP", { err: e, method: req.method });
      if (!res.headersSent) res.writeHead(500).end(); else res.destroy();
    }
  });

  // ── Temps réel ───────────────────────────────────────────
  // maxPayload relevé à 64 Kio (B1) pour le seul profil d'un client identifié ; tout le reste est borné AVANT l'analyse
  // (server/ingress.js : 4 Kio avant hello, 8 Kio ensuite, budget d'octets par seconde)
  const wss = new WebSocketServer({ server, path: "/ws", maxPayload: MAX_FRAME_BYTES });
  wss.on("error", () => {}); // erreurs d'écoute : remontées par la promesse de démarrage ci-dessous (B10)
  let seq = 0;
  // un message diffusé à toute une salle n'est sérialisé qu'une fois
  const jsonCache = new WeakMap();
  const serialize = msg => { let j = jsonCache.get(msg); if (!j) { j = JSON.stringify(msg); jsonCache.set(msg, j); } return j; };
  const perIp = new Map();
  const userSockets = new Map(); // userId → sockets authentifiées (fermées si les sessions du compte sont révoquées : B13)
  const stats = { oversized: 0, throttled: 0, skipped: 0, terminated: 0, refused: 0 };
  let refusedLoggedAt = 0;
  // Changement de mot de passe ou suppression du compte : les connexions de jeu ouvertes avec l'ancienne session sont
  // fermées (code 4001) ; le client se reconnecte avec son nouveau jeton, ou en invité.
  function revokeUser(userId) {
    for (const ws of userSockets.get(userId) || []) { try { ws.close(4001, "session"); } catch { ws.terminate(); } }
    userSockets.delete(userId);
  }
  wss.on("connection", (ws, req) => {
    // plafonds de connexions (par IP et global), configurables (WS_PER_IP, WS_MAX)
    const ip = clientIp(req, config);
    if ((perIp.get(ip) || 0) >= config.wsPerIp || wss.clients.size > config.wsTotal) {
      stats.refused++;
      // au plus une ligne toutes les 10 s (pas d'inondation du journal) ; l'adresse n'est jamais écrite en clair
      if (Date.now() - refusedLoggedAt > 10_000) { refusedLoggedAt = Date.now(); L.warn("connexion temps réel refusée : plafond atteint", { ipTag: ipTag(ip), perIp: perIp.get(ip) || 0, total: wss.clients.size, refused: stats.refused }); }
      ws.close(1013, "busy"); return;
    }
    perIp.set(ip, (perIp.get(ip) || 0) + 1);
    ws.on("close", () => { const n = (perIp.get(ip) || 1) - 1; if (n <= 0) perIp.delete(ip); else perIp.set(ip, n); });
    const id = "c" + (++seq).toString(36) + randomBytes(3).toString("hex");
    let client = null, helloSeen = false; ws.isAlive = true;
    // garde d'entrée (server/ingress.js) : débit en messages et en octets, taille par type — AVANT toute analyse
    const admit = createIngress();
    ws.on("pong", () => { ws.isAlive = true; });
    const send = makeSender(ws, serialize, { onDrop: kind => { if (kind === "skip") stats.skipped++; else stats.terminated++; } });
    ws.on("message", async raw => {
      const refused = admit(raw, { identified: !!client });
      if (refused) { if (refused === "oversized") stats.oversized++; else stats.throttled++; return; } // ignorée, connexion gardée
      let msg; try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (!msg || typeof msg !== "object") return;
      if (raw.length > frameLimit(msg.t)) { stats.oversized++; return; } // type réel (après analyse) : même limite
      if (!client) {
        if (msg.t !== "hello" || helloSeen) return;
        helloSeen = true;
        const info = { proto: PROTOCOL_VERSION, version: build?.version ?? null, commit: build?.commit ?? null };
        // A2 : un client qui annonce un autre protocole ne joue pas avec des messages qu'il ne comprendrait pas ;
        // il reçoit welcome { outdated } et affiche « Nouvelle version — recharger ». (Sans `proto` : client
        // antérieur à la version 2, accepté tel quel.)
        if (typeof msg.proto === "number" && msg.proto !== PROTOCOL_VERSION) {
          send({ t: "welcome", id, outdated: true, ...info });
          ws.close(4000, "outdated");
          return;
        }
        const user = typeof msg.token === "string" ? await Promise.resolve(auth.userFromToken(msg.token)).catch(() => null) : null;
        if (ws.readyState !== 1) return; // fermée pendant la vérification du jeton
        const guestId = typeof msg.guestId === "string" && /^[a-z0-9]{8,32}$/i.test(msg.guestId) ? msg.guestId : randomBytes(8).toString("hex");
        // B9 : pseudo d'invité neutre (« ~Alice », « ~#A1B2 ») ; le client écrit « (invité) » / « (guest) » dans SA langue
        client = user
          ? { id, pseudo: user.pseudo, userId: user.id, elo: user.stats?.manager?.elo ?? 1000, club: user.club, ip, send }
          : { id, pseudo: guestPseudo(msg.name, guestId), guestId, ip, send };
        if (user) { if (!userSockets.has(user.id)) userSockets.set(user.id, new Set()); userSockets.get(user.id).add(ws); }
        lobby.connect(client);
        send({ t: "welcome", id, pseudo: client.pseudo, guest: !user, guestId: client.guestId || null, user: user ? publicUser(user) : null, ...info });
        return;
      }
      try { lobby.handle(id, msg); } catch (e) { L.error("message temps réel : erreur", { err: e, type: String(msg.t).slice(0, 24) }); }
    });
    ws.on("close", () => {
      if (!client) return;
      if (client.userId) { const set = userSockets.get(client.userId); set?.delete(ws); if (set && !set.size) userSockets.delete(client.userId); }
      try { lobby.disconnect(id); } catch (e) { L.error("fermeture temps réel : erreur", { err: e }); }
    });
    ws.on("error", () => {});
  });
  const heartbeat = setInterval(() => { for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; ws.ping(); } }, 20000);
  heartbeat.unref();

  // B10 : une erreur d'écoute (port déjà utilisé, droits) rejette le démarrage avec un message clair au lieu d'un
  // « [fatal évité] » suivi d'une attente de haut niveau jamais résolue (code de sortie 13)
  try {
    await new Promise((resolve, reject) => {
      const onError = e => { server.off("listening", onListening); reject(e); };
      const onListening = () => { server.off("error", onError); resolve(); };
      server.once("error", onError); server.once("listening", onListening);
      server.listen(port, host);
    });
  } catch (e) {
    clearInterval(heartbeat); lobby.shutdown(); api.close?.(); monitor.stop();
    await new Promise(r => wss.close(() => r()));
    await db.close();
    const where = `${host}:${port}`;
    const message = e.code === "EADDRINUSE" ? `le port ${port} est déjà utilisé (${where}) : un autre serveur tourne-t-il déjà ? Arrêtez-le ou choisissez un autre PORT.`
      : e.code === "EACCES" ? `droits insuffisants pour écouter sur ${where} (port < 1024 ?) : choisissez un PORT ≥ 1024.`
      : `écoute impossible sur ${where} : ${e.message}`;
    throw Object.assign(new Error(message), { code: e.code, cause: e });
  }
  const address = server.address();
  const announce = `${BRAND.name} en ligne sur http://${host === "0.0.0.0" ? "localhost" : host}:${address.port}`;
  if (typeof log === "function") log(announce);
  L.info(announce, { port: address.port, version: build?.version ?? null, commit: build?.commit ?? null, proto: PROTOCOL_VERSION, pid: process.pid, node: process.version });

  async function close() {
    clearInterval(heartbeat); lobby.shutdown(); monitor.stop();
    for (const ws of wss.clients) ws.terminate();
    await new Promise(r => wss.close(r));
    await new Promise(r => server.close(r));
    api.close?.();
    await db.close();
  }
  return { server, port: address.port, lobby, db, close, build, stats, revokeUser, errors, logger: L, health: () => api.health() };
}

// Lancement direct : node server/index.js
export const SHUTDOWN_TIMEOUT_MS = 8000; // au-delà, arrêt forcé (PM2 kill_timeout 10 s, systemd TimeoutStopSec 15 s)
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // .env facultatif (ENV_FILE pour un autre chemin) : les variables déjà définies (hPanel, PM2, systemd) priment
  const envFile = process.env.ENV_FILE || path.join(ROOT, ".env");
  let envError = null;
  try { process.loadEnvFile(envFile); } catch (e) { if (e.code !== "ENOENT" || process.env.ENV_FILE) envError = e; }
  const config = loadConfig();
  const logger = createLogger({ level: config.logLevel, format: config.logFormat });
  bridgeConsole(logger); // le code partagé (salles, lobby) écrit avec console.* : ses lignes deviennent du JSON
  if (envError) logger.warn("fichier d'environnement illisible", { file: path.basename(envFile), err: envError });
  let app = null;
  // une exception non interceptée est journalisée et comptée (/api/health) ; le serveur continue (salles en cours)
  process.on("uncaughtException", e => { if (app) app.errors.uncaught++; logger.fatal("exception non interceptée (le serveur continue)", { err: e }); });
  process.on("unhandledRejection", e => { if (app) app.errors.rejections++; logger.error("promesse rejetée non traitée", { err: e }); });
  const port = Number(process.env.PORT) || 8787;
  const dataFile = process.env.DATA_FILE || path.join(process.env.DATA_DIR || path.join(ROOT, "data"), "lableague.json");
  try { app = await createServer({ port, host: process.env.HOST || "0.0.0.0", dataFile, config, logger }); }
  catch (e) { logger.fatal(`[démarrage impossible] ${e.message}`, { code: e.code ?? null }); process.exit(1); } // B10 : message clair, code 1
  let stopping = false;
  const stop = async sig => {
    if (stopping) return;
    stopping = true;
    logger.info("arrêt propre demandé", { signal: sig });
    const force = setTimeout(() => { logger.error("arrêt forcé : délai dépassé"); process.exit(1); }, SHUTDOWN_TIMEOUT_MS);
    force.unref();
    try { await app.close(); logger.info("serveur arrêté, données écrites"); process.exit(0); }
    catch (e) { logger.error("arrêt : la dernière sauvegarde a échoué", { err: e }); process.exit(1); }
  };
  process.on("SIGINT", () => stop("SIGINT"));
  process.on("SIGTERM", () => stop("SIGTERM"));
}
