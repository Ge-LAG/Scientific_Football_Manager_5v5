# Mise en production — Pro Scientific Soccer

> Version 4.0.0 (anciennement Lab League) · rédigé le 20/10/2026 dans le lot W-064 · pour Guillaume (PO) et
> l'exploitant du serveur. Les commandes pas à pas de chaque hébergement sont dans
> [`deploy/HOSTINGER.md`](../deploy/HOSTINGER.md) ; ce document les résume et dit **tout ce qui reste à faire avant
> l'ouverture**, en particulier les actions que seul le PO peut faire (section 12).

## Sommaire

1. [En bref](#1-en-bref)
2. [Architecture](#2-architecture)
3. [Porte de qualité avant chaque mise en ligne](#3-porte-de-qualité-avant-chaque-mise-en-ligne)
4. [Variables d'environnement](#4-variables-denvironnement)
5. [Déployer](#5-déployer)
6. [Mettre à jour, migrer, revenir en arrière](#6-mettre-à-jour-migrer-revenir-en-arrière)
7. [Sauvegardes et restauration](#7-sauvegardes-et-restauration)
8. [Supervision et journal](#8-supervision-et-journal)
9. [Capacité mesurée](#9-capacité-mesurée)
10. [Sécurité : liste de contrôle](#10-sécurité--liste-de-contrôle)
11. [Pages légales et données personnelles](#11-pages-légales-et-données-personnelles)
12. [Actions réservées au PO](#12-actions-réservées-au-po)
13. [Recette après la mise en ligne](#13-recette-après-la-mise-en-ligne)
14. [Ce qui a été vérifié, et ce qui ne l'a pas été](#14-ce-qui-a-été-vérifié-et-ce-qui-ne-la-pas-été)

## 1. En bref

- **Prêt côté code** : un seul processus Node.js sert le site, l'API et le temps réel ; version et protocole
  échangés à la connexion (bandeau « Nouvelle version — recharger ») ; santé détaillée (`/api/health`, 503 si les
  sauvegardes échouent) ; journal JSON sans secret ni adresse IP ; verrou du fichier de données ; écritures
  durables ; migrations avec copie préalable ; client précompressé (Brotli/gzip) ; en-têtes de sécurité ; trousse
  d'exploitation (Nginx, PM2, systemd, Docker, copie hors site, test de charge) ; pages légales FR/EN en brouillon ;
  porte de qualité locale `npm run ci:local`.
- **À faire par le PO avant d'ouvrir au public** (détail et procédures en section 12) : hébergement, domaine, DNS,
  certificat TLS, copie hors site, supervision, identité légale et validation des trois pages légales, accord écrit
  des collègues représentés, validation du registre des licences, vérifications sur appareils réels, recette.
- **Rien n'a été poussé** : le code est sur des branches locales (`sprint-8` et les branches de lot) ; le push, la
  fusion dans `main` et les étiquettes de version reviennent au PO.

## 2. Architecture

```
Navigateur ──HTTP GET──▶ fichiers du jeu (dist/, précompressés .br/.gz)       ┐
           ──HTTP /api──▶ API JSON (comptes, profil, classement, santé)        ├─ un seul processus Node.js,
           ──WS   /ws ──▶ salles en temps réel (Manager, Arène, entraînement)  ┘  un seul port (PORT)
                                   │
                                   └─▶ data/lableague.json : tout en mémoire, écrit sur disque (écriture atomique
                                       + fsync, au plus toutes les 1,5 s), verrou lableague.json.lock, copie
                                       quotidienne dans backups/
```

- **Serveur** (`server/`) : `index.js` (HTTP, fichiers statiques, WebSocket, arrêt propre sur SIGTERM/SIGINT),
  `api.js` (routes), `db.js` (fichier de données, sauvegardes, migrations via `migrate.js`), `auth.js` (scrypt),
  `config.js` (variables d'environnement), `log.js` (journal), `health.js`, `compress.js`, `lock.js`, `version.js`.
- **Code partagé** (`shared/`) : moteurs de jeu (Arène et Manager sur le même moteur physique), salles, lobby,
  protocole (`shared/protocol.js`, version 2), durées de conservation (`shared/retention.js`).
- **Client** (`src/`, React 19 + Vite + Three.js) : le **jeu solo contre les bots tourne entièrement dans le
  navigateur** (même code de salles) ; seuls le jeu en ligne, les comptes et le classement passent par le serveur.
- **Données** : un fichier JSON (`data/lableague.json`, nom historique conservé). Aucune base externe. Limite
  connue : au-delà d'environ 1 000 comptes actifs, chaque sauvegarde bloque le serveur plus de 0,1 s ; passage à
  SQLite (`node:sqlite`) à décider par le PO le moment venu (section 9).
- **Une seule instance** : jamais de mode cluster ni de deuxième processus sur le même fichier (le verrou refuse de
  démarrer le second : `DATA_LOCKED`).
- **Identifiants historiques** : `lableague` reste le nom d'exploitation (fichier, dossiers, service, image Docker)
  et `ll.*` celui des clés du navigateur ; les renommer sur un serveur en service ferait démarrer le jeu sur une
  base vide ou déconnecterait les joueurs.

## 3. Porte de qualité avant chaque mise en ligne

La CI GitHub n'a pas de crédits Actions : la vérification complète se lance **sur le poste**, en une commande.

```bash
npm ci --include=dev
npm run ci:local                      # = node scripts/ci-local.mjs
```

`scripts/ci-local.mjs` enchaîne, et **s'arrête à la première erreur** (code de sortie 1, 0 si tout est vert) :

| Étape | Ce qui est fait |
| --- | --- |
| `test` | `npm test` (tous les tests `node:test`, ~2 min 30) |
| `build` | `npm run build` (Vite + précompression), contrôle de `dist/version.json` |
| `method` | `python3.11 .method/tools/method.py validate --project-ready` (Python 3 trouvé automatiquement, ou variable `PYTHON`). Dans une copie de travail fraîche, seules les **dates** des fichiers de `.method/` diffèrent de l'index : la même validation est alors rejouée en ignorant ces dates pour les fichiers dont le contenu est identique (empreinte SHA-256) ; un vrai changement non réindexé échoue toujours (`--strict-method` refuse aussi les dates) |
| `server` | serveur de test jetable : le **vrai point d'entrée** `server/index.js`, port libre (ou `--port`), données dans un dossier temporaire, `.env` du dépôt ignoré ; attend `/api/health` et vérifie que c'est bien le build qui vient d'être fait |
| `http` | page d'accueil et en-têtes de sécurité, santé (version, commit, protocole), `/api/legal`, script principal en Brotli et cache immuable, 404 sous `/assets` et sur l'API, connexion WebSocket `hello` → `welcome` |
| `smoke` | parcours navigateur (Chrome/Edge sans interface) : par défaut `legal`, `browser`, `online` ; `--smoke full` ajoute `uat2`, `brand`, `audio`, `input` |

Options utiles : `--port 8794` (8787, le serveur réel, est refusé), `--smoke none|quick|full|legal,online`,
`--slow 2` (attentes multipliées : Chrome sans GPU tourne à 1–3 images/s), `--skip test,build` (rejouer seulement
le serveur et les parcours), `--only http`, `--keep-going`, `--retries 1` (nouvel essai d'un parcours instable,
signalé dans le bilan), `--report bilan.json`, `--out dossier`, `--verbose`. Journaux et captures :
`smoke-out/ci-<date>/` (ignoré par Git). Une remarque non bloquante rappelle tant que les pages légales sont un
brouillon.

Durée mesurée sur le poste de développement : 13 min 10 s avec les parcours par défaut (20/10/2026 : 740 tests en
2 min 29 s, parcours navigateur en 10 min 19 s).

## 4. Variables d'environnement

Toutes facultatives. Copiez [`.env.example`](../.env.example) en `.env` à la racine (lu au lancement direct, sans
écraser les variables déjà définies par la plateforme), ou définissez-les dans hPanel, PM2
(`deploy/ecosystem.config.cjs`), systemd (`/etc/lableague.env`) ou Docker (`-e`). **Aucun secret n'est nécessaire.**

| Variable | Défaut | Rôle |
| --- | --- | --- |
| `PORT` / `HOST` | `8787` / `0.0.0.0` | Port et interface d'écoute (derrière Nginx : `HOST=127.0.0.1`). |
| `DATA_DIR` / `DATA_FILE` | `./data` / `$DATA_DIR/lableague.json` | Dossier persistant (à sauvegarder) / chemin complet du fichier de données. |
| `ENV_FILE` | `./.env` | Autre fichier de variables lu au lancement. |
| `TRUST_PROXY` / `TRUST_PROXY_HOPS` | `loopback` / `1` | Proxy de confiance pour `X-Forwarded-For` et `X-Forwarded-Proto` (limites par adresse, HSTS, aperçus de partage ; les deux en-têtes suivent la même règle) : rien derrière le Nginx local, `private` pour Docker derrière Nginx, `1` sur Hostinger Cloud, `0` sans proxy. Voir `deploy/HOSTINGER.md`. |
| `IPV6_PREFIX` | `64` | Les plafonds par adresse (connexions, salles, limiteurs) comptent un préfixe IPv6 comme **une** adresse : un abonné reçoit tout un /64. `48` ou `56` si vos visiteurs reçoivent des blocs plus larges. |
| `PUBLIC_URL` | _(vide)_ | Adresse publique (`https://votre-domaine.fr`) pour les aperçus de partage. **Recommandée en production** (exigée par les réseaux sociaux pour des aperçus complets) : sans elle, les balises `og:url` / `og:image` restent relatives. L'en-tête `Host` des requêtes n'est jamais recopié dans la page (pas d'injection d'hôte), donc la page d'accueil compressée reste toujours en cache. |
| `BACKUP_KEEP` | `7` | Copies quotidiennes conservées dans `backups/`. |
| `MIGRATION_BACKUP_DAYS` | `30` | Jours de conservation de la copie faite avant une mise à jour du format des données (`0` = jamais effacée). |
| `WS_PER_IP` / `WS_MAX` | `16` / `3000` | Connexions temps réel par adresse / au total. |
| `MAX_ROOMS` / `MAX_ROOMS_PER_IP` | `500` / `16` | Salles ouvertes au total / créées depuis une même adresse. |
| `API_LIMIT_PER_MIN` / `AUTH_LIMIT_PER_MIN` | `120` / `10` | Requêtes `/api` et inscriptions + connexions par minute et par adresse. |
| `LOGIN_FAIL_LIMIT` / `LOGIN_LOCK_MINUTES` | `10` / `15` | Blocage d'un pseudo après N mots de passe faux, pendant M minutes. |
| `HEALTH_LIMIT_PER_MIN` / `HEALTH_WINDOW_S` | `600` / `60` | Limite propre de `/api/health` / fenêtre des mesures. |
| `HEALTH_TOKEN` | _(vide)_ | Jeton donnant le **détail** de `/api/health` depuis l'extérieur (`Authorization: Bearer <jeton>` ou `X-Health-Token`). Sans jeton, seules les requêtes locales directes (`curl http://127.0.0.1:8787/api/health`) le voient ; Internet ne voit que l'état, la version et les compteurs de l'accueil (section 8). |
| `LOG_LEVEL` / `LOG_FORMAT` | `info` / `json` | `debug`, `info`, `warn`, `error`, `fatal`, `silent` / `json` ou `pretty`. |
| `APP_COMMIT` | _(Git)_ | Commit affiché quand le dossier n'est pas un dépôt Git (image Docker) ; à défaut `SOURCE_COMMIT` ou `GIT_COMMIT` (variables de certaines plateformes). |
| `OFFSITE_TOOL` / `OFFSITE_REMOTE` / `OFFSITE_KEEP_DAYS` | `rclone` / — / `30` | Copie hors site (`scripts/backup-offsite.mjs`, section 7). |
| `OFFSITE_ENCRYPTED` | _(vide)_ | `1` seulement si la **destination** chiffre (remote rclone « crypt », bucket chiffré) : le script ne chiffre pas lui-même et avertit à chaque envoi tant que ce n'est pas déclaré. |

Les durées `BACKUP_KEEP` et `MIGRATION_BACKUP_DAYS` sont publiées par `GET /api/legal` : la page
« Confidentialité » affiche toujours celles du serveur en service.

## 5. Déployer

Prérequis communs : Node.js **22 LTS** (22.12 ou plus récent, `.nvmrc`), une offre qui accepte les **WebSockets**,
un dossier de données persistant et sauvegardé. Le build demande les outils de développement : toujours
`npm ci --include=dev && npm run build`.

- **Option A — Hostinger Cloud / Business (application Node.js dans hPanel)** : build `npm ci --include=dev && npm run
  build`, démarrage `npm start`, variables `DATA_DIR=<dossier persistant>` et `TRUST_PROXY=1`, SSL activé dans
  hPanel. Vérifier d'abord que l'offre laisse passer les WebSockets (sinon seul le solo fonctionne).
- **Option B — VPS avec PM2 et Nginx** (recommandée) : code dans `/opt/lableague`, données dans `/var/lib/lableague`,
  `pm2 start deploy/ecosystem.config.cjs` (une instance, mode fork, écoute sur 127.0.0.1), `pm2 save && pm2 startup`,
  `pm2 install pm2-logrotate`, Nginx avec [`deploy/nginx.conf`](../deploy/nginx.conf) (WebSocket,
  `X-Forwarded-Proto`, gzip, redirection HTTPS, chemin Let's Encrypt).
- **Variante sans PM2 : systemd** avec [`deploy/lableague.service`](../deploy/lableague.service) (utilisateur dédié,
  relance sur échec, seul le dossier de données inscriptible).
- **Option C — Docker** : `docker build --build-arg APP_COMMIT=$(git rev-parse --short HEAD) -t lableague .` puis
  `docker run -d --name lableague --restart unless-stopped --stop-timeout 15 -p 127.0.0.1:8787:8787 -e
  TRUST_PROXY=private -v lableague-data:/data lableague`, derrière le Nginx de l'hôte.

Après le premier démarrage : `curl -s https://votre-domaine/api/health` doit répondre `{"ok":true,…}` avec la
version déployée, puis dérouler la recette de la section 13.

## 6. Mettre à jour, migrer, revenir en arrière

**Mise à jour** (VPS, option B) :

```bash
cd /opt/lableague && git pull && npm ci --include=dev && npm test && npm run build && pm2 restart lableague
```

- Les onglets ouverts sur une version **4.0.0 ou plus récente** affichent « Nouvelle version — recharger » ; si le
  protocole temps réel a changé, ils arrêtent proprement le jeu en ligne au lieu de se casser. **Exception de la
  transition 3.x → 4.0.0** : les onglets chargés avant la 4.0.0 n'annoncent pas de version de protocole ; le serveur
  les accepte, mais ils reçoivent des messages du protocole 2 (match Manager au format de l'Arène) qu'ils ne savent
  pas afficher, et aucun bandeau n'apparaît. Lors de cette mise à jour, prévenir les joueurs de recharger la page.
- **Migration des données** : au premier démarrage d'une version qui change le format, le serveur copie d'abord le
  fichier tel quel (`backups/lableague-avant-v<N>-depuis-v<M>-<date>.json`, gardée `MIGRATION_BACKUP_DAYS` jours),
  puis migre, puis écrit (journal : `données migrées`). La version 4.0.0 fait passer les données en version 2
  (historique des matchs par identifiant de compte).
- **Retour arrière vers une version 4.x** : le code 4.0.0 et suivants refuse un fichier écrit par une version plus
  récente (`DATA_TOO_NEW`), sans le modifier. Pour revenir en arrière après une migration : arrêter le service,
  remettre l'ancien code (`git checkout <étiquette>` puis build), remettre la copie d'avant migration à la place de
  `lableague.json`, redémarrer. Les comptes et matchs créés depuis la migration sont perdus : prévenir les joueurs.
- **Retour arrière vers une version 3.x** (avant la 4.0.0) : ce code ne contrôle pas la version des données et
  **lit sans problème un fichier en version 2** (la migration 1 → 2 ne fait que remplacer les pseudos de
  l'historique des matchs par des identifiants de compte, et l'ancien code n'utilise pas cet historique). Il suffit
  donc de remettre l'ancien code et de redémarrer, **sans** restaurer la copie d'avant migration : on garde ainsi les
  comptes et matchs créés depuis. Restaurer la copie seulement si le fichier lui-même pose problème. (Les matchs
  joués pendant ce retour en 3.x sont enregistrés à l'ancienne, par pseudo ; revenue en 4.x, la suppression d'un
  compte les efface quand même.)
- Un port déjà occupé ou un fichier verrouillé par un autre serveur arrête le démarrage avec un message clair
  (`[démarrage impossible] …`) et le code de sortie 1. Sur la même machine, un serveur vivant garde son verrou même
  s'il ne bat plus (processus suspendu, `docker pause`, VM figée) ; si le verrou lui est quand même retiré (fichier
  supprimé à la main, disque partagé entre deux machines), il **cesse d'écrire** : sauvegardes en échec `LOCK_LOST`,
  `/api/health` en 503 — redémarrer le bon serveur, arrêter l'autre.

## 7. Sauvegardes et restauration

| Copie | Où | Quand | Conservation |
| --- | --- | --- | --- |
| Quotidienne | `DATA_DIR/backups/lableague-AAAA-MM-JJ.json` (même disque) | au démarrage puis toutes les 24 h | `BACKUP_KEEP` jours (7) |
| Avant migration | `DATA_DIR/backups/lableague-avant-v…json` | avant chaque changement de format | `MIGRATION_BACKUP_DAYS` jours (30) |
| Hors site | stockage distant (rclone ou aws) | à planifier par l'exploitant (cron) | `OFFSITE_KEEP_DAYS` (30) ou règle du bucket |

- **Copie hors site** : `scripts/backup-offsite.mjs` relit et vérifie le fichier, le compresse et l'envoie (rclone :
  S3, Backblaze B2, SFTP… ; ou aws pour S3). Essai sans rien envoyer : `--dry-run`. Planification et variables :
  `deploy/HOSTINGER.md`, section « Copie hors site ». Les secrets restent dans la configuration de rclone/aws.
- **Restaurer** : arrêter le service, vérifier la copie (`node -e "JSON.parse(require('fs').readFileSync('<copie>','utf8'))"`),
  mettre le fichier actuel de côté, copier la sauvegarde à la place de `lableague.json`, redémarrer, vérifier
  `/api/health` et se connecter avec un compte connu. Procédure détaillée : `deploy/HOSTINGER.md`.
- **Tester la restauration** d'une copie hors site au moins une fois par trimestre :
  `node scripts/backup-offsite.mjs --check <copie>.json.gz` (relit et compte les comptes, ne modifie rien).
- Les copies contiennent les pseudos, mots de passe hachés et la progression : le serveur écrit le fichier de
  données et ses copies en `0600` (et crée ses dossiers en `0700`) à chaque sauvegarde ; un dossier créé à la main
  reste à protéger (`chmod 700`). Lancer `backup-offsite.mjs` sous le même compte que le serveur. Chiffrer la copie
  hors site (remote rclone `crypt` ou chiffrement du bucket), puis le déclarer (`OFFSITE_ENCRYPTED=1`) ; la page
  « Confidentialité » ne dit « chiffrée » que si le PO l'écrit dans `offsiteBackup` (`identity.js`).

## 8. Supervision et journal

- **Santé** : `GET /api/health` → `200 {"ok":true,"status":"ok",…}`, ou **`503 {"status":"degraded"}` tant que la
  dernière sauvegarde des données a échoué** (disque plein, droits, verrou perdu) : le jeu reste jouable mais la
  progression ne serait plus conservée, il faut intervenir. Depuis Internet, la réponse ne contient que `ok`,
  `status`, `error`, `version`, `commit`, `proto`, `online` et `rooms` (une mesure en direct de la mémoire, du CPU
  ou des compteurs aiderait un attaquant à régler son attaque). **Détail** (`save`, `backup`, `loop` = retard de la
  boucle d'événements en ms, `cpuPct`, `memory`, `roomsDetail`, `ws`, `http`, `errors`, `api`) : requête locale
  directe (`curl http://127.0.0.1:8787/api/health` sur le serveur) ou jeton `HEALTH_TOKEN`
  (`curl -H "Authorization: Bearer $HEALTH_TOKEN" https://votre-domaine/api/health`). « Locale » se juge sur
  l'adresse du client après `TRUST_PROXY` : un proxy local qui n'ajouterait pas `X-Forwarded-For` ferait passer
  tout visiteur pour local (`deploy/nginx.conf` l'ajoute ; à garder dans toute autre configuration). Limite propre : 600
  requêtes/min par adresse. Compteurs temps réel (`ws`) : `oversized` (trame trop grande pour son type),
  `throttled` (débit de messages ou d'octets dépassé), `skipped`/`terminated` (lecteur trop lent), `refused`
  (plafond de connexions).
- **Sonde externe** (compte PO, section 12) : HTTPS toutes les 1 à 5 minutes sur `/api/health`, alerte si le code
  n'est pas 200 (la vue publique suffit). Pour un tableau de bord, la sonde envoie `HEALTH_TOKEN` ; seuils d'alerte
  conseillés : `loop.p99Ms` > 100 ms ou `cpuPct` > 70 % de façon durable.
- **Journal** : une ligne JSON par événement sur la sortie standard (`pm2 logs lableague`, `journalctl -u
  lableague -f`, `docker logs -f lableague`). Jamais de mot de passe, de jeton ni d'adresse IP en clair (étiquette
  anonyme `ipTag`, qui change à chaque redémarrage). Chaque réponse API porte `x-request-id`, repris dans le journal.
  Rotation : `pm2-logrotate`, ou journald.

## 9. Capacité mesurée

Mesures du 20/10/2026 avec `scripts/load-test.mjs` sur le nouveau moteur et l'IA v2 (données brutes :
[`docs/mesures/charge-2026-10-20.json`](mesures/charge-2026-10-20.json)). Le serveur n'utilise **qu'un cœur**.

| Type de salle | Salles à 70 % d'un cœur (prudent) | Débit sortant par joueur |
| --- | --- | --- |
| Arène, 1 humain + 9 bots | ≈ 40 | 12,5 Ko/s |
| Arène, 10 humains (soirée entre collègues) | ≈ 16 (160 joueurs) | 12 Ko/s |
| Manager ×4 contre un bot (vue 2D) | ≈ 45 | 17 Ko/s |
| Manager ×1, vue Stade 3D regardée | ≈ 50 | 24,5 Ko/s |

- Chiffres « serveur réel + vrais clients WebSocket » (`--mode ws`), sur un portable Intel Core i5-1135G7 sous
  Windows déjà chargé par d'autres programmes : prudents. En processus, le facteur temps réel est resté à 1,00
  jusqu'à 40 salles d'Arène ou 40 salles Manager ×4.
- Mémoire : 45 à 130 Mo. Débit : 100 joueurs d'Arène ≈ 1,25 Mo/s (≈ 10 Mbit/s).
- **Limite suivante : le fichier JSON** — une sauvegarde bloque le serveur ~0,1 s à 1 000 comptes entièrement
  personnalisés, ~0,45 s à 10 000. Au-delà d'environ 1 000 comptes actifs : décision PO sur SQLite.
- Relancer la mesure sur le serveur cible avant l'ouverture : `node scripts/load-test.mjs --quick` (~1 min).

## 10. Sécurité : liste de contrôle

À cocher sur le serveur de production (les éléments marqués « vérifié » le sont automatiquement par la porte de
qualité ou les tests).

- [ ] **HTTPS** actif, redirection HTTP → HTTPS, en-tête HSTS présent :
      `curl -sI https://votre-domaine/ | grep -i strict-transport-security` (il faut `X-Forwarded-Proto`, déjà dans
      `deploy/nginx.conf`).
- [ ] **`TRUST_PROXY`** adapté à l'hébergement (section 4) ; contrôle : deux navigateurs sur deux réseaux jouent
      ensemble sans « serveur occupé ».
- [ ] **Port Node non exposé** : écoute sur 127.0.0.1 derrière Nginx (PM2, systemd, Docker `-p 127.0.0.1:…`) ;
      pare-feu du VPS limité à SSH, 80 et 443 (`sudo ufw allow OpenSSH && sudo ufw allow 'Nginx Full' && sudo ufw enable`).
- [ ] **SSH par clé** uniquement (`PasswordAuthentication no`, `PermitRootLogin prohibit-password` dans
      `/etc/ssh/sshd_config`), mises à jour de sécurité automatiques (`sudo apt install unattended-upgrades`).
- [ ] **Utilisateur dédié** sans droits (unité systemd fournie) ; dossier de données en `chmod 700` (le fichier et
      les copies sont déjà écrits en `0600`).
- [ ] **`PUBLIC_URL`** défini (aperçus de partage, page d'accueil compressée toujours en cache) ; **`HEALTH_TOKEN`**
      défini si une supervision externe lit le détail de la santé.
- [ ] **IPv6** : si le domaine a un enregistrement `AAAA`, garder `IPV6_PREFIX=64` (ou moins) pour que les plafonds
      par adresse ne soient pas contournés par un seul abonné.
- [ ] **Node 22 LTS à jour** ; `npm audit --omit=dev` avant chaque mise en ligne (seule dépendance du serveur : `ws`).
- [ ] **Copies** : quotidiennes actives (`backup` dans `/api/health`), copie hors site chiffrée planifiée, test de
      restauration fait.
- [ ] **Supervision** externe en place et alerte reçue lors d'un essai (arrêt volontaire du service).
- [x] En-têtes de sécurité servis (CSP, `nosniff`, `Referrer-Policy`, `X-Frame-Options`, `Permissions-Policy`,
      `Cross-Origin-Opener-Policy`) — vérifié par `npm run ci:local` (étape `http`).
- [x] Mots de passe hachés (scrypt + sel), jetons conservés sous forme d'empreinte, sessions révoquées au changement
      de mot de passe et à la suppression du compte, blocage d'un pseudo après 10 échecs (y compris pour une rafale
      de tentatives simultanées ; message « Connexion bloquée… réessayez plus tard », code `LOGIN_LOCKED`, qui
      annonce 15 minutes au plus : à adapter si `LOGIN_LOCK_MINUTES` change) — tests serveur.
- [x] Limites par adresse (préfixe IPv6 compris) et par connexion (requêtes, connexions, salles, taille des messages
      vérifiée AVANT analyse, débit en messages et en octets, contre-pression) — tests serveur ; valeurs réglables
      (section 4).
- [x] Journal sans secret ni adresse IP — tests du journal.
- [x] Aucun secret dans le dépôt (`.env` ignoré par Git et exclu de l'image Docker).

Points connus, acceptés pour cette version : les objets de diagnostic `window.__llGame`, `__llLocal`, `__ll3d`
restent présents en production (sans effet sur le jeu en ligne, le serveur décide de tout ; ils permettent de
tricher en solo, qui ne rapporte ni XP ni ELO) ; l'XP peut être « cultivée » contre un bot en ligne (à encadrer
avant la progression RPG) ; la CSP autorise les styles en ligne (`'unsafe-inline'`). Les polices sont auto-hébergées (`src/assets/fonts/`, publiées sous `/assets/` avec empreinte et cache d'un an, W-062) :
plus aucune requête vers Google Fonts et la CSP n'autorise plus ces domaines ; la page « Confidentialité » le détecte
d'elle-même (variante « serveur du jeu »).

## 11. Pages légales et données personnelles

Trois pages FR/EN, liées depuis le pied de page de chaque écran : **Mentions légales** (`#/legal/notice`),
**Confidentialité** (`#/legal/privacy`) et **Licences** (`#/legal/licences`). La page de création de compte renvoie
aussi vers « Confidentialité ».

- **Ce sont des brouillons** : tant que le PO n'a pas fourni son identité, chaque élément manquant s'affiche
  « [À compléter : …] » en jaune et un bandeau « Brouillon » s'affiche. **Aucune identité n'a été inventée.**
- **À remplir** : un seul fichier, [`src/pages/legal/identity.js`](../src/pages/legal/identity.js) — éditeur (nom,
  statut, adresse, courriel, téléphone, immatriculation), directeur de la publication, hébergeur (nom, adresse,
  téléphone, site, lieu de stockage), courriel pour les droits, durée des journaux d'accès de l'hébergeur (sur
  Ubuntu, Nginx garde en général 14 jours : voir `/etc/logrotate.d/nginx`), copie hors site (prestataire, lieu,
  chiffrement s'il existe vraiment, durée), accord des personnes représentées. `false` retire volontairement une ligne (par exemple pas
  d'immatriculation pour un particulier) ; `{ fr, en }` donne un texte selon la langue. Passer `validated: true`
  après relecture des trois pages dans les deux langues : le bandeau disparaît. Puis `npm test` et `npm run build`.
- **Éditeur non professionnel** : la loi (LCEN) permet à un particulier de ne publier que les coordonnées de son
  hébergeur, à condition de lui avoir communiqué son identité — mettre alors `false` à son adresse et à son
  téléphone. À faire confirmer si besoin.
- **Ce que décrit « Confidentialité »** (et que les tests vérifient contre le code) : pseudo et mot de passe haché,
  progression et préférences, jeton de connexion (30 jours au plus après la dernière utilisation), résultats des
  2 000 derniers matchs en ligne (identifiants de comptes, effacés avec le compte), noms d'invité et de club,
  adresse IP en mémoire seulement (limitation des abus), stockage du navigateur strictement nécessaire (clés `ll.*`,
  aucun cookie, donc aucun bandeau de consentement), profil public, absence de traceurs, copies quotidiennes
  (7 jours) et d'avant migration (30 jours) qui gardent un compte supprimé jusqu'à leur effacement, synthèse vocale
  du navigateur (certaines voix « en ligne » envoient le texte au fournisseur), polices (servies par le jeu lui-même
  depuis W-062 ; la page détecte une éventuelle police tierce), droits et réclamation à la CNIL.
- **Licences** : sons CC0 tirés du registre `src/audio/assets/CREDITS.json` (une ligne par page source), polices
  tirées de la section « Polices » de `LICENCES.md` (tenue par le lot interface), bibliothèques MIT (React, React
  DOM, Scheduler, three.js, Vite, ws) avec leurs mentions de droit d'auteur et le texte de la licence MIT (le build
  minifié retire les commentaires de licence : cette page les reproduit), et le registre complet `LICENCES.md`
  dépliable. Le registre contient des notes internes (enregistrements de foule retenus) : à relire avant publication.
- **Formulations corrigées** : le pied de page, la page de compte et l'accueil disaient « Aucune donnée personnelle
  (collectée) », inexact au sens du RGPD (un pseudo et une adresse IP sont des données personnelles) et contraire à
  la page « Confidentialité ». Ils disent désormais « Aucune donnée d'identité demandée » / « No identity data
  requested » (et « mot de passe haché », non « chiffré »). Le PO peut reformuler (clés `footer.text`,
  `account.privacy`, `home.accountPitch`, `home.f3.*`) sans revenir à « aucune donnée personnelle ».
- **À trancher par le PO** : une durée de conservation des comptes inactifs (aujourd'hui : jamais supprimés
  automatiquement, ce que la page annonce).

## 12. Actions réservées au PO

Aucune de ces actions ne peut être faite par un agent : elles demandent un compte, un paiement, une identité, un
appareil physique ou une décision. Ordre conseillé : de haut en bas.

| # | Action | Procédure / lien utile | Bloque |
| --- | --- | --- | --- |
| 1 | **Hébergement** : choisir l'offre (VPS recommandé ; sur Hostinger Cloud, vérifier que les WebSockets passent) et ouvrir le compte | [hostinger.fr](https://www.hostinger.fr) ; procédure : `deploy/HOSTINGER.md` (options A, B, C) | tout |
| 2 | **Nom de domaine** : vérifier la disponibilité et l'absence de marque « Pro Scientific Soccer » déposée, puis acheter | marques : [data.inpi.fr](https://data.inpi.fr), [EUIPO eSearch](https://euipo.europa.eu/eSearch/) ; domaine : registrar ou hPanel → Domaines | DNS, TLS |
| 3 | **DNS** : enregistrement `A` (et `AAAA` si IPv6) du domaine vers l'adresse du VPS ; attendre la propagation | hPanel → Domaines → DNS ; contrôle : `nslookup votre-domaine.fr` | TLS |
| 4 | **Certificat TLS** et HSTS | Cloud : hPanel → SSL ; VPS : étapes 1-2 en tête de `deploy/nginx.conf` ([certbot](https://certbot.eff.org)), puis `sudo certbot renew --dry-run` ; contrôle HSTS : section 10 | ouverture |
| 5 | **Copie hors site** : compte de stockage (ex. [Backblaze B2](https://www.backblaze.com/cloud-storage), région UE), bucket privé, clé d'application ; `rclone config` sur le serveur ([doc rclone B2](https://rclone.org/b2/)) ; essai `--dry-run` ; cron ; test `--check` ; reporter prestataire, lieu, chiffrement (seulement s'il est réel) et durée dans `identity.js` (`offsiteBackup`), puis `OFFSITE_ENCRYPTED=1` si la destination chiffre | `scripts/backup-offsite.mjs`, `deploy/HOSTINGER.md` (« Copie hors site ») | ouverture |
| 6 | **Supervision** : sonde HTTPS toutes les 5 min sur `/api/health`, alerte par courriel ; vérifier l'alerte en arrêtant le service | [UptimeRobot](https://uptimerobot.com) ou [Better Stack](https://betterstack.com/uptime) ; seuils : section 8 | ouverture |
| 7 | **Identité légale** : remplir `src/pages/legal/identity.js`, relire les trois pages FR/EN, `validated: true` ; relire la formule du pied de page (« Aucune donnée d'identité demandée ») et trancher la conservation des comptes inactifs | section 11 ; information : [cnil.fr](https://www.cnil.fr) | ouverture publique |
| 8 | **Accord écrit des collègues** représentés par les scientifiques (nom, apparence, biographie) : un accord par personne, conservé. Sans accord : renommer ou retirer le personnage | modèle simple : « J'accepte que mon nom, une représentation et une courte biographie apparaissent dans le jeu Pro Scientific Soccer ; je peux retirer cet accord à tout moment en écrivant à … » ; puis `charactersConsent: true` dans `src/pages/legal/identity.js` | ouverture publique |
| 9 | **Registre des licences** : relire et valider `LICENCES.md` et la page « Licences » (sons CC0, polices OFL, bibliothèques MIT) ; décider si les notes internes restent visibles | `LICENCES.md`, `#/legal/licences` | ouverture publique |
| 10 | **Écouter les 3 enregistrements de foule retenus** (`src/audio/assets-held/crowd/bed_1.mp3`, `roar_1.mp3`, `roar_2.mp3`) : aucun nom de club, annonce ou chant reconnaissable ? Si oui, les publier selon `LICENCES.md` ; sinon les abandonner (la foule synthétisée reste) | procédure dans `LICENCES.md` (« Enregistrements de stade réels ») | non (amélioration) |
| 11 | **GitHub** : choisir entre un runner auto-hébergé sur le PC, un dépôt public (Actions gratuites ; vérifier d'abord les noms des collègues), ou des crédits Actions ; en attendant, `npm run ci:local`. Puis pousser, fusionner, étiqueter | [runners auto-hébergés](https://docs.github.com/actions/hosting-your-own-runners/managing-self-hosted-runners/adding-self-hosted-runners), [facturation Actions](https://docs.github.com/billing/managing-billing-for-github-actions) ; `git push origin sprint-8`, demande de fusion vers `main`, `git tag -a v4.0.0 -m "Pro Scientific Soccer 4.0.0" && git push origin v4.0.0` | déploiement par Git |
| 12 | **Manette physique** (Xbox, PlayStation, 8BitDo) sur Chrome, Edge, Firefox et Safari : déplacements, gestes techniques, navigation dans les menus, vibration | Arène → match contre les bots ; Réglages → Contrôles (Manette) ; Aide | recette |
| 13 | **Tablettes et téléphones** : iPad (Safari, dont la connexion temps réel `wss` sur un iPadOS ancien) et tablette Android : contrôles tactiles, rotation, jeu en ligne | Arène → partie rapide (contrôles tactiles, rotation de l'écran) ; Labo Tactique → salle privée par code, rejointe depuis l'autre appareil | recette |
| 14 | **Vrai GPU** : rendu du stade 3D et de l'Arène (TD-004 dans Edge), fluidité, qualité automatique | Arène et vue Stade 3D du Manager ; `.method/records/TD-004.html` | recette |
| 15 | **Voix par système** : Windows, macOS, iOS, Android, en français et en anglais — choisir la voix du commentateur, bouton « Tester », noter les voix retenues | Réglages → Audio (« Voix française », « Voix anglaise », « Tester ») | recette |
| 16 | **Jeu en ligne sur de vrais réseaux** (box, 4G, réseau d'entreprise) : deux appareils sur deux réseaux, Manager par code et Arène | `deploy/HOSTINGER.md` (« Vérifications après mise en ligne ») | recette |
| 17 | **Installation PWA** sur iOS et Android, quand W-043 sera livrée (pas encore faite) | iOS : Safari → Partager → « Sur l'écran d'accueil » ; Android : Chrome → « Installer l'application » | après W-043 |
| 18 | **Pilote Higgsfield (TD-005)** avec le compte du PO : personnages, décor, voix, bruitages ; comparer à l'existant, consigner coût et droits | `.method/records/TD-005.html` | non (étude) |
| 19 | **Recette UAT-001** et acceptation des lots livrés (statut « review » → accepté ou refusé) | `.method/records/UAT-001.html` ; section 13 | ouverture publique |
| 20 | **Décisions à venir** : passage à SQLite au-delà d'environ 1 000 comptes actifs ; encadrement de l'XP contre les bots avant la progression RPG | sections 9 et 10 ; mesure sur le serveur cible : `node scripts/load-test.mjs --quick` ; [node:sqlite](https://nodejs.org/api/sqlite.html) | plus tard |

## 13. Recette après la mise en ligne

1. `GET https://votre-domaine/api/health` → `{"ok":true}` avec la version et le commit attendus.
2. Accueil en **français** par défaut ; bascule **EN** conservée après rechargement.
3. Pied de page : « Mentions légales », « Confidentialité », « Licences » s'ouvrent, sans « À compléter ».
4. Créer un compte, se déconnecter, se reconnecter, changer le mot de passe.
5. Deux navigateurs sur deux réseaux : salle Manager privée par code → draft → match → rapport (XP, ELO).
6. Arène en partie rapide à deux : les deux joueurs bougent, les bots complètent ; recharger la page pendant le
   match : la partie reprend.
7. Supprimer le compte de test depuis le profil.
8. Sonde de supervision verte ; copie quotidienne du jour visible (`backup` dans `/api/health`) ; copie hors site
   arrivée.
9. Dérouler UAT-001 (action 19).

## 14. Ce qui a été vérifié, et ce qui ne l'a pas été

Vérifié automatiquement sur le poste de développement (Windows 11, Node 26.7, Chrome sans GPU) : tous les tests
(`npm test`), le build, la validation de la méthode, le vrai serveur lancé par `npm run ci:local` (en-têtes,
compression, santé, WebSocket) et les parcours navigateur (pages légales, solo, en ligne à deux navigateurs).

**Non vérifié** (aucun environnement disponible pour l'agent) : Nginx, PM2, systemd, Docker et Hostinger réels ;
Node 22 en exécution (seul Node 26.7 est installé sur le poste ; `engines` et l'image Docker visent 22) ; certificat
TLS et HSTS réels ; copie hors site vers un vrai stockage (seuls l'essai `--dry-run` et le test `--check` ont été
faits) ; appareils physiques (manettes, tablettes, téléphones, GPU), voix réelles par système, réseaux réels.
