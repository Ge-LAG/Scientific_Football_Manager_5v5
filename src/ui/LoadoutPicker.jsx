// Choix des 2 power-ups emportés parmi les 4 d'un scientifique (Manager et Arène).
import { useI18n } from "../i18n/index.jsx";
import { getPlayer, sanitizeLoadout, puText, typeName, LOADOUT_SIZE } from "../../shared/data/content.js";
import { puSummary } from "../../shared/manager/puInfo.js";
import { Icon } from "./icons.jsx";

// icônes SVG des types de power-up (src/ui/icons.jsx)
export const TYPE_ICON = { attaque: "swords", "défense": "shield", "contrôle": "crosshair", mental: "brain" };

// mode : "manager" (Labo Tactique : effet en jeu, bonus, malus adverses / énergie, durée et recharge — même moteur
// que l'Arène, W-055) ou "arena" (effet en jeu d'action)
export function LoadoutPicker({ charId, value, onChange, mode = "arena", compact = false, disabled = false }) {
  const { t, lang } = useI18n();
  const p = getPlayer(charId); if (!p) return null;
  const cur = sanitizeLoadout(charId, value);
  const toggle = id => {
    if (disabled) return;
    if (cur.includes(id)) return; // toujours 2 power-ups : on remplace plutôt qu'on retire
    onChange(sanitizeLoadout(charId, [...cur.slice(1), id].slice(-LOADOUT_SIZE)));
  };
  return (
    <div className={"loadout" + (compact ? " compact" : "")} role="group" aria-label={t("loadout.title", { name: p.nom })}>
      {p.powerUps.map((pu, i) => {
        const on = cur.includes(pu.id); const tx = puText(pu, lang); const slot = cur.indexOf(pu.id);
        const desc = mode === "arena" ? tx.arena : puSummary(pu, t, lang, "manager");
        return (
          <button key={pu.id} type="button" className={"lo-item" + (on ? " on" : "")} aria-pressed={on} disabled={disabled} onClick={() => toggle(pu.id)}
            style={{ "--pc": p.color }} title={`${tx.nom} — ${desc}`}>
            <span className="lo-key">{on ? (slot === 0 ? t("loadout.k1") : t("loadout.k2")) : <Icon name={TYPE_ICON[pu.type] || "bolt"} />}</span>
            <span className="lo-body">
              <b>{tx.nom}{i === 0 && <span className="lo-orig" title={t("loadout.original")}> ★</span>}</b>
              {!compact && <span className="lo-desc">{desc}</span>}
              {!compact && <span className="lo-type"><Icon name={TYPE_ICON[pu.type] || "bolt"} />{typeName(pu.type, lang)}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}
