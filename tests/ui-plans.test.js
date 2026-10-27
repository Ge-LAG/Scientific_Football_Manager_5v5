// W-052 : repères de synergie en draft (fonction pure potentialSynergies), 3 plans de jeu dans ll.tactics appliqués
// aux 8 scientifiques réellement draftés, et correctif B3 (map/backlog.md §6 : la stratégie déjà choisie n'est plus
// écrasée par celle du club au remontage de l'écran de composition). Rendu réel de la draft et de la composition.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { PLAYERS, getPlayer, FORMATIONS } from "../shared/data/content.js";
import { SYNERGIES, PLURI, activeSynergies, potentialSynergies } from "../shared/data/enrichment.js";
import { autoLineup, ROLE_SCORE } from "../shared/manager/ai.js";
import { makeRng } from "../shared/rng.js";
import { sanitizePlan, sanitizePlans, loadPlans, savePlan, planFrom, applyPlan, initialSetup, isSetupSynced, markSetupSynced, PLANS_KEY, SYNC_KEY, MAX_PLANS } from "../src/pages/manager/gamePlans.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const cacheDir = mkdtempSync(path.join(tmpdir(), "pss-vite-plans-"));
let vite, DV, SV, I18nProvider, SessionProvider, GameProvider, ToastProvider;
const mem = () => { const m = new Map(); return { m, getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), clear: () => m.clear(), key: i => [...m.keys()][i] ?? null, get length() { return m.size; } }; };
const ls = mem(), ss = mem();
Object.assign(globalThis, {
  window: globalThis, localStorage: ls, sessionStorage: ss, addEventListener() {}, removeEventListener() {},
  location: { hash: "#/manager/play", href: "http://localhost/#/manager/play", protocol: "http:", host: "localhost", origin: "http://localhost", pathname: "/" },
  matchMedia: q => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }),
});
const wrap = el => renderToStaticMarkup(h(SessionProvider, null, h(I18nProvider, null, h(ToastProvider, null, h(GameProvider, { navigate() {} }, el)))));
const ids = list => list.map(p => p.id);

before(async () => {
  vite = await createServer({ root: ROOT, configFile: false, cacheDir, logLevel: "error", appType: "custom", server: { middlewareMode: true, hmr: false, watch: null, ws: false }, optimizeDeps: { noDiscovery: true, include: [] } });
  DV = await vite.ssrLoadModule("/src/pages/manager/DraftView.jsx");
  SV = await vite.ssrLoadModule("/src/pages/manager/SetupView.jsx");
  ({ I18nProvider } = await vite.ssrLoadModule("/src/i18n/index.jsx"));
  ({ SessionProvider } = await vite.ssrLoadModule("/src/store/session.jsx"));
  ({ GameProvider } = await vite.ssrLoadModule("/src/game/GameProvider.jsx"));
  ({ ToastProvider } = await vite.ssrLoadModule("/src/ui/components.jsx"));
});
after(async () => { await vite?.close(); rmSync(cacheDir, { recursive: true, force: true }); });

// ── W-052 A1 : synergies potentielles ──
const P = id => getPlayer(id);
test("potentialSynergies : active (la recrue complète le groupe), renforce (doublure d'une synergie déjà possible), rien sinon", () => {
  // Chaîne Carbonée (Chimie, 2) : aurelien (Chimie) recruté → david (Biologie et Chimie) l'active
  assert.deepEqual(potentialSynergies([P("aurelien")], P("david")).map(x => [x.kind, x.id]), [["activate", "carbone"]]);
  // déjà possible avec aurelien + david → thibault (Physique et Chimie) la renforce
  assert.deepEqual(potentialSynergies([P("aurelien"), P("david")], P("thibault")).map(x => [x.kind, x.id]), [["strengthen", "carbone"]]);
  // un candidat peut activer deux synergies à la fois (Physique ET Chimie)
  assert.deepEqual(potentialSynergies([P("loic"), P("aurelien")], P("thibault")).map(x => [x.kind, x.id]).sort(), [["activate", "carbone"], ["activate", "physique"]]);
  // activer passe avant renforcer
  assert.deepEqual(potentialSynergies([P("loic"), P("aurelien"), P("david")], P("thibault")).map(x => x.kind), ["activate", "strengthen"]);
  // seul de son groupe : rien (une synergie demande 2 scientifiques)
  assert.deepEqual(potentialSynergies([], P("roland")), []);
  assert.deepEqual(potentialSynergies([P("loic")], P("roland")), []);
  // identifiants résolus par resolve (pas d'import de content.js dans enrichment.js)
  assert.deepEqual(potentialSynergies(["roland"], "henry", getPlayer).map(x => [x.kind, x.id]), [["activate", "reseau"]]);
  // le candidat lui-même n'est jamais compté comme coéquipier
  assert.deepEqual(potentialSynergies([P("henry")], P("henry")), []);
  // entrées hostiles : jamais d'exception
  for (const bad of [null, undefined, 42, "constructor", {}, { domaine: 5 }]) assert.deepEqual(potentialSynergies([P("roland")], bad, getPlayer), []);
  assert.deepEqual(potentialSynergies("x", P("henry")), []);
  assert.deepEqual(potentialSynergies([null, 3, { domaine: null }, P("roland")], P("henry")).map(x => x.id), ["reseau"]);
  assert.ok(potentialSynergies([P("roland")], P("henry"))[0].synergy.fr && potentialSynergies([P("roland")], P("henry"))[0].synergy.en, "nom FR / EN des données");
});

