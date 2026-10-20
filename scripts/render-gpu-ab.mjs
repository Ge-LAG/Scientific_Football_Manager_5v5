// Comparaison A/B du coût d'image sur le VRAI GPU (W-057 A6, revue de l'étape 5) : la version courante (/) et une
// version de référence servie sous un chemin (ex. /base/ : build de 3a7ff54), Arène solo, entrelacées, dans Chrome sans
// interface sur le GPU de la machine (ANGLE D3D11 par défaut). Par niveau et par version :
//  - en jeu (caméra proche qui suit le joueur) : images/s, temps JS par rappel d'image, temps GPU par image (requête
//    EXT_disjoint_timer_query_webgl2 autour de pipeline.render, même minutage pour les deux versions) ;
//  - en pause, caméras épinglées (mêmes vues exactes pour les deux versions) : temps GPU par image.
// Complète scripts/render-budget.mjs (SwiftShader, scène figée) : le rendu logiciel ne montre ni le coût GPU réel ni le
// travail propre au jeu en cours (file d'événements, célébrations, foule, gazon…).
// Usage : node scripts/render-gpu-ab.mjs [url=http://localhost:8791] [dossier] [niveaux=low,medium,high] [tours=3]
//   GPU_AB_BASE=base (chemin de la référence) · GPU_AB_ANGLE=d3d11|gl|metal|swiftshader · GPU_AB_LIMIT=0.15
// Code de sortie : 0 si, en « low », le temps GPU en jeu (médiane) ne dépasse pas la référence de plus de GPU_AB_LIMIT
// et si les images/s ne baissent pas de plus de GPU_AB_LIMIT ; 1 sinon ; 2 si le minutage GPU est indisponible.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import WebSocket from "ws";

