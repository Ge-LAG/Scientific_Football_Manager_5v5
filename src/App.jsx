import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { I18nProvider, useI18n } from "./i18n/index.jsx";
import { SessionProvider, useSession } from "./store/session.jsx";
import { ToastProvider, Spinner } from "./ui/components.jsx";
import { reducedFxOn } from "./ui/reducedFx.js";
import { GameProvider, useGame } from "./game/GameProvider.jsx";
import Home from "./pages/Home.jsx";
import Roster from "./pages/Roster.jsx";
import PlayerDetail from "./pages/PlayerDetail.jsx";
import PowerUps from "./pages/PowerUps.jsx";
import Club from "./pages/Club.jsx";
import Account from "./pages/Account.jsx";
import Profile from "./pages/Profile.jsx";
import Leaderboard from "./pages/Leaderboard.jsx";
import Help from "./pages/Help.jsx";
import Settings from "./pages/Settings.jsx";
import ManagerHub from "./pages/manager/ManagerHub.jsx";
import ManagerRoomPage from "./pages/manager/ManagerRoomPage.jsx";
import SeasonPage from "./pages/manager/SeasonPage.jsx";
import ArenaHub from "./pages/arena/ArenaHub.jsx";
import { reloadOnChunkError } from "./net/reload.js";
import { footerParams, BRAND } from "../shared/brand.js";
import { getPlayer } from "../shared/data/content.js";
import { routeTitle, samePage } from "./ui/nav.js";
import { AppHeader, TabBar } from "./ui/AppHeader.jsx";
import { useHashRoute } from "./ui/router.js";
import { usePadNavigation } from "./ui/padNav.js";
import { useTextScale } from "./ui/a11yPrefs.js";
import { useUiSounds } from "./ui/uiSounds.js";
import { useSessionPhase } from "./ui/sessionState.js";
import { JoinRoom } from "./ui/JoinRoom.jsx";
import VersionBanner from "./net/VersionBanner.jsx"; // W-064 A2 : « Nouvelle version — recharger »
import { versionLabel } from "./net/version.js";
import { ErrorBoundary } from "./ui/ErrorBoundary.jsx";
// Three.js chargé à la demande ; si les fichiers ont changé (nouvelle version déployée), on recharge la page une fois.
const ArenaRoomPage = lazy(() => import("./pages/arena/ArenaRoomPage.jsx").catch(reloadOnChunkError));
const LookEditor = lazy(() => import("./pages/LookEditor.jsx").catch(reloadOnChunkError));
const CharacterCreator = lazy(() => import("./pages/CharacterCreator.jsx").catch(reloadOnChunkError));
const TournamentPage = lazy(() => import("./pages/TournamentPage.jsx").catch(reloadOnChunkError));
const Bench = lazy(() => import("./pages/Bench.jsx").catch(reloadOnChunkError));
const LegalPage = lazy(() => import("./pages/legal/LegalPage.jsx").catch(reloadOnChunkError)); // W-064 A5

