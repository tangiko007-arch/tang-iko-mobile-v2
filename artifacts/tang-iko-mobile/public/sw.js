/**
 * Tang Ikô – PWA Service Worker
 *
 * Caches ONLY the public app shell (HTML, static JS/CSS bundles, fonts, icons).
 * Authenticated API responses are NEVER cached — every /api/* request goes
 * straight to the network so stale personal data cannot leak across accounts.
 */

// scripts/build.js replaces these markers in the production worker with the
// current Expo asset manifest and a manifest-derived revision.
const BUILD_ID = '__PWA_BUILD_ID__';
const EXPO_PRECACHE_URLS = /* __EXPO_PRECACHE_URLS__ */ [];
const CACHE_NAME = `tang-iko-shell-v4-${BUILD_ID}`;
const RUNTIME_CACHE_NAME = `tang-iko-runtime-v4-${BUILD_ID}`;
const ACTIVE_CACHE_NAMES = [CACHE_NAME, RUNTIME_CACHE_NAME];

// Files pre-cached at install time (the bare minimum needed to show the UI).
const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/favicon.ico',
  '/icon-192-maskable.png',
  '/icon-512-maskable.png',
  '/apple-touch-icon.png',
  '/manifest.webmanifest',
  ...EXPO_PRECACHE_URLS,
];

// ── Install ───────────────────────────────────────────────────────────────────
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting()),
  );
});

// ── Activate ──────────────────────────────────────────────────────────────────
// Delete caches from previous versions so stale bundles are never served.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => !ACTIVE_CACHE_NAMES.includes(key))
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

// ── Fetch ─────────────────────────────────────────────────────────────────────
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Only intercept same-origin GET requests.
  if (request.method !== 'GET') return;
  if (url.origin !== self.location.origin) return;

  // API requests — always network-only; never cache authenticated responses.
  if (url.pathname.startsWith('/api/')) return;

  // Expo JS/CSS bundles (hashed filenames) — stale-while-revalidate after
  // first load, so the installed PWA can start offline and still receives
  // refreshed bundles when connectivity returns.
  const isExpoBundle =
    url.pathname.startsWith('/_expo/static/js/') ||
    url.pathname.startsWith('/_expo/static/css/');

  if (isExpoBundle) {
    const cachedResponse = Promise.all([
      caches.match(request, { cacheName: RUNTIME_CACHE_NAME }),
      caches.match(request, { cacheName: CACHE_NAME }),
    ]).then(([runtimeResponse, precachedResponse]) =>
      runtimeResponse || precachedResponse,
    );
    const networkResponse = fetch(request).then((response) => {
      if (!response.ok) return response;
      return caches.open(RUNTIME_CACHE_NAME).then((cache) => {
        return cache
          .put(request, response.clone())
          .catch(() => undefined)
          .then(() => response);
      });
    });

    // Keep the revalidation alive even when a cached response is returned
    // immediately.
    event.waitUntil(networkResponse.catch(() => undefined));
    event.respondWith(
      cachedResponse.then((cached) =>
        cached || networkResponse.catch(() => Response.error()),
      ),
    );
    return;
  }

  // Other static assets use cache-first after their first load.
  const isStaticAsset =
    url.pathname.startsWith('/assets/') ||
    /\.(png|jpg|jpeg|gif|svg|ico|woff|woff2|ttf|otf|webmanifest)$/.test(
      url.pathname,
    );

  if (isStaticAsset) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            if (response.ok) {
              const clone = response.clone();
              caches
                .open(CACHE_NAME)
                .then((cache) => cache.put(request, clone));
            }
            return response;
          }),
      ),
    );
    return;
  }

  // HTML navigation requests — network-first, fall back to cached /index.html
  // (SPA fallback so deep links work offline after the first visit).
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() =>
        caches.match('/index.html').then((cached) => cached || fetch(request)),
      ),
    );
  }
});
