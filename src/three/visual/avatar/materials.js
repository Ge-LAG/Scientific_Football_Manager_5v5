// Matériaux partagés des avatars : toon (dégradé 4 paliers) + lueur/liseré par sommet, contour « coque inversée ».
import * as THREE from "three";
import { cached } from "../util.js";

// Rampe stylisée fluide (64 paliers, LinearFilter) : ombres profondes et modelé athlétique sans bandes cartoon
export function toonGradient() {
  return cached("av:toonRamp", () => {
    const n = 64, data = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      // courbe en S douce : ombres nettes (44..255) avec transition modelée façon PBR stylisé
      const s = t * t * (3 - 2 * t);
      data[i] = Math.round(44 + 211 * Math.pow(s, 0.85));
    }
    const t = new THREE.DataTexture(data, n, 1, THREE.RedFormat);
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    return t;
  });
}

// Matériau principal : modelé stylisé mature + micro-spéculaire athlétique + contre-jour Fresnel compétitif + lueur (aGlow)
export function bodyMaterial(quality) {
  const rim = quality === "low" ? 0.14 : 0.46;
  const spec = quality === "low" ? 0.0 : 0.22;
  return cached(`av:body:${quality}`, () => {
    const m = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient() });
    m.onBeforeCompile = sh => {
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float aGlow;\nvarying float vGlow;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvGlow = aGlow;");
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying float vGlow;")
        .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
  totalEmissiveRadiance += diffuseColor.rgb * vGlow * 1.15;
  vec3 vDir = normalize(vViewPosition);
  float rimF = 1.0 - max(dot(normal, vDir), 0.0);
  vec3 rimTint = mix(diffuseColor.rgb, vec3(0.45, 0.92, 1.0), 0.35);
  totalEmissiveRadiance += rimTint * smoothstep(0.48, 0.82, rimF) * ${rim.toFixed(2)} * (1.0 - vGlow);
  vec3 hDir = normalize(vDir + normalize(vec3(0.45, 0.82, 0.35)));
  float sp = pow(max(dot(normal, hDir), 0.0), 28.0) * ${spec.toFixed(2)} * (1.0 - vGlow);
  totalEmissiveRadiance += vec3(0.88, 0.94, 1.0) * sp;`);
    };
    m.customProgramCacheKey = () => `labStylizedPbr${quality}`;
    return m;
  });
}

// Contour graphique fin (silhouette nette à distance compétitive, sans trait épais façon BD/cartoon)
export function outlineMaterial() {
  return cached("av:outline", () => new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uColor: { value: new THREE.Color("#070b18") }, uWidth: { value: 0.0038 } }]),
    vertexShader: `
#include <common>
#include <skinning_pars_vertex>
#include <fog_pars_vertex>
uniform float uWidth;
void main() {
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
  vec3 n = normalize(normalMatrix * objectNormal);
  float d = clamp(-mvPosition.z, 0.5, 60.0);
  mvPosition.xyz += n * uWidth * (0.45 + d * 0.08);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`,
    fragmentShader: `
uniform vec3 uColor;
#include <common>
#include <fog_pars_fragment>
void main() {
  gl_FragColor = vec4(uColor, 1.0);
  #include <colorspace_fragment>
  #include <fog_fragment>
}`,
    side: THREE.BackSide,
    // la coque projette aussi l'ombre de l'avatar : faces arrière dans la carte d'ombre, comme un maillage ordinaire
    shadowSide: THREE.BackSide,
    fog: true,
  }));
}

// Verres tactiques réfléchissants (lunettes de labo, visière)
export function lensMaterial(hex) {
  return cached(`av:lens:${hex}`, () => new THREE.MeshStandardMaterial({
    color: hex, roughness: 0.12, metalness: 0.72, transparent: true, opacity: 0.46, depthWrite: false, emissive: hex, emissiveIntensity: 0.55,
  }));
}

// Étoiles d'étourdissement
export function starMaterial() {
  return cached("av:star", () => new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }));
}
