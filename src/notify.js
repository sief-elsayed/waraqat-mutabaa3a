'use strict';

/**
 * تنبيهات الويب (Web Push): الفجر والعشاء.
 *
 * الفكرة:
 *  - كل جهاز بيسجّل اشتراك (endpoint + مفاتيح) في push_subscriptions.
 *  - السيرفر بيحسب مواقيت الفجر والعشاء من إعدادات كل مستخدم (src/prayer.js).
 *  - tick() بتشتغل: بتاخد كل اللي «استحق» من آخر تشغيل ناجح لحد دلوقتي،
 *    وتبعت اللي لسه في وقته، وتسجّل علامة (notify_log) لكل (مستخدم، صلاة، يوم)
 *    عشان مفيش إرسال مكرر لو اتشغلت مرتين أو الكرون اتأخر.
 *
 * ليه watermark مش «الدقيقة الحالية»: الكرون الخارجي (GitHub Actions) بيتأخر
 * وساعات بيتلغي، والسيرفر على الخطة المجانية بينام. فالـtick بتسأل «إيه اللي
 * فاتني؟» مش «إيه اللي دلوقتي بالظبط؟» — مع سقف زمني عشان ما يتنزّلش أسبوع
 * تنبيهات قديمة مرة واحدة.
 */

const crypto = require('crypto');
const webpush = require('web-push');
const { db } = require('./db');
const D = require('./domain');
const DAILY = require('./daily');
const { prayerTimesUtc } = require('./prayer');

const DEFAULT_LOCATION = { lat: 30.0444, lng: 31.2357, city: 'القاهرة' };
const SUBJECT = process.env.VAPID_SUBJECT || 'https://waraqat-mutabaa3a.onrender.com';

// تنبيه لصلاة فاتت أكتر من كده مالوش لازمة — بنسيبه بدل ما نزعّج بيه
const STALE_MINUTES = 45;
// سقف التعويض: مهما غاب السيرفر، مفيش أكتر من كده (الفجر والعشاء بينهم ~13 ساعة)
const MAX_CATCHUP_MINUTES = 180;

let sender = (sub, payload, opts) => webpush.sendNotification(sub, payload, opts);
let vapidCache = null;
let vapidPromise = null;
let running = false;
let lastAttempt = 0;

/* --------------------------------------------------------------- meta */

async function getMeta(key) {
  const row = await db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
  return row ? row.value : null;
}

async function setMeta(key, value) {
  await db.prepare(
    `INSERT INTO meta (key, value) VALUES (?,?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value`
  ).run(key, String(value));
}

/* -------------------------------------------------------------- VAPID */

/** مفاتيح VAPID: من env لو موجودة، وإلا بتتولد مرة وتتخزن في meta */
async function ensureVapid() {
  if (vapidCache) return vapidCache;
  if (!vapidPromise) {
    vapidPromise = (async () => {
      let pub = process.env.VAPID_PUBLIC_KEY || (await getMeta('vapid_public'));
      let priv = process.env.VAPID_PRIVATE_KEY || (await getMeta('vapid_private'));
      if (!pub || !priv) {
        const keys = webpush.generateVAPIDKeys();
        pub = keys.publicKey;
        priv = keys.privateKey;
        await setMeta('vapid_public', pub);
        await setMeta('vapid_private', priv);
        console.log('[push] VAPID keys generated and saved in meta');
      }
      webpush.setVapidDetails(SUBJECT, pub, priv);
      vapidCache = { publicKey: pub };
      return vapidCache;
    })().catch((e) => {
      vapidPromise = null;
      throw e;
    });
  }
  return vapidPromise;
}

/** توكن الكرون: من env لو موجود، وإلا بيتولد ويتخزن في meta */
async function cronToken() {
  if (process.env.CRON_TOKEN) return process.env.CRON_TOKEN;
  let t = await getMeta('cron_token');
  if (!t) {
    t = crypto.randomBytes(24).toString('hex');
    await setMeta('cron_token', t);
  }
  return t;
}

