// W-049 A2 : bilan des défis du jour en fin de match — diff PUR (avant / après) de shared/challenges.js, bilan renvoyé
// par recordMatchResult (un match compté une fois, bilan gardé pour un écran remonté), rendu de l'encart (FR / EN).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { applyMatch, diff, challengeDiff, prevDay, dailyFor } from "../shared/challenges.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const cacheDir = mkdtempSync(path.join(tmpdir(), "pss-vite-recap-"));
const store = new Map();
const storage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear(), key: i => [...store.keys()][i] ?? null, get length() { return store.size; } };
Object.assign(globalThis, {
  window: globalThis, localStorage: storage, sessionStorage: storage, addEventListener() {}, removeEventListener() {},
  location: { hash: "#/", href: "http://localhost/#/", protocol: "http:", host: "localhost", origin: "http://localhost", pathname: "/" },
  matchMedia: q => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }),
});
let vite, CR, I18nProvider, SessionProvider, S;
before(async () => {
  vite = await createServer({ root: ROOT, configFile: false, cacheDir, logLevel: "error", appType: "custom", server: { middlewareMode: true, hmr: false, watch: null, ws: false }, optimizeDeps: { noDiscovery: true, include: [] } });
  CR = await vite.ssrLoadModule("/src/ui/ChallengeRecap.jsx");
  S = await vite.ssrLoadModule("/src/store/challenges.js");
  ({ I18nProvider } = await vite.ssrLoadModule("/src/i18n/index.jsx"));
  ({ SessionProvider } = await vite.ssrLoadModule("/src/store/session.jsx"));
});
after(async () => { await vite?.close(); rmSync(cacheDir, { recursive: true, force: true }); });

const D = "2026-10-20";
const state = (date = D, over = {}) => ({ v: 1, date, defs: [
  { id: `${date}:a`, mode: "arena", kind: "a_goals", n: 3 },
  { id: `${date}:m`, mode: "manager", kind: "m_win", n: 1 },
  { id: `${date}:s`, mode: "science", kind: "sci_domain_match", n: 1, domaine: "Chimie" },
], progress: {}, streak: { count: 2, last: prevDay(date) }, ...over });
const arena = over => ({ mode: "arena", win: false, mvp: false, goals: 0, assists: 0, saves: 0, tackles: 0, powerups: 0, domaines: [], scorerDomaines: [], ...over });

test("diff : défis qui ont progressé ou été validés pendant le match, série prolongée, défis restants", () => {
  const s0 = state();
  const s1 = applyMatch(s0, arena({ id: "a:R1:0", goals: 2, domaines: ["Biologie et Chimie"] }));
  const d1 = diff(s0, s1);
  assert.deepEqual(d1.items.map(i => [i.id, i.from, i.to, i.target, i.done, i.completed]), [[`${D}:a`, 0, 2, 3, false, false], [`${D}:s`, 0, 1, 1, true, true]]);
  assert.equal(d1.items[0].def.kind, "a_goals");
  assert.deepEqual(d1.streak, { before: 2, after: 3, extended: true }, "premier défi réussi du jour : série prolongée");
  assert.equal(d1.remaining, 2);
  assert.equal(challengeDiff, diff);
  // deuxième match : l'objectif de buts est atteint, la série ne bouge plus (déjà comptée aujourd'hui)
  const s2 = applyMatch(s1, arena({ id: "a:R2:0", goals: 1 }));
  const d2 = diff(s1, s2);
  assert.deepEqual(d2.items.map(i => [i.id, i.from, i.to, i.completed]), [[`${D}:a`, 2, 3, true]]);
  assert.deepEqual(d2.streak, { before: 3, after: 3, extended: false });
  assert.equal(d2.remaining, 1);
  // match déjà compté (même identifiant) : rien n'a bougé
  assert.deepEqual(diff(s2, applyMatch(s2, arena({ id: "a:R2:0", goals: 3 }))).items, []);
  // rien de mesurable (match Manager perdu, aucun domaine) : aucun défi
  assert.deepEqual(diff(s2, applyMatch(s2, { mode: "manager", id: "m:R3:home", win: false, goalsFor: 0, onTarget: 0, possession: 40, strategy: "equilibre", bot: "chercheur", domaines: [], scorerDomaines: [] })).items, []);
  // sans état précédent ou après un changement de jour : départ de zéro
  assert.deepEqual(diff(null, s1).items.map(i => i.from), [0, 0]);
  assert.deepEqual(diff(state("2026-10-19", { progress: { [`${D}:a`]: { n: 2, done: false } } }), s1).items.map(i => i.from), [0, 0]);
  assert.equal(diff(null, s1).streak.before, 0);
  // entrées invalides : bilan vide, jamais d'exception
  for (const bad of [null, undefined, {}, { defs: "x" }]) assert.deepEqual(diff(s0, bad), { items: [], streak: { before: 0, after: 0, extended: false }, remaining: 0 });
  assert.doesNotThrow(() => diff(s0, { ...s1, defs: [null, 3, { id: 5 }, ...s1.defs], progress: null }));
  // série perdue (trou d'un jour) puis reprise à 1
  const gap = state(D, { streak: { count: 5, last: "2026-10-10" } });
  assert.deepEqual(diff(gap, applyMatch(gap, arena({ id: "a:R4:0", domaines: ["Chimie"] }))).streak, { before: 0, after: 1, extended: true });
});