const BASE = process.argv[2] || process.env.SMOKE_URL || "http://localhost:8791";
const OUT = process.argv[3] || path.join(tmpdir(), "pss-render-gpu-ab");
const LEVELS = (process.argv[4] || "low,medium,high").split(",");
const ROUNDS = Math.max(1, Number(process.argv[5]) || 3);
const AB_SEG = (process.env.GPU_AB_BASE || "base").split(/[\\/]/).filter(Boolean).pop(); // Git Bash réécrit « /base/ »
const LIMIT = Number(process.env.GPU_AB_LIMIT) || 0.15;
const ANGLE = process.env.GPU_AB_ANGLE || "d3d11";
mkdirSync(OUT, { recursive: true });
const exe = [process.env.CHROME, "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"].filter(Boolean).find(p => existsSync(p));
if (!exe) { console.error("Aucun navigateur Chrome trouvé (variable CHROME)."); process.exit(2); }
const W = 1280, H = 720, port = 9300 + Math.floor(Math.random() * 500), profile = path.join(tmpdir(), "ll-gpu-ab-" + Date.now());
const gl = ANGLE === "swiftshader" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [`--use-angle=${ANGLE}`, "--enable-gpu", "--ignore-gpu-blocklist"];
const chrome = spawn(exe, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, `--window-size=${W},${H}`, ...gl, "--autoplay-policy=no-user-gesture-required", "--no-first-run", "about:blank"], { stdio: "ignore" });
const tick = ms => new Promise(r => setTimeout(r, ms));
const med = a => { const s = a.filter(x => x != null && Number.isFinite(x)).sort((x, y) => x - y); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : NaN; };
let exitCode = 0;
async function devtools(p) { for (let i = 0; i < 50; i++) { try { return await (await fetch(`http://127.0.0.1:${port}${p}`)).json(); } catch { /* démarrage */ } await tick(200); } throw new Error("devtools"); }
function connect(url) {
  const ws = new WebSocket(url); let id = 0; const pending = new Map();
  ws.on("message", raw => { const m = JSON.parse(raw.toString()); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } ws.emit("cdp", m); });
  return { ws, cmd: (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); }), open: new Promise(r => ws.once("open", r)) };
}
let page = null; for (let i = 0; i < 50 && !page; i++) { page = (await devtools("/json")).find(x => x.type === "page"); if (!page) await tick(200); }
const tab = connect(page.webSocketDebuggerUrl); await tab.open; const cmd = tab.cmd; const logs = [];
tab.ws.on("cdp", m => {
  if (m.method === "Runtime.exceptionThrown") logs.push("EXC " + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") logs.push("ERR " + m.params.args.map(a => a.value ?? a.description).join(" "));
});
const evaluate = async e => { const r = await cmd("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || "eval"); return r.result?.result?.value; };
const has = (...n) => `(${JSON.stringify(n.map(x => x.toLowerCase()))}).some(n => (document.body?.innerText || "").toLowerCase().includes(n))`;
const waitFor = async (e, ms = 30000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await evaluate(e)) return true; } catch { /* navigation */ } await tick(250); } throw new Error("délai dépassé : " + e); };
const mouse = async (x, y) => { for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await cmd("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 }); };
const clickText = async t => {
  const c = await evaluate(`(() => { const e = [...document.querySelectorAll("button")].find(b => b.textContent.toLowerCase().includes(${JSON.stringify(t.toLowerCase())}) && !b.disabled); if (!e) return null; e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (!c) throw new Error("bouton absent : " + t); await tick(150); await mouse(c.x, c.y);
};
const key = code => evaluate(`(() => { const k = (t, c) => window.dispatchEvent(new KeyboardEvent(t, { code: c, bubbles: true })); k("keydown", ${JSON.stringify(code)}); setTimeout(() => k("keyup", ${JSON.stringify(code)}), 120); })()`);
const go = async (hash, prefix = "/") => { await cmd("Page.navigate", { url: `${BASE}${prefix}?r=${Date.now()}${hash}` }); await waitFor(`document.readyState === "complete" && !!document.querySelector("header")`, 60000); await tick(600); };
const setSettings = q => evaluate(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem("ll.lang", "fr"); localStorage.setItem("ll.settings", JSON.stringify({ quality: ${JSON.stringify(q)}, adaptiveQuality: false, camera: "near", showHelp: false }))`);
// temps JS par rappel d'image (installé avant les scripts de la page) ; le minutage GPU de l'application est masqué :
// les deux versions sont mesurées par la même requête, posée autour de pipeline.render
await cmd("Page.addScriptToEvaluateOnNewDocument", { source: `(() => { const raf = window.requestAnimationFrame.bind(window); window.__rs = { n: 0, total: 0, list: [] };
  const ge = WebGL2RenderingContext.prototype.getExtension; WebGL2RenderingContext.prototype.getExtension = function (n) { if (n === "EXT_disjoint_timer_query_webgl2" && !window.__allowTimer) return null; return ge.call(this, n); };
  window.requestAnimationFrame = cb => raf(t => { const t0 = performance.now(); try { cb(t); } finally { const d = performance.now() - t0; const s = window.__rs; s.n++; s.total += d; s.list.push(d); if (s.list.length > 4000) s.list.shift(); } }); })();` });
const HOOK = `(() => { const L = window.__ll3d, p = L.pipeline; if (p.__gh) return true; const gl = L.renderer.getContext(); window.__allowTimer = true; const ext = gl.getExtension("EXT_disjoint_timer_query_webgl2"); window.__gs = { n: 0, total: 0 }; if (!ext) return false; const pend = []; const o = p.render; const cam = L.camera;
  p.render = function () { if (window.__pin) { cam.position.set(...window.__pin.pos); cam.fov = window.__pin.fov; cam.updateProjectionMatrix(); cam.lookAt(...window.__pin.look); cam.updateMatrixWorld(); }
    let q = null; if (pend.length < 8) { q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q); } try { return o.apply(this, arguments); } finally { if (q) { gl.endQuery(ext.TIME_ELAPSED_EXT); pend.push(q); }
    while (pend.length && gl.getQueryParameter(pend[0], gl.QUERY_RESULT_AVAILABLE)) { const qq = pend.shift(); const ns = gl.getQueryParameter(qq, gl.QUERY_RESULT); if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) { window.__gs.n++; window.__gs.total += ns / 1e6; } gl.deleteQuery(qq); } } }; p.__gh = true; return true; })()`;
async function measure(ms) {
  await evaluate(`(() => { const s = window.__rs; s.n = 0; s.total = 0; s.list.length = 0; window.__gs.n = 0; window.__gs.total = 0; window.__t0 = performance.now(); })()`);
  await tick(ms);
  return evaluate(`(() => { const s = window.__rs, g = window.__gs, wall = (performance.now() - window.__t0) / 1000; return { fps: +(s.n / wall).toFixed(1), jsMs: +(s.total / Math.max(1, s.n)).toFixed(2), gpuMs: g.n ? +(g.total / g.n).toFixed(3) : null, calls: window.__ll3d.renderer.info.render.calls }; })()`);
}
// vues épinglées (scène en pause) : télé haute, caméra proche, derrière le but
const VIEWS = { broadcast: { pos: [0, 13, 27], look: [0, 0, 0], fov: 44 }, near: { pos: [-14, 3.2, 0], look: [-4, 0.8, 0], fov: 62 }, goal: { pos: [-28.5, 5.2, 0], look: [0, 0.5, 0], fov: 52 } };
async function startArena(q, prefix) {
  await go("#/", prefix); await setSettings(q);
  await go("#/arena", prefix); await waitFor(has("Niveau des bots"));
  await clickText("3 min"); await clickText("Jouer");
  await waitFor(`[...document.querySelectorAll("button")].some(b => b.textContent.includes("Coup d'envoi"))`, 20000); await tick(300);
  await clickText("Coup d'envoi");
  await waitFor(`!!document.querySelector(".arena-root canvas") && !!window.__ll3d?.latest`, 30000);
  await waitFor(`window.__ll3d.latest.ph === "play"`, 30000);
}
try {
  await cmd("Runtime.enable"); await cmd("Page.enable");
  await cmd("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await go("#/");
  const report = { date: new Date().toISOString(), base: `/${AB_SEG}/`, angle: ANGLE, rounds: ROUNDS, levels: {} };
  for (const q of LEVELS) {
    const raw = { base: { live: [], pinned: {} }, new: { live: [], pinned: {} } };
    for (let r = 0; r < ROUNDS; r++) for (const v of r % 2 ? ["new", "base"] : ["base", "new"]) {
      await startArena(q, v === "base" ? `/${AB_SEG}/` : "/");
      if (!report.renderer) report.renderer = await evaluate(`(() => { const g = window.__ll3d.renderer.getContext(); const e = g.getExtension("WEBGL_debug_renderer_info"); return e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : "?"; })()`);
      if (!(await evaluate(HOOK))) { console.error("Minutage GPU (EXT_disjoint_timer_query_webgl2) indisponible."); process.exitCode = 2; throw new Error("timer"); }
      await tick(3000);
      raw[v].live.push(await measure(6000), await measure(6000));
      await key("Escape"); await waitFor(`!!document.querySelector(".hud-menu")`, 30000);
      await evaluate(`document.querySelector(".hud-menu").style.display = "none"`); await tick(1500);
      for (const [vn, view] of Object.entries(VIEWS)) {
        await evaluate(`window.__pin = ${JSON.stringify(view)}`); await tick(700);
        (raw[v].pinned[vn] ||= []).push((await measure(2500)).gpuMs);
      }
      if (r === 0) { const s = await cmd("Page.captureScreenshot", { format: "jpeg", quality: 70 }); writeFileSync(path.join(OUT, `gpu-${q}-${v}.jpg`), Buffer.from(s.result.data, "base64")); }
      console.log(`${q} tour ${r + 1} ${v} : en jeu ${raw[v].live.slice(-2).map(x => `${x.gpuMs} ms GPU / ${x.fps} i/s / ${x.jsMs} ms JS`).join(" ; ")} ; épinglé ${Object.entries(raw[v].pinned).map(([k, a]) => `${k} ${a.at(-1)}`).join(", ")}`);
    }
    const sum = v => ({
      live: { gpuMs: +med(raw[v].live.map(x => x.gpuMs)).toFixed(3), fps: +med(raw[v].live.map(x => x.fps)).toFixed(1), jsMs: +med(raw[v].live.map(x => x.jsMs)).toFixed(2), calls: med(raw[v].live.map(x => x.calls)) },
      pinned: Object.fromEntries(Object.entries(raw[v].pinned).map(([k, a]) => [k, +med(a).toFixed(3)])),
    });
    const lvl = report.levels[q] = { base: sum("base"), new: sum("new"), raw };
    const d = (a, b) => +(((a - b) / b) * 100).toFixed(1);
    lvl.delta = { liveGpuPct: d(lvl.new.live.gpuMs, lvl.base.live.gpuMs), fpsPct: d(lvl.new.live.fps, lvl.base.live.fps), jsPct: d(lvl.new.live.jsMs, lvl.base.live.jsMs), pinnedGpuPct: Object.fromEntries(Object.keys(VIEWS).map(k => [k, d(lvl.new.pinned[k], lvl.base.pinned[k])])) };
    console.log(`${q} : GPU en jeu ${lvl.new.live.gpuMs} contre ${lvl.base.live.gpuMs} ms (${lvl.delta.liveGpuPct} %), ${lvl.new.live.fps} contre ${lvl.base.live.fps} i/s, JS ${lvl.delta.jsPct} % ; épinglé ${JSON.stringify(lvl.delta.pinnedGpuPct)} %`);
    if (q === "low" && (lvl.delta.liveGpuPct > LIMIT * 100 || lvl.delta.fpsPct < -LIMIT * 100)) { console.error(`ÉCHEC A6 : « low » au-delà de ${LIMIT * 100} % de la référence`); exitCode = 1; }
  }
  report.renderer ||= "?"; report.logs = logs.slice(0, 20);
  writeFileSync(path.join(OUT, "render-gpu-ab.json"), JSON.stringify(report, null, 2));
  console.log(`GPU : ${report.renderer} ; rapport : ${path.join(OUT, "render-gpu-ab.json")}${logs.length ? " ; erreurs du navigateur : " + logs.slice(0, 3).join(" | ") : ""}`);
  if (logs.length) exitCode = 1;
} catch (e) {
  console.error("Erreur :", e.message); if (!process.exitCode) exitCode = 1; else exitCode = process.exitCode;
} finally {
  tab.ws.close(); chrome.kill(); process.exit(exitCode);
}
