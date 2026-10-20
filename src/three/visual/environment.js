// Carte d'environnement PMREM (W-057 A2) générée une fois à partir d'une petite scène procédurale : ciel nocturne,
// projecteurs, anneau LED sous le toit, néons des tribunes et pelouse. Elle donne des reflets aux matériaux
// métalliques et vernis (poteaux, structure, ballon) sans lumière ponctuelle supplémentaire. Elle est assignée
// matériau par matériau (envMap + envMapIntensity) et ne change jamais avec la qualité (aucune recompilation).
import * as THREE from "three";

export function createEnvironment(renderer, { homeColor = "#FF3366", awayColor = "#00F0FF", size = 128 } = {}) {
  const env = new THREE.Scene();
  const disposables = [];
  const add = (geo, mat, setup) => { const m = new THREE.Mesh(geo, mat); setup?.(m); env.add(m); disposables.push(geo, mat); return m; };
  // ciel : zénith très sombre, horizon violet, sol vert sombre
  add(new THREE.SphereGeometry(80, 24, 12), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    vertexShader: "varying vec3 vP; void main() { vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `varying vec3 vP; void main() {
      float y = normalize(vP).y;
      vec3 c = y > 0.0 ? mix(vec3(0.09, 0.05, 0.2), vec3(0.012, 0.014, 0.04), pow(y, 0.6)) : mix(vec3(0.05, 0.03, 0.09), vec3(0.01, 0.05, 0.03), min(1.0, -y * 4.0));
      gl_FragColor = vec4(c, 1.0); }`,
  }));
  // projecteurs (HDR) aux quatre coins
  const lampMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 9.4, 10), side: THREE.DoubleSide });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    add(new THREE.PlaneGeometry(4, 2.2), lampMat, m => { m.position.set(sx * 26.5, 17.8, sz * 18.5); m.lookAt(0, 0, 0); });
  }
  // anneau LED sous le toit + néons des tribunes
  const band = (color, k, y, h, inset) => {
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k), side: THREE.DoubleSide });
    for (const sz of [-1, 1]) add(new THREE.PlaneGeometry(2 * inset.x, h), mat, m => { m.position.set(0, y, sz * inset.z); });
    for (const sx of [-1, 1]) add(new THREE.PlaneGeometry(2 * inset.z, h), mat, m => { m.position.set(sx * inset.x, y, 0); m.rotation.y = Math.PI / 2; });
  };
  band("#00F0FF", 1.8, 15.0, 0.9, { x: 22.4, z: 13.6 });
  band("#8B5CF6", 1.2, 3.2, 0.25, { x: 23, z: 14.5 });
  band("#FF00E5", 1.4, 4.4, 0.2, { x: 26, z: 18 });
  // couleurs d'équipe derrière les buts (reflets discrets)
  add(new THREE.PlaneGeometry(7, 3), new THREE.MeshBasicMaterial({ color: new THREE.Color(homeColor).multiplyScalar(1.3), side: THREE.DoubleSide }), m => { m.position.set(-21.5, 1.6, 0); m.rotation.y = Math.PI / 2; });
  add(new THREE.PlaneGeometry(7, 3), new THREE.MeshBasicMaterial({ color: new THREE.Color(awayColor).multiplyScalar(1.3), side: THREE.DoubleSide }), m => { m.position.set(21.5, 1.6, 0); m.rotation.y = Math.PI / 2; });
  // pelouse
  add(new THREE.PlaneGeometry(40, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.03, 0.16, 0.08) }));

  const pmrem = new THREE.PMREMGenerator(renderer);
  let rt = null;
  try { rt = pmrem.fromScene(env, 0.035, 0.1, 120, { size }); }
  catch { rt = null; } // contexte sans cible flottante : pas de reflets, rendu inchangé
  pmrem.dispose();
  for (const d of disposables) d.dispose();
  return { texture: rt ? rt.texture : null, dispose: () => rt?.dispose() };
}
