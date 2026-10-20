// Habillage du stade (W-057 A2) : auvents à lames et poutres treillis entre les tours, anneau LED sous les auvents,
// projecteurs sous toiture, bancs de touche, photographes derrière les buts, drapeaux de coin. Ne produit que des
// géométries à fusionner dans les maillages existants du stade (métal des tours, néons, LED, lampes, néons d'équipe)
// et des positions (figurants du public, sièges, drapeaux) : aucun appel de dessin supplémentaire.
//
// Auvents placés pour ne masquer aucune caméra d'origine (D-001, cameraRig.js) : côté +z (caméras « broadcast »
// (y 17, z 24), télé (y 12,5, z 27) et tactique (y 36, z 21)) l'auvent est à 17,6 m — au-dessus de la caméra
// « broadcast », dont les rayons descendent toujours d'au moins ~9° (treillis compris : membrure basse à 16,25 m) — et
// ne couvre que les rangs du fond (z ≥ 17,5) : les rayons de la caméra tactique vers la ligne de touche proche le
// traversent avant (z ≈ 16,4). Les trois autres sont à 14,8–15,4 m : treillis, rampes et anneau LED restent au-dessus
// de la plus haute caméra de jeu (« far », tangage et recul maximaux : 13,2 m) où qu'elle soit, et la caméra de but
// (x = ±28,5, y = 5,2) les a au-dessus d'elle, hors champ. Vérifié par tests/render-roof-cameras.test.js (lancer de rayons).
import * as THREE from "three";

const UP = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), _v = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);
const Z_AXIS = new THREE.Vector3(0, 0, 1);

function colorize(geo, color) {
  const c = new THREE.Color(color), n = geo.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  geo.setAttribute("color", new THREE.BufferAttribute(a, 3));
  return geo;
}
function bar(a, b, t, color) {
  const dir = _v.subVectors(b, a), len = dir.length();
  const geo = new THREE.BoxGeometry(t, t, len);
  _q.setFromUnitVectors(Z_AXIS, dir.normalize());
  _m.compose(new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5), _q, _s);
  geo.applyMatrix4(_m);
  return color ? colorize(geo, color) : geo;
}
// poutre rectangulaire de a à b : largeur w horizontale (perpendiculaire à ab), épaisseur h
function beam(a, b, w, h) {
  const z = new THREE.Vector3().subVectors(b, a), len = z.length(); z.normalize();
  const x = new THREE.Vector3().crossVectors(UP, z); if (x.lengthSq() < 1e-6) x.set(1, 0, 0); else x.normalize();
  const y = new THREE.Vector3().crossVectors(z, x).normalize();
  const geo = new THREE.BoxGeometry(w, h, len);
  _m.makeBasis(x, y, z).setPosition(new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5));
  return geo.applyMatrix4(_m);
}
// plaque orientée : largeur le long de cross(up, normale)
function plate(w, h, center, normal, uvScaleX = 1) {
  const geo = new THREE.PlaneGeometry(w, h);
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * uvScaleX);
  const n = normal.clone().normalize();
  const xAxis = new THREE.Vector3().crossVectors(UP, n);
  if (xAxis.lengthSq() < 1e-6) xAxis.set(1, 0, 0); else xAxis.normalize();
  const yAxis = new THREE.Vector3().crossVectors(n, xAxis).normalize();
  _m.makeBasis(xAxis, yAxis, n).setPosition(center);
  geo.applyMatrix4(_m);
  return geo;
}
const V = (x, y, z) => new THREE.Vector3(x, y, z);

/**
 * Auvents : un par tribune. a = axe de la tribune, n = normale vers l'extérieur.
 * @returns {{axis:"x"|"z", side:number, from:number, to:number, inner:number, outer:number, yIn:number, yOut:number, truss:number}[]}
 */
