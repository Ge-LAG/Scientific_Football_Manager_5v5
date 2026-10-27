// W-062 A5 : cartes de scientifique façon « carte de foot » — modèle pur (affinité, poste, archétype, emblème, 6
// caractéristiques, gardien → Réflexes, power-ups emportés), portraits 3D en cache (clé, mémoire, stockage persistant,
// file de rendu en série, repli sans WebGL), rendu réel des cartes (Vite + react-dom/server) en S / M / L, FR / EN,
// états (sélectionnée, prise, la mienne), verso, et leur emploi : scientifiques, fiche, homme du match du rapport.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { PLAYERS, getPlayer, withStats, defaultLoadout, sanitizeLoadout } from "../shared/data/content.js";
import { roleFit, archetypeOf } from "../shared/data/profileText.js";
import { defaultAppearance } from "../shared/data/appearance.js";
import { STAT_KEYS } from "../shared/data/stats.js";
import { ManagerEngine } from "../shared/manager/engine.js";
import { cardInfo, cardStats, domainIcon, archetypeIcon, ARCHETYPE_ICON, sanitizeFoil, sizeOf, FOILS } from "../src/ui/cardModel.js";
import { headshotKey, createHeadshotCache, HEADSHOT_VERSION, createWorkerEngine, loadHeadshotEngine, workerHeadshotsPossible } from "../src/ui/headshot.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const cacheDir = mkdtempSync(path.join(tmpdir(), "pss-vite-cards-"));
let vite, App, SC, I, I18nProvider, SessionProvider, GameProvider, ToastProvider, RV;
const store = new Map();
const storage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear(), key: i => [...store.keys()][i] ?? null, get length() { return store.size; } };
Object.assign(globalThis, {
  window: globalThis, localStorage: storage, sessionStorage: storage, addEventListener() {}, removeEventListener() {},
  location: { hash: "#/", href: "http://localhost/#/", protocol: "http:", host: "localhost", origin: "http://localhost", pathname: "/" },
  matchMedia: q => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }),
});
const EMOJI = /\p{Extended_Pictographic}/u;
const textOf = s => s.replace(/<[^>]+>/g, "");
const seed = (o = {}) => { store.clear(); for (const [k, v] of Object.entries(o)) store.set(k, typeof v === "string" ? v : JSON.stringify(v)); };
const wrap = el => renderToStaticMarkup(h(SessionProvider, null, h(I18nProvider, null, h(ToastProvider, null, h(GameProvider, { navigate() {} }, el)))));
const card = (props, s = {}) => { seed(s); return wrap(h(SC.ScientistCard, props)); };
const page = (hash, s = {}) => { seed(s); location.hash = hash; return renderToStaticMarkup(h(App)); };
const mainOf = out => out.match(/<main[^>]*>([\s\S]*)<\/main>/)[1];
const cards = out => [...out.matchAll(/<div class="sc sc--([SML])([^"]*)" data-foil="([a-z]+)" data-char="([a-z]+)"/g)].map(m => ({ size: m[1], cls: m[2], foil: m[3], id: m[4] }));

before(async () => {
  vite = await createServer({ root: ROOT, configFile: false, cacheDir, logLevel: "error", appType: "custom", server: { middlewareMode: true, hmr: false, watch: null, ws: false }, optimizeDeps: { noDiscovery: true, include: [] } });
  App = (await vite.ssrLoadModule("/src/App.jsx")).default;
  SC = await vite.ssrLoadModule("/src/ui/ScientistCard.jsx");
  I = await vite.ssrLoadModule("/src/ui/icons.jsx");
  RV = await vite.ssrLoadModule("/src/pages/manager/ReportView.jsx");
  ({ I18nProvider } = await vite.ssrLoadModule("/src/i18n/index.jsx"));
  ({ SessionProvider } = await vite.ssrLoadModule("/src/store/session.jsx"));
  ({ GameProvider } = await vite.ssrLoadModule("/src/game/GameProvider.jsx"));
  ({ ToastProvider } = await vite.ssrLoadModule("/src/ui/components.jsx"));
});
after(async () => { await vite?.close(); rmSync(cacheDir, { recursive: true, force: true }); });

