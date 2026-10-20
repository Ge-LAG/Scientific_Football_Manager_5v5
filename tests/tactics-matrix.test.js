// Matrice tactique MESURÉE (W-055 A6, bug B1) — tests sur les données COMMITÉES (shared/manager/tactics-matrix.json,
// écrites par `node scripts/calibrate-tactics.mjs --write`) :
// - la matrice correspond au moteur actuel (version, et un match échantillon rejoué à l'identique) ;
// - critères d'acceptation : aucune stratégie dominante, la possession crée la possession, les formations changent
//   le comportement ;
// - tout ce que l'interface et le Prix Nobel en tirent (▲/▼ en match, conseil, aide, contre-choix) est vrai.
import { test } from "node:test";
import assert from "node:assert/strict";
import { TACTICS_MATRIX, matchupHint, counterOf, bestResponseFrom, safestAgainst, sharpestAgainst, MIN_GD, MIN_Z } from "../shared/manager/tactics-matrix.js";
import { MATCHUP, xgModOf } from "../shared/manager/engine.js";
import { BotManager, bestResponse } from "../shared/manager/ai.js";
import { ESTIMATE } from "../shared/manager/estimate.data.js";
import { TACTICS_VERSION } from "../shared/action/tactics.js";
import { STRATEGIES, STRATEGY_BY_ID } from "../shared/data/content.js";
import { playStrategyMatch, acceptance } from "../scripts/calibrate-tactics.mjs";

const M = TACTICS_MATRIX, IDS = STRATEGIES.map(s => s.id);
const established = (a, d) => { const g = M.gd[a][d], se = M.se[a][d]; return a !== d && Math.abs(g) >= MIN_GD && Math.abs(g) >= MIN_Z * se ? Math.sign(g) : 0; };

test("matrice mesurée sur le moteur actuel : version, effectifs, antisymétrie ; un match échantillon rejoué à l'identique", () => {
  assert.equal(M.meta.provisional, false, "matrice mesurée (pas la matrice dessinée provisoire)");
  assert.equal(M.meta.version, TACTICS_VERSION, "matrice mesurée avec la version actuelle du moteur (sinon relancer calibrate-tactics --write)");
  for (const a of IDS) for (const d of IDS) {
    assert.ok(Number.isFinite(M.gd[a][d]) && Number.isFinite(M.se[a][d]) && Number.isFinite(M.poss[a][d]) && Number.isFinite(M.gf[a][d]), `${a}/${d}`);
    if (a !== d) {
      assert.ok(M.n[a][d] >= 96, `${a}/${d} : ${M.n[a][d]} matchs`);
      assert.ok(Math.abs(M.gd[a][d] + M.gd[d][a]) < 0.011, `antisymétrie ${a}/${d}`);
      assert.ok(Math.abs(M.poss[a][d] + M.poss[d][a] - 100) < 0.11, `possession complémentaire ${a}/${d}`);
      assert.ok(Math.abs(M.gd[a][d] - (M.gf[a][d] - M.gf[d][a])) < 0.02, `gd = buts pour − buts contre ${a}/${d}`);
    }
  }
  // le match échantillon de la mesure, rejoué : même score, même possession (le moteur n'a pas changé depuis)
  const p = M.meta.probe, r = playStrategyMatch({ a: p.a, b: p.b, i: p.i, seed: p.seed, half: p.half });
  assert.deepEqual([r.R.g, r.C.g, r.R.poss], [p.gf, p.ga, p.poss], "match échantillon identique");
  assert.equal(ESTIMATE.version, TACTICS_VERSION, "estimateur des matchs de fond ajusté sur le moteur actuel");
  assert.ok(ESTIMATE.fittedOn >= 300, "estimateur ajusté sur ≥ 300 matchs simulés");
});

test("acceptation W-055 A6 : aucune stratégie ne bat les 5 autres ; possession ≥ 56 % contre équilibre ; formations", () => {
  for (const s of IDS) assert.ok(IDS.some(o => o !== s && M.gd[s][o] <= 0), `${s} a une différence de buts positive contre les 5 autres`);
  assert.ok(M.poss.possession.equilibre >= 56, `possession contre équilibre : ${M.poss.possession.equilibre} %`);
  // la stratégie « possession » est celle qui a le plus le ballon contre chaque adversaire
  for (const o of IDS) if (o !== "possession") assert.ok(M.poss.possession[o] > 50, `possession contre ${o} : ${M.poss.possession[o]} %`);
  const F = M.formations;
  assert.ok(F["1-1-2"].strikersHigh >= 0.35 && F["1-1-2"].strikersHigh >= F["2-2"].strikersHigh + 0.15, `1-1-2 : deux attaquants dans le dernier tiers ${F["1-1-2"].strikersHigh} (2-2 ${F["2-2"].strikersHigh})`);
  assert.ok(F["2-1-1"].holdersBack >= 0.6 && F["2-1-1"].holdersBack >= F["2-2"].holdersBack + 0.15, `2-1-1 : deux défenseurs restent derrière ${F["2-1-1"].holdersBack} (2-2 ${F["2-2"].holdersBack})`);
  for (const f of ["1-2-1", "2-1-1", "1-1-2"]) assert.ok(F[f].n >= 32, `${f} : ${F[f].n} matchs`);
  // contrôles du protocole (même fonction que le script) : diagonales nulles aux erreurs près, tirs cadrés réalistes
  const acc = acceptance(M); assert.ok(acc.every(c => c.ok), JSON.stringify(acc.filter(c => !c.ok)));
});

