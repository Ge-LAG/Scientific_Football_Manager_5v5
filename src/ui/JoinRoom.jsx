// Jonction par lien (#/join/CODE) : attente avec bouton « Annuler », puis échec visible (serveur injoignable ou délai
// dépassé) avec « Réessayer » et « Retour à l'accueil » — au lieu d'un indicateur qui tournait indéfiniment (A7).
import { useEffect, useState } from "react";
import { useI18n } from "../i18n/index.jsx";
import { useSession } from "../store/session.jsx";
import { useGame } from "../game/GameProvider.jsx";
import { Card, Spinner, Button, Icon } from "./components.jsx";

export const JOIN_TIMEOUT_MS = 12000;

/** "joining" | "joined" | "unreachable" (serveur hors ligne) | "timeout" (pas de réponse de la salle). */
export function joinState({ elapsedMs = 0, serverUp = null, joined = false } = {}) {
  if (joined) return "joined";
  if (serverUp === false) return "unreachable";
  if (elapsedMs >= JOIN_TIMEOUT_MS) return "timeout";
  return "joining";
}

export function JoinRoom({ code, navigate }) {
  const { t } = useI18n(); const game = useGame(); const { serverUp, closeConnection } = useSession();
  const [startedAt, setStartedAt] = useState(() => Date.now()); const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const h = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(h); }, []);
  const state = joinState({ elapsedMs: now - startedAt, serverUp, joined: !!game?.joined });
  const cancel = () => { game?.leave(); closeConnection?.(); navigate("/"); };
  const retry = () => { setStartedAt(Date.now()); setNow(Date.now()); game?.join(code); };
  const failed = state === "unreachable" || state === "timeout";
  return (
    <div className="page narrow">
      <Card elevated className="center join-card" role="region" aria-label={t("join.title", { code })}>
        <h1 className="h2">{t("join.title", { code })}</h1>
        {failed ? (
          <>
            <p className="error mt8" role="alert"><Icon name="alert" /> {t(state === "unreachable" ? "join.unreachable" : "join.timeout")}</p>
            <div className="row mt16 center-x">
              <Button variant="primary" icon="cycle" onClick={retry}>{t("join.retry")}</Button>
              <Button icon="home" data-pad-back onClick={cancel}>{t("join.home")}</Button>
            </div>
          </>
        ) : (
          <>
            <Spinner label={t("common.joining")} />
            <Button icon="close" data-pad-back onClick={cancel}>{t("common.cancel")}</Button>
          </>
        )}
      </Card>
    </div>
  );
}