test("potentialSynergies : Pluridisciplinaire quand le candidat apporte le 5e domaine distinct (même intitulé exact qu'activeSynergies)", () => {
  const four = ["roland", "loic", "theo", "patrice"].map(P); // Informatique, Physique et Mécanique, Mathématiques, Business
  assert.ok(potentialSynergies(four, P("guillaume")).some(x => x.id === "pluri" && x.kind === "activate" && x.synergy === PLURI));
  assert.ok(!potentialSynergies(four, P("henry")).some(x => x.id === "pluri"), "domaine déjà présent");
  assert.ok(!potentialSynergies([...four, P("guillaume")], P("djilani")).some(x => x.id === "pluri"), "déjà 5 domaines distincts");
  assert.ok(!potentialSynergies(four.slice(0, 3), P("guillaume")).some(x => x.id === "pluri"), "seulement 4 domaines");
  // cohérence avec activeSynergies (ce que le moteur applique aux titulaires) sur des drafts tirés au sort
  const rng = makeRng(2026);
  for (let n = 0; n < 300; n++) {
    const pool = [...PLAYERS]; const picks = [];
    const k = rng.int(7) + 1;
    for (let i = 0; i < k; i++) picks.push(pool.splice(rng.int(pool.length), 1)[0]);
    const cand = pool[rng.int(pool.length)];
    const before = new Set(activeSynergies(picks).map(s => s.id)), after = new Set(activeSynergies([...picks, cand]).map(s => s.id));
    for (const x of potentialSynergies(picks, cand)) {
      if (x.id === "pluri") { assert.equal(new Set(picks.map(p => p.domaine)).size, 4); continue; }
      if (x.kind === "activate") assert.ok(!before.has(x.id) && after.has(x.id), `${x.id} activée`);
      else assert.ok(before.has(x.id), `${x.id} déjà possible`);
    }
    for (const s of SYNERGIES) if (!before.has(s.id) && after.has(s.id)) assert.ok(potentialSynergies(picks, cand).some(x => x.id === s.id && x.kind === "activate"), `${s.id} : badge manquant`);
  }
});

