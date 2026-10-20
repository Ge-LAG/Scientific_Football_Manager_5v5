// Contrôle objectif des enregistrements de foule (W-058 A3, LICENCES.md) : outil de développement, jamais exécuté par
// le jeu ni par `npm test`. Repère un chant à l'unisson ou une voix amplifiée (annonce au micro) dans un extrait,
// sans l'écouter : un chant ou une voix est périodique, un brouhaha ne l'est pas. Ne remplace pas une écoute.
//
//   node scripts/audio-screen.mjs --ffmpeg <ffmpeg.exe> <fichier> [début s] [durée s] [libellé]
//   node scripts/audio-screen.mjs --ffmpeg <ffmpeg.exe> --scan <fichier> [fenêtre s]   (balayage d'un long fichier)
//
// Mesure, par fenêtre de 0,5 s (pas de 0,25 s) du signal mono 16 kHz filtré 80–1 500 Hz : force de périodicité =
// maximum de l'autocorrélation normalisée pour une fondamentale de 90 à 500 Hz. Sortie : médiane, 9e décile, maximum,
// part des fenêtres > 0,5. Repères (2026-10-20) : lit de foule ≈ 0,2 (max 0,32) ; « huuu » chanté par une foule ≈ 0,68 ;
// voyelle chantée mêlée au lit à -6 LU → 0,46, à -12 LU → 0,31 (non détectée).
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
const fi = args.indexOf("--ffmpeg");
const FF = fi >= 0 ? args.splice(fi, 2)[1] : "ffmpeg";
const SR = 16000;

function decode(file, ss = 0, t = 0) {
  const a = ["-v", "error", ...(ss ? ["-ss", String(ss)] : []), "-i", file, ...(t ? ["-t", String(t)] : []), "-ac", "1", "-ar", String(SR), "-af", "highpass=f=80,lowpass=f=1500", "-f", "f32le", "-"];
  const r = spawnSync(FF, a, { maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error(String(r.stderr || r.error));
  const b = r.stdout;
  return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4);
}

export function periodicity(x, sr = SR) {
  const W = sr / 2, H = sr / 4, minLag = Math.floor(sr / 500), maxLag = Math.ceil(sr / 90), out = [];
  for (let s = 0; s + W + maxLag < x.length; s += H) {
    let e0 = 0;
    for (let i = 0; i < W; i++) e0 += x[s + i] * x[s + i];
    if (e0 < 1e-6) { out.push(0); continue; }
    let best = 0;
    for (let L = minLag; L <= maxLag; L++) {
      let c = 0, e1 = 0;
      for (let i = 0; i < W; i += 2) { c += x[s + i] * x[s + i + L]; e1 += x[s + i + L] * x[s + i + L]; }
      const n = c / Math.sqrt((e0 / 2) * e1 + 1e-12);
      if (n > best) best = n;
    }
    out.push(best);
  }
  return out;
}
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))] ?? 0; };
export const summary = a => ({ n: a.length, median: +q(a, 0.5).toFixed(3), p90: +q(a, 0.9).toFixed(3), max: +q(a, 1).toFixed(3), over05: +(a.filter(v => v > 0.5).length / Math.max(1, a.length)).toFixed(3) });

if (args[0] === "--scan") {
  const [, file, win = "17.5"] = args;
  const st = periodicity(decode(file)), per = Number(win) * 4;
  for (let i = 0; i + per <= st.length; i += per / 2) console.log((i * 0.25).toFixed(1).padStart(6) + " s", JSON.stringify(summary(st.slice(i, i + per))));
} else if (args[0]) {
  const [file, ss, t, label] = args;
  console.log((label || file).padEnd(34), JSON.stringify(summary(periodicity(decode(file, Number(ss) || 0, Number(t) || 0)))));
} else console.log("usage : node scripts/audio-screen.mjs --ffmpeg <ffmpeg> <fichier> [début] [durée] [libellé] | --scan <fichier> [fenêtre]");
