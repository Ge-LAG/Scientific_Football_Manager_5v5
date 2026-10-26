// Génère les fichiers de la marque Pro Scientific Soccer à partir de src/ui/brandArt.js (source unique du dessin,
// mise en fichiers par src/ui/brandFiles.js) :
//  - src/ui/brandHelix.data.js : traînée en double hélice précalculée par src/ui/brandHelix.js (le jeu importe ces
//    nombres au lieu de refaire le calcul au démarrage) — écrite d'abord, le dessin est chargé ensuite ;
//  - SVG : public/favicon.svg (géométrie favicon figée, sans feuille de style) et public/brand/*.svg (marque, logos
//    complet et compact, versions fond clair, marques monochromes blanche et sombre, tuiles d'icône) ;
//  - écran d'attente en ligne dans index.html et message « noscript » (entre <!-- pss:splash --> et <!-- /pss:splash -->) ;
//  - PNG rendus par Chrome sans interface : favicons 16/32/48 à taille réelle (niveau de détail de chaque taille),
//    favicon.ico (16/32/48), icônes 192/512 (fond #050508), icône « maskable » 512, icône Apple 180,
//    image de partage og-image.png 1200 × 630.
// Usage : npm run brand [-- --svg-only]  (= node scripts/build-brand.mjs ; --svg-only : SVG et index.html, sans PNG ;
// Chrome : variable CHROME ou chemins usuels)
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import { helixSource } from "../src/ui/brandHelix.js";
import { BRAND } from "../shared/brand.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUB = path.join(ROOT, "public");
const write = (rel, data) => { const f = path.join(PUB, rel); mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, data); return f; };

// 0. Hélice précalculée (avant tout import du dessin, qui lit ce fichier)
const helixFile = path.join(ROOT, "src", "ui", "brandHelix.data.js"), helix = helixSource();
if (!existsSync(helixFile) || readFileSync(helixFile, "utf8") !== helix) { writeFileSync(helixFile, helix); console.log("src/ui/brandHelix.data.js : hélice recalculée"); }
const { fullTree, markTree, toSvg, detailFor } = await import("../src/ui/brandArt.js");
const { svgFiles, injectSplash, tileTree } = await import("../src/ui/brandFiles.js");

// 1. SVG
const files = svgFiles();
for (const [rel, svg] of Object.entries(files)) write(rel, svg);
console.log(`SVG : ${Object.keys(files).length} fichiers écrits dans public/`);

// 2. Écran d'attente d'index.html
const indexFile = path.join(ROOT, "index.html");
writeFileSync(indexFile, injectSplash(readFileSync(indexFile, "utf8")));
console.log("index.html : écran d'attente mis à jour");
if (process.argv.includes("--svg-only")) process.exit(0);

