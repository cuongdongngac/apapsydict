/* Offline-first service worker with silent background updates.
   '<slug>-v1' is a replace marker synced by _tools/sync-config.mjs and stamped
   by site/scripts/stamp-sw.mjs (postbuild) so every deploy is byte-different.
   MEDIA_CACHE_NAME holds user-downloaded /audio and /img packs separately so
   routine app updates never force re-downloading hundreds of MB. */
const CACHE_NAME = 'apapsy-v1';
const MEDIA_CACHE_NAME = 'apapsy-media-v1';
const PRECACHE = [
  '/',
  '/guide.html',
  '/offline.html',
  '/data/entries.json',
  '/data/offline-manifest.json',
  '/vendor/katex/katex.min.css',
  '/manifest.webmanifest',
  '/icons/icon.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE_NAME && k !== MEDIA_CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

function cacheFirst(req, cacheName = CACHE_NAME) {
  return caches.match(req).then(
    (hit) =>
      hit ||
      fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(cacheName).then((cache) => cache.put(req, copy));
        }
        return res;
      })
  );
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (/^\/(audio|img)\//.test(url.pathname)) {
    event.respondWith(cacheFirst(request, MEDIA_CACHE_NAME));
    return;
  }
  if (/^\/(assets|data|icons|vendor)\//.test(url.pathname)) {
    event.respondWith(cacheFirst(request, CACHE_NAME));
    return;
  }
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          return res;
        })
        .catch(() => caches.match(request).then((hit) => hit || caches.match('/offline.html')))
    );
  }
});
