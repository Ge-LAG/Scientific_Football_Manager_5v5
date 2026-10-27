// Preuves A12 (W-062) : captures de TOUS les écrans principaux à 1440 × 900, 1280 × 720, 768 × 1024 et 390 × 844, en
// français (toutes les tailles) et en anglais (sélection), avec sur chaque capture :
//  - « aucun débordement horizontal » (largeur du document, et aucun élément qui dépasse à droite hors des zones qui
//    défilent volontairement) ;
//  - contraste du texte (même mesure que U23 de smoke-ui : fond composé, ≥ 4,5:1, grand texte ≥ 3:1) ;
//  - chiffres des titres sans jeu stylistique hérité (police Unbounded : « ss03 » = chiffres cerclés).
// Écrans : accueil, hub du Labo Tactique, draft, composition, match 2D et 3D, rapport, hub de l'Arène, salon, HUD
// (+ téléphone en paysage 844 × 390), fin de match, scientifiques, fiche, power-ups, club, vestiaire, classement, profil
// (compte de test jetable), compte, réglages, aide, pages légales (mentions, confidentialité, licences).
// 768 et 390 px : appareil mobile émulé (tactile). Captures JPEG < 200 Ko : a12-<langue>-<largeur>-<écran>[-bas].jpg
// (« -bas » : bas de la page quand elle dépasse nettement la hauteur de l'écran). Résultats détaillés : a12-results.json.
// En-tête (revue du lot, passes « header ») : à 100, 115 et 130 % de texte, déconnecté et connecté avec un pseudo de
// 20 caractères larges, de 1440 à 681 px : aucun lien de la navigation ni contrôle de droite ne se chevauche ni ne
// passe sous un autre (elementFromPoint au centre et aux bords), rien ne sort de l'écran, les 9 pages restent
// atteignables (barre + « Plus ») ; captures de la bande d'en-tête a12-header-<langue>-<texte>-<compte>-<largeur>.jpg.
// HUD de l'Arène à 130 % (passe « arena ») : mini-carte, bloc du joueur et colonne de gauche sans chevauchement.
// Usage : node scripts/smoke-screens.mjs [url=SMOKE_URL|http://localhost:8791] [dossier=smoke-out/screens]
//   A12_PASSES=fr:static,fr:manager,fr:arena,en:static,en:manager,en:arena,fr:header,en:header (défaut : toutes) ;
//   SMOKE_SLOW (défaut 1).
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";
import path from "node:path";
import WebSocket from "ws";

