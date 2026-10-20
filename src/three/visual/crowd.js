// Public du stade (W-057 A1) : un seul InstancedMesh pour tous les spectateurs (silhouettes variées, tenues
// bicolores, peau et cheveux, écharpes, cartons de tifo, remplaçants sur le banc, photographes), un InstancedMesh de
// sièges (les places vides restent lisibles) et un InstancedMesh de drapeaux (drapeaux de supporters et de coin,
// tissu ondulant). Les poses (joie, attente, consternation assise, sifflets, applaudissements, écharpes levées, tifo,
// ola) sont calculées dans le vertex shader à partir d'uniformes par équipe fournis par crowdReactions.js.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { normLevel } from "../render/quality.js";
import { makeCanvas, canvasTexture } from "./util.js";
import { CAPACITY, FLAGS, SPECIAL, ZONE, HAIR, assignFans, fanColors, tifoColor, flagSeats, secondaryOf, prng, zoneOf } from "./crowdLayout.js";

const P = Object.freeze({ torso: 0, hips: 1, head: 2, armL: 3, armR: 4, shell: 5, extra: 6, neck: 7, held: 8 });
export const FLAG_CLEAR_Z = 8; // |z| (m) sans drapeau dans les virages (champ de la caméra de but, x = ±28,5)

// ───────────────────────── Géométries ─────────────────────────

function part(geo, id) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g.attributes.uv) g.deleteAttribute("uv");
  g.setAttribute("aPart", new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(id), 1));
  return g;
}

/**
 * Silhouette de spectateur (toutes les parties ; le shader masque ou déforme celles qui ne servent pas). Une seule
 * géométrie pour tous les niveaux (87 triangles, aucun échange à chaud) : le nombre de spectateurs fait la
 * différence entre niveaux, pas leur finesse (budget W-057 A6).
 */
export function fanGeometry() {
  const gs = [
    part(new THREE.CylinderGeometry(0.19, 0.16, 0.5, 6, 1, true).scale(1, 1, 0.85).translate(0, 0.7, 0), P.torso),
    part(new THREE.ConeGeometry(0.19, 0.05, 6, 1, true).scale(1, 1, 0.85).translate(0, 0.975, 0), P.neck), // épaules / écharpe au cou
    part(new THREE.CylinderGeometry(0.2, 0.17, 0.45, 4, 1, true).rotateY(Math.PI / 4).scale(1, 1, 0.8).translate(0, 0.225, 0), P.hips),
    part(new THREE.SphereGeometry(0.135, 5, 3).translate(0, 1.13, 0), P.head),
    part(new THREE.CylinderGeometry(0.052, 0.046, 0.42, 3, 1, true).translate(-0.265, 0.66, 0), P.armL),
    part(new THREE.CylinderGeometry(0.052, 0.046, 0.42, 3, 1, true).translate(0.265, 0.66, 0), P.armR),
    part(new THREE.SphereGeometry(0.148, 5, 2, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 1.13, 0), P.shell),
    part(new THREE.BoxGeometry(1, 1, 1), P.extra),
    part(new THREE.PlaneGeometry(1, 1), P.held), // carton / écharpe tendue : face vers le terrain seulement
  ];
  const g = mergeGeometries(gs);
  for (const x of gs) x.dispose();
  return g;
}

/** Siège (assise + dossier, faces tournées vers le terrain uniquement : 4 triangles) ; +z vers le terrain, origine au sol de la rangée. */
export function seatGeometry() {
  const pos = [], nor = [];
  const quad = (a, b, c, d, n) => { for (const v of [a, b, c, a, c, d]) pos.push(...v); for (let i = 0; i < 6; i++) nor.push(...n); };
  const w = 0.22;
  quad([-w, 0.42, 0.17], [w, 0.42, 0.17], [w, 0.42, -0.15], [-w, 0.42, -0.15], [0, 1, 0]);      // assise
  quad([-w, 0.42, -0.15], [w, 0.42, -0.15], [w, 0.86, -0.2], [-w, 0.86, -0.2], [0, 0.11, 1]);   // dossier (avant)
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  // éclairage figé par face (matériau non éclairé, bien moins coûteux sur toute la surface des tribunes)
  const shade = [];
  for (let i = 0; i < nor.length; i += 3) { const k = 0.55 + 0.45 * Math.max(0, nor[i + 1]) + 0.12 * Math.max(0, nor[i + 2]); shade.push(k, k, k); }
  g.setAttribute("color", new THREE.Float32BufferAttribute(shade, 3));
  return g;
}

