'use strict';

const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');

const { db, bootstrap, ENGINE } = require('./src/db');
const { seed, ensureSubjects } = require('./src/seed');
const { router } = require('./src/api');
const notify = require('./src/notify');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '256kb' }));
app.use(cookieParser());

// فحص صحة حقيقي: بيلمس الداتابيز فعليًا
app.get('/healthz', async (req, res) => {
  try {
    await db.health();
    const row = await db.get('SELECT COUNT(*) AS n FROM users');
    res.json({ ok: true, engine: ENGINE, users: Number(row ? row.n : 0) });
  } catch (e) {
    res.status(503).json({ ok: false, engine: ENGINE, error: 'database unreachable' });
  }
});

// التقاط أي تنبيه فات: السيرفر على خطة مجانية بينام، فأول ما حد يفتح
// التطبيق (أو الكرون يقرع) بنشوف إيه اللي استحق وإحنا نايمين.
// مخنوقة جوّه maybeCatchUp (مرة في الدقيقة بالكتير).
app.use((req, res, next) => {
  notify.maybeCatchUp().catch(() => {});
  next();
});

app.use('/api', router);
// الملفات الثابتة: no-cache + ETag — إعادة التحقق رخيصة (304)، ومفيش نسخة
// قديمة محفوظة في كاش المتصفح لمدة ساعة بعد أي نشر.
const PUBLIC_DIR = path.join(__dirname, 'public');
app.use(
  express.static(PUBLIC_DIR, {
    etag: true,
    lastModified: true,
    maxAge: 0,
    extensions: ['html'],
    setHeaders(res) {
      res.setHeader('Cache-Control', 'no-cache');
    },
  })
);

// أي مسار تاني بيرجع الواجهة (صفحة واحدة)
app.use((req, res, next) => {
  if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error('[error]', err && err.message);
  if (res.headersSent) return;
  res.status(500).json({ error: 'حصل خطأ في السيرفر، جرب تاني.' });
});

async function start() {
  // إنشاء الجداول آمن على كل تشغيل (idempotent) — مطلوب على الاستضافات اللي بتصحى من النوم
  await bootstrap();
  await ensureSubjects();
  if (process.env.SEED !== '0') {
    const result = await seed();
    if (result.seeded) console.log('[seed] demo data created');
  }

  const server = app.listen(PORT, HOST, () => {
    console.log(`ورقة المتابعة شغالة على http://${HOST}:${PORT} (db: ${ENGINE})`);
  });

  // فحص تنبيهات عند البوت + كل دقيقة طول ما العملية صاحية
  notify.ensureVapid().catch((e) => console.error('[push] vapid:', e && e.message));
  notify.maybeCatchUp().catch(() => {});
  const notifyTimer = setInterval(() => {
    notify.maybeCatchUp().catch(() => {});
  }, 60000);
  notifyTimer.unref();

  const shutdown = async () => {
    server.close(async () => {
      try {
        await db.close();
      } catch (_) {}
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

start().catch((e) => {
  console.error('[boot] failed:', e && e.message);
  process.exit(1);
});
