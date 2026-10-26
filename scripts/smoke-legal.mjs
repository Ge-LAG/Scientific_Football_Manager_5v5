// Vérification navigateur des pages légales (W-064 A5) : Chrome/Edge sans interface, protocole DevTools.
//  - pied de page : liens « Mentions légales », « Confidentialité », « Licences » (FR puis EN) ;
//  - Mentions légales : brouillon, éléments « À compléter » visibles, onglets ;
//  - Confidentialité : durées annoncées = celles du serveur (/api/legal), polices annoncées selon ce que la page a
//    vraiment chargé, sommaire qui fait défiler la page sans changer de route ;
//  - Licences : une ligne par page source du registre CC0 (src/audio/assets/CREDITS.json), polices, bibliothèques MIT,
//    registre complet (LICENCES.md) dépliable ;
//  - anglais ; 390 px sans débordement horizontal ; ressources tierces chargées ; aucune erreur console.
// Usage : node scripts/smoke-legal.mjs [url=SMOKE_URL|http://localhost:8791 (serveur de test ; jamais la recette 8787)] [dossier=smoke-out/legal]
//         (après npm run build ; serveur jetable : PORT=<port> node scripts/test-server.mjs, ou scripts/ci-local.mjs)
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE = (process.argv[2] || process.env.SMOKE_URL || "http://localhost:8791").replace(/\/$/, "");
const OUT = process.argv[3] || "smoke-out/legal";
mkdirSync(OUT, { recursive: true });
const exe = [process.env.CHROME, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"].filter(Boolean).find(p => existsSync(p));
if (!exe) { console.error("Aucun navigateur Chrome/Edge trouvé (variable CHROME)."); process.exit(2); }
// SMOKE_SLOW (défaut 1) : un seul facteur qui multiplie toutes les attentes (waitFor et sleep), comme les autres scripts.
const SLOW = Math.max(0.1, Number(process.env.SMOKE_SLOW) || 1);
const waitMs = ms => ms * SLOW;
const sleep = ms => new Promise(r => setTimeout(r, waitMs(ms)));
const tick = ms => new Promise(r => setTimeout(r, ms)); // cadence de sondage : non multipliée volontairement
const PAGELOAD = 60000;
if (SLOW !== 1) console.log(`SMOKE_SLOW ×${SLOW} : toutes les attentes sont multipliées.`);

// Œuvres attendues (une ligne par page source des sons publiés) : lues dans le registre du dépôt
const credits = JSON.parse(readFileSync(path.join(ROOT, "src/audio/assets/CREDITS.json"), "utf8"));
const expectedWorks = new Set(Object.values(credits.ids).flat().map(f => f.source)).size;

const port = 10900 + Math.floor(Math.random() * 300);
const profile = path.join(tmpdir(), "pss-smoke-legal-" + Date.now());
const chrome = spawn(exe, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--window-size=1366,900", "--hide-scrollbars", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--no-first-run", "about:blank"], { stdio: "ignore" });
let target = null;
for (let i = 0; i < 80 && !target; i++) { try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === "page"); } catch { /* démarrage */ } if (!target) await tick(250); }
if (!target) { chrome.kill(); console.error("DevTools injoignable"); process.exit(2); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise(r => ws.once("open", r));
let seq = 0; const pending = new Map(), problems = [], requests = new Set();
ws.on("message", raw => {
  const m = JSON.parse(raw.toString());
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === "Runtime.exceptionThrown") problems.push("exception : " + String(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).slice(0, 200));
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") problems.push("console : " + m.params.args.map(a => a.value ?? a.description).join(" ").slice(0, 200));
  if (m.method === "Network.requestWillBeSent") requests.add(m.params.request.url);
});
const cmd = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, m => (m.error ? rej(new Error(`${method}: ${m.error.message}`)) : res(m.result))); ws.send(JSON.stringify({ id, method, params })); });
const ev = async expr => { const r = await cmd("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
const waitFor = async (expr, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < waitMs(ms)) { try { if (await ev(expr)) return true; } catch { /* navigation en cours */ } await tick(150); } throw new Error("délai dépassé : " + expr); };
const jpeg = async name => { const { data } = await cmd("Page.captureScreenshot", { format: "jpeg", quality: 72 }); writeFileSync(path.join(OUT, name + ".jpg"), Buffer.from(data, "base64")); console.log("📸", name); };
const viewport = (width, height, mobile = false) => cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
// lien du pied de page ou onglet, par son texte exact (vrai clic : changement d'ancre, route, module chargé à la demande)
const clickLink = (scope, label) => ev(`(() => { const a = [...document.querySelectorAll(${JSON.stringify(scope)})].find(a => a.textContent.trim() === ${JSON.stringify(label)}); if (!a) return false; a.click(); return true; })()`);
const h1Is = title => `document.querySelector(".legal-doc h1")?.textContent === ${JSON.stringify(title)}`;
const bodyText = () => ev(`document.body.innerText`);

const results = [];
const step = async (name, fn) => { try { const info = await fn(); results.push(["✔", name + (info ? ` — ${info}` : "")]); } catch (e) { results.push(["✖", name + " — " + e.message]); } };

try {
  await cmd("Page.enable"); await cmd("Runtime.enable"); await cmd("Network.enable");
  await viewport(1366, 900);

  await step("Pied de page (FR) : liens Mentions légales, Confidentialité, Licences", async () => {
    await cmd("Page.navigate", { url: `${BASE}/?v=1#/` });
    await waitFor(`document.querySelectorAll(".footer-links a").length === 3`, PAGELOAD);
    const links = await ev(`[...document.querySelectorAll(".footer-links a")].map(a => a.getAttribute("href") + " " + a.textContent)`);
    const want = ["#/legal/notice Mentions légales", "#/legal/privacy Confidentialité", "#/legal/licences Licences"];
    if (JSON.stringify(links) !== JSON.stringify(want)) throw new Error(JSON.stringify(links));
    return links.map(l => l.split(" ").slice(1).join(" ")).join(" · ");
  });

  await step("Mentions légales (FR) : brouillon, éléments « À compléter » signalés, onglets", async () => {
    if (!(await clickLink(".footer-links a", "Mentions légales"))) throw new Error("lien absent");
    await waitFor(h1Is("Mentions légales"), PAGELOAD);
    const s = await ev(`({ hash: location.hash, todo: document.querySelectorAll(".legal-todo").length, first: document.querySelector(".legal-todo")?.textContent, draft: !!document.querySelector(".legal-draft"), current: document.querySelector('.legal-tabs a[aria-current="page"]')?.textContent, color: getComputedStyle(document.querySelector(".legal-todo")).color })`);
    if (s.hash !== "#/legal/notice") throw new Error(`ancre ${s.hash}`);
    if (!s.draft || s.todo < 5 || !/^\[À compléter : /.test(s.first || "")) throw new Error(JSON.stringify(s));
    if (s.current !== "Mentions légales") throw new Error(`onglet courant ${s.current}`);
    await jpeg("legal-1-mentions-fr");
    return `${s.todo} éléments à compléter (ex. ${s.first}), couleur ${s.color}`;
  });

  await step("Confidentialité (FR) : durées = serveur (/api/legal), polices selon la page, sommaire sans changer de route", async () => {
    if (!(await clickLink(".legal-tabs a", "Confidentialité"))) throw new Error("onglet absent");
    await waitFor(h1Is("Confidentialité"));
    const r = await ev(`fetch("/api/legal").then(r => r.json()).then(d => d.retention)`);
    await waitFor(`document.body.innerText.includes("copies des ${r.backupDays} derniers jours")`);
    const t = await bodyText();
    for (const want of [`Au plus ${r.sessionDays} jours après la dernière utilisation`, `${r.historyMax} derniers matchs`, `copies des ${r.backupDays} derniers jours`]) if (!t.includes(want)) throw new Error(`absent : « ${want} »`);
    const f = await ev(`({ google: !!document.querySelector('link[href*="fonts.googleapis.com"], link[href*="fonts.gstatic.com"]'), variant: document.querySelector('[data-variant^="fonts:"]')?.dataset.variant })`);
    if (f.variant !== (f.google ? "fonts:google" : "fonts:local")) throw new Error(`polices : ${JSON.stringify(f)}`);
    const keys = await ev(`[...document.querySelectorAll("#legal-privacy-storage code")].map(c => c.textContent)`);
    for (const k of ["ll.token", "ll.settings", "ll.guestId", "ll.lastRoom"]) if (!keys.includes(k)) throw new Error(`clé ${k} non listée`);
    // sommaire : défile jusqu'à la section sans toucher à l'ancre (routeur par ancre)
    await ev(`[...document.querySelectorAll(".legal-toclink")].find(b => b.textContent === "Vos droits").click()`);
    await waitFor(`(() => { const r = document.getElementById("legal-privacy-rights").getBoundingClientRect(); return r.top >= -2 && r.top < innerHeight / 2; })()`, 5000);
    const hash = await ev(`location.hash`);
    if (hash !== "#/legal/privacy") throw new Error(`le sommaire a changé l'ancre : ${hash}`);
    await jpeg("legal-2-confidentialite-fr");
    await ev(`scrollTo(0, 0)`);
    return `sessions ${r.sessionDays} j, copies ${r.backupDays} j, migration ${r.migrationBackupDays} j ; polices ${f.variant}`;
  });

  await step("Licences (FR) : une ligne par source CC0, polices, bibliothèques MIT, registre complet dépliable", async () => {
    if (!(await clickLink(".legal-tabs a", "Licences"))) throw new Error("onglet absent");
    await waitFor(h1Is("Licences"));
    const s = await ev(`({ audio: document.querySelectorAll(".legal-audio tbody tr").length, fonts: document.querySelectorAll(".legal-fonts tbody tr").length, software: [...document.querySelectorAll(".legal-software tbody tr td:first-child")].map(td => td.textContent), held: /bed_1|roar_1|roar_2/.test(document.querySelector(".legal-audio").innerText), draft: !!document.querySelector(".legal-draft") })`);
    if (s.audio !== expectedWorks) throw new Error(`${s.audio} lignes de sons, ${expectedWorks} attendues`);
    if (s.held) throw new Error("un enregistrement retenu (non publié) apparaît dans les sons du jeu");
    if (s.fonts < 1) throw new Error("aucune police");
    for (const n of ["React", "three.js", "ws"]) if (!s.software.includes(n)) throw new Error(`bibliothèque ${n} absente`);
    if (s.draft) throw new Error("bandeau Brouillon sur la page Licences");
    await ev(`document.querySelector(".legal-register summary").click(); document.querySelector(".legal-mit summary").click()`);
    await waitFor(`document.querySelector(".legal-register").open && document.querySelectorAll(".legal-register h3, .legal-register h4, .legal-register h5").length >= 4`, 5000);
    const mit = await ev(`document.querySelector(".legal-mit pre").innerText`);
    if (!/^MIT License/.test(mit) || !/three\.js authors/.test(mit)) throw new Error("texte MIT incomplet");
    await jpeg("legal-3-licences-fr");
    return `${s.audio} œuvres sonores, ${s.fonts} polices, ${s.software.length} bibliothèques`;
  });

  await step("Anglais : pied de page, titres, « To be completed »", async () => {
    await ev(`(() => { const s = document.querySelector(".header select"); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set; set.call(s, "en"); s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
    await waitFor(h1Is("Licences") + ` && document.querySelector(".footer-links a")?.textContent === "Legal notice"`);
    const links = await ev(`[...document.querySelectorAll(".footer-links a")].map(a => a.textContent)`);
    if (links.join("|") !== "Legal notice|Privacy|Licences") throw new Error(links.join("|"));
    if (!(await clickLink(".footer-links a", "Legal notice"))) throw new Error("lien absent");
    await waitFor(h1Is("Legal notice"));
    const first = await ev(`document.querySelector(".legal-todo")?.textContent`);
    if (!/^\[To be completed: /.test(first || "")) throw new Error(`« ${first} »`);
    await clickLink(".legal-tabs a", "Privacy");
    await waitFor(h1Is("Privacy"));
    const t = await bodyText();
    if (!/At most \d+ days after it was last used/.test(t) || /Conservation|Données traitées/.test(t)) throw new Error("page Confidentialité non traduite");
    await jpeg("legal-4-privacy-en");
    return `${links.join(" · ")} ; ${first}`;
  });

  await step("390 px : aucune page légale ne déborde (tableaux larges défilants dans leur cadre)", async () => {
    await viewport(390, 844, true);
    const over = [];
    for (const doc of ["notice", "privacy", "licences"]) {
      await ev(`location.hash = "#/legal/${doc}"`);
      await waitFor(`document.querySelector('.legal-tabs a[aria-current="page"]')?.getAttribute("href") === "#/legal/${doc}"`);
      await sleep(300);
      const o = await ev(`document.documentElement.scrollWidth - innerWidth`);
      if (o > 1) over.push(`${doc} : ${o} px`);
      if (doc === "privacy") {
        const wide = await ev(`(() => { const w = document.querySelector(".legal-wide")?.parentElement; return w ? { scroll: w.scrollWidth, box: w.clientWidth } : null; })()`);
        if (!wide || wide.scroll <= wide.box) over.push(`tableau large non défilant ${JSON.stringify(wide)}`);
        await jpeg("legal-5-privacy-390");
      }
    }
    await viewport(1366, 900);
    if (over.length) throw new Error(over.join(" ; "));
    return "notice, privacy, licences";
  });

  await step("Ressources tierces : aucune hors polices Google (auto-hébergement en cours, W-062)", async () => {
    const own = new URL(BASE).host;
    const third = [...requests].filter(u => /^https?:/.test(u)).map(u => new URL(u)).filter(u => u.host !== own);
    const fonts = third.filter(u => /^fonts\.(googleapis|gstatic)\.com$/.test(u.host));
    const other = third.filter(u => !fonts.includes(u));
    if (other.length) throw new Error([...new Set(other.map(u => u.host))].join(", "));
    return fonts.length ? `polices Google chargées (${[...new Set(fonts.map(u => u.host))].join(", ")}) : la page Confidentialité le dit` : "aucune";
  });

  await step("Aucune erreur dans la console ni exception", async () => {
    if (problems.length) throw new Error([...new Set(problems)].slice(0, 5).join(" | "));
  });
} finally {
  console.log("\n" + results.map(r => r.join(" ")).join("\n"));
  ws.close(); chrome.kill();
  setTimeout(() => { try { rmSync(profile, { recursive: true, force: true }); } catch { /* verrouillé */ } }, 300);
}
process.exitCode = results.some(r => r[0] === "✖") || !results.length ? 1 : 0;
