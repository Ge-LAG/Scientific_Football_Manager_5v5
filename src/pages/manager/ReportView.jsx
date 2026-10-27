import { useEffect, useState } from "react";
import { useI18n } from "../../i18n/index.jsx";
import { useGame } from "../../game/GameProvider.jsx";
import { useToast, Card, Kicker, Button, Chip, Icon } from "../../ui/components.jsx";
import { ScientistCard } from "../../ui/ScientistCard.jsx";
import { ChallengeRecap } from "../../ui/ChallengeRecap.jsx";
import { getPlayer, withStats, STRATEGY_BY_ID } from "../../../shared/data/content.js";
import { recordMatchResult } from "../../store/challenges.js";
import { ACHIEVEMENTS } from "../../../shared/progression.js";
import { TICKS_PER_MIN } from "../../../shared/manager/engine.js";
import { eventText } from "./MatchView.jsx";
import { Rematch } from "../../ui/Rematch.jsx";
import { shareLine } from "../../../shared/brand.js";
import { challengePayload, scorersOf } from "./reportModel.js";
import { ScoreBug } from "../../ui/ScoreBug.jsx";
import { useSession } from "../../store/session.jsx";
import { quickPlayPlan, launchPlan } from "../../ui/quickPlay.js";
import { adaptSetup } from "../../../shared/colors.js";
import { colorBlindOn } from "../../ui/a11yPrefs.js";

