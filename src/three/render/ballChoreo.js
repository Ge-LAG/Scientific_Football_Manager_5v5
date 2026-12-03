// Chorégraphie du ballon (W-057 A3) : décalage VISUEL du ballon pendant les gestes techniques, la conduite de
// balle et le ballon en main du gardien. La simulation garde le ballon collé 0,5 m devant le porteur ; ici le
// ballon suit le pied (semelle de la roulette, crochet intérieur, passement, petit pont, une-deux contre la paroi,
// appui mural), puis revient en douceur à la position de la simulation à la fin du geste. Module pur.
// Repère local de l'avatar : x = gauche du joueur, y = haut, z = devant (avatar.js).

const BALL_Y = 0.11; // rayon physique : centre du ballon posé au sol
const TAU = Math.PI * 2;
const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
export const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const ease = t => t * t * (3 - 2 * t);

// enveloppe d'un geste où le ballon reste au pied : entrée rapide, sortie vers la simulation
const holdEnv = u => smooth(0, 0.14, u) * (1 - smooth(0.74, 1, u));
// geste qui libère le ballon au contact c : tenu jusqu'au contact, rendu à la simulation juste après
const releaseEnv = (u, c) => (u < c ? smooth(0, 0.12, u) : 1 - smooth(c, c + 0.12, u));

export const CHOREO_MOVES = ["feint", "cut", "roulette", "stepover", "nutmeg", "wallpass", "wallkick", "elastico", "rainbow", "fakeshot"];

/**
 * Position locale du ballon et poids de mélange avec la simulation.
 * @param {string} move   geste (CHOREO_MOVES), "throw" (dégagement à la main), "hold" (ballon en main du gardien)
 * @param {number} u      phase de la pose (0..1) ; pour "hold" : temps (s) depuis la prise
 * @param {number} [side] côté du geste (+1 = gauche du joueur)
 * @param {object} [o]    { height: taille de l'avatar (m), contact: phase de départ du ballon }
 * @returns {{x:number, y:number, z:number, w:number}|null}
 */
