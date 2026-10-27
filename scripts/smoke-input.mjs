// Test navigateur des contrôles (W-060) : manette simulée (API Gamepad remplacée avant tout script de la page),
// souris avec verrouillage du pointeur simulé, clavier, tactile ; Chrome/Edge sans interface (protocole DevTools).
// Plan de test de map/input.md §8 : P1–P12 (palier B, manette), M1–M12 (palier C, souris), D1–D2 (palier D, tactile),
// plus la navigation à la manette dans l'interface. Les messages envoyés par le client sont espionnés sur le lobby
// local (window.__llLocal, match solo exécuté dans la page) : bits BTN, direction, visée, temps de simulation.
// Usage : node scripts/smoke-input.mjs [url=SMOKE_URL|http://localhost:8795 (serveur de test du lot ; jamais la recette 8787)]
//         [dossier=smoke-out/input] [groupes=all|pad,mouse,hud,touch,nav,settings]
//   pad : M11 puis P1–P11 (schéma « flèches ») · mouse : M0 (sonde du vrai verrouillage) puis M1–M10 (clavier + souris)
//   hud : M12 (entraînement) · touch : D1–D2 · nav : navigation à la manette (focus toujours déplacé à la manette)
//   et ses effets de bord (LB/RB, liste des langues, dérive du stick droit, B sur un lien direct, bouton « précédent »)
//   · settings : P12 (réaffectation)
//   SMOKE_SLOW=2 multiplie les attentes ; SMOKE_STEPS=P6,P7 ne joue que ces étapes (mises en place comprises).
//   Code de sortie : 0 si aucune étape ✖, 1 sinon.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import WebSocket from "ws";

const BASE = process.argv[2] || process.env.SMOKE_URL || "http://localhost:8795";
const OUT = process.argv[3] || "smoke-out/input"; // dossier ignoré par git
const ONLY = (process.argv[4] || "all").split(",");
const run = k => ONLY.includes("all") || ONLY.includes(k);
// SMOKE_STEPS=P6,P7 : ne joue que ces étapes (repère en tête du nom) dans les groupes choisis ; mise en place toujours jouée
const STEPS = (process.env.SMOKE_STEPS || "").split(",").map(x => x.trim()).filter(Boolean);
const wanted = name => !STEPS.length || /^Mise en place/.test(name) || STEPS.some(k => name.startsWith(k + " ") || name.startsWith(k + "("));
mkdirSync(OUT, { recursive: true });
const CANDIDATES = [process.env.CHROME, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"].filter(Boolean);
const exe = CANDIDATES.find(p => existsSync(p));
if (!exe) { console.error("Aucun navigateur Chrome/Edge trouvé (variable CHROME)."); process.exit(2); }

const port = 9300 + Math.floor(Math.random() * 500);
const profile = path.join(tmpdir(), "ll-input-" + Date.now());
const chrome = spawn(exe, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--window-size=1366,900", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required", "--no-first-run", "about:blank"], { stdio: "ignore" });
// SMOKE_SLOW (défaut 1) : un seul facteur qui multiplie toutes les attentes (waitFor et sleep),
// pour les machines lentes sous rendu logiciel. Chargement de page : jusqu'à 60 s × facteur.
const SLOW = Math.max(0.1, Number(process.env.SMOKE_SLOW) || 1);
const waitMs = ms => ms * SLOW;
const sleep = ms => new Promise(r => setTimeout(r, waitMs(ms)));
const tick = ms => new Promise(r => setTimeout(r, ms)); // cadence de sondage (et décalage stick → bouton mesuré) : non multipliée volontairement
const PAGELOAD = 60000;
if (SLOW !== 1) console.log(`SMOKE_SLOW ×${SLOW} : toutes les attentes sont multipliées.`);