// ── modèle pur ──
test("modèle de carte : affinité au meilleur poste (pas de note globale), archétype, emblème, 6 caractéristiques, 2 power-ups", () => {
  for (const p of PLAYERS) {
    const info = cardInfo(p, undefined);
    const fit = roleFit(p.attributs)[0];
    assert.deepEqual(info.fit, { role: fit.role, pct: fit.pct }, p.id);
    assert.equal(info.keeper, fit.role === "gk", p.id);
    assert.equal(info.archetype.id, archetypeOf(p.attributs).id, p.id);
    assert.equal(info.archetypeIcon, ARCHETYPE_ICON[info.archetype.id], p.id);
    assert.equal(info.stats.length, 6, p.id);
    for (const s of info.stats) assert.equal(s.value, Math.round(p.attributs[s.attr]), `${p.id} ${s.attr}`);
    assert.deepEqual(info.pus.map(u => u.id), defaultLoadout(p.id), `${p.id} : power-ups par défaut`);
    assert.equal(info.custom, false);
  }
  // codes : VIT FIN DRI VIS TAC FOR ; le gardien remplace la Force par les Réflexes
  assert.deepEqual(cardStats(getPlayer("roland"), false).map(s => s.code), ["vit", "fin", "dri", "vis", "tac", "for"]);
  const gk = cardInfo(getPlayer("djilani"));
  assert.equal(gk.keeper, true);
  assert.deepEqual(gk.stats.map(s => s.code), ["vit", "fin", "dri", "vis", "tac", "ref"]);
  assert.equal(gk.stats[5].attr, "Réflexes"); assert.equal(gk.stats[5].value, getPlayer("djilani").attributs["Réflexes"]);
  // répartition personnalisée : valeurs du manager, marqueur ; power-ups choisis (sanitizeLoadout)
  const custom = { ...getPlayer("loic").attributs, Finition: 95, Tacle: getPlayer("loic").attributs.Tacle - (95 - getPlayer("loic").attributs.Finition) };
  const mine = withStats(getPlayer("loic"), custom);
  assert.ok(mine.custom, "répartition valide (même budget)");
  const ci = cardInfo(mine, [getPlayer("loic").powerUps[3].id, getPlayer("loic").powerUps[2].id]);
  assert.equal(ci.custom, true); assert.equal(ci.stats[1].value, 95);
  assert.deepEqual(ci.pus.map(u => u.id), sanitizeLoadout("loic", [getPlayer("loic").powerUps[3].id, getPlayer("loic").powerUps[2].id]));
  // icônes : toutes définies (SVG, plus d'emoji), emblèmes par premier mot du domaine
  for (const icon of [...Object.values(ARCHETYPE_ICON), ...PLAYERS.map(p => domainIcon(p.domaine)), archetypeIcon("inconnu"), domainIcon("??")]) assert.ok(I.ICON_NAMES.includes(icon), icon);
  assert.equal(domainIcon("Biologie et Chimie"), "dna"); assert.equal(domainIcon("Physique et Chimie"), "atom");
  assert.equal(domainIcon("Mathématiques et Bancaire"), "sigma"); assert.equal(domainIcon("Electronique et Bancaire"), "chip");
  assert.equal(domainIcon("Aides directes, Subventions"), "coin"); assert.equal(domainIcon("Cybersécurité"), "lock");
  assert.equal(domainIcon(null), "microscope"); assert.equal(archetypeIcon("constructor"), "user", "clé héritée refusée");
  assert.equal(sanitizeFoil("gold"), "gold"); assert.equal(sanitizeFoil("diamond"), "none"); assert.equal(sanitizeFoil(undefined), "none");
  assert.deepEqual(FOILS, ["none", "bronze", "silver", "gold", "holo"]);
  assert.equal(sizeOf("L"), "L"); assert.equal(sizeOf("XL"), "M");
});

