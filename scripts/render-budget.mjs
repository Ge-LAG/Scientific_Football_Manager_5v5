// Contrôle des budgets de rendu par qualité (W-057 A6), dans Chrome sans interface :
//  - Arène solo (caméras proche, éloignée, télé) et match Manager en vue Stade 3D (spectateur : caméras latérale,
//    tribune, frontale) ;
//  - appels de dessin et triangles (renderer.info cumulé sur toutes les passes de l'image : ombres, scène,
//    post-traitement), comparés aux budgets de src/three/render/budgets.js ;
//  - temps d'image par niveau : images/s de l'application (appels à pipeline.render) et temps CPU par image des
//    processus GPU (SwiftShader) + rendu, mesuré par le navigateur (robuste à la charge du reste de la machine) ;
//  - option BUDGET_BASE=base : comparaison entrelacée avec une version de référence servie sous ce chemin (scène
//    figée de l'Arène en pause, niveau low) : échec si le coût par image dépasse la référence de plus de 15 %.
// Usage : node scripts/render-budget.mjs [url=SMOKE_URL|http://localhost:8791] [dossier=<tmp>/pss-render-budget]
//         [niveaux=low,medium,high,ultra] [scènes=arena,manager|none]
//   SMOKE_SLOW=2 (attentes ×2) · BUDGET_CALLS=1 (appels par objet) · BUDGET_BASE=base BUDGET_AB_ROUNDS=3
//   BUDGET_DEBUG=1 (navigations)
// Code de sortie : 0 si tout est dans les budgets (ultra : indicatif), 1 sinon ou en cas d'erreur.
// Rendu logiciel (SwiftShader) : les temps mesurés ne valent que pour comparer deux versions sur la même machine.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import WebSocket from "ws";
import { BUDGETS, checkBudget } from "../src/three/render/budgets.js";

const BASE = process.argv[2] || process.env.SMOKE_URL || "http://localhost:8791";
const OUT = process.argv[3] || path.join(tmpdir(), "pss-render-budget");
const LEVELS = (process.argv[4] || "low,medium,high,ultra").split(",");
const SCENES = (process.argv[5] || "arena,manager").split(",").filter(x => x && x !== "none"); // « none » : comparaison A/B seule
const ARENA_VIEWS = (process.env.BUDGET_VIEWS || "near,far,broadcast").split(",");
// caméras spectateur du Manager : [libellé du bouton (FR), mode]
const MANAGER_VIEWS = [["Latérale", "tv"], ["Tribune", "tactical"], ["Frontale", "goal"]];
// chemin de la version de référence : un seul segment (« base », « /base/ ») ; sous Git Bash (MSYS), « /base/ » arrive
// converti en « C:/Program Files/Git/base/ » : on ne garde que le dernier segment
const AB_SEG = (process.env.BUDGET_BASE || "").split(/[\\/]/).filter(Boolean).pop() || "";
const AB_BASE = AB_SEG ? `/${AB_SEG}/` : "";
const AB_ROUNDS = Math.max(1, Number(process.env.BUDGET_AB_ROUNDS) || 3);
const AB_LIMIT = 0.15; // A6 : régression maximale du temps d'image en « low »
mkdirSync(OUT, { recursive: true });
const CANDIDATES = [process.env.CHROME, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"].filter(Boolean);
const exe = CANDIDATES.find(p => existsSync(p));
if (!exe) { console.error("Aucun navigateur Chrome/Edge trouvé (variable CHROME)."); process.exit(2); }

const W = 1280, H = 720;
const port = 9300 + Math.floor(Math.random() * 500);
const profile = path.join(tmpdir(), "ll-budget-" + Date.now());
const chrome = spawn(exe, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, `--window-size=${W},${H}`, "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required", "--no-first-run", "about:blank"], { stdio: "ignore" });
const SLOW = Math.max(0.1, Number(process.env.SMOKE_SLOW) || 1);
const waitMs = ms => ms * SLOW;
const sleep = ms => new Promise(r => setTimeout(r, waitMs(ms)));
const tick = ms => new Promise(r => setTimeout(r, ms));
const PAGELOAD = 60000;
const med = a => { const s = [...a].sort((x, y) => x - y); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : NaN; };

