// Logique pure du rapport de match Manager (testable sans React) : résultat transmis aux défis du jour.
import { getPlayer } from "../../../shared/data/content.js";

// Résultat d'un match Manager pour les défis (shared/challenges.js applyMatch) : buts, tirs cadrés,
// possession, stratégie finale, niveau du bot adverse, domaines des scientifiques alignés et des buteurs.
// code : code de la salle (identifiant du match, dédoublonnage) ; mySide : "home" | "away".
export function challengePayload(report, setup, mySide, code) {
  const r = report; const oppSide = mySide === "home" ? "away" : "home";
  const my = r.teams[mySide], opp = r.teams[oppSide];
  const dom = id => getPlayer(id)?.domaine;
  const played = r.players.filter(p => p.side === mySide).map(p => p.id);
  const alignedIds = played.length ? played : (setup?.[mySide]?.lineup || []);
  return {
    id: code ? `m:${code}:${mySide}` : undefined,
    mode: "manager", win: my.score > opp.score, goalsFor: my.score, onTarget: my.stats.onTarget, possession: my.stats.possession,
    strategy: my.strategy, bot: setup?.[oppSide]?.bot || null,
    domaines: alignedIds.map(dom).filter(Boolean),
    scorerDomaines: r.players.filter(p => p.side === mySide && p.stats.goals > 0).map(p => dom(p.id)).filter(Boolean),
  };
}

// Buteurs d'une équipe (noms uniques, les buts contre son camp n'ont pas de buteur)
export function scorersOf(report, side) {
  return [...new Set(report.events.filter(g => g.type === "GOAL" && g.side === side && g.pid).map(g => getPlayer(g.pid)?.nom).filter(Boolean))];
}
