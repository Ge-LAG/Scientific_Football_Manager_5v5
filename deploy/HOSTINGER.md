# Déployer Pro Scientific Soccer sur Hostinger

> **Nom du jeu et identifiants d'exploitation.** Le jeu s'appelle désormais **Pro Scientific Soccer** (anciennement
> Lab League). Les identifiants techniques de ce guide gardent volontairement l'ancien nom `lableague` : fichier de
> données `lableague.json` et ses copies `lableague-AAAA-MM-JJ.json`, dossiers `/opt/lableague` et
> `/var/lib/lableague`, processus PM2 `lableague`, site Nginx `lableague`, image et volume Docker `lableague` /
> `lableague-data`. Les renommer sur un serveur en service ferait démarrer le jeu sur une **base vide** (comptes
> introuvables) ou casserait la supervision. Un renommage éventuel se fera lors d'une opération planifiée
> (arrêt, copie des données, nouveaux noms, vérification), jamais en changeant seulement la configuration.

Pro Scientific Soccer est **une seule application Node.js** : elle sert le site (fichiers de `dist/`), l'API (`/api`)
et le temps réel WebSocket (`/ws`) sur **un seul port**. Aucune base de données externe n'est nécessaire :
les comptes sont stockés dans un fichier JSON (`data/lableague.json`).

Vue d'ensemble de la mise en production (porte de qualité, sécurité, pages légales, actions réservées au PO) :
[`docs/PRODUCTION.md`](../docs/PRODUCTION.md).

## Prérequis

