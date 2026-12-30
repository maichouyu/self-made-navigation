'use strict';

// 每次更新 index.html、manifest.json 或圖示時，請遞增版本號以清掉舊快取
const CACHE_NAME = 'nav-v4-0-pwa-v2';

const APP_PAGE_FILES = ['./', './index.html', './manifest.json'];
const ICON_FILES = [
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-512-maskable.png'
];
const LEAFLET_ASSETS = [
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'
];

const scopeUrl = (p) => new URL(p, self.registration.scope).href;
const PAGE_URL_SET = new Set(APP_PAGE_FILES.map(scopeUrl));
const ICON_URL_SET = new Set(ICON_FILES.map(scopeUrl));
const LEAFLET_URL_SET = new Set(LEAFLET_ASSETS);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      // 核心頁面優先快取；圖示與外部 CDN 改用 allSettled，避免單檔失敗導致整份 SW 無法安裝
      await cache.addAll(APP_PAGE_FILES);
      await Promise.allSettled(
        ICON_FILES.map((url) => cache.add(url))
      );
      await Promise.allSettled(
        LEAFLET_ASSETS.map(async (url) => {
          const resp = await fetch(new Request(url, { mode: 'cors' }));
          if (resp.ok) await cache.put(url, resp);
        })
      );
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((k) => k.startsWith('nav-v4-') && k !== CACHE_NAME)
          .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  // POST（算路、路況匹配、登入同步等）與非 GET 請求一律交給網路
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // 1) 同源 HTML 頁面／導航與 manifest.json：Network-First
  if (
    url.origin === self.location.origin &&
    (req.mode === 'navigate' || PAGE_URL_SET.has(url.href))
  ) {
    event.respondWith(
      fetch(req)
        .then((resp) => {
          if (resp && resp.ok) {
            const copy = resp.clone();
            const cacheKey = req.mode === 'navigate' ? scopeUrl('./index.html') : req;
            caches.open(CACHE_NAME)
              .then((cache) => cache.put(cacheKey, copy))
              .catch(() => {});
          }
          return resp;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME);
          return (
            (await cache.match(req)) ||
            (await cache.match(scopeUrl('./index.html'))) ||
            (await cache.match(scopeUrl('./')))
          );
        })
    );
    return;
  }

  // 2) 圖示與固定版本 Leaflet 1.9.4：Cache-First
  if (ICON_URL_SET.has(url.href) || LEAFLET_URL_SET.has(url.href)) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((resp) => {
          if (resp && resp.ok) {
            const copy = resp.clone();
            caches.open(CACHE_NAME)
              .then((cache) => cache.put(req, copy))
              .catch(() => {});
          }
          return resp;
        });
      })
    );
    return;
  }

  // 3) 其餘請求（OSM 圖磚、TDX/HERE/1968、OSRM、GraphHopper、天氣、帳號 API）一律直接走網路
});
