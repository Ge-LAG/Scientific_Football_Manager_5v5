// W-058 A4 : fichiers statiques du serveur — types MIME audio, plages d'octets (206/416) pour la lecture des
// médias, validation (ETag → 304), 404 franc pour un fichier manquant sous /assets/ (plus jamais l'index HTML,
// ce qui ferait décoder du HTML comme du son ou exécuter du HTML comme du JS), application monopage ailleurs.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import http from "node:http";
import { createServer, parseRange, ifRangeAllows, MIME } from "../server/index.js";

let app, base, dir;
const SOUND = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251));
before(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "pss-static-"));
  const dist = path.join(dir, "dist");
  mkdirSync(path.join(dist, "assets"), { recursive: true });
  writeFileSync(path.join(dist, "index.html"), "<!doctype html><title>PSS</title>");
  writeFileSync(path.join(dist, "assets", "app-abc123.js"), "export const x = 1;");
  writeFileSync(path.join(dist, "assets", "bed_1-h4sh.mp3"), SOUND);
  for (const ext of ["ogg", "webm", "m4a", "wav", "opus"]) writeFileSync(path.join(dist, "assets", `s.${ext}`), "x");
  writeFileSync(path.join(dist, "assets", "empty.mp3"), "");
  writeFileSync(path.join(dist, "favicon.svg"), "<svg/>");
  app = await createServer({ port: 0, host: "127.0.0.1", dataFile: path.join(dir, "db.json"), distDir: dist, log: () => {} });
  base = `http://127.0.0.1:${app.port}`;
});
after(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); });

// requête brute (chemin non normalisé par le client)
const raw = (p, headers = {}, method = "GET") => new Promise((res, rej) => {
  const r = http.request({ host: "127.0.0.1", port: app.port, path: p, method, headers }, x => { const chunks = []; x.on("data", c => chunks.push(c)); x.on("end", () => res({ status: x.statusCode, headers: x.headers, body: Buffer.concat(chunks) })); });
  r.on("error", rej); r.end();
});

test("parseRange : début-fin, suffixe, ouvert, hors fichier (416), invalide ou multiple (ignoré → 200)", () => {
  assert.deepEqual(parseRange("bytes=0-99", 1000), { start: 0, end: 99 });
  assert.deepEqual(parseRange("bytes=900-", 1000), { start: 900, end: 999 });
  assert.deepEqual(parseRange("bytes=-100", 1000), { start: 900, end: 999 });
  assert.deepEqual(parseRange("bytes=-5000", 1000), { start: 0, end: 999 });
  assert.deepEqual(parseRange("bytes=990-5000", 1000), { start: 990, end: 999 });
  assert.equal(parseRange("bytes=1000-", 1000), "unsatisfiable");
  assert.equal(parseRange("bytes=1000-1200", 1000), "unsatisfiable");
  assert.equal(parseRange("bytes=-0", 1000), "unsatisfiable");
  assert.equal(parseRange("bytes=0-", 0), "unsatisfiable");
  for (const h of [undefined, "", "bytes=", "bytes=-", "bytes=5-2", "items=0-1", "bytes=0-1,5-6", "bytes=a-b", "bytes=99999999999999999999-"]) assert.equal(parseRange(h, 1000), null, String(h));
});

test("types MIME audio et médias (sans eux, nosniff + octet-stream : Safari refuse de lire)", async () => {
  for (const [ext, type] of [["mp3", "audio/mpeg"], ["ogg", "audio/ogg"], ["webm", "audio/webm"], ["m4a", "audio/mp4"], ["wav", "audio/wav"], ["opus", "audio/ogg"]]) {
    const name = ext === "mp3" ? "bed_1-h4sh.mp3" : `s.${ext}`;
    const r = await fetch(`${base}/assets/${name}`);
    assert.equal(r.status, 200, ext);
    assert.equal(r.headers.get("content-type"), type, ext);
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    await r.arrayBuffer();
  }
  assert.equal(MIME[".mp3"], "audio/mpeg");
});

test("fichier entier : 200, Accept-Ranges, longueur, cache immuable sous /assets/, ETag et Last-Modified", async () => {
  const r = await fetch(`${base}/assets/bed_1-h4sh.mp3`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("accept-ranges"), "bytes");
  assert.equal(r.headers.get("content-length"), "1000");
  assert.match(r.headers.get("cache-control"), /immutable/);
  assert.match(r.headers.get("etag"), /^W\/"/);
  assert.ok(r.headers.get("last-modified"));
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), SOUND);
  const fav = await fetch(`${base}/favicon.svg`);
  assert.equal(fav.headers.get("cache-control"), "no-cache");
  await fav.arrayBuffer();
});

