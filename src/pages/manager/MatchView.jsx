import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../../i18n/index.jsx";
import { useSession, useConnMessages } from "../../store/session.jsx";
import { useGame } from "../../game/GameProvider.jsx";
import { Card, Kicker, Avatar } from "../../ui/components.jsx";
import { createPitchRenderer } from "../../render2d/pitch.js";
import { getPlayer, getPowerUp, defaultLoadout, narrText, puText, STRATEGIES, STRATEGY_BY_ID, pText, attrName, TEAM_TALKS, TEAM_TALK_BY_ID } from "../../../shared/data/content.js";
import { CamBar } from "../../ui/CamBar.jsx";
import { TICKS_PER_MIN, TICKS_PER_SEC } from "../../../shared/manager/engine.js";
import { matchupHint, counterOf } from "../../../shared/manager/tactics-matrix.js";
import { puSummary } from "../../../shared/manager/puInfo.js";
import { useToast } from "../../ui/components.jsx";
import { ReportView } from "./ReportView.jsx";
import { reloadOnChunkError } from "../../net/reload.js";
// son du match, commentaire et sous-titres : modules LÉGERS (cette page est dans le paquet initial ; le moteur et le
// canal vocal arrivent à la demande par audio/loader.js)
import { createMatchAudio } from "../../audio/matchAudio.js";
import { useMatchCommentary } from "../../audio/useCommentary.js";
import { Subtitles } from "../../audio/Subtitles.jsx";
import { loadAudio } from "../../audio/loader.js";
import { managerAudioFrame, managerHud, managerSlots, pageAudioFeed, createAudioBackstop, TV_LISTENER } from "../../audio/managerFeed.js";
import { SYNERGIES, PLURI } from "../../../shared/data/enrichment.js";
import { ScoreBug } from "../../ui/ScoreBug.jsx";
import { Icon } from "../../ui/icons.jsx";
import { adaptSetup } from "../../../shared/colors.js";
import { colorBlindOn } from "../../ui/a11yPrefs.js";

// Pas de cartons (Vision §3) : fautes → coups francs et penaltys seulement.
const EV_COLORS = { GOAL: "var(--lime)", MISS: "var(--coral)", SAVE: "var(--cyan)", TACKLE: "var(--violet)", INTERCEPT: "var(--violet)", FOUL: "var(--coral)", DRIBBLE: "var(--magenta)", PASS: "var(--muted)", POWERUP: "var(--gold)", SUB: "var(--cyan)", STRATEGY: "var(--gold)", POST: "var(--coral)", PENALTY: "var(--gold)", FREEKICK: "var(--gold)", BLOCK: "var(--violet)" };
const SHOWN = new Set(["TALK", "GOAL", "MISS", "SAVE", "TACKLE", "INTERCEPT", "FOUL", "DRIBBLE", "PASS", "POWERUP", "SUB", "STRATEGY", "POST", "PENALTY", "FREEKICK", "BLOCK", "HALFTIME", "SECOND_HALF", "END"]);
const SYN_NAMES = Object.fromEntries([...SYNERGIES, PLURI].map(x => [x.id, x]));

// setup (facultatif) : noms des clubs (but contre son camp)
export function eventText(ev, t, lang, setup = null) {
  const p = ev.pid ? getPlayer(ev.pid) : null; const p2 = ev.pid2 ? getPlayer(ev.pid2) : null;
  if (ev.n) return narrText(ev.n, { joueur: p?.nom || "", pu: ev.pu ? puText(getPowerUp(ev.pu) || getPlayer(ev.pid).powerUp, lang).nom : "" }, lang) + (ev.type === "GOAL" && p2 ? ` (${t("ev.assist", { name: p2.nom })})` : "");
  switch (ev.type) {
    case "SUB": return t("ev.sub", { in: p?.nom, out: p2?.nom });
    case "GOAL": return t("ev.ownGoal", { team: setup?.[ev.side]?.name || "" }); // but contre son camp (sans buteur)
    case "STRATEGY": return t("ev.strategy", { strat: STRATEGY_BY_ID[ev.strat]?.nom[lang] });
    case "PENALTY": return p2 ? t("ev.penaltyTaker", { name: p2.nom, taker: p?.nom }) : t("ev.penalty", { name: p?.nom }); // pid2 = joueur fauché, pid = tireur
    case "FREEKICK": return t("ev.freekick", { name: p?.nom });
    case "POST": return t("ev.post", { name: p?.nom });
    case "BLOCK": return t("ev.block", { name: p2?.nom });
    case "TALK": return t("ev.talk", { talk: TEAM_TALK_BY_ID[ev.talk]?.nom[lang] || ev.talk });
    case "HALFTIME": return t("ev.halftime");
    case "SECOND_HALF": return t("ev.secondHalf");
    case "END": return t("ev.end");
    default: return `${p?.nom || ""} — ${ev.type}`;
  }
}

