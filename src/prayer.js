'use strict';

/**
 * حساب مواقيت الصلاة محليًا (بدون أي API خارجي).
 * معادلات PrayTimes. الافتراضي MWL، والعصر شافعي (factor=1) في الطريقتين.
 * بيرجّع أوقات UTC (ISO) ويسيب التحويل للتوقيت المحلي للواجهة/Intl.
 */

const D2R = Math.PI / 180;
const dsin = (d) => Math.sin(d * D2R);
const dcos = (d) => Math.cos(d * D2R);
const dtan = (d) => Math.tan(d * D2R);
const darcsin = (x) => Math.asin(Math.max(-1, Math.min(1, x))) / D2R;
const darccos = (x) => Math.acos(Math.max(-1, Math.min(1, x))) / D2R;
const darctan2 = (y, x) => Math.atan2(y, x) / D2R;
const darccot = (x) => Math.atan(1 / x) / D2R;
const fixAngle = (a) => {
  a -= 360 * Math.floor(a / 360);
  return a < 0 ? a + 360 : a;
};
const fixHour = (a) => {
  a -= 24 * Math.floor(a / 24);
  return a < 0 ? a + 24 : a;
};

function julian(y, m, d) {
  if (m <= 2) {
    y -= 1;
    m += 12;
  }
  const A = Math.floor(y / 100);
  const B = 2 - A + Math.floor(A / 4);
  return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + d + B - 1524.5;
}

function sunPosition(jd) {
  const D = jd - 2451545.0;
  const g = fixAngle(357.529 + 0.98560028 * D);
  const q = fixAngle(280.459 + 0.98564736 * D);
  const L = fixAngle(q + 1.915 * dsin(g) + 0.02 * dsin(2 * g));
  const e = 23.439 - 0.00000036 * D;
  const RA = darctan2(dcos(e) * dsin(L), dcos(L)) / 15;
  const eqt = q / 15 - fixHour(RA);
  const decl = darcsin(dsin(e) * dsin(L));
  return { declination: decl, equation: eqt };
}

const PRAYERS = [
  { key: 'fajr', label: 'الفجر' },
  { key: 'sunrise', label: 'الشروق' },
  { key: 'dhuhr', label: 'الظهر' },
  { key: 'asr', label: 'العصر' },
  { key: 'maghrib', label: 'المغرب' },
  { key: 'isha', label: 'العشاء' },
];

// الأوقات اللي بتتسجل كصلاة (الشروق مش صلاة)
const LOGGABLE = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];

const METHODS = Object.freeze({
  mwl: Object.freeze({ fajr: 18, isha: 17 }),
  // Egyptian General Authority of Survey parameters: https://praytimes.org/docs/methods
  egyptian: Object.freeze({ fajr: 19.5, isha: 17.5, roundToMinute: true }),
});
const ASR_FACTOR = 1; // شافعي
const RISE_SET_ANGLE = 0.833;

/**
 * @param {string} day YYYY-MM-DD
 * @returns {Object<string, Date>} أوقات UTC
 */
function prayerTimesUtc(day, lat, lng, method = METHODS.mwl) {
  const [y, m, d] = String(day).slice(0, 10).split('-').map(Number);
  const jd = julian(y, m, d) - lng / (15 * 24);

  // كل الحسابات بالساعات، والتحويل لكسر من اليوم بيحصل جوه sunPosition
  const noonAt = (hours) => fixHour(12 - sunPosition(jd + hours / 24).equation);

  const sunAngleTime = (angle, guessHours, ccw) => {
    let t = guessHours;
    for (let i = 0; i < 4; i++) {
      const decl = sunPosition(jd + t / 24).declination;
      const noon = noonAt(t);
      const cosH = (-dsin(angle) - dsin(decl) * dsin(lat)) / (dcos(decl) * dcos(lat));
      const ha = darccos(cosH) / 15;
      t = noon + (ccw ? -ha : ha);
    }
    return t;
  };

  const asrTime = (guessHours) => {
    let t = guessHours;
    for (let i = 0; i < 4; i++) {
      const decl = sunPosition(jd + t / 24).declination;
      const angle = -darccot(ASR_FACTOR + dtan(Math.abs(lat - decl)));
      t = sunAngleTime(angle, t, false);
    }
    return t;
  };

  const localHours = {
    fajr: sunAngleTime(method.fajr, 5, true),
    sunrise: sunAngleTime(RISE_SET_ANGLE, 6, true),
    dhuhr: noonAt(12),
    asr: asrTime(13),
    maghrib: sunAngleTime(RISE_SET_ANGLE, 18, false),
    isha: sunAngleTime(method.isha, 18, false),
  };

  const base = Date.UTC(y, m - 1, d);
  const out = {};
  for (const [k, h] of Object.entries(localHours)) {
    const ms = base + (h - lng / 15) * 3600 * 1000;
    // تقريب الطريقة المصرية للدقيقة، بحيث الوقت الظاهر والعد التنازلي يطابقوا بعض.
    out[k] = new Date(method.roundToMinute ? Math.round(ms / 60000) * 60000 : ms);
  }
  return out;
}

function fmt(ts, timeZone) {
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(ts);
}

/**
 * يرجّع جدول اليوم + الصلاة الجاية + العد التنازلي.
 */
function dayPrayers(day, lat, lng, timeZone, now = new Date(), method = METHODS.mwl) {
  const times = prayerTimesUtc(day, lat, lng, method);
  const list = PRAYERS.map((p) => ({
    key: p.key,
    label: p.label,
    ts: times[p.key].toISOString(),
    time: fmt(times[p.key], timeZone),
    loggable: LOGGABLE.includes(p.key),
  }));

  // الصلاة الجاية = أول وقت لصلاة (مش الشروق) بعد دلوقتي
  let next = null;
  for (const item of list) {
    if (!item.loggable) continue;
    if (times[item.key].getTime() > now.getTime()) {
      next = item;
      break;
    }
  }
  if (!next) {
    const tomorrow = new Date(Date.parse(day + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
    const t2 = prayerTimesUtc(tomorrow, lat, lng, method);
    next = { key: 'fajr', label: 'الفجر', ts: t2.fajr.toISOString(), time: fmt(t2.fajr, timeZone), loggable: true, tomorrow: true };
  }
  const currentKey = (() => {
    let cur = null;
    for (const item of list) {
      if (!item.loggable) continue;
      if (times[item.key].getTime() <= now.getTime()) cur = item.key;
    }
    return cur;
  })();

  return {
    date: day,
    times: list,
    next: { ...next, in_ms: Math.max(0, Date.parse(next.ts) - now.getTime()) },
    current: currentKey,
  };
}

module.exports = { prayerTimesUtc, dayPrayers, PRAYERS, LOGGABLE, METHODS };
