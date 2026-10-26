// Mesures d'exécution pour /api/health (W-064 A3) : retard de la boucle d'événements (histogramme Node), part de
// temps où la boucle est occupée (ELU), CPU du processus et mémoire. Fenêtre glissante : les valeurs portent sur
// la fenêtre en cours (au moins MIN_WINDOW_MS), sinon sur la précédente complète, pour qu'une requête juste après la
// rotation ne renvoie pas une mesure vide.
import { monitorEventLoopDelay, performance } from "node:perf_hooks";

const MIN_WINDOW_MS = 5000;
const ms = ns => Math.round((ns / 1e6) * 100) / 100;
const mb = b => Math.round((b / 1048576) * 10) / 10;
const pct = x => Math.round(x * 1000) / 10;

/**
 * @param {{ windowMs?: number, resolution?: number, onWindow?: (w) => void }} o — resolution : période d'échantillonnage
 * du retard (ms) ; onWindow reçoit les mesures de chaque fenêtre complète (journal d'une boucle ralentie).
 * snapshot() → { windowS, loop: { meanMs, p50Ms, p99Ms, maxMs }, elu (%), cpuPct (% d'un cœur) }
 */
export function createRuntimeMonitor({ windowMs = 60_000, resolution = 10, onWindow = null } = {}) {
  const h = monitorEventLoopDelay({ resolution });
  h.enable();
  let elu0 = performance.eventLoopUtilization(), cpu0 = process.cpuUsage(), t0 = performance.now();
  let previous = null;
  function measure() {
    const wall = Math.max(1, performance.now() - t0);
    const elu = performance.eventLoopUtilization(elu0);
    const cpu = process.cpuUsage(cpu0);
    const n = h.count;
    return {
      windowS: Math.round(wall / 100) / 10,
      // retard de la boucle : délai entre l'instant prévu d'un minuteur et son exécution réelle
      loop: n ? { meanMs: ms(h.mean), p50Ms: ms(h.percentile(50)), p99Ms: ms(h.percentile(99)), maxMs: ms(h.max) } : { meanMs: 0, p50Ms: 0, p99Ms: 0, maxMs: 0 },
      elu: pct(elu.utilization),
      cpuPct: pct((cpu.user + cpu.system) / 1000 / wall),
    };
  }
  function rotate() {
    previous = measure();
    try { onWindow?.(previous); } catch { /* jamais bloquant */ }
    h.reset(); elu0 = performance.eventLoopUtilization(); cpu0 = process.cpuUsage(); t0 = performance.now();
  }
  const timer = setInterval(rotate, windowMs);
  timer.unref?.();
  return {
    snapshot() { return performance.now() - t0 >= Math.min(MIN_WINDOW_MS, windowMs) || !previous ? measure() : previous; },
    rotate,
    stop() { clearInterval(timer); h.disable(); },
  };
}

export function memorySnapshot(mem = process.memoryUsage()) {
  return { rssMB: mb(mem.rss), heapUsedMB: mb(mem.heapUsed), heapTotalMB: mb(mem.heapTotal), externalMB: mb(mem.external) };
}

// Fenêtre où le serveur a « décroché » : un blocage de plus d'une seconde, ou 1 % des tours de boucle en retard de plus
// de 200 ms (les instantanés à 20 Hz arrivent par saccades). Journalisé en avertissement par le serveur.
export const SLOW_LOOP = Object.freeze({ maxMs: 1000, p99Ms: 200 });
export const slowLoop = w => !!w?.loop && (w.loop.maxMs > SLOW_LOOP.maxMs || w.loop.p99Ms > SLOW_LOOP.p99Ms);
