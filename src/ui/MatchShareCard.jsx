// Spectacle d'après-match (T-010) : temps forts Arène et export PNG 1200×630 d'une carte de résumé partageable.
import { useState } from "react";
import { useI18n } from "../i18n/index.jsx";
import { Icon, fmtSec } from "./components.jsx";

export function renderMatchCardCanvas({ teams, score, shootout, goldenGoal, mvpName, mvpRating, highlights = [], labels }) {
  const W = 1200, H = 630;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const g = c.getContext("2d");
  if (!g) return null;

  // Fond obsidienne eSport + halo équipes
  const bg = g.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, "#050814");
  bg.addColorStop(0.5, "#0b132b");
  bg.addColorStop(1, "#060916");
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);

  const glow = (x, y, r, hex) => {
    const rg = g.createRadialGradient(x, y, 10, x, y, r);
    rg.addColorStop(0, hex + "55");
    rg.addColorStop(1, hex + "00");
    g.fillStyle = rg;
    g.fillRect(0, 0, W, H);
  };
  glow(220, 220, 420, teams[0]?.color || "#00F0FF");
  glow(980, 220, 420, teams[1]?.color || "#FF00E5");

  // Cadre néon
  g.strokeStyle = "rgba(0,240,255,0.45)";
  g.lineWidth = 3;
  g.strokeRect(24, 24, W - 48, H - 48);

  // En-tête marque
  g.fillStyle = "#94a3b8";
  g.font = "700 20px system-ui, sans-serif";
  g.textAlign = "center";
  g.fillText("PRO SCIENTIFIC SOCCER · ARENA 5v5", W / 2, 74);

  // Badge prolongation / tirs au but
  if (shootout || goldenGoal) {
    g.fillStyle = "#FFD700";
    g.font = "800 18px system-ui, sans-serif";
    const badge = shootout ? `${labels.shootout} (${shootout.score[0]}–${shootout.score[1]})` : labels.goldenGoal;
    g.fillText(`⚡ ${badge.toUpperCase()}`, W / 2, 112);
  }

  // Score principal
  g.font = "900 128px system-ui, sans-serif";
  g.fillStyle = "#ffffff";
  g.fillText(`${score[0]}  –  ${score[1]}`, W / 2, 265);

  // Noms d'équipes
  g.font = "800 34px system-ui, sans-serif";
  g.textAlign = "left";
  g.fillStyle = teams[0]?.color || "#00F0FF";
  g.fillText(teams[0]?.name || "Labo Alpha", 80, 240);
  g.textAlign = "right";
  g.fillStyle = teams[1]?.color || "#FF00E5";
  g.fillText(teams[1]?.name || "Labo Oméga", W - 80, 240);

  // MVP
  if (mvpName) {
    g.textAlign = "center";
    g.fillStyle = "rgba(255,215,0,0.14)";
    g.fillRect(W / 2 - 260, 315, 520, 56);
    g.strokeStyle = "rgba(255,215,0,0.6)";
    g.lineWidth = 1.5;
    g.strokeRect(W / 2 - 260, 315, 520, 56);
    g.fillStyle = "#FFD700";
    g.font = "800 24px system-ui, sans-serif";
    g.fillText(`🏆 ${labels.mvp} : ${mvpName} (${Number(mvpRating || 0).toFixed(1)})`, W / 2, 352);
  }

  // Temps forts (jusqu'à 4 lignes)
  if (highlights.length) {
    g.textAlign = "left";
    g.fillStyle = "#94a3b8";
    g.font = "700 17px system-ui, sans-serif";
    g.fillText(labels.highlights.toUpperCase(), 80, 422);
    g.font = "600 20px system-ui, sans-serif";
    highlights.slice(0, 4).forEach((line, i) => {
      g.fillStyle = i === 0 ? "#e2e8f0" : "#cbd5e1";
      g.fillText(`• ${line}`, 84, 458 + i * 32);
    });
  }

  // Pied de carte
  g.textAlign = "right";
  g.fillStyle = "#64748b";
  g.font = "600 16px system-ui, sans-serif";
  g.fillText(new Date().toLocaleDateString(), W - 48, H - 42);
  return c;
}

export function MatchHighlights({ highlights = [], slots = [], teams = [], slotPlayer }) {
  const { t } = useI18n();
  if (!highlights.length) return null;
  const labelOf = h => {
    const p = h.slot >= 0 ? slotPlayer(slots[h.slot]) : null;
    const who = p?.nom || "";
    if (h.type === "GOAL") return `${h.own ? t("arena.ownGoal") : who}${h.score ? ` (${h.score[0]}–${h.score[1]})` : ""}`;
    if (h.type === "SKILL") return `${who} · ${t("skill." + (h.move || "cut"))}`;
    if (h.type === "OVERTIME") return t("arena.goldenGoal");
    if (h.type === "SHOOTOUT") return t("arena.shootout");
    return `${who} · ${t("evtype." + h.type)}`;
  };
  const ico = type => ({ GOAL: "⚽", SAVE: "🧤", POST: "🎯", SKILL: "⚡", OVERTIME: "🔥", SHOOTOUT: "🥅" }[type] || "✨");
  return (
    <div className="match-highlights mt12">
      <div className="mini-head t-cyan mb8"><Icon name="bolt" />{t("report.highlights")}</div>
      <div className="hl-list">
        {highlights.slice(0, 6).map((h, i) => (
          <div key={i} className="hl-item" style={{ borderLeftColor: h.team != null ? teams[h.team]?.color : "var(--cyan)" }}>
            <span className="num tiny muted">{fmtSec(h.t)}</span>
            <span>{ico(h.type)}</span>
            <span className="small grow">{labelOf(h)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ShareSummaryButton({ teams, score, shootout, goldenGoal, mvpName, mvpRating, highlights = [], slots = [], slotPlayer }) {
  const { t } = useI18n();
  const [saved, setSaved] = useState(false);

  const onShare = () => {
    const lines = highlights.slice(0, 4).map(h => {
      const who = h.slot >= 0 ? (slotPlayer(slots[h.slot])?.nom || "") : "";
      if (h.type === "GOAL") return `${fmtSec(h.t)} — ${who} (${h.score ? `${h.score[0]}–${h.score[1]}` : t("mr.goal")})`;
      if (h.type === "SKILL") return `${fmtSec(h.t)} — ${who} (${t("skill." + (h.move || "cut"))})`;
      return `${fmtSec(h.t)} — ${who} ${t("evtype." + h.type)}`;
    });
    const canvas = renderMatchCardCanvas({
      teams, score, shootout, goldenGoal, mvpName, mvpRating, highlights: lines,
      labels: { mvp: t("report.mvp"), highlights: t("report.highlights"), goldenGoal: t("arena.goldenGoal"), shootout: t("arena.shootout") },
    });
    if (!canvas) return;
    const a = document.createElement("a");
    a.download = `pss-match-${score[0]}-${score[1]}.png`;
    a.href = canvas.toDataURL("image/png");
    a.click();
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  };

  return (
    <button type="button" className="btn cyan" onClick={onShare}>
      <Icon name="share" />{saved ? t("report.cardSaved") : t("report.shareCard")}
    </button>
  );
}