/** Drapeau sur hampe : tissu (aFp = 0, x de 0 à 1) et hampe (aFp = 1). */
function flagGeometry() {
  const cloth = new THREE.PlaneGeometry(1, 0.66, 6, 2).translate(0.5, 0.33, 0);
  const pole = new THREE.CylinderGeometry(0.018, 0.018, 1.9, 4, 1, true).translate(0, -0.29, 0);
  if (pole.attributes.uv) pole.deleteAttribute("uv");
  const c = cloth.toNonIndexed(), p = pole.toNonIndexed();
  // uv inutile sur la hampe : on lui en donne une constante pour fusionner
  p.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(p.attributes.position.count * 2).fill(0.01), 2));
  c.setAttribute("aFp", new THREE.BufferAttribute(new Float32Array(c.attributes.position.count).fill(0), 1));
  p.setAttribute("aFp", new THREE.BufferAttribute(new Float32Array(p.attributes.position.count).fill(1), 1));
  const g = mergeGeometries([c, p]);
  for (const x of [cloth, pole, c, p]) x.dispose();
  return g;
}

// Atlas des motifs de drapeau (4 × 2 cases) : R = couleur principale (1) ou secondaire (0), G = emblème blanc
function flagAtlas() {
  const S = 128, c = makeCanvas(S * 4, S * 2), g = c.getContext("2d");
  const P1 = "rgb(255,0,0)", P0 = "rgb(0,0,0)", EM = "rgb(255,255,0)";
  const cell = (i, fn) => { g.save(); g.translate((i % 4) * S, Math.floor(i / 4) * S); g.beginPath(); g.rect(0, 0, S, S); g.clip(); fn(); g.restore(); };
  const fill = (col, ...r) => { g.fillStyle = col; g.fillRect(...r); };
  cell(0, () => { fill(P1, 0, 0, S, S / 2); fill(P0, 0, S / 2, S, S / 2); });                          // deux bandes
  cell(1, () => { fill(P1, 0, 0, S, S); fill(P0, S / 3, 0, S / 3, S); });                             // tiercé vertical
  cell(2, () => { fill(P1, 0, 0, S, S); g.fillStyle = P0; g.beginPath(); g.moveTo(0, S); g.lineTo(S, 0); g.lineTo(S, S); g.fill(); }); // diagonale
  cell(3, () => { fill(P0, 0, 0, S, S); g.fillStyle = P1; g.beginPath(); g.moveTo(0, 0); g.lineTo(S * 0.55, S / 2); g.lineTo(0, S); g.fill(); }); // chevron
  cell(4, () => { fill(P1, 0, 0, S, S); g.fillStyle = EM; g.font = `900 ${S * 0.8}px Arial, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("Σ", S / 2, S * 0.55); });
  cell(5, () => { fill(P1, 0, 0, S, S); g.strokeStyle = EM; g.lineWidth = S * 0.06; for (let k = 0; k < 3; k++) { g.beginPath(); g.ellipse(S / 2, S / 2, S * 0.38, S * 0.14, (k * Math.PI) / 3, 0, Math.PI * 2); g.stroke(); } g.fillStyle = EM; g.beginPath(); g.arc(S / 2, S / 2, S * 0.08, 0, Math.PI * 2); g.fill(); });
  cell(6, () => { fill(P1, 0, 0, S, S); g.strokeStyle = P0; g.lineWidth = S * 0.05; const r = S * 0.16; for (let y = 0, row = 0; y < S + r; y += r * 1.5, row++) for (let x = (row % 2) * r * 0.87; x < S + r; x += r * 1.73) { g.beginPath(); for (let k = 0; k <= 6; k++) { const a = Math.PI / 6 + (k * Math.PI) / 3; g.lineTo(x + r * Math.cos(a), y + r * Math.sin(a)); } g.stroke(); } });
  cell(7, () => { const n = 4, q = S / n; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) fill((i + j) % 2 ? P0 : P1, i * q, j * q, q, q); }); // coin : damier
  const t = canvasTexture(c, { srgb: false, aniso: 4 });
  return t;
}

// ───────────────────────── Shaders ─────────────────────────

const FAN_COMMON = /* glsl */`
  attribute float aPart;
  attribute vec4 aInfo;  // phase, équipe (0, 1, 2 neutre), silhouette, corpulence (-1..1)
  attribute vec4 aLook;  // peau (0..1), écharpe (0/1), rôle (0 public, 1 banc, 2 photographe, 3 entraîneur), zone de tifo
  attribute vec3 aCol2; attribute vec3 aHair; attribute vec3 aTifo;
  uniform float uTime, uWaveT, uWaveA0, uWaveSpeed;
  uniform vec4 uTA[3]; // joie, attente, consternation, sifflets
  uniform vec4 uTB[3]; // applaudissements, écharpes, tifo, excitation
  varying vec3 vLabCol;
  vec2 labRot(vec2 p, vec2 piv, float a) { vec2 d = p - piv; float c = cos(a), s = sin(a); return piv + vec2(c * d.x - s * d.y, s * d.x + c * d.y); }
  vec2 labRotV(vec2 d, float a) { float c = cos(a), s = sin(a); return vec2(c * d.x - s * d.y, s * d.x + c * d.y); }
  uniform vec4 uAnyA; uniform vec4 uAnyB; // maxima des canaux sur les équipes : branches uniformes (calcul évité au repos)
  // mélange vers une pose : F levée latérale, S bras vers l'avant, Y bras vers l'intérieur, buste, assise (dy, dz), tête
  #define LABPOSE(F, S, Y, L, DY, DZ, H, W) { float w_ = (W); pF = mix(pF, (F), w_); pS = mix(pS, (S), w_); pY = mix(pY, (Y), w_); pL = mix(pL, (L), w_); pDy = mix(pDy, (DY), w_); pDz = mix(pDz, (DZ), w_); pH = mix(pH, (H), w_); }
`;

const FAN_POSE = /* glsl */`
  vec3 labP = position; vec3 labN = objectNormal;
  float labPart = aPart;
  float ph = aInfo.x; int tm = int(aInfo.y + 0.5); float variant = aInfo.z; float build = aInfo.w;
  float rnd = fract(ph * 7.13), rnd2 = fract(ph * 13.71), rnd3 = fract(ph * 5.37), rnd4 = fract(ph * 2.91);
  vec4 TA = uTA[tm]; vec4 TB = uTB[tm];
  float special = aLook.z;
  float isBench = 1.0 - step(0.5, abs(special - 1.0));
  float isPhoto = 1.0 - step(0.5, abs(special - 2.0));
  float isCoach = 1.0 - step(0.5, abs(special - 3.0));
  float isFan = 1.0 - step(0.5, special);
  vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
  float lt = uTime;
  // ── ola : deux fronts partant d'un angle, en sens opposés ──
  float wave = 0.0;
  if (uWaveT >= 0.0) {
    float ang = atan(ip.z, ip.x);
    for (int k = 0; k < 2; k++) {
      float dir = k == 0 ? 1.0 : -1.0;
      float d = ang - (uWaveA0 + dir * uWaveT * uWaveSpeed);
      d = atan(sin(d), cos(d));
      wave += exp(-d * d * 40.0);
    }
    wave = min(1.0, wave) * (1.0 - smoothstep(5.0, 7.5, uWaveT)) * smoothstep(0.0, 0.3, uWaveT) * isFan;
  }
  // ── canaux de réaction (variation par spectateur) ; chaque bloc n'est évalué que si une équipe l'utilise ──
  float cheer = TA.x;
  float exc = clamp(TB.w + cheer, 0.0, 1.0);
  float pF = 0.1 + 0.06 * rnd, pS = 0.05, pY = 0.0, pL = 0.0, pDy = 0.0, pDz = 0.0, pH = 0.0;
  if (isFan > 0.5) { if (rnd2 > 0.5 && rnd2 < 0.65) LABPOSE(0.05, 1.1, 0.5 + 0.25 * sin(lt * 9.0 + ph * 5.0), 0.0, 0.0, 0.0, 0.0, 1.0) }
  else {
    LABPOSE(0.12, 0.55, 0.1, 0.0, -0.38, -0.2, 0.05, isBench)         // banc : assis, mains sur les genoux
    LABPOSE(0.1, 1.35, 0.42, 0.25, -0.46, 0.0, 0.1, isPhoto)          // photographe : à genou, appareil
    LABPOSE(0.05, 1.25, 0.95, 0.0, 0.0, 0.0, 0.0, isCoach)            // entraîneur : bras croisés
  }
  if (uAnyB.x > 0.002) LABPOSE(0.05, 1.15, 0.42 + 0.22 * sin(lt * 11.0 + ph * 3.0), 0.05, 0.0, 0.0, -0.05, TB.x * step(0.15, rnd2) * (1.0 - isPhoto))
  if (uAnyA.w > 0.002) LABPOSE(0.18, 1.25 + 0.3 * sin(lt * 7.5 + ph), 0.1, 0.14, 0.0, 0.0, 0.1, TA.w * step(0.3, rnd3) * (isFan + isCoach))
  if (uAnyA.y > 0.002) LABPOSE(0.08, 0.95, 0.55, 0.22, 0.03, 0.0, -0.12, TA.y * (0.65 + 0.35 * rnd) * (1.0 - isPhoto))
  float raise = 0.0;
  if (uAnyA.x > 0.002 || uAnyB.w > 0.42) {
    raise = clamp((exc - 0.42) * 2.2 - rnd * 0.5, 0.0, 1.0) * (0.85 + 0.15 * sin(lt * 6.0 + ph * 4.0)) * (1.0 - isPhoto);
    raise = max(raise, cheer * (0.75 + 0.25 * rnd));
    LABPOSE(2.7 - rnd * 0.4, 0.15, 0.0, -0.05, 0.0, 0.0, -0.15, raise)
  }
  float sit = 0.0;
  if (uAnyA.z > 0.002) {
    float dismay = TA.z * (1.0 - isPhoto);
    float sitGroup = step(0.42, rnd3) * isFan;
    sit = sitGroup * smoothstep(0.72, 0.95, dismay);
    LABPOSE(3.35, 0.25, 0.0, 0.08, 0.0, 0.0, 0.25, smoothstep(0.25, 0.55, dismay) * (1.0 - sitGroup))   // mains sur la tête
    LABPOSE(0.06, 0.6, 0.15, 0.32, -0.36, -0.22, 0.5, sit)                                              // assis, tête basse
  }
  float scarfUp = 0.0, tifo = 0.0;
  if (uAnyB.y > 0.002) { scarfUp = TB.y * aLook.y * step(rnd4, 0.92) * isFan; LABPOSE(2.75, 0.2, 0.0, 0.0, 0.0, 0.0, -0.1, scarfUp) }
  if (uAnyB.z > 0.002) {
    float tz = aLook.w;
    tifo = (tz < 0.5 ? uTB[0].z : (tz < 1.5 ? uTB[1].z : 0.0)) * isFan;
    LABPOSE(3.0, 0.12, 0.0, 0.0, 0.0, 0.0, -0.05, tifo)
  }
  if (uWaveT >= 0.0) LABPOSE(2.9, 0.1, 0.0, -0.08, 0.0, 0.0, -0.2, wave)
  // le banc se lève pour célébrer un but
  pDy = mix(pDy, 0.0, isBench * smoothstep(0.4, 0.8, cheer));
  // ── corpulence ──
  float bw = 1.0 + 0.15 * build;
  bool isArm = labPart > 2.5 && labPart < 4.5;
  float sd = labPart < 3.5 ? -1.0 : 1.0;
  bool isCollar = labPart > 6.5 && labPart < 7.5;
  if (labPart < 1.5 || isCollar) { labP.xz *= vec2(bw, mix(1.0, bw, 0.6)); }
  vec2 sh = vec2(0.265 * bw * sd, 0.86);
  if (isArm) {
    labP.x += sd * 0.265 * (bw - 1.0);
    // bras : vers l'avant (plan sagittal), vers l'intérieur (lacet), puis levée latérale
    labP.zy = labRot(labP.zy, vec2(0.0, 0.86), pS); labN.zy = labRotV(labN.zy, pS);
    if (abs(pY) > 1e-4) { labP.xz = labRot(labP.xz, vec2(sh.x, 0.0), pY * sd); labN.xz = labRotV(labN.xz, pY * sd); }
    labP.xy = labRot(labP.xy, sh, pF * sd); labN.xy = labRotV(labN.xy, pF * sd);
  }
  // ── tête, coiffe, accessoire de tête ──
  vec3 hc = vec3(0.0, 1.13, 0.0);
  if (labPart > 4.5 && labPart < 5.5) {
    // coiffe : 0 courts, 1 longs, 2 casquette, 3 bonnet, 4 capuche, 5 rasé, 6 volumineux
    vec3 sc = variant < 0.5 ? vec3(1.0, 0.62, 1.0) : variant < 1.5 ? vec3(1.04, 0.95, 1.06) : variant < 2.5 ? vec3(1.03, 0.6, 1.03)
      : variant < 3.5 ? vec3(1.06, 1.18, 1.06) : variant < 4.5 ? vec3(1.3, 1.28, 1.32) : variant < 5.5 ? vec3(0.0) : vec3(1.4, 1.3, 1.4);
    labP = hc + (labP - hc) * sc + (variant > 3.5 && variant < 4.5 ? vec3(0.0, -0.02, -0.025) : vec3(0.0));
  }
  if (labPart > 5.5 && labPart < 6.5) {
    vec3 c = vec3(0.0); vec3 s = vec3(0.0);
    if (isPhoto > 0.5) { c = vec3(0.0, 1.12, 0.2); s = vec3(0.14, 0.1, 0.17); }
    else if (variant > 0.5 && variant < 1.5) { c = vec3(0.0, 1.02, -0.1); s = vec3(0.25, 0.3, 0.07); }
    else if (variant > 1.5 && variant < 2.5) { c = vec3(0.0, 1.222, 0.14); s = vec3(0.21, 0.018, 0.15); }
    else if (variant > 2.5 && variant < 3.5) { c = vec3(0.0, 1.33, 0.0); s = vec3(0.07); }
    else if (variant > 3.5 && variant < 4.5) { c = vec3(0.0, 0.98, -0.15); s = vec3(0.3, 0.2, 0.07); }
    labP = c + labP * s;
  }
  if (labPart > 1.5 && labPart < 6.5 && !isArm && abs(pH) > 1e-4) {
    labP.zy = labRot(labP.zy, vec2(0.0, 1.0), pH); labN.zy = labRotV(labN.zy, pH);
  }
  // objet tenu à deux mains : carton de tifo ou écharpe tendue (au repos, l'écharpe est peinte au col du buste)
  float holdCard = smoothstep(0.35, 0.75, tifo);
  float holdScarf = smoothstep(0.35, 0.75, scarfUp) * (1.0 - holdCard);
  if (labPart > 7.5) {
    vec3 c = mix(vec3(0.0, 1.3, 0.05) + vec3(sin(lt * 2.4 + ph) * 0.05, 0.0, 0.0), vec3(0.0, 1.52, 0.04), holdCard);
    vec3 s = mix(vec3(0.92, 0.13, 0.02), vec3(0.6, 0.5, 0.025), holdCard) * max(holdCard, holdScarf);
    labP = c + labP * s;
  }
  // ── buste penché, assise / genou, saut, balancement ──
  if (!(labPart > 0.5 && labPart < 1.5) && abs(pL) > 1e-4) { labP.zy = labRot(labP.zy, vec2(0.0, 0.45), pL); labN.zy = labRotV(labN.zy, pL); }
  float sway = 0.0;
  if (rnd2 > 0.3 && rnd2 < 0.5) sway = sin(lt * (1.1 + rnd * 0.8) + ph * 3.0) * 0.07 * isFan;
  if (scarfUp > 0.0) sway += scarfUp * sin(lt * 2.2 + ip.x * 0.15) * 0.09;
  if (abs(sway) > 1e-4) { labP.xy = labRot(labP.xy, vec2(0.0, 0.0), sway); labN.xy = labRotV(labN.xy, sway); }
  float jump = max(0.0, sin(lt * (3.0 + rnd * 3.5) + ph * 6.2831));
  float bob = step(rnd2, 0.3) * 0.03 + 0.01;
  float hop = jump * (bob * isFan + clamp(exc - 0.3, 0.0, 1.0) * 0.4 * step(0.3, rnd) * (1.0 - sit) * (isFan + isBench)) + wave * 0.3;
  labP.y += pDy + hop * (1.0 - isPhoto);
  labP.z += pDz;
  objectNormal = labN;
  // ── couleurs (calculées par sommet) ──
  vec3 shirt = instanceColor.rgb;
  vec3 skin = mix(vec3(0.95, 0.76, 0.62), vec3(0.22, 0.12, 0.07), aLook.x);
  vec3 trousers = mix(vec3(0.07, 0.075, 0.1), vec3(0.14, 0.2, 0.33), step(0.5, rnd2)) * (0.8 + 0.4 * rnd4);
  vec3 col = shirt;
  if (labPart < 0.5) col = shirt;
  else if (labPart < 1.5) col = trousers;
  else if (labPart < 2.5) col = skin;
  else if (labPart < 4.5) col = position.y < (variant > 3.5 && variant < 4.5 ? 0.5 : 0.56) ? skin : shirt;
  else if (labPart < 5.5) col = variant > 1.5 && variant < 3.5 ? aCol2 : (variant > 3.5 && variant < 4.5 ? shirt * 0.9 : aHair);
  else if (labPart < 6.5) col = isPhoto > 0.5 ? vec3(0.04) : variant < 1.5 ? aHair : variant < 2.5 ? aCol2 * 0.8 : variant < 3.5 ? vec3(0.95) : shirt * 0.85;
  else if (labPart < 7.5) col = (aLook.y > 0.5 && isFan > 0.5 && scarfUp < 0.5) ? aCol2 : shirt; // écharpe au cou (rangée quand brandie)
  else col = holdCard > 0.01 ? aTifo : aCol2;
  vLabCol = col;
`;

// ───────────────────────── Création ─────────────────────────

/**
 * @param {object} o
 * @param {{p:THREE.Vector3, n:THREE.Vector3, seat:THREE.Vector3, row:number, kind:"long"|"short", u:number, k:number}[]} o.seats
 *   places dans l'ordre de remplissage (p : spectateur debout, seat : siège, n : normale de la tribune vers l'extérieur)
 * @param {{p:THREE.Vector3, yaw:number, special:number, team:number, bench?:number}[]} o.specials  banc, photographes, entraîneurs
 * @param {{p:THREE.Vector3, yaw:number}[]} [o.benchSeats]  sièges des bancs de touche
 * @param {{p:THREE.Vector3, yaw:number, team:number}[]} [o.cornerFlags]
 */
export function createCrowd({ seats, specials = [], benchSeats = [], cornerFlags = [], homeColor, awayColor, quality = "high", clock }) {
  let q = normLevel(quality);
  const group = new THREE.Group(); group.name = "crowd";
  const nSeats = seats.length, nSpec = specials.length, N = nSpec + Math.min(nSeats, CAPACITY.ultra);
  const fans = assignFans(seats, 99);
  const specFans = specials.map((s, i) => ({ team: s.team, variant: [0, 2, 5, 0][i % 4], build: ((i * 37) % 9) / 5 - 0.8, skin: ((i * 53) % 10) / 10, hair: i % HAIR.length, scarf: false, child: false, style: 0, shade: 0.85, phase: 13.7 * (i + 1) }));
  const ta = [0, 1, 2].map(() => new THREE.Vector4(0, 0, 0, 0.3)), tb = [0, 1, 2].map(() => new THREE.Vector4(0, 0, 0, 0.3));
  const U = {
    uTime: clock || { value: 0 }, uWaveT: { value: -1 }, uWaveA0: { value: 0 }, uWaveSpeed: { value: 1.25 },
    uTA: { value: ta }, uTB: { value: tb }, uAnyA: { value: new THREE.Vector4() }, uAnyB: { value: new THREE.Vector4(0, 0, 0, 0.3) },
  };

  // ── spectateurs ──
  const fanGeo = fanGeometry();
  const aInfo = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4);
  const aLook = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4);
  const aCol2 = new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3);
  const aHair = new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3);
  const aTifo = new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3);
  fanGeo.setAttribute("aInfo", aInfo); fanGeo.setAttribute("aLook", aLook); fanGeo.setAttribute("aCol2", aCol2); fanGeo.setAttribute("aHair", aHair); fanGeo.setAttribute("aTifo", aTifo);
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\n" + FAN_COMMON)
      .replace("#include <beginnormal_vertex>", "#include <beginnormal_vertex>\n" + FAN_POSE)
      .replace("#include <begin_vertex>", "vec3 transformed = labP;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vLabCol;")
      .replace("#include <color_fragment>", "diffuseColor.rgb = vLabCol;");
  };
  mat.customProgramCacheKey = () => "labCrowd3";
  const mesh = new THREE.InstancedMesh(fanGeo, mat, N);
  mesh.name = "crowd"; mesh.frustumCulled = false;
  // dessinés avant les tribunes (opaques, plus proches) : les fragments des gradins masqués sont rejetés par le test
  // de profondeur au lieu d'être ombrés puis recouverts
  mesh.renderOrder = -3;
  const o = new THREE.Object3D(), r = prng(1234);
  const all = [...specials.map((s, i) => ({ place: s, fan: specFans[i], special: s.special })), ...seats.slice(0, N - nSpec).map((s, i) => ({ place: s, fan: fans[i], special: SPECIAL.fan }))];
  const baseMatrices = [];
  all.forEach(({ place, fan, special }, i) => {
    if (special === SPECIAL.fan) {
      o.position.copy(place.p).addScaledVector(place.n, (r() - 0.5) * 0.08);
      o.rotation.set(0, Math.atan2(-place.n.x, -place.n.z) + (r() - 0.5) * 0.5, 0);
      const sc = (fan.child ? 0.74 : 0.92 + r() * 0.2);
      o.scale.set(sc, sc * (0.92 + r() * 0.16), sc);
    } else {
      o.position.copy(place.p); o.rotation.set(0, place.yaw, 0); o.scale.setScalar(1);
    }
    o.updateMatrix();
    mesh.setMatrixAt(i, o.matrix);
    baseMatrices.push(o.matrix.clone());
    const zone = special === SPECIAL.fan ? zoneOf(place) : ZONE.none;
    aInfo.setXYZW(i, fan.phase, fan.team, fan.variant, fan.build);
    aLook.setXYZW(i, fan.skin, fan.scarf ? 1 : 0, special, zone);
    const h = new THREE.Color(HAIR[fan.hair]);
    aHair.setXYZ(i, h.r, h.g, h.b);
    mesh.setColorAt(i, h); // remplacé par paint()
  });
  group.add(mesh);

  // ── sièges : bancs de touche puis places dans l'ordre INVERSE du remplissage, si bien que seules les places vides
  // au niveau courant sont dessinées (count) : une place occupée cache son siège, inutile de le soumettre ──
  const seatList = [...benchSeats.map(b => ({ seat: b.p, yaw: b.yaw, bench: true })), ...seats.slice().reverse().map(s => ({ seat: s.seat, yaw: Math.atan2(-s.n.x, -s.n.z), s }))];
  const seatMat = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true });
  const seatMesh = new THREE.InstancedMesh(seatGeometry(), seatMat, seatList.length);
  seatMesh.name = "seats"; seatMesh.frustumCulled = false; seatMesh.renderOrder = -2;
  seatList.forEach((s, i) => { o.position.copy(s.seat); o.rotation.set(0, s.yaw, 0); o.scale.setScalar(1); o.updateMatrix(); seatMesh.setMatrixAt(i, o.matrix); seatMesh.setColorAt(i, new THREE.Color(0x222222)); });
  group.add(seatMesh);

  // ── drapeaux (coins + supporters) ──
  // pas de porte-drapeau au centre des virages : la caméra « but » des spectateurs s'y trouve (D-001, lisibilité)
  const flagIdx = flagSeats(Math.min(nSeats, CAPACITY.ultra), FLAGS, CAPACITY, i => !(seats[i].kind === "short" && Math.abs(seats[i].p.z) < FLAG_CLEAR_Z));
  const nFlags = cornerFlags.length + flagIdx.length;
  const fGeo = flagGeometry();
  const aFlag = new THREE.InstancedBufferAttribute(new Float32Array(nFlags * 4), 4);   // motif, phase, équipe (3 = coin), taille
  const aFCol2 = new THREE.InstancedBufferAttribute(new Float32Array(nFlags * 3), 3);
  fGeo.setAttribute("aFlag", aFlag); fGeo.setAttribute("aFCol2", aFCol2);
  const atlas = flagAtlas();
  const fMat = new THREE.MeshLambertMaterial({ color: 0xffffff, map: atlas, side: THREE.DoubleSide });
  fMat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, { uTime: U.uTime, uTB: U.uTB, uTA: U.uTA });
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", `#include <common>
        attribute float aFp; attribute vec4 aFlag; attribute vec3 aFCol2;
        uniform float uTime; uniform vec4 uTB[3]; uniform vec4 uTA[3];
        varying vec3 vF1; varying vec3 vF2; varying float vPole;`)
      .replace("#include <uv_vertex>", `#include <uv_vertex>
        #ifdef USE_MAP
          float cellI = floor(aFlag.x + 0.5);
          vMapUv = (vec2(clamp(uv.x, 0.01, 0.99), clamp(uv.y, 0.01, 0.99)) + vec2(mod(cellI, 4.0), 1.0 - floor(cellI / 4.0))) * vec2(0.25, 0.5);
        #endif`)
      .replace("#include <begin_vertex>", `
        int ft = int(min(aFlag.z, 2.0) + 0.5);
        bool corner = aFlag.z > 2.5;
        float fe = corner ? 0.35 : clamp(uTB[ft].w + uTA[ft].x * 0.8, 0.0, 1.0);
        vec3 transformed = position * aFlag.w;
        float u = clamp(position.x, 0.0, 1.0) * (1.0 - aFp);
        float w = (corner ? 3.0 : 2.6 + 5.5 * fe);
        transformed.z += sin(u * 5.5 - uTime * w + aFlag.y) * u * (0.07 + 0.2 * fe) * aFlag.w;
        transformed.y -= (1.0 - fe) * 0.16 * u * u * aFlag.w;
        transformed.x *= 1.0 - 0.06 * (1.0 - fe) * u;
        float swing = corner ? 0.0 : sin(uTime * w * 0.45 + aFlag.y) * 0.3 * fe;
        float pv = 0.6 * aFlag.w;
        transformed.xy = vec2(cos(swing) * transformed.x - sin(swing) * (transformed.y + pv), sin(swing) * transformed.x + cos(swing) * (transformed.y + pv) - pv);
        vF1 = instanceColor.rgb; vF2 = aFCol2; vPole = aFp;`);
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vF1; varying vec3 vF2; varying float vPole;")
      .replace("#include <map_fragment>", `
        #ifdef USE_MAP
          vec4 fm = texture2D(map, vMapUv);
          diffuseColor.rgb = mix(mix(vF2, vF1, fm.r), vec3(1.0), fm.g);
        #endif
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.55, 0.57, 0.62), vPole);`)
      .replace("#include <color_fragment>", "");
  };
  fMat.customProgramCacheKey = () => "labFlags1";
  const flags = new THREE.InstancedMesh(fGeo, fMat, nFlags);
  flags.name = "flags"; flags.frustumCulled = false;
  const flagInfo = [];
  cornerFlags.forEach((c, i) => {
    o.position.copy(c.p); o.rotation.set(0, c.yaw, 0); o.scale.setScalar(1); o.updateMatrix(); flags.setMatrixAt(i, o.matrix);
    aFlag.setXYZW(i, 7, i * 1.7, 3, 0.75); flagInfo.push({ team: c.team, corner: true });
  });
  flagIdx.forEach((si, k) => {
    const i = cornerFlags.length + k, s = seats[si];
    // hampe tenue au-dessus du spectateur, drapeau flottant vers le côté (le long de la tribune)
    o.position.copy(s.p).setY(s.p.y + 1.55).addScaledVector(s.n, 0.05);
    o.rotation.set(0, Math.atan2(-s.n.x, -s.n.z) + (k % 2 ? 0.35 : -0.35) + (k % 3 === 0 ? Math.PI : 0), 0);
    o.scale.setScalar(1); o.updateMatrix(); flags.setMatrixAt(i, o.matrix);
    const fan = fans[si];
    aFlag.setXYZW(i, k % 7, r() * 6.28, fan ? fan.team : 2, 0.85 + r() * 0.35);
    flagInfo.push({ team: fan ? fan.team : 2, design: k % 7 });
  });
  group.add(flags);

  // ── peinture (couleurs d'équipe) ──
  const _c = new THREE.Color();
  function paint(home, away) {
    const rr = prng(4321);
    const H = new THREE.Color(home), A = new THREE.Color(away);
    const h3 = [H.r, H.g, H.b], a3 = [A.r, A.g, A.b];
    const toHex = c => "#" + c.map(v => Math.round(Math.min(1, v) * 255).toString(16).padStart(2, "0")).join("");
    const homeHex = toHex(h3), awayHex = toHex(a3);
    all.forEach(({ place, fan, special }, i) => {
      let shirt, second;
      if (special === SPECIAL.photographer) { shirt = [0.95, 0.62, 0.05]; second = [0.1, 0.1, 0.12]; }
      else if (special !== SPECIAL.fan) { const p = fan.team === 0 ? h3 : a3; shirt = special === SPECIAL.coach ? [0.12, 0.13, 0.18] : p.map(v => v * 0.85); second = secondaryOf(p); }
      else ({ shirt, second } = fanColors(fan, homeHex, awayHex, rr));
      mesh.setColorAt(i, _c.setRGB(shirt[0], shirt[1], shirt[2]));
      aCol2.setXYZ(i, second[0], second[1], second[2]);
      if (special === SPECIAL.fan) {
        const z = zoneOf(place);
        if (z !== ZONE.none) {
          const p = z === ZONE.home ? h3 : a3;
          // u le long de la zone : virage entier, ou aile (x de ±9 à ±23)
          const u = place.kind === "short" ? place.u : Math.min(1, Math.max(0, (Math.abs(place.x) - 9) / 14));
          const tc = tifoColor(place.kind, u, place.row / 6, p);
          aTifo.setXYZ(i, tc[0], tc[1], tc[2]);
        } else aTifo.setXYZ(i, 1, 1, 1);
      }
    });
    mesh.instanceColor.needsUpdate = true; aCol2.needsUpdate = true; aTifo.needsUpdate = true;
    // sièges : indigo sombre, virages teintés aux couleurs de l'équipe, travées plus claires
    const base = new THREE.Color(0x1d2146);
    seatList.forEach((s, i) => {
      _c.copy(base);
      if (s.bench) _c.set(0x2a2f55);
      else {
        const z = zoneOf(s.s);
        if (z !== ZONE.none) _c.lerp(z === ZONE.home ? H : A, s.s.kind === "short" ? 0.42 : 0.24);
        if (s.s.k % 14 === 0) _c.multiplyScalar(1.6);
        _c.multiplyScalar(0.85 + 0.3 * ((s.s.k * 7919) % 13) / 13);
      }
      seatMesh.setColorAt(i, _c);
    });
    seatMesh.instanceColor.needsUpdate = true;
    // drapeaux
    flagInfo.forEach((f, i) => {
      const p = f.team === 0 ? h3 : f.team === 1 ? a3 : [0.55, 0.36, 0.96];
      const s = secondaryOf(p);
      flags.setColorAt(i, _c.setRGB(p[0], p[1], p[2]));
      aFCol2.setXYZ(i, s[0], s[1], s[2]);
    });
    flags.instanceColor.needsUpdate = true; aFCol2.needsUpdate = true;
  }
  paint(homeColor, awayColor);

  // ── banc de touche : nombre de remplaçants visibles par équipe ──
  const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
  function setBench(team, n) {
    let k = 0;
    specials.forEach((s, i) => {
      if (s.special !== SPECIAL.bench || s.team !== team) return;
      mesh.setMatrixAt(i, k < n ? baseMatrices[i] : ZERO); k++;
    });
    mesh.instanceMatrix.needsUpdate = true;
  }

  function setQuality(nq) {
    q = normLevel(nq);
    const fans = Math.min(nSeats, CAPACITY[q]);
    mesh.count = nSpec + fans;
    seatMesh.count = benchSeats.length + (nSeats - fans);
    flags.count = cornerFlags.length + Math.min(flagIdx.length, FLAGS[q]);
  }
  setQuality(q);

  /** Applique l'état du directeur de foule (crowdReactions.js). */
  function applyReactions(director) {
    director.fill(ta, tb);
    U.uAnyA.value.set(Math.max(ta[0].x, ta[1].x, ta[2].x), Math.max(ta[0].y, ta[1].y), Math.max(ta[0].z, ta[1].z), Math.max(ta[0].w, ta[1].w));
    U.uAnyB.value.set(Math.max(tb[0].x, tb[1].x, tb[2].x), Math.max(tb[0].y, tb[1].y), Math.max(tb[0].z, tb[1].z), Math.max(tb[0].w, tb[1].w));
  }

  function dispose() {
    fanGeo.dispose();
    seatMesh.geometry.dispose(); seatMat.dispose(); fGeo.dispose(); fMat.dispose(); atlas.dispose(); mat.dispose();
  }

  return {
    group, mesh, seats: seatMesh, flags, uniforms: U, paint, setBench, setQuality, applyReactions, dispose,
    /** Places occupées au niveau donné (pour les flashs : B7). */
    occupied: level => seats.slice(0, Math.min(nSeats, CAPACITY[normLevel(level)])),
    get count() { return mesh.count; },
  };
}