// ── portraits en cache ──
const look = id => ({ ...defaultAppearance(id) });
const tickN = n => new Promise(r => setTimeout(r, n));
const mapStore = () => { const m = new Map(); return { m, get: async k => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); } }; };
test("portraits : clé stable par scientifique + apparence complète validée + couleur ; versionnée", () => {
  const k = headshotKey("loic", look("loic"), "#FF6B35");
  assert.match(k, new RegExp(`^hs${HEADSHOT_VERSION}:loic:[0-9a-z]+$`));
  assert.equal(headshotKey("loic", look("loic"), "#ff6b35"), k, "couleur insensible à la casse");
  assert.equal(headshotKey("loic", null, "#FF6B35"), k, "sans apparence = apparence par défaut");
  assert.equal(headshotKey("loic", { ...look("loic"), hostile: "x", __proto__: { a: 1 } }, "#FF6B35"), k, "champs inconnus ignorés");
  const reordered = Object.fromEntries(Object.entries(look("loic")).reverse());
  assert.equal(headshotKey("loic", reordered, "#FF6B35"), k, "ordre des champs sans effet");
  assert.notEqual(headshotKey("loic", { ...look("loic"), hairColor: "#ffffff" }, "#FF6B35"), k, "autre apparence");
  assert.notEqual(headshotKey("loic", look("loic"), "#00F0FF"), k, "autre maillot");
  assert.notEqual(headshotKey("david", look("loic"), "#FF6B35"), k, "autre scientifique");
  assert.equal(headshotKey("loic", look("loic"), "red"), headshotKey("loic", look("loic"), ""), "couleur invalide ignorée");
});

test("portraits : demandes simultanées dédoublonnées, rendus en série, stockage persistant relu, mémoire bornée", async () => {
  const st = mapStore();
  let live = 0, peak = 0, loads = 0;
  const calls = [];
  const engine = { async renderHeadshot(job) { live++; peak = Math.max(peak, live); calls.push(job); await tickN(5); live--; return `data:image/webp;base64,${job.charId}${job.size}`; } };
  const hs = createHeadshotCache({ store: st, load: async () => { loads++; return engine; }, idle: async () => {}, max: 3, size: 320 });
  const [a, b] = await Promise.all([hs.request({ charId: "loic", look: null, color: "#FF6B35" }), hs.request({ charId: "loic", look: look("loic"), color: "#ff6b35" })]);
  assert.equal(a, "data:image/webp;base64,loic320"); assert.equal(b, a);
  assert.equal(calls.length, 1, "une seule demande pour la même clé");
  await Promise.all(["david", "henry", "theo", "yacine"].map(id => hs.request({ charId: id })));
  assert.equal(peak, 1, "un rendu à la fois (un seul contexte WebGL)");
  assert.equal(loads, 1, "moteur de rendu chargé une fois");
  assert.equal(hs.stats().renders, 5);
  assert.equal(st.m.size, 5, "chaque portrait est stocké");
  assert.equal(hs.stats().memory, 3, "mémoire bornée (les plus anciens sortent)");
  assert.equal(hs.peek(headshotKey("yacine", null, "")), "data:image/webp;base64,yacine320");
  assert.equal(hs.peek(headshotKey("loic", null, "#FF6B35")), null, "sorti de la mémoire…");
  assert.equal(await hs.request({ charId: "loic", color: "#FF6B35" }), a, "… relu depuis le stockage persistant");
  assert.equal(hs.stats().renders, 5, "sans nouveau rendu");
  // nouvelle session (rechargement) : tout vient du stockage, aucun rendu, moteur jamais chargé
  let loads2 = 0;
  const hs2 = createHeadshotCache({ store: st, load: async () => { loads2++; return engine; }, idle: async () => {} });
  for (const id of ["david", "henry", "theo"]) assert.match(await hs2.request({ charId: id }), /^data:image\/webp/);
  assert.deepEqual([hs2.stats().renders, hs2.stats().storeHits, loads2], [0, 3, 0]);
  // préchargé : prime() sert le rendu synchrone (pas de clignotement)
  hs2.prime("k1", "data:image/png;base64,AAA"); hs2.prime("k2", "javascript:alert(1)");
  assert.equal(hs2.peek("k1"), "data:image/png;base64,AAA"); assert.equal(hs2.peek("k2"), null, "seules les images data: sont acceptées");
});