async function devtools(pathname) {
  for (let i = 0; i < 50; i++) { try { return await (await fetch(`http://127.0.0.1:${port}${pathname}`)).json(); } catch { /* démarrage */ } await sleep(200); }
  throw new Error("DevTools injoignable");
}
function connect(url) {
  const ws = new WebSocket(url); let id = 0; const pending = new Map();
  ws.on("message", raw => { const m = JSON.parse(raw.toString()); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } ws.emit("cdp", m); });
  const cmd = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  return { ws, cmd, open: new Promise(r => ws.once("open", r)) };
}
let page = null;
for (let i = 0; i < 50 && !page; i++) { page = (await devtools("/json")).find(x => x.type === "page"); if (!page) await sleep(200); }
const tab = connect(page.webSocketDebuggerUrl), browser = connect((await devtools("/json/version")).webSocketDebuggerUrl);
await Promise.all([tab.open, browser.open]);
const cmd = tab.cmd, logs = [];
tab.ws.on("cdp", m => {
  if (m.method === "Runtime.exceptionThrown") logs.push("EXCEPTION " + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") logs.push("ERROR " + m.params.args.map(a => a.value ?? a.description).join(" "));
  if (process.env.BUDGET_DEBUG && m.method === "Page.frameNavigated" && !m.params.frame.parentId) console.log("   navigation →", m.params.frame.url);
});
const evaluate = async expr => { const r = await cmd("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || "eval"); return r.result?.result?.value; };
const shot = async name => { const r = await cmd("Page.captureScreenshot", { format: "jpeg", quality: 75 }); const f = path.join(OUT, name + ".jpg"); writeFileSync(f, Buffer.from(r.result.data, "base64")); console.log("capture", f); };
const has = (...needles) => `(${JSON.stringify(needles.map(n => n.toLowerCase()))}).some(n => (document.body?.innerText || "").toLowerCase().includes(n))`;
const waitFor = async (expr, ms = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < waitMs(ms)) { try { if (await evaluate(expr)) return true; } catch { /* navigation */ } await tick(250); } throw new Error("Attente dépassée : " + expr); };
const mouse = async (x, y) => { for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await cmd("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 }); };
const clickText = async text => {
  const c = await evaluate(`(() => { const e = [...document.querySelectorAll("button")].find(b => b.textContent.toLowerCase().includes(${JSON.stringify(text.toLowerCase())}) && !b.disabled); if (!e) return null; e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (!c) throw new Error("bouton introuvable : " + text);
  await sleep(150); await mouse(c.x, c.y);
};
const key = (code, holdMs = 120) => evaluate(`(() => { const k = (t, c) => window.dispatchEvent(new KeyboardEvent(t, { code: c, bubbles: true })); k("keydown", ${JSON.stringify(code)}); setTimeout(() => k("keyup", ${JSON.stringify(code)}), ${holdMs}); })()`);
const go = async (hash, prefix = "/") => { await cmd("Page.navigate", { url: `${BASE}${prefix}?r=${Date.now()}${hash}` }); await waitFor(`document.readyState === "complete" && !!document.querySelector("header")`, PAGELOAD); await sleep(600); };
// stockage vidé à chaque scène : aucune reprise de match en cours (salle Manager quittée) ni état d'une autre version
const setSettings = q => evaluate(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem("ll.lang", "fr"); localStorage.setItem("ll.settings", JSON.stringify({ quality: ${JSON.stringify(q)}, adaptiveQuality: false, camera: "near", showHelp: false, managerView: "3d", specCam: "tv" }))`);

// Comptage par objet (triangles soumis, toutes instances) pour repérer les plus gros postes
const BREAKDOWN = `(() => {
  const L = window.__ll3d; const rows = [];
  L.scene.traverseVisible(o => {
    if (!(o.isMesh || o.isPoints || o.isLine || o.isSprite)) return;
    const g = o.geometry; if (!g) return;
    const n = g.index ? g.index.count : (g.attributes.position?.count || 0);
    const dr = Math.min(n, g.drawRange.count);
    const inst = o.isInstancedMesh ? o.count : 1;
    const tris = o.isMesh || o.isSprite ? Math.round(dr / 3) * inst : 0;
    let p = o, name = o.name; while (!name && p.parent) { p = p.parent; name = p.name; }
    rows.push({ name: (name || o.type) + (o.isInstancedMesh ? "[x" + inst + "]" : ""), tris });
  });
  const by = {}; for (const r of rows) { by[r.name] = by[r.name] || { n: 0, tris: 0 }; by[r.name].n++; by[r.name].tris += r.tris; }
  return Object.entries(by).sort((a, b) => b[1].tris - a[1].tris).slice(0, 14).map(([k, v]) => k + " " + v.n + "×, " + v.tris + " tri");
})()`;

// Appels de dessin d'UNE image (un appel à pipeline.render, ombres et post-traitement compris), regroupés par objet
const CALLS = `new Promise(res => {
  const L = window.__ll3d, r = L.renderer, p = L.pipeline, origR = r.renderBufferDirect, origP = p.render, by = {};
  const hook = function (camera, scene, geometry, material, object) {
    let o = object, name = object.name; while (!name && o.parent) { o = o.parent; name = o.name; }
    const k = (name || object.type) + ":" + (material.type || "?"); by[k] = (by[k] || 0) + 1;
    return origR.apply(this, arguments);
  };
  p.render = function () {
    r.renderBufferDirect = hook;
    try { return origP.apply(this, arguments); }
    finally { r.renderBufferDirect = origR; p.render = origP; res(Object.entries(by).sort((a, b) => b[1] - a[1]).map(([k, v]) => k + " " + v)); }
  };
})`;

// Temps d'image : images de l'application (appels à pipeline.render) et temps CPU des processus GPU + rendu
const cpuNow = async () => { const r = await browser.cmd("SystemInfo.getProcessInfo"); const o = { gpu: 0, renderer: 0 }; for (const p of r.result?.processInfo || []) { const k = p.type.toLowerCase(); if (k in o) o[k] += p.cpuTime; } return o; };
async function frameCost(ms) {
  await evaluate(`(() => { const p = window.__ll3d.pipeline; if (!p.__count) { const o = p.render; p.__count = true; p.render = function () { p.__n = (p.__n || 0) + 1; return o.apply(this, arguments); }; } p.__n = 0; })()`);
  const c0 = await cpuNow(), t0 = Date.now();
  await tick(ms);
  const n = await evaluate(`window.__ll3d.pipeline.__n`), c1 = await cpuNow(), wall = (Date.now() - t0) / 1000;
  const frames = Math.max(1, n);
  return { fps: +(n / wall).toFixed(3), frameMs: +(wall * 1000 / frames).toFixed(1), cpuMsPerFrame: +(((c1.gpu - c0.gpu) + (c1.renderer - c0.renderer)) * 1000 / frames).toFixed(1), gpuMsPerFrame: +((c1.gpu - c0.gpu) * 1000 / frames).toFixed(1) };
}
const frameTime = async () => { const a = await frameCost(6000), b = await frameCost(6000); return { samples: [a, b], fps: med([a.fps, b.fps]), frameMs: med([a.frameMs, b.frameMs]), cpuMsPerFrame: med([a.cpuMsPerFrame, b.cpuMsPerFrame]) }; };

// Échantillons renderer.info de la vue courante (max et médiane sur 10 images espacées)
async function measureView(q, scene, view) {
  await sleep(2500);
  const samples = [];
  for (let i = 0; i < 10; i++) { samples.push(await evaluate(`({ calls: window.__ll3d.renderer.info.render.calls, tris: window.__ll3d.renderer.info.render.triangles })`)); await sleep(400); }
  const calls = samples.map(s => s.calls).sort((a, b) => a - b), tris = samples.map(s => s.tris).sort((a, b) => a - b);
  const v = { calls: { median: calls[5], max: calls.at(-1) }, tris: { median: tris[5], max: tris.at(-1) } };
  v.check = checkBudget(q, { calls: v.calls.max, triangles: v.tris.max });
  if (!report.renderer) report.renderer = await evaluate(`(() => { const gl = window.__ll3d.renderer.getContext(); const e = gl.getExtension("WEBGL_debug_renderer_info"); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER); })()`);
  if (process.env.BUDGET_CALLS) v.calls.byObject = await evaluate(CALLS);
  console.log(`${scene} ${q} ${view} : appels ${v.calls.median} (max ${v.calls.max}), triangles ${v.tris.median} (max ${v.tris.max}) — ${!v.check.over.length ? "dans le budget" : v.check.ok ? "au-dessus de la cible indicative " + v.check.over.join(", ") : "HORS BUDGET " + v.check.over.join(", ")}`);
  await shot(`budget-${scene}-${q}-${view}`);
  return v;
}

async function startArena(q, prefix = "/") {
  await go("#/", prefix); await setSettings(q);
  await go("#/arena", prefix); await waitFor(has("Niveau des bots"));
  await clickText("3 min"); await clickText("Jouer");
  await waitFor(`[...document.querySelectorAll("button")].some(b => b.textContent.includes("Coup d'envoi"))`, 20000); await sleep(300);
  await clickText("Coup d'envoi");
  await waitFor(`!!document.querySelector(".arena-root canvas") && !!window.__ll3d?.latest`, 30000);
  await waitFor(`window.__ll3d.latest.ph === "play"`, 30000);
}

async function arenaLevel(q) {
  const lvl = { views: {} };
  await startArena(q);
  const level = await evaluate(`window.__ll3d.quality`);
  if (level !== q) throw new Error(`niveau ${level} au lieu de ${q}`);
  await sleep(2500);
  for (const view of ARENA_VIEWS) {
    for (let i = 0; i < 4 && (await evaluate(`window.__ll3d.camMode`)) !== view; i++) { await key("KeyC"); await sleep(1200); }
    lvl.views[view] = await measureView(q, "arena", view);
  }
  lvl.frame = await frameTime();
  lvl.breakdown = await evaluate(BREAKDOWN);
  console.log(`arena ${q} : ${lvl.frame.fps} i/s, ${lvl.frame.cpuMsPerFrame} ms CPU/image ; ${lvl.breakdown.slice(0, 6).join(" | ")}`);
  await key("Escape"); await waitFor(`!!document.querySelector(".hud-menu")`, 30000); await clickText("Quitter"); await waitFor(has("Niveau des bots"), 30000);
  return lvl;
}

async function managerLevel(q) {
  const lvl = { views: {} };
  await go("#/", "/"); await setSettings(q);
  await go("#/manager"); await waitFor(`!!document.querySelector("button")`); await sleep(300);
  await clickText("×1"); await clickText("Normale"); await clickText("Lancer");
  await waitFor(has("Draft automatique"), 30000); await clickText("Draft automatique");
  await waitFor(has("Prêt, coup d'envoi"), 30000); await sleep(300); await clickText("Prêt, coup d'envoi");
  // vue Stade 3D (réglage managerView) : spectateur, sans entrées
  await waitFor(`!!window.__ll3d?.latest && !!document.querySelector(".pitch-wrap canvas")`, 60000);
  const level = await evaluate(`window.__ll3d.quality`);
  if (level !== q) throw new Error(`niveau ${level} au lieu de ${q}`);
  await sleep(2500);
  for (const [label, mode] of MANAGER_VIEWS) {
    await clickText(label); await sleep(1200);
    const m = await evaluate(`window.__ll3d.camMode`);
    if (m !== mode) throw new Error(`caméra ${label} : ${m}`);
    lvl.views[mode] = await measureView(q, "manager", mode);
  }
  lvl.frame = await frameTime();
  lvl.breakdown = await evaluate(BREAKDOWN);
  console.log(`manager ${q} : ${lvl.frame.fps} i/s, ${lvl.frame.cpuMsPerFrame} ms CPU/image ; ${lvl.breakdown.slice(0, 6).join(" | ")}`);
  await go("#/");
  return lvl;
}

// Comparaison entrelacée avec la version de référence (scène figée : Arène en pause juste après le coup d'envoi)
async function abLow() {
  const res = { base: [], new: [] }, info = {};
  for (let r = 0; r < AB_ROUNDS; r++) {
    for (const v of ["base", "new"]) {
      const prefix = v === "base" ? AB_BASE : "/";
      try {
        await startArena("low", prefix);
        await sleep(1200); await key("Escape"); await waitFor(`!!document.querySelector(".hud-menu")`, 30000); await sleep(5000);
        const a = await frameCost(8000), b = await frameCost(8000);
        res[v].push(a.cpuMsPerFrame, b.cpuMsPerFrame);
        info[v] = await evaluate(`({ calls: window.__ll3d.renderer.info.render.calls, tris: window.__ll3d.renderer.info.render.triangles, q: window.__ll3d.quality })`);
        console.log(`A/B tour ${r + 1} ${v} : ${a.cpuMsPerFrame} / ${b.cpuMsPerFrame} ms CPU/image (${a.fps} / ${b.fps} i/s), ${info[v].calls} appels`);
        if (r === 0) await shot(`ab-low-${v}`);
      } catch (e) {
        console.log(`A/B tour ${r + 1} ${v} : ERREUR ${e.message}`);
        try { await shot(`erreur-ab-${v}-${r + 1}`); console.log("   page :", (await evaluate(`location.href + " | " + (document.body?.innerText || "").slice(0, 300)`)).split("\n").join(" | ")); } catch { /* page indisponible */ }
      }
    }
  }
  const out = { base: { cpuMsPerFrame: +med(res.base).toFixed(1), samples: res.base, ...info.base }, new: { cpuMsPerFrame: +med(res.new).toFixed(1), samples: res.new, ...info.new } };
  out.delta = +(out.new.cpuMsPerFrame / out.base.cpuMsPerFrame - 1).toFixed(3);
  out.ok = res.base.length > 0 && res.new.length > 0 && out.delta <= AB_LIMIT;
  console.log(`A/B low : ${out.new.cpuMsPerFrame} vs ${out.base.cpuMsPerFrame} ms CPU/image (${(out.delta * 100).toFixed(1)} %, limite ${AB_LIMIT * 100} %) — ${out.ok ? "OK" : "ÉCHEC"}`);
  return out;
}

const report = { date: new Date().toISOString(), url: BASE, size: [W, H], renderer: null, budgets: BUDGETS, scenes: {} };
await cmd("Runtime.enable"); await cmd("Page.enable");
await cmd("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
await go("#/");
await evaluate(`localStorage.clear()`);

for (const scene of SCENES) {
  report.scenes[scene] = {};
  for (const q of LEVELS) {
    let lvl;
    try {
      lvl = scene === "manager" ? await managerLevel(q) : await arenaLevel(q);
    } catch (e) {
      lvl = { views: {}, error: e.message }; console.log(`${scene} ${q} : ERREUR ${e.message}`);
      try { await shot(`erreur-${scene}-${q}`); lvl.page = (await evaluate(`document.body.innerText`)).slice(0, 600); } catch { /* page indisponible */ }
    }
    report.scenes[scene][q] = lvl;
  }
}
if (AB_BASE) { try { report.abLow = await abLow(); } catch (e) { report.abLow = { ok: false, error: e.message }; } }

// tableau récapitulatif : appels et triangles maximum sur les vues, temps d'image
const summary = [];
for (const [scene, levels] of Object.entries(report.scenes)) for (const [q, l] of Object.entries(levels)) {
  const vs = Object.values(l.views || {});
  summary.push({ scene, level: q, calls: vs.length ? Math.max(...vs.map(v => v.calls.max)) : null, tris: vs.length ? Math.max(...vs.map(v => v.tris.max)) : null,
    budget: BUDGETS[q] ? `${BUDGETS[q].calls} / ${BUDGETS[q].triangles}${BUDGETS[q].informative ? " (indicatif)" : ""}` : "—", fps: l.frame?.fps ?? null, cpuMsPerFrame: l.frame?.cpuMsPerFrame ?? null,
    ok: !l.error && vs.length > 0 && vs.every(v => v.check.ok), error: l.error || undefined });
}
report.summary = summary;
report.logs = logs.slice(0, 20);
console.table(summary.map(s => ({ ...s, tris: s.tris != null ? Math.round(s.tris / 100) / 10 + "k" : null })));
writeFileSync(path.join(OUT, "render-budget.json"), JSON.stringify(report, null, 2));
console.log("rapport", path.join(OUT, "render-budget.json"));
if (logs.length) console.log("journal navigateur :", logs.slice(0, 8).join(" / "));
tab.ws.close(); browser.ws.close(); chrome.kill();
const failed = summary.some(s => !s.ok) || (AB_BASE && !report.abLow?.ok);
process.exit(failed ? 1 : 0);