/* ------------------------------------------------------------ الرسايل */

function dayStrAt(now) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: D.TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** نص التنبيه. بيرجّع null لو مفيش داعي للتنبيه (مثلًا ورقة اليوم متسجلة) */
async function buildMessage(user, kind, day) {
  if (kind === 'fajr') {
    const dhikr = DAILY.adhkarFor(day);
    const morning = DAILY.MORNING_ADHKAR;
    return {
      title: 'الفجر — أذكار الصباح',
      body: `«${dhikr.text}» (${dhikr.src})\nأذكار الصباح: ${morning.text}\n${DAILY.motivationFor(day)}`,
      tag: `fajr-${day}`,
      url: '/',
      kind,
      day,
    };
  }

  // العشاء: تذكير بملء ورقة اليوم — ولو الورقة متسجلة مفيش تنبيه
  const sheet = await db.prepare('SELECT id FROM sheets WHERE student_id = ? AND day = ?').get(user.id, day);
  if (sheet) return null;
  return {
    title: 'ورقة النهارده لسه فاضية',
    body: 'لسه ما سجلتش ورقة النهارده. دقيقة واحدة وتخلّص — أحسن ما اليوم يتراكم عليك.',
    tag: `isha-${day}`,
    url: '/#sheet',
    kind,
    day,
  };
}

/** بيبعت لمجموعة أجهزة، وبيرجّع عدد اللي نجح وفشل */
async function sendToSubs(subs, msg) {
  const payload = JSON.stringify(msg);
  let ok = 0;
  let failed = 0;
  for (const sub of subs) {
    try {
      await sender(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        payload,
        { TTL: 3600, urgency: 'normal' }
      );
      ok++;
      await db.prepare("UPDATE push_subscriptions SET last_seen_at = datetime('now') WHERE id = ?").run(sub.id);
    } catch (e) {
      failed++;
      const code = e && e.statusCode;
      if (code === 404 || code === 410) {
        // الاشتراك ميت (التطبيق اتشال أو المتصفح غيّر الاشتراك)
        await db.prepare('UPDATE push_subscriptions SET active = 0 WHERE id = ?').run(sub.id);
      } else {
        console.error('[push] send failed', sub.id, code || '', (e && e.message) || '');
      }
    }
  }
  return { ok, failed };
}

/** يبعت رسالة مباشرة لأجهزة مستخدم — بيستخدمه زر «جرّب التنبيه» */
async function sendRaw(userId, msg) {
  const subs = await db.prepare('SELECT * FROM push_subscriptions WHERE user_id = ? AND active = 1').all(userId);
  if (!subs.length) return { devices: 0, ok: 0, failed: 0 };
  const res = await sendToSubs(subs, msg);
  return { devices: subs.length, ok: res.ok, failed: res.failed };
}

/* --------------------------------------------------------------- tick */

/**
 * تشغيل واحد: كل اللي استحق من آخر تشغيل ناجح لحد «now».
 * idempotent: watermark + notify_log، فالتشغيل المتكرر ما بيبعتش مرتين.
 */
