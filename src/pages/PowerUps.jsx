import { useState } from "react";
import { useI18n } from "../i18n/index.jsx";
import { Card, Avatar, Seg, Chip, Icon } from "../ui/components.jsx";
import { ALL_POWER_UPS, PLAYERS, getPlayer, puText, typeName, domainName, attrName } from "../../shared/data/content.js";
import { puLines } from "../../shared/manager/puInfo.js";
import { TYPE_ICON } from "../ui/LoadoutPicker.jsx";

const TYPE_COLORS = { attaque: "#FF3366", "défense": "#00F0FF", "contrôle": "#8B5CF6", mental: "#B8FF00" };

export default function PowerUps({ navigate }) {
  const { t, lang } = useI18n();
  const [type, setType] = useState("all"); const [who, setWho] = useState("");
  const list = ALL_POWER_UPS.filter(p => (type === "all" || p.type === type) && (!who || p.joueur === who));
  return (
    <div className="page">
      <h1 className="h1">{t("pu.title")}</h1>
      <p className="lead">{t("pu.lead")}</p>
      <div className="row mb24">
        <Seg value={type} onChange={setType} label={t("pu.filter")} options={[{ value: "all", label: t("pu.all") }, ...Object.keys(TYPE_COLORS).map(k => ({ value: k, label: typeName(k, lang) }))]} />
        <select className="select w-auto" value={who} onChange={e => setWho(e.target.value)} aria-label={t("pu.byPlayer")}><option value="">{t("pu.allPlayers")}</option>{PLAYERS.map(p => <option key={p.id} value={p.id}>{p.nom}</option>)}</select>
        <span className="tiny muted">{t("pu.count", { n: list.length })} · {t("pu.loadoutNote")}</span>
      </div>
      <div className="grid grid-pu">
        {list.map(pu => {
          const p = getPlayer(pu.joueur); const tx = puText(pu, lang); const c = TYPE_COLORS[pu.type]; const ln = puLines(pu, t, lang);
          return (
            <Card key={pu.id} className="pu-card" onClick={() => navigate(`/player/${p.id}`)} style={{ "--tone": c, "--pc": p.color }}>
              <div className="row between nowrap start">
                <div className="row nowrap"><Avatar player={p} size={42} showNum={false} /><div><div className="pu-name">{tx.nom}{pu.original && <span title={t("loadout.original")} className="t-gold"> ★</span>}</div><div className="tiny t-pc">{p.nom} · {domainName(pu.domaine, lang)}</div></div></div>
                <Chip tone={c} icon={TYPE_ICON[pu.type]} className="upper">{typeName(pu.type, lang)}</Chip>
              </div>
              {/* même moteur dans l'Arène et au Labo Tactique (W-055) : durée et recharge en temps de jeu */}
              <div className="row mt8 small muted note"><Icon name="timer" /><span>{ln.timing}</span></div>
              <div className="small mt8 t-cyan lh-relaxed note"><Icon name="stadium" /><span>{tx.arena}</span></div>
              <div className="row mt8 gap-1">{Object.entries(pu.buffs).map(([k, v]) => <Chip key={k} tone={v > 0 ? "lime" : "coral"}>{attrName(k, lang)} {v > 0 ? "+" : ""}{v}</Chip>)}</div>
              {ln.manager && <div className="small mt8 t-gold lh-relaxed note"><Icon name="flask" /><span>{t("player.managerEffect")} : {ln.manager}</span></div>}
              {ln.arena && <div className="small mt8 t-magenta lh-relaxed note"><Icon name="bolt" /><span>{t("player.arenaExtra")} : {ln.arena}</span></div>}
            </Card>
          );
        })}
      </div>
    </div>
  );
}
