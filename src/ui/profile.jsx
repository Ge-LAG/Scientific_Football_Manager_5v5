// Profil d'un scientifique tel que le joueur l'a configuré : archétype, poste idéal, forces / faiblesses, bio adaptée.
import { useCallback, useMemo } from "react";
import { useI18n } from "../i18n/index.jsx";
import { useSession } from "../store/session.jsx";
import { getPlayer, withStats } from "../../shared/data/content.js";
import { buildCustomPlayer } from "../../shared/data/customChars.js";
import { archetypeOf, roleFit } from "../../shared/data/profileText.js";
import { Icon } from "./icons.jsx";
import { archetypeIcon } from "./cardModel.js";

// Renvoie la liste des scientifiques personnalisés construits.
export function useCustomPlayers() {
  const { customChars } = useSession();
  const { lang } = useI18n();
  return useMemo(() => (customChars || []).map(c => buildCustomPlayer(c, lang)).filter(Boolean), [customChars, lang]);
}

// Renvoie une fonction id → scientifique avec MA répartition de points (ou scientifique personnalisé).
export function useMyPlayer() {
  const { statAlloc } = useSession();
  const customPlayers = useCustomPlayers();
  return useCallback(id => {
    const std = getPlayer(id);
    if (std) return withStats(std, statAlloc?.[id]);
    return customPlayers.find(c => c.id === id) || null;
  }, [statAlloc, customPlayers]);
}

export function ArchetypeBadge({ player, small }) {
  const { lang } = useI18n();
  const a = archetypeOf(player.attributs);
  return <span className={"archetype-badge" + (small ? " sm" : "")} style={{ "--pc": player.color }} title={a.desc?.[lang] || a[lang]}><Icon name={archetypeIcon(a.id)} />{a[lang]}</span>;
}

// poste le plus adapté (et son affinité en %)
export function RoleFit({ player, all }) {
  const { t } = useI18n();
  const fits = roleFit(player.attributs);
  if (all) return <div className="role-fits" style={{ "--pc": player.color }}>{fits.map(r => <div key={r.role} className="role-fit-row"><span>{t("role." + r.role)}</span><div className="track"><div className="fill" style={{ width: `${r.pct}%` }} /></div><b className="num">{r.pct}%</b></div>)}</div>;
  const r = fits[0];
  return <span className="role-fit" title={t("profile.roleFit")}>{t("role." + r.role)} <b className="num">{r.pct}%</b></span>;
}
