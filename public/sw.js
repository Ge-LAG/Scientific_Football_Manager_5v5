// Service Worker PWA hors ligne — Pro Scientific Soccer v4.0.0 (T-011).
// Stratégie : Network-First pour la navigation HTML (repli hors ligne sur /index.html),
// Cache-First pour les ressources figées (/assets/*), jamais de cache sur /api/* ni WebSocket.
const CACHE = "pss-offline-v4";
const PRECACHE = ["/", "/index.html", "/manifest.webmanifest", "/favicon.svg", "/apple-touch-icon.png"];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE).then(c => c.addAll(PRECACHE).catch(() => {})).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/ws")) return;

  // Ressources versionnées par Vite (/assets/*) : Cache-First avec mise en cache progressive
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(
      caches.match(req).then(hit => hit || fetch(req).then(res => {
        if (res.ok && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
        }
        return res;
      }))
    );
    return;
  }

  // Navigation HTML : Network-First avec repli hors ligne sur /index.html
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).then(res => {
        if (res.ok && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put("/index.html", copy)).catch(() => {});
        }
        return res;
      }).catch(() => caches.match("/index.html"))
    );
    return;
  }

  // Autres fichiers statiques (icônes, manifeste) : Stale-While-Revalidate
  event.respondWith(
    caches.match(req).then(hit => {
      const net = fetch(req).then(res => {
        if (res.ok && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => hit);
      return hit || net;
    })
  );
});
