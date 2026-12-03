// Navigation principale (W-062 A3) — modèle PUR partagé par l'en-tête, le menu « Plus » et la barre d'onglets.
// Chaque page a une priorité : la barre de l'en-tête n'affiche que ce qui tient, le reste passe dans le menu « Plus »
// (styles.css lit l'attribut data-nav de l'en-tête : .pri-1 / .pri-2 / .pri-3).
// La largeur de la fenêtre donne le palier MAXIMAL :
//   lg  ≥ 1251 px : les 9 pages dans la barre, pas de menu « Plus » (icônes des liens à partir de 1440 px) ;
//   md  1000–1250 : priorités 1 et 2 dans la barre, priorité 3 dans « Plus » ;
//   sm   681–999  : priorité 1 dans la barre, priorités 2 et 3 dans « Plus » ;
//   tab  ≤ 680    : barre d'onglets en bas (Accueil, Labo, Arène, Scientifiques + « Plus »), le reste dans le volet « Plus ».
// Puis la MESURE du contenu resserre si besoin (revue du lot, texte à 115 / 130 %, pseudo de 20 caractères, anglais) :
// palier suivant tant que les liens passeraient sous la zone de droite, puis « compact » (logo réduit, langue dans les
// réglages, compte en icône) avec les 3 pages principales, enfin « xs » (toutes les pages dans « Plus »).
// fitNav() choisit, AppHeader mesure.
// Aucune dépendance au DOM : testé sous Node.

export const NAV = Object.freeze([
  { id: "home", to: "/", icon: "home", key: "nav.home", pri: 2, tab: true },
  { id: "manager", to: "/manager", icon: "flask", key: "nav.manager", pri: 1, tab: true },
  { id: "arena", to: "/arena", icon: "stadium", key: "nav.arena", pri: 1, tab: true },
  { id: "roster", to: "/roster", icon: "users", key: "nav.roster", pri: 1, tab: true },
  { id: "powerups", to: "/powerups", icon: "bolt", key: "nav.powerups", pri: 3 },
  { id: "club", to: "/club", icon: "shield", key: "nav.club", pri: 3 },
  { id: "look", to: "/look", icon: "shirt", key: "nav.look", pri: 2 },
  { id: "leaderboard", to: "/leaderboard", icon: "trophy", key: "nav.leaderboard", pri: 3 },
  { id: "help", to: "/help", icon: "help", key: "nav.help", pri: 3 },
].map(Object.freeze));

// Bornes des paliers (largeur de la fenêtre en px CSS), identiques aux media queries.
export const NAV_BREAKPOINTS = Object.freeze({ tabbar: 680, sm: 999, md: 1250 });

const MATCH = {
  home: p => p === "/",
  manager: p => p === "/manager" || p.startsWith("/manager/"),
  arena: p => p === "/arena" || p.startsWith("/arena/"),
  roster: p => p === "/roster" || p.startsWith("/roster/") || p.startsWith("/player/"),
  powerups: p => p === "/powerups",
  club: p => p === "/club",
  look: p => p === "/look" || p.startsWith("/look/"),
  leaderboard: p => p === "/leaderboard" || p.startsWith("/u/"),
  help: p => p === "/help",
};

/** Page de la navigation correspondant au chemin (« /player/curie » → « roster »), ou null (réglages, profil…). */
export const activeNav = path => NAV.find(n => MATCH[n.id](String(path || "/")))?.id ?? null;

// largeur à partir de laquelle les liens de la barre portent leur icône (palier lg seulement)
export const NAV_ICONS_MIN = 1440;
// paliers de la barre de l'en-tête, du plus large au plus serré (« tab » : barre d'onglets du bas, à part)
export const BAR_TIERS = Object.freeze(["lg", "md", "sm", "xs"]);

/** Palier de navigation MAXIMAL pour une largeur de fenêtre. */
export function navTier(width) {
  const w = Number(width) || 0;
  if (w <= NAV_BREAKPOINTS.tabbar) return "tab";
  if (w <= NAV_BREAKPOINTS.sm) return "sm";
  if (w <= NAV_BREAKPOINTS.md) return "md";
  return "lg";
}

/** Page affichée dans la barre de l'en-tête à ce palier (palier « tab » : barre d'onglets du bas). */
export function inBar(item, tier) {
  if (tier === "tab") return !!item.tab;
  if (tier === "xs") return false;
  if (tier === "sm") return item.pri <= 1;
  if (tier === "md") return item.pri <= 2;
  return true;
}