- Node.js **22 LTS** (22.12 ou plus récent ; `.nvmrc` et `engines` de `package.json` l'indiquent).
- Une offre Hostinger capable d'exécuter une application Node.js **avec WebSocket** :
  - **Hostinger Cloud / Business (Node.js Web App)** — déploiement depuis hPanel ;
  - ou **VPS Hostinger** — contrôle total (recommandé si vous voulez beaucoup de joueurs simultanés).

> ⚠️ Le mode en ligne repose sur les WebSockets. Vérifiez dans hPanel que votre offre Node.js les laisse
> passer (c'est le cas sur VPS). Si ce n'est pas le cas, le jeu solo contre les bots fonctionne quand même :
> il tourne entièrement dans le navigateur.

## Variables d'environnement

| Variable | Défaut | Rôle |
| --- | --- | --- |
| `PORT` | `8787` | Port d'écoute (Hostinger l'impose souvent : laissez-le fourni par la plateforme). |
| `HOST` | `0.0.0.0` | Interface d'écoute. |
| `DATA_DIR` | `./data` | Dossier du fichier de données (doit être **persistant** et **sauvegardé**). |
| `DATA_FILE` | `$DATA_DIR/lableague.json` | Chemin complet du fichier de données (prioritaire sur `DATA_DIR`). |
| `TRUST_PROXY` | `loopback` | Proxy de confiance pour `X-Forwarded-For` / `X-Forwarded-Proto` (voir ci-dessous). Par défaut, seul un proxy **sur la même machine** est cru (Nginx de l'option B) ; un client qui se connecte directement ne peut jamais choisir son adresse. |
| `TRUST_PROXY_HOPS` | `1` | Nombre de proxys de confiance enchaînés (`2` : CDN puis Nginx). |
| `IPV6_PREFIX` | `64` | Les plafonds par adresse comptent un préfixe IPv6 comme une seule adresse (un abonné reçoit tout un /64 ; sinon un seul attaquant disposerait de 2^64 « adresses »). |
| `BACKUP_KEEP` | `7` | Nombre de copies quotidiennes conservées dans `backups/` (voir « Sauvegarde et restauration »). |
| `MIGRATION_BACKUP_DAYS` | `30` | Jours de conservation de la copie faite avant une mise à jour du format des données (`0` = jamais effacée). Durée annoncée par la page « Confidentialité ». |
| `PUBLIC_URL` | _(vide)_ | Adresse publique du site (`https://votre-domaine.fr`), **recommandée en production** : sert aux aperçus de partage (`og:url`, `og:image` absolus, exigés par les réseaux sociaux). Vide : chemins relatifs (l'hôte des requêtes n'est jamais recopié dans la page). |
| `WS_PER_IP` / `WS_MAX` | `16` / `3000` | Connexions temps réel par adresse IP (soirée entre collègues derrière une même box) / au total. |
| `MAX_ROOMS` / `MAX_ROOMS_PER_IP` | `500` / `16` | Salles ouvertes au total / salles vivantes créées depuis une même adresse. |
| `API_LIMIT_PER_MIN` / `AUTH_LIMIT_PER_MIN` | `120` / `10` | Requêtes `/api` et inscriptions + connexions par minute et par adresse. |
| `LOGIN_FAIL_LIMIT` / `LOGIN_LOCK_MINUTES` | `10` / `15` | Après 10 mots de passe faux sur un pseudo, **toute** tentative de connexion à ce pseudo est refusée pendant la fenêtre de 15 minutes (même avec le bon mot de passe). |
| `APP_COMMIT` | _(Git)_ | Commit affiché (`/api/health`, réglages, pied de page) quand le dossier n'est pas un dépôt Git (image Docker). |
| `LOG_LEVEL` / `LOG_FORMAT` | `info` / `json` | Journal : `debug` (requêtes API comprises), `info`, `warn`, `error`, `fatal`, `silent` ; `json` = une ligne JSON par événement, `pretty` = texte lisible (développement). |
| `HEALTH_LIMIT_PER_MIN` / `HEALTH_WINDOW_S` | `600` / `60` | Limite propre de `/api/health` (ne consomme plus celle de l'API) / fenêtre des mesures de boucle et de CPU. |
| `HEALTH_TOKEN` | _(vide)_ | Jeton qui donne le détail de `/api/health` depuis l'extérieur (`Authorization: Bearer <jeton>` ou `X-Health-Token: <jeton>`). Sans lui, seule une requête locale directe le voit. |
| `ENV_FILE` | `./.env` | Fichier de variables lu au lancement direct (facultatif) ; les variables déjà définies par la plateforme restent prioritaires. |

**`TRUST_PROXY` selon l'hébergement** (les limites par IP en dépendent) :

| Situation | Valeur |
| --- | --- |
| VPS avec Nginx sur la même machine (option B) | rien (défaut `loopback`) |
| Docker derrière le Nginx de l'hôte (option C, port publié sur `127.0.0.1`) | `private` (le proxy est vu depuis le réseau Docker, ex. `172.17.0.1`) |
| Hostinger Cloud / Business (option A) : l'application n'est joignable **que** par le proxy de Hostinger | `1` |
| Serveur exposé directement, sans proxy | `0` |
| Proxys connus | leurs adresses, séparées par des virgules (`10.0.0.5,10.0.0.6`) |

Contrôle : sans le bon réglage derrière un proxy, tous les joueurs partagent l'adresse du proxy et donc les mêmes
limites (16 connexions temps réel pour tout le monde). Ouvrez deux navigateurs sur deux réseaux et vérifiez qu'ils
jouent ensemble sans « serveur occupé ».

Voir `.env.example` (copiable en `.env` à la racine : il est lu par `node server/index.js`, `npm start`, PM2 et
systemd, sans écraser les variables déjà définies). Aucun secret n'est requis : les mots de passe sont hachés avec
scrypt et un sel aléatoire.

## Option A — Hostinger Cloud / Business (application Node.js dans hPanel)

1. **Préparer l'archive** sur votre poste :
   ```bash
   npm ci --include=dev
   npm test
   npm run build
   ```
   Le dossier `dist/` contient le site construit.
2. Dans **hPanel → Sites web → Ajouter → Application Node.js** (libellé selon la version de hPanel) :
   - importez le dépôt Git (ou l'archive du projet **avec** `dist/`) ;
   - **Version de Node** : 22 ;
   - **Commande de build** : `npm ci --include=dev && npm run build` (ou laissez vide si vous envoyez déjà `dist/`).
     `--include=dev` est indispensable : si la plateforme définit `NODE_ENV=production` pendant l'installation,
     l'installation sans cette option saute les outils de build (`vite`) et la construction échoue ;
   - **Commande de démarrage** : `npm start` (lance `node server/index.js`) ;
   - **Fichier d'entrée** si demandé : `server/index.js`.
3. Ajoutez la variable `DATA_DIR` vers un dossier persistant de votre espace (par ex. `/home/<compte>/lableague-data`)
   et `TRUST_PROXY=1` (voir le tableau ci-dessus).
4. Démarrez l'application, puis ouvrez `https://votre-domaine/api/health` : la réponse doit être `{"ok":true,…}`
   avec la version déployée (`version`, `commit`).
5. Activez le **SSL** (Let's Encrypt) dans hPanel : le client passe automatiquement en `wss://`.

## Option B — VPS Hostinger (Ubuntu) avec PM2 et Nginx

```bash
# 1. Node.js 22 et outils
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs nginx
sudo npm install -g pm2

# 2. Code
sudo mkdir -p /opt/lableague /var/lib/lableague && sudo chown $USER /opt/lableague /var/lib/lableague
git clone <votre-dépôt> /opt/lableague && cd /opt/lableague
npm ci --include=dev && npm test && npm run build

# 3. Service (écoute locale seulement : Nginx est la seule porte d'entrée) — configuration fournie
pm2 start deploy/ecosystem.config.cjs     # « lableague », une instance, mode fork, DATA_DIR=/var/lib/lableague
pm2 save && pm2 startup
pm2 install pm2-logrotate                 # rotation des journaux (~/.pm2/logs/)
```

`deploy/ecosystem.config.cjs` fixe **une seule instance en mode fork** : les comptes vivent dans un fichier JSON
tenu en mémoire par le processus. Ne passez jamais en mode cluster : le fichier de données est protégé par un
**verrou** (`lableague.json.lock`), une deuxième instance refuserait de démarrer
(`[démarrage impossible] fichier de données déjà utilisé par un autre serveur…`). PM2 laisse 10 s au serveur pour
s'arrêter proprement (écriture des données).

**Alternative sans PM2 : systemd.** Le fichier `deploy/lableague.service` (utilisateur dédié, relance sur échec,
arrêt propre, seul `/var/lib/lableague` inscriptible) s'installe avec les commandes écrites en tête du fichier ;
journal : `journalctl -u lableague -f`. Variables supplémentaires dans `/etc/lableague.env`.

Configuration Nginx : le fichier prêt à l'emploi **`deploy/nginx.conf`** (à copier dans
`/etc/nginx/sites-available/lableague`) contient tout ce qu'il faut, avec ses étapes en tête de fichier :

- le bloc `Upgrade` / `Connection`, indispensable au WebSocket (`/ws`) ;
- `X-Forwarded-For` (adresse réelle des joueurs pour les limites par IP) et **`X-Forwarded-Proto`** : sans lui,
  le serveur ne sait pas que la page est servie en HTTPS et n'envoie jamais l'en-tête **HSTS** ;
- la **compression gzip** de ce qui n'est pas déjà compressé (Nginx ne compresse par défaut que le HTML ; le
  client, lui, arrive déjà précompressé du serveur Node, voir « Mise à jour ») ;
- la **redirection HTTP → HTTPS** et le chemin `/.well-known/acme-challenge/` pour le certificat Let's Encrypt.

```bash
sudo apt-get install -y certbot
sudo cp deploy/nginx.conf /etc/nginx/sites-available/lableague   # puis suivre les étapes 1 et 2 en tête du fichier
```

## Mise à jour

```bash
cd /opt/lableague && git pull && npm ci --include=dev && npm test && npm run build && pm2 restart lableague
```

`npm run build` construit le client puis le **précompresse** (`.br` et `.gz` à côté de chaque fichier
JavaScript/CSS/JSON/SVG, `scripts/compress-dist.mjs`) : le serveur envoie la variante que le navigateur accepte
(2,0 Mo → 0,57 Mo en Brotli), même sans Nginx (Hostinger Cloud, Docker). Les sons et images ne sont jamais
compressés et gardent leurs plages d'octets (lecture des médias).

Au premier démarrage d'une version qui change le format des données, le serveur **copie d'abord le fichier tel
quel** dans `backups/lableague-avant-v<N>-depuis-v<M>-<date>.json` (hors rotation quotidienne, effacée après
`MIGRATION_BACKUP_DAYS` jours, 30 par défaut), puis le
migre, puis l'écrit (journal : `données migrées`). Un fichier écrit par une version **plus récente** du serveur
(retour arrière du code) est refusé sans être modifié : remettez la version récente ou restaurez une copie.

Le serveur s'arrête proprement sur `SIGTERM`/`SIGINT` (les données en attente sont écrites sur disque).
Les onglets restés ouverts sur l'ancienne version affichent **« Nouvelle version — recharger »** : si le protocole
temps réel a changé, ils arrêtent le jeu en ligne proprement au lieu de se casser ; sinon le rechargement est
simplement conseillé. Si le port est déjà occupé au démarrage, le serveur s'arrête avec un message explicite
(`[démarrage impossible] le port 8787 est déjà utilisé…`) et le code de sortie 1.

## Sauvegarde et restauration

Le serveur copie lui-même `lableague.json` **une fois par jour** dans `backups/` (à côté du fichier de
données, donc dans `DATA_DIR/backups/`), au démarrage puis toutes les 24 h. Chaque copie porte la date :
`lableague-AAAA-MM-JJ.json`. Une seule copie par jour ; les `BACKUP_KEEP` dernières (7 par défaut) sont
conservées, les plus anciennes sont effacées. `GET /api/health` renvoie la date de la dernière copie
(champ `backup`). Les copies ne contiennent rien de plus que le fichier de données (pseudo + mot de
passe haché, progression, classement) — pensez à limiter l'accès au dossier.

### Restaurer une copie (pas à pas)

Exemple avec `DATA_DIR=/var/lib/lableague` et PM2 ; adaptez le chemin et la commande d'arrêt.

1. **Arrêtez le service** : `pm2 stop lableague`.
2. **Vérifiez la copie à remettre** (la plus récente, ou celle d'avant l'incident) :
   ```bash
   ls -t /var/lib/lableague/backups/
   node -e "JSON.parse(require('fs').readFileSync('/var/lib/lableague/backups/lableague-AAAA-MM-JJ.json','utf8'));console.log('copie lisible')"
   ```
3. **Conservez le fichier actuel au cas où** : `mv /var/lib/lableague/lableague.json /var/lib/lableague/lableague.cassé.json`
   (le serveur refuse de toute façon de démarrer sur un fichier illisible, sans jamais l'écraser).
4. **Remettez la copie** : `cp /var/lib/lableague/backups/lableague-AAAA-MM-JJ.json /var/lib/lableague/lableague.json`.
5. **Redémarrez** : `pm2 start lableague` (ou `pm2 restart lableague`), puis vérifiez
   `GET /api/health` → `{"ok":true,…}` et reconnectez un compte connu.
6. Les données postérieures à la copie (comptes créés, matchs joués depuis) sont perdues : prévenez les joueurs.

### Copie hors site (à mettre en place par l'exploitant)

Les copies locales ne protègent pas d'une perte du disque ou du VPS. `scripts/backup-offsite.mjs` est un
**modèle prêt à l'emploi** : il relit et vérifie le fichier de données, le compresse et l'envoie avec **rclone**
(S3, Backblaze B2, SFTP, Google Drive…) ou l'outil **aws** (S3). Il faut un compte de stockage (PO) et l'outil
configuré une fois sur le serveur (`rclone config`) ; les secrets restent dans rclone/aws, jamais dans le dépôt.

```bash
# essai (n'envoie rien) puis planification quotidienne à 3 h 30 (crontab -e de l'utilisateur du service)
DATA_DIR=/var/lib/lableague OFFSITE_REMOTE=b2:mon-bucket/lableague node scripts/backup-offsite.mjs --dry-run
30 3 * * * cd /opt/lableague && DATA_DIR=/var/lib/lableague OFFSITE_REMOTE=b2:mon-bucket/lableague /usr/bin/node scripts/backup-offsite.mjs >> /var/log/lableague-offsite.log 2>&1
# test de restauration d'une copie téléchargée (relit, compte les comptes, ne modifie rien)
node scripts/backup-offsite.mjs --check lableague-20261020T033000Z.json.gz
```

Variables : `OFFSITE_TOOL` (`rclone` par défaut, ou `aws`), `OFFSITE_REMOTE` (destination),
`OFFSITE_KEEP_DAYS` (rclone : rétention distante, 30 jours par défaut ; avec aws, utilisez une règle d'expiration
du bucket). Faites un test de restauration au moins une fois par trimestre.

## Journal, santé et supervision

- **Journal** : une ligne JSON par événement (`time`, `level`, `msg`, champs), sur la sortie standard
  (avertissements et erreurs sur la sortie d'erreur) — lisible par `pm2 logs`, `journalctl`, `docker logs` ou un
  collecteur. Jamais de mot de passe, de jeton ni d'adresse IP en clair (une étiquette anonyme `ipTag` permet de
  recouper). `LOG_LEVEL=debug` ajoute une ligne par requête API (`rid`, route, statut, durée) ; chaque réponse API
  porte un en-tête `x-request-id` repris dans le journal.
- **Santé** : `GET /api/health` répond `200 {"ok":true,"status":"ok",…}`, ou **`503`
  `{"ok":false,"status":"degraded","error":"DEGRADED"}` tant que la dernière sauvegarde des données a échoué**
  (disque plein, droits) — le jeu reste jouable, mais la progression ne serait plus conservée : il faut intervenir.
  Le serveur réessaie seul (2 s, 5 s, 15 s puis chaque minute). **Depuis Internet**, la réponse se limite à `ok`,
  `status`, `error`, `version`, `commit`, `proto`, `online` et `rooms`. **Détail** (requête locale directe, ex.
  `curl http://127.0.0.1:8787/api/health` sur le serveur, ou jeton `HEALTH_TOKEN`) : `save` (`lastSaveAt`,
  `error`, `failures`), `backup` / `backupError`, `loop` (retard de la boucle d'événements, ms : p50, p99, max),
  `cpuPct` (% d'un cœur), `elu`, `memory` (Mo), `roomsDetail`, `ws` (connexions, trames trop grosses `oversized`,
  débit dépassé `throttled`, lecteurs lents, refus), `http` (pages envoyées sans compression), `errors`
  (exceptions non interceptées, erreurs HTTP). Aucun chemin ni message d'erreur détaillé : des codes et des
  nombres. La santé a sa propre limite (600/min par adresse).
- **Supervision** (compte à créer par le PO, ex. UptimeRobot, Better Stack) : sonde HTTPS toutes les 1 à 5 minutes
  sur `https://votre-domaine/api/health`, alerte si le code n'est pas 200. Seuils conseillés pour un tableau de bord :
  `loop.p99Ms` > 100 ms ou `cpuPct` > 70 % de façon durable = serveur saturé (voir « Capacité »).

## Vérifications après mise en ligne (recette)

1. `GET /api/health` → `{"ok":true}`.
2. Page d'accueil en **français** par défaut, bascule **EN** mémorisée.
3. Créer un compte (pseudo + mot de passe), se déconnecter, se reconnecter.
4. Deux navigateurs différents : salle Manager privée par code → draft → match → rapport avec XP/ELO.
5. Arène : partie rapide dans deux navigateurs → les deux joueurs bougent, les bots complètent.
6. Supprimer un compte de test depuis le profil.

## Capacité

Une salle Arène simule 10 joueurs à 30 Hz et diffuse ~20 instantanés/s ; depuis D-002, une salle Manager fait
tourner le même moteur physique (×1, ×2 ou ×4). Le serveur est **un seul processus Node** : tout le jeu tient sur
**un cœur**. Mesures du 20/10/2026 avec `scripts/load-test.mjs` sur le nouveau moteur et l'IA v2 (valeurs brutes :
`docs/mesures/charge-2026-10-20.json`) :

| Type de salle (une salle = un match) | CPU par salle : moteur seul ¹ | CPU par salle : serveur réel + WebSocket ² | Salles à 70 % d'un cœur (prudent) | Débit sortant par joueur |
| --- | --- | --- | --- | --- |
| Arène, 1 humain + 9 bots | 0,41 % (40 salles) | ≈ 1,7 % (10 salles) | **≈ 40** | 12,5 Ko/s |
| Arène, 10 humains (soirée entre collègues) | 0,4 à 1,4 % (4 et 2 salles) | 2 à 4,3 % (2 et 4 salles) | **≈ 16** (160 joueurs) | 12 Ko/s |
| Manager ×4 contre un bot (vue 2D) | 0,95 % (40 salles) | ≈ 1,4 % (10 salles) | **≈ 45** | 17 Ko/s |
| Manager ×1, vue Stade 3D regardée | 0,67 % (20 salles) | ≈ 1,3 % (10 salles) | **≈ 50** | 24,5 Ko/s |

¹ `node scripts/load-test.mjs` (salles et clients simulés dans le même processus : moteur, IA, sérialisation).
² `node scripts/load-test.mjs --mode ws` (serveur réel lancé à part, vrais clients WebSocket, mesures du serveur lues
sur `/api/health`) : comprend la réception des commandes à 30 Hz et l'envoi des trames ; c'est le chiffre à retenir.

- Dans toutes les étapes en processus (jusqu'à 40 salles Arène, 40 salles Manager ×4, 20 salles 3D, ou le mélange
  10 Arène + 10 Manager ×4 + 5 Manager 3D = 22,6 % d'un cœur), le **facteur temps réel est resté à 1,00** (aucun pas de
  simulation perdu) et le retard p99 de la boucle d'événements ≤ 36 ms. Sous Windows le minuteur a une résolution de
  15,6 ms (retard médian « au repos » = 15,6 ms) : sous Linux, les retards sont plus bas.
- Mémoire : 45 à 130 Mo de RSS selon la charge. Débit : 100 joueurs d'Arène ≈ 1,25 Mo/s (≈ 10 Mbit/s) sortants.
- Machine de mesure : portable Intel Core i5-1135G7 (4 cœurs / 8 fils), Windows 11, Node 26.7, déjà chargée à 14–30 %
  par d'autres programmes (69 % pendant l'étape 3D en WebSocket) : les chiffres sont prudents. Un VPS récent à 1 vCPU
  dédié est du même ordre ; le jeu n'utilise qu'**un cœur** quelle que soit l'offre.
- **Limite suivante : le fichier de données JSON.** Chaque sauvegarde (au plus toutes les 1,5 s pendant le jeu) bloque
  le serveur le temps de sérialiser tous les comptes : ~0,1 s pour 1 000 comptes entièrement personnalisés (12 Mo),
  ~0,45 s pour 10 000 (122 Mo). Au-delà d'environ 1 000 comptes actifs, prévoir le passage à SQLite (`node:sqlite`,
  décision du PO).

Relancer la mesure sur le serveur cible avant l'ouverture (`node scripts/load-test.mjs --quick`, ~1 min, ou
`--mode ws` : serveur réel lancé à part et vrais clients WebSocket, mesures lues sur `/api/health`) : les
chiffres dépendent du processeur. Limites intégrées (configurables, voir le tableau des variables) : 500 salles dont
16 par adresse, une salle vide jamais lancée fermée dès que son créateur la quitte, 16 connexions temps réel par IP, messages de 8 Ko max (64 Ko pour le
profil des scientifiques, envoyé par différences), ~60 messages/s par connexion, contre-pression (un client qui ne
lit plus est déconnecté au-delà de 2 Mo en attente), 10 tentatives de connexion/inscription par minute et par IP,
blocage d'un pseudo pendant 15 minutes après 10 échecs, codes de salle de 6 caractères tirés au hasard
cryptographique.

## Option C — VPS avec Docker

```bash
docker build --build-arg APP_COMMIT=$(git rev-parse --short HEAD) -t lableague .
docker run -d --name lableague --restart unless-stopped --stop-timeout 15 -p 127.0.0.1:8787:8787 -e TRUST_PROXY=private -v lableague-data:/data lableague
```

`--stop-timeout 15` laisse au serveur le temps d'écrire ses données à l'arrêt. Le `HEALTHCHECK` de l'image suit
`PORT` et passe le conteneur « unhealthy » si `/api/health` répond 503 (sauvegardes en échec). Journal :
`docker logs -f lableague`. Le contexte de construction exclut données, secrets (`.env`), tests et outillage
(`.dockerignore`).

Placez Nginx (`deploy/nginx.conf`, option B) devant le conteneur pour le HTTPS et le WebSocket ; le port n'est publié
que sur `127.0.0.1` (Nginx est la seule porte d'entrée) et `TRUST_PROXY=private` fait croire l'adresse transmise par
ce Nginx, vu depuis le réseau Docker. Les données persistent dans le volume `lableague-data` (à sauvegarder).
