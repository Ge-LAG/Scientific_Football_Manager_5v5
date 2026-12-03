# Revue indépendante — Lot v4.1 (T-007, T-008, T-010, T-011 + micro-finitions)

- **Relecteur** : `reviewer-v41`
- **Commits examinés** : `49850d5` (fonctionnalités + micro-finitions), `a140c5c` (alignement test 413 `PATCH /api/me` à 85 Kio), `cfc2763` (positionnement `.live-keys` au-dessus de `.hud-team`) et `58cdee9` (`scale(0.86)` sur `.live-keys` sous `1380px`)
- **Verdict** : **PASS** (`R1:held R2:held R3:held R5:held P4:held`)

---

## 1. T-007 — But en or & tirs au but
Fichiers revus : `shared/action/sim.js`, `shared/rooms/arenaRoom.js`, `src/pages/arena/ArenaHub.jsx`, `src/pages/arena/ArenaGame.jsx`, `src/three/arenaView.js`.

- **Aucune régression sur le comportement par défaut** : `ArenaSim` et `ArenaRoom` conservent `tiebreak = "draw"` par défaut (et le mode entraînement force `"draw"`). En cas de score différent ou de `tiebreak === "draw"`, `handleFullTime()` termine immédiatement le match.
- **But en or déterministe** : à l'égalité en fin de temps réglementaire avec `tiebreak === "golden"`, passage propre en `half = 3`, `goldenGoal = true`, `overtimeLimit = playClock + 120`, réinitialisation de l'endurance/états, événement `OVERTIME`, coup d'envoi. Dès qu'un but est marqué (`goal()` fixe `goldenWinner`), la célébration se termine sur `finish()` sans rebasculer vers les tirs au but même en temps additionnel. Si les 120 s s'écoulent sans but, bascule vers `runShootout()`.
- **Séance de tirs au but déterministe** : `runShootout()` utilise exclusivement `this.rng()` (PRNG semé de la simulation), trie les tireurs (joueurs de champ par `Finition + Sang-froid`, gardiens en dernier), borne la probabilité dans `[0.45, 0.92]`, applique correctement l'arrêt anticipé sur les 5 tirs réglementaires puis la mort subite (bornée à 20 tours pour garantir la terminaison).
- **UI / HUD** : sélecteur `draw / golden / penalties` dans `ArenaHub.jsx`, exposition `gg` / `so` dans `arenaView.js`, calcul de `winTeam` prenant en compte `end.shootout.winner` dans `EndScreen`, affichage du badge But en or et du détail des tirs au but (`●`/`○`).

## 2. T-008 — Séries BO3 & tournois 4/8 équipes
Fichiers revus : `shared/tournament.js`, `src/pages/TournamentPage.jsx`, `src/App.jsx`, `src/ui/nav.js`, `src/pages/legal/texts.js`.

- **Sanitization** : `clean()` supprime les caractères de contrôle (`\u0000-\u001f`, `\u007f`) ainsi que `<` et `>`, applique `trim()` et borne la longueur (24 car. par équipe, 36 car. pour le nom du tournoi), avec repli sur les valeurs par défaut.
- **Propagation du bracket** : BO3 (premier à 2 victoires) et coupes 4/8 équipes (2 ou 3 tours) propagent le vainqueur au tour suivant et réinitialisent le match aval immédiat en cas de modification. Stockage local borné à 12 tournois dans `ll.tournaments` avec gestion d'erreur quota.
- **RGPD & Navigation** : clé `ll.tournaments` documentée en FR et EN dans `src/pages/legal/texts.js`. `NAV.length === 9` strictement préservé dans `src/ui/nav.js` ; route `/tournaments` lazy-loadée dans `src/App.jsx`, titrée dans `routeTitle()`, déclarée dans `SAME_PAGE` et accessible depuis `ArenaHub.jsx`.

## 3. T-010 — Temps forts & carte PNG partageable
Fichiers revus : `src/ui/MatchShareCard.jsx`, `shared/rooms/arenaRoom.js`, `src/pages/arena/ArenaGame.jsx`.

- **Temps forts bornés** : filtrage serveur (`GOAL`, `SAVE`, `POST`, `OVERTIME`, `SHOOTOUT`, `SKILL` avec `beat >= 0`) tronqué aux 10 derniers événements dans `arenaRoom.js`, plafonné à 6 dans `MatchHighlights` et à 4 sur la carte PNG.
- **Rendu Canvas PNG sûr** : utilisation exclusive de l'API Canvas 2D (`fillText`, dégradés, rectangles), sans HTML injecté, sans SVG ni ressources externes (aucun risque XSS ni erreur CORS `tainted canvas`), avec garde `if (!g) return null` et clés i18n `evtype.OVERTIME` / `evtype.SHOOTOUT` bien présentes en FR et EN.

## 4. T-011 — PWA hors ligne (Service Worker)
Fichiers revus : `public/sw.js`, `src/main.jsx`.

- **Exclusions strictes** : seuls les `GET` même origine sont interceptés ; `/api/` et `/ws` retournent immédiatement sans jamais être mis en cache. Seules les réponses `res.ok && res.status === 200` sont stockées. Nettoyage des anciens caches à l'activation (`activate`).
- **Enregistrement non bloquant en production** : dans `src/main.jsx`, `serviceWorker.register("/sw.js")` est strictement conditionné à `import.meta.env.PROD`, différé sur `window.addEventListener("load", ...)` et protégé par `.catch(() => {})`.

## 5. Micro-finitions & vérifications
- `server/api.js` : `ME_BODY_LIMIT = 80 * 1024` cohérent avec l'ajout de `customChars` (20 Kio) ; `tests/platform-api.test.js` aligné à 85 Kio dans `a140c5c`.
- `src/styles.css` : média-requête `@media (max-width: 1380px)` compactant `.live-keys` (`scale(0.86)` avec `transform-origin: center bottom` en `58cdee9`) et masquant `.live-dpad`, et `cfc2763` repositionnant `.live-keys` au-dessus de `.hud-team` (`bottom: max(78px, calc(var(--safe-b) + 74px))`, `max-width: calc(100vw - 360px)`), garantissant 0 chevauchement avec `.hud-me` / `.hud-team` en 1280×720.
- `src/three/visual/avatar/materials.js` : commentaire d'en-tête mis à jour pour le rendu PBR stylisé 64 paliers.
- **Tests exécutés** : `node --test tests/v4-features.test.js tests/platform-api.test.js` → **13/13 PASS**.

## 6. Remarques mineures non bloquantes (pistes futures)
1. **Coupe à 8 équipes (`shared/tournament.js`)** : si un quart de finale (`r=0`) est modifié *après* que la finale (`r=2`) a déjà été saisie, la demi-finale aval est bien réinitialisée mais pas la finale (`r=2`) tant que la demi-finale n'est pas revalidée. Une boucle de réinitialisation en cascade sur tous les tours aval rendrait l'édition rétroactive encore plus robuste.
2. **Carte PNG (`MatchShareCard.jsx`)** : `glow()` concatène `hex + "55"` en supposant un format `#RRGGBB` (toujours vrai avec les couleurs d'équipes actuelles) ; un garde ou fallback `#00F0FF` sur regex 6 hex renforcerait la résilience.
