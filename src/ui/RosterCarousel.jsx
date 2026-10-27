// Carrousel des 16 scientifiques (W-062 A4) : liste défilante à crans (scroll-snap) de liens vers chaque fiche,
// atteignables au clavier (Tab) et à la manette (le focus fait défiler la liste), boutons précédent / suivant reliés à
// la liste (aria-controls), nom accessible complet par carte (résumé de la carte). Mini-cartes de scientifique (A5).
import { useId, useRef } from "react";
import { useI18n } from "../i18n/index.jsx";
import { PLAYERS } from "../../shared/data/content.js";
import { ScientistCard } from "./ScientistCard.jsx";
import { IconButton, Kicker } from "./primitives.jsx";
import { Icon } from "./icons.jsx";

export function RosterCarousel({ reduced = false }) {
  const { t } = useI18n();
  const list = useRef(null);
  const id = useId().replace(/:/g, "");
  const listId = id + "-roster", titleId = id + "-roster-title";
  const page = dir => { const el = list.current; if (el) el.scrollBy({ left: dir * Math.max(160, el.clientWidth * 0.85), behavior: reduced ? "auto" : "smooth" }); };
  return (
    <section className="roster-strip" aria-labelledby={titleId}>
      <div className="section-head">
        <Kicker as="h2" icon="users" id={titleId} className="m0">{t("home.rosterTitle")}</Kicker>
        <div className="row gap-2">
          <IconButton icon="chevron-left" size="sm" label={t("home.carouselPrev")} aria-controls={listId} onClick={() => page(-1)} />
          <IconButton icon="chevron-right" size="sm" label={t("home.carouselNext")} aria-controls={listId} onClick={() => page(1)} />
          <a className="linkbtn" href="#/roster">{t("home.seeAll")}<Icon name="arrow-right" /></a>
        </div>
      </div>
      <ul className="carousel" id={listId} ref={list} aria-label={t("home.rosterTitle")}>
        {PLAYERS.map(p => <li key={p.id}><ScientistCard id={p.id} size="S" fluid href={`#/player/${p.id}`} /></li>)}
      </ul>
    </section>
  );
}

export default RosterCarousel;
