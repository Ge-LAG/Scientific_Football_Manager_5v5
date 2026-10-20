// W-057 A1 / A2 / A6 / A8 : composition du public, écran géant, habillage et budgets de rendu (modules purs, sans WebGL).
import { test } from "node:test";
import assert from "node:assert/strict";
import { CAPACITY, FLAGS, VARIANTS, ZONE, assignFans, fanColors, tifoColor, flagSeats, zoneOf, secondaryOf, homeShare } from "../src/three/visual/crowdLayout.js";
import { JUMBO, DEFAULT_LABELS, fmtClock, jumboMode, jumboKey, drawJumbotron, drawPlaceholderMark, scorerText } from "../src/three/visual/jumbotron.js";
import { BUDGETS, checkBudget } from "../src/three/render/budgets.js";
import { QUALITY_LEVELS } from "../src/three/render/quality.js";
import fr from "../src/i18n/fr.js";
import en from "../src/i18n/en.js";

// places factices : 4 tribunes, 7 rangs, ordre de remplissage arbitraire mais fixe
function fakeSeats(n = 1764) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const kind = i % 4 < 2 ? "long" : "short", row = i % 7;
    const x = kind === "short" ? (i % 2 ? 23 : -23) : ((i * 7) % 46) - 23;
    out.push({ kind, row, x, u: ((i * 13) % 100) / 100, k: i });
  }
  return out;
}

test("public : capacité et drapeaux croissants avec la qualité, ≥ 4 silhouettes réellement présentes", () => {
  for (let i = 1; i < QUALITY_LEVELS.length; i++) {
    const a = QUALITY_LEVELS[i - 1], b = QUALITY_LEVELS[i];
    assert.ok(CAPACITY[b] > CAPACITY[a], `capacité ${a} < ${b}`);
    assert.ok(FLAGS[b] > FLAGS[a], `drapeaux ${a} < ${b}`);
  }
  assert.ok(VARIANTS.length >= 4);
  const seats = fakeSeats();
  const fans = assignFans(seats, 99);
  assert.deepEqual(assignFans(seats, 99), fans, "déterministe");
  // dès le niveau le plus bas (premières places remplies), toutes les silhouettes et les deux corpulences apparaissent
  const low = fans.slice(0, CAPACITY.low);
  const seen = new Set(low.map(f => f.variant));
  assert.ok(seen.size >= 4, `silhouettes vues en low : ${[...seen]}`);
  assert.ok(low.some(f => f.build < -0.5) && low.some(f => f.build > 0.5), "minces et trapus");
  assert.ok(low.some(f => f.child), "quelques enfants");
  assert.ok(new Set(low.map(f => f.hair)).size >= 5, "cheveux variés");
  assert.ok(Math.max(...low.map(f => f.skin)) - Math.min(...low.map(f => f.skin)) > 0.6, "teintes de peau variées");
  for (const f of fans) {
    assert.ok([0, 1, 2].includes(f.team));
    assert.ok(f.variant >= 0 && f.variant < VARIANTS.length);
    if (f.team === 2) assert.equal(f.scarf, false, "les neutres ne portent pas d'écharpe d'équipe");
  }
  // supporters du domicile derrière son but (x < 0), visiteurs derrière l'autre
  assert.ok(homeShare(-20) > 0.85 && homeShare(20) < 0.15 && Math.abs(homeShare(0) - 0.5) < 1e-9);
  const behindHome = fans.filter((f, i) => seats[i].kind === "short" && seats[i].x < 0 && f.team !== 2);
  assert.ok(behindHome.filter(f => f.team === 0).length / behindHome.length > 0.75);
});