test("portraits : sans moteur ou sans WebGL → initiales (null) et plus aucune tentative ; rendu raté → pas de nouvel essai ; stockage en panne toléré", async () => {
  let loads = 0;
  const broken = createHeadshotCache({ store: null, load: async () => { loads++; throw new Error("chunk"); }, idle: async () => {} });
  assert.equal(await broken.request({ charId: "loic" }), null);
  assert.equal(await broken.request({ charId: "david" }), null);
  assert.equal(loads, 1); assert.equal(broken.failed, true);
  const noGl = createHeadshotCache({ load: async () => ({ renderHeadshot() { const e = new Error("NO_WEBGL"); e.code = "NO_WEBGL"; throw e; } }), idle: async () => {} });
  assert.equal(await noGl.request({ charId: "loic" }), null); assert.equal(noGl.failed, true);
  let n = 0;
  const flaky = createHeadshotCache({ store: { get: async () => { throw new Error("idb"); }, set: async () => { throw new Error("quota"); } }, load: async () => ({ async renderHeadshot({ charId }) { n++; return charId === "theo" ? "pas une image" : "data:image/png;base64,OK"; } }), idle: async () => {} });
  assert.equal(await flaky.request({ charId: "theo" }), null, "résultat invalide rejeté");
  assert.equal(await flaky.request({ charId: "theo" }), null); assert.equal(n, 1, "pas de nouvel essai pour cette clé");
  assert.equal(await flaky.request({ charId: "loic" }), "data:image/png;base64,OK", "lecture / écriture du stockage en panne : la mémoire suffit");
  assert.equal(flaky.failed, false);
  assert.equal(createHeadshotCache().failed, true, "sans moteur : initiales");
});

// ── rendu des cartes ──
// ── rendu dans un worker (revue du lot : plus de Three.js ni de rendu d'avatar sur le fil principal) ──
// faux worker : répond à la sonde et aux rendus selon un comportement choisi ; minuteries manuelles
function fakeWorkerEnv({ probe = "ok", render = j => ({ url: "data:image/webp;base64," + "A".repeat(80) + j.charId }) } = {}) {
  const env = { spawned: 0, terminated: 0, posted: [], timers: new Map(), seq: 0, workers: [] };
  env.timers.api = { set: (f, ms) => { const id = ++env.seq; env.timers.set(id, { f, ms }); return id; }, clear: id => env.timers.delete(id) };
  env.fire = ms => { for (const [id, t] of [...env.timers]) if (id !== "api" && t.ms === ms) { env.timers.delete(id); t.f(); } };
  env.spawn = () => {
    env.spawned++;
    const w = { onmessage: null, onerror: null, dead: false,
      postMessage(m) {
        env.posted.push(m.t);
        queueMicrotask(() => {
          if (w.dead) return;
          if (m.t === "probe") { if (probe === "ok") w.onmessage({ data: { id: m.id, ok: true } }); else if (probe === "nogl") w.onmessage({ data: { id: m.id, error: "NO_WEBGL" } }); else if (probe === "crash") w.onerror({ preventDefault() {} }); /* "silent" : jamais de réponse */ return; }
          w.onmessage({ data: { id: m.id, ...render(m.job) } });
        });
      },
      terminate() { w.dead = true; env.terminated++; } };
    env.workers.push(w);
    return w;
  };
  return env;
}

test("portraits dans un worker : sonde puis rendus par messages, worker arrêté après un moment sans rendu et relancé à la demande", async () => {
  const env = fakeWorkerEnv();
  const eng = createWorkerEngine({ spawn: env.spawn, timers: env.timers.api, releaseMs: 8000 });
  const u1 = await eng.renderHeadshot({ charId: "curie", look: null, color: "#ff0000", size: 320 });
  assert.match(u1, /^data:image\/webp;base64,A+curie$/);
  assert.equal(env.spawned, 1); assert.deepEqual(env.posted, ["probe", "render"]);
  await eng.renderHeadshot({ charId: "einstein" });
  assert.equal(env.spawned, 1, "même worker pour toute la file"); assert.deepEqual(env.posted, ["probe", "render", "render"]);
  env.fire(8000); // 8 s sans rendu : mémoire et contexte WebGL rendus
  assert.equal(env.terminated, 1);
  await eng.renderHeadshot({ charId: "tesla" });
  assert.equal(env.spawned, 2, "relancé à la demande"); assert.deepEqual(env.posted.slice(-2), ["probe", "render"]);
  // erreur de rendu transmise avec son code (le cache s'arrête sur NO_WEBGL)
  const bad = fakeWorkerEnv({ render: () => ({ error: "NO_WEBGL" }) });
  const e2 = createWorkerEngine({ spawn: bad.spawn, timers: bad.timers.api });
  await assert.rejects(e2.renderHeadshot({ charId: "curie" }), err => err.code === "NO_WEBGL");
});

