// Vérification W-057 A3 / A4 dans le vrai jeu (Arène solo contre les bots, partie locale dans le navigateur) :
//  - probe  : états d'animation observés, événements joués au temps de rendu (jamais avant l'image où ils se
//             produisent, B4) et rejoués au ralenti, changements de niveau de la qualité adaptative SANS nouveau
//             programme de shaders (B6, B10), erreurs de console ;
//  - scenes : situations provoquées dans la simulation locale (window.__llLocal) puis figées en pause : but (course
//             des coéquipiers, célébrations, abattement), coup franc (mur, mains sur les hanches), gardien ballon en main.
// Usage : node scripts/render-anim-probe.mjs <url> <probe|scenes> [niveau=high] [secondes=120] [dossier=<tmp>/pss-anim]
//   ADAPTIVE=0 : qualité verrouillée (probe : adaptative par défaut, pour provoquer des changements de niveau)
// Rendu logiciel (SwiftShader) : ~1 image/s ; la qualité adaptative descend donc jusqu'à « low » ×0,6 en probe.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import WebSocket from "ws";

const BASE = process.argv[2] || process.env.SMOKE_URL || "http://localhost:8791";
const MODE = process.argv[3] || "probe";
const Q = process.argv[4] || "high";
const SECS = Number(process.argv[5] || 120);
const OUT = process.argv[6] || path.join(tmpdir(), "pss-anim");
const ADAPT = MODE === "probe" ? process.env.ADAPTIVE !== "0" : false;
mkdirSync(OUT, { recursive: true });
const exe = [process.env.CHROME, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"].filter(Boolean).find(p => existsSync(p));
if (!exe) { console.error("Aucun navigateur Chrome/Edge trouvé (variable CHROME)."); process.exit(2); }
const port = 9300 + Math.floor(Math.random() * 500);
const chrome = spawn(exe, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${path.join(tmpdir(), "ll-anim-" + Date.now())}`, "--window-size=1280,720", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--no-first-run", "about:blank"], { stdio: "ignore" });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let t; for (let i = 0; i < 60 && !t; i++) { try { t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === "page"); } catch { /* */ } await sleep(300); }
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.once("open", r));
let id = 0; const pending = new Map(); const errs = [];
ws.on("message", raw => { const m = JSON.parse(raw.toString()); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } if (m.method === "Runtime.exceptionThrown") errs.push("EXC " + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text)); if (m.method === "Runtime.consoleAPICalled" && (m.params.type === "error" || m.params.type === "warning")) errs.push(m.params.type + " " + m.params.args.map(a => a.value ?? a.description).join(" ").slice(0, 300)); });
const cmd = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async e => { const r = await cmd("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || "eval"); return r.result?.result?.value; };
const waitFor = async (e, ms = 90000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await ev(e)) return; } catch { /* */ } await sleep(250); } throw new Error("timeout " + e); };
const mouse = async (x, y) => { for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await cmd("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 }); };
const click = async text => { const c = await ev(`(() => { const e = [...document.querySelectorAll("button")].find(b => b.textContent.includes(${JSON.stringify(text)}) && !b.disabled); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`); if (!c) throw new Error("no button " + text); await mouse(c.x, c.y); };
const key = code => ev(`(() => { const k = (t, c) => window.dispatchEvent(new KeyboardEvent(t, { code: c, bubbles: true })); k("keydown", "${code}"); setTimeout(() => k("keyup", "${code}"), 120); })()`);
const shot = async name => { const r = await cmd("Page.captureScreenshot", { format: "jpeg", quality: 74 }); const f = path.join(OUT, name + ".jpg"); writeFileSync(f, Buffer.from(r.result.data, "base64")); console.log("capture", f); };
const frames = n => ev(`new Promise(res => { const p = window.__ll3d.pipeline; const o = p.render; let k = 0; p.render = function () { const r = o.apply(this, arguments); if (++k >= ${n}) { p.render = o; res(k); } return r; }; })`);
const SIM = "[...window.__llLocal.rooms.values()].find(r => r.sim).sim";
const programs = () => ev("window.__ll3d.renderer.info.programs.map(p => p.name + '#' + p.id)");

await cmd("Runtime.enable"); await cmd("Page.enable");
await cmd("Emulation.setDeviceMetricsOverride", { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
await cmd("Page.navigate", { url: `${BASE}/?r=${Date.now()}#/` }); await waitFor(`document.readyState === "complete" && !!document.querySelector("header")`);
await ev(`localStorage.setItem("ll.lang", "fr"); localStorage.setItem("ll.settings", JSON.stringify({ quality: "${Q}", adaptiveQuality: ${ADAPT}, camera: "far", showHelp: false }))`);
await cmd("Page.navigate", { url: `${BASE}/?r=${Date.now()}#/arena` }); await waitFor(`(document.body?.innerText || "").toLowerCase().includes("niveau des bots")`);
await sleep(500); await click("3 min"); await sleep(300); await click("Jouer");
await waitFor(`[...document.querySelectorAll("button")].some(b => /Coup d'envoi/.test(b.textContent))`); await sleep(400);
await click("Coup d'envoi");
await waitFor(`!!window.__ll3d?.latest`, 120000);

if (MODE === "probe") {
  const t0 = Date.now();
  const start = await ev(`({ q: window.__ll3d.qualityStats, programs: window.__ll3d.renderer.info.programs.length })`);
  console.log("départ", JSON.stringify(start));
  let prevNames = await programs(), lastLevel = `${start.q.level}×${start.q.scale}`;
  const states = {}, levels = [], newPrograms = [], fired = new Map(), trails = {}, scars = new Map(); // A5 : traînées vues, marques au sol
  while (Date.now() - t0 < SECS * 1000) {
    let s; try { s = await ev(`(() => { const L = window.__ll3d; return L && { anims: L.anims, q: L.qualityStats, n: L.renderer.info.programs.length, ev: L.events, ph: L.latest?.ph, trail: L.trail, scars: L.scars }; })()`); } catch { s = null; }
    if (!s) { await sleep(500); continue; }
    for (const a of s.anims) states[a.state] = (states[a.state] || 0) + 1;
    for (const f of s.ev.fired) fired.set(f.type + ":" + f.t + ":" + f.replay, f);
    if (s.trail?.visible) trails[s.trail.kind] = (trails[s.trail.kind] || 0) + 1;
    for (const m of s.scars || []) scars.set(m.kind + ":" + m.t + ":" + m.x, m);
    const lv = `${s.q.level}×${s.q.scale}`;
    if (s.n !== prevNames.length) { const names = await programs(); const added = names.filter(n => !prevNames.includes(n)); newPrograms.push({ at: (Date.now() - t0) / 1000, level: lv, added }); prevNames = names; }
    if (lv !== lastLevel) { levels.push({ at: +((Date.now() - t0) / 1000).toFixed(1), from: lastLevel, to: lv, programs: s.n }); lastLevel = lv; }
    await sleep(700);
  }
  const end = await ev(`({ q: window.__ll3d.qualityStats, programs: window.__ll3d.renderer.info.programs.length, score: window.__ll3d.latest.s })`);
  await shot(`probe-${Q}-final`);
  const all = [...fired.values()], live = all.filter(f => !f.replay && f.rt != null);
  const lag = live.map(f => f.rt - f.t), ahead = live.map(f => f.latest - f.rt);
  const summary = {
    quality: Q, adaptive: ADAPT, seconds: SECS, start, end, levels, newPrograms, states,
    trailsVisible: trails, shotStyles: all.filter(f => f.type === "SHOT" && !f.replay).reduce((o, f) => ((o[f.style || "?"] = (o[f.style || "?"] || 0) + 1), o), {}), scars: { count: scars.size, byKind: [...scars.values()].reduce((o, m) => ((o[m.kind] = (o[m.kind] || 0) + 1), o), {}), sample: [...scars.values()].slice(0, 6) },
    events: { live: live.length, replayed: all.filter(f => f.replay).length, late: all.filter(f => f.late).length, types: [...new Set(all.map(f => f.type))],
      // temps de rendu au déclenchement − temps de l'événement : ≥ 0 (jamais avant l'image où il se produit)
      renderMinusEvent: lag.length ? { min: Math.min(...lag), max: Math.max(...lag) } : null,
      // dernier instantané reçu − temps de rendu au déclenchement : avance qu'avait l'ancien déclenchement à réception
      latestMinusRender: ahead.length ? { min: Math.min(...ahead), max: Math.max(...ahead) } : null },
    errors: errs.slice(0, 20),
  };
  writeFileSync(path.join(OUT, `probe-${Q}.json`), JSON.stringify(summary, null, 1));
  console.log(JSON.stringify(summary, null, 1));
} else {
  await waitFor(`window.__ll3d.latest.ph === "play"`, 120000);
  await ev(`(() => { const L = window.__ll3d, p = L.pipeline, o = p.render; window.__cam = null;
    p.render = function () { const c = window.__cam; if (c) { L.camera.position.set(...c.p); L.camera.fov = c.fov || 55; L.camera.updateProjectionMatrix(); L.camera.lookAt(...c.t); L.camera.updateMatrixWorld(); } return o.apply(this, arguments); };
    const st = document.createElement("style"); st.textContent = "body * { visibility: hidden !important; } canvas { visibility: visible !important; }"; window.__hideUi = on => { if (on) document.head.appendChild(st); else st.remove(); }; })()`);
  const setCam = (p, tg, fov = 50) => ev(`window.__cam = { p: ${JSON.stringify(p)}, t: ${JSON.stringify(tg)}, fov: ${fov} }`);
  // Échap : passe le ralenti, ouvre le menu et met la partie solo en pause (image figée au temps de rendu)
  const pause = async () => { await key("Escape"); await waitFor(`!!document.querySelector(".hud-menu")`, 30000); await ev("window.__hideUi(true)"); };
  const resume = async () => { await ev("window.__hideUi(false); window.__cam = null"); await key("Escape"); await waitFor(`!document.querySelector(".hud-menu")`, 30000); };
  const sinceFired = (type, s) => `(() => { const L = window.__ll3d, f = L.events.fired.filter(e => e.type === "${type}" && !e.replay).pop(); return f && L.renderTime - f.t >= ${s}; })()`;
  const anims = () => ev(`window.__ll3d.anims.map(a => a.slot + ":" + a.state + (a.variant != null ? "/" + a.variant : ""))`);
  const scenes = {
    async goal() { // l'équipe 0 attaque vers +x ; le joueur 3 marque, passeur 2
      await ev(`(() => { const s = ${SIM}, P = s.players, set = (i, x, z) => Object.assign(P[i], { x, z, vx: 0, vz: 0 });
        set(3, 16.8, 2.2); set(1, 9, -5); set(2, 11, 6.5); set(4, 6, 1); set(0, -17, 0); set(6, 13.5, -4); set(7, 15, 5.5); set(8, 10, 2.5); set(9, 12, -8); set(5, 19.3, -2.2);
        Object.assign(s.ball, { x: 19.75, y: 0.6, z: 1.2, vx: 16, vy: 0, vz: 0, owner: -1, last: 3, prev: 2, prevT: s.time, curl: 0 }); })()`);
      await waitFor(`window.__ll3d.latest.ph === "goal"`, 20000);
      await waitFor(sinceFired("GOAL", 1.4), 30000);
      await pause();
      console.log("but", JSON.stringify(await anims()), JSON.stringify(await ev("({ rt: window.__ll3d.renderTime, ph: window.__ll3d.latest.ph, replay: window.__ll3d.replay, paused: window.__ll3d.paused, goal: window.__ll3d.events.fired.filter(e => e.type === \"GOAL\").pop() })")));
      await setCam([9.5, 3.6, 10.5], [15.5, 0.9, 1.5], 46); await frames(3); await shot(`scene-${Q}-goal-scorer`);
      await setCam([7, 3.2, -6.5], [13.5, 0.9, 1], 50); await frames(2); await shot(`scene-${Q}-goal-wide`);
      await resume();
      await waitFor(`window.__ll3d.latest.ph === "play"`, 30000);
    },
    async freekick() {
      await ev(`(() => { const s = ${SIM}, P = s.players; Object.assign(P[2], { x: 9, z: 3, vx: 0, vz: 0 });
        for (const [i, x, z] of [[6, 12, 2], [7, 12.5, 4.5], [8, 15, -3], [9, 10, -6]]) Object.assign(P[i], { x, z, vx: 0, vz: 0 });
        s.ball.owner = -1; s.startSetPiece("freekick", P[2]); })()`);
      await waitFor(`window.__ll3d.latest.ph === "setpiece"`, 10000);
      await waitFor(sinceFired("FREEKICK", 1.2), 30000);
      await pause();
      console.log("coup franc", JSON.stringify(await anims()));
      await setCam([6.5, 2.6, 4.8], [14, 1, 2.5], 48); await frames(3); await shot(`scene-${Q}-freekick-wall`);
      await resume();
      await waitFor(`window.__ll3d.latest.ph === "play"`, 30000);
    },
    async keeper() { // gardien 5 (équipe 1, but en +x) ballon en main, joueurs éloignés
      await ev(`(() => { const s = ${SIM}, k = s.players[5]; Object.assign(k, { x: 17.5, z: 0.5, vx: 0, vz: 0, facing: Math.PI });
        for (const p of s.players) if (p !== k) Object.assign(p, { x: Math.min(p.x, 2) - 4, vx: 0, vz: 0 });
        s.ball.owner = -1; s.giveBall(k); k.holdUntil = s.time + 6; k.kickCd = 5; })()`);
      await waitFor(`window.__ll3d.anims.some(a => a.slot === 5 && a.state === "hold")`, 20000);
      await sleep(600);
      await pause();
      console.log("gardien", JSON.stringify(await ev("({ k: window.__ll3d.anims[5], ball: window.__ll3d.ball })")));
      await ev(`(() => { const a = window.__ll3d.anims[5]; window.__cam = { p: [a.x + 3.2 * Math.sin(a.yaw) + 0.8, 1.7, a.z + 3.2 * Math.cos(a.yaw) + 0.9], t: [a.x, 1.0, a.z], fov: 40 }; })()`);
      await frames(3); await shot(`scene-${Q}-keeper-hold`);
      await resume();
    },
  };
  for (const n of (process.env.SCENES || "goal,freekick,keeper").split(",")) { try { await scenes[n](); } catch (e) { console.log(n, "ERREUR", e.message); try { await ev("window.__hideUi(false); window.__cam = null"); } catch { /* */ } } }
}
console.log("journal :", errs.length ? errs.slice(0, 12).join("\n") : "aucune erreur");
ws.close(); chrome.kill(); process.exit(0);
