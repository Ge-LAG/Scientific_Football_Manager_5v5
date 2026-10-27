// Défis du jour : libellé d'un défi (accueil, fins de match) et bilan de fin de match (W-049 A2) — défis qui ont
// progressé ou ont été validés pendant la partie, série quotidienne. Rien pour un spectateur ni à l'entraînement (les
// écrans de fin n'enregistrent alors aucun résultat et ne passent pas de bilan).
import { useId } from "react";
import { useI18n } from "../i18n/index.jsx";
import { domainWord, STRATEGY_BY_ID } from "../../shared/data/content.js";
import { DIFFICULTIES } from "../../shared/manager/ai.js";
import { Icon } from "./icons.jsx";
import { Chip, Kicker } from "./primitives.jsx";

export const CHALLENGE_ICON = { arena: "stadium", manager: "flask", science: "microscope" };

/** Libellé localisé d'un défi (paramètres : objectif, domaine, stratégie, niveau du bot). */
export function challengeLabel(t, lang, def) {
  return t(`chal.${def.kind}`, {
    n: def.n,
    domaine: def.domaine ? domainWord(def.domaine, lang) : undefined,
    strategy: def.strategy ? STRATEGY_BY_ID[def.strategy]?.nom[lang] : undefined,
    level: def.level ? DIFFICULTIES[def.level]?.[lang] : undefined,
  });
}

/** recap : bilan renvoyé par recordMatchResult (store/challenges.js) — { items, streak, remaining }. */
export function ChallengeRecap({ recap, className = "" }) {
  const { t, lang } = useI18n();
  const id = useId().replace(/:/g, "");
  if (!recap) return null;
  const { items = [], streak = { after: 0, extended: false }, remaining = 0 } = recap;
  return (
    <section className={("chal-recap " + className).trim()} aria-labelledby={id + "-t"}>
      <div className="row between nowrap mb8">
        <Kicker tone="gold" icon="target" className="m0" id={id + "-t"}>{t("chal.recapTitle")}</Kicker>
        {streak.after > 0 && <Chip tone="coral" icon="flame" className={streak.extended ? "streak-up" : ""}>{t(streak.extended ? "chal.recapStreakUp" : "chal.streak", { n: streak.after })}</Chip>}
      </div>
      {items.length ? (
        <ul className="chal-recap-list">
          {items.map(it => { const label = challengeLabel(t, lang, it.def); return (
            <li key={it.id} className={"chal-recap-row" + (it.done ? " done" : "") + (it.completed ? " completed" : "")}>
              <span className="chal-ic"><Icon name={it.done ? "check-circle" : CHALLENGE_ICON[it.def.mode] || "target"} /></span>
              <span className="grow chal-recap-body">
                <span className="chal-recap-label">{label}</span>
                <span className="chal-recap-bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={it.target} aria-valuenow={it.to}
                  style={{ "--from": `${Math.min(100, (it.from / it.target) * 100).toFixed(1)}%`, "--to": `${Math.min(100, (it.to / it.target) * 100).toFixed(1)}%` }}><span /></span>
              </span>
              <span className="num tiny chal-recap-n">{t("chal.recapProgress", { from: it.from, to: it.to, n: it.target })}</span>
              {it.completed && <Chip tone="lime" icon="check">{t("chal.recapDone")}</Chip>}
            </li>); })}
        </ul>
      ) : <p className="tiny muted">{t("chal.recapNone")}</p>}
      {remaining > 0 && <p className="tiny muted mt8">{t("chal.recapRemaining", { n: remaining })}</p>}
    </section>
  );
}

export default ChallengeRecap;
