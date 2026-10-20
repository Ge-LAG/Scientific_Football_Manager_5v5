// URLs des fichiers de la banque CC0 (src/audio/assets/**.mp3), résolues par Vite au build : fichiers hachés sous
// /assets/ (cache immuable côté serveur), jamais intégrés en data: (la CSP `connect-src 'self'` bloquerait fetch).
// Module réservé au navigateur (import.meta.glob) : le moteur le charge dynamiquement et retombe sur la synthèse
// s'il est indisponible. Clés : chemins relatifs au dossier assets (ex. "crowd/bed_1.mp3"), comme manifest.js.
const files = import.meta.glob("./assets/**/*.mp3", { query: "?url&no-inline", import: "default", eager: true });

export const ASSET_URLS = Object.freeze(Object.fromEntries(Object.entries(files).map(([k, url]) => [k.replace(/^\.\/assets\//, ""), url])));
