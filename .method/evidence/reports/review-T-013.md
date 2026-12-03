# Relecture indépendante — T-013

- **Ticket** : `T-013` — Refonte direction artistique 3D : rendu stylisé mature, compétitif et flashy
- **Commit audité** : `deca50c01ce753bf93ec4ffb1a0ef25ba39c4f34` (`deca50c`)
- **Relecteur** : `reviewer-t013` (METHOD 9.0.1)
- **Périmètre** : 8 fichiers (`src/three/visual/avatar/materials.js`, `src/three/visual/avatar/head.js`, `src/three/visual/avatar/skeleton.js`, `src/three/visual/environment.js`, `src/three/visual/stadium.js`, `src/three/render/pipeline.js`, `src/three/avatarPreview.js`, `src/styles.css`)
- **Verdict** : **PASS**

---

## 1. Shaders GLSL (`materials.js`)

- **`toonGradient()`** : passage d'une rampe 4 paliers (`NearestFilter`) à une courbe en S fluide sur 64 paliers (`LinearFilter`, valeurs `[44..255]`), `generateMipmaps = false`, mise en cache `av:toonRamp` préservée.
- **`bodyMaterial(quality)`** :
  - L'injection dans `#include <emissivemap_fragment>` intervient bien après `#include <normal_fragment_begin>` et `#include <normal_fragment_maps>` dans `THREE.ShaderLib.toon.fragmentShader` (`normal`, `vViewPosition`, `diffuseColor`, `totalEmissiveRadiance`, `vGlow` tous définis).
  - Vérification statique contre les chunks Three.js suivants : aucune collision de symboles pour `vDir`, `hDir`, `sp`, `rimTint`, `rimF`, `vGlow`.
  - Typage et bornes GLSL valides : `smoothstep(0.48, 0.82, rimF)` (edge0 < edge1), `vDir + normalize(vec3(0.45, 0.82, 0.35))` non nul en espace vue (`z > 0`), `pow(max(dot(normal, hDir), 0.0), 28.0)` protégé contre les bases négatives, littéraux flottants formatés via `.toFixed(2)`.
  - `customProgramCacheKey` mis à jour en `` `labStylizedPbr${quality}` `` : séparation propre entre `low` (`rim=0.14`, `spec=0.00`) et `medium`/`high`/`ultra` (`rim=0.46`, `spec=0.22`).
- **`outlineMaterial()`** : finesse réduite (`uWidth: 0.0038`, extrusion `0.45 + d * 0.08`, teinte `#070b18`), skinning, fog, `side: THREE.BackSide` et `shadowSide: THREE.BackSide` intacts.

## 2. Budgets GPU & compatibilité (`isMeshToonMaterial`, `lensMaterial`, `reducedFx`)

- **Compatibilité `isMeshToonMaterial`** : `bodyMaterial()` conserve `THREE.MeshToonMaterial` avec `vertexColors: true`, préservant le contrat des tests (`render-avatar-budget.test.js`, `render-animator.test.js`).
- **`lensMaterial(hex)`** : passage vers `THREE.MeshStandardMaterial` (`roughness: 0.12`, `metalness: 0.72`, `transparent: true`, `opacity: 0.46`, `depthWrite: false`, `emissiveIntensity: 0.55`). Utilisé uniquement sur les verres (maillages non skinnés, sans `vertexColors`), exploite l'envMap PMREM sans draw call ni passe supplémentaire, toujours mis en cache par teinte (`av:lens:${hex}`).
- **Budgets GPU** : aucune passe post-traitement ajoutée dans `pipeline.js` (`low` reste `composer: false`, `medium` conserve `scale: 0.5, mips: 4`, `maxRatio` / `msaa` / `ao` inchangés sur tous les paliers), aucune lumière supplémentaire dans `stadium.js` ou `avatarPreview.js`, même géométrie PMREM dans `environment.js`.
- **Mode `reducedFx` (`styles.css`)** :
  - `.skill-callout` conserve `.skill-callout.reduced { animation: none; box-shadow: none; }` ainsi que `.reduced-fx .skill-callout { transition: none; animation: none; box-shadow: none; }` (en plus de la règle globale `html.reduced-fx *`). Les keyframes `@keyframes skillPop` intègrent `skewX(-8deg)` à `0%` et `100%`, évitant tout saut visuel.
  - `.live-keys` ne porte aucune animation CSS ; les transitions de `.live-key` et `.live-dir` sont désactivées sous `.reduced-fx`. Aucune animation parasite.

## 3. Proportions adultes & éclairage nocturne compétitif

- **Proportions (`head.js`, `skeleton.js`)** : `HS = 0.85` (contre `0.93`) est propagé de façon uniforme à la géométrie du crâne, aux cheveux, au cou et à `labelLift`. Les 4 morphologies `BUILDS` (`slim`, `normal`, `athletic`, `stocky`) sont recalibrées vers des silhouettes athlétiques cohérentes (coefficients contenus dans `[0.86, 1.24]`).
- **Éclairage nocturne compétitif (`environment.js`, `stadium.js`, `avatarPreview.js`, `pipeline.js`)** : cohérence chromatique entre l'envMap PMREM (zénith obsidienne, horizon bleu-acier, bandes LED cyan/bleu/magenta), l'éclairage du stade (`hemi` abaissé à `0.72` pour des ombres franches, `sun` blanc neutre `0xf6f8ff @ 2.95`, contre-jours cyan `1.55` & magenta `0.55`, `HDR` relevé), le studio d'aperçu avatar (`hemi 0.72`, `key 0xf6f8ff @ 2.5`, `rim 2.8`, `rim2 1.8`) et le grading/bloom du pipeline (`exposure: 1.02`, seuils bloom `0.96/0.95/0.94`).

## 4. Validation automatisée

- `npm test` : **944/944 tests réussis** (0 échec), incluant les tests de budget avatar, d'animation, de stade, de qualité et d'UI.

## 5. Observation mineure (non bloquante)

- En ligne 1 de `src/three/visual/avatar/materials.js`, le commentaire d'en-tête mentionne encore `(dégradé 4 paliers)` alors que `toonGradient()` génère désormais une rampe fluide à 64 paliers.
