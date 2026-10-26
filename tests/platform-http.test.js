// W-064 A3 — compression et en-têtes HTTP : variantes précompressées au build (.br/.gz) choisies selon
// Accept-Encoding, jamais mêlées aux plages d'octets ; HTML compressé à la volée ; Vary, ETag propre à chaque
// encodage, If-Modified-Since ; Permissions-Policy et Cross-Origin-Opener-Policy.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync, utimesSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import http from "node:http";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { createServer, POLICY_HEADERS, notModified } from "../server/index.js";
import { acceptedEncodings, parseAcceptEncoding, isCompressible } from "../server/compress.js";
import { precompressDir } from "../scripts/compress-dist.mjs";

let app, dir, dist;
const JS = Buffer.from(Array.from({ length: 600 }, (_, i) => `export const valeur${i} = "Pro Scientific Soccer ${i % 7}";\n`).join(""));
const HTML = "<!doctype html><html lang=\"fr\"><head><title>Pro Scientific Soccer</title></head><body>" + "<p>Le ballon scientifique.</p>".repeat(120) + "</body></html>";
const SVG = "<svg xmlns=\"http://www.w3.org/2000/svg\">" + "<circle cx=\"8\" cy=\"8\" r=\"4\"/>".repeat(80) + "</svg>";
const MP3 = Buffer.from(Array.from({ length: 4096 }, (_, i) => (i * 7919) % 256));
before(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "pss-http-"));
  dist = path.join(dir, "dist");
  mkdirSync(path.join(dist, "assets"), { recursive: true });
  writeFileSync(path.join(dist, "index.html"), HTML);
  writeFileSync(path.join(dist, "assets", "app-abc123.js"), JS);
  writeFileSync(path.join(dist, "assets", "petit-abc.css"), "body{margin:0}");
  writeFileSync(path.join(dist, "assets", "son-abc.mp3"), MP3);
  writeFileSync(path.join(dist, "favicon.svg"), SVG);
  app = await createServer({ port: 0, host: "127.0.0.1", dataFile: path.join(dir, "db.json"), distDir: dist, log: () => {} });
});
after(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); });

const get = (p, headers = {}, method = "GET") => new Promise((res, rej) => {
  const r = http.request({ host: "127.0.0.1", port: app.port, path: p, method, headers }, x => { const c = []; x.on("data", d => c.push(d)); x.on("end", () => res({ status: x.statusCode, headers: x.headers, body: Buffer.concat(c) })); });
  r.on("error", rej); r.end();
});

test("Accept-Encoding : préférence br > gzip à qualité égale, q=0 exclut, « * » couvre les codages non cités, x-gzip", () => {
  assert.deepEqual(acceptedEncodings("gzip, deflate, br"), ["br", "gzip"]);
  assert.deepEqual(acceptedEncodings("gzip"), ["gzip"]);
  assert.deepEqual(acceptedEncodings("br;q=0, gzip;q=0.5"), ["gzip"]);
  assert.deepEqual(acceptedEncodings("br;q=0.2, gzip;q=0.8"), ["gzip", "br"]);
  assert.deepEqual(acceptedEncodings("identity"), []);
  assert.deepEqual(acceptedEncodings("*"), ["br", "gzip"]);
  assert.deepEqual(acceptedEncodings("*;q=0, gzip"), ["gzip"]);
  assert.deepEqual(acceptedEncodings("x-gzip"), ["gzip"]);
  assert.deepEqual(acceptedEncodings(" BR ; q=1 "), ["br"]);
  assert.deepEqual(acceptedEncodings(undefined), []);
  assert.equal(parseAcceptEncoding("gzip;q=abc").get("gzip"), 0);
  assert.ok(isCompressible(".JS") && isCompressible(".svg") && !isCompressible(".mp3") && !isCompressible(".woff2") && !isCompressible(".png"));
});

