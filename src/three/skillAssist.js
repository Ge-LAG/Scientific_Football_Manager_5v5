// Gestes techniques côté client (module pur, testé sans navigateur) :
// - geste attendu selon la direction du stick RELATIVE à la direction de course (la simulation fait foi ;
//   cette table documente le comportement voulu et sert aux textes d'aide ; même règle que classifyGesture
//   du moteur : petit pont seulement en sprint ou face à un défenseur arrêté) ;
// - recharge estimée après un geste (anneau du HUD) ;
// - tampon d'appui : un appui pendant la fin de recharge est conservé ~150 ms et part dès qu'elle se termine.

export const SKILL_MOVES = ["cut", "feint", "roulette", "stepover", "nutmeg", "wallpass", "wallkick", "elastico", "rainbow", "fakeshot"];
export const SKILL_BUFFER_S = 0.15;
export const FLAT_FOOTED = 1.0; // m/s : défenseur « arrêté » (petit pont possible sans sprint)

const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

// rel : angle (rad) entre la direction demandée et la direction de course (0 = devant, ±π = derrière), null = stick au neutre.
// defenderAhead : défenseur juste devant ; sprint : sprint maintenu ; defenderStill : ce défenseur est (presque) arrêté.
export function skillForDirection(rel, { defenderAhead = false, sprint = false, defenderStill = false } = {}) {
  if (rel == null) return "feint";
  const a = Math.abs(wrap(rel));
  if (a > 2.2) return "roulette";
  if (a < 0.7) {
    if (defenderAhead) return (sprint || defenderStill) ? "nutmeg" : "stepover";
    return sprint ? "rainbow" : "stepover";
  }
  return sprint ? "elastico" : "cut";
}

// Geste attendu (porteur ou non) : paroi proche d'abord (une-deux vers la paroi, appui mural en s'en éloignant),
// puis direction relative à la course. wall = { d, nx, nz } (distance, normale vers l'intérieur du terrain).
export function expectedSkill({ mx = 0, mz = 0, heading = 0, hasBall = true, wall = null, defenderAhead = false, sprint = false, defenderStill = false } = {}) {
  const m = Math.hypot(mx, mz); const ix = m > 0.2 ? mx / m : 0, iz = m > 0.2 ? mz / m : 0;
  const dot = wall ? ix * wall.nx + iz * wall.nz : 0;
  if (!hasBall) return wall && wall.d < 1.3 ? "wallkick" : null;
  if (wall && wall.d < 3.2 && m > 0.2 && dot < -0.5) return "wallpass";
  if (wall && wall.d < 1.1 && m > 0.2 && dot > 0.5) return "wallkick";
  return skillForDirection(m > 0.2 ? Math.atan2(iz, ix) - heading : null, { defenderAhead, sprint, defenderStill });
}

// Recharge (s) après un geste selon le Dribble effectif (mêmes formules que la simulation, vérifiées par un test ;
// l'appui mural a sa propre recharge, un seul événement SKILL côté moteur — B2).
export function skillCooldown(move, dribble) {
  const q = Math.max(1, Math.min(99, Number.isFinite(dribble) ? dribble : 50)) / 99;
  if (move === "wallkick") return 1.2 - 0.4 * q;
  return 1.5 - 0.6 * q + (move === "roulette" || move === "nutmeg" || move === "rainbow" ? 0.4 : move === "elastico" ? 0.2 : 0);
}

// Tampon d'appui du geste technique. Temps : t = horloge locale (s), serverNow = temps de simulation estimé
// à l'arrivée du message au serveur. take() renvoie vrai quand le bit du geste doit être envoyé.
// L'appui reste valable SKILL_BUFFER_S après la pression : tant que la recharge estimée est finie, le bit est
// (ré)envoyé à chaque message, jusqu'à la confirmation du serveur (événement SKILL → cooldown()) ou la fin de la
// fenêtre. Une estimation un peu en avance ne perd donc pas l'appui (le serveur l'ignore tant que la recharge
// court), et un geste confirmé ouvre une recharge bien plus longue que la fenêtre : jamais de geste en double.
export function createSkillBuffer({ window: win = SKILL_BUFFER_S } = {}) {
  let pressAt = null, cdEnd = -Infinity, cdLen = 0;
  return {
    press(t) { pressAt = t; },
    cooldown(endServerT, len) { cdEnd = endServerT; cdLen = len; pressAt = null; }, // geste confirmé : appui consommé
    left(serverNow) { return Math.max(0, cdEnd - serverNow); },
    get length() { return cdLen; },
    get pending() { return pressAt != null; },
    take(t, serverNow) {
      if (pressAt == null) return false;
      if (t - pressAt > win) { pressAt = null; return false; } // recharge trop longue : appui abandonné
      return !(serverNow < cdEnd);
    },
    clear() { pressAt = null; },
    reset() { pressAt = null; cdEnd = -Infinity; cdLen = 0; },
  };
}

// Recharges estimées de chaque joueur (gestes des coéquipiers virtuels compris) : en prenant la main sur un coéquipier
// qui vient de faire un geste, l'anneau et le tampon partent de SA recharge, pas d'un « prêt » trompeur que le serveur
// refuserait (appui perdu sans retour).
export function createSlotCooldowns() {
  const bySlot = new Map();
  return {
    note(slot, endServerT, len) { bySlot.set(slot, { end: endServerT, len }); },
    // nouveau joueur contrôlé : le tampon repart de sa recharge (ou « prêt » s'il n'en a pas)
    seed(buf, slot, serverNow) {
      buf.reset();
      const c = bySlot.get(slot);
      if (c && c.end > serverNow) buf.cooldown(c.end, c.len);
    },
    clear() { bySlot.clear(); },
  };
}