test("recordMatchResult : bilan du match (+ état enregistré), un même match compté une fois, bilan gardé pour un écran remonté", () => {
  store.clear();
  const today = S.localDate();
  store.set("ll.challenges", JSON.stringify(state(today)));
  const m = arena({ id: "a:ROOM42:3", goals: 2, domaines: ["Chimie"] });
  const r1 = S.recordMatchResult(m);
  assert.deepEqual(r1.items.map(i => [i.def.kind, i.from, i.to]), [["a_goals", 0, 2], ["sci_domain_match", 0, 1]]);
  assert.equal(r1.streak.extended, true);
  assert.equal(JSON.parse(store.get("ll.challenges")).progress[`${today}:a`].n, 2, "état enregistré");
  assert.equal(S.recordMatchResult(m), r1, "écran de fin remonté : même bilan, pas de double comptage");
  assert.equal(JSON.parse(store.get("ll.challenges")).progress[`${today}:a`].n, 2);
  const r2 = S.recordMatchResult(arena({ id: "a:ROOM43:3", goals: 5 }));
  assert.deepEqual(r2.items.map(i => [i.from, i.to, i.completed]), [[2, 3, true]]);
  // sans identifiant : compté (pas de cache), état à jour
  const r3 = S.recordMatchResult({ mode: "manager", win: true, goalsFor: 1, onTarget: 2, possession: 50, strategy: "equilibre", bot: "chercheur", domaines: [], scorerDomaines: [] });
  assert.deepEqual(r3.items.map(i => i.def.kind), ["m_win"]);
  assert.equal(r3.remaining, 0);
  assert.equal(r3.state.date, today);
  // l'état du jour existe même sans défis enregistrés auparavant
  store.clear();
  assert.equal(S.recordMatchResult(arena({ id: "a:ROOM44:0" })).state.date, today);
  assert.deepEqual(dailyFor(today, null).defs.length, 3);
});

test("encart de bilan (FR / EN) : défis avancés avec barre avant → après, « Validé ! », série ; rien d'avancé : message", () => {
  const s0 = state(), s1 = applyMatch(s0, arena({ id: "x", goals: 2, domaines: ["Chimie"] }));
  const recap = diff(s0, s1);
  const fr = renderToStaticMarkup(h(SessionProvider, null, h(I18nProvider, null, h(CR.ChallengeRecap, { recap }))));
  assert.match(fr, /^<section class="chal-recap" aria-labelledby="([^"]+)-t"><div class="row between nowrap mb8"><div class="kicker m0" style="color:var\(--gold\)" id="\1-t">/);
  assert.match(fr, /Défis du jour/);
  assert.match(fr, /<span class="chip streak-up" style="--tone:var\(--coral\)"><svg[^>]*icon-flame[\s\S]*?<\/svg>Série prolongée : 3 jour\(s\) de suite<\/span>/);
  const rows = [...fr.matchAll(/<li class="chal-recap-row([^"]*)">([\s\S]*?)<\/li>/g)];
  assert.equal(rows.length, 2);
  assert.equal(rows[0][1], ""); assert.match(rows[0][2], /Arène : marquer 3 buts/);
  assert.match(rows[0][2], /role="progressbar" aria-label="Arène : marquer 3 buts" aria-valuemin="0" aria-valuemax="3" aria-valuenow="2" style="--from:0.0%;--to:66.7%"/);
  assert.match(rows[0][2], /0 → 2 \/ 3/);
  assert.doesNotMatch(rows[0][2], /Validé/);
  assert.equal(rows[1][1], " done completed"); assert.match(rows[1][2], /icon-check-circle/); assert.match(rows[1][2], /Validé !/);
  assert.match(rows[1][2], /scientifique du domaine Chimie/);
  assert.match(fr, /Encore 2 défi\(s\) à relever aujourd&#x27;hui\./);
  store.clear(); store.set("ll.lang", "en");
  const en = renderToStaticMarkup(h(SessionProvider, null, h(I18nProvider, null, h(CR.ChallengeRecap, { recap }))));
  assert.match(en, /Daily challenges/); assert.match(en, /Streak extended: 3 day\(s\) in a row/); assert.match(en, /Completed!/); assert.match(en, /2 challenge\(s\) still open today\./);
  store.clear();
  const none = renderToStaticMarkup(h(SessionProvider, null, h(I18nProvider, null, h(CR.ChallengeRecap, { recap: { items: [], streak: { before: 0, after: 0, extended: false }, remaining: 3 } }))));
  assert.match(none, /Aucun défi du jour n&#x27;a progressé pendant ce match\./);
  assert.doesNotMatch(none, /icon-flame/, "pas de série : pas de pastille");
  assert.equal(renderToStaticMarkup(h(SessionProvider, null, h(I18nProvider, null, h(CR.ChallengeRecap, { recap: null })))), "", "spectateur / entraînement : rien");
});
