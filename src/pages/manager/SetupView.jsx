import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../../i18n/index.jsx";
import { useGame } from "../../game/GameProvider.jsx";
import { useSession } from "../../store/session.jsx";
import { useToast, Card, Kicker, Avatar, Crest, Button, IconButton, Chip, Icon } from "../../ui/components.jsx";
import { LoadoutPicker } from "../../ui/LoadoutPicker.jsx";
import { ArchetypeBadge, useMyPlayer } from "../../ui/profile.jsx";
import { ScientistCard } from "../../ui/ScientistCard.jsx";
import { getPlayer, FORMATIONS, STRATEGIES, STRATEGY_BY_ID, attrName, keeperRating, sanitizeLoadout } from "../../../shared/data/content.js";
import { activeSynergies } from "../../../shared/data/enrichment.js";
import { autoLineup } from "../../../shared/manager/ai.js";
import { initialSetup, isSetupSynced, markSetupSynced, loadPlans, savePlan, planFrom, applyPlan, MAX_PLANS } from "./gamePlans.js";

export function SetupView({ room }) {
  const { t, lang } = useI18n(); const game = useGame(); const { club, setLoadout } = useSession(); const my = useMyPlayer(); const toast = useToast();
  const me = room.you.seat; const seat = me !== "spec" ? room.seats[me] : null; const opp = room.seats[me === "home" ? "away" : "home"];
  // état initial (B3) : la composition déjà transmise au serveur fait foi au remontage (F5, reconnexion, retour sur la
  // page) ; formation et stratégie préférées du club seulement avant la première synchronisation
  const [init] = useState(() => initialSetup({ seat, club, synced: isSetupSynced(room.code, me), resolve: my }));
  const [formation, setFormation] = useState(init.formation);
  const [lineup, setLineup] = useState(init.lineup);
  const [strategy, setStrategy] = useState(init.strategy);
  const syncTimer = useRef(null);
  const [sel, setSel] = useState(null);
  const [loadouts, setLoadouts] = useState(() => ({ ...(seat?.loadouts || {}) }));
  const [puOpen, setPuOpen] = useState(null); // scientifique dont on règle les power-ups
  const [plans, setPlans] = useState(() => loadPlans());
  const chooseLoadout = (id, ids) => { const v = sanitizeLoadout(id, ids); setLoadouts(l => ({ ...l, [id]: v })); setLoadout(id, v); game.send({ t: "m.loadout", id, ids: v }); };
  const timed = room.setupRemainingMs != null; // sans délai contre un bot (préparation libre)
  const [left, setLeft] = useState(Math.ceil((room.setupRemainingMs || 0) / 1000));
  useEffect(() => { if (!timed) return; const h = setInterval(() => setLeft(x => Math.max(0, x - 1)), 1000); return () => clearInterval(h); }, [timed]);
  const syn = useMemo(() => activeSynergies(lineup.map(getPlayer)), [lineup]);
  const send = ready => { game.send({ t: "m.setup", lineup, formation, strategy, ready }); markSetupSynced(room.code, me); };
  // chaque modification est transmise (sans valider) : si le temps expire, c'est cette composition qui joue
  useEffect(() => { if (seat && !seat.ready && lineup.length === 5) { syncTimer.current = setTimeout(() => send(false), 300); return () => clearTimeout(syncTimer.current); } }, [lineup, formation, strategy]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!seat) return <Card className="center"><p className="muted pulse note center-x"><Icon name="eye" />{t("setup.spectating")}</p></Card>;
  const bench = seat.picks.filter(id => !lineup.includes(id));
  const roles = FORMATIONS[formation].roles;
  // échange : clic sur un titulaire puis sur un remplaçant (ou un autre titulaire)
  const click = id => {
    if (!sel) return setSel(id);
    if (sel === id) return setSel(null);
    const L = [...lineup]; const a = L.indexOf(sel), b = L.indexOf(id);
    if (a >= 0 && b >= 0) { [L[a], L[b]] = [L[b], L[a]]; } else if (a >= 0) L[a] = id; else if (b >= 0) L[b] = sel;
    setLineup(L); setSel(null);
  };
  const submit = ready => { clearTimeout(syncTimer.current); send(ready); };
  const pos = FORMATIONS[formation].positions;
  // plans de jeu (W-052 A2) : enregistrer la composition affichée, appliquer un plan aux scientifiques draftés
  const storePlan = i => { setPlans(savePlan(i, planFrom({ formation, strategy, lineup, bench }))); toast(t("plans.saved", { n: i + 1 }), "var(--lime)"); };
  const clearPlan = i => setPlans(savePlan(i, null));
  const usePlan = i => {
    const r = applyPlan(plans[i], seat.picks, my);
    if (!r || r.lineup.length !== 5 || r.lineup.some(x => !x)) return;
    setFormation(r.formation); setStrategy(r.strategy); setLineup(r.lineup); setSel(null);
    toast(t(r.found === 5 ? "plans.appliedAll" : "plans.applied", { n: i + 1, found: r.found }), "var(--cyan)");
  };
  return (
    <div className="grid split setup-layout">
      <Card elevated>
        <div className="row between mb8"><Kicker icon="pitch">{t("setup.title")}</Kicker>{timed ? <span className={"num note " + (left < 10 ? "t-coral" : "t-muted")} aria-label={t("setup.timeLeft", { n: left })}><Icon name="timer" />{left}s</span> : <Chip tone="muted" icon="hourglass" title={t("setup.noLimitHelp")}>{t("setup.noLimit")}</Chip>}</div>
        <div className="pitch-wrap lineup-pitch">
          <div className="lineup-lines" />
          <div className="lineup-half" />
          {lineup.map((id, i) => { const p = getPlayer(id); const fp = pos[i]; return (
            <button key={id} onClick={() => click(id)} className={"lineup-slot" + (sel === id ? " sel" : "")} style={{ left: `${6 + fp.x * 0.88}%`, top: `${4 + fp.y * 0.92}%` }}>
              <Avatar player={p} size={46} ring={i === 0 ? "#FFD700" : undefined} />
              <div className="tiny lineup-name">{p.nom}</div>
              <div className="tiny t-gold">{t("role." + roles[i])}</div>
              <ArchetypeBadge player={my(id)} small />
            </button>); })}
        </div>
        <p className="tiny muted mt8 mb16">{t("setup.swapHelp")}</p>
        <Kicker icon="swap">{t("setup.bench")}</Kicker>
        <div className="bench-cards">{bench.map(id => <ScientistCard key={id} player={my(id)} size="S" loadout={loadouts[id]} selected={sel === id} pressed={sel === id} onClick={() => click(id)} hitProps={{ className: "bench-btn" }} />)}</div>
      </Card>
      <div className="col gap-4">
        <Card>
          <Kicker icon="pitch">{t("club.formation")}</Kicker>
          <div className="row">{Object.entries(FORMATIONS).map(([k, f]) => <button key={k} className={"btn small " + (formation === k ? "primary" : "ghost")} onClick={() => { setFormation(k); setLineup(autoLineup(lineup, k, my).lineup.length === 5 ? autoLineup(lineup, k, my).lineup : lineup); }}>{f.label[lang]}</button>)}</div>
          <button className="linkbtn mt8" onClick={() => setLineup(autoLineup(seat.picks, formation, my).lineup)}><Icon name="sparkles" />{t("setup.auto")}</button>
        </Card>
        <Card className="plans-card">
          <Kicker tone="cyan" icon="save">{t("plans.title")}</Kicker>
          <p className="tiny muted mb8">{t("plans.help")}</p>
          <div className="col gap-2">
            {Array.from({ length: MAX_PLANS }, (_, i) => { const p = plans[i]; return (
              <div key={i} className={"plan-row" + (p ? "" : " empty")} data-plan={i + 1}>
                <span className="plan-n num" aria-hidden="true">{i + 1}</span>
                <span className="grow plan-body">{p
                  ? <><b>{FORMATIONS[p.formation].label[lang].split(" — ")[0]}</b> · {STRATEGY_BY_ID[p.strategy].nom[lang]}<span className="tiny muted plan-names">{p.order.slice(0, 5).map(id => getPlayer(id)?.nom).filter(Boolean).join(", ")}</span></>
                  : <span className="muted small">{t("plans.empty", { n: i + 1 })}</span>}</span>
                <span className="plan-actions">
                  {p && <Button size="sm" variant="primary" icon="check" className="plan-apply" onClick={() => usePlan(i)} aria-label={t("plans.applyLabel", { n: i + 1 })}>{t("plans.apply")}</Button>}
                  <Button size="sm" icon="save" className="plan-save" onClick={() => storePlan(i)} aria-label={t("plans.saveLabel", { n: i + 1 })} disabled={lineup.length !== 5}>{t("plans.save")}</Button>
                  {p && <IconButton size="sm" icon="close" className="plan-del" onClick={() => clearPlan(i)} label={t("plans.deleteLabel", { n: i + 1 })} />}
                </span>
              </div>); })}
          </div>
        </Card>
        <Card>
          <Kicker tone="magenta" icon="bolt">{t("setup.loadouts")}</Kicker>
          <p className="tiny muted mb8">{t("setup.loadoutsHelp")}</p>
          <div className="col gap-1">
            {[...lineup, ...bench].map(id => { const p = getPlayer(id); const open = puOpen === id; const lo = sanitizeLoadout(id, loadouts[id]);
              return (
                <div key={id} className={"lo-row" + (open ? " open" : "")}>
                  <button type="button" className="lo-head" aria-expanded={open} onClick={() => setPuOpen(open ? null : id)}>
                    <Avatar player={p} size={26} showNum={false} /><b className="grow">{p.nom}</b>
                    <span className="tiny muted lo-idx">{lo.map(x => p.powerUps.findIndex(u => u.id === x) + 1).map(n => <span key={n}><Icon name="bolt" />{n}</span>)}</span><Icon name={open ? "chevron-up" : "chevron-down"} />
                  </button>
                  {open && <LoadoutPicker charId={id} value={lo} mode="manager" onChange={ids => chooseLoadout(id, ids)} />}
                </div>
              ); })}
          </div>
        </Card>
        <Card>
          <Kicker tone="gold" icon="pawn">{t("setup.strategy")}</Kicker>
          <div className="grid g2 gap-2">{STRATEGIES.map(s => <button key={s.id} className={"strat-btn" + (strategy === s.id ? " on" : "")} onClick={() => setStrategy(s.id)} title={s.desc[lang]}>{s.icon} {s.nom[lang]}</button>)}</div>
          <p className="tiny muted mt8 lh-relaxed">{STRATEGIES.find(s => s.id === strategy).desc[lang]}</p>
        </Card>
        <Card>
          <Kicker tone="lime" icon="link">{t("setup.synergies")}</Kicker>
          {syn.length ? syn.map(s => <div key={s.id} className="small mb8"><b>{s[lang]}</b> <span className="muted">{Object.entries(s.bonus).map(([k, v]) => `${attrName(k, lang)} +${v}`).join(", ")}</span></div>) : <p className="tiny muted">{t("setup.noSynergy")}</p>}
          <div className="small muted">🧤 {t("setup.keeper")} : <b>{getPlayer(lineup[0])?.nom}</b> ({lineup[0] ? keeperRating(my(lineup[0])) : ""})</div>
        </Card>
        <Card>
          <div className="row nowrap mb8"><Crest club={opp.club} size={36} /><div className="small">{t("setup.opponent")} : <b>{opp.club.name}</b> {opp.ready && <span className="t-lime"><Icon name="check" /> {t("setup.ready")}</span>}</div></div>
          {seat.ready ? <Button block icon="check" onClick={() => submit(false)}>{t("setup.waiting")}</Button>
            : <Button variant="lime" size="lg" block icon="ball" onClick={() => submit(true)}>{t("setup.go")}</Button>}
        </Card>
      </div>
    </div>
  );
}
