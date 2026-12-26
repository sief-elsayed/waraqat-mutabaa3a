'use strict';

/**
 * «ماذا استفدت من المحاضرة» — منطق الأسبوع والبوابة الزمنية (من غير داتابيز، عشان يتست).
 *
 * القاعدة:
 *  - المحاضرة يوم الجمعة.
 *  - الباب بيفتح أول ما يدخل وقت العشاء يوم الجمعة (وقت محسوب من src/prayer.js
 *    بنفس طريقة مواقيت التطبيق، مش ساعة ثابتة).
 *  - بيفضل مفتوح لحد آخر السبت، فاللي بينام بعد العشاء يقدر يكتب الصبح.
 *  - ده نفسه قاعدة «يوم الورقة أو اللي بعده» اللي في الورقة: الجمعة والسبت بس.
 */

const D = require('./domain');

const MIN_LEN = 3;
const MAX_LEN = 1000;

/**
 * الجمعة اللي الكلام عنها دلوقتي:
 *  - الجمعة نفسها → النهارده.
 *  - السبت → إمبارح (الجمعة اللي لسه عدّت).
 *  - من الأحد للخميس → الجمعة الجاية.
 */
function fridayOf(today) {
  const wd = D.parseDay(today).getUTCDay(); // 0=الأحد … 5=الجمعة … 6=السبت
  if (wd === 5) return today;
  if (wd === 6) return D.addDays(today, -1);
  return D.addDays(D.weekStartOf(today), 6);
}

/**
 * آخر محاضرة بابها اتفتح (اللي الكلام عنها دلوقتي):
 *  - الجمعة والسبت: محاضرة الأسبوع ده.
 *  - من الأحد للخميس: محاضرة الجمعة اللي فاتت (الجاية لسه ما فتحتش).
 */
function latestFriday(today) {
  const f = fridayOf(today);
  return f > today ? D.addDays(f, -7) : f;
}

/**
 * حالة الباب.
 * today/friday: تواريخ YYYY-MM-DD محلية، now: Date، ishaTs: وقت العشاء يوم الجمعة (ISO).
 * الحالة: before (لسه الجمعة ما جاتش) / waiting (الجمعة قبل العشاء) /
 *         open (مفتوح) / closed (خلص السبت).
 */
function windowState({ today, friday, now, ishaTs }) {
  const saturday = D.addDays(friday, 1);
  const isha = Date.parse(ishaTs || '');
  const nowMs = now instanceof Date ? now.getTime() : Number(now);

  let state;
  if (today < friday) state = 'before';
  else if (today === friday) state = Number.isFinite(isha) && nowMs >= isha ? 'open' : 'waiting';
  else if (today === saturday) state = 'open';
  else state = 'closed';

  return {
    friday,
    saturday,
    state,
    open: state === 'open',
    opens_at: ishaTs || null,
    closes_on: saturday,
  };
}

/**
 * كل أسابيع المحاضرة من أول أسبوع لآخر أسبوع، الأحدث الأول.
 * مفيش أي حد أقصى للعدد: الأسبوع اللي عدّ ما بيختفيش أبدًا.
 */
function weekList(fromDay, currentFriday) {
  const out = [];
  const start = fromDay && D.isValidDay(fromDay) ? fromDay : currentFriday;
  let day = currentFriday;
  let guard = 0;
  while (day >= start && guard++ < 5200) {
    out.push(day);
    day = D.addDays(day, -7);
  }
  if (!out.length) out.push(currentFriday);
  return out;
}

/** تنضيف النص اللي الطالب كتبه + التحقق من الطول. بيرجّع { ok, body, error }. */
function cleanBody(raw) {
  const body = String(raw == null ? '' : raw).replace(/\r\n/g, '\n').trim();
  if (body.length < MIN_LEN) return { ok: false, body, error: 'اكتب حاجة صغيرة على الأقل.' };
  if (body.length > MAX_LEN) return { ok: false, body, error: `الكلام طويل أوي (الحد ${MAX_LEN} حرف).` };
  return { ok: true, body, error: null };
}

module.exports = { fridayOf, latestFriday, windowState, weekList, cleanBody, MIN_LEN, MAX_LEN };
