import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/index.jsx";
import { useSession } from "../store/session.jsx";
import { Card, Kicker, Crest, useToast, Button, Icon } from "../ui/components.jsx";
import { CLUB_COLORS, CREST_ICONS, CREST_UNLOCKS, COLOR_UNLOCKS, FORMATIONS, STRATEGIES } from "../../shared/data/content.js";
import { gradeOf, GRADES } from "../../shared/progression.js";
import { DIVISIONS, clubOf, ME } from "../../shared/manager/season.js";
import { loadSeason } from "./manager/SeasonPage.jsx";

/** Brouillon du formulaire quand le club de la session change : repris s'il n'a pas été modifié, sinon conservé. */
export const syncClubDraft = (draft, club, dirty) => (dirty || !club ? draft : club);

export default function Club() {
  const { t, lang } = useI18n();
  const { club, setClub, user } = useSession();
  const toast = useToast();
  const [c, setC] = useState(club);
  // le club du compte arrive après le montage (/api/me) : le formulaire le reprend tant qu'il n'a pas été modifié,
  // pour ne jamais réenregistrer « Labo Alpha » (données locales périmées) par-dessus le vrai club (A7)
  const dirty = useRef(false);
  useEffect(() => { setC(x => syncClubDraft(x, club, dirty.current)); }, [club]);
  const [career] = useState(() => loadSeason()?.career || null); // palmarès de la carrière du Labo
  const g = gradeOf(user?.xp || 0).index;
  const lockTitle = grade => t("club.unlockAt", { grade: GRADES[grade][lang] });
  const up = patch => { dirty.current = true; setC(x => ({ ...x, ...patch })); };
  const save = () => { dirty.current = false; setClub({ ...c, name: c.name.trim().slice(0, 24) || "Labo Alpha" }); toast(t("club.saved"), "var(--lime)"); };
  return (
    <div className="page mid">
      <h1 className="h1">{t("club.title")}</h1>
      <p className="lead">{t("club.lead")}</p>
      <div className="grid g2 split">
        <Card>
          <label className="label" htmlFor="club-name">{t("club.name")}</label>
          <input id="club-name" className="input mb16" maxLength={24} value={c.name} onChange={e => up({ name: e.target.value })} />
          <div className="label">{t("club.primary")}</div>
          <div className="row mb16 gap-2">{CLUB_COLORS.map(col => <button key={col} className={"swatch" + (c.colors[0].toLowerCase() === col.toLowerCase() ? " on" : "")} style={{ "--sw": col }} aria-label={col} aria-pressed={c.colors[0].toLowerCase() === col.toLowerCase()} onClick={() => up({ colors: [col, c.colors[1]] })} />)}
            {COLOR_UNLOCKS.map(u => { const locked = u.grade > g; return <button key={u.color} disabled={locked} title={locked ? lockTitle(u.grade) : u.color} className={"swatch" + (c.colors[0].toLowerCase() === u.color.toLowerCase() ? " on" : "")} style={{ "--sw": u.color }} aria-label={u.color} aria-pressed={c.colors[0].toLowerCase() === u.color.toLowerCase()} onClick={() => up({ colors: [u.color, c.colors[1]] })}>{locked && <Icon name="lock" />}</button>; })}</div>
          <div className="label">{t("club.secondary")}</div>
          <div className="row mb16 gap-2">{["#0a0a12", "#1a1a2e", "#f0f0f0", "#101820", "#2a0a2a", "#0a2a1a"].map(col => <button key={col} className={"swatch" + (c.colors[1].toLowerCase() === col ? " on" : "")} style={{ "--sw": col }} aria-label={col} aria-pressed={c.colors[1].toLowerCase() === col} onClick={() => up({ colors: [c.colors[0], col] })} />)}</div>
          <div className="label">{t("club.crest")}</div>
          <div className="row mb16">{CREST_ICONS.map(i => <button key={i} className={"btn small " + (c.crest === i ? "primary" : "ghost")} onClick={() => up({ crest: i })} aria-label={i}>{i}</button>)}
            {CREST_UNLOCKS.map(u => { const locked = u.grade > g; return <button key={u.icon} disabled={locked} title={locked ? lockTitle(u.grade) : u.icon} className={"btn small " + (c.crest === u.icon ? "primary" : "ghost") + (locked ? " locked" : "")} onClick={() => up({ crest: u.icon })} aria-label={u.icon}>{u.icon}{locked && <Icon name="lock" />}</button>; })}</div>
          <p className="tiny muted mb16">{t("club.unlockHint")}</p>
          <div className="grid g2">
            <div><label className="label" htmlFor="club-form">{t("club.formation")}</label><select id="club-form" className="select" value={c.formation} onChange={e => up({ formation: e.target.value })}>{Object.entries(FORMATIONS).map(([k, f]) => <option key={k} value={k}>{f.label[lang]}</option>)}</select></div>
            <div><label className="label" htmlFor="club-strat">{t("club.strategy")}</label><select id="club-strat" className="select" value={c.strategy} onChange={e => up({ strategy: e.target.value })}>{STRATEGIES.map(s => <option key={s.id} value={s.id}>{s.icon} {s.nom[lang]}</option>)}</select></div>
          </div>
          <Button variant="lime" block icon="save" className="mt24" onClick={save}>{t("club.save")}</Button>
          {!user && <p className="tiny muted mt8">{t("club.localNote")}</p>}
        </Card>
        <Card elevated className="center club-preview" style={{ "--cc": c.colors[0], "--cc2": c.colors[1] }}>
          <Kicker>{t("club.preview")}</Kicker>
          <Crest club={c} size={120} />
          <div className="h1 club-name">{c.name || "—"}</div>
          <div className="muted">{FORMATIONS[c.formation].label[lang]} · {STRATEGIES.find(s => s.id === c.strategy)?.nom[lang]}</div>
          <div className="club-kit">10</div>
          <div className="tiny muted">{t("club.kit")}</div>
        </Card>
      </div>
      <Card className="mt16">
        <Kicker tone="gold" icon="trophy">{t("club.career")}</Kicker>
        {!career || career.seasons === 0 ? <p className="small muted">{t("club.careerEmpty")}</p> : (
          <>
            <div className="row mb16 gap-6">
              {[["career.seasons", career.seasons], ["career.titles", career.titles], ["career.promotions", career.promotions], ["career.relegations", career.relegations], ["career.trophies", career.trophies]].map(([k, v]) => (
                <div key={k} className="stat-tile"><div className="num">{v}</div><div className="tiny muted">{t(k)}</div></div>
              ))}
            </div>
            <div className="col gap-1">
              {[...career.history].reverse().map((h, i) => (
                <div key={i} className="row between small history-row">
                  <span>{DIVISIONS[h.division]?.name[lang]} — {h.trophy ? "🏆" : h.rank === 1 ? "🥇" : ""}{h.promoted ? " ▲" : ""}{h.relegated ? " ▼" : ""} {t("career.rank", { rank: h.rank })} <span className="tiny muted">({h.pts} {t("season.pts").toLowerCase()})</span></span>
                  <span className="tiny muted">{t("career.champion", { name: h.champion === ME ? club.name : clubOf(h.champion)?.name[lang] || String(h.champion) })}</span>
                </div>
              ))}
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