test("▲/▼ et aide : avantage affiché ⇔ avantage mesuré établi ; multiplicateur d'xG affiché cohérent", () => {
  let shown = 0;
  for (const a of IDS) for (const d of IDS) {
    const h = matchupHint(a, d);
    assert.equal(h, established(a, d), `${a} contre ${d} : gd ${M.gd[a][d]} ± ${M.se[a][d]}`);
    assert.equal(h + matchupHint(d, a), 0, "symétrie");
    if (h > 0) { shown++; assert.ok(MATCHUP[a][d] > 1 && xgModOf(a, d) > 1, `${a}/${d} ▲`); }
    else if (h < 0) assert.ok(MATCHUP[a][d] < 1 && xgModOf(a, d) < 1, `${a}/${d} ▼`);
    else assert.equal(MATCHUP[a][d], 1, `${a}/${d} neutre`);
    assert.ok(xgModOf(a, d) >= 0.85 && xgModOf(a, d) <= 1.15, "ajustement d'xG affiché borné à ±15 %");
  }
  assert.ok(shown >= 3, `au moins quelques avantages établis (${shown})`);
});

test("conseil en match et contre-choix du Prix Nobel = meilleure réponse mesurée", () => {
  const BR = bestResponseFrom();
  for (const opp of IDS) {
    const br = bestResponse(opp);
    assert.equal(br, BR[opp]);
    for (const s of IDS) assert.ok(M.gd[s][opp] <= M.gd[br][opp] + 1e-9, `${br} est la meilleure réponse mesurée à ${opp} (pas ${s})`);
    const c = counterOf(opp);
    if (c) assert.deepEqual([c.id, c.gd], [br, M.gd[br][opp]], "toast : contre établi");
    else assert.ok(established(br, opp) <= 0, `pas de contre établi à ${opp} : toast « aucune stratégie »`);
    // fin de match : protéger (le moins de buts encaissés) / revenir (le plus de buts marqués), d'après la mesure
    assert.ok(IDS.every(s => M.gf[opp][safestAgainst(opp)] <= M.gf[opp][s]), "protéger");
    assert.ok(IDS.every(s => M.gf[sharpestAgainst(opp)][opp] >= M.gf[s][opp]), "revenir");
  }
  assert.equal(counterOf("__proto__"), null); assert.equal(counterOf("inconnue"), null);
  // le Prix Nobel applique ces choix (rng = 0 : il tente le contre ; rng ≈ 1 : il ne contre pas au hasard)
  const fakeEng = (oppStrat, myScore = 0, oppScore = 0, time = 100) => ({
    phase: "play", time, maxTime: 1000, activePU: [], pl: {}, onPitch: () => [], keeperOf: () => null, canActivate: () => false, situation: () => ({ players: {} }),
    opp: s => (s === "home" ? "away" : "home"),
    teams: { home: { strategy: STRATEGY_BY_ID.equilibre, score: myScore, subsLeft: 0, bench: [], talk: null, formation: "2-2" }, away: { strategy: STRATEGY_BY_ID[oppStrat], score: oppScore } },
  });
  const stub = v => Object.assign(() => v, { pick: a => a[0], shuffle: a => [...a], int: () => 0 });
  const stratOf = (bot, eng) => bot.think(eng).find(c => c.type === "strategy")?.id ?? "equilibre";
  for (const opp of IDS) {
    assert.equal(stratOf(new BotManager("home", "nobel", stub(0)), fakeEng(opp)), bestResponse(opp), `contre-choix contre ${opp}`);
    assert.equal(stratOf(new BotManager("home", "nobel", stub(0.99)), fakeEng(opp, 0, 1, 900)), sharpestAgainst(opp), `mené en fin de match contre ${opp}`);
    assert.equal(stratOf(new BotManager("home", "nobel", stub(0.99)), fakeEng(opp, 1, 0, 900)), safestAgainst(opp), `devant en fin de match contre ${opp}`);
  }
});
