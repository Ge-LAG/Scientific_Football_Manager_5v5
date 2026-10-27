// Plans de jeu enregistrables du Labo Tactique (W-052 A2) et état initial de l'écran de composition (correctif B3 de
// map/backlog.md §6) — logique PURE (stockage injectable), testable sans React.
//  - Jusqu'à 3 plans dans `ll.tactics` (localStorage) : formation, stratégie, ordre préféré des scientifiques
//    (5 titulaires à leur poste, puis les remplaçants). Valeurs validées sans clés héritées (« constructor »,
//    « __proto__ »… refusés).
//  - Appliquer un plan aux 8 scientifiques RÉELLEMENT draftés : chaque titulaire préféré présent garde son poste ; un
//    poste vacant revient au meilleur scientifique restant pour ce rôle (même notation que la composition automatique).
//  - B3 : au remontage de l'écran (F5, reconnexion, aller-retour vers une autre page), la composition déjà transmise
//    au serveur fait foi ; les préférences du club ne s'appliquent qu'avant la première synchronisation.
import { FORMATIONS, STRATEGY_BY_ID, PLAYER_BY_ID, getPlayer } from "../../../shared/data/content.js";
import { autoLineup, ROLE_SCORE } from "../../../shared/manager/ai.js";

export const PLANS_KEY = "ll.tactics";
export const MAX_PLANS = 3;
export const SYNC_KEY = "ll.setupSync";
const own = (o, k) => typeof k === "string" && Object.prototype.hasOwnProperty.call(o, k);
const isChar = id => own(PLAYER_BY_ID, id);
const local = () => { try { return globalThis.localStorage || null; } catch { return null; } };
const session = () => { try { return globalThis.sessionStorage || null; } catch { return null; } };

/** Plan validé, ou null (formation ou stratégie inconnue). */
export function sanitizePlan(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (!own(FORMATIONS, raw.formation) || !own(STRATEGY_BY_ID, raw.strategy)) return null;
  const order = [];
  if (Array.isArray(raw.order)) for (const id of raw.order.slice(0, 16)) if (isChar(id) && !order.includes(id)) order.push(id);
  const at = Number.isFinite(raw.at) && raw.at > 0 ? Math.floor(raw.at) : 0;
  return { formation: raw.formation, strategy: raw.strategy, order, at };
}
/** Toujours 3 emplacements (plan ou null). Accepte { v, plans } ou un tableau. */
export function sanitizePlans(raw) {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === "object" && Array.isArray(raw.plans) ? raw.plans : [];
  return Array.from({ length: MAX_PLANS }, (_, i) => sanitizePlan(list[i]));
}
export function loadPlans(storage = local()) {
  try { return sanitizePlans(JSON.parse(storage?.getItem(PLANS_KEY) || "null")); } catch { return sanitizePlans(null); }
}
/** Enregistre (plan) ou efface (null) l'emplacement slot (0..2) ; renvoie les 3 emplacements. */
export function savePlan(slot, plan, storage = local(), now = Date.now()) {
  const plans = loadPlans(storage);
  if (!Number.isInteger(slot) || slot < 0 || slot >= MAX_PLANS) return plans;
  plans[slot] = plan == null ? null : sanitizePlan({ ...plan, at: now });
  try { storage?.setItem(PLANS_KEY, JSON.stringify({ v: 1, plans })); } catch { /* stockage indisponible */ }
  return plans;
}
/** Plan tiré de la composition affichée : titulaires (dans l'ordre des postes) puis remplaçants. */
export const planFrom = ({ formation, strategy, lineup = [], bench = [] }) => sanitizePlan({ formation, strategy, order: [...lineup, ...bench] });

/**
 * Applique un plan aux scientifiques draftés (picks). resolve : id → scientifique (avec la répartition du manager).
 * Retour : { formation, strategy, lineup (5 ids, gardien en premier), found (titulaires préférés retrouvés) } ou null.
 */
export function applyPlan(plan, picks, resolve = getPlayer) {
  const p = sanitizePlan(plan);
  if (!p) return null;
  const pool = [...new Set((Array.isArray(picks) ? picks : []).filter(isChar))];
  if (pool.length < 5) return null;
  const roles = FORMATIONS[p.formation].roles;
  const slots = Array(roles.length).fill(null), used = new Set();
  roles.forEach((_, i) => { const id = p.order[i]; if (id && pool.includes(id) && !used.has(id)) { slots[i] = id; used.add(id); } });
  const found = used.size;
  roles.forEach((role, i) => {
    if (slots[i]) return;
    const best = pool.filter(id => !used.has(id)).map(id => resolve(id) || getPlayer(id)).filter(Boolean).sort((a, b) => ROLE_SCORE[role](b) - ROLE_SCORE[role](a))[0];
    if (best) { slots[i] = best.id; used.add(best.id); }
  });
  return { formation: p.formation, strategy: p.strategy, lineup: slots, found };
}

// ── B3 : composition déjà transmise dans cette salle (onglet courant, survit au F5) ──
const syncId = (code, side) => `${String(code || "")}:${String(side || "")}`;
export function isSetupSynced(code, side, storage = session()) {
  if (!code || !side) return false;
  try { const list = JSON.parse(storage?.getItem(SYNC_KEY) || "[]"); return Array.isArray(list) && list.includes(syncId(code, side)); } catch { return false; }
}
export function markSetupSynced(code, side, storage = session()) {
  if (!code || !side) return;
  try {
    const prev = JSON.parse(storage?.getItem(SYNC_KEY) || "[]");
    const list = (Array.isArray(prev) ? prev : []).filter(x => typeof x === "string" && x !== syncId(code, side));
    storage?.setItem(SYNC_KEY, JSON.stringify([...list.slice(-7), syncId(code, side)]));
  } catch { /* stockage indisponible */ }
}

/**
 * État initial de l'écran de composition. Avant toute synchronisation (et siège pas encore prêt) : formation et
 * stratégie préférées du club (composition automatique pour la formation du club) ; ensuite : l'état du serveur.
 */
export function initialSetup({ seat, club, synced = false, resolve = getPlayer }) {
  if (!seat) return { formation: "2-2", strategy: "equilibre", lineup: [], fromClub: false };
  const fromClub = !synced && !seat.ready;
  const sf = own(FORMATIONS, seat.formation) ? seat.formation : "2-2";
  const ss = own(STRATEGY_BY_ID, seat.strategy) ? seat.strategy : "equilibre";
  const formation = fromClub && own(FORMATIONS, club?.formation) ? club.formation : sf;
  const strategy = fromClub && own(STRATEGY_BY_ID, club?.strategy) ? club.strategy : ss;
  const lineup = fromClub && formation !== sf ? autoLineup(seat.picks || [], formation, resolve).lineup : (seat.lineup || []);
  return { formation, strategy, lineup, fromClub };
}
