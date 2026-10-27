// Salle Manager : lobby → draft → composition → match en direct → rapport.
import { useEffect, useRef } from "react";
import { useI18n } from "../../i18n/index.jsx";
import { useSession } from "../../store/session.jsx";
import { useGame } from "../../game/GameProvider.jsx";
import { Card, Kicker, Crest, Spinner, Seg, useToast, Button, Chip, Icon } from "../../ui/components.jsx";
import { DraftView } from "./DraftView.jsx";
import { SetupView } from "./SetupView.jsx";
import { MatchView } from "./MatchView.jsx";
import { DIFFICULTIES } from "../../../shared/manager/ai.js";
import { recordDay } from "../../../shared/manager/season.js";
import { loadSeason, saveSeason } from "./SeasonPage.jsx";

export default function ManagerRoomPage({ navigate }) {
  const { t } = useI18n();
  const { club } = useSession();
  const game = useGame(); const room = game.room;
  const sentClub = useRef(null);
  const init = game.cache["m.init"] || null; const report = game.cache["m.report"] || null;
  useEffect(() => {
    if (room?.mode === "manager" && room.phase === "lobby" && room.you.seat !== "spec" && sentClub.current !== room.code) { sentClub.current = room.code; game.send({ t: "m.club", club }); }
  }, [room, club]); // eslint-disable-line react-hooks/exhaustive-deps
  const leftTo = useRef(null); // destination choie à la sortie : le garde ne doit pas l'écraser
  useEffect(() => { if (!game.joined && !room && !game.pending) navigate(leftTo.current ?? "/manager"); }, [game.joined, room, game.pending]); // eslint-disable-line react-hooks/exhaustive-deps
  // championnat solo : on enregistre le résultat une seule fois pour la journée jouée
  const recorded = useRef(null);
  useEffect(() => {
    const se = room?.opts?.season; if (!se || !report || room.you.seat === "spec") return;
    const key = `${se.id}:${se.day}`; if (recorded.current === key) return; recorded.current = key;
    const s = loadSeason(); if (!s || s.id !== se.id || s.day !== se.day) return;
    const me = room.you.seat, r = report.report;
    saveSeason(recordDay(s, r.teams[me].score, r.teams[me === "home" ? "away" : "home"].score));
  }, [report, room]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!room || room.mode !== "manager") return <div className="page"><Spinner label={t("common.joining")} /></div>;
  const leave = (to = "/manager") => { leftTo.current = to; game.leave(); navigate(to); };
  // match instantané (A6) : la salle fait la draft et la composition ; écran d'attente jusqu'au coup d'envoi
  const mine = room.you.seat !== "spec" ? room.seats[room.you.seat] : null;
  const instantWait = !!room.opts.instant && (room.phase === "lobby" || room.phase === "draft" || (room.phase === "setup" && !!mine?.ready));
  // barre de la salle (mode, code, état, « Quitter ») ; pendant le match elle passe DANS le bandeau de score : le
  // recadrage du coup d'envoi la garde visible sous l'en-tête collant au lieu de la glisser dessous (A7)
  const inPlay = room.phase === "playing" && !!init;
  const bar = (
    <div className="row between room-bar">
      <div className="row"><span className="kicker m0"><Icon name="flask" />{t("home.manager.title")}</span>{game.joined?.kind === "online" && <Chip tone="magenta">{t("mr.room")} {room.code}</Chip>}{game.status === "reconnecting" && <Chip tone="coral">{t("common.reconnecting")}</Chip>}<Chip tone="muted">{t("phase." + room.phase)}</Chip></div>
      <Button size="sm" icon="close" onClick={() => leave()}>{t("mr.leave")}</Button>
    </div>
  );
  return (
    <div className="page wide">
      {!inPlay && <div className="mb16">{bar}</div>}
      {instantWait ? <InstantKickoff /> : (
        <>
          {room.phase === "lobby" && <LobbyView room={room} />}
          {room.phase === "draft" && <DraftView room={room} />}
          {room.phase === "setup" && <SetupView room={room} />}
        </>
      )}
      {(room.phase === "playing" || room.phase === "ended") && init && <MatchView room={room} init={init} report={report} navigate={navigate} onLeave={leave} bar={inPlay ? bar : null} />}
      {(room.phase === "playing" || room.phase === "ended") && !init && <Spinner label={t("common.loading")} />}
    </div>
  );
}

