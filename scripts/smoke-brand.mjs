// Vérification navigateur de la marque (W-061), Chrome sans interface piloté par le protocole DevTools :
//  - JavaScript désactivé : écran d'attente masqué, message « noscript » visible (logo statique + FR/EN) ;
//  - démarrage bloqué (script principal refusé) : l'écran d'attente montre « Recharger la page » après 15 s
//    (animations CSS accélérées × 20 pour ne pas attendre), invisible avant ;
//  - application montée : écran d'attente retiré, html transparent et décor d'ambiance visible (pixels comparés au fond
//    uni), en-tête 44 px (« PRO » agrandi), accueil animé sans filtre CSS, pied de page FR puis EN,
//    « Effets réduits » et mouvement réduit du système (logo fixe), animation d'accueil terminée au bout de 7,2 s
//    (fil principal au repos ensuite : temps de tâches, recalculs de style et mises en page mesurés), aucun
//    identifiant en double, 390 px sans débordement, aperçus de partage (og:url / og:image absolus avec PUBLIC_URL,
//    relatifs sinon ; en-tête Host forgé jamais recopié), aucune erreur console.
// Usage : node scripts/smoke-brand.mjs [url=SMOKE_URL|http://localhost:8791] [dossier=smoke-out]
//         (serveur de test : PORT=<port> [PUBLIC_URL=http://localhost:<port>] node scripts/test-server.mjs, après
//         npm run build ; passer la même PUBLIC_URL au script pour vérifier les adresses absolues)
import { spawn } from "node:child_process";
import http from "node:http";
import { mkdirSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import WebSocket from "ws";

const BASE = (process.argv[2] || process.env.SMOKE_URL || "http://localhost:8791").replace(/\/$/, "");
const OUT = process.argv[3] || "smoke-out";
mkdirSync(OUT, { recursive: true });
const exe = [process.env.CHROME, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"].filter(Boolean).find(p => existsSync(p));
if (!exe) { console.error("Aucun navigateur Chrome/Edge trouvé."); process.exit(2); }
// SMOKE_SLOW (défaut 1) : facteur unique des attentes, comme les autres scripts smoke (rendu logiciel lent).
const SLOW = Math.max(0.1, Number(process.env.SMOKE_SLOW) || 1);
const waitMs = ms => ms * SLOW;
const sleep = ms => new Promise(r => setTimeout(r, waitMs(ms)));
const tick = ms => new Promise(r => setTimeout(r, ms)); // cadence de sondage : non multipliée volontairement
const PAGELOAD = 60000;
const port = 10600 + Math.floor(Math.random() * 300);
const profile = path.join(tmpdir(), "pss-smoke-brand-" + Date.now());
const chrome = spawn(exe, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--hide-scrollbars", "--force-color-profile=srgb", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--no-first-run", "about:blank"], { stdio: "ignore" });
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
});
const cmd = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, m => (m.error ? rej(new Error(`${method}: ${m.error.message}`)) : res(m.result))); ws.send(JSON.stringify({ id, method, params })); });
const ev = async expr => { const r = await cmd("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
const waitFor = async (expr, ms = PAGELOAD) => { const t0 = Date.now(); while (Date.now() - t0 < waitMs(ms)) { try { if (await ev(expr)) return true; } catch { /* navigation */ } await tick(150); } throw new Error("délai dépassé : " + expr); };
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? "OK  " : "ÉCHEC"} ${name}${detail ? " — " + detail : ""}`); };
const jpeg = async (name, clip) => {
  const { data } = await cmd("Page.captureScreenshot", { format: "jpeg", quality: 75, ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
  writeFileSync(path.join(OUT, name), Buffer.from(data, "base64"));
};
// capture agrandie au pixel près (sans lissage) : lisibilité réelle à l'écran 1×
const zoomShot = async (name, clip, k) => {
  const { data } = await cmd("Page.captureScreenshot", { format: "png", clip: { ...clip, scale: 1 } });
  const out = await ev(`(async () => { const img = new Image(); img.src = "data:image/png;base64,${data}"; await img.decode();
    const c = document.createElement("canvas"); c.width = img.width * ${k}; c.height = img.height * ${k}; const g = c.getContext("2d");
    g.imageSmoothingEnabled = false; g.drawImage(img, 0, 0, c.width, c.height); return c.toDataURL("image/jpeg", 0.8).split(",")[1]; })()`);
  writeFileSync(path.join(OUT, name), Buffer.from(out, "base64"));
};
const pixels = async pts => {
  const { data } = await cmd("Page.captureScreenshot", { format: "png" });
  return ev(`(async () => { const img = new Image(); img.src = "data:image/png;base64,${data}"; await img.decode();
    const c = document.createElement("canvas"); c.width = img.width; c.height = img.height; const g = c.getContext("2d"); g.drawImage(img, 0, 0);
    return ${JSON.stringify(pts)}.map(([x, y]) => [...g.getImageData(x, y, 1, 1).data].slice(0, 3)); })()`);
};
const viewport = (width, height, mobile = false) => cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
let loads = 0; // paramètre de requête différent à chaque ouverture : vrai chargement (pas une simple navigation d'ancre)
const open = async (hash = "#/", { mounted = true } = {}) => {
  await cmd("Page.navigate", { url: `${BASE}/?v=${++loads}${hash}` });
  if (mounted) await waitFor(`!!document.querySelector(".header .brand svg") && !document.querySelector(".pss-splash")`);
  else await sleep(1500);
};

try {
  await cmd("Page.enable"); await cmd("Runtime.enable"); await cmd("Network.enable"); await cmd("Animation.enable");
  await viewport(1366, 860);

  // 1. JavaScript désactivé
  await cmd("Emulation.setScriptExecutionDisabled", { value: true });
  await open("#/", { mounted: false });
  await waitFor(`document.querySelector(".pss-noscript img")?.complete === true`, 15000).catch(() => {});
  const ns = await ev(`(() => { const s = document.querySelector(".pss-splash"), n = document.querySelector(".pss-noscript"), p = n?.querySelector("p");
    const r = p?.getBoundingClientRect(), top = r && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return { splash: s && getComputedStyle(s).display, box: !!n, text: n?.innerText || "", onTop: !!(top && n.contains(top)), img: n?.querySelector("img")?.naturalWidth || 0 }; })()`);
  check("sans JavaScript : écran d'attente masqué", ns.splash === "none", `display ${ns.splash}`);
  check("sans JavaScript : message visible (au premier plan), FR et EN", ns.box && ns.onTop && /a besoin de JavaScript/.test(ns.text) && /needs JavaScript/.test(ns.text), ns.text.replace(/\s+/g, " ").slice(0, 120));
  check("sans JavaScript : logo statique chargé", ns.img > 0, `largeur naturelle ${ns.img}`);
  await jpeg("brand-1-noscript.jpg");
  await cmd("Emulation.setScriptExecutionDisabled", { value: false });

  // 2. Démarrage bloqué : le lien de rechargement n'apparaît qu'après 15 s (animations accélérées × 20)
  await cmd("Network.setBlockedURLs", { urls: ["*/assets/index-*.js", "*/src/main.jsx"] });
  await open("#/", { mounted: false });
  const lateEarly = await ev(`(() => { const p = document.querySelector(".pss-late"); const cs = p && getComputedStyle(p); return p ? { vis: cs.visibility, op: +cs.opacity } : null; })()`);
  check("démarrage bloqué : lien de secours invisible au début", lateEarly && lateEarly.vis === "hidden" && lateEarly.op < 0.1, JSON.stringify(lateEarly));
  await cmd("Animation.setPlaybackRate", { playbackRate: 20 }); // le délai de 15 s s'écoule en < 1 s
  await waitFor(`(() => { const p = document.querySelector(".pss-late"); const cs = p && getComputedStyle(p); return cs && cs.visibility === "visible" && +cs.opacity > 0.99; })()`, 8000).catch(() => {});
  const late = await ev(`(() => { const p = document.querySelector(".pss-late"); const cs = getComputedStyle(p); const a = p.querySelector("a");
    return { vis: cs.visibility, op: +cs.opacity, text: p.innerText.replace(/\\s+/g, " "), href: a?.href, splash: !!document.querySelector(".pss-splash") }; })()`);
  check("démarrage bloqué : « Recharger la page » visible après 15 s (FR, EN), écran d'attente toujours là", late.vis === "visible" && late.op > 0.99 && /Recharger la page/.test(late.text) && /Reload the page/.test(late.text) && late.splash, `${late.text} → ${late.href}`);
  await jpeg("brand-2-demarrage-bloque.jpg");
  await cmd("Animation.setPlaybackRate", { playbackRate: 1 });
  await cmd("Network.setBlockedURLs", { urls: [] });

  // 3. Application montée : fond d'ambiance, en-tête, accueil
  await open("#/");
  await sleep(800);
  const bg = await ev(`({ html: getComputedStyle(document.documentElement).backgroundColor, before: getComputedStyle(document.body, "::before").backgroundImage.slice(0, 40), splash: !!document.querySelector(".pss-splash") })`);
  check("écran d'attente retiré au montage", !bg.splash);
  check("html sans fond (transparent) : le fond passe au canevas", /rgba\(0, 0, 0, 0\)|transparent/.test(bg.html), bg.html);
  const pts = [[1360, 300], [1300, 120], [30, 700], [683, 855]];
  const px = await pixels(pts);
  const off = px.map(([r, g, b]) => Math.max(Math.abs(r - 5), Math.abs(g - 5), Math.abs(b - 8)));
  check("décor d'ambiance visible (lueurs/grille ≠ fond uni #050508)", off.filter(d => d >= 3).length >= 2, px.map(p => p.join(",")).join(" | "));
  await jpeg("brand-3-accueil-bureau.jpg");
  const head = await ev(`(() => { const f = document.querySelector(".header .brand .pss-logo--full"), m = document.querySelector(".header .brand .pss-logo--mark"); const r = f.getBoundingClientRect();
    return { h: r.height, w: r.width, x: r.x, y: r.y, fullShown: getComputedStyle(f).display !== "none", markShown: getComputedStyle(m).display !== "none", label: f.parentElement.getAttribute("aria-label") }; })()`);
  check("en-tête : logo complet 44 px, marque seule masquée, nom accessible", Math.round(head.h) === 44 && head.fullShown && !head.markShown && head.label === "Pro Scientific Soccer", `${head.w.toFixed(0)}×${head.h.toFixed(0)} px`);
  await zoomShot("brand-4-entete-44px-x4.jpg", { x: Math.max(0, head.x - 8), y: Math.max(0, head.y - 6), width: head.w + 16, height: head.h + 12 }, 4);
  const hero = await ev(`(() => { const s = document.querySelector(".hero-logo svg"); return { anim: s.classList.contains("pss-anim"), motion: !!s.querySelector("animateMotion"), filter: getComputedStyle(s).filter, label: s.getAttribute("aria-label") }; })()`);
  check("accueil : logo animé, sans filtre CSS", hero.anim && hero.motion && hero.filter === "none" && hero.label === "Pro Scientific Soccer", `filter ${hero.filter}`);
  const foot = await ev(`document.querySelector(".footer").innerText`);
  // texte de marque en tête du pied de page ; la version et les liens légaux le suivent (W-064)
  check("pied de page FR", foot.startsWith("Pro Scientific Soccer (anciennement Lab League) · Là où la science rencontre le football · Aucune donnée d'identité demandée"), foot);
  for (const hash of ["#/", "#/roster", "#/help", "#/leaderboard"]) {
    await ev(`location.hash = "${hash}"; true`); await sleep(700);
    const dup = await ev(`(() => { const ids = [...document.querySelectorAll("[id]")].map(e => e.id); return ids.filter((x, i) => ids.indexOf(x) !== i); })()`);
    check(`identifiants uniques ${hash}`, dup.length === 0, dup.slice(0, 5).join(", "));
  }

  // 3 bis. Animation d'entrée du logo (7,2 s) puis repos. Mesures du protocole DevTools sur 3 s pendant l'animation,
  // puis sur 3 s une fois celle-ci terminée : part du temps occupée par les tâches du fil principal, nombre de
  // recalculs de style et de mises en page (une animation SVG sans fin les relance à chaque image).
  await cmd("Performance.enable");
  const metrics = async () => Object.fromEntries((await cmd("Performance.getMetrics")).metrics.map(m => [m.name, m.value]));
  const window3s = async () => {
    const a = await metrics(); await tick(3000); const b = await metrics(), wall = b.Timestamp - a.Timestamp;
    return { busy: (b.TaskDuration - a.TaskDuration) / wall, style: b.RecalcStyleCount - a.RecalcStyleCount, layout: b.LayoutCount - a.LayoutCount, wall };
  };
  const fmtW = w => `${(w.busy * 100).toFixed(1)} % occupé, ${w.style} recalculs de style, ${w.layout} mises en page en ${w.wall.toFixed(1)} s`;
  await open("#/");
  const mountedAt = Date.now();
  const during = await window3s();
  await tick(Math.max(0, mountedAt + 8500 - Date.now()));
  const rest = await window3s();
  const running = await ev(`document.getAnimations().filter(a => a.playState === "running" && a.effect?.target?.closest?.(".hero-logo")).length`);
  check("accueil : animation d'entrée puis logo au repos (fil principal libre)", running === 0 && rest.busy < 0.1 && rest.layout <= 3 && rest.style <= 12,
    `pendant : ${fmtW(during)} | après 8,5 s : ${fmtW(rest)} | animations CSS du logo en cours : ${running}`);

  // 4. Anglais, « Effets réduits », mouvement réduit du système
  await ev(`localStorage.setItem("ll.lang", "en"); true`);
  await open("#/");
  const footEn = await ev(`document.querySelector(".footer").innerText`);
  check("pied de page EN", footEn.startsWith("Pro Scientific Soccer (formerly Lab League) · Where science meets football · No identity data requested"), footEn);
  await ev(`localStorage.removeItem("ll.lang"); localStorage.setItem("ll.settings", JSON.stringify({ reducedFx: true })); true`);
  await open("#/");
  check("« Effets réduits » : logo d'accueil fixe", await ev(`!document.querySelector(".hero-logo svg").classList.contains("pss-anim") && !document.querySelector(".hero-logo animateMotion")`));
  await ev(`localStorage.removeItem("ll.settings"); true`);
  await cmd("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await open("#/");
  check("mouvement réduit du système : logo d'accueil fixe", await ev(`!document.querySelector(".hero-logo svg").classList.contains("pss-anim")`));
  await cmd("Emulation.setEmulatedMedia", { features: [] });

  // 5. Téléphone 390 px : marque seule, aucun débordement horizontal
  await viewport(390, 844, true);
  await open("#/");
  const mob = await ev(`({ mark: getComputedStyle(document.querySelector(".header .brand .pss-logo--mark")).display !== "none", full: getComputedStyle(document.querySelector(".header .brand .pss-logo--full")).display !== "none", over: document.documentElement.scrollWidth - innerWidth })`);
  check("390 px : marque seule dans l'en-tête, sans débordement", mob.mark && !mob.full && mob.over <= 0, `débordement ${mob.over} px`);
  await jpeg("brand-5-mobile-390.jpg");
  await viewport(1366, 860);

  // 6. Aperçus de partage : og:url et og:image absolus (PUBLIC_URL du serveur, passée aussi à ce script) ou relatifs ;
  // un en-tête Host forgé n'est jamais recopié dans la page
  const pub = process.env.PUBLIC_URL ? new URL(process.env.PUBLIC_URL).origin : "";
  const ogOf = text => [text.match(/property="og:url" content="([^"]*)"/)?.[1], text.match(/property="og:image" content="([^"]*)"/)?.[1]];
  const og = ogOf(await (await fetch(BASE + "/")).text());
  check(pub ? "og:url et og:image absolus (PUBLIC_URL)" : "og:url et og:image relatifs (PUBLIC_URL non défini)", og[0] === pub + "/" && og[1] === pub + "/og-image.png", og.join(" "));
  const forged = await new Promise((resolve, reject) => {
    const u = new URL(BASE + "/manager/play");
    http.get({ host: u.hostname, port: u.port, path: u.pathname, headers: { host: "evil.example" } }, r => {
      let b = ""; r.setEncoding("utf8"); r.on("data", c => { b += c; }); r.on("end", () => resolve(b));
    }).on("error", reject);
  });
  check("en-tête Host forgé jamais recopié dans la page", !forged.includes("evil.example") && ogOf(forged)[0] === og[0], ogOf(forged).join(" "));
  const img = await fetch(new URL(og[1], BASE));
  check("og:image servie (PNG)", img.status === 200 && /image\/png/.test(img.headers.get("content-type") || ""), `${img.status} ${img.headers.get("content-type")}`);

  check("aucune erreur console ni exception", problems.length === 0, problems.slice(0, 3).join(" | "));
} catch (e) {
  check("déroulement du script", false, e.message);
} finally {
  writeFileSync(path.join(OUT, "smoke-brand.json"), JSON.stringify({ base: BASE, date: new Date().toISOString(), results }, null, 1));
  ws.close(); chrome.kill(); await tick(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* profil verrouillé : sans gravité */ }
}
const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} vérifications réussies`);
process.exit(failed.length ? 1 : 0);
