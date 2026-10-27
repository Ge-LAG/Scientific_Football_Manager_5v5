import { useEffect, useState } from "react";
import { useI18n } from "../i18n/index.jsx";
import { useSession } from "../store/session.jsx";
import { Card, Seg, Spinner, TableWrap, Icon, Button } from "../ui/components.jsx";
import { gradeOf } from "../../shared/progression.js";

export default function Leaderboard({ navigate }) {
  const { t, lang } = useI18n();
  const { api, user, serverUp } = useSession();
  const [mode, setMode] = useState("manager");
  const [rows, setRows] = useState(null); const [err, setErr] = useState(null);
  useEffect(() => { setRows(null); setErr(null); api(`/api/leaderboard?mode=${mode}`).then(d => setRows(d.rows), e => setErr(e.code)); }, [mode]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="page mid">
      <h1 className="h1">{t("lb.title")}</h1>
      <p className="lead">{t("lb.lead")}</p>
      <div className="mb16"><Seg value={mode} onChange={setMode} options={[{ value: "manager", icon: "flask", label: t("nav.manager") }, { value: "arena", icon: "stadium", label: t("nav.arena") }]} /></div>
      <Card>
        {serverUp === false ? <p className="error">{t("home.offline")}</p> : err ? <p className="error">{t("error." + err)}</p> : !rows ? <Spinner label={t("common.loading")} /> : rows.length === 0 ? (
          <LeaderboardEmpty mode={mode} t={t} navigate={navigate} />
        ) : (
          <TableWrap label={t("lb.title")}><table className="table">
            <thead><tr><th>#</th><th>{t("account.pseudo")}</th><th>{t("lb.grade")}</th>{mode === "manager" ? <th>ELO</th> : <th>{t("profile.goalsScored")}</th>}<th>{t("profile.played")}</th><th>{t("profile.wdl")}</th></tr></thead>
            <tbody>{rows.map((r, i) => (
              <tr key={r.pseudo} className={"clickable" + (user?.pseudo === r.pseudo ? " me" : "")} onClick={() => navigate(`/u/${encodeURIComponent(r.pseudo)}`)}>
                <td className={"num rank" + (i < 3 ? " podium-" + (i + 1) : "")}>{i < 3 ? <span className="medal">{i + 1}</span> : i + 1}</td>
                <td className="fw-700"><a className="row-link" href={`#/u/${encodeURIComponent(r.pseudo)}`} onClick={e => e.stopPropagation()}>{r.pseudo}</a></td>
                <td className="small muted">{gradeOf(r.xp || 0)[lang]}</td>
                <td className="num t-cyan">{mode === "manager" ? r.elo : r.goals ?? 0}</td>
                <td className="num">{r.played}</td>
                <td className="num small">{r.won}-{r.drawn}-{r.lost}</td>
              </tr>))}</tbody>
          </table></TableWrap>
        )}
      </Card>
      <p className="tiny muted mt8">{t(mode === "manager" ? "lb.noteManager" : "lb.noteArena")}</p>
    </div>
  );
}

// classement vide (A12) : trophée, phrase et accès direct au mode affiché
export function LeaderboardEmpty({ mode, t, navigate }) {
  return (
    <div className="empty-state"><Icon name="trophy" className="empty-ic" /><p className="muted">{t("lb.empty")}</p>
      <Button variant="primary" icon={mode === "manager" ? "flask" : "stadium"} iconRight="arrow-right" onClick={() => navigate("/" + mode)}>{t(mode === "manager" ? "nav.manager" : "nav.arena")}</Button></div>
  );
}