// Titre de la page (onglet du navigateur, historique) et annonce polie du changement de page aux lecteurs d'écran (le
// focus reste où il est : lien, onglet, bouton « Plus » ; pas au premier affichage ni entre onglets d'une même page).
function usePageTitle(path, user, t) {
  const rt = routeTitle(path, { user: user?.pseudo || null });
  const title = rt.home ? "" : rt.player != null ? (getPlayer(rt.player)?.nom || t("nav.roster")) : t(rt.key, rt.params);
  useEffect(() => { document.title = title ? `${title} · ${BRAND.name}` : BRAND.name; }, [title]);
  return title || BRAND.name;
}
function RouteAnnouncer({ path, title }) {
  const [msg, setMsg] = useState("");
  const prev = useRef(path);
  useEffect(() => {
    const before = prev.current; prev.current = path;
    if (before !== path && !samePage(before, path)) setMsg(title);
  }, [path]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="sr-only" role="status" aria-live="polite" aria-atomic="true" data-route-announcer="">{msg}</div>;
}

function Shell({ path, navigate }) {
  const { t, lang } = useI18n();
  const { user } = useSession();
  const sessionLoading = useSessionPhase() === "loading"; // jeton enregistré, compte pas encore reçu (A7)
  const game = useGame();
  const seg = path.split("/").filter(Boolean);
  useEffect(() => { if (seg[0] === "join" && seg[1]) game.join(seg[1].toUpperCase()); }, [path]); // eslint-disable-line react-hooks/exhaustive-deps

  let page;
  switch (seg[0]) {
    case undefined: page = <Home navigate={navigate} />; break;
    case "roster": page = <Roster navigate={navigate} />; break;
    case "player": page = <PlayerDetail id={seg[1]} navigate={navigate} />; break;
    case "powerups": page = <PowerUps navigate={navigate} />; break;
    case "club": page = <Club navigate={navigate} />; break;
    case "account": page = <Account navigate={navigate} />; break;
    case "profile": page = <Profile navigate={navigate} />; break;
    case "u": page = <Profile pseudo={decodeURIComponent(seg[1] || "")} navigate={navigate} />; break;
    case "leaderboard": page = <Leaderboard navigate={navigate} />; break;
    case "help": page = <Help navigate={navigate} />; break;
    case "settings": page = <Settings navigate={navigate} />; break;
    case "look": page = <Suspense fallback={<Spinner label={t("common.loading")} />}><LookEditor id={seg[1]} tab={seg[2]} navigate={navigate} /></Suspense>; break;
    case "create": page = <Suspense fallback={<Spinner label={t("common.loading")} />}><CharacterCreator id={seg[1]} navigate={navigate} /></Suspense>; break;
    case "tournaments": page = <Suspense fallback={<Spinner label={t("common.loading")} />}><TournamentPage navigate={navigate} /></Suspense>; break;
    case "bench": page = <Suspense fallback={<Spinner label={t("common.loading")} />}><Bench navigate={navigate} /></Suspense>; break;
    case "legal": page = <Suspense fallback={<Spinner label={t("common.loading")} />}><LegalPage doc={seg[1]} /></Suspense>; break;
    case "manager": page = seg[1] === "play" ? <ManagerRoomPage navigate={navigate} /> : seg[1] === "season" ? <SeasonPage navigate={navigate} /> : <ManagerHub navigate={navigate} />; break;
    case "arena": page = seg[1] === "play" ? <Suspense fallback={<Spinner label={t("common.loading")} />}><ArenaRoomPage navigate={navigate} /></Suspense> : <ArenaHub navigate={navigate} />; break;
    case "join": page = <JoinRoom key={seg[1] || ""} code={(seg[1] || "").toUpperCase()} navigate={navigate} />; break;
    default: page = <Home navigate={navigate} />;
  }
  const fullscreenGame = seg[0] === "arena" && seg[1] === "play" && game.room?.phase === "playing";
  // salle de jeu (match, salon) : pas de barre d'onglets (le terrain garde toute la hauteur ; « Quitter » est dans la page)
  const inRoom = seg[1] === "play" || seg[0] === "join";
  const backTo = game.joined && !path.includes("/play") ? (game.joined.mode === "manager" ? "/manager/play" : "/arena/play") : null;
  const title = usePageTitle(path, user, t);

  return (
    <div className={"app" + (fullscreenGame || inRoom ? "" : " has-tabbar")}>
      {!fullscreenGame && <AppHeader path={path} user={user} loading={sessionLoading} backTo={backTo} onBack={() => navigate(backTo)} />}
      <VersionBanner />
      <main className="main" id="main" tabIndex={-1}>{page}</main>
      <RouteAnnouncer path={path} title={title} />
      {!fullscreenGame && (
        <footer className="footer">
          {t("footer.text", footerParams(lang))}<span className="footer-version"> · {t("version.label", { version: versionLabel() })}</span>
          <nav className="footer-links" aria-label={t("legal.nav")}> · <a href="#/legal/notice">{t("legal.notice")}</a> · <a href="#/legal/privacy">{t("legal.privacy")}</a> · <a href="#/legal/licences">{t("legal.licences")}</a></nav>
        </footer>
      )}
      {!fullscreenGame && !inRoom && <TabBar path={path} user={user} />}
    </div>
  );
}

// Un seul interrupteur « effets réduits » pour l'interface : html.reduced-fx suit le réglage du jeu (ou, en mode
// automatique, la préférence « réduire les animations » du système) ; les animations CSS s'y conforment.
function useReducedFxClass(settings) {
  const on = reducedFxOn(settings);
  useEffect(() => { document.documentElement.classList.toggle("reduced-fx", !!on); }, [on]);
}

function WithGame() {
  const { settings } = useSession(); usePadNavigation(settings); // manette : navigation dans les menus, fin de match, hubs, réglages
  const [path, navigate] = useHashRoute({ reduced: !!reducedFxOn(settings) }); // transitions de page coupées avec les effets réduits
  useReducedFxClass(settings);
  useTextScale(settings); // taille du texte 100 / 115 / 130 % (W-045)
  useUiSounds();          // sons d'interface par le moteur audio unique (A11)
  return <ErrorBoundary><GameProvider navigate={navigate}><Shell path={path} navigate={navigate} /></GameProvider></ErrorBoundary>;
}

export default function App() {
  return (
    <SessionProvider>
      <LangBridge />
    </SessionProvider>
  );
}

// La langue choisie est aussi enregistrée sur le compte (si connecté).
function LangBridge() {
  const { saveLang } = useSession();
  return (
    <I18nProvider onChange={saveLang}>
      <ToastProvider><WithGame /></ToastProvider>
    </I18nProvider>
  );
}