async function tick(now = new Date()) {
  if (running) return { busy: true };
  running = true;
  try {
    await ensureVapid();
    const nowMs = now.getTime();
    const wmRaw = await getMeta('notify_watermark');
    const wmMs = wmRaw ? Date.parse(wmRaw) : NaN;
    const sinceMs = Math.max(
      Number.isFinite(wmMs) ? wmMs : nowMs - 60 * 60000,
      nowMs - MAX_CATCHUP_MINUTES * 60000
    );

    const out = {
      since: new Date(sinceMs).toISOString(),
      until: new Date(nowMs).toISOString(),
      sent: 0,
      skipped: 0,
      failed: 0,
      details: [],
    };

    const subs = await db.prepare('SELECT * FROM push_subscriptions WHERE active = 1').all();
    const byUser = new Map();
    for (const s of subs) {
      if (!byUser.has(s.user_id)) byUser.set(s.user_id, []);
      byUser.get(s.user_id).push(s);
    }

    const today = dayStrAt(now);
    const days = [D.addDays(today, -1), today];

    for (const [userId, list] of byUser) {
      const user = await db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
      if (!user || !user.active) continue;
      const st = await db.prepare('SELECT * FROM user_settings WHERE user_id = ?').get(userId);
      const lat = (st && st.lat) || DEFAULT_LOCATION.lat;
      const lng = (st && st.lng) || DEFAULT_LOCATION.lng;

      for (const day of days) {
        const times = prayerTimesUtc(day, lat, lng);
        for (const kind of ['fajr', 'isha']) {
          const at = times[kind].getTime();
          if (!(at > sinceMs && at <= nowMs)) continue;
          if (kind === 'isha' && !(user.role === 'student' || user.is_student)) continue;
          if (nowMs - at > STALE_MINUTES * 60000) {
            out.skipped++;
            out.details.push({ user: user.name, kind, day, why: 'stale' });
            continue;
          }
          const done = await db.prepare('SELECT id FROM notify_log WHERE user_id = ? AND kind = ? AND day = ?').get(userId, kind, day);
          if (done) {
            out.skipped++;
            out.details.push({ user: user.name, kind, day, why: 'already-sent' });
            continue;
          }
          const msg = await buildMessage(user, kind, day);
          if (!msg) {
            out.skipped++;
            out.details.push({ user: user.name, kind, day, why: 'sheet-already-saved' });
            continue;
          }
          const res = await sendToSubs(list, msg);
          if (res.ok > 0) {
            await db.prepare(
              `INSERT INTO notify_log (user_id, kind, day, sent_at, devices) VALUES (?,?,?,datetime('now'),?)
               ON CONFLICT (user_id, kind, day) DO NOTHING`
            ).run(userId, kind, day, res.ok);
            out.sent++;
          } else {
            out.failed++;
          }
          out.details.push({ user: user.name, kind, day, ok: res.ok, failed: res.failed });
        }
      }
    }

    await setMeta('notify_watermark', new Date(nowMs).toISOString());
    return out;
  } finally {
    running = false;
  }
}

/**
 * التقاط الفرص: بتتنادى مع أي طلب داخل للسيرفر ومع البوت.
 * مخنوقة بدقيقة واحدة عشان ما تبقاش tick مع كل طلب.
 */
async function maybeCatchUp() {
  if (running) return;
  const now = Date.now();
  if (now - lastAttempt < 60000) return;
  lastAttempt = now;
  try {
    await tick(new Date());
  } catch (e) {
    console.error('[notify] catch-up failed:', (e && e.message) || e);
  }
}

/* ------------------------------------------------------------- الحالة */

async function status() {
  const wm = await getMeta('notify_watermark');
  const subs = await db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE active = 1').get();
  const users = await db.prepare('SELECT COUNT(DISTINCT user_id) AS n FROM push_subscriptions WHERE active = 1').get();
  const recent = await db.prepare('SELECT kind, day, sent_at, devices FROM notify_log ORDER BY id DESC LIMIT 10').all();
  return {
    watermark: wm,
    subscriptions: Number(subs ? subs.n : 0),
    users: Number(users ? users.n : 0),
    recent: recent.map((r) => ({ kind: r.kind, day: r.day, sent_at: r.sent_at, devices: r.devices })),
  };
}

/** للاختبار المحلي بس: نستبدل شبكة الإرسال */
function __setSender(fn) {
  sender = fn || ((sub, payload, opts) => webpush.sendNotification(sub, payload, opts));
}

module.exports = {
  ensureVapid,
  cronToken,
  tick,
  maybeCatchUp,
  status,
  buildMessage,
  sendRaw,
  STALE_MINUTES,
  MAX_CATCHUP_MINUTES,
  __setSender,
};
