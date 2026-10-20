// Estimateur rapide et déterministe des matchs de fond de la carrière (W-055 A7, design engine §9).
// Les rencontres entre clubs virtuels ne sont pas regardées : au lieu de simuler 2 × 60 s d'Arène
// (≈ 0,2 s chacune sur le fil principal du navigateur), on tire les buts dans une loi de Poisson dont
// l'espérance dépend des notes d'équipe (attaque, défense, contrôle, gardien), des stratégies (matrice
// tactique mesurée) et des synergies. Coût ≪ 1 ms. Le match du joueur, lui, est toujours simulé.
import { getPlayer, withStats, FORMATIONS, STRATEGY_BY_ID } from "../data/content.js";
import { synergyBonus } from "../data/enrichment.js";
import { makeRng } from "../rng.js";
import { TACTICS_MATRIX } from "./tactics-matrix.js";
import { ESTIMATE } from "./estimate.data.js";

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const W_ATT = { att: 1.4, mid: 1, def: 0.5 }, W_DEF = { att: 0.5, mid: 1, def: 1.4 };

// Notes d'une équipe : attaque, défense, contrôle et gardien (caractéristiques + stratégie + synergies)
export function teamRatings(t) {
  const roles = (FORMATIONS[t.formation] || FORMATIONS["2-2"]).roles;
  const players = (t.lineup || []).slice(0, 5).map(id => withStats(getPlayer(id), t.stats?.[id])).filter(Boolean);
  const mods = { ...(STRATEGY_BY_ID[t.strategy]?.modifiers || {}) };
  for (const [k, v] of Object.entries(synergyBonus(players))) mods[k] = (mods[k] || 0) + v;
  const a = (p, k) => clamp((p.attributs[k] ?? 50) + (mods[k] || 0), 1, 99);
  let att = 0, wa = 0, def = 0, wd = 0, ctl = 0, n = 0;
  players.forEach((p, i) => {
    if (i === 0) return;
    const r = roles[i] || "mid";
    att += W_ATT[r] * (0.45 * a(p, "Finition") + 0.2 * a(p, "Dribble") + 0.2 * a(p, "Vitesse") + 0.15 * a(p, "Sang-froid")); wa += W_ATT[r];
    def += W_DEF[r] * (0.45 * a(p, "Tacle") + 0.2 * a(p, "Force") + 0.2 * a(p, "Vitesse") + 0.15 * a(p, "Sang-froid")); wd += W_DEF[r];
    ctl += 0.5 * a(p, "Vision") + 0.3 * a(p, "Dribble") + 0.2 * a(p, "Endurance"); n++;
  });
  const k = players[0];
  return { att: wa ? att / wa : 50, def: wd ? def / wd : 50, ctl: n ? ctl / n : 50, gk: k ? 0.75 * a(k, "Réflexes") + 0.25 * a(k, "Sang-froid") : 40 };
}

// Espérance de buts de `a` contre `b` (match de halfTicks par mi-temps)
export function expectedGoals(a, b, halfTicks = 600, C = ESTIMATE) {
  const ra = teamRatings(a), rb = teamRatings(b);
  const gd = TACTICS_MATRIX.gd?.[a.strategy]?.[b.strategy] ?? 0;
  const x = C.kA * (ra.att - rb.def) / 50 + C.kC * (ra.ctl - rb.ctl) / 50 - C.kK * (rb.gk - 60) / 50 + C.kS * gd / C.meanGoals;
  return C.G * Math.exp(clamp(x, -2, 2)) * halfTicks / 600;
}

function poisson(lambda, rng) { // Knuth : suffisant pour λ < 10
  const L = Math.exp(-lambda); let k = 0, p = 1;
  do { k++; p *= rng(); } while (p > L && k < 30);
  return k - 1;
}

/**
 * Score estimé d'un match de fond. { home, away } = compositions { lineup, formation, strategy, stats? }.
 * @returns {{ teams: { home: { score: number }, away: { score: number } }, xg: [number, number] }}
 */
export function estimateMatch({ home, away }, { seed = 1, halfTicks = 600 } = {}) {
  const rng = makeRng(seed);
  const lh = expectedGoals(home, away, halfTicks), la = expectedGoals(away, home, halfTicks);
  return { teams: { home: { score: poisson(lh, rng) }, away: { score: poisson(la, rng) } }, xg: [Math.round(lh * 100) / 100, Math.round(la * 100) / 100] };
}
