# Rapport de test d'usage — T-002

- **Ticket** : T-002 — Adapter la CI, les scripts et les consignes qui appellent encore les commandes de l'ancienne méthode
- **Commit évalué** : `25c716b` (`25c716bb6fb120a99b9a79b10dfe3fc358b7b6da`)
- **Testeur** : `tester-t002` (modèle : `antigravity`)
- **Date** : 2026-12-03
- **Verdict** : **PASS**

## Critères vérifiés

- **A1** : Aucun fichier suivi hors `.method/archive` (et hors historique d'évidence/tests internes du kit) n'appelle une commande absente de l'outil METHOD V9.
- **A2** : Les vérifications du projet passent sur le commit `25c716b`.

## Commandes exécutées et sorties observées

### 1. Validation directe de l'état METHOD V9

```bash
python3 .method/tools/method.py validate
```

- **Code de sortie** : `0`
- **Sortie** :
  ```text
  State is sound.
  ```

### 2. Vérification CI locale — étape `method`

```bash
node scripts/ci-local.mjs --only method --smoke none
```

- **Code de sortie** : `0`
- **Sortie** :
  ```text
  ci-local — method
  journaux et captures : /home/antigravity/Ge-LAG/Scientific_Football_Manager_5v5/smoke-out/ci-20261203-102716
  étapes non demandées : test, build, server, http, smoke
  ▶ méthode (validate)…
  ✔ méthode (validate) — State is sound. (Python 3.12) (1 s)

  Bilan :
    ✔ méthode (validate)                 1 s
    ℹ pages légales : brouillon — 17 élément(s) à fournir par le PO dans src/pages/legal/identity.js (docs/PRODUCTION.md)

  VERT : tout est passé en 1 s.
  ```

### 3. Vérification CI locale — étape `http` (serveur jetable, `/api/health`, en-têtes, Brotli, WS)

Premier essai avant build (`dist/version.json` absent sur le poste de travail) :

```bash
node scripts/ci-local.mjs --only http --smoke none
```

- **Code de sortie** : `1`
- **Sortie** :
  ```text
  ✖ serveur de test — aucun build (dist/version.json absent) : lancez l'étape build (0 s)
  ```
  Comportement attendu : garde-fou propre indiquant de lancer l'étape `build`.

Exécution avec build préalable (`--only build,http --smoke none`) :

```bash
node scripts/ci-local.mjs --only build,http --smoke none
```

- **Code de sortie** : `0`
- **Sortie** :
  ```text
  ci-local — build → server → http
  journaux et captures : /home/antigravity/Ge-LAG/Scientific_Football_Manager_5v5/smoke-out/ci-20261203-102724
  étapes non demandées : test, method, smoke
  ▶ build (npm run build)…
  ✔ build (npm run build) — dist/ prêt — version 4.0.0 (25c716bb6f), protocole 2 (13 s)
  ▶ serveur de test…
  ✔ serveur de test — http://localhost:39187 — vrai point d'entrée server/index.js, données jetables (/tmp/pss-ci-mlyNHT) (1 s)
  ▶ vérifications HTTP et WebSocket…
  ✔ vérifications HTTP et WebSocket — 7 vérifications : en-têtes, santé, conservation, brotli, 404 assets, 404 API, WebSocket (0 s)

  VERT : tout est passé en 14 s.
  ```

Ré-exécution de la commande isolée une fois `dist/` présent :

```bash
node scripts/ci-local.mjs --only http --smoke none
```

- **Code de sortie** : `0`
- **Sortie** :
  ```text
  ci-local — server → http
  journaux et captures : /home/antigravity/Ge-LAG/Scientific_Football_Manager_5v5/smoke-out/ci-20261203-102804
  étapes non demandées : test, build, method, smoke
  ▶ serveur de test…
  ✔ serveur de test — http://localhost:40173 — vrai point d'entrée server/index.js, données jetables (/tmp/pss-ci-k5v9oY) (1 s)
  ▶ vérifications HTTP et WebSocket…
  ✔ vérifications HTTP et WebSocket — 7 vérifications : en-têtes, santé, conservation, brotli, 404 assets, 404 API, WebSocket (0 s)

  VERT : tout est passé en 1 s.
  ```

### 4. Vérifications complémentaires (A1 & tests plateforme)

- Recherche des appels `method.py` dans les fichiers suivis du projet :
  ```bash
  git grep -n "method\.py" -- ':!.method/archive' ':!.method/tools' ':!.method/START.md' ':!.method/guides' ':!.method/tests' ':!.method/evidence'
  ```
  Tous les appels actifs (`.github/workflows/ci.yml`, `.method/gates.json`, `.method/harnesses.json`, `.method/project.json`, `AGENTS.md`, `CLAUDE.md`, `docs/PRODUCTION.md`, `scripts/ci-local.mjs`, `tests/platform-ci.test.js`) utilisent uniquement des commandes V9 valides (`validate`, `next`).
- Exécution des 3 suites de tests modifiées par `25c716b` :
  ```bash
  node --test tests/platform-ci.test.js tests/platform-hardening.test.js tests/platform-production.test.js
  ```
  - **Code de sortie** : `0` (`39/39` tests réussis, `0` échec).

## Conclusion

Toutes les commandes documentées et vérifications opérateur passent sans erreur sur le commit `25c716b`. Verdict : **pass**.
