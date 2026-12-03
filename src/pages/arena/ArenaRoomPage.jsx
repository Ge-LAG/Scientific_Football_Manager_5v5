// Salle de l'Arène : lobby (équipes, postes, personnages) → match 3D plein écran → résultats.
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n/index.jsx";
import { useSession } from "../../store/session.jsx";
import { useGame } from "../../game/GameProvider.jsx";
import { Card, Kicker, Avatar, Spinner, Seg, useToast, Button, Chip, Icon } from "../../ui/components.jsx";
import { ScientistCard } from "../../ui/ScientistCard.jsx";
import { PLAYERS, getPlayer, sanitizeLoadout } from "../../../shared/data/content.js";
import { buildCustomPlayer } from "../../../shared/data/customChars.js";
import { useCustomPlayers } from "../../ui/profile.jsx";
import { LoadoutPicker } from "../../ui/LoadoutPicker.jsx";
import { BOT_LEVELS } from "../../../shared/action/bot.js";
import { ArenaGame } from "./ArenaGame.jsx";
import { peekPlayIntent, takePlayIntent } from "../../ui/quickPlay.js";
import { useMedia, PHONE_QUERY } from "../../ui/useMedia.js";

const slotPlayer = (s, lang) => (s?.customChar ? buildCustomPlayer(s.customChar, lang) : getPlayer(s?.charId));

export default function ArenaRoomPage({ navigate }) {
  const { t } = useI18n(); const game = useGame(); const room = game.room;
  const init = game.cache["a.init"] || null; const end = game.cache["a.end"] || null;
  useEffect(() => { if (!game.joined && !room && !game.pending) navigate("/arena"); }, [game.joined, room, game.pending]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!room || room.mode !== "arena") return <div className="page"><Spinner label={t("common.joining")} /></div>;
  const leave = () => { game.leave(); navigate("/arena"); };
  // la vue n'est recréée qu'au passage spectateur ↔ joueur (pas lors d'un changement de joueur en cours de match)
  if ((room.phase === "playing" || room.phase === "ended") && init) return <ArenaGame key={`${room.code}:${room.you.slot == null ? "spec" : "play"}`} room={room} init={init} end={end} onLeave={leave} navigate={navigate} />;
  if (room.phase !== "lobby") return <div className="page"><Spinner label={t("common.loading")} /></div>;
  return <ArenaLobby room={room} onLeave={leave} navigate={navigate} />;
}

