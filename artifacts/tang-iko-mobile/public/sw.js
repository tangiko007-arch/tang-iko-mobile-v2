/**
 * Tang Ikô – Minimal PWA Service Worker
 *
 * Responsibilities:
 *  1. Cache the app shell on install so the PWA loads offline.
 *  2. Serve cached assets first (cache-first for shell, network-first for API).
 *  3. Enable Chrome's "Add to Home Screen" install prompt.
 *
 * This file is intentionally kept small.  Expo Web already code-splits and
 * hashes every asset, so stale-while-revalidate strategies are safe here.
 */

const CACHE_NAME = 'tang-iko-v1';

// Files to pre-cache during the install step (app shell).
const PRECACHE_URLS = ['/', '/index.html', '/favicon.ico'];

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
// Remove caches from old versions so we don't serve stale bundles.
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

  // Pass through non-GET requests and cross-origin API calls unchanged.
  if (request.method !== 'GET') return;
  if (url.origin !== self.location.origin) return;

  // API requests: network-first, fall back to cache.
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          // Only cache successful responses.
          if (response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return response;
        })
        .catch(() => caches.match(request)),
    );
    return;
  }

  // Everything else (app shell, JS bundles, fonts, images): cache-first.
  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ||
        fetch(request).then((response) => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return response;
        }),
    ),
  );
});
