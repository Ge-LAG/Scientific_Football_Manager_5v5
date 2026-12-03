// Match de l'Arène en 3D plein écran + interface (score, chrono, endurance, power-up, fil d'actions, menu, fin de match).
import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../../i18n/index.jsx";
import { useSession, useConnMessages } from "../../store/session.jsx";
import { useGame } from "../../game/GameProvider.jsx";
import { Card, Kicker, Avatar, fmtSec, Seg, useToast } from "../../ui/components.jsx";
import { createArenaView } from "../../three/arenaView.js";
import { getPlayer, getPowerUp, narrText, puText, withStats } from "../../../shared/data/content.js";
import { buildCustomPlayer } from "../../../shared/data/customChars.js";
import { CamBar } from "../../ui/CamBar.jsx";
import { useBindings } from "../../ui/bindings.js";
import { ACHIEVEMENTS } from "../../../shared/progression.js";
import { recordMatchResult } from "../../store/challenges.js";
import { MODULES, newCtx, track, loadTraining, saveTraining, drillFor, drillMenu } from "./training.js";
import { useMatchCommentary } from "../../audio/useCommentary.js";
import { Subtitles } from "../../audio/Subtitles.jsx";
import { getAudioEngine } from "../../audio/engine.js";
import { useMuteKey, useMatchCrowd } from "../../audio/useAudio.js";
import { reducedFxOn } from "../../ui/reducedFx.js";
import { Rematch } from "../../ui/Rematch.jsx";
import { ScoreBug } from "../../ui/ScoreBug.jsx";
import { ScientistCard } from "../../ui/ScientistCard.jsx";
import { ChallengeRecap } from "../../ui/ChallengeRecap.jsx";
import { Icon } from "../../ui/icons.jsx";
import { TouchControls, RotatePrompt } from "./TouchControls.jsx";
import { touchSizeOf, touchVibrateOn } from "./touchModel.js";
import { adaptTeams } from "../../../shared/colors.js";
import { colorBlindOn } from "../../ui/a11yPrefs.js";
import { LiveControlsBar, SkillCallout, ControlsTutorialModal } from "../../ui/ArenaControlsHud.jsx";
import { MatchHighlights, ShareSummaryButton } from "../../ui/MatchShareCard.jsx";

// écran de fin : boutons inactifs pendant 1 s après le coup de sifflet final (A, Espace ou clic martelés en jeu)
const END_GRACE_MS = 1000;
const FEED_TYPES = new Set(["GOAL", "SAVE", "TACKLE", "POWERUP", "FOUL", "FREEKICK", "PENALTY", "POST", "FIREWALL", "SKILL", "HALFTIME", "SECOND_HALF", "OVERTIME", "SHOOTOUT", "END"]);

