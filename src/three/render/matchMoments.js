// Chronologie d'un but (célébration en direct, puis ralenti) et retour immédiat des actions du joueur local (W-057,
// revue de l'étape 5). Module pur : aucun import three, testé sous Node.
import { GOAL_PAUSE } from "../../../shared/action/sim.js";

/**
 * Ralenti des buts : 2,0 s avant le but jusqu'à 0,25 s après, à 75 % de la vitesse, lancé 2,6 s APRÈS le but.
 * Avant (étapes 1 à 4) : lancé 0,9 s après le but et long de 4,8 s, il recouvrait presque toute la pause du but
 * (6,2 s) : la course des coéquipiers vers le buteur, la célébration de groupe et l'abattement de l'équipe qui
 * encaisse n'étaient visibles en direct que ~0,9 s avant et ~0,5 s après (A3). Désormais : célébration en direct
 * d'abord (le réalisateur automatique cadre le buteur ; les coéquipiers à ~9 m l'ont rejoint), ralenti de l'action
 * ensuite (3 s), fini ~0,5 s avant le coup d'envoi.
 */
export const REPLAY = Object.freeze({ before: 2.0, after: 0.25, speed: 0.75, delay: 2.6 });

/**
 * Ralenti d'un but joué au temps de simulation goalT, l'horloge locale valant nowS (s) : fenêtre rejouée
 * [start, end] (temps de simulation) et instant local de début.
 */
export function replayPlan(goalT, nowS, o = REPLAY) {
  return { start: goalT - o.before, end: goalT + o.after, beginAt: nowS + o.delay };
}

/**
 * Ralenti d'un but tel que la vue le joue (I5). L'horloge de la vue est le temps de PRÉSENTATION : celui de la
 * simulation dans l'Arène, celui de la lecture accélérée de la salle dans le Manager (×2/×4 : 1 s de présentation =
 * k s de jeu, k = ev.ts, l'échelle de la lecture qui a mené au but). La fenêtre et la vitesse sont divisées par k pour
 * rester exprimées en temps de JEU : REPLAY.before s de jeu avant le but, rejouées à REPLAY.speed s de jeu par
 * seconde réelle, quelle que soit la vitesse ; `gameRate` (= REPLAY.speed) est le rythme de l'animation au ralenti.
 * @param {{ts?:number}} ev  événement GOAL (converti par l'adaptateur Manager ; sans ts dans l'Arène)
 * @param {number} evT  instant du but (temps de présentation)
 * @param {number} nowS horloge locale (s) au moment où le but est joué
 */
export function goalReplay(ev, evT, nowS, o = REPLAY) {
  const k = ev?.ts > 1 ? ev.ts : 1;
  return { ...replayPlan(evT, nowS, { ...o, before: o.before / k, after: o.after / k }), rate: o.speed / k, k, gameRate: o.speed };
}

/**
 * Chronologie d'un but en temps réel à partir du moment où il est joué à l'écran (s) : célébration en direct,
 * ralenti, direct restant avant la remise en jeu (la phase « goal » dure goalPause en temps de simulation ; l'image
 * suit le dernier instantané avec interpDelay de retard).
 */
export function goalTimeline({ goalPause = GOAL_PAUSE, interpDelay = 0.1, o = REPLAY } = {}) {
  const replayEnd = o.delay + (o.before + o.after) / o.speed;
  const kickoff = goalPause - interpDelay;
  return { liveCelebration: o.delay, replayStart: o.delay, replayEnd, kickoff, liveAfter: kickoff - replayEnd, slowMoAfterGoal: o.after / o.speed };
}

/**
 * Retour immédiat (son, vibration de la manette) d'un événement dont le joueur local est l'auteur ou la victime.
 * Les événements sont joués au temps de rendu (B4 : 100 à 170 ms après réception) ; pour le joueur local, prédit et
 * donc déjà en avance sur l'image, ce délai s'ajoutait entre l'appui et le son ou la vibration (revue de l'étape 5).
 * Ce retour-là est donc donné à la réception ; les effets visuels restent au temps de rendu, avec le ballon affiché.
 * @returns {{sound?:[string, ...any[]], rumble?:[number, number, number]}|null}
 */
export function ownFeedback(ev, mySlot) {
  if (!ev || mySlot == null || mySlot < 0) return null;
  const mine = ev.slot === mySlot;
  switch (ev.type) {
    case "SHOT": return mine ? { sound: ["kick", Math.min(1, (ev.power || 20) / 30)], rumble: [0.35, 0.5, 110] } : null;
    case "TACKLE":
      if (mine) return { sound: ["tackle"], rumble: [0.4, 0.3, 120] };
      return ev.victim === mySlot ? { rumble: [0.9, 0.4, 220] } : null;
    case "POWERUP":
      if (mine) return { sound: ["powerUp"], rumble: [0.3, 0.7, 180] };
      return ev.effect === "freezeNearest" && ev.victim === mySlot ? { rumble: [0.6, 0.6, 300] } : null;
    case "SKILL": case "INTERCEPT": case "BLOCK": return mine ? { sound: ["pass"] } : null;
    default: return null;
  }
}

/**
 * Mémoire du retour déjà donné à la réception : au temps de rendu, le même événement ne rejoue ni le son ni la
 * vibration (les effets visuels, eux, sont joués) ; au ralenti, tout est rejoué normalement.
 */
export function createFeedbackGate() {
  const given = new WeakMap();
  return {
    /** À la réception : retour à donner tout de suite (ou null), mémorisé pour le rendu. */
    receipt(ev, mySlot) { const fb = ownFeedback(ev, mySlot); if (fb && ev && typeof ev === "object") given.set(ev, fb); return fb; },
    /** Au rendu : retour déjà donné pour cet événement (ou null). */
    given(ev) { return (ev && typeof ev === "object" && given.get(ev)) || null; },
  };
}

// événements où le ballon est touché par le joueur désigné (POST : dernier joueur à l'avoir touché)
const TOUCHES = new Set(["SHOT", "SAVE", "BLOCK", "INTERCEPT", "TACKLE", "SKILL", "POST", "FREEKICK", "PENALTY"]);

/**
 * Auteur d'un but contre son camp : la simulation l'émet avec slot = −1 (own: true). On suit le dernier joueur à
 * avoir touché le ballon (porteur des instantanés, frappes, arrêts, contres, interceptions, poteaux) ; l'auteur est
 * retenu s'il est de l'équipe qui encaisse.
 * observe(events, snap) → Map(événement GOAL contre son camp → place de l'auteur)
 */
export function createTouchTracker(teamOf) {
  let last = -1;
  return {
    observe(events, snap) {
      const out = new Map();
      for (const ev of events || []) {
        if (ev.type === "GOAL" && ev.own) { if (last >= 0 && teamOf(last) !== ev.team && teamOf(last) >= 0) out.set(ev, last); }
        else if (ev.type === "KICKOFF") last = -1;
        else if (TOUCHES.has(ev.type) && ev.slot >= 0) last = ev.slot;
      }
      const owner = snap?.b?.[6];
      if (owner >= 0) last = owner;
      return out;
    },
    reset() { last = -1; },
    get last() { return last; },
  };
}
