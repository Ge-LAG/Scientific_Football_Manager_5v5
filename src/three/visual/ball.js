// Ballon « labo » : panneaux blancs, pentagones marine à liseré lumineux, coutures en creux (normal map),
// vernis (clearcoat) en haute qualité ; rotation physique tirée du déplacement réel (roulement au sol, effet
// conservé en l'air), écrasement au rebond, traînée + flou de mouvement étiré à grande vitesse, ombre douce, halo.
// Traînée (A5) : bande unique tournée vers la caméra, effilée, dégradé et stries défilantes, couleur selon le type de
// frappe (enveloppée dorée, puissante rouge-orangé, passe parfaite cyan : render/trailStyle.js) ; deux fois plus
// longue pendant le ralenti.
import * as THREE from "three";
import { makeCanvas, canvasTexture, cached, glowTexture, shadowTexture, clamp, smooth } from "./util.js";
import { normLevel, atLeast } from "../render/quality.js";
import { TRAIL_STYLES, createTrailStyler } from "../render/trailStyle.js";

const VIS_R = 0.16;   // rayon affiché
const PHYS_R = 0.11;  // rayon physique (position reçue = centre physique)
export const TRAIL_N = 24;   // points de traînée (bande de 2 × TRAIL_N sommets, 2 × (TRAIL_N − 1) triangles)
const HIST_MAX = 64;         // positions récentes conservées (une par image)