const BASE = (process.argv[2] || process.env.SMOKE_URL || "http://localhost:8791").replace(/\/$/, "");
const OUT = process.argv[3] || "smoke-out/screens";
mkdirSync(OUT, { recursive: true });
const exe = [process.env.CHROME, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"].filter(Boolean).find(p => existsSync(p));
if (!exe) { console.error("Aucun navigateur Chrome/Edge trouvé."); process.exit(2); }
const SLOW = Math.max(0.1, Number(process.env.SMOKE_SLOW) || 1);
const waitMs = ms => ms * SLOW;
const sleep = ms => new Promise(r => setTimeout(r, waitMs(ms)));
const tick = ms => new Promise(r => setTimeout(r, ms));
const PAGELOAD = 60000;
const MAX_JPEG = 200 * 1024;
const PASSES = (process.env.A12_PASSES || "fr:static,fr:manager,fr:arena,en:static,en:manager,en:arena,fr:header,en:header").split(",").map(x => x.trim()).filter(Boolean);

const SIZES = { 1440: [1440, 900], 1280: [1280, 720], 768: [768, 1024], 390: [390, 844] };
const FR_SIZES = [1440, 1280, 768, 390], EN_SIZES = [1280, 390];
const STATIC = [["#/", "accueil"], ["#/manager", "labo"], ["#/arena", "arene"], ["#/roster", "scientifiques"], ["#/player/djilani", "fiche"], ["#/powerups", "powerups"],
  ["#/club", "club"], ["#/look/roland", "vestiaire"], ["#/leaderboard", "classement"], ["#/profile", "profil"], ["#/account", "compte"], ["#/settings", "reglages"], ["#/help", "aide"],
  ["#/legal/notice", "mentions"], ["#/legal/privacy", "confidentialite"], ["#/legal/licences", "licences"]];
const EN_STATIC = new Set(["accueil", "labo", "arene", "scientifiques", "fiche", "club", "profil", "reglages", "aide", "confidentialite"]);

const port = 11200 + Math.floor(Math.random() * 300);
const profileDir = path.join(tmpdir(), "pss-smoke-screens-" + Date.now());
const chrome = spawn(exe, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, "--hide-scrollbars", "--force-color-profile=srgb", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--no-first-run", "about:blank"], { stdio: "ignore" });
let target = null;
for (let i = 0; i < 80 && !target; i++) { try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === "page"); } catch { /* démarrage */ } if (!target) await tick(250); }
if (!target) { chrome.kill(); throw new Error("DevTools injoignable"); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise(r => ws.once("open", r));
let seq = 0; const pending = new Map(), problems = [];
ws.on("message", raw => {
  const m = JSON.parse(raw.toString());
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === "Runtime.exceptionThrown") problems.push("exception : " + String(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).slice(0, 200));
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") problems.push("console : " + m.params.args.map(a => a.value ?? a.description).join(" ").slice(0, 200));
  if (m.method === "Log.entryAdded") { const e = m.params.entry; if (e.level === "error" && !/favicon/.test(e.url || "")) problems.push("journal : " + e.text.slice(0, 200)); }
});
const cmd = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, m => (m.error ? rej(new Error(`${method}: ${m.error.message}`)) : res(m.result))); ws.send(JSON.stringify({ id, method, params })); });
const ev = async expr => { const r = await cmd("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
const waitFor = async (expr, ms = PAGELOAD) => { const t0 = Date.now(); while (Date.now() - t0 < waitMs(ms)) { try { if (await ev(expr)) return true; } catch { /* navigation */ } await tick(150); } throw new Error("délai dépassé : " + expr); };
const results = [], shots = [], contrastFails = [];
let contrastChecked = 0, contrastUnknown = 0;
const check = (name, ok, detail = "") => { results.push({ name, ok: !!ok, detail }); if (!ok || process.env.A12_VERBOSE) console.log(`${ok ? "OK  " : "ÉCHEC"} ${name}${detail ? " — " + detail : ""}`); };
// JPEG < 200 Ko : qualité 72, puis 60 et 48 si l'image est trop lourde
const shot = async name => {
  let buf = null;
  for (const quality of [72, 60, 48, 38]) { const { data } = await cmd("Page.captureScreenshot", { format: "jpeg", quality }); buf = Buffer.from(data, "base64"); if (buf.length < MAX_JPEG) break; }
  writeFileSync(path.join(OUT, name + ".jpg"), buf); shots.push({ name, kb: Math.round(buf.length / 1024) }); console.log(`  · ${name} (${Math.round(buf.length / 1024)} Ko)`);
  if (buf.length >= MAX_JPEG) check(`capture ${name} < 200 Ko`, false, `${Math.round(buf.length / 1024)} Ko`);
};
let touch = false;
const setSize = async w => {
  const [width, height] = SIZES[w] || w; const mobile = width < 1000;
  await cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
  if (mobile !== touch) { await cmd("Emulation.setTouchEmulationEnabled", { enabled: mobile, maxTouchPoints: mobile ? 5 : 1 }); touch = mobile; }
};
const go = async hash => { await cmd("Page.navigate", { url: `${BASE}/?r=${Date.now()}${hash}` }); await waitFor(`document.readyState === "complete" && !!document.querySelector("header, .arena-root")`); await ev("document.fonts.ready.then(() => true)"); await sleep(400); };
const jsClick = sel => ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) throw new Error("introuvable : " + ${JSON.stringify(sel)}); e.click(); return true; })()`);

// transitions CSS finies (les animations infinies — pulsations — restent)
const SETTLED = `document.getAnimations().every(a => a.playState !== "running" || a.effect?.getComputedTiming?.().iterations === Infinity)`;
// débordement : largeur du document et éléments qui sortent à droite de l'écran
const OVERFLOW = `(() => { const iw = innerWidth;
  // un élément qui dépasse à droite n'est un défaut que s'il n'est pas rogné par un conteneur (défilement horizontal
  // volontaire : tableaux larges, carrousels, onglets) qui, lui, tient dans l'écran
  const clipped = e => { for (let n = e.parentElement; n && n !== document.body; n = n.parentElement) { if (getComputedStyle(n).overflowX !== "visible" && n.getBoundingClientRect().right <= iw + 1) return true; } return false; };
  const wide = [...document.querySelectorAll("body *")].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > iw + 1 && !e.closest(".sr-only, .skip-link") && !clipped(e); });
  return { sw: document.documentElement.scrollWidth, iw, wide: wide.slice(0, 3).map(e => String(e.className?.baseVal ?? e.className) || e.tagName) }; })()`;
// contraste (identique à U23 de smoke-ui.mjs)
// (animations CSS finies d'abord — entrée en fondu d'un fil de match qui défile : l'état stable est mesuré, pas l'image 0)
const CONTRAST = `(() => {
  document.getAnimations().forEach(a => { if (a.effect?.getComputedTiming?.().iterations !== Infinity) try { a.finish(); } catch {} });
  const parse = s => { const m = String(s).match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; };
  const lin = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const lum = c => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const over = (t, b) => [0, 1, 2].map(i => t[i] * t[3] + b[i] * (1 - t[3]));
  const base = parse(getComputedStyle(document.body).backgroundColor);
  const out = { checked: 0, unknown: 0, fails: [] };
  const els = [...document.querySelectorAll("header *, main *, .footer, .tabbar *, .arena-root *")].filter(e => [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim().length > 1));
  for (const e of els) {
    if (!e.getClientRects().length || e.closest('[aria-hidden="true"], :disabled, [aria-disabled="true"], .disabled, .is-taken, .sr-only, svg, option, .skip-link')) continue;
    const cs = getComputedStyle(e); if (cs.visibility === "hidden") continue;
    const fg = parse(cs.color); if (!fg || fg[3] === 0) continue;
    let unknown = false, op = 1; const layers = [];
    for (let n = e; n && n !== document.documentElement; n = n.parentElement) {
      const s = getComputedStyle(n); op *= +s.opacity;
      if (s.backgroundImage !== "none" && n !== document.body) { const stops = [...s.backgroundImage.matchAll(/rgba?\\([^)]+\\)/g)].map(m => parse(m[0])); if (/url\\(/.test(s.backgroundImage) || !stops.length || stops.some(c => c[3] > 0.12)) { unknown = true; break; } }
      const b = parse(s.backgroundColor); if (b && b[3] > 0) layers.push(b);
    }
    // texte posé sur la scène 3D sans fond opaque : non mesurable
    if (!unknown && e.closest(".arena-root") && !layers.some(l => l[3] >= 0.85)) unknown = true;
    if (unknown) { out.unknown++; continue; }
    let bg = base; for (const l of layers.reverse()) bg = over(l, bg);
    const col = over([fg[0], fg[1], fg[2], fg[3] * op], bg);
    const px = parseFloat(cs.fontSize), w = +cs.fontWeight || 400, target = px >= 24 || (px >= 18.66 && w >= 700) ? 3 : 4.5;
    const r = ratio(col, bg); out.checked++;
    if (r < target - 0.01) out.fails.push({ el: e.tagName + "." + String(e.className?.baseVal ?? e.className).split(" ").slice(0, 3).join("."), text: e.textContent.trim().slice(0, 24), r: +r.toFixed(2), target, color: cs.color, px });
  }
  return out; })()`;

// une capture : état stabilisé, débordement, contraste, image du haut (+ bas de la page si elle est longue)
async function capture(lang, w, name, { bottom = true } = {}) {
  await waitFor(VISIBLE_PORTRAITS, 30000).catch(() => {});
  await waitFor(SETTLED, 4000).catch(() => {});
  const o = await ev(OVERFLOW);
  check(`${lang.toUpperCase()} ${name} ${w} : aucun débordement horizontal`, o.sw <= o.iw + 1 && o.wide.length === 0, `${o.sw}/${o.iw}${o.wide.length ? " " + o.wide.join(" | ") : ""}`);
  const c = await ev(CONTRAST); contrastChecked += c.checked; contrastUnknown += c.unknown;
  for (const f of c.fails) contrastFails.push(`${lang} ${name}@${w} ${f.el} « ${f.text} » ${f.r}:1 < ${f.target} (${f.color}, ${f.px}px)`);
  const tag = `a12-${lang}-${typeof w === "number" ? w : w.join("x")}-${name}`;
  await shot(tag);
  if (bottom && (await ev(`document.documentElement.scrollHeight > innerHeight * 1.35`))) {
    await ev(`window.scrollTo(0, document.documentElement.scrollHeight), true`); await sleep(500); await waitFor(SETTLED, 3000).catch(() => {});
    await waitFor(VISIBLE_PORTRAITS, 20000).catch(() => {});
    const o2 = await ev(OVERFLOW);
    if (!(o2.sw <= o2.iw + 1 && o2.wide.length === 0)) check(`${lang.toUpperCase()} ${name} ${w} (bas) : aucun débordement horizontal`, false, `${o2.sw}/${o2.iw} ${o2.wide.join(" | ")}`);
    await shot(tag + "-bas"); await ev(`window.scrollTo(0, 0), true`); await sleep(200);
  }
}
// portraits visibles à l'écran tous rendus (ou relus d'IndexedDB) avant la capture
const VISIBLE_PORTRAITS = `[...document.querySelectorAll(".sc-portrait")].filter(p => { const r = p.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.top < innerHeight; }).every(p => p.querySelector("img"))`;
const portraits = (name, ms = 60000) => waitFor(VISIBLE_PORTRAITS, ms).catch(() => {});

// compte de test jetable (serveur de test local) pour le profil : identifiants générés, jamais affichés
let token = null;
const ensureToken = async () => {
  if (token) return token;
  const pseudo = "a12" + randomBytes(4).toString("hex"), pass = randomBytes(12).toString("base64url");
  token = await ev(`fetch("/api/auth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pseudo: ${JSON.stringify(pseudo)}, password: ${JSON.stringify(pass)} }) }).then(r => r.json()).then(d => d.token || null)`);
  return token;
};

