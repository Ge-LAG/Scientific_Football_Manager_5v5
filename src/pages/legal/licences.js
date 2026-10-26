// Données de la page « Licences » (W-064 A5), sans React : registre audio (src/audio/assets/CREDITS.json),
// polices (section « Polices » de LICENCES.md, tenue par le lot interface) et bibliothèques logicielles (MIT).
// tests/platform-legal.test.js vérifie ces données contre les vrais fichiers (crédits, node_modules/*/LICENSE).

/**
 * Sons publiés, regroupés par page source (un pack Kenney fournit plusieurs fichiers) : seule la partie « ids » du
 * registre est publiée ; les enregistrements retenus (« held ») ne sont pas dans le jeu et n'apparaissent pas.
 */
export function audioWorks(credits) {
  const bySource = new Map();
  for (const [id, files] of Object.entries(credits?.ids || {})) {
    for (const f of Array.isArray(files) ? files : []) {
      if (!f || typeof f !== "object") continue;
      const key = f.source || `${f.author}|${f.title}`;
      let w = bySource.get(key);
      if (!w) { w = { title: "", titles: [], author: String(f.author || ""), source: String(f.source || ""), licence: String(f.licence || ""), licenceUrl: String(f.licenceUrl || ""), files: [], ids: [] }; bySource.set(key, w); }
      if (f.title && !w.titles.includes(String(f.title))) w.titles.push(String(f.title));
      if (f.file && !w.files.includes(f.file)) w.files.push(f.file);
      if (!w.ids.includes(id)) w.ids.push(id);
    }
  }
  const works = [...bySource.values()];
  for (const w of works) {
    w.files.sort();
    // un pack (Kenney) : « Digital Audio — threeTone1.ogg », « Digital Audio — … » → « Digital Audio »
    const packs = new Set(w.titles.map(t => t.split(" — ")[0]));
    w.title = w.titles.length <= 1 ? (w.titles[0] || "") : packs.size === 1 ? [...packs][0] : w.titles.join(", ");
    delete w.titles;
  }
  return works.sort((a, b) => a.author.localeCompare(b.author, "fr") || a.title.localeCompare(b.title, "fr"));
}

/** Texte d'une section « ## Titre » d'un document Markdown (jusqu'au titre de même niveau suivant), ou "". */
export function markdownSection(md, title) {
  const lines = String(md || "").split(/\r?\n/);
  const start = lines.findIndex(l => /^##\s/.test(l) && l.replace(/^##\s+/, "").trim().toLowerCase().startsWith(title.toLowerCase()));
  if (start < 0) return "";
  let end = lines.findIndex((l, i) => i > start && /^##\s/.test(l));
  if (end < 0) end = lines.length;
  return lines.slice(start + 1, end).join("\n");
}

const cells = line => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(c => c.trim());

/** Premier tableau Markdown d'un texte : { head: [...], rows: [[...]] }, ou null. */
export function firstTable(md) {
  const lines = String(md || "").split(/\r?\n/);
  const i = lines.findIndex((l, k) => /^\s*\|/.test(l) && /^\s*\|?\s*:?-{2,}/.test(lines[k + 1] || ""));
  if (i < 0) return null;
  const head = cells(lines[i]);
  const rows = [];
  for (let k = i + 2; k < lines.length && /^\s*\|/.test(lines[k]); k++) rows.push(cells(lines[k]));
  return { head, rows };
}

// Bibliothèques incluses dans le jeu (navigateur) ou dans le serveur, toutes sous licence MIT. `holders` reprend les
// titulaires des droits tels qu'écrits dans le fichier LICENSE de chaque paquet (vérifié par les tests).
export const SOFTWARE = Object.freeze([
  { name: "React", pkg: "react", url: "https://react.dev", holders: ["Meta Platforms, Inc. and affiliates"], role: { fr: "interface du jeu", en: "game interface" } },
  { name: "React DOM", pkg: "react-dom", url: "https://react.dev", holders: ["Meta Platforms, Inc. and affiliates"], role: { fr: "affichage de l'interface dans le navigateur", en: "renders the interface in the browser" } },
  { name: "Scheduler", pkg: "scheduler", url: "https://react.dev", holders: ["Meta Platforms, Inc. and affiliates"], role: { fr: "ordonnancement de React", en: "React scheduling" } },
  { name: "three.js", pkg: "three", url: "https://threejs.org", holders: ["three.js authors"], role: { fr: "rendu 3D de l'Arène et du stade", en: "3D rendering of the Arena and stadium" } },
  { name: "Vite", pkg: "vite", url: "https://vite.dev", holders: ["VoidZero Inc. and Vite contributors"], role: { fr: "construction du jeu (petit code de chargement des modules inclus)", en: "builds the game (small module-loading helper included)" } },
  { name: "ws", pkg: "ws", url: "https://github.com/websockets/ws", holders: ["Einar Otto Stangvik", "Arnout Kazemier and contributors"], role: { fr: "temps réel du serveur (WebSocket)", en: "server real-time connections (WebSocket)" } },
]);

export const MIT_TEXT = `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;
