// Marque du jeu : source unique du nom affiché (en-tête, accueil, pied de page, partage, journal serveur, index.html).
// Le nom reste en anglais dans les deux langues (nom propre). Les identifiants techniques hérités de l'ancien nom
// (clés localStorage « ll.* », window.__ll3d / __llGame / __llLocal, fichier data/lableague.json, ids d'exploitation)
// ne changent pas : les renommer déconnecterait les joueurs ou viderait la base.

export const BRAND = Object.freeze({
  name: "Pro Scientific Soccer",
  short: "PSS",
  legacy: "Lab League",
  tagline: Object.freeze({
    fr: "Là où la science rencontre le football",
    en: "Where science meets football",
  }),
  // Couleurs de marque : néons du logo, fond de nuit (--bg du site, theme-color, icônes) et encre (texte sur fond clair).
  // src/ui/brandArt.js les reprend telles quelles (PALETTE) : une seule source.
  colors: Object.freeze({ cyan: "#00f0ff", magenta: "#ff00e5", lime: "#b8ff00", night: "#050508", ink: "#0a0c18" }),
});

/** Slogan dans la langue demandée (français par défaut). */
export const brandTagline = lang => BRAND.tagline[lang] || BRAND.tagline.fr;

/** Paramètres du pied de page (« footer.text » : {brand}, {legacy}, {tagline}) dans la langue demandée. */
export const footerParams = lang => ({ brand: BRAND.name, legacy: BRAND.legacy, tagline: brandTagline(lang) });

/** Première ligne du texte de partage d'un résultat : « Pro Scientific Soccer — Labo Alpha 2-1 Labo Oméga ». */
export function shareLine(home, away) {
  const side = s => ({ name: String(s?.name ?? "?"), score: Number.isFinite(s?.score) ? s.score : 0 });
  const h = side(home), a = side(away);
  return `${BRAND.name} — ${h.name} ${h.score}-${a.score} ${a.name}`;
}

// Pseudos réservés liés à la marque (ancienne et nouvelle) : comparés sans casse ni séparateurs (_ - .).
export const BRAND_PSEUDOS = Object.freeze(["lableague", "proscientificsoccer", "pss", "prosoccer"]);
export const isBrandPseudo = pseudo => BRAND_PSEUDOS.includes(String(pseudo).toLowerCase().replace(/[_\-.]/g, ""));
