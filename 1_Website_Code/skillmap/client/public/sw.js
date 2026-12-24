// Service worker: lets the site be installed as an app and opens it quickly.
// - Pages: network first, so a new version shows at once; the saved copy is
//   used only when there is no connection.
// - /assets: files with a content hash in their name never change, so the
//   saved copy is used first.
// - /api: always from the server (live data is never served from the cache).
const CACHE = 'skillmap-v1';
const SHELL = ['/', '/manifest.webmanifest', '/favicon.png', '/icon-192.png', '/theme-init.js'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    // Every address of the app is the same page; React picks the screen.
    event.respondWith(
      fetch(request)
        .then((response) => {
          // Only the app itself is kept: not an error page of the host, nor a
          // file opened by its own address, such as /robots.txt.
          if (response.ok && response.headers.get('content-type')?.includes('text/html')) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put('/', copy));
          }
          return response;
        })
        .catch(() => caches.match('/'))
    );
    return;
  }

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(request).then(
        (saved) =>
          saved ||
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(CACHE).then((cache) => cache.put(request, copy));
            }
            return response;
          })
      )
    );
  }
});
