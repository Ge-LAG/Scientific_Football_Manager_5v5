// Carte d'environnement PMREM (W-057 A2) générée une fois à partir d'une petite scène procédurale : ciel nocturne,
// projecteurs, anneau LED sous le toit, néons des tribunes et pelouse. Elle donne des reflets aux matériaux
// métalliques et vernis (poteaux, structure, ballon) sans lumière ponctuelle supplémentaire. Elle est assignée
// matériau par matériau (envMap + envMapIntensity) et ne change jamais avec la qualité (aucune recompilation).
import * as THREE from "three";

export function createEnvironment(renderer, { homeColor = "#FF3366", awayColor = "#00F0FF", size = 128 } = {}) {
  const env = new THREE.Scene();
  const disposables = [];
  const add = (geo, mat, setup) => { const m = new THREE.Mesh(geo, mat); setup?.(m); env.add(m); disposables.push(geo, mat); return m; };
  // ciel nocturne pro : zénith obsidienne profond, horizon bleu-acier sombre, pelouse riche
  add(new THREE.SphereGeometry(80, 24, 12), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    vertexShader: "varying vec3 vP; void main() { vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `varying vec3 vP; void main() {
      float y = normalize(vP).y;
      vec3 c = y > 0.0 ? mix(vec3(0.032, 0.045, 0.12), vec3(0.006, 0.009, 0.025), pow(y, 0.55)) : mix(vec3(0.02, 0.025, 0.05), vec3(0.008, 0.12, 0.065), min(1.0, -y * 4.0));
      gl_FragColor = vec4(c, 1.0); }`,
  }));
  // projecteurs (HDR) aux quatre coins
  const lampMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(10.5, 11.0, 11.8), side: THREE.DoubleSide });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    add(new THREE.PlaneGeometry(4, 2.2), lampMat, m => { m.position.set(sx * 26.5, 17.8, sz * 18.5); m.lookAt(0, 0, 0); });
  }
  // anneau LED sous le toit + néons électriques des tribunes (flashy compétitif sur fond sombre)
  const band = (color, k, y, h, inset) => {
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k), side: THREE.DoubleSide });
    for (const sz of [-1, 1]) add(new THREE.PlaneGeometry(2 * inset.x, h), mat, m => { m.position.set(0, y, sz * inset.z); });
    for (const sx of [-1, 1]) add(new THREE.PlaneGeometry(2 * inset.z, h), mat, m => { m.position.set(sx * inset.x, y, 0); m.rotation.y = Math.PI / 2; });
  };
  band("#00F0FF", 2.35, 15.0, 0.9, { x: 22.4, z: 13.6 });
  band("#38BDF8", 1.5, 3.2, 0.25, { x: 23, z: 14.5 });
  band("#FF00E5", 1.85, 4.4, 0.22, { x: 26, z: 18 });
  // couleurs d'équipe derrière les buts (reflets électriques)
  add(new THREE.PlaneGeometry(7, 3), new THREE.MeshBasicMaterial({ color: new THREE.Color(homeColor).multiplyScalar(1.65), side: THREE.DoubleSide }), m => { m.position.set(-21.5, 1.6, 0); m.rotation.y = Math.PI / 2; });
  add(new THREE.PlaneGeometry(7, 3), new THREE.MeshBasicMaterial({ color: new THREE.Color(awayColor).multiplyScalar(1.65), side: THREE.DoubleSide }), m => { m.position.set(21.5, 1.6, 0); m.rotation.y = Math.PI / 2; });
  // pelouse
  add(new THREE.PlaneGeometry(40, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.02, 0.14, 0.075) }));

  const pmrem = new THREE.PMREMGenerator(renderer);
  let rt = null;
  try { rt = pmrem.fromScene(env, 0.035, 0.1, 120, { size }); }
  catch { rt = null; } // contexte sans cible flottante : pas de reflets, rendu inchangé
  pmrem.dispose();
  for (const d of disposables) d.dispose();
  return { texture: rt ? rt.texture : null, dispose: () => rt?.dispose() };
}