// chiffres des titres (Unbounded) : aucun jeu stylistique hérité du texte courant (le « ss03 » d'Unbounded les cerclerait)
const DIGITS = `(() => { const mk = plain => { const s = document.createElement("span"); s.className = "h1"; s.textContent = "0123456789"; s.style.cssText = "position:absolute;visibility:hidden;display:inline-block" + (plain ? ";font-feature-settings:normal" : ""); document.querySelector("main").appendChild(s); const w = s.getBoundingClientRect().width; s.remove(); return Math.round(w * 10) / 10; }; return { titre: mk(false), simple: mk(true), features: getComputedStyle(document.querySelector(".h1") || document.body).fontFeatureSettings }; })()`;
// défis du jour de la page d'accueil dans un état connu (date locale du jour) : relevé, en cours, pas commencé
const SEED_CHALLENGES = `(() => { const d = new Date(), day = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  const defs = [{ id: day + ":a", mode: "arena", kind: "a_tackles", n: 3 }, { id: day + ":m", mode: "manager", kind: "m_possession", n: 55 }, { id: day + ":s", mode: "science", kind: "sci_domain_match", n: 1, domaine: "Physique" }];
  localStorage.setItem("ll.challenges", JSON.stringify({ v: 1, date: day, defs, progress: { [day + ":a"]: { n: 1, done: false }, [day + ":m"]: { n: 55, done: true } }, streak: { count: 1, last: day } })); return true; })()`;