/**
 * Essais d'affichage de l'en-tête pour cette largeur, du plus large au plus serré : { tier, icons, compact }.
 * Le premier est celui de la largeur (navTier) ; les suivants ne font que resserrer.
 */
export function navFitSteps(width) {
  const w = Number(width) || 0, base = navTier(w);
  if (base === "tab") return [{ tier: "tab", icons: false, compact: false }];
  const steps = [];
  if (base === "lg" && w >= NAV_ICONS_MIN) steps.push({ tier: "lg", icons: true, compact: false });
  for (const tier of BAR_TIERS.slice(BAR_TIERS.indexOf(base), BAR_TIERS.indexOf("xs"))) steps.push({ tier, icons: false, compact: false });
  // les pages principales (Labo, Arène, Scientifiques) passent avant la langue et le libellé du compte (réglages, infobulle)
  steps.push({ tier: "sm", icons: false, compact: true }, { tier: "xs", icons: false, compact: true });
  return steps;
}

/** Premier essai dont le contenu tient (fits(step) → booléen, mesure injectée), sinon le plus serré. */
export function fitNav(width, fits) {
  const steps = navFitSteps(width);
  return steps.find(s => fits(s)) || steps[steps.length - 1];
}

/** Pages du menu « Plus » (ou du volet « Plus » sur téléphone) à ce palier, dans l'ordre de la navigation. */
export const overflowNav = tier => NAV.filter(n => !inBar(n, tier));

/** Le menu « Plus » existe-t-il à ce palier ? (non : tout tient dans la barre) */
export const hasOverflow = tier => overflowNav(tier).length > 0;

// ── Titre de la page (document.title, annonce aux lecteurs d'écran au changement de page) ──
const LEGAL_DOCS = new Set(["notice", "privacy", "licences"]);
const decode = s => { try { return decodeURIComponent(s); } catch { return s; } };
/**
 * Titre d'un chemin : { key, params } (clé i18n), { player: id } (fiche : nom du scientifique) ou { home: true }
 * (accueil : le nom du jeu seul). user : pseudo du compte connecté (page « profil »).
 */
export function routeTitle(path, { user = null } = {}) {
  const seg = String(path || "/").split("/").filter(Boolean);
  switch (seg[0]) {
    case undefined: return { home: true };
    case "player": return { player: seg[1] || "" };
    case "account": return { key: "nav.login" };
    case "profile": return user ? { key: "nav.profileOf", params: { pseudo: user } } : { key: "nav.login" };
    case "u": return { key: "nav.profileOf", params: { pseudo: decode(seg[1] || "") } };
    case "settings": return { key: "nav.settings" };
    case "create": return { key: "creator.title" };
    case "tournaments": return { key: "tourney.title" };
    case "bench": return { key: "bench.title" };
    case "legal": return { key: "legal." + (LEGAL_DOCS.has(seg[1]) ? seg[1] : "notice") };
    case "join": return { key: "mr.room" };
    case "manager": if (seg[1] === "season") return { key: "season.title" }; break;
    default: break;
  }
  const item = NAV.find(n => n.id === activeNav(path));
  return item && item.id !== "home" ? { key: item.key } : { home: true };
}

// ── Routeur : défilement et transitions ──
export const sectionOf = path => String(path || "/").split("/").filter(Boolean)[0] || "";
// pages dont les sous-chemins sont des onglets ou un choix dans la même page (vestiaire : scientifique, apparence /
// statistiques ; fiche : précédent / suivant) : le défilement est conservé et rien n'est animé (A7 : saut de défilement)
const SAME_PAGE = new Set(["look", "player", "create", "tournaments"]);
export const samePage = (prev, next) => { const s = sectionOf(prev); return s === sectionOf(next) && SAME_PAGE.has(s); };
const inMatch = path => /^\/(manager|arena)\/play(\/|$)/.test(String(path || "")) || sectionOf(path) === "join";

/** Remonter en haut de la page lors de ce changement de chemin ? (oui, sauf à l'intérieur d'une même page) */
export const resetScrollOn = (prev, next) => prev !== next && !samePage(prev, next);

/**
 * Transition de page (View Transitions API) pour ce changement de chemin : "page" (fondu glissé) ou "none".
 * Jamais avec les effets réduits, sans l'API, à l'intérieur d'une même page, ni vers / depuis une salle de jeu
 * (vue 3D plein écran, coup d'envoi : l'instantané de l'ancienne page masquerait le match).
 */
export function transitionKind(prev, next, { reduced = false, supported = false } = {}) {
  if (!supported || reduced || prev === next) return "none";
  if (inMatch(prev) || inMatch(next) || samePage(prev, next)) return "none";
  return "page";
}