export function ArenaGame({ room, init, end, onLeave }) {
  const { t, lang } = useI18n(); const { conn, settings, setSettings } = useSession(); const game = useGame();
  const hostRef = useRef(null); const viewRef = useRef(null);
  // avis des commandes (manette branchée / non standard, souris non capturée) : bulle d'information
  const toast = useToast(); const noticeRef = useRef(null);
  noticeRef.current = n => toast?.(t("ctl.notice." + n.kind, { name: n.name || "" }), n.kind === "padConnected" ? "var(--lime)" : "var(--gold)");
  const [hud, setHud] = useState(null); const [feed, setFeed] = useState([]); const [banner, setBanner] = useState(null); const [emote, setEmote] = useState(null);
  const [callout, setCallout] = useState(null); const [tutOpen, setTutOpen] = useState(false);
  const comboRef = useRef({ count: 0, at: 0 }); const calloutTimer = useRef(null);
  const mod = room.opts.training ? room.opts.module || "bases" : null; // module d'entraînement actif
  const modKeys = useRef(new Set(MODULES[mod || "bases"]));
  const ctxRef = useRef(newCtx()); // suivi : situation arrêtée en cours, faute commise
  const [goals, setGoals] = useState(() => (mod ? loadTraining(mod) : {})); // entraînement guidé : objectifs atteints (persistés)
  const done = k => { if (!modKeys.current.has(k)) return; setGoals(g => { if (g[k]) return g; const n = { ...g, [k]: true }; saveTraining(mod, n); return n; }); };
  const slots = room.slots; const mySlot = room.you.slot;
  const mySlotRef = useRef(mySlot); mySlotRef.current = mySlot;
  const isTouch = typeof window !== "undefined" && matchMedia("(pointer: coarse)").matches;
  // option daltonisme (W-045) : couleur de secours de l'équipe 2 si les couleurs se confondent, motifs au sol et sur la
  // mini-carte ; désactivée par défaut (couleurs et rendu inchangés)
  const cb = colorBlindOn(settings);
  const T = useMemo(() => adaptTeams(init.teams, cb), [init.teams, cb]);
  const keys = useBindings();
  const spectator = mySlot == null;
  const muteKey = useMuteKey(); // raccourci « couper le son » d'après les commandes réelles
  // commentaire en direct (W-041) et répliques des joueurs (W-059) : file de priorités, sous-titres, bulles
  const slotsRef = useRef(slots); slotsRef.current = slots;
  // bulles au-dessus des joueurs (+ journal accessible) et bouche synchronisée sur les mots dits (vue 3D, I2)
  const comm = useMatchCommentary({ t, lang, paused: !!room.paused, getSlots: () => slotsRef.current, teams: init.teams,
    onBubble: (slot, text, ms) => viewRef.current?.showBubble?.(slot, text, ms), onLip: (slot, w) => viewRef.current?.lipPulse?.(slot, w) });
  const [specCam, setSpecCam] = useState(settings.specCam || "auto"); const [follow, setFollow] = useState(-1);
  // aide des commandes : affichée 15 s au début (schéma clavier) ou tant que la souris n'est pas verrouillée ; F1 l'affiche / la masque
  const [helpOn, setHelpOn] = useState(true);
  useEffect(() => {
    const h = setTimeout(() => setHelpOn(false), 15000);
    const k = e => { if (e.code === "F1") { e.preventDefault(); setHelpOn(v => !v); } };
    window.addEventListener("keydown", k); return () => { clearTimeout(h); window.removeEventListener("keydown", k); };
  }, []);

  useEffect(() => {
    const v = createArenaView(hostRef.current, {
      slots: init.slots, teams: adaptTeams(init.teams, colorBlindOn(settings)), mySlot, settings: { ...settings, specCam }, interactive: !spectator,
      onInput: m => conn?.send({ t: "a.in", ...m }),
      onSwitch: to => conn?.send({ t: "a.switch", to }),
      onMenu: open => conn?.send({ t: "a.pause", on: open }), // le serveur ne suspend qu'en solo contre les bots
      onNotice: n => noticeRef.current?.(n),
      getRtt: () => conn?.rtt || 0,
      onHud: h => { setHud(h); comm.hud(h); const ms = mySlotRef.current; if (h.me) { if (h.players[ms] && (h.players[ms].flags & 1)) done("sprint"); if (h.me.hasBall && h.phase === "play") done("control"); } },
      onEvent: ev => {
        const ms = mySlotRef.current;
        if (mod) for (const k of track(mod, ev, ms, s => slots[s]?.team ?? -1, ctxRef.current)) done(k);
        if (ev.type === "EMOTE_KEY") { game.send({ t: "emote", e: ["👏", "🔥", "😱", "😂", "GG"][ev.n - 1] }); return; }
        if (ev.local) return;
        comm.event(ev);
        if (ev.type === "SKILL" && ev.slot === ms && ev.move) {
          const now = Date.now();
          const combo = now - comboRef.current.at < 5000 ? comboRef.current.count + 1 : 1;
          comboRef.current = { count: combo, at: now };
          setCallout({ move: ev.move, combo, beat: ev.beat >= 0, at: now });
          clearTimeout(calloutTimer.current);
          calloutTimer.current = setTimeout(() => setCallout(null), 1700);
        }
        if (ev.type === "GOAL") { setBanner({ ev, at: Date.now() }); setTimeout(() => setBanner(null), 3000); }
        if (FEED_TYPES.has(ev.type)) setFeed(f => [...f.slice(-5), { ...ev, key: Math.random() }]);
      },
    });
    viewRef.current = v;
    if (colorBlindOn(settings)) v.setTeamPatterns?.(true);
    const unlock = () => v.unlockAudio(); window.addEventListener("pointerdown", unlock); window.addEventListener("keydown", unlock);
    return () => { window.removeEventListener("pointerdown", unlock); window.removeEventListener("keydown", unlock); v.dispose(); viewRef.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { viewRef.current?.setSlots(slots); }, [slots]);
  // fin de match : souris libérée, Tab / Espace / manette rendus à l'écran de fin (Revanche, Retour)
  const isEnded = room.phase === "ended";
  useEffect(() => { viewRef.current?.setEnded?.(isEnded); }, [isEnded]);
  // pause confirmée par la salle : la vue se fige ; reconnexion à un match en pause : menu rouvert
  useEffect(() => { viewRef.current?.setPaused(!!room.paused); if (room.paused) viewRef.current?.setMenu(true); }, [room.paused]);
  // changement de joueur (validé par le serveur) : la vue suit le nouveau joueur contrôlé
  const firstSlot = useRef(mySlot);
  useEffect(() => { viewRef.current?.setMySlot(mySlot); if (mySlot !== firstSlot.current) done("switch"); }, [mySlot]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { viewRef.current?.setSettings(settings); }, [settings]);
  const firstCb = useRef(cb);
  useEffect(() => { if (cb === firstCb.current) return; firstCb.current = cb; viewRef.current?.setTeams?.(T); viewRef.current?.setTeamPatterns?.(cb); }, [cb]); // eslint-disable-line react-hooks/exhaustive-deps
  useConnMessages(conn, m => {
    if (m.t === "a.snap") viewRef.current?.pushSnapshot(m.s, m.ev);
    if (m.t === "emote") { setEmote(m); setTimeout(() => setEmote(null), 1800); }
  });
  // retirer les entrées du fil au bout de 6 s
  useEffect(() => { const h = setInterval(() => setFeed(f => f.filter(x => Date.now() - (x.shownAt ||= Date.now()) < 6000)), 1000); return () => clearInterval(h); }, []);

  const slotPlayer = s => (s?.customChar ? buildCustomPlayer(s.customChar, lang) : getPlayer(s?.charId));
  const nameOf = s => (slots[s]?.human ? slots[s].pseudo : slotPlayer(slots[s])?.nom) || "?";
  const evText = ev => {
    const p = ev.slot >= 0 ? slotPlayer(slots[ev.slot]) : null;
    const skill = ev.type === "SKILL" && ev.move ? t("skill." + ev.move) + (ev.ok === false ? " ✗" : "") + " — " : "";
    if (ev.n) return skill + narrText(ev.n, { joueur: p?.nom || "", pu: ev.pu ? puText(getPowerUp(ev.pu) || p.powerUp, lang).nom : "" }, lang);
    if (ev.type === "SKILL") return t("skill." + (ev.move || "cut")) + (ev.ok === false ? " ✗" : "");
    if (ev.type === "FREEKICK") return t("arena.freekickFor", { name: p?.nom || "" });
    if (ev.type === "PENALTY") return t("arena.penaltyFor", { name: p?.nom || "" });
    if (ev.type === "FOUL") return t("arena.foulBy", { name: p?.nom || "" });
    if (ev.type === "GOAL" && ev.own) return t("arena.ownGoal");
    if (ev.type === "FIREWALL") return t("arena.firewall", { name: p?.nom });
    if (ev.type === "OVERTIME") return t("arena.goldenGoal");
    if (ev.type === "SHOOTOUT") return t("arena.shootout");
    if (ev.type === "POST") return t("ev.post", { name: p?.nom || "" });
    return t("ev." + ({ HALFTIME: "halftime", SECOND_HALF: "secondHalf", END: "end" }[ev.type] || "end"));
  };
  const myChar = mySlot != null ? slotPlayer(slots[mySlot]) : null;
  const me = hud?.me; const menu = hud?.menu; const ended = room.phase === "ended";
  // audio : la page tient la foule dès son montage ; à la fin, applaudissements, murmure puis silence (B5) — même
  // montée directement sur l'écran de fin (rechargement, spectateur tardif) ; menu ouvert : son étouffé
  useMatchCrowd(ended);
  useEffect(() => { const a = getAudioEngine(); a.setMenuMuffle(!!menu && !ended); return () => a.setMenuMuffle(false); }, [menu, ended]);
  // coéquipiers pilotés par un bot : on peut en prendre le contrôle
  const mates = mySlot != null ? slots.filter(s => s.team === slots[mySlot].team) : [];
  const canSwitch = mates.some(s => !s.human && !s.left);
  const puKeys = [keys.kbmOf("pu1"), keys.kbmOf("pu2")];
  const kbm = a => (hud?.usingPad ? keys.padOf(a) : keys.kbmOf(a)); // manette, sinon clavier + souris

  return (
    <div className="arena-root">
      <div ref={hostRef} style={{ position: "absolute", inset: 0 }} />
      <div className={"hud" + (isTouch ? " touch" : "") + (room.opts.training ? " training-on" : "")}>
        <ScoreBug variant="hud" home={{ name: T[0].name, color: T[0].color }} away={{ name: T[1].name, color: T[1].color }} score={[hud?.score?.[0] ?? 0, hud?.score?.[1] ?? 0]}
          clock={hud ? (hud.phase === "halftime" ? t("mr.halftime") : fmtSec(hud.clock)) : "--"}>
          {settings.muted && <div className="sb-mute" role="img" title={t("arena.muted")} aria-label={t("arena.muted")}>🔇</div>}
        </ScoreBug>
        {me && myChar && (
          <div className="hud-me">
            <div className="row nowrap"><Avatar player={myChar} size={40} /><div className="grow"><div className="hud-me-name">{myChar.nom} {me.hasBall && <Icon name="ball" label={t("arena.hasBall")} />}</div><div className="tiny muted">{t("arena.stamina")}</div><div className="hud-bar"><div style={{ width: `${me.stamina}%`, background: me.stamina > 50 ? "var(--lime)" : me.stamina > 25 ? "var(--gold)" : "var(--coral)" }} /></div></div></div>
          </div>
        )}
        {me && myChar && (
          <div className="hud-pus">
            {me.skill && (() => { const cd = me.skill.cd || 0; const ready = cd <= 0.05; // anneau de recharge du geste technique
              return (
                <div className={"hud-skill" + (ready ? " ready" : "") + (me.skill.pending ? " pending" : "")} style={{ "--pc": myChar.color, "--pct": ready || !me.skill.max ? 1 : Math.max(0, 1 - cd / me.skill.max) }} title={t("controls.skill")} aria-hidden="true">
                  <Icon name="spiral" className="hud-skill-icon" />
                  <span className="num hud-pu-state">{ready ? "" : cd.toFixed(1)}</span>
                  {!isTouch && <span className="kbd hud-pu-key">{hud?.usingPad ? keys.padOf("skill") : keys.kbmOf("skill")}</span>}
                </div>
              ); })()}
            {(me.pus || []).map((u, k) => { const pu = getPowerUp(u.id); if (!pu) return null; const ready = u.cd <= 0 && !u.active; const cdMax = pu.arena?.cooldown || 45;
              return (
                <button key={u.id} type="button" className={"hud-pu" + (ready ? " ready" : "") + (u.active ? " active" : "")} style={{ "--pc": myChar.color, "--pct": u.active ? 1 : ready ? 1 : 1 - u.cd / cdMax }} title={puText(pu, lang).arena} onClick={() => viewRef.current?.touch.btn.add(k === 0 ? "pu1" : "pu2")}>
                  <span className="hud-pu-name">{puText(pu, lang).nom}</span>
                  <span className="num hud-pu-state">{u.active ? t("mr.active") : u.cd > 0 ? `${Math.ceil(u.cd)}s` : <Icon name="bolt" />}</span>
                  {!isTouch && <span className="kbd hud-pu-key">{hud?.usingPad ? keys.padOf(k === 0 ? "pu1" : "pu2") : puKeys[k]}</span>}
                </button>
              ); })}
          </div>
        )}
        {me && canSwitch && !ended && (
          <div className="hud-team" role="group" aria-label={t("arena.switchTitle")}>
            {mates.map(s => { const p = slotPlayer(s); const cur = s.slot === mySlot; const st = hud?.players?.[s.slot];
              return (
                <button key={s.slot} type="button" className={"hud-mate" + (cur ? " cur" : "") + (s.human && !cur ? " human" : "")} disabled={s.human || s.left} title={s.human && !cur ? `👤 ${s.pseudo}` : s.left ? t("arena.reserved") : cur ? t("arena.youControl") : t("arena.switchTo", { name: p.nom })} onClick={() => viewRef.current?.switchTo(s.slot)} style={{ "--pc": p.color }}>
                  <Avatar player={p} size={30} showNum={false} ring={cur ? "#fff" : undefined} />
                  <span className="hud-mate-bar"><span style={{ width: `${st?.stamina ?? 100}%` }} /></span>
                  {hud?.owner === s.slot && <Icon name="ball" className="hud-mate-ball" />}
                </button>
              ); })}
            {!isTouch && <span className="tiny muted hud-team-hint"><span className="kbd">{kbm("switch")}</span> {t("arena.switchHint")}</span>}
          </div>
        )}
        {spectator && !ended && <CamBar mode={specCam} follow={follow} slots={slots} onMode={m => { setSpecCam(m); viewRef.current?.setCam(m); setSettings({ specCam: m }); }} onFollow={s => { setFollow(s); viewRef.current?.setFollow(s); if (s >= 0) setSpecCam("player"); }} onZoom={d => viewRef.current?.zoomCam(d)} />}
        {hud && <MiniMap hud={hud} slots={slots} teams={T} mySlot={mySlot} patterns={cb} />}
        {/* colonne de gauche (A7 §5.4) : aide des commandes en haut, panneau d'entraînement en bas, empilés sans jamais se
            recouvrir, au-dessus de la mini-carte ; en tactile (pas d'aide), le panneau garde sa place (display: contents) */}
        <div className="hud-left">
          {settings.showHelp && hud && (keys.mouse ? !hud.locked || helpOn : helpOn) && !menu && !ended && !isTouch && !spectator && (
            <div className="hud-help">
              <div className="hud-help-title"><Icon name={hud.usingPad ? "gamepad" : keys.mouse ? "mouse" : "keyboard"} />{hud.usingPad ? t("controls.padTitle") : keys.mouse ? t("arena.clickToPlay") : t("controls.kbTitle")}</div>
              <div><span className="kbd">{hud.usingPad ? t("controls.leftStick") : keys.moveKeys}</span> {t("controls.move")}</div>
              {["sprint", "shoot", "pass", "lob", "skill", "tackle", "press", "switch", "call", "pu1", "pu2", "cam"].map(k => <div key={k}><span className="kbd">{hud.usingPad ? keys.padOf(k) : keys.kbmOf(k)}</span> {t("controls." + k)}</div>)}
              {keys.controls.contextKeys && <div className="tiny muted hud-help-note"><Icon name="shield" />{t("controls.contextHint", { pass: kbm("pass"), shoot: kbm("shoot") })}</div>}
              <div className="tiny muted">{t("controls.helpToggle")}</div>
            </div>
          )}
          {room.opts.training && !ended && <Training module={mod} goals={goals} t={t} keys={keys} pad={hud?.usingPad} onDrill={d => conn?.send({ t: "a.drill", ...d })} />}
        </div>
        {me?.charging && <div className="hud-charge" aria-label={t("arena.power")}><div style={{ width: `${me.charge * 100}%` }} /></div>}
        <div className="hud-feed" aria-live="polite">
          {feed.map(ev => <div key={ev.key} className="feed-item" style={{ borderLeftColor: ev.type === "GOAL" ? "var(--lime)" : ev.type === "POWERUP" ? "var(--gold)" : "var(--cyan)" }}><div className="meta"><span>{t("evtype." + ev.type)}</span><span className="muted">{ev.slot >= 0 ? nameOf(ev.slot) : ""}</span></div>{evText(ev)}</div>)}
        </div>
        {hud?.locked && <div className="crosshair" />}
        {hud?.replay && <div className="replay-badge"><Icon name="play" /> {t("arena.replay")} <span className="tiny muted">{t("arena.replaySkip", { pass: kbm("pass"), menu: kbm("menu") })}</span></div>}
        {hud?.phase === "setpiece" && hud.sp && !hud.replay && (
          <div className="setpiece-banner" style={{ borderColor: T[hud.sp.tm].color }}>
            <div className={"h2 sp-title " + (hud.sp.k === "penalty" ? "t-coral" : "t-gold")}><Icon name={hud.sp.k === "penalty" ? "target" : "flag"} />{hud.sp.k === "penalty" ? t("arena.penalty") : t("arena.freekick")}</div>
            <div className="small">{nameOf(hud.sp.p)} · <span className="num">{Math.ceil(hud.sp.r)}s</span></div>
            {hud.sp.p === mySlot && <div className="tiny">{t("arena.spHint", { move: hud.usingPad ? t("controls.leftStick") : keys.moveKeys, shoot: kbm("shoot"), pass: kbm("pass") })}</div>}
            {hud.sp.k === "penalty" && mySlot != null && slots[mySlot].slot % 5 === 0 && slots[mySlot].team !== hud.sp.tm && <div className="tiny">{t("arena.penaltyKeeper", { dive: kbm("tackle") })}</div>}
          </div>
        )}
        {banner && !hud?.replay && <div className="hud-center"><div className="goal-flash">{t("mr.goal")}</div><div className="h2" style={{ color: T[banner.ev.team].color }}>{banner.ev.own ? t("arena.ownGoal") : nameOf(banner.ev.slot)}{banner.ev.assist >= 0 ? ` · 🅰️ ${nameOf(banner.ev.assist)}` : ""}</div></div>}
        {hud?.phase === "halftime" && !banner && <div className="hud-center"><div className="h1">{t("mr.halftime")}</div></div>}
        {hud?.phase === "kickoff" && hud.clock >= room.opts.halfSeconds - 1 && <div className="hud-center"><div className="h1" style={{ animation: "pop .5s" }}>{t("arena.kickoff")}</div></div>}
        {emote && <div className="emote-float">{emote.e} <span className="small">{emote.from}</span></div>}
        {hud?.board && <Scoreboard slots={slots} hud={hud} teams={T} keyBoard={kbm("board")} />}
        {callout && !ended && !menu && <SkillCallout callout={callout} reducedFx={reducedFxOn(settings)} />}
        {!isTouch && !spectator && !ended && !menu && !tutOpen && me && (
          <LiveControlsBar keys={keys} hud={hud} me={me} onOpenTutorial={() => { setTutOpen(true); viewRef.current?.setMenu(true); }} />
        )}
        {isTouch && viewRef.current && !ended && !spectator && <TouchControls touch={viewRef.current.touch} t={t} lang={lang} hud={hud} slots={slots} mySlot={mySlot} contextKeys={keys.controls.contextKeys !== false} canSwitch={canSwitch} size={touchSizeOf(settings)} vibrate={touchVibrateOn(settings, reducedFxOn(settings))} color={myChar?.color} onMenu={() => viewRef.current?.setMenu(true)} />}
        {isTouch && !ended && !spectator && <RotatePrompt t={t} />}
        <Subtitles sub={comm.subtitle} label={t("comm.region")} concealed={!!menu || ended} />
        {tutOpen && !ended && (
          <ControlsTutorialModal keys={keys} pad={!!hud?.usingPad} onClose={() => { setTutOpen(false); viewRef.current?.setMenu(false); }} />
        )}
        {(menu || ended) && !tutOpen && (
          <div className="hud-menu">
            {ended && end ? <EndScreen end={end} slots={slots} mySlot={mySlot} training={room.opts.training} roomCode={room.code} onLeave={onLeave} again={() => { const kind = game.joined?.kind; const o = room.opts; onLeave(); if (kind === "local") setTimeout(() => game.create("local", "arena", { botLevel: o.botLevel, halfSeconds: o.halfSeconds, training: o.training, module: o.module }), 50); }} rematch={game.joined?.kind === "online" ? room.rematch : null} onRematch={() => game.send({ t: "a.rematch" })} onJoinRematch={code => game.send({ t: "room.join", code })} />
              : ended ? <Card elevated><p>{t("common.loading")}</p></Card> : (
              <Card elevated className="hud-menu-card">
                <div className="h2 row nowrap"><Icon name={room.canPause ? "pause" : "more"} />{room.canPause ? t("arena.menu") : t("arena.menuLive")}</div>
                <p className={"small mb8" + (room.paused ? "" : " muted")} role="status">{room.paused ? t("arena.pausedNote") : room.canPause ? t("arena.pausing") : t("arena.liveNote")}</p>
                <button className="btn primary block mb8" autoFocus onClick={() => viewRef.current?.setMenu(false)}><Icon name="play" />{t("arena.resume")}</button>
                <button className="btn magenta block mb8" onClick={() => setTutOpen(true)}>🎓 {t("tutorial.title")}</button>
                {/* entraînement : mises en situation au clavier / à la manette (le panneau d'objectifs est à la souris) */}
                {room.opts.training && drillMenu(mod).length > 0 && (
                  <div className="mt8" role="group" aria-label={t("training.title")}>
                    <div className="label">🎓 {t("training.title")}</div>
                    {drillMenu(mod).map(({ goal, drill, hint }) => (
                      <button key={goal} className="btn small ghost block mt8" style={{ whiteSpace: "normal", textTransform: "none", textAlign: "left", lineHeight: 1.3 }} data-drill={drill.kind} onClick={() => { conn?.send({ t: "a.drill", ...drill }); viewRef.current?.setMenu(false); }}>
                        ↻ {hint ? t("training.drill." + hint) : `${t("training.replay")} — ${t(`training.${mod}.${goal}`, { key: kbm("shoot") })}`}
                      </button>))}
                  </div>)}
                <div className="label mt16">{t("settings.sensitivity")} — {settings.sensitivity.toFixed(1)}</div>
                <input className="range" type="range" min="0.3" max="2.5" step="0.1" value={settings.sensitivity} onChange={e => setSettings({ sensitivity: +e.target.value })} />
                <div className="label mt16">{t("settings.volume")}</div>
                <input className="range" type="range" min="0" max="1" step="0.05" value={settings.volume} onChange={e => setSettings({ volume: +e.target.value })} />
                <div className="row mt8"><label className="row small"><input type="checkbox" checked={!!settings.muted} onChange={e => setSettings({ muted: e.target.checked })} /> {t("settings.mute")}</label><span className="tiny muted">{muteKey.text}</span></div>
                <div className="row mt8 gap-3"><label className="row small"><input type="checkbox" checked={settings.voice !== false} onChange={e => setSettings({ voice: e.target.checked })} /> {t("settings.voice")}</label><label className="row small"><input type="checkbox" checked={settings.subtitles !== false} onChange={e => setSettings({ subtitles: e.target.checked })} /> {t("settings.subtitles")}</label></div>
                <div className="row mt8"><label className="row small"><input type="checkbox" checked={reducedFxOn(settings)} onChange={e => setSettings({ reducedFx: e.target.checked })} /> {t("settings.reducedFx")}</label></div>
                <div className="label mt16">{t("settings.camera")}</div>
                <Seg value={hud?.cam || "near"} onChange={v => viewRef.current?.setCam(v)} options={[{ value: "near", label: t("settings.cam.near") }, { value: "far", label: t("settings.cam.far") }, { value: "broadcast", label: t("settings.cam.broadcast") }]} />
                <p className="tiny muted mt8">{t("arena.camHint", { key: kbm("cam") })}</p>
                <div className="label mt16">{t("settings.autoSwitch")}</div>
                <Seg value={keys.controls.autoSwitch} onChange={v => setSettings({ controls: { ...keys.controls, autoSwitch: v } })} options={["off", "pass", "assist"].map(v => ({ value: v, label: t("settings.autoSwitch." + v) }))} />
                <div className="row mt16">{["👏", "🔥", "😱", "😂", "GG"].map(e => <button key={e} className="btn small ghost" onClick={() => game.send({ t: "emote", e })}>{e}</button>)}</div>
                <button className="btn danger block mt16" onClick={onLeave}><Icon name="close" />{t("mr.leave")}</button>
              </Card>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// entraînement guidé : objectifs du module choisi (W-039) ; « bases » conserve ses clés d'origine
const TRAINING_ACTION = { sprint: "sprint", skill: "skill", pass: "pass", shoot: "shoot", tackle: "tackle", power: "pu1", switch: "switch" };
function Training({ module, goals, t, keys, pad, onDrill }) {
  const list = MODULES[module] || MODULES.bases;
  const n = list.filter(k => goals[k]).length;
  const one = a => (pad ? keys.padOf(a) : keys.kbmOf(a));
  // tacle / pressing : touche dédiée, et touche de tir / passe quand un adversaire a le ballon (touches contextuelles)
  const keyOf = k => (k === "control" ? (pad ? t("controls.leftStick") : keys.moveKeys) : k === "tackle" && keys.controls.contextKeys ? `${one("tackle")} / ${one("shoot")}` : module === "defense" && k === "press" ? (keys.controls.contextKeys ? `${one("press")} / ${one("pass")}` : one("press")) : module === "skills" ? one("skill") : module === "setpieces" ? one("shoot") : module === "defense" && k === "tackle" ? one("tackle") : TRAINING_ACTION[k] ? one(TRAINING_ACTION[k]) : "");
  const label = k => (module === "bases" ? t("training." + k, { key: keyOf(k) }) : t(`training.${module}.${k}`, { key: keyOf(k) }));
  // mise en situation proposée pour l'objectif (coups arrêtés, gestes, défense — W-050)
  const drill = k => drillFor(module, k);
  const drillHint = k => { const d = drill(k); return d.kind === "dribble" || d.kind === "wall" || d.kind === "defend" ? t("training.drill." + (d.far ? "space" : d.kind)) : t("training.replay"); };
  return (
    <div className="training">
      <div style={{ fontWeight: 800, color: "var(--lime)" }}>🎓 {t("training.title")} — {t("training.mod." + module)} {n}/{list.length}</div>
      {list.map(k => (
        <div key={k} className="row nowrap" style={{ opacity: goals[k] ? 0.55 : 1 }}>
          <span className="grow">{goals[k] ? "✅" : "⬜"} {label(k)}</span>
          {drill(k) && <button className="linkbtn" style={{ padding: "0 4px" }} onClick={() => onDrill?.(drill(k))} title={drillHint(k)} aria-label={`${drillHint(k)} — ${label(k)}`}>↻ {t(module === "setpieces" ? "training.replay" : "training.situation")}</button>}
        </div>))}
      {n === list.length && <div className="mt8" style={{ color: "var(--gold)", fontWeight: 800 }}>🏆 {t("training.done")}</div>}
    </div>
  );
}

// mini-carte radar de l'arène (vue du dessus) ; option daltonisme (W-045) : équipe 1 en ronds, équipe 2 en carrés
export function MiniMap({ hud, slots, teams, mySlot, patterns = false }) {
  const W = 168, H = 101, sx = x => ((x + 20) / 40) * W, sz = z => ((z + 12) / 24) * H;
  const dot = (p, i) => {
    const team = slots[i]?.team ?? 0, me = i === mySlot, r = me ? 4.5 : 3.2;
    const paint = { fill: teams[team].color, stroke: me ? "#fff" : "rgba(0,0,0,.6)", strokeWidth: me ? 2 : 1 };
    if (patterns && team === 1) { const a = r * 0.9; return <rect key={i} className="mm-square" x={sx(p.x) - a} y={sz(p.z) - a} width={a * 2} height={a * 2} {...paint} />; }
    return <circle key={i} className="mm-dot" cx={sx(p.x)} cy={sz(p.z)} r={r} {...paint} />;
  };
  return (
    <svg className={"minimap" + (patterns ? " patterned" : "")} width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      <rect x="0.5" y="0.5" width={W - 1} height={H - 1} rx="6" fill="rgba(5,8,20,.72)" stroke="rgba(0,240,255,.4)" />
      <line x1={W / 2} y1="0" x2={W / 2} y2={H} stroke="rgba(255,255,255,.2)" /><circle cx={W / 2} cy={H / 2} r="12" fill="none" stroke="rgba(255,255,255,.2)" />
      <rect x="0" y={sz(-2.5)} width="3" height={sz(2.5) - sz(-2.5)} fill={teams[0].color} /><rect x={W - 3} y={sz(-2.5)} width="3" height={sz(2.5) - sz(-2.5)} fill={teams[1].color} />
      {hud.players.map(dot)}
      <circle cx={sx(hud.ball[0])} cy={sz(hud.ball[1])} r="2.6" fill="#fff" />
    </svg>
  );
}

// colonnes du tableau de fin : buts, passes décisives, tirs cadrés / tirs, arrêts, tacles (icônes avec nom accessible)
const END_COLS = [["goals", "ball"], ["assists", "pass"], ["shots", "target"], ["saves", "glove"], ["tackles", "shield"]];

function Scoreboard({ slots, hud, teams, keyBoard }) {
  const { t } = useI18n();
  const slotPlayer = s => (s?.customChar ? buildCustomPlayer(s.customChar) : getPlayer(s?.charId));
  return (
    <div className="hud-center" style={{ pointerEvents: "none" }}>
      <Card elevated style={{ width: "min(700px, 94vw)" }}>
        <div className="grid g2">{[0, 1].map(team => <div key={team}><Kicker color={teams[team].color}>{teams[team].name}</Kicker>{slots.filter(s => s.team === team).map(s => { const p = slotPlayer(s); return <div key={s.slot} className="row nowrap small mb8"><Avatar player={p} size={24} showNum={false} /><span className="grow">{p.nom}</span><span className="tiny muted row nowrap gap-1">{s.human ? <><Icon name="user" />{s.pseudo}</> : <Icon name="bot" label={t("ah.botSlot")} />}</span><span className="num tiny">{hud.players[s.slot]?.stamina}%</span></div>; })}</div>)}</div>
        <p className="tiny muted center">{t("arena.boardHint", { key: keyBoard })}</p>
      </Card>
    </div>
  );
}

function EndScreen({ end, slots, mySlot, training, roomCode, onLeave, again, rematch, onRematch, onJoinRematch }) {
  const { t, lang } = useI18n(); const { settings } = useSession();
  const slotPlayer = s => (s?.customChar ? buildCustomPlayer(s.customChar, lang) : getPlayer(s?.charId));
  const teams = adaptTeams(end.teams, colorBlindOn(settings)); // mêmes couleurs que pendant le match (option daltonisme)
  // défis du jour : enregistrer mes stats personnelles de fin de match et afficher le bilan (W-049 A2) — spectateur ou
  // entraînement : rien à mesurer, pas de bilan
  const [recap, setRecap] = useState(null);
  useEffect(() => {
    if (mySlot == null || training) return;
    const s = end.slots?.[mySlot], st = end.personal?.[mySlot] || end.stats?.[mySlot];
    if (!s || !st) return;
    const dom = slotPlayer(s)?.domaine;
    setRecap(recordMatchResult({
      id: roomCode ? `a:${roomCode}:${mySlot}` : undefined,
      mode: "arena", win: end.score[s.team] > end.score[1 - s.team], mvp: st.mvp ?? (end.mvp === mySlot),
      goals: st.goals, assists: st.assists, saves: st.saves, tackles: st.tackles, powerups: st.powerups,
      domaines: st.domaines?.length ? st.domaines : (dom ? [dom] : []),
      scorerDomaines: st.scorerDomaines?.length ? st.scorerDomaines : (st.goals > 0 && dom ? [dom] : []),
    }));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const myTeam = mySlot != null ? slots[mySlot].team : 0;
  const winTeam = end.score[0] > end.score[1] ? 0 : end.score[1] > end.score[0] ? 1 : (end.shootout ? end.shootout.winner : -1);
  const res = winTeam < 0 ? "D" : winTeam === myTeam ? "W" : "L";
  const prog = end.progression?.[mySlot];
  // jingle de résultat (bus musique), puis « niveau gagné » si le grade monte
  useEffect(() => {
    if (mySlot == null || training) return;
    const a = getAudioEngine();
    a.music.stinger({ W: "win", L: "lose", D: "draw" }[res]);
    if (!prog?.gradeUp) return;
    const h = setTimeout(() => a.music.stinger("levelup"), 1700);
    return () => clearTimeout(h);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const order = slots.map((s, i) => ({ ...s, rating: end.ratings[i], st: end.stats[i] })).sort((a, b) => b.rating - a.rating);
  const mvp = end.slots[end.mvp];
  const mvpPlayer = mvp ? slotPlayer(mvp) : null;
  // pas de « Rejouer » involontaire : A (passe), Espace (sprint / tir) ou un clic martelés au coup de sifflet final ne
  // valident rien ; les boutons s'activent après END_GRACE_MS, puis « Rejouer » (ou le vote de revanche) prend le focus.
  // Une touche encore tenue depuis la fin du match est ignorée jusqu'à son relâchement (input.js, uiHeld).
  const [armed, setArmed] = useState(false); const actions = useRef(null);
  useEffect(() => { const h = setTimeout(() => setArmed(true), END_GRACE_MS); return () => clearTimeout(h); }, []);
  useEffect(() => { if (armed) actions.current?.querySelector("button:not(:disabled)")?.focus(); }, [armed]);
  return (
    <Card elevated className="end-screen">
      <div className="center">
        <ScoreBug variant="final" kicker={mySlot != null ? t("report.result." + res) : t("report.final")} tone={{ W: "var(--lime)", L: "var(--coral)", D: "var(--gold)" }[res]}
          home={{ name: teams[0].name, color: teams[0].color }} away={{ name: teams[1].name, color: teams[1].color }} score={end.score} />
        {(end.goldenGoal || end.shootout) && (
          <div className="row center-x mt8 gap-2">
            {end.goldenGoal && !end.shootout && <span className="chip t-gold">⚡ {t("arena.goldenGoal")}</span>}
            {end.shootout && (
              <div className="shootout-box">
                <span className="chip t-gold">🥅 {t("arena.shootout")} : {end.shootout.score[0]} – {end.shootout.score[1]}</span>
                <div className="row center-x gap-2 mt4 tiny">
                  {[0, 1].map(tm => (
                    <span key={tm} style={{ color: teams[tm].color }}>
                      {teams[tm].name} {(end.shootout.kicks?.[tm] || []).map((k, idx) => <span key={idx}>{k.ok ? "●" : "○"}</span>)}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
        {!prog && mySlot != null && <p className="tiny muted mt8">{t("report.soloNoXp")}</p>}
        {prog && <div className="row mt8 center-x"><span className="chip t-lime">+{prog.xpGained} XP</span><span className="chip t-gold"><Icon name="grad" />{prog.grade[lang]}{prog.gradeUp && <Icon name="arrow-up" label={t("arena.gradeUp")} />}</span>{prog.newAchievements.map(id => { const a = ACHIEVEMENTS.find(x => x.id === id); return a && <span key={id} className="chip" style={{ color: "var(--magenta)" }}>{a.icon} {a[lang].name}</span>; })}</div>}
      </div>
      <div className={"end-body" + (mvp || recap ? "" : " solo")}>
        {(mvp || recap) && (
          <div className="end-side">
            {mvp && mvpPlayer && <div className="mvp-col"><div className="mini-head t-gold"><Icon name="trophy" />{t("report.mvp")}{mvp.pseudo ? ` · ${mvp.pseudo}` : ""}</div><ScientistCard player={withStats(mvpPlayer, mvp.stats)} look={mvp.look || mvp.customChar?.look || null} loadout={mvp.loadout} size="S" foil="gold" className="mvp-card" /></div>}
            {recap && <ChallengeRecap recap={recap} />}
          </div>
        )}
        <div className="table-wrap">
          <table className="table end-table">
            <thead><tr><th>{t("arena.player")}</th>{END_COLS.map(([k, icon]) => <th key={k} className="num-col" title={t("arena.col." + k)}><Icon name={icon} label={t("arena.col." + k)} /></th>)}<th>{t("arena.rating")}</th></tr></thead>
            <tbody>{order.map(s => { const p = slotPlayer(s); return <tr key={s.slot} className={s.slot === mySlot ? "me" : ""}><td><span className="dot mr6" style={{ background: teams[s.team].color }} />{p.nom} <span className="tiny muted">{s.human ? s.pseudo : <Icon name="bot" label={t("ah.botSlot")} />}</span></td><td className="num">{s.st.goals}</td><td className="num">{s.st.assists}</td><td className="num">{s.st.onTarget}/{s.st.shots}</td><td className="num">{s.st.saves}</td><td className="num">{s.st.tackles}</td><td className={"num " + (s.rating >= 7.5 ? "t-lime" : "t-cyan")}>{s.rating.toFixed(1)}</td></tr>; })}</tbody>
          </table>
          <MatchHighlights highlights={end.highlights || []} slots={slots} teams={teams} slotPlayer={slotPlayer} />
        </div>
      </div>
      <fieldset ref={actions} disabled={!armed} className="row mt16 end-actions">
        {rematch ? <Rematch rematch={rematch} onVote={onRematch} onJoin={onJoinRematch} /> : <button className="btn magenta" data-sound="confirm" onClick={again}><Icon name="cycle" />{t("report.again")}</button>}
        <ShareSummaryButton teams={teams} score={end.score} shootout={end.shootout} goldenGoal={end.goldenGoal} mvpName={mvpPlayer?.nom} mvpRating={end.ratings?.[end.mvp]} highlights={end.highlights || []} slots={slots} slotPlayer={slotPlayer} />
        <button className="btn ghost" data-pad-back onClick={onLeave}><Icon name="home" />{t("arena.backToMenu")}</button>
      </fieldset>
    </Card>
  );
}
