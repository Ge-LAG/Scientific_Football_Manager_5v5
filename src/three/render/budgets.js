// Budgets de rendu par niveau de qualité (W-057 A6), mesurés avec renderer.info cumulé sur toutes les passes
// d'une image (ombres, scène, post-traitement). Module pur (aucun import three) : partagé par les tests et par
// scripts/render-budget.mjs. « ultra » n'a pas de budget contractuel : cible indicative seulement.

export const BUDGETS = Object.freeze({
  low: Object.freeze({ calls: 90, triangles: 150_000 }),
  medium: Object.freeze({ calls: 110, triangles: 250_000 }),
  high: Object.freeze({ calls: 130, triangles: 450_000 }),
  ultra: Object.freeze({ calls: 150, triangles: 550_000, informative: true }),
});

/**
 * Compare une mesure au budget du niveau.
 * @param {string} level  low | medium | high | ultra
 * @param {{calls:number, triangles:number}} info  compteurs d'une image
 * @returns {{ok:boolean, over:string[], budget:object|null}}
 */
export function checkBudget(level, info) {
  const budget = BUDGETS[level] || null;
  if (!budget) return { ok: true, over: [], budget: null };
  const over = [];
  if (!(info?.calls <= budget.calls)) over.push(`calls ${info?.calls} > ${budget.calls}`);
  if (!(info?.triangles <= budget.triangles)) over.push(`triangles ${info?.triangles} > ${budget.triangles}`);
  return { ok: over.length === 0 || !!budget.informative, over, budget };
}