test("portraits dans un worker : sans WebGL dans le worker, worker en échec ou muet → repli sur le rendu dans la page", async () => {
  for (const probe of ["nogl", "crash", "silent"]) {
    const env = fakeWorkerEnv({ probe });
    let fell = 0;
    const p = loadHeadshotEngine({ possible: true, spawn: env.spawn, fallback: async () => { fell++; return { renderHeadshot: async () => "data:image/png;base64,page" }; } });
    if (probe === "silent") { await Promise.resolve(); await Promise.resolve(); env.fire(20000); }
    const eng = await p;
    assert.equal(fell, 1, probe + " : repli");
    assert.equal(await eng.renderHeadshot({ charId: "curie" }), "data:image/png;base64,page");
    assert.equal(env.terminated >= 1 || probe === "crash", true, probe + " : worker arrêté");
  }
  // worker impossible (pas d'OffscreenCanvas) : repli direct, aucun worker créé
  let spawned = 0, fell = 0;
  await loadHeadshotEngine({ possible: false, spawn: () => { spawned++; }, fallback: async () => { fell++; return {}; } });
  assert.equal(spawned, 0); assert.equal(fell, 1);
  assert.equal(workerHeadshotsPossible({ Worker: function W() {}, OffscreenCanvas: function O() {} }), true);
  assert.equal(workerHeadshotsPossible({ Worker: function W() {} }), false);
  // worker qui répond à la sonde : c'est lui qui rend, pas la page
  const env = fakeWorkerEnv();
  const eng = await loadHeadshotEngine({ possible: true, spawn: env.spawn, fallback: async () => { throw new Error("pas de repli"); } });
  assert.match(await eng.renderHeadshot({ charId: "curie" }), /curie$/);
  // et le cache de l'application s'en sert comme de n'importe quel moteur (un rendu par portrait, en série)
  const env2 = fakeWorkerEnv();
  const cache = createHeadshotCache({ load: () => loadHeadshotEngine({ possible: true, spawn: env2.spawn, fallback: async () => null }), idle: async () => {} });
  const [a, b] = await Promise.all([cache.request({ charId: "curie" }), cache.request({ charId: "tesla" })]);
  assert.match(a, /curie$/); assert.match(b, /tesla$/); assert.equal(cache.stats().renders, 2); assert.equal(env2.spawned, 1);
});