test("plages : 206 avec Content-Range et les bons octets ; suffixe ; 416 hors fichier ; multiple → 200", async () => {
  let r = await fetch(`${base}/assets/bed_1-h4sh.mp3`, { headers: { range: "bytes=100-199" } });
  assert.equal(r.status, 206);
  assert.equal(r.headers.get("content-range"), "bytes 100-199/1000");
  assert.equal(r.headers.get("content-length"), "100");
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), SOUND.subarray(100, 200));
  r = await fetch(`${base}/assets/bed_1-h4sh.mp3`, { headers: { range: "bytes=-10" } });
  assert.equal(r.status, 206);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), SOUND.subarray(990));
  r = await fetch(`${base}/assets/bed_1-h4sh.mp3`, { headers: { range: "bytes=0-" } });
  assert.equal(r.status, 206, "Safari demande « bytes=0- » avant de lire un média");
  assert.equal(r.headers.get("content-range"), "bytes 0-999/1000");
  await r.arrayBuffer();
  r = await fetch(`${base}/assets/bed_1-h4sh.mp3`, { headers: { range: "bytes=5000-" } });
  assert.equal(r.status, 416);
  assert.equal(r.headers.get("content-range"), "bytes */1000");
  await r.arrayBuffer();
  r = await fetch(`${base}/assets/bed_1-h4sh.mp3`, { headers: { range: "bytes=0-1,5-6" } });
  assert.equal(r.status, 200);
  assert.equal((await r.arrayBuffer()).byteLength, 1000);
  r = await fetch(`${base}/assets/empty.mp3`, { headers: { range: "bytes=0-" } });
  assert.equal(r.status, 416, "fichier vide : aucune plage satisfaisable");
  await r.arrayBuffer();
});

test("If-Range (RFC 9110 §13.1.5, comparaison forte) : étiquette faible → fichier entier, même la nôtre ; date = Last-Modified → plage ; autre date → fichier entier. HEAD : en-têtes sans corps", async () => {
  const h0 = (await fetch(`${base}/assets/bed_1-h4sh.mp3`, { method: "HEAD" })).headers;
  const etag = h0.get("etag"), lm = h0.get("last-modified");
  let r = await fetch(`${base}/assets/bed_1-h4sh.mp3`, { headers: { range: "bytes=0-9", "if-range": 'W/"autre"' } });
  assert.equal(r.status, 200); await r.arrayBuffer();
  r = await fetch(`${base}/assets/bed_1-h4sh.mp3`, { headers: { range: "bytes=10-19", "if-range": etag } });
  assert.equal(r.status, 200, "notre ETag est faible : jamais de correspondance forte"); assert.equal((await r.arrayBuffer()).byteLength, 1000);
  r = await fetch(`${base}/assets/bed_1-h4sh.mp3`, { headers: { range: "bytes=0-9", "if-range": lm } });
  assert.equal(r.status, 206); assert.equal((await r.arrayBuffer()).byteLength, 10);
  r = await fetch(`${base}/assets/bed_1-h4sh.mp3`, { headers: { range: "bytes=0-9", "if-range": "Thu, 01 Jan 1970 00:00:00 GMT" } });
  assert.equal(r.status, 200); await r.arrayBuffer();
  assert.equal(ifRangeAllows(undefined, lm), true);
  assert.equal(ifRangeAllows('"fort"', lm), false);
  const h = await raw("/assets/bed_1-h4sh.mp3", {}, "HEAD");
  assert.equal(h.status, 200);
  assert.equal(h.headers["content-length"], "1000");
  assert.equal(h.body.length, 0);
});

test("validation : If-None-Match identique → 304 sans corps", async () => {
  const r1 = await fetch(`${base}/favicon.svg`);
  const etag = r1.headers.get("etag"); await r1.arrayBuffer();
  const r = await raw("/favicon.svg", { "if-none-match": etag });
  assert.equal(r.status, 304);
  assert.equal(r.body.length, 0);
  assert.equal(r.headers.etag, etag);
});

test("fichier manquant sous /assets/ : 404 texte (plus jamais l'index HTML) ; ailleurs : application monopage", async () => {
  for (const p of ["/assets/app-OLD999.js", "/assets/crowd-bed_1-zzzz.mp3", "/assets/sous/dossier.css"]) {
    const r = await fetch(base + p);
    assert.equal(r.status, 404, p);
    assert.match(r.headers.get("content-type"), /^text\/plain/);
    assert.doesNotMatch(await r.text(), /<!doctype/i);
  }
  for (const p of ["/", "/arena/ABC123", "/manager"]) {
    const r = await fetch(base + p);
    assert.equal(r.status, 200, p);
    assert.match(r.headers.get("content-type"), /^text\/html/);
    assert.match(await r.text(), /<title>PSS<\/title>/);
  }
});

test("chemins hostiles : traversée → 403, encodage invalide → 400, octet nul → 400", async () => {
  assert.equal((await raw("/..%2f..%2fpackage.json")).status, 403);
  assert.equal((await raw("/assets/%E0%A4%A")).status, 400);
  assert.equal((await raw("/assets/a%00.js")).status, 400);
});

