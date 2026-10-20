// Captures de vérification W-057 A1/A2 (Arène solo en pause, interface masquée, caméra imposée avant chaque rendu) :
// public (tifo, écharpes, consternation, sifflets, ola), bancs, photographes, auvents et anneau LED, écran géant (direct
// et marque injectée), ondes sur la vitre, reflets, caméras d'origine (télé, tactique, but) ; A5 : gazon (lustre des
// bandes vu des deux côtés, usure des embouchures, cicatrices posées) et traînées du ballon par type de frappe (vol
// synthétique rejoué avant chaque rendu, ballon de la partie en pause remplacé).
// Usage : node scripts/render-views.mjs [url=http://localhost:8791] [niveau=high] [dossier=<tmp>/pss-render-views]
//   VIEWS=kickoffTifoHome,jumbotron (sélection) · PAUSE=0 (sans pause) · LANG_UI=en
// Rendu logiciel (SwiftShader) : ~1 image/s, compter quelques minutes.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import WebSocket from "ws";

const BASE = process.argv[2] || process.env.SMOKE_URL || "http://localhost:8791";
const Q = process.argv[3] || "high";
const OUT = process.argv[4] || path.join(tmpdir(), "pss-render-views");
const ONLY = (process.env.VIEWS || "").split(",").filter(Boolean);
mkdirSync(OUT, { recursive: true });
const exe = [process.env.CHROME, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"].filter(Boolean).find(p => existsSync(p));
if (!exe) { console.error("Aucun navigateur Chrome/Edge trouvé (variable CHROME)."); process.exit(2); }
const port = 9300 + Math.floor(Math.random() * 500);
const chrome = spawn(exe, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${path.join(tmpdir(), "ll-views-" + Date.now())}`, "--window-size=1280,720", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--no-first-run", "about:blank"], { stdio: "ignore" });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let t; for (let i = 0; i < 60 && !t; i++) { try { t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === "page"); } catch { /* */ } await sleep(300); }
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.once("open", r));
let id = 0; const pending = new Map(); const errs = [];
ws.on("message", raw => { const m = JSON.parse(raw.toString()); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } if (m.method === "Runtime.exceptionThrown") errs.push("EXC " + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text)); if (m.method === "Runtime.consoleAPICalled" && (m.params.type === "error" || m.params.type === "warning")) errs.push(m.params.type + " " + m.params.args.map(a => a.value ?? a.description).join(" ").slice(0, 400)); });
const cmd = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async e => { const r = await cmd("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || "eval"); return r.result?.result?.value; };
const waitFor = async (e, ms = 90000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await ev(e)) return; } catch { /* */ } await sleep(300); } throw new Error("timeout " + e); };
const mouse = async (x, y) => { for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await cmd("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 }); };
const click = async text => { const c = await ev(`(() => { const e = [...document.querySelectorAll("button")].find(b => b.textContent.includes(${JSON.stringify(text)}) && !b.disabled); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`); if (!c) throw new Error("no button " + text); await mouse(c.x, c.y); };
const key = code => ev(`(() => { const k = (t, c) => window.dispatchEvent(new KeyboardEvent(t, { code: c, bubbles: true })); k("keydown", "${code}"); setTimeout(() => k("keyup", "${code}"), 120); })()`);
const shot = async name => { const r = await cmd("Page.captureScreenshot", { format: "jpeg", quality: 75 }); const f = path.join(OUT, name + ".jpg"); writeFileSync(f, Buffer.from(r.result.data, "base64")); console.log("capture", f); };
// nombre d'images rendues (pipeline.render) : attendre n nouvelles images
const frames = n => ev(`new Promise(res => { const p = window.__ll3d.pipeline; const o = p.render; let k = 0; p.render = function () { const r = o.apply(this, arguments); if (++k >= ${n}) { p.render = o; res(k); } return r; }; })`);

await cmd("Runtime.enable"); await cmd("Page.enable");
await cmd("Emulation.setDeviceMetricsOverride", { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
await cmd("Page.navigate", { url: `${BASE}/?r=${Date.now()}#/` }); await waitFor(`document.readyState === "complete" && !!document.querySelector("header")`);
await ev(`localStorage.setItem("ll.lang", "${process.env.LANG_UI || "fr"}"); localStorage.setItem("ll.settings", JSON.stringify({ quality: "${Q}", adaptiveQuality: false, camera: "near", showHelp: false }))`);
await cmd("Page.navigate", { url: `${BASE}/?r=${Date.now()}#/arena` }); await waitFor(`(document.body?.innerText || "").toLowerCase().includes("niveau des bots") || (document.body?.innerText || "").toLowerCase().includes("bot level")`);
await sleep(500); await click("3 min"); await sleep(300); await click(process.env.LANG_UI === "en" ? "Play" : "Jouer");
await waitFor(`[...document.querySelectorAll("button")].some(b => /Coup d'envoi|Kick-off|Kick off/.test(b.textContent))`); await sleep(400);
await click(process.env.LANG_UI === "en" ? "Kick" : "Coup d'envoi");
await waitFor(`!!window.__ll3d?.latest && !!window.__ll3d.stadium`, 90000);
if (process.env.PAUSE !== "0") {
  // match en pause (solo) : plus de buts des bots pendant les captures ; interface masquée (seul le canevas reste)
  await waitFor(`window.__ll3d.latest.ph === "play"`, 90000); await sleep(800);
  await key("Escape"); await waitFor(`!!document.querySelector(".hud-menu")`, 30000); await sleep(1500);
  await ev(`(() => { const st = document.createElement("style"); st.textContent = "body * { visibility: hidden !important; } canvas { visibility: visible !important; }"; document.head.appendChild(st); })()`);
}
// caméra imposée juste avant chaque rendu (la caméra du jeu est recalculée à chaque image)
await ev(`(() => { const L = window.__ll3d, p = L.pipeline, o = p.render; window.__cam = null;
  p.render = function () { const c = window.__cam; if (c) { L.camera.position.set(...c.p); L.camera.fov = c.fov || 55; L.camera.updateProjectionMatrix(); L.camera.lookAt(...c.t); L.camera.updateMatrixWorld(); } return o.apply(this, arguments); }; })()`);
const setCam = (p, tg, fov = 55) => ev(`window.__cam = { p: ${JSON.stringify(p)}, t: ${JSON.stringify(tg)}, fov: ${fov} }`);
// maintien d'une réaction (rejouée toutes les 400 ms le temps de la capture)
const hold = (js) => ev(`(() => { clearInterval(window.__hold); const S = window.__ll3d.stadium, D = S.crowdDirector; const f = () => { ${js} }; f(); window.__hold = setInterval(f, 400); })()`);
const release = () => ev(`clearInterval(window.__hold)`);
// vol synthétique du ballon (A5) : avant chaque rendu, vol complet rejoué de t = 0 à `at` en pas de 1/60 s (image
// identique d'un rendu à l'autre) ; kind : style de la traînée
const fly = (kind, path) => ev(`(() => { const B = window.__ll3d.ballFx; if (!B.__orig) B.__orig = B.update; const P = ${path};
  B.update = function () { B.setTrailStyle(${JSON.stringify(kind)}); for (let t = 0; t <= P.at; t += 1 / 60) { const q = P.f(t), r = P.f(t + 0.01); B.__orig.call(B, q, { x: (r.x - q.x) * 100, y: (r.y - q.y) * 100, z: (r.z - q.z) * 100 }, 1 / 60, { owned: false }); } }; })()`);
const unfly = () => ev(`(() => { const B = window.__ll3d.ballFx; if (B.__orig) { B.update = B.__orig; delete B.__orig; } })()`);
const TRAIL_CAM = [[-1, 2.4, 8.5], [-2.5, 0.9, 0], 55];
const views = {
  kickoffTifoHome: async () => { await hold(`D.event({ type: "KICKOFF", first: true }, {})`); await setCam([-9, 3.2, 0], [-24, 3.4, 0], 60); },
  goalHomeScarves: async () => { await hold(`D.event({ type: "GOAL", team: 0, slot: -1 }, {})`); await setCam([-2, 3.5, 5], [-14, 3.2, -15], 60); },
  awayDismay: async () => { await hold(`D.event({ type: "GOAL", team: 0, slot: -1 }, {})`); await setCam([9, 3.2, 0], [24, 3, 0], 60); },
  boosFoul: async () => { await hold(`D.event({ type: "FOUL", team: 1, slot: 7, victim: 2 }, { teamOf: s => (s < 5 ? 0 : 1) })`); await setCam([-9, 3.2, 0], [-24, 3.4, 0], 60); },
  dugouts: async () => { await release(); await ev(`window.__ll3d.stadium.setBench(0, 4); window.__ll3d.stadium.setBench(1, 2)`); await setCam([-3, 2.4, -5], [-3, 0.9, -13.5], 62); },
  photographersCorner: async () => { await setCam([13, 2.4, 7], [22, 0.9, -5], 60); },
  roofLedRing: async () => { await setCam([0, 2.5, 2], [0, 12.5, 16], 70); },
  jumbotron: async () => { await ev(`window.__ll3d.stadium.setScoreboard({ score: [2, 1], clock: 83, half: 2, phase: "play", teams: [{ name: "Labo Alpha", color: "#00F0FF" }, { name: "Labo Oméga", color: "#FF00E5" }], scorer: { name: "Marie Curie", team: 0 } })`); await setCam([0, 11.2, 10], [0, 13, 0], 45); },
  jumbotronBrand: async () => { await ev(`window.__ll3d.stadium.setBrandDrawer((g, cx, cy, s) => { g.save(); g.fillStyle = "#B8FF00"; g.beginPath(); g.arc(cx, cy, s * 0.45, 0, Math.PI * 2); g.fill(); g.fillStyle = "#050508"; g.font = "900 " + Math.round(s * 0.3) + "px Arial"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("PSS", cx, cy); g.restore(); })`); await setCam([0, 11.2, 10], [0, 13, 0], 45); },
  glassRipple: async () => { await ev(`(() => { const S = window.__ll3d.stadium; let k = 0; clearInterval(window.__hold); window.__hold = setInterval(() => { S.glassImpact({ x: 4 + (k++ % 3) * 2.5, y: 1.2, z: 11.9 }, 1.4); }, 500); })()`); await setCam([6, 2, 3], [6, 1.5, 12], 60); },
  glassAged: async () => { await release(); await ev(`(() => { const L = window.__ll3d, g = L.scene.getObjectByName("glass"), U = g.material.uniforms, p = L.pipeline, o = window.__origRender || p.render; window.__origRender = o;
      // impacts « vieillis » artificiellement juste avant chaque rendu (âges 0,08 / 0,3 / 0,55 s) : capture indépendante de la cadence logicielle
      p.render = function () { const t = U.uTime.value; const P = [[3, 0.08], [6.5, 0.3], [10, 0.55]]; P.forEach(([x, age], i) => { U.uHits.value[i].set(x, 1.3, 12, t - age); U.uHitAmp.value[i] = 1.3; }); U.uHitOn.value = 1; return o.apply(this, arguments); }; })()`); await setCam([6.5, 1.8, 5], [6.5, 1.4, 12], 60); },
  posts: async () => { await release(); await setCam([16.5, 1.6, 3.5], [20, 1.2, 2.2], 50); },
  olaWide: async () => { await ev(`(() => { const S = window.__ll3d.stadium; S.crowdDirector.event({ type: "GOAL", team: 1, slot: -1 }, {}); })()`); await setCam([0, 17, 24], [0, 0, -2], 50); },
  cornerFlag: async () => { await setCam([17.5, 1.4, 9.5], [20.6, 1.1, 12.5], 50); },
  tvCam: async () => { await setCam([0, 12.5, 27], [0, 0.4, 0], 38); },
  tactical: async () => { await setCam([0, 36, 21], [0, 0, 0], 46); },
  goalCam: async () => { await setCam([28.5, 5.2, 0], [4, 0.9, 0], 52); },
  // A5 : gazon
  turfTv: async () => { await setCam([0, 12.5, 27], [0, 0.4, 0], 38); },
  turfTvOpposite: async () => { await setCam([0, 12.5, -27], [0, 0.4, 0], 38); },
  turfGoalMouth: async () => { await setCam([11, 3.2, 5.5], [18.5, 0, 0], 50); },
  turfCentre: async () => { await setCam([-6, 4.5, 6], [0, 0, 0], 50); },
  turfScars: async () => { await ev(`(() => { const S = window.__ll3d.stadium; if (window.__scarred) return; window.__scarred = true;
      S.scar({ x: -3.5, z: 2.2, dx: 0.94, dz: 0.34, len: 2.6, width: 0.42, depth: 0.85 }); S.scar({ x: -0.5, z: -1.5, dx: -0.3, dz: 0.95, len: 1.6, width: 0.42, depth: 0.85 });
      S.scar({ x: 2.5, z: 1.2, dx: 0, dz: 1, len: 1.8, width: 0.62, depth: 0.7 }); S.scar({ x: 1, z: 3.6, dx: 1, dz: 0, len: 0.75, width: 0.26, depth: 0.32 }); })()`); await setCam([-1.5, 3.2, 8], [-0.5, 0, 0.8], 50); },
  turfScarsTop: async () => { await views.turfScars(); await setCam([0, 9.5, 4.5], [0, 0, 0.8], 50); },
  // A5 : traînées (frappe neutre, enveloppée, puissante, passe parfaite)
  trailPlain: async () => { await fly("plain", `{ at: 0.42, f: t => ({ x: -10 + 18 * t, y: 0.6 + 2.2 * t - 2 * t * t, z: -1 }) }`); await setCam(...TRAIL_CAM); },
  trailCurl: async () => { await fly("curl", `{ at: 0.5, f: t => ({ x: -10 + 18 * t, y: 0.6 + 1.6 * t - 1.5 * t * t, z: -2.5 + 9 * t * t }) }`); await setCam(...TRAIL_CAM); },
  trailPower: async () => { await fly("power", `{ at: 0.36, f: t => ({ x: -11 + 26 * t, y: 0.5 + 1.2 * t, z: -1 }) }`); await setCam(...TRAIL_CAM); },
  trailPass: async () => { await fly("perfectPass", `{ at: 0.75, f: t => ({ x: -9 + 10 * t, y: 0.13, z: -1.5 + 1.5 * t }) }`); await setCam(...TRAIL_CAM); },
  trailEnd: async () => { await unfly(); await setCam(...TRAIL_CAM); },
};
const names = ONLY.length ? ONLY : Object.keys(views);
for (const n of names) {
  try { await views[n](); await frames(2); await shot(`${Q}-${n}`); }
  catch (e) { console.log(n, "ERREUR", e.message); }
}
await release();
const info = await ev(`(() => { const r = window.__ll3d.renderer; return { programs: r.info.programs?.length, env: !!window.__ll3d.stadium.environment, quality: window.__ll3d.quality }; })()`);
console.log(JSON.stringify(info));
console.log("journal :", errs.length ? errs.slice(0, 12).join("\n") : "aucune erreur");
ws.close(); chrome.kill(); process.exit(0);
