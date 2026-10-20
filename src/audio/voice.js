// Façade historique du commentaire vocal (MatchView.jsx l'appelle encore en vague 1 ; l'Arène passe par
// useMatchCommentary). Plus de filtre « une ligne toutes les 2,5 s puis cancel() » (B3) : la ligne entre dans la
// file de priorités du canal vocal unique (commentator.js sayLegacy) — une ligne de but y prend la priorité 100 et
// interrompt la ligne en cours, les autres attendent leur tour (ou expirent). Voix choisie et classée (B8),
// volume = général × voix, rien en sourdine / à volume 0 / onglet masqué (B4).
// Module léger du premier écran (page Manager) : le canal vocal est chargé à la demande (loader.js) ; une ligne
// demandée avant la fin du chargement est dite dès qu'il est prêt.
import { loadAudio, audioLoaded } from "./loader.js";

export function speak(text, lang, enabled = true) {
  if (!enabled || typeof text !== "string" || !text.trim()) return;
  const say = m => { try { m.commentator.sayLegacy(text, lang); } catch { /* synthèse vocale indisponible */ } };
  const m = audioLoaded();
  if (m) say(m); else loadAudio().then(say, () => { /* hors ligne : rien */ });
}
export function stopSpeaking() {
  const m = audioLoaded();
  if (m) { try { m.voice.clear(); } catch { /* rien */ } }
}