async function staticPass(lang, sizes) {
  await go("#/roster"); const dg = await ev(DIGITS);
  check(`${lang.toUpperCase()} chiffres des titres sans jeu stylistique (« 16 » et non des chiffres cerclés)`, Math.abs(dg.titre - dg.simple) < 0.5, JSON.stringify(dg));
  for (const w of sizes) {
    await setSize(w);
    for (const [hash, name] of STATIC) {
      if (lang === "en" && !EN_STATIC.has(name)) continue;
      if (name === "profil") { await go("#/"); const tk = await ensureToken(); await ev(`localStorage.setItem("ll.token", JSON.stringify(${JSON.stringify(tk)})), true`); }
      if (name === "accueil") await ev(SEED_CHALLENGES); // un défi relevé, un en cours, un à faire : les trois états mesurés
      await go(hash);
      if (name === "profil") await waitFor(`!!document.querySelector(".user-btn") && !document.querySelector('.user-btn[aria-busy="true"]')`, 15000).catch(() => {});
      if (name === "vestiaire") await waitFor(`!!document.querySelector(".look-canvas")`, 30000).catch(() => {});
      await portraits(name);
      await sleep(name === "vestiaire" ? 1500 : 300);
      await capture(lang, w, name);
      if (name === "profil") await ev(`localStorage.removeItem("ll.token"), true`);
    }
  }
}