test("draft : badge sur les cartes disponibles qui activent ou renforcent une synergie avec MES recrues ; cartes = boutons .draft-card", () => {
  ls.clear(); ss.clear();
  const seat = (picks, bot = null) => ({ pseudo: bot ? null : "Ada", bot, club: { name: bot ? "Labo B" : "Labo A", colors: ["#00F0FF", "#0A0A12"], crest: "🧬" }, connected: true, ready: false, picks, lineup: [], bench: [], formation: "2-2", strategy: "equilibre", loadouts: {}, looks: {}, stats: {} });
  const taken = ["aurelien", "roland", "henry"];
  const room = { code: "DRAFT1", you: { seat: "home" }, draft: { order: ["home", "away", "away", "home", "home", "away"], turn: 3, available: PLAYERS.map(p => p.id).filter(id => !taken.includes(id)), remainingMs: 9000 },
    seats: { home: seat(["aurelien"]), away: seat(["roland", "henry"], "chercheur") } };
  const out = wrap(h(DV.DraftView, { room }));
  const buttons = [...out.matchAll(/<div class="sc sc--S fluid is-action" data-foil="none" data-char="([a-z]+)"[\s\S]*?<button type="button" class="sc-hit draft-card"( data-syn="([^"]+)")?><span class="sr-only">([^<]+)<\/span><\/button>/g)];
  assert.equal(buttons.length, 13, "13 scientifiques disponibles, chacun en carte S cliquable");
  const syn = Object.fromEntries(buttons.filter(b => b[3]).map(b => [b[1], b[3]]));
  // avec aurelien (Chimie) : david et thibault activent la Chaîne Carbonée ; rien pour lucien (Réseau : roland/henry sont ADVERSES)
  assert.equal(syn.david, "activate:carbone"); assert.equal(syn.thibault, "activate:carbone");
  assert.equal(syn.lucien, undefined, "synergies calculées avec MES recrues seulement");
  assert.match(out, /<span class="chip syn-badge activate" style="--tone:var\(--lime\)" title="Active : Chaîne Carbonée"><svg[^>]*icon-link[^>]*>[\s\S]*?<\/svg><span>Chaîne Carbonée<\/span><\/span>/);
  const david = buttons.find(b => b[1] === "david");
  assert.match(david[4], / · Active : Chaîne Carbonée$/, "badge annoncé dans le nom accessible");
  assert.doesNotMatch(out, /disabled=""/, "mon tour : cartes actives");
  // spectateur : aucun badge ; tour adverse : cartes désactivées
  const spec = wrap(h(DV.DraftView, { room: { ...room, you: { seat: "spec" } } }));
  assert.doesNotMatch(spec, /data-syn=|sc-badge/);
  const theirs = wrap(h(DV.DraftView, { room: { ...room, draft: { ...room.draft, turn: 1 } } }));
  assert.equal((theirs.match(/class="sc-hit draft-card"[^>]*disabled=""/g) || []).length, 13);
  // EN
  ls.setItem("ll.lang", "en");
  assert.match(wrap(h(DV.DraftView, { room })), /title="Activates: Carbon Chain"><svg[^>]*>[\s\S]*?<\/svg><span>Carbon Chain<\/span>/);
  ls.clear();
});

// ── W-052 A2 : plans de jeu ──
const DRAFTED = ["djilani", "roland", "theo", "joffrey", "loic", "david", "franck", "patrice"];
test("plans : 3 emplacements dans ll.tactics, valeurs validées (formation, stratégie, scientifiques), effacement, stockage absent ou abîmé", () => {
  const st = mem();
  assert.deepEqual(loadPlans(st), [null, null, null]);
  assert.equal(MAX_PLANS, 3); assert.equal(PLANS_KEY, "ll.tactics");
  const plan = { formation: "1-2-1", strategy: "possession", order: ["djilani", "theo", "joffrey", "david", "loic", "roland", "franck", "patrice"] };
  const after = savePlan(1, plan, st, 1700000000000);
  assert.deepEqual(after[1], { ...plan, at: 1700000000000 });
  assert.deepEqual(JSON.parse(st.getItem("ll.tactics")), { v: 1, plans: [null, { ...plan, at: 1700000000000 }, null] });
  assert.deepEqual(loadPlans(st)[1], after[1], "relu tel quel");
  assert.deepEqual(savePlan(3, plan, st)[2], null, "emplacement hors limites ignoré");
  assert.deepEqual(savePlan(-1, plan, st), loadPlans(st));
  assert.equal(savePlan(1, null, st)[1], null, "effacé");
  // entrées hostiles
  for (const bad of [{ formation: "__proto__", strategy: "pressing" }, { formation: "2-2", strategy: "constructor" }, { formation: "toString", strategy: "equilibre" }, null, [], "x"]) assert.equal(sanitizePlan(bad), null, JSON.stringify(bad));
  assert.deepEqual(sanitizePlan({ formation: "2-2", strategy: "attack", order: ["loic", "loic", "hasOwnProperty", "__proto__", 4, "theo", ...PLAYERS.map(p => p.id)] }).order.slice(0, 3), ["loic", "theo", "roland"], "doublons et inconnus retirés");
  assert.equal(sanitizePlan({ formation: "2-2", strategy: "attack", order: PLAYERS.map(p => p.id).concat(PLAYERS.map(p => p.id)) }).order.length, 16);
  assert.deepEqual(sanitizePlans({ plans: [plan, { formation: "x" }, plan, plan] }).map(Boolean), [true, false, true]);
  const broken = mem(); broken.setItem("ll.tactics", "{pas du json");
  assert.deepEqual(loadPlans(broken), [null, null, null]);
  const throwing = { getItem() { throw new Error("bloqué"); }, setItem() { throw new Error("plein"); } };
  assert.deepEqual(loadPlans(throwing), [null, null, null]);
  assert.doesNotThrow(() => savePlan(0, plan, throwing));
  assert.deepEqual(loadPlans(null), [null, null, null]);
  assert.deepEqual(planFrom({ formation: "2-2", strategy: "counter", lineup: DRAFTED.slice(0, 5), bench: DRAFTED.slice(5) }).order, DRAFTED);
});

test("plan appliqué aux 8 scientifiques draftés : titulaires préférés à leur poste, postes vacants complétés par le meilleur pour le rôle", () => {
  // même effectif : composition identique, 5/5
  const saved = planFrom({ formation: "1-1-2", strategy: "attack", lineup: ["djilani", "theo", "joffrey", "loic", "david"], bench: ["roland", "franck", "patrice"] });
  const same = applyPlan(saved, DRAFTED);
  assert.deepEqual(same, { formation: "1-1-2", strategy: "attack", lineup: ["djilani", "theo", "joffrey", "loic", "david"], found: 5 });
  // autre draft : le gardien et un attaquant préférés manquent → postes complétés par la notation de la composition auto
  const other = ["henry", "roland", "theo", "joffrey", "yacine", "mederic", "guillaume", "lucien"];
  const r = applyPlan(saved, other);
  assert.equal(r.found, 2, "theo et joffrey retrouvés");
  assert.equal(r.lineup[1], "theo"); assert.equal(r.lineup[2], "joffrey");
  assert.equal(new Set(r.lineup).size, 5); assert.ok(r.lineup.every(id => other.includes(id)));
  const roles = FORMATIONS["1-1-2"].roles;
  const left = other.filter(id => !["theo", "joffrey"].includes(id));
  const bestGk = left.map(getPlayer).sort((a, b) => ROLE_SCORE.gk(b) - ROLE_SCORE.gk(a))[0].id;
  assert.equal(r.lineup[0], bestGk, "meilleur gardien restant");
  for (const i of [3, 4]) { const cand = other.filter(id => !r.lineup.slice(0, i).includes(id)).map(getPlayer).sort((a, b) => ROLE_SCORE[roles[i]](b) - ROLE_SCORE[roles[i]](a))[0].id; assert.equal(r.lineup[i], cand, `poste ${i}`); }
  // répartition du manager prise en compte (resolve)
  const boosted = id => (id === "lucien" ? { ...getPlayer(id), attributs: { ...getPlayer(id).attributs, "Réflexes": 99 } } : getPlayer(id));
  assert.equal(applyPlan(saved, other, boosted).lineup[0], "lucien");
  // plan invalide, effectif insuffisant
  assert.equal(applyPlan({ formation: "9-9", strategy: "attack" }, DRAFTED), null);
  assert.equal(applyPlan(saved, DRAFTED.slice(0, 4)), null);
  assert.equal(applyPlan(saved, [...DRAFTED.slice(0, 4), "constructor", "toString"]), null);
  // des draft tirées au sort : toujours 5 titulaires distincts parmi les recrues
  const rng = makeRng(52);
  for (let n = 0; n < 200; n++) { const pool = [...PLAYERS.map(p => p.id)]; const picks = Array.from({ length: 8 }, () => pool.splice(rng.int(pool.length), 1)[0]); const x = applyPlan(saved, picks); assert.equal(new Set(x.lineup).size, 5); assert.ok(x.lineup.every(id => picks.includes(id))); }
});

// ── B3 ──
test("B3 : état initial de la composition — préférences du club seulement avant la première synchronisation", () => {
  const seat = { picks: DRAFTED, lineup: autoLineup(DRAFTED, "2-2").lineup, formation: "2-2", strategy: "equilibre", ready: false };
  const club = { formation: "1-2-1", strategy: "possession" };
  const fresh = initialSetup({ seat, club, synced: false });
  assert.deepEqual([fresh.formation, fresh.strategy, fresh.fromClub], ["1-2-1", "possession", true]);
  assert.deepEqual(fresh.lineup, autoLineup(DRAFTED, "1-2-1").lineup);
  // le joueur a choisi « pressing » en 2-2 puis l'écran est remonté (F5, reconnexion, retour sur la page) : pas d'écrasement
  const chosen = { ...seat, strategy: "pressing", lineup: ["roland", "djilani", "theo", "joffrey", "loic"] };
  const remount = initialSetup({ seat: chosen, club, synced: true });
  assert.deepEqual([remount.formation, remount.strategy, remount.lineup, remount.fromClub], ["2-2", "pressing", chosen.lineup, false]);
  // … même si le choix est « équilibre » (valeur par défaut du serveur) contre une préférence de club différente
  assert.equal(initialSetup({ seat: { ...seat, strategy: "equilibre" }, club, synced: true }).strategy, "equilibre");
  assert.equal(initialSetup({ seat: { ...chosen, ready: true }, club, synced: false }).strategy, "pressing", "siège prêt : état du serveur");
  assert.deepEqual([initialSetup({ seat, club: { formation: "__proto__", strategy: "constructor" } }).formation, initialSetup({ seat, club: { formation: "__proto__", strategy: "constructor" } }).strategy], ["2-2", "equilibre"]);
  assert.deepEqual(initialSetup({ seat: null, club }).lineup, []);
  // marqueur de synchronisation par salle et par côté (sessionStorage, 8 derniers)
  const st = mem();
  assert.equal(isSetupSynced("ABC123", "home", st), false);
  markSetupSynced("ABC123", "home", st);
  assert.equal(isSetupSynced("ABC123", "home", st), true); assert.equal(isSetupSynced("ABC123", "away", st), false); assert.equal(isSetupSynced("ZZZ999", "home", st), false);
  for (let i = 0; i < 10; i++) markSetupSynced("R" + i, "home", st);
  assert.equal(JSON.parse(st.getItem(SYNC_KEY)).length, 8); assert.equal(isSetupSynced("ABC123", "home", st), false, "les plus anciens oubliés");
  st.setItem(SYNC_KEY, "{abîmé"); assert.equal(isSetupSynced("R9", "home", st), false); assert.doesNotThrow(() => markSetupSynced("R9", "home", st));
  assert.equal(isSetupSynced(null, "home", st), false);
});

test("composition (rendu) : stratégie du serveur après synchronisation (B3), plans de jeu, remplaçants en cartes S", () => {
  const seat = { pseudo: "Ada", bot: null, club: { name: "Labo A", colors: ["#00F0FF", "#0A0A12"], crest: "🧬" }, connected: true, ready: false, picks: DRAFTED, lineup: ["djilani", "roland", "theo", "joffrey", "loic"], bench: ["david", "franck", "patrice"], formation: "2-2", strategy: "pressing", loadouts: {}, looks: {}, stats: {} };
  const opp = { ...seat, pseudo: null, bot: "chercheur", club: { name: "Labo B", colors: ["#FF00E5", "#0A0A12"], crest: "⚛️" }, picks: [] };
  const room = { code: "SETUP1", you: { seat: "home" }, seats: { home: seat, away: opp }, setupRemainingMs: null };
  const strat = out => out.match(/<button class="strat-btn on" title="[^"]*">([^<]+)<\/button>/)[1];
  ls.clear(); ss.clear(); ls.setItem("ll.club", JSON.stringify({ name: "Labo A", colors: ["#00F0FF", "#0A0A12"], crest: "🧬", formation: "2-2", strategy: "possession" }));
  assert.match(strat(wrap(h(SV.SetupView, { room }))), /Réplication d'ADN|Réplication d&#x27;ADN/, "avant toute synchronisation : stratégie préférée du club");
  ss.setItem("ll.setupSync", JSON.stringify(["SETUP1:home"]));
  const out = wrap(h(SV.SetupView, { room }));
  assert.match(strat(out), /Pression Osmotique/, "remonté après synchronisation : la stratégie choisie reste (B3)");
  // plans : 3 emplacements, un plan enregistré → « Appliquer »
  ls.setItem("ll.tactics", JSON.stringify({ v: 1, plans: [null, { formation: "1-1-2", strategy: "attack", order: DRAFTED }, null] }));
  const withPlan = wrap(h(SV.SetupView, { room }));
  const rows = [...withPlan.matchAll(/<div class="plan-row( empty)?" data-plan="(\d)">([\s\S]*?)<\/span><\/div>/g)];
  assert.deepEqual(rows.map(r => [r[2], !r[1]]), [["1", false], ["2", true], ["3", false]]);
  assert.match(rows[1][3], /<b>1-1-2<\/b> · Fission Nucléaire/);
  assert.match(rows[1][3], /aria-label="Appliquer le plan 2"/); assert.match(rows[1][3], /aria-label="Effacer le plan 2"/);
  assert.doesNotMatch(rows[0][3], /Appliquer/); assert.match(rows[0][3], /aria-label="Enregistrer la composition actuelle dans le plan 1"/);
  // remplaçants : 3 cartes S (boutons .bench-btn)
  assert.equal((withPlan.match(/<div class="sc sc--S is-action" data-foil="none" data-char="(david|franck|patrice)"/g) || []).length, 3);
  assert.equal((withPlan.match(/class="sc-hit bench-btn" aria-pressed="false"/g) || []).length, 3);
  // EN
  ls.setItem("ll.lang", "en");
  assert.match(wrap(h(SV.SetupView, { room })), /Game plans[\s\S]*aria-label="Apply plan 2"/);
  ls.clear(); ss.clear();
});
