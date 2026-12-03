import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import "./ui/fonts.css"; // polices auto-hébergées (avant le thème qui les utilise)
import "./styles.css";

createRoot(document.getElementById("root")).render(<StrictMode><App /></StrictMode>);
// chargement réussi : on réarme le rechargement automatique après un futur déploiement
setTimeout(() => { try { sessionStorage.removeItem("ll.reloaded"); } catch { /* stockage indisponible */ } }, 10000);
// PWA hors ligne (T-011) : enregistrement du Service Worker en production uniquement
if (import.meta.env.PROD && typeof navigator !== "undefined" && "serviceWorker" in navigator) {
  window.addEventListener("load", () => { navigator.serviceWorker.register("/sw.js").catch(() => {}); });
}