test("tenues bicolores : maillot et écharpe distincts, couleurs d'équipe respectées", () => {
  const home = "#FF3366", away = "#00F0FF", r = () => 0.5;
  const base = { team: 0, shade: 1, style: 0 };
  const c0 = fanColors(base, home, away, r);
  assert.deepEqual(c0.shirt.map(v => Math.round(v * 255)), [255, 51, 102]);
  assert.notDeepEqual(c0.shirt, c0.second, "deux tons");
  const c1 = fanColors({ ...base, style: 1 }, home, away, r);
  assert.deepEqual(c1.second.map(v => Math.round(v * 255)), [255, 51, 102], "maillot clair + écharpe d'équipe");
  const away0 = fanColors({ ...base, team: 1 }, home, away, r);
  assert.deepEqual(away0.shirt.map(v => Math.round(v * 255)), [0, 240, 255]);
  // couleur secondaire lisible : sombre sur couleur claire, claire sur couleur sombre
  assert.ok(secondaryOf("#FFFFFF")[0] < 0.2 && secondaryOf("#101020")[0] > 0.8);
  for (const v of [...c0.shirt, ...c0.second, ...fanColors({ team: 2, shade: 0.8 }, home, away, Math.random).shirt]) assert.ok(v >= 0 && v <= 1);
});

test("tifo : zones par équipe, mosaïque aux couleurs du club avec emblème central (emplacement du logo)", () => {
  assert.equal(zoneOf({ kind: "short", x: -23 }), ZONE.home);
  assert.equal(zoneOf({ kind: "short", x: 23 }), ZONE.away);
  assert.equal(zoneOf({ kind: "long", x: 0 }), ZONE.none);
  assert.equal(zoneOf({ kind: "long", x: -15 }), ZONE.home);
  const p = [1, 0, 0];
  assert.deepEqual(tifoColor("short", 0.5, 0.5, p), [1, 1, 1], "emblème blanc au centre du virage");
  const edge = tifoColor("short", 0.02, 0.05, p);
  assert.ok(edge.every(v => v >= 0 && v <= 1));
  assert.notDeepEqual(edge, [1, 1, 1]);
  // aile : bandes horizontales alternées couleur / secondaire, liseré blanc au milieu
  const rows = [0, 1, 2, 3].map(r => tifoColor("long", 0.4, r / 6, p));
  assert.deepEqual(rows[3], [1, 1, 1]);
  assert.notDeepEqual(rows[0], rows[1]);
});

test("drapeaux : toujours tenus par une place occupée au niveau qui les affiche", () => {
  const n = 1764, idx = flagSeats(n);
  assert.equal(idx.length, FLAGS.ultra);
  assert.equal(new Set(idx).size, idx.length, "pas deux drapeaux sur la même place");
  for (const q of QUALITY_LEVELS) {
    const cap = Math.min(n, CAPACITY[q]);
    for (const i of idx.slice(0, FLAGS[q])) assert.ok(i < cap, `${q} : drapeau sur la place ${i} ≥ ${cap}`);
  }
});

test("écran géant : modes, chrono, redessin seulement quand le contenu change", () => {
  assert.equal(fmtClock(65.2), "01:06");
  assert.equal(fmtClock(0), "00:00");
  assert.equal(fmtClock(NaN), "--:--");
  assert.equal(jumboMode({ phase: "play" }), "live");
  assert.equal(jumboMode({ phase: "play", replay: true }), "replay");
  assert.equal(jumboMode({ phase: "goal", goalUntil: 10, now: 9 }), "goal");
  assert.equal(jumboMode({ phase: "kickoff", goalUntil: 10, now: 11 }), "live");
  assert.equal(jumboMode({ phase: "halftime" }), "halftime");
  assert.equal(jumboMode({ phase: "ended" }), "ended");
  const s = { score: [1, 0], clock: 80.4, half: 1, phase: "play", teams: [{ name: "A", color: "#f00" }, { name: "B", color: "#0ff" }] };
  const k = jumboKey(s);
  assert.equal(jumboKey({ ...s, clock: 80.1 }), k, "même seconde affichée : pas de redessin");
  assert.notEqual(jumboKey({ ...s, clock: 78.9 }), k);
  assert.notEqual(jumboKey({ ...s, score: [1, 1] }), k);
  assert.notEqual(jumboKey({ ...s, scorer: { name: "Marie", team: 0 } }), k);
  assert.notEqual(jumboKey({ ...s, brandRev: 1 }), k, "nouvelle marque injectée : redessin");
  assert.notEqual(jumboKey({ ...s, replay: true }), k);
});

