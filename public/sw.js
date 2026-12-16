'use strict';

/*
 * Service worker — بيخزّن هيكل التطبيق بس (HTML/CSS/JS/الشعار) عشان يفتح من غير نت.
 * ممنوع يخزّن أي حاجة من /api/ — عشان محدش يشوف علامات أو تقارير قديمة.
 */

const CACHE = 'waraqat-shell-v3';

const SHELL = [
  '/',
  '/index.html',
  '/styles.css',
  '/app.js',
  '/learn-ui.js',
  '/logo.svg',
  '/manifest.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      // كل ملف لوحده: لو واحد فشل، الباقي يتخزن والتثبيت مايفشلش
      await Promise.all(
        SHELL.map((url) => cache.add(new Request(url, { cache: 'reload' })).catch(() => null))
      );
      await self.skipWaiting();
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // الـAPI ما بيتخزّن ولا بيترجع من الكاش أبدًا
  if (url.pathname.startsWith('/api/')) return;

  // التنقل بين الصفحات: نجرب الشبكة الأول، ولو مفيش نت نرجّع الهيكل المخزّن
  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          return await fetch(req);
        } catch (_) {
          const cache = await caches.open(CACHE);
          return (await cache.match('/index.html')) || (await cache.match('/')) || Response.error();
        }
      })()
    );
    return;
  }

  // الملفات الثابتة: الكاش الأول وبعدها الشبكة
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(req);
      if (hit) return hit;
      try {
        const res = await fetch(req);
        if (res && res.ok && res.type === 'basic') cache.put(req, res.clone());
        return res;
      } catch (_) {
        return Response.error();
      }
    })()
  );
});
