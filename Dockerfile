# Pro Scientific Soccer (anciennement Lab League) — image de production (site + API + WebSocket sur un seul port)
# Construction : docker build --build-arg APP_COMMIT=$(git rev-parse --short HEAD) -t lableague .
# Lancement (derrière le Nginx de l'hôte, voir deploy/HOSTINGER.md, option C) :
#   docker run -d --name lableague --restart unless-stopped --stop-timeout 15 -p 127.0.0.1:8787:8787 \
#     -e TRUST_PROXY=private -v lableague-data:/data lableague
FROM node:22-alpine AS build
WORKDIR /app
# commit affiché (/api/health, réglages) : le dossier .git n'est pas copié dans l'image
ARG APP_COMMIT=
ENV APP_COMMIT=$APP_COMMIT
COPY package*.json ./
# --include=dev : les outils de build (vite) sont des devDependencies, même si NODE_ENV=production est défini (B15)
RUN npm ci --include=dev
COPY . .
# build = Vite + précompression .br/.gz (scripts/compress-dist.mjs), puis retrait des outils de build
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
WORKDIR /app
ARG APP_COMMIT=
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787 DATA_DIR=/data LOG_LEVEL=info APP_COMMIT=$APP_COMMIT
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/server ./server
COPY --from=build /app/shared ./shared
RUN mkdir -p /data && chown node:node /data
VOLUME ["/data"]
EXPOSE 8787
USER node
# Arrêt : SIGTERM → le serveur écrit ses données (≤ 8 s) ; « --stop-timeout 15 » au lancement laisse ce délai.
STOPSIGNAL SIGTERM
# suit PORT si on le change au lancement (-e PORT=…) ; /api/health répond 503 si la dernière sauvegarde des
# données a échoué (disque plein…) : le conteneur passe alors « unhealthy »
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD wget -qO- "http://127.0.0.1:${PORT}/api/health" > /dev/null || exit 1
CMD ["node", "server/index.js"]