// contexte 2D factice : enregistre les textes et accepte tous les appels
function stubCtx() {
  const texts = [];
  const target = { texts, measureText: t => ({ width: String(t).length * 20 }), fillText: t => texts.push(String(t)), createLinearGradient: () => ({ addColorStop() {} }) };
  return new Proxy(target, { get: (o, k) => (k in o ? o[k] : () => {}), set: (o, k, v) => { o[k] = v; return true; } });
}

test("écran géant : score, chrono, buteur, RALENTI, mi-temps, libellés FR/EN et marque injectable (setBrandDrawer)", () => {
  const teams = [{ name: "Labo Alpha", color: "#00F0FF" }, { name: "Labo Oméga", color: "#FF00E5" }];
  const g = stubCtx();
  assert.equal(drawJumbotron(g, { score: [2, 1], clock: 75, half: 2, phase: "play", teams, scorer: { name: "Marie", team: 0 } }), "live");
  assert.ok(g.texts.includes("2  –  1") && g.texts.includes("01:15"), g.texts.join("|"));
  assert.ok(g.texts.some(t => t.includes("Marie")), "dernier buteur");
  assert.ok(g.texts.includes("LABO ALPHA"));
  const fr1 = { goal: fr["arena.jumbo.goal"], replay: fr["arena.replay"], live: fr["arena.jumbo.live"] };
  const en1 = { goal: en["arena.jumbo.goal"], replay: en["arena.replay"], live: en["arena.jumbo.live"] };
  for (const L of [fr1, en1]) {
    const r = stubCtx(); drawJumbotron(r, { score: [0, 0], phase: "goal", replay: true, teams, labels: L });
    assert.ok(r.texts.includes(L.replay), "libellé du ralenti dans la langue");
    const q = stubCtx(); drawJumbotron(q, { score: [1, 0], phase: "goal", goalUntil: 5, now: 1, goalTeam: 0, teams, labels: L, scorer: { name: "Marie", team: 0, own: false } });
    assert.ok(q.texts.includes(L.goal));
  }
  const h = stubCtx(); drawJumbotron(h, { score: [0, 0], phase: "halftime", teams });
  assert.ok(h.texts.includes(DEFAULT_LABELS.halftime));
  // marque : le dessinateur injecté est appelé (face avant + faces latérales) ; s'il échoue, repli sur la marque provisoire
  const calls = [];
  drawJumbotron(stubCtx(), { score: [0, 0], clock: 30, phase: "play", teams }, { brandDrawer: (ctx, cx, cy, size) => calls.push([cx, cy, size]) });
  assert.ok(calls.length >= 2 && calls.every(([cx, cy, size]) => cx > 0 && cy > 0 && size > 20 && cx < JUMBO.W && cy < JUMBO.H));
  assert.doesNotThrow(() => drawJumbotron(stubCtx(), { phase: "play", teams }, { brandDrawer: () => { throw new Error("logo"); } }));
  assert.doesNotThrow(() => drawPlaceholderMark(stubCtx(), 50, 50, 80));
  // sans équipes ni score : rendu par défaut sans erreur
  assert.doesNotThrow(() => drawJumbotron(stubCtx(), {}));
});

test("libellés de l'écran géant présents en FR et en EN", () => {
  for (const k of ["arena.jumbo.goal", "arena.jumbo.live", "arena.jumbo.half1", "arena.jumbo.half2", "arena.jumbo.ownGoal", "arena.replay", "mr.halftime", "mr.fullTime"]) {
    assert.equal(typeof fr[k], "string", k); assert.equal(typeof en[k], "string", k);
  }
  assert.notEqual(fr["arena.jumbo.live"], en["arena.jumbo.live"]);
});