// Courbe des buts attendus cumulés (xG) avec les buts marqués.
function XgChart({ r }) {
  const W = 900, H = 200, P = 34, dur = r.duration || 2400;
  const cols = [r.teams.home.colors[0], r.teams.away.colors[0]];
  const lines = [0, 1].map(side => { let acc = 0; const pts = [[0, 0]]; for (const [t, s, xg] of r.xgTimeline) if (s === side) { pts.push([t, acc]); acc += xg; pts.push([t, acc]); } pts.push([dur, acc]); return pts; });
  const maxY = Math.max(1, ...lines.map(l => l[l.length - 1][1]), r.teams.home.score, r.teams.away.score) * 1.1;
  const x = t => P + (t / dur) * (W - P * 2), y = v => H - P - (v / maxY) * (H - P * 1.6);
  const goals = r.events.filter(e => e.type === "GOAL");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="xG">
      {[0, 0.25, 0.5, 0.75, 1].map(f => <line key={f} x1={P} x2={W - P} y1={y(maxY * f / 1.1)} y2={y(maxY * f / 1.1)} stroke="rgba(255,255,255,.06)" />)}
      <line x1={x(dur / 2)} x2={x(dur / 2)} y1={P / 2} y2={H - P} stroke="rgba(255,255,255,.15)" strokeDasharray="4 4" />
      {[0, 10, 20, 30, 40].map(m => <text key={m} x={x((m / 40) * dur)} y={H - 10} fill="#8a93a6" fontSize="12" textAnchor="middle">{m}'</text>)}
      {lines.map((pts, i) => <polyline key={i} points={pts.map(([t, v]) => `${x(t)},${y(v)}`).join(" ")} fill="none" stroke={cols[i]} strokeWidth="2.5" style={{ filter: `drop-shadow(0 0 4px ${cols[i]})` }} />)}
      {lines.map((pts, i) => <text key={"l" + i} x={W - P + 4} y={y(pts[pts.length - 1][1]) + 4} fill={cols[i]} fontSize="13" fontWeight="700">{pts[pts.length - 1][1].toFixed(1)}</text>)}
      {goals.map((g, i) => { const side = g.side === "home" ? 0 : 1; const pts = lines[side]; let v = 0; for (const [t, val] of pts) if (t <= g.t) v = val; return <g key={i}><circle cx={x(g.t)} cy={y(v)} r="7" fill={cols[side]} stroke="#050508" strokeWidth="2" /><text x={x(g.t)} y={y(v) + 4} fontSize="9" textAnchor="middle">⚽</text></g>; })}
    </svg>
  );
}

export function ReportView({ report: msg, setup, me, navigate, onLeave }) {
  const { t, lang } = useI18n(); const game = useGame(); const toast = useToast(); const { club, settings } = useSession();
  // option daltonisme (W-045) : mêmes couleurs que pendant le match ; désactivée : rapport strictement inchangé
  const cbTeams = adaptSetup(msg.report.teams, colorBlindOn(settings));
  const r = cbTeams === msg.report.teams ? msg.report : { ...msg.report, teams: cbTeams }; const H = r.teams.home, A = r.teams.away;
  const mySide = me === "spec" ? "home" : me; const oppSide = mySide === "home" ? "away" : "home";
  const my = r.teams[mySide], opp = r.teams[oppSide];
  const result = my.score > opp.score ? "W" : my.score < opp.score ? "L" : "D";
  const resColor = { W: "var(--lime)", L: "var(--coral)", D: "var(--gold)" }[result];
  const prog = msg.progression?.[mySide];
  // défis du jour : enregistrer le résultat et afficher le bilan du match (W-049 A2) — spectateur : rien à mesurer
  const [recap, setRecap] = useState(null);
  useEffect(() => {
    if (me === "spec") return;
    setRecap(recordMatchResult(challengePayload(r, setup, mySide, game.room?.code)));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const mvp = getPlayer(r.mvp);
  // homme du match : carte avec la répartition, l'apparence et les power-ups de SON manager (setup du match)
  const mvpSide = r.players.find(p => p.id === r.mvp)?.side;
  const mvpSetup = mvpSide ? setup?.[mvpSide] : null;
  const players = [...r.players].sort((a, b) => b.rating - a.rating);
  const stat = (k, fmt = v => v) => [fmt(H.stats[k] ?? 0), fmt(A.stats[k] ?? 0)];
  const rows = [["possession", stat("possession", v => v + "%")], ["xg", stat("xg")], ["shots", stat("shots")], ["onTarget", stat("onTarget")], ["passes", [`${H.stats.passesOk}/${H.stats.passes}`, `${A.stats.passesOk}/${A.stats.passes}`]], ["tackles", stat("tackles")], ["saves", stat("saves")], ["fouls", stat("fouls")], ["powerups", stat("powerups")], ["subs", stat("subs")]];

  // conseils du coach (repris et enrichis du prototype)
  const tips = [];
  for (const p of r.players.filter(x => x.side === mySide)) if (p.stamina < 35) tips.push(t("report.tipTired", { name: getPlayer(p.id).nom, n: p.stamina }));
  if (my.stats.shots > 6 && my.stats.onTarget / my.stats.shots < 0.4) tips.push(t("report.tipAccuracy"));
  if (my.stats.fouls > 3) tips.push(t("report.tipFouls"));
  if (my.stats.possession < 40) tips.push(t("report.tipPossession"));
  if (my.stats.powerups === 0) tips.push(t("report.tipPowerups"));
  if (my.stats.xg > my.score + 1.2) tips.push(t("report.tipUnlucky"));
  if (!tips.length) tips.push(t("report.tipGood"));

  const summary = t(result === "W" ? "report.sumWin" : result === "L" ? "report.sumLoss" : "report.sumDraw", { a: my.score, b: opp.score, team: my.name })
    + (scorersOf(r, mySide).length ? " " + t("report.sumScorers", { list: scorersOf(r, mySide).join(", ") }) : "")
    + " " + t("report.sumStrategy", { strat: STRATEGY_BY_ID[my.strategy].nom[lang] });
  const share = () => { navigator.clipboard?.writeText(`${shareLine(H, A)}\n${summary}`); toast(t("mr.copied"), "var(--lime)"); };

  return (
    <div>
      <Card elevated className="center mb16 result-card" style={{ "--tone": resColor }}>
        <ScoreBug variant="final" kicker={me === "spec" ? t("report.final") : t("report.result." + result)} tone={resColor} clock={t("mr.fullTime")}
          home={{ name: H.name, color: H.colors[0], color2: H.colors[1], crest: H.crest }} away={{ name: A.name, color: A.colors[0], color2: A.colors[1], crest: A.crest }} score={[H.score, A.score]} />
        <p className="result-summary">{summary}</p>
        {prog && (
          <div className="row mt16 center-x">
            <Chip tone="lime">+{prog.xpGained} XP</Chip>
            {prog.eloDelta !== 0 && <Chip tone={prog.eloDelta > 0 ? "lime" : "coral"}>ELO {prog.eloDelta > 0 ? "+" : ""}{prog.eloDelta}</Chip>}
            <Chip tone="gold" icon="grad">{prog.grade[lang]}{prog.gradeUp && <Icon name="arrow-up" />}</Chip>
            {prog.newAchievements.map(id => { const a = ACHIEVEMENTS.find(x => x.id === id); return a && <Chip key={id} tone="magenta">{a.icon} {a[lang].name}</Chip>; })}
          </div>
        )}
        {!prog && me !== "spec" && game.joined?.kind === "local" && <p className="tiny muted mt8">{t("report.soloNoXp")}</p>}
        {recap && <ChallengeRecap recap={recap} className="mt16" />}
      </Card>
      <div className="grid g2 split">
        <Card>
          <Kicker icon="chart">{t("report.stats")}</Kicker>
          {rows.map(([k, [h, a]]) => <div key={k} className="row between nowrap stat-line"><span className="num" style={{ color: H.colors[0] }}>{h}</span><span className="small muted">{t("report.s." + k)}</span><span className="num" style={{ color: A.colors[0] }}>{a}</span></div>)}
        </Card>
        <Card>
          <Kicker tone="gold" icon="star">{t("report.ratings")}</Kicker>
          <div className="ratings-layout">
          {mvp && <div className="mvp-col"><div className="mini-head t-gold"><Icon name="trophy" />{t("report.mvp")}</div><ScientistCard player={withStats(mvp, mvpSetup?.stats?.[mvp.id])} look={mvpSetup?.looks?.[mvp.id] || null} loadout={mvpSetup?.loadouts?.[mvp.id]} size="M" foil="gold" className="mvp-card" /></div>}
          <div className="grid g2 gap-1 ratings-list">
            {players.map(p => { const pl = getPlayer(p.id); const team = r.teams[p.side]; return (
              <div key={p.id} className="row nowrap small"><span className="dot" style={{ background: team.colors[0] }} /><span className="grow fw-700">{pl.nom}</span><span className="tiny muted">{p.stats.goals ? `⚽${p.stats.goals} ` : ""}{p.stats.assists ? `🅰️${p.stats.assists} ` : ""}{p.stats.saves ? `🧤${p.stats.saves}` : ""}</span><span className={"num " + (p.rating >= 7.5 ? "t-lime" : p.rating >= 6 ? "t-cyan" : "t-coral")}>{p.rating.toFixed(1)}</span></div>); })}
          </div>
          </div>
        </Card>
        {r.xgTimeline?.length > 0 && (
          <Card className="span-all">
            <Kicker tone="cyan" icon="trend">{t("report.xgChart")}</Kicker>
            <XgChart r={r} />
            <p className="tiny muted mt8">{t("report.xgHelp")}</p>
          </Card>
        )}
        <Card>
          <Kicker tone="lime" icon="timer">{t("report.highlights")}</Kicker>
          <div className="feed feed-260">
            {r.events.filter(e => ["GOAL", "POWERUP", "PENALTY", "SUB"].includes(e.type)).map((e, i) => <div key={i} className="feed-item" style={{ borderLeftColor: e.type === "GOAL" ? "var(--lime)" : "var(--gold)" }}><div className="meta"><span>{t("evtype." + e.type)}</span><span className="muted">{Math.floor(e.t / TICKS_PER_MIN * (2400 / (r.duration || 2400)))}'</span></div>{eventText(e, t, lang, setup)}</div>)}
          </div>
        </Card>
        <Card>
          <Kicker tone="gold" icon="bulb">{t("report.coach")}</Kicker>
          {tips.map((x, i) => <p key={i} className="small mb8 lh-relaxed">{x}</p>)}
        </Card>
      </div>
      <div className="row mt16">
        {!game.room?.opts?.season && (game.joined?.kind === "online"
          ? <Rematch rematch={game.room.rematch} onVote={() => game.send({ t: "m.rematch" })} onJoin={code => game.send({ t: "room.join", code })} />
          : <button className="btn primary" onClick={() => { const o = game.room?.opts || {}; onLeave(); if (game.joined?.kind === "local") setTimeout(() => launchPlan(game, quickPlayPlan({ mode: "manager", flow: o.instant ? "instant" : "draft", club, botLevel: setup.away.bot || setup.home.bot || "chercheur", speed: o.speed, halfTicks: o.halfTicks }), { remember: false }), 50); }}><Icon name="cycle" />{t("report.again")}</button>)}
        {game.room?.opts?.season && <Button variant="gold" icon="trophy" onClick={() => onLeave("/manager/season")}>{t("season.backToSeason")}</Button>}
        <Button icon="copy" onClick={share}>{t("report.copy")}</Button>
        <Button icon="home" onClick={() => onLeave("/")}>{t("report.home")}</Button>
      </div>
    </div>
  );
}