async function target() {
  for (let i = 0; i < 50; i++) { try { const l = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); const p = l.find(x => x.type === "page"); if (p) return p; } catch { /* démarrage */ } await sleep(200); }
  throw new Error("DevTools injoignable");
}
const t = await target();
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise(r => ws.once("open", r));
let id = 0; const pending = new Map(); const logs = [];
ws.on("message", raw => {
  const m = JSON.parse(raw.toString());
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === "Runtime.exceptionThrown") logs.push("EXCEPTION " + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") logs.push("ERROR " + m.params.args.map(a => a.value ?? a.description).join(" "));
});
const cmd = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
// valeurs non sérialisables en JSON (-0, NaN, ±Infinity) : renvoyées par le protocole dans unserializableValue
const evaluate = async expr => { const r = await cmd("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || "eval"); const v = r.result?.result; return v?.unserializableValue != null ? Number(v.unserializableValue) : v?.value; };
const shot = async name => { const r = await cmd("Page.captureScreenshot", { format: "jpeg", quality: 72 }); writeFileSync(path.join(OUT, name + ".jpg"), Buffer.from(r.result.data, "base64")); console.log("📸", name); };
const has = (...needles) => `(${JSON.stringify(needles.map(n => n.toLowerCase()))}).some(n => (document.body?.innerText || "").toLowerCase().includes(n))`;
const waitFor = async (expr, ms = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < waitMs(ms)) { if (await evaluate(expr)) return true; await tick(250); } throw new Error("Attente dépassée : " + expr.slice(0, 160)); };
const size = (width, height, mobile = false) => cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
const mouse = (type, x, y, button = "left", extra = {}) => cmd("Input.dispatchMouseEvent", { type, x, y, button, clickCount: 1, ...extra });
const mouseAt = async (x, y, button = "left") => { await cmd("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }); for (const type of ["mousePressed", "mouseReleased"]) await mouse(type, x, y, button); };
const centerOf = async sel => evaluate(`(() => { const e = ${sel}; if (!e) return null; e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
// animations d'entrée finies (cartes en cascade, transitions de page) : sinon le centre calculé glisse avant le clic et le
// clic tombe à côté (module d'entraînement non choisi, bouton manqué) ; les animations infinies (pulsations) restent
const settled = () => waitFor(`document.getAnimations().every(a => a.playState !== "running" || a.effect?.getComputedTiming?.().iterations === Infinity)`, 3000).catch(() => false);
const realClickText = async text => {
  await settled();
  const c = await centerOf(`[...document.querySelectorAll("button")].find(b => b.textContent.toLowerCase().includes(${JSON.stringify(text.toLowerCase())}) && !b.disabled)`);
  if (!c) throw new Error("bouton introuvable : " + text);
  await sleep(150); await mouseAt(c.x, c.y);
};
const KEYS = { ArrowUp: ["ArrowUp", 38], F1: ["F1", 112] };
// vraie touche (protocole DevTools) maintenue holdMs
const realKey = async (code, holdMs = 120) => {
  const [key, vk] = KEYS[code] || [code, 0];
  await cmd("Input.dispatchKeyEvent", { type: "rawKeyDown", code, key, windowsVirtualKeyCode: vk });
  await sleep(holdMs);
  await cmd("Input.dispatchKeyEvent", { type: "keyUp", code, key, windowsVirtualKeyCode: vk });
};
const prefs = settings => evaluate(`localStorage.setItem("ll.lang", "fr"); localStorage.setItem("ll.settings", JSON.stringify(${JSON.stringify(settings || {})}))`);
const go = async hash => { await cmd("Page.navigate", { url: `${BASE}/?r=${Date.now()}${hash}` }); await waitFor(`document.readyState === "complete" && !!document.querySelector("header")`, PAGELOAD); await sleep(600); };

// Installé avant tout script de la page : manette simulée, verrouillage du pointeur simulé, utilitaires d'inspection.
await cmd("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
  const B = () => ({ pressed: false, touched: false, value: 0 });
  const pad = { id: "Fake Xbox Controller (STANDARD GAMEPAD Vendor: 045e Product: 02ea)", index: 0, connected: true, mapping: "standard", timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, B),
    vibrationActuator: { type: "dual-rumble", effects: ["dual-rumble", "trigger-rumble"], calls: [], playEffect(type, p) { this.calls.push({ type, ...p, at: performance.now() }); return Promise.resolve("complete"); }, reset() { return Promise.resolve("complete"); } } };
  const slots = [null, null, null, null];
  Object.defineProperty(Navigator.prototype, "getGamepads", { configurable: true, value() { return slots.slice(); } });
  const fire = type => { const e = new Event(type); Object.defineProperty(e, "gamepad", { value: pad }); window.dispatchEvent(e); };
  window.__fakePad = { pad, slots,
    connect(mapping = "standard") { pad.mapping = mapping; slots[0] = pad; pad.connected = true; pad.timestamp = performance.now(); fire("gamepadconnected"); },
    disconnect() { slots[0] = null; pad.connected = false; fire("gamepaddisconnected"); },
    press(i, v = 1) { pad.buttons[i] = { pressed: v > 0.5, touched: v > 0, value: v }; pad.timestamp = performance.now(); },
    release(i) { pad.buttons[i] = B(); pad.timestamp = performance.now(); },
    axes(a) { pad.axes = a.slice(); pad.timestamp = performance.now(); } };
  // vrai verrouillage du pointeur conservé pour la sonde M0 (le jeu, lui, reçoit le verrouillage simulé ci-dessous)
  const nativeReq = Element.prototype.requestPointerLock, nativeExit = Document.prototype.exitPointerLock;
  const nativeGet = Object.getOwnPropertyDescriptor(Document.prototype, "pointerLockElement")?.get;
  window.__realLock = { res: null,
    arm(target) { target.addEventListener("mousedown", () => { try { const r = nativeReq.call(target); window.__realLock.res = "demandé"; Promise.resolve(r).then(() => { window.__realLock.res = "accordé"; }, e => { window.__realLock.res = "refusé (" + (e?.name || e) + ")"; }); } catch (e) { window.__realLock.res = "exception (" + e.name + ")"; } }, { once: true }); },
    element() { return nativeGet ? nativeGet.call(document) : undefined; }, exit() { try { nativeExit.call(document); } catch { /* rien */ } } };
  let el = null;
  Object.defineProperty(Document.prototype, "pointerLockElement", { configurable: true, get() { return el; } });
  Element.prototype.requestPointerLock = function (opts) { el = this; window.__lockReq = (window.__lockReq || 0) + 1; window.__lockOpts = opts; queueMicrotask(() => document.dispatchEvent(new Event("pointerlockchange"))); return Promise.resolve(); };
  Document.prototype.exitPointerLock = function () { if (!el) return; el = null; queueMicrotask(() => document.dispatchEvent(new Event("pointerlockchange"))); };
  window.__browserEsc = () => { if (!el) return; el = null; document.dispatchEvent(new Event("pointerlockchange")); }; // Échap du navigateur (keydown non transmis)
  // utilitaires : match solo local, joueur contrôlé, mise en situation, caméra, messages espionnés
  window.__si = {
    room() { return [...(window.__llLocal?.rooms?.values() || [])].find(r => r.mode === "arena"); },
    me() { const r = this.room(), s = r.sim, i = window.__ll3d.mySlot, p = s.players[i]; return { i, x: p.x, z: p.z, sp: Math.hypot(p.vx, p.vz), team: p.team, facing: p.facing, cd: p.skillCd - s.time, t: s.time, own: s.ball.owner === i, phase: s.phase }; },
    // joueur au point (x, z) dans le repère de son équipe (x > 0 = vers le but adverse), à l'arrêt, recharges remises à zéro ;
    // adversaires regroupés devant leur but (figés si freeze) ; ballon : à soi, à un adversaire proche (opp) ou à un coéquipier (mate)
    setup(o = {}) {
      const r = this.room(), s = r.sim, i = window.__ll3d.mySlot, p = s.players[i], sg = p.team === 0 ? 1 : -1;
      if (s.setPiece) s.endSetPiece();
      s.phase = "play"; s.playClock = Math.min(s.playClock, s.halfSeconds * s.half - 60);
      Object.assign(p, { x: sg * (o.x ?? -3), z: sg * (o.z ?? 0), vx: 0, vz: 0, facing: sg > 0 ? 0 : Math.PI, skillCd: 0, kickCd: 0, tackleCd: 0, stunUntil: 0, diveUntil: 0, feintedUntil: 0, shootLock: false, charging: false, charge: 0 });
      const opp = s.players.filter(q => q.team !== p.team);
      opp.forEach((q, k) => { Object.assign(q, { x: sg * 18, z: (k % 2 ? 1 : -1) * (3 + 2 * k), vx: 0, vz: 0, charging: false, charge: 0, stunUntil: o.freeze ? s.time + 30 : 0 }); });
      if (o.ball === "opp") { const q = opp.find(q => q.slot % 5 !== 0); Object.assign(q, { x: p.x + sg * (o.oppD ?? 8), z: p.z, stunUntil: s.time + 30 }); s.ball.owner = q.slot;
        // coéquipiers (bots) renvoyés loin du porteur pour qu'il garde le ballon pendant la mesure
        s.players.filter(m => m.team === p.team && m.slot !== i).forEach((m, k) => Object.assign(m, { x: sg * -17, z: (k % 2 ? 1 : -1) * (2 + 2 * k), vx: 0, vz: 0, stunUntil: s.time + 30 })); }
      else if (o.ball === "mate") { const q = s.players.find(m => m.team === p.team && m.slot !== i && m.slot % 5 !== 0); Object.assign(q, { x: sg * -12, z: 0 }); s.ball.owner = q.slot; }
      else if (o.ball !== false) s.ball.owner = i;
      // calm : tous les autres joueurs figés (porteur compris) — aucune action, aucun but pendant la mesure
      if (o.calm) s.players.forEach(q => { if (q.slot !== i) Object.assign(q, { vx: 0, vz: 0, stunUntil: s.time + 30 }); });
      return { sg, team: p.team, slot: i, t: s.time };
    },
    // fin d'une mise en place « calm » : les autres joueurs reprennent (les étapes suivantes en ont besoin)
    release() { const s = this.room().sim, i = window.__ll3d.mySlot; s.players.forEach(q => { if (q.slot !== i) q.stunUntil = 0; }); },
    skills(from) { const s = this.room().sim, i = window.__ll3d.mySlot; return s.events.slice(from).filter(e => e.type === "SKILL" && e.slot === i); },
    lastSkillT() { const s = this.room().sim, i = window.__ll3d.mySlot; for (let k = s.events.length - 1; k >= 0; k--) { const e = s.events[k]; if (e.type === "SKILL" && e.slot === i) return e.t; } return -Infinity; },
    camYaw() { const e = window.__ll3d.camera.matrixWorld.elements; return Math.atan2(-e[10], -e[8]); },
    camDist() { const c = window.__ll3d.camera.position, L = window.__ll3d.latest.p[window.__ll3d.mySlot]; return Math.hypot(c.x - L[0], c.y - 1, c.z - L[1]); },
    // espion : chaque message reçu par le lobby local, avec l'heure de la page, le temps de simulation, la vitesse de son joueur
    // et ob = un adversaire a le ballon (condition du pressing contextuel)
    spy() { const L = window.__llLocal; if (!L || L.__spy) return; L.__log = []; const h = L.handle.bind(L);
      L.handle = (cid, m) => { const r = window.__si.room(), p = r?.sim?.players?.[window.__ll3d?.mySlot]; const o = r?.sim?.players?.[r?.sim?.ball?.owner];
        L.__log.push({ ...m, at: performance.now(), st: r?.sim?.time, sp: p ? Math.hypot(p.vx, p.vz) : null, f: p?.facing, ob: !!(o && p && o.team !== p.team) }); return h(cid, m); }; L.__spy = 1; },
    sent(since = 0, t = "a.in") { return (window.__llLocal?.__log || []).filter(m => m.t === t && m.at > since); },
  };
})();` });

const results = [];
const info = s => { results.push(["ℹ", s]); console.log("ℹ", s); };
const step = async (name, fn) => { if (!wanted(name)) return; const t0 = Date.now(); try { await fn(); results.push(["✔", name + ` (${Math.round((Date.now() - t0) / 1000)} s)`]); } catch (e) { results.push(["✖", name + " — " + e.message]); } console.log(results.at(-1).join(" ")); };
const check = (cond, msg) => { if (!cond) throw new Error(msg); };
const notRun = (name, why) => { results.push(["⊘", name + " — non exécutable sans interface : " + why]); console.log(results.at(-1).join(" ")); };

await cmd("Runtime.enable"); await cmd("Page.enable");
await cmd("Emulation.setFocusEmulationEnabled", { enabled: true }); // la page garde le focus clavier (sans fenêtre)
await size(1366, 900);
await go("#/");

// BTN (shared/rooms/arenaRoom.js) : sprint 1, shoot 2, pass 4, lob 8, tackle 16, pu 32, aimFace 64, call 128, skill 256, pu2 512, press 1024
const BTN = { sprint: 1, shoot: 2, pass: 4, lob: 8, tackle: 16, pu: 32, aimFace: 64, call: 128, skill: 256, pu2: 512, press: 1024 };
const SI = (expr) => evaluate(`window.__si.${expr}`);
const now = () => evaluate("performance.now()");
const sent = (since, t = "a.in") => SI(`sent(${since}, ${JSON.stringify(t)})`);
const pad = (fn, ...a) => evaluate(`window.__fakePad.${fn}(${a.map(x => JSON.stringify(x)).join(",")})`);
// appui maintenu au moins deux images (rendu logiciel : une image peut dépasser 500 ms)
// manette branchée (les étapes P2–P9 peuvent être jouées seules avec SMOKE_STEPS)
const ensurePad = async () => { if (!(await evaluate("!!window.__fakePad.slots[0]"))) { await evaluate(`window.__fakePad.pad.axes = [0, 0, 0, 0]`); await pad("connect"); await sleep(500); } };
// dernier a.in reçu par le serveur : stick au neutre
const stickNeutral = () => waitFor(`(() => { const l = window.__si.sent(0).at(-1); return !!l && !l.mx && !l.mz; })()`, 10000);
// appui maintenu jusqu'à l'effet attendu : la manette est sondée à chaque image et, à 0,5 image/s,
// un appui bref peut tomber entre deux images (à 60 images/s, un appui humain dure plusieurs images)
// images rendues : un relâchement doit être vu par au moins une image avant l'appui suivant (sinon pas de nouveau front)
const frames = (n = 2) => evaluate(`new Promise(r => { let k = 0; const f = () => (++k >= ${n} ? r(true) : requestAnimationFrame(f)); requestAnimationFrame(f); })`);
const holdUntil = async (i, expr, ms = 8000) => { await pad("press", i); try { return await waitFor(expr, ms); } finally { await pad("release", i); await frames(2); } };
const tap = async (i, ms = 700) => { await pad("press", i); await Promise.all([sleep(ms), frames(2)]); await pad("release", i); await frames(2); };
const fps = () => evaluate(`new Promise(r => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 2000) requestAnimationFrame(f); else r(+(n / 2).toFixed(1)); }; requestAnimationFrame(f); })`);
const me = () => SI("me()");
const setup = o => SI(`setup(${JSON.stringify(o || {})})`);
const skillKey = () => evaluate(`document.querySelector(".hud-skill .hud-pu-key")?.textContent || ""`);
// recharge du geste terminée côté serveur ET côté client (l'estimation du client avance au temps réel, plus vite que la simulation ralentie)
const skillReady = async () => { const t0 = await SI("lastSkillT()"); if (t0 > -Infinity) await waitFor(`window.__si.room().sim.time > ${t0} + 2.1`, 20000); };
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
async function startArena() {
  await go("#/arena"); await waitFor(has("Niveau des bots"));
  await realClickText("3 min"); await realClickText("Jouer");
  await waitFor(`[...document.querySelectorAll("button")].some(b => b.textContent.includes("Coup d'envoi"))`, 20000); await sleep(300);
  await realClickText("Coup d'envoi");
  await waitFor(`!!document.querySelector(".arena-root canvas") && !!window.__ll3d?.latest`, 30000);
  await waitFor(`window.__ll3d.latest.ph === "play"`, 40000);
  await SI("spy()");
}
const canvasCenter = () => centerOf(`document.querySelector(".arena-root canvas")`);
const ROUTE = () => evaluate("location.hash");

// ════════════════ Palier B : manette (et M11, schéma par défaut « flèches ») ════════════════
if (run("pad")) {
  let matchOk = false;
  await step("Mise en place : match solo de l'Arène, schéma par défaut (flèches, souris sans caméra)", async () => {
    await prefs({}); await startArena(); matchOk = true;
    info(`rendu : ${await fps()} images/s`);
  });
  const P = async (name, fn) => (matchOk ? step(name, fn) : notRun(name, "match non démarré"));

  await P("M11 schéma « flèches » : un clic sur le terrain ne verrouille pas la souris et n'envoie aucun bit", async () => {
    const c = await canvasCenter(); await evaluate(`window.__lockReq = 0`);
    const t0 = await now(); await mouseAt(c.x, c.y); await sleep(800);
    const ins = await sent(t0); const lockReq = await evaluate(`window.__lockReq || 0`);
    const bits = ins.filter(m => m.b !== 0);
    info(`M11 : clic → ${lockReq} demande(s) de verrouillage, ${ins.length} a.in dont ${bits.length} avec des bits`);
    check(lockReq === 0, "verrouillage demandé avec le schéma flèches"); check(bits.length === 0, "bits envoyés : " + JSON.stringify(bits.slice(0, 3)));
  });

  await P("P1 manette branchée, A : glyphes manette dans le HUD et l'aide ; stick au neutre, visée = regard du joueur sans le forcer", async () => {
    const k0 = await skillKey();
    // aide : affichée 15 s au coup d'envoi puis masquée ; on attend la fin de ces 15 s puis F1 la rouvre (sinon elle peut
    // disparaître au milieu de l'étape)
    await waitFor(`!document.querySelector(".hud-help")`, 20000); await realKey("F1");
    await waitFor(`!!document.querySelector(".hud-help")`, 8000);
    // scène figée avant la mesure : un but des bots pendant l'étape (remise en place au coup d'envoi = nouveau regard
    // entre le dernier a.in et le relevé) faussait la comparaison (run du 20/10 : « BUUUT ! » sur la capture, écart 2,2 rad)
    await setup({ x: -6, ball: "mate", calm: true }); await sleep(300);
    let k1, title, ins, face;
    try {
      await pad("connect"); await sleep(800);
      const t0 = await now(); await tap(0);
      await waitFor(`(document.querySelector(".hud-skill .hud-pu-key")?.textContent || "") !== ${JSON.stringify(k0)}`, 8000);
      k1 = await skillKey(); title = await evaluate(`document.querySelector(".hud-help div")?.textContent || ""`);
      await shot("p1-glyphes-manette");
      await sleep(300); ins = await sent(t0); face = (await me()).facing;
    } finally { await SI("release()"); }
    const forced = ins.filter(m => m.b & 64).length; const off = ins.length ? Math.max(...ins.slice(-3).map(m => Math.abs(wrap(m.aim - face)))) : NaN;
    info(`P1 : touche du geste ${k0} → ${k1} ; aide « ${title.trim()} » ; ${ins.length} a.in, ${forced} avec b & 64, écart visée / regard ${off.toFixed(3)} rad`);
    check(/Y/.test(k1) && /Manette/.test(title), "glyphes manette absents");
    check(forced === 0, "stick au neutre : la visée force le regard (b & 64)"); check(off < 0.05, `stick au neutre : visée différente du regard du joueur (visées ${JSON.stringify(ins.slice(-3).map(m => m.aim))}, regard ${face.toFixed(3)}, phase ${(await me()).phase})`);
  });

  await P("P2 stick gauche vers l'avant : mx > 0,9 et le joueur avance", async () => {
    await ensurePad();
    await setup({ x: -6, ball: "mate" }); await sleep(300);
    const p0 = await me(); const t0 = await now(); await pad("axes", [0, -1, 0, 0]); await sleep(900); await pad("axes", [0, 0, 0, 0]);
    const ins = await sent(t0); const p1 = await me(); const sg = p0.team === 0 ? 1 : -1;
    const mx = Math.max(...ins.map(m => sg * m.mx));
    const stickAim = ins.filter(m => sg * m.mx > 0.9 && (m.b & 64) && Math.abs(wrap(m.aim - (sg > 0 ? 0 : Math.PI))) < 0.1).length; // visée au stick gauche (B6)
    info(`P2 : stick avant → mx max ${mx.toFixed(2)}, x ${p0.x.toFixed(1)} → ${p1.x.toFixed(1)} ; ${stickAim} a.in visant dans la direction du stick (b & 64)`);
    check(mx > 0.9, "mx trop faible : " + mx); check(sg * (p1.x - p0.x) > 0.3, "le joueur n'avance pas");
    check(stickAim > 0, "la visée ne suit pas le stick gauche (B6)");
  });

  await P("P3 RT maintenue avec le stick : bit sprint (b & 1) et drapeau sprint dans l'instantané", async () => {
    await ensurePad();
    await setup({ x: -10, ball: "mate" }); await sleep(300);
    const t0 = await now(); await pad("axes", [0, -1, 0, 0]); await pad("press", 7, 1);
    let flag = false;
    try {
      await waitFor(`window.__si.sent(${t0}).some(m => m.b & 1)`, 8000);
      flag = await waitFor(`(window.__ll3d.latest.p[window.__ll3d.mySlot][6] & 1) === 1`, 10000).catch(() => false);
    } finally { await pad("release", 7); await pad("axes", [0, 0, 0, 0]); }
    const sp = Math.max(...(await sent(t0)).map(m => m.sp || 0));
    info(`P3 : a.in avec b & 1 ; drapeau sprint vu : ${flag} ; vitesse max ${sp.toFixed(1)} m/s`);
    check(flag, "drapeau sprint absent des instantanés");
  });

  await P("P4 Y stick au neutre avec le ballon : feinte, anneau de recharge ; tampon d'appui pendant la recharge", async () => {
    await ensurePad();
    await setup({ freeze: true }); await sleep(300);
    const evN = await evaluate(`window.__si.room().sim.events.length`);
    const t0 = await now(); await tap(3);
    await waitFor(`window.__si.skills(${evN}).length > 0`, 8000);
    const mv = (await SI(`skills(${evN})`)).map(e => e.move);
    const skillMsg = (await sent(t0)).find(m => m.b & 256);
    check(await evaluate(`!!document.querySelector(".hud-skill")`), "anneau du geste absent du HUD");
    const seenCd = await waitFor(`/[0-9]/.test(document.querySelector(".hud-skill .hud-pu-state")?.textContent || "")`, 5000).catch(() => false); // à 1 image/s le HUD peut manquer la recharge
    const ring = await evaluate(`document.querySelector(".hud-skill").style.getPropertyValue("--pct")`);
    await shot("p4-anneau-geste");
    info(`P4 : geste ${mv.join(",")} (a.in mx ${skillMsg?.mx}, mz ${skillMsg?.mz}) ; anneau présent, recharge ${seenCd ? "affichée" : "non observée à cette cadence d'images"} (--pct ${ring})`);
    check(mv[0] === "feint", "geste attendu : feinte, obtenu " + mv[0]);
    // tampon : nouvel appui en pleine recharge (> 150 ms restantes) → aucun bit « geste » envoyé
    const cd = (await me()).cd; const t1 = await now(); await tap(3, 200); await sleep(300);
    const skillBits = (await sent(t1)).filter(m => m.b & 256).length;
    info(`P4 tampon : appui pendant la recharge (${cd.toFixed(2)} s restantes) → ${skillBits} envoi(s) du geste`);
    if (cd > 0.2) check(skillBits === 0, "appui envoyé en pleine recharge"); else info("P4 tampon : recharge déjà terminée à cette cadence d'images (vérifié par tests/input.test.js)");
  });

  await P("P5 Y + stick arrière / côté / avant, à l'arrêt et en course, décalage stick → Y de 0 / 100 / 300 ms : matrice B0", async () => {
    await ensurePad();
    const DIR = { back: { axes: [0, 1, 0, 0], w: [-1, 0], want: "roulette" }, side: { axes: [1, 0, 0, 0], w: [0, 1], want: "cut" }, forward: { axes: [0, -1, 0, 0], w: [1, 0], want: "stepover" } };
    const rows = [], fails = [];
    for (const mode of ["arrêt", "course"]) for (const dir of ["back", "side", "forward"]) for (const lead of [0, 100, 300]) {
      const D = DIR[dir];
      await skillReady(); await stickNeutral();
      const S = await setup({ x: mode === "course" ? -14 : -3, freeze: true }); await sleep(250);
      const evN = await evaluate(`window.__si.room().sim.events.length`);
      if (mode === "course") { await pad("axes", [0, -1, 0, 0]); await waitFor(`window.__si.me().sp > 4.5`, 15000).catch(() => {}); }
      const tSet = await evaluate(`(window.__fakePad.axes(${JSON.stringify(D.axes)}), ${lead === 0 ? "window.__fakePad.press(3), " : ""}performance.now())`);
      if (lead) { await tick(lead); await pad("press", 3); }
      let mv = "—";
      try { await waitFor(`window.__si.skills(${evN}).length > 0`, 10000); mv = (await SI(`skills(${evN})`))[0].move; } catch { /* aucun geste */ }
      await pad("release", 3); await pad("axes", [0, 0, 0, 0]);
      const ins = await sent(tSet); const k = ins.findIndex(m => m.b & 256); const sk = ins[k];
      const wx = S.sg * D.w[0], wz = S.sg * D.w[1];
      const dirOk = !!sk && (sk.mx * wx + sk.mz * wz) / (Math.hypot(sk.mx, sk.mz) || 1) > 0.9;
      const first = ins.find(m => (m.mx * wx + m.mz * wz) / (Math.hypot(m.mx, m.mz) || 1) > 0.9);
      const leadSim = sk && first ? +(sk.st - first.st).toFixed(3) : null;
      rows.push({ mode, dir, leadMs: lead, leadSimS: leadSim, speedAtSkill: sk?.sp != null ? +sk.sp.toFixed(1) : null, sent: !!sk, dirOk, move: mv, expected: D.want });
      if (!sk) fails.push(`${mode}/${dir}/${lead} : aucun bit geste envoyé`);
      else if (!dirOk) fails.push(`${mode}/${dir}/${lead} : direction envoyée (${sk.mx}, ${sk.mz})`);
      else if (mv === "—") fails.push(`${mode}/${dir}/${lead} : aucun SKILL`);
      console.log(`   ${mode.padEnd(6)} ${dir.padEnd(8)} décalage ${String(lead).padStart(3)} ms (simulation ${leadSim ?? "—"} s, ${sk?.sp?.toFixed(1) ?? "—"} m/s) → ${mv}${mv === D.want ? "" : ` (attendu ${D.want})`}`);
    }
    writeFileSync(path.join(OUT, "p5-matrice-gestes.json"), JSON.stringify({ date: new Date().toISOString(), rows }, null, 1));
    const okN = rows.filter(r => r.move === r.expected).length;
    const by = m => rows.filter(r => r.mode === m).map(r => (r.move[0] || "-")).join("");
    info(`P5 matrice (r=roulette c=cut s=stepover f=feinte, ordre arrière×3 côté×3 avant×3) : arrêt ${by("arrêt")} | course ${by("course")} ; ${okN}/${rows.length} conformes à la table attendue — écarts = B0, classement côté simulation (lot moteur W-056 A5), hors périmètre du client`);
    check(!fails.length, fails.join(" ; "));
  });

  await P("P6 Y près de la paroi : une-deux (stick vers la paroi), appui mural (stick à l'opposé, avec et sans ballon)", async () => {
    await ensurePad();
    const cases = [
      { name: "une-deux", o: { z: 12 - 2 }, axes: [1, 0, 0, 0], want: "wallpass" },
      { name: "appui mural", o: { z: 12 - 0.9 }, axes: [-1, 0, 0, 0], want: "wallkick" },
      { name: "appui mural sans ballon", o: { z: 12 - 0.9, ball: "mate" }, axes: [-1, 0, 0, 0], want: "wallkick" },
    ];
    const got = [], fails = [];
    for (const c of cases) {
      await skillReady(); await stickNeutral(); // sinon l'ancienne direction, encore appliquée, éloigne le joueur de la paroi
      await setup({ ...c.o, freeze: true }); await sleep(250);
      const evN = await evaluate(`window.__si.room().sim.events.length`);
      const t0 = await evaluate(`(window.__fakePad.axes(${JSON.stringify(c.axes)}), window.__fakePad.press(3), performance.now())`);
      let mv = [];
      try { await waitFor(`window.__si.skills(${evN}).length > 0`, 10000); await sleep(300); mv = (await SI(`skills(${evN})`)).map(e => e.move); } catch { /* aucun */ }
      await pad("release", 3); await pad("axes", [0, 0, 0, 0]);
      const edges = (await sent(t0)).filter(m => m.b & 256).length; // front « geste » : un seul envoi par appui
      got.push(`${c.name} → ${mv.join("+") || "—"} (${edges} envoi(s) du geste)`);
      if (c.want === "wallpass") await shot("p6-une-deux");
      if (mv[0] !== c.want) fails.push(`${c.name} : attendu ${c.want}, obtenu ${mv.join("+") || "—"}`);
      if (edges !== 1) fails.push(`${c.name} : ${edges} envois du bit geste pour un appui`);
      // appui mural AVEC ballon : la simulation de sprint-8 émet deux SKILL (wallKick() puis l'événement générique de skillMove,
      // shared/action/sim.js:733 et :737) ; défaut du moteur (B2), corrigé sur lot/engine (W-056), hors périmètre du client
      if (mv.length > 1) info(`P6 ${c.name} : ${mv.length} événements SKILL pour un seul front envoyé — doublon côté simulation (B2, lot moteur)`);
    }
    info("P6 : " + got.join(" ; "));
    check(!fails.length, fails.join(" ; "));
  });

  await P("P7 stick droit : la caméra tourne (≈ 2,6 rad/s × sensibilité par seconde de jeu) ; la visée reste le regard du joueur, qui n'est pas forcé (B6)", async () => {
    await ensurePad();
    await stickNeutral(); // le relâchement du stick de l'étape précédente est arrivé au serveur (une image peut durer 2 s)
    const S = await setup({ ball: "mate", freeze: true }); await sleep(400);
    const f0 = (await me()).facing; const y0 = await SI("camYaw()"); const t0 = await now();
    check(Math.abs(wrap(f0 - (S.sg > 0 ? 0 : Math.PI))) < 0.05, "regard modifié dès la mise en place : " + f0);
    // durée de jeu réelle vue par la vue 3D : somme des pas d'image bornés à 50 ms (comme arenaView)
    await evaluate(`(() => { const g = window.__dtSum = { s: 0, last: performance.now(), on: true }; const f = n => { if (!g.on) return; g.s += Math.min(0.05, Math.max(0, (n - g.last) / 1000)); g.last = n; requestAnimationFrame(f); }; requestAnimationFrame(f); })()`);
    await pad("axes", [0, 0, 1, 0]); await sleep(2500); await pad("axes", [0, 0, 0, 0]);
    const dts = await evaluate(`(window.__dtSum.on = false, window.__dtSum.s)`); await sleep(800);
    const y1 = await SI("camYaw()"); const ins = await sent(t0); const aims = ins.map(m => m.aim); const f1 = (await me()).facing;
    const dy = wrap(y1 - y0); const want = 2.6 * dts; const dAim = Math.max(...aims) - Math.min(...aims);
    info(`P7 : caméra ${y0.toFixed(2)} → ${y1.toFixed(2)} rad (Δ ${dy.toFixed(2)}, attendu ≈ ${want.toFixed(2)} pour ${dts.toFixed(2)} s de jeu) ; visée envoyée ${aims.length ? Math.min(...aims).toFixed(2) + "…" + Math.max(...aims).toFixed(2) : "—"} (b & 64 : ${ins.filter(m => m.b & 64).length}/${ins.length}) ; regard du joueur ${f0.toFixed(2)} → ${f1.toFixed(2)}`);
    check(dy > 0.08, "la caméra ne tourne pas"); check(dy < want * 1.6 + 0.1, "rotation trop rapide");
    check(dAim < 0.05, "la visée manette suit la caméra (B6)");
    check(Math.abs(wrap(f1 - f0)) < 0.05 && Math.abs(wrap(aims.at(-1) - f1)) < 0.05, "regard du joueur modifié par la visée envoyée");
  });

  await P("P8 tir à la manette (B maintenu puis relâché) : vibration 0,35 / 0,5 / 110 ms", async () => {
    await ensurePad();
    await setup({ freeze: true }); await sleep(300);
    await pad("press", 1); await sleep(500); await pad("release", 1);
    await waitFor(`window.__fakePad.pad.vibrationActuator.calls.some(c => c.duration === 110)`, 8000);
    const vib = await evaluate(`window.__fakePad.pad.vibrationActuator.calls.find(c => c.duration === 110)`);
    info(`P8 : vibration du tir ${vib.type} ${vib.strongMagnitude}/${vib.weakMagnitude}/${vib.duration} ms`);
    check(vib.type === "dual-rumble" && vib.strongMagnitude === 0.35 && vib.weakMagnitude === 0.5, "intensité inattendue");
  });

  await P("P9 Start : menu + pause (solo), croix = focus, Start referme et reprend, B referme sans tirer", async () => {
    await ensurePad();
    // un but lance un ralenti, que Start passerait (front consommé, B11) au lieu d'ouvrir le menu : on attend la fin d'un
    // ralenti en cours, puis le ballon est rendu à un coéquipier (le tir de P8, encore en vol, ne marquera pas pendant l'étape)
    const replay = await evaluate(`!!document.querySelector(".replay-badge")`);
    await waitFor(`!document.querySelector(".replay-badge")`, 30000); if (replay) { info("P9 : ralenti du but de P8 attendu avant Start"); await sleep(500); }
    await setup({ ball: "mate", freeze: true }); await sleep(300);
    await holdUntil(9, `!!document.querySelector(".hud-menu")`); await waitFor(`window.__llGame?.room?.paused === true`, 8000);
    const f0 = await evaluate(`document.activeElement?.textContent || ""`);
    await holdUntil(13, `(document.activeElement?.textContent || "") !== ${JSON.stringify(f0)}`).catch(() => false);
    const f1 = await evaluate(`(() => { const a = document.activeElement; return { text: (a?.textContent || a?.className || "").slice(0, 40), inMenu: !!a?.closest?.(".hud-menu"), ring: document.documentElement.hasAttribute("data-padnav") }; })()`);
    await shot("p9-menu-manette");
    info(`P9 : Start → menu, pause ; focus « ${f0.trim()} » → croix ↓ → « ${f1.text.trim()} » (dans le menu : ${f1.inMenu}, anneau : ${f1.ring})`);
    check(f1.inMenu && f1.text !== f0, "la croix ne déplace pas le focus dans le menu");
    await holdUntil(9, `!document.querySelector(".hud-menu")`); await waitFor(`window.__llGame?.room?.paused === false`, 8000);
    info("P9 : Start à nouveau → menu fermé, match repris");
    await holdUntil(9, `!!document.querySelector(".hud-menu")`);
    const t0 = await now(); await holdUntil(1, `!document.querySelector(".hud-menu")`);
    await sleep(500);
    const shotBits = (await sent(t0)).filter(m => m.b & 2).length;
    info(`P9 : B ferme le menu ; bits de tir envoyés pendant l'appui : ${shotBits}`);
    check(shotBits === 0, "B qui ferme le menu a tiré");
  });

  await P("P10 manette débranchée : avis, le clavier (vraie touche ↑) déplace le joueur, glyphes clavier", async () => {
    await setup({ x: -6, ball: "mate" }); await sleep(300);
    await pad("disconnect");
    const toast = await waitFor(has("Manette déconnectée"), 5000).catch(() => false);
    const p0 = await me(); const t0 = await now(); await realKey("ArrowUp", 1200); await sleep(600);
    const p1 = await me(); const ins = await sent(t0);
    const m = Math.max(0, ...ins.map(x => Math.hypot(x.mx, x.mz)));
    await waitFor(`!/Y/.test(document.querySelector(".hud-skill .hud-pu-key")?.textContent || "Y")`, 8000);
    const k = await skillKey();
    info(`P10 : avis de déconnexion ${toast} ; ↑ → |m| max ${m.toFixed(2)}, déplacement ${Math.hypot(p1.x - p0.x, p1.z - p0.z).toFixed(1)} m ; touche du geste « ${k} »`);
    check(m > 0.9 && Math.hypot(p1.x - p0.x, p1.z - p0.z) > 0.3, "le clavier ne déplace pas le joueur");
  });

  await P("P11 dérive (B1) : manette non standard (gâchette au repos à −1) ignorée, manette standard qui dérive sans effet ; le clavier déplace", async () => {
    // lacet de la caméra commandé par l'entrée : joueur au repos au clavier (ni touche ni stick), la visée envoyée est ce
    // lacet (composeAim) ; mesuré sur tous les a.in au repos depuis le branchement. La caméra elle-même est lissée : après la
    // téléportation de la mise en place, elle rattrape le joueur pendant plusieurs images (0,5 image/s) ; son lacet n'est
    // comparé qu'une fois stabilisée (sinon le rattrapage, sans lien avec la manette, passe pour une dérive)
    const settledYaw = async () => { let a = await SI("camYaw()"); for (let k = 0; k < 15; k++) { await sleep(300); const b = await SI("camYaw()"); if (Math.abs(wrap(b - a)) < 0.002) return b; a = b; } return a; };
    const drift = async () => {
      const evN = await evaluate(`window.__si.room().sim.events.length`);
      const t0 = await now(); const yRaw = await SI("camYaw()"); const y0 = await settledYaw(); await sleep(1500); const y1 = await SI("camYaw()");
      const aims = (await sent(t0)).filter(m => !m.mx && !m.mz).map(m => m.aim);
      const key = await skillKey(); // glyphe du geste avant toute touche : la manette n'a pas pris la main
      const goals = await evaluate(`window.__si.room().sim.events.slice(${evN}).filter(e => e.type === "GOAL").length`);
      return { dy: wrap(y1 - y0), raw: wrap(y0 - yRaw), dAim: aims.length ? Math.max(...aims) - Math.min(...aims) : NaN, n: aims.length, key, goals };
    };
    // ballon à soi et adversaires figés : aucun but (ni ralenti, qui déplace la caméra) pendant les mesures
    await setup({ x: -6, freeze: true }); await sleep(300);
    // manette non standard : gâchette au repos à -1 sur l'axe 2, stick gauche à 0,25
    await evaluate(`window.__fakePad.pad.axes = [0.25, 0, -1, 0]`); await pad("connect", "");
    const toast = await waitFor(has("non standard"), 5000).catch(() => false);
    let d = await drift();
    let t0 = await now(); await realKey("ArrowUp", 900); await sleep(600);
    let ins = await sent(t0); let m = Math.max(0, ...ins.map(x => Math.hypot(x.mx, x.mz)));
    const k1 = await skillKey();
    info(`P11 non standard : avis ${toast} ; lacet commandé (visée au repos, ${d.n} a.in) : écart ${d.dAim.toFixed(3)} rad ; caméra stabilisée Δ ${d.dy.toFixed(3)} rad (rattrapage avant stabilisation ${d.raw.toFixed(3)} rad, buts ${d.goals}) ; glyphe au repos « ${d.key} » ; clavier |m| max ${m.toFixed(2)} ; glyphe du geste « ${k1} »`);
    check(d.n > 0 && d.dAim < 0.01, "le lacet de la caméra dérive"); check(Math.abs(d.dy) < 0.02, "la caméra dérive");
    check(m > 0.9, "la dérive annule le clavier"); check(!/Y/.test(k1) && !/Y/.test(d.key), "la manette non standard a pris la main");
    await pad("disconnect"); await sleep(300);
    // manette standard qui dérive (sticks sous la moitié de leur course, au-delà de la zone morte) : ne prend pas la main
    await setup({ x: -6, freeze: true }); await sleep(300);
    await evaluate(`window.__fakePad.pad.axes = [0.3, 0.1, 0.35, 0]`); await pad("connect");
    d = await drift();
    t0 = await now(); await realKey("ArrowUp", 900); await sleep(600);
    ins = await sent(t0); m = Math.max(0, ...ins.map(x => Math.hypot(x.mx, x.mz)));
    const k2 = await skillKey(); const usedPad = ins.some(x => x.b & 64);
    info(`P11 standard qui dérive : lacet commandé (visée au repos, ${d.n} a.in) : écart ${d.dAim.toFixed(3)} rad ; caméra stabilisée Δ ${d.dy.toFixed(3)} rad (rattrapage avant stabilisation ${d.raw.toFixed(3)} rad, buts ${d.goals}) ; glyphe au repos « ${d.key} » ; clavier |m| max ${m.toFixed(2)} ; glyphe « ${k2} » ; visée manette ${usedPad}`);
    check(d.n > 0 && d.dAim < 0.01, "la dérive du stick droit change le lacet de la caméra"); check(Math.abs(d.dy) < 0.02, "la dérive du stick droit tourne la caméra");
    check(m > 0.9, "la dérive annule le clavier"); check(!/Y/.test(k2) && !/Y/.test(d.key) && !usedPad, "la dérive a donné la main à la manette");
    await pad("disconnect"); await evaluate(`window.__fakePad.pad.axes = [0, 0, 0, 0]`);
  });
}

// ════════════════ Palier C : souris (schéma clavier + souris, verrouillage simulé) ════════════════
if (run("mouse")) {
  let matchOk = false, c = null, t0View = 0;
  // sonde : le vrai verrouillage (vrai clic, activation utilisateur, focus émulé) est-il accordé sans interface ?
  await step("M0 sonde : vrai verrouillage du pointeur en mode sans interface (information ; les étapes M utilisent le verrouillage simulé)", async () => {
    await go("#/arena"); await waitFor(has("Niveau des bots"));
    await evaluate(`(() => { const d = document.createElement("div"); d.id = "lock-probe"; Object.assign(d.style, { position: "fixed", left: "0", top: "0", width: "120px", height: "120px", zIndex: 99999 }); document.body.appendChild(d); window.__realLock.res = null; window.__realLock.arm(d); })()`);
    await mouseAt(60, 60); await sleep(800);
    const r = await evaluate(`({ res: window.__realLock.res, locked: window.__realLock.element() === document.getElementById("lock-probe"), focus: document.hasFocus() })`);
    await evaluate(`(window.__realLock.exit(), document.getElementById("lock-probe")?.remove())`);
    info(`M0 : vrai verrouillage ${r.res ?? "non demandé"}, élément verrouillé ${r.locked}, page au focus ${r.focus} — ${r.locked ? "le verrouillage réel fonctionne ici" : "verrouillage réel indisponible sans interface : M1–M10 passent par le verrouillage simulé (même API, mêmes événements)"}`);
  });
  await step("Mise en place : match solo de l'Arène, schéma clavier + souris (caméra à la souris)", async () => {
    await prefs({ controls: { preset: "wasd" } }); await startArena(); matchOk = true; t0View = await now();
    c = await canvasCenter();
  });
  const M = async (name, fn) => (matchOk ? step(name, fn) : notRun(name, "match non démarré"));

  await M("M1 premier clic : verrouillage demandé ({unadjustedMovement:true}), aucun tir, réticule ; aide affichée tant que la souris est libre", async () => {
    await waitFor(`!!document.querySelector(".hud-help div")`, 10000).catch(() => {}); // HUD affiché après les premières images
    const helpBefore = await evaluate(`document.querySelector(".hud-help div")?.textContent || ""`);
    await evaluate(`window.__lockReq = 0`); const t0 = await now();
    await mouseAt(c.x, c.y); await sleep(500);
    const lock = await evaluate(`({ n: window.__lockReq, opts: window.__lockOpts, locked: document.pointerLockElement === document.querySelector(".arena-root canvas"), cross: !!document.querySelector(".crosshair") })`);
    const shootBits = (await sent(t0)).filter(m => m.b & 2).length;
    info(`M1 : aide « ${helpBefore.trim()} » ; clic → ${lock.n} demande(s) ${JSON.stringify(lock.opts)}, verrouillé ${lock.locked}, réticule ${lock.cross}, bits de tir ${shootBits}`);
    check(/Cliquez/.test(helpBefore), "aide « cliquez pour jouer » absente avant le verrouillage");
    check(lock.n === 1 && lock.opts?.unadjustedMovement === true && lock.locked && shootBits === 0, "premier clic");
    await waitFor(`!!document.querySelector(".crosshair")`, 8000);
  });

  await M("M2 regard souris : 100 px → visée +0,24 rad (sensibilité 1)", async () => {
    await setup({ ball: "mate" }); await sleep(300);
    const aimA = (await sent(0)).at(-1)?.aim ?? 0; const t0 = await now();
    await evaluate(`document.dispatchEvent(new MouseEvent("mousemove", { movementX: 100, movementY: 0, bubbles: true }))`);
    await waitFor(`window.__si.sent(${t0}).some(m => Math.abs(m.aim - (${aimA})) > 0.1)`, 8000);
    const aimB = (await sent(t0)).find(m => Math.abs(m.aim - aimA) > 0.1).aim;
    info(`M2 : 100 px → visée ${aimA} → ${aimB} (attendu +0,24)`);
    check(Math.abs(wrap(aimB - aimA) - 0.24) < 0.02, "rotation de visée");
  });

  await M("M3 clic gauche maintenu avec le ballon : bit tir (b & 2), jauge de puissance, puis tir au relâchement", async () => {
    await setup({ freeze: true }); await sleep(300);
    const evN = await evaluate(`window.__si.room().sim.events.length`); const t0 = await now();
    await mouse("mousePressed", c.x, c.y, "left");
    let bar = false, early = 0;
    try {
      await waitFor(`window.__si.sent(${t0}).some(m => m.b & 2)`, 8000);
      bar = await waitFor(`!!document.querySelector(".hud-charge")`, 10000).catch(() => false);
      if (bar) await shot("m3-jauge-tir");
      await sleep(1500); // appui long : le serveur ne doit pas relâcher le tir faute de nouvelles (images lentes)
      early = await evaluate(`window.__si.room().sim.events.slice(${evN}).filter(e => e.type === "SHOT" && e.slot === window.__ll3d.mySlot).length`);
    } finally { await mouse("mouseReleased", c.x, c.y, "left"); }
    await waitFor(`window.__si.room().sim.events.slice(${evN}).some(e => e.type === "SHOT" && e.slot === window.__ll3d.mySlot)`, 8000);
    const insM3 = await sent(t0); const held = insM3.filter(m => m.b & 2);
    const gap = held.length > 1 ? Math.max(...held.slice(1).map((m, k) => m.at - held[k].at)) : NaN;
    info(`M3 : ${held.length} a.in avec b & 2 pendant l'appui (plus grand écart ${Math.round(gap)} ms) ; jauge vue : ${bar} ; tir avant le relâchement : ${early} ; SHOT au relâchement`);
    check(early === 0, "tir parti pendant l'appui (entrée maintenue relâchée par le serveur)");
    check(bar, "jauge de puissance absente");
  });

  await M("M4 clic droit : passe (b & 4) ; adversaire au ballon : clic droit maintenu = pressing (b & 1024)", async () => {
    await setup({ freeze: true }); await sleep(300);
    let t0 = await now(); await mouseAt(c.x, c.y, "right"); await sleep(500);
    check((await sent(t0)).some(m => m.b & 4), "clic droit sans passe");
    await setup({ ball: "opp", oppD: 8 }); await sleep(400);
    t0 = await now(); await mouse("mousePressed", c.x, c.y, "right");
    try { await waitFor(`window.__si.sent(${t0}).some(m => m.b & 1024)`, 8000); } finally { await mouse("mouseReleased", c.x, c.y, "right"); }
    // après le relâchement (le pressing a pu reprendre le ballon) : adversaire de nouveau au ballon, plus aucun pressing
    await sleep(300); await setup({ ball: "opp", oppD: 10 }); await sleep(300); const t1 = await now(); await sleep(1200);
    const insAfter = await sent(t1); const after = insAfter.filter(m => m.b & 1024).length; const withOpp = insAfter.filter(m => m.ob).length;
    info(`M4 : clic droit → passe ; maintenu face au porteur adverse → pressing ; après relâchement ${after} a.in avec pressing (sur ${withOpp} envois adversaire au ballon)`);
    check(withOpp > 0, "adversaire jamais au ballon après le relâchement");
    check(after === 0, "pressing encore envoyé après le relâchement");
  });

  await M("M5 clic milieu : changer de joueur (a.switch auto)", async () => {
    const t0 = await now(); await mouseAt(c.x, c.y, "middle"); await sleep(500);
    const sw = await sent(t0, "a.switch");
    info(`M5 : clic milieu → ${JSON.stringify(sw.map(m => m.to))}`);
    check(sw.some(m => m.to === "auto"), "pas de a.switch auto");
  });

  await M("M6 molette (zoom) : la caméra s'éloigne, la page ne défile pas", async () => {
    // distance caméra ↔ joueur une fois la caméra rattrapée (lissage après la téléportation de la mise en place)
    const settled = async () => { let a = await SI("camDist()"); for (let k = 0; k < 20; k++) { await sleep(400); const b = await SI("camDist()"); if (Math.abs(b - a) < 0.03) return b; a = b; } return a; };
    await setup({ ball: "mate", freeze: true }); await sleep(800);
    const d0 = await settled(); const s0 = await evaluate("window.scrollY");
    await cmd("Input.dispatchMouseEvent", { type: "mouseWheel", x: c.x, y: c.y, deltaX: 0, deltaY: 120 }); await sleep(800);
    const d1 = await settled(); const s1 = await evaluate("window.scrollY");
    info(`M6 : distance caméra ${d0.toFixed(2)} → ${d1.toFixed(2)} m ; défilement ${s0} → ${s1}`);
    check(d1 > d0 + 0.2, "la molette ne zoome pas"); check(s1 === s0, "la page a défilé");
    await cmd("Input.dispatchMouseEvent", { type: "mouseWheel", x: c.x, y: c.y, deltaX: 0, deltaY: -120 }); // zoom d'origine
  });

  await M("M10 bouton « précédent » (souris 4) : pas de navigation, geste technique", async () => {
    await skillReady();
    await setup({ freeze: true }); await sleep(300);
    const evN = await evaluate(`window.__si.room().sim.events.length`);
    const t0 = await now(); await mouseAt(c.x, c.y, "back"); await sleep(800);
    const hash = await ROUTE(); const skill = (await sent(t0)).some(m => m.b & 256);
    await waitFor(`window.__si.skills(${evN}).length > 0`, 8000).catch(() => {});
    const sk = (await SI(`skills(${evN})`)).map(e => e.move);
    info(`M10 : bouton précédent → adresse ${hash}, bit geste ${skill}, gestes ${sk.join(",") || "—"}`);
    check(hash.includes("/arena/play") && skill && sk.length > 0, "bouton 4");
  });

  await M("M1 (suite) aide masquée 15 s après le début quand la souris est verrouillée", async () => {
    const left = 15500 - ((await now()) - t0View); if (left > 0) await tick(left);
    await sleep(500);
    check(await evaluate(`!document.querySelector(".hud-help") && document.pointerLockElement != null`), "aide encore affichée (souris verrouillée, après 15 s)");
  });

  await M("M7 Échap du navigateur (verrouillage perdu) : menu et pause au premier appui (B5), Reprendre reverrouille", async () => {
    await evaluate(`window.__browserEsc()`);
    await waitFor(`!!document.querySelector(".hud-menu")`, 6000); await waitFor(`window.__llGame?.room?.paused === true`, 6000);
    await shot("m7-echap-menu");
    await evaluate(`window.__lockReq = 0`); await realClickText("Reprendre");
    // menu fermé dès le clic, sans attendre la prochaine image (à 0,5 image/s, une image peut prendre 2 s)
    const closedAtClick = await evaluate(`!document.querySelector(".hud-menu")`); await sleep(600);
    const re = await evaluate(`({ n: window.__lockReq, locked: document.pointerLockElement != null, menu: !!document.querySelector(".hud-menu") })`);
    info(`M7 : Échap du navigateur → menu et pause ; Reprendre → menu fermé au clic ${closedAtClick}, ${re.n} demande(s) de verrouillage, verrouillé ${re.locked}`);
    check(re.n === 1 && re.locked, "pas de reverrouillage à la reprise");
    check(closedAtClick && !re.menu, "menu encore affiché après « Reprendre »");
  });

  await M("M8 bouton droit « coincé » (B8) : perte de focus puis perte du verrouillage — plus de pressing sans bouton enfoncé", async () => {
    const press = `document.querySelector(".arena-root canvas").dispatchEvent(new MouseEvent("mousedown", { button: 2, bubbles: true }))`; // jamais de mouseup (relâché hors de la fenêtre)
    const negWindow = async label => {
      await setup({ ball: "opp", oppD: 10 }); await sleep(300); const t1 = await now(); await sleep(1500);
      const ins = await sent(t1); const withOpp = ins.filter(m => m.ob); // seuls les envois « adversaire au ballon » prouvent l'absence de pressing
      const n = ins.filter(m => m.b & 1024).length;
      info(`M8 ${label} : ${ins.length} a.in, dont ${withOpp.length} adversaire au ballon et ${n} avec pressing`);
      check(withOpp.length > 0, `adversaire jamais au ballon pendant la mesure (${label})`);
      check(n === 0, `pressing envoyé sans bouton (${label})`);
    };
    // 1) perte de focus
    await setup({ ball: "opp", oppD: 10 }); await sleep(300);
    let t0 = await now(); await evaluate(press);
    await waitFor(`window.__si.sent(${t0}).some(m => m.b & 1024)`, 8000);
    await evaluate(`window.dispatchEvent(new Event("blur"))`); await sleep(300);
    await negWindow("après perte de focus");
    // 2) perte du verrouillage (Échap du navigateur) puis reverrouillage par « Reprendre »
    await setup({ ball: "opp", oppD: 10 }); await sleep(300);
    t0 = await now(); await evaluate(press);
    await waitFor(`window.__si.sent(${t0}).some(m => m.b & 1024)`, 8000);
    await evaluate(`window.__browserEsc()`); await waitFor(`!!document.querySelector(".hud-menu")`, 6000);
    await realClickText("Reprendre"); await waitFor(`!document.querySelector(".hud-menu") && document.pointerLockElement != null`, 8000);
    await negWindow("après reverrouillage");
  });

  await M("M9 fin du match : souris libérée (B3), Espace tenu au sifflet et activation pendant le délai de grâce sans effet, focus sur Rejouer, croix à la manette, vrai clic sur « Retour au menu »", async () => {
    // Espace (tir, schéma clavier + souris) enfoncé avant le coup de sifflet et tenu (répétition automatique du clavier)
    const space = (type, extra = {}) => cmd("Input.dispatchKeyEvent", { type, code: "Space", key: " ", windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32, ...extra });
    // relevé côté page (indépendant de la cadence du rendu logiciel) : apparition de l'écran de fin, état de ses boutons,
    // et activation de « Rejouer » à cet instant (ce que fait A à la manette ou un clic martelé : element.click())
    await evaluate(`(() => { const L = window.__endLog = []; const mo = new MutationObserver(() => { const fs = document.querySelector(".hud-menu fieldset"); if (!fs) return;
      if (!L.length) { const b = [...fs.querySelectorAll("button")].find(x => x.textContent.includes("Rejouer")); L.push({ t: performance.now(), disabled: fs.disabled, clicked: !!b }); b?.click(); }
      else if (L.length === 1 && !fs.disabled) { L.push({ t: performance.now(), disabled: false }); mo.disconnect(); } });
      mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] }); })()`);
    await space("rawKeyDown"); let repeats = 0;
    await evaluate(`(() => { const s = window.__si.room().sim; if (s.phase === "setpiece") s.endSetPiece(); s.phase = "play"; s.half = 2; s.playClock = s.halfSeconds * 2 - 0.2; })()`);
    const tEnd = Date.now();
    while (!(await evaluate(`window.__endLog.length >= 2`))) { // Espace tenu jusqu'à la fin du délai de grâce…
      if (Date.now() - tEnd > waitMs(60000)) throw new Error("écran de fin absent ou jamais activé");
      await space("rawKeyDown", { autoRepeat: true }); repeats++; await tick(120);
    }
    for (let k = 0; k < 6; k++) { await space("rawKeyDown", { autoRepeat: true }); repeats++; await tick(120); } // …et encore après (focus sur « Rejouer »)
    const focused = await evaluate(`document.activeElement?.textContent || ""`);
    await space("keyUp"); await sleep(1200); // relâché : pas de clic sur « Rejouer »
    const log = await evaluate(`window.__endLog`);
    const after = await evaluate(`({ phase: window.__llGame?.room?.phase, hash: location.hash, end: !!document.querySelector(".hud-menu fieldset") })`);
    const free = await evaluate(`document.pointerLockElement === null`);
    // après le coup de sifflet (fin du délai de grâce) : plus aucun a.in, sinon l'entrée neutre « idle » de la fin
    const postEnd = await evaluate(`window.__si.sent(${log[1].t})`);
    info(`M9 : a.in sur l'écran de fin (${((await evaluate("performance.now()")) - log[1].t) / 1000 | 0} s) : ${postEnd.length}, dont ${postEnd.filter(m => !m.idle).length} non neutres`);
    check(postEnd.every(m => m.idle), "entrées encore envoyées au serveur après la fin du match");
    await shot("m9-fin-de-match");
    info(`M9 : écran de fin, boutons inactifs ${log[0].disabled} pendant ${Math.round(log[1].t - log[0].t)} ms, « Rejouer » activé pendant ce délai : ${log[0].clicked} ; Espace tenu (${repeats} répétitions) puis relâché → phase ${after.phase}, adresse ${after.hash}, écran de fin ${after.end}`);
    check(log[0].disabled === true && log[1].t - log[0].t >= 900 && log[0].clicked, "boutons de l'écran de fin actifs dès le coup de sifflet");
    check(after.phase === "ended" && after.hash.includes("/arena/play") && after.end, "Espace ou une activation pendant le délai a relancé / quitté le match");
    await pad("connect");
    await sleep(300);
    await holdUntil(15, `(document.activeElement?.textContent || "") !== ${JSON.stringify(focused)}`).catch(() => false);
    const f2 = await evaluate(`document.activeElement?.textContent || ""`);
    await pad("disconnect"); await sleep(200);
    await realClickText("Retour au menu");
    await waitFor(`location.hash === "#/arena"`, 10000);
    info(`M9 : pointeur libéré ${free}, focus initial « ${focused.trim()} », croix → « ${f2.trim()} », clic → ${await ROUTE()}`);
    check(free, "pointeur toujours verrouillé à la fin du match");
    check(/Rejouer/.test(focused), "focus initial hors de « Rejouer »");
    check(f2.trim() && f2 !== focused, "la croix ne déplace pas le focus sur l'écran de fin");
  });
}

// ════════════════ M12 : chevauchements du HUD (entraînement « Coups arrêtés », souris libre) ════════════════
if (run("hud")) {
  await step("M12 vrais clics au centre de .hud-pu, .hud-mate et « ↻ Rejouer » (souris libre) : le bon élément reçoit le clic", async () => {
    await prefs({ controls: { preset: "wasd" } });
    await go("#/arena"); await waitFor(has("Niveau des bots"));
    await realClickText("Coups arrêtés"); await realClickText("Entraînement guidé");
    await waitFor(`!!document.querySelector(".arena-root canvas") || [...document.querySelectorAll("button")].some(b => b.textContent.includes("Coup d'envoi"))`, 30000)
      .catch(async e => { await shot("m12-depart-absent"); throw e; });
    if (!(await evaluate(`!!document.querySelector(".arena-root canvas")`))) { await sleep(300); await realClickText("Coup d'envoi"); }
    await waitFor(`!!document.querySelector(".arena-root canvas") && !!window.__ll3d?.latest`, 40000);
    await waitFor(`window.__ll3d.latest.ph === "play" || window.__ll3d.latest.ph === "kickoff"`, 40000);
    await SI("spy()"); await evaluate(`window.__lockReq = 0`);
    // HUD et panneau d'entraînement rendus après les premières images (rendu logiciel lent)
    await waitFor(`!!document.querySelector(".hud-pu") && !!document.querySelector(".hud-team .hud-mate") && [...document.querySelectorAll(".training button")].some(b => b.textContent.includes("↻"))`, 30000)
      .catch(async e => { await shot("m12-hud-absent"); throw e; });
    const hit = sel => evaluate(`(() => { const e = ${sel}; if (!e) return null; const r = e.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const h = document.elementFromPoint(x, y); return { x, y, ok: !!h && (h === e || e.contains(h)), top: h ? (h.className || h.tagName) + "" : null }; })()`);
    const out = [];
    // power-up 1
    const pu = await hit(`document.querySelector(".hud-pu")`); check(pu, ".hud-pu absent");
    // le front du power-up part avec l'a.in de l'IMAGE suivante (pas avec le renvoi périodique de l'entrée maintenue) :
    // sous rendu logiciel sur machine chargée, une image peut tarder plusieurs secondes (relevé du 26/10 : b & 32 parti
    // 1,4 s après le clic) — attente bornée de ce message plutôt qu'un délai fixe de 0,8 s
    let t0 = await now(); await mouseAt(pu.x, pu.y);
    const puBit = await waitFor(`window.__si.sent(${t0}).some(m => m.b & 32)`, 10000).then(() => true, () => false);
    const puMs = puBit ? Math.round((await sent(t0)).find(m => m.b & 32).at - t0) : null;
    out.push(`.hud-pu (dessus : ${pu.top}) → b & 32 : ${puBit}${puBit ? ` (${puMs} ms après le clic)` : ""}`);
    // coéquipier
    const mateSel = `document.querySelector(".hud-team .hud-mate:not(.cur):not(:disabled)")`;
    const mate = await hit(mateSel); check(mate, ".hud-mate libre absent");
    const mateSlot = await evaluate(`(() => { const all = [...document.querySelectorAll(".hud-team .hud-mate")]; const e = ${mateSel}; return all.indexOf(e); })()`);
    await sleep(400); t0 = await now(); await mouseAt(mate.x, mate.y); await sleep(800);
    const sw = await sent(t0, "a.switch");
    // le joueur contrôlé devient bien celui du bouton cliqué (bouton marqué « cur »)
    const curOk = await waitFor(`!![...document.querySelectorAll(".hud-team .hud-mate")][${mateSlot}]?.classList.contains("cur")`, 10000).catch(() => false);
    out.push(`.hud-mate n°${mateSlot} (dessus : ${mate.top}) → a.switch ${JSON.stringify(sw.map(m => m.to))}, contrôlé : ${curOk}`);
    // situation à rejouer (↻)
    const drillSel = `[...document.querySelectorAll(".training button")].find(b => b.textContent.includes("↻"))`;
    const dr = await hit(drillSel); check(dr, "bouton ↻ absent");
    t0 = await now(); await mouseAt(dr.x, dr.y); await sleep(800);
    const drill = await sent(t0, "a.drill");
    out.push(`↻ (dessus : ${dr.top}) → a.drill ${JSON.stringify(drill.map(m => m.kind))}`);
    const lockReq = await evaluate(`window.__lockReq || 0`);
    await shot("m12-hud-entrainement");
    info("M12 : " + out.join(" ; ") + ` ; demandes de verrouillage : ${lockReq}`);
    check(pu.ok && mate.ok && dr.ok, "un autre élément est au-dessus du bouton visé");
    check(puBit, "le clic sur le power-up n'envoie pas b & 32");
    check(sw.some(m => typeof m.to === "number") && curOk, "le clic sur le coéquipier ne lui donne pas la main");
    check(drill.length === 1, "le clic sur ↻ n'envoie pas a.drill");
    check(lockReq === 0, "un clic sur le HUD a verrouillé la souris");
  });
}

// ════════════════ Palier D : tactile (B13 et appui à deux doigts) ════════════════
if (run("touch")) {
  let matchOk = false, stick = null;
  await step("Mise en place : match solo en tactile (844×390, pointer: coarse)", async () => {
    await cmd("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await size(844, 390, true); await prefs({}); await startArena(); matchOk = true;
    stick = await centerOf(`document.querySelector(".touch-stick")`); check(stick, "stick tactile absent");
  });
  const D = async (name, fn) => (matchOk ? step(name, fn) : notRun(name, "match non démarré"));
  const pt = (x, y, id) => ({ x: Math.round(x), y: Math.round(y), id });

  await D("D1 stick tactile puis touchcancel (B13) : la direction revient à zéro", async () => {
    await setup({ x: -6, ball: "mate" }); await sleep(300);
    let t0 = await now();
    await cmd("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [pt(stick.x, stick.y - 40, 1)] });
    await waitFor(`window.__si.sent(${t0}).some(m => Math.hypot(m.mx, m.mz) > 0.5)`, 8000);
    await cmd("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    const t1 = await now();
    await waitFor(`window.__si.sent(${t1}).length > 0`, 8000); await sleep(600);
    const after = await sent(t1); const last = after.at(-1);
    info(`D1 : stick → direction envoyée ; touchcancel → ${after.length} a.in, dernier mx ${last.mx}, mz ${last.mz}`);
    check(last.mx === 0 && last.mz === 0, "direction encore envoyée après touchcancel");
  });

  await D("D2 deux doigts : stick maintenu + Geste → b & 256 avec une direction non nulle", async () => {
    await skillReady();
    await setup({ freeze: true }); await sleep(300);
    const sk = await centerOf(`[...document.querySelectorAll(".touch-btns button")].find(b => b.textContent.includes("Geste"))`); check(sk, "bouton Geste absent");
    const evN = await evaluate(`window.__si.room().sim.events.length`);
    const t0 = await now();
    await cmd("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [pt(stick.x + 40, stick.y, 1)] });
    await sleep(400);
    await cmd("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [pt(stick.x + 40, stick.y, 1), pt(sk.x, sk.y, 2)] });
    try { await waitFor(`window.__si.sent(${t0}).some(m => m.b & 256)`, 8000); }
    finally { await cmd("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); }
    const m = (await sent(t0)).find(x => x.b & 256);
    await waitFor(`window.__si.skills(${evN}).length > 0`, 8000).catch(() => {});
    const mv = (await SI(`skills(${evN})`)).map(e => e.move);
    await shot("d2-tactile-deux-doigts");
    info(`D2 : a.in geste mx ${m.mx}, mz ${m.mz} → ${mv.join(",") || "—"}`);
    check(Math.hypot(m.mx, m.mz) > 0.2, "geste envoyé sans direction");
  });
  await cmd("Emulation.setTouchEmulationEnabled", { enabled: false }); await size(1366, 900);
}

// ════════════════ Navigation à la manette dans l'interface ════════════════
if (run("nav")) {
  // focus courant (texte + classe + valeur) : une direction de la croix est maintenue jusqu'à ce qu'il change
  const ACTIVE = `(() => { const a = document.activeElement; return a ? (a.textContent || "").trim().slice(0, 40) + "|" + a.className + "|" + (a.id || "") : ""; })()`;
  const move = async btn => { const k0 = await evaluate(ACTIVE); return holdUntil(btn, `${ACTIVE} !== ${JSON.stringify(k0)}`, 4000).then(() => true, () => false); };
  const isCard = `!!document.activeElement?.classList?.contains("draft-card") && !document.activeElement.disabled`;
  // la croix orientée vers une cible (direction dominante depuis l'élément qui a le focus), jusqu'à ce qu'elle ait le focus
  const towardOf = target => `(() => { const t = ${target}, a = document.activeElement; if (!t || !a || a === document.body) return 13;
    const r = t.getBoundingClientRect(), q = a.getBoundingClientRect();
    const dx = (r.left + r.width / 2) - (q.left + q.width / 2), dy = (r.top + r.height / 2) - (q.top + q.height / 2);
    const overlapX = r.left < q.right && q.left < r.right;
    return overlapX || Math.abs(dy) > Math.abs(dx) * 1.5 ? (dy > 0 ? 13 : 12) : (dx > 0 ? 15 : 14); })()`;
  const other = d => (d === 12 || d === 13 ? (Math.random() < 0.5 ? 14 : 15) : (Math.random() < 0.5 ? 12 : 13));
  const driveTo = async (target, max = 30) => {
    const is = `(${target}) === document.activeElement`; let on = await evaluate(is);
    for (let i = 0; i < max && !on; i++) { const d = await evaluate(towardOf(target)); if (!(await move(d))) await move(other(d)); on = await evaluate(is); }
    return on;
  };
  await step("N1 Navigation à la manette : accueil → Labo Tactique (A) → draft complet (croix + A) → composition (stratégie), option segmentée (RB)", async () => {
    await prefs({}); await go("#/"); await pad("connect"); await sleep(400);
    // premier élément qui reçoit le focus (relevé à l'événement : la croix maintenue peut ensuite répéter le déplacement)
    await evaluate(`document.addEventListener("focusin", e => { const a = e.target; window.__firstFocus = { text: (a.textContent || a.getAttribute("aria-label") || "").trim().slice(0, 40), main: !!a.closest("main") }; }, { once: true })`);
    await holdUntil(13, `document.documentElement.hasAttribute("data-padnav")`, 6000); // la sonde démarre au premier appui
    const f0 = await evaluate(`({ ...window.__firstFocus, ring: document.documentElement.hasAttribute("data-padnav") })`);
    info(`accueil : premier focus « ${f0.text} » (contenu principal : ${f0.main}, anneau : ${f0.ring})`);
    check(f0.main && f0.ring, "pas de focus initial dans le contenu");
    // croix jusqu'au lien « Plus d'options » de l'affiche du Labo Tactique, A ; puis jusqu'à « Lancer la draft complète »
    // (le match instantané, bouton principal, sauterait la draft), A — accueil et hub refondus (W-062 A4, A6)
    check(await driveTo(`document.querySelector('main [data-nav="manager"]')`), `la croix n'atteint pas « Plus d'options » du Labo Tactique (focus : ${await evaluate(ACTIVE)})`);
    await holdUntil(0, `location.hash === "#/manager"`, 15000); // A : active l'élément sélectionné (lien)
    await waitFor(`!!document.querySelector('main [data-flow="draft"]')`, 15000); await sleep(300);
    check(await driveTo(`document.querySelector('main [data-flow="draft"]')`), `la croix n'atteint pas « Lancer la draft complète » (focus : ${await evaluate(ACTIVE)})`);
    await holdUntil(0, `location.hash.includes("/manager/play")`, 15000);
    // draft : à chaque tour, croix jusqu'à une carte jouable, A ; jusqu'à l'écran de composition
    let picks = 0, firstPick = null;
    for (let r = 0; r < 12; r++) {
      await waitFor(`!!document.querySelector(".strat-btn") || document.querySelectorAll(".draft-card:not([disabled])").length > 0`, 40000);
      if (await evaluate(`!!document.querySelector(".strat-btn")`)) break;
      // croix orientée vers la carte jouable la plus proche du focus : les liens du pied de page (W-064 : mentions,
      // confidentialité, licences) sont désormais sous les cartes ; une croix tenue au-delà du délai de répétition sur
      // machine chargée (ou des cartes grisées pendant le tour du bot) y menait sans retour avec « bas / droite » à l'aveugle
      const nearCard = `(() => { const a = document.activeElement, q = a && a !== document.body ? a.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 };
        let best = null, bd = Infinity; for (const c of document.querySelectorAll(".draft-card:not([disabled])")) { const r = c.getBoundingClientRect();
          const d = Math.hypot(r.left + r.width / 2 - q.left - q.width / 2, r.top + r.height / 2 - q.top - q.height / 2); if (d < bd) { bd = d; best = c; } } return best; })()`;
      let on = await evaluate(isCard);
      for (let i = 0; i < 20 && !on; i++) { const d = await evaluate(towardOf(nearCard)); if (!(await move(d))) await move(other(d)); on = await evaluate(isCard); }
      check(on, `la croix n'atteint pas les cartes du draft (focus : ${await evaluate(ACTIVE)})`);
      const n0 = await evaluate(`document.querySelectorAll(".draft-card").length`); const name = await evaluate(`document.activeElement.textContent.trim().slice(0, 30)`);
      const ok = await holdUntil(0, `document.querySelectorAll(".draft-card").length < ${n0} || !!document.querySelector(".strat-btn")`, 10000).then(() => true, () => false);
      check(ok, `A n'a pas choisi la carte « ${name} »`);
      picks++;
      if (!firstPick) { firstPick = `${name} (cartes ${n0} → ${await evaluate(`document.querySelectorAll(".draft-card").length`)})`; await shot("nav-draft-manette"); }
    }
    await waitFor(`!!document.querySelector(".strat-btn")`, 40000);
    info(`draft : ${picks} choix à la manette ; premier : ${firstPick}`);
    const stOn = `(() => { const a = document.activeElement; return !!a?.classList?.contains("strat-btn") && !a.classList.contains("on"); })()`;
    const st0 = await evaluate(`[...document.querySelectorAll(".strat-btn")].findIndex(b => b.classList.contains("on"))`);
    // le joueur oriente la croix vers une stratégie non choisie (direction dominante depuis l'élément qui a le focus)
    const toward = `(() => { const t = [...document.querySelectorAll(".strat-btn:not(.on)")][0], a = document.activeElement; if (!t) return 13;
      if (!a || a === document.body) return 13; const r = t.getBoundingClientRect(), q = a.getBoundingClientRect();
      const dx = (r.left + r.width / 2) - (q.left + q.width / 2), dy = (r.top + r.height / 2) - (q.top + q.height / 2);
      const overlapX = r.left < q.right && q.left < r.right;
      return overlapX || Math.abs(dy) > Math.abs(dx) * 1.5 ? (dy > 0 ? 13 : 12) : (dx > 0 ? 15 : 14); })()`;
    let onStrat = await evaluate(stOn);
    for (let i = 0; i < 30 && !onStrat; i++) { await move(await evaluate(toward)); onStrat = await evaluate(stOn); }
    check(onStrat, `la croix n'atteint pas une stratégie de la composition (focus : ${await evaluate(ACTIVE)})`);
    const stName = await evaluate(`document.activeElement.textContent.trim()`);
    await holdUntil(0, `document.activeElement?.classList?.contains("on")`, 8000).catch(() => false);
    const st1 = await evaluate(`[...document.querySelectorAll(".strat-btn")].findIndex(b => b.classList.contains("on"))`);
    await shot("nav-composition-manette");
    info(`composition : croix jusqu'à « ${stName} », A → stratégie ${st0} → ${st1}`);
    check(st1 >= 0 && st1 !== st0, "A n'a pas choisi la stratégie");
    // option segmentée (page de l'Arène, niveau des bots) : RB sans effet tant que le sélecteur n'a pas le focus,
    // puis croix jusqu'au sélecteur et RB = option suivante
    await go("#/arena"); await waitFor(has("Niveau des bots")); await pad("connect"); await sleep(300);
    const SEG = `[...document.querySelector("main .seg").querySelectorAll("button")].findIndex(b => b.classList.contains("on"))`;
    await holdUntil(13, `document.documentElement.hasAttribute("data-padnav")`, 6000);
    const seg0 = await evaluate(SEG); const away = await evaluate(`!document.activeElement?.closest(".seg")`);
    await tap(5, 400); await sleep(400);
    const segAway = await evaluate(SEG);
    check(await driveTo(`document.querySelector("main .seg button")`), `la croix n'atteint pas le sélecteur (focus : ${await evaluate(ACTIVE)})`);
    await holdUntil(5, `${SEG} !== ${seg0}`, 6000).catch(() => false);
    const seg1 = await evaluate(SEG);
    info(`sélecteur segmenté : RB hors du sélecteur (focus ailleurs : ${away}) → option ${seg0} → ${segAway} ; croix jusqu'au sélecteur, RB → ${seg1}`);
    check(away && segAway === seg0, "RB a changé un sélecteur qui n'avait pas le focus");
    check(seg1 === seg0 + 1, "RB ne change pas d'option");
    await pad("disconnect");
  });

  await step("N2 Navigation à la manette : réglages (croix = focus, gauche / droite = curseur, A = case à cocher, B = retour)", async () => {
    await prefs({}); await go("#/"); await go("#/settings"); await waitFor(`!!document.querySelector("#sens")`, 20000);
    await pad("connect"); await sleep(300);
    await holdUntil(13, `document.documentElement.hasAttribute("data-padnav")`, 6000); // premier focus
    const first = await evaluate(`(document.activeElement?.textContent || document.activeElement?.id || "").trim().slice(0, 30)`);
    check(await driveTo(`document.querySelector("#sens")`, 40), `la croix n'atteint pas le curseur de sensibilité (focus : ${await evaluate(ACTIVE)})`);
    const v0 = await evaluate(`+document.querySelector("#sens").value`);
    // → : un cran ; la croix est relâchée dans la page dès le premier cran (sous charge, l'aller-retour du protocole
    // dépasse le délai de répétition de 0,38 s et un maintien piloté de l'extérieur réglerait plusieurs crans)
    await evaluate(`(() => { const s = document.querySelector("#sens"); const f = () => { window.__fakePad.release(15); s.removeEventListener("input", f); }; s.addEventListener("input", f); })()`);
    await holdUntil(15, `+document.querySelector("#sens").value !== ${v0}`, 6000).catch(() => false);
    const v1 = await evaluate(`+document.querySelector("#sens").value`);
    const saved = await evaluate(`JSON.parse(localStorage.getItem("ll.settings") || "{}").sensitivity`);
    await move(13); // ↓ : case « inverser l'axe vertical » sous le curseur
    const cb = await evaluate(`(() => { const a = document.activeElement; return a?.type === "checkbox" ? { checked: a.checked, label: a.closest("label")?.textContent.trim().slice(0, 40) } : null; })()`);
    check(cb, `la croix ↓ n'atteint pas la case à cocher sous le curseur (focus : ${await evaluate(ACTIVE)})`);
    await holdUntil(0, `document.activeElement?.checked === ${!cb.checked}`, 6000).catch(() => false);
    const cb1 = await evaluate(`document.activeElement?.checked`);
    await shot("nav-reglages-manette");
    info(`réglages : premier focus « ${first} » ; sensibilité ${v0} → ${v1} (enregistrée ${saved}) ; « ${cb.label} » ${cb.checked} → ${cb1}`);
    check(v1 > v0 && Math.abs(v1 - v0 - 0.1) < 0.21 && saved === v1, "→ ne règle pas le curseur");
    check(cb1 === !cb.checked, "A ne coche pas la case");
    await holdUntil(1, `location.hash === "#/" || location.hash === ""`, 8000); // B : page précédente
    info(`réglages : B → ${await ROUTE() || "#/"}`);
    await pad("disconnect");
  });

  await step("N3 Navigation à la manette : sans effet de bord (RB hors sélecteur, liste des langues, dérive du stick droit, B sur un lien direct, bouton « précédent » hors match)", async () => {
    const out = []; try { // relevés affichés même en cas d'échec
    const lang = () => evaluate(`({ html: document.documentElement.lang, saved: localStorage.getItem("ll.lang"), h1: document.querySelector("h1")?.textContent.trim() })`);
    // 1) Réglages : Start (navigation principale, hors de tout sélecteur) puis RB → aucun réglage modifié (langue…)
    await prefs({}); await go("#/settings"); await waitFor(`!!document.querySelector("#sens")`, 20000);
    await pad("connect"); await sleep(300);
    // Start : la sonde de la manette a d'abord vu la manette au repos (un bouton tenu dès le branchement ne compte pas)
    await frames(3); if (!(await holdUntil(9, `!!document.activeElement?.closest(".nav")`, 3000).then(() => true, () => false))) await holdUntil(9, `!!document.activeElement?.closest(".nav")`, 6000);
    const l0 = await lang(); await tap(5, 400); await sleep(500); const l1 = await lang();
    out.push(`Réglages, RB hors sélecteur : langue ${l0.html} → ${l1.html} (titre « ${l1.h1} »)`);
    check(l1.html === "fr" && l1.saved === "fr" && l1.h1 === l0.h1, "RB a changé la langue de l'interface");
    // 2) en-tête : croix → depuis la navigation principale, la liste des langues est traversée sans changer de langue
    // parcours relevé dans la page à chaque prise de focus : une croix tenue plus longtemps que le délai de répétition
    // (0,38 s, machine chargée : aller-retour du protocole lent) peut avancer de deux éléments en un appui ; un relevé
    // après chaque appui sauterait alors l'élément intermédiaire (la liste)
    await evaluate(`(() => { const T = window.__trail = []; const lab = a => a?.tagName === "SELECT" ? "LISTE=" + a.value : (a?.getAttribute("aria-label") || a?.textContent || a?.tagName || "").trim().slice(0, 16);
      document.addEventListener("focusin", e => T.push(lab(e.target))); })()`);
    // jusqu'à l'élément qui suit la liste (le nombre d'entrées de l'en-tête varie selon la session : pas de plafond court)
    const pastList = `(() => { const T = window.__trail, i = T.findIndex(x => x.startsWith("LISTE")); return i >= 0 && T.slice(i + 1).some(x => !x.startsWith("LISTE")); })()`;
    let stuck = false;
    for (let k = 0; k < 30 && !(await evaluate(pastList)); k++) if (!(await move(15))) { stuck = true; break; }
    const trail = await evaluate(`window.__trail.slice()`);
    const l2 = await lang(); const passed = await evaluate(pastList);
    out.push(`en-tête, croix → : ${trail.join(" › ")}${stuck ? " (la croix ne déplace plus le focus)" : ""} ; langue ${l2.saved}`);
    check(l2.saved === "fr" && l2.html === "fr", "traverser la liste des langues a changé la langue");
    check(trail.some(x => x.startsWith("LISTE")), "la croix n'a pas atteint la liste des langues : " + trail.join(" › "));
    check(passed, "la croix reste bloquée sur la liste des langues : " + trail.join(" › "));
    // 3) A sur la liste = la régler (croix ↓ = langue suivante), A = terminé ; puis retour au français de la même façon
    check(await driveTo(`document.querySelector("header select")`), "la croix n'atteint pas la liste des langues");
    await tap(0, 400); await holdUntil(13, `document.documentElement.lang === "en"`, 6000).catch(() => false); const en = await lang();
    await tap(0, 400); await move(14); const leftOk = await evaluate(`document.activeElement?.tagName !== "SELECT"`);
    check(await driveTo(`document.querySelector("header select")`), "retour à la liste impossible");
    await tap(0, 400); await holdUntil(12, `document.documentElement.lang === "fr"`, 6000).catch(() => false); await tap(0, 400); const fr = await lang();
    out.push(`liste : A puis ↓ → ${en.html} (« ${en.h1} »), A puis ← quitte la liste : ${leftOk} ; retour ${fr.html}`);
    check(en.html === "en" && en.saved === "en" && fr.html === "fr" && leftOk, "A + croix ne règle pas la liste");
    await pad("disconnect");
    // 4) Aide (page longue) : stick droit qui dérive à 0,3 → la page ne défile pas ; vraie poussée → elle défile
    await go("#/help"); await pad("connect"); await sleep(300); await evaluate(`window.scrollTo(0, 0)`);
    await pad("axes", [0, 0, 0, 0.3]); await sleep(2000); const yDrift = await evaluate(`window.scrollY`);
    await pad("axes", [0, 0, 0, 0]); await frames(2); await pad("axes", [0, 0, 0, 0.9]); await waitFor(`window.scrollY > 150`, 8000).catch(() => false);
    const yPush = await evaluate(`window.scrollY`); await pad("axes", [0, 0, 0, 0]);
    out.push(`Aide : dérive 0,3 pendant 2 s → défilement ${yDrift} px ; poussée 0,9 → ${yPush} px`);
    check(yDrift === 0, "la dérive du stick droit fait défiler la page"); check(yPush > 150, "le stick droit ne fait pas défiler");
    await pad("disconnect");
    // 5) lien direct (nouvel onglet ouvert sur le classement) : B mène à l'accueil, jamais hors du site
    await cmd("Page.navigate", { url: "about:blank" }); await sleep(500);
    await go("#/leaderboard"); await pad("connect"); await sleep(300);
    await holdUntil(13, `document.documentElement.hasAttribute("data-padnav")`, 6000);
    await holdUntil(1, `location.hash === "#/" || location.href.startsWith("about:")`, 8000).catch(() => false);
    const href = await evaluate(`location.href`);
    out.push(`lien direct #/leaderboard, B → ${href.replace(BASE, "")}`);
    check(href.startsWith(BASE) && href.endsWith("#/"), "B a quitté le site au lieu de revenir à l'accueil");
    await pad("disconnect");
    // 6) contrôle négatif de M10 : hors match, le bouton « précédent » de la souris (protocole DevTools) navigue bien
    await go("#/"); await evaluate(`location.hash = "#/help"`); await waitFor(`location.hash === "#/help"`, 5000); await sleep(300);
    const mid = await centerOf(`document.querySelector("main")`); await mouseAt(mid.x, mid.y, "back");
    const backNav = await waitFor(`location.hash === "#/" || location.hash === ""`, 5000).then(() => true, () => false);
    out.push(`hors match, bouton « précédent » : #/help → ${await ROUTE() || "#/"}`);
    check(backNav, "le bouton « précédent » simulé ne navigue pas : M10 ne prouverait rien");
    } finally { info(out.join(" ; ")); }
  });
}

if (run("settings")) {
  await step("P12 Réglages : bouton B de la manette et bouton de souris 5 affectés au geste technique, capture annulée par un clic ailleurs", async () => {
    await prefs({}); await go("#/settings"); await waitFor(`!!document.querySelector(".bind-table")`, 20000);
    const row = `document.querySelectorAll(".bind-table tbody tr")[8]`; // geste technique
    check(await evaluate(`${row}.textContent.includes("Geste")`), "ligne du geste technique introuvable");
    await pad("connect"); await sleep(200);
    const p = await centerOf(`${row}.querySelectorAll("button.pad")[0]`); await sleep(300);
    const top = await evaluate(`(() => { const h = document.elementFromPoint(${p.x}, ${p.y}); return h ? (h.className || h.tagName) + " « " + (h.textContent || "").trim().slice(0, 30) + " »" : null; })()`);
    await mouseAt(p.x, p.y); await sleep(300);
    await waitFor(`!!document.querySelector(".bind.pad.cap")`, 5000) // capture armée
      .catch(async () => { await shot("p12-echec"); throw new Error(`capture manette non armée (élément sous le clic : ${top})`); });
    await tap(1, 250); await sleep(400);
    const ps = await evaluate(`JSON.parse(localStorage.getItem("ll.settings")).controls?.pad?.skill`);
    const label = await evaluate(`${row}.querySelectorAll("button.pad")[0].textContent`);
    info(`P12 manette : geste technique → ${JSON.stringify(ps)} (« ${label} »)`);
    check(ps?.includes(1) && label === "B", "bouton de manette non capturé");
    const m = await centerOf(`${row}.querySelectorAll("button.mouse")[0]`); await mouseAt(m.x, m.y); await sleep(300);
    await waitFor(`!!document.querySelector(".bind.mouse.cap")`, 5000);
    await mouseAt(m.x, m.y + 200, "forward"); await sleep(500);
    const ms = await evaluate(`JSON.parse(localStorage.getItem("ll.settings")).controls?.mouse?.skill`);
    info(`P12 souris : geste technique → ${JSON.stringify(ms)}`);
    check(ms?.[0] === "Mouse4", "bouton 5 non capturé");
    // capture souris armée puis clic gauche ailleurs : annulée, le clic gauche n'est pas affecté (B16)
    const m2 = await centerOf(`${row}.querySelectorAll("button.mouse")[1]`); await mouseAt(m2.x, m2.y); await sleep(300);
    await waitFor(`!!document.querySelector(".bind.mouse.cap")`, 5000);
    const neutral = await centerOf(`document.querySelector(".controls-panel .kb-legend")`); await mouseAt(neutral.x, neutral.y); await sleep(400);
    const ms2 = await evaluate(`JSON.parse(localStorage.getItem("ll.settings")).controls?.mouse?.skill`);
    info(`P12 souris : capture armée puis clic gauche ailleurs → ${JSON.stringify(ms2)}, capture ${await evaluate(`document.querySelector(".bind.mouse.cap") ? "armée" : "annulée"`)}`);
    check(JSON.stringify(ms2) === JSON.stringify(["Mouse4"]) && await evaluate(`!document.querySelector(".bind.mouse.cap")`), "clic gauche ailleurs affecté au lieu d'annuler la capture");
    // molette sur une action maintenue (sprint) : refusée avec une explication, la page défile, rien n'est affecté
    const sp = await centerOf(`document.querySelectorAll(".bind-table tbody tr")[4].querySelectorAll("button.mouse")[0]`); await mouseAt(sp.x, sp.y); await sleep(300);
    await waitFor(`!!document.querySelector(".bind.mouse.cap")`, 5000);
    const y0 = await evaluate(`scrollY`);
    await cmd("Input.dispatchMouseEvent", { type: "mouseWheel", x: sp.x, y: sp.y, deltaX: 0, deltaY: 240 }); await sleep(800);
    const wheel = await evaluate(`({ msg: [...document.querySelectorAll(".controls-panel [role=status]")].map(e => e.textContent).join(" "), y: scrollY, sprint: JSON.parse(localStorage.getItem("ll.settings")).controls?.mouse?.sprint ?? null, armed: !!document.querySelector(".bind.mouse.cap") })`);
    info(`P12 souris : molette sur « Sprint » → message « ${wheel.msg.trim()} », défilement ${y0} → ${wheel.y}, affectation ${JSON.stringify(wheel.sprint)}, capture ${wheel.armed ? "armée" : "annulée"}`);
    check(/molette/i.test(wheel.msg) && !wheel.sprint?.length && wheel.y > y0, "molette sur une action maintenue : ni explication, ni défilement de la page, ou affectée");
    const calm = await centerOf(`document.querySelector(".controls-panel .kb-legend")`); await mouseAt(calm.x, calm.y); await sleep(400); // capture annulée
    const k = await centerOf(`${row}.querySelectorAll("button.bind:not(.mouse):not(.pad)")[0]`); await mouseAt(k.x, k.y); await sleep(300);
    check(await evaluate(`!!document.querySelector(".bind.cap")`), "capture non armée");
    const out = await centerOf(`document.querySelector(".controls-panel .kb-legend")`); await mouseAt(out.x, out.y); await sleep(400); // clic sur une zone neutre
    check(await evaluate(`!document.querySelector(".bind.cap")`), "capture toujours armée après un clic ailleurs");
    await centerOf(`document.querySelectorAll(".bind-table tbody tr")[8]`); await sleep(300);
    await shot("p12-reglages-reaffectation");
    await centerOf(`document.querySelector("#deadzone")`); await sleep(300);
    await shot("p12-reglages-manette");
    await pad("disconnect");
  });
}

console.log("\n── Résultats ──");
for (const [s, n] of results) console.log(s, n);
if (logs.length) { console.log("\nJournal navigateur :"); for (const l of logs.slice(0, 20)) console.log("  " + l); }
ws.close(); chrome.kill();
process.exit(results.some(r => r[0] === "✖") ? 1 : 0);
