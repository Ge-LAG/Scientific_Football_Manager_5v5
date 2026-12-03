// Animation procédurale : machine à états + fondus enchaînés entre poses, cycle de course calé sur la vitesse,
// mouvements secondaires (ressorts : cheveux, cape, pans de blouse, écharpe, pompon), regard et expressions.
import * as THREE from "three";
import { B } from "./skeleton.js";
import { clamp, smoothstep, lerp } from "./kit.js";
import { CELEBRATIONS, CHEERS, DEJECTIONS, STOP_IDLES } from "./celebrations.js";

const TAU = Math.PI * 2;
const BODY = ["hips", "spine", "chest", "neck", "head", "thighL", "shinL", "footL", "thighR", "shinR", "footR",
  "upperArmL", "forearmL", "handL", "upperArmR", "forearmR", "handR"];
const R = Object.fromEntries(BODY.map((n, i) => [n, i * 3]));
const PX = BODY.length * 3, PY = PX + 1, PZ = PX + 2;
const SMILE = PX + 3, OPEN = PX + 4, BROW = PX + 5, FURROW = PX + 6, SQUINT = PX + 7, LOOKW = PX + 8;
const NCH = PX + 9;
const THIGH = 0.42, SHIN = 0.417, ANKLE = 0.088, HIP_DROP = 0.05, PELVIS = 0.975;

// Durées internes des gestes (s) quand la phase n'est pas pilotée de l'extérieur (aperçu) ; en match, la vue fournit
// la phase u calée sur le début réel de l'action (render/avatarState.js)
const DUR = { kick: 0.55, pass: 0.45, header: 0.62, tackle: 0.75, poke: 0.45, dive: 0.9, throw: 0.6,
  // gestes techniques de l'Arène
  roulette: 0.45, feint: 0.35, stepover: 0.38, nutmeg: 0.3, wallpass: 0.35, wallkick: 0.4, cut: 0.3,
  elastico: 0.42, rainbow: 0.52, fakeshot: 0.38 };
const ONE_SHOT = new Set(Object.keys(DUR));
// états en boucle à variante (déterministe quand la vue la fournit)
const LOOPS = new Set(["celebrate", "stunned", "charge", "press", "cheer", "dejected", "stop", "wall", "hold"]);
const VARIANTS = { celebrate: CELEBRATIONS.length, cheer: CHEERS.length, dejected: DEJECTIONS.length, stop: STOP_IDLES.length };
// Poids du regard selon l'état
const LOOK = { loco: 1, charge: 0.45, kick: 0.25, pass: 0.5, header: 0.1, tackle: 0.25, poke: 0.4, dive: 0.15, celebrate: 0, stunned: 0,
  roulette: 0.1, feint: 0.5, stepover: 0.4, nutmeg: 0.3, wallpass: 0.5, wallkick: 0.2, cut: 0.4,
  elastico: 0.35, rainbow: 0.2, fakeshot: 0.45, press: 0.9,
  throw: 0.3, hold: 0.6, cheer: 0.15, dejected: 0, stop: 0.7, wall: 0.5 };
// gestes orientés (côté donné par diveDir : +1 = gauche du joueur)
const SIDED = new Set(["feint", "stepover", "cut", "wallkick", "elastico", "fakeshot"]);
export { CELEBRATIONS };
const ARM_BONES = ["upperArmL", "forearmL", "handL", "upperArmR", "forearmR", "handR"];

// ── Écriture de poses ──
const rot = (p, b, x, y = 0, z = 0) => { const i = R[b]; p[i] = x; p[i + 1] = y; p[i + 2] = z; };
const add = (p, b, x, y = 0, z = 0) => { const i = R[b]; p[i] += x; p[i + 1] += y; p[i + 2] += z; };
// jambe : flexion (avant +), écart, rotation externe, genou (+ = talon vers l'arrière), cheville (+ = pointe basse)
function leg(p, side, flex, abd = 0, twist = 0, knee = 0, ankle = 0) {
  const s = side ? -1 : 1;
  rot(p, side ? "thighR" : "thighL", -flex, twist * s, abd * s);
  rot(p, side ? "shinR" : "shinL", knee);
  rot(p, side ? "footR" : "footL", ankle);
}
// bras : flexion (avant/haut +), abduction (écart +), balayage horizontal, coude, poignet
function arm(p, side, flex, abd = 0, swing = 0, elbow = 0, wrist = 0) {
  const s = side ? -1 : 1;
  rot(p, side ? "upperArmR" : "upperArmL", -flex, -swing * s, abd * s);
  rot(p, side ? "forearmR" : "forearmL", -elbow);
  rot(p, side ? "handR" : "handL", wrist);
}
const thighFlex = (p, side) => -p[R[side ? "thighR" : "thighL"]];
const knee = (p, side) => p[R[side ? "shinR" : "shinL"]];
// cheville à plat au sol
const flatFoot = (p, side, w = 1, extra = 0) => {
  const i = R[side ? "footR" : "footL"];
  p[i] = lerp(p[i], thighFlex(p, side) - knee(p, side) - p[R.hips], w) + extra;
};
// hauteur du bassin pour que le pied le plus bas touche le sol
function groundY(p) {
  const hx = p[R.hips], hz = p[R.hips + 2];
  let ext = 0;
  for (const side of [0, 1]) {
    const a = thighFlex(p, side) - hx, k = knee(p, side);
    const abd = Math.abs(p[R[side ? "thighR" : "thighL"] + 2]);
    ext = Math.max(ext, (THIGH * Math.cos(a) + SHIN * Math.cos(a - k)) * Math.cos(abd) + ANKLE);
  }
  return ext + HIP_DROP * Math.cos(hx) * Math.cos(hz) - PELVIS;
}
const ease = t => t * t * (3 - 2 * t);
// synchronisation labiale : durée d'une impulsion (s) et seuils de l'enveloppe (ouverture « O », puis lèvres « S »)
export const TALK_S = 0.24, TALK_O = 0.5, TALK_S_MIN = 0.12;

