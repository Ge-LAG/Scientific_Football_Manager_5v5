import { useEffect, useState } from "react";
import { useI18n } from "../../i18n/index.jsx";
import { useSession } from "../../store/session.jsx";
import { useGame } from "../../game/GameProvider.jsx";
import { Card, Kicker, Seg, GuestName, Button, Icon, TableWrap } from "../../ui/components.jsx";
import { BOT_LEVELS } from "../../../shared/action/bot.js";
import { MODULE_IDS } from "./training.js";
import { useBindings } from "../../ui/bindings.js";
import { quickPlayPlan, launchPlan } from "../../ui/quickPlay.js";

export default function ArenaHub({ navigate }) {
  const { t, lang } = useI18n(); const keys = useBindings();
  const { serverUp, api } = useSession();
  const game = useGame();
  const [level, setLevel] = useState("normal");
  const [half, setHalf] = useState(180);
  const [tiebreak, setTiebreak] = useState("golden");
  const [code, setCode] = useState("");
  const [mod, setMod] = useState("bases"); // module d'entraînement choisi
  const [rooms, setRooms] = useState([]);
  useEffect(() => { if (serverUp) { const f = () => api("/api/rooms").then(d => setRooms(d.rooms.filter(r => r.mode === "arena")), () => {}); f(); const h = setInterval(f, 5000); return () => clearInterval(h); } }, [serverUp]); // eslint-disable-line react-hooks/exhaustive-deps
  const opts = { botLevel: level, halfSeconds: half, tiebreak };
  return (
    <div className="page">
      <h1 className="h1 t-magenta"><Icon name="stadium" />{t("home.arena.title")}</h1>
      <p className="lead">{t("ah.lead")}</p>
      <div className="grid g3 split stagger">
        <Card elevated>
          <Kicker tone="magenta" icon="settings">{t("ah.settings")}</Kicker>
          <div className="label">{t("ah.botLevel")}</div>
          <Seg value={level} onChange={setLevel} options={Object.entries(BOT_LEVELS).map(([k, v]) => ({ value: k, label: v[lang] }))} />
          <div className="label mt16">{t("ah.halfLength")}</div>
          <Seg value={half} onChange={setHalf} options={[60, 120, 180, 300].map(s => ({ value: s, label: `${s / 60} min` }))} />
          <div className="label mt16">{t("ah.tiebreak")}</div>
          <Seg value={tiebreak} onChange={setTiebreak} options={["draw", "golden", "penalties"].map(v => ({ value: v, label: t("ah.tiebreak." + v) }))} />
          {/* même logique que le Labo Tactique (A6) : match instantané (coup d'envoi automatique) ou salon d'avant-match */}
          <div className="col gap-2 mt24 flow-cta">
            <Button variant="magenta" size="lg" block icon="rocket" data-flow="instant" onClick={() => launchPlan(game, quickPlayPlan({ mode: "arena", botLevel: level, halfSeconds: half, tiebreak }))}>{t("ah.instant")}</Button>
            <Button block icon="users" data-flow="lobby" onClick={() => launchPlan(game, { mode: "arena", opts, intent: null })}>{t("ah.practice")}</Button>
          </div>
          <div className="label mt16">{t("ah.trainingModule")}</div>
          <Seg value={mod} onChange={setMod} options={MODULE_IDS.map(id => ({ value: id, label: t("training.mod." + id) }))} />
          <Button variant="lime" block icon="grad" className="mt8" onClick={() => launchPlan(game, { mode: "arena", opts: { training: true, module: mod }, intent: null }, { remember: false })}>{t("ah.training")}</Button>
          <Button block icon="trophy" className="mt8" onClick={() => navigate("/tournaments")}>{t("tourney.title")}</Button>
          <p className="tiny muted mt8">{t("ah.practiceNote")}</p>
        </Card>
        <Card>
          <Kicker icon="globe">{t("mh.online")}</Kicker>
          <p className="small muted mb16">{t("ah.onlineDesc")}</p>
          <GuestName />
          <Button variant="primary" block icon="bolt" disabled={serverUp !== true} onClick={() => game.quick("arena", opts)}>{t("home.quickOnline")}</Button>
          <Button block icon="lock" className="mt8" disabled={serverUp === false} onClick={() => game.create("online", "arena", { ...opts, public: false })}>{t("mh.privateRoom")}</Button>
          <Button block icon="megaphone" className="mt8" disabled={serverUp === false} onClick={() => game.create("online", "arena", { ...opts, public: true })}>{t("mh.publicRoom")}</Button>
          <form className="row nowrap mt16" onSubmit={e => { e.preventDefault(); if (code.length >= 4) game.join(code); }}>
            <input className="input code-input sm" maxLength={6} value={code} placeholder="CODE" aria-label={t("home.joinTitle")} onChange={e => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} />
            <button className="btn lime" disabled={code.length < 4 || serverUp === false}>{t("home.join")}</button>
          </form>
          {serverUp === false && <p className="error small mt8">{t("home.offline")}</p>}
          <div className="divider" />
          <Kicker tone="lime" icon="broadcast">{t("mh.openRooms")}</Kicker>
          {rooms.length === 0 ? <p className="small muted">{t("mh.noRooms")}</p> : rooms.map(r => (
            <div key={r.code} className="row between mb8"><div><b className="num">{r.code}</b> <span className="small muted">{t("ah.humans", { n: r.humans })} · {t("phase." + r.phase)}</span></div><button className="btn small lime" onClick={() => game.join(r.code)}>{t("home.join")}</button></div>
          ))}
        </Card>
        <Card>
          <Kicker tone="gold" icon="gamepad">{t("help.controls")}</Kicker>
          {/* clavier (et souris) à gauche, manette à droite : mêmes libellés que l'aide en match (A7) */}
          <TableWrap label={t("help.controls")}><table className="table controls-table">
            <thead><tr><th>{t("ah.action")}</th><th><Icon name="keyboard" label={t("controls.kbTitle")} /></th><th><Icon name="gamepad" label={t("controls.padTitle")} /></th></tr></thead>
            <tbody>
              <tr><td>{t("controls.move")}</td><td><span className="kbd">{keys.moveKeys}</span></td><td><span className="kbd">{t("controls.leftStick")}</span></td></tr>
              {["sprint", "shoot", "pass", "lob", "skill", "tackle", "press", "switch", "call", "pu1", "pu2"].map(k => <tr key={k}><td>{t("controls." + k)}</td><td><span className="kbd">{keys.kbmOf(k)}</span></td><td><span className="kbd">{keys.padOf(k)}</span></td></tr>)}
            </tbody>
          </table></TableWrap>
          <p className="tiny muted mt8">{t("help.controlsNote")}</p>
          <div className="col gap-2 mt8"><button className="linkbtn" onClick={() => navigate("/settings")}><Icon name="settings" />{t("help.customize")}</button>
          <button className="linkbtn" onClick={() => navigate("/help")}>{t("ah.fullHelp")}<Icon name="arrow-right" /></button></div>
        </Card>
      </div>
    </div>
  );
}
