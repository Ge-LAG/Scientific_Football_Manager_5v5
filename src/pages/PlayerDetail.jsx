import { useState } from "react";
import { useI18n } from "../i18n/index.jsx";
import { Card, Kicker, StatBar, RadarChart, Chip, Icon } from "../ui/components.jsx";
import { ScientistCard } from "../ui/ScientistCard.jsx";
import { TYPE_ICON } from "../ui/LoadoutPicker.jsx";
import { getPlayer, PLAYERS, ATTRS, attrName, pText, puText, domainName, typeName, keeperRating, roleOf } from "../../shared/data/content.js";
import { SYNERGIES } from "../../shared/data/enrichment.js";
import { puLines } from "../../shared/manager/puInfo.js";
import { strengthsOf, weaknessesOf, composeBio } from "../../shared/data/profileText.js";
import { RoleFit, useMyPlayer } from "../ui/profile.jsx";
import { useSession } from "../store/session.jsx";

const TYPE_COLORS = { attaque: "var(--coral)", "défense": "var(--cyan)", "contrôle": "var(--violet)", mental: "var(--lime)" };

export default function PlayerDetail({ id, navigate }) {
  const { t, lang } = useI18n(); const my = useMyPlayer(); const { statAlloc } = useSession();
  const p = getPlayer(id) ? my(id) : null; // avec MA répartition de points
  const [cmp, setCmp] = useState("");
  if (!p) return <div className="page"><p className="muted">{t("player.notFound")}</p></div>;
  const tx = pText(p, lang);
  const other = cmp ? my(cmp) : null;
  const custom = !!statAlloc?.[p.id];
  const syn = SYNERGIES.filter(s => s.match.some(m => p.domaine.includes(m)));
  const idx = PLAYERS.findIndex(x => x.id === p.id);
  const prev = PLAYERS[(idx + PLAYERS.length - 1) % PLAYERS.length], next = PLAYERS[(idx + 1) % PLAYERS.length];

  return (
    <div className="page mid">
      <div className="row between mb16">
        <button className="linkbtn" onClick={() => navigate("/roster")}><Icon name="arrow-left" />{t("player.back")}</button>
        <div className="row gap-2"><button className="btn small ghost" onClick={() => navigate(`/player/${prev.id}`)}><Icon name="chevron-left" />{prev.nom}</button><button className="btn small ghost" onClick={() => navigate(`/player/${next.id}`)}>{next.nom}<Icon name="chevron-right" /></button></div>
      </div>
      <Card elevated className="mb16 player-hero" style={{ "--pc": p.color }}>
        <div className="row start gap-6">
          <div className="player-card-col">
            <ScientistCard player={p} size="L" />
            <div className="tiny muted note center-x"><Icon name={custom ? "pencil" : "star"} />{t(custom ? "stats.custom" : "stats.default")}</div>
          </div>
          <div className="grow player-hero-main">
            <div className="row"><h1 className="h1 t-text m0">{p.nom}</h1><Chip tone={p.color}>#{p.numero}</Chip><button className="btn small ghost" onClick={() => navigate("/look/" + p.id)}><Icon name="palette" />{t("look.customize")}</button></div>
            <div className="t-pc fw-700">{domainName(p.domaine, lang)}</div>
            <div className="muted mb8">{tx.poste} — « {tx.slogan} » · {p.taille.toFixed(2)} m</div>
            <div className="row mb16 gap-2">{tx.traits.map(x => <Chip key={x} tone={p.color}>{x}</Chip>)}<Chip tone="violet">{tx.profil}</Chip></div>
            <div className="row start gap-6">
              <div><div className="mini-head t-lime"><Icon name="arrow-up" />{t("player.strengths")}</div>{strengthsOf(p.attributs, 3).map(f => <div key={f} className="small">{attrName(f, lang)} : <b>{p.attributs[f]}</b></div>)}</div>
              <div><div className="mini-head t-coral"><Icon name="arrow-down" />{t("player.weaknesses")}</div>{weaknessesOf(p.attributs, 2).map(f => <div key={f} className="small">{attrName(f, lang)} : <b>{p.attributs[f]}</b></div>)}</div>
              <div className="role-col"><div className="mini-head t-cyan"><Icon name="target" />{t("player.bestRoles")}</div><RoleFit player={p} all /></div>
            </div>
            <div className="mt16 bio-box">
              <div className="kicker t-pc mb4"><Icon name="clipboard" />{t("player.file")}</div>
              <div className="small italic">{composeBio(p, p.attributs, lang)}</div>
              <button className="btn small ghost mt8" onClick={() => navigate("/look/" + p.id + "/stats")}><Icon name="chart" />{t("stats.distribute")}</button>
            </div>
          </div>
        </div>
      </Card>

      <div className="grid g2 split">
        <Card className="pd-stats">
          <Kicker icon="chart">{t("player.stats")}</Kicker>
          {ATTRS.map(k => <StatBar key={k} label={attrName(k, lang)} value={p.attributs[k]} />)}
          <div className="divider" />
          <StatBar label={`${attrName("Réflexes", lang)} (${t("player.enriched")})`} value={p.attributs["Réflexes"]} color="var(--gold)" />
          <StatBar label={t("player.keeperRating")} value={keeperRating(p)} color="var(--gold)" />
        </Card>
        <div className="col gap-4">
          <Card className="center">
            <div className="row between"><Kicker icon="target">{t("player.radar")}</Kicker>
              <select className="select select-sm w-auto" value={cmp} onChange={e => setCmp(e.target.value)} aria-label={t("player.compare")}><option value="">{t("player.compare")}</option>{PLAYERS.filter(x => x.id !== p.id).map(x => <option key={x.id} value={x.id}>{x.nom}</option>)}</select></div>
            <RadarChart player={p} color={p.color} size={240} compare={other} />
            {other && <div className="tiny t-magenta">- - {other.nom}</div>}
          </Card>
          <Card>
            <Kicker tone="magenta" icon="bolt">{t("player.powerups")}</Kicker>
            <p className="tiny muted mb8">{t("player.powerupsNote")}</p>
            {p.powerUps.map((pu, i) => { const put = puText(pu, lang); const ln = puLines(pu, t, lang); return (
              <div key={pu.id} className="pu-detail" style={{ borderColor: TYPE_COLORS[pu.type] }}>
                <div className="row between"><b>{put.nom}{i === 0 && <span className="t-gold" title={t("loadout.original")}> ★</span>}</b><Chip tone={TYPE_COLORS[pu.type]} icon={TYPE_ICON[pu.type]}>{typeName(pu.type, lang)}</Chip></div>
                {/* même moteur dans les deux modes (W-055) : effet en jeu + bonus ; puis ce qui est propre à chaque mode */}
                <div className="small t-cyan note"><Icon name="stadium" /><span>{t("player.arenaEffect")} : {ln.effect}</span></div>
                {ln.bonus && <div className="small t-lime note"><Icon name="sparkles" /><span>{ln.bonus}</span></div>}
                {ln.manager && <div className="small t-gold note"><Icon name="flask" /><span>{t("player.managerEffect")} : {ln.manager}</span></div>}
                {ln.arena && <div className="small t-magenta note"><Icon name="bolt" /><span>{t("player.arenaExtra")} : {ln.arena}</span></div>}
                <div className="tiny muted note"><Icon name="timer" /><span>{ln.timing}</span></div>
              </div>); })}
          </Card>
          {syn.length > 0 && <Card><Kicker tone="lime" icon="link">{t("player.synergies")}</Kicker>{syn.map(s => <div key={s.id} className="small mb8"><b>{s[lang]}</b> — {t("player.synergyNeed", { n: s.min })} <span className="muted">({Object.entries(s.bonus).map(([k, v]) => `${attrName(k, lang)} +${v}`).join(", ")})</span></div>)}</Card>}
          <div className="small muted">{t("player.roleHint", { role: t("role." + roleOf(p)) })}</div>
        </div>
      </div>
    </div>
  );
}