const localRoom = mode => `[...window.__llLocal.rooms.values()].find(r => r.mode === ${JSON.stringify(mode)})`;
async function managerPass(lang, sizes) {
  await setSize(1440); await go("#/manager"); await waitFor(`!!document.querySelector('[data-flow="draft"]')`, 15000);
  // vitesse ×1, durée longue : le temps de capturer le match aux 4 tailles (accéléré ensuite jusqu'au rapport)
  await ev(`(() => { const s = document.querySelectorAll("main .seg"); s[1].querySelectorAll("button")[0].click(); s[2].querySelectorAll("button")[2].click(); return true; })()`); await sleep(200);
  await jsClick('[data-flow="draft"]');
  await waitFor(`window.__llGame?.room?.phase === "draft" && document.querySelectorAll(".draft-card").length > 0`, 60000);
  for (const w of sizes) { await setSize(w); await sleep(900); await portraits("draft", 30000); await capture(lang, w, "draft"); }
  await ev(`(document.querySelector(".draft-center .icon-bolt").closest("button").click(), true)`);
  await waitFor(`window.__llGame?.room?.phase === "setup" && !!document.querySelector(".strat-btn")`, 60000); await sleep(800);
  for (const w of sizes) { await setSize(w); await sleep(900); await capture(lang, w, "composition"); }
  await ev(`([...document.querySelectorAll("main button")].find(b => b.querySelector(".icon-ball") && !b.disabled).click(), true)`);
  await waitFor(`window.__llGame?.room?.phase === "playing" && !!document.querySelector(".mv-top")`, 60000); await sleep(2500);
  for (const w of sizes) { await setSize(w); await sleep(1200); await ev(`window.scrollTo(0, 0), true`); await capture(lang, w, "match-2d"); }
  await setSize(sizes[0]);
  await ev(`([...document.querySelectorAll('main [role="radiogroup"] button')].find(b => /3D/.test(b.textContent)).click(), true)`);
  await waitFor(`!!window.__ll3d?.scene && !!document.querySelector("main canvas")`, 60000).catch(() => {}); await sleep(4000);
  for (const w of sizes) { await setSize(w); await sleep(2500); await ev(`window.scrollTo(0, 0), true`); await capture(lang, w, "match-3d", { bottom: false }); }
  await ev(`([...document.querySelectorAll('main [role="radiogroup"] button')].find(b => !/3D/.test(b.textContent) && b.closest(".mv-top, main")).click(), true)`).catch(() => {});
  await ev(`((${localRoom("manager")}).opts.speed = 4, true)`);
  await waitFor(`window.__llGame?.room?.phase === "ended" && !!document.querySelector(".result-card")`, 150000)
    .catch(async () => { await ev(`((${localRoom("manager")}).end(), true)`); await waitFor(`!!document.querySelector(".result-card")`, 30000); });
  await sleep(1500);
  for (const w of sizes) { await setSize(w); await sleep(900); await ev(`window.scrollTo(0, 0), true`); await capture(lang, w, "rapport"); }
}

