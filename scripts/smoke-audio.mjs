// Vérification navigateur de l'audio (W-058, W-041, W-059) : Chrome sans interface piloté par CDP, comme les autres
// scripts smoke-*.mjs. Rejouable par le lot d'intégration et la CI (aucune dépendance hors Node ≥ 20 et Chrome).
//
//   npm run build && PORT=8794 node scripts/test-server.mjs        (serveur jetable, autre terminal)
//   SMOKE_SLOW=2 node scripts/smoke-audio.mjs http://localhost:8794 <dossier de sortie> [dist]
//
// Étapes : paquet initial sans pile audio ; serveur (types MIME, plages, If-Range, 404) ; un seul AudioContext,
// déverrouillé au premier geste ; musique des menus différée ; carte Audio des réglages (chargée à la demande,
// persistance ll.settings, texte du raccourci selon les commandes) ; Arène : échantillons, foule décodée à 24 kHz,
// mémoire résidente ≤ 25 Mo, chant + frappe simultanés, sous-titres (aria-live, fil d'actions annoncé, jamais sur la mini-carte à
// 1024 et 760 px), menu pause (étouffement, touche M persistée + 🔇), crête au volume général maximal (écrêteur doux),
// onglet masqué (contexte suspendu), fin de match (un seul applaudissement, jingle, murmure puis silence), sortie (foule
// libérée) ; échantillons retenus (St. Pauli) absents du build et jamais téléchargés ; pages HTML (ETag du corps, pas de plage) ; Manager
// (intégration vague 2) : vue 3D ouverte, UN son de match (owners === 1, la vue joue celui de la page), un klaxon par
// but, coups d'envoi / mi-temps / fin sifflés, sous-titres dans le cadre du terrain, foule finie puis silencieuse sur
// le rapport, tout rendu en quittant. Aucune erreur de console.
// Sortie : <dossier>/smoke-audio.txt et captures JPEG (< 200 Ko).
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, readdirSync, statSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const BASE = process.argv[2] || "http://localhost:8794";
const OUT = process.argv[3] || ".";
const DIST = process.argv[4] || "dist";
const ONLY = (process.env.SMOKE_ONLY || "").split(",").filter(Boolean); // étapes à jouer (préfixes), vide = toutes
mkdirSync(OUT, { recursive: true });
const SLOW = Math.max(0.1, Number(process.env.SMOKE_SLOW) || 1);
const sleep = ms => new Promise(r => setTimeout(r, ms * SLOW));
const tick = ms => new Promise(r => setTimeout(r, ms));
const exe = process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const results = [];
const step = async (name, fn) => {
  if (ONLY.length && !ONLY.some(p => name.startsWith(p))) return;
  const t0 = Date.now();
  try { const info = await fn(); results.push(["OK", name, info ?? ""]); } catch (e) { results.push(["FAIL", name, e.message]); }
  console.log(results.at(-1)[0], name, `(${Math.round((Date.now() - t0) / 1000)} s)`);
};

// ── 1. Paquet initial : aucune pile audio avant le premier rendu (statique, dist/) ───────────────────────────
await step("bundle: entry + static imports carry no audio engine / voice channel (loaded on demand)", async () => {
  const html = readFileSync(path.join(DIST, "index.html"), "utf8");
  const entries = [...html.matchAll(/<script[^>]+type="module"[^>]+src="\/?([^"]+)"/g)].map(m => m[1]);
  const seen = new Set(), stack = [...entries];
  while (stack.length) {
    const f = stack.pop(); if (seen.has(f)) continue; seen.add(f);
    const src = readFileSync(path.join(DIST, f), "utf8");
    for (const m of src.matchAll(/(?:^|[;\n}])\s*(?:import|export)\s*(?:[\w*{}\s,$]+?\s*from\s*)?["'](\.\/[^"']+\.js)["']/g)) stack.push(path.posix.join(path.posix.dirname(f), m[1]));
  }
  const files = [...seen];
  const bytes = files.reduce((a, f) => a + statSync(path.join(DIST, f)).size, 0);
  const audio = files.filter(f => /__llAudio|createVoiceChannel|crowd\.chant|MAX_CROWD_VOICES/.test(readFileSync(path.join(DIST, f), "utf8")));
  const totalJs = readdirSync(path.join(DIST, "assets")).filter(f => f.endsWith(".js")).reduce((a, f) => a + statSync(path.join(DIST, "assets", f)).size, 0);
  if (audio.length) throw new Error("audio in the initial bundle: " + audio.join(", "));
  return JSON.stringify({ initialFiles: files.length, initialBytes: bytes, totalJsBytes: totalJs });
});

await step("held samples (Millerntor recordings, PO listening pending) are NOT in the build", async () => {
  const shipped = readdirSync(path.join(DIST, "assets")).filter(f => f.endsWith(".mp3"));
  const held = shipped.filter(f => /^(bed_1|roar_1|roar_2)-/.test(f));
  if (held.length || shipped.length < 30) throw new Error(JSON.stringify({ held, shipped: shipped.length }));
  return JSON.stringify({ shippedMp3: shipped.length, held: 0 });
});

