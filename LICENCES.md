# Licences des ressources tierces

Ce registre lisible accompagne le registre machine `src/audio/assets/CREDITS.json` (fichier par fichier : page
source, auteur, licence, date, empreinte SHA-256 du fichier téléchargé, traitement appliqué). Un test
(`tests/audio-assets.test.js`) échoue si un son du jeu n'y figure pas avec une licence CC0, ou s'il manque ici.

## Audio — CC0 1.0 uniquement

Politique : seuls les sons dont la page source indique **CC0 / Creative Commons 0** au moment du téléchargement
sont acceptés (packs Kenney.nl, pages freesound.org « Creative Commons 0 », pages OpenGameArt.org dont la seule
licence est CC0). Licence : [CC0 1.0 Universel](https://creativecommons.org/publicdomain/zero/1.0/) — aucune
attribution n'est exigée ; elle est conservée par traçabilité (TD-005). Sont exclus par principe : Pixabay
(licence propre), les paquets Sonniss GDC (libres de droits mais pas CC0), BBC Sound Effects (RemArc), et tout
extrait d'enregistrement de stade où l'on **entend** une annonce au micro, un nom de club ou un chant à mélodie
reconnaissable.

### Enregistrements de stade réels : RETENUS hors du jeu jusqu'à l'écoute du PO

**État au 2026-10-20 : ces trois fichiers ne sont PAS publiés.** Ils sont rangés dans `src/audio/assets-held/`
(dossier que le jeu n'empaquette pas), leurs crédits sont sous « held » dans `CREDITS.json` et leurs entrées dans
`HELD` de `src/audio/manifest.js` ; le lit de foule L1 et la clameur du but sont joués par la synthèse procédurale
(`crowd.js`, `synth.js`). Un test (`tests/audio-assets.test.js`) vérifie qu'aucun n'est empaqueté. Après écoute
favorable du PO : déplacer les fichiers dans `src/audio/assets/`, remettre les deux entrées de `HELD` dans
`SAMPLES` et leurs crédits de « held » vers « ids » (`scripts/audio-build.mjs` : retirer `held: true`).

Le lit de foule prévu pour tout le match (`crowd/bed_1.mp3`, boucle de 16 s, extrait 200–217,5 s) et les deux
clameurs de but (`crowd/roar_1.mp3`, `crowd/roar_2.mp3`) viennent d'enregistrements réalisés au **Millerntor, stade
du FC St. Pauli** (Hambourg), série « Sound Of Sankt Pauli » publiée en CC0 par itmightgetloud (pages 829456 et
829453 ci-dessous ; licence relue le 2026-10-20). Le nom du club figure dans les titres des pages ; la règle
ci-dessus porte sur ce qu'on entend dans l'extrait retenu.

Contrôle objectif fait le 2026-10-20 (aucune écoute possible par l'agent ; `node scripts/audio-screen.mjs`) : force de périodicité (autocorrélation
normalisée, fondamentale 90–500 Hz, signal filtré 80–1 500 Hz, fenêtres de 0,5 s) — un chant à l'unisson ou une
voix amplifiée est périodique, un brouhaha ne l'est pas. Médiane / maximum : `bed_1` 0,20 / 0,32 ; `roar_1`
0,17 / 0,32 ; `roar_2` 0,20 / 0,36 ; enregistrement « Mood Waves » entier (243 s) : maximum 0,53 et aucune
fenêtre de 17,5 s au-dessus de 0,5 ; référence chantée (« huuu » de 60 000 supporters, `crowd/ooh_2.mp3`) : 0,68.
Sensibilité : une voyelle chantée mêlée au lit à -6 LU est détectée (0,46), à -12 LU elle ne l'est plus (0,31).
Conclusion : aucun chant ni annonce dans les ~9 LU du niveau du lit ; un chant lointain plus faible ne peut pas
être exclu sans écoute. **Écoute du PO requise avant toute publication** (d'où la mise à l'écart ci-dessus) ; si un
nom de club, une annonce ou une mélodie connue s'entend, changer l'extrait (paramètre `ss` dans
`scripts/audio-build.mjs`) ou abandonner la source — le lit procédural reste alors en place.

Téléchargements et lecture des pages de licence : 2026-10-19 (UTC) ; licence d'OpenGameArt « Midnight Drive »
relue le 2026-10-20. Traitement (découpe, boucle à fondu enchaîné, normalisation crête ou LUFS, MP3) :
`node scripts/audio-build.mjs --src <dossier des téléchargements>` (outil de développement, ffmpeg).
Chaque son garde un repli procédural (WebAudio, aucun fichier) : le jeu reste sonore si un fichier manque.

### Kenney.nl

| Œuvre | Auteur | Page source (licence lue) | Fichiers du jeu |
|---|---|---|---|
| Pack « Digital Audio » | Kenney (kenney.nl) | https://kenney.nl/assets/digital-audio | `pu/pass_1.mp3`, `pu/move_1.mp3`, `pu/team_1.mp3`, `pu/slow_1.mp3`, `pu/generic_1.mp3` |
| Pack « Impact Sounds » | Kenney (kenney.nl) | https://kenney.nl/assets/impact-sounds | `ball/glass_1.mp3`, `ball/glass_2.mp3`, `ball/glass_3.mp3`, `ball/post_2.mp3`, `keeper/punch_1.mp3`, `keeper/punch_2.mp3`, `body/thud_1.mp3`, `body/thud_2.mp3` |
| Pack « Interface Sounds » | Kenney (kenney.nl) | https://kenney.nl/assets/interface-sounds | `ui/click.mp3`, `ui/hover.mp3`, `ui/confirm.mp3`, `ui/back.mp3`, `ui/toggle.mp3`, `ui/error.mp3` |
| Pack « Music Jingles » | Kenney (kenney.nl) | https://kenney.nl/assets/music-jingles | `music/win.mp3`, `music/lose.mp3`, `music/draw.mp3`, `music/levelup.mp3` |
| Pack « Sci-Fi Sounds » | Kenney (kenney.nl) | https://kenney.nl/assets/sci-fi-sounds | `pu/shot_1.mp3`, `pu/shield_1.mp3`, `pu/shockwave_1.mp3` |

### freesound.org

| Œuvre | Auteur | Page source (licence lue) | Fichiers du jeu |
|---|---|---|---|
| hit - metallic - basketball hoop pipe 01.wav | Anthousai | https://freesound.org/people/Anthousai/sounds/406490/ | `ball/post_1.mp3` |
| Soccer Ball Kick | bittermelonheart | https://freesound.org/people/bittermelonheart/sounds/555042/ | `ball/kick_1.mp3` |
| Crowd yelling huuuuu (60k persons) during a soccer game in Brazil | felix.blume | https://freesound.org/people/felix.blume/sounds/612131/ | `crowd/ooh_2.mp3` |
| CRWDReac-SOCCER_Millerntor Stadium Crowd Reaction Excited 01 | itmightgetloud | https://freesound.org/people/itmightgetloud/sounds/829453/ | `crowd/roar_1.mp3`, `crowd/roar_2.mp3` — **retenus, non publiés** (`assets-held/`) |
| CRWDReac-SOCCER_Millerntor Stadium Crowd Reaction Mood Waves 01 | itmightgetloud | https://freesound.org/people/itmightgetloud/sounds/829456/ | `crowd/bed_1.mp3` — **retenu, non publié** (`assets-held/`) |
| crowd clap rhythmic.wav | johnnyguitar01 | https://freesound.org/people/johnnyguitar01/sounds/424793/ | `crowd/claps_1.mp3` |
| Catching a baseball glove | Luisa_Sanchez | https://freesound.org/people/Luisa_Sanchez/sounds/813394/ | `keeper/catch_2.mp3` |
| Soccer ball kick | Luisa_Sanchez | https://freesound.org/people/Luisa_Sanchez/sounds/813402/ | `ball/kick_2.mp3`, `ball/kick_3.mp3` |
| Soccer net | Luisa_Sanchez | https://freesound.org/people/Luisa_Sanchez/sounds/813410/ | `ball/net_2.mp3` |
| soccer net | Luisa_Sanchez | https://freesound.org/people/Luisa_Sanchez/sounds/816989/ | `ball/net_1.mp3` |
| Glove Catch 12 FF003.aif | martinimeniscus | https://freesound.org/people/martinimeniscus/sounds/164536/ | `keeper/catch_1.mp3` |
| AF Crowd Boo Hiss LOOP.wav | mglennsound | https://freesound.org/people/mglennsound/sounds/678538/ | `crowd/boo_1.mp3` |
| AF Crowd Cheer Clapping Natural Ending.wav | mglennsound | https://freesound.org/people/mglennsound/sounds/678543/ | `crowd/applause_1.mp3`, `crowd/applause_2.mp3` |
| AF Crowd Cheer LOOP .wav | mglennsound | https://freesound.org/people/mglennsound/sounds/678544/ | `crowd/excited_1.mp3` |
| AF Crowd Oof Wince 1.wav | mglennsound | https://freesound.org/people/mglennsound/sounds/678666/ | `crowd/aww_2.mp3` |
| crowd `oh - - disappointed.mp3 | mrrap4food | https://freesound.org/people/mrrap4food/sounds/619007/ | `crowd/aww_1.mp3` |
| Soccer Kick.wav | musita182 | https://freesound.org/people/musita182/sounds/261267/ | `ball/pass_2.mp3` |
| Ball Kick | Nicolas4677 | https://freesound.org/people/Nicolas4677/sounds/446639/ | `ball/pass_1.mp3` |
| Referee whistle sound.wav | Rosa-Orenes256 | https://freesound.org/people/Rosa-Orenes256/sounds/538422/ | `ref/whistle_3.mp3` |
| Soccer stadium Oehh.wav | Sandermotions | https://freesound.org/people/Sandermotions/sounds/494362/ | `crowd/ooh_1.mp3` |
| WHSTMisc_Crowd Whistling With Pitch Movement | ShangusBurger | https://freesound.org/people/ShangusBurger/sounds/764356/ | `crowd/whistles_1.mp3` |
| metal whistle.wav | strongbot | https://freesound.org/people/strongbot/sounds/568995/ | `ref/whistle_1.mp3`, `ref/whistle_2.mp3` |

### OpenGameArt.org

| Œuvre | Auteur | Page source (licence lue) | Fichiers du jeu |
|---|---|---|---|
| Midnight Drive | congusbongus | https://opengameart.org/content/midnight-drive | `music/menu.mp3` |

## Polices — SIL Open Font License 1.1 uniquement

Politique : les polices de l'interface sont **auto-hébergées** (fichiers WOFF2 dans `src/assets/fonts/`, publiés par
le build sous `/assets/` avec une empreinte dans le nom et servis par le jeu lui-même) ;
aucune requête n'est envoyée à Google Fonts ni à un autre service tiers (le pied de page promet « aucune donnée
personnelle collectée » : l'adresse IP des joueurs ne part plus vers un CDN). Seules des polices sous **SIL Open Font
License 1.1** ([texte](https://openfontlicense.org)) **sans « Reserved Font Name »** sont retenues, car les fichiers
publiés sont des versions modifiées (sous-ensembles, axes variables fixés) : l'OFL interdit de garder un nom réservé
sur une version modifiée. Le texte de licence de chaque famille est publié par le site
(`public/fonts/OFL-*.txt`, servi sous `/fonts/`) et les noms de copyright et de licence restent dans chaque fichier
(table `name`).
Registre machine : `public/fonts/CREDITS.json` (fichier par fichier : source, empreinte SHA-256 du fichier
téléchargé, axes, plage Unicode, taille) ; un test (`tests/ui-fonts.test.js`) vérifie fichiers, déclarations
`@font-face`, préchargement, licences et absence de tout domaine tiers.

| Police (rôle) | Auteurs | Copyright | Licence | Source (dépôt officiel Google Fonts, licence lue) |
|---|---|---|---|---|
| Unbounded (titres, scores des écrans de résultat) | NaN — The Unbounded Project Authors | Copyright 2022 The Unbounded Project Authors (https://github.com/googlefonts/unbounded) | OFL-1.1 | https://github.com/google/fonts/tree/main/ofl/unbounded |
| Saira Condensed (interface : navigation, boutons, surtitres) — instance de Saira, largeur 75 | Omnibus-Type — The Saira Project Authors | Copyright 2020 The Saira Project Authors (https://github.com/Omnibus-Type/Saira) | OFL-1.1 | https://github.com/google/fonts/tree/main/ofl/saira |
| Saira (chiffres tabulaires : HUD, chronos, notes) — instance de Saira, largeur 100 | Omnibus-Type — The Saira Project Authors | Copyright 2020 The Saira Project Authors (https://github.com/Omnibus-Type/Saira) | OFL-1.1 | https://github.com/google/fonts/tree/main/ofl/saira |
| Inter (texte courant) | Rasmus Andersson — The Inter Project Authors | Copyright 2020 The Inter Project Authors (https://github.com/rsms/inter) | OFL-1.1 | https://github.com/google/fonts/tree/main/ofl/inter |

Téléchargement et lecture des fichiers `OFL.txt` / `METADATA.pb` : 2026-10-20 (fichiers sources :
`Unbounded[wght].ttf` v1.701, `Saira[wdth,wght].ttf` v1.101, `Inter[opsz,wght].ttf` v4.001). Écartée : la
famille statique « Saira Condensed » du même dépôt (2016), dont la licence réserve le nom « Saira » — l'interface
utilise à la place une instance de la Saira variable de 2020, sans nom réservé.

Traitement (outil de développement, jamais exécuté par le jeu) : `scripts/build-fonts.py` (fontTools 4.55) —
instanciation des axes (Inter : taille optique 14, graisses 400–800 ; Saira : largeur 75 ou 100, graisses 400–800 ;
Unbounded : graisses 500–900), puis sous-ensembles WOFF2 « latin » (plages de Google Fonts + flèches, ▶ ● ★ ✓) et
« latin-ext », toutes fonctionnalités OpenType gardées (chiffres tabulaires `tnum`). Le navigateur ne télécharge que
les fichiers dont il affiche des caractères ; `inter-latin` et `saira-condensed-latin` sont préchargés
(`index.html`).

| Fichier | Famille | Sous-ensemble | Graisses | Caractères | Taille |
|---|---|---|---|---|---|
| `inter-latin.woff2` | Inter | latin | 400–800 | 319 | 52,2 Ko |
| `inter-latin-ext.woff2` | Inter | latin-ext | 400–800 | 725 | 62,2 Ko |
| `saira-condensed-latin.woff2` | Saira Condensed | latin | 400–800 | 238 | 42,5 Ko |
| `saira-condensed-latin-ext.woff2` | Saira Condensed | latin-ext | 400–800 | 269 | 26,8 Ko |
| `saira-latin.woff2` | Saira | latin | 400–800 | 238 | 43,0 Ko |
| `saira-latin-ext.woff2` | Saira | latin-ext | 400–800 | 269 | 27,1 Ko |
| `unbounded-latin.woff2` | Unbounded | latin | 500–900 | 270 | 50,2 Ko |
| `unbounded-latin-ext.woff2` | Unbounded | latin-ext | 500–900 | 579 | 91,8 Ko |
