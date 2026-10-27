// Entraînement guidé v2 (W-039) — détection PURE des objectifs à partir des événements
// de la simulation. Aucun DOM : testable directement avec des événements synthétiques.
//
// Quatre modules :
//   bases     — les objectifs d'origine (inchangés : control/sprint détectés via le HUD)
//   skills    — réussir chacun des 7 gestes techniques (événement SKILL par move)
//   setpieces — coup franc cadré, penalty marqué, penalty arrêté en gardien
//   defense   — récupération par tacle, par pressing, sans faute
export const MODULES = {
  bases: ["control", "sprint", "skill", "pass", "shoot", "tackle", "power", "switch", "score"],
  skills: ["cut", "feint", "roulette", "stepover", "nutmeg", "wallpass", "wallkick"],
  setpieces: ["fk_frame", "pen_score", "pen_save"],
  defense: ["tackle", "press", "nofoul"],
};
export const MODULE_IDS = Object.keys(MODULES);

// Contexte de suivi : situation arrêtée en cours et faute commise par le joueur.
export const newCtx = () => ({ sp: null, fouled: false });

// Mise en situation à la demande (message « a.drill », validé par la salle d'entraînement) proposée à côté de chaque
// objectif : coups arrêtés (W-039), gestes face à un défenseur ou le long d'une paroi, défense face à un porteur
// adverse (W-050). « far » : défenseur plus loin, champ libre devant soi (passement de jambes sans petit pont).
const DRILL_OF = {
  setpieces: { fk_frame: { kind: "freekick", for: "me" }, pen_score: { kind: "penalty", for: "me" }, pen_save: { kind: "penalty", for: "against" } },
  skills: { cut: { kind: "dribble" }, feint: { kind: "dribble" }, roulette: { kind: "dribble" }, stepover: { kind: "dribble", far: true }, nutmeg: { kind: "dribble" }, wallpass: { kind: "wall" }, wallkick: { kind: "wall" } },
  defense: { tackle: { kind: "defend" }, press: { kind: "defend" }, nofoul: { kind: "defend" } },
};
/** Situation proposée pour l'objectif `goal` du module, ou null (module « bases »). */
export function drillFor(module, goal) {
  const m = Object.hasOwn(DRILL_OF, module) ? DRILL_OF[module] : null;
  return m && Object.hasOwn(m, goal) ? { ...m[goal] } : null;
}
/**
 * Situations du module, sans doublon, pour le menu de jeu (Échap / Start) : atteignables au clavier et à la manette
 * pendant le jeu (le panneau d'objectifs, lui, est à la souris). → [{ goal, drill, hint }] ; hint = suffixe de la clé
 * i18n « training.drill.* » (dribble, space, wall, defend), null pour un coup de pied arrêté (libellé de l'objectif).
 */
export function drillMenu(module) {
  const out = [], seen = new Set();
  for (const goal of (Object.hasOwn(MODULES, module) ? MODULES[module] : [])) {
    const d = drillFor(module, goal);
    if (!d) continue;
    const id = `${d.kind}:${d.far ? 1 : 0}:${d.for || ""}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ goal, drill: d, hint: d.kind === "freekick" || d.kind === "penalty" ? null : d.far ? "space" : d.kind });
  }
  return out;
}

// ev : événement de la sim ; ms : mon slot ; teamOf : slot → équipe (0/1).
// ctx est muté ; renvoie les objectifs nouvellement atteints (ids du module).
export function track(module, ev, ms, teamOf, ctx) {
  const done = [];
  const mine = ev.slot === ms;
  const hit = k => { if (!done.includes(k)) done.push(k); };
  // nouvelle mise en situation : on repart d'une ardoise propre (« sans faute » se juge situation par situation)
  if (ev.type === "DRILL") { if (mine) { ctx.fouled = false; ctx.sp = null; } return done; }
  if (ev.type === "FOUL" && mine) ctx.fouled = true;

  if (module === "skills") {
    if (ev.type === "SKILL" && mine && ev.ok !== false && ev.move) hit(ev.move);
    return done;
  }

  if (module === "setpieces") {
    if (ev.type === "FREEKICK" || ev.type === "PENALTY") {
      ctx.sp = { kind: ev.type === "PENALTY" ? "penalty" : "freekick", forTeam: teamOf(ev.slot), taker: ev.slot, at: ev.t ?? null, shot: false };
      return done;
    }
    const sp = ctx.sp; if (!sp) return done;
    if (ev.t != null && sp.at != null && ev.t - sp.at > 12) { ctx.sp = null; return done; }
    const myTeam = teamOf(ms);
    if (ev.type === "GOAL") { if (mine && sp.kind === "penalty" && sp.forTeam === myTeam && sp.taker === ms) hit("pen_score"); ctx.sp = null; }
    else if (ev.type === "SHOT") {
      if (sp.shot || ev.slot !== sp.taker) { ctx.sp = null; return done; }
      sp.shot = true;
      if (mine && ev.onTarget && sp.kind === "freekick" && sp.taker === ms) hit("fk_frame");
    } else if (ev.type === "SAVE") {
      if (mine && sp.kind === "penalty" && sp.forTeam !== myTeam) hit("pen_save");
      ctx.sp = null;
    } else if (["POST", "TACKLE", "INTERCEPT", "FOUL", "HALFTIME", "SECOND_HALF", "END"].includes(ev.type)) {
      ctx.sp = null;
    }
    return done;
  }

  if (module === "defense") {
    if (ev.type === "TACKLE" && mine) { hit(ev.press ? "press" : "tackle"); if (!ctx.fouled) hit("nofoul"); }
    if (ev.type === "INTERCEPT" && mine && !ctx.fouled) hit("nofoul");
    return done;
  }

  // module « bases » : les objectifs détectés par événement (le reste passe par le HUD)
  if (mine) ({ MY_PASS: "pass", SHOT: "shoot", TACKLE: "tackle", POWERUP: "power", GOAL: "score", SKILL: "skill" })[ev.type] && hit(({ MY_PASS: "pass", SHOT: "shoot", TACKLE: "tackle", POWERUP: "power", GOAL: "score", SKILL: "skill" })[ev.type]);
  return done;
}

// Persistance locale par module (ll.training) — côté client uniquement.
const KEY = "ll.training";
export function loadTraining(module) {
  try { return JSON.parse(localStorage.getItem(KEY) || "{}")?.[module] || {}; } catch { return {}; }
}
export function saveTraining(module, goals) {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) || "{}") || {};
    all[module] = goals; localStorage.setItem(KEY, JSON.stringify(all));
  } catch { /* stockage indisponible */ }
}