// Bande tournée vers la caméra : chaque point est dupliqué (aSide = ±1) et écarté perpendiculairement à la fois à la
// trajectoire (aDir) et à la direction de la caméra, dans le shader (juste pour toutes les caméras et passes).
const TRAIL_VS = /* glsl */`
  attribute vec3 aDir; attribute float aSide; attribute float aU;
  uniform float uWidth;
  varying vec2 vUv;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vec3 toCam = normalize(cameraPosition - wp.xyz);
    vec3 sd = cross(aDir, toCam);
    float l = length(sd);
    sd = l > 1e-4 ? sd / l : vec3(0.0, 1.0, 0.0);
    float taper = 1.0 - aU;
    wp.xyz += sd * aSide * uWidth * pow(taper, 0.75);
    vUv = vec2(aU, aSide);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;
const TRAIL_FS = /* glsl */`
  uniform vec3 uColor; uniform float uIntensity, uTime, uNoise, uSpiral, uHot;
  varying vec2 vUv;
  float th21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float tNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(th21(i), th21(i + vec2(1.0, 0.0)), f.x), mix(th21(i + vec2(0.0, 1.0)), th21(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  void main() {
    float u = vUv.x, v = vUv.y;
    float core = exp(-v * v * 3.2);            // cœur lumineux, bords doux
    float len = pow(1.0 - u, 1.35);            // dégradé de la tête vers la queue
    float n = tNoise(vec2(u * 11.0 - uTime * 7.5, v * 1.6 + 3.0));
    float streak = mix(1.0, 0.4 + 1.2 * n, uNoise);                                       // stries qui défilent
    float spiral = mix(1.0, 0.3 + 0.95 * (0.5 + 0.5 * sin(u * 44.0 - uTime * 17.0 + v * 2.8)), uSpiral); // torsade
    float a = uIntensity * core * len;
    vec3 col = uColor * a * streak * spiral + vec3(1.0) * uHot * pow(core, 6.0) * len * len * uIntensity;
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;
const RIM = new THREE.Color("#00F0FF");
const WHITE = new THREE.Color(1, 1, 1);

// Textures équirectangulaires : Voronoï sphérique des 32 faces d'un icosaèdre tronqué
// → couleur (sRGB), masque émissif (liseré des pentagones), normal map (coutures en creux, panneaux bombés)
function ballTextures(q) {
  return cached(`tex:ball2:${q === "low" ? "low" : "hi"}`, () => {
    const W = q === "low" ? 256 : 512, H = W / 2;
    const t = (1 + Math.sqrt(5)) / 2;
    const ico = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]]
      .map(v => new THREE.Vector3(...v).normalize());
    const faces = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
      [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    const centers = [...ico.map(v => [v, 1]), ...faces.map(f => [ico[f[0]].clone().add(ico[f[1]]).add(ico[f[2]]).normalize(), 0])];
    const cx = new Float32Array(32), cy = new Float32Array(32), cz = new Float32Array(32);
    centers.forEach(([v], i) => { cx[i] = v.x; cy[i] = v.y; cz[i] = v.z; });
    const col = makeCanvas(W, H), gc = col.getContext("2d"), imgC = gc.createImageData(W, H), dc = imgC.data;
    const emi = makeCanvas(W, H), ge = emi.getContext("2d"), imgE = ge.createImageData(W, H), de = imgE.data;
    const height = new Float32Array(W * H);
    for (let y = 0; y < H; y++) {
      const th = (y + 0.5) / H * Math.PI, st = Math.sin(th), ct = Math.cos(th);
      for (let x = 0; x < W; x++) {
        const ph = (x + 0.5) / W * Math.PI * 2;
        // même paramétrage que SphereGeometry
        const px = -Math.cos(ph) * st, py = ct, pz = Math.sin(ph) * st;
        let b1 = -2, b2 = -2, k1 = 0;
        for (let i = 0; i < 32; i++) {
          const dd = px * cx[i] + py * cy[i] + pz * cz[i];
          if (dd > b1) { b2 = b1; b1 = dd; k1 = i; } else if (dd > b2) b2 = dd;
        }
        const pent = centers[k1][1] === 1;
        const sd = b1 - b2;             // ~ distance à la couture
        const o = (y * W + x) * 4;
        let r, g, b, e = 0;
        if (sd < 0.011) { r = 92; g = 98; b = 116; }
        else if (pent) {
          r = 18; g = 24; b = 46;
          if (sd > 0.02 && sd < 0.036) { e = 255; r = 40; g = 190; b = 220; } // liseré néon
        } else { const s = 236 + (b1 - 0.9) * 110; r = s; g = s + 1; b = s + 6; }
        dc[o] = r; dc[o + 1] = g; dc[o + 2] = b; dc[o + 3] = 255;
        de[o] = de[o + 1] = de[o + 2] = e; de[o + 3] = 255;
        height[y * W + x] = Math.sqrt(Math.min(1, sd / 0.03)) * 0.85 + (b1 - 0.88) * 1.2;
      }
    }
    gc.putImageData(imgC, 0, 0);
    ge.putImageData(imgE, 0, 0);
    const map = canvasTexture(col, { aniso: 4 });
    const emissiveMap = canvasTexture(emi, { aniso: 4 });
    let normalMap = null;
    if (q !== "low") {
      const nc = makeCanvas(W, H), gn = nc.getContext("2d"), imgN = gn.createImageData(W, H), dn = imgN.data;
      const K = 2.2;
      for (let y = 0; y < H; y++) {
        const st = Math.max(0.2, Math.sin((y + 0.5) / H * Math.PI));
        const ym = Math.max(0, y - 1), yp = Math.min(H - 1, y + 1);
        for (let x = 0; x < W; x++) {
          const xm = (x - 1 + W) % W, xp = (x + 1) % W;
          const dx = (height[y * W + xp] - height[y * W + xm]) * 0.5 / st;
          const dy = (height[yp * W + x] - height[ym * W + x]) * 0.5; // ligne suivante = v décroissant
          let nx = -dx * K, ny = dy * K, nz = 1;
          const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
          const o = (y * W + x) * 4;
          dn[o] = (nx * 0.5 + 0.5) * 255; dn[o + 1] = (ny * 0.5 + 0.5) * 255; dn[o + 2] = (nz * 0.5 + 0.5) * 255; dn[o + 3] = 255;
        }
      }
      gn.putImageData(imgN, 0, 0);
      normalMap = canvasTexture(nc, { srgb: false, aniso: 4 });
    }
    for (const tx of [map, emissiveMap, normalMap]) if (tx) tx.userData.shared = true;
    return { map, emissiveMap, normalMap };
  });
}

export function createBall({ quality = "high" } = {}) {
  let q = normLevel(quality);
  const tex = ballTextures(q);
  const common = {
    map: tex.map, emissiveMap: tex.emissiveMap, emissive: RIM.clone(), emissiveIntensity: 1.4,
    roughness: 0.4, metalness: 0.02,
  };
  const mat = atLeast(q, "high")
    ? new THREE.MeshPhysicalMaterial({ ...common, normalMap: tex.normalMap, normalScale: new THREE.Vector2(0.9, 0.9), clearcoat: 0.75, clearcoatRoughness: 0.2, roughness: 0.48 })
    : new THREE.MeshStandardMaterial({ ...common, ...(tex.normalMap ? { normalMap: tex.normalMap, normalScale: new THREE.Vector2(0.7, 0.7) } : {}) });
  const seg = q === "low" ? 18 : 32;
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(VIS_R, seg, Math.round(seg * 0.7)), mat);
  mesh.castShadow = atLeast(q, "high");
  mesh.name = "ball";
  mesh.matrixAutoUpdate = false; // matrice composée à la main (écrasement vertical + rotation)

  // halo (power-up / tir puissant)
  const haloMat = new THREE.SpriteMaterial({ map: glowTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 });
  const halo = new THREE.Sprite(haloMat);
  halo.scale.setScalar(1.1);
  mesh.add(halo);

  const trail = new THREE.Group();
  trail.name = "ballTrail";

  // ombre douce au sol
  const shadowMat = new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false, opacity: 0.6 });
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.6).rotateX(-Math.PI / 2), shadowMat);
  shadow.renderOrder = 1;
  trail.add(shadow);

  // flou de mouvement : copie translucide étirée le long de la vitesse
  const smearMat = new THREE.MeshBasicMaterial({ color: 0xdff3ff, transparent: true, opacity: 0, depthWrite: false });
  const smear = new THREE.Mesh(new THREE.SphereGeometry(VIS_R * 0.97, 16, 10), smearMat);
  smear.visible = false; smear.renderOrder = 4;
  trail.add(smear);

  // traînée : une bande (2 sommets par point) tournée vers la caméra dans le shader ; les points sont rééchantillonnés
  // dans le temps sur les dernières positions (durée du style, doublée au ralenti) : même longueur quelle que soit la
  // cadence d'affichage (longueur ≈ vitesse × durée)
  const hist = new Float32Array(TRAIL_N * 3);
  const recP = new Float32Array(HIST_MAX * 3), recT = new Float64Array(HIST_MAX);
  let recN = 0, recHead = -1;
  const vCount = TRAIL_N * 2;
  const tPos = new Float32Array(vCount * 3), tDir = new Float32Array(vCount * 3);
  const tSide = new Float32Array(vCount), tU = new Float32Array(vCount);
  const idx = [];
  for (let i = 0; i < TRAIL_N; i++) {
    tSide[i * 2] = 1; tSide[i * 2 + 1] = -1;
    tU[i * 2] = tU[i * 2 + 1] = i / (TRAIL_N - 1);
    tDir[i * 6] = tDir[i * 6 + 3] = 1;
    if (i < TRAIL_N - 1) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const tGeo = new THREE.BufferGeometry();
  tGeo.setAttribute("position", new THREE.BufferAttribute(tPos, 3).setUsage(THREE.DynamicDrawUsage));
  tGeo.setAttribute("aDir", new THREE.BufferAttribute(tDir, 3).setUsage(THREE.DynamicDrawUsage));
  tGeo.setAttribute("aSide", new THREE.BufferAttribute(tSide, 1));
  tGeo.setAttribute("aU", new THREE.BufferAttribute(tU, 1));
  tGeo.setIndex(idx);
  const trailU = {
    uColor: { value: new THREE.Color(TRAIL_STYLES.plain.color) }, uIntensity: { value: 0 }, uWidth: { value: TRAIL_STYLES.plain.width },
    uTime: { value: 0 }, uNoise: { value: TRAIL_STYLES.plain.noise }, uSpiral: { value: 0 }, uHot: { value: 0 },
  };
  const tMat = new THREE.ShaderMaterial({
    uniforms: trailU, vertexShader: TRAIL_VS, fragmentShader: TRAIL_FS,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true,
  });
  const ribbon = new THREE.Mesh(tGeo, tMat);
  ribbon.name = "ballTrailStrip";
  ribbon.frustumCulled = false;
  ribbon.renderOrder = 5;
  ribbon.visible = false;
  trail.add(ribbon);

  // style de frappe (dernier contact) ; couleur du halo de power-up quand le ballon brille sans style particulier
  const styler = createTrailStyler();
  const trailColor = new THREE.Color(TRAIL_STYLES.plain.color);
  const glowColor = new THREE.Color("#ffffff");
  let glowOn = false, intensity = 0, init = false, squash = 0, squashT = 1, replayLen = false, tClock = 0;
  const omega = new THREE.Vector3(), vS = new THREE.Vector3(), measV = new THREE.Vector3(), prevPos = new THREE.Vector3();
  let hasPrev = false, prevVy = 0;
  const _axis = new THREE.Vector3(), _dq = new THREE.Quaternion(), _target = new THREE.Vector3(), _sm = new THREE.Matrix4();
  const _a = new THREE.Vector3(), _d = new THREE.Vector3();
  const UPV = new THREE.Vector3(0, 1, 0);

  function resetHistory(x, y, z) {
    for (let i = 0; i < TRAIL_N; i++) { hist[i * 3] = x; hist[i * 3 + 1] = y; hist[i * 3 + 2] = z; }
    recN = 0; recHead = -1;
  }
  // une position par image ; sur écran à haute fréquence, au plus une tous les ~16 ms (la tête est remplacée), pour que
  // l'historique couvre toujours la plus longue traînée (ralenti)
  function record(t, x, y, z) {
    const beforeHead = recN > 1 ? recT[(recHead - 1 + HIST_MAX) % HIST_MAX] : -Infinity;
    if (recN < 2 || t - beforeHead >= 0.016) { recHead = (recHead + 1) % HIST_MAX; recN = Math.min(HIST_MAX, recN + 1); }
    recT[recHead] = t; recP[recHead * 3] = x; recP[recHead * 3 + 1] = y; recP[recHead * 3 + 2] = z;
  }
  // position enregistrée au temps tq (interpolée ; bornée à la plus ancienne), écrite dans hist au point k
  function sampleInto(k, tq) {
    let newer = recHead;
    for (let n = 1; n < recN; n++) {
      const older = (recHead - n + HIST_MAX) % HIST_MAX;
      if (recT[older] <= tq) {
        const t0 = recT[older], t1 = recT[newer], f = t1 > t0 ? (tq - t0) / (t1 - t0) : 1;
        for (let c = 0; c < 3; c++) hist[k * 3 + c] = recP[older * 3 + c] + (recP[newer * 3 + c] - recP[older * 3 + c]) * f;
        return;
      }
      newer = older;
    }
    for (let c = 0; c < 3; c++) hist[k * 3 + c] = recP[newer * 3 + c];
  }

  /**
   * @param {{x,y,z}} pos   centre physique du ballon
   * @param {{x,y,z}} [vel] vitesse fournie (repli)
   * @param {number} [dt]
   * @param {{owned?:boolean}} [o]  ballon au pied d'un joueur (fin du style de frappe)
   */
  function update(pos, vel, dt = 1 / 60, { owned = false } = {}) {
    dt = clamp(dt || 0, 0, 0.5); // pas réel (B11) : la vitesse mesurée reste juste sous rendu lent
    const x = pos.x, z = pos.z, h = Math.max(0, pos.y - PHYS_R);
    const y = pos.y + (VIS_R - PHYS_R);

    // vitesse réelle (déplacement entre deux images), repli sur la vitesse fournie
    const teleport = hasPrev && Math.hypot(x - prevPos.x, pos.y - prevPos.y, z - prevPos.z) > 3;
    if (hasPrev && dt > 1e-4 && !teleport) measV.set((x - prevPos.x) / dt, (pos.y - prevPos.y) / dt, (z - prevPos.z) / dt);
    else if (vel) measV.set(vel.x || 0, vel.y || 0, vel.z || 0);
    else measV.set(0, 0, 0);
    if (teleport) { omega.set(0, 0, 0); vS.copy(measV); }
    prevPos.set(x, pos.y, z); hasPrev = true;
    if (dt > 0) vS.lerp(measV, 1 - Math.exp(-dt * 22));

    // rotation : roulement sans glissement au sol (ω = haut × v / r), effet conservé en l'air
    if (h < 0.06) {
      _target.set(vS.z, 0, -vS.x).multiplyScalar(1 / VIS_R);
      omega.lerp(_target, 1 - Math.exp(-dt * 25));
    } else omega.multiplyScalar(Math.exp(-dt * 0.35));
    const w = omega.length();
    if (w > 1e-4 && dt > 0) {
      _axis.copy(omega).multiplyScalar(1 / w);
      _dq.setFromAxisAngle(_axis, w * dt);
      mesh.quaternion.premultiply(_dq);
    }

    // écrasement au rebond (vitesse verticale qui s'inverse près du sol)
    if (h < 0.12 && prevVy < -2.5 && vS.y > -0.5) { squash = Math.min(0.2, -prevVy * 0.018); squashT = 0; }
    prevVy = vS.y;
    squashT += dt;
    const sq = squash * Math.exp(-squashT * 14) * Math.cos(squashT * 38);
    mesh.position.set(x, y - sq * VIS_R, z);
    _sm.makeScale(1 + sq * 0.5, 1 - sq, 1 + sq * 0.5);
    mesh.matrix.makeRotationFromQuaternion(mesh.quaternion).premultiply(_sm).setPosition(mesh.position);
    mesh.scale.set(1, 1, 1);
    mesh.matrixWorldNeedsUpdate = true;

    // ombre
    shadow.position.set(x, 0.013, z);
    shadow.scale.setScalar(1 + h * 0.35);
    shadowMat.opacity = 0.62 / (1 + h * 0.9);

    // traînée : positions horodatées, rééchantillonnées sur la durée du style (deux fois plus long pendant le ralenti)
    tClock += dt;
    if (!init || teleport || (recN && Math.hypot(x - recP[recHead * 3], y - recP[recHead * 3 + 1], z - recP[recHead * 3 + 2]) > 3)) { resetHistory(x, y, z); init = true; }
    record(tClock, x, y, z);
    const speed = vS.length();
    const kind = styler.update(dt, { speed, owned });
    const st = TRAIL_STYLES[kind];
    // couleur : style de la frappe, sinon halo de power-up, sinon neutre
    if (kind === "plain" && glowOn) trailColor.copy(glowColor); else trailColor.set(st.color);
    const target = smooth(st.min, st.max, speed);
    intensity += (target - intensity) * (1 - Math.exp(-dt * (target > intensity ? 12 : 4)));
    ribbon.visible = intensity > 0.01;
    if (ribbon.visible) {
      const hdr = 1 + smooth(14, 26, speed) * 0.9;
      const span = st.time * (replayLen ? 2 : 1);
      for (let i = 0; i < TRAIL_N; i++) sampleInto(i, tClock - (span * i) / (TRAIL_N - 1));
      for (let i = 0; i < TRAIL_N; i++) {
        _a.fromArray(hist, i * 3);
        if (i < TRAIL_N - 1) _d.fromArray(hist, (i + 1) * 3).sub(_a).negate(); else _d.fromArray(hist, (i - 1) * 3).sub(_a);
        if (_d.lengthSq() < 1e-8) { if (i > 0) _d.fromArray(tDir, (i - 1) * 6); else _d.copy(vS).negate(); }
        if (_d.lengthSq() < 1e-8) _d.set(1, 0, 0);
        _d.normalize();
        const o = i * 6;
        tPos[o] = tPos[o + 3] = _a.x; tPos[o + 1] = tPos[o + 4] = _a.y; tPos[o + 2] = tPos[o + 5] = _a.z;
        tDir[o] = tDir[o + 3] = _d.x; tDir[o + 1] = tDir[o + 4] = _d.y; tDir[o + 2] = tDir[o + 5] = _d.z;
      }
      tGeo.attributes.position.needsUpdate = true;
      tGeo.attributes.aDir.needsUpdate = true;
      trailU.uColor.value.copy(trailColor);
      trailU.uIntensity.value = intensity * hdr * st.hdr;
      trailU.uWidth.value = st.width * (replayLen ? 1.25 : 1);
      trailU.uNoise.value = st.noise; trailU.uSpiral.value = st.spiral; trailU.uHot.value = st.hot;
      trailU.uTime.value = tClock;
    }

    // flou de mouvement étiré (longueur ≈ vitesse × obturateur)
    const ks = smooth(replayLen ? 4 : 6, 20, speed); // ralenti : flou dès les vitesses moyennes
    smear.visible = ks > 0.02;
    if (smear.visible) {
      const L = Math.min(1.1, speed * 0.03);
      _d.copy(vS).multiplyScalar(1 / Math.max(1e-3, speed));
      smear.position.set(x - _d.x * L * 0.5, y - _d.y * L * 0.5, z - _d.z * L * 0.5);
      smear.quaternion.setFromUnitVectors(UPV, _d);
      smear.scale.set(1, 1 + L / (2 * VIS_R), 1);
      smearMat.opacity = 0.34 * ks;
      smearMat.color.copy(trailColor).lerp(WHITE, 0.65);
    }
    haloMat.opacity = glowOn ? 0.85 : Math.min(0.5, intensity * 0.45);
  }

  function setGlow(colorHex) {
    glowOn = !!colorHex;
    if (glowOn) {
      haloMat.color.set(colorHex);
      glowColor.set(colorHex);
      mat.emissive.set(colorHex);
      mat.emissiveIntensity = 3;
    } else {
      haloMat.color.set(0xffffff);
      mat.emissive.copy(RIM);
      mat.emissiveIntensity = 1.4;
    }
  }

  /** Style de la traînée au contact : "curl" | "power" | "perfectPass" | "plain" (render/trailStyle.js). */
  function setTrailStyle(kind) { return styler.kick(kind); }
  /** Ralenti : traînée deux fois plus longue (et un peu plus large). */
  function setReplay(on) { replayLen = !!on; }

  // Ombres portées selon la qualité (optionnel)
  function setQuality(nq) { q = normLevel(nq); mesh.castShadow = atLeast(q, "high"); }

  function dispose() {
    for (const o of [mesh, trail]) if (o.parent) o.parent.remove(o);
    mesh.geometry.dispose(); mat.dispose(); haloMat.dispose();
    shadow.geometry.dispose(); shadowMat.dispose(); tGeo.dispose(); tMat.dispose();
    smear.geometry.dispose(); smearMat.dispose();
  }

  // Reflets de l'environnement du stade (carte PMREM, assignée une fois : aucune recompilation ensuite)
  function setEnvMap(envTex, intensity = 0.9) { if (!envTex) return; mat.envMap = envTex; mat.envMapIntensity = intensity; mat.needsUpdate = true; }

  return {
    mesh, trail, update, setGlow, setQuality, setEnvMap, setTrailStyle, setReplay, dispose,
    get trailKind() { return styler.kind; },
    get trailInfo() { return { kind: styler.kind, visible: ribbon.visible, intensity: +intensity.toFixed(3), color: "#" + trailColor.getHexString() }; },
  };
}
