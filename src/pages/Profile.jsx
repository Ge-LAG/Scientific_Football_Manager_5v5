import { useEffect, useState } from "react";
import { useI18n } from "../i18n/index.jsx";
import { useSession } from "../store/session.jsx";
import { Card, Kicker, Crest, Modal, Spinner, useToast, Chip, TableWrap, Icon, Progress } from "../ui/components.jsx";
import { gradeOf, ACHIEVEMENTS, GRADES } from "../../shared/progression.js";
import { useSessionPhase } from "../ui/sessionState.js";

export default function Profile({ pseudo, navigate }) {
  const { t, lang, fmtDate } = useI18n();
  const { user, logout, deleteAccount, changePassword, api, refreshUser } = useSession();
  const toast = useToast();
  const [other, setOther] = useState(null); const [err, setErr] = useState("");
  const [modal, setModal] = useState(null); const [pw, setPw] = useState(""); const [pw2, setPw2] = useState(""); const [merr, setMerr] = useState("");
  const own = !pseudo || (user && pseudo.toLowerCase() === user.pseudo.toLowerCase());
  const phase = useSessionPhase(); // jeton enregistré, compte pas encore reçu : chargement, pas « connectez-vous » (A7)
  useEffect(() => { if (own) { refreshUser(); return; } setOther(null); api(`/api/users/${encodeURIComponent(pseudo)}`).then(d => setOther(d.user), e => setErr(e.code)); }, [pseudo]); // eslint-disable-line react-hooks/exhaustive-deps
  const u = own ? user : other;
  if (own && !user && phase === "loading") return <div className="page narrow"><Spinner label={t("profile.loading")} /></div>;
  if (own && !user) return <div className="page narrow"><Card><p className="mb16">{t("profile.needAccount")}</p><button className="btn primary" onClick={() => navigate("/account")}>{t("nav.login")}</button></Card></div>;
  if (!u) return <div className="page">{err ? <p className="error">{t("error." + err)}</p> : <Spinner label={t("common.loading")} />}</div>;
  const g = gradeOf(u.xp); const sm = u.stats.manager, sa = u.stats.arena;
  const pct = s => (s.played ? Math.round((s.won / s.played) * 100) : 0);

  return (
    <div className="page mid">
      <Card elevated className="mb16">
        <div className="row gap-6">
          <Crest club={u.club || { crest: "🧬", colors: ["#00F0FF", "#0a0a12"] }} size={78} />
          <div className="grow">
            <h1 className="h1 t-text m0 pseudo-title">{u.pseudo}</h1>
            <div className="row"><Chip tone="gold" icon="grad">{g[lang]}</Chip>{u.club?.name && <span className="muted small">{u.club.name}</span>}<span className="muted tiny">{t("profile.since", { date: fmtDate(u.createdAt) })}</span></div>
            <div className="row mt8 nowrap"><Progress className="grow" value={Math.round(g.progress * 100)} label={g[lang]} valueText={`${u.xp} XP`} /><span className="num small">{u.xp}{g.next ? ` / ${g.next}` : ""} XP</span></div>
            <div className="tiny muted mt8">{GRADES.map((x, i) => <span key={x.id} className={i <= g.index ? "t-gold" : undefined}>{x[lang]}{i < GRADES.length - 1 ? " → " : ""}</span>)}</div>
          </div>
        </div>
      </Card>
      <div className="grid g2 split">
        <Card>
          <Kicker icon="flask">{t("profile.managerStats")}</Kicker>
          <div className="grid g3 center stat-grid">
            <Stat v={sm.elo} l={t("profile.elo")} c="var(--cyan)" /><Stat v={sm.played} l={t("profile.played")} /><Stat v={`${pct(sm)}%`} l={t("profile.winRate")} c="var(--lime)" />
            <Stat v={`${sm.won}-${sm.drawn}-${sm.lost}`} l={t("profile.wdl")} /><Stat v={`${sm.goalsFor}:${sm.goalsAgainst}`} l={t("profile.goals")} /><Stat v={sm.bestWinStreak ?? 0} l={t("profile.bestStreak")} c="var(--gold)" />
          </div>
        </Card>
        <Card>
          <Kicker tone="magenta" icon="stadium">{t("profile.arenaStats")}</Kicker>
          <div className="grid g3 center stat-grid">
            <Stat v={sa.played} l={t("profile.played")} /><Stat v={`${pct(sa)}%`} l={t("profile.winRate")} c="var(--lime)" /><Stat v={sa.goals} l={t("profile.goalsScored")} c="var(--magenta)" />
            <Stat v={sa.assists} l={t("profile.assists")} /><Stat v={sa.saves} l={t("profile.saves")} /><Stat v={sa.mvp} l={t("profile.mvp")} c="var(--gold)" />
          </div>
        </Card>
        {(() => {
          const h = (u.history || []).filter(x => x.mode === "manager" && x.eloDelta).slice().reverse();
          if (h.length < 2) return null;
          let elo = sm.elo - h.reduce((s, x) => s + x.eloDelta, 0); const pts = [elo]; for (const x of h) { elo += x.eloDelta; pts.push(elo); }
          const lo = Math.min(...pts) - 10, hi = Math.max(...pts) + 10, W = 300, H = 60;
          const d = pts.map((v, i) => `${(i / (pts.length - 1)) * W},${H - ((v - lo) / (hi - lo)) * H}`).join(" ");
          return <Card className="span-all"><Kicker icon="trend">{t("profile.eloCurve")}</Kicker><svg viewBox={`0 0 ${W} ${H}`} width="100%" height="70" preserveAspectRatio="none" aria-hidden="true"><polyline points={d} fill="none" stroke="var(--cyan)" strokeWidth="2" vectorEffect="non-scaling-stroke" /></svg></Card>;
        })()}
      </div>
      <Card className="mt16">
        <Kicker tone="lime" icon="clipboard">{t("profile.publications", { n: u.achievements.length, total: ACHIEVEMENTS.length })}</Kicker>
        <div className="grid achievements">
          {ACHIEVEMENTS.map(a => <AchievementTile key={a.id} a={a} on={u.achievements.includes(a.id)} lang={lang} t={t} />)}
        </div>
      </Card>
      <Card className="mt16">
        <Kicker icon="calendar">{t("profile.history")}</Kicker>
        {u.history?.length ? (
          <TableWrap label={t("profile.history")}><table className="table"><thead><tr><th>{t("profile.date")}</th><th>{t("profile.mode")}</th><th>{t("profile.opponent")}</th><th>{t("profile.score")}</th><th>XP</th><th>ELO</th></tr></thead>
            <tbody>{u.history.map((h, i) => <tr key={i}><td className="small">{fmtDate(h.date)}</td><td><Icon name={h.mode === "manager" ? "flask" : "stadium"} label={t(h.mode === "manager" ? "nav.manager" : "nav.arena")} /></td><td className="small">{h.opponentName}</td><td><span className={"num " + (h.result === "W" ? "t-lime" : h.result === "L" ? "t-coral" : "t-gold")}>{h.result} {h.score}</span></td><td className="num small">+{h.xp}</td><td className="num small">{h.eloDelta ? (h.eloDelta > 0 ? "+" : "") + h.eloDelta : "—"}</td></tr>)}</tbody></table></TableWrap>
        ) : <p className="muted small">{t("profile.noHistory")}</p>}
      </Card>
      {own && (
        <Card className="mt16">
          <Kicker tone="coral" icon="settings">{t("profile.account")}</Kicker>
          <div className="row"><button className="btn ghost" onClick={() => { logout(); navigate("/"); }}>{t("profile.logout")}</button><button className="btn ghost" onClick={() => setModal("pw")}>{t("profile.changePassword")}</button><button className="btn danger" onClick={() => setModal("delete")}>{t("profile.delete")}</button></div>
          <p className="tiny muted mt8">{t("account.privacy")}</p>
        </Card>
      )}
      {modal && (
        <Modal title={t(modal === "delete" ? "profile.deleteTitle" : "profile.changePassword")} onClose={() => { setModal(null); setPw(""); setPw2(""); setMerr(""); }}>
          <form className="col" onSubmit={async e => {
            e.preventDefault(); setMerr("");
            try {
              if (modal === "delete") { await deleteAccount(pw); toast(t("profile.deleted"), "var(--coral)"); navigate("/"); }
              else { await changePassword(pw, pw2); toast(t("profile.passwordChanged"), "var(--lime)"); setModal(null); }
            } catch (x) { setMerr(t("error." + (x.code || "NETWORK"))); }
          }}>
            {modal === "delete" && <p className="small lh-relaxed">{t("profile.deleteWarn")}</p>}
            <input className="input" type="password" placeholder={t(modal === "delete" ? "account.password" : "profile.oldPassword")} value={pw} onChange={e => setPw(e.target.value)} required autoComplete="current-password" />
            {modal === "pw" && <input className="input" type="password" placeholder={t("profile.newPassword")} value={pw2} onChange={e => setPw2(e.target.value)} required minLength={6} autoComplete="new-password" />}
            {merr && <div className="error">{merr}</div>}
            <button className={"btn " + (modal === "delete" ? "danger" : "primary")}>{t(modal === "delete" ? "profile.deleteConfirm" : "common.save")}</button>
          </form>
        </Modal>
      )}
    </div>
  );
}

// publication (succès) : obtenue (bordure verte, icône en couleur) ou à débloquer (pointillés, cadenas annoncé, texte
// lisible ≥ 4,5:1 — plus d'opacité globale qui rendait la condition illisible, A12)
export function AchievementTile({ a, on, lang, t }) {
  return (
    <div className={"card tight achievement" + (on ? " on" : "")} title={a[lang].desc}>
      <div className="row nowrap"><span className="achievement-ic" aria-hidden="true">{a.icon}</span><div><div className="achievement-name">{on ? <span className="sr-only">{t("profile.achOn")}, </span> : <Icon name="lock" label={t("profile.achLocked")} className="ach-lock" />}{a[lang].name}</div><div className="tiny muted">{a[lang].desc}</div></div></div>
    </div>
  );
}

function Stat({ v, l, c }) { return <div className="stat-tile"><div className="num" style={c ? { color: c } : { color: "var(--text)" }}>{v}</div><div className="tiny muted">{l}</div></div>; }
