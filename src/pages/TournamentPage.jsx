// Séries (BO3) et tournois à élimination directe (4 ou 8 équipes) entre amis (T-008).
import { useEffect, useState } from "react";
import { useI18n } from "../i18n/index.jsx";
import { useGame } from "../game/GameProvider.jsx";
import { Card, Kicker, Seg, Button, Icon, Chip } from "../ui/components.jsx";
import { DEFAULT_LAB_TEAMS, createTournament, recordTournamentMatch } from "../../shared/tournament.js";
import { quickPlayPlan, launchPlan } from "../ui/quickPlay.js";

const STORAGE_KEY = "ll.tournaments";
const loadList = () => {
  try { const raw = localStorage.getItem(STORAGE_KEY); const arr = JSON.parse(raw || "[]"); return Array.isArray(arr) ? arr.slice(0, 12) : []; } catch { return []; }
};
const saveList = list => {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, 12))); } catch { /* quota */ }
};

export default function TournamentPage({ navigate }) {
  const { t } = useI18n();
  const game = useGame();
  const [list, setList] = useState(loadList);
  const [activeId, setActiveId] = useState(() => loadList()[0]?.id || null);
  const [name, setName] = useState("");
  const [format, setFormat] = useState("cup4");
  const [teamInputs, setTeamInputs] = useState(() => DEFAULT_LAB_TEAMS.slice(0, 8));
  const [scores, setScores] = useState({});

  useEffect(() => { saveList(list); }, [list]);
  const active = list.find(x => x.id === activeId) || null;
  const teamCount = format === "bo3" ? 2 : format === "cup8" ? 8 : 4;

  const onCreate = e => {
    e.preventDefault();
    const tr = createTournament({ name: name.trim() || t("tourney.defaultName"), format, teams: teamInputs.slice(0, teamCount) });
    setList(prev => [tr, ...prev.slice(0, 11)]);
    setActiveId(tr.id);
    setName("");
  };

  const onRecord = (matchId, tieWinner = 0) => {
    if (!active) return;
    const sc = scores[matchId] || { a: 1, b: 0 };
    const updated = recordTournamentMatch(active, matchId, sc.a, sc.b, tieWinner);
    setList(prev => prev.map(x => (x.id === active.id ? updated : x)));
  };

  const onDelete = id => {
    const next = list.filter(x => x.id !== id);
    setList(next);
    if (activeId === id) setActiveId(next[0]?.id || null);
  };

  const playMatchInArena = () => {
    launchPlan(game, quickPlayPlan({ mode: "arena", botLevel: "normal", halfSeconds: 120, tiebreak: "golden" }));
  };

  const roundLabel = (rIdx, total, fmt) => {
    if (fmt === "bo3") return t("tourney.seriesMatches");
    if (rIdx === total - 1) return t("tourney.round.final");
    if (rIdx === total - 2) return t("tourney.round.semi");
    return t("tourney.round.quarter");
  };

  return (
    <div className="page">
      <div className="row between end mb8">
        <div>
          <h1 className="h1 t-gold mb4"><Icon name="trophy" />{t("tourney.title")}</h1>
          <p className="muted small m0">{t("tourney.lead")}</p>
        </div>
        <button className="btn sm ghost" onClick={() => navigate("/arena")}><Icon name="stadium" />{t("home.arena.title")}</button>
      </div>

      <div className="grid g2 split">
        <Card elevated>
          <Kicker tone="gold" icon="plus">{t("tourney.create")}</Kicker>
          <form onSubmit={onCreate} className="col gap-2">
            <label className="label" htmlFor="tr-name">{t("tourney.name")}</label>
            <input id="tr-name" className="input" maxLength={36} value={name} placeholder={t("tourney.defaultName")} onChange={e => setName(e.target.value)} />
            <div className="label mt8">{t("tourney.format")}</div>
            <Seg value={format} onChange={setFormat} options={["bo3", "cup4", "cup8"].map(f => ({ value: f, label: t("tourney.format." + f) }))} />
            <div className="label mt8">{t("tourney.teams")} ({teamCount})</div>
            <div className="grid g2 gap-1">
              {Array.from({ length: teamCount }, (_, i) => (
                <input key={i} className="input sm" maxLength={24} value={teamInputs[i] || ""} onChange={e => setTeamInputs(prev => prev.map((v, k) => (k === i ? e.target.value : v)))} aria-label={`${t("tourney.team")} ${i + 1}`} />
              ))}
            </div>
            <Button variant="magenta" size="lg" block icon="trophy" className="mt12" type="submit">{t("tourney.start")}</Button>
          </form>

          {list.length > 0 && (
            <>
              <div className="divider" />
              <Kicker icon="list">{t("tourney.saved")}</Kicker>
              <div className="col gap-1">
                {list.map(tr => (
                  <div key={tr.id} className={"row between p8 " + (tr.id === activeId ? "card elevated" : "")} style={{ borderRadius: 8, cursor: "pointer" }} onClick={() => setActiveId(tr.id)}>
                    <div>
                      <strong>{tr.name}</strong>
                      <div className="tiny muted">{t("tourney.format." + tr.format)}{tr.champion ? ` · 🏆 ${tr.champion}` : ""}</div>
                    </div>
                    <button type="button" className="btn xs ghost" onClick={e => { e.stopPropagation(); onDelete(tr.id); }} aria-label={t("creator.delete")}><Icon name="close" /></button>
                  </div>
                ))}
              </div>
            </>
          )}
        </Card>

        <Card elevated>
          {!active ? (
            <p className="muted center mt24">{t("tourney.empty")}</p>
          ) : (
            <div>
              <div className="row between mb8">
                <div>
                  <Kicker tone="cyan" icon="trophy">{t("tourney.format." + active.format)}</Kicker>
                  <h2 className="h2 m0">{active.name}</h2>
                </div>
                {active.champion && <Chip tone="gold" icon="trophy">{t("tourney.champion", { name: active.champion })}</Chip>}
              </div>

              {active.format === "bo3" && active.series && (
                <div className="row center-x gap-3 mb12 p8" style={{ background: "rgba(0,240,255,0.08)", borderRadius: 8 }}>
                  <strong style={{ color: "var(--cyan)" }}>{active.teams[0]}</strong>
                  <span className="h2 m0 num">{active.series.wins[0]} – {active.series.wins[1]}</span>
                  <strong style={{ color: "var(--magenta)" }}>{active.teams[1]}</strong>
                </div>
              )}

              <div className="col gap-3">
                {active.rounds.map((round, rIdx) => (
                  <div key={rIdx}>
                    <div className="label mb4">{roundLabel(rIdx, active.rounds.length, active.format)}</div>
                    <div className="col gap-2">
                      {round.map((m, mIdx) => {
                        const sc = scores[m.id] || { a: m.scoreA ?? 1, b: m.scoreB ?? 0 };
                        const ready = !!(m.a && m.b);
                        const played = m.winner != null;
                        return (
                          <div key={m.id} className="tourney-match">
                            <div className="row between mb4">
                              <span className={m.winner === m.a ? "t-lime" : ""}><b>{m.a || t("tourney.tbd")}</b></span>
                              <span className="tiny muted">#{mIdx + 1}</span>
                              <span className={m.winner === m.b ? "t-lime" : ""}><b>{m.b || t("tourney.tbd")}</b></span>
                            </div>
                            {ready && (
                              <div className="row between gap-1">
                                <div className="row gap-1">
                                  <input type="number" min={0} max={99} className="input xs num" style={{ width: 52 }} value={sc.a} onChange={e => setScores(p => ({ ...p, [m.id]: { ...sc, a: +e.target.value } }))} aria-label={`${m.a} score`} />
                                  <span>–</span>
                                  <input type="number" min={0} max={99} className="input xs num" style={{ width: 52 }} value={sc.b} onChange={e => setScores(p => ({ ...p, [m.id]: { ...sc, b: +e.target.value } }))} aria-label={`${m.b} score`} />
                                  <button type="button" className="btn xs primary" onClick={() => onRecord(m.id, 0)}>{played ? t("tourney.update") : t("tourney.validate")}</button>
                                </div>
                                <button type="button" className="btn xs magenta" onClick={playMatchInArena} title={t("tourney.playArena")}>
                                  <Icon name="stadium" />{t("tourney.playArena")}
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
