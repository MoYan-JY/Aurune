// SPDX-License-Identifier: GPL-3.0-only
// Aurune PWA Service Worker — Offline App Shell Cache + Hot-Update Notification

const CACHE_NAME = 'aurune-web-__AURUNE_SW_BUILD_ID__';
const APP_SHELL_URLS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/aurune-icon-256.png',
  './icons/aurune-icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL_URLS).catch(() => undefined))
      .then(() => undefined)
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('aurune-web-') && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never cache API gateway calls, release mirror /dl/*, Lite update feeds, deployment version probes, or byte-range media requests
  if (
    url.pathname.includes('/api/') ||
    url.pathname.startsWith('/dl/') ||
    url.pathname.startsWith('/lite/') ||
    url.pathname.endsWith('/version.json') ||
    req.headers.has('range')
  ) {
    return;
  }

  // Network-first for HTML navigations so new deployments propagate immediately
  if (req.mode === 'navigate' || req.destination === 'document') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => undefined);
          }
          return res;
        })
        .catch(() => caches.match(req).then((hit) => hit || caches.match('./index.html')))
    );
    return;
  }

  // Cache-first for hashed static JS/CSS/icon/demo assets
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => undefined);
        }
        return res;
      });
    })
  );
});