export function createAnimator({ bones, rest, keeper = false, height = 1.8, root }) {
  const out = new Float32Array(NCH), from = new Float32Array(NCH), live = new Float32Array(NCH), base = new Float32Array(NCH);
  const tmpA = new Float32Array(NCH), tmpB = new Float32Array(NCH), tmpK = new Float32Array(NCH);
  const st = {
    sid: "loco", t: 0, fade: 1, fadeDur: 0.15, first: true, clock: Math.random() * 10,
    phase: 0, speed: 0, sprintW: 0, keeperW: keeper ? 1 : 0, keeper, dribW: 0, brakeW: 0,
    act: { t0: 0, ext: false, lastT: 0, u: 0 }, variant: 0, celebN: Math.floor(Math.random() * 4),
    diveDir: 1, side: 1, look: { yaw: 0, pitch: 0, tYaw: 0, tPitch: 0, timer: 2, sacc: 0, saccT: 1, px: 0, py: 0 },
    blink: { next: 2 + Math.random() * 3, t: -1 }, target: null, talk: 0, talkAmp: 1, talkN: 0, talkFresh: false,
    vel: new THREE.Vector3(), prevPos: null, prevYaw: 0, yawRate: 0, accF: 0, prevVF: 0, prevPY: 0, vY: 0, aY: 0,
  };
  const springs = {};
  for (const k of ["hairBack", "hairTail", "capeA", "capeB", "coatBack", "scarf", "hatTip"]) springs[k] = { x: 0, vx: 0, z: 0, vz: 0 };

  // ── Poses ──
  function poseIdle(p, t, kp) {
    p.fill(0);
    const br = Math.sin(t * 2.1), sw = Math.sin(t * 0.43), sw2 = Math.sin(t * 0.61 + 1);
    rot(p, "hips", 0.02, 0.05 * sw, 0.03 * sw);
    p[PX] = 0.018 * sw;
    leg(p, 0, 0.02, 0.05, 0.14, 0.05 + 0.16 * Math.max(0, -sw), 0);
    leg(p, 1, 0.02, 0.05, 0.14, 0.05 + 0.16 * Math.max(0, sw), 0);
    rot(p, "spine", 0.01, -0.02 * sw, -0.03 * sw);
    rot(p, "chest", 0.015 * br, 0, 0);
    rot(p, "head", 0, 0, 0.03 * sw2);
    arm(p, 0, 0.06, 0.1 + 0.012 * br, 0, 0.2 + 0.03 * br);
    arm(p, 1, 0.06, 0.1 + 0.012 * br, 0, 0.2 + 0.03 * br);
    if (kp > 0) {
      const b = Math.sin(t * 7);
      const k = tmpK; k.fill(0);
      rot(k, "hips", 0.22, 0, 0);
      leg(k, 0, 0.62, 0.2, 0.18, 1.0 + 0.04 * b); leg(k, 1, 0.62, 0.2, 0.18, 1.0 - 0.04 * b);
      rot(k, "spine", 0.14); rot(k, "chest", 0.06); rot(k, "neck", -0.1); rot(k, "head", -0.22);
      arm(k, 0, 0.55, 0.55, 0, 0.75, -0.3); arm(k, 1, 0.55, 0.55, 0, 0.75, -0.3);
      for (let i = 0; i < NCH; i++) p[i] = lerp(p[i], k[i], kp);
    }
    flatFoot(p, 0); flatFoot(p, 1);
    p[PY] = groundY(p) + (kp > 0 ? 0.01 * Math.sin(t * 7) * kp : 0.004 * br);
    return p;
  }

  function poseMove(p, v, spr, ph) {
    p.fill(0);
    const run = smoothstep(1.8, 4.2, v), mv = 1;
    const amp = clamp(0.24 + 0.095 * v, 0, 0.98) * (1 + 0.08 * spr);
    const sL = Math.sin(ph);
    const lean = 0.03 + 0.026 * v + 0.16 * spr;
    rot(p, "hips", 0.06 * run, -0.13 * amp * sL, 0.03 * amp * sL);
    rot(p, "spine", lean * 0.55, 0.1 * amp * sL, -0.02 * amp * sL);
    rot(p, "chest", lean * 0.45, 0.18 * amp * sL, 0);
    rot(p, "neck", -lean * 0.4, 0, 0);
    rot(p, "head", -(lean + 0.06 * run) * 0.55 + 0.035 * amp * Math.cos(2 * ph), -0.06 * amp * sL, 0);
    for (const side of [0, 1]) {
      const f = side ? ph + Math.PI : ph, s = Math.sin(f), c = Math.cos(f);
      // flexion avant ample, extension arrière limitée (course réelle)
      const flex = amp * (s > 0 ? s : 0.6 * s) + 0.08 * run + p[R.hips];
      const swing = Math.pow(Math.max(0, Math.cos(f + 0.5)), 1.3);
      // sprint : talon plus haut sous la fesse et montée de genou plus franche
      const kn = mv * (0.14 + 0.2 * run * Math.max(0, -c) + 0.28 * run * Math.max(0, s) * Math.max(0, s) + (0.35 + 1.05 * run + 0.62 * spr) * swing);
      leg(p, side, flex + 0.1 * spr * swing, 0.03, 0.08, kn, 0);
      flatFoot(p, side, 1 - swing, 0.4 * swing + 0.35 * run * Math.max(0, -s) * Math.max(0, -c));
      // bras opposés aux jambes (plus amples et plus pliés au sprint)
      const aAmp = amp * (0.7 + 0.45 * run + 0.4 * spr);
      arm(p, side, -aAmp * s + 0.1 * run, 0.1 + 0.06 * run, 0.12 * run * Math.max(0, -s), 0.3 + 0.85 * run + 0.4 * spr + 0.2 * Math.max(0, -s) * run, 0);
    }
    p[PY] = groundY(p) + run * (0.018 + 0.004 * v) * -Math.cos(2 * ph);
    return p;
  }

  function poseCharge(p, u) {
    p.fill(0);
    rot(p, "hips", 0.06, -0.28 * u, 0.02);
    rot(p, "spine", 0.06 - 0.1 * u, 0, 0); rot(p, "chest", 0.02, -0.18 * u, 0);
    rot(p, "head", 0.28, 0.1 * u, 0);
    leg(p, 0, 0.32, 0.1, 0.1, 0.45);
    leg(p, 1, -0.3 - 0.55 * u, 0.06, 0.05, 0.45 + 1.15 * u, 0.6);
    arm(p, 0, 0.25, 0.75 + 0.5 * u, 0, 0.3);
    arm(p, 1, -0.4 * u, 0.35, 0, 0.5);
    flatFoot(p, 0);
    p[PY] = groundY(p);
    p[FURROW] = 0.9; p[OPEN] = 0.25 * u; p[BROW] = -0.3;
    return p;
  }

  function poseKick(p, u) {
    p.fill(0);
    const strike = smoothstep(0.1, 0.36, u), fol = smoothstep(0.32, 0.6, u), rec = smoothstep(0.68, 1, u), keep = 1 - rec;
    const hy = lerp(-0.32, 0.38, strike) * keep;
    rot(p, "hips", 0.06, hy, 0.02);
    rot(p, "spine", (lerp(0.02, -0.2, strike) + 0.28 * fol) * keep, 0, 0);
    rot(p, "chest", 0.04, -hy * 0.6, 0);
    rot(p, "head", 0.3 * keep, 0, 0);
    leg(p, 0, 0.32 * keep + 0.02, 0.1, 0.1, 0.42 * keep + 0.06, 0);
    const kf = (lerp(-0.85, 1.28, strike) + 0.32 * fol) * keep;
    const kk = (lerp(1.55, 0.05, smoothstep(0.16, 0.34, u)) + 0.25 * fol) * keep + 0.08;
    leg(p, 1, kf, 0.06, 0.05, kk, 0.6 * keep);
    arm(p, 0, 0.3 * strike * keep, 0.25 + 1.0 * keep, 0, 0.35);
    arm(p, 1, lerp(-0.45, 0.85, strike) * keep, 0.3, 0.3 * strike * keep, 0.6);
    flatFoot(p, 0, 1, 0.35 * fol * keep);
    p[PY] = groundY(p) + 0.05 * fol * keep;
    const sh = smoothstep(0.18, 0.32, u) * (1 - smoothstep(0.6, 0.85, u));
    p[OPEN] = sh; p[FURROW] = 0.8 * keep; p[SQUINT] = 0.3 * sh;
    return p;
  }

  // passe intérieur du pied ; str > 0 : une-deux contre le mur (accompagnement plus appuyé)
  function posePass(p, u, str = 0) {
    p.fill(0);
    const back = smoothstep(0, 0.3, u), sw = smoothstep(0.3, 0.55, u), fol = smoothstep(0.5, 0.75, u) * (1 + 1.2 * str), rec = smoothstep(0.75, 1, u), keep = 1 - rec;
    rot(p, "hips", 0.04, (0.28 * sw * (1 + 0.4 * str) - 0.12 * back) * keep, 0);
    rot(p, "spine", 0.08 + (0.08 + 0.08 * str) * sw * keep, 0, 0); rot(p, "chest", 0, -0.15 * sw * (1 + 0.5 * str) * keep, 0);
    rot(p, "head", 0.3 * keep, 0, 0);
    leg(p, 0, 0.24 * keep + 0.02, 0.08, 0.1, 0.36 * keep + 0.06);
    leg(p, 1, (lerp(-0.65 * back, 0.8, sw) + 0.2 * fol) * keep, (0.18 + 0.15 * sw) * keep, 0.95 * keep, (0.7 - 0.45 * sw) * keep + 0.06, -0.2 * keep);
    arm(p, 0, 0.2, 0.25 + 0.4 * keep, 0, 0.35);
    arm(p, 1, 0.25 * sw, 0.2 + 0.3 * keep, 0, 0.4);
    flatFoot(p, 0);
    p[PY] = groundY(p);
    p[FURROW] = 0.3;
    return p;
  }

  function poseHeader(p, u) {
    p.fill(0);
    const jump = Math.sin(Math.PI * smoothstep(0.02, 0.85, u)), snap = smoothstep(0.34, 0.5, u);
    rot(p, "hips", 0.05, 0, 0);
    rot(p, "spine", lerp(-0.3, 0.32, snap) * jump, 0, 0);
    rot(p, "neck", lerp(-0.3, 0.3, snap) * jump, 0, 0);
    rot(p, "head", lerp(-0.35, 0.45, snap) * jump, 0, 0);
    leg(p, 0, 0.1 + 0.35 * jump, 0.08, 0.1, 0.2 + 0.9 * jump, 0.4 * jump);
    leg(p, 1, 0.05 + 0.15 * jump, 0.08, 0.1, 0.25 + 1.1 * jump, 0.5 * jump);
    arm(p, 0, 0.5 * jump, 0.25 + 0.8 * jump, 0, 0.9);
    arm(p, 1, 0.5 * jump, 0.25 + 0.8 * jump, 0, 0.9);
    flatFoot(p, 0, 1 - jump); flatFoot(p, 1, 1 - jump);
    p[PY] = groundY(p) + 0.4 * jump;
    p[OPEN] = snap * jump; p[FURROW] = 0.8; p[SQUINT] = 0.5 * snap * jump;
    return p;
  }

  function poseTackle(p, u) {
    p.fill(0);
    const e = smoothstep(0, 0.16, u) * (1 - smoothstep(0.82, 1, u));
    rot(p, "hips", -0.95 * e, 0.1 * e, 0.12 * e);
    rot(p, "spine", 0.45 * e, 0, -0.05 * e); rot(p, "chest", 0.15 * e, 0, 0);
    rot(p, "neck", 0.1 * e, 0, 0); rot(p, "head", 0.35 * e, 0, 0);
    leg(p, 0, lerp(0.05, 0.55, e), 0.05, 0.1, 0.05 + 0.1 * (1 - e), -0.3 * e);
    leg(p, 1, lerp(0.05, -0.25, e), lerp(0.05, 0.4, e), 0.4 * e, 1.9 * e + 0.05, 0.5 * e);
    arm(p, 0, -0.7 * e, 0.3 + 0.35 * e, 0, 0.2);
    arm(p, 1, 0.6 * e, 0.2 + 1.1 * e, 0, 0.45);
    const g = groundY(p);
    p[PY] = lerp(g, -0.66, e);
    p[OPEN] = e; p[FURROW] = e;
    return p;
  }

  function posePoke(p, u) {
    p.fill(0);
    const e = smoothstep(0, 0.2, u) * (1 - smoothstep(0.75, 1, u));
    rot(p, "hips", 0.15 * e, 0.25 * e, 0);
    rot(p, "spine", 0.22 * e, 0, 0); rot(p, "head", 0.35 * e, 0, 0);
    leg(p, 1, 1.0 * e + 0.05, 0.08, 0.3 * e, 0.12, -0.2 * e);
    leg(p, 0, -0.3 * e + 0.05, 0.05, 0.1, 0.55 * e + 0.05);
    arm(p, 0, 0.4 * e, 0.3 + 0.5 * e, 0, 0.4);
    arm(p, 1, -0.3 * e, 0.3 + 0.6 * e, 0, 0.4);
    flatFoot(p, 0);
    p[PY] = groundY(p);
    p[OPEN] = 0.5 * e; p[FURROW] = e;
    return p;
  }

  // Plongeon du gardien sur toute la durée de l'action (0,9 s) : appel, envol, réception au sol (≈ 0,55 s, fin de
  // l'envol côté simulation), puis relevé sur un genou avant de reprendre la garde (B1 : plus d'étoiles d'étourdi)
  function poseDive(p, u, d) {
    p.fill(0);
    const cr = smoothstep(0, 0.12, u) * (1 - smoothstep(0.12, 0.28, u)), fly = smoothstep(0.1, 0.4, u), land = smoothstep(0.42, 0.64, u);
    const up = smoothstep(0.72, 1, u), air = fly * (1 - up);
    rot(p, "hips", 0.15 * cr, 0.1 * d * air, -d * (1.45 + 0.1 * land) * air);
    rot(p, "spine", 0.05, 0, -d * 0.15 * air); rot(p, "chest", 0, 0, -d * 0.1 * air);
    rot(p, "head", -0.05, 0, d * 0.25 * air);
    // bras tendus vers le ballon, ramenés contre le corps à la réception (ballon serré)
    const ab = 0.3 * cr + (2.75 - 0.55 * land) * air;
    arm(p, 0, 0.25 * air + 0.3 * cr + 0.35 * land * air, ab, 0, 0.15 + 0.5 * land * air);
    arm(p, 1, 0.25 * air + 0.3 * cr + 0.35 * land * air, ab, 0, 0.15 + 0.5 * land * air);
    const lead = d > 0 ? 0 : 1;
    leg(p, lead, 0.35 * cr + 0.1 * air, 0.12 * air, 0.1, 0.85 * cr + 0.15 * air, 0.3 * air);
    leg(p, 1 - lead, 0.35 * cr + 0.05 * air, 0.08 * air, 0.1, 0.85 * cr + 0.55 * air, 0.3 * air);
    flatFoot(p, 0, 1 - air); flatFoot(p, 1, 1 - air);
    if (up > 0) {
      // relevé : un genou au sol puis accroupi, buste qui se redresse
      const k = tmpK; k.fill(0);
      rot(k, "hips", 0.25, 0, 0); rot(k, "spine", 0.3); rot(k, "chest", 0.1); rot(k, "head", -0.2);
      leg(k, lead, 0.25 + 1.2, 0.15, 0.15, 1.7); leg(k, 1 - lead, 0.25 + 0.2, 0.12, 0.15, 1.75, 0.5);
      arm(k, 0, 0.5, 0.35, 0, 0.9); arm(k, 1, 0.5, 0.35, 0, 0.9);
      flatFoot(k, lead);
      k[PY] = groundY(k) - 0.05;
      // les jambes se replient d'abord (genoux ramenés), le buste se redresse ensuite
      const w = up * up, wL = smoothstep(0.7, 0.86, u);
      const L0 = R.thighL, L1 = R.footR + 3;
      for (let i = 0; i < PX; i++) p[i] = lerp(p[i], k[i], i >= L0 && i < L1 ? wL : w);
      p[PY] = lerp(lerp(groundY(p), lerp(-0.2, -0.68, land), fly), k[PY], w);
      // pieds jamais sous le sol pendant le relevé (corps encore incliné : extension verticale réduite par le roulis)
      p[PY] = Math.max(p[PY], (groundY(p) + PELVIS) * Math.cos(p[R.hips + 2]) - PELVIS);
    } else p[PY] = lerp(groundY(p), lerp(-0.2, -0.68, land), fly);
    p[PX] = d * (0.55 * fly + 0.22 * land) * (1 - up);
    p[OPEN] = 0.8 * air; p[FURROW] = 0.8; p[SQUINT] = 0.4 * air;
    return p;
  }

  // ── Ballon en main du gardien, relance à la main ──
  // bras serrant le ballon contre la poitrine (mélangés par-dessus la course)
  function holdArms(p, w = 1) {
    const k = tmpK; k.fill(0);
    arm(k, 0, 1.05, 0.12, 0.42, 1.55, 0.2); arm(k, 1, 1.05, 0.12, 0.42, 1.55, 0.2);
    for (const n of ARM_BONES) { const i = R[n]; for (let c = 0; c < 3; c++) p[i + c] = lerp(p[i + c], k[i + c], w); }
    p[R.head] += 0.12 * w;
  }
  // relance à la main : bras droit armé derrière la tête, pas en avant du pied gauche, bras fouetté (lâcher à u≈0,5)
  function poseThrow(p, u) {
    p.fill(0);
    const back = smoothstep(0, 0.35, u), whip = smoothstep(0.35, 0.52, u), fol = smoothstep(0.5, 0.8, u), keep = 1 - smoothstep(0.8, 1, u);
    rot(p, "hips", 0.04 + 0.1 * whip * keep, (-0.35 * back + 0.6 * whip) * keep, 0);
    rot(p, "spine", (-0.12 * back + 0.3 * whip + 0.1 * fol) * keep + 0.04, 0, 0);
    rot(p, "chest", 0, (-0.4 * back + 0.75 * whip) * keep, 0);
    rot(p, "head", 0.08, (0.3 * back - 0.3 * whip) * keep, 0);
    arm(p, 1, (lerp(lerp(1.05, 3.1, back), 1.25, whip) - 0.7 * fol) * keep + 0.1, 0.25, 0, (lerp(lerp(1.55, 1.85, back), 0.15, whip) + 0.2 * fol) * keep + 0.25);
    arm(p, 0, (0.45 + 0.85 * back - 0.75 * whip) * keep + 0.1, 0.3, 0, 0.3);
    leg(p, 0, (0.45 * back - 0.1 * whip) * keep + 0.05, 0.08, 0.1, 0.25 * keep + 0.05);
    leg(p, 1, (-0.25 * whip) * keep + 0.05, 0.06, 0.1, 0.3 * whip * keep + 0.08, 0.3 * whip * keep);
    flatFoot(p, 0);
    p[PY] = groundY(p);
    p[FURROW] = 0.6 * keep; p[OPEN] = 0.4 * whip * keep;
    return p;
  }

  // ── Joie collective, abattement, attentes d'arrêt de jeu ──
  function poseCheer(p, t, v) {
    p.fill(0);
    const name = CHEERS[v % CHEERS.length];
    if (name === "applaud") {
      const clap = 0.5 + 0.5 * Math.sin(t * 13), b = Math.abs(Math.sin(t * 6.5));
      arm(p, 0, 1.05, 0.25, 0.3 + 0.32 * clap, 1.2); arm(p, 1, 1.05, 0.25, 0.3 + 0.32 * clap, 1.2);
      leg(p, 0, 0.12 + 0.1 * b, 0.1, 0.12, 0.18 + 0.2 * b); leg(p, 1, 0.12 + 0.1 * b, 0.1, 0.12, 0.18 + 0.2 * b);
      rot(p, "spine", 0.04); rot(p, "head", -0.1);
      flatFoot(p, 0); flatFoot(p, 1);
      p[PY] = groundY(p);
      p[SMILE] = 1; p[OPEN] = 0.35; p[SQUINT] = 0.4;
    } else if (name === "armsUp") {
      const ph = (t / 0.75) * TAU, j = Math.max(0, Math.sin(ph)), c = Math.max(0, -Math.sin(ph));
      arm(p, 0, 2.75 + 0.12 * Math.sin(ph * 2), 0.38, 0, 0.3); arm(p, 1, 2.75 - 0.12 * Math.sin(ph * 2), 0.38, 0, 0.3);
      leg(p, 0, 0.18 + 0.3 * j + 0.22 * c, 0.08, 0.1, 0.22 + 0.75 * j + 0.5 * c, 0.4 * j);
      leg(p, 1, 0.18 + 0.3 * j + 0.22 * c, 0.08, 0.1, 0.22 + 0.75 * j + 0.5 * c, 0.4 * j);
      rot(p, "spine", -0.08 * j); rot(p, "head", -0.3);
      flatFoot(p, 0, 1 - j); flatFoot(p, 1, 1 - j);
      p[PY] = groundY(p) + 0.26 * j;
      p[SMILE] = 1; p[OPEN] = 0.5 + 0.4 * j; p[SQUINT] = 0.5;
    } else {
      const pump = Math.max(0, Math.sin(t * 8));
      arm(p, 1, 1.55 + 0.95 * pump, 0.3, 0, 2.0 - 0.9 * pump); arm(p, 0, 0.3, 0.35, 0, 1.4);
      rot(p, "spine", -0.1); rot(p, "chest", 0, 0.12, 0); rot(p, "head", -0.18);
      leg(p, 0, 0.2, 0.14, 0.15, 0.3); leg(p, 1, 0.1, 0.14, 0.15, 0.25);
      flatFoot(p, 0); flatFoot(p, 1);
      p[PY] = groundY(p);
      p[OPEN] = 1; p[FURROW] = 0.6;
    }
    return p;
  }
  function handsOnKnees(p, t, depth = 1) {
    const br = Math.sin(t * 3.1);
    rot(p, "hips", 0.45 * depth, 0, 0); rot(p, "spine", 0.3 * depth + 0.03 * br); rot(p, "chest", 0.1 * depth + 0.03 * br);
    rot(p, "neck", -0.2 * depth); rot(p, "head", -0.25 * depth);
    leg(p, 0, 0.45 * depth + 0.25, 0.12, 0.12, 0.45); leg(p, 1, 0.45 * depth + 0.25, 0.12, 0.12, 0.45);
    arm(p, 0, 0.75, 0.18, 0.1, 0.15); arm(p, 1, 0.75, 0.18, 0.1, 0.15);
    flatFoot(p, 0); flatFoot(p, 1);
    p[PY] = groundY(p) + 0.006 * br;
  }
  function poseDejected(p, t, v) {
    p.fill(0);
    const name = DEJECTIONS[v % DEJECTIONS.length], sw = Math.sin(t * 0.7);
    if (name === "handsOnHead") {
      arm(p, 0, 2.2, 0.95, 0.15, 2.35); arm(p, 1, 2.2, 0.95, 0.15, 2.35);
      rot(p, "hips", 0, 0.05 * sw, 0); rot(p, "spine", 0.04); rot(p, "head", -0.22 + 0.05 * sw, 0.12 * sw, 0);
      leg(p, 0, 0.04, 0.08, 0.12, 0.08); leg(p, 1, 0.04, 0.08, 0.12, 0.08 + 0.1 * Math.max(0, sw));
      flatFoot(p, 0); flatFoot(p, 1);
      p[PY] = groundY(p);
      p[BROW] = 0.9; p[OPEN] = 0.5;
    } else if (name === "handsOnKnees") {
      handsOnKnees(p, t);
      p[BROW] = 0.6; p[FURROW] = 0.3;
    } else if (name === "crouch") {
      rot(p, "hips", 0.35); rot(p, "spine", 0.45); rot(p, "chest", 0.1); rot(p, "head", 0.45 + 0.05 * sw);
      leg(p, 0, 0.35 + 1.25, 0.18, 0.15, 2.3); leg(p, 1, 0.35 + 1.25, 0.18, 0.15, 2.3);
      arm(p, 0, 0.8, 0.25, 0.1, 1.0); arm(p, 1, 0.8, 0.25, 0.1, 1.0);
      flatFoot(p, 0); flatFoot(p, 1);
      p[PY] = groundY(p);
      p[BROW] = 0.7; p[FURROW] = 0.4;
    } else {
      // à genoux (gardien battu) : un genou au sol, tête basse
      rot(p, "hips", 0.05); rot(p, "spine", 0.25); rot(p, "chest", 0.05); rot(p, "head", 0.5 + 0.04 * sw);
      leg(p, 0, 0.0, 0.06, 0.1, 1.65, 0.6); leg(p, 1, 1.45, 0.1, 0.12, 1.5);
      arm(p, 1, 0.6, 0.2, 0, 0.6); arm(p, 0, 0.1, 0.12, 0, 0.25);
      flatFoot(p, 1);
      p[PY] = groundY(p) - 0.06;
      p[BROW] = 0.8; p[FURROW] = 0.5;
    }
    return p;
  }
  function poseStop(p, t, v) {
    p.fill(0);
    if (STOP_IDLES[v % STOP_IDLES.length] === "handsOnKnees") { handsOnKnees(p, t, 0.8); return p; }
    // mains sur les hanches, appui qui bascule doucement d'une jambe à l'autre
    const sw = Math.sin(t * 0.5), br = Math.sin(t * 2.1);
    rot(p, "hips", 0.02, 0.06 * sw, 0.04 * sw); p[PX] = 0.02 * sw;
    leg(p, 0, 0.02, 0.12, 0.15, 0.05 + 0.18 * Math.max(0, -sw)); leg(p, 1, 0.02, 0.12, 0.15, 0.05 + 0.18 * Math.max(0, sw));
    rot(p, "spine", 0.0, -0.03 * sw, -0.04 * sw); rot(p, "chest", 0.02 * br, 0, 0); rot(p, "head", 0.05, 0.1 * Math.sin(t * 0.37), 0);
    arm(p, 0, -0.25, 0.85, 0.5, 1.7, 0.15); arm(p, 1, -0.25, 0.85, 0.5, 1.7, 0.15);
    flatFoot(p, 0); flatFoot(p, 1);
    p[PY] = groundY(p) + 0.003 * br;
    return p;
  }
  // mur sur coup franc : pieds serrés, légère flexion, mains croisées devant soi, petits rebonds
  function poseWall(p, t) {
    p.fill(0);
    const b = Math.sin(t * 5.2);
    rot(p, "hips", 0.08); rot(p, "spine", 0.06); rot(p, "head", 0.12);
    leg(p, 0, 0.2, 0.03, 0.05, 0.28 + 0.04 * b); leg(p, 1, 0.2, 0.03, 0.05, 0.28 - 0.04 * b);
    arm(p, 0, 0.32, -0.12, 0.55, 0.55); arm(p, 1, 0.32, -0.12, 0.55, 0.55);
    flatFoot(p, 0); flatFoot(p, 1);
    p[PY] = groundY(p) + 0.006 * Math.abs(b);
    p[FURROW] = 0.7; p[SQUINT] = 0.3;
    return p;
  }

  const ROBOT = [
    { l: [1.57, 1.45, 0, 1.57], r: [0.1, 0.3, 0, 1.57], hy: 0.4, cy: 0.12 },
    { l: [0.1, 0.3, 0, 1.57], r: [1.57, 1.45, 0, 1.57], hy: -0.4, cy: -0.12 },
    { l: [1.5, 0.12, 0, 0.05], r: [1.5, 0.12, 0, 0.05], hy: 0, cy: 0 },
    { l: [1.57, 1.45, 0, 1.57], r: [1.57, 1.45, 0, 1.57], hy: 0, cy: 0.25 },
  ];
  function poseCelebrate(p, ct, variant) {
    p.fill(0);
    const name = CELEBRATIONS[variant % CELEBRATIONS.length];
    if (name === "kneeSlide") {
      const k = smoothstep(0, 0.45, ct), sh = Math.sin(ct * 14);
      rot(p, "hips", -0.25 * k, 0, 0);
      leg(p, 0, lerp(0.05, -0.25, k), 0.12 * k, 0.1, 1.62 * k, 0.9 * k);
      leg(p, 1, lerp(0.05, -0.25, k), 0.12 * k, 0.1, 1.62 * k, 0.9 * k);
      rot(p, "spine", -0.2 * k); rot(p, "chest", -0.15 * k); rot(p, "neck", -0.1 * k); rot(p, "head", -0.35 * k);
      arm(p, 0, 0.35 * k, 1.9 * k + 0.1, 0, 0.3 + 0.15 * sh * k);
      arm(p, 1, 0.35 * k, 1.9 * k + 0.1, 0, 0.3 - 0.15 * sh * k);
      p[PY] = lerp(groundY(p), -0.445, k);
      p[OPEN] = 1; p[BROW] = 0.5; p[SQUINT] = 0.5;
    } else if (name === "jumpPump") {
      const ph = (ct / 0.8) * TAU, j = Math.max(0, Math.sin(ph)), c = Math.max(0, -Math.sin(ph));
      leg(p, 0, 0.2 + 0.35 * j + 0.2 * c, 0.08, 0.1, 0.2 + 0.7 * j + 0.55 * c, 0.4 * j);
      leg(p, 1, 0.2 + 0.25 * j + 0.2 * c, 0.08, 0.1, 0.2 + 0.9 * j + 0.55 * c, 0.4 * j);
      rot(p, "spine", -0.1 * j + 0.1 * c); rot(p, "head", -0.25);
      arm(p, 1, 2.7 + 0.2 * Math.sin(ph * 2), 0.35, 0, 0.4 + 0.6 * c);
      arm(p, 0, 0.6, 0.12, 0, 1.9);
      flatFoot(p, 0, 1 - j); flatFoot(p, 1, 1 - j);
      p[PY] = groundY(p) + 0.32 * j;
      p[SMILE] = 1; p[OPEN] = 0.3 + 0.5 * j; p[SQUINT] = 0.6;
    } else if (name === "robot") {
      const beat = ct / 0.32, i = Math.floor(beat), f = smoothstep(0, 0.3, beat - i);
      const A = ROBOT[(i + 3) % 4], Bk = ROBOT[i % 4], L = (a, b) => a.map((x, k) => lerp(x, b[k], f));
      const l = L(A.l, Bk.l), r = L(A.r, Bk.r);
      arm(p, 0, l[0], l[1], l[2], l[3]); arm(p, 1, r[0], r[1], r[2], r[3]);
      rot(p, "head", 0, lerp(A.hy, Bk.hy, f), 0); rot(p, "chest", 0, lerp(A.cy, Bk.cy, f), 0);
      const dip = 0.15 + 0.2 * (1 - f);
      leg(p, 0, dip * 0.5, 0.1, 0.1, dip); leg(p, 1, dip * 0.5, 0.1, 0.1, dip);
      flatFoot(p, 0); flatFoot(p, 1);
      p[PY] = groundY(p);
      p[SMILE] = 1; p[SQUINT] = 0.2;
    } else {
      const k = Math.floor(ct / 0.9) % 2, f = smoothstep(0, 0.18, ct % 0.9);
      const dab = (q, s) => {
        q.fill(0);
        const a = s > 0 ? 0 : 1;
        arm(q, a, 1.35, -0.35, 0.2, 1.95);
        arm(q, 1 - a, 0.95, 1.95, 0, 0.02);
        rot(q, "head", 0.45, 0.35 * s, 0.2 * s); rot(q, "spine", 0.1, 0, -0.12 * s);
        leg(q, 0, 0.18, 0.1, 0.1, 0.3); leg(q, 1, 0.18, 0.1, 0.1, 0.3);
        flatFoot(q, 0); flatFoot(q, 1);
        q[PY] = groundY(q);
      };
      dab(tmpA, k ? -1 : 1); dab(tmpB, k ? 1 : -1);
      for (let i = 0; i < NCH; i++) p[i] = ct < 0.9 ? tmpA[i] : lerp(tmpB[i], tmpA[i], f);
      p[SMILE] = 1; p[SQUINT] = 0.7;
    }
    return p;
  }

  function poseStunned(p, t) {
    p.fill(0);
    rot(p, "spine", 0.1 + 0.08 * Math.sin(t * 1.9), 0, 0.14 * Math.sin(t * 2.6));
    rot(p, "chest", 0, 0, 0.06 * Math.sin(t * 2.6 + 0.5));
    rot(p, "head", 0.15, 0.3 * Math.sin(t * 1.7), 0.3 * Math.sin(t * 3.3));
    arm(p, 0, 0.1 * Math.sin(t * 2), 0.3 + 0.12 * Math.sin(t * 3), 0, 0.25);
    arm(p, 1, 0.1 * Math.sin(t * 2 + 1), 0.3 - 0.12 * Math.sin(t * 3), 0, 0.25);
    leg(p, 0, 0.2, 0.08, 0.1, 0.3 + 0.12 * Math.sin(t * 2.6));
    leg(p, 1, 0.2, 0.08, 0.1, 0.3 - 0.12 * Math.sin(t * 2.6));
    flatFoot(p, 0); flatFoot(p, 1);
    p[PY] = groundY(p);
    p[OPEN] = 0.5; p[BROW] = 0.8; p[SQUINT] = 0.2;
    return p;
  }

  // ── Gestes techniques de l'Arène (durées internes, actionT non piloté) ──
  // Roulette marseillaise : tour complet du corps (bassin), bras écartés, semelle qui traîne le ballon
  function poseRoulette(p, u) {
    p.fill(0);
    const e = ease(clamp(u / 0.9, 0, 1)), k = smoothstep(0, 0.12, u) * (1 - smoothstep(0.86, 1, u));
    let yaw = TAU * e;
    if (yaw > Math.PI) yaw -= TAU;
    rot(p, "hips", 0.12 * k, yaw, 0);
    rot(p, "spine", 0.14 * k, -0.15 * k * Math.sin(TAU * e), 0); rot(p, "chest", 0.05 * k, 0, 0);
    rot(p, "head", 0.3 * k, 0.25 * k * Math.sin(TAU * e), 0);
    arm(p, 0, 0.3 * k, 0.2 + 1.05 * k, 0, 0.35 + 0.2 * k); arm(p, 1, 0.3 * k, 0.2 + 1.05 * k, 0, 0.35 + 0.2 * k);
    leg(p, 0, 0.22 * k + 0.02, 0.08, 0.1, 0.5 * k + 0.05, 0);
    leg(p, 1, 0.35 * k + 0.02, 0.28 * k + 0.05, 0.25 * k, 0.3 * k + 0.05, -0.35 * k);
    flatFoot(p, 0);
    p[PY] = groundY(p) + 0.025 * Math.sin(Math.PI * e) * k;
    p[FURROW] = 0.5 * k;
    return p;
  }
  // Feinte de corps : épaule et bassin plongent d'un côté puis reviennent
  function poseFeint(p, u, s) {
    p.fill(0);
    const e = Math.sin(Math.PI * smoothstep(0, 0.9, u)), out = s > 0 ? 0 : 1;
    rot(p, "hips", 0.1, -0.22 * s * e, -0.16 * s * e);
    rot(p, "spine", 0.14, 0, -0.24 * s * e); rot(p, "chest", 0.05, 0.22 * s * e, -0.16 * s * e);
    rot(p, "head", 0.15, 0.18 * s * e, 0.22 * s * e);
    leg(p, out, 0.25, 0.08 + 0.38 * e, 0.2, 0.12 + 0.55 * e);
    leg(p, 1 - out, 0.2, 0.06, 0.1, 0.35 + 0.2 * e);
    arm(p, out, 0.2, 0.3 + 0.75 * e, 0, 0.5); arm(p, 1 - out, 0.35, 0.2 + 0.2 * e, 0, 0.7);
    flatFoot(p, 0); flatFoot(p, 1);
    p[PY] = groundY(p);
    p[FURROW] = 0.6;
    return p;
  }
  // Passement de jambe double : deux ciseaux alternés nerveux au-dessus du ballon puis poussée d'épaule
  function poseStepover(p, u, s) {
    p.fill(0);
    const k = smoothstep(0, 0.12, u) * (1 - smoothstep(0.88, 1, u));
    const half = u < 0.5 ? 0 : 1;
    const localU = half === 0 ? u * 2 : (u - 0.5) * 2;
    const a = TAU * smoothstep(0.04, 0.96, localU);
    const curS = half === 0 ? s : -s;
    const lg = curS > 0 ? 1 : 0;
    rot(p, "hips", 0.14 * k, 0.22 * curS * Math.sin(a) * k, 0.14 * curS * Math.sin(a / 2) * k);
    rot(p, "spine", 0.18 * k, -0.14 * curS * Math.sin(a) * k, -0.16 * curS * Math.sin(a / 2) * k);
    rot(p, "head", 0.34 * k, 0, 0);
    leg(p, lg, 0.6 * Math.sin(a / 2) * k + 0.06, 0.08 + 0.55 * Math.sin(a - 0.65) * k, 0.35 * k, 0.12 + 1.0 * Math.sin(a / 2) * k, 0.28 * k);
    leg(p, 1 - lg, 0.2 + 0.14 * k, 0.08, 0.1, 0.12 + 0.45 * k);
    arm(p, 0, 0.24, 0.34 + 0.6 * k, 0, 0.55); arm(p, 1, 0.24, 0.34 + 0.6 * k, 0, 0.55);
    flatFoot(p, 1 - lg);
    p[PY] = groundY(p);
    p[FURROW] = 0.55 * k;
    return p;
  }
  // Elastico (virgule) : fouetté extérieur de la cheville puis claquement intérieur explosif vers l'opposé
  function poseElastico(p, u, s) {
    p.fill(0);
    const k = smoothstep(0, 0.1, u) * (1 - smoothstep(0.88, 1, u));
    const whipOut = smoothstep(0.05, 0.38, u) * (1 - smoothstep(0.38, 0.56, u));
    const snapIn = smoothstep(0.38, 0.72, u) * (1 - smoothstep(0.78, 1, u));
    const lg = s > 0 ? 1 : 0;
    const sway = (-0.28 * whipOut + 0.45 * snapIn) * s;
    rot(p, "hips", 0.22 * k, 0.32 * sway, 0.2 * sway);
    rot(p, "spine", 0.26 * k, -0.18 * sway, -0.26 * sway);
    rot(p, "chest", 0.1 * k, 0.22 * sway, -0.12 * sway);
    rot(p, "head", 0.24 * k, 0.18 * sway, 0.14 * sway);
    leg(p, lg, 0.42 * k + 0.18 * snapIn, 0.12 + 0.58 * whipOut - 0.18 * snapIn, (-0.38 * whipOut + 0.48 * snapIn), 0.35 + 0.62 * whipOut + 0.25 * snapIn, 0.3 * snapIn - 0.2 * whipOut);
    leg(p, 1 - lg, 0.34 * k, 0.14, 0.1, 0.62 * k, 0);
    arm(p, lg, 0.28, 0.35 + 0.72 * k, 0, 0.65);
    arm(p, 1 - lg, 0.46 * k, 0.28 + 0.48 * snapIn, 0, 0.8);
    flatFoot(p, 1 - lg);
    p[PX] = s * (0.09 * snapIn - 0.04 * whipOut);
    p[PY] = groundY(p) + 0.04 * snapIn;
    p[FURROW] = 0.75 * k;
    return p;
  }
  // Arc-en-ciel (sombrero) : talon qui pince le ballon, impulsion en l'air, talon arrière qui le catapulte au-dessus
  function poseRainbow(p, u) {
    p.fill(0);
    const pinch = smoothstep(0.05, 0.34, u) * (1 - smoothstep(0.38, 0.55, u));
    const flick = smoothstep(0.32, 0.56, u) * (1 - smoothstep(0.68, 0.96, u));
    const air = Math.sin(Math.PI * smoothstep(0.28, 0.86, u));
    const k = smoothstep(0, 0.1, u) * (1 - smoothstep(0.9, 1, u));
    rot(p, "hips", 0.24 * pinch - 0.22 * flick, 0.15 * pinch, 0);
    rot(p, "spine", 0.3 * pinch - 0.26 * flick, 0, 0);
    rot(p, "chest", 0.12 * pinch - 0.18 * flick, 0, 0);
    rot(p, "head", 0.25 * pinch - 0.35 * flick, 0, 0);
    // jambe gauche : appui puis saut
    leg(p, 0, 0.35 * pinch + 0.55 * air, 0.1, 0.08, 0.55 * pinch + 0.75 * air, 0.3 * air);
    // jambe droite : talon plié haut derrière pour soulever le ballon
    leg(p, 1, -0.35 * pinch - 0.55 * flick, 0.12, -0.15 * flick, 1.35 * pinch + 1.65 * flick, 0.5 * flick);
    arm(p, 0, 0.35 + 0.45 * flick, 0.35 + 0.85 * air, 0, 0.5);
    arm(p, 1, 0.35 + 0.45 * flick, 0.35 + 0.85 * air, 0, 0.5);
    if (air < 0.05) flatFoot(p, 0);
    p[PY] = groundY(p) + 0.24 * air;
    p[SMILE] = 0.6 * flick;
    p[FURROW] = 0.5 * k;
    return p;
  }
  // Feinte de frappe : grand armé de tir stoppé net en plein vol puis crochet ravageur
  function poseFakeShot(p, u, s) {
    p.fill(0);
    const wind = smoothstep(0, 0.38, u) * (1 - smoothstep(0.42, 0.62, u));
    const cut = smoothstep(0.42, 0.78, u) * (1 - smoothstep(0.84, 1, u));
    const k = smoothstep(0, 0.08, u) * (1 - smoothstep(0.9, 1, u));
    const lg = s > 0 ? 1 : 0;
    rot(p, "hips", -0.14 * wind + 0.24 * cut, -0.38 * wind + 0.42 * s * cut, 0.18 * s * cut);
    rot(p, "spine", -0.1 * wind + 0.28 * cut, -0.22 * wind + 0.18 * s * cut, -0.24 * s * cut);
    rot(p, "head", 0.15 * k, 0.28 * s * cut, 0.12 * s * cut);
    leg(p, lg, -0.78 * wind + 0.45 * cut, 0.14 + 0.42 * cut, 0.2 * cut, 1.45 * wind + 0.65 * cut, 0.35 * wind);
    leg(p, 1 - lg, 0.26 * wind + 0.42 * cut, 0.12, 0.1, 0.35 * wind + 0.75 * cut, 0);
    arm(p, 1 - lg, 0.45 * wind + 0.2 * cut, 0.65 * wind + 0.5 * cut, 0, 0.45);
    arm(p, lg, -0.35 * wind + 0.45 * cut, 0.35 + 0.45 * k, 0, 0.7);
    flatFoot(p, 1 - lg);
    p[PX] = s * 0.08 * cut;
    p[PY] = groundY(p);
    p[FURROW] = 0.8 * k;
    return p;
  }
  // Petit pont : pointe du pied courte et sèche entre les jambes de l'adversaire
  function poseNutmeg(p, u) {
    p.fill(0);
    const back = smoothstep(0, 0.3, u), strike = smoothstep(0.3, 0.5, u), keep = 1 - smoothstep(0.6, 1, u);
    rot(p, "hips", 0.1, -0.08 * strike * keep, 0);
    rot(p, "spine", 0.2 * keep + 0.04, 0, 0); rot(p, "head", 0.38 * keep, 0, 0);
    leg(p, 0, 0.25 * keep + 0.03, 0.08, 0.1, 0.42 * keep + 0.06);
    leg(p, 1, lerp(-0.4 * back, 0.7, strike) * keep, 0.05, -0.1, lerp(0.95 * back, 0.1, strike) * keep + 0.06, 0.55 * strike * keep);
    arm(p, 0, 0.3 * keep, 0.3 + 0.45 * keep, 0, 0.5); arm(p, 1, -0.3 * strike * keep, 0.3, 0, 0.5);
    flatFoot(p, 0);
    p[PY] = groundY(p);
    p[OPEN] = 0.3 * strike * keep; p[FURROW] = 0.6 * keep;
    return p;
  }
  // Appui sur le mur : pied posé haut sur le côté, genou levé, corps penché à l'opposé, petit saut
  function poseWallkick(p, u, s) {
    p.fill(0);
    const plant = smoothstep(0, 0.3, u), push = smoothstep(0.3, 0.55, u), land = smoothstep(0.72, 1, u), w = plant * (1 - land);
    const air = Math.sin(Math.PI * smoothstep(0.3, 0.95, u)), lg = s > 0 ? 0 : 1;
    rot(p, "hips", 0.1 * w, 0.2 * s * w, 0.2 * s * w);
    rot(p, "spine", 0.1 * w, 0, 0.26 * s * w); rot(p, "chest", 0, 0, 0.12 * s * w); rot(p, "head", 0.1, 0, -0.3 * s * w);
    leg(p, lg, 0.55 * w + 0.3 * push * w, 0.05 + 0.85 * w * (1 - 0.4 * push), 0.2 * w, 0.08 + 1.3 * w * (1 - 0.65 * push), 0.2 * w);
    leg(p, 1 - lg, 0.15 + 0.3 * air, 0.1, 0.1, 0.25 + 0.7 * air, 0.3 * air);
    arm(p, lg, 0.5 * w, 0.4 + 0.5 * w, 0, 0.6); arm(p, 1 - lg, 0.4 * w, 0.4 + 0.9 * w, 0, 0.4);
    flatFoot(p, 1 - lg, 1 - air);
    p[PX] = -s * 0.05 * push * (1 - land);
    p[PY] = groundY(p) + 0.16 * air;
    p[OPEN] = 0.4 * push * (1 - land); p[FURROW] = 0.7 * w;
    return p;
  }
  // Crochet : appui sec d'un pied sur le côté puis poussée latérale
  function poseCut(p, u, s) {
    p.fill(0);
    const plant = smoothstep(0, 0.3, u), push = smoothstep(0.3, 0.65, u), k = plant * (1 - smoothstep(0.65, 1, u)), lg = s > 0 ? 1 : 0;
    rot(p, "hips", 0.2 * k, 0.35 * s * k, 0.12 * s * k);
    rot(p, "spine", 0.24 * k, 0.12 * s * k, -0.22 * s * k); rot(p, "head", 0.12 * k, 0.25 * s * k, 0.15 * s * k);
    leg(p, lg, 0.3 * k, 0.06 + 0.55 * k * (1 - 0.4 * push), 0.2 * k, 0.08 + 0.7 * k * (1 - 0.6 * push));
    leg(p, 1 - lg, 0.45 * k, 0.1, 0.1, 0.1 + 0.85 * k, 0.2 * push);
    arm(p, lg, 0.2, 0.3 + 0.65 * k, 0, 0.6); arm(p, 1 - lg, 0.5 * k, 0.2, 0, 0.9);
    flatFoot(p, lg);
    p[PX] = s * 0.06 * push * k;
    p[PY] = groundY(p);
    p[FURROW] = 0.8 * k;
    return p;
  }
  // Pressing (boucle) : centre de gravité bas, de biais, bras écartés, petits pas rapides
  function posePress(p, t) {
    p.fill(0);
    const sh = Math.sin(t * 9);
    rot(p, "hips", 0.22, 0.45, 0);
    rot(p, "spine", 0.18, -0.2, 0); rot(p, "chest", 0.05, -0.15, 0);
    rot(p, "neck", -0.08, 0, 0); rot(p, "head", -0.14, -0.1, 0);
    leg(p, 0, 0.5 + 0.1 * Math.max(0, sh), 0.24, 0.25, 0.9 + 0.3 * Math.max(0, sh));
    leg(p, 1, 0.42 + 0.1 * Math.max(0, -sh), 0.24, 0.2, 0.8 + 0.3 * Math.max(0, -sh));
    arm(p, 0, 0.35, 0.55, 0, 0.9); arm(p, 1, 0.35, 0.55, 0, 0.9);
    flatFoot(p, 0); flatFoot(p, 1);
    p[PY] = groundY(p) + 0.008 * Math.abs(Math.cos(t * 9));
    p[FURROW] = 0.7;
    return p;
  }

  // ── Mise à jour ──
  const _v = new THREE.Vector3(), _m = new THREE.Matrix4();
  function stateOf(action) {
    if (action === "run" || action === "sprint" || action === "idle" || action === "keeperReady" || !action) return "loco";
    if (LOOPS.has(action) || ONE_SHOT.has(action)) return action;
    return "loco";
  }
  function fadeFor(prev, next) {
    if (next === "kick" && prev === "charge") return 0.05;
    if (next === "throw" && prev === "hold") return 0.08;
    if (next === "dive" || next === "tackle" || next === "roulette" || next === "cut" || next === "nutmeg" || next === "poke" || next === "elastico" || next === "rainbow" || next === "fakeshot") return 0.08;
    if (prev === "roulette" || prev === "wallkick" || prev === "rainbow") return 0.14;
    if (prev === "dive" || prev === "tackle" || prev === "dejected" || (prev === "celebrate" && CELEBRATIONS[st.variant] === "kneeSlide")) return 0.35;
    if (next === "celebrate" || next === "cheer" || next === "dejected" || next === "hold") return 0.2;
    if (next === "stop" || next === "wall") return 0.3;
    return 0.15;
  }

  // course / attente (+ garde du gardien), inclinaison dans les virages, accélération / freinage, conduite de balle
  function locoPose(p, t, v, dt) {
    const mv = smoothstep(0.15, 1.1, v);
    poseIdle(tmpA, t, st.keeperW);
    if (mv > 0) {
      poseMove(tmpB, Math.max(v, 0.6), st.sprintW, st.phase);
      for (let i = 0; i < NCH; i++) p[i] = lerp(tmpA[i], tmpB[i], mv);
    } else p.set(tmpA);
    if (st.sprintW > 0.3) { p[FURROW] = 0.5 * st.sprintW; p[OPEN] = 0.3 * st.sprintW; }
    if (mv <= 0) return;
    // virage : roulis vers l'intérieur ∝ vitesse angulaire × vitesse, buste et tête qui devancent la trajectoire
    const yr = clamp(st.yawRate, -8, 8), bank = clamp(-yr * v * 0.02, -0.3, 0.3) * mv;
    p[R.hips + 2] += bank * 0.45; p[R.spine + 2] += bank * 0.35; p[R.chest + 2] += bank * 0.2;
    p[R.chest + 1] += clamp(yr * 0.05, -0.22, 0.22) * mv; p[R.head + 1] += clamp(yr * 0.07, -0.32, 0.32) * mv;
    // accélération : buste penché en avant ; freinage brusque : appuis plantés, buste en arrière, bras écartés
    const acc = clamp(st.accF, -40, 40);
    p[R.spine] += clamp(acc * 0.01, -0.12, 0.16) * mv;
    st.brakeW += (smoothstep(9, 22, -acc) * smoothstep(1.2, 3, v) - st.brakeW) * (1 - Math.exp(-dt * 10));
    if (st.brakeW > 0.01) {
      const w = st.brakeW;
      p[R.spine] -= 0.3 * w; p[R.chest] -= 0.08 * w; p[R.hips] -= 0.06 * w;
      for (const s of ["shinL", "shinR"]) p[R[s]] += 0.35 * w;
      for (const s of ["upperArmL", "upperArmR"]) p[R[s] + 2] += (s === "upperArmL" ? 0.35 : -0.35) * w;
      p[FURROW] = Math.max(p[FURROW], 0.5 * w);
      p[PY] -= 0.05 * w;
    }
    // conduite de balle : petite touche de l'extérieur du pied droit une foulée sur deux, regard vers le ballon
    if (st.dribW > 0.01) {
      const f = st.phase + Math.PI, d = Math.atan2(Math.sin(f - 1.9), Math.cos(f - 1.9));
      const pulse = Math.exp((-d * d) / 0.18) * st.dribW * mv;
      p[R.footR] += 0.35 * pulse; p[R.shinR] -= 0.15 * pulse; p[R.thighR + 1] -= 0.12 * pulse;
      p[R.head] += 0.16 * st.dribW * mv; p[R.neck] += 0.05 * st.dribW * mv;
    }
  }

  /**
   * @param {object} s
   * @param {number} [s.speed]      vitesse (m/s)
   * @param {string} [s.action]     état (idle, run, sprint, kick, pass, poke, tackle, dive, throw, hold, gestes…)
   * @param {number} [s.u]          phase 0..1 d'un geste pilotée de l'extérieur (calée sur la simulation)
   * @param {number} [s.actionT]    charge du tir (état charge) ; ancienne phase pilotée si u est absent
   * @param {number} [s.diveDir]    côté (+1 = gauche du joueur)
   * @param {number} [s.variant]    variante des états en boucle (célébration…) ; celebrateSeed accepté (B3)
   * @param {boolean} [s.dribble]   porteur du ballon en course (couche de conduite de balle)
   * @param {number} dt  pas (s) ; jusqu'à 0,25 s accepté pour garder la foulée calée sur le déplacement réel (B11)
   */
  function update({ speed = 0, action = "idle", actionT = 0, u: uIn, diveDir = 1, variant, celebrateSeed, dribble = false } = {}, dt = 1 / 60) {
    dt = clamp(dt || 0, 0, 0.25);
    st.clock += dt;
    if (variant == null) variant = celebrateSeed;
    const t = st.clock, sid = stateOf(action), drive = Number.isFinite(uIn), aT = clamp(drive ? +uIn : +actionT || 0, 0, 1);
    // changement d'état (ou relance d'un geste : phase pilotée qui revient en arrière)
    const restart = ONE_SHOT.has(sid) && sid === st.sid && (st.act.ext || drive) && aT < st.act.lastT - 0.3;
    if (sid !== st.sid || restart || st.first) {
      if (!st.first) from.set(base); // pose avant couches additives (regard)
      const prev = st.sid;
      st.sid = sid; st.t = 0; st.fade = st.first ? 1 : 0; st.fadeDur = fadeFor(prev, sid);
      st.act = { t0: aT, ext: drive, lastT: aT, u: 0 };
      const nv = VARIANTS[sid];
      if (nv) st.variant = Number.isInteger(variant) ? Math.abs(variant) % nv : sid === "celebrate" ? (st.celebN++ + Math.floor(Math.random() * 3)) % nv : 0;
      if (sid === "dive") st.diveDir = diveDir >= 0 ? 1 : -1;
      if (SIDED.has(sid)) st.side = diveDir >= 0 ? 1 : -1;
    }
    st.t += dt;
    if (Math.abs(aT - st.act.lastT) > 1e-4) st.act.ext = true;
    st.act.lastT = aT;
    const u = ONE_SHOT.has(sid) ? (st.act.ext ? aT : clamp(st.t / DUR[sid], 0, 1)) : aT;

    // locomotion : phase calée sur la distance parcourue. Au-delà de ~8 m/s l'amplitude des jambes sature : la foulée
    // est plafonnée et la cadence monte (jusqu'à 5 pas/s) pour que le pied d'appui ne glisse pas jusqu'à ~10,5 m/s
    const v = clamp(speed || 0, 0, 12);
    st.speed = v;
    st.sprintW += ((action === "sprint" ? 1 : 0) - st.sprintW) * (1 - Math.exp(-dt * 6));
    st.dribW += ((dribble && v > 0.4 && sid === "loco" ? 1 : 0) - st.dribW) * (1 - Math.exp(-dt * 6));
    const wantKeeper = (st.keeper && v < 1.2) || action === "keeperReady" ? 1 : 0;
    st.keeperW += (wantKeeper - st.keeperW) * (1 - Math.exp(-dt * 5));
    const stride = 0.5 + 0.2 * Math.min(v, 7.9 + 0.6 * st.sprintW), cadence = Math.min(5, v / stride);
    st.phase = (st.phase + dt * cadence * Math.PI) % TAU;

    switch (sid) {
      case "loco": locoPose(live, t, v, dt); break;
      case "hold": locoPose(live, t, v, dt); holdArms(live, 1); break;
      case "throw": poseThrow(live, u); break;
      case "cheer": poseCheer(live, st.t, st.variant); break;
      case "dejected": poseDejected(live, st.t, st.variant); break;
      case "stop": poseStop(live, t, st.variant); break;
      case "wall": poseWall(live, t); break;
      case "charge": poseCharge(live, aT); break;
      case "kick": poseKick(live, u); break;
      case "pass": posePass(live, u); break;
      case "header": poseHeader(live, u); break;
      case "tackle": poseTackle(live, u); break;
      case "poke": posePoke(live, u); break;
      case "dive": poseDive(live, u, st.diveDir); break;
      case "celebrate": poseCelebrate(live, st.t, st.variant); break;
      case "stunned": poseStunned(live, t); break;
      case "roulette": poseRoulette(live, u); break;
      case "feint": poseFeint(live, u, st.side); break;
      case "stepover": poseStepover(live, u, st.side); break;
      case "nutmeg": poseNutmeg(live, u); break;
      case "wallpass": posePass(live, u, 1); break;
      case "wallkick": poseWallkick(live, u, st.side); break;
      case "cut": poseCut(live, u, st.side); break;
      case "elastico": poseElastico(live, u, st.side); break;
      case "rainbow": poseRainbow(live, u); break;
      case "fakeshot": poseFakeShot(live, u, st.side); break;
      case "press": {
        // pressing : garde basse de biais, piétinement ; se fond dans la course quand on accélère
        const run = smoothstep(2.5, 5.5, v);
        posePress(tmpA, t);
        if (run > 0) { poseMove(tmpB, Math.max(v, 0.6), st.sprintW, st.phase); for (let i = 0; i < NCH; i++) live[i] = lerp(tmpA[i], tmpB[i], run); }
        else live.set(tmpA);
        break;
      }
    }
    live[LOOKW] = LOOK[sid] ?? 1;

    // fondu enchaîné
    st.fade = Math.min(1, st.fade + dt / st.fadeDur);
    const w = ease(st.fade);
    for (let i = 0; i < NCH; i++) out[i] = w >= 1 ? live[i] : lerp(from[i], live[i], w);
    base.set(out);
    st.first = false;

    motion(dt);
    lookAt(dt, t);
    face(dt, t);
    secondary(dt, t);
    apply();
  }

  // Vitesse / accélération de la racine (repère local) pour les ressorts
  function motion(dt) {
    if (!root || dt <= 0) return;
    const p = root.position;
    if (!st.prevPos) { st.prevPos = p.clone(); st.prevYaw = root.rotation.y; }
    _v.subVectors(p, st.prevPos).divideScalar(dt);
    if (_v.lengthSq() > 400) _v.set(0, 0, 0); // téléportation
    st.prevPos.copy(p);
    const yaw = root.rotation.y;
    let dy = yaw - st.prevYaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    st.prevYaw = yaw;
    st.yawRate += (clamp(dy / dt, -8, 8) - st.yawRate) * (1 - Math.exp(-dt * 8));
    const c = Math.cos(-yaw), s = Math.sin(-yaw);
    const lx = _v.x * c + _v.z * s, lz = -_v.x * s + _v.z * c;
    st.vel.x += (lx - st.vel.x) * (1 - Math.exp(-dt * 10));
    st.vel.z += (lz - st.vel.z) * (1 - Math.exp(-dt * 10));
    let vF = st.vel.z;
    if (Math.abs(vF) < 0.2 && st.sid === "loco") vF = st.speed; // aperçu immobile : vitesse annoncée
    st.accF += (clamp((vF - st.prevVF) / dt, -40, 40) - st.accF) * (1 - Math.exp(-dt * 12));
    st.prevVF = vF; st.vF = vF;
    const vy = (out[PY] - st.prevPY) / dt;
    st.aY += (clamp((vy - st.vY) / dt, -60, 60) - st.aY) * (1 - Math.exp(-dt * 15));
    st.vY = vy; st.prevPY = out[PY];
  }

  // Regard : tête / cou / buste vers la cible (monde), sinon coups d'œil au repos
  function lookAt(dt, t) {
    const L = st.look, w = out[LOOKW];
    let yaw = 0, pitch = 0, has = false;
    if (st.target && root) {
      root.updateWorldMatrix(true, false);
      _m.copy(root.matrixWorld).invert();
      _v.copy(st.target).applyMatrix4(_m);
      _v.y -= height * 0.9;
      const hz = Math.hypot(_v.x, _v.z);
      if (hz > 0.05) {
        yaw = Math.atan2(_v.x, _v.z); pitch = Math.atan2(-_v.y, hz);
        if (Math.abs(yaw) > 2.3) yaw = Math.sign(yaw) * 1.2 * (1 - smoothstep(2.3, 2.9, Math.abs(yaw)));
        has = true;
      }
    }
    if (!has) {
      L.timer -= dt;
      if (L.timer <= 0) {
        const idle = st.sid === "loco" && st.speed < 0.5;
        L.tYaw = idle && Math.random() < 0.65 ? (Math.random() - 0.5) * 1.3 : 0;
        L.tPitch = idle ? (Math.random() - 0.4) * 0.3 : 0;
        L.timer = 1.4 + Math.random() * 2.6;
      }
      yaw = L.tYaw; pitch = L.tPitch;
    }
    yaw = clamp(yaw, -1.25, 1.25); pitch = clamp(pitch, -0.5, 0.6);
    const k = 1 - Math.exp(-dt * 7);
    L.yaw += (yaw - L.yaw) * k; L.pitch += (pitch - L.pitch) * k;
    out[R.neck + 1] += L.yaw * 0.35 * w; out[R.head + 1] += L.yaw * 0.45 * w; out[R.chest + 1] += L.yaw * 0.12 * w;
    out[R.neck] += L.pitch * 0.3 * w; out[R.head] += L.pitch * 0.5 * w;
    // yeux : reste du regard + saccades
    L.saccT -= dt;
    if (L.saccT <= 0) { L.sacc = (Math.random() - 0.5) * 0.25; L.saccT = 0.6 + Math.random() * 1.8; }
    let py = clamp(L.yaw * (1 - 0.8 * w) + L.yaw * 0.25 + L.sacc * 0.5, -0.32, 0.32), px = clamp(L.pitch * 0.35, -0.2, 0.25);
    if (st.sid === "stunned") { py = 0.3 * Math.cos(t * 9); px = 0.25 * Math.sin(t * 9); }
    L.py += (py - L.py) * (1 - Math.exp(-dt * 25)); L.px += (px - L.px) * (1 - Math.exp(-dt * 25));
  }

  // Clignements + expression (bouches, sourcils, paupières)
  function face(dt, t) {
    const b = st.blink;
    b.next -= dt;
    if (b.next <= 0 && b.t < 0) { b.t = 0; b.next = 2 + Math.random() * 3.5; if (Math.random() < 0.15) b.next = 0.25; }
    let blink = 1;
    if (b.t >= 0) { b.t += dt; blink = 1 - Math.sin(Math.PI * clamp(b.t / 0.15, 0, 1)); if (b.t > 0.15) b.t = -1; }
    st.eyeY = Math.max(0.06, (1 - 0.45 * out[SQUINT]) * blink);
    // parole (synchronisation labiale, intégration vague 2 : I2) : chaque impulsion (frontière de mot de la synthèse
    // vocale) ouvre la bouche puis l'étire avant de la refermer, en TALK_S secondes ; une impulsion neuve est toujours
    // montrée au moins une image (rendu lent : un pas de 0,25 s l'aurait sinon effacée avant tout affichage)
    if (st.talkFresh) st.talkFresh = false;
    else if (st.talk > 0) st.talk = Math.max(0, st.talk - dt / TALK_S);
  }

  // Ressort amorti 2 axes (sous-pas pour la stabilité)
  function spring(s, tx, tz, k, c, dt, lim) {
    const n = Math.max(2, Math.ceil(dt / 0.012)), h = dt / n; // sous-pas : stable même avec un pas de 0,25 s
    for (let i = 0; i < n; i++) {
      s.vx += (k * (tx - s.x) - c * s.vx) * h; s.x += s.vx * h;
      s.vz += (k * (tz - s.z) - c * s.vz) * h; s.z += s.vz * h;
    }
    if (s.x < lim[0]) { s.x = lim[0]; s.vx *= -0.2; } else if (s.x > lim[1]) { s.x = lim[1]; s.vx *= -0.2; }
    if (s.z < lim[2]) { s.z = lim[2]; s.vz *= -0.2; } else if (s.z > lim[3]) { s.z = lim[3]; s.vz *= -0.2; }
  }
  function secondary(dt, t) {
    if (dt <= 0) return;
    // rotation rapide du bassin (roulette) : fait aussi réagir cheveux et cape
    let hy = out[R.hips + 1] - (st.prevHipYaw ?? out[R.hips + 1]); hy = Math.atan2(Math.sin(hy), Math.cos(hy));
    st.prevHipYaw = out[R.hips + 1];
    st.hipRate = (st.hipRate || 0) + (clamp(hy / dt, -16, 16) - (st.hipRate || 0)) * (1 - Math.exp(-dt * 10));
    const vF = clamp(st.vF || 0, -3, 12), vX = clamp(st.vel.x, -8, 8), aF = st.accF, om = clamp(st.yawRate + st.hipRate, -12, 12);
    const hp = out[R.hips] + out[R.spine] + out[R.chest] + out[R.neck] + out[R.head];
    const hr = out[R.hips + 2] + out[R.spine + 2] + out[R.chest + 2] + out[R.neck + 2] + out[R.head + 2];
    const cp = out[R.hips] + out[R.spine] + out[R.chest], cr = out[R.hips + 2] + out[R.spine + 2] + out[R.chest + 2];
    const run = smoothstep(1.5, 6, vF), flut = Math.sin(t * 11) * 0.5 + Math.sin(t * 17.3) * 0.5;
    const S = springs;
    S.hairBack.vx += aF * 0.25 * dt;
    S.hairBack.vx -= st.aY * 0.02 * dt;
    spring(S.hairBack, -hp * 0.9 + 0.05 * vF + 0.04 * run * flut, -hr * 0.9 - 0.04 * vX + om * 0.03 * vF, 70, 9, dt, [-0.45, 1.3, -1.0, 1.0]);
    spring(S.hairTail, (-hp * 0.9 + 0.05 * vF - S.hairBack.x) * 0.5 + 0.03 * vF, (-hr * 0.9 - S.hairBack.z) * 0.5, 45, 6, dt, [-0.6, 1.0, -0.8, 0.8]);
    S.capeA.vx += aF * 0.2 * dt;
    spring(S.capeA, -cp * 0.95 + 0.12 + 0.12 * vF + 0.05 * run * flut, -cr * 0.9 - 0.05 * vX + om * 0.04 * vF, 32, 6, dt, [0.02, 1.45, -1.2, 1.2]);
    spring(S.capeB, 0.04 * vF + 0.12 * run * Math.sin(t * 9 + 1.2) + (-cp * 0.95 + 0.12 + 0.12 * vF - S.capeA.x) * 0.6, (-cr * 0.9 - S.capeA.z) * 0.5, 26, 5, dt, [-0.3, 0.9, -0.6, 0.6]);
    spring(S.coatBack, -out[R.hips] * 0.85 + 0.075 * vF + 0.05 * run * Math.sin(st.phase * 2), -out[R.hips + 2] * 0.8 - 0.03 * vX, 45, 7, dt, [-0.05, 1.1, -0.5, 0.5]);
    spring(S.scarf, Math.min(0.03, -cp * 0.95 - 0.03 * vF), -cr * 0.9 - 0.05 * vX, 50, 7, dt, [-1.3, 0.05, -0.8, 0.8]);
    S.hatTip.vx -= st.aY * 0.03 * dt;
    spring(S.hatTip, -hp * 0.3 + 0.025 * vF, -hr * 0.3 - 0.02 * vX, 110, 7, dt, [-0.7, 0.7, -0.7, 0.7]);
  }

  // Application aux os
  function apply() {
    for (let i = 0; i < BODY.length; i++) {
      const bone = bones[B[BODY[i]]];
      bone.rotation.set(out[i * 3], out[i * 3 + 1], out[i * 3 + 2]);
    }
    const hips = bones[B.hips], r0 = rest[B.hips];
    hips.position.set(r0.x + out[PX], r0.y + out[PY], r0.z + out[PZ]);
    // visage
    const ey = st.eyeY ?? 1;
    bones[B.eyeL].scale.set(1, ey, 1); bones[B.eyeR].scale.set(1, ey, 1);
    const L = st.look;
    bones[B.pupilL].rotation.set(L.px, L.py, 0); bones[B.pupilR].rotation.set(L.px, L.py, 0);
    const bu = out[BROW], fu = out[FURROW];
    for (const [n, s] of [["browL", 1], ["browR", -1]]) {
      const b = bones[B[n]], r = rest[B[n]];
      b.position.set(r.x, r.y + 0.009 * bu - 0.004 * fu, r.z);
      b.rotation.set(0, 0, s * (0.32 * fu - 0.12 * bu));
    }
    let sm = out[SMILE], op = out[OPEN];
    const tiny = 1e-4;
    // parole : « O » (bouche ouverte, plus ou moins selon la syllabe) puis « S » (lèvres étirées) puis neutre
    const tk = st.talk || 0;
    if (tk > TALK_O) op = Math.max(op, 0.45 + 0.55 * st.talkAmp * ((tk - TALK_O) / (1 - TALK_O)));
    else if (tk > TALK_S_MIN) sm = Math.max(sm, 0.5);
    const showO = op >= 0.45, showS = !showO && sm >= 0.5;
    bones[B.mouthN].scale.setScalar(showO || showS ? tiny : 1);
    bones[B.mouthS].scale.setScalar(showS ? 1 : tiny);
    const o = clamp((op - 0.45) / 0.55, 0, 1);
    bones[B.mouthO].scale.set(showO ? 0.85 + 0.2 * o : tiny, showO ? 0.7 + 0.5 * o : tiny, showO ? 1 : tiny);
    // secondaires
    const S = springs;
    bones[B.hairBack].rotation.set(S.hairBack.x, 0, S.hairBack.z);
    bones[B.hairTail].rotation.set(S.hairTail.x, 0, S.hairTail.z);
    bones[B.capeA].rotation.set(S.capeA.x, 0, S.capeA.z);
    bones[B.capeB].rotation.set(S.capeB.x, 0, S.capeB.z);
    bones[B.coatBack].rotation.set(S.coatBack.x, 0, S.coatBack.z);
    bones[B.scarf].rotation.set(S.scarf.x, 0, S.scarf.z);
    bones[B.hatTip].rotation.set(S.hatTip.x, 0, S.hatTip.z);
  }

  return {
    update,
    setKeeper(v) { st.keeper = !!v; },
    /**
     * Impulsion de parole (frontière de mot de la synthèse vocale) : la bouche s'ouvre (« O », amplitude selon strength
     * 0..1, une syllabe sur deux plus petite) puis s'étire (« S ») et se referme ; appliquée à la prochaine mise à jour.
     */
    talk(strength = 1) {
      const s = Number.isFinite(strength) ? clamp(strength, 0.2, 1) : 1;
      st.talkN++; st.talk = 1; st.talkFresh = true; st.talkAmp = s * (st.talkN % 2 ? 1 : 0.7);
    },
    get talking() { return st.talk > 0; },
    setTarget(v) { st.target = v ? (st.target || new THREE.Vector3()).copy(v) : null; },
    get state() { return st.sid; },
    get variant() { return st.variant; },
    /** phase de la foulée (rad) : synchronise la conduite de balle (render/ballChoreo.js) */
    get gaitPhase() { return st.phase; },
    get dribbleWeight() { return st.dribW; },
    pose: out,
  };
}
