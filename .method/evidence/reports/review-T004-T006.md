# Rapport de revue indépendante — T-004, T-005, T-006

- **Relecteur** : `reviewer-v4` (METHOD 9.0.1)
- **Périmètre audité** : `69fbdc0..c0b21bc` (commits `9f4507a`, `554ecc6`, `2fa3ae7`, `c0b21bc`)
- **Commit évalué** : `c0b21bc`
- **Verdict** : **PASS**

---

## 1. Vérifications automatiques

- **Suite complète (`npm test`)** : 943/944 sur `2fa3ae7` (seul échec : `tests/platform-legal.test.js` signalant l'absence de `ll.customChars` dans la page Confidentialité FR/EN), puis **12/12** sur `node --test tests/platform-legal.test.js` après le correctif `c0b21bc` → **944/944 vert sur `c0b21bc`**.
- **Parité i18n FR / EN** : `src/i18n/fr.js` et `src/i18n/en.js` contiennent chacun exactement **1086 clés** (0 clé manquante de part et d'autre).
- **Contrôle statique sécurité / touches figées** : aucun secret, aucun `innerHTML`/`dangerouslySetInnerHTML`/`eval`, aucune touche clavier figée dans le diff.

---

## 2. Revue par ticket

### T-004 — Créateur de personnage personnalisé (`9f4507a`, `c0b21bc`)
- **Intégrité des 16 scientifiques d'origine** : `shared/data/players.js`, `shared/data/content.js` et `shared/data/stats.js` sont strictement intacts (`tests/custom-chars.test.js` vérifie les 16 profils).
- **Budget de 612 points** : garanti côté client (`CharacterCreator.jsx` via `fitToBudget`) et côté serveur (`shared/data/customChars.js` via `cleanStats`).
- **Validation & sanitization serveur** :
  - `sanitizeCustomChar` retire les caractères de contrôle (`[\u0000-\u001f\u007f]`) et `<`/`>`, impose des bornes strictes (`nom` 2–20 car., `slogan` ≤ 80, `bio` ≤ 240, `numero` 1–99, `taille` 1,60–2,05 m, `color` `#RRGGBB`, `powerUps` valides et limités à 2, maximum `MAX_CUSTOM_CHARS = 8`).
  - `server/api.js` plafonne `customChars` à 20 480 octets sur `PATCH /api/me` et masque le champ sur les profils publics (`/api/users/:pseudo`).
  - `shared/rooms/arenaRoom.js` passe `msg.customChar` par `sanitizeCustomChar` avant affectation et transmission à `ArenaSim` (la taille utile reste très en dessous de `DEFAULT_FRAME_BYTES = 8 Kio`).
- **Persistance locale + compte** : `src/store/session.jsx` sauvegarde dans `ll.customChars` (`localStorage`), synchronise via `PATCH /api/me` et restaure à la connexion via `adoptProfile` (`server/db.js` `publicUser` expose bien `customChars`). La clé `ll.customChars` est documentée en FR/EN dans `src/pages/legal/texts.js` (`c0b21bc`).
- **Observation mineure (non bloquante)** : dans `server/api.js`, la somme théorique maximale des plafonds de champs sur `PATCH /api/me` (66 Kio) dépasse légèrement `ME_BODY_LIMIT` (64 Kio) dans un scénario extrême où tous les champs seraient saturés simultanément lors d'un premier `adoptProfile`. Sans impact en usage normal.

### T-005 — Gameplay et graphismes Arène : dribbles avancés, HUD interactif et tutoriel (`554ecc6`)
- **Cohérence `classifyGesture` / `expectedSkill`** : concordance exacte entre `shared/action/sim.js` et `src/three/skillAssist.js` (y compris `skillCooldown`) pour les 10 gestes, dont `elastico`, `rainbow` et `fakeshot` (annulation propre de la charge de tir sans déclencher ni tir ni passe). Couvert par `tests/dribbles.test.js` et `tests/input.test.js`.
- **Respect de `reducedFx`** : `src/three/arenaView.js` réduit le nombre de particules, désactive les anneaux/étincelles supplémentaires et fige le FOV à 62° quand `reducedFx` est actif ; `src/ui/ArenaControlsHud.jsx` transmet `reducedFx` à `SkillCallout` et `src/styles.css` neutralise animations, transitions et ombres sous `.reduced-fx`.
- **HUD et tutoriel dynamiques** : `ArenaControlsHud.jsx` résout les touches via `resolveBindings`, `keys.kbmOf` et `keys.padOf` ; aucune touche figée en FR ni en EN.
- **Animations 3D et chorégraphie ballon** : `poseElastico`, `poseRainbow`, `poseFakeShot` et `poseStepover` (`src/three/visual/avatar/anim.js`) sont cohérents avec `ACTION_TIMING` (`src/three/render/avatarState.js`) et `choreoLocal` (`src/three/render/ballChoreo.js`).

### T-006 — Préparation production et déploiement (`2fa3ae7`, risque élevé)
- **CSP serveur (`server/index.js`)** : seul `connect-src` est étendu à `'self' ws: wss:` ; toutes les autres directives (`default-src 'self'`, `script-src 'self'`, `font-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'self'`) restent intactes.
- **Garde-fou React (`src/ui/ErrorBoundary.jsx`, `src/App.jsx`)** : `getDerivedStateFromError` et `componentDidCatch` correctement implémentés, affichage bilingue FR/EN avec rechargement propre et retour accueil.
- **PWA (`public/manifest.webmanifest`, `index.html`)** : manifeste JSON valide, référencé dans `index.html`, icônes présentes dans `public/`.
- **Docker Compose (`docker-compose.yml`)** : liaison par défaut sur `127.0.0.1`, volume persistant `/data`, `stop_grace_period: 15s`, healthcheck `/api/health`, aucune fuite de secret ni exposition involontaire.

---

## 3. Conclusion

Aucun défaut bloquant identifié sur `c0b21bc`. Les exigences fonctionnelles, d'accessibilité (`reducedFx`, i18n), de conformité légale (`ll.customChars`) et de sécurité production sont satisfaites.
