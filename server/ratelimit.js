// Limiteur à fenêtre fixe, en mémoire, avec nettoyage périodique.
// `now` est injectable (tests) ; `blocked(key)`, `count(key)` et `retryAfterMs(key)` consultent sans compter
// (blocage par pseudo, W-064 B2).
export function rateLimiter({ windowMs, max, now = () => Date.now() }) {
  const hits = new Map(); // clé -> { count, reset }

  const cleanup = setInterval(() => {
    const t = now();
    for (const [k, v] of hits) if (v.reset <= t) hits.delete(k);
  }, Math.max(windowMs, 1000));
  cleanup.unref?.();

  function hit(key) {
    const t = now();
    let e = hits.get(key);
    if (!e || e.reset <= t) { e = { count: 0, reset: t + windowMs }; hits.set(key, e); }
    e.count++;
    return e.count <= max;
  }

  // Utilisable comme limiter(key) ou limiter.hit(key)
  hit.hit = hit;
  hit.blocked = key => { const e = hits.get(key); return !!e && e.reset > now() && e.count >= max; };
  hit.count = key => { const e = hits.get(key); return e && e.reset > now() ? e.count : 0; }; // dans la fenêtre en cours
  hit.retryAfterMs = key => { const e = hits.get(key); return e && e.reset > now() ? e.reset - now() : 0; };
  hit.stop = () => clearInterval(cleanup);
  hit.reset = () => hits.clear();
  return hit;
}
