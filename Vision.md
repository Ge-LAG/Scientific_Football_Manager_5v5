# Vision de Pro Scientific Soccer

Ce document décrit ce que le produit doit être, en langage courant. Il ne parle ni de code, ni d'architecture, ni d'outils. Une personne non technique doit pouvoir le lire et dire : « oui, c'est bien ça ».

Pendant le développement, un agent PO prend à votre place les décisions de produit. Ce document est sa seule autorité : il doit citer un passage d'ici pour chaque décision. Plus ce document est précis, moins on a besoin de vous, et moins l'agent PO a de chances de se tromper.

Les lignes numérotées (R1, P1, D1…) servent de repères : les testeurs disent, promesse par promesse, ce qui est tenu. Gardez un numéro par ligne, en début de ligne.

<!-- FONDATIONS:DEBUT -->
## Partie A · Fondations (le PO décide)

Cette partie vous appartient. Les agents peuvent vous proposer d'y toucher, mais ne la modifient jamais seuls.

### La promesse

Pro Scientific Soccer (anciennement Lab League) est un jeu de football à 5 contre 5, jouable directement dans le navigateur, où des scientifiques transforment leur domaine d'expertise en super-pouvoirs sur le terrain — et où l'on peut, au choix, diriger son équipe comme un stratège (Le Labo Tactique) ou incarner soi-même un joueur dans une arène 3D vitrée (L'Arène), seul avec des bots ou en ligne entre amis.

### Pour qui

- **Le collègue scientifique** : veut se reconnaître et rire des clins d'œil à son métier ; abandonne si l'humour scientifique, les personnages d'origine ou les commentaires de domaine disparaissent.
- **Le fan de jeux de gestion** : veut réfléchir, composer, adapter sa stratégie et battre un rival (humain ou virtuel) ; abandonne si les choix tactiques ou les statistiques ne pèsent pas vraiment sur le match.
- **Le joueur « manette ou clavier en main »** : veut de l'action rapide, nerveuse et lisible entre amis, avec des gestes techniques gratifiants et des commandes claires ; abandonne si les touches sont confuses, si l'animation manque de punch ou si le jeu rame.
- **Le joueur occasionnel** : veut lancer une partie en moins d'une minute sans installation ni inscription obligatoire ; abandonne si un formulaire, un téléchargement ou l'attente d'autres humains le bloque.

### Ce qui n'est pas négociable

- Les 16 consultants scientifiques d'origine (Roland, Loïc, David, Thibault, Henry, Romain, Théo, Franck, Aurélien, Lucien, Joffrey, Yacine, Djilani, Médéric, Guillaume, Patrice) conservent leurs noms, postes, slogans, biographies et domaines.
- Chaque scientifique (d'origine ou personnalisé) dispose du même budget de points de caractéristiques : aucun personnage n'est intrinsèquement « pay-to-win » ou supérieur à un autre ; la répartition libre et les power-ups font la différence.
- Aucune donnée personnelle n'est collectée : un compte se crée uniquement avec un pseudo et un mot de passe chiffré, supprimable à tout moment ; le jeu solo contre les bots reste jouable sans compte.
- Le jeu est bilingue français et anglais, avec le français par défaut, et les commandes affichées reflètent toujours les touches réelles du joueur (AZERTY, QWERTY, réaffectations ou manette).
- L'ambiance visuelle reste « labo néon futuriste » (fond sombre, accents cyan / magenta / citron vert, rendu 3D cartoon néon lisible et fluide sur un portable ordinaire).
- Le serveur fait autorité en ligne et le produit est prêt pour un déploiement en production (de type Hostinger Cloud / VPS / Docker) avec contrôles de santé, sauvegardes et sécurité.

### Ce que le produit ne sera jamais

- Une application mobile native (le jeu vit dans le navigateur).
- Un jeu avec achats intégrés, monnaie virtuelle ou publicité.
- Un outil qui collecte des adresses e-mail, noms réels ou données personnelles.
- Un jeu de simulation austère dépourvu d'humour scientifique et de power-ups.

### Comment saura-t-on que c'est réussi

R1. Un nouveau venu lance une partie (contre des bots) en moins d'une minute après son arrivée sur le site, sans créer de compte.
R2. Deux amis sur deux ordinateurs différents jouent ensemble (Labo Tactique ou Arène) via un simple code de salon, les places vides étant comblées par des bots qui s'effacent dès qu'un humain rejoint.
R3. Dans l'Arène 3D, le jeu reste fluide sur un ordinateur portable ordinaire, les commandes sont immédiatement comprises grâce au tutoriel de touches et à l'affichage interactif en cours de jeu, et les techniques de dribbles produisent des animations et effets distincts.
R4. Un joueur peut créer un ou plusieurs scientifiques personnalisés (identité, apparence 3D, caractéristiques au budget équitable, 2 power-ups) en plus des 16 consultants existants, et les jouer sur le terrain.
R5. L'application est prête pour la production et déployable (build propre, tests et vérifications verts, sécurité HTTP/WebSocket, sauvegardes, documentation de déploiement).

### Comment arbitrer

Ordre de priorité lorsque deux qualités s'opposent :
1. Fiabilité et jouabilité fluide (zéro blocage, zéro crash, serveur autoritaire).
2. Lisibilité et prise en main immédiate (commandes claires, retours visuels nets, humour scientifique préservé).
3. Qualité visuelle et sensations de jeu (animations poussées, effets néon, rendu soigné).
4. Richesse des modes et personnalisation (personnages custom, gestes techniques, rejouabilité).
5. Simplicité d'exploitation et d'hébergement (un seul service, sans dépendance lourde).

### Décisions déjà prises

- D1. Répartition libre des caractéristiques → chaque scientifique a le même budget de points (le profil d'origine reste le profil par défaut) → équité totale et personnalisation tactique.
- D2. Fautes dans les deux modes → coups francs et penaltys, jamais de cartons → rythme arcade dynamique sans expulsion frustrante.
- D3. Caméra 3D de l'Arène → caméra traversante d'origine (derrière les buts et à travers les parois) avec secousses désactivables → lisibilité constante de l'action.
- D4. Personnages personnalisés → créables en plus des 16 consultants existants, jamais en remplacement → respect de l'engagement sur les 16 personnages d'origine tout en ouvrant la créativité du joueur.
- D5. Contrôles → jamais de touches figées dans les textes ; tutoriel interactif et affichage en direct adaptés à la disposition clavier ou à la manette du joueur → prise en main immédiate sur AZERTY comme QWERTY.

### Ce que le PO garde pour lui

La mise en ligne réelle sur l'hébergement de production (Hostinger / VPS), la validation visuelle finale sur son poste (recette PO), ainsi que les actions réservées (dépenses, publication publique, suppression définitive de données de production, engagements).

### Ce que seul un humain peut juger

Le ressenti manette / clavier sur la durée, la qualité sonore réelle sur haut-parleurs, la fluidité sur le poste personnel du PO et la recette visuelle finale en production.
<!-- FONDATIONS:FIN -->

## Partie B · Vision vivante (l'agent PO l'enrichit, vous pouvez intervenir)

Cette partie grandit à chaque cycle. Elle ne peut pas contredire la partie A. Chaque évolution est tracée dans le journal.

### Les parcours attendus

P1. Découverte express : un visiteur arrive sur Pro Scientific Soccer en français, lance immédiatement une partie solo d'Arène ou de Labo Tactique contre les bots en moins d'une minute, sans compte.
P2. Match d'Arène 3D et prise en main : le joueur suit le tutoriel interactif de touches (ou voit l'affichage interactif des touches qui s'allument en direct pendant le match), réalise des passes, tirs chargés, tacles, power-ups et différentes techniques de dribbles (crochet, feinte, roulette, passement de jambes, petit pont, elastico, arc-en-ciel, feinte de frappe, appui mural) avec des animations 3D distinctes et lisibles.
P3. Création d'un scientifique personnalisé : le joueur ouvre le mode Créateur, définit son nom, domaine, poste, slogan, apparence 3D complète, répartition de caractéristiques équilibrée et 2 power-ups, enregistre son personnage et le joue dans l'Arène (et le retrouve dans la liste des scientifiques).
P4. Partie en ligne entre amis : deux joueurs se connectent (ou jouent en invité), créent un salon privé, partagent le code à 6 caractères, jouent un match Manager 1v1 ou Arène 5v5 (bots en complément) et peuvent enchaîner sur une revanche.
P5. Mode Manager et Carrière : le joueur crée son club, participe à la draft ou au Championnat du Labo (saison solo), pilote les stratégies et power-ups en vue tactique 2D ou stade 3D, puis consulte le rapport complet d'après-match.
P6. Compte et mise en production : un joueur crée un compte (pseudo + mot de passe), retrouve sa progression et ses créations, peut supprimer son compte ; l'exploitant vérifie la santé (`/api/health`), les sauvegardes et déploie sereinement via Node ou Docker.

### Les grandes fonctions

- **Le Labo Tactique (Manager 1v1)** : création de club, draft en serpentin, 4 formations, 6 stratégies scientifiques, matrice tactique, synergies de labo, causeries de mi-temps, vue 2D et stade 3D multi-caméras, rapport d'après-match, Championnat du Labo.
- **L'Arène (Action 5v5 en 3D)** : vue 3e personne dans une arène vitrée sans arrêt de jeu, bots intelligents de complément, changement de joueur, coups francs et penaltys, 4 power-ups par scientifique (2 emportés), gestes techniques variés avec animations 3D poussées, tutoriel interactif de touches et affichage temps réel des touches contextuelles.
- **Vestiaire & Créateur de personnage** : personnalisation RPG 3D des 16 consultants + mode dédié pour créer ses propres scientifiques personnalisés (apparence, stats équilibrées, 2 power-ups au choix) jouables en match.
- **Progression & Plateforme** : grades académiques, classements, publications (succès), comptes sans données personnelles, bilingue FR/EN, prêt pour la production (compression, sécurité HTTP/WS, sauvegardes quotidiennes, Docker / Hostinger).

### L'expérience et le ton

Ton ludique, complice et plein de clins d'œil scientifiques ; français par défaut, anglais complet ; interface néon sombre lisible et contrastée ; animations fluides et retours visuels clairs (mode effets réduits disponible).

### Hypothèses de l'agent PO

Aucune pour le moment.

### Pistes retenues pour la suite

- Tournois et séries entre amis (Manager / Arène).
- Mode PWA hors ligne installable.
- Progression RPG horizontale des scientifiques et nouveaux domaines scientifiques.
- Temps forts d'après-match et cartes de résumé partageables.

## Journal des évolutions

Ajouté par l'outil à chaque révision, ne pas modifier à la main.

<!-- JOURNAL -->
- Révision 1 · 2026-12-03 · PO · Fondations acceptées par Guillaume
