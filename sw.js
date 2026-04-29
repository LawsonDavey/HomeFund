const VERSION = 'v14';
const CACHE = 'homefund-' + VERSION;
const ASSETS = ['/HomeFund/', '/HomeFund/index.html', '/HomeFund/styles.css', '/HomeFund/app.js'];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(cache => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', e => {
  // Let external API calls (Yahoo Finance) go straight to network, no caching
  if (!e.request.url.startsWith(self.location.origin)) {
    return;
  }
  // Cache-first: serve from cache immediately, fall back to network
  e.respondWith(
    caches.match(e.request).then(cached => {
      if (cached) return cached;
      return fetch(e.request).then(response => {
        // Cache any new same-origin responses we haven't seen before
        if (response && response.status === 200) {
          const clone = response.clone();
          caches.open(CACHE).then(cache => cache.put(e.request, clone));
        }
        return response;
      });
    })
  );
});
