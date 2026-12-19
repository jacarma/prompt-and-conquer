// Prompt & Conquer's service worker. It does one thing: keeps the 3D models
// (models/, 18 MB) on the device, so a world doesn't wait for them on every
// load (over Tailscale or mobile data, buildings stood as generic towers).
// Everything else (the page, the API, the event stream) goes to the network
// untouched. It also shows the bridge's notifications (push, below).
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

// Notifications: the bridge sends one when an agent asks something
// (packages/bridge/src/push.ts), encrypted; the browser hands it here.
// Not shown if that world is already on screen: the map has it.
const at = (path) => new URL(path, self.registration.scope).href;

self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch { /* not ours */ }
  e.waitUntil((async () => {
    if (m.world) {
      const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const here = open.some((c) => c.visibilityState === 'visible' && new URL(c.url).searchParams.get('w') === m.world);
      if (here) return;
    }
    await self.registration.showNotification(typeof m.title === 'string' ? m.title : 'Prompt & Conquer', {
      body: typeof m.body === 'string' ? m.body : '',
      tag: typeof m.tag === 'string' ? m.tag : undefined,
      renotify: typeof m.tag === 'string',
      icon: at('icons/icon-192.png'),
      badge: at('icons/badge-96.png'),
      data: { world: typeof m.world === 'string' ? m.world : undefined },
    });
  })());
});

// Tapping it: to that world, in the game's window if there is one.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const world = e.notification.data && e.notification.data.world;
  const url = at(world ? `./?w=${encodeURIComponent(world)}` : './');
  e.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of open) {
      if (c.url === url) return c.focus();
    }
    const c = open[0];
    if (c && 'navigate' in c) {
      try {
        await c.focus();
        await c.navigate(url);
        return;
      } catch { /* not ours to steer: a new window */ }
    }
    await self.clients.openWindow(url);
  })());
});
