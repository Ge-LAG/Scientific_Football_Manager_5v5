# Mission Pro Scientific Soccer — note de reprise (pause du 20/10/2026)

Mise en pause propre demandée par Guillaume le 20/10/2026. Tout le travail est commité (rien ne traîne dans les
copies de travail), aucun serveur ni navigateur de test ne tourne, rien n'est poussé.

## 1. Cadre (inchangé)

- Mission confiée le 19/10/2026 sur la branche `sprint-8` (jamais `main`) : décisions de Guillaume dans
  [D-002](../../records/D-002.html), arbitrages pris par délégation dans [D-003](../../records/D-003.html).
- Règles : un commit par lot sur `sprint-8`, **sans push** (Guillaume relit, pousse et fusionne) ; progression RPG
  horizontale seulement ; aucune carte ; 16 scientifiques d'origine intacts ; identifiants de compatibilité conservés
  (`ll.*`, `__ll3d`, `__llGame`, `__llLocal`, `__llAudio`, `data/lableague.json`).
- Plan des vagues : section « Mission Pro Scientific Soccer » de la [feuille de route](../../docs/roadmap.html).

## 2. Où en est-on

### Sur `sprint-8` (fusionné)
| Commit | Contenu |
|---|---|
| `05fae38` | fiches W-055…W-064, D-003, feuille de route |
| `bc893c4` | W-061 marque et logo |
| `6325b4c` | W-060 contrôles (gestes, manette, souris, clavier) |
| `de28398` | W-055 + W-056 matchs Manager sur le moteur de l'Arène, IA v2 |
| `dc14875` | W-057 rendu premium (public, stade, animations) |
| `2ee265a` | W-058 + W-041 + W-059 audio, commentaire, voix |
| `9c16ba7` | preuves et statut review des lots de la vague 1 |
| (ce commit) | archive de reprise `.method/evidence/mission-pss/` |

À `2ee265a` : `npm test` 626/626, `npm run build` vert, `scripts/smoke-browser.mjs` 8/8 étapes.

