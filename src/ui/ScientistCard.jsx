// Carte de scientifique façon « carte de foot » (W-062 A5), format 5:7 en trois tailles : S (draft, choix du
// scientifique dans le salon, banc, carrousel), M (roster), L (fiche, homme du match).
//  - cadre au dégradé de la couleur de domaine + reflet cosmétique (`foil` : bronze, argent, or, holo — purement visuel,
//    même budget de points pour tous) ;
//  - portrait 3D (tête de l'avatar avec SON apparence, rendue hors écran une fois et gardée en cache — headshot.js),
//    initiales en attendant ou sans WebGL ;
//  - en haut à gauche : affinité au meilleur poste (en %, pas de note globale), code du poste, icône d'archétype ;
//    en haut à droite : emblème du domaine et marqueur « répartition personnalisée » ;
//  - nom, archétype, grille de 6 caractéristiques (le gardien remplace la Force par les Réflexes), 2 power-ups emportés ;
//  - verso (bouton « Retourner ») : bio adaptée à la répartition et les 4 power-ups ;
//  - états : survol (inclinaison + reflet), sélectionnée, prise (désaturée + cadenas), la mienne (anneau cyan).
// Accessibilité : la face avant est décorative pour les lecteurs d'écran ; un résumé lisible (poste, affinité,
// archétype, caractéristiques) est porté par l'action (lien ou bouton qui couvre la carte) ou, sans action, par un texte
// masqué ; le verso (bio, power-ups) est lisible une fois la carte retournée ; le bouton « Retourner » est un frère
// (jamais un élément interactif imbriqué).
import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../i18n/index.jsx";
import { useSession } from "../store/session.jsx";
import { getPlayer, withStats, pText, domainName, puText, typeName, attrName } from "../../shared/data/content.js";
import { composeBio } from "../../shared/data/profileText.js";
import { Icon } from "./icons.jsx";
import { TYPE_ICON } from "./LoadoutPicker.jsx";
import { cardInfo, sanitizeFoil, sizeOf } from "./cardModel.js";
import { headshots, headshotKey } from "./headshot.js";

/** Portrait mis en cache : rendu demandé quand la carte approche de l'écran ; null tant qu'il n'existe pas. */
export function useHeadshot(ref, { charId, look, color, enabled = true }) {
  const key = useMemo(() => headshotKey(charId, look, color), [charId, look, color]);
  const [url, setUrl] = useState(() => (enabled ? headshots().peek(key) : null));
  useEffect(() => {
    if (!enabled) { setUrl(null); return undefined; }
    const hs = headshots();
    const hit = hs.peek(key);
    setUrl(hit);
    if (hit) return undefined;
    let dead = false;
    const start = () => hs.request({ charId, look, color }).then(u => { if (!dead && u) setUrl(u); }, () => {});
    const el = ref.current;
    if (el && typeof IntersectionObserver === "function") {
      const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); start(); } }, { rootMargin: "240px" });
      io.observe(el);
      return () => { dead = true; io.disconnect(); };
    }
    start();
    return () => { dead = true; };
  }, [key, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  return url;
}

export function ScientistCard(props) {
  const session = useSession();
  const { id, player: given } = props;
  const base = given || getPlayer(id);
  if (!base) return null;
  // répartition de points : celle fournie (adversaire), sinon la MIENNE
  const player = given || withStats(base, session?.statAlloc?.[base.id]);
  return <CardBody {...props} player={player} session={session} />;
}