// 3. Rendus PNG avec Chrome sans interface (protocole DevTools, comme les scripts smoke)
const CANDIDATES = [process.env.CHROME, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"].filter(Boolean);
const exe = CANDIDATES.find(p => existsSync(p));
if (!exe) { console.error("Aucun navigateur Chrome/Edge trouvé (variable CHROME)."); process.exit(2); }
const port = 10100 + Math.floor(Math.random() * 400);
const profile = path.join(tmpdir(), "pss-brand-" + Date.now());
const chrome = spawn(exe, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--hide-scrollbars", "--force-color-profile=srgb", "--no-first-run", "about:blank"], { stdio: "ignore" });
const pause = ms => new Promise(r => setTimeout(r, ms));
let page = null;
for (let i = 0; i < 60 && !page; i++) { try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === "page"); } catch { /* démarrage */ } if (!page) await pause(250); }
if (!page) { chrome.kill(); throw new Error("DevTools injoignable"); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise(r => ws.once("open", r));
let seq = 0; const pending = new Map();
ws.on("message", raw => { const m = JSON.parse(raw.toString()); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
const cmd = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, m => (m.error ? rej(new Error(`${method}: ${m.error.message}`)) : res(m.result))); ws.send(JSON.stringify({ id, method, params })); });
await cmd("Page.enable");
const { frameTree } = await cmd("Page.getFrameTree");
await cmd("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });

const dataUri = svg => "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64");
async function shot(html, w, h) {
  await cmd("Emulation.setDeviceMetricsOverride", { width: Math.max(w, 64), height: Math.max(h, 64), deviceScaleFactor: 1, mobile: false });
  await cmd("Page.setDocumentContent", { frameId: frameTree.frame.id, html });
  await cmd("Runtime.evaluate", { expression: "Promise.all([...document.images].map(i => i.decode())).then(() => document.fonts.ready).then(() => true)", awaitPromise: true });
  const { data } = await cmd("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: w, height: h, scale: 1 } });
  return Buffer.from(data, "base64");
}
const imgPage = (svg, w, h) => `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:transparent}img{display:block}</style><img src="${dataUri(svg)}" width="${w}" height="${h}" alt="">`;

const out = [];
const save = (rel, buf) => { write(rel, buf); out.push(`${rel} (${buf.length} o)`); return buf; };
// favicons : 16 = géométrie favicon (identique à favicon.svg) ; 32 et 48 = niveau de détail de leur taille
const fav = {};
for (const s of [16, 32, 48]) {
  const svg = s <= 16 ? files["favicon.svg"] : toSvg(markTree({ standalone: true, prefix: "p-", detail: detailFor("mark", s) }));
  fav[s] = save(`icons/favicon-${s}.png`, await shot(imgPage(svg, s, s), s, s));
}
const rounded = toSvg(tileTree({ standalone: true }));
save("icons/icon-192.png", await shot(imgPage(rounded, 192, 192), 192, 192));
save("icons/icon-512.png", await shot(imgPage(rounded, 512, 512), 512, 512));
save("icons/icon-maskable-512.png", await shot(imgPage(toSvg(tileTree({ standalone: true, maskable: true })), 512, 512), 512, 512));
save("apple-touch-icon.png", await shot(imgPage(toSvg(tileTree({ standalone: true, rounded: false })), 180, 180), 180, 180));

// Image de partage 1200 × 630 : logo complet sur fond de cellules hexagonales, slogan en français puis en anglais
// (l'image est la même pour tous les lecteurs), rappel de l'ancien nom dans les deux langues.
const logo = toSvg(fullTree({ standalone: true, prefix: "o-", detail: "full" }));
const hexes = (() => {
  const a = 34, w = Math.sqrt(3) * a, cells = [];
  for (let j = -1; j < 14; j++) for (let i = -1; i < 26; i++) {
    const cx = i * w + (j % 2 ? w / 2 : 0), cy = j * a * 1.5;
    cells.push("M" + Array.from({ length: 6 }, (_, k) => { const t = ((-90 + 60 * k) * Math.PI) / 180; return `${(cx + a * Math.cos(t)).toFixed(1)} ${(cy + a * Math.sin(t)).toFixed(1)}`; }).join("L") + "Z");
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><path d="${cells.join("")}" fill="none" stroke="#00f0ff" stroke-width="1.2"/></svg>`;
})();
const og = `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0}
.og{position:relative;width:1200px;height:630px;overflow:hidden;font-family:"Segoe UI",Arial,sans-serif;color:#eef3ff;
  background:radial-gradient(720px 420px at 30% 40%,#152246 0%,rgba(21,34,70,0) 70%),radial-gradient(640px 420px at 100% 105%,rgba(255,0,229,.17) 0%,rgba(255,0,229,0) 70%),#050508}
.hex{position:absolute;inset:0;opacity:.06;-webkit-mask-image:radial-gradient(900px 520px at 30% 40%,#000 30%,transparent 80%)}
.logo{position:absolute;left:170px;top:92px;width:860px}
.tag{position:absolute;left:0;right:0;top:392px;text-align:center;font-size:44px;font-weight:600;letter-spacing:.5px}
.sub{position:absolute;left:0;right:0;top:456px;text-align:center;font-size:30px;font-weight:500;color:#a3b1c9}
.old{position:absolute;left:0;right:0;bottom:34px;text-align:center;font-size:19px;color:#6f7d92;letter-spacing:1px}
.bar{position:absolute;left:0;right:0;bottom:0;height:6px;background:linear-gradient(90deg,#00f0ff,#ff00e5 60%,#b8ff00)}
</style><div class="og"><img class="hex" src="${dataUri(hexes)}" alt="">
<img class="logo" src="${dataUri(logo)}" alt=""><div class="tag">${BRAND.tagline.fr}</div>
<div class="sub" lang="en">${BRAND.tagline.en}</div>
<div class="old">anciennement ${BRAND.legacy} · formerly ${BRAND.legacy}</div><div class="bar"></div></div>`;
save("og-image.png", await shot(og, 1200, 630));

// favicon.ico : 16, 32 et 48 px (images PNG intégrées)
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(([size, png], i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size >= 256 ? 0 : size, e); head.writeUInt8(size >= 256 ? 0 : size, e + 1);
    head.writeUInt8(0, e + 2); head.writeUInt8(0, e + 3); head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(png.length, e + 8); head.writeUInt32LE(offset, e + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...images.map(([, png]) => png)]);
}
save("favicon.ico", ico([[16, fav[16]], [32, fav[32]], [48, fav[48]]]));

ws.close(); chrome.kill();
await pause(300);
try { rmSync(profile, { recursive: true, force: true }); } catch { /* profil verrouillé : sans gravité */ }
console.log("PNG :\n  " + out.join("\n  "));
