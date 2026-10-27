// Accueil (W-062 A4) : héros (logo animé, « Jouer maintenant » en un clic, « Choisir un mode »), bandeau de statut
// (grade / niveau / XP, défis du jour avec accès direct « Go » = W-049 A1, « Continuer »), affiches des deux modes
// (contre des bots en un clic, en ligne rapide, plus d'options), carrousel des 16 scientifiques, rejoindre une salle,
// scientifique du jour (date locale), atouts du jeu.
import { useMemo, useState } from "react";
import { useI18n } from "../i18n/index.jsx";
import { useSession } from "../store/session.jsx";
import { useGame } from "../game/GameProvider.jsx";
import { Card, Kicker, Button, Chip, Icon, Progress, LevelBadge } from "../ui/components.jsx";
import { PLAYERS, pText } from "../../shared/data/content.js";
import { gradeOf } from "../../shared/progression.js";
import { challengeLaunch } from "../../shared/challenges.js";
import { nextFixture, clubOf } from "../../shared/manager/season.js";
import { currentChallenges, streakOf, localDate } from "../store/challenges.js";
import Logo from "../ui/Logo.jsx";
import { reducedFxOn } from "../ui/reducedFx.js";
import { BRAND } from "../../shared/brand.js";
import { LabPosterArt, ArenaPosterArt } from "../ui/PosterArt.jsx";
import { RosterCarousel } from "../ui/RosterCarousel.jsx";
import { ScientistCard } from "../ui/ScientistCard.jsx";
import { challengeLabel, CHALLENGE_ICON } from "../ui/ChallengeRecap.jsx";
import { loadPlayPrefs, quickPlayPlan, playNowPlan, launchPlan } from "../ui/quickPlay.js";
import { loadSeason } from "./manager/SeasonPage.jsx";
import { MODULES, MODULE_IDS, loadTraining } from "./arena/training.js";

// scientifique du jour : même jour que les défis (date locale du joueur), pas le jour UTC (A7)
export const starIndex = (dateStr, n) => { const [y, m, d] = String(dateStr).split("-").map(Number); return ((Math.floor(Date.UTC(y, m - 1, d) / 86400000) % n) + n) % n; };

// « Continuer » : match en cours, journée de championnat, module d'entraînement entamé (sinon le premier à finir)
export function continueItems({ joined = null, season = null, training = {} } = {}) {
  const out = [];
  if (joined) out.push({ kind: "match", mode: joined.mode });
  const fx = season ? nextFixture(season) : null;
  if (fx) out.push({ kind: "season", day: season.day + 1, opponent: fx.opponent });
  const prog = MODULE_IDS.map(id => ({ id, n: MODULES[id].filter(g => training?.[id]?.[g]).length, total: MODULES[id].length }));
  const cur = prog.find(p => p.n > 0 && p.n < p.total) || prog.find(p => p.n < p.total);
  if (cur) out.push({ kind: "training", module: cur.id, n: cur.n, total: cur.total });
  return out.slice(0, 2);
}

