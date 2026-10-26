// Pro Scientific Soccer — configuration PM2 (VPS, option B de deploy/HOSTINGER.md).
//   cd /opt/lableague && pm2 start deploy/ecosystem.config.cjs && pm2 save && pm2 startup
//   pm2 install pm2-logrotate            # rotation des journaux (~/.pm2/logs/lableague-*.log)
//   pm2 logs lableague                   # une ligne JSON par événement (LOG_FORMAT=pretty pour du texte)
//
// UNE seule instance, en mode « fork » : les comptes vivent dans un fichier JSON tenu en mémoire par le processus.
// Le mode « cluster » (ou instances > 1) lancerait plusieurs écrivains sur le même fichier : le verrou de données
// (server/lock.js) refuserait de démarrer les suivants, et sans lui le dernier qui écrit effacerait les autres.
// Le nom « lableague » est l'identifiant d'exploitation historique (ne pas le renommer sur un serveur en service).
const path = require("node:path");

module.exports = {
  apps: [
    {
      name: "lableague",
      cwd: path.resolve(__dirname, ".."), // racine du dépôt, où que soit installé le code
      script: "server/index.js",
      exec_mode: "fork",
      instances: 1,
      autorestart: true,
      min_uptime: "20s",                  // un démarrage qui échoue (port occupé, données verrouillées…) n'est pas relancé en boucle
      max_restarts: 15,
      exp_backoff_restart_delay: 500,
      kill_timeout: 10000,                // SIGINT puis 10 s : le serveur écrit ses données (arrêt propre ≤ 8 s)
      max_memory_restart: "1G",
      time: false,                        // le journal JSON porte déjà son horodatage
      merge_logs: true,
      env: {
        NODE_ENV: "production",
        HOST: "127.0.0.1",                // Nginx (deploy/nginx.conf) est la seule porte d'entrée
        PORT: "8787",
        DATA_DIR: "/var/lib/lableague",   // dossier persistant, sauvegardé (copies quotidiennes dans backups/)
        LOG_LEVEL: "info",
        // TRUST_PROXY : défaut « loopback » = Nginx sur la même machine ; voir deploy/HOSTINGER.md
      },
    },
  ],
};
