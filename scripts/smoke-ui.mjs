// Vérification navigateur de l'interface (W-062), Chrome sans interface piloté par le protocole DevTools :
//  U1 polices auto-hébergées : aucune requête vers un tiers (réseau), faces Inter / Saira Condensed / Unbounded chargées
//     depuis /assets/ (noms à empreinte, cache immuable), familles calculées des textes, préchargements utilisés (aucun avertissement « preload ») ;
//  U2 sélecteur segmenté au clavier (flèches : choix et focus suivent) ; U3 onglets au clavier (Vestiaire) ;
//  U4 fenêtre modale (Profil → Changer le mot de passe) : focus initial dans la fenêtre, piégé (Tab / Maj+Tab),
//     Échap ferme et rend le focus au bouton d'origine (compte de test créé sur le serveur jetable) ;
//  U5 html.reduced-fx suit le réglage « Effets réduits » (animations CSS coupées) ;
//  U6 pages principales sans débordement horizontal (1440 × 900 et 390 × 844), captures JPEG ;
//  U7 en-tête à 1440, 1280, 1024, 900, 768, 390 et 360 px (FR, EN) : vrais liens, pages dans la barre selon la largeur,
//     « Plus » entre 681 et 1250 px, barre d'onglets à 680 px et moins, zone de droite jamais coupée ;
//  U8 menu « Plus » ; U9 volet « Plus » du téléphone ; U10 transitions de page et défilement ;
//  U11 « Jouer maintenant » (Arène, coup d'envoi automatique) ; U12 Labo Tactique : match instantané jusqu'au rapport
//     (un seul bandeau de score), draft complète ; U13 défi du jour « Go » ;
//  U14 cartes de scientifique (W-062 A5) : 16 cartes M, portraits 3D rendus une fois (dans un worker : U14b, pas de
//      tâche longue sur la page) puis relus depuis IndexedDB,
//      inclinaison au survol, 2 par ligne à 390 px ; U15 fiche : carte L retournée ; U16 draft : cartes S et badges de
//      synergie = potentialSynergies sur l'état réel (W-052 A1) ; U17 composition : B3 (stratégie gardée au remontage)
//      et plans de jeu ll.tactics (W-052 A2) ; U18 salon de l'Arène : choix en cartes S ; U19 fin de match de l'Arène
//      et U20 rapport du Labo : homme du match en carte et bilan des défis du jour (W-049 A2) ;
//  U21 taille du texte 130 % (W-045) appliquée et conservée, sans débordement ; U22 focus clavier visible (Tab sur 9 pages) ;
//      U23 contraste du texte mesuré (fonds composés) ; U24 option daltonisme (couleur de secours, carrés, anneaux pointillés), U24b au Labo Tactique (3D) ;
//      U25–U28 commandes tactiles (W-044 : joystick flottant, boutons contextuels Tacle / Pressing, caméra, tailles, paysage
//      844×390 et 740×360, tablette, invitation en portrait) ; U29 « Quitter » visible après le coup d'envoi du Labo ;
//      U30 jonction par lien sans réponse ; U31 session en cours de chargement et formulaire Club ; U32 sons d'interface (A11) ;
//      U33 commandes clavier + manette du hub de l'Arène ; aucune erreur console.
// Étapes : UI_STEPS=base (U1–U6), stage2 (U7–U13), stage3 (U14–U20), stage4 (U21–U34 ; hudhelp : U34 seule) ; toutes par défaut.
// Usage : node scripts/smoke-ui.mjs [url=SMOKE_URL|http://localhost:8791] [dossier=smoke-out]
//         (serveur de test : PORT=<port> node scripts/test-server.mjs, après npm run build)
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";
import path from "node:path";
import WebSocket from "ws";
import { potentialSynergies } from "../shared/data/enrichment.js";
import { getPlayer } from "../shared/data/content.js";
import { adaptSetup } from "../shared/colors.js";

