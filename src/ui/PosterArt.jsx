// Visuels des affiches de mode (W-062 A4) : dessins SVG originaux, sans image externe, aux néons du thème.
// Labo Tactique : tableau tactique (terrain vu de haut, pions, courses en pointillés, formules) ;
// Arène : stade vitré de nuit (gradins, projecteurs, cage de verre, ballon lumineux et sa trajectoire).
// Animations légères en CSS (pointillés qui avancent, halo, ballon) : coupées par html.reduced-fx et par le système.
import { useId } from "react";

const uid = () => useId().replace(/[^A-Za-z0-9]/g, "");

export function LabPosterArt() {
  const id = uid();
  const g = s => `${id}-${s}`;
  // pions (x, y) d'un 2-2 contre un 1-2-1, terrain 400 × 240 ; annotations dans la bande toujours visible (y 50–200)
  const mine = [[70, 120], [130, 80], [130, 160], [205, 95], [205, 150]];
  const theirs = [[330, 120], [268, 120], [250, 70], [250, 172], [190, 120]];
  return (
    <svg className="poster-svg" viewBox="0 0 400 240" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id={g("bg")} cx="30%" cy="40%" r="80%"><stop offset="0" stopColor="#0b2a3a" /><stop offset=".55" stopColor="#061220" /><stop offset="1" stopColor="#04060d" /></radialGradient>
        <linearGradient id={g("turf")} x1="0" x2="1"><stop offset="0" stopColor="#063421" /><stop offset=".5" stopColor="#0a4a2e" /><stop offset="1" stopColor="#063421" /></linearGradient>
        <filter id={g("glow")} x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3" /></filter>
        <marker id={g("arrow")} viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0 10 5 0 10Z" fill="#b8ff00" /></marker>
      </defs>
      <rect width="400" height="240" fill={`url(#${g("bg")})`} />
      <g transform="translate(20 22)">
        <rect width="360" height="196" rx="10" fill={`url(#${g("turf")})`} opacity=".9" />
        {[1, 3, 5].map(i => <rect key={i} x={i * 40} width="40" height="196" fill="#ffffff" opacity=".025" />)}
        <g fill="none" stroke="#9ff8ff" strokeOpacity=".5" strokeWidth="1.4">
          <rect x="6" y="6" width="348" height="184" rx="6" />
          <path d="M180 6v184" /><circle cx="180" cy="98" r="26" />
          <rect x="6" y="56" width="42" height="84" /><rect x="312" y="56" width="42" height="84" />
        </g>
      </g>
      {/* courses (pointillés qui avancent) */}
      <g fill="none" stroke="#b8ff00" strokeWidth="2.2" strokeLinecap="round" className="pa-dash">
        <path d="M130 80C170 40 230 40 275 58" strokeDasharray="6 7" markerEnd={`url(#${g("arrow")})`} />
        <path d="M205 150C240 182 285 176 318 150" strokeDasharray="6 7" markerEnd={`url(#${g("arrow")})`} />
        <path d="M70 120C110 118 150 112 196 98" strokeDasharray="2 6" strokeOpacity=".7" />
      </g>
      {/* adversaires : croix magenta */}
      <g stroke="#ff00e5" strokeWidth="3" strokeLinecap="round">
        {theirs.map(([x, y], i) => <path key={i} d={`M${x - 6} ${y - 6}l12 12M${x + 6} ${y - 6}l-12 12`} />)}
      </g>
      {/* mes pions : disques cyan lumineux */}
      <g>
        {mine.map(([x, y], i) => <g key={i}><circle cx={x} cy={y} r="11" fill="#00f0ff" opacity=".35" filter={`url(#${g("glow")})`} className="pa-glow" /><circle cx={x} cy={y} r="7.5" fill="#00f0ff" /><circle cx={x} cy={y} r="7.5" fill="none" stroke="#fff" strokeOpacity=".7" /></g>)}
      </g>
      {/* ballon */}
      <circle cx="205" cy="95" r="4" fill="#fff" />
      {/* annotations scientifiques */}
      <g fill="#9ff8ff" fillOpacity=".55" fontFamily="Saira, 'Segoe UI', sans-serif" fontSize="11" fontWeight="600">
        <text x="34" y="62">xG = Σ p(but)</text>
        <text x="300" y="190">∂v / ∂t</text>
        <text x="292" y="62">2-2 ⟂ 1-2-1</text>
      </g>
      {/* hexagone (benzène) */}
      <g transform="translate(60 182)" fill="none" stroke="#ff00e5" strokeOpacity=".55" strokeWidth="1.5">
        <path d="M0-12 10.4-6v12L0 12-10.4 6v-12Z" /><circle r="5.5" />
      </g>
    </svg>
  );
}

