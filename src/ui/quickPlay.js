// « Jouer maintenant » et matchs instantanés (W-062 A4, A6 ; W-049 A1) — logique PURE (stockage injectable).
// - Dernier mode joué (ll.lastMode) : « Jouer maintenant » relance ce mode (Arène par défaut) ; parcours Manager
//   retenu (« instant » par défaut, ou « draft » après une draft complète choisie dans le Labo Tactique).
// - Plan de lancement : options de salle locale contre les bots. Manager instantané : la salle fait draft automatique,
//   composition automatique (autoLineup) et coup d'envoi (shared/rooms/managerRoom.js, option `instant`). Arène :
//   coup d'envoi automatique demandé par une intention à usage unique, consommée par le salon de l'Arène une fois la
//   vue 3D chargée (le match ne démarre pas derrière l'écran de chargement).
// - Défi du jour : pré-sélection du niveau du bot, de la stratégie ou d'un scientifique du domaine demandé.
import { PLAYERS } from "../../shared/data/content.js";

export const PLAY_PREFS_KEY = "ll.lastMode";
const MODES = new Set(["arena", "manager"]);
const FLOWS = new Set(["instant", "draft"]);
export const DEFAULT_PLAY_PREFS = Object.freeze({ mode: "arena", managerFlow: "instant" });

const store = () => { try { return globalThis.localStorage || null; } catch { return null; } };

/** Préférences de lancement validées (valeurs inconnues → défauts). */
export function sanitizePlayPrefs(raw) {
  const o = raw && typeof raw === "object" ? raw : {};
  return { mode: MODES.has(o.mode) ? o.mode : DEFAULT_PLAY_PREFS.mode, managerFlow: FLOWS.has(o.managerFlow) ? o.managerFlow : DEFAULT_PLAY_PREFS.managerFlow };
}
export function loadPlayPrefs(storage = store()) {
  try { return sanitizePlayPrefs(JSON.parse(storage?.getItem(PLAY_PREFS_KEY) || "null")); } catch { return { ...DEFAULT_PLAY_PREFS }; }
}
/** Retient le mode (et le parcours Manager) : une valeur inconnue laisse la précédente en place. */
export function savePlayPrefs(patch, storage = store()) {
  const p = patch && typeof patch === "object" ? patch : {};
  const next = { ...loadPlayPrefs(storage) };
  if (MODES.has(p.mode)) next.mode = p.mode;
  if (FLOWS.has(p.managerFlow)) next.managerFlow = p.managerFlow;
  try { storage?.setItem(PLAY_PREFS_KEY, JSON.stringify(next)); } catch { /* stockage indisponible */ }
  return next;
}

/** Premier scientifique du domaine (ordre du roster) : défi « jouer / marquer avec un scientifique de … ». */
export const charForDomain = domaine => (domaine ? PLAYERS.find(p => String(p.domaine || "").includes(domaine))?.id || null : null);

/**
 * Plan de lancement d'un match local contre les bots, sans autre clic jusqu'au coup d'envoi.
 * mode : "arena" | "manager" ; club : préférences du club (formation, stratégie) ; launch : challengeLaunch(def).
 * Manager « draft » : la draft complète (option autostart seule, comme avant).
 * Retour : { mode, opts, intent } — intent = intention à usage unique pour le salon de l'Arène (ou null).
 */
export function quickPlayPlan({ mode = "arena", club = null, launch = null, flow = "instant", botLevel, halfSeconds, speed, halfTicks, training = null } = {}) {
  const m = MODES.has(launch?.mode) ? launch.mode : MODES.has(mode) ? mode : "arena";
  if (m === "manager") {
    const opts = { bot: launch?.level || botLevel || "chercheur", speed: speed || 1, autostart: true };
    if (halfTicks) opts.halfTicks = halfTicks;
    if (flow !== "draft") Object.assign(opts, { instant: true, formation: club?.formation || "2-2", strategy: launch?.strategy || club?.strategy || "equilibre" });
    return { mode: m, opts, intent: null };
  }
  // entraînement guidé (« Continuer ») : module choisi, coup d'envoi automatique
  if (training) return { mode: "arena", opts: { training: true, module: training }, intent: { mode: "arena", autostart: true } };
  const opts = { botLevel: botLevel || "normal", halfSeconds: halfSeconds || 180 };
  const charId = charForDomain(launch?.domaine);
  return { mode: m, opts, intent: { mode: "arena", autostart: true, ...(charId ? { charId } : {}) } };
}

// ── Intention à usage unique (même onglet, mémoire seulement) ──
export const INTENT_TTL_MS = 15000;
let pending = null;
/** Pose (ou efface, avec null) l'intention du prochain salon. */
export function setPlayIntent(intent, now = Date.now()) { pending = intent && MODES.has(intent.mode) ? { ...intent, at: now } : null; }
/** Lecture sans consommer (rendu) : intention encore valable pour ce mode, ou null. */
export function peekPlayIntent(mode, now = Date.now()) { return pending && pending.mode === mode && now - pending.at <= INTENT_TTL_MS ? pending : null; }
/** Consomme l'intention de ce mode (une seule fois) ; périmée ou d'un autre mode : null (et effacée si périmée). */
export function takePlayIntent(mode, now = Date.now()) {
  const p = pending;
  if (!p) return null;
  if (now - p.at > INTENT_TTL_MS) { pending = null; return null; }
  if (p.mode !== mode) return null;
  pending = null;
  return p;
}

/** « Jouer maintenant » : le dernier mode joué, et pour le Labo le parcours retenu (draft complète ou match instantané). */
export const playNowPlan = (prefs, extra = {}) => { const p = sanitizePlayPrefs(prefs); return quickPlayPlan({ ...extra, mode: p.mode, flow: p.managerFlow }); };

/**
 * Lance un plan : intention posée (ou effacée) puis salle locale créée. game = useGame().
 * remember : retenir le mode joué (non pour l'entraînement, la revanche) ; keepFlow : retenir le mode SANS changer le
 * parcours Manager retenu (défi du jour : toujours un match instantané, qui n'est pas un choix du joueur).
 */
export function launchPlan(game, plan, { remember = true, keepFlow = false } = {}) {
  setPlayIntent(plan.intent);
  if (remember) savePlayPrefs(plan.mode === "manager" ? (keepFlow ? { mode: "manager" } : { mode: "manager", managerFlow: plan.opts.instant ? "instant" : "draft" }) : { mode: "arena" });
  game.create("local", plan.mode, plan.opts);
}
