/* iCase CRM · Service Worker под Vite-сборку (Mantine UI)
 * - Хэшированные бандлы Vite (/js/*.js, /js/*.css, /assets/*) и иконки: Cache-First
 * - Runtime-конфиг сервера (/js/config.js): строго Network-Only
 * - HTML-навигация и манифесты: Network-First с офлайн-откатом на кэшированный index.html
 * - Запросы к Supabase API (/auth/v1, /rest/v1, /storage/v1, /functions/v1) и GlitchTip: строго Network-Only
 */
const CACHE_VER = 'icase-mantine-v1';
const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './manifest-pos.webmanifest',
  './manifest-service.webmanifest',
  './icons/favicon-32.png',
  './icons/apple-touch-icon.png',
  './icons/logo.svg',
];

const isApiOrTrackerUrl = (url) =>
  url.pathname.endsWith('/js/config.js') ||
  /\/(?:auth|rest|storage|functions|realtime|graphql)\/v1\//i.test(url.pathname) ||
  /\/api\/(?:\d+|0)\/(?:envelope|store|security)\/?$/i.test(url.pathname) ||
  url.searchParams.has('sentry_key') ||
  url.searchParams.has('sentry_version');

const isImmutableViteAsset = (pathname) =>
  /\/(?:js|assets)\/.+-[A-Za-z0-9_-]{6,}\.(?:js|css|woff2?)$/i.test(pathname) ||
  /\/icons\/.+\.(?:png|svg|webp|ico)$/i.test(pathname);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VER)
      .then((cache) => cache.addAll(APP_SHELL).catch(() => undefined))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_VER).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  if (req.method !== 'GET' || url.origin !== self.location.origin || isApiOrTrackerUrl(url)) {
    return;
  }

  if (isImmutableViteAsset(url.pathname)) {
    event.respondWith(
      caches.open(CACHE_VER).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const netRes = await fetch(req);
        if (netRes.ok) {
          void cache.put(req, netRes.clone());
        }
        return netRes;
      }),
    );
    return;
  }

  if (req.mode === 'navigate' || url.pathname.endsWith('/index.html') || url.pathname.endsWith('.webmanifest')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            void caches.open(CACHE_VER).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_VER);
          return (await cache.match(req)) || (await cache.match('./index.html')) || Response.error();
        }),
    );
  }
});
