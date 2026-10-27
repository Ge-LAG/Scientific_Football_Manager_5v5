// Championnat du Labo (solo) : carrière à 3 divisions, classement, calendrier, prochain adversaire. Sauvegardé sur l'appareil.
import { useState } from "react";
import { useI18n } from "../../i18n/index.jsx";
import { useSession } from "../../store/session.jsx";
import { useGame } from "../../game/GameProvider.jsx";
import { Card, Kicker, Crest, Button, Chip, TableWrap, Icon } from "../../ui/components.jsx";
import { newSeason, nextFixture, standings, clubOf, divisionOf, levelOf, seasonOutcome, endSeason, migrateSeason, DIVISIONS, ME } from "../../../shared/manager/season.js";
import { DIFFICULTIES } from "../../../shared/manager/ai.js";

export const loadSeason = () => { try { return migrateSeason(JSON.parse(localStorage.getItem("ll.season") || "null")); } catch { return null; } };
export const saveSeason = s => { try { if (s) localStorage.setItem("ll.season", JSON.stringify(s)); else localStorage.removeItem("ll.season"); } catch { /* stockage indisponible */ } };

export default function SeasonPage({ navigate }) {
  const { t, lang } = useI18n(); const { club } = useSession(); const game = useGame();
  const [season, setSeason] = useState(loadSeason);
  const start = () => { const s = newSeason(); saveSeason(s); setSeason(s); };
  const next = () => { const s = endSeason(season); saveSeason(s); setSeason(s); };
  const name = id => (id === ME ? club.name : clubOf(id)?.name[lang] || String(id));
  const crestOf = id => (id === ME ? club : clubOf(id) || { crest: "🧪", colors: ["#00F0FF", "#101018"] });
  const div = season && divisionOf(season);
  const outcome = season && seasonOutcome(season);
  const fx = season && nextFixture(season);
  const play = () => {
    const opp = clubOf(fx.opponent);
    game.create("local", "manager", { bot: levelOf(season), autostart: true, speed: 1, botClub: { name: opp.name[lang], crest: opp.crest, colors: opp.colors }, season: { id: season.id, day: season.day } });
  };
  const table = season ? standings(season) : [];
  return (
    <div className="page mid">
      <button className="linkbtn mb16" onClick={() => navigate("/manager")}>← {t("season.back")}</button>
      <h1 className="h1"><Icon name="trophy" />{t("season.title")}</h1>
      <p className="lead">{t("season.lead")}</p>
      {!season ? (
        <Card elevated className="center"><p className="mb16">{t("season.intro")}</p><Button variant="primary" size="lg" icon="play" onClick={start}>{t("season.start")}</Button></Card>
      ) : (
        <div className="grid g2 split">
          <div className="col gap-4">
            <Card>
              <div className="row between nowrap">
                <Kicker tone="cyan" icon="flask">{t("season.division", { name: div.name[lang] })}</Kicker>
                <Chip tone="muted">{DIFFICULTIES[levelOf(season)][lang]}</Chip>
              </div>
              {season.career?.seasons > 0 && <p className="tiny muted mt8">{t("career.summary", season.career)}</p>}
            </Card>
            {outcome ? (
              <Card elevated className="center season-outcome">
                <div className="outcome-ic"><Icon name={outcome.trophy || outcome.champion ? "trophy" : outcome.promoted ? "arrow-up" : outcome.relegated ? "arrow-down" : "microscope"} /></div>
                <div className="h2">{outcome.winner === ME ? t("season.resChampion", { division: div.name[lang] }) : t("season.championOther", { name: name(outcome.winner), division: div.name[lang] })}</div>
                <p className="small muted">
                  {outcome.trophy ? t("season.resTrophy")
                    : outcome.promoted ? t("season.resPromoted", { division: DIVISIONS[outcome.nextDivision].name[lang] })
                    : outcome.relegated ? t("season.resRelegated", { division: DIVISIONS[outcome.nextDivision].name[lang] })
                    : t("season.resStay", { division: div.name[lang] })}
                </p>
                <Button variant="gold" icon="play" className="mt16" onClick={next}>{t("season.next")}</Button>
              </Card>
            ) : fx && (
              <Card elevated>
                <Kicker icon="calendar">{t("season.matchday", { n: season.day + 1, total: season.days.length })}</Kicker>
                <div className="row nowrap fixture">
                  <div className="center"><Crest club={crestOf(fx.home ? ME : fx.opponent)} size={56} /><div className="small mt8 fw-800">{name(fx.home ? ME : fx.opponent)}</div></div>
                  <div className="h2">VS</div>
                  <div className="center"><Crest club={crestOf(fx.home ? fx.opponent : ME)} size={56} /><div className="small mt8 fw-800">{name(fx.home ? fx.opponent : ME)}</div></div>
                </div>
                <p className="small muted center mb16">{t("season.level", { level: DIFFICULTIES[levelOf(season)][lang] })}</p>
                <Button variant="primary" size="lg" block icon="ball" onClick={play}>{t("season.play")}</Button>
              </Card>
            )}
            <Card>
              <Kicker tone="lime" icon="calendar">{t("season.results")}</Kicker>
              {season.results.length === 0 ? <p className="small muted">{t("season.noResults")}</p> :
                [...season.results].reverse().slice(0, 15).map((r, i) => (
                  <div key={i} className={"row between small mb8 result-row" + (r.home === ME || r.away === ME ? " mine" : "")}>
                    <span className="tiny muted" title={t("season.day", { n: r.day + 1 })}>{t("season.dayShort", { n: r.day + 1 })}</span><span className="grow">{name(r.home)}</span><span className="num">{r.score[0]} – {r.score[1]}</span><span className="grow right">{name(r.away)}</span>
                  </div>))}
            </Card>
          </div>
          <Card>
            <Kicker tone="gold" icon="table">{t("season.table")}</Kicker>
            <TableWrap label={t("season.table")}><table className="table">
              <thead><tr><th>#</th><th>{t("season.club")}</th><th>{t("season.pts")}</th><th>{t("profile.played")}</th><th>{t("profile.wdl")}</th><th>{t("season.diff")}</th></tr></thead>
              <tbody>{table.map((r, i) => (
                <tr key={r.id} className={r.id === ME ? "me" : ""}>
                  <td className="num">{i + 1}</td>
                  <td><span className="crest-ic">{crestOf(r.id).crest}</span>{name(r.id)}</td>
                  <td className="num t-cyan">{r.pts}</td><td className="num">{r.p}</td><td className="num small">{r.w}-{r.d}-{r.l}</td><td className="num small">{r.diff > 0 ? "+" : ""}{r.diff}</td>
                </tr>))}</tbody>
            </table></TableWrap>
            <button className="linkbtn mt16" onClick={() => { if (confirm(t("season.resetConfirm"))) { saveSeason(null); setSeason(null); } }}>{t("season.reset")}</button>
          </Card>
        </div>
      )}
    </div>
  );
}
