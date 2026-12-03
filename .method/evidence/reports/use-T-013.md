# Rapport de test d'usage — T-013

- **Ticket** : `T-013` — *Refonte direction artistique 3D : rendu stylisé mature, compétitif et flashy*
- **Commit testé** : `deca50c`
- **Testeur** : `tester-t013` (testeur d'usage indépendant, METHOD 9.0.1)
- **Moyen** : `web-ui` (navigateur WebGL réel sur serveur de production jetable `PORT=8798 DATA_DIR=/tmp/pss-use-test-t013 node server/index.js`, build `dist/`)
- **Verdict** : **PASS** (`R4:held`, `R3:held`)

---

## 1. Protocole exécuté

1. Démarrage d'un serveur de production jetable sur le port `8798` avec stockage isolé `/tmp/pss-use-test-t013`.
2. Ouverture dans le navigateur WebGL réel de `http://127.0.0.1:8798/#/create` (Studio 3D du créateur de scientifique).
3. Navigation vers `http://127.0.0.1:8798/#/arena` puis lancement d'un match solo 3D (« Match instantané » → `#/arena/play`).
4. Inspection visuelle directe des captures d'écran WebGL, inspection DOM du HUD eSport `.live-keys` et contrôle des erreurs console (JS, WebGL, shader) et réseau.
5. Arrêt propre du serveur jetable et suppression complète de `/tmp/pss-use-test-t013`.

---

## 2. Observations factuelles

### 2.1. `#/create` — Studio 3D du créateur de scientifique

- **Chargement et WebGL** : scène 3D chargée sans accroc dans le canvas WebGL (`543,84 × 441,44 px`), animation de rotation fluide du personnage.
- **Rendu PBR stylisé mature** : rendu contrasté et soigné (maillot cyan clair à ombrage doux, short noir à liseré blanc, peau ombrée, lunettes, barbe, casque-micro), dépourvu d'aspect plastique enfantin.
- **Contour fin (outline)** : contour sombre fin et net visible autour de toute la silhouette (tête, cheveux, barbe, épaules, bras, torse, short, jambes, chaussettes et crampons).
- **Proportions adultes athlétiques** : silhouette élancée (`1.80 m`, Dr. Nova 1 · Attaquant `#21`), rapport tête/corps adulte équilibré, épaules et membres proportionnés (aucun style chibi).
- **Éclairage studio eSport cyan/magenta** : ambiance sombre de studio eSport avec socle circulaire entouré d'un anneau lumineux cyan sur la face supérieure et d'un reflet magenta marqué sur le bord inférieur droit, soutenu par un halo ambiant cyan/magenta dans le fond.
- **Console et réseau** : **0 erreur** JS / WebGL / shader ; **0 requête réseau échouée**.

### 2.2. `#/arena` → `#/arena/play` — Match Arène solo 3D

- **Lancement** : démarrage fluide d'un match solo contre les bots (`Labo Alpha 0 - 0 Labo Oméga`) dans un canvas WebGL plein écran (`1280 × 712 px`).
- **Stade nocturne contrasté** : ciel de nuit sombre, charpente supérieure sombre, tribunes sombres éclairées en magenta/cyan avec spectateurs, pelouse vert foncé à motif hexagonal et lignes blanches très lisibles.
- **LEDs flashy** : double niveau de bandeaux LED lumineux en périphérie (tribunes hautes et bord de pelouse) affichant des formules et textes néon jaune/cyan/magenta (`E = mc² · ∫ BUT · dt · H₂O · NaCl · ADN · PRO SCIENTIFIC SOCCER`), complétés par des panneaux vitrés rétroéclairés cyan/magenta le long des lignes de touche.
- **Joueurs 3D sur la pelouse** : équipes 5v5 bien contrastées (`Labo Alpha` en cyan clair / accents orange avec `#9 Loïc` mis en évidence par un anneau lumineux cyan/vert citron au sol ; `Labo Oméga` en magenta vif / short noir), proportions adultes athlétiques et contour fin cohérents avec le studio 3D, repère de ballon visible.
- **HUD eSport `.live-keys`** :
  - Présent et visible dans le DOM (`class="live-keys"`, `role="region"` « Touches en direct », `723,95 × 55 px` centré en bas d'écran).
  - Style eSport conforme : barre sombre translucide bordée d'un liseré néon cyan/magenta, badge mode `ATTAQUE` cyan, pavé directionnel, touches stylisées (`Espace / Maj G` Sprint, `D` Tir, `S` Passe, `A` Lob, accent magenta sur `F` Feinte de corps) et bouton `TUTORIEL`.
  - *Note cosmétique mineure (non bloquante)* : à la résolution `1280×712`, les extrémités gauche et droite de `.live-keys` frôlent/recouvrent très légèrement le bord droit de la carte joueur (`Endurance`) et le bord gauche du premier bouton circulaire de power-up (`F`). Tous les éléments restent lisibles et fonctionnels.
- **Console et réseau** : **0 erreur** JS / WebGL / shader ; **0 requête réseau échouée**.

---

## 3. Conclusion

Toutes les exigences visuelles et techniques du ticket `T-013` sont vérifiées en conditions réelles dans le navigateur WebGL sur le commit `deca50c`, sans aucune erreur WebGL, shader ou JavaScript. Le verdict d'usage est **PASS**.