// éléments du HUD tactile qui ne doivent ni se chevaucher ni sortir de l'écran (même mesure que U25 de smoke-ui)
const HUD_LAYOUT = `(() => { const vis = e => e && e.getClientRects().length && getComputedStyle(e).display !== "none" && getComputedStyle(e).visibility !== "hidden";
  const items = [[".scorebug--hud", "score"], [".touch-menu", "menu"], [".touch-cam", "caméra"], [".hud-me", "endurance"], [".minimap", "mini-carte"], [".hud-team", "équipe"], [".hud-feed", "fil"]].map(([s, n]) => [n, document.querySelector(s)]).filter(([, e]) => vis(e))
    .concat([...document.querySelectorAll(".tbtn")].filter(vis).map(b => ["btn:" + b.dataset.id, b]));
  const R = items.map(([n, e]) => { const r = e.getBoundingClientRect(); return { n, l: r.left, t: r.top, r: r.right, b: r.bottom }; });
  const ov = []; for (let i = 0; i < R.length; i++) for (let j = i + 1; j < R.length; j++) { const a = R[i], c = R[j]; if (a.l < c.r - 0.5 && c.l < a.r - 0.5 && a.t < c.b - 0.5 && c.t < a.b - 0.5) ov.push(a.n + "×" + c.n); }
  return { ov, out: R.filter(a => a.l < -0.5 || a.t < -0.5 || a.r > innerWidth + 0.5 || a.b > innerHeight + 0.5).map(a => a.n), n: R.length }; })()`;
const DESK_HUD = `(() => { const vis = e => e && e.getClientRects().length && getComputedStyle(e).display !== "none";
  const items = [[".hud-me", "joueur"], [".minimap", "mini-carte"], [".hud-left > .hud-help", "aide"], [".hud-left > .training", "entraînement"], [".scorebug--hud", "score"]].map(([s, n]) => [n, document.querySelector(s)]).filter(([, e]) => vis(e));
  const R = items.map(([n, e]) => { const r = e.getBoundingClientRect(); return { n, l: r.left, t: r.top, r: r.right, b: r.bottom }; });
  const ov = []; for (let i = 0; i < R.length; i++) for (let j = i + 1; j < R.length; j++) { const a = R[i], c = R[j]; if (a.l < c.r - 0.5 && c.l < a.r - 0.5 && a.t < c.b - 0.5 && c.t < a.b - 0.5) ov.push(a.n + "×" + c.n); }
  const me = R.find(a => a.n === "joueur"), mm = R.find(a => a.n === "mini-carte");
  return { ov, n: R.length, gap: me && mm ? Math.round(me.t - mm.b) : null }; })()`;
async function arenaPass(lang, sizes) {
  await setSize(1440); await go("#/arena"); await waitFor(`!!document.querySelector('main [data-flow="lobby"]')`, 15000);
  await jsClick('main [data-flow="lobby"]');
  await waitFor(`window.__llGame?.room?.phase === "lobby" && document.querySelectorAll(".char-pick").length === 16`, 60000);
  for (const w of sizes) { await setSize(w); await sleep(900); await portraits("salon", 30000); await capture(lang, w, "salon"); }
  await setSize(1440);
  await ev(`([...document.querySelectorAll("main button")].find(b => /Coup d.envoi|Kick-off/i.test(b.textContent)).click(), true)`);
  await waitFor(`window.__llGame?.room?.phase === "playing" && (${localRoom("arena")})?.sim?.phase === "play" && !!document.querySelector(".minimap")`, 120000); await sleep(2500);
  for (const w of [...sizes, [844, 390]]) {
    await setSize(w); await sleep(2500); await capture(lang, w, "hud", { bottom: false });
    // HUD tactile : rien ne se chevauche ni ne sort de l'écran (téléphone en portrait : après « Continuer en portrait »)
    if (await ev(`!!document.querySelector(".rotate-prompt .btn")`)) { await jsClick(".rotate-prompt .btn"); await sleep(1200); await capture(lang, w, "hud-portrait", { bottom: false }); }
    if (await ev(`!!document.querySelector(".hud.touch")`)) { const l = await ev(HUD_LAYOUT); check(`${lang.toUpperCase()} HUD tactile ${typeof w === "number" ? w : w.join("×")} : aucun chevauchement ni débordement`, l.ov.length === 0 && l.out.length === 0, JSON.stringify(l)); }
  }
  // HUD de bureau à 130 % de texte (W-045 A8, revue du lot) : mini-carte, bloc du joueur et colonne de gauche disjoints
  for (const w of [[1366, 768], [1280, 720], [1440, 900]]) {
    await setSize(w); await ev(`(document.documentElement.style.setProperty("--text-scale", "1.3"), true)`); await sleep(1500);
    const l = await ev(DESK_HUD);
    check(`${lang.toUpperCase()} HUD 130 % ${w.join("×")} : mini-carte, bloc du joueur et aide sans chevauchement`, l.ov.length === 0 && l.n >= 2, JSON.stringify(l));
    if (w[0] === 1366) await capture(lang, w, "hud-130", { bottom: false });
    await ev(`(document.documentElement.style.removeProperty("--text-scale"), true)`);
  }
  await setSize(1440); await sleep(800);
  await ev(`(() => { const s = (${localRoom("arena")}).sim; s.half = 2; s.playClock = s.halfSeconds * 2 - 0.5; return true; })()`);
  await waitFor(`!!document.querySelector(".end-screen")`, 90000); await sleep(1800);
  for (const w of sizes) { await setSize(w); await sleep(1200); await ev(`window.scrollTo(0, 0), true`); await capture(lang, w, "fin-arene"); }
}

