// DTN Postmaster BPA - Service Worker
const CACHE_NAME = 'hardy-ham-shell-v2';
const DATA_CACHE_NAME = 'hardy-ham-data-v2';

const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

function isSseRequest(request, url) {
  const accept = (request.headers.get('accept') || '').toLowerCase();
  if (accept.includes('text/event-stream')) {
    return true;
  }

  const rawPath = url.pathname;
  const pathname =
    rawPath.length > 1 && rawPath.endsWith('/') ? rawPath.slice(0, -1) : rawPath;

  return (
    pathname === '/api/v1/events' ||
    pathname.startsWith('/api/v1/events/') ||
    pathname === '/api/senml/v1/stream' ||
    pathname.startsWith('/api/senml/v1/stream/') ||
    pathname.endsWith('/stream') ||
    pathname.endsWith('/events')
  );
}

// Precache static app shell on install (stay in waiting state until operator confirms update)
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS))
  );
});

// Purge obsolete caches on activation
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) => {
        return Promise.all(
          cacheNames.map((name) => {
            if (name !== CACHE_NAME && name !== DATA_CACHE_NAME) {
              return caches.delete(name);
            }
            return Promise.resolve(false);
          })
        );
      })
      .then(() => self.clients.claim())
  );
});

// Listen for client skip waiting message
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// Network and caching strategies
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // 0. Ignore cross-origin requests (e.g. browser extensions or external resources)
  if (url.origin !== self.location.origin) {
    return;
  }

  // 1. Bypass non-GET requests, SW script itself, and all Server-Sent Events (SSE) streams completely
  if (
    event.request.method !== 'GET' ||
    url.pathname === '/sw.js' ||
    isSseRequest(event.request, url)
  ) {
    return;
  }

  // 2. Navigation requests: Network-First with fallback to /index.html
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request).catch(async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match('/index.html');
        return cached || new Response('Offline - DTN Postmaster', { status: 503 });
      })
    );
    return;
  }

  // 3. All read-only API endpoints (/api/*): Network-First with cache fallback
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          const contentType = (response.headers.get('content-type') || '').toLowerCase();
          if (response.status === 200 && !contentType.includes('text/event-stream')) {
            const clone = response.clone();
            const cacheWrite = caches
              .open(DATA_CACHE_NAME)
              .then((cache) => cache.put(event.request, clone))
              .catch(() => {});
            event.waitUntil(cacheWrite);
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(DATA_CACHE_NAME);
          const cached = await cache.match(event.request);
          if (cached) {
            return cached;
          }
          return new Response(
            JSON.stringify({ offline: true, error: 'Offline consultation mode' }),
            {
              headers: { 'Content-Type': 'application/json' },
              status: 503,
            }
          );
        })
    );
    return;
  }

  // 4. Static assets (JS, CSS, images, icons): Stale-While-Revalidate / Cache-First
  event.respondWith(
    caches.open(CACHE_NAME).then((cache) =>
      cache.match(event.request).then((cachedResponse) => {
        if (cachedResponse) {
          // Fetch in background to update cache for next time
          const revalidate = fetch(event.request)
            .then((networkResponse) => {
              if (networkResponse.status === 200) {
                return cache.put(event.request, networkResponse);
              }
              return undefined;
            })
            .catch(() => {});
          event.waitUntil(revalidate);
          return cachedResponse;
        }

        return fetch(event.request).then((networkResponse) => {
          if (networkResponse.status === 200) {
            const clone = networkResponse.clone();
            event.waitUntil(cache.put(event.request, clone).catch(() => {}));
          }
          return networkResponse;
        });
      })
    )
  );
});