export function ArenaPosterArt() {
  const id = uid();
  const g = s => `${id}-${s}`;
  const seats = [];
  for (let row = 0; row < 4; row++) for (let i = 0; i < 26; i++) {
    const t = i / 25, x = 30 + t * 340, y = 74 + row * 9 + Math.sin(t * Math.PI) * -18;
    seats.push(<circle key={`${row}-${i}`} cx={x.toFixed(1)} cy={y.toFixed(1)} r="2.1" fill={(row * 7 + i * 3) % 5 === 0 ? "#ff00e5" : (row + i) % 4 === 0 ? "#00f0ff" : "#c8d2ff"} opacity={0.35 + ((row * 13 + i * 7) % 10) / 25} />);
  }
  return (
    <svg className="poster-svg" viewBox="0 0 400 240" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={g("sky")} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2a0630" /><stop offset=".45" stopColor="#0d0820" /><stop offset="1" stopColor="#04050b" /></linearGradient>
        <linearGradient id={g("turf")} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#0b5a34" /><stop offset="1" stopColor="#053a22" /></linearGradient>
        <linearGradient id={g("beam")} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff6c8" stopOpacity=".55" /><stop offset="1" stopColor="#fff6c8" stopOpacity="0" /></linearGradient>
        <radialGradient id={g("ball")} cx="35%" cy="35%" r="70%"><stop offset="0" stopColor="#ffffff" /><stop offset=".6" stopColor="#d9f6ff" /><stop offset="1" stopColor="#7fdfff" /></radialGradient>
        <filter id={g("glow")} x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur stdDeviation="5" /></filter>
      </defs>
      <rect width="400" height="240" fill={`url(#${g("sky")})`} />
      {/* projecteurs et faisceaux */}
      <g className="pa-glow">
        <path d="M58 18 20 150h110Z" fill={`url(#${g("beam")})`} opacity=".5" />
        <path d="M342 18 270 150h110Z" fill={`url(#${g("beam")})`} opacity=".5" />
      </g>
      <g fill="#fff6c8"><rect x="46" y="12" width="24" height="8" rx="2" /><rect x="330" y="12" width="24" height="8" rx="2" /></g>
      <g stroke="#3a3f66" strokeWidth="2"><path d="M58 20v52M342 20v52" /></g>
      {/* gradins */}
      <path d="M14 112C80 46 320 46 386 112v18H14Z" fill="#0a0d22" />
      <g>{seats}</g>
      {/* terrain en perspective */}
      <path d="M70 128h260l58 112H12Z" fill={`url(#${g("turf")})`} />
      <g fill="none" stroke="#e8fff6" strokeOpacity=".55" strokeWidth="1.4">
        <path d="M78 134h244l52 100H26Z" /><path d="M200 134v100" /><ellipse cx="200" cy="180" rx="34" ry="13" />
      </g>
      {/* cage de verre */}
      <g fill="none" stroke="#00f0ff" strokeWidth="1.6">
        <path d="M70 128 58 78M330 128l12-50" strokeOpacity=".6" />
        <path d="M58 78C120 64 280 64 342 78" strokeOpacity=".45" />
        <path d="M12 240 0 150M388 240l12-90" strokeOpacity=".5" />
      </g>
      <path d="M86 92 98 126M300 90l-10 34" stroke="#ffffff" strokeOpacity=".18" strokeWidth="6" strokeLinecap="round" />
      {/* trajectoire et ballon */}
      <path d="M120 214C170 150 230 140 262 160" fill="none" stroke="#ff00e5" strokeWidth="3" strokeLinecap="round" strokeDasharray="1 9" className="pa-dash" />
      <g className="pa-ball">
        <circle cx="266" cy="162" r="13" fill="#00f0ff" opacity=".55" filter={`url(#${g("glow")})`} />
        <circle cx="266" cy="162" r="8.5" fill={`url(#${g("ball")})`} />
        <path d="M266 157.5l3.8 2.8-1.4 4.4h-4.8l-1.4-4.4Z" fill="#0a0d22" opacity=".8" />
      </g>
    </svg>
  );
}