export function roofSpecs({ HL = 20, HW = 12 } = {}) {
  const longIn = HW + 1.0, shortIn = HL + 2.4;
  return [
    { axis: "x", side: 1, from: -22.4, to: 22.4, inner: HW + 5.5, outer: longIn + 7.6, yIn: 17.6, yOut: 17.6, truss: 18.5 },
    { axis: "x", side: -1, from: -22.4, to: 22.4, inner: longIn, outer: longIn + 7.6, yIn: 15.4, yOut: 14.8, truss: 18.5 },
    { axis: "z", side: 1, from: -12.6, to: 12.6, inner: shortIn, outer: shortIn + 7.6, yIn: 15.4, yOut: 14.8, truss: 26.5 },
    { axis: "z", side: -1, from: -12.6, to: 12.6, inner: shortIn, outer: shortIn + 7.6, yIn: 15.4, yOut: 14.8, truss: 26.5 },
  ];
}

/** Point monde d'un auvent : a le long de la tribune, d la distance au centre (|z| ou |x|), y la hauteur. */
function roofPoint(r, a, d, y) { return r.axis === "x" ? V(a, y, r.side * d) : V(r.side * d, y, a); }
const roofY = (r, d) => r.yIn + (r.yOut - r.yIn) * (d - r.inner) / (r.outer - r.inner);

/**
 * Géométries de l'habillage.
 * @returns {{metal:THREE.BufferGeometry[], neon:THREE.BufferGeometry[], led:THREE.BufferGeometry[], lamp:THREE.BufferGeometry[],
 *   team:{home:THREE.BufferGeometry[], away:THREE.BufferGeometry[]}}}
 */
export function buildDressing({ HL = 20, HW = 12, neon = { cyan: "#00F0FF", magenta: "#FF00E5", violet: "#8B5CF6" }, ledH = 0.85, roofs = null } = {}) {
  const out = { metal: [], neon: [], led: [], lamp: [], team: { home: [], away: [] } };
  for (const r of roofs || roofSpecs({ HL, HW })) {
    const L = r.to - r.from, D = r.outer - r.inner;
    // lames (auvent ajouré : on voit la foule depuis les plans hauts)
    for (let a = r.from + 0.45; a <= r.to - 0.4; a += 0.9) out.metal.push(beam(roofPoint(r, a, r.inner, r.yIn + 0.04), roofPoint(r, a, r.outer, r.yOut + 0.04), 0.45, 0.06));
    // poutres de rive (avant, arrière) et bandeau avant (porte l'anneau LED)
    const a0 = r.from, a1 = r.to;
    out.metal.push(bar(roofPoint(r, a0, r.inner, r.yIn - 0.5), roofPoint(r, a1, r.inner, r.yIn - 0.5), 0.9));
    out.metal.push(bar(roofPoint(r, a0, r.outer, r.yOut), roofPoint(r, a1, r.outer, r.yOut), 0.3));
    // anneau LED : face du bandeau tournée vers le terrain
    const ledC = roofPoint(r, (a0 + a1) / 2, r.inner - 0.47, r.yIn - 0.5);
    const inward = r.axis === "x" ? V(0, 0, -r.side) : V(-r.side, 0, 0);
    out.led.push(plate(L, ledH, ledC, inward, L / (16 * ledH)));
    // liserés néon du bandeau (bas cyan, haut magenta)
    out.neon.push(bar(roofPoint(r, a0, r.inner - 0.48, r.yIn - 0.97), roofPoint(r, a1, r.inner - 0.48, r.yIn - 0.97), 0.05, neon.cyan));
    out.neon.push(bar(roofPoint(r, a0, r.inner - 0.48, r.yIn - 0.03), roofPoint(r, a1, r.inner - 0.48, r.yIn - 0.03), 0.04, neon.magenta));
    // poutre treillis triangulaire sur la ligne des tours (porte les lames)
    const dt = Math.min(r.outer - 0.6, Math.max(r.inner + 0.6, r.truss)), yT = roofY(r, dt);
    const ext = r.axis === "x" ? 26.5 : 18.5; // jusqu'aux tours
    const top1 = a => roofPoint(r, a, dt - 0.55, yT + 0.12), top2 = a => roofPoint(r, a, dt + 0.55, yT + 0.12), bot = a => roofPoint(r, a, dt, yT - 1.35);
    out.metal.push(bar(top1(-ext), top1(ext), 0.16), bar(top2(-ext), top2(ext), 0.16), bar(bot(-ext), bot(ext), 0.2));
    let k = 0;
    for (let a = -ext; a < ext - 1e-3; a += 2.2, k++) {
      const b = Math.min(ext, a + 2.2);
      out.metal.push(bar(k % 2 ? top1(a) : top1(b), bot(k % 2 ? b : a), 0.07));
      out.metal.push(bar(k % 2 ? top2(a) : top2(b), bot(k % 2 ? b : a), 0.07));
      out.metal.push(bar(top1(a), top2(a), 0.06));
    }
    // projecteurs sous l'auvent (rampe lumineuse), orientés vers le terrain
    const nLamps = Math.max(3, Math.round(L / 5));
    for (let i = 0; i < nLamps; i++) {
      const a = r.from + (i + 0.5) * (L / nLamps);
      const c = roofPoint(r, a, r.inner + 0.25, r.yIn - 1.02);
      const nrm = inward.clone().multiplyScalar(0.55).add(V(0, -1, 0)).normalize();
      out.lamp.push(plate(1.3, 0.42, c, nrm));
    }
    // haubans depuis le haut des tours vers les extrémités du bandeau
    for (const s of [-1, 1]) {
      const tower = r.axis === "x" ? V(s * 26.5, 17.2, r.side * 18.5) : V(r.side * 26.5, 17.2, s * 18.5);
      const tip = roofPoint(r, s > 0 ? a1 : a0, r.inner, r.yIn);
      if (tower.y > tip.y + 0.3) out.metal.push(bar(tower, tip, 0.05));
    }
  }
  // ── bancs de touche (tribune −z, de part et d'autre de la ligne médiane) ──
  for (const team of [0, 1]) {
    const cx = team === 0 ? -5 : 5, z0 = -(HW + 1.35), z1 = -(HW + 0.15), w = 4.6;
    out.metal.push(new THREE.BoxGeometry(w, 1.62, 0.08).translate(cx, 0.81, z0));                       // fond
    for (const s of [-1, 1]) out.metal.push(new THREE.BoxGeometry(0.07, 1.62, z1 - z0).translate(cx + s * w / 2, 0.81, (z0 + z1) / 2)); // côtés
    // toit incliné vers le terrain
    const roof = new THREE.BoxGeometry(w + 0.1, 0.06, z1 - z0 + 0.12);
    roof.rotateX(-0.16).translate(cx, 1.55, (z0 + z1) / 2);
    out.metal.push(roof);
    // liseré néon aux couleurs de l'équipe (bord avant du toit)
    const strip = bar(V(cx - w / 2, 1.47, z1 + 0.05), V(cx + w / 2, 1.47, z1 + 0.05), 0.06);
    (team === 0 ? out.team.home : out.team.away).push(strip);
  }
  return out;
}

