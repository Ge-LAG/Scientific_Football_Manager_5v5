// Défis du jour : stockage local (ll.challenges) et raccordement aux fins de match.
// La logique (génération, évaluation, série) vit dans shared/challenges.js — module pur.
import { dailyFor, applyMatch, streakOf, diff } from "../../shared/challenges.js";

const KEY = "ll.challenges";

// Date locale « AAAA-MM-JJ » (le fuseau du joueur pilote les défis).
export const localDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function loadChallenges() {
  try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch { return null; }
}
export function saveChallenges(st) {
  try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* stockage indisponible */ }
}

// État du jour courant (créé et persisté à la première lecture du jour).
export function currentChallenges() {
  const prev = loadChallenges();
  const st = dailyFor(localDate(), prev);
  if (st !== prev) saveChallenges(st);
  return st;
}

// Appelé en fin de match (Arène ou Manager, solo ou en ligne) avec le résultat normalisé. Renvoie le bilan du match
// (W-049 A2) : { items, streak, remaining } (diff pur de shared/challenges.js) + state (nouvel état du jour). Un même
// match (identifiant) n'est compté qu'une fois ; son bilan est gardé en mémoire pour un écran de fin remonté.
const recaps = new Map();
export function recordMatchResult(match) {
  if (match?.id && recaps.has(match.id)) return recaps.get(match.id);
  const before = currentChallenges();
  const st = applyMatch(before, match);
  if (st) saveChallenges(st);
  const recap = { ...diff(before, st), state: st };
  if (match?.id) { recaps.set(match.id, recap); while (recaps.size > 8) recaps.delete(recaps.keys().next().value); }
  return recap;
}

export { streakOf };
