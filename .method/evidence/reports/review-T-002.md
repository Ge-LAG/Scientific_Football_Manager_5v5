# Revue indépendante — T-002

- **Ticket** : `T-002` — Adapter la CI, les scripts et les consignes qui appellent encore les commandes de l’ancienne méthode
- **Commit revu** : `25c716b` (`chore(method): adapter CI, ci-local, tests et PRODUCTION.md à METHOD V9 (T-002)`)
- **Relecteur** : `reviewer-t002` (modèle : `antigravity`)
- **Date** : 2026-12-03
- **Verdict** : **PASS**

## Synthèse du diff (`git show 25c716b`)

6 fichiers modifiés (24 ajouts, 99 suppressions) :

1. `.github/workflows/ci.yml` : remplacement de `python .method/tools/method.py validate --project-ready` par `python .method/tools/method.py validate` et mise à jour du commentaire d'en-tête (V6 → V9).
2. `scripts/ci-local.mjs` :
   - appel officiel mis à jour vers `method.py validate` avec `-B` (aucun `__pycache__`) ;
   - suppression du mécanisme de repli V8 (`METHOD_SAME_CONTENT` / `METHOD_FALLBACK_BROKEN`) qui dépendait de `scan()`, `main()` et `index.json` de l'ancien outil ;
   - libellé `LABELS.method` mis à jour et option `--strict-method` conservée en compatibilité (no-op documenté).
3. `docs/PRODUCTION.md` : mise à jour de l'étape `method` (commande `validate` et fichiers d'état V9) et redirection des 3 liens archivés (`TD-004.html`, `TD-005.html`, `UAT-001.html`) vers `.method/archive/v8.0.0-2026-11-27/records/`.
4. `tests/platform-ci.test.js` : adaptation du test `validateMethod` au contrat V9 (`validate` avec `-B`, succès, échec sans contournement).
5. `tests/platform-hardening.test.js` : adaptation du test d'intégration Python réel (vérifie l'échec franc sur état invalide et l'absence de création de `__pycache__` dans `.method/tools`).
6. `tests/platform-production.test.js` : retrait de `--project-ready` de la liste d'exception des options de la section 3 de `docs/PRODUCTION.md` (resserrement du contrôle).

## Vérification des critères

### Critère A1 — Aucune commande V8 obsolète hors `.method/archive`
- Balayage `rg` sur l'ensemble des fichiers suivis par Git hors `.method/archive/`, `.method/docs/`, `.method/tools/`, `.method/tests/` et `.method/evidence/`.
- Seules subsistent les commandes V9 valides (`method.py validate` et `method.py next`) dans `.github/workflows/ci.yml`, `scripts/ci-local.mjs`, `docs/PRODUCTION.md`, `AGENTS.md`, `CLAUDE.md`, `tests/platform-ci.test.js`, `.method/START.md`, `.method/harnesses.json`, `.method/project.json` et `.method/gates.json`.
- Aucune occurrence résiduelle de `--project-ready`, `METHOD_SAME_CONTENT`, `METHOD_FALLBACK_BROKEN`, `START.html`, `reindex`, `po ask`, `fingerprint`, `context`, `health` ou autre commande V8 supprimée.
- **Statut A1** : conforme.

### Règle 3 — Non-affaiblissement des tests
- Les assertions supprimées dans `tests/platform-ci.test.js` et `tests/platform-hardening.test.js` portaient exclusivement sur le repli V8 (`METHOD_SAME_CONTENT`) supprimé car sans objet en V9 (absence d'index mtime).
- Les invariants de sécurité et de fiabilité sont conservés : commande officielle exacte avec `-B`, absence de `__pycache__` vérifiée sur un vrai sous-processus Python, échec franc sans faux vert ni contournement.
- `tests/platform-production.test.js` est renforcé par la suppression de l'exception `--project-ready`.
- **Statut Règle 3** : conforme.

### Critère A2 — Vérifications sur le commit `25c716b`
- `python3 .method/tools/method.py validate` → `State is sound.` (code 0).
- `node --test tests/platform-ci.test.js tests/platform-hardening.test.js tests/platform-production.test.js` → 39/39 tests réussis (0 échec, 0 ignoré).
- `node scripts/ci-local.mjs --only method` → VERT (`State is sound.`, Python 3.12).
- **Statut A2** : conforme (suite complète et build vérifiés par ailleurs par le rôle testeur / portes `.method/gates.json`).

## Remarque mineure (non bloquante)
- Dans `scripts/ci-local.mjs` ligne 367, `handlers.method()` transmet encore `strict: o.strictMethod` à `validateMethod({ python, run, root = ROOT })`, qui l'ignore sans effet. Sans impact fonctionnel.
