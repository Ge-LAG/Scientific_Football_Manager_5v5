// Réactions d'après-but et attitudes d'arrêt de jeu (W-057 A3, bogue B3). Module pur (aucun import three) :
// tout est DÉTERMINISTE à partir de l'identifiant du but et du numéro de place, donc identique sur tous les écrans
// (et prêt à devenir une célébration choisie en cosmétique RPG via « preferred »).

// célébrations personnelles du buteur (ordre = index de variante de l'animateur)
export const CELEBRATIONS = ["kneeSlide", "jumpPump", "robot", "dab"];
// joie collective des coéquipiers (et du gardien de l'équipe qui marque)
export const CHEERS = ["applaud", "armsUp", "fistPump"];
// abattement de l'équipe qui encaisse
export const DEJECTIONS = ["handsOnHead", "handsOnKnees", "crouch", "kneel"];
// attentes d'arrêt de jeu
export const STOP_IDLES = ["handsOnHips", "handsOnKnees"];

const FK_DIST = 4.5; // distance imposée au mur sur coup franc (shared/action/sim.js)

/** Hachage entier 32 bits de plusieurs entiers (mélange de type murmur), stable sur toutes les plateformes. */
export function hash32(...xs) {
  let h = 0x9e3779b9;
  for (const x0 of xs) {
    let x = Math.imul((x0 | 0) ^ 0x85ebca6b, 0xc2b2ae35);
    x ^= x >>> 15;
    h = Math.imul(h ^ x, 0x27d4eb2f);
    h ^= h >>> 13;
  }
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  return (h ^ (h >>> 13)) >>> 0;
}

/**
 * Réaction d'un joueur à un but.
 * @param {object} o
 * @param {number} o.goalKey      identifiant du but (id d'événement de la simulation, identique pour tous)
 * @param {number} o.slot         place du joueur (0..9)
 * @param {number} o.team         équipe du joueur
 * @param {boolean} o.keeper      gardien
 * @param {number} o.scorer       place du buteur (−1 : contre son camp)
 * @param {number} o.scoringTeam  équipe qui marque
 * @param {string} [o.preferred]  célébration personnelle choisie (cosmétique), parmi CELEBRATIONS
 * @returns {{kind:"personal"|"join"|"keeperCheer"|"dejected", action:string, variant:number, name:string}}
 */
export function goalReaction({ goalKey = 0, slot = 0, team = 0, keeper = false, scorer = -1, scoringTeam = 0, preferred } = {}) {
  const h = hash32(goalKey, slot, 7);
  if (team !== scoringTeam) {
    // gardien battu : à genoux ou accroupi ; joueurs de champ : mains sur la tête, mains sur les genoux, accroupis
    const v = keeper ? (h % 2 ? 3 : 2) : h % 3;
    return { kind: "dejected", action: "dejected", variant: v, name: DEJECTIONS[v] };
  }
  if (slot === scorer) {
    let v = CELEBRATIONS.indexOf(preferred);
    if (v < 0) v = hash32(goalKey, slot, 3) % CELEBRATIONS.length;
    if (keeper && CELEBRATIONS[v] === "kneeSlide") v = 1; // pas de glissade à genoux pour un gardien buteur
    return { kind: "personal", action: "celebrate", variant: v, name: CELEBRATIONS[v] };
  }
  if (keeper) { const v = h % 2 ? 2 : 1; return { kind: "keeperCheer", action: "cheer", variant: v, name: CHEERS[v] }; }
  const v = h % CHEERS.length;
  return { kind: "join", action: "cheer", variant: v, name: CHEERS[v] };
}

/**
 * Course des coéquipiers vers le buteur (décalage visuel pendant la pause du but, sans effet sur la simulation).
 * Chacun vise une place sur un petit cercle autour du buteur (angle et rayon tirés du hachage), part après un court
 * délai, ralentit à l'arrivée puis se tourne vers lui. Trop loin (> maxDist), il célèbre sur place.
 * @returns {{x:number, z:number, facing:number|null, speed:number, arrived:boolean}}
 */