// ── en-tête : paliers mesurés (nav.js fitNav / AppHeader useNavFit) ──
const HEADER = `(() => { const h = document.querySelector("header.header"); if (!h) return null;
  const vis = e => e && e.getClientRects().length && getComputedStyle(e).display !== "none" && getComputedStyle(e).visibility !== "hidden" && e.getBoundingClientRect().width > 0;
  const name = e => (e.getAttribute("href") || e.getAttribute("aria-label") || e.className || e.tagName).toString().slice(0, 24);
  const bar = [...h.querySelectorAll(".nav > a")].filter(vis), more = [...h.querySelectorAll(".nav-more-btn")].filter(vis);
  const right = [...h.querySelectorAll(".header-right > *")].filter(vis), brand = h.querySelector(".brand");
  const items = [brand, ...bar, ...more, ...right], R = e => e.getBoundingClientRect();
  const ov = []; for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) { const a = R(items[i]), b = R(items[j]); if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) ov.push(name(items[i]) + " × " + name(items[j])); }
  const blocked = [...bar, ...more, ...right].filter(e => { const r = R(e); return [0.12, 0.5, 0.88].some(f => { const t = document.elementFromPoint(r.left + r.width * f, r.top + r.height / 2); return !t || !(t === e || e.contains(t)); }); }).map(name);
  const out = items.filter(e => R(e).right > innerWidth + 0.5 || R(e).left < -0.5).map(name);
  const inMenu = more.length ? [...h.querySelectorAll(".nav-menu-link")].filter(a => getComputedStyle(a).display !== "none").map(a => a.getAttribute("href")) : [];
  const reach = [...bar.map(a => a.getAttribute("href")), ...inMenu];
  return { tier: h.dataset.nav || "", compact: h.hasAttribute("data-compact"), bar: bar.length, menu: inMenu.length, reach: new Set(reach).size, dup: reach.length - new Set(reach).size, ov, blocked, out, tabbar: !!vis(document.querySelector(".tabbar")) }; })()`;
