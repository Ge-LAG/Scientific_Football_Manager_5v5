// Bandeau de score unique (W-062 A6) : match Manager en direct, rapport de fin, HUD de l'Arène, écran de fin de l'Arène.
// Une seule mise en forme (équipes aux couleurs du club, score en chiffres tabulaires, horloge), trois variantes :
//   live  : carte en tête du match Manager (écussons, entraîneur, horloge, lignes d'information) ;
//   hud   : bandeau compact au-dessus de la vue 3D (classes .hud-top / .c gardées pour les scripts de vérification) ;
//   final : score final des écrans de fin (rapport Manager, fin de match de l'Arène), surtitre de résultat.
// Lecteurs d'écran : une phrase unique « Labo Alpha 2, Labo Oméga 1 — 34' » (texte masqué), la mise en forme visuelle
// est cachée ; dans le HUD (role="status") la phrase ne contient pas l'horloge : seul un changement de score est annoncé.
import { Crest } from "./components.jsx";

const cx = (...a) => a.filter(Boolean).join(" ");
export const scoreLabel = (home, away, score, clock) =>
  `${home?.name ?? "?"} ${score?.[0] ?? 0}, ${away?.name ?? "?"} ${score?.[1] ?? 0}${clock ? ` — ${clock}` : ""}`;

function Team({ team, side, variant }) {
  const crest = variant !== "hud" && team.crest != null ? <Crest club={{ crest: team.crest, colors: [team.color, team.color2 || "#0a0a12"] }} size={variant === "final" ? 40 : 44} /> : null;
  return (
    <div className={cx("sb-team", "sb-" + side)} style={{ "--tc": team.color }}>
      {side === "home" && crest}
      <div className="sb-id">
        <div className="sb-name">{team.name}</div>
        {team.sub && <div className="sb-sub">{team.sub}</div>}
      </div>
      {side === "away" && crest}
    </div>
  );
}

/**
 * home / away : { name, color, color2?, crest?, sub? } ; score : [domicile, extérieur] ; clock : texte de l'horloge ;
 * kicker : surtitre (résultat) et tone sa couleur ; extra : lignes sous le score (possession, tirs) ; children : ajouts
 * en fin de bandeau (icône de sourdine du HUD).
 */
export function ScoreBug({ home, away, score = [0, 0], clock, variant = "live", kicker, tone, extra, className, children }) {
  const s = [score?.[0] ?? 0, score?.[1] ?? 0];
  const hud = variant === "hud";
  return (
    <div className={cx("scorebug", "scorebug--" + variant, hud && "hud-top", className)} role={hud ? "status" : undefined} style={tone ? { "--tone": tone } : undefined}>
      {kicker && <div className="sb-kicker">{kicker}</div>}
      <span className="sr-only">{scoreLabel(home, away, s, hud ? null : clock)}</span>
      <div className="sb-row" aria-hidden="true">
        <Team team={home} side="home" variant={variant} />
        <div className="sb-center">
          <div className="sb-score"><span className="score num sb-h">{s[0]}</span><span className="sb-sep">–</span><span className="score num sb-a">{s[1]}</span></div>
          {clock != null && <div className={cx("sb-clock num", hud && "c")}>{clock}</div>}
        </div>
        <Team team={away} side="away" variant={variant} />
      </div>
      {children}
      {extra && <div className="sb-extra">{extra}</div>}
    </div>
  );
}

export default ScoreBug;