const BASE = (process.argv[2] || process.env.SMOKE_URL || "http://localhost:8791").replace(/\/$/, "");
const OUT = process.argv[3] || "smoke-out";
mkdirSync(OUT, { recursive: true });
const exe = [process.env.CHROME, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"].filter(Boolean).find(p => existsSync(p));
if (!exe) { console.error("Aucun navigateur Chrome/Edge trouvé."); process.exit(2); }
const SLOW = Math.max(0.1, Number(process.env.SMOKE_SLOW) || 1);
const waitMs = ms => ms * SLOW;
const sleep = ms => new Promise(r => setTimeout(r, waitMs(ms)));
const tick = ms => new Promise(r => setTimeout(r, ms));
const PAGELOAD = 60000;
const port = 10900 + Math.floor(Math.random() * 300);
const profile = path.join(tmpdir(), "pss-smoke-ui-" + Date.now());
const chrome = spawn(exe, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--hide-scrollbars", "--force-color-profile=srgb", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--no-first-run", "about:blank"], { stdio: "ignore" });
let target = null;
for (let i = 0; i < 80 && !target; i++) { try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === "page"); } catch { /* démarrage */ } if (!target) await tick(250); }
if (!target) { chrome.kill(); throw new Error("DevTools injoignable"); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise(r => ws.once("open", r));
let seq = 0; const pending = new Map(), problems = [], requests = [], warnings = [];
ws.on("message", raw => {
  const m = JSON.parse(raw.toString());
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === "Runtime.exceptionThrown") problems.push("exception : " + String(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).slice(0, 200));
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") problems.push("console : " + m.params.args.map(a => a.value ?? a.description).join(" ").slice(0, 200));
  if (m.method === "Network.requestWillBeSent") requests.push(m.params.request.url);
  if (m.method === "Log.entryAdded") { const e = m.params.entry; if (e.level === "error" && !/favicon/.test(e.url || "")) problems.push("journal : " + e.text.slice(0, 200)); if (e.level === "warning") warnings.push(e.text); }
});
const cmd = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, m => (m.error ? rej(new Error(`${method}: ${m.error.message}`)) : res(m.result))); ws.send(JSON.stringify({ id, method, params })); });
const ev = async expr => { const r = await cmd("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
const waitFor = async (expr, ms = PAGELOAD) => { const t0 = Date.now(); while (Date.now() - t0 < waitMs(ms)) { try { if (await ev(expr)) return true; } catch { /* navigation */ } await tick(150); } throw new Error("délai dépassé : " + expr); };
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? "OK  " : "ÉCHEC"} ${name}${detail ? " — " + detail : ""}`); };
const shot = async name => { const { data } = await cmd("Page.captureScreenshot", { format: "jpeg", quality: 72 }); writeFileSync(path.join(OUT, name + ".jpg"), Buffer.from(data, "base64")); };
const viewport = (width, height, mobile = false) => cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
const go = async hash => { await cmd("Page.navigate", { url: `${BASE}/?r=${Date.now()}${hash}` }); await waitFor(`document.readyState === "complete" && !!document.querySelector("header, .arena-root")`); await ev("document.fonts.ready.then(() => true)"); await sleep(400); };
const key = async (k, code, keyCode, modifiers = 0) => { for (const type of ["rawKeyDown", "keyUp"]) await cmd("Input.dispatchKeyEvent", { type, key: k, code, windowsVirtualKeyCode: keyCode, modifiers }); await tick(80); };
const KEYS = { Tab: ["Tab", "Tab", 9], Right: ["ArrowRight", "ArrowRight", 39], Left: ["ArrowLeft", "ArrowLeft", 37], Esc: ["Escape", "Escape", 27] };
const press = (name, mods = 0) => key(...KEYS[name], mods);
const clickSel = async sel => { const c = await ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`); if (!c) throw new Error("introuvable : " + sel); await sleep(150); for (const type of ["mousePressed", "mouseReleased"]) await cmd("Input.dispatchMouseEvent", { type, x: c.x, y: c.y, button: "left", clickCount: 1 }); };
const jsClick = sel => ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) throw new Error("introuvable : " + ${JSON.stringify(sel)}); e.click(); return true; })()`);
// étapes jouées : UI_STEPS=base,stage2,stage3 (toutes par défaut)
const ONLY = new Set(String(process.env.UI_STEPS || "").split(",").map(x => x.trim()).filter(Boolean));
const want = id => !ONLY.size || ONLY.has(id);

try {
  await cmd("Page.enable"); await cmd("Runtime.enable"); await cmd("Network.enable"); await cmd("Log.enable");
  await viewport(1440, 900);

  if (want("base")) { // étapes U1–U6
  // U1 — polices
  await go("#/manager");
  const fonts = await ev(`(() => {
    const fam = sel => { const e = document.querySelector(sel); return e ? getComputedStyle(e).fontFamily : null; };
    return { loaded: [...document.fonts].filter(f => f.status === "loaded").map(f => f.family.replace(/"/g, "")),
      body: fam("body"), nav: fam(".nav-link"), h1: fam(".h1"), num: fam(".num") || getComputedStyle(document.documentElement).getPropertyValue("--f-num"),
      ok: ["16px Inter", '700 16px "Saira Condensed"', '700 16px "Unbounded"'].map(f => document.fonts.check(f)) };
  })()`);
  const third = requests.filter(u => !u.startsWith(BASE) && !/^(data|blob|chrome|about):/.test(u));
  check("U1 aucune requête vers un domaine tiers", third.length === 0, third.slice(0, 3).join(", ") || `${requests.length} requêtes, toutes locales`);
  const fontReq = requests.filter(u => /\.(woff2?|ttf|otf)(\?|$)/.test(u));
  // revue du lot : fichiers à empreinte sous /assets/, cache d'un an sans revalidation (avant : /fonts/, « no-cache »)
  const fontCache = fontReq.length ? await ev(`fetch(${JSON.stringify(fontReq[0])}).then(r => r.headers.get("cache-control"))`) : null;
  check("U1 polices servies par le site (/assets/<nom>-<empreinte>.woff2, cache d'un an immuable)", fontReq.length >= 2 && fontReq.every(u => /^\/assets\/[a-z-]+-[\w-]{8}\.woff2$/.test(u.replace(BASE, ""))) && /max-age=31536000.*immutable/.test(fontCache || ""),
    fontReq.map(u => u.replace(BASE, "")).join(", ") + " · " + fontCache);
  check("U1 faces chargées : Inter, Saira Condensed, Unbounded", ["Inter", "Saira Condensed", "Unbounded"].every(f => fonts.loaded.includes(f)) && fonts.ok.every(Boolean), fonts.loaded.join(", "));
  check("U1 familles calculées (texte, navigation, titre)", /^Inter\b/.test(fonts.body) && /^"?Saira Condensed/.test(fonts.nav) && /^"?Unbounded/.test(fonts.h1), `body ${fonts.body.split(",")[0]} · nav ${fonts.nav.split(",")[0]} · h1 ${fonts.h1.split(",")[0]}`);
  await sleep(3500);
  const unusedPreload = warnings.filter(w => /preload/i.test(w));
  check("U1 préchargements utilisés", unusedPreload.length === 0, unusedPreload[0] || "aucun avertissement");

  // U2 — sélecteur segmenté au clavier
  const segState = () => ev(`(() => { const s = document.querySelector("main .seg"); const b = [...s.querySelectorAll('[role="radio"]')]; return { checked: b.findIndex(x => x.getAttribute("aria-checked") === "true"), focus: b.indexOf(document.activeElement), tabbable: b.filter(x => x.tabIndex === 0).length }; })()`);
  await ev(`document.querySelector('main .seg [aria-checked="true"]').focus(), true`);
  const s0 = await segState(); await press("Right"); const s1 = await segState(); await press("Left"); const s2 = await segState();
  check("U2 sélecteur segmenté : → choisit et focalise l'option suivante, ← revient, un seul arrêt de tabulation", s1.checked === s0.checked + 1 && s1.focus === s1.checked && s2.checked === s0.checked && s0.tabbable === 1 && s1.tabbable === 1, JSON.stringify([s0, s1, s2]));

  // U3 — onglets au clavier (Vestiaire)
  await go("#/look");
  await waitFor(`!!document.querySelector('.tabs [role="tab"]')`);
  const tabState = () => ev(`(() => { const t = [...document.querySelectorAll('.tabs [role="tab"]')]; const sel = t.findIndex(x => x.getAttribute("aria-selected") === "true"); const panel = document.querySelector('[role="tabpanel"]'); return { sel, focus: t.indexOf(document.activeElement), n: t.length, linked: panel?.getAttribute("aria-labelledby") === t[sel]?.id }; })()`);
  await ev(`document.querySelector('.tabs [role="tab"][aria-selected="true"]').focus(), true`);
  const t0 = await tabState(); await press("Right"); await sleep(200); const t1 = await tabState();
  check("U3 onglets : → active l'onglet suivant, focus et panneau suivent", t0.n >= 2 && t1.sel === (t0.sel + 1) % t0.n && t1.focus === t1.sel && t1.linked, JSON.stringify([t0, t1]));
  await shot("ui-look-tabs-1440");

  // U4 — fenêtre modale : compte de test jetable sur le serveur local
  await go("#/");
  const pseudo = "ui" + randomBytes(4).toString("hex"), pass = randomBytes(9).toString("base64url");
  const reg = await ev(`fetch("/api/auth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pseudo: ${JSON.stringify(pseudo)}, password: ${JSON.stringify(pass)} }) }).then(r => r.json()).then(d => { if (!d.token) return false; localStorage.setItem("ll.token", JSON.stringify(d.token)); return true; })`);
  check("U4 compte de test créé (serveur jetable)", reg);
  await go("#/profile");
  await waitFor(`[...document.querySelectorAll("button")].some(b => /mot de passe/i.test(b.textContent))`);
  await ev(`(() => { const b = [...document.querySelectorAll("button")].find(b => /mot de passe/i.test(b.textContent)); b.focus(); b.click(); return true; })()`);
  await waitFor(`!!document.querySelector('[role="dialog"]')`, 5000);
  await sleep(300);
  const d0 = await ev(`(() => { const d = document.querySelector('[role="dialog"]'); const a = document.activeElement; return { inside: d.contains(a), tag: a.tagName, label: document.getElementById(d.getAttribute("aria-labelledby"))?.textContent, modal: d.getAttribute("aria-modal"), backRole: d.parentElement.getAttribute("role") }; })()`);
  check("U4 ouverture : focus dans la fenêtre (premier champ), titre relié, rôle sur le panneau", d0.inside && d0.tag === "INPUT" && !!d0.label && d0.modal === "true" && d0.backRole == null, JSON.stringify(d0));
  let escaped = 0;
  for (let i = 0; i < 8; i++) { await press("Tab"); if (!(await ev(`document.querySelector('[role="dialog"]').contains(document.activeElement)`))) escaped++; }
  for (let i = 0; i < 8; i++) { await press("Tab", 8); if (!(await ev(`document.querySelector('[role="dialog"]').contains(document.activeElement)`))) escaped++; }
  check("U4 piège : 8 × Tab puis 8 × Maj+Tab, le focus ne quitte jamais la fenêtre", escaped === 0, `${escaped} sortie(s)`);
  await shot("ui-dialog-1440");
  await press("Esc"); await sleep(300);
  const d1 = await ev(`({ open: !!document.querySelector('[role="dialog"]'), back: /mot de passe/i.test(document.activeElement?.textContent || ""), lock: document.documentElement.classList.contains("modal-open") })`);
  check("U4 Échap ferme, le focus revient au bouton d'origine, le défilement est rendu", !d1.open && d1.back && !d1.lock, JSON.stringify(d1));
  await ev(`localStorage.removeItem("ll.token"), true`);

  // U5 — effets réduits
  await ev(`localStorage.setItem("ll.settings", JSON.stringify({ reducedFx: true })), true`);
  await go("#/help");
  const rf = await ev(`({ cls: document.documentElement.classList.contains("reduced-fx"), dur: getComputedStyle(document.querySelector(".page")).animationDuration })`);
  check("U5 « Effets réduits » : html.reduced-fx, animations CSS coupées", rf.cls && parseFloat(rf.dur) < 0.001, JSON.stringify(rf));
  await ev(`localStorage.removeItem("ll.settings"), true`);
  await go("#/help");
  check("U5 réglage automatique (système sans préférence) : animations gardées", !(await ev(`document.documentElement.classList.contains("reduced-fx")`)));

  // U6 — pages principales, deux tailles : aucun débordement horizontal, captures
  const pages = [["#/", "accueil"], ["#/manager", "labo"], ["#/arena", "arene"], ["#/roster", "scientifiques"], ["#/powerups", "powerups"], ["#/club", "club"], ["#/leaderboard", "classement"], ["#/help", "aide"], ["#/settings", "reglages"]];
  for (const [w, hgt, tag, mobile] of [[1440, 900, "1440", false], [390, 844, "390", true]]) {
    await viewport(w, hgt, mobile);
    for (const [hash, name] of pages) {
      await go(hash);
      const o = await ev(`({ sw: document.documentElement.scrollWidth, iw: innerWidth, wide: [...document.querySelectorAll("body *")].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > innerWidth + 1 && !e.closest(".table-wrap, .nav, .look-chars, .carousel, .hero-backdrop, .tabs"); }).slice(0, 3).map(e => e.className || e.tagName) })`);
      check(`U6 ${name} ${tag} px : aucun débordement horizontal`, o.sw <= o.iw + 1 && o.wide.length === 0, `${o.sw}/${o.iw}${o.wide.length ? " " + o.wide.join(" | ") : ""}`);
      if (["accueil", "labo", "reglages", "aide", "powerups"].includes(name)) await shot(`ui-${name}-${tag}`);
    }
  }

  }

  if (want("stage2")) { // portée propre aux étapes U7–U13
  await go("#/"); // étape jouée seule : une page du site doit être chargée (stockage local)
  // ══ Étape 2 (W-062 A3, A4, A6) ══
  const headerState = () => ev(`(() => { const vis = e => !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden";
    const all = [...document.querySelectorAll(".nav-link")], hr = document.querySelector(".header-right");
    const kids = [...hr.children].filter(vis).map(e => e.getBoundingClientRect());
    return { links: all.length, hrefs: all.every(a => a.tagName === "A" && /^#\\//.test(a.getAttribute("href"))), bar: all.filter(vis).map(a => a.textContent.trim()), more: vis(document.querySelector(".nav-more-btn")),
      tab: vis(document.querySelector(".tabbar")) ? [...document.querySelectorAll(".tabbar .tab-link")].filter(vis).length : 0,
      clipped: kids.filter(r => r.left < 0 || r.right > innerWidth + 0.5).length, kids: kids.length, sw: document.documentElement.scrollWidth, iw: innerWidth,
      overlap: (() => { const n = document.querySelector(".nav"); if (!vis(n)) return false; const v = [...n.children].filter(vis).map(e => e.getBoundingClientRect()); const right = Math.max(...v.map(r => r.right)); return right > hr.getBoundingClientRect().left + 0.5; })() }; })()`);
  const EXPECT = { lg: 9, md: 5, sm: 3, tab: 0 };
  const tierOf = w => (w <= 680 ? "tab" : w <= 999 ? "sm" : w <= 1250 ? "md" : "lg");
  for (const lang of ["fr", "en"]) {
    await ev(`localStorage.setItem("ll.lang", ${JSON.stringify(lang)}), true`);
    for (const [w, hgt] of [[1440, 900], [1280, 720], [1024, 768], [900, 800], [768, 1024], [390, 844], [360, 740]]) {
      if (lang === "en" && ![1280, 1024, 768, 360].includes(w)) continue;
      await viewport(w, hgt, w < 700); await go("#/");
      const s = await headerState(), tier = tierOf(w);
      check(`U7 en-tête ${lang.toUpperCase()} ${w} px (${tier}) : liens réels, ${EXPECT[tier]} page(s) dans la barre${tier === "tab" ? " + barre d'onglets" : ""}, « Plus » ${tier === "md" || tier === "sm" ? "visible" : "absent"}, rien de coupé`,
        s.links === 9 && s.hrefs && s.bar.length === EXPECT[tier] && s.more === (tier === "md" || tier === "sm") && s.tab === (tier === "tab" ? 5 : 0) && s.clipped === 0 && s.kids >= 2 && !s.overlap && s.sw <= s.iw + 1,
        `${s.bar.join(", ") || "—"} ; onglets ${s.tab} ; zone droite ${s.kids} éléments, ${s.clipped} coupé(s) ; ${s.sw}/${s.iw}`);
      if ((lang === "fr" && [1440, 1024, 768, 360].includes(w)) || (lang === "en" && w === 1024)) await shot(`ui-entete-${lang}-${w}`);
    }
  }
  await ev(`localStorage.removeItem("ll.lang"), true`);

  // U8 — menu « Plus » (1024 px) : divulgation, Échap rend le focus, un lien navigue et referme
  await viewport(1024, 768); await go("#/");
  await clickSel(".nav-more-btn"); await sleep(300);
  const m1 = await ev(`(() => { const b = document.querySelector(".nav-more-btn"), m = document.getElementById(b.getAttribute("aria-controls")); return { exp: b.getAttribute("aria-expanded"), shown: !m.hidden && m.getClientRects().length > 0, items: [...m.querySelectorAll("a")].filter(a => a.getClientRects().length).map(a => a.textContent.trim()) }; })()`);
  await shot("ui-menu-plus-1024");
  await ev(`[...document.querySelectorAll(".nav-more-menu a")].find(a => a.getClientRects().length)?.focus(), true`); await press("Esc"); await sleep(200);
  const m2 = await ev(`({ exp: document.querySelector(".nav-more-btn").getAttribute("aria-expanded"), focus: document.activeElement === document.querySelector(".nav-more-btn") })`);
  await clickSel(".nav-more-btn"); await sleep(250);
  await clickSel('.nav-more-menu a[href="#/leaderboard"]'); await waitFor(`location.hash === "#/leaderboard"`, 8000); await sleep(400);
  const m3 = await ev(`({ hidden: document.querySelector(".nav-more-menu").hidden, active: document.querySelector(".nav-more-btn").classList.contains("act-3") })`);
  check("U8 menu « Plus » : s'ouvre (aria-expanded), montre les pages masquées, Échap le ferme et rend le focus, un lien navigue et le referme",
    m1.exp === "true" && m1.shown && m1.items.join() === "Power-ups,Mon club,Classement,Aide" && m2.exp === "false" && m2.focus && m3.hidden && m3.active, JSON.stringify({ m1, m2, m3 }));

  // U9 — volet « Plus » du téléphone (390 px) : fenêtre modale, Échap, lien
  await viewport(390, 844, true); await go("#/");
  await clickSel(".tabbar button.tab-link"); await waitFor(`!!document.querySelector('[role="dialog"] .sheet-nav')`, 5000); await sleep(400);
  const s1 = await ev(`(() => { const d = document.querySelector('[role="dialog"]'); const r = d.getBoundingClientRect(); return { inside: d.contains(document.activeElement), bottom: Math.round(innerHeight - r.bottom), links: [...d.querySelectorAll(".sheet-link")].map(a => a.textContent.trim()), lang: !!d.querySelector('[role="radiogroup"]') }; })()`);
  await shot("ui-volet-plus-390");
  await press("Esc"); await sleep(300);
  const s2 = await ev(`({ open: !!document.querySelector('[role="dialog"]'), focus: document.activeElement?.classList.contains("tab-link") })`);
  await clickSel(".tabbar button.tab-link"); await waitFor(`!!document.querySelector('[role="dialog"] .sheet-nav')`, 5000); await sleep(300);
  await clickSel('.sheet-nav a[href="#/club"]'); await waitFor(`location.hash === "#/club"`, 8000); await sleep(400);
  const s3 = await ev(`({ open: !!document.querySelector('[role="dialog"]'), more: document.querySelector(".tabbar button.tab-link").classList.contains("active") })`);
  check("U9 volet « Plus » (390 px) : fenêtre ancrée en bas, focus dedans, pages + compte + langue ; Échap ferme et rend le focus ; un lien navigue",
    s1.inside && s1.bottom <= 1 && s1.links.length === 7 && s1.lang && !s2.open && s2.focus && !s3.open && s3.more, JSON.stringify({ s1, s2, s3 }));

  // U10 — transitions de page (View Transitions API) et défilement
  await viewport(1440, 900); await go("#/");
  const vtWrap = `(() => { window.__vt = 0; const o = document.startViewTransition?.bind(document); if (o) document.startViewTransition = cb => { window.__vt++; return o(cb); }; return !!o; })()`;
  const supported = await ev(vtWrap);
  // délai entre le changement d'ancre et l'affichage de la nouvelle page (la navigation n'attend jamais la transition)
  await ev(`(() => { window.__navMs = null; const old = document.querySelector("main .page"); addEventListener("hashchange", () => { const t0 = performance.now(); const chk = () => { if (document.querySelector("main .page") !== old) window.__navMs = Math.round(performance.now() - t0); else setTimeout(chk, 5); }; chk(); }, { once: true }); return true; })()`);
  await clickSel('.nav-link[href="#/roster"]'); await waitFor(`location.hash === "#/roster" && window.__navMs != null`, 8000); await sleep(1700);
  const v1 = await ev(`({ n: window.__vt, stuck: document.documentElement.classList.contains("vt-page"), navMs: window.__navMs })`);
  await ev(`localStorage.setItem("ll.settings", JSON.stringify({ reducedFx: true })), true`); await go("#/"); await ev(vtWrap);
  await clickSel('.nav-link[href="#/roster"]'); await waitFor(`location.hash === "#/roster"`, 8000); await sleep(500);
  const v2 = await ev(`window.__vt`);
  await ev(`localStorage.removeItem("ll.settings"), true`);
  await viewport(390, 844, true); await go("#/look/roland"); await waitFor(`!!document.querySelector(".look-canvas")`, 20000); await sleep(800);
  await ev(`window.scrollTo(0, 400), true`); await sleep(300); const y0 = await ev(`Math.round(scrollY)`);
  await ev(`location.hash = "#/look/roland/stats", true`); await sleep(800); const y1 = await ev(`Math.round(scrollY)`);
  await ev(`location.hash = "#/help", true`); await sleep(800); const y2 = await ev(`Math.round(scrollY)`);
  check("U10 transitions : fondu entre deux pages (View Transitions API, page affichée en ≤ 400 ms même si la capture traîne), aucune avec les effets réduits ; défilement gardé entre les onglets du vestiaire, remis en haut au changement de page",
    supported && v1.n === 1 && !v1.stuck && v1.navMs <= 400 && v2 === 0 && y0 > 300 && Math.abs(y1 - y0) <= 2 && y2 === 0, JSON.stringify({ supported, v1, reduced: v2, scroll: [y0, y1, y2] }));
  await viewport(1440, 900);

  // U11 — « Jouer maintenant » : Arène contre des bots, coup d'envoi automatique, un seul clic
  await go("#/"); await ev(`localStorage.removeItem("ll.lastMode"), true`); await go("#/");
  await clickSel(".cta-now");
  await waitFor(`!!document.querySelector(".arena-root canvas") && window.__llGame?.room?.phase === "playing"`, 90000);
  await sleep(2500);
  const a1 = await ev(`({ hash: location.hash, hud: !!document.querySelector(".hud-top.scorebug--hud[role=status]"), clock: document.querySelector(".hud-top .c")?.textContent, mode: JSON.parse(localStorage.getItem("ll.lastMode") || "{}").mode, lobby: document.body.innerText.includes("Votre scientifique") })`);
  await shot("ui-jouer-maintenant-arene");
  check("U11 « Jouer maintenant » : un clic → match d'Arène lancé (coup d'envoi automatique, pas de salon), bandeau de score du HUD, mode retenu",
    a1.hash === "#/arena/play" && a1.hud && /\d+:\d\d/.test(a1.clock || "") && a1.mode === "arena" && !a1.lobby, JSON.stringify(a1));

  // U12 — Labo Tactique : « Jouer maintenant » (dernier mode = Manager) et « Match instantané » jusqu'au rapport ; draft complète
  await ev(`localStorage.setItem("ll.lastMode", JSON.stringify({ mode: "manager", managerFlow: "instant" })), true`); await go("#/");
  const note = await ev(`document.getElementById("hero-now-note")?.textContent`);
  await clickSel(".cta-now");
  await waitFor(`location.hash === "#/manager/play" && window.__llGame?.room?.phase === "playing" && !!document.querySelector(".mv-top .scorebug--live")`, 30000);
  const b1 = await ev(`({ instant: window.__llGame.room.opts.instant, bugs: document.querySelectorAll(".scorebug").length, draftSeen: false })`);
  await shot("ui-jouer-maintenant-labo");
  check("U12 « Jouer maintenant » après un match du Labo : match instantané lancé en un clic (draft et composition automatiques)", /Labo Tactique/.test(note || "") && b1.instant === true && b1.bugs === 1, JSON.stringify({ note, ...b1 }));
  await go("#/manager"); await waitFor(`!!document.querySelector('[data-flow="instant"]')`, 15000); await sleep(300);
  await ev(`(() => { const by = t => [...document.querySelectorAll("main .seg button")].find(b => b.textContent.trim() === t); by("×4").click(); by("Courte").click(); return true; })()`); await sleep(200);
  const t0 = Date.now();
  await clickSel('[data-flow="instant"]');
  await waitFor(`window.__llGame?.room?.phase === "playing" && !!document.querySelector(".mv-top")`, 30000);
  const kickMs = Date.now() - t0;
  const phases = await ev(`window.__llGame.room.seats.home.picks.length`);
  await waitFor(`window.__llGame?.room?.phase === "ended" && !!document.querySelector(".result-card .scorebug--final")`, 240000); await sleep(800);
  const r1 = await ev(`({ bugs: document.querySelectorAll(".scorebug").length, final: !!document.querySelector(".result-card .scorebug--final"), mvTop: !!document.querySelector(".mv-top"), kicker: document.querySelector(".sb-kicker")?.textContent, sr: document.querySelector(".scorebug .sr-only")?.textContent })`);
  await shot("ui-rapport-score-unique");
  check(`U12 Labo Tactique : « Match instantané » → coup d'envoi en ${(kickMs / 1000).toFixed(1)} s (un clic), rapport avec UN seul bandeau de score (final)`,
    phases === 8 && r1.bugs === 1 && r1.final && !r1.mvTop && !!r1.kicker, JSON.stringify(r1));
  await go("#/manager"); await waitFor(`!!document.querySelector('[data-flow="draft"]')`, 15000); await sleep(300);
  await clickSel('[data-flow="draft"]');
  await waitFor(`window.__llGame?.room?.phase === "draft" && document.body.innerText.toLowerCase().includes("draft automatique")`, 30000);
  const d1 = await ev(`({ flow: JSON.parse(localStorage.getItem("ll.lastMode")).managerFlow, instant: window.__llGame.room.opts.instant })`);
  await shot("ui-draft-complete");
  check("U12 draft complète toujours disponible (et retenue comme parcours préféré)", d1.flow === "draft" && d1.instant === false, JSON.stringify(d1));

  // U13 — défi du jour « Go » (W-049 A1) : battre un bot Prix Nobel → match instantané contre un Nobel
  const today = await ev(`(() => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); })()`);
  const chal = { v: 1, date: today, defs: [{ id: today + ":a", mode: "arena", kind: "a_win", n: 1 }, { id: today + ":m", mode: "manager", kind: "m_beat_bot", n: 1, level: "nobel" }, { id: today + ":s", mode: "science", kind: "sci_domain_match", n: 1, domaine: "Chimie" }], progress: {}, streak: { count: 0, last: null } };
  await go("#/"); await ev(`localStorage.setItem("ll.challenges", ${JSON.stringify(JSON.stringify(chal))}), true`); await go("#/");
  await shot("ui-accueil-statut");
  await clickSel(".challenge-row:nth-child(2) .chal-go");
  await waitFor(`window.__llGame?.room?.phase === "playing" && location.hash === "#/manager/play"`, 30000);
  const g1 = await ev(`({ bot: window.__llGame.room.opts.bot, away: window.__llGame.room.seats.away.bot })`);
  check("U13 défi du jour « Go » : ouvre le mode et pré-sélectionne le niveau du bot (Prix Nobel), coup d'envoi en un clic", g1.bot === "nobel" && g1.away === "nobel", JSON.stringify(g1));
  await ev(`localStorage.removeItem("ll.challenges"), true`);

  }

  if (want("stage3")) { // portée propre aux étapes U14–U20
  // ══ Étape 3 (W-062 A5 ; W-049 A2 ; W-052) ══
  const today = await ev(`(() => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); })()`);
  const seedChallenges = defs => ev(`localStorage.setItem("ll.challenges", ${JSON.stringify(JSON.stringify({ v: 1, date: today, defs: defs.map((d, i) => ({ id: `${today}:${"ams"[i]}`, ...d })), progress: {}, streak: { count: 0, last: null } }))}), true`);
  const HS = `(window.__llHeadshots ? window.__llHeadshots.stats() : null)`;
  await viewport(1440, 900);
  // tâches longues du fil principal (U14b) : relevées dès le chargement de chaque page
  await cmd("Page.addScriptToEvaluateOnNewDocument", { source: `window.__llLongTasks = []; try { new PerformanceObserver(l => { for (const e of l.getEntries()) window.__llLongTasks.push({ d: Math.round(e.duration), t: Math.round(e.startTime) }); }).observe({ type: "longtask" }); } catch {}` });

  // U14 — Scientifiques : 16 cartes M, portraits 3D rendus hors écran puis relus depuis IndexedDB au rechargement
  await go("#/roster");
  await waitFor(`document.querySelectorAll(".sc-portrait img").length >= 12`, 120000); await sleep(800);
  const c1 = await ev(`({ cards: document.querySelectorAll(".sc.sc--M").length, links: [...document.querySelectorAll(".sc-hit")].filter(a => /^#\\/player\\/[a-z]+$/.test(a.getAttribute("href"))).length,
    imgs: [...document.querySelectorAll(".sc-portrait img")].filter(i => /^data:image\\/(webp|png)/.test(i.src) && i.naturalWidth >= 256).length, hs: ${HS},
    label: document.querySelector(".sc-hit .sr-only")?.textContent })`);
  await shot("ui-cartes-scientifiques-1440");
  check("U14 Scientifiques : 16 cartes M (liens vers la fiche, résumé accessible), portraits 3D rendus une fois par apparence (WebP/PNG ≥ 256 px, ou déjà en IndexedDB)",
    c1.cards === 16 && c1.links === 16 && c1.imgs >= 12 && c1.hs && c1.hs.renders + c1.hs.storeHits >= 12 && !c1.hs.failed && / — .*%/.test(c1.label || ""), JSON.stringify(c1));
  // U14b — revue du lot : les portraits sont rendus dans un worker (OffscreenCanvas) ; Three.js et l'avatar ne sont pas
  // chargés sur la page, et le rendu des 16 portraits ne crée plus de tâche longue (avant : 8 à 9 s cumulées, 4 s d'un bloc)
  const perf = await ev(`(() => { const ready = performance.getEntriesByType("navigation")[0]?.domContentLoadedEventEnd || 0; const lt = (window.__llLongTasks || []).filter(x => x.t > ready);
    const res = performance.getEntriesByType("resource").map(e => e.name.replace(location.origin, ""));
    return { worker: res.filter(n => /headshotWorker-/.test(n)).length, page3d: res.filter(n => /headshotRenderer-|\\/avatar-|\\/effects-/.test(n)), longAfterReady: lt.map(x => x.d), total: lt.reduce((s, x) => s + x.d, 0) }; })()`);
  check("U14b portraits rendus hors du fil principal (worker) : pas de Three.js sur la page, aucune tâche longue ≥ 800 ms ni plus de 2 s cumulées pendant les 16 rendus",
    perf.worker >= 1 && perf.page3d.length === 0 && perf.total < 2000 && perf.longAfterReady.every(d => d < 800), JSON.stringify(perf));
  // inclinaison au survol (variables --mx / --my posées par le pointeur)
  const box = await ev(`(() => { const r = document.querySelector(".sc.sc--M").getBoundingClientRect(); return { x: r.left + r.width * 0.85, y: r.top + r.height * 0.2 }; })()`);
  await cmd("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x, y: box.y }); await sleep(300);
  const tilt = await ev(`(() => { const e = document.querySelector(".sc.sc--M"); return { mx: +e.style.getPropertyValue("--mx"), my: +e.style.getPropertyValue("--my"), t: getComputedStyle(e.querySelector(".sc-inner")).transform }; })()`);
  await cmd("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
  await go("#/roster");
  await waitFor(`document.querySelectorAll(".sc-portrait img").length >= 12`, 60000);
  const c2 = await ev(HS);
  check("U14 survol : inclinaison 3D suivant le pointeur ; rechargement : portraits relus depuis IndexedDB (aucun nouveau rendu)",
    tilt.mx > 0.4 && tilt.my < -0.3 && tilt.t !== "none" && c2.renders === 0 && c2.storeHits >= 12, JSON.stringify({ tilt, c2 }));
  await viewport(390, 844, true); await go("#/roster");
  await waitFor(`document.querySelectorAll(".sc-portrait img").length >= 2`, 60000); await sleep(500);
  const c3 = await ev(`(() => { const r = [...document.querySelectorAll(".sc.sc--M")].slice(0, 2).map(e => e.getBoundingClientRect()); return { sameRow: Math.abs(r[0].top - r[1].top) < 2, w: Math.round(r[0].width), sw: document.documentElement.scrollWidth, iw: innerWidth, pus: getComputedStyle(document.querySelector(".sc-pus")).display }; })()`);
  await shot("ui-cartes-scientifiques-390");
  check("U14 390 px : deux cartes par ligne, sans débordement horizontal ; carte étroite épurée (power-ups en icône seule)", c3.sameRow && c3.sw <= c3.iw + 1 && c3.pus === "none", JSON.stringify(c3));
  await viewport(1440, 900);

  // U15 — fiche : carte L retournée (bio, 4 power-ups)
  await go("#/player/djilani");
  await waitFor(`!!document.querySelector(".sc--L .sc-portrait img")`, 60000);
  await clickSel(".sc--L .sc-flip"); await sleep(900);
  const f1 = await ev(`({ pressed: document.querySelector(".sc-flip").getAttribute("aria-pressed"), back: document.querySelector(".sc-back").getAttribute("aria-hidden"), pus: document.querySelectorAll(".sc-back .sc-bpu").length, on: document.querySelectorAll(".sc-back .sc-bpu.on").length, bio: document.querySelector(".sc-bio").textContent.length, rot: getComputedStyle(document.querySelector(".sc--L")).getPropertyValue("--flip").trim() })`);
  await shot("ui-fiche-carte-verso");
  check("U15 fiche : carte L ; « Retourner » montre le verso (bio adaptée, 4 power-ups dont les 2 emportés), lisible par les lecteurs d'écran",
    f1.pressed === "true" && f1.back === null && f1.pus === 4 && f1.on === 2 && f1.bio > 60 && f1.rot === "180deg", JSON.stringify(f1));

  // U16 — draft complète : cartes S, repères de synergie (= potentialSynergies sur l'état réel de la salle)
  await ev(`localStorage.setItem("ll.club", JSON.stringify({ name: "Labo Smoke", colors: ["#00f0ff", "#0a0a12"], crest: "🧬", formation: "2-2", strategy: "possession" })), true`);
  await go("#/manager"); await waitFor(`!!document.querySelector('[data-flow="draft"]')`, 15000);
  await jsClick('[data-flow="draft"]');
  await waitFor(`window.__llGame?.room?.phase === "draft" && document.querySelectorAll(".draft-card:not([disabled])").length > 0`, 40000);
  const firstPick = await ev(`(() => { const b = [...document.querySelectorAll(".draft-card:not([disabled])")]; const c = b.find(x => ["aurelien", "david", "thibault", "roland", "henry", "lucien", "djilani"].includes(x.closest(".sc").dataset.char)) || b[0]; c.click(); return c.closest(".sc").dataset.char; })()`);
  await waitFor(`window.__llGame.room.seats.home.picks.length >= 1 && document.querySelectorAll(".draft-card:not([disabled])").length > 0`, 40000); await sleep(600);
  const d1 = await ev(`({ picks: window.__llGame.room.seats.home.picks, avail: window.__llGame.room.draft.available, shown: Object.fromEntries([...document.querySelectorAll(".draft-card")].map(b => [b.closest(".sc").dataset.char, b.dataset.syn || ""])), cls: document.querySelector(".draft-card").className })`);
  const expected = Object.fromEntries(d1.avail.map(id => [id, potentialSynergies(d1.picks.map(getPlayer), getPlayer(id)).map(x => `${x.kind}:${x.id}`).join(" ")]));
  await waitFor(`document.querySelectorAll(".draft-pool .sc-portrait img").length >= 6`, 90000).catch(() => {}); await sleep(500);
  await shot("ui-draft-synergies");
  check(`U16 draft : cartes S cliquables (.draft-card), badge de synergie identique au calcul pur sur l'état réel (recrue : ${firstPick})`,
    JSON.stringify(Object.entries(d1.shown).sort()) === JSON.stringify(Object.entries(expected).sort()) && Object.values(expected).some(Boolean) && /sc-hit draft-card/.test(d1.cls), JSON.stringify({ picks: d1.picks, shown: d1.shown }));
  await ev(`(document.querySelector(".draft-center .icon-bolt").closest("button").click(), true)`).catch(() => {});
  await waitFor(`!!document.querySelector(".strat-btn")`, 60000); await sleep(800);

  // U17 — composition : B3 (stratégie gardée au remontage) et plans de jeu
  const stratOn = `document.querySelector(".strat-btn.on")?.textContent.trim()`;
  const s0 = await ev(`({ on: ${stratOn}, bench: document.querySelectorAll(".bench-cards .sc.sc--S").length, plans: document.querySelectorAll(".plan-row").length })`);
  await ev(`([...document.querySelectorAll(".strat-btn")].find(b => /Pression Osmotique/.test(b.textContent)).click(), true)`);
  await waitFor(`window.__llGame.room.seats.home.strategy === "pressing"`, 8000);
  await ev(`location.hash = "#/help", true`); await waitFor(`location.hash === "#/help" && !document.querySelector(".strat-btn")`, 8000); await sleep(400);
  await ev(`location.hash = "#/manager/play", true`); await waitFor(`!!document.querySelector(".strat-btn")`, 15000); await sleep(1500);
  const s1 = await ev(`({ on: ${stratOn}, server: window.__llGame.room.seats.home.strategy })`);
  check("U17 B3 : stratégie choisie (« Pression Osmotique ») gardée après un aller-retour sur une autre page, jamais écrasée par celle du club",
    /Réplication/.test(s0.on) && /Pression Osmotique/.test(s1.on) && s1.server === "pressing" && s0.bench === 3 && s0.plans === 3, JSON.stringify({ s0, s1 }));
  await jsClick('.plan-row[data-plan="1"] .plan-save'); await sleep(300);
  const lineup0 = await ev(`window.__llGame.room.seats.home.lineup.join(",")`);
  await ev(`([...document.querySelectorAll(".strat-btn")].find(b => /Fission/.test(b.textContent)).click(), [...document.querySelectorAll(".card .btn.small")].find(b => /1-1-2/.test(b.textContent)).click(), true)`);
  await waitFor(`window.__llGame.room.seats.home.strategy === "attack" && window.__llGame.room.seats.home.formation === "1-1-2"`, 8000);
  await jsClick('.plan-row[data-plan="1"] .plan-apply');
  await waitFor(`window.__llGame.room.seats.home.strategy === "pressing" && window.__llGame.room.seats.home.formation === "2-2"`, 8000).catch(() => {});
  const p1 = await ev(`({ stored: JSON.parse(localStorage.getItem("ll.tactics") || "null"), seat: (({ strategy, formation, lineup }) => ({ strategy, formation, lineup: lineup.join(",") }))(window.__llGame.room.seats.home) })`);
  await shot("ui-composition-plans");
  check("U17 plans de jeu : plan 1 enregistré dans ll.tactics, appliqué en un clic après changement (formation, stratégie et titulaires rétablis)",
    p1.stored?.v === 1 && p1.stored.plans[0]?.strategy === "pressing" && p1.seat.strategy === "pressing" && p1.seat.formation === "2-2" && p1.seat.lineup === lineup0, JSON.stringify({ p1, lineup0 }));
  await ev(`localStorage.removeItem("ll.tactics"), localStorage.removeItem("ll.club"), true`);

  // U18 — salon de l'Arène : choix du scientifique en cartes S
  await go("#/arena"); await waitFor(`!!document.querySelector('main [data-flow="lobby"]')`, 15000);
  await jsClick('main [data-flow="lobby"]');
  await waitFor(`window.__llGame?.room?.phase === "lobby" && document.querySelectorAll(".char-pick").length === 16`, 60000);
  const l0 = await ev(`window.__llGame.room.slots[window.__llGame.room.you.slot].charId`);
  const target = await ev(`(() => { const b = [...document.querySelectorAll(".char-pick")].find(x => x.getAttribute("aria-pressed") !== "true" && !x.disabled); b.click(); return b.closest(".sc").dataset.char; })()`);
  await waitFor(`window.__llGame.room.slots[window.__llGame.room.you.slot].charId === ${JSON.stringify(target)}`, 10000); await sleep(500);
  const l1 = await ev(`({ pressed: [...document.querySelectorAll(".char-pick[aria-pressed=true]")].map(b => b.closest(".sc").dataset.char), mine: document.querySelector(".char-detail .sc.is-mine")?.dataset.char })`);
  await waitFor(`document.querySelectorAll(".char-card .sc-portrait img").length >= 8`, 90000).catch(() => {}); await ev(`(document.querySelector(".char-card").scrollIntoView(), true)`); await sleep(500);
  await shot("ui-salon-arene-cartes");
  check("U18 salon de l'Arène : 16 cartes S (bouton à état), le choix met à jour la salle, la carte M « la mienne » et l'état pressé",
    target !== l0 && l1.pressed.join() === target && l1.mine === target, JSON.stringify({ l0, target, l1 }));

  // U19 — fin de match de l'Arène : homme du match en carte, bilan des défis (défi « domaine » validé, série)
  const dom = await ev(`window.__llGame.room.slots[window.__llGame.room.you.slot].charId`).then(id => getPlayer(id).domaine.split(/[ ,]/)[0]);
  await seedChallenges([{ mode: "arena", kind: "a_goals", n: 9 }, { mode: "manager", kind: "m_win", n: 1 }, { mode: "science", kind: "sci_domain_match", n: 1, domaine: dom }]);
  await ev(`([...document.querySelectorAll("main button")].find(b => /Coup d.envoi|Kick-off/.test(b.textContent)).click(), true)`);
  const localRoom = `[...window.__llLocal.rooms.values()].find(r => r.mode === "arena")`;
  await waitFor(`window.__llGame?.room?.phase === "playing" && (${localRoom})?.sim?.phase === "play"`, 120000);
  await ev(`(() => { const s = (${localRoom}).sim; s.half = 2; s.playClock = s.halfSeconds * 2 - 0.5; return true; })()`);
  await waitFor(`!!document.querySelector(".end-screen .chal-recap") && !!document.querySelector(".end-screen .mvp-card")`, 90000); await sleep(1500);
  const e1 = await ev(`({ rows: [...document.querySelectorAll(".end-screen .chal-recap-row")].map(r => r.className + "|" + r.textContent.slice(0, 80)), streak: document.querySelector(".end-screen .chal-recap .streak-up")?.textContent, mvp: document.querySelector(".end-screen .mvp-col")?.textContent.slice(0, 40), card: document.querySelector(".end-screen .mvp-card")?.className, foil: document.querySelector(".end-screen .mvp-card")?.dataset.foil })`);
  await shot("ui-fin-arene-bilan");
  check("U19 fin de match (Arène) : homme du match en carte (reflet or), défis du jour avancés pendant le match (domaine validé) et série prolongée",
    e1.rows.some(r => /completed/.test(r) && /domaine/.test(r)) && /1 jour/.test(e1.streak || "") && /Homme du match/.test(e1.mvp || "") && e1.foil === "gold", JSON.stringify(e1));

  // U20 — rapport du Labo Tactique : homme du match en carte M, bilan des défis (possession avancée)
  await seedChallenges([{ mode: "arena", kind: "a_goals", n: 9 }, { mode: "manager", kind: "m_possession", n: 55 }, { mode: "science", kind: "sci_domain_score", n: 1, domaine: "Business" }]);
  await go("#/manager"); await waitFor(`!!document.querySelector('[data-flow="instant"]')`, 15000); await sleep(300);
  await ev(`(() => { const by = t => [...document.querySelectorAll("main .seg button")].find(b => b.textContent.trim() === t); by("×4").click(); by("Courte").click(); return true; })()`); await sleep(200);
  await jsClick('[data-flow="instant"]');
  await waitFor(`window.__llGame?.room?.phase === "ended" && !!document.querySelector(".result-card .chal-recap") && !!document.querySelector(".mvp-card")`, 300000); await sleep(1200);
  const r1 = await ev(`({ rows: [...document.querySelectorAll(".result-card .chal-recap-row")].map(r => r.textContent.slice(0, 70)), mvp: document.querySelector(".mvp-card")?.className, foil: document.querySelector(".mvp-card")?.dataset.foil, bugs: document.querySelectorAll(".scorebug").length })`);
  await ev(`document.querySelector(".result-card").scrollIntoView(), true`); await sleep(400);
  await shot("ui-rapport-bilan");
  await ev(`document.querySelector(".mvp-col").scrollIntoView({ block: "center" }), true`); await sleep(400);
  await shot("ui-rapport-homme-du-match");
  check("U20 rapport (Labo Tactique) : bilan des défis du jour dans la carte de résultat (possession avancée), homme du match en carte M (reflet or), un seul bandeau de score",
    r1.rows.some(r => /possession/i.test(r)) && /sc--M/.test(r1.mvp || "") && r1.foil === "gold" && r1.bugs === 1, JSON.stringify(r1));
  await ev(`localStorage.removeItem("ll.challenges"), true`);
  }
  if (want("stage4")) { // portée propre aux étapes U21–U33
  // ══ Étape 4 (W-045 accessibilité visuelle ; W-044 commandes tactiles ; A7 correctifs UX ; A11 sons d'interface) ══
  const MAIN_PAGES = [["#/", "accueil"], ["#/manager", "labo"], ["#/arena", "arene"], ["#/roster", "scientifiques"], ["#/powerups", "powerups"], ["#/club", "club"], ["#/leaderboard", "classement"], ["#/help", "aide"], ["#/settings", "reglages"]];
  const setSettings = o => ev(`localStorage.setItem("ll.settings", ${JSON.stringify(JSON.stringify(o))}), true`);
  const overflow = () => ev(`({ sw: document.documentElement.scrollWidth, iw: innerWidth, wide: [...document.querySelectorAll("body *")].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > innerWidth + 1 && !e.closest(".table-wrap, .nav, .look-chars, .carousel, .hero-backdrop, .tabs"); }).slice(0, 3).map(e => String(e.className?.baseVal ?? e.className) || e.tagName) })`);
  const leaveArena = async () => { if (!(await ev(`!!document.querySelector(".arena-root")`))) return; await key("Escape", "Escape", 27); await waitFor(`!!document.querySelector(".hud-menu")`, 30000).catch(() => {}); await jsClick(".hud-menu .btn.danger").catch(() => {}); await waitFor(`!document.querySelector(".arena-root")`, 30000).catch(() => {}); await sleep(400); };
  await viewport(1440, 900); await go("#/"); await ev(`localStorage.removeItem("ll.settings"), localStorage.removeItem("ll.lang"), true`);

  // U21 — taille du texte 100 / 115 / 130 % (W-045) : appliquée partout (rem), conservée, sans débordement
  await go("#/settings"); await waitFor(`!!document.querySelector('[data-name="textScale"]')`, 15000);
  const ts0 = await ev(`({ html: getComputedStyle(document.documentElement).fontSize, lead: parseFloat(getComputedStyle(document.querySelector(".h1")).fontSize), prop: document.documentElement.style.getPropertyValue("--text-scale") })`);
  await ev(`[...document.querySelectorAll('[data-name="textScale"] button')].find(b => /130/.test(b.textContent)).click(), true`); await sleep(400);
  const ts1 = await ev(`({ html: getComputedStyle(document.documentElement).fontSize, lead: parseFloat(getComputedStyle(document.querySelector(".h1")).fontSize), prop: document.documentElement.style.getPropertyValue("--text-scale"), stored: JSON.parse(localStorage.getItem("ll.settings")).textScale })`);
  await go("#/help");
  const ts2 = await ev(`({ html: getComputedStyle(document.documentElement).fontSize, body: getComputedStyle(document.querySelector(".lead") || document.body).fontSize, nav: getComputedStyle(document.querySelector(".nav-link")).fontSize })`);
  check("U21 taille du texte : 130 % appliqué à la racine (16 → 20,8 px), titres et textes en rem suivent, réglage conservé après navigation ; 100 % sans propriété (rendu inchangé)",
    ts0.html === "16px" && ts0.prop === "" && ts1.html === "20.8px" && ts1.prop === "1.3" && ts1.stored === 1.3 && ts2.html === "20.8px" && Math.abs(ts1.lead / ts0.lead - 1.3) < 0.08, JSON.stringify({ ts0, ts1, ts2 }));
  const big = [];
  for (const [w, hgt, mobile] of [[1440, 900, false], [390, 844, true]]) {
    await viewport(w, hgt, mobile);
    for (const [hash, name] of MAIN_PAGES) { await go(hash); const o = await overflow(); if (!(o.sw <= o.iw + 1 && o.wide.length === 0)) big.push(`${name}@${w}: ${o.sw}/${o.iw} ${o.wide.join("|")}`); if (w === 390 && ["accueil", "reglages", "labo"].includes(name)) await shot(`s4-texte-130-${name}-390`); }
  }
  check("U21 130 % : aucune page principale ne déborde horizontalement (1440 et 390 px)", big.length === 0, big.join(" ; ") || "9 pages × 2 tailles");
  await viewport(1440, 900); await go("#/settings");
  await ev(`[...document.querySelectorAll('[data-name="textScale"] button')].find(b => /^100/.test(b.textContent.trim())).click(), true`); await sleep(300);
  const ts3 = await ev(`({ html: getComputedStyle(document.documentElement).fontSize, prop: document.documentElement.style.getPropertyValue("--text-scale") })`);
  check("U21 retour à 100 % : taille d'origine, plus aucune propriété posée", ts3.html === "16px" && ts3.prop === "", JSON.stringify(ts3));

  // U22 — focus clavier visible sur toutes les pages principales (Tab jusqu'à boucler)
  // (transitions terminées avant la lecture : un anneau qui s'anime en 220 ms est lu dans son état final)
  const FOCUS = `(() => { const a = document.activeElement; if (!a || a === document.body || a === document.documentElement) return null; a.getAnimations?.().forEach(x => { try { x.finish(); } catch {} }); const cs = getComputedStyle(a); const r = a.getBoundingClientRect();
    const outline = cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) >= 1 && !/^rgba\\([^)]*,\\s*0\\)$/.test(cs.outlineColor) && cs.outlineColor !== "transparent";
    const ring = cs.boxShadow !== "none" && /0, 240, 255|255, 215, 0/.test(cs.boxShadow);
    return { ok: outline || ring, id: a.tagName + "." + String(a.className?.baseVal ?? a.className).split(" ").slice(0, 2).join(".") + "|" + (a.getAttribute("aria-label") || a.textContent || "").trim().slice(0, 20), vis: r.width > 0 && r.height > 0 }; })()`;
  const noRing = []; let focused = 0;
  for (const [hash, name] of MAIN_PAGES) {
    await go(hash); await ev(`document.activeElement?.blur?.(), true`);
    const seen = new Set();
    for (let i = 0; i < 45; i++) {
      await press("Tab"); const f = await ev(FOCUS); if (!f) continue;
      if (seen.has(f.id)) break; seen.add(f.id); focused++;
      if (f.vis && !f.ok) noRing.push(`${name}: ${f.id}`);
    }
    if (["accueil", "reglages"].includes(name)) await shot(`s4-focus-${name}`);
  }
  check(`U22 focus visible : ${focused} éléments atteints au clavier sur 9 pages, tous avec un anneau de focus`, noRing.length === 0 && focused > 100, noRing.slice(0, 6).join(" ; ") || "aucun sans indicateur");

  // U23 — contraste du texte ≥ 4,5:1 (3:1 pour le grand texte) sur les écrans principaux, fonds composés
  const CONTRAST = `(() => {
    const parse = s => { const m = String(s).match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; };
    const lin = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    const lum = c => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
    const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    const over = (t, b) => [0, 1, 2].map(i => t[i] * t[3] + b[i] * (1 - t[3]));
    const base = parse(getComputedStyle(document.body).backgroundColor);
    const out = { checked: 0, unknown: 0, fails: [] };
    const els = [...document.querySelectorAll("header *, main *, .footer, .tabbar *")].filter(e => [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim().length > 1));
    for (const e of els) {
      if (!e.getClientRects().length || e.closest('[aria-hidden="true"], :disabled, [aria-disabled="true"], .disabled, .is-taken, .sr-only, svg, option, .skip-link')) continue;
      const cs = getComputedStyle(e); if (cs.visibility === "hidden") continue;
      const fg = parse(cs.color); if (!fg || fg[3] === 0) continue; // texte en dégradé (background-clip: text) : décor
      let unknown = false, op = 1; const layers = [];
      for (let n = e; n && n !== document.documentElement; n = n.parentElement) {
        const s = getComputedStyle(n); op *= +s.opacity;
        if (s.backgroundImage !== "none" && n !== document.body) { const stops = [...s.backgroundImage.matchAll(/rgba?\\([^)]+\\)/g)].map(m => parse(m[0])); if (/url\\(/.test(s.backgroundImage) || !stops.length || stops.some(c => c[3] > 0.12)) { unknown = true; break; } }
        const b = parse(s.backgroundColor); if (b && b[3] > 0) layers.push(b);
      }
      if (unknown) { out.unknown++; continue; }
      let bg = base; for (const l of layers.reverse()) bg = over(l, bg);
      const col = over([fg[0], fg[1], fg[2], fg[3] * op], bg);
      const px = parseFloat(cs.fontSize), w = +cs.fontWeight || 400, target = px >= 24 || (px >= 18.66 && w >= 700) ? 3 : 4.5;
      const r = ratio(col, bg); out.checked++;
      if (r < target - 0.01) out.fails.push({ el: e.tagName + "." + String(e.className?.baseVal ?? e.className).split(" ").slice(0, 3).join("."), text: e.textContent.trim().slice(0, 24), r: +r.toFixed(2), target, color: cs.color, px });
    }
    return out; })()`;
  // transitions CSS finies avant la mesure (un bouton « en ligne » qui vient d'être activé passe de l'opacité 0,42 à 1 en
  // 220 ms : mesuré pendant la transition, son texte paraissait trop pâle) ; les animations infinies (pulsations) restent
  const SETTLED = `document.getAnimations().every(a => a.playState !== "running" || a.effect?.getComputedTiming?.().iterations === Infinity)`;
  const lowC = []; let checkedC = 0, unknownC = 0;
  for (const lang of ["fr", "en"]) {
    await ev(`localStorage.setItem("ll.lang", ${JSON.stringify(lang)}), true`);
    for (const [w, hgt, mobile] of [[1440, 900, false], [390, 844, true]]) {
      if (lang === "en" && w === 390) continue;
      await viewport(w, hgt, mobile);
      for (const [hash, name] of MAIN_PAGES) { await go(hash); await sleep(300); await waitFor(SETTLED, 4000).catch(() => {}); const c = await ev(CONTRAST); checkedC += c.checked; unknownC += c.unknown; for (const f of c.fails) lowC.push(`${lang} ${name}@${w} ${f.el} « ${f.text} » ${f.r}:1 < ${f.target} (${f.color}, ${f.px}px)`); }
    }
  }
  await ev(`localStorage.removeItem("ll.lang"), true`); await viewport(1440, 900);
  check(`U23 contraste : ${checkedC} textes mesurés (fond composé ; ${unknownC} sur image ou dégradé opaque non mesurables) — tous ≥ 4,5:1 (grand texte ≥ 3:1)`, lowC.length === 0, lowC.slice(0, 8).join(" ; ") || "aucun texte sous le seuil");

  // U24 — option daltonisme (W-045) : couleurs de club confondues (violet contre magenta) → couleur de secours et motifs
  const arenaNow = async () => { await go("#/"); await ev(`localStorage.removeItem("ll.lastMode"), true`); await go("#/"); await clickSel(".cta-now"); await waitFor(`!!document.querySelector(".arena-root canvas") && window.__llGame?.room?.phase === "playing" && !!document.querySelector(".minimap")`, 90000); await sleep(2500); };
  const cbState = () => ev(`(() => { const sc = window.__ll3d?.scene; const pm = sc?.getObjectByName("teamPatternMarkers"); const mk = sc?.getObjectByName("playerMarkers");
    const scaleOf = (m, i) => { if (!m) return null; const e = m.instanceMatrix.array; return Math.hypot(e[i * 16], e[i * 16 + 1], e[i * 16 + 2]); };
    const slots = window.__llGame.room.slots;
    return { away: document.querySelector(".scorebug--hud .sb-away")?.style.getPropertyValue("--tc"), home: document.querySelector(".scorebug--hud .sb-home")?.style.getPropertyValue("--tc"),
      squares: document.querySelectorAll(".minimap .mm-square").length, dots: document.querySelectorAll(".minimap .mm-dot").length, sqFill: document.querySelector(".minimap .mm-square")?.getAttribute("fill"),
      patterns: !!pm, dashed: pm ? slots.filter(s => s.team === 1 && scaleOf(pm, s.slot) > 0.5).length : 0, plainHidden: mk ? slots.filter(s => s.team === 1 && scaleOf(mk, s.slot) < 0.01).length : null, plainHome: mk ? slots.filter(s => s.team === 0 && scaleOf(mk, s.slot) > 0.5).length : null }; })()`);
  await ev(`localStorage.setItem("ll.club", JSON.stringify({ name: "Labo Violet", colors: ["#8B5CF6", "#0a0a12"], crest: "🧬", formation: "2-2", strategy: "equilibre" })), true`);
  await setSettings({ colorBlind: false }); await arenaNow();
  const cb0 = await cbState(); await shot("s4-daltonisme-off");
  check("U24 option désactivée (défaut) : couleurs des clubs inchangées (violet / magenta), ronds sur la mini-carte, aucun calque de motifs", cb0.home.toLowerCase() === "#8b5cf6" && cb0.away.toLowerCase() === "#ff00e5" && cb0.squares === 0 && cb0.dots === 10 && !cb0.patterns, JSON.stringify(cb0));
  await leaveArena();
  await setSettings({ colorBlind: true }); await arenaNow();
  const cb1 = await cbState(); await shot("s4-daltonisme-on");
  check("U24 option activée : l'équipe 2 prend une couleur de secours (violet et magenta se confondent), carrés sur la mini-carte, anneaux pointillés sous les 5 joueurs de l'équipe 2 (anneaux pleins masqués)",
    cb1.home.toLowerCase() === "#8b5cf6" && cb1.away && cb1.away.toLowerCase() !== "#ff00e5" && cb1.squares === 5 && cb1.sqFill?.toLowerCase() === cb1.away.toLowerCase() && cb1.patterns && cb1.dashed === 5 && cb1.plainHidden === 5 && cb1.plainHome === 5, JSON.stringify(cb1));
  await leaveArena();
  // U24b — même option au Labo Tactique (vue Stade 3D) : bandeau de score = adaptSetup(couleurs réelles des clubs de la
  // salle), anneaux pointillés sous les 5 joueurs de l'équipe extérieure ; le club du bot est tiré au hasard (corail, or,
  // violet, orange) : jusqu'à 4 matchs pour tomber sur des couleurs confondues (violet contre violet → magenta)
  await setSettings({ colorBlind: true, managerView: "3d" });
  let lab = null;
  for (let k = 0; k < 4 && !lab?.changed; k++) {
    await go("#/manager"); await waitFor(`!!document.querySelector('[data-flow="instant"]')`, 15000);
    await ev(`window.scrollTo(0, document.documentElement.scrollHeight), true`); await clickSel('[data-flow="instant"]');
    await waitFor(`window.__llGame?.room?.phase === "playing" && !!window.__ll3d?.scene?.getObjectByName("teamPatternMarkers")`, 90000).catch(() => {});
    await sleep(2500);
    const st = await ev(`(() => { const pm = window.__ll3d?.scene?.getObjectByName("teamPatternMarkers"), seats = window.__llGame.room.seats;
      const scaleOf = (m, i) => { const e = m.instanceMatrix.array; return Math.hypot(e[i * 16], e[i * 16 + 1], e[i * 16 + 2]); };
      const tc = side => document.querySelector(".scorebug--live .sb-" + side)?.style.getPropertyValue("--tc");
      return { home: seats.home.club.colors, away: seats.away.club.colors, tcHome: tc("home"), tcAway: tc("away"), dashed: pm ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].filter(i => scaleOf(pm, i) > 0.5).length : 0 }; })()`);
    const exp = adaptSetup({ home: { colors: st.home }, away: { colors: st.away } }, true);
    lab = { ...st, expAway: exp.away.colors[0], changed: exp.away.colors[0].toLowerCase() !== String(st.away[0]).toLowerCase() };
    await shot(`s4-daltonisme-labo-${k}`);
    await clickSel('.mv-bar .room-bar button').catch(() => {}); await sleep(1200);
  }
  check(`U24b Labo Tactique (3D) : bandeau de score aux couleurs adaptées (${lab?.changed ? "couleurs confondues → couleur de secours" : "couleurs distinctes → gardées"}), anneaux pointillés sous les 5 joueurs de l'équipe extérieure`,
    lab && lab.tcHome?.toLowerCase() === String(lab.home[0]).toLowerCase() && lab.tcAway?.toLowerCase() === lab.expAway.toLowerCase() && lab.dashed === 5, JSON.stringify(lab));
  await ev(`localStorage.removeItem("ll.club"), localStorage.removeItem("ll.settings"), true`);

  // U25–U28 — commandes tactiles (W-044) : téléphone en paysage, tablette, portrait ; taille conservée
  await cmd("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  const touchPt = (x, y, id = 1) => ({ x: Math.round(x), y: Math.round(y), id });
  const tdispatch = (type, pts) => cmd("Input.dispatchTouchEvent", { type, touchPoints: pts });
  const centerOf = sel => ev(`(() => { const e = ${sel}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; })()`);
  const spy = () => ev(`(() => { const L = window.__llLocal; if (!L || L.__s4) return true; L.__s4log = []; const h = L.handle.bind(L); L.handle = (cid, m) => { if (m.t === "a.in") L.__s4log.push({ ...m, at: performance.now() }); return h(cid, m); }; L.__s4 = 1; return true; })()`);
  const sentSince = t => ev(`(window.__llLocal.__s4log || []).filter(m => m.at > ${t})`);
  const localSim = `[...window.__llLocal.rooms.values()].find(r => r.mode === "arena").sim`;
  const layoutCheck = () => ev(`(() => { const vis = e => e && e.getClientRects().length && getComputedStyle(e).display !== "none" && getComputedStyle(e).visibility !== "hidden";
    const items = [[".scorebug--hud", "score"], [".touch-menu", "menu"], [".touch-cam", "caméra"], [".hud-me", "endurance"], [".minimap", "mini-carte"], [".hud-team", "équipe"], [".hud-feed", "fil"]].map(([s, n]) => [n, document.querySelector(s)]).filter(([, e]) => vis(e))
      .concat([...document.querySelectorAll(".tbtn")].map(b => ["btn:" + b.dataset.id, b]));
    const R = items.map(([n, e]) => { const r = e.getBoundingClientRect(); return { n, l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width }; });
    const ov = []; for (let i = 0; i < R.length; i++) for (let j = i + 1; j < R.length; j++) { const a = R[i], c = R[j]; if (a.l < c.r - 0.5 && c.l < a.r - 0.5 && a.t < c.b - 0.5 && c.t < a.b - 0.5) ov.push(a.n + "×" + c.n); }
    const out = R.filter(a => a.l < -0.5 || a.t < -0.5 || a.r > innerWidth + 0.5 || a.b > innerHeight + 0.5).map(a => a.n);
    const btn = R.filter(a => a.n.startsWith("btn:")); return { ov, out, n: R.length, minBtn: Math.min(...btn.map(a => a.w)), btns: btn.length, size: document.querySelector(".touch-ui")?.className, rotate: !!document.querySelector(".rotate-prompt") }; })()`);
  await viewport(844, 390, true); await setSettings({}); await arenaNow(); await spy();
  const lay = await layoutCheck(); await shot("s4-tactile-844x390");
  check("U25 téléphone en paysage 844×390 (M) : commandes tactiles, rien ne se chevauche ni ne sort de l'écran (score, menu, caméra, endurance, mini-carte, boutons), boutons ≥ 56 px, pas d'invitation au paysage",
    lay.ov.length === 0 && lay.out.length === 0 && lay.minBtn >= 56 && lay.btns >= 8 && /touch-m/.test(lay.size) && !lay.rotate, JSON.stringify(lay));
  // joystick flottant : posé au milieu de la moitié gauche, il apparaît sous le pouce ; glissé vers le haut = le joueur avance
  const me0 = await ev(`(() => { const s = ${localSim}, i = window.__ll3d.mySlot, p = s.players[i]; s.phase = "play"; if (s.setPiece) s.endSetPiece?.(); return { x: p.x, z: p.z, team: p.team }; })()`);
  const t0 = await ev(`performance.now()`);
  await tdispatch("touchStart", [touchPt(250, 260)]); await sleep(300);
  const base = await centerOf(`document.querySelector(".touch-stick")`);
  await tdispatch("touchMove", [touchPt(250, 195)]); await sleep(2500);
  const moving = await sentSince(t0); const me1 = await ev(`(() => { const s = ${localSim}, p = s.players[window.__ll3d.mySlot]; return { x: p.x, z: p.z }; })()`);
  await tdispatch("touchEnd", []); await sleep(800);
  const stopped = (await sentSince(t0)).at(-1); const idleBase = await ev(`document.querySelector(".touch-stick").classList.contains("idle")`);
  const moved = Math.hypot(me1.x - me0.x, me1.z - me0.z);
  const push = moving.reduce((a, m) => Math.max(a, Math.hypot(m.mx, m.mz)), 0);
  check(`U25 joystick flottant : apparaît sous le pouce (${Math.round(base.x)}, ${Math.round(base.y)}), glissé de 65 px → direction envoyée (amplitude ${push.toFixed(2)}), le joueur s'est déplacé de ${moved.toFixed(1)} m ; relâché : direction nulle, base au repos`,
    Math.abs(base.x - 250) < 3 && Math.abs(base.y - 260) < 3 && push > 0.8 && moved > 1 && stopped && stopped.mx === 0 && stopped.mz === 0 && idleBase, JSON.stringify({ base, push, moved, stopped }));
  // boutons contextuels : adversaire au ballon → « Tacle » ; appui = tacle envoyé ; Passe maintenue = pressing (b & 1024)
  await ev(`(() => { const s = ${localSim}, i = window.__ll3d.mySlot, p = s.players[i], opp = s.players.find(q => q.team !== p.team && q.slot % 5 !== 0); Object.assign(opp, { x: p.x + (p.team === 0 ? 9 : -9), z: p.z, vx: 0, vz: 0 }); s.ball.owner = opp.slot; s.phase = "play"; return true; })()`);
  await waitFor(`document.querySelector('.tbtn[data-id="shoot"]')?.getAttribute("aria-label") === "Tacle"`, 15000).catch(() => {});
  const ctx = await ev(`({ shoot: document.querySelector('.tbtn[data-id="shoot"]').getAttribute("aria-label"), pass: document.querySelector('.tbtn[data-id="pass"]').getAttribute("aria-label"), cls: document.querySelector('.tbtn[data-id="shoot"]').className, ctx: document.querySelector(".touch-ui").dataset.context })`);
  await shot("s4-tactile-contexte-defense");
  const sh = await centerOf(`document.querySelector('.tbtn[data-id="shoot"]')`), pa = await centerOf(`document.querySelector('.tbtn[data-id="pass"]')`);
  // le porteur adverse (bot) court et passe : on redonne le ballon à un adversaire juste avant chaque appui (3 essais)
  const forceOpp = `(() => { const s = ${localSim}, i = window.__ll3d.mySlot, p = s.players[i], o = s.players[s.ball.owner]; if (!o || o.team === p.team) { const opp = s.players.find(q => q.team !== p.team && q.slot % 5 !== 0); Object.assign(opp, { x: p.x + (p.team === 0 ? 9 : -9), z: p.z, vx: 0, vz: 0 }); s.ball.owner = opp.slot; } s.phase = "play"; return true; })()`;
  const oppHolds = `(() => { const L = window.__ll3d.latest, me = window.__ll3d.mySlot, sl = window.__llGame.room.slots; return !!L && L.ph === "play" && L.b[6] >= 0 && sl[L.b[6]].team !== sl[me].team && document.querySelector(".touch-ui")?.dataset.context === "defend"; })()`;
  let t1 = 0, tack = [];
  for (let k = 0; k < 3 && !tack.some(m => m.b & 16); k++) {
    await ev(forceOpp); await waitFor(oppHolds, 8000).catch(() => {});
    t1 = await ev(`performance.now()`);
    await tdispatch("touchStart", [touchPt(sh.x, sh.y, 2)]); await sleep(900); await tdispatch("touchEnd", []); await sleep(600);
    tack = await sentSince(t1);
  }
  // Passe tenue = pressing : l'adversaire doit avoir le ballon pendant l'appui (le tacle a pu le reprendre, le bot a pu
  // le passer ou le perdre) : ballon rendu à un adversaire écarté juste avant l'appui, 3 essais comme pour le tacle
  let press1 = [], press2 = null;
  for (let k = 0; k < 3 && !press1.some(m => m.b & 1024); k++) {
    await ev(forceOpp); await waitFor(oppHolds, 8000).catch(() => {});
    t1 = await ev(`performance.now()`);
    await tdispatch("touchStart", [touchPt(pa.x, pa.y, 3)]); await sleep(1500);
    press1 = await sentSince(t1); await tdispatch("touchEnd", []); await sleep(800);
    press2 = (await sentSince(t1)).at(-1);
  }
  check("U25 boutons contextuels : adversaire au ballon → Tir devient « Tacle » et Passe « Pressing » ; Tir touché = tacle envoyé (b & 16) ; Passe tenue = pressing (b & 1024) jusqu'au relâchement",
    ctx.shoot === "Tacle" && ctx.pass === "Pressing" && /ctx/.test(ctx.cls) && ctx.ctx === "defend" && tack.some(m => m.b & 16) && press1.some(m => m.b & 1024) && !(press2.b & 1024), JSON.stringify({ ctx, tackle: tack.filter(m => m.b & 16).length, press: press1.filter(m => m.b & 1024).length, after: press2?.b }));
  // bouton caméra : change la caméra de jeu
  const cam0 = null;
  const cb = await centerOf(`document.querySelector(".touch-cam")`); await tdispatch("touchStart", [touchPt(cb.x, cb.y, 4)]); await sleep(150); await tdispatch("touchEnd", []); await sleep(1200);
  await key("Escape", "Escape", 27); await waitFor(`!!document.querySelector(".hud-menu")`, 20000);
  const camSeg = await ev(`[...document.querySelectorAll(".hud-menu .seg button")].find(b => b.getAttribute("aria-checked") === "true")?.textContent`);
  await key("Escape", "Escape", 27); await sleep(500);
  check("U25 bouton caméra : passe à la caméra suivante (proche → éloignée)", camSeg && camSeg !== "Proche", JSON.stringify({ cam0, camSeg }));
  await leaveArena();
  // taille L conservée, toujours sans chevauchement en paysage
  await viewport(844, 390, true); await go("#/settings"); await waitFor(`!!document.querySelector('[data-name="touchSize"]')`, 15000);
  await ev(`[...document.querySelectorAll('[data-name="touchSize"] button')].find(b => /Grands/.test(b.textContent)).click(), true`); await sleep(300);
  await go("#/settings");
  const keptL = await ev(`[...document.querySelectorAll('[data-name="touchSize"] button')].find(b => b.getAttribute("aria-checked") === "true")?.textContent`);
  await arenaNow();
  const layL = await layoutCheck(); await shot("s4-tactile-844x390-L");
  check("U26 taille L : réglage conservé (relu après navigation), boutons ≥ 72 px, toujours rien qui se chevauche à 844×390", keptL === "Grands" && /touch-l/.test(layL.size) && layL.minBtn >= 72 && layL.ov.length === 0 && layL.out.length === 0, JSON.stringify({ keptL, layL }));
  await leaveArena();
  // tablette 1024×768 et téléphone 740×360
  for (const [w, hgt, tag] of [[1024, 768, "tablette-1024x768"], [740, 360, "telephone-740x360"]]) {
    await viewport(w, hgt, true); await setSettings({}); await arenaNow();
    const l2 = await layoutCheck(); await shot("s4-tactile-" + tag);
    check(`U27 ${tag} : commandes tactiles sans chevauchement ni débordement, boutons ≥ 56 px`, l2.ov.length === 0 && l2.out.length === 0 && l2.minBtn >= 56 && !l2.rotate, JSON.stringify(l2));
    await leaveArena();
  }
  // portrait : invitation à tourner l'appareil, « Continuer en portrait » la masque
  await viewport(390, 844, true); await arenaNow();
  const rp = await ev(`({ shown: !!document.querySelector(".rotate-prompt"), text: document.querySelector(".rotate-prompt")?.innerText })`); await shot("s4-tactile-portrait-invitation");
  const rb = await centerOf(`document.querySelector(".rotate-prompt .btn")`); await tdispatch("touchStart", [touchPt(rb.x, rb.y, 5)]); await tdispatch("touchEnd", []); await sleep(200);
  await ev(`document.querySelector(".rotate-prompt .btn")?.click(), true`); await sleep(400);
  const rp2 = await ev(`!!document.querySelector(".rotate-prompt")`);
  check("U28 portrait 390×844 : invitation « Tournez votre appareil » affichée, « Continuer en portrait » la masque", rp.shown && /Tournez votre appareil/i.test(rp.text) && !rp2, JSON.stringify({ rp, after: rp2 }));
  await leaveArena();
  await cmd("Emulation.setTouchEmulationEnabled", { enabled: false }); await viewport(1440, 900); await ev(`localStorage.removeItem("ll.settings"), true`);

  // U29 — salle Manager : la barre (code, « Quitter ») reste visible sous l'en-tête collant après le recadrage du coup d'envoi ;
  // « Quitter » revient au hub du Labo (et non à #[object Object])
  for (const [w, hgt, mobile] of [[1366, 768, false], [390, 844, true]]) {
    await viewport(w, hgt, mobile);
    await go("#/manager"); await waitFor(`!!document.querySelector('[data-flow="instant"]')`, 15000);
    await ev(`window.scrollTo(0, document.documentElement.scrollHeight), true`); await clickSel('[data-flow="instant"]');
    await waitFor(`window.__llGame?.room?.phase === "playing" && !!document.querySelector(".mv-top .mv-bar")`, 40000); await sleep(1500);
    const bar = await ev(`(() => { const b = [...document.querySelectorAll(".mv-bar button")].find(x => /Quitter/.test(x.textContent)); const r = b.getBoundingClientRect(), h = document.querySelector(".header").getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { below: r.top >= h.bottom - 0.5, hit: !!top && (top === b || b.contains(top)), inView: r.bottom <= innerHeight, mvTop: Math.round(document.querySelector(".mv-top").getBoundingClientRect().top - h.bottom), barOutside: !!document.querySelector("main .page > .mb16 > .room-bar") }; })()`);
    await shot(`s4-manager-barre-${w}`);
    await clickSel('.mv-bar .room-bar button'); await sleep(1200);
    const after = await ev(`({ hash: location.hash, room: !!window.__llGame?.room, hub: !!document.querySelector('[data-flow="instant"]') })`);
    check(`U29 salle Manager ${w} px : « Quitter » visible et cliquable sous l'en-tête après le coup d'envoi (bandeau à ${bar.mvTop} px de l'en-tête), puis retour au hub du Labo`,
      bar.below && bar.hit && bar.inView && !bar.barOutside && bar.mvTop >= 0 && bar.mvTop <= 40 && after.hash === "#/manager" && !after.room && after.hub, JSON.stringify({ bar, after }));
  }
  await viewport(1440, 900);

  // U30 — jonction par lien sans réponse : attente annulable puis échec visible (« Réessayer », « Retour à l'accueil »)
  await cmd("Page.addScriptToEvaluateOnNewDocument", { source: `if (sessionStorage.getItem("__s4NoWs")) { window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() { this.readyState = 3; } addEventListener() {} removeEventListener() {} }; }` });
  await go("#/"); await ev(`sessionStorage.setItem("__s4NoWs", "1"), true`);
  await go("#/join/QZ7K");
  const j0 = await ev(`({ title: document.querySelector(".join-card h1")?.textContent, cancel: [...document.querySelectorAll(".join-card button")].map(b => b.textContent.trim()), spin: !!document.querySelector(".join-card .spinner") })`);
  await waitFor(`/ne répond pas/.test(document.querySelector(".join-card")?.innerText || "")`, 20000);
  const j1 = await ev(`({ text: document.querySelector(".join-card .error")?.textContent, btns: [...document.querySelectorAll(".join-card button")].map(b => b.textContent.trim()) })`);
  await shot("s4-jonction-echec");
  await ev(`[...document.querySelectorAll(".join-card button")].find(b => /Retour/.test(b.textContent)).click(), true`); await sleep(800);
  const j2 = await ev(`location.hash`);
  await ev(`sessionStorage.removeItem("__s4NoWs"), true`);
  check("U30 jonction par lien sans réponse : « Salle QZ7K » + Annuler pendant l'attente, puis « La salle ne répond pas » avec Réessayer / Retour à l'accueil (qui ramène à l'accueil)",
    j0.title === "Salle QZ7K" && j0.spin && j0.cancel.some(t => /Annuler/.test(t)) && /ne répond pas/.test(j1.text || "") && j1.btns.some(t => /Réessayer/.test(t)) && (j2 === "#/" || j2 === ""), JSON.stringify({ j0, j1, j2 }));

  // U31 — session en cours de chargement (réponse /api/me retenue) puis formulaire Club repris du compte (A7)
  const pseudo2 = "s4" + randomBytes(4).toString("hex"), pass2 = randomBytes(9).toString("base64url");
  const tok = await ev(`fetch("/api/auth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pseudo: ${JSON.stringify(pseudo2)}, password: ${JSON.stringify(pass2)} }) }).then(r => r.json()).then(async d => { await fetch("/api/me", { method: "PATCH", headers: { "content-type": "application/json", authorization: "Bearer " + d.token }, body: JSON.stringify({ club: { name: "Labo du Compte", colors: ["#B8FF00", "#0a0a12"], crest: "🧬", formation: "2-2", strategy: "equilibre", squad: [] } }) }); return d.token; })`);
  await ev(`localStorage.setItem("ll.token", JSON.stringify(${JSON.stringify(tok)})), localStorage.setItem("ll.club", JSON.stringify({ name: "Labo Alpha", colors: ["#00f0ff", "#0a0a12"], crest: "🧬", formation: "2-2", strategy: "equilibre" })), true`);
  const held = [];
  const onPaused = raw => { const m = JSON.parse(raw.toString()); if (m.method === "Fetch.requestPaused") held.push(m.params.requestId); };
  ws.on("message", onPaused);
  await cmd("Fetch.enable", { patterns: [{ urlPattern: "*/api/me*", requestStage: "Request" }] });
  await cmd("Page.navigate", { url: `${BASE}/?r=${Date.now()}#/profile` }); await waitFor(`document.readyState === "complete" && !!document.querySelector("header")`); await sleep(1200);
  const sl = await ev(`({ btn: document.querySelector(".user-btn")?.getAttribute("aria-label"), busy: document.querySelector(".user-btn")?.getAttribute("aria-busy"), main: document.querySelector("main")?.innerText.slice(0, 80) })`);
  await shot("s4-session-chargement");
  for (const id of held.splice(0)) await cmd("Fetch.continueRequest", { requestId: id }).catch(() => {});
  await cmd("Fetch.disable"); ws.off("message", onPaused);
  await waitFor(`document.querySelector(".user-btn")?.textContent.includes(${JSON.stringify(pseudo2)})`, 15000);
  check("U31 session en cours de chargement : tant que /api/me n'a pas répondu, « Connexion à votre compte… » (occupé) et « Chargement du profil… », jamais « Connexion » ni « Connectez-vous »",
    sl.btn === "Connexion à votre compte…" && sl.busy === "true" && /Chargement du profil/.test(sl.main) && !/Connectez-vous/.test(sl.main), JSON.stringify(sl));
  await go("#/club"); await waitFor(`document.getElementById("club-name")?.value === "Labo du Compte"`, 15000).catch(() => {});
  const club = await ev(`({ name: document.getElementById("club-name")?.value, swatch: (() => { const s = document.querySelector(".swatch.on"); if (!s) return null; const cs = getComputedStyle(s); return { shadow: cs.boxShadow !== "none", border: cs.borderColor }; })() })`);
  await shot("s4-club-compte");
  check("U31 formulaire Club : reprend le club du compte reçu après l'ouverture (« Labo du Compte », pas « Labo Alpha » local) ; pastille choisie bien visible (anneau)",
    club.name === "Labo du Compte" && club.swatch?.shadow && /255, 255, 255/.test(club.swatch.border), JSON.stringify(club));
  await ev(`localStorage.removeItem("ll.token"), localStorage.removeItem("ll.club"), true`);

  // U32 — sons d'interface (A11) : par le moteur unique, selon le contrôle ; rien en survol avec l'audio réduit
  await go("#/settings"); await waitFor(`!!window.__llAudio`, 15000);
  await ev(`(() => { const a = window.__llAudio; if (a.__s4) return true; const o = a.uiSound.bind(a); window.__s4ui = []; a.uiSound = k => { const r = o(k); window.__s4ui.push([k, r]); return r; }; a.__s4 = 1; return true; })()`);
  await clickSel('[data-name="textScale"] button[aria-checked="false"]'); await sleep(250);
  await clickSel('input[name="colorBlind"]'); await sleep(250); await clickSel('input[name="colorBlind"]'); await sleep(250);
  const uiSettings = await ev(`window.__s4ui`); // la page suivante est rechargée : on garde ce qui a été joué ici
  await go("#/manager"); await sleep(300);
  await ev(`(() => { const a = window.__llAudio; if (a.__s4) return true; const o = a.uiSound.bind(a); window.__s4ui = window.__s4ui || []; a.uiSound = k => { const r = o(k); window.__s4ui.push([k, r]); return r; }; a.__s4 = 1; return true; })()`);
  const box2 = await centerOf(`document.querySelector('[data-flow="instant"]')`);
  await cmd("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 }); await cmd("Input.dispatchMouseEvent", { type: "mouseMoved", x: box2.x, y: box2.y }); await sleep(250);
  await clickSel('.nav-link[href="#/help"]'); await sleep(300);
  const ui = [...uiSettings, ...(await ev(`window.__s4ui`))];
  const kinds = ui.map(x => x[0]);
  check("U32 sons d'interface : bascule (sélecteur, case), survol d'un appel principal, clic (lien) — joués par le moteur audio unique",
    kinds.includes("toggle") && kinds.includes("hover") && kinds.includes("click") && ui.some(x => x[1] === true), JSON.stringify(ui));
  await ev(`localStorage.setItem("ll.settings", JSON.stringify({ reducedAudio: true })), true`); await go("#/manager"); await sleep(300);
  await ev(`(() => { const a = window.__llAudio; window.__s4ui = []; if (!a.__s4) { const o = a.uiSound.bind(a); a.uiSound = k => { const r = o(k); window.__s4ui.push([k, r]); return r; }; a.__s4 = 1; } return true; })()`);
  const box3 = await centerOf(`document.querySelector('[data-flow="instant"]')`); // taille du texte revenue à 100 % : nouvelle position
  await cmd("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 }); await sleep(100); await cmd("Input.dispatchMouseEvent", { type: "mouseMoved", x: box3.x, y: box3.y }); await sleep(250);
  const ui2 = await ev(`window.__s4ui`);
  check("U32 audio réduit : le survol ne joue rien (le moteur le refuse)", ui2.some(x => x[0] === "hover") && ui2.every(x => x[0] !== "hover" || x[1] === false), JSON.stringify(ui2));
  await ev(`localStorage.removeItem("ll.settings"), true`);

  // U33 — commandes de l'Arène dans le hub : clavier et manette ; classement atteignable au clavier (liens)
  await go("#/arena");
  const hub = await ev(`({ rows: document.querySelectorAll(".controls-table tbody tr").length, pad: [...document.querySelectorAll(".controls-table tbody tr td:nth-child(3)")].map(t => t.textContent.trim()).slice(0, 4) })`);
  await shot("s4-arene-commandes");
  check("U33 hub de l'Arène : carte des commandes avec la colonne manette (glyphes) à côté du clavier", hub.rows === 12 && hub.pad[0] === "Stick gauche" && hub.pad.slice(1).every(Boolean), JSON.stringify(hub));
  }
  if (want("stage4") || want("hudhelp")) { // U34 (A7 §5.4) : HUD de l'entraînement guidé, aide des commandes affichée
  // entraînement « Bases » (9 objectifs en bas à gauche) : l'aide des commandes (en haut à gauche) ne recouvre ni le panneau
  // d'entraînement ni la mini-carte, à 1366 × 900 et 1280 × 720
  const boxes = [];
  for (const [w, hgt] of [[1366, 900], [1366, 768], [1280, 720]]) {
    await viewport(w, hgt); await go("#/arena"); await ev(`localStorage.removeItem("ll.settings"), true`);
    await ev(`[...document.querySelectorAll("button")].find(b => b.textContent.includes("Entraînement guidé")).click(), true`);
    await waitFor(`!!document.querySelector(".arena-root canvas") || [...document.querySelectorAll("button")].some(b => b.textContent.includes("Coup d'envoi"))`, 30000);
    await ev(`[...document.querySelectorAll("button")].find(b => b.textContent.includes("Coup d'envoi"))?.click(), true`);
    await waitFor(`!!document.querySelector(".training") && !!document.querySelector(".minimap")`, 90000)
      .catch(async e => { await shot(`s4-hud-aide-absente-${w}`); console.log(await ev(`JSON.stringify({ hash: location.hash, phase: window.__llGame?.room?.phase, help: !!document.querySelector(".hud-help"), tr: !!document.querySelector(".training"), mm: !!document.querySelector(".minimap"), canvas: !!document.querySelector(".arena-root canvas"), latest: !!window.__ll3d?.latest })`)); throw e; });
    // l'aide se masque seule 15 s après le début du match (rendu logiciel lent : souvent déjà fait) : F1 la rouvre
    const helpShown = async () => { if (!(await ev(`!!document.querySelector(".hud-help")`))) { await key("F1", "F1", 112); await waitFor(`!!document.querySelector(".hud-help")`, 10000).catch(() => {}); } };
    await helpShown();
    const MEASURE = `(() => { const r = s => { const e = document.querySelector(s); if (!e) return null; const q = e.getBoundingClientRect(); return { l: q.left, t: q.top, r: q.right, b: q.bottom }; };
      const over = (a, c) => !!a && !!c && a.l < c.r - 1 && c.l < a.r - 1 && a.t < c.b - 1 && c.t < a.b - 1;
      const vis = s => { const e = document.querySelector(s); return !!e && getComputedStyle(e).display !== "none" ? r(s) : null; };
      const help = r(".hud-help"), tr = r(".training"), mm = vis(".minimap"), sb = r(".scorebug--hud"), me = r(".hud-me");
      const he = document.querySelector(".hud-help"), te = document.querySelector(".training");
      return { help, tr, mm, helpTraining: over(help, tr), helpMinimap: over(help, mm), trainingMinimap: over(tr, mm), helpScore: over(help, sb), trainingMe: over(tr, me), inView: !!help && help.b <= innerHeight && tr.t >= 0, goals: document.querySelectorAll(".training .row").length,
        helpCut: !!he && (he.scrollHeight > he.clientHeight + 1 || he.scrollWidth > he.clientWidth + 1), trainingCut: !!te && te.scrollHeight > te.clientHeight + 1, helpH: he ? [he.clientHeight, he.scrollHeight, he.clientWidth, he.scrollWidth] : null }; })()`;
    let b = await ev(MEASURE);
    if (!b.help) { await helpShown(); b = await ev(MEASURE); } // masquée entre-temps (minuterie de 15 s) : rouverte, remesurée
    boxes.push({ size: `${w}x${hgt}`, ...b });
    await shot(`s4-hud-aide-entrainement-${w}x${hgt}`);
    if (await ev(`!!document.querySelector(".arena-root")`)) { await key("Escape", "Escape", 27); await waitFor(`!!document.querySelector(".hud-menu")`, 30000).catch(() => {}); await jsClick(".hud-menu .btn.danger").catch(() => {}); await waitFor(`!document.querySelector(".arena-root")`, 30000).catch(() => {}); }
  }
  check("U34 entraînement guidé (« Bases », 9 objectifs) : l'aide des commandes ne recouvre ni le panneau d'entraînement, ni la mini-carte, ni le bandeau de score, ni le bloc du joueur ; rien n'est coupé (1366 × 900, 1366 × 768 : mini-carte effacée, 1280 × 720)",
    boxes.length === 3 && boxes.every(x => x.help && x.tr && !x.helpTraining && !x.helpMinimap && !x.trainingMinimap && !x.helpScore && !x.trainingMe && x.inView && !x.helpCut && !x.trainingCut), JSON.stringify(boxes.map(x => ({ size: x.size, help: x.help && Math.round(x.help.b), training: x.tr && [Math.round(x.tr.t), Math.round(x.tr.b)], minimap: x.mm && Math.round(x.mm.t), overlaps: [x.helpTraining, x.helpMinimap, x.trainingMinimap, x.helpScore, x.trainingMe], cut: [x.helpCut, x.trainingCut], helpH: x.helpH }))));
  }
  await viewport(1440, 900);
  check("aucune erreur console ni exception", problems.length === 0, problems.slice(0, 3).join(" | "));
} catch (e) {
  check("exécution", false, e.message);
} finally {
  ws.close(); chrome.kill();
  await tick(400); try { rmSync(profile, { recursive: true, force: true }); } catch { /* verrou Windows */ }
}
const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} vérifications réussies`);
process.exit(failed.length ? 1 : 0);
