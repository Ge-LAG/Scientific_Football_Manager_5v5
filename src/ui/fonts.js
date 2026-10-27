// Polices de l'interface (W-062 A2) : piles CSS partagées avec les textes dessinés sur canevas (vue 3D, terrain 2D,
// carte de partage) et attente de leur chargement avant de dessiner une texture une fois pour toutes.
// Les fichiers sont auto-hébergés (src/ui/fonts.css, public/fonts/) ; un canevas ne déclenche pas toujours le
// téléchargement d'une police : fontsReady() le demande explicitement.
export const FONT = {
  display: '"Unbounded", "Segoe UI", system-ui, sans-serif', // titres, logo-type, scores des écrans de résultat
  ui: '"Saira Condensed", "Arial Narrow", "Segoe UI", system-ui, sans-serif', // navigation, boutons, surtitres, étiquettes
  num: '"Saira", "Segoe UI", system-ui, sans-serif', // chiffres (tabulaires), chronos, notes
  body: '"Inter", "Segoe UI", system-ui, -apple-system, sans-serif', // texte courant
};

// police CSS d'un canevas : canvasFont(700, 24, "ui") → '700 24px "Saira Condensed", …'
export const canvasFont = (weight, px, family = "ui") => `${weight} ${px}px ${FONT[family] || FONT.ui}`;

// faces utilisées par les canevas du jeu (une graisse suffit : les fichiers sont variables)
export const CANVAS_FACES = [canvasFont(700, 16, "ui"), canvasFont(800, 16, "ui"), canvasFont(700, 16, "num"), canvasFont(800, 16, "display")];

// Promesse résolue quand les faces demandées sont prêtes (ou après `timeout` ms, ou tout de suite sans API
// FontFaceSet) ; ne rejette jamais : au pire, le texte est dessiné avec la police de repli.
export function fontsReady(faces = CANVAS_FACES, { doc = globalThis.document, timeout = 2500 } = {}) {
  const set = doc?.fonts;
  if (!set || typeof set.load !== "function") return Promise.resolve(false);
  const all = Promise.all(faces.map(f => Promise.resolve().then(() => set.load(f)).catch(() => []))).then(() => true);
  let timer;
  const late = new Promise(res => { timer = setTimeout(() => res(false), timeout); });
  return Promise.race([all, late]).finally(() => clearTimeout(timer));
}
