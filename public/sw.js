'use strict';

/*
 * Service worker — بيخزّن هيكل التطبيق بس (HTML/CSS/JS/الشعار) عشان يفتح من غير نت.
 * ممنوع يخزّن أي حاجة من /api/ — عشان محدش يشوف علامات أو تقارير قديمة.
 *
 * استراتيجية الهيكل: الشبكة الأول والكاش احتياطي. التطبيق محتاج نت لبياناته
 * أصلًا، فالشبكة الأول ما بتكلفش حاجة، وبتشيل نافذة «الكود القديم» اللي كانت
 * بتخلي المستخدم يحتاج تحميلين عشان يشوف أي تعديل.
 */

// رقم النسخة مرة واحدة: منه بيتكوّن اسم الكاش و?v= بتاع الملفات،
// عشان الاتنين ما يختلفوش أبدًا (كان ?v=v8 مرة).
const VERSION = 15;
const CACHE = 'waraqat-shell-v' + VERSION;

// ملفات الهيكل اللي بتتغير مع كل نشر — دي اللي بتتاخد من الشبكة الأول
const NETWORK_FIRST = [
  '/',
  '/index.html',
  '/app.js',
  '/styles.css',
  '/daily-lines.js',
  '/adhkar-texts.js',
  '/learn-ui.js',
  '/manifest.json',
  '/logo.svg',
];

const SHELL = [
  '/',
  '/index.html',
  '/styles.css?v=' + VERSION,
  '/daily-lines.js?v=' + VERSION,
  '/adhkar-texts.js?v=' + VERSION,
  '/app.js?v=' + VERSION,
  '/learn-ui.js?v=' + VERSION,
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
      // النسخة الجديدة تاخد مكان القديمة على طول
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

/* ---------------------------------------------- التنبيهات (Web Push) */

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (_) {
    data = { body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'ورقة المتابعة';
  const options = {
    body: data.body || '',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    dir: 'rtl',
    lang: 'ar',
    tag: data.tag || 'waraqat',
    data: { url: data.url || '/' },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of all) {
        if ('focus' in client) {
          await client.focus();
          if ('navigate' in client) {
            try { await client.navigate(target); } catch (_) {}
          }
          return;
        }
      }
      if (self.clients.openWindow) await self.clients.openWindow(target);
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

  // التنقل بين الصفحات والهيكل: نجرب الشبكة الأول، ولو فشلت نرجّع المخزّن
  const isShell = req.mode === 'navigate' || NETWORK_FIRST.includes(url.pathname);
  if (isShell) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        try {
          // no-cache: تروح للسيرفر وتتفقّد الـETag بدل ما تاخد نسخة قديمة من كاش المتصفح
          const res = await fetch(req, { cache: 'no-cache' });
          if (res && res.ok && res.type === 'basic') cache.put(req, res.clone()).catch(() => {});
          return res;
        } catch (_) {
          const hit = await cache.match(req);
          if (hit) return hit;
          const shell = await cache.match('/index.html');
          return shell || Response.error();
        }
      })()
    );
    return;
  }

  // باقي الملفات الثابتة (أيقونات): الكاش الأول وبعدها الشبكة
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(req);
      if (hit) return hit;
      try {
        const res = await fetch(req);
        if (res && res.ok && res.type === 'basic') cache.put(req, res.clone()).catch(() => {});
        return res;
      } catch (_) {
        return Response.error();
      }
    })()
  );
});