export function choreoLocal(move, u, side = 1, { height = 1.8, contact = 0.45 } = {}) {
  const s = side >= 0 ? 1 : -1;
  u = clamp01(u);
  switch (move) {
    case "feint": // le ballon reste sous le pied pendant que le corps plonge, puis l'extérieur l'emmène du côté de la sortie
      return { x: -s * 0.2 * smooth(0.45, 0.92, u), y: BALL_Y, z: 0.44 - 0.08 * Math.sin(Math.PI * u), w: holdEnv(u) };
    case "cut": // appui puis intérieur du pied : le ballon glisse latéralement dans la direction du crochet
      return { x: s * 0.42 * smooth(0.12, 0.7, u), y: BALL_Y, z: 0.42 - 0.14 * smooth(0.08, 0.5, u), w: holdEnv(u) };
    case "elastico": { // virgule : extérieur rapide d'un côté puis fouetté sec de l'intérieur vers l'opposé
      const out = smooth(0.05, 0.38, u) * (1 - smooth(0.38, 0.58, u));
      const snap = smooth(0.4, 0.82, u);
      return { x: s * (-0.34 * out + 0.46 * snap), y: BALL_Y + 0.04 * Math.sin(Math.PI * snap), z: 0.44 + 0.1 * snap - 0.06 * out, w: holdEnv(u) };
    }
    case "fakeshot": // armé de frappe annulé : semelle qui bloque puis glisse sur le côté
      return { x: s * 0.34 * smooth(0.46, 0.9, u), y: BALL_Y, z: 0.46 - 0.16 * smooth(0.2, 0.52, u) + 0.12 * smooth(0.55, 0.92, u), w: holdEnv(u) };
    case "rainbow": { // coup du sombrero : talon qui pince le ballon vers l'arrière puis le catapulte au-dessus de la tête
      const lift = smooth(0.15, contact, u);
      return { x: 0, y: BALL_Y + 0.65 * lift, z: 0.34 - 0.45 * smooth(0, 0.25, u) + 0.35 * lift, w: releaseEnv(u, contact) };
    }
    case "roulette": { // semelle : le ballon tourne autour des appuis avec le bassin (léger retard)
      const e = ease(clamp01(u / 0.9)), a = TAU * e - 0.55 * Math.sin(Math.PI * e), r = 0.3 - 0.08 * Math.sin(Math.PI * e);
      return { x: Math.sin(a) * r, y: BALL_Y, z: Math.cos(a) * r, w: holdEnv(u) };
    }
    case "stepover": // le ballon reste devant pendant le cercle de la jambe, puis part du côté opposé
      return { x: -s * 0.16 * smooth(0.62, 1, u), y: BALL_Y, z: 0.4 + 0.04 * Math.sin(TAU * u), w: holdEnv(u) };
    case "nutmeg": // semelle qui ramène le ballon, puis pointe sèche entre les jambes (départ au contact)
      return { x: 0, y: BALL_Y, z: 0.45 - 0.16 * smooth(0, 0.3, u) + 0.2 * smooth(0.3, contact, u), w: releaseEnv(u, contact) };
    case "wallpass": // ballon calé sur l'intérieur du pied droit jusqu'à la frappe contre la paroi
      return { x: -0.1 * smooth(0, 0.3, u), y: BALL_Y, z: 0.4, w: releaseEnv(u, contact) };
    case "wallkick": { // appui mural ballon au pied : le ballon accompagne le petit saut
      const air = Math.sin(Math.PI * smooth(0.3, 0.95, u));
      return { x: 0, y: BALL_Y + 0.2 * air, z: 0.45, w: holdEnv(u) };
    }
    case "throw": { // relance à la main : de la poitrine à l'arrière de la tête, puis bras fouetté jusqu'au lâcher
      const c = contact, back = smooth(0, c * 0.7, u), fwd = smooth(c * 0.7, c, u);
      const y = height * (0.62 + 0.45 * back - 0.05 * fwd), z = 0.3 - 0.55 * back + 0.75 * fwd, x = -0.18 * back;
      return { x, y, z, w: u < c ? 1 : 1 - smooth(c, c + 0.08, u) };
    }
    case "hold": // ballon serré contre la poitrine
      return { x: 0, y: height * 0.6, z: 0.3, w: smooth(0, 0.22, u) };
    default: return null;
  }
}

/**
 * Conduite de balle : petite poussée vers l'avant à chaque touche (une foulée sur deux, pied droit), calée sur la
 * phase de course de l'animateur ; le ballon file un peu devant puis le joueur le rattrape.
 * @param {number} phase  phase de la foulée (rad)
 * @param {number} w      poids de la couche (0..1)
 */
export function dribbleLocal(phase, w = 1) {
  const k = 0.5 + 0.5 * Math.sin(phase - 0.4); // 0 → 1 → 0 sur un cycle, maximum juste après la touche
  return { x: -0.05 * k, y: BALL_Y, z: 0.5 + 0.17 * k, w: clamp01(w) * 0.85 };
}

/**
 * Position monde du ballon : mélange de la position de la simulation et de la position chorégraphiée (repère local
 * de l'avatar : racine en (rx, rz), orientation rotation.y = yaw).
 */
export function blendBall(sim, root, local, out = { x: 0, y: 0, z: 0 }) {
  out.x = sim.x; out.y = sim.y; out.z = sim.z;
  if (!local || !(local.w > 0)) return out;
  const c = Math.cos(root.yaw), s = Math.sin(root.yaw);
  const wx = root.x + local.x * c + local.z * s, wz = root.z - local.x * s + local.z * c;
  const w = clamp01(local.w);
  out.x = sim.x + (wx - sim.x) * w; out.y = sim.y + (local.y - sim.y) * w; out.z = sim.z + (wz - sim.z) * w;
  return out;
}
