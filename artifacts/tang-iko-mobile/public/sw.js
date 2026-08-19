/**
 * Tang Ikô – PWA Service Worker
 *
 * Caches ONLY the public app shell (HTML, static JS/CSS bundles, fonts, icons).
 * Authenticated API responses are NEVER cached — every /api/* request goes
 * straight to the network so stale personal data cannot leak across accounts.
 */

const CACHE_NAME = 'tang-iko-shell-v2';

// Files pre-cached at install time (the bare minimum needed to show the UI).
const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/favicon.ico',
  '/icon-192-maskable.png',
  '/icon-512-maskable.png',
  '/apple-touch-icon.png',
  '/manifest.webmanifest',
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
            .filter((key) => key !== CACHE_NAME)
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

  // Expo JS/CSS bundles (hashed filenames) — cache-first after first load.
  const isStaticAsset =
    url.pathname.startsWith('/_expo/static/') ||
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