// ── 2. Serveur ─────────────────────────────────────────────────────────────────────────────────────────────
const mp3 = readdirSync(path.join(DIST, "assets")).filter(f => f.endsWith(".mp3"));
await step("server: mp3 MIME + ranges (206, suffix, 416) + 304 + If-Range (weak tag → 200, Last-Modified → 206) + 404 /assets + SPA + 400", async () => {
  const u = `${BASE}/assets/${mp3[0]}`;
  const full = await fetch(u); const buf = Buffer.from(await full.arrayBuffer());
  const r206 = await fetch(u, { headers: { Range: "bytes=0-1023" } }); const b206 = Buffer.from(await r206.arrayBuffer());
  const suf = await fetch(u, { headers: { Range: "bytes=-500" } }); await suf.arrayBuffer();
  const r416 = await fetch(u, { headers: { Range: `bytes=${buf.length + 10}-` } }); await r416.arrayBuffer();
  const etag = full.headers.get("etag"), lm = full.headers.get("last-modified");
  const r304 = await fetch(u, { headers: { "If-None-Match": etag } }); await r304.arrayBuffer();
  const irWeak = await fetch(u, { headers: { Range: "bytes=10-19", "If-Range": etag } }); await irWeak.arrayBuffer();
  const irDate = await fetch(u, { headers: { Range: "bytes=10-19", "If-Range": lm } }); const bDate = Buffer.from(await irDate.arrayBuffer());
  const miss = await fetch(`${BASE}/assets/does-not-exist-123.js`); await miss.text();
  const spa = await fetch(`${BASE}/arena`); const spaBody = await spa.text();
  const bad = await fetch(`${BASE}/%E0%A4%A`); await bad.text();
  // variante non compressée demandée explicitement (fetch() de Node annonce sinon gzip / br et reçoit la page compressée)
  const html = await fetch(`${BASE}/`, { headers: { Range: "bytes=0-9", "Accept-Encoding": "identity" } }); const htmlBody = Buffer.from(await html.arrayBuffer());
  // HTML compressé à la volée (W-064) : chaque codage a son ETag (« -gzip », « -br ») ; la page reçue ci-dessus est la
  // variante non compressée (plage demandée) — revalidée en demandant cette même variante
  const html304 = await fetch(`${BASE}/arena`, { headers: { "If-None-Match": html.headers.get("etag"), "Accept-Encoding": "identity" } }); await html304.arrayBuffer();
  const o = { type: full.headers.get("content-type"), ranges: full.headers.get("accept-ranges"), cache: full.headers.get("cache-control"), r206: r206.status, range: r206.headers.get("content-range"), suffix: suf.status, r416: r416.status, r304: r304.status, ifRangeWeak: irWeak.status, ifRangeDate: [irDate.status, bDate.length], missing: [miss.status, miss.headers.get("content-type")], spa: [spa.status, /<div id="root">/.test(spaBody)], badUri: bad.status, html: [html.status, html.headers.get("accept-ranges"), Number(html.headers.get("content-length")) === htmlBody.length, /^"/.test(html.headers.get("etag") || ""), html304.status] };
  const ok = full.status === 200 && o.type === "audio/mpeg" && o.ranges === "bytes" && /immutable/.test(o.cache) && o.r206 === 206 && o.range === `bytes 0-1023/${buf.length}` && b206.equals(buf.subarray(0, 1024))
    && o.suffix === 206 && o.r416 === 416 && o.r304 === 304 && o.ifRangeWeak === 200 && o.ifRangeDate[0] === 206 && o.ifRangeDate[1] === 10 && o.missing[0] === 404 && /^text\/plain/.test(o.missing[1]) && o.spa[0] === 200 && o.spa[1] && o.badUri === 400
    && o.html[0] === 200 && o.html[1] === "none" && o.html[2] && o.html[3] && o.html[4] === 304;
  if (!ok) throw new Error(JSON.stringify(o));
  return JSON.stringify(o);
});

// ── 3. Navigateur ──────────────────────────────────────────────────────────────────────────────────────────
const INIT = `(() => {
  window.__acs = [];
  const AC = window.AudioContext;
  if (AC) { class Counted extends AC { constructor(...a) { super(...a); window.__acs.push(this); } } window.AudioContext = Counted; window.webkitAudioContext = Counted; }
  // synthèse vocale enregistreuse : file comme Chrome, durée ≈ 45 ms/caractère ÷ débit, cancel → onerror
  const rec = window.__speech = { utter: [], cancels: [] };
  class U { constructor(t = "") { this.text = String(t); this.lang = ""; this.voice = null; this.rate = 1; this.pitch = 1; this.volume = 1; } }
  const mk = (name, lang, local) => ({ name, lang, voiceURI: "stub:" + name, localService: local, default: false });
  const voices = [mk("Google français", "fr-FR", false), mk("Microsoft Paul - French (France)", "fr-FR", true), mk("Google UK English Male", "en-GB", false)];
  let cur = null, q = [], timer = null;
  function next() { const u = q.shift(); if (!u) return; cur = u; const dur = Math.max(400, Math.min(6000, 45 * u.text.length / (u.rate || 1))); if (u.text) rec.utter.push({ t: Math.round(performance.now()), text: u.text, rate: u.rate, volume: u.volume }); setTimeout(() => { if (cur === u) u.onstart && u.onstart({}); }, 0); timer = setTimeout(() => { if (cur !== u) return; cur = null; u.onend && u.onend({}); next(); }, dur); }
  const L = new Map();
  const S = { get speaking() { return !!cur; }, get pending() { return q.length > 0; }, paused: false, getVoices: () => voices.slice(), speak(u) { q.push(u); if (!cur) next(); },
    cancel() { const u = cur; rec.cancels.push(Math.round(performance.now())); q = []; cur = null; clearTimeout(timer); if (u) setTimeout(() => u.onerror && u.onerror({ error: "interrupted" }), 0); }, pause() {}, resume() {},
    addEventListener(t, f) { if (!L.has(t)) L.set(t, new Set()); L.get(t).add(f); }, removeEventListener(t, f) { L.get(t) && L.get(t).delete(f); } };
  Object.defineProperty(window, "speechSynthesis", { value: S, configurable: true });
  Object.defineProperty(window, "SpeechSynthesisUtterance", { value: U, configurable: true, writable: true });
  setTimeout(() => { for (const f of L.get("voiceschanged") || []) f({}); }, 300);
})();`;

const port = 9600 + Math.floor(Math.random() * 150);
const profile = path.join(tmpdir(), "pss-audio-smoke-" + Date.now());
const chrome = spawn(exe, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--window-size=1280,800", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--no-first-run", "--autoplay-policy=user-gesture-required", "about:blank"], { stdio: "ignore" });
let tgt = null;
for (let i = 0; i < 60 && !tgt; i++) { try { const l = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); tgt = l.find(x => x.type === "page"); } catch { /* démarrage */ } if (!tgt) await tick(250); }
const ws = new WebSocket(tgt.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener("open", r, { once: true }));
let id = 0; const pending = new Map(); const logs = []; const net = new Map();
ws.addEventListener("message", ev => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === "Runtime.exceptionThrown") logs.push("EXCEPTION " + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") logs.push("ERROR " + m.params.args.map(a => a.value ?? a.description).join(" "));
  if (m.method === "Log.entryAdded" && m.params.entry.level === "error") logs.push("LOG " + m.params.entry.text + " " + (m.params.entry.url || ""));
  if (m.method === "Network.responseReceived" && /\.(mp3|js)(\?|$)/.test(m.params.response.url)) { const r = m.params.response; net.set(m.params.requestId, { url: r.url.replace(BASE, ""), status: r.status, mime: r.mimeType, t: Date.now() }); }
});
const cmd = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async expr => { const r = await cmd("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text || "eval"); return r.result?.result?.value; };
const shot = async name => { const r = await cmd("Page.captureScreenshot", { format: "jpeg", quality: 72 }); writeFileSync(path.join(OUT, name + ".jpg"), Buffer.from(r.result.data, "base64")); return Math.round(r.result.data.length * 0.75 / 1024); };
const click = text => evaluate(`(() => { const n = ${JSON.stringify(text)}.toLowerCase(); const b = [...document.querySelectorAll("button")].find(b => b.textContent.toLowerCase().includes(n) && !b.disabled); if (!b) return false; b.click(); return true; })()`);
const has = (...needles) => `(${JSON.stringify(needles.map(n => n.toLowerCase()))}).some(n => (document.body?.innerText || "").toLowerCase().includes(n))`;
const waitFor = async (expr, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms * SLOW) { if (await evaluate(expr)) return true; await tick(250); } throw new Error("timeout: " + expr.slice(0, 160)); };
const gesture = async () => { await cmd("Input.dispatchMouseEvent", { type: "mousePressed", x: 5, y: 790, button: "left", clickCount: 1 }); await cmd("Input.dispatchMouseEvent", { type: "mouseReleased", x: 5, y: 790, button: "left", clickCount: 1 }); };
const viewport = (width, height = 800) => cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
await cmd("Runtime.enable"); await cmd("Page.enable"); await cmd("Log.enable"); await cmd("Network.enable");
await cmd("Page.addScriptToEvaluateOnNewDocument", { source: INIT });
await viewport(1280);

await step("menus: engine loaded on demand after first paint, locked until the first gesture, then ONE running AudioContext; UI samples; menu loop starts after its delay", async () => {
  await cmd("Page.navigate", { url: BASE + "/#/" });
  await waitFor(`document.readyState === "complete" && !!document.querySelector("header") && !!window.__llAudio && !!window.__llVoice`, 60000);
  const before = await evaluate(`({ acs: window.__acs.length, state: window.__llAudio.state })`);
  await gesture();
  await waitFor(`window.__llAudio.state === "running"`, 10000);
  const t0 = Date.now();
  await waitFor(`(window.__llAudio.debug().samples?.ready || 0) >= 6`, 30000);
  // départ différé de 1,2 s : sous la politique stricte de ce Chrome (--autoplay-policy=user-gesture-required, comme
  // iOS), une machine chargée peut dépasser l'activation transitoire du geste → lecture refusée (« blocked ») ; le
  // moteur attend alors le geste suivant, qui doit relancer la boucle (chemin vérifié ici aussi).
  await waitFor(`(s => !!s && (s.playing || s.blocked))(window.__llAudio.music.state)`, 20000);
  const blocked = await evaluate(`!!window.__llAudio.music.state.blocked`);
  if (blocked) { await gesture(); await waitFor(`!!window.__llAudio.music.state?.playing`, 10000); }
  // la réponse réseau du flux arrive après play() : on l'attend
  const t1 = Date.now();
  while (Date.now() - t1 < 15000 * SLOW && ![...net.values()].some(f => /menu-.*\.mp3/.test(f.url))) await tick(200);
  const m = await evaluate(`({ acs: window.__acs.length, music: window.__llAudio.music.state, samples: window.__llAudio.debug().samples })`);
  const loop = [...net.values()].find(f => /menu-.*\.mp3/.test(f.url));
  if (before.state !== "locked" || m.acs !== 1 || m.samples.failed || !m.music.playing || !loop || ![200, 206].includes(loop.status)) throw new Error(JSON.stringify({ before, m, loop }));
  return JSON.stringify({ before, contexts: m.acs, uiSamples: m.samples.ready, music: { playing: m.music.playing, scene: m.music.scene, blockedThenRetried: blocked }, loopFetch: loop.status, loopAfterMs: Date.now() - t0 });
});

await step("Settings: audio card (lazy chunk) — sliders persist in ll.settings, mute shortcut text from bindings (active / disabled when the M key is bound), reduced-audio note", async () => {
  await evaluate(`location.hash = "#/settings"`);
  await waitFor(`!!document.getElementById("bus-crowd")`, 30000);
  await evaluate(`(() => { const el = document.getElementById("bus-crowd"), set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(el, "0.6"); el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await sleep(500);
  const r = await evaluate(`({ saved: JSON.parse(localStorage.getItem("ll.settings") || "{}").audio, mix: window.__llAudio.debug().mix.crowd, text: document.body.innerText })`);
  const free = /Raccourci en match : M/.test(r.text), note = /musique comprise/.test(r.text);
  // le joueur affecte la touche M (QWERTY : KeyM ; AZERTY : Semicolon) à la passe → texte « inactif »
  await evaluate(`(() => { const s = JSON.parse(localStorage.getItem("ll.settings") || "{}"); s.controls = { ...(s.controls || {}), layout: "qwerty", keys: { pass: ["KeyM"] } }; localStorage.setItem("ll.settings", JSON.stringify(s)); location.reload(); })()`);
  await waitFor(`!!document.getElementById("bus-crowd")`, 60000);
  const off = await evaluate(`/Raccourci M inactif/.test(document.body.innerText)`);
  const kb = await shot("s6-settings-audio");
  await evaluate(`(() => { const s = JSON.parse(localStorage.getItem("ll.settings") || "{}"); delete s.controls; localStorage.setItem("ll.settings", JSON.stringify(s)); location.reload(); })()`);
  await waitFor(`document.readyState === "complete" && !!window.__llAudio`, 60000);
  await gesture(); await waitFor(`window.__llAudio.state === "running"`, 10000);
  if (!r.saved || r.saved.crowd !== 0.6 || Math.abs(r.mix - 0.6) > 1e-9 || !free || !note || !off || kb >= 200) throw new Error(JSON.stringify({ saved: r.saved, mix: r.mix, free, note, off, kb }));
  return JSON.stringify({ saved: r.saved, engineCrowd: r.mix, muteTextFree: free, muteTextWhenBound: off, reducedNote: note, captureKB: kb });
});

const localRoom = `[...window.__llLocal.rooms.values()].find(r => r.mode === "arena")`;
await step("Arena: ONE AudioContext, Tier 1 + 2 decoded, crowd samples at 24 kHz, generated buffers at their own rate, resident audio memory ≤ 25 MB", async () => {
  await evaluate(`location.hash = "#/arena"`); await waitFor(has("Niveau des bots"), 30000);
  await click("1 min"); await click("Jouer");
  await waitFor(has("Votre scientifique"), 20000); await sleep(300);
  await click("Coup d'envoi");
  await waitFor(`!!document.querySelector(".arena-root canvas") && !!window.__ll3d?.latest`, 60000);
  await gesture();
  await waitFor(`window.__ll3d.latest.ph === "play"`, 60000);
  await waitFor(`(() => { const d = window.__llAudio.debug(); return d.owners >= 1 && (d.samples?.tiers || []).includes(2) && !d.samples.loading && !d.samples.queued; })()`, 90000);
  await sleep(3000);
  const d = await evaluate(`(() => { const a = window.__llAudio, d = a.debug(), b = a.samples; return { acs: window.__acs.length, ctxRate: window.__acs[0].sampleRate, owners: d.owners, sampled: d.sampled, samples: d.samples, rates: { excited: b.get("crowd.excited")?.sampleRate, ooh: b.get("crowd.ooh")?.sampleRate, applause: b.get("crowd.applause")?.sampleRate, kick: b.get("ball.kick")?.sampleRate }, heldFetched: performance.getEntriesByType("resource").filter(e => /[/](bed_1|roar_1|roar_2)-/.test(e.name)).length, buffers: d.buffers, memoryMB: { generated: +(d.memory.generated / 1e6).toFixed(2), decoded: +(d.memory.decoded / 1e6).toFixed(2), total: +(d.memory.total / 1e6).toFixed(2) }, phase: d.crowd.phase }; })()`);
  if (d.acs !== 1 || d.samples.failed || d.rates.excited !== 24000 || d.rates.ooh !== 24000 || d.rates.kick !== d.ctxRate || d.memoryMB.total > 25 || d.phase !== "play" || d.sampled.bed || !d.sampled.excited || d.heldFetched) throw new Error(JSON.stringify(d));
  return JSON.stringify(d);
});

await step("polyphony on real WebAudio: a procedural chant (60 sources) no longer silences kick / pass / tackle", async () => {
  const r = await evaluate(`(() => { const a = window.__llAudio; const chant = a.play("crowd.chant"); const ole = a.play("crowd.ole"); const d = a.debug(); return { chant, ole, liveCrowd: d.liveCrowd, liveFx: d.liveFx, kick: a.play("kick", { power: 0.9 }), pass: a.play("pass"), tackle: a.play("tackle", { kind: "slide" }) }; })()`);
  if (!r.chant || !r.kick || !r.pass || !r.tackle || r.liveCrowd < 60) throw new Error(JSON.stringify(r));
  return JSON.stringify(r);
});

await step("subtitles: own aria-live region, event feed still announced (polite) so no event is lost for screen readers, never over the minimap at 1024 and 760 px", async () => {
  // texte propre à chaque largeur : la file refuse la répétition immédiate d'un même texte (W-041 A2)
  const say = w => `window.__llVoice.say({ prio: 60, kind: "SAVE", lang: "fr", key: "smoke:" + Math.random(), ttl: 8000, text: "Arrêt réflexe extraordinaire du gardien de Labo Oméga qui détourne une frappe enroulée en corner : le public se lève, quelle parade dans les dernières secondes ! (${w} px)" })`;
  const out = {};
  for (const w of [1024, 760]) {
    await viewport(w); await sleep(800);
    // canal vidé puis attente de NOTRE ligne : une ligne du match en cours (bots) pouvait satisfaire l'attente puis
    // expirer avant la mesure (run du 20/10, étape 6 : élément absent)
    await evaluate(`window.__llVoice.clear()`); await evaluate(say(w));
    await waitFor(`(document.querySelector(".ll-subs-line")?.textContent || "").includes("(${w} px)")`, 10000); await sleep(400);
    out[w] = await evaluate(`(() => { const r = e => { const b = e.getBoundingClientRect(); return { l: Math.round(b.left), t: Math.round(b.top), r: Math.round(b.right), b: Math.round(b.bottom) }; }; const s = document.querySelector(".ll-subs-line"), m = document.querySelector(".minimap"); const a = r(s), b = m ? r(m) : null; const overlap = b ? !(a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t) : false; return { sub: a, minimap: b, overlap, live: document.querySelector(".ll-subs").getAttribute("aria-live"), feed: document.querySelector(".hud-feed")?.getAttribute("aria-live") }; })()`);
    if (w === 1024) out.captureKB = await shot("s6-arena-subtitle-1024");
    await evaluate(`window.__llVoice.clear()`);
  }
  await viewport(1280);
  const bad = [1024, 760].filter(w => out[w].overlap || out[w].live !== "polite" || out[w].feed !== "polite" || !out[w].minimap);
  if (bad.length || out.captureKB >= 200) throw new Error(JSON.stringify(out));
  return JSON.stringify(out);
});

await step("pause menu: muffle on, mute shortcut text, M toggles mute → persisted in ll.settings + 🔇 in the HUD, M again unmutes", async () => {
  await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", key: "Escape", bubbles: true }))`); await sleep(150);
  await evaluate(`window.dispatchEvent(new KeyboardEvent("keyup", { code: "Escape", key: "Escape", bubbles: true }))`);
  await waitFor(`!!document.querySelector(".hud-menu")`, 20000); await sleep(500);
  const menu = await evaluate(`({ muffled: window.__llAudio.debug().muffled, text: /Raccourci en match : M/.test(document.querySelector(".hud-menu").innerText) })`);
  await click("Reprendre"); await sleep(800);
  const key = () => evaluate(`(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "m", code: "KeyM", bubbles: true })); window.dispatchEvent(new KeyboardEvent("keyup", { key: "m", code: "KeyM", bubbles: true })); })()`);
  await key(); await sleep(800);
  const on = await evaluate(`({ muted: window.__llAudio.muted, saved: JSON.parse(localStorage.getItem("ll.settings")).muted, icon: (document.querySelector(".hud-top")?.innerText || "").includes("🔇"), unmuffled: !window.__llAudio.debug().muffled })`);
  await key(); await sleep(800);
  const offState = await evaluate(`({ muted: window.__llAudio.muted, saved: JSON.parse(localStorage.getItem("ll.settings")).muted })`);
  if (!menu.muffled || !menu.text || !on.muted || on.saved !== true || !on.icon || !on.unmuffled || offState.muted || offState.saved !== false) throw new Error(JSON.stringify({ menu, on, offState }));
  return JSON.stringify({ menu, on, off: offState });
});

await step("peak at MAXIMUM master volume (+12 dB over default): goal horn + roar + kicks + post + whistle stacked on the match bed — limiter output and final output (soft clipper) measured", async () => {
  const r = await evaluate(`(async () => {
    const a = window.__llAudio, g = a.debug().graph, c = window.__acs[0];
    const mk = node => { const an = c.createAnalyser(); an.fftSize = 32768; node.connect(an); return an; };
    const pre = mk(g.limiter), post = mk(g.clip || g.limiter);
    const buf = new Float32Array(32768); let peakPre = 0, peakPost = 0;
    const poll = () => { pre.getFloatTimeDomainData(buf); for (const v of buf) peakPre = Math.max(peakPre, Math.abs(v)); post.getFloatTimeDomainData(buf); for (const v of buf) peakPost = Math.max(peakPost, Math.abs(v)); };
    a.setMix({ master: 1, sfx: 1, crowd: 1 });
    const h = setInterval(poll, 120);
    for (let i = 0; i < 4; i++) {
      a.play("goal"); a.crowd.react("goal", { team: 0 }); a.play("kick", { power: 1 }); a.play("post", { bar: true }); a.play("whistle", { kind: "foul" }); a.play("net", { k: 1 });
      await new Promise(r => setTimeout(r, 450)); a.play("kick", { power: 1, x: 2, z: 20 }); a.play("glass", { k: 1 });
      await new Promise(r => setTimeout(r, 450));
    }
    await new Promise(r => setTimeout(r, 1500)); clearInterval(h); poll();
    pre.disconnect(); post.disconnect();
    a.setMix({ master: 0.7, sfx: 0.9, crowd: 0.8 });
    const db = v => +(20 * Math.log10(Math.max(1e-9, v))).toFixed(2);
    return { preClipPeak: +peakPre.toFixed(4), preClipDbfs: db(peakPre), outputPeak: +peakPost.toFixed(4), outputDbfs: db(peakPost), clipper: !!g.clip };
  })()`);
  if (!r.clipper || r.outputPeak > 0.985) throw new Error(JSON.stringify(r));
  return JSON.stringify(r);
});

await step("hidden page (second tab in front, real visibilitychange) → AudioContext suspended, speech volume 0; visible again → running", async () => {
  const other = await cmd("Target.createTarget", { url: "about:blank", background: false });
  await sleep(1500);
  let emulated = false;
  if ((await evaluate(`document.visibilityState`)) !== "hidden") {
    emulated = true;
    await evaluate(`(() => { Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true }); Object.defineProperty(document, "hidden", { value: true, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); })()`);
  }
  await waitFor(`window.__acs[0].state === "suspended"`, 10000);
  const h = await evaluate(`({ ac: window.__acs[0].state, speechVol: window.__llAudio.speechVolume() })`);
  await cmd("Target.closeTarget", { targetId: other.result.targetId });
  await cmd("Target.activateTarget", { targetId: tgt.id }); await sleep(800);
  if (emulated) await evaluate(`(() => { delete document.visibilityState; delete document.hidden; document.dispatchEvent(new Event("visibilitychange")); })()`);
  const diag = () => evaluate(`(() => { const d = window.__llAudio.debug(); return { vis: document.visibilityState, ac: window.__acs[0].state, engine: d.state, hidden: d.hidden, suspendedByUs: d.suspendedByUs, menu: !!document.querySelector(".hud-menu") }; })()`);
  await waitFor(`document.visibilityState === "visible"`, 10000).catch(async () => { throw new Error("still hidden after activateTarget: " + JSON.stringify(await diag())); });
  await waitFor(`window.__acs[0].state === "running"`, 10000).catch(async () => { throw new Error("visible but not running: " + JSON.stringify(await diag())); });
  if (h.ac !== "suspended" || h.speechVol !== 0) throw new Error(JSON.stringify(h));
  return JSON.stringify({ emulated, hidden: h, acs: await evaluate(`window.__acs.length`) });
});

await step("end of match (forced through window.__llLocal): ONE applause (final whistle + crowd.end no longer stack), result stinger, murmur then silence (beds stopped) under the end screen", async () => {
  await evaluate(`(() => { const m = window.__llAudio.music, o = m.stinger; window.__stingers = []; m.stinger = k => { window.__stingers.push(k); return o(k); }; })()`);
  if (await evaluate(`!!document.querySelector(".hud-menu")`)) await click("Reprendre");
  await waitFor(`(${localRoom}).sim.phase === "play"`, 60000);
  // ballon posé au centre, libre et immobile : aucun but possible dans la dernière demi-seconde (un but y ajoutait
  // ses propres applaudissements différés, 3,2 s après la clameur — run du 20/10 : roar puis 2 applaudissements)
  const t0 = await evaluate(`(() => { const s = (${localRoom}).sim; Object.assign(s.ball, { owner: -1, x: 0, z: 0, y: 0.11, vx: 0, vy: 0, vz: 0 }); s.half = 2; s.playClock = s.halfSeconds * 2 - 0.5; return Math.round(performance.now()); })()`);
  await waitFor(`!!document.querySelector(".hud-menu") && ${has("rejouer", "revanche", "retour au menu")}`, 60000);
  // murmure relevé 3,5 s RÉELLES après l'écran de fin et avant la capture : la foule murmure 12 s en temps réel après le
  // coup de sifflet (crowdLogic TIMING.endTail), quelle que soit la vitesse de rendu ; ni SMOKE_SLOW (×2 → 7 s) ni une
  // capture lente sous rendu logiciel chargé (jusqu'à 5 s, run du 20/10 : murmure manqué) ne doivent décaler le relevé
  await tick(3500);
  const murmur = await evaluate(`window.__llAudio.debug().beds`);
  const r = await evaluate(`({ crowd: window.__llAudio.debug().recentCrowd.filter(([, t]) => t >= ${t0}), ended: window.__llAudio.crowd.state.ended, stingers: window.__stingers })`);
  const applause = r.crowd.filter(([k]) => k === "applause").length;
  const kb = await shot("s6-arena-end");
  await waitFor(`!window.__llAudio.debug().beds`, 60000);
  const silentAfterS = Math.round((await evaluate(`performance.now()`) - t0) / 100) / 10;
  // sous l'écran de fin = après le coup de sifflet final (applaudissements de crowd.end) ; avant, c'est encore du jeu (la
  // foule connaît l'équipe qui attaque depuis l'intégration : un tambour de pression peut tomber dans la dernière demi-seconde)
  const tEnd = (r.crowd.find(([k]) => k === "applause") || [null, t0])[1];
  const later = await evaluate(`window.__llAudio.debug().recentCrowd.filter(([, t]) => t >= ${tEnd}).map(([k]) => k)`);
  const chants = later.filter(k => ["chant", "claps", "drum"].includes(k));
  if (applause !== 1 || !r.ended || !murmur || silentAfterS < 12 || chants.length || !["win", "lose", "draw"].includes(r.stingers[0]) || kb >= 200) throw new Error(JSON.stringify({ ...r, applause, murmur, silentAfterS, later, kb }));
  return JSON.stringify({ applause, crowdAfterEnd: later, murmurAt3s: murmur, bedsStoppedAfterS: silentAfterS, stingers: r.stingers, captureKB: kb });
});

await step("leave the match: crowd released, beds stopped, hotkey removed, eviction of match audio scheduled, menu music back, still ONE AudioContext", async () => {
  await click("Retour au menu") || await click("Quitter");
  await waitFor(has("Niveau des bots"), 30000); await sleep(3000);
  const d = await evaluate(`(() => { const d = window.__llAudio.debug(); return { acs: window.__acs.length, owners: d.owners, beds: d.beds, ticking: d.ticking, hotkeys: d.hotkeys, evictPending: d.evictPending, music: d.music && { scene: d.music.scene, playing: d.music.playing } }; })()`);
  if (d.acs !== 1 || d.owners !== 0 || d.beds || d.ticking || d.hotkeys || !d.evictPending || d.music.scene !== "menu" || !d.music.playing) throw new Error(JSON.stringify(d));
  return JSON.stringify(d);
});

await step("Manager (wave-2 integration, ONE match audio — B1): 3D view open → owners === 1 and the view plays the page's audio; one horn per goal; kickoff, half-time and final whistles; subtitles in the pitch frame (aria-live); report screen: crowd ended then silent, page keeps the match audio until it is left", async () => {
  await evaluate(`location.hash = "#/manager"`); await waitFor(`!!document.querySelector("button")`); await sleep(300);
  // compteur des sons demandés au moteur (klaxon, sifflets) et des sous-titres affichés dans le cadre du terrain
  await evaluate(`(() => {
    const a = window.__llAudio; window.__plays = [];
    if (!a.__counted) { const o = a.play; a.play = (id, op) => { window.__plays.push([id, (op && op.kind) || null, Math.round(performance.now())]); return o(id, op); }; a.__counted = true; }
    window.__subsSeen = [];
    const mo = new MutationObserver(() => { const l = document.querySelector(".mv-pitch .ll-subs.in-pitch .ll-subs-line"); const t = l && l.textContent; if (t && window.__subsSeen.at(-1) !== t) window.__subsSeen.push(t); });
    mo.observe(document.body, { subtree: true, childList: true, characterData: true });
    // buts joués par la vue 3D (diagnostic : en retard ? au ralenti ?)
    window.__goalFired = []; clearInterval(window.__goalPoll);
    window.__goalPoll = setInterval(() => { for (const e of window.__ll3d?.events?.fired || []) if (e.type === "GOAL" && !e.replay && !window.__goalFired.some(x => x.t === e.t)) window.__goalFired.push({ t: e.t, rt: e.rt, late: e.late }); }, 300);
  })()`);
  await click("×4"); await click("Courte"); await click("Lancer");
  await waitFor(has("Draft automatique"), 30000); await click("Draft automatique");
  await waitFor(has("Prêt, coup d'envoi"), 30000); await sleep(300); await click("Prêt, coup d'envoi");
  await waitFor(has("Fil du match"), 30000);
  // vue 2D d'abord (vue par défaut, sans instantané brut) : le son du match est déjà là — foule « en jeu », coup d'envoi sifflé
  await waitFor(`window.__llAudio.debug().crowd.phase === "play" && window.__plays.some(p => p[0] === "whistle" && p[1] === "kickoff")`, 60000);
  const view2d = await evaluate(`(() => { const d = window.__llAudio.debug(); return { owners: d.owners, beds: d.beds, phase: d.crowd.phase, attackTeam: d.crowd.attackTeam, listener: d.listener, kickoffs: window.__plays.filter(p => p[0] === "whistle" && p[1] === "kickoff").length, canvas3d: !!window.__ll3d }; })()`);
  if (view2d.owners !== 1 || !view2d.beds || view2d.canvas3d) throw new Error("2D: " + JSON.stringify(view2d));
  await click("Vue Stade 3D");
  await waitFor(`!!window.__ll3d?.latest && !!window.__ll3d.audio`, 90000); await sleep(3000);
  // deux buts marqués par la simulation de la salle locale (un par équipe), vue 3D ouverte : le compte « un klaxon par
  // but » ne repose pas sur le hasard d'un match court (0-0 possible)
  const mgr = `[...window.__llLocal.rooms.values()].find(r => r.mode === "manager")`;
  const forced = [];
  for (const team of [0, 1]) {
    await waitFor(`(${mgr})?.engine?.sim.phase === "play" && !(${mgr}).paused`, 120000);
    forced.push(await evaluate(`(() => { const s = (${mgr}).engine.sim; s.goal(${team}); return s.score.join("-"); })()`));
    await waitFor(`(${mgr}).engine.sim.phase !== "goal"`, 90000);
  }
  const during = await evaluate(`(() => { const d = window.__llAudio.debug(), v = window.__ll3d.audio, s = document.querySelector(".ll-subs.in-pitch"); return { acs: window.__acs.length, owners: d.owners, hotkeys: d.hotkeys, beds: d.beds, phase: d.crowd.phase, viewOwnsAudio: v.owned, viewEvents: v.events, viewDup: v.dup, listener: d.listener, subsRegion: s ? { inPitchFrame: !!s.closest(".mv-pitch"), live: s.getAttribute("aria-live") } : null }; })()`);
  // une ligne de commentaire (×4 : lignes majeures — but, arrêt, mi-temps…) affichée dans le cadre du terrain
  await waitFor(`!!document.querySelector(".mv-pitch .ll-subs-line")`, 240000);
  await evaluate(`document.querySelector(".mv-pitch").scrollIntoView({ block: "end" })`); await tick(250);
  const subBox = await evaluate(`(() => { const l = document.querySelector(".mv-pitch .ll-subs-line"), f = document.querySelector(".mv-pitch"); if (!l) return null; const a = l.getBoundingClientRect(), b = f.getBoundingClientRect(); return { insidePitch: a.left >= b.left && a.right <= b.right && a.top >= b.top && a.bottom <= b.bottom, text: l.textContent }; })()`);
  const kbSub = await shot("s7-manager-3d-subtitle");
  await waitFor(has("Score final", "Homme du match"), 400000);
  const t0 = Date.now();
  await waitFor(`!window.__llAudio.debug().beds`, 40000);
  const report = await evaluate(`(() => { const d = window.__llAudio.debug(); return { owners: d.owners, beds: d.beds, ended: d.crowd.ended, music: d.music && d.music.scene, score: [...document.querySelectorAll(".scoreboard .score")].map(e => +e.textContent), plays: window.__plays, subs: window.__subsSeen.slice(0, 6), goalFired: window.__goalFired }; })()`);
  const kb = await shot("s7-manager-report");
  const n = (id, kind) => report.plays.filter(p => p[0] === id && (kind === undefined || p[1] === kind)).length;
  const goals = report.score.reduce((x, y) => x + y, 0);
  const counts = { goals, goalFired3d: report.goalFired, horns: n("goal"), kickoffs: n("whistle", "kickoff"), halftime: n("whistle", "halftime"), end: n("whistle", "end"), fouls: n("whistle", "foul") };
  await click("Accueil"); await sleep(1500);
  const left = await evaluate(`(() => { const d = window.__llAudio.debug(); return { owners: d.owners, hotkeys: d.hotkeys, music: d.music && d.music.scene }; })()`);
  const bad = during.acs !== 1 || during.owners !== 1 || during.viewOwnsAudio !== false || during.hotkeys !== 1 || !during.beds || !during.subsRegion?.inPitchFrame || during.subsRegion.live !== "polite" || (subBox && !subBox.insidePitch)
    || goals < 2 || counts.horns !== goals || counts.kickoffs < 2 || counts.kickoffs > 2 + goals || counts.halftime !== 1 || counts.end !== 1
    || report.owners !== 1 || report.beds || !report.ended || left.owners !== 0 || left.hotkeys !== 0 || kb >= 200 || kbSub >= 200;
  if (bad) throw new Error(JSON.stringify({ subBox, forced, during, counts, report: { ...report, plays: undefined }, left, kb, kbSub }));
  return JSON.stringify({ view2d, forced, during, subBox, counts, subtitles: report.subs, report: { owners: report.owners, ended: report.ended, beds: report.beds, music: report.music, silentAfterMs: Date.now() - t0 }, left, captureKB: [kbSub, kb] });
});

const errs = logs.filter(l => !/favicon|DevTools|GPU stall|swiftshader|WebGL|Automatic fallback/i.test(l));
results.push([errs.length ? "FAIL" : "OK", "no page exceptions / console errors during the whole run", errs.slice(0, 8).join(" | ")]);
const lines = [`Audio smoke — ${new Date().toISOString()} — ${BASE}`, ...results.map(([s, n, i]) => `${s}  ${n}\n      ${i}`)];
writeFileSync(path.join(OUT, "smoke-audio.txt"), lines.join("\n") + "\n");
console.log(lines.join("\n"));
try { ws.close(); } catch { /* fermé */ }
chrome.kill();
setTimeout(() => { try { rmSync(profile, { recursive: true, force: true }); } catch { /* verrouillé */ } process.exit(results.some(r => r[0] === "FAIL") ? 1 : 0); }, 800);
