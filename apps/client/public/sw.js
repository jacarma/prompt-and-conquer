// Prompt & Conquer's service worker. It does one thing: keeps the 3D models
// (models/, 18 MB) on the device, so a world doesn't wait for them on every
// load (over Tailscale or mobile data, buildings stood as generic towers).
// Everything else (the page, the API, the event stream) goes to the network
// untouched. Notifications will come through here too.
//
// Models: from the cache at once, and checked with the server in the
// background (the bridge answers 304 when unchanged); a changed one replaces
// the cached copy for the next load.
const MODELS = 'pac-models-v1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('pac-') && k !== MODELS) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const scope = new URL(self.registration.scope);
  if (url.origin !== scope.origin || !url.pathname.startsWith(`${scope.pathname}models/`)) return;
  e.respondWith((async () => {
    const cache = await caches.open(MODELS);
    const hit = await cache.match(req);
    const fresh = fetch(req).then(async (res) => {
      if (res.ok) await cache.put(req, res.clone());
      return res;
    });
    if (hit) {
      e.waitUntil(fresh.catch(() => {}));
      return hit;
    }
    return fresh;
  })());
});
