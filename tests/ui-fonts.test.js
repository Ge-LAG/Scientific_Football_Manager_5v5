// W-062 A2 : polices auto-hébergées. Ce que le navigateur reçoit : fichiers WOFF2 réels sous licence OFL (sans nom
// réservé), déclarés par @font-face avec les bonnes plages Unicode, deux fichiers critiques préchargés, aucun domaine
// tiers (page, CSP du serveur), registre des licences complet ; les canevas attendent les polices sans jamais bloquer.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync, mkdtempSync, mkdirSync, copyFileSync, writeFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "../server/index.js";
import { FONT, canvasFont, fontsReady, CANVAS_FACES } from "../src/ui/fonts.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = f => readFileSync(path.join(ROOT, f), "utf8");
const FONTS = path.join(ROOT, "public", "fonts");           // licences OFL et registre (servis sous /fonts/)
const WOFF2 = path.join(ROOT, "src", "assets", "fonts");    // fichiers WOFF2 (publiés par Vite sous /assets/, avec empreinte)
const CREDITS = JSON.parse(read("public/fonts/CREDITS.json"));
const THIRD_PARTY = /fonts\.googleapis\.com|fonts\.gstatic\.com|use\.typekit|fonts\.bunny/;

// @font-face de src/ui/fonts.css : { family, weight, display, src, range }
const faces = () => [...read("src/ui/fonts.css").replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/@font-face\s*\{([^}]*)\}/g)].map(m => {
  const d = k => m[1].match(new RegExp(`(?:^|;)\\s*${k}\\s*:\\s*([^;]+)`))?.[1].trim();
  return { family: d("font-family")?.replace(/"/g, ""), weight: d("font-weight"), display: d("font-display"), style: d("font-style"), src: d("src"), range: d("unicode-range") };
});
const norm = r => r.replace(/\s+/g, "").toUpperCase();

test("fichiers : WOFF2 réels, tailles du registre, licence OFL 1.1 sans nom réservé publiée à côté", () => {
  assert.equal(CREDITS.files.length, 8, "4 familles × 2 sous-ensembles");
  const woff = readdirSync(WOFF2).filter(f => f.endsWith(".woff2")).sort();
  assert.deepEqual(readdirSync(FONTS).filter(f => f.endsWith(".woff2")), [], "plus de WOFF2 sans empreinte dans public/fonts/");
  assert.deepEqual(CREDITS.files.map(f => f.file).sort(), woff, "registre = fichiers publiés (aucun orphelin)");
  for (const f of CREDITS.files) {
    const buf = readFileSync(path.join(WOFF2, f.file));
    assert.equal(buf.subarray(0, 4).toString("latin1"), "wOF2", `${f.file} : signature WOFF2`);
    assert.equal(buf.length, f.bytes, `${f.file} : taille du registre`);
    assert.ok(buf.length < 100 * 1024, `${f.file} : ${buf.length} octets (sous-ensemble attendu)`);
    assert.equal(f.licence, "OFL-1.1");
    assert.match(f.source, /^https:\/\/github\.com\/google\/fonts\/blob\/main\/ofl\//, "dépôt officiel Google Fonts");
    assert.match(f.sourceSha256, /^[0-9a-f]{64}$/);
    assert.ok(f.author && f.copyright && f.version, f.file);
    const lic = readFileSync(path.join(FONTS, f.licenceFile), "utf8");
    assert.match(lic, /SIL OPEN FONT LICENSE Version 1\.1/);
    assert.doesNotMatch(lic.split("\n").slice(0, 3).join(" "), /reserved font name/i, `${f.licenceFile} : aucun nom réservé (fichiers modifiés)`);
    assert.ok(lic.startsWith(f.copyright), `${f.licenceFile} : même titulaire que le registre`);
  }
});

test("@font-face : une déclaration par fichier, affichage immédiat (swap), plages Unicode et graisses du registre", () => {
  const list = faces();
  assert.equal(list.length, CREDITS.files.length);
  for (const f of CREDITS.files) {
    const face = list.find(x => x.src?.includes(`/fonts/${f.file}`));
    assert.ok(face, `${f.file} non déclaré`);
    assert.equal(face.family, f.family);
    assert.equal(face.display, "swap");
    assert.equal(face.style, "normal");
    assert.match(face.src, /format\("woff2"\)/);
    assert.equal(face.weight, f.weight.join(" "), `${f.file} : graisses`);
    assert.equal(norm(face.range), norm(f.unicodeRange), `${f.file} : unicode-range`);
  }
  // le sous-ensemble « latin » couvre tout le français (œ, é, «», €, ’) et les flèches de l'interface
  const latin = faces().find(x => x.src.includes("inter-latin.woff2")).range;
  const covers = cp => norm(latin).split(",").some(r => { const [a, b] = r.slice(2).split("-").map(h => parseInt(h, 16)); return cp >= a && cp <= (b ?? a); });
  for (const ch of "œéèàçùûîôëÉÀ«»’€→←") assert.ok(covers(ch.codePointAt(0)), `latin : ${ch}`);
});

test("jetons et canevas : chaque famille utilisée est déclarée (aucune police système de substitution par erreur)", () => {
  const declared = new Set(faces().map(f => f.family));
  assert.deepEqual([...declared].sort(), ["Inter", "Saira", "Saira Condensed", "Unbounded"]);
  const css = read("src/styles.css");
  for (const tok of ["--f-display", "--f-ui", "--f-num", "--f-body"]) {
    const first = css.match(new RegExp(`${tok}:\\s*"([^"]+)"`))?.[1];
    assert.ok(declared.has(first), `${tok} → ${first}`);
  }
  for (const [k, stack] of Object.entries(FONT)) assert.ok(declared.has(stack.match(/^"([^"]+)"/)[1]), `FONT.${k}`);
  assert.equal(canvasFont(700, 24), `700 24px ${FONT.ui}`);
  assert.equal(canvasFont(800, 12, "num"), `800 12px ${FONT.num}`);
  assert.equal(canvasFont(800, 12, "inconnu"), `800 12px ${FONT.ui}`);
  assert.ok(CANVAS_FACES.length >= 3 && CANVAS_FACES.every(f => /^\d00 \d+px "/.test(f)));
});

test("index.html : aucun lien vers un service de polices tiers ; deux fichiers critiques préchargés (crossorigin)", () => {
  const html = read("index.html");
  assert.doesNotMatch(html, THIRD_PARTY);
  const pre = [...html.matchAll(/<link rel="preload" href="([^"]+)" as="font" type="font\/woff2" crossorigin \/>/g)].map(m => m[1]);
  assert.deepEqual(pre, ["/src/assets/fonts/inter-latin.woff2", "/src/assets/fonts/saira-condensed-latin.woff2"], "fichiers du pipeline Vite (empreinte au build)");
  // les @font-face pointent (en relatif) vers les mêmes fichiers que les préchargements : un seul fichier publié chacun
  const files = faces().map(f => path.resolve(ROOT, "src", "ui", f.src.match(/url\("([^"]+)"\)/)[1]));
  for (const p of pre) { const abs = path.join(ROOT, p); assert.ok(files.includes(abs), `${p} déclaré`); assert.ok(existsSync(abs), p); }
  for (const f of ["src/styles.css", "src/ui/fonts.css", "src/main.jsx"]) assert.doesNotMatch(read(f), THIRD_PARTY, f);
});

test("LICENCES.md : section polices (OFL, sources, auteurs, chaque fichier publié)", () => {
  const md = read("LICENCES.md");
  const sec = md.slice(md.indexOf("## Polices"));
  assert.match(sec, /SIL Open Font\s+License 1\.1/);
  for (const fam of ["Unbounded", "Saira Condensed", "Saira", "Inter"]) assert.ok(sec.includes(fam), fam);
  for (const f of CREDITS.files) {
    assert.ok(sec.includes("`" + f.file + "`"), f.file);
    assert.ok(sec.includes(f.source.replace("/blob/main/", "/tree/main/").replace(/\/[^/]+\.ttf$/, "")), f.source);
    assert.ok(sec.includes(f.copyright), f.copyright);
  }
  assert.doesNotMatch(sec, /Google Fonts \(`index\.html`\)/, "ancienne mention du chargement par Google Fonts retirée");
});

// ── serveur : CSP sans domaine tiers, polices servies avec leur type ──
let app, dir;
before(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "pss-fonts-"));
  const dist = path.join(dir, "dist");
  mkdirSync(path.join(dist, "assets"), { recursive: true }); mkdirSync(path.join(dist, "fonts"), { recursive: true });
  writeFileSync(path.join(dist, "index.html"), read("index.html"));
  // nom publié par le build : <nom>-<empreinte>.woff2 sous /assets/ ; licence OFL servie sous /fonts/
  copyFileSync(path.join(WOFF2, "inter-latin.woff2"), path.join(dist, "assets", "inter-latin-Bq3x9KzA.woff2"));
  copyFileSync(path.join(FONTS, "OFL-inter.txt"), path.join(dist, "fonts", "OFL-inter.txt"));
  app = await createServer({ port: 0, host: "127.0.0.1", dataFile: path.join(dir, "db.json"), distDir: dist, log: () => {} });
});
after(async () => { await app?.close(); rmSync(dir, { recursive: true, force: true }); });

test("serveur : CSP limitée au site lui-même pour les polices et les styles ; WOFF2 servi en font/woff2", async () => {
  const base = `http://127.0.0.1:${app.port}`;
  for (const p of ["/", "/assets/inter-latin-Bq3x9KzA.woff2"]) {
    const r = await fetch(base + p);
    assert.equal(r.status, 200, p);
    const csp = r.headers.get("content-security-policy");
    assert.doesNotMatch(csp, THIRD_PARTY, `${p} : CSP`);
    assert.match(csp, /(^|; )font-src 'self'(;|$)/, `${p} : font-src`);
    assert.match(csp, /(^|; )style-src 'self' 'unsafe-inline'(;|$)/, `${p} : style-src`);
    if (p.endsWith(".woff2")) {
      assert.equal(r.headers.get("content-type"), "font/woff2");
      // revue du lot : nom empreinté → cache d'un an sans revalidation (avant : public/fonts/, « no-cache » à chaque page)
      assert.equal(r.headers.get("cache-control"), "public, max-age=31536000, immutable");
      assert.equal(Buffer.from(await r.arrayBuffer()).length, statSync(path.join(WOFF2, "inter-latin.woff2")).size);
    } else await r.text();
  }
});

// ── attente des polices avant de dessiner une texture ──
test("fontsReady : demande chaque face, résout vrai quand elles sont prêtes, faux sans API, jamais de rejet ni d'attente infinie", async () => {
  const asked = [];
  const doc = { fonts: { load: f => { asked.push(f); return Promise.resolve([{}]); } } };
  assert.equal(await fontsReady(["700 24px X", "800 12px Y"], { doc }), true);
  assert.deepEqual(asked, ["700 24px X", "800 12px Y"]);
  assert.equal(await fontsReady(undefined, { doc: {} }), false, "sans FontFaceSet");
  assert.equal(await fontsReady(undefined, { doc: undefined }), false, "hors navigateur");
  const failing = { fonts: { load: () => Promise.reject(new Error("réseau")) } };
  assert.equal(await fontsReady(["700 24px X"], { doc: failing }), true, "un échec de chargement n'empêche pas de dessiner (police de repli)");
  const throwing = { fonts: { load: () => { throw new Error("syntaxe"); } } };
  assert.equal(await fontsReady(["?"], { doc: throwing }), true);
  const t0 = Date.now();
  const hanging = { fonts: { load: () => new Promise(() => {}) } };
  assert.equal(await fontsReady(["700 24px X"], { doc: hanging, timeout: 30 }), false, "délai dépassé");
  assert.ok(Date.now() - t0 < 1000);
});
