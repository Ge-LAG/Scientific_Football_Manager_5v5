// Compression des réponses (W-064 A3). Stratégie retenue : fichiers PRÉCOMPRESSÉS au build (.br et .gz à côté de
// chaque fichier texte de dist/, scripts/compress-dist.mjs) + négociation Accept-Encoding dans le serveur Node.
// Pourquoi pas seulement le gzip de Nginx : l'hébergement Hostinger Cloud (option A) ne passe pas par notre Nginx,
// Docker publié sans proxy non plus ; Brotli niveau 11 précalculé est ~15–20 % plus petit que le gzip à la volée et
// ne coûte aucun CPU par requête. Nginx garde son gzip pour le reste (il ne recompresse pas une réponse déjà encodée).
//
// Compatibilité avec les plages d'octets (W-058, lecture des médias) : les deux mécanismes ne se croisent jamais.
//  - seuls les types TEXTE sont compressés (JS, CSS, JSON, SVG, HTML…) ; les médias (mp3, png, woff2…) déjà
//    compressés ne le sont jamais et gardent leurs plages ;
//  - une requête AVEC Range reçoit toujours la représentation d'origine (identité), plages comprises ;
//  - une réponse compressée annonce « Accept-Ranges: none » et une étiquette (ETag) propre à son encodage : un
//    navigateur ne tentera donc jamais de reprendre un téléchargement compressé par une plage d'octets ;
//  - « Vary: Accept-Encoding » sur tous les types compressibles (caches et CDN gardent une copie par encodage).
export const COMPRESSIBLE_EXT = new Set([".js", ".mjs", ".css", ".json", ".svg", ".html", ".txt", ".md", ".webmanifest", ".wasm", ".xml", ".map", ".ico"]);
export const MIN_COMPRESS_BYTES = 1024; // en dessous, l'en-tête coûte plus que le gain
export const ENCODINGS = [["br", ".br"], ["gzip", ".gz"]]; // ordre de préférence à qualité égale

/** Accept-Encoding → Map(codage → qualité). */
export function parseAcceptEncoding(header) {
  const out = new Map();
  if (typeof header !== "string") return out;
  for (const part of header.split(",")) {
    const [name, ...params] = part.trim().toLowerCase().split(";");
    if (!name) continue;
    let q = 1;
    // qualité illisible : codage ignoré (q = 0) plutôt que supposé accepté
    for (const p of params) { const m = /^\s*q\s*=\s*(.*?)\s*$/.exec(p); if (m) q = /^[0-9.]+$/.test(m[1]) ? Math.max(0, Math.min(1, Number(m[1]) || 0)) : 0; }
    out.set(name.trim(), q);
  }
  return out;
}

/** Codages acceptés parmi `available`, du préféré au moins préféré (q > 0 ; « * » couvre les codages non cités). */
export function acceptedEncodings(header, available = ENCODINGS.map(e => e[0])) {
  const acc = parseAcceptEncoding(header);
  const star = acc.get("*");
  const q = name => (acc.has(name) ? acc.get(name) : name === "gzip" && acc.has("x-gzip") ? acc.get("x-gzip") : star ?? 0);
  return available.map((name, i) => ({ name, q: q(name), i })).filter(e => e.q > 0).sort((a, b) => b.q - a.q || a.i - b.i).map(e => e.name);
}

export const isCompressible = ext => COMPRESSIBLE_EXT.has(String(ext).toLowerCase());
