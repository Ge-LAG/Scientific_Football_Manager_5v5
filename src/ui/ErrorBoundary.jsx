// Garde-fou React global (T-006) : intercepte toute erreur de rendu non capturée et propose un rechargement propre.
import { Component } from "react";

export class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    if (typeof console !== "undefined" && console.error) {
      console.error("[PSS ErrorBoundary]", error, info?.componentStack || "");
    }
  }

  render() {
    if (!this.state.error) return this.props.children;
    const isEn = typeof document !== "undefined" && document.documentElement?.lang === "en";
    const title = isEn ? "Unexpected display error" : "Erreur d'affichage inattendue";
    const lead = isEn
      ? "The laboratory ran into a hiccup. Your progress and settings remain safe — reload the page to resume."
      : "Le laboratoire a rencontré un imprévu. Votre progression et vos réglages restent sauvegardés : rechargez la page pour reprendre.";
    const reloadLbl = isEn ? "Reload page" : "Recharger la page";
    const homeLbl = isEn ? "Back to home" : "Retour à l'accueil";
    return (
      <div className="page" role="alert" style={{ maxWidth: 540, margin: "10vh auto", textAlign: "center" }}>
        <div className="card elevated">
          <h1 className="h2 mb8">⚠️ {title}</h1>
          <p className="muted small mb16">{lead}</p>
          <div className="row center-x gap-2">
            <button type="button" className="btn primary" onClick={() => window.location.reload()}>
              {reloadLbl}
            </button>
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                this.setState({ error: null });
                window.location.hash = "#/";
              }}
            >
              {homeLbl}
            </button>
          </div>
        </div>
      </div>
    );
  }
}
