#!/usr/bin/env node
// Harnais de mesure et de calibration du moteur (W-055 A6/A7, W-056 A4/A7) — CPU seulement, déterministe (graines).
//
//   node scripts/calibrate-tactics.mjs [--matrix] [--n 48] [--nf 32] [--half 1200] [--seed 1] [--workers 6]
//                                      [--pairs a,b;c,d] [--write] [--check] [--json <fichier>] [--from <fichier>]
//       Matrice tactique MESURÉE : chaque paire de stratégies (15 paires + 6 diagonales de contrôle) est jouée
//       --n fois par ManagerEngine (stratégies fixes, cerveau expert, sans manager virtuel, mêmes remplacements des
//       deux côtés), puis chaque formation contre le 2-2 (--nf fois). Le match i alterne l'effectif (bit 0), le côté
//       (bit 1) et la paire d'effectifs (bit 2) : seule la stratégie (ou la formation) diffère en moyenne.
//       Graine = seed + hachage(paire, i) ⇒ résultats indépendants du nombre de workers.
//       --write écrit shared/manager/tactics-matrix.json (lu par tactics-matrix.js : ▲/▼, conseil, aide, Prix Nobel,
//       estimateur) ; --check sort en erreur (code 1) si un critère d'acceptation W-055 A6 échoue ;
//       --from ré-agrège les matchs d'un fichier --json précédent (même TACTICS_VERSION) sans les rejouer.
//       Matrice commitée : `--n 160 --nf 48 --write` (≈ 3 000 matchs de 2 × 120 s, 6 à 30 min sur 6 workers selon la charge).
//   node scripts/calibrate-tactics.mjs --strategies | --formations   (une seule des deux mesures, réglages)
//       --tweak '{"possession":{"passWait":32}}' : essai de réglages sans modifier tactics.js (jamais avec --write)
//   node scripts/calibrate-tactics.mjs --estimator [--n 360] [--write]
//       ajuste les constantes de l'estimateur des matchs de fond (estimate.data.js) par maximum de vraisemblance
//       de Poisson sur des matchs simulés entre effectifs de clubs virtuels (2 × 60 s, stratégies variées).
//   node scripts/calibrate-tactics.mjs --bench [--n 10] [--half 180] [--levels normal,hard] [--json <fichier>]
//       coût par pas de la sim + IA (10 bots), échantillon p99, coût et taille de l'instantané réseau,
//       variante « Manager » (options d'équipe + fatigue de match).
//   node scripts/calibrate-tactics.mjs --arena [--n 10] [--half 180] [--level normal] [--seed 1] [--json <fichier>]
//       statistiques de matchs de bots de l'Arène : buts, tirs cadrés, gestes, vitesses, power-ups, tacles…
//
// Méthode du banc (design engine §12) : chauffe JIT de 3 matchs, puis chronométrage de matchs entiers
// (process.hrtime autour de la boucle, sans minuteur par pas) ⇒ µs/pas moyen ; un pas sur 100 est chronométré
// à part pour le p99. Le temps CPU du processus est aussi mesuré (cpuUsPerStep) : il reste fiable quand d'autres
// processus chargent la machine (le temps mural, lui, explose).
//
// Ce module exporte aussi les fonctions de match (playStrategyMatch, playFormationMatch, acceptance…) :
// tests/tactics-matrix.test.js rejoue le match échantillon de la matrice validée pour détecter une matrice périmée.
import os from "node:os";
import { writeFileSync, readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { ArenaSim } from "../shared/action/sim.js";
import { ArenaBrain } from "../shared/action/bot.js";
import { TACTICS_VERSION, STRATEGY_TACTICS, FATIGUE } from "../shared/action/tactics.js";
import { STRATEGIES, FORMATIONS, getPlayer } from "../shared/data/content.js";
import { ManagerEngine } from "../shared/manager/engine.js";
import { buildBotSquad, ROLE_SCORE } from "../shared/manager/ai.js";
import { teamRatings } from "../shared/manager/estimate.js";
import { makeRng } from "../shared/rng.js";

const SELF = fileURLToPath(import.meta.url);
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const IDS_ = ["djilani", "lucien", "thibault", "joffrey", "loic", "patrice", "roland", "theo", "aurelien", "yacine"];
const r1 = v => Math.round(v * 10) / 10, r2 = v => Math.round(v * 100) / 100, r3 = v => Math.round(v * 1000) / 1000;
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
const sd = a => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const pct = (arr, q) => { const v = [...arr].sort((a, b) => a - b); return v[Math.min(v.length - 1, Math.floor(q * v.length))]; };

// ── Effectifs de calibration : deux paires équilibrées (titulaires 2-2, gardien en premier, 3 remplaçants) ──
export const SQUAD_PAIRS = [
  [{ lineup: ["djilani", "lucien", "thibault", "joffrey", "loic"], bench: ["mederic", "guillaume", "henry"] },
   { lineup: ["patrice", "roland", "theo", "aurelien", "yacine"], bench: ["romain", "franck", "david"] }],
  [{ lineup: ["henry", "guillaume", "thibault", "david", "yacine"], bench: ["lucien", "joffrey", "loic"] },
   { lineup: ["patrice", "roland", "romain", "mederic", "franck"], bench: ["theo", "aurelien", "djilani"] }],
];
export const STRAT_IDS = STRATEGIES.map(s => s.id);
export const FORMATION_IDS = Object.keys(FORMATIONS);
export const FINAL_THIRD_U = 26.7, BACK_U = 12; // m depuis sa propre ligne de but (terrain de 40 m)

// graine d'un match : hachage FNV-1a de la clé (paire, i) ⇒ indépendante de l'ordre et du nombre de workers
export function seedOf(base, key) {
  let h = 0x811c9dc5;
  for (let k = 0; k < key.length; k++) { h ^= key.charCodeAt(k); h = Math.imul(h, 0x01000193); }
  return (base + (h >>> 0)) >>> 0;
}

// Effectifs et côtés du match i : bit 0 = effectif de la ligne, bit 1 = côté, bit 2 = paire d'effectifs.
function setupOf(i, row, col) {
  const pair = SQUAD_PAIRS[(i >> 2) % SQUAD_PAIRS.length];
  const rs = pair[i & 1], cs = pair[1 - (i & 1)];
  const rowHome = ((i >> 1) & 1) === 0;
  const R = { name: "Ligne", lineup: [...rs.lineup], bench: [...rs.bench], ...row }, C = { name: "Colonne", lineup: [...cs.lineup], bench: [...cs.bench], ...col };
  return { home: rowHome ? R : C, away: rowHome ? C : R, rt: rowHome ? 0 : 1 };
}

const uOf = (t, x) => (t === 0 ? x + 20 : 20 - x);

// Remplacements identiques pour les deux équipes (manager « raisonnable », comme en match réel où l'on dispose
// de 3 remplaçants) : dès 40 % du match, le joueur de champ le plus fatigué sort sous 45 d'énergie (55 dans le
// dernier tiers), remplacé par le meilleur profil du banc pour son rôle. Sans cela, la matrice pénaliserait à tort
// les stratégies coûteuses en énergie (pressing, attaque), que tout manager gère par les changements.
export function autoSubs(e) {
  if (e.time < e.maxTime * 0.4 || e.phase !== "play") return;
  for (const side of ["home", "away"]) {
    const t = e.teams[side]; if (t.subsLeft <= 0 || !t.bench.length) continue;
    const keeper = e.keeperOf(side);
    const tired = e.onPitch(side).filter(id => id !== keeper).map(id => e.pl[id]).sort((x, y) => x.stamina - y.stamina || (x.id < y.id ? -1 : 1))[0];
    if (!tired || tired.stamina >= (e.time > e.maxTime * 0.66 ? 55 : 45)) continue;
    const role = FORMATIONS[t.formation].roles[tired.slot] || "mid";
    const inId = t.bench.map(getPlayer).sort((p, q) => ROLE_SCORE[role](q) - ROLE_SCORE[role](p) || (p.id < q.id ? -1 : 1))[0].id;
    e.applyCommand({ side, type: "sub", out: tired.id, in: inId });
  }
}
function playOut(e, each) { let k = 0; while (e.tick()) { if (++k % 10 === 0) autoSubs(e); each?.(); } }

/** Un match de la matrice : stratégie `a` (ligne) contre `b` (colonne), formation 2-2 des deux côtés. */
export function playStrategyMatch({ a, b, i, seed, half }) {
  const { home, away, rt } = setupOf(i, { strategy: a, formation: "2-2" }, { strategy: b, formation: "2-2" });
  const e = new ManagerEngine({ home, away, seed, halfTicks: half });
  const half1 = [0, 0];
  playOut(e, () => { if (e.half === 1) { half1[0] = e.sim.score[0]; half1[1] = e.sim.score[1]; } });
  const sim = e.sim, tot = Math.max(1, sim.possSteps[0] + sim.possSteps[1]);
  const side = t => {
    const st = e.teams[t ? "away" : "home"].stats, m = e.brain.metrics[t];
    return { g: sim.score[t], g1: half1[t], poss: r2(sim.possSteps[t] / tot * 100), shots: st.shots, onT: st.onTarget, xg: r2(st.xg), passes: st.passes, passesOk: st.passesOk,
      line: r2(m.defPlans ? m.lineSum / m.defPlans : 0), press2: r3(m.defPlans ? m.press2 / m.defPlans : 0), long: m.throughs + m.lobs, fouls: st.fouls, tackles: st.tackles,
      energy: r1(mean(sim.players.filter(p => p.team === t && p.slot % 5).map(p => p.energy))), subs: st.subs };
  };
  return { a, b, i, seed, R: side(rt), C: side(1 - rt) };
}

/** Un match de formation : formation `f` (ligne) contre 2-2, stratégie équilibre des deux côtés. */
export function playFormationMatch({ f, i, seed, half }) {
  const { home, away, rt } = setupOf(i, { strategy: "equilibre", formation: f }, { strategy: "equilibre", formation: "2-2" });
  const e = new ManagerEngine({ home, away, seed, halfTicks: half });
  let poss = 0, high = 0, back = 0, def = 0, line = 0, k = 0;
  while (e.step()) {
    if (++k % 3) continue;
    if (k % 30 === 0) autoSubs(e);
    const s = e.sim; if (s.phase !== "play") continue;
    const o = s.owner(); if (!o) continue;
    let nHigh = 0, nBack = 0, deepest = 99;
    for (const p of s.players) if (p.team === rt && p.slot % 5) { const v = uOf(rt, p.x); if (v > FINAL_THIRD_U) nHigh++; if (v < BACK_U) nBack++; if (v < deepest) deepest = v; }
    if (o.team === rt) { poss++; if (nHigh >= 2) high++; if (nBack >= 2) back++; } else { def++; line += deepest; }
  }
  const sim = e.sim;
  return { f, i, seed, gf: sim.score[rt], ga: sim.score[1 - rt], poss, high, back, def, line: r2(line) };
}

// ── Agrégation et critères d'acceptation (W-055 A6) ──
export function aggregateStrategies(rows, ids = STRAT_IDS) {
  const by = new Map();
  for (const r of rows) { const k = r.a + "|" + r.b; if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  const gd = {}, se = {}, poss = {}, n = {}, gf = {}, prof = {};
  for (const a of ids) { gd[a] = {}; se[a] = {}; poss[a] = {}; n[a] = {}; gf[a] = {}; }
  // une cellule (a, b) réunit les matchs a–b (point de vue de la ligne) et b–a (inversés) ⇒ matrice antisymétrique
  // vue (me, opp) d'une stratégie dans chaque match où elle joue, diagonale comprise pour sa cellule
  const views = (a, b) => {
    const direct = (by.get(a + "|" + b) || []).map(r => ({ me: r.R, op: r.C }));
    const mirror = a === b ? [] : (by.get(b + "|" + a) || []).map(r => ({ me: r.C, op: r.R }));
    return [...direct, ...mirror];
  };
  for (const a of ids) for (const b of ids) {
    const c = views(a, b); if (!c.length) continue;
    const g = c.map(x => x.me.g - x.op.g);
    gd[a][b] = r2(mean(g)); se[a][b] = r2(sd(g) / Math.sqrt(g.length)); poss[a][b] = r1(mean(c.map(x => x.me.poss))); n[a][b] = g.length; gf[a][b] = r2(mean(c.map(x => x.me.g)));
  }
  // profil moyen de chaque stratégie contre les 5 autres (diagonale exclue) : identité mesurée
  for (const s of ids) {
    const v = ids.filter(o => o !== s).flatMap(o => views(s, o)); if (!v.length) continue;
    const k = f => r2(mean(v.map(f)));
    prof[s] = { gf: k(x => x.me.g), ga: k(x => x.op.g), gf1: k(x => x.me.g1), ga1: k(x => x.op.g1), poss: r1(mean(v.map(x => x.me.poss))), shots: k(x => x.me.shots), shotsA: k(x => x.op.shots),
      xg: k(x => x.me.xg), xga: k(x => x.op.xg), passes: k(x => x.me.passes), passOk: k(x => (x.me.passes ? x.me.passesOk / x.me.passes : 0)), long: k(x => x.me.long),
      line: k(x => x.me.line), press2: k(x => x.me.press2), tackles: k(x => x.me.tackles), fouls: k(x => x.me.fouls), energy: r1(mean(v.map(x => x.me.energy))) };
  }
  const goals = rows.map(r => r.R.g + r.C.g), shots = rows.reduce((s, r) => s + r.R.shots + r.C.shots, 0), onT = rows.reduce((s, r) => s + r.R.onT + r.C.onT, 0);
  return { gd, se, poss, n, gf, goals: r2(mean(goals)), goalsPerTeam: r2(mean(goals) / 2), onTargetPct: r1(shots ? onT / shots * 100 : 0),
    shotsPerMatch: r1(shots / Math.max(1, rows.length)), profile: prof };
}

export function aggregateFormations(rows) {
  const out = {};
  for (const f of FORMATION_IDS) {
    const rs = rows.filter(r => r.f === f); if (!rs.length) continue;
    const poss = rs.reduce((s, r) => s + r.poss, 0), def = rs.reduce((s, r) => s + r.def, 0);
    const g = rs.map(r => r.gf - r.ga);
    out[f] = { strikersHigh: r3(rs.reduce((s, r) => s + r.high, 0) / Math.max(1, poss)), holdersBack: r3(rs.reduce((s, r) => s + r.back, 0) / Math.max(1, poss)),
      defLine: r2(rs.reduce((s, r) => s + r.line, 0) / Math.max(1, def)), gdVs22: r2(mean(g)), se: r2(sd(g) / Math.sqrt(g.length)), n: rs.length };
  }
  return out;
}

/** Critères d'acceptation W-055 A6 (+ contrôles de bon sens) : liste de { id, ok, info }. */
export function acceptance(M) {
  const ids = Object.keys(M.gd), out = [];
  const dom = ids.filter(s => ids.filter(o => o !== s).every(o => (M.gd[s][o] ?? 0) > 0));
  out.push({ id: "no-dominant", ok: dom.length === 0, info: dom.length ? "dominante : " + dom.join(", ") : "aucune stratégie ne bat les 5 autres" });
  const pe = M.poss?.possession?.equilibre;
  out.push({ id: "possession>=56", ok: pe >= 56, info: `possession contre équilibre : ${pe} %` });
  const F = M.formations || {};
  if (F["1-1-2"] && F["2-2"]) out.push({ id: "1-1-2 two strikers", ok: F["1-1-2"].strikersHigh >= 0.35 && F["1-1-2"].strikersHigh >= F["2-2"].strikersHigh + 0.15, info: `deux joueurs dans le dernier tiers (possession) : 1-1-2 ${F["1-1-2"].strikersHigh} / 2-2 ${F["2-2"].strikersHigh}` });
  if (F["2-1-1"] && F["2-2"]) out.push({ id: "2-1-1 two holders", ok: F["2-1-1"].holdersBack >= 0.6 && F["2-1-1"].holdersBack >= F["2-2"].holdersBack + 0.15, info: `deux défenseurs restent derrière (possession) : 2-1-1 ${F["2-1-1"].holdersBack} / 2-2 ${F["2-2"].holdersBack}` });
  // contrôle du protocole : une stratégie contre elle-même doit donner un écart nul aux erreurs de mesure près
  // (|gd| < 3 erreurs types, ou < 0,3 but) — sinon effectifs, côtés ou graines ne sont pas équilibrés
  const diag = ids.filter(s => M.gd[s][s] != null);
  if (diag.length) out.push({ id: "diagonal noise", ok: diag.every(s => Math.abs(M.gd[s][s]) < Math.max(0.3, 3 * (M.se?.[s]?.[s] ?? 0))), info: "diagonales (bruit) : " + diag.map(s => `${M.gd[s][s]}±${M.se?.[s]?.[s]}`).join(" ") });
  if (M.onTargetPct != null) out.push({ id: "on-target 35-65", ok: M.onTargetPct >= 35 && M.onTargetPct <= 65, info: `tirs cadrés ${M.onTargetPct} %` });
  return out;
}

// ── Estimateur des matchs de fond : matchs de clubs virtuels, ajustement de Poisson ──
export function playEstimatorMatch({ i, seed, half }) {
  const rng = makeRng(seed);
  const lv = ["stagiaire", "chercheur", "nobel"];
  const h = buildBotSquad(rng, [], lv[i % 3]), a = buildBotSquad(rng, [...h.lineup, ...h.bench], lv[(i + 1 + (i >> 2)) % 3]);
  h.strategy = rng.pick(STRAT_IDS); a.strategy = rng.pick(STRAT_IDS);
  const e = new ManagerEngine({ home: { name: "H", ...h }, away: { name: "A", ...a }, seed: (seed ^ 0x5bd1e995) >>> 0, halfTicks: half });
  while (e.tick());
  return { i, home: { lineup: h.lineup, formation: h.formation, strategy: h.strategy }, away: { lineup: a.lineup, formation: a.formation, strategy: a.strategy }, score: [...e.sim.score] };
}

// régression de Poisson (lien log) par Newton–Raphson : y ~ Poisson(exp(X·β))
function poissonFit(X, y, iters = 40) {
  const k = X[0].length; let b = new Array(k).fill(0); b[0] = Math.log(Math.max(0.05, mean(y)));
  for (let it = 0; it < iters; it++) {
    const g = new Array(k).fill(0), H = Array.from({ length: k }, () => new Array(k).fill(0));
    for (let r = 0; r < X.length; r++) {
      const x = X[r]; const mu = Math.exp(x.reduce((s, v, j) => s + v * b[j], 0));
      for (let j = 0; j < k; j++) { g[j] += (y[r] - mu) * x[j]; for (let l = 0; l < k; l++) H[j][l] += mu * x[j] * x[l]; }
    }
    for (let j = 0; j < k; j++) H[j][j] += 1e-6;
    const d = solve(H, g); b = b.map((v, j) => v + d[j]);
    if (Math.max(...d.map(Math.abs)) < 1e-9) break;
  }
  return b;
}
function solve(A, v) { // élimination de Gauss avec pivot partiel
  const n = v.length, M = A.map((r, i) => [...r, v[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) { let s = M[r][n]; for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k]; x[r] = s / M[r][r]; }
  return x;
}

export function fitEstimator(rows, matrix, half = 600) {
  const X = [], y = [];
  const mg = matrix.meta?.goalsPerTeam || 1, scale = half / 600;
  for (const r of rows) for (const [me, op, g] of [[r.home, r.away, r.score[0]], [r.away, r.home, r.score[1]]]) {
    const a = teamRatings(me), d = teamRatings(op);
    const gd = matrix.gd?.[me.strategy]?.[op.strategy] ?? 0;
    X.push([1, (a.att - d.def) / 50, (a.ctl - d.ctl) / 50, -(d.gk - 60) / 50, gd / mg]); y.push(g / scale);
  }
  const b = poissonFit(X, y);
  return { G: r3(Math.exp(b[0])), kA: r2(b[1]), kC: r2(b[2]), kK: r2(b[3]), kS: r2(b[4]), meanGoals: mg, fittedOn: rows.length, meanObserved: r2(mean(y)) };
}

// ── Exécution parallèle (worker_threads) ──
const RUNNERS = { strat: playStrategyMatch, form: playFormationMatch, est: playEstimatorMatch };
// --tweak '{"possession":{"risk":0.1}}' : réglages d'exploration appliqués à STRATEGY_TACTICS dans chaque worker
// (jamais avec --write : la matrice validée est toujours mesurée sur les réglages du dépôt)
export function applyTweak(tw) {
  if (!tw) return;
  if (tw.FATIGUE) Object.assign(FATIGUE, tw.FATIGUE);
  for (const [id, v] of Object.entries(tw)) if (STRATEGY_TACTICS[id]) for (const [k, x] of Object.entries(v)) STRATEGY_TACTICS[id][k] = x && typeof x === "object" && !Array.isArray(x) ? { ...STRATEGY_TACTICS[id][k], ...x } : x;
}
if (!isMainThread && workerData?.calib) {
  applyTweak(workerData.tweak);
  const out = []; for (const j of workerData.jobs) out.push({ id: j.id, r: RUNNERS[j.kind](j) });
  parentPort.postMessage(out);
}

export async function runJobs(jobs, workers, tweak = null) {
  const W = Math.max(1, Math.min(workers, jobs.length));
  if (W === 1) { applyTweak(tweak); return jobs.map(j => RUNNERS[j.kind](j)); }
  const parts = Array.from({ length: W }, () => []);
  jobs.forEach((j, k) => parts[k % W].push(j)); // l'agrégation retrie par id ⇒ indépendante de W
  const res = await Promise.all(parts.map(p => new Promise((ok, ko) => {
    const w = new Worker(SELF, { workerData: { calib: true, jobs: p, tweak } });
    w.once("message", ok); w.once("error", ko);
  })));
  return res.flat().sort((x, y) => x.id - y.id).map(x => x.r);
}

export function strategyJobs(n, half, seed, pairs) {
  const jobs = []; let id = 0;
  const list = pairs || [...STRAT_IDS.flatMap((a, k) => STRAT_IDS.slice(k + 1).map(b => [a, b])), ...STRAT_IDS.map(a => [a, a])];
  for (const [a, b] of list) {
    const nn = a === b && !pairs ? Math.max(8, Math.round(n / 2 / 8) * 8) : n; // diagonales : contrôle du bruit, moitié moins
    for (let i = 0; i < nn; i++) jobs.push({ id: id++, kind: "strat", a, b, i, half, seed: seedOf(seed, `${a}|${b}|${i}`) });
  }
  return jobs;
}
function formationJobs(n, half, seed, only) {
  const jobs = []; let id = 0;
  for (const f of only || FORMATION_IDS) for (let i = 0; i < n; i++) jobs.push({ id: id++, kind: "form", f, i, half, seed: seedOf(seed, `F${f}|${i}`) });
  return jobs;
}

// ── Banc et statistiques de l'Arène (étapes 2–3) ──
const MANAGER = { fatigue: true, opponentDebuffs: true, teams: [{ formation: "2-2", strategy: "pressing", synergy: { Vision: 3 } }, { formation: "1-1-2", strategy: "possession", talk: "brainstorm" }] };
const newMatch = (seed, half, level, extra = {}) => { const sim = new ArenaSim({ slots: IDS_.map(c => ({ charId: c })), seed, halfSeconds: half, ...extra }); return { sim, brain: new ArenaBrain(sim, level) }; };
const machine = () => ({ cores: os.availableParallelism?.() ?? os.cpus().length, cpu: os.cpus()[0]?.model, node: process.version, platform: process.platform, load: os.loadavg(), tacticsVersion: TACTICS_VERSION, date: new Date().toISOString() });

function benchLevel(level, extra, N, HALF, SEED) {
  for (let i = 0; i < 3; i++) { const { sim, brain } = newMatch(900 + i, 60, level, extra); while (true) { brain.update(); if (!sim.step()) break; } }
  const perMatch = [], samples = [];
  for (let m = 0; m < N; m++) {
    const { sim, brain } = newMatch(SEED + m, HALF, level, extra);
    let steps = 0; const c0 = process.cpuUsage(), t0 = process.hrtime.bigint();
    while (true) {
      if (steps % 100 === 99) { const a = process.hrtime.bigint(); brain.update(); const r = sim.step(); samples.push(Number(process.hrtime.bigint() - a) / 1e3); steps++; if (!r) break; continue; }
      brain.update(); steps++; if (!sim.step()) break;
    }
    const cu = process.cpuUsage(c0);
    perMatch.push({ steps, us: Number(process.hrtime.bigint() - t0) / 1e3 / steps, ms: Number(process.hrtime.bigint() - t0) / 1e6, cpu: (cu.user + cu.system) / steps });
  }
  // instantané réseau : un sur trois pas (≈ 20 Hz) pendant un match
  const { sim, brain } = newMatch(SEED, Math.min(HALF, 60), level, extra);
  let snapUs = 0, snaps = 0, bytes = 0, maxBytes = 0;
  for (let i = 0; ; i++) {
    brain.update(); const r = sim.step();
    if (i % 3 === 2) { const a = process.hrtime.bigint(); const s = JSON.stringify(sim.snapshot()); snapUs += Number(process.hrtime.bigint() - a) / 1e3; snaps++; bytes += s.length; maxBytes = Math.max(maxBytes, s.length); }
    if (!r) break;
  }
  const us = perMatch.map(x => x.us);
  return { level, variant: extra === MANAGER ? "manager" : "arena", matches: N, half: HALF, stepsPerMatch: Math.round(perMatch.reduce((s, x) => s + x.steps, 0) / N),
    usPerStep: { mean: r1(us.reduce((s, x) => s + x, 0) / N), min: r1(Math.min(...us)), median: r1(pct(us, 0.5)) },
    cpuUsPerStep: { mean: r1(perMatch.reduce((s, x) => s + x.cpu, 0) / N), min: r1(Math.min(...perMatch.map(x => x.cpu))) }, p99us: r1(pct(samples, 0.99)), msPerMatch: r1(pct(perMatch.map(x => x.ms), 0.5)),
    snapshot: { usMean: r1(snapUs / snaps), bytesMean: Math.round(bytes / snaps), bytesMax: maxBytes } };
}

function arenaStats(level, N, HALF, SEED) {
  const rows = [];
  for (let m = 0; m < N; m++) {
    const { sim, brain } = newMatch(SEED + m, HALF, level);
    const speeds = []; let sprint = 0, n = 0, k = 0;
    while (true) {
      brain.update(); const r = sim.step(); k++;
      if (sim.phase === "play" && k % 3 === 0) for (const p of sim.players) if (p.slot % 5) { speeds.push(Math.hypot(p.vx, p.vz)); n++; if (p.sprinting) sprint++; }
      if (!r) break;
    }
    const ev = sim.events, c = t => ev.filter(e => e.type === t).length;
    const shots = ev.filter(e => e.type === "SHOT"), skills = {}, pu = {};
    for (const e of ev) { if (e.type === "SKILL") skills[e.move] = (skills[e.move] || 0) + 1; if (e.type === "POWERUP") pu[e.effect] = (pu[e.effect] || 0) + 1; }
    rows.push({ seed: SEED + m, score: sim.score.join("-"), goals: sim.score[0] + sim.score[1], shots: shots.length, onTarget: shots.filter(e => e.onTarget).length, xg: r1(shots.reduce((s, e) => s + e.xg, 0)),
      saves: c("SAVE"), misses: c("MISS"), blocks: c("BLOCK"), posts: c("POST"), skills, powerups: pu,
      tackles: c("TACKLE"), slides: ev.filter(e => e.type === "TACKLE" && e.slide).length, smothers: ev.filter(e => e.type === "TACKLE" && e.smother).length,
      fouls: c("FOUL"), penalties: c("PENALTY"), calls: c("CALL"), medSpeed: r1(pct(speeds, 0.5) * 10) / 10, over55: r1(speeds.filter(v => v > 5.5).length / speeds.length * 100), sprintPct: r1(sprint / n * 100) });
  }
  const avg = k => r1(rows.reduce((s, x) => s + x[k], 0) / rows.length);
  const gest = {}; for (const r of rows) for (const [m, v] of Object.entries(r.skills)) gest[m] = (gest[m] || 0) + v;
  const totG = Object.values(gest).reduce((s, v) => s + v, 0) || 1;
  return { level, matches: N, half: HALF, avg: { goals: avg("goals"), shots: avg("shots"), onTargetPct: r1(rows.reduce((s, x) => s + x.onTarget, 0) / Math.max(1, rows.reduce((s, x) => s + x.shots, 0)) * 100), xg: avg("xg"), saves: avg("saves"), misses: avg("misses"), blocks: avg("blocks"), slides: avg("slides"), smothers: avg("smothers"), fouls: avg("fouls"), penalties: avg("penalties"), calls: avg("calls"), medSpeed: avg("medSpeed"), over55Pct: avg("over55"), sprintPct: avg("sprintPct") },
    gestures: Object.fromEntries(Object.entries(gest).map(([m, v]) => [m, `${v} (${r1(v / totG * 100)} %)`])), rows };
}

// ── Affichage ──
function printMatrix(M) {
  const ids = Object.keys(M.gd), w = 12;
  const head = "ligne\\col".padEnd(w) + ids.map(s => s.slice(0, 10).padStart(w)).join("");
  console.log("\nDifférence de buts par match (ligne − colonne) ± erreur type :\n" + head);
  for (const a of ids) console.log(a.padEnd(w) + ids.map(b => (M.gd[a][b] == null ? "" : `${M.gd[a][b] >= 0 ? "+" : ""}${M.gd[a][b].toFixed(2)}±${(M.se[a][b] ?? 0).toFixed(2)}`).padStart(w)).join(""));
  console.log("\nPossession (%) de la ligne :\n" + head);
  for (const a of ids) console.log(a.padEnd(w) + ids.map(b => String(M.poss[a][b] ?? "").padStart(w)).join(""));
  console.log("\nProfil (en ligne, contre les 5 autres) :");
  for (const [s, p] of Object.entries(M.profile || {})) console.log(s.padEnd(w), JSON.stringify(p));
  console.log(`buts/match ${M.goals} · tirs cadrés ${M.onTargetPct} % · tirs/match ${M.shotsPerMatch}`);
}

// JSON lisible et stable pour le dépôt : une ligne par stratégie (ou par clé de second niveau)
export function matrixJson(M) {
  const top = Object.entries(M).map(([k, v]) => {
    if (!v || typeof v !== "object" || Array.isArray(v)) return ` ${JSON.stringify(k)}: ${JSON.stringify(v)}`;
    return ` ${JSON.stringify(k)}: {\n` + Object.entries(v).map(([k2, v2]) => `  ${JSON.stringify(k2)}: ${JSON.stringify(v2)}`).join(",\n") + "\n }";
  });
  return "{\n" + top.join(",\n") + "\n}\n";
}

// ── Point d'entrée ──
async function main() {
  const args = process.argv.slice(2);
  const opt = (k, d) => { const i = args.indexOf("--" + k); return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : d; };
  const has = k => args.includes("--" + k);
  const SEED = +opt("seed", 1), WORKERS = +opt("workers", Math.max(1, Math.min(6, (os.availableParallelism?.() ?? 4) - 1)));
  let out;
  if (has("bench")) {
    const N = +opt("n", 10), HALF = +opt("half", 180);
    out = { mode: "bench", machine: machine(), results: [] };
    for (const l of opt("levels", "normal,hard").split(",")) { out.results.push(benchLevel(l, {}, N, HALF, SEED)); console.log(JSON.stringify(out.results.at(-1))); }
    out.results.push(benchLevel("hard", MANAGER, N, HALF, SEED)); console.log(JSON.stringify(out.results.at(-1)));
    console.log("machine", JSON.stringify(out.machine));
  } else if (has("arena")) {
    out = { mode: "arena", machine: machine(), ...arenaStats(opt("level", "normal"), +opt("n", 10), +opt("half", 180), SEED) };
    const { rows, ...summary } = out; console.log(JSON.stringify(summary, null, 1));
  } else if (has("estimator")) {
    const N = +opt("n", 360), HALF = +opt("half", 600), t0 = Date.now();
    const { TACTICS_MATRIX } = await import("../shared/manager/tactics-matrix.js");
    const jobs = Array.from({ length: N }, (_, i) => ({ id: i, kind: "est", i, half: HALF, seed: seedOf(SEED, "E" + i) }));
    const rows = await runJobs(jobs, WORKERS);
    const fit = fitEstimator(rows, TACTICS_MATRIX, HALF);
    out = { mode: "estimator", machine: machine(), half: HALF, fit, seconds: r1((Date.now() - t0) / 1000), rows };
    console.log(JSON.stringify({ fit, seconds: out.seconds }));
    if (has("write")) {
      const body = "// Constantes de l'estimateur des matchs de fond (estimate.js). Généré par\n"
        + "// `node scripts/calibrate-tactics.mjs --estimator --write` — ne pas modifier à la main.\n"
        + `// Ajustement de Poisson (maximum de vraisemblance) sur ${fit.fittedOn} matchs simulés de clubs virtuels (2 × ${HALF / 10} s de jeu,\n`
        + `// niveaux et stratégies variés), moteur TACTICS_VERSION ${TACTICS_VERSION}.\n`
        + "// G : buts moyens d'une équipe sur un match court (2 × 60 s de jeu) entre équipes égales ;\n"
        + "// kA / kC / kK : poids attaque-défense, contrôle (milieu), gardien adverse ; kS : écart tactique mesuré\n"
        + "// (différence de buts de la matrice divisée par meanGoals = buts par équipe et par match de la matrice).\n"
        + `export const ESTIMATE = ${JSON.stringify({ G: fit.G, kA: fit.kA, kC: fit.kC, kK: fit.kK, kS: fit.kS, meanGoals: fit.meanGoals, fittedOn: fit.fittedOn, version: TACTICS_VERSION })};\n`;
      writeFileSync(ROOT + "shared/manager/estimate.data.js", body); console.log("écrit shared/manager/estimate.data.js");
    }
  } else {
    // matrice tactique (stratégies + formations)
    const N = +opt("n", 48), NF = +opt("nf", 32), HALF = +opt("half", 1200), t0 = Date.now();
    const doS = !has("formations") || has("strategies") || has("matrix"), doF = !has("strategies") || has("formations") || has("matrix");
    const pairs = opt("pairs", null)?.split(";").map(p => p.split(","));
    const fOnly = opt("only", null)?.split(",");
    const TWEAK = opt("tweak", null) ? JSON.parse(opt("tweak")) : null;
    if (TWEAK && has("write")) { console.error("--tweak est incompatible avec --write"); process.exit(2); }
    // --from <fichier --json précédent> : ré-agrège les matchs déjà joués (même version du moteur) sans les rejouer
    const FROM = opt("from", null) ? JSON.parse(readFileSync(opt("from"), "utf8")) : null;
    if (FROM && FROM.machine?.tacticsVersion !== TACTICS_VERSION) { console.error(`--from : mesure faite avec TACTICS_VERSION ${FROM.machine?.tacticsVersion}, moteur actuel ${TACTICS_VERSION}`); process.exit(2); }
    const M = { meta: { version: TACTICS_VERSION, provisional: false, n: N, nf: NF, half: HALF, seedBase: SEED, date: new Date().toISOString().slice(0, 10), squads: SQUAD_PAIRS, generator: "scripts/calibrate-tactics.mjs" } };
    if (FROM) Object.assign(M.meta, { n: FROM.matrix.meta.n, nf: FROM.matrix.meta.nf, half: FROM.matrix.meta.half, seedBase: FROM.matrix.meta.seedBase, date: FROM.matrix.meta.date });
    let srows = [], frows = [];
    if (doS) { srows = FROM ? FROM.rows.strategies : await runJobs(strategyJobs(N, HALF, SEED, pairs), WORKERS, TWEAK); const A = aggregateStrategies(srows); M.meta.goalsPerTeam = A.goalsPerTeam; delete A.goalsPerTeam; Object.assign(M, A); if (pairs) { for (const [a, b] of pairs) console.log(`${a} vs ${b}: gd ${M.gd[a][b]} ± ${M.se[a][b]}, possession ${M.poss[a][b]} %, buts/match ${M.goals}`); } else printMatrix(M); }
    if (doF) { frows = FROM ? FROM.rows.formations : await runJobs(formationJobs(NF, HALF, SEED, fOnly), WORKERS, TWEAK); M.formations = aggregateFormations(frows); console.log("\nFormations (équilibre contre 2-2 équilibre) :"); for (const [f, v] of Object.entries(M.formations)) console.log(f.padEnd(6), JSON.stringify(v)); }
    if (doS && !pairs) { // match échantillon rejoué par le test de la matrice (détecte une matrice périmée)
      const j = strategyJobs(M.meta.n, M.meta.half, M.meta.seedBase, [["possession", "pressing"]])[3]; const r = playStrategyMatch(j);
      M.meta.probe = { a: j.a, b: j.b, i: j.i, seed: j.seed, half: j.half, gf: r.R.g, ga: r.C.g, poss: r.R.poss };
    }
    const acc = doS ? acceptance(M) : [];
    if (doS) { console.log("\nAcceptation W-055 A6 :"); for (const c of acc) console.log((c.ok ? "  OK    " : "  ÉCHEC ") + c.id + " — " + c.info); }
    M.meta.seconds = r1((Date.now() - t0) / 1000); M.meta.workers = WORKERS;
    console.log(`durée ${M.meta.seconds} s, ${srows.length + frows.length} matchs, ${WORKERS} workers`);
    out = { mode: "matrix", machine: machine(), matrix: M, acceptance: acc, rows: { strategies: srows, formations: frows } };
    if (has("write")) {
      if (!doS || !doF || pairs || fOnly) { console.error("--write exige la mesure complète (stratégies et formations, toutes les paires)"); process.exit(2); }
      const { seconds, workers, ...meta } = M.meta; // le fichier ne dépend pas de la machine
      writeFileSync(ROOT + "shared/manager/tactics-matrix.json", matrixJson({ ...M, meta }));
      console.log("écrit shared/manager/tactics-matrix.json");
    }
    const jp = opt("json", null); if (jp) writeFileSync(jp, JSON.stringify(out, null, 1));
    if (has("check") && acc.some(c => !c.ok)) process.exit(1);
    return;
  }
  const jp = opt("json", null); if (jp) writeFileSync(jp, JSON.stringify(out, null, 1));
}

if (isMainThread && process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main();