test("carte M (FR) : affinité, code de poste, icônes SVG, 6 caractéristiques, power-ups emportés, verso, résumé accessible, initiales en attendant le portrait", () => {
  const out = card({ id: "loic", size: "M", href: "#/player/loic" });
  assert.match(out, /^<div class="sc sc--M is-action" data-foil="none" data-char="loic" style="--pc:#FF6B35">/);
  assert.match(out, /<div class="sc-face sc-front" aria-hidden="true">/);
  assert.match(out, /<b class="sc-pct num">84<\/b><span class="sc-role">ATT<\/span><svg[^>]*class="icon icon-target sc-arch-ic"/);
  assert.match(out, /<div class="sc-emblem" title="Physique et Mécanique"><svg[^>]*icon-atom/);
  assert.match(out, /<span class="sc-ini">Lo<\/span>/, "initiales tant que le portrait n'existe pas");
  assert.doesNotMatch(out, /<img/);
  const codes = [...out.matchAll(/<div class="sc-stat[^"]*"><b class="num">(\d+)<\/b><span>([^<]+)<\/span><\/div>/g)].map(m => [m[2], +m[1]]);
  const p = getPlayer("loic").attributs;
  assert.deepEqual(codes, [["VIT", p.Vitesse], ["FIN", p.Finition], ["DRI", p.Dribble], ["VIS", p.Vision], ["TAC", p.Tacle], ["FOR", p.Force]]);
  assert.equal((out.match(/class="sc-pu"/g) || []).length, 2, "2 power-ups emportés");
  assert.match(out, /Tir Vectoriel/);
  assert.match(out, /<a class="sc-hit" href="#\/player\/loic"><span class="sr-only">Loïc — Attaquant, affinité 84 %, Buteur · Vitesse \d+, Finition \d+, Dribble \d+, Vision \d+, Tacle \d+, Force \d+<\/span><\/a>/);
  // verso : bio adaptée et les 4 power-ups, caché tant que la carte n'est pas retournée ; bouton frère du lien
  assert.match(out, /<div class="sc-face sc-back" aria-hidden="true">[\s\S]*<p class="sc-bio">[^<]{40,}<\/p>/);
  assert.equal((out.match(/class="sc-bpu( on)?"/g) || []).length, 4);
  assert.equal((out.match(/class="sc-bpu on"/g) || []).length, 2, "les 2 emportés marqués");
  assert.match(out, /<\/a><button type="button" class="sc-flip" aria-pressed="false" aria-label="Retourner la carte de Loïc"/);
  assert.doesNotMatch(out, /<a [^>]*>(?:(?!<\/a>)[\s\S])*<button/, "aucun bouton dans le lien");
  assert.doesNotMatch(textOf(out), EMOJI, "aucun emoji sur la carte");
});

test("carte (EN), gardien, taille S, états, reflet, répartition et power-ups du joueur", () => {
  const en = card({ id: "djilani", size: "L", foil: "gold" }, { "ll.lang": "en" });
  assert.match(en, /^<div class="sc sc--L" data-foil="gold" data-char="djilani"/, "carte statique, reflet or");
  assert.match(en, /<span class="sc-role">GK<\/span>/);
  assert.deepEqual([...en.matchAll(/<span>(SPD|FIN|DRI|VIS|TAC|STR|REF)<\/span>/g)].map(m => m[1]), ["SPD", "FIN", "DRI", "VIS", "TAC", "REF"], "gardien : REF à la place de STR");
  assert.match(en, /<span class="sr-only">Djilani — Goalkeeper, 85% fit, Goalkeeper · Speed \d+, Finishing \d+, Dribbling \d+, Vision \d+, Tackling \d+, Reflexes \d+<\/span>/);
  assert.match(en, /aria-label="Flip Djilani&#x27;s card"/);
  // S : pas de power-ups ni de verso ; bouton (draft, salon) avec classe d'action, états
  const s = card({ id: "theo", size: "S", onClick() {}, selected: true, pressed: true, hitProps: { className: "char-pick" } });
  assert.match(s, /^<div class="sc sc--S is-action is-selected" data-foil="none" data-char="theo"/);
  assert.doesNotMatch(s, /sc-pus|sc-flip|sc-back/);
  assert.match(s, /<button type="button" class="sc-hit char-pick" aria-pressed="true"><span class="sr-only">Théo — /);
  assert.match(s, /<span class="sc-check" aria-hidden="true">/);
  const taken = card({ id: "theo", size: "S", onClick() {}, taken: true });
  assert.match(taken, /class="sc sc--S is-action is-taken is-off"/);
  assert.match(taken, /<button type="button" class="sc-hit" disabled=""><span class="sr-only">[^<]* · déjà choisi par un autre joueur<\/span>/);
  assert.match(taken, /<span class="sc-lock" aria-hidden="true"><svg[^>]*icon-lock/);
  const mine = card({ id: "theo", size: "M", mine: true, foil: "nope" });
  assert.match(mine, /class="sc sc--M is-mine" data-foil="none"/);
  assert.match(mine, /<span class="sr-only">[^<]* · votre scientifique<\/span>/);
  // répartition et power-ups du joueur (session) : valeurs, marqueur « personnalisé », puces
  const base = getPlayer("theo").attributs;
  const alloc = { ...base, Vitesse: base.Vitesse + 6, Force: base.Force - 6 };
  const pus = getPlayer("theo").powerUps;
  const custom = card({ id: "theo", size: "M" }, { "ll.statAlloc": { theo: alloc }, "ll.loadouts": { theo: [pus[2].id, pus[3].id] } });
  assert.match(custom, /<span class="sc-custom" title="Répartition personnalisée"><svg[^>]*icon-pencil/);
  assert.match(custom, new RegExp(`<b class="num">${alloc.Vitesse}</b><span>VIT</span>`));
  const chips = [...custom.matchAll(/<span class="sc-pu" title="([^"—]+) — /g)].map(m => m[1]);
  assert.equal(chips.length, 2); assert.ok(!custom.includes(`title="${pus[0].nom} — `), "power-ups du joueur, pas ceux par défaut");
  assert.doesNotMatch(card({ id: "inconnu" }), /class="sc /, "scientifique inconnu : rien");
  assert.equal(STAT_KEYS.length, 9);
});