export function joinRun({ tSince = 0, from, scorer, goalKey = 0, slot = 0, speed = 6.5, maxDist = 16 } = {}) {
  const h = hash32(goalKey, slot, 11);
  const ang = ((h % 360) / 360) * Math.PI * 2, rad = 1.0 + ((h >>> 9) % 40) / 100;
  const tx = scorer.x + Math.cos(ang) * rad, tz = scorer.z + Math.sin(ang) * rad;
  const dx = tx - from.x, dz = tz - from.z, dist = Math.hypot(dx, dz);
  const faceScorer = Math.atan2(scorer.z - from.z, scorer.x - from.x);
  if (dist > maxDist || dist < 0.05) return { x: from.x, z: from.z, facing: faceScorer, speed: 0, arrived: true };
  const delay = 0.12 + ((h >>> 3) % 4) * 0.08;
  const t = Math.max(0, tSince - delay);
  // vitesse constante puis freinage sur les 1,2 derniers mètres (profil continu)
  const brake = Math.min(1.2, dist), cruise = dist - brake, tc = cruise / speed;
  let s, v;
  if (t <= tc) { s = t * speed; v = speed; }
  else { const tb = (2 * brake) / speed, k = Math.min(1, (t - tc) / tb); s = cruise + brake * (2 * k - k * k); v = speed * (1 - k); }
  const arrived = s >= dist - 1e-3;
  const x = from.x + (dx / dist) * s, z = from.z + (dz / dist) * s;
  return { x, z, facing: arrived ? Math.atan2(scorer.z - z, scorer.x - x) : Math.atan2(dz, dx), speed: arrived ? 0 : v, arrived };
}

/**
 * Attitude d'arrêt de jeu d'un joueur à l'arrêt (sinon null) : mur sur coup franc dangereux, mains sur les hanches
 * ou sur les genoux (fatigue) pendant les coups de pied arrêtés, la mi-temps et la mise en place du coup d'envoi.
 * @param {object} o
 * @param {string} o.phase      phase de la simulation
 * @param {object|null} o.sp    coup de pied arrêté de l'instantané { k, tm, x, z, p }
 * @param {number} o.slot @param {number} o.team @param {boolean} o.keeper
 * @param {number} o.x @param {number} o.z @param {number} o.stamina @param {number} o.speed
 * @param {boolean} [o.owner]   porteur du ballon (jamais en attente)
 */
export function stoppageIdle({ phase, sp = null, slot = 0, team = 0, keeper = false, x = 0, z = 0, stamina = 100, speed = 0, owner = false } = {}) {
  if (owner || speed > 0.5) return null;
  if (phase === "setpiece" && sp) {
    if (slot === sp.p) return null;
    const d = Math.hypot(x - sp.x, z - sp.z);
    if (sp.k === "freekick" && team !== sp.tm && !keeper && d < FK_DIST + 0.9) return { action: "wall", variant: 0 };
    if (keeper) return null; // garde prête (accroupi) gérée par l'animateur
  } else if (phase !== "halftime" && phase !== "kickoff") return null;
  if (keeper && phase !== "halftime") return null;
  if (stamina < 45) return { action: "stop", variant: 1 };
  return hash32(slot, 5) % 10 < 7 ? { action: "stop", variant: 0 } : null;
}

/** Réaction de fin de match : vainqueurs joyeux, vaincus abattus, nul : attente. */
export function endReaction({ team = 0, slot = 0, score = [0, 0] } = {}) {
  const diff = (score[team] || 0) - (score[1 - team] || 0);
  const h = hash32(slot, 23);
  if (diff > 0) return { action: "cheer", variant: h % CHEERS.length };
  if (diff < 0) return { action: "dejected", variant: h % 3 };
  return { action: "stop", variant: 0 };
}
