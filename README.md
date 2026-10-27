<p align="center"><img src="public/brand/full.svg" width="520" alt="Pro Scientific Soccer"></p>

# Pro Scientific Soccer

> **Anciennement Lab League.** Le jeu a changé de nom (version 4.0.0) ; les identifiants techniques hérités
> (clés `ll.*` du navigateur, fichier de données `lableague.json`, noms d'exploitation `lableague`) sont conservés
> pour ne déconnecter personne et ne perdre aucune donnée. Logo et déclinaisons : `public/brand/`, régénérés par
> `npm run brand` depuis `src/ui/brandArt.js`.

Jeu de football **5 contre 5 de scientifiques**, jouable **en ligne dans le navigateur**, « 2 en 1 » :

- **🧪 Le Labo Tactique (Manager 1v1)** — draft en serpentin des 16 scientifiques, composition, formation,
  stratégie, puis match en direct (vue tactique 2D ou **vue Stade 3D**) : power-ups, remplacements, matrice tactique,
  synergies de domaine, rapport complet. Contre un autre manager en ligne ou un manager virtuel (3 niveaux).
- **🏟️ L'Arène (Action 5v5 à la 3ᵉ personne)** — incarnez un scientifique dans une arène vitrée en 3D (Three.js) :
  sprint, tir chargé, passes, lobs, tacles glissés, plongeons du gardien, power-up de domaine. Jusqu'à 10 humains,
  **bots de complément**, entrée/sortie en cours de match.

Points forts : matrice tactique pierre-feuille-ciseaux entre les 6 stratégies scientifiques, synergies de domaine,
causerie de mi-temps, courbe xG, vue Stade 3D du match Manager ; dans l'Arène, ralenti automatique des buts,
appel de balle (vos coéquipiers bots vous servent), crochet, mini-carte, entraînement guidé ; commentaire vocal
des buts, grades académiques, ELO, 18 « publications » (succès), récompenses cosmétiques de club.

**Nouveautés (vague premium)** :

- **64 power-ups** (4 par scientifique, liés à son domaine : celui du prototype + 3 nouveaux, 7 nouveaux effets d'Arène) ;
  **2 emportés par match**, choisis avant le coup d'envoi (Manager et Arène).
- **Vestiaire** : apparence détaillée façon RPG de chaque scientifique (morphologie, 22 coiffures dont 4 mulets, pilosité,
  lunettes, couvre-chefs, 8 styles de tenue, accessoires, couleurs libres), enregistrée sur le compte et **visible de tous en ligne**.
- **Caméras du match Manager en 3D** : réalisateur automatique, latérale, tribune, frontale, ballon, joueur suivi, caméra libre, plein écran.
- **Contrôles** : flèches (main droite) + actions sous la main gauche, disposition AZERTY / QWERTY / QWERTZ (détection
  automatique), réaffectation clavier et manette, souris optionnelle, manette USB (vibrations).
- **Changement de joueur** en cours de match vers un coéquipier piloté par un bot (manuel ou automatique).
- **Rendu premium** : post-traitements (bloom, anticrénelage, occlusion ambiante, étalonnage), qualité adaptative,
  avatars cel-shading animés (machine à états, transitions, célébrations), stade vivant ; compteur F3 et banc d'essai `#/bench`.

**Vague 6 (gameplay et personnalisation)** :

- **Caractéristiques libres** : même budget de 612 points pour chaque scientifique (25 à 95 par caractéristique),
  réparti par le joueur dans le Vestiaire (préréglages par poste) ; profil par défaut = forme d'origine ramenée au budget ;
  **archétype + poste idéal** à la place de la note « overall » ; **biographies adaptatives** (FR/EN, selon forces,
  faiblesses et domaine scientifique ; bio d'origine pour le profil d'origine).
- **Gestes techniques** (Geste + direction) : crochet, feinte de corps, roulette, passement de jambes, petit pont,
  une-deux avec la paroi, appui mural — réussite selon le Dribble.
- **Défense** : un seul tacle, sans étourdissement ; pressing maintenu ; fautes selon les caractéristiques défensives,
  **coups francs et penaltys**, aucun carton (Arène et Manager). Chaque caractéristique a un effet mesurable (tests).
- **Visages** : formes de visage, d'yeux, sourcils, nez ; têtes adultes ; coiffures réalistes (mulets dans la liste).

### Commandes par défaut (schéma « flèches + main gauche »)

| Action | Clavier (position physique, libellé AZERTY / QWERTY) | Manette |
| --- | --- | --- |
| Se déplacer | Flèches | Stick gauche |
| Sprint (maintenir) | Espace (pouce) / Maj | RT |
| Tir (maintenir = charger) · adversaire au ballon : tacle | D | B |
| Passe · adversaire au ballon (maintenir) : pressing | S | A |
| Lob | Q / A | X |
| Geste technique (+ direction : feinte, roulette, crochet, petit pont, une-deux ou appui sur la paroi) | F | Y |
| Tacle (touche dédiée) · Pressing (maintenir) | X · W / Z | → · ← |
| Changer de joueur | A / Q | LB |
| Appel de balle | Z / W | R3 |
| Power-up 1 / 2 | E / R | RB / LT |
| Caméra · Tableau · Menu | C · Tab · Échap | View · ↓ · Menu |

Schéma « clavier + souris » (ZQSD / WASD, souris pour la caméra) disponible dans les réglages ; toutes les commandes sont réaffectables.

**Menu (Échap)** : en solo contre les bots, le match est réellement suspendu (chrono, bots, recharges) jusqu'à « Reprendre » ;
en ligne avec d'autres humains, il continue et le menu le signale. **Manager contre un bot** : composition sans limite de
temps (départ sur « Prêt, coup d'envoi ! ») ; en ligne, 60 s. Réglage **Effets réduits** (Réglages et menu de l'Arène) :
ni secousses, ni flashs plein écran, ni lignes de vitesse (activé d'office si le système demande de réduire les animations).

Les **16 personnages**, leurs caractéristiques, postes, slogans, biographies et power-ups sont repris à l'identique
du prototype (`archive/prototype-react/app.jsx`) — vérifié par test automatique — et enrichis (Réflexes de gardien,
apparence 3D, effets Arène, synergies). Interface **français / anglais** (français par défaut). Comptes **sans donnée
personnelle** : pseudo + mot de passe.

Vision produit : [`Vision/Vision.md`](Vision/Vision.md) · Suivi de projet (Méthode V6) : [`.method/index.html`](.method/index.html)

## Démarrage rapide

```bash
npm install
npm run dev        # serveur (8787) + client Vite (5173) → http://localhost:5173
```

Production locale :

```bash
npm run build
npm start          # http://localhost:8787 (site + API + WebSocket)
```

## Vérifier

Tests automatisés (données, i18n, moteurs, IA, comptes, progression, API, serveur temps réel) :

```bash
npm test
npm run build
```

Tests de bout en bout dans un vrai navigateur (Chrome ou Edge sans interface, protocole DevTools).
Ils visent un **serveur de test dédié** — jamais le serveur de recette ni le `data/` réel —
lancé après `npm run build` avec son propre port et son propre fichier de données :

```bash
# terminal 1 : serveur de test (exemple sous Git Bash ; adapter DATA_FILE sous PowerShell)
PORT=8791 DATA_FILE=$TMP/ll-smoke-data.json node server/index.js

# terminal 2 : les trois parcours (captures dans smoke-out/ et smoke-uat2/)
SMOKE_URL=http://localhost:8791 npm run smoke         # parcours mono-joueur
SMOKE_URL=http://localhost:8791 npm run smoke:online  # deux joueurs en ligne
SMOKE_URL=http://localhost:8791 npm run smoke:uat2    # retest des correctifs UAT-002
```

`npm run smoke`, `npm run smoke:online` et `npm run smoke:uat2` visent par défaut le serveur de test
`http://localhost:8791` (jamais le port 8787 de `npm start`, souvent celui de la recette) ou l'adresse de **`SMOKE_URL`** ; pour un autre dossier de captures ou une
sous-suite d'étapes, lancer le script `.mjs` directement avec ses arguments `[url] [dossier] [étapes]`.

Machine lente (rendu logiciel, peu d'images par seconde) : la variable **`SMOKE_SLOW`** multiplie
**toutes** les attentes des trois scripts (chargement de page : jusqu'à 60 s × facteur) —
même verdict, plus de patience.

```bash
SMOKE_SLOW=2 node scripts/smoke-uat2.mjs http://localhost:8791 smoke-uat2
```

Le workflow GitHub **Smoke** (onglet *Actions*, déclenchement manuel `workflow_dispatch`) exécute
le build, un serveur de test sur port dédié, le parcours mono-joueur et le retest UAT-002
(hors TD-004, dont la validation reste visuelle dans Edge), puis publie les captures en artefact.
GitHub ne propose le bouton *Run workflow* que pour les workflows présents sur la branche par défaut (`main`) :
il apparaît après la fusion de la branche qui l'introduit ; on choisit alors la branche à tester.

**Porte de qualité locale** (la CI GitHub n'a pas de crédits) : `npm run ci:local` enchaîne tests, build,
validation de la méthode, serveur de test jetable, vérifications HTTP et parcours navigateur, et s'arrête à la
première erreur (options : `node scripts/ci-local.mjs --help`, détails dans [`docs/PRODUCTION.md`](docs/PRODUCTION.md)).

## Architecture

```
shared/             code isomorphe (serveur ET navigateur)
  data/             personnages, power-ups (64), caractéristiques (budget), textes de profil (bios adaptatives,
                    archétypes), apparences, narration FR/EN, enrichissements, formations, stratégies
  profile.js        apparences et sélections de power-ups d'un joueur (nettoyées)
  manager/          moteur de match Manager v3 (déterministe) + manager virtuel
  action/           simulation physique de l'Arène (30 Hz) + bots
  rooms/            salles Manager / Arène (draft, composition, match, entrée en cours de partie)
  lobby.js          salles, codes, partie rapide
  progression.js    XP, grades académiques, ELO, publications (succès)
  brand.js          marque : nom, sigle, ancien nom, slogans FR/EN, ligne de partage, pseudos réservés
server/             Node.js : HTTP statique + API REST + WebSocket (ws), comptes (scrypt), persistance JSON
src/                client React 19 + Vite
  pages/            accueil, scientifiques, power-ups, club, compte, profil, classement, aide, réglages, Manager, Arène
  ui/               composants partagés, dont le logo (brandArt.js = dessin, Logo.jsx, brandCanvas.js = canvas 2D,
                    brandHelix.data.js = hélice précalculée ; pour npm run brand seulement : brandHelix.js = calcul
                    de l'hélice, brandFiles.js = fichiers de public/ et écran d'attente)
  render2d/         vue tactique canvas
  three/            vue 3D : stade, avatars procéduraux animés, ballon, effets, caméras (cameraRig), contrôles
                    (controls + input), pipeline de rendu et qualité adaptative (render/), adaptateur Manager → 3D
  audio/            sons synthétisés (WebAudio)
  i18n/             catalogues FR / EN
tests/              node:test
deploy/             guide Hostinger
archive/            ancien code Rust (desktop/mobile) et prototype React, conservés pour référence
```

Le **solo contre les bots** exécute le même code de salle directement dans le navigateur : il fonctionne même sans
serveur. En ligne, le serveur fait autorité (anti-triche) ; le client interpole les instantanés et prédit le
déplacement du joueur local.

## Marque et logo

**Pro Scientific Soccer** (sigle **PSS**, anciennement *Lab League*). Le nom reste en anglais dans les deux langues.
Il vient d'un seul module, `shared/brand.js`, utilisé par l'en-tête, l'accueil, le pied de page, le texte de partage,
le journal du serveur et `index.html`.

**Le logo « Kinetic Formula »** raconte le jeu en un geste : un tir qui sort d'une cellule de laboratoire.

- **La cellule** est un hexagone de graphène en verre sombre. Son bord néon passe du cyan au magenta.
- **Le ballon** sort par le sommet haut-droit. C'est aussi la molécule **C60** : la fullerène a exactement le motif
  d'un ballon de football (12 pentagones, 20 hexagones).
- **La traînée** est une **double hélice d'ADN**, avec ses paires de bases citron. Elle part du sommet opposé, et sa
  courbe rappelle l'**effet Magnus** d'un tir brossé.
- **Le lettrage** est dessiné sur mesure : italique 12°, coins coupés à 45°, crénage optique. La plaquette citron
  « PRO » est suivie d'un filet qui se termine sur un atome.

| Fichier (`public/`) | Usage |
|---|---|
| `brand/full.svg`, `brand/full-light.svg` | logo complet, fond sombre / fond clair |
| `brand/compact.svg`, `brand/compact-light.svg` | emblème + monogramme PSS |
| `brand/mark.svg` | emblème seul ; se simplifie tout seul selon sa taille (règles CSS internes) |
| `brand/mark-32.svg` | emblème figé au niveau 32 px, sans CSS (outils qui ignorent les règles internes) |
| `brand/mark-mono-white.svg`, `brand/mark-mono-dark.svg` | une seule couleur, sans dégradé (gaufrage, objets) |
| `favicon.svg`, `favicon.ico`, `icons/*.png`, `apple-touch-icon.png` | favicons et icônes d'application (192, 512, « maskable ») |
| `og-image.png` | image de partage 1200 × 630 |

Règles d'usage :

- **Niveaux de détail** selon la hauteur affichée de l'emblème. Au-dessus de 72 px, tout est visible : réseau de
  graphène, reflets, paires de bases, croisements. Ensuite :
  - à 56 px et moins, les paires de bases disparaissent ;
  - à 40 px et moins, version icône : bord et brins épaissis, sans croisements ni lueur ;
  - à 20 px et moins, version favicon : ballon agrandi, une seule onde citron.
- **Petites tailles du logo complet** (48 px de haut et moins, comme l'en-tête du site) : la plaquette « PRO » est
  agrandie et les interlignes resserrés, pour que « PRO » reste lisible ; mêmes mots, même largeur.
- **Aucun filtre** : la lueur est un second tracé du bord, large et transparent.
- **Couleurs** : cyan `#00f0ff`, magenta `#ff00e5`, citron `#b8ff00`, encre `#0a0c18`, fond `#050508`.
- **Fond clair** : utiliser les variantes `-light`. Le lettrage y est en encre, et les lettres néon en néons foncés :
  SOCCER et le second S de PSS en `#0090a8` → `#c400b0`, le P de PSS en citron foncé `#5a8a00` (le cyan néon
  n'offre qu'environ 1,3:1 sur fond clair, le citron 1,1:1). Chaque lettre y atteint au moins 3:1 (vérifié par les
  tests). La plaquette « PRO » et l'atome restent citron, cernés d'encre ; les lettres PRO sont en encre.
- **Grands formats** (au-dessus de 72 px) : réseau de graphène et reflet de verre en haut à gauche de la cellule.
- **Fichiers légers** : les brins de l'hélice sont ajustés en une dizaine de courbes de Bézier par bord. La marque
  pèse moins de 8 Ko et le logo complet moins de 12 Ko (vérifié par les tests). Ce calcul (`brandHelix.js`) ne
  tourne pas au démarrage du jeu : `npm run brand` en écrit le résultat dans `brandHelix.data.js`, et les tests
  échouent si ce fichier n'est plus à jour.
- **Ne pas** recolorer l'emblème, l'étirer, ni ajouter d'orbites ou d'atomes autour du ballon.
- **Identifiants hérités** : les clés `ll.*`, `window.__ll3d` / `__llGame` / `__llLocal`, `data/lableague.json` et les
  noms d'exploitation `lableague` ne changent pas.
- **Régénérer** tous ces fichiers, l'écran d'attente et le message « noscript » d'`index.html` : `npm run brand`
  (Chrome sans interface pour les PNG ; `npm run brand -- --svg-only` pour les SVG et `index.html` seuls).
- **Aperçus de partage** : définir `PUBLIC_URL` en production. Le serveur envoie alors les pages de l'application
  avec `og:url` et `og:image` absolus (`server/shareMeta.js`). Sans `PUBLIC_URL`, les chemins restent relatifs :
  l'hôte de la requête n'est jamais recopié dans la page (pas d'injection d'hôte).
- **Vérifier dans un navigateur** (après `npm run build`, serveur de test lancé) : `node scripts/smoke-brand.mjs
  http://localhost:<port>` — sans JavaScript, démarrage bloqué, en-tête, accueil, pied de page FR/EN, effets réduits,
  390 px, aperçus de partage.
- **Dans l'application** : `<Logo variant="full|compact|mark" size={…} animated />`. L'animation est une entrée en
  scène de 7,2 s (le ballon fait un tour, une étincelle parcourt deux fois le tir), puis le logo est fixe : une
  animation SVG sans fin occupait près de la moitié du fil principal tant que l'accueil restait ouvert. Elle est
  coupée en mouvement réduit et avec « Effets réduits ». L'écran d'attente d'`index.html` anime 18 s au plus.
- **En canvas** (stade 3D, carte de partage) : `drawBrandMark`, `drawWordmark`, `drawBrandLockup` et
  `brandMarkPath2D` de `src/ui/brandCanvas.js`.
- **Dans le stade 3D** (`src/three/visual/brandTextures.js`) : ruban LED (logo + formules dans la langue), bandeau
  « BUT ! / GOAL! », emblème du rond central, écran géant au repos avant le coup d'envoi (logo complet + slogan) ;
  la vue expose `setBrandDrawer(fn | { mark, wordmark, lockup })` (`null` : logo PSS). Terrain 2D du Manager :
  filigrane (emblème au rond central, nom dans la marge).

## Déploiement

Voir [`deploy/HOSTINGER.md`](deploy/HOSTINGER.md) (Hostinger Cloud Node.js ou VPS + PM2 + Nginx).
Mise en production complète (architecture, variables, sauvegardes, supervision, capacité, sécurité, pages légales
et **actions réservées au PO**) : [`docs/PRODUCTION.md`](docs/PRODUCTION.md).
