// Matrice tactique MESURÉE (W-055 A6, bug B1 « mauvais conseils »).
// Les données viennent de tactics-matrix.json, écrit par `node scripts/calibrate-tactics.mjs --write` :
// des centaines de matchs simulés par le moteur (ArenaSim + cerveau expert), mêmes effectifs des deux côtés
// en moyenne (effectif, côté et paire d'effectifs alternés), seule la stratégie change. Ne pas modifier à la main.
//   gd[a][d]   différence de buts moyenne par match de la stratégie « a » contre « d » (antisymétrique)
//   se[a][d]   erreur type de cette moyenne ; n[a][d] nombre de matchs
//   gf[a][d]   buts marqués par match par « a » contre « d » ; poss[a][d] possession (%) de « a »
//   formations : comportement mesuré de chaque formation (équilibre) contre le 2-2
// Tout ce que l'interface affiche (▲/▼ en match, conseil quand l'adversaire change de stratégie, aide) et les choix
// du Prix Nobel en découlent : ce qui est affiché est ce qui a été mesuré.
import MEASURED from "./tactics-matrix.json" with { type: "json" };
import { STRATEGIES } from "../data/content.js";

export const TACTICS_MATRIX = MEASURED;

const IDS = STRATEGIES.map(s => s.id);
const r2 = v => Math.round(v * 100) / 100;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const has = (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k);
const cell = (tab, a, d) => (has(tab, a) && has(tab[a], d) && Number.isFinite(tab[a][d]) ? tab[a][d] : null);

// Un écart est « établi » s'il vaut au moins 0,3 but par match ET deux erreurs types (≈ 95 % de confiance) :
// en dessous, l'interface reste neutre (·) plutôt que d'afficher un avantage que la mesure ne garantit pas.
export const MIN_GD = 0.3, MIN_Z = 2;

export function gdOf(a, d, M = TACTICS_MATRIX) { return cell(M.gd, a, d) ?? 0; }

/** +1 : avantage établi de « a » contre « d » ; −1 : désavantage établi ; 0 : neutre. */
export function matchupHint(a, d, M = TACTICS_MATRIX) {
  const g = cell(M.gd, a, d); if (g == null || a === d) return 0;
  const se = cell(M.se, a, d) ?? 0;
  if (Math.abs(g) < MIN_GD || Math.abs(g) < MIN_Z * se) return 0;
  return g > 0 ? 1 : -1;
}

// Multiplicateur dérivé (ajustement léger de l'xG AFFICHÉ, engine.xgModOf) : neutre si l'écart n'est pas établi,
// sinon exp(0,35·gd) borné à [0,5 ; 2].
export function deriveMatchup(M = TACTICS_MATRIX) {
  const out = Object.create(null);
  for (const a of IDS) {
    out[a] = Object.create(null);
    for (const d of IDS) out[a][d] = matchupHint(a, d, M) === 0 ? 1 : r2(clamp(Math.exp(0.35 * gdOf(a, d, M)), 0.5, 2));
  }
  return out;
}

// Meilleure réponse mesurée : la stratégie de plus grande différence de buts contre « opp »
// (égalité → ordre de STRATEGIES).
export function bestResponseFrom(M = TACTICS_MATRIX) {
  const out = Object.create(null);
  for (const opp of IDS) {
    let best = IDS[0], bv = -Infinity;
    for (const s of IDS) { const v = gdOf(s, opp, M); if (v > bv + 1e-9) { bv = v; best = s; } }
    out[opp] = best;
  }
  return out;
}

/** Contre ÉTABLI de la stratégie « opp » : { id, gd, se } de la meilleure réponse si son avantage est établi, sinon null. */
export function counterOf(opp, M = TACTICS_MATRIX) {
  if (!IDS.includes(opp)) return null;
  const id = bestResponseFrom(M)[opp];
  return matchupHint(id, opp, M) > 0 ? { id, gd: gdOf(id, opp, M), se: cell(M.se, id, opp) ?? 0 } : null;
}

// Choix selon le score (Prix Nobel en fin de match) — égalité → ordre de STRATEGIES :
/** Stratégie qui encaisse le moins de buts contre « opp » (mesuré) : pour protéger un avantage au score. */
export function safestAgainst(opp, M = TACTICS_MATRIX) {
  let best = IDS[0], bv = Infinity;
  for (const s of IDS) { const v = cell(M.gf, opp, s); if (v != null && v < bv - 1e-9) { bv = v; best = s; } }
  return best;
}
/** Stratégie qui marque le plus de buts contre « opp » (mesuré) : pour revenir au score. */
export function sharpestAgainst(opp, M = TACTICS_MATRIX) {
  let best = IDS[0], bv = -Infinity;
  for (const s of IDS) { const v = cell(M.gf, s, opp); if (v != null && v > bv + 1e-9) { bv = v; best = s; } }
  return best;
}
