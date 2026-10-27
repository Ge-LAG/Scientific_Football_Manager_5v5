import { useEffect, useState } from "react";
import { useI18n } from "../../i18n/index.jsx";
import { useSession } from "../../store/session.jsx";
import { useGame } from "../../game/GameProvider.jsx";
import { Card, Kicker, Seg, GuestName, Button, Icon } from "../../ui/components.jsx";
import { DIFFICULTIES } from "../../../shared/manager/ai.js";
import { loadPlayPrefs, quickPlayPlan, launchPlan } from "../../ui/quickPlay.js";

export default function ManagerHub({ navigate }) {
  const { t, lang } = useI18n();
  const { serverUp, api, club } = useSession();
  const game = useGame();
  const [level, setLevel] = useState("chercheur");
  const [speed, setSpeed] = useState(1);
  const [length, setLength] = useState(1200);
  const [code, setCode] = useState("");
  const [rooms, setRooms] = useState([]);
  // Match instantané (A6) : draft et composition automatiques, coup d'envoi en un clic ; draft complète au choix.
  // Le parcours retenu (le dernier choisi, instantané au premier passage) est mis en avant.
  const flow = loadPlayPrefs().managerFlow;
  const play = f => launchPlan(game, quickPlayPlan({ mode: "manager", flow: f, club, botLevel: level, speed, halfTicks: length }));
  useEffect(() => { if (serverUp) { const f = () => api("/api/rooms").then(d => setRooms(d.rooms.filter(r => r.mode === "manager")), () => {}); f(); const h = setInterval(f, 5000); return () => clearInterval(h); } }, [serverUp]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="page">
      <h1 className="h1"><Icon name="flask" />{t("home.manager.title")}</h1>
      <p className="lead">{t("mh.lead")}</p>
      <div className="grid g3 split stagger">
        <Card elevated>
          <Kicker icon="bot">{t("mh.vsBot")}</Kicker>
          <p className="small muted mb16">{t("mh.vsBotDesc")}</p>
          <div className="label">{t("mh.difficulty")}</div>
          <Seg value={level} onChange={setLevel} options={Object.entries(DIFFICULTIES).map(([k, d]) => ({ value: k, label: d[lang] }))} />
          <div className="label mt16">{t("mh.speed")}</div>
          <Seg value={speed} onChange={setSpeed} options={[1, 2, 4].map(s => ({ value: s, label: `×${s}` }))} />
          <div className="label mt16">{t("mh.length")}</div>
          <Seg value={length} onChange={setLength} options={[{ value: 600, label: t("mh.short") }, { value: 1200, label: t("mh.normal") }, { value: 2400, label: t("mh.long") }]} />
          <div className="col gap-2 mt24 flow-cta">
            <Button variant={flow === "draft" ? "ghost" : "primary"} size="lg" block icon="rocket" data-flow="instant" onClick={() => play("instant")}>{t("mh.instant")}</Button>
            <Button variant={flow === "draft" ? "primary" : "ghost"} block icon="users" data-flow="draft" onClick={() => play("draft")}>{t("mh.fullDraft")}</Button>
          </div>
          <p className="tiny muted mt8">{t("mh.instantNote")}</p>
          <p className="tiny muted mt8">{t("mh.offlineOk")}</p>
          <div className="divider" />
          <Button variant="gold" block icon="trophy" onClick={() => navigate("/manager/season")}>{t("season.title")}</Button>
          <p className="tiny muted mt8">{t("season.hubHint")}</p>
        </Card>
        <Card>
          <Kicker tone="magenta" icon="globe">{t("mh.online")}</Kicker>
          <p className="small muted mb16">{t("mh.onlineDesc")}</p>
          <GuestName />
          <Button variant="magenta" block icon="bolt" disabled={serverUp !== true} onClick={() => game.quick("manager")}>{t("home.quickOnline")}</Button>
          <Button block icon="lock" className="mt8" disabled={serverUp === false} onClick={() => game.create("online", "manager", { speed: 2, halfTicks: length, public: false })}>{t("mh.privateRoom")}</Button>
          <Button block icon="megaphone" className="mt8" disabled={serverUp === false} onClick={() => game.create("online", "manager", { speed: 2, halfTicks: length, public: true })}>{t("mh.publicRoom")}</Button>
          <form className="row nowrap mt16" onSubmit={e => { e.preventDefault(); if (code.length >= 4) game.join(code); }}>
            <input className="input code-input sm" maxLength={6} value={code} placeholder="CODE" aria-label={t("home.joinTitle")} onChange={e => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} />
            <button className="btn lime" disabled={code.length < 4 || serverUp === false}>{t("home.join")}</button>
          </form>
          {serverUp === false && <p className="error small mt8">{t("home.offline")}</p>}
        </Card>
        <Card>
          <Kicker tone="lime" icon="broadcast">{t("mh.openRooms")}</Kicker>
          {rooms.length === 0 ? <p className="small muted">{t("mh.noRooms")}</p> : rooms.map(r => (
            <div key={r.code} className="row between mb8"><div><b className="num">{r.code}</b> <span className="small muted">{r.host} · {t("phase." + r.phase)}</span></div><button className="btn small lime" onClick={() => game.join(r.code)}>{t(r.phase === "lobby" ? "home.join" : "mh.watch")}</button></div>
          ))}
          <div className="divider" />
          <div className="col gap-2"><button className="linkbtn" onClick={() => navigate("/club")}><Icon name="palette" />{t("mh.customizeClub")}<Icon name="arrow-right" /></button>
          <button className="linkbtn" onClick={() => navigate("/help")}><Icon name="pawn" />{t("help.matrix")}<Icon name="arrow-right" /></button></div>
        </Card>
      </div>
    </div>
  );
}