function ArenaLobby({ room, onLeave, navigate }) {
  const { t, lang } = useI18n(); const game = useGame(); const toast = useToast(); const { club, loadouts, setLoadout } = useSession();
  const customPlayers = useCustomPlayers();
  const mySlot = room.you.slot; const me = mySlot != null ? room.slots[mySlot] : null;
  const sentTeams = useRef(null);
  useEffect(() => {
    // l'hôte donne à son équipe le nom et la couleur de son club
    if (!room.you.host || mySlot == null || sentTeams.current === room.code) return;
    sentTeams.current = room.code;
    const mine = room.slots[mySlot].team; const teams = room.teams.map(x => ({ ...x }));
    teams[mine] = { name: club.name, color: club.colors[0] };
    if (teams[1 - mine].color.toLowerCase() === club.colors[0].toLowerCase()) teams[1 - mine].color = mine === 0 ? "#FF00E5" : "#00F0FF";
    game.send({ t: "a.opts", teams });
  }, [room.code, room.you.host, mySlot]); // eslint-disable-line react-hooks/exhaustive-deps
  const [left, setLeft] = useState(room.startInMs != null ? Math.ceil(room.startInMs / 1000) : null);
  useEffect(() => { if (room.startInMs == null) return; setLeft(Math.ceil(room.startInMs / 1000)); const h = setInterval(() => setLeft(x => Math.max(0, x - 1)), 1000); return () => clearInterval(h); }, [room.startInMs]);
  const online = game.joined?.kind === "online";
  const shareUrl = `${location.origin}${location.pathname}#/join/${room.code}`;
  const takenByHuman = new Set(room.slots.filter(s => s.human && s.slot !== mySlot).map(s => s.charId));
  const posName = i => t("role." + ["gk", "def", "mid", "mid", "att"][i % 5]);
  // match instantané (« Jouer maintenant », affiche, défi) : coup d'envoi automatique dès que le salon — donc la vue 3D —
  // est chargé, dans une salle locale dont je suis l'hôte ; scientifique imposé par un défi « domaine » s'il est libre.
  // Sans réponse (cas imprévu), le salon normal réapparaît après 5 s.
  const phone = useMedia(PHONE_QUERY);
  const [auto, setAuto] = useState(() => !!(room.you.host && mySlot != null && game.joined?.kind === "local" && peekPlayIntent("arena")));
  useEffect(() => {
    if (!auto) return undefined;
    const it = takePlayIntent("arena");
    if (it?.autostart) {
      if (it.charId && it.charId !== me?.charId && !takenByHuman.has(it.charId)) game.send({ t: "a.char", charId: it.charId, loadout: loadouts[it.charId] });
      game.send({ t: "a.start" });
    }
    const h = setTimeout(() => setAuto(false), 5000);
    return () => clearTimeout(h);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (auto) return <div className="page"><Spinner label={t("ah.autoKickoff")} /></div>;
  // téléphone (revue du lot) : choisir son scientifique d'abord, puis les réglages et le coup d'envoi, enfin les postes
  // des deux équipes (sur grand écran : équipes et réglages côte à côte, choix du scientifique dessous)
  const teamCards = [0, 1].map(team => (
    <Card key={team} className="team-card" style={{ "--cc": room.teams[team].color }}>
      <Kicker color={room.teams[team].color}>{room.teams[team].name}</Kicker>
      {room.slots.filter(s => s.team === team).map(s => { const p = slotPlayer(s, lang); const mine = s.slot === mySlot; return (
        <button key={s.slot} className={"card tight row nowrap mb8 slot-btn" + (mine ? " mine" : "") + (s.human && !mine ? " busy" : "")} onClick={() => !s.human && game.send({ t: "a.slot", slot: s.slot })}>
          {p && <Avatar player={p} size={38} ring={s.slot % 5 === 0 ? "#FFD700" : undefined} />}
          <div className="grow"><div className="fw-800">{p?.nom || "?"} <span className="tiny muted">{posName(s.slot)}</span></div><div className={"tiny " + (s.human ? "t-lime" : "t-muted")}>{s.human ? `👤 ${s.pseudo}${mine ? ` (${t("mr.you")})` : ""}` : `🤖 ${t("ah.botSlot")}`}</div></div>
          {!s.human && <span className="tiny muted">{t("ah.takeSlot")}</span>}
        </button>); })}
    </Card>
  ));
  const options = (
    <div className="col gap-4">
      <Card elevated>
        {online && <div className="center mb16"><div className="tiny muted">{t("mr.shareCode")}</div><div className="num room-code t-magenta">{room.code}</div><button className="btn small ghost" onClick={() => navigator.clipboard?.writeText(shareUrl).then(() => toast(t("mr.copied"), "var(--lime)"))}><Icon name="link" />{t("mr.copyLink")}</button></div>}
        {left != null && <div className="turn-banner mine mb16"><Icon name="timer" />{t("ah.autoStart", { n: left })}</div>}
        {room.you.host ? (
          <>
            <div className="label">{t("ah.botLevel")}</div>
            <Seg value={room.opts.botLevel} onChange={v => game.send({ t: "a.opts", botLevel: v })} options={Object.entries(BOT_LEVELS).map(([k, v]) => ({ value: k, label: v[lang] }))} />
            <div className="label mt16">{t("ah.halfLength")}</div>
            <Seg value={room.opts.halfSeconds} onChange={v => game.send({ t: "a.opts", halfSeconds: v })} options={[60, 120, 180, 300].map(s => ({ value: s, label: `${s / 60}'` }))} />
            <Button variant="magenta" size="lg" block icon="ball" className="mt16" onClick={() => game.send({ t: "a.start" })}>{t("ah.start")}</Button>
          </>
        ) : <p className="muted pulse note"><Icon name="hourglass" />{t("mr.waitHost")}</p>}
        <p className="tiny muted mt8">{t("ah.dropIn")}</p>
      </Card>
    </div>
  );
  const mySelected = me ? slotPlayer(me, lang) : null;
  const charCard = me && (
    <Card className={"char-card " + (phone ? "mb16" : "mt16")}>
      <div className="row between mb8" style={{ flexWrap: "wrap", gap: 8 }}>
        <Kicker icon="users" style={{ margin: 0 }}>{t("ah.chooseChar")}</Kicker>
        {navigate && <button type="button" className="btn small ghost" onClick={() => navigate("/create")}>✨ {t("creator.cta")}</button>}
      </div>
      <div className="char-layout">
        <div className="card-grid sm char-grid" role="group" aria-label={t("ah.chooseChar")}>
          {customPlayers.map(p => { const taken = takenByHuman.has(p.id); const sel = me.charId === p.id; return (
            <ScientistCard key={p.id} player={p} size="S" fluid taken={taken} selected={sel} pressed={sel} badge={"✨"} loadout={p.customDef.powerUps}
              onClick={() => game.send({ t: "a.char", charId: p.id, customChar: p.customDef })} hitProps={{ className: "char-pick" }} />); })}
          {PLAYERS.map(p => { const taken = takenByHuman.has(p.id); const sel = me.charId === p.id; return (
            <ScientistCard key={p.id} id={p.id} size="S" fluid taken={taken} selected={sel} pressed={sel} loadout={loadouts[p.id]}
              onClick={() => game.send({ t: "a.char", charId: p.id, loadout: loadouts[p.id] })} hitProps={{ className: "char-pick" }} />); })}
        </div>
        {mySelected && (() => { const p = mySelected; return (
          <div className="char-detail" style={{ "--pc": p.color }}>
            <ScientistCard player={p} size="M" mine loadout={me.loadout} />
            {navigate && <button className="btn small ghost" onClick={() => navigate(p.isCustom ? "/create/" + p.id : "/look/" + p.id)}><Icon name="palette" />{t("look.customize")}</button>}
            {!p.isCustom && (
              <div className="w-full">
                <Kicker tone="magenta" icon="bolt">{t("ah.loadout")}</Kicker>
                <p className="tiny muted mb8">{t("ah.loadoutHelp")}</p>
                <LoadoutPicker charId={p.id} value={me.loadout} mode="arena" onChange={ids => { const v = sanitizeLoadout(p.id, ids); setLoadout(p.id, v); game.send({ t: "a.loadout", ids: v }); }} />
              </div>
            )}
          </div>); })()}
      </div>
    </Card>
  );
  return (
    <div className="page wide">
      <div className="row between mb16">
        <div className="row"><span className="kicker m0 t-magenta"><Icon name="stadium" />{t("home.arena.title")}</span>{online && <Chip tone="magenta">{t("mr.room")} {room.code}</Chip>}</div>
        <Button size="sm" icon="close" onClick={onLeave}>{t("mr.leave")}</Button>
      </div>
      {phone && charCard}
      <div className="grid split arena-lobby">
        {phone ? <>{options}{teamCards}</> : <>{teamCards}{options}</>}
      </div>
      {!phone && charCard}
    </div>
  );
}