const HEADER_WIDTHS = [1440, 1366, 1300, 1251, 1250, 1100, 1000, 999, 768, 681];
const HEADER_SHOTS = new Set([1440, 1251, 1000, 681]);
async function headerPass(lang) {
  // compte de test jetable au pseudo de 20 caractères larges (identifiants générés, jamais affichés)
  await setSize(1440); await go("#/");
  const pseudo = "WwMmWwMmWwMmWwMm" + randomBytes(2).toString("hex"), pass = randomBytes(12).toString("base64url");
  const longToken = await ev(`fetch("/api/auth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pseudo: ${JSON.stringify(pseudo)}, password: ${JSON.stringify(pass)} }) }).then(r => r.json()).then(d => d.token || null)`);
  check(`${lang.toUpperCase()} en-tête : compte de test au pseudo de 20 caractères créé`, !!longToken);
  for (const user of ["invite", "pseudo20"]) {
    for (const scale of [1, 1.15, 1.3]) {
      await setSize(1440); await go("#/");
      await ev(`(() => { const s = JSON.parse(localStorage.getItem("ll.settings") || "{}"); s.textScale = ${scale}; localStorage.setItem("ll.settings", JSON.stringify(s));
        ${user === "pseudo20" ? `localStorage.setItem("ll.token", JSON.stringify(${JSON.stringify(longToken)}));` : `localStorage.removeItem("ll.token");`} return true; })()`);
      await go("#/help");
      if (user === "pseudo20") await waitFor(`(document.querySelector(".user-btn")?.textContent || "").includes(${JSON.stringify(pseudo)})`, 15000).catch(() => {});
      for (const w of HEADER_WIDTHS) {
        await setSize([w, 800]); await sleep(250); await ev(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`);
        const m = await ev(HEADER);
        const label = `${lang.toUpperCase()} en-tête ${Math.round(scale * 100)} % ${user} ${w} px`;
        const ok = m && m.ov.length === 0 && m.blocked.length === 0 && m.out.length === 0 && (w <= 680 ? m.tabbar : m.reach === 9 && m.dup === 0);
        check(`${label} : rien ne se chevauche, 9 pages atteignables`, ok, JSON.stringify(m));
        if (HEADER_SHOTS.has(w)) {
          let buf = null;
          for (const quality of [72, 55]) { const { data } = await cmd("Page.captureScreenshot", { format: "jpeg", quality, clip: { x: 0, y: 0, width: w, height: 90, scale: 1 } }); buf = Buffer.from(data, "base64"); if (buf.length < MAX_JPEG) break; }
          const tag = `a12-header-${lang}-${Math.round(scale * 100)}-${user}-${w}`; writeFileSync(path.join(OUT, tag + ".jpg"), buf); shots.push({ name: tag, kb: Math.round(buf.length / 1024) });
        }
      }
    }
  }
  await ev(`(() => { const s = JSON.parse(localStorage.getItem("ll.settings") || "{}"); delete s.textScale; localStorage.setItem("ll.settings", JSON.stringify(s)); localStorage.removeItem("ll.token"); return true; })()`);
}

const t0 = Date.now();
try {
  await cmd("Page.enable"); await cmd("Runtime.enable"); await cmd("Log.enable");
  await setSize(1440); await go("#/");
  for (const p of PASSES) {
    const [lang, kind] = p.split(":"); const sizes = lang === "fr" ? FR_SIZES : EN_SIZES;
    await setSize(1440); await go("#/"); await ev(`localStorage.setItem("ll.lang", ${JSON.stringify(lang)}), true`);
    const n0 = results.length, s0 = shots.length, ts = Date.now();
    try {
      if (kind === "static") await staticPass(lang, sizes);
      else if (kind === "manager") await managerPass(lang, sizes);
      else if (kind === "arena") await arenaPass(lang, sizes);
      else if (kind === "header") await headerPass(lang);
      const part = results.slice(n0), bad = part.filter(r => !r.ok);
      console.log(`${bad.length ? "ÉCHEC" : "OK  "} passe ${p} : ${shots.length - s0} captures, ${part.length - bad.length}/${part.length} vérifications (${Math.round((Date.now() - ts) / 1000)} s)`);
    } catch (e) { check(`passe ${p}`, false, e.message); try { await shot(`a12-erreur-${lang}-${kind}`); } catch { /* page perdue */ } }
  }
  check(`contraste : ${contrastChecked} textes mesurés (${contrastUnknown} sur image, dégradé opaque ou scène 3D non mesurables), tous ≥ 4,5:1 (grand texte ≥ 3:1)`, contrastFails.length === 0, contrastFails.slice(0, 12).join(" ; ") || "aucun texte sous le seuil");
  check("aucune erreur console ni exception", problems.length === 0, problems.slice(0, 4).join(" | "));
} catch (e) {
  check("exécution", false, e.message);
} finally {
  ws.close(); chrome.kill();
  await tick(400); try { rmSync(profileDir, { recursive: true, force: true }); } catch { /* verrou Windows */ }
}
writeFileSync(path.join(OUT, "a12-results.json"), JSON.stringify({ date: new Date().toISOString(), base: BASE, passes: PASSES, seconds: Math.round((Date.now() - t0) / 1000), results, shots, contrastFails, contrastChecked, contrastUnknown, problems }, null, 1));
const failed = results.filter(r => !r.ok);
const heavy = shots.filter(s => s.kb >= 200);
console.log(`\n${shots.length} captures (max ${Math.max(0, ...shots.map(s => s.kb))} Ko${heavy.length ? `, ${heavy.length} ≥ 200 Ko` : ""}) ; ${results.length - failed.length}/${results.length} vérifications réussies (${Math.round((Date.now() - t0) / 1000)} s)`);
process.exit(failed.length ? 1 : 0);
