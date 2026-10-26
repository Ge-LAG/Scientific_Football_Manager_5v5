// Serveur Lab League : fichiers statiques (dist/), API REST (/api) et temps réel WebSocket (/ws) sur un seul port.
// Conçu pour Hostinger (application Node.js) ou un VPS derrière un proxy.
import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes, createHash } from "node:crypto";
import { WebSocketServer } from "ws";
import { openDb, publicUser } from "./db.js";
import { createAuth } from "./auth.js";
import { createApi, reportResults, clientIp } from "./api.js";
import { Lobby } from "../shared/lobby.js";
import { BRAND } from "../shared/brand.js";
import { publicOrigin, absolutizeShareMeta, serveSharePage } from "./shareMeta.js";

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
const etagMatch = (header, etag) => typeof header === "string" && header.split(",").some(t => { const v = t.trim(); return v === "*" || v.replace(/^W\//, "") === etag.replace(/^W\//, ""); });
const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "SAMEORIGIN",
  "content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'",
};

// Pages HTML : transformées à chaque requête avant l'envoi — la marque (W-061) y rend absolues les balises de partage
// og:url / og:image selon l'origine publique de la requête (server/shareMeta.js). Le corps envoyé dépend donc de la
// requête : serveHtml calcule longueur et ETag sur ce corps et ne sert jamais de plage d'octets (audio W-058 A4).
export const identityHtml = html => html;
export const shareMetaHtml = html => absolutizeShareMeta(html, publicOrigin()); // PUBLIC_URL seulement (jamais l'en-tête Host)

export async function createServer({ port = 8787, host = "0.0.0.0", dataFile = path.join(ROOT, "data", "lableague.json"), distDir = path.join(ROOT, "dist"), log = console.log, htmlTransform = shareMetaHtml } = {}) {
  const db = await openDb(dataFile);
  const auth = createAuth(db);
  const lobby = new Lobby({ onResults: entries => reportResults(db, entries) });
  const api = createApi({ db, auth, getRooms: () => lobby.publicRooms(), getOnline: () => lobby.clients.size });

  const fileStat = async f => { try { return await stat(f); } catch { return null; } };
  // Fichiers statiques : types MIME (audio compris), plages d'octets (206/416, lecture des médias et reprise),
  // validation (ETag faible → 304), 404 pour un fichier manquant sous /assets/ (jamais l'index HTML : un morceau
  // JS d'une ancienne version ou un échantillon audio absent doit échouer franchement), sinon application monopage.
  // Les pages .html ne passent PAS par ce chemin en flux (corps transformé par requête : serveHtml ci-dessous).
  async function serveStatic(req, res) {
    const url = new URL(req.url, "http://x");
    let rel;
    try { rel = decodeURIComponent(url.pathname); } catch { res.writeHead(400).end(); return; }
    if (rel.includes("\0")) { res.writeHead(400).end(); return; }
    let file = path.normalize(path.join(distDir, rel));
    if (file !== distDir && !file.startsWith(distDir + path.sep)) { res.writeHead(403).end(); return; }
    const hsts = req.headers["x-forwarded-proto"] === "https" ? { "strict-transport-security": "max-age=15552000" } : {};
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
    const etag = etagOf(st);
    const head = {
      "content-type": MIME[ext] || "application/octet-stream", "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
      "accept-ranges": "bytes", etag, "last-modified": new Date(st.mtimeMs).toUTCString(), ...SECURITY_HEADERS, ...hsts,
    };
    if (etagMatch(req.headers["if-none-match"], etag)) { res.writeHead(304, head).end(); return; }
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

  // HTML : le corps envoyé dépend de la requête (htmlTransform) ; il est donc lu en mémoire puis transformé, et
  // tout ce qui décrit le corps est calculé sur le corps ENVOYÉ : longueur, ETag fort = empreinte de ce corps (deux
  // origines → deux étiquettes, un 304 ne renvoie jamais la page réécrite pour une autre origine). Jamais de plage
  // d'octets (Accept-Ranges: none, Range ignoré → 200 complet) : les octets du fichier ne sont pas ceux envoyés.
  async function serveHtml(req, res, file, hsts) {
    let html = await readFile(file, "utf8");
    try { html = String(htmlTransform(html, req)); } catch (e) { console.error("[html]", e); } // page d'origine plutôt qu'une erreur
    const body = Buffer.from(html, "utf8");
    const etag = `"${createHash("sha256").update(body).digest("base64url").slice(0, 27)}"`;
    const head = { "content-type": MIME[".html"], "cache-control": "no-cache", "accept-ranges": "none", etag, ...SECURITY_HEADERS, ...hsts };
    if (etagMatch(req.headers["if-none-match"], etag)) { res.writeHead(304, head).end(); return; }
    res.writeHead(200, { ...head, "content-length": body.length });
    res.end(req.method === "HEAD" ? undefined : body);
  }

  const server = http.createServer(async (req, res) => {
    try {
      if (await api(req, res)) return;
      if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405).end(); return; }
      if (await serveSharePage(req, res, distDir, SECURITY_HEADERS)) return; // pages : og:url / og:image absolus (PUBLIC_URL)
      await serveStatic(req, res);
    } catch (e) { console.error("[http]", e); if (!res.headersSent) res.writeHead(500).end(); }
  });

  // ── Temps réel ───────────────────────────────────────────
  const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 8 * 1024 });
  let seq = 0;
  // un message diffusé à toute une salle n'est sérialisé qu'une fois
  const jsonCache = new WeakMap();
  const serialize = msg => { let j = jsonCache.get(msg); if (!j) { j = JSON.stringify(msg); jsonCache.set(msg, j); } return j; };
  const perIp = new Map(); const MAX_PER_IP = 8, MAX_TOTAL = 3000;
  wss.on("connection", (ws, req) => {
    // plafonds de connexions (par IP et global)
    const ip = clientIp(req);
    if ((perIp.get(ip) || 0) >= MAX_PER_IP || wss.clients.size > MAX_TOTAL) { ws.close(1013, "busy"); return; }
    perIp.set(ip, (perIp.get(ip) || 0) + 1);
    ws.on("close", () => { const n = (perIp.get(ip) || 1) - 1; if (n <= 0) perIp.delete(ip); else perIp.set(ip, n); });
    const id = "c" + (++seq).toString(36) + randomBytes(3).toString("hex");
    let client = null; ws.isAlive = true;
    let bucket = 90, last = Date.now(); // limitation : ~60 messages/s en régime, rafale de 90
    ws.on("pong", () => { ws.isAlive = true; });
    const send = msg => { if (ws.readyState === 1) ws.send(serialize(msg)); };
    ws.on("message", async raw => {
      const now = Date.now(); bucket = Math.min(90, bucket + (now - last) * 0.06); last = now;
      if (--bucket < 0) return;
      let msg; try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (!msg || typeof msg !== "object") return;
      if (!client) {
        if (msg.t !== "hello") return;
        const user = typeof msg.token === "string" ? await Promise.resolve(auth.userFromToken(msg.token)).catch(() => null) : null;
        const guestId = typeof msg.guestId === "string" && /^[a-z0-9]{8,32}$/i.test(msg.guestId) ? msg.guestId : randomBytes(8).toString("hex");
        const guestName = typeof msg.name === "string" ? msg.name.replace(/[^\p{L}\p{N}_\-. ]/gu, "").trim().slice(0, 20) : "";
        client = user
          ? { id, pseudo: user.pseudo, userId: user.id, elo: user.stats?.manager?.elo ?? 1000, club: user.club, send }
          : { id, pseudo: guestName ? `${guestName} (invité)` : `Invité-${guestId.slice(0, 4).toUpperCase()}`, guestId, send };
        lobby.connect(client);
        send({ t: "welcome", id, pseudo: client.pseudo, guest: !user, guestId: client.guestId || null, user: user ? publicUser(user) : null });
        return;
      }
      try { lobby.handle(id, msg); } catch (e) { console.error("[ws]", e); }
    });
    ws.on("close", () => { if (client) try { lobby.disconnect(id); } catch (e) { console.error("[ws] fermeture", e); } });
    ws.on("error", () => {});
  });
  const heartbeat = setInterval(() => { for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; ws.ping(); } }, 20000);
  heartbeat.unref();

  await new Promise(r => server.listen(port, host, r));
  const address = server.address();
  log(`${BRAND.name} en ligne sur http://${host === "0.0.0.0" ? "localhost" : host}:${address.port}`);

  async function close() {
    clearInterval(heartbeat); lobby.shutdown();
    for (const ws of wss.clients) ws.terminate();
    await new Promise(r => wss.close(r));
    await new Promise(r => server.close(r));
    api.close?.();
    await db.close();
  }
  return { server, port: address.port, lobby, db, close };
}

// Lancement direct : node server/index.js
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.on("uncaughtException", e => console.error("[fatal évité]", e));
  process.on("unhandledRejection", e => console.error("[promesse rejetée]", e));
  const port = Number(process.env.PORT) || 8787;
  const dataFile = process.env.DATA_FILE || path.join(process.env.DATA_DIR || path.join(ROOT, "data"), "lableague.json");
  const app = await createServer({ port, host: process.env.HOST || "0.0.0.0", dataFile });
  const stop = async sig => { console.log(`\n${sig} : arrêt propre…`); await app.close(); process.exit(0); };
  process.on("SIGINT", () => stop("SIGINT"));
  process.on("SIGTERM", () => stop("SIGTERM"));
}