// Intégration avec la marque (W-061, sprint-8) : la page HTML est réécrite à chaque requête (balises de partage
// absolues selon l'origine). Le chemin en flux des fichiers (longueur et ETag du FICHIER, plages) ne doit jamais
// s'appliquer à ce corps-là : longueur et ETag du corps envoyé, pas de plage, 304 seulement pour ce corps.
test("HTML réécrit par requête : longueur et ETag du corps envoyé, ETag propre à chaque origine, plages ignorées, HEAD cohérent", async () => {
  const d = mkdtempSync(path.join(tmpdir(), "pss-html-"));
  const dist = path.join(d, "dist");
  mkdirSync(dist, { recursive: true });
  writeFileSync(path.join(dist, "index.html"), '<!doctype html><meta property="og:image" content="/og-image.png"><title>PSS é</title>');
  const calls = [];
  const htmlTransform = (html, req) => { calls.push(req.headers.host); return html.replace('content="/', `content="https://${req.headers.host}/`); };
  const srv = await createServer({ port: 0, host: "127.0.0.1", dataFile: path.join(d, "db.json"), distDir: dist, log: () => {}, htmlTransform });
  const get = (p, headers = {}, method = "GET") => new Promise((res, rej) => {
    const r = http.request({ host: "127.0.0.1", port: srv.port, path: p, method, headers }, x => { const c = []; x.on("data", b => c.push(b)); x.on("end", () => res({ status: x.statusCode, headers: x.headers, body: Buffer.concat(c) })); });
    r.on("error", rej); r.end();
  });
  try {
    const a = await get("/", { host: "a.example" }), b = await get("/arena/XYZ", { host: "bb.example.org" });
    assert.equal(a.status, 200); assert.equal(b.status, 200);
    assert.match(a.body.toString(), /content="https:\/\/a\.example\/og-image\.png"/);
    assert.match(b.body.toString(), /content="https:\/\/bb\.example\.org\/og-image\.png"/, "application monopage : même réécriture");
    for (const r of [a, b]) {
      assert.equal(Number(r.headers["content-length"]), r.body.length, "longueur = corps réécrit (UTF-8), jamais celle du fichier");
      assert.equal(r.headers["accept-ranges"], "none");
      assert.equal(r.headers["cache-control"], "no-cache");
      assert.equal(r.headers["last-modified"], undefined);
      assert.match(r.headers.etag, /^"[A-Za-z0-9_-]{27}"$/, "ETag fort (empreinte du corps envoyé)");
    }
    assert.notEqual(a.headers.etag, b.headers.etag, "deux origines → deux corps → deux ETag");
    // 304 seulement pour le corps de CETTE origine
    let r = await get("/", { host: "a.example", "if-none-match": a.headers.etag });
    assert.equal(r.status, 304); assert.equal(r.body.length, 0);
    r = await get("/", { host: "bb.example.org", "if-none-match": a.headers.etag });
    assert.equal(r.status, 200, "ETag d'une autre origine : page réécrite renvoyée"); assert.deepEqual(r.body, b.body);
    // plages ignorées (les octets du fichier ne sont pas ceux envoyés)
    r = await get("/", { host: "a.example", range: "bytes=0-9" });
    assert.equal(r.status, 200); assert.equal(r.headers["content-range"], undefined); assert.deepEqual(r.body, a.body);
    r = await get("/", { host: "a.example", range: "bytes=99999-" });
    assert.equal(r.status, 200, "jamais 416 sur une page HTML");
    // HEAD : mêmes en-têtes, sans corps
    r = await get("/", { host: "a.example" }, "HEAD");
    assert.equal(r.status, 200); assert.equal(r.body.length, 0);
    assert.equal(r.headers["content-length"], a.headers["content-length"]); assert.equal(r.headers.etag, a.headers.etag);
    assert.ok(calls.length >= 7, "transformation appliquée à chaque requête");
  } finally { await srv.close(); rmSync(d, { recursive: true, force: true }); }
});

test("HTML : transformation défaillante → page d'origine (200), jamais une erreur ; sans transformation, l'ETag reste celui du corps", async () => {
  const d = mkdtempSync(path.join(tmpdir(), "pss-html2-"));
  const dist = path.join(d, "dist");
  mkdirSync(dist, { recursive: true });
  writeFileSync(path.join(dist, "index.html"), "<!doctype html><title>PSS</title>");
  const srv = await createServer({ port: 0, host: "127.0.0.1", dataFile: path.join(d, "db.json"), distDir: dist, log: () => {}, htmlTransform: () => { throw new Error("boom"); } });
  const err = console.error; console.error = () => {};
  try {
    const r = await fetch(`http://127.0.0.1:${srv.port}/`);
    assert.equal(r.status, 200);
    assert.equal(await r.text(), "<!doctype html><title>PSS</title>");
  } finally { console.error = err; await srv.close(); rmSync(d, { recursive: true, force: true }); }
  // serveur par défaut (identité) : page servie telle quelle, ETag fort stable d'une requête à l'autre
  const r1 = await fetch(`${base}/`), r2 = await fetch(`${base}/manager`);
  assert.equal(r1.headers.get("etag"), r2.headers.get("etag"));
  assert.equal(r1.headers.get("accept-ranges"), "none");
  assert.equal(Number(r1.headers.get("content-length")), Buffer.byteLength(await r1.text()));
  await r2.arrayBuffer();
});