function CardBody({ player, session, size = "M", href, onClick, selected = false, taken = false, mine = false, disabled = false, pressed, foil, loadout, look, badge,
  flippable, fluid = false, className = "", hitProps = {}, sub, portrait = true }) {
  const { t, lang } = useI18n();
  const sz = sizeOf(size);
  const canFlip = flippable ?? sz !== "S";
  const [flipped, setFlipped] = useState(false);
  const root = useRef(null);
  const info = useMemo(() => cardInfo(player, loadout ?? session?.loadouts?.[player.id]), [player, loadout, session?.loadouts]);
  const app = look !== undefined ? look : session?.looks?.[player.id] || null;
  const url = useHeadshot(root, { charId: player.id, look: app, color: player.color, enabled: portrait });
  const tx = pText(player, lang);
  const role = t("card.role." + info.fit.role);
  const archName = info.archetype[lang === "en" ? "en" : "fr"];
  const summary = t("card.summary", { name: player.nom, role: t("role." + info.fit.role), fit: info.fit.pct, archetype: archName, stats: info.stats.map(s => `${attrName(s.attr, lang)} ${s.value}`).join(", ") })
    + (taken ? ` · ${t("card.taken")}` : "") + (mine ? ` · ${t("card.mine")}` : "") + (sub ? ` · ${sub}` : "");
  const tilt = e => {
    if (e.pointerType && e.pointerType !== "mouse") return;
    const el = root.current; if (!el) return;
    const r = el.getBoundingClientRect(); if (!r.width) return;
    el.style.setProperty("--mx", (((e.clientX - r.left) / r.width) * 2 - 1).toFixed(3));
    el.style.setProperty("--my", (((e.clientY - r.top) / r.height) * 2 - 1).toFixed(3));
  };
  const untilt = () => { const el = root.current; if (el) { el.style.setProperty("--mx", "0"); el.style.setProperty("--my", "0"); } };
  const interactive = !!(href || onClick);
  const off = disabled || taken;
  const cls = ["sc", "sc--" + sz, fluid && "fluid", interactive && "is-action", selected && "is-selected", taken && "is-taken", mine && "is-mine", flipped && "is-flipped", off && "is-off", className].filter(Boolean).join(" ");
  const { className: hitClass = "", ...hitRest } = hitProps;
  const hitCls = ("sc-hit " + hitClass).trim();
  return (
    <div ref={root} className={cls} data-foil={sanitizeFoil(foil)} data-char={player.id} style={{ "--pc": player.color }} onPointerMove={tilt} onPointerLeave={untilt}>
      <div className="sc-inner">
        <div className="sc-face sc-front" aria-hidden="true">
          <div className="sc-panel">
            <div className="sc-head">
              <div className="sc-portrait">
                {url ? <img src={url} alt="" draggable="false" decoding="async" /> : <span className="sc-ini">{player.nom.slice(0, 2)}</span>}
              </div>
              <div className="sc-fit" title={t("profile.roleFit")}>
                <b className="sc-pct num">{info.fit.pct}</b>
                <span className="sc-role">{role}</span>
                <Icon name={info.archetypeIcon} className="sc-arch-ic" />
              </div>
              <div className="sc-emblem" title={domainName(player.domaine, lang)}><Icon name={info.emblem} /></div>
              {info.custom && <span className="sc-custom" title={t("stats.custom")}><Icon name="pencil" /></span>}
              {badge && <div className="sc-badge">{badge}</div>}
            </div>
            <div className="sc-plate">
              <div className="sc-name">{player.nom}</div>
              <div className="sc-arch">{archName}</div>
            </div>
            <div className="sc-stats">
              {info.stats.map(s => <div key={s.code} className={"sc-stat" + (s.value >= 80 ? " hi" : s.value < 55 ? " lo" : "")}><b className="num">{s.value}</b><span>{t("card.code." + s.code)}</span></div>)}
            </div>
            {sz !== "S" && (
              <div className="sc-pus">
                {info.pus.map(pu => <span key={pu.id} className="sc-pu" title={`${puText(pu, lang).nom} — ${typeName(pu.type, lang)}`}><Icon name={TYPE_ICON[pu.type] || "bolt"} /><span>{puText(pu, lang).nom}</span></span>)}
              </div>
            )}
          </div>
          <span className="sc-sheen" />
        </div>
        {canFlip && (
          <div className="sc-face sc-back" aria-hidden={flipped ? undefined : "true"}>
            <div className="sc-panel sc-back-panel">
              <div className="sc-back-head"><Icon name={info.emblem} /><span>{player.nom}</span></div>
              <p className="sc-slogan">« {tx.slogan} »</p>
              <p className="sc-bio">{composeBio(player, player.attributs, lang)}</p>
              <div className="sc-back-pus">
                {player.powerUps.map(pu => { const on = info.pus.some(x => x.id === pu.id); return (
                  <div key={pu.id} className={"sc-bpu" + (on ? " on" : "")}><Icon name={TYPE_ICON[pu.type] || "bolt"} /><span className="grow">{puText(pu, lang).nom}</span>{on && <span className="sc-eq">{t("card.equipped")}</span>}</div>); })}
              </div>
            </div>
            <span className="sc-sheen" />
          </div>
        )}
      </div>
      {href && <a className={hitCls} href={href} {...hitRest}><span className="sr-only">{summary}</span></a>}
      {!href && onClick && (
        <button type="button" className={hitCls} onClick={onClick} disabled={off} aria-pressed={pressed} {...hitRest}><span className="sr-only">{summary}</span></button>
      )}
      {!interactive && <span className="sr-only">{summary}</span>}
      {taken && <span className="sc-lock" aria-hidden="true"><Icon name="lock" /></span>}
      {selected && <span className="sc-check" aria-hidden="true"><Icon name="check" /></span>}
      {canFlip && <button type="button" className="sc-flip" aria-pressed={flipped} aria-label={t("card.flip", { name: player.nom })} title={t("card.flip", { name: player.nom })} onClick={() => setFlipped(f => !f)}><Icon name="cycle" /></button>}
    </div>
  );
}

export default ScientistCard;