export function MatchView({ room, init, report, navigate, onLeave, bar = null }) {
  const { t, lang } = useI18n(); const { conn, settings, setSettings } = useSession(); const game = useGame();
  const view3d = settings.managerView === "3d" && room.phase !== "ended";
  const toast = useToast();
  const box3dRef = useRef(null); const v3Ref = useRef(null); const adapterRef = useRef(null);
  const snapAt = useRef(0); const snapGap = useRef(50); // intervalle réel moyen entre instantanés (interpolation 2D)
  const me = room.you.seat;
  // option daltonisme (W-045) : couleur de secours de l'équipe extérieure si les couleurs des clubs se confondent, motifs
  // (pions carrés sur le terrain 2D, anneaux pointillés en 3D) ; désactivée par défaut : setup strictement inchangé
  const cb = colorBlindOn(settings);
  const setup = useMemo(() => adaptSetup(init.setup, cb), [init.setup, cb]);
  const canvasRef = useRef(null); const rendRef = useRef(null);
  const audioRef = useRef(null); const slotsRef = useRef([]); const audioFrameRef = useRef(null);
  const backstopRef = useRef(null); if (!backstopRef.current) backstopRef.current = createAudioBackstop(); // événements confiés à la vue 3D
  const [snap, setSnap] = useState(null);
  const [feed, setFeed] = useState(() => init.events.filter(e => SHOWN.has(e.type)));
  const [banner, setBanner] = useState(null);
  const [subOut, setSubOut] = useState(null);
  const [cam, setCam] = useState(settings.specCam || "auto"); const [follow, setFollow] = useState(-1); const [slots3d, setSlots3d] = useState([]);
  const [fs, setFs] = useState(false); const wrapRef = useRef(null);
  const chooseCam = m => { setCam(m); v3Ref.current?.setCam(m); setSettings({ specCam: m }); if (m !== "player") setFollow(-1); };
  const chooseFollow = s => { setFollow(s); v3Ref.current?.setFollow(s); if (s >= 0) setCam("player"); };
  useEffect(() => { const f = () => setFs(document.fullscreenElement === wrapRef.current); document.addEventListener("fullscreenchange", f); return () => document.removeEventListener("fullscreenchange", f); }, []);
  const toggleFs = () => { if (document.fullscreenElement) document.exitFullscreen?.(); else wrapRef.current?.requestFullscreen?.().catch(() => {}); };
  const lastUi = useRef(0); const lastScore = useRef("0-0");

  const tRef = useRef(t); tRef.current = t; // libellés du journal des répliques (terrain 2D) dans la langue courante
  const meta = useMemo(() => {
    const m = {};
    for (const side of ["home", "away"]) m[side] = { ...setup[side], ids: new Set([...setup[side].lineup, ...setup[side].bench]), keeper: setup[side].lineup[0] };
    return m;
  }, [setup]);

  useEffect(() => {
    // salle déjà terminée (rechargement pendant le rapport) : pas de vue tactique à créer
    if (canvasRef.current) { rendRef.current = createPitchRenderer(canvasRef.current, { bubbleLabel: () => tRef.current("comm.bubbles"), bubbleLine: (name, text) => tRef.current("comm.bubble", { name, text }) }); rendRef.current.setMeta(meta); }
    return () => { rendRef.current?.destroy(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { rendRef.current?.setMeta(meta); }, [meta]);
  // UN son de match pour tout le match vécu sur cette page (vues 2D et 3D : la vue 3D le reçoit, le nourrit et ne le
  // libère pas, B1). Déclaré AVANT la vue 3D pour qu'elle le reçoive. Page montée sur le rapport (rechargement) : aucun.
  useEffect(() => {
    if (room.phase === "ended") return undefined;
    const a = createMatchAudio({ teamOf: sl => (sl < 5 ? 0 : 1), cueDelayMs: 150 });
    audioRef.current = a; audioFrameRef.current = null;
    const unlock = () => a.unlock(); // idempotent : à chaque geste (contexte suspendu par le système, iOS)
    window.addEventListener("pointerdown", unlock); window.addEventListener("keydown", unlock);
    return () => { window.removeEventListener("pointerdown", unlock); window.removeEventListener("keydown", unlock); a.dispose(); audioRef.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // écran de rapport (B5) : fin de la foule comme sous l'écran de fin de l'Arène — applaudissements, murmure, fondu, puis
  // silence (lits arrêtés) ; la page garde le son du match (pas de boucle des menus sous le rapport) jusqu'à sa sortie
  useEffect(() => { if (room.phase === "ended") audioRef.current?.end(); }, [room.phase === "ended"]); // eslint-disable-line react-hooks/exhaustive-deps
  // pause (solo) : son étouffé, comme le menu pause de l'Arène
  useEffect(() => { audioRef.current?.setMenu(!!room.paused && room.phase !== "ended"); }, [room.paused, room.phase === "ended"]); // eslint-disable-line react-hooks/exhaustive-deps
  // commentaire en direct (W-041) et répliques des joueurs (W-059) : événements bruts du moteur, composition en direct
  const comm = useMatchCommentary({
    t, lang, paused: !!room.paused, getSlots: () => slotsRef.current,
    teams: [{ name: setup.home.name }, { name: setup.away.name }],
    // bulle de la réplique : au-dessus de l'avatar en vue 3D, du jeton du joueur en vue 2D (+ journal accessible) ;
    // bouche de l'avatar synchronisée sur les mots dits (vue 3D)
    onBubble: (slot, text, ms) => (v3Ref.current ? v3Ref.current.showBubble?.(slot, text, ms) : rendRef.current?.bubble?.(slotsRef.current[slot]?.charId, text, ms)),
    onLip: (slot, w) => v3Ref.current?.lipPulse?.(slot, w),
  });
  // jingle de résultat (bus musique) au coup de sifflet final vécu sur cette page (pas au rechargement sur le rapport)
  const liveAtMount = useRef(room.phase !== "ended");
  useEffect(() => {
    if (!report || !liveAtMount.current || me === "spec") return undefined;
    const T = report.report.teams, gf = T[me].score, ga = T[me === "home" ? "away" : "home"].score;
    const res = gf > ga ? "win" : gf < ga ? "lose" : "draw";
    let h = null, dead = false;
    loadAudio().then(m => {
      if (dead) return;
      m.engine.music.stinger(res);
      if (report.progression?.[me]?.gradeUp) h = setTimeout(() => m.engine.music.stinger("levelup"), 1700);
    }, () => { /* hors ligne : pas de jingle */ });
    return () => { dead = true; clearTimeout(h); };
  }, [!!report]); // eslint-disable-line react-hooks/exhaustive-deps
  // vue Stade 3D (chargée à la demande) : le match Manager rejoué dans l'arène vitrée
  useEffect(() => {
    if (!view3d || room.phase === "ended") return;
    let cancelled = false;
    Promise.all([import("../../three/arenaView.js"), import("../../three/managerAdapter.js")]).catch(reloadOnChunkError).then(([{ createArenaView }, { createManagerAdapter }]) => {
      if (cancelled || !box3dRef.current) return;
      adapterRef.current = createManagerAdapter(setup);
      const teams = [{ name: setup.home.name, color: setup.home.colors[0] }, { name: setup.away.name, color: setup.away.colors[0] }];
      const side = i => (i < 5 ? "home" : "away");
      const slots = [...setup.home.lineup, ...setup.away.lineup].map((charId, i) => ({ slot: i, team: i < 5 ? 0 : 1, charId, look: setup[side(i)].looks?.[charId] || null, loadout: setup[side(i)].loadouts?.[charId] || null }));
      setSlots3d(slots);
      // instantanés réels de l'Arène (même moteur) : gestes, tacles, plongeons, célébrations et ralenti du but ;
      // l'animation suit la vitesse de lecture (timeScale), un peu plus de retard d'interpolation (≤ 20 instantanés/s)
      const adapter = adapterRef.current;
      // son : le MÊME son de match que la vue 2D (un seul propriétaire, B1) ; la vue le nourrit tant qu'elle existe
      v3Ref.current = createArenaView(box3dRef.current, { slots, teams, mySlot: null, settings: { ...settings, sensitivity: 1, specCam: cam }, interactive: false, interpDelay: 0.15, timeScale: () => adapter.timeScale(), onInput: () => {}, audio: audioRef.current || undefined });
      if (cb) v3Ref.current.setTeamPatterns?.(true); // option daltonisme : anneaux pointillés de l'équipe extérieure
      if (follow >= 0) v3Ref.current.setFollow(follow);
      // banc de touche : remplaçants encore disponibles de chaque club (mis à jour à chaque remplacement)
      v3Ref.current.setBench(0, setup.home.bench?.length ?? 0); v3Ref.current.setBench(1, setup.away.bench?.length ?? 0);
      if (room.paused) v3Ref.current.setPaused(true);
      game.send({ t: "m.view", d3: true }); // la salle rejoue la phase de but à ×1 pour ce spectateur
    });
    return () => { cancelled = true; v3Ref.current?.dispose(); v3Ref.current = null; adapterRef.current = null; game.send({ t: "m.view", d3: false }); };
  }, [view3d, room.phase === "ended"]); // eslint-disable-line react-hooks/exhaustive-deps
  // option daltonisme changée pendant le match : couleurs et motifs de la vue 3D suivent (le terrain 2D suit setup)
  const firstCb = useRef(cb);
  useEffect(() => { if (cb === firstCb.current) return; firstCb.current = cb; v3Ref.current?.setTeams?.([{ name: setup.home.name, color: setup.home.colors[0] }, { name: setup.away.name, color: setup.away.colors[0] }]); v3Ref.current?.setTeamPatterns?.(cb); }, [cb]); // eslint-disable-line react-hooks/exhaustive-deps
  // pause (solo) : la vue 3D se fige aussi (B7)
  useEffect(() => { v3Ref.current?.setPaused(!!room.paused); }, [room.paused, view3d]);

  useConnMessages(conn, m => {
    if (m.t !== "m.snap") return;
    const s = m.s;
    // les compositions évoluent (remplacements)
    for (const side of ["home", "away"]) { meta[side].keeper = s.teams[side].lineup[0]; for (const id of s.teams[side].lineup) meta[side].ids.add(id); }
    const nowMs = performance.now(); if (snapAt.current) snapGap.current += (Math.min(250, nowMs - snapAt.current) - snapGap.current) * 0.2; snapAt.current = nowMs;
    rendRef.current?.push(s, snapGap.current);
    const toView = !!(v3Ref.current && adapterRef.current && s.arena); // la vue 3D reçoit cet instantané et ses événements
    if (toView) {
      const r = adapterRef.current.convert(s, m.aev);
      // remplacement : seul l'avatar du poste concerné est reconstruit (même position), le banc se vide d'un remplaçant
      if (r.changed) { v3Ref.current.setSlots(r.slots); setSlots3d(r.slots); r.bench.forEach((n, team) => v3Ref.current.setBench(team, n)); }
      v3Ref.current.pushSnapshot(r.snap, r.events);
    }
    // son et commentaire : événements BRUTS du moteur (aev, envoyés dans les deux vues) ; les événements Manager (m.ev)
    // en sont la traduction et ne sont pas rejoués (sauf SUB, sans jumeau dans la simulation)
    const a = audioRef.current, A = s.arena;
    slotsRef.current = managerSlots(s);
    const F = A || managerAudioFrame(s, audioFrameRef.current, nowMs); // vue 2D : image reconstruite (sans instantané brut)
    audioFrameRef.current = A ? null : F;
    // la vue 3D nourrit le son (temps de rendu) des instantanés qu'elle reçoit, tant qu'elle rend ses images ; la page,
    // tous les autres (vue 2D, vue 3D en chargement, en mise en route, au rendu figé ou pas encore servie en instantanés
    // bruts). Le coup de sifflet final part toujours dès réception (dédoublonné par id:type) — managerFeed.js pageAudioFeed ;
    // filet : ce que la vue n'a toujours pas joué 600 ms après réception (rendu figé juste après) est joué par la page
    const feed = pageAudioFeed(m.aev, { toView, viewLive: !!(toView && v3Ref.current.audioLive) });
    backstopRef.current.hold(feed.viewEvents, nowMs);
    if (a) { if (feed.frame && F) a.frame(F, { listener: TV_LISTENER }); for (const ev of [...feed.events, ...backstopRef.current.due(nowMs)]) a.event(ev); }
    for (const ev of m.aev || []) comm.event(ev);
    const hud = managerHud(F, room.opts.speed || 1); if (hud) comm.hud(hud);
    for (const ev of m.ev || []) if (ev.type === "SUB") a?.event(ev); // applaudissements de la tribune du club
    if (m.ev?.length) {
      for (const ev of m.ev) {
        rendRef.current?.fx(ev);
        if (ev.type === "GOAL") { setBanner({ side: ev.side, pid: ev.pid, at: Date.now() }); setTimeout(() => setBanner(null), 2600); }
        // conseil tactique : l'adversaire change de stratégie → contre MESURÉ (matrice tactique), s'il est établi
        if (ev.type === "STRATEGY" && me !== "spec" && ev.side !== me && settings.hints !== false && STRATEGY_BY_ID[ev.strat]) {
          const opp = STRATEGY_BY_ID[ev.strat].nom[lang], c = counterOf(ev.strat);
          if (c) { const br = STRATEGY_BY_ID[c.id]; const gd = c.gd.toFixed(1); toast(t("mr.hint", { opp, best: `${br.icon} ${br.nom[lang]}`, gd: lang === "fr" ? gd.replace(".", ",") : gd }), "var(--gold)", 5000); }
          else toast(t("mr.hintNone", { opp }), "var(--gold)", 5000);
        }
      }
      const shown = m.ev.filter(e => SHOWN.has(e.type));
      if (shown.length) setFeed(f => [...f, ...shown].slice(-80));
    }
    const now = performance.now();
    if (now - lastUi.current > 180 || s.phase !== snap?.phase) { lastUi.current = now; setSnap(s); }
    lastScore.current = s.score.join("-");
  });

  // raccourcis : 1–6 = stratégies, Espace = pause (solo)
  useEffect(() => {
    const onKey = e => {
      if (e.repeat || e.target?.tagName === "INPUT" || e.target?.tagName === "SELECT" || room.phase !== "playing") return;
      if (e.code === "KeyC" && v3Ref.current) { const L = ["auto", "tv", "tactical", "goal", "ball", "player", "free"]; setCam(c => { const n = L[(L.indexOf(c) + 1) % L.length]; v3Ref.current?.setCam(n); return n; }); return; }
      if (me === "spec") return;
      const n = +(/^(Digit|Numpad)(\d)$/.exec(e.code)?.[2] || 0); if (n >= 1 && n <= STRATEGIES.length) game.send({ t: "m.cmd", cmd: { type: "strategy", id: STRATEGIES[n - 1].id } });
      if (e.code === "Space" && (room.seats.home.bot || room.seats.away.bot)) { e.preventDefault(); game.send({ t: "m.pause", paused: !room.paused }); }
    };
    window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey);
  }, [room.phase, room.paused, me]); // eslint-disable-line react-hooks/exhaustive-deps

  // coup d'envoi : recadrer sur le score et le terrain (le bouton « Prêt » était souvent en bas de page)
  // et placer le focus sur la zone du match pour que Tab reparte de là
  const topRef = useRef(null);
  useEffect(() => {
    const el = topRef.current; if (!el || room.phase !== "playing") return;
    const hdr = document.querySelector(".header")?.getBoundingClientRect().height || 0;
    window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + window.scrollY - hdr - 8), behavior: "auto" });
    el.focus({ preventScroll: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const feedRef = useRef(null);
  useEffect(() => { if (feedRef.current) feedRef.current.scrollTop = feedRef.current.scrollHeight; }, [feed]);

  const s = snap; const ended = room.phase === "ended";
  const myTeam = me !== "spec" ? s?.teams?.[me] : null;
  const oppSide = me === "home" ? "away" : "home";
  const cmd = c => game.send({ t: "m.cmd", cmd: c });
  const minOf = tk => Math.min(40, Math.floor((tk / TICKS_PER_MIN) * (1200 / (room.opts.halfTicks || 1200))));
  const clock = s ? minOf(s.t) : 0;
  const solo = !!(room.seats.home.bot || room.seats.away.bot);

  return (
    <div>
      {/* bandeau de score unique (A6) ; au rapport, seul le bandeau final du rapport reste (score affiché une fois) */}
      {!(ended && report) && (
        <Card elevated className="mb16 mv-top" ref={topRef} tabIndex={-1} role="region" aria-label={t("mr.liveRegion")}>
          {bar && <div className="mv-bar">{bar}</div>}
          <ScoreBug variant="live" home={bugTeam(setup.home, me === "home", t)} away={bugTeam(setup.away, me === "away", t)}
            score={[s?.score[0] ?? 0, s?.score[1] ?? 0]} clock={ended ? t("mr.fullTime") : s?.phase === "halftime" ? t("mr.halftime") : `${clock}'`}
            extra={s && <>
              <div>{t("mr.possession")} {s.poss[0]}% – {s.poss[1]}%</div>
              {s.live && <div>{t("mr.liveStats", { hs: s.live[0][0], ho: s.live[0][1], hx: s.live[0][2], as: s.live[1][0], ao: s.live[1][1], ax: s.live[1][2] })}</div>}
            </>} />
        </Card>
      )}

      {ended && report ? <ReportView report={report} setup={setup} me={me} navigate={navigate} onLeave={onLeave} /> : (
        <div className="grid split" style={{ gridTemplateColumns: "1fr 340px" }}>
          <div>
            <div className="row mb8"><div className="seg" role="radiogroup" aria-label={t("mr.view")}>{["2d", "3d"].map(v => <button key={v} role="radio" aria-checked={(view3d ? "3d" : "2d") === v} className={(view3d ? "3d" : "2d") === v ? "on" : ""} onClick={() => setSettings({ managerView: v })}><Icon name={v === "3d" ? "stadium" : "pitch"} />{t("mr.view." + v)}</button>)}</div></div>
            <div className="pitch-wrap mv-pitch" style={{ position: "relative" }} ref={wrapRef}>
              <canvas ref={canvasRef} aria-label={t("mr.pitchLabel")} style={view3d ? { visibility: "hidden" } : undefined} />
              {view3d && <div ref={box3dRef} style={{ position: "absolute", inset: 0 }} />}
              {view3d && <CamBar mode={cam} follow={follow} slots={slots3d} onMode={chooseCam} onFollow={chooseFollow} fullscreen={fs} onFullscreen={toggleFs} onZoom={d => v3Ref.current?.zoomCam(d)} />}
              {banner && <div className="overlay-center"><div className="goal-flash">{t("mr.goal")}</div><div className="h2" style={{ color: setup[banner.side].colors[0] }}>{banner.pid ? getPlayer(banner.pid)?.nom : t("mr.ownGoal")} · {setup[banner.side].name}</div></div>}
              {s?.phase === "halftime" && (
                <div className="overlay-center" style={{ background: "rgba(0,0,0,.6)", pointerEvents: "auto" }}>
                  <div className="h1">{t("mr.halftime")}</div>
                  {myTeam && !myTeam.talk ? (
                    <>
                      <div className="muted mb8">{t("mr.talkPrompt")}</div>
                      <div className="grid g2" style={{ gap: 8, maxWidth: 560 }}>
                        {TEAM_TALKS.map(tk => <button key={tk.id} className="strat-btn" style={{ color: "var(--white)" }} onClick={() => cmd({ type: "talk", id: tk.id })}><b>{tk.icon} {tk.nom[lang]}</b><div className="tiny muted">{tk.desc[lang]}</div></button>)}
                      </div>
                    </>
                  ) : myTeam?.talk ? <div className="muted">{t("mr.talkChosen", { talk: TEAM_TALK_BY_ID[myTeam.talk].nom[lang] })}</div> : <div className="muted">{t("mr.halftimeHint")}</div>}
                </div>
              )}
              {room.paused && <div className="overlay-center" style={{ background: "rgba(0,0,0,.45)" }}><div className="h1 row nowrap center-x"><Icon name="pause" />{t("mr.paused")}</div></div>}
              <Subtitles sub={comm.subtitle} label={t("comm.region")} placement="pitch" concealed={ended} />
            </div>
            {solo && me !== "spec" && !ended && (
              <div className="row mt8">
                <button className="btn small gold" onClick={() => game.send({ t: "m.pause", paused: !room.paused })}><Icon name={room.paused ? "play" : "pause"} />{room.paused ? t("mr.resume") : t("mr.pause")}</button>
                {[1, 2, 4].map(v => <button key={v} className={"btn small " + (room.opts.speed === v ? "primary" : "ghost")} onClick={() => game.send({ t: "m.speed", speed: v })}>×{v}</button>)}
                <span className="tiny muted">{t("mr.speedHint")}</span>
              </div>
            )}
            {myTeam && s && !ended && (
              <div className="grid g2 mt16 split">
                <Card>
                  <Kicker tone="gold" icon="pawn">{t("mr.strategy")}</Kicker>
                  <div className="grid g2" style={{ gap: 6 }}>
                    {STRATEGIES.map(st => { const fav = matchupHint(st.id, s.teams[oppSide].strategy); // ▲/▼ : avantage mesuré établi (matrice tactique)
                      return <button key={st.id} className={"strat-btn" + (myTeam.strategy === st.id ? " on" : "")} title={st.desc[lang]} onClick={() => cmd({ type: "strategy", id: st.id })}>{st.icon} {st.nom[lang]} {fav > 0 ? <span className="fav">▲</span> : fav < 0 ? <span className="unfav">▼</span> : null}</button>; })}
                  </div>
                  <p className="tiny muted mt8"><Icon name="keyboard" /> {t("mr.keysHint")} · {t("mr.oppStrategy")} : <b style={{ color: "var(--magenta)" }}>{STRATEGY_BY_ID[s.teams[oppSide].strategy].icon} {STRATEGY_BY_ID[s.teams[oppSide].strategy].nom[lang]}</b> · {t("mr.matrixHint")}</p>
                </Card>
                <Card>
                  <Kicker tone="magenta" icon="bolt">{t("mr.powerups")}</Kicker>
                  <div className="col" style={{ gap: 6 }}>
                    {myTeam.lineup.map(id => { const p = getPlayer(id); const lo = (setup[me].loadouts?.[id] || defaultLoadout(id)).map(getPowerUp).filter(Boolean);
                      return (
                        <div key={id} className="row nowrap" style={{ gap: 6 }}>
                          <Avatar player={p} size={26} showNum={false} />
                          {lo.map(pu => { const act = s.pu.find(a => a.id === pu.id); const cd = s.cd[pu.id] || 0; const ready = cd <= s.t && !act;
                            // durées et recharges exposées par le moteur (ticks de jeu) ; secondes RÉELLES selon la vitesse de lecture (B14)
                            const pct = ready ? 0 : act ? (act.until - s.t) / (act.dur || 1) : (cd - s.t) / (s.cdl?.[pu.id] || 1);
                            const realS = Math.ceil((cd - s.t) / TICKS_PER_SEC / (s.ts || room.opts.speed || 1)); const txt = puText(pu, lang);
                            return <button key={pu.id} className="pu-btn grow" disabled={!ready} style={{ color: act ? "var(--lime)" : `color-mix(in srgb, ${p.color} 78%, #fff)`, borderColor: (act ? "#B8FF00" : p.color) + "66" }} onClick={() => cmd({ type: "powerup", pid: id, pu: pu.id })} title={`${txt.nom} — ${puSummary(pu, t, lang)}`}>
                              <span className="grow" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{txt.nom}</span><span className="tiny">{act ? t("mr.active") : ready ? <Icon name="bolt" label={t("mr.puReady")} /> : `${realS}s`}</span>
                              {!ready && <span className="cd" style={{ width: `${Math.min(100, pct * 100)}%` }} />}
                            </button>; })}
                        </div>
                      ); })}
                  </div>
                </Card>
                <Card style={{ gridColumn: "1 / -1" }}>
                  <div className="row between"><Kicker tone="cyan" icon="swap">{t("mr.subs", { n: myTeam.subsLeft })}</Kicker>{subOut && <button className="linkbtn" onClick={() => setSubOut(null)}>{t("common.cancel")}</button>}</div>
                  <p className="tiny muted mb8">{subOut ? t("mr.subPickIn", { name: getPlayer(subOut).nom }) : t("mr.subPickOut")}</p>
                  <div className="row">
                    {(subOut ? myTeam.bench : myTeam.lineup).map(id => { const p = getPlayer(id); const st = s.p[id]?.[2]; return (
                      <button key={id} className="card tight row nowrap" disabled={myTeam.subsLeft === 0} style={{ cursor: "pointer", borderColor: subOut === id ? "var(--gold)" : undefined }} onClick={() => { if (!subOut) setSubOut(id); else { cmd({ type: "sub", out: subOut, in: id }); setSubOut(null); } }}>
                        <Avatar player={p} size={28} showNum={false} /><div className="left"><div className="small" style={{ fontWeight: 700 }}>{p.nom}</div><div className="tiny" style={{ color: st == null ? "var(--muted)" : st > 55 ? "var(--lime)" : st > 30 ? "var(--gold)" : "var(--coral)" }}>{st == null ? pText(p, lang).poste : <><Icon name="battery" label={t("arena.stamina")} /> {st}%</>}</div></div>
                      </button>); })}
                  </div>
                </Card>
              </div>
            )}
          </div>
          <Card style={{ display: "flex", flexDirection: "column", maxHeight: 720 }}>
            <Kicker icon="mic">{t("mr.feed")}</Kicker>
            {s && <Synergies teams={s.teams} setup={setup} />}
            <div className="feed grow" ref={feedRef}>
              {feed.length === 0 && <p className="muted small center" style={{ padding: 20 }}>{t("mr.waitingKickoff")}</p>}
              {feed.map((ev, i) => (
                <div key={i} className="feed-item" style={{ borderLeftColor: EV_COLORS[ev.type] || "var(--muted)", background: ev.type === "GOAL" ? "rgba(184,255,0,.08)" : undefined }}>
                  <div className="meta"><span style={{ color: EV_COLORS[ev.type] || "var(--muted)" }}>{t("evtype." + ev.type)}{ev.side ? ` · ${setup[ev.side].name}` : ""}</span><span className="muted">{minOf(ev.t)}'</span></div>
                  <div>{eventText(ev, t, lang, setup)}</div>
                </div>
              ))}
            </div>
            <div className="row mt8">{["👏", "😱", "🔥", "🤯", "GG"].map(e => <button key={e} className="btn small ghost" onClick={() => game.send({ t: "emote", e })}>{e}</button>)}</div>
          </Card>
        </div>
      )}
    </div>
  );
}

// équipe du bandeau de score : nom et couleurs du club, écusson, entraîneur (bot ou pseudo)
const bugTeam = (team, you, t) => ({ name: team.name, color: team.colors[0], color2: team.colors[1], crest: team.crest, sub: (team.bot ? t("mr.bot") : team.pseudo || "") + (you ? ` · ${t("mr.you")}` : "") });

function Synergies({ teams, setup }) {
  const { lang } = useI18n();
  const all = ["home", "away"].flatMap(side => (teams[side].synergies || []).map(id => ({ side, id })));
  if (!all.length) return null;
  return <div className="row mb8" style={{ gap: 4 }}>{all.map(x => <span key={x.side + x.id} className="chip tiny" style={{ color: setup[x.side].colors[0] }}><Icon name="link" />{SYN_NAMES[x.id]?.[lang === "en" ? "en" : "fr"] || x.id}</span>)}</div>;
}

