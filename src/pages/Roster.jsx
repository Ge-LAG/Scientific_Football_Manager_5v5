import { useMemo, useState } from "react";
import { useI18n } from "../i18n/index.jsx";
import { ScientistCard } from "../ui/ScientistCard.jsx";
import { PLAYERS, ALL_ATTRS, attrName, domainName, keeperRating } from "../../shared/data/content.js";
import { roleFit } from "../../shared/data/profileText.js";
import { useMyPlayer, useCustomPlayers } from "../ui/profile.jsx";
import { Icon } from "../ui/icons.jsx";

const ROLE_SORTS = ["gk", "def", "mid", "att"];

export default function Roster({ navigate }) {
  const { t, lang } = useI18n();
  const [q, setQ] = useState("");
  const [dom, setDom] = useState("all");
  const [sort, setSort] = useState("name");
  const my = useMyPlayer(); // répartitions de points du joueur
  const customPlayers = useCustomPlayers();
  const allPlayers = useMemo(() => [...PLAYERS.map(p => my(p.id)), ...customPlayers], [my, customPlayers]);
  const domains = [...new Set(allPlayers.map(p => p.domaine))];
  const list = useMemo(() => {
    const val = p => (["gk", "def", "mid", "att"].includes(sort) ? roleFit(p.attributs).find(r => r.role === sort).pct : sort === "keeper" ? keeperRating(p) : sort === "name" ? 0 : p.attributs[sort]);
    return allPlayers.filter(p => p.nom.toLowerCase().includes(q.toLowerCase()) && (dom === "all" || p.domaine === dom))
      .sort((a, b) => (sort === "name" ? a.nom.localeCompare(b.nom) : val(b) - val(a)));
  }, [q, dom, sort, allPlayers]);
  return (
    <div className="page">
      <div className="row between mb8" style={{ alignItems: "flex-end", flexWrap: "wrap", gap: 12 }}>
        <div>
          <h1 className="h1" style={{ marginBottom: 4 }}>{t("roster.title")}</h1>
          <p className="lead" style={{ margin: 0 }}>{t("roster.lead")}</p>
        </div>
        <button type="button" className="btn primary" onClick={() => navigate("/create")}>✨ {t("creator.cta")}</button>
      </div>
      <div className="row mb24">
        <input className="input maxw-sm" type="search" placeholder={t("roster.search")} value={q} onChange={e => setQ(e.target.value)} aria-label={t("roster.search")} />
        <select className="select maxw-sm" value={dom} onChange={e => setDom(e.target.value)} aria-label={t("roster.domain")}>
          <option value="all">{t("roster.allDomains")}</option>
          {domains.map(d => <option key={d} value={d}>{domainName(d, lang)}</option>)}
        </select>
        <select className="select maxw-sm" value={sort} onChange={e => setSort(e.target.value)} aria-label={t("roster.sort")}>
          <option value="name">{t("roster.sortName")}</option>
          {["att", "mid", "def", "gk"].map(r => <option key={r} value={r}>{t("roster.sortRole", { role: t("role." + r) })}</option>)}
          <option value="keeper">{t("roster.sortKeeper")}</option>
          {ALL_ATTRS.map(a => <option key={a} value={a}>{attrName(a, lang)}</option>)}
        </select>
      </div>
      <ul className="card-grid roster-cards stagger" aria-label={t("roster.title")}>
        {list.map(p => (
          <li key={p.id} className="card-cell">
            <ScientistCard player={p} size="M" fluid badge={p.isCustom ? "✨ " + t("creator.badge") : undefined} href={p.isCustom ? `#/create/${p.id}` : `#/player/${p.id}`} />
            {sort !== "name" && !ROLE_SORTS.includes(sort) && <div className="card-note">{sort === "keeper" ? t("roster.sortKeeper") : attrName(sort, lang)} : <span className="num t-pc" style={{ "--pc": p.color }}>{sort === "keeper" ? keeperRating(p) : p.attributs[sort]}</span></div>}
          </li>
        ))}
      </ul>
      <p className="muted tiny mt16">{t("roster.statsNote")} <button className="linkbtn" onClick={() => navigate("/look")}><Icon name="shirt" />{t("nav.look")}</button> · <button className="linkbtn" onClick={() => navigate("/create")}>✨ {t("creator.cta")}</button></p>
    </div>
  );
}
