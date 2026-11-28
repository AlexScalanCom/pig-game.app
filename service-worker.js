/**
 * Service worker — offline-first shell + deferred updates.
 *
 * Precached at install; everything else is cache-first with a network fallback.
 * A new version installs in the background and only takes over when the app
 * posts SKIP_WAITING, i.e. after the current game finishes.
 */

/* CONFIGURATION_MARKER */
const VERSION = 'v0.1.6';

const BUILD_CACHE = `pig-dice-build-${VERSION}`;
const RUNTIME_CACHE = `pig-dice-runtime-${VERSION}`;
const PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(BUILD_CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS.map((url) => new URL(url, self.location))))
      // Deliberately no skipWaiting(): the running app decides when to switch.
      .then(() => self.registration.scope)
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith('pig-dice-') && key !== BUILD_CACHE && key !== RUNTIME_CACHE)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
      const clients = await self.clients.matchAll({ type: 'window' });
      for (const client of clients) {
        client.postMessage({ type: 'SERVICE_WORKER_ACTIVATED', version: VERSION });
      }
    })()
  );
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Navigations: network first so a fresh deploy is picked up, cached shell
  // when offline (a reload at any point keeps the game playable).
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(request);
          const cache = await caches.open(BUILD_CACHE);
          cache.put('./index.html', fresh.clone());
          cache.put('./', fresh.clone());
          return fresh;
        } catch {
          const cached =
            (await caches.match('./index.html')) ||
            (await caches.match('./')) ||
            (await caches.match(new URL('./', self.location)));
          return cached || Response.error();
        }
      })()
    );
    return;
  }

  // Static assets: cache first, then fill the runtime cache from the network.
  event.respondWith(
    (async () => {
      const buildCache = await caches.open(BUILD_CACHE);
      const hit = (await buildCache.match(request)) || (await (await caches.open(RUNTIME_CACHE)).match(request));
      if (hit) return hit;

      try {
        const response = await fetch(request);
        if (response && response.ok && response.type === 'basic') {
          const runtime = await caches.open(RUNTIME_CACHE);
          runtime.put(request, response.clone());
        }
        return response;
      } catch (error) {
        if (request.destination === 'image') {
          const fallback = await buildCache.match('./icons/icon-512.png');
          if (fallback) return fallback;
        }
        return Response.error();
      }
    })()
  );
});