function InstantKickoff() {
  const { t } = useI18n();
  return (
    <Card elevated className="center instant-card">
      <div className="instant-ic" aria-hidden="true"><Icon name="rocket" /></div>
      <h2 className="h2">{t("mr.instantTitle")}</h2>
      <Spinner label={t("mr.instantBody")} />
      <p className="small muted note center-x"><Icon name="info" />{t("mr.instantTip")}</p>
    </Card>
  );
}

function LobbyView({ room }) {
  const { t, lang } = useI18n(); const game = useGame(); const toast = useToast();
  const { home, away } = room.seats;
  const shareUrl = `${location.origin}${location.pathname}#/join/${room.code}`;
  const copy = () => { navigator.clipboard?.writeText(shareUrl).then(() => toast(t("mr.copied"), "var(--lime)")); };
  const online = game.joined?.kind === "online";
  return (
    <div className="grid g2 split">
      <Card elevated>
        <Kicker icon="flask">{t("mr.lobbyTitle")}</Kicker>
        {online && (
          <div className="center mb16">
            <div className="tiny muted">{t("mr.shareCode")}</div>
            <div className="num room-code" aria-label={t("mr.shareCode")}>{room.code}</div>
            <button className="btn small ghost" onClick={copy}><Icon name="link" />{t("mr.copyLink")}</button>
          </div>
        )}
        <SeatLine seat={home} label={t("mr.home")} you={room.you.seat === "home"} />
        <SeatLine seat={away} label={t("mr.away")} you={room.you.seat === "away"} waiting={!away.pseudo && !away.bot} />
        {room.opts.quick && !away.pseudo && <p className="small muted mt8 pulse note"><Icon name="hourglass" />{t("mr.quickWait")}</p>}
        {room.spectators?.length > 0 && <p className="tiny muted mt8 note"><Icon name="eye" />{room.spectators.join(", ")}</p>}
      </Card>
      <Card>
        <Kicker tone="gold" icon="settings">{t("mr.options")}</Kicker>
        {!away.pseudo && room.you.host && (
          <>
            <div className="label">{t("mr.botIfAlone")}</div>
            <Seg value={room.opts.bot || "chercheur"} onChange={v => game.send({ t: "m.bot", level: v })} options={Object.entries(DIFFICULTIES).map(([k, d]) => ({ value: k, label: d[lang] }))} />
          </>
        )}
        <p className="small muted mt16 lh-relaxed">{t("mr.draftExplain")}</p>
        {room.you.host ? <Button variant="lime" size="lg" block icon="bolt" className="mt16" onClick={() => game.send({ t: "m.start" })}>{away.pseudo ? t("mr.startDraft") : t("mr.startVsBot")}</Button>
          : <p className="muted mt16 pulse note"><Icon name="hourglass" />{t("mr.waitHost")}</p>}
        <div className="row mt16">{["👏", "🔥", "🧪", "😂", "GG"].map(e => <button key={e} className="btn small ghost" onClick={() => game.send({ t: "emote", e })}>{e}</button>)}</div>
      </Card>
    </div>
  );
}

function SeatLine({ seat, label, you, waiting }) {
  const { t, lang } = useI18n();
  return (
    <div className={"card tight row nowrap mb8 seat" + (you ? " you" : "")}>
      <Crest club={seat.club} size={42} />
      <div className="grow"><div className="fw-800">{seat.club?.name}</div><div className="small muted">{waiting ? <span className="pulse note"><Icon name="hourglass" />{t("mr.waitingOpponent")}</span> : seat.bot ? <span className="note"><Icon name="bot" />{t("mr.bot")} — {DIFFICULTIES[seat.bot][lang]}</span> : <span className="note"><Icon name="user" />{seat.pseudo}{you ? ` (${t("mr.you")})` : ""}</span>}</div></div>
      <Chip tone="muted">{label}</Chip>
    </div>
  );
}