### Branches de lot à reprendre
| Branche | Tête | État | Reste à faire |
|---|---|---|---|
| `lot/brand` | `f00540c` | 2 commits **non fusionnés** après `5455da9` (affinages du logo, correctifs de revue finale ; 38 fichiers) | relire puis fusionner sur sprint-8 (squash `5455da9..lot/brand`), tests + build |
| `lot/controls` | `954b218` | 2 commits **non fusionnés** après `8649d07` (smoke-input fiabilisé, menu fermé au clic ; 11 fichiers) | idem (`8649d07..lot/controls`) |
| `lot/platform` | `8a616b5` | **W-064 terminé** (revue + correctifs ; ci-local vert : 759/759 tests, smokes légal/navigateur/en ligne) | fusionner (squash) ; rapport final : `rapports/vague2/platform_correctifs.md` |
| `lot/integ` | `2f285fb` | étapes 1–4 faites (audio unique, voix/bulles/lip-sync, marque 3D, W-050, Manager 3D, vérif. 663/663) ; revue faite (2 moyens, 9 faibles : `rapports/vague2/integ_revue.md`) ; **étape correctifs interrompue** (commit WIP) | terminer les correctifs de la revue (en partant du WIP), rapport final, fusionner |
| `lot/ui` | `b2d8983` | étapes 1–3 faites (système de design + polices auto-hébergées, navigation/accueil « Jouer maintenant »/match instantané/ScoreBug, cartes de scientifiques, W-049, W-052) ; **étape 4 interrompue** (commit WIP : W-045, W-044, correctifs UX, sons d'interface) | terminer l'étape 4, puis vérification (captures 4 tailles, débordements, smokes), revue, correctifs, fusionner |
| `lot/engine`, `lot/render`, `lot/audio` | — | entièrement fusionnés | rien (branches gardées pour l'historique) |

Copies de travail encore présentes : `C:/Users/gllme/0-DEV/pss-wt/integ`, `ui`, `platform` (chacune avec une
jonction `node_modules` vers le dépôt principal). **Pour en supprimer une : d'abord `cmd /c rmdir <copie>\node_modules`
(retire la jonction seule), ensuite `git worktree remove --force <copie>`** — sinon le contenu de `node_modules` du
dépôt principal peut être effacé.

## 3. Procédure de reprise

1. `python3.11 .method/tools/method.py context`, lire cette note, `git log --oneline -10`, `git worktree list`.
2. Fusionner les rattrapages de la vague 1 : `lot/brand` puis `lot/controls` (squash, un commit chacun), `npm test`,
   `npm run build`.
3. Fusionner `lot/platform` (W-064, terminé).
4. Relancer la fin de la vague 2 : script `workflows/pss-vague-2-*.js` comme modèle (un nouveau workflow est
   nécessaire, la reprise par identifiant ne marche que dans la même session) — `integ` : seulement l'étape
   « correctifs » avec les constats de `rapports/vague2/integ_revue.md` ; `ui` : étapes 4 (reprendre le WIP) à 7.
   Cahiers des charges : `specs/wave1.md` (règles communes) et `specs/wave2.md` ; cartes du code : `cartes/`.
5. Fusionner `integ` puis `ui` ; conflits attendus sur `src/three/arenaView.js`, `src/pages/arena/ArenaGame.jsx`,
   `src/pages/manager/MatchView.jsx`, `src/i18n/*.js`, `src/styles.css` (garder les deux côtés).
6. Vague 3 : W-053 (prolongation/tirs au but) → W-048 (séries) → W-047 (tournoi, D-003), W-054, W-051, W-040, W-042,
   W-063 (RPG horizontal) puis W-046 (invités), W-043 (PWA, en dernier).
7. Vague 4 : test exploratoire joueur, correctifs, audit (AC-009), passe d'équilibrage tactique, documentation de
   mise en production (base : `docs/PRODUCTION.md` du lot platform).

## 4. Points de vigilance techniques

- **Verrou de calibrage tactique** : tout changement de comportement dans `shared/action/sim.js`, `bot.js`, `ai/*` ou
  `tactics.js` impose d'incrémenter `TACTICS_VERSION` puis `node scripts/calibrate-tactics.mjs --n 160 --nf 48
  --workers 6 --write` (~5 min) et `--estimator --n 360 --write` (~25 s), sinon `tests/tactics-matrix.test.js` échoue.
- **Audio** : un seul moteur (`src/audio/engine.js`), jamais dans le paquet initial (`scripts/smoke-audio.mjs`).
- **Ports** : 8787 réservé à la recette, 8791 serveur de test (`scripts/test-server.mjs`), 8792–8796 pour les lots.
- **Quota** : la vague 1 a été interrompue une fois par la limite hebdomadaire d'utilisation ; découper les vagues.
- Commits « WIP (interrompu) » = travail partiel d'une étape : à relire et terminer, jamais à considérer comme fini.

## 5. Actions qui reviennent à Guillaume

- Écouter les 3 enregistrements de foule mis de côté (`src/audio/assets-held/`, stade de St. Pauli, CC0) et dire s'ils
  peuvent être réintégrés (procédure dans `LICENCES.md`).
- Confirmer le minutage du ralenti des buts (célébration en direct d'abord, ralenti ensuite).
- Tester avec une vraie manette (Xbox/PlayStation), un vrai GPU et une tablette.
- Note d'équilibrage : « pressing » est égal ou meilleur qu'« attaque » contre tous les adversaires (seuils respectés).
- En fin de mission : relire, pousser, fusionner sur `main` ; recette UAT-001 ; déploiement (voir `docs/PRODUCTION.md`
  sur la branche `lot/platform` tant qu'elle n'est pas fusionnée).

## 6. Contenu de cette archive

- `cartes/` : cartographie du code avant la vague 1 (8 sous-systèmes, preuves fichier:ligne).
- `specs/` : cahiers des charges des vagues 1 et 2, conception du moteur unifié, guide d'intégration audio.
- `rapports/vague1/`, `rapports/vague2/` : rapports des agents (étapes, revues, rapports finaux).
- `workflows/` : scripts d'orchestration utilisés (cartographie, vague 1, vague 2).
