// Constantes de l'estimateur des matchs de fond (estimate.js). Généré par
// `node scripts/calibrate-tactics.mjs --estimator --write` — ne pas modifier à la main.
// Ajustement de Poisson (maximum de vraisemblance) sur 360 matchs simulés de clubs virtuels (2 × 60 s de jeu,
// niveaux et stratégies variés), moteur TACTICS_VERSION 2026.10.20-s8.
// G : buts moyens d'une équipe sur un match court (2 × 60 s de jeu) entre équipes égales ;
// kA / kC / kK : poids attaque-défense, contrôle (milieu), gardien adverse ; kS : écart tactique mesuré
// (différence de buts de la matrice divisée par meanGoals = buts par équipe et par match de la matrice).
export const ESTIMATE = {"G":1.268,"kA":1.27,"kC":0.77,"kK":1.45,"kS":0.27,"meanGoals":2.15,"fittedOn":360,"version":"2026.10.20-s8"};