export default function Home({ navigate }) {
  const { t, lang } = useI18n();
  const { user, serverUp, online, settings, club } = useSession();
  const game = useGame();
  const [code, setCode] = useState("");
  const reduced = !!reducedFxOn(settings);
  const prefs = loadPlayPrefs();
  const star = PLAYERS[starIndex(localDate(), PLAYERS.length)];
  const launch = (mode, extra = {}, how) => launchPlan(game, quickPlayPlan({ mode, club, ...extra }), how);
  // dernier mode joué (Arène par défaut) ; Labo : le parcours retenu (draft complète ou match instantané), inchangé
  const playNow = () => launchPlan(game, playNowPlan(prefs, { club }));
  const toModes = () => { const el = document.getElementById("modes"); el?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" }); el?.querySelector("button")?.focus({ preventScroll: true }); };
  const onlineReady = serverUp === true; // en attente du serveur : pas de bouton « en ligne » qui ne répondrait pas (A7)

  return (
    <div className="page home">
      <section className="hero">
        <div className="hero-backdrop" aria-hidden="true"><span className="hero-orb a" /><span className="hero-orb b" /><span className="hero-lines" /></div>
        <div className="hero-inner">
          <div className="row hero-top"><div className="kicker m0">{t("home.kicker")}</div>{serverUp && online != null && <Chip tone="lime" icon="live">{t("home.online", { count: online })}</Chip>}</div>
          <h1 className="hero-logo"><Logo variant="full" title={BRAND.name} animated={!reduced} /></h1>
          <p className="hero-sub">{t("home.tagline")}</p>
          <div className="hero-cta">
            <Button variant="primary" size="lg" icon="play" className="cta-now" onClick={playNow} aria-describedby="hero-now-note">{t("home.playNow")}</Button>
            <Button size="lg" icon="chevron-down" onClick={toModes}>{t("home.chooseMode")}</Button>
          </div>
          <p className="hero-note" id="hero-now-note"><Icon name={prefs.mode === "manager" ? "flask" : "stadium"} />{t(prefs.mode !== "manager" ? "home.playNowArena" : prefs.managerFlow === "draft" ? "home.playNowManagerDraft" : "home.playNowManager")}</p>
        </div>
      </section>

      <StatusStrip user={user} lang={lang} t={t} game={game} navigate={navigate} launch={launch} />

      <section id="modes" className="grid g2 split modes stagger" aria-label={t("home.modesTitle")}>
        <ModePoster id="lab" tone="cyan" art={<LabPosterArt />} icon="flask" kicker={t("home.poster.labKicker")} title={t("home.manager.title")} desc={t("home.manager.desc")}
          primary={<Button variant="primary" icon="play" data-cta="manager-bots" onClick={() => launch("manager", { flow: prefs.managerFlow })}>{t("home.poster.bots")}</Button>}
          online={<Button icon="globe" disabled={!onlineReady} onClick={() => game.quick("manager")}>{t("home.poster.online")}</Button>}
          more={<a className="linkbtn" href="#/manager" data-nav="manager">{t("home.moreOptions")}<Icon name="arrow-right" /></a>} />
        <ModePoster id="arena" tone="magenta" art={<ArenaPosterArt />} icon="stadium" kicker={t("home.poster.arenaKicker")} title={t("home.arena.title")} desc={t("home.arena.desc")}
          primary={<Button variant="magenta" icon="play" data-cta="arena-bots" onClick={() => launch("arena")}>{t("home.poster.bots")}</Button>}
          online={<Button icon="globe" disabled={!onlineReady} onClick={() => game.quick("arena")}>{t("home.poster.online")}</Button>}
          more={<a className="linkbtn" href="#/arena" data-nav="arena">{t("home.moreOptions")}<Icon name="arrow-right" /></a>} />
      </section>
      {serverUp === false && <p className="error mt8 small">{t("home.offline")}</p>}

      <div className="mt24"><RosterCarousel reduced={reduced} /></div>

      <div className="grid g2 mt24 split stagger">
        <Card>
          <Kicker icon="link">{t("home.joinTitle")}</Kicker>
          <p className="muted small mb8">{t("home.joinDesc")}</p>
          <form className="row nowrap" onSubmit={e => { e.preventDefault(); if (code.length >= 4) game.join(code); }}>
            <input className="input code-input md" value={code} maxLength={6} placeholder="ABC123" aria-label={t("home.joinTitle")} onChange={e => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} />
            <button className="btn lime" disabled={code.length < 4 || serverUp === false}>{t("home.join")}</button>
          </form>
        </Card>
        <section className="card star-card" aria-labelledby="star-title" style={{ "--pc": star.color }}>
          <Kicker color={star.color} icon="star" id="star-title">{t("home.starOfDay")}</Kicker>
          <div className="star-body">
            <ScientistCard id={star.id} size="M" foil="holo" href={`#/player/${star.id}`} />
            <div className="star-text">
              <div className="h2 mb4">{star.nom}</div>
              <div className="small t-pc">« {pText(star, lang).slogan} »</div>
              <p className="muted small mt8 lh-relaxed">{pText(star, lang).bio.slice(0, 150)}…</p>
              <a className="linkbtn mt8" href={`#/player/${star.id}`}>{t("home.starFile")}<Icon name="arrow-right" /></a>
            </div>
          </div>
        </section>
      </div>

      <div className="grid g4 mt24 stagger">
        {["f1", "f2", "f3", "f4"].map((k, i) => (
          <Card key={k} tight className="feature-tile"><Icon name={["bolt", "bot", "lock", "globe"][i]} /><div className="feature-title">{t(`home.${k}.title`)}</div><div className="muted small mt8 lh-relaxed">{t(`home.${k}.desc`)}</div></Card>
        ))}
      </div>
    </div>
  );
}

function ModePoster({ id, tone, art, icon, kicker, title, desc, primary, online, more }) {
  return (
    <article className={`poster poster--${id} t-${tone}`} aria-labelledby={`poster-${id}`}>
      <div className="poster-art">{art}</div>
      <div className="poster-body">
        <div className="poster-kicker"><Icon name={icon} />{kicker}</div>
        <h2 className="poster-title" id={`poster-${id}`}>{title}</h2>
        <p className="poster-desc">{desc}</p>
        <div className="poster-cta">{primary}{online}{more}</div>
      </div>
    </article>
  );
}

const trainingProgress = () => { const o = {}; for (const id of MODULE_IDS) o[id] = loadTraining(id); return o; };

// Bandeau de statut : progression (grade, niveau, XP) ou invitation à créer un compte ; défis du jour ; « Continuer ».
function StatusStrip({ user, lang, t, game, navigate, launch }) {
  const grade = user ? gradeOf(user.xp) : null;
  const items = useMemo(() => continueItems({ joined: game.joined, season: loadSeason(), training: trainingProgress() }), [game.joined]);
  return (
    <section className="status-strip grid split stagger" aria-label={t("home.statusTitle")}>
      <Card className="status-card">
        {user ? (
          <>
            <Kicker tone="lime" icon="grad">{t("home.yourCareer")}</Kicker>
            <div className="row nowrap gap-3"><LevelBadge level={grade.index + 1} size="lg" /><div className="grow"><div className="h2 m0">{grade[lang]}</div><div className="num muted small">{user.xp} XP{grade.next != null ? ` / ${grade.next}` : ""}</div></div></div>
            <Progress className="mt8" value={Math.round(grade.progress * 100)} label={t("home.xpToNext")} valueText={`${user.xp} XP`} tone="lime" />
            <div className="row mt16"><a className="btn small ghost" href="#/profile">{t("home.seeProfile")}</a><a className="btn small ghost" href="#/leaderboard">{t("nav.leaderboard")}</a></div>
          </>
        ) : (
          <>
            <Kicker tone="lime" icon="user">{t("home.account")}</Kicker>
            <p className="muted small mb16 lh-relaxed">{t("home.accountPitch")}</p>
            <a className="btn lime" href="#/account">{t("home.createAccount")}</a>
          </>
        )}
      </Card>
      <ChallengesCard t={t} lang={lang} launch={launch} />
      <Card className="status-card">
        <Kicker tone="cyan" icon="arrow-right">{t("home.continue")}</Kicker>
        <div className="col gap-2">
          {items.map(it => <ContinueRow key={it.kind} it={it} t={t} lang={lang} navigate={navigate} launch={launch} />)}
        </div>
      </Card>
    </section>
  );
}

function ContinueRow({ it, t, lang, navigate, launch }) {
  if (it.kind === "match") return <button className="continue-row live" onClick={() => navigate(it.mode === "manager" ? "/manager/play" : "/arena/play")}><Icon name="live" /><span className="grow">{t("nav.backToMatch")}</span><Icon name="chevron-right" /></button>;
  if (it.kind === "season") return <a className="continue-row" href="#/manager/season"><Icon name="trophy" /><span className="grow">{t("home.continueSeason", { day: it.day, opp: clubOf(it.opponent)?.name?.[lang] || "" })}</span><Icon name="chevron-right" /></a>;
  return (
    <button className="continue-row" onClick={() => launch("arena", { training: it.module }, { remember: false })}>
      <Icon name="grad" /><span className="grow">{t(it.n ? "home.continueTraining" : "home.startTraining", { module: t("training.mod." + it.module), n: it.n, total: it.total })}</span><Icon name="chevron-right" />
    </button>
  );
}

// Défis du jour (W-038) : trois défis tirés de la date, progression et série ; accès direct au mode (W-049 A1).
function ChallengesCard({ t, lang, launch }) {
  const st = currentChallenges();
  const streak = streakOf(st, localDate());
  const icon = CHALLENGE_ICON;
  const label = def => challengeLabel(t, lang, def);
  return (
    <Card className="status-card challenges">
      <div className="row between nowrap mb8">
        <Kicker tone="gold" icon="target" className="m0">{t("chal.title")}</Kicker>
        {streak > 0 && <Chip tone="coral" icon="flame">{t("chal.streak", { n: streak })}</Chip>}
      </div>
      <div className="col gap-2">
        {st.defs.map(def => { const p = st.progress[def.id] || { n: 0, done: false }; const go = challengeLaunch(def, p.done); return (
          <div key={def.id} className={"row nowrap small challenge-row" + (p.done ? " done" : "")}>
            <span className="chal-ic"><Icon name={p.done ? "check-circle" : icon[def.mode]} /></span>
            <span className="grow">{label(def)}</span>
            <span className="num tiny muted">{p.n}/{def.n || 1}</span>
            {go && <button className="btn small gold chal-go" onClick={() => launch(go.mode, { launch: go }, { keepFlow: true })} aria-label={t("chal.goLabel", { label: label(def) })}>{t("chal.go")}</button>}
          </div>); })}
      </div>
    </Card>
  );
}