test("précompression au build : .br et .gz pour les fichiers texte ≥ 1 Kio qui y gagnent ; ni médias, ni petits fichiers, ni HTML", async () => {
  const s = await precompressDir(dist);
  for (const f of ["assets/app-abc123.js", "favicon.svg"]) {
    const orig = readFileSync(path.join(dist, f));
    assert.deepEqual(brotliDecompressSync(readFileSync(path.join(dist, f + ".br"))), orig, f);
    assert.deepEqual(gunzipSync(readFileSync(path.join(dist, f + ".gz"))), orig, f);
    assert.ok(statSync(path.join(dist, f + ".br")).size < orig.length * 0.5);
  }
  for (const f of ["assets/petit-abc.css", "assets/son-abc.mp3", "index.html"]) assert.equal(existsSync(path.join(dist, f + ".br")), false, f);
  assert.equal(s.files, 2); assert.equal(s.skipped, 1);
  assert.ok(s.br < s.gz && s.gz < s.bytes, "brotli < gzip < original");
});

test("variante servie selon Accept-Encoding : Content-Encoding, Vary, Accept-Ranges: none, ETag propre, longueur compressée", async () => {
  const br = await get("/assets/app-abc123.js", { "accept-encoding": "gzip, deflate, br" });
  assert.equal(br.status, 200);
  assert.equal(br.headers["content-encoding"], "br");
  assert.equal(br.headers.vary, "accept-encoding");
  assert.equal(br.headers["accept-ranges"], "none", "jamais de reprise par plage d'une réponse compressée");
  assert.match(br.headers.etag, /-br"$/);
  assert.equal(Number(br.headers["content-length"]), br.body.length);
  assert.ok(br.body.length < JS.length / 2);
  assert.deepEqual(brotliDecompressSync(br.body), JS);
  assert.equal(br.headers["cache-control"], "public, max-age=31536000, immutable");
  assert.match(br.headers["content-type"], /^text\/javascript/);
  const gz = await get("/assets/app-abc123.js", { "accept-encoding": "gzip" });
  assert.equal(gz.headers["content-encoding"], "gzip"); assert.match(gz.headers.etag, /-gzip"$/);
  assert.deepEqual(gunzipSync(gz.body), JS);
  assert.equal((await get("/assets/app-abc123.js", { "accept-encoding": "br;q=0, gzip;q=0.5" })).headers["content-encoding"], "gzip");
  for (const h of [{}, { "accept-encoding": "identity" }]) {
    const id = await get("/assets/app-abc123.js", h);
    assert.equal(id.headers["content-encoding"], undefined);
    assert.equal(id.headers["accept-ranges"], "bytes");
    assert.equal(id.headers.vary, "accept-encoding", "les caches gardent une copie par encodage");
    assert.deepEqual(id.body, JS);
  }
  const head = await get("/assets/app-abc123.js", { "accept-encoding": "br" }, "HEAD");
  assert.equal(head.headers["content-encoding"], "br"); assert.equal(head.body.length, 0);
});

test("plages d'octets intactes : une requête Range reçoit TOUJOURS les octets d'origine (206), même si le client accepte br", async () => {
  const r = await get("/assets/app-abc123.js", { "accept-encoding": "br, gzip", range: "bytes=0-9" });
  assert.equal(r.status, 206);
  assert.equal(r.headers["content-encoding"], undefined);
  assert.equal(r.headers["content-range"], `bytes 0-9/${JS.length}`);
  assert.deepEqual(r.body, JS.subarray(0, 10));
  const media = await get("/assets/son-abc.mp3", { "accept-encoding": "br, gzip", range: "bytes=100-199" });
  assert.equal(media.status, 206); assert.deepEqual(media.body, MP3.subarray(100, 200));
  const full = await get("/assets/son-abc.mp3", { "accept-encoding": "br, gzip" });
  assert.equal(full.headers["content-encoding"], undefined, "médias jamais compressés");
  assert.equal(full.headers["accept-ranges"], "bytes"); assert.equal(full.headers.vary, undefined);
  const small = await get("/assets/petit-abc.css", { "accept-encoding": "br" });
  assert.equal(small.headers["content-encoding"], undefined, "petit fichier : pas de variante");
});

test("validation par encodage : If-None-Match de la variante br → 304 en br, 200 en gzip ; variante plus ancienne que l'original ignorée", async () => {
  const br = await get("/assets/app-abc123.js", { "accept-encoding": "br" });
  const nm = await get("/assets/app-abc123.js", { "accept-encoding": "br", "if-none-match": br.headers.etag });
  assert.equal(nm.status, 304); assert.equal(nm.body.length, 0); assert.equal(nm.headers.etag, br.headers.etag);
  assert.equal((await get("/assets/app-abc123.js", { "accept-encoding": "gzip", "if-none-match": br.headers.etag })).status, 200);
  // l'original est plus récent que ses variantes (build partiel) : jamais une variante périmée
  const f = path.join(dist, "favicon.svg");
  const future = new Date(Date.now() + 60_000);
  utimesSync(f, future, future);
  const r = await get("/favicon.svg", { "accept-encoding": "br, gzip" });
  assert.equal(r.headers["content-encoding"], undefined);
  assert.equal(r.body.toString(), SVG);
});

test("fichiers non hachés : no-cache + ETag + Last-Modified ; If-Modified-Since → 304, date antérieure → 200 ; If-None-Match prime", async () => {
  const r = await get("/favicon.svg");
  assert.equal(r.headers["cache-control"], "no-cache");
  assert.ok(r.headers.etag && r.headers["last-modified"]);
  assert.equal((await get("/favicon.svg", { "if-modified-since": r.headers["last-modified"] })).status, 304);
  assert.equal((await get("/favicon.svg", { "if-modified-since": new Date(Date.parse(r.headers["last-modified"]) + 3600e3).toUTCString() })).status, 304);
  assert.equal((await get("/favicon.svg", { "if-modified-since": "Mon, 01 Jan 2024 00:00:00 GMT" })).status, 200);
  assert.equal((await get("/favicon.svg", { "if-modified-since": "pas une date" })).status, 200);
  assert.equal((await get("/favicon.svg", { "if-none-match": "\"autre\"", "if-modified-since": r.headers["last-modified"] })).status, 200, "If-None-Match prime sur If-Modified-Since");
  assert.equal(notModified({}, "\"x\"", 0), false);
});

test("HTML compressé à la volée (br ou gzip), étiquette propre à l'encodage, 304 ; fetch() le décompresse en clair", async () => {
  const br = await get("/", { "accept-encoding": "br" });
  assert.equal(br.headers["content-encoding"], "br");
  assert.equal(brotliDecompressSync(br.body).toString(), HTML);
  assert.match(br.headers.etag, /^"[A-Za-z0-9_-]{27}-br"$/);
  assert.equal(br.headers.vary, "accept-encoding"); assert.equal(br.headers["accept-ranges"], "none");
  assert.equal(Number(br.headers["content-length"]), br.body.length);
  assert.equal((await get("/", { "accept-encoding": "br", "if-none-match": br.headers.etag })).status, 304);
  const gz = await get("/manager", { "accept-encoding": "gzip" });
  assert.equal(gunzipSync(gz.body).toString(), HTML); assert.match(gz.headers.etag, /-gzip"$/);
  const id = await get("/");
  assert.equal(id.headers["content-encoding"], undefined); assert.equal(id.body.toString(), HTML);
  assert.equal(id.headers.etag, br.headers.etag.replace(/-br"$/, "\""), "même empreinte du corps, encodage en suffixe");
  assert.equal(await (await fetch(`http://127.0.0.1:${app.port}/`)).text(), HTML);
});

test("Permissions-Policy (caméra, micro, position, capteurs, paiement, USB interdits ; plein écran et audio au site) et COOP same-origin", async () => {
  const pp = POLICY_HEADERS["permissions-policy"];
  for (const f of ["camera=()", "microphone=()", "geolocation=()", "payment=()", "usb=()", "accelerometer=()", "gyroscope=()", "magnetometer=()", "fullscreen=(self)", "autoplay=(self)"]) assert.ok(pp.split(", ").includes(f), f);
  assert.doesNotMatch(pp, /gamepad|interest-cohort/, "manette non restreinte ; aucune fonction inconnue (avertissements console)");
  for (const p of ["/", "/assets/app-abc123.js", "/favicon.svg", "/assets/son-abc.mp3"]) {
    const r = await get(p, { "accept-encoding": "br" });
    assert.equal(r.headers["permissions-policy"], pp, p);
    assert.equal(r.headers["cross-origin-opener-policy"], "same-origin", p);
    assert.equal(r.headers["x-content-type-options"], "nosniff", p);
    assert.match(r.headers["content-security-policy"] || "", /default-src 'self'/, p);
  }
});
