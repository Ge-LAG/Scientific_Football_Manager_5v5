import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n/index.jsx";
import { useGame } from "../../game/GameProvider.jsx";
import { Card, Kicker, Avatar, Crest, RadarChart, Button, Chip, Icon } from "../../ui/components.jsx";
import { getPlayer, pText, withStats } from "../../../shared/data/content.js";
import { roleFit, composeBio } from "../../../shared/data/profileText.js";
import { RoleFit, useMyPlayer } from "../../ui/profile.jsx";
import { ScientistCard } from "../../ui/ScientistCard.jsx";
import { activeSynergies, potentialSynergies } from "../../../shared/data/enrichment.js";

export function DraftView({ room }) {
  const { t, lang } = useI18n(); const game = useGame();
  const d = room.draft; const me = room.you.seat; const turnSide = d.order[d.turn];
  const mine = me !== "spec" && turnSide === me;
  const [hover, setHover] = useState(null);
  // focus clavier / manette (A7, a11y) : la carte choisie disparaît et les autres sont désactivées pendant le tour adverse,
  // donc le focus retombait sur <body> ; à mon tour suivant, il revient sur la carte à la même place dans la liste
  const poolRef = useRef(null); const lastIdx = useRef(-1);
  const [left, setLeft] = useState(Math.ceil(d.remainingMs / 1000));
  useEffect(() => { setLeft(Math.ceil(d.remainingMs / 1000)); const h = setInterval(() => setLeft(x => Math.max(0, x - 1)), 1000); return () => clearInterval(h); }, [d.turn, d.remainingMs]);
  const seats = room.seats; const turnSeat = seats[turnSide];
  const my = useMyPlayer(); // scientifiques avec MA répartition de points
  const avail = d.available.map(my).sort((a, b) => roleFit(b.attributs)[0].pct - roleFit(a.attributs)[0].pct || a.nom.localeCompare(b.nom));
  const show = hover ? my(hover) : null;
  useEffect(() => {
    const pool = poolRef.current, doc = globalThis.document;
    if (!mine || !pool || lastIdx.current < 0 || (doc?.activeElement && doc.activeElement !== doc.body)) return;
    const hits = pool.querySelectorAll(".draft-card:not([disabled])");
    hits[Math.min(lastIdx.current, hits.length - 1)]?.focus({ preventScroll: true });
  }, [mine, avail.length]);
  // repères de synergie (W-052 A1) : ce que chaque candidat active ou renforce avec MES recrues
  const myPicks = me !== "spec" ? seats[me].picks.map(getPlayer) : [];
  const synOf = p => (me !== "spec" ? potentialSynergies(myPicks, p) : []);
  const synLabel = x => t(x.kind === "activate" ? "draft.synActivate" : "draft.synStrengthen", { name: x.synergy[lang === "en" ? "en" : "fr"] });
  return (
    <div>
      <div className={"turn-banner mb16" + (mine ? " mine" : " theirs")}>
        <Icon name={mine ? "target" : "hourglass"} />{mine ? t("draft.yourTurn") : t("draft.theirTurn", { name: turnSeat.bot ? turnSeat.club.name : turnSeat.pseudo || turnSeat.club.name })}
        <span className="num turn-pick">{t("draft.pick", { n: d.turn + 1 })} · {left}s</span>
      </div>
      <div className="grid split draft-layout">
        <Picks seat={seats.home} active={turnSide === "home"} you={me === "home"} />
        <div className="draft-center">
          <div className="row between mb8"><Kicker icon="users">{t("draft.available", { n: avail.length })}</Kicker>{me !== "spec" && <div className="row gap-2">{mine && <Button size="sm" icon="bot" onClick={() => game.send({ t: "m.autopick" })}>{t("draft.auto")}</Button>}<Button size="sm" icon="bolt" onClick={() => game.send({ t: "m.autodraft" })} title={t("draft.autoAllHint")}>{t("draft.autoAll")}</Button></div>}</div>
          {me !== "spec" && <p className="tiny muted mb8 note"><Icon name="link" />{t("draft.synHelp")}</p>}
          <div className="draft-pool" ref={poolRef}>
            {avail.map((p, i) => { const pot = synOf(p); const all = pot.map(synLabel); return (
              <ScientistCard key={p.id} player={p} size="S" fluid disabled={!mine} onClick={() => mine && game.send({ t: "m.pick", id: p.id })}
                badge={pot.length > 0 && <Chip tone={pot[0].kind === "activate" ? "lime" : "cyan"} icon={pot[0].kind === "activate" ? "link" : "plus"} className={"syn-badge " + pot[0].kind} title={all.join(" · ")}><span>{pot[0].synergy[lang === "en" ? "en" : "fr"]}{pot.length > 1 ? ` +${pot.length - 1}` : ""}</span></Chip>}
                sub={all.join(", ") || undefined}
                hitProps={{ className: "draft-card", onMouseEnter: () => setHover(p.id), onFocus: () => { setHover(p.id); lastIdx.current = i; }, "data-syn": pot.map(x => `${x.kind}:${x.id}`).join(" ") || undefined }} />); })}
          </div>
          {show && (
            <Card className="mt16" tight>
              <div className="row nowrap start" style={{ "--pc": show.color }}>
                <div className="radar-160"><RadarChart player={show} color={show.color} size={160} /></div>
                <div><div className="fw-800">{show.nom} — <span className="t-pc">« {pText(show, lang).slogan} »</span></div><div className="small muted mt8 lh-relaxed">{composeBio(show, show.attributs, lang)}</div></div>
              </div>
            </Card>
          )}
        </div>
        <Picks seat={seats.away} active={turnSide === "away"} you={me === "away"} />
      </div>
    </div>
  );
}

function Picks({ seat, active, you }) {
  const { t, lang } = useI18n();
  // répartitions du manager de ce club (connues une fois la composition ouverte), sinon profil par défaut
  const players = seat.picks.map(id => withStats(getPlayer(id), seat.stats?.[id]));
  const syn = activeSynergies(players);
  return (
    <Card className={"picks" + (active ? " active" : "")} style={{ "--cc": seat.club.colors[0] }}>
      <div className="row nowrap mb8"><Crest club={seat.club} size={38} /><div><div className="fw-800">{seat.club.name}</div><div className="tiny muted note"><Icon name={seat.bot ? "bot" : "user"} />{seat.pseudo || ""}{you ? ` (${t("mr.you")})` : ""}</div></div></div>
      {players.map(p => <div key={p.id} className="row nowrap mb8"><Avatar player={p} size={28} showNum={false} /><span className="small fw-700">{p.nom}</span><span className="tiny muted grow">{pText(p, lang).poste}</span><RoleFit player={p} /></div>)}
      {Array.from({ length: 8 - players.length }).map((_, i) => <div key={i} className="tiny muted mb8 pick-slot">—</div>)}
      {syn.length > 0 && <div className="mt8">{syn.map(s => <Chip key={s.id} tone="lime" icon="link" className="mb8 syn-chip">{s[lang]}</Chip>)}</div>}
    </Card>
  );
}