test("budgets de rendu par niveau (A6) et vérification d'une mesure", () => {
  assert.deepEqual({ ...BUDGETS.low }, { calls: 90, triangles: 150_000 });
  assert.deepEqual({ ...BUDGETS.medium }, { calls: 110, triangles: 250_000 });
  assert.deepEqual({ ...BUDGETS.high }, { calls: 130, triangles: 450_000 });
  assert.ok(checkBudget("low", { calls: 80, triangles: 120_000 }).ok);
  const over = checkBudget("medium", { calls: 111, triangles: 260_000 });
  assert.equal(over.ok, false); assert.equal(over.over.length, 2);
  assert.equal(checkBudget("high", { calls: 131, triangles: 100 }).ok, false);
  assert.equal(checkBudget("high", { calls: undefined, triangles: 1 }).ok, false, "mesure absente = échec");
  assert.ok(checkBudget("ultra", { calls: 999, triangles: 9e6 }).ok, "ultra : indicatif");
  assert.ok(checkBudget("inconnu", { calls: 1, triangles: 1 }).ok);
});

// Revue de l'étape 5 : but contre son camp (la simulation l'émet sans buteur) et source sans chrono (adaptateur Manager)
test("écran géant : but contre son camp avec ou sans auteur connu (CSC / OG), chrono masqué quand la source n'en a pas", () => {
  const teams = [{ name: "Labo", color: "#00f0ff" }, { name: "Rivaux", color: "#ff00e5" }];
  for (const [cat, L] of [[fr, { ...DEFAULT_LABELS, ownGoal: fr["arena.jumbo.ownGoal"] }], [en, { ...DEFAULT_LABELS, ownGoal: en["arena.jumbo.ownGoal"] }]]) {
    assert.equal(scorerText({ name: "Marie", team: 1, own: true }, L), `Marie (${cat["arena.jumbo.ownGoal"]})`);
    assert.equal(scorerText({ name: "", team: 1, own: true }, L), cat["arena.jumbo.ownGoal"], "auteur inconnu : libellé seul");
    assert.equal(scorerText({ name: "Marie", team: 0, own: false }, L), "Marie");
    assert.equal(scorerText(null, L), "");
    // mode BUT ! et mode direct : la ligne du buteur porte le libellé CSC / OG
    const goal = stubCtx(); drawJumbotron(goal, { score: [1, 0], phase: "goal", goalUntil: 5, now: 1, goalTeam: 0, teams, labels: L, scorer: { name: "Marie", team: 1, own: true } });
    assert.ok(goal.texts.some(t => t.includes(cat["arena.jumbo.ownGoal"].toUpperCase())), `BUT ! + CSC (${goal.texts.join("|")})`);
    const live = stubCtx(); drawJumbotron(live, { score: [1, 0], clock: 90, phase: "play", half: 1, teams, labels: L, scorer: { name: "", team: 1, own: true } });
    assert.ok(live.texts.some(t => t.includes(cat["arena.jumbo.ownGoal"])), "direct : dernier but contre son camp rappelé");
  }
  // chrono absent (null) : ni « 00:00 » figé ni « --:-- » sur la face avant ; la face latérale affiche LIVE
  const none = stubCtx(); drawJumbotron(none, { score: [0, 0], clock: null, phase: "play", half: 2, teams });
  assert.ok(!none.texts.some(t => /\d\d:\d\d|--:--/.test(t)), none.texts.join("|"));
  assert.ok(none.texts.includes(DEFAULT_LABELS.live));
  const some = stubCtx(); drawJumbotron(some, { score: [0, 0], clock: 0, phase: "play", half: 2, teams });
  assert.ok(some.texts.includes("00:00"), "chrono fourni (0 en fin de période) : affiché");
});