test("portrait déjà en mémoire : image rendue tout de suite (pas d'initiales) ; portrait désactivé : initiales", async () => {
  const HS = await vite.ssrLoadModule("/src/ui/headshot.js");
  seed({});
  HS.headshots().prime(HS.headshotKey("henry", null, getPlayer("henry").color), "data:image/webp;base64,UklGRg==");
  const out = card({ id: "henry", size: "M" });
  assert.match(out, /<div class="sc-portrait"><img src="data:image\/webp;base64,UklGRg==" alt="" draggable="false" decoding="async"\/><\/div>/);
  assert.match(card({ id: "henry", size: "M", portrait: false }), /<span class="sc-ini">He<\/span>/);
});

// ── emplois ──
test("Scientifiques : 16 cartes M (liens vers la fiche), tri affiché sous la carte ; fiche : carte L retournable ; plus de PlayerCard", () => {
  const out = mainOf(page("#/roster"));
  const list = cards(out);
  assert.equal(list.length, 16);
  assert.ok(list.every(c => c.size === "M" && /fluid is-action/.test(c.cls)));
  assert.deepEqual(list.map(c => c.id).sort(), PLAYERS.map(p => p.id).sort());
  assert.match(out, /<ul class="card-grid roster-cards stagger" aria-label="[^"]+"><li class="card-cell"><div class="sc sc--M/);
  assert.equal((out.match(/<a class="sc-hit" href="#\/player\/[a-z]+">/g) || []).length, 16);
  assert.doesNotMatch(out, /pcard/);
  const detail = mainOf(page("#/player/djilani"));
  assert.deepEqual(cards(detail).map(c => [c.size, c.id]), [["L", "djilani"]]);
  assert.match(detail, /class="sc-flip" aria-pressed="false"/);
  assert.match(detail, /<div class="player-card-col"><div class="sc sc--L"/);
});

test("rapport Manager : homme du match en carte M (reflet or) avec la répartition, l'apparence et les power-ups de son manager", () => {
  const HOME = { name: "Labo Alpha", colors: ["#00F0FF", "#0A0A12"], crest: "🧬", lineup: ["djilani", "lucien", "thibault", "joffrey", "loic"], bench: ["mederic", "guillaume", "henry"], formation: "2-2", strategy: "equilibre", pseudo: "Ada", bot: null, loadouts: {}, looks: {}, stats: {} };
  const AWAY = { name: "Labo Oméga", colors: ["#FF00E5", "#0A0A12"], crest: "⚛️", lineup: ["patrice", "roland", "theo", "aurelien", "yacine"], bench: ["romain", "franck", "david"], formation: "1-2-1", strategy: "pressing", pseudo: null, bot: "chercheur", loadouts: {}, looks: {}, stats: {} };
  const e = new ManagerEngine({ home: HOME, away: AWAY, seed: 11, halfTicks: 300, halftimeTicks: 20 });
  for (let i = 0; i < 50000 && e.tick(); i++);
  const report = e.report();
  const side = report.players.find(p => p.id === report.mvp).side;
  const base = getPlayer(report.mvp);
  const alloc = { ...base.attributs, Vision: base.attributs.Vision + 4, Endurance: base.attributs.Endurance - 4 };
  const setup = { home: { ...HOME }, away: { ...AWAY } };
  setup[side] = { ...setup[side], stats: { [report.mvp]: alloc }, loadouts: { [report.mvp]: [base.powerUps[3].id, base.powerUps[1].id] } };
  seed({});
  const out = wrap(h(RV.ReportView, { report: { report, progression: {} }, setup, me: "spec", navigate() {}, onLeave() {} }));
  const mvp = cards(out);
  assert.equal(mvp.length, 1);
  assert.deepEqual([mvp[0].size, mvp[0].foil, mvp[0].id], ["M", "gold", report.mvp]);
  assert.match(out, /<div class="mvp-col"><div class="mini-head t-gold"><svg[^>]*icon-trophy[^>]*>[\s\S]*?<\/svg>Homme du match<\/div><div class="sc sc--M mvp-card"/);
  assert.match(out, new RegExp(`<b class="num">${alloc.Vision}</b><span>VIS</span>`), "répartition du manager de l'homme du match");
  assert.match(out, /class="sc-custom"/);
  assert.equal((out.match(/class="sc-pu"/g) || []).length, 2);
  assert.doesNotMatch(out, /mvp-box/);
  assert.doesNotMatch(out, /class="chal-recap"/, "spectateur : pas de bilan des défis");
});