/**
 * Figurants et accessoires : remplaçants assis, entraîneurs, photographes, sièges des bancs, drapeaux de coin.
 * yaw : rotation y telle que le +z local regarde le terrain.
 */
export function dressingPlaces({ HL = 20, HW = 12 } = {}) {
  const specials = [], benchSeats = [], cornerFlags = [];
  for (const team of [0, 1]) {
    const cx = team === 0 ? -5 : 5, zSeat = -(HW + 1.0);
    for (let i = 0; i < 5; i++) {
      const x = cx - 1.8 + i * 0.9;
      benchSeats.push({ p: V(x, 0, zSeat), yaw: 0 });
      if (i < 4) specials.push({ p: V(x, 0, zSeat + 0.24), yaw: 0, special: 1, team });   // remplaçants
    }
    specials.push({ p: V(cx + (team === 0 ? 2.6 : -2.6), 0, -(HW + 0.32)), yaw: team === 0 ? 0.35 : -0.35, special: 3, team }); // entraîneur
  }
  for (const side of [-1, 1]) {
    for (const z of [-6.8, -4.6, 4.6, 6.8]) {
      const x = side * (HL + 2.15);
      specials.push({ p: V(x, 0, z), yaw: Math.atan2(side, 0) + Math.PI + (z > 0 ? 0.25 : -0.25) * side, special: 2, team: 2 });
    }
  }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) cornerFlags.push({ p: V(sx * (HL + 0.45), 0.95, sz * (HW + 0.45)), yaw: sx > 0 ? 0 : Math.PI, team: sx < 0 ? 0 : 1 });
  return { specials, benchSeats, cornerFlags };
}
