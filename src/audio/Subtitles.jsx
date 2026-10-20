// Sous-titres du commentaire (W-041 A1) : élément propre, distinct du fil d’actions (masqué sous 680 px) ; région
// aria-live toujours présente pour que les lecteurs d'écran annoncent chaque nouvelle ligne. Activables
// indépendamment de la voix (réglage `subtitles`). Sous un menu ou l'écran de fin (`concealed`), la ligne n'est
// plus dessinée par-dessus la carte mais reste annoncée aux lecteurs d'écran.
// placement : "hud" (Arène, plein écran, défaut) ou "pitch" (dans le cadre du terrain du Manager, vague 2).
import "./subtitles.css";

export function Subtitles({ sub, label, concealed = false, placement = "hud" }) {
  return (
    <div className={"ll-subs" + (placement === "pitch" ? " in-pitch" : "") + (concealed ? " concealed" : "")} aria-live="polite" aria-atomic="true" aria-label={label} role="status">
      {sub && sub.text ? (
        <p key={sub.id} className={"ll-subs-line" + (sub.prio >= 100 ? " big" : "")}>
          <span className="ll-subs-mic" aria-hidden="true">🎙</span>
          <span>{sub.text}</span>
        </p>
      ) : null}
    </div>
  );
}
