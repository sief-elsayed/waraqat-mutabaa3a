'use strict';

/* «ماذا استفدت من المحاضرة»: يوم الجمعة، والباب اللي بيفتح بعد العشاء ويقفل آخر السبت. */

const test = require('node:test');
const assert = require('node:assert');
const L = require('../src/lecture');

const ISHA = '2026-12-25T16:30:00.000Z'; // العشاء يوم الجمعة ٢٥ ديسمبر ٢٠٢٦ (توقيت القاهرة)
const FRI = '2026-12-25';
const SAT = '2026-12-26';

test('الجمعة بتاعة المحاضرة: الجمعة نفسها، والسبت اللي بعدها، والأيام اللي قبلها', () => {
  assert.strictEqual(L.fridayOf(FRI), FRI, 'الجمعة نفسها');
  assert.strictEqual(L.fridayOf(SAT), FRI, 'السبت بيرجع للجمعة اللي فاتت');
  assert.strictEqual(L.fridayOf('2026-12-27'), '2027-01-01', 'الأحد بيرجع للجمعة الجاية');
  assert.strictEqual(L.fridayOf('2026-12-30'), '2027-01-01', 'وسط الأسبوع بيرجع للجمعة الجاية');
  assert.strictEqual(L.fridayOf('2027-01-01'), '2027-01-01', 'الجمعة الجاية نفسها');
});

test('الباب: مقفول قبل الجمعة، ومستني قبل العشاء، ومفتوح من العشاء لآخر السبت', () => {
  const before = L.windowState({ today: '2026-12-24', friday: FRI, now: new Date('2026-12-24T10:00:00Z'), ishaTs: ISHA });
  assert.strictEqual(before.state, 'before');
  assert.strictEqual(before.open, false);

  const waiting = L.windowState({ today: FRI, friday: FRI, now: new Date('2026-12-25T16:00:00Z'), ishaTs: ISHA });
  assert.strictEqual(waiting.state, 'waiting');
  assert.strictEqual(waiting.open, false, 'قبل العشاء بساعة لسه مقفول');

  const justOpened = L.windowState({ today: FRI, friday: FRI, now: new Date(ISHA), ishaTs: ISHA });
  assert.strictEqual(justOpened.state, 'open', 'أول ما يدخل وقت العشاء بيفتح');
  assert.strictEqual(justOpened.open, true);

  const saturdayMorning = L.windowState({ today: SAT, friday: FRI, now: new Date('2026-12-26T06:00:00Z'), ishaTs: ISHA });
  assert.strictEqual(saturdayMorning.state, 'open', 'السبت الصبح لسه بيكتب');
  assert.strictEqual(saturdayMorning.closes_on, SAT);

  const sunday = L.windowState({ today: '2026-12-27', friday: FRI, now: new Date('2026-12-27T06:00:00Z'), ishaTs: ISHA });
  assert.strictEqual(sunday.state, 'closed', 'الأحد خلاص اتقفل');
  assert.strictEqual(sunday.open, false);
});

test('الباب بيتفتح على وقت العشاء المحسوب، مش على ساعة ثابتة', () => {
  // عشاء متأخر نص ساعة: نفس اللحظة اللي كانت مقفولة بقت مفتوحة
  const late = '2026-12-25T17:00:00.000Z';
  const at = new Date('2026-12-25T16:40:00Z');
  assert.strictEqual(L.windowState({ today: FRI, friday: FRI, now: at, ishaTs: ISHA }).open, true);
  assert.strictEqual(L.windowState({ today: FRI, friday: FRI, now: at, ishaTs: late }).open, false);
});

test('تنضيف النص: فاضي وطويل أوي بيترفضوا، والمسافات بتتشال', () => {
  assert.strictEqual(L.cleanBody('   ').ok, false);
  assert.strictEqual(L.cleanBody('ab').ok, false);
  assert.strictEqual(L.cleanBody('x'.repeat(L.MAX_LEN + 1)).ok, false);
  const good = L.cleanBody('  استفدت إن الوقت أمانة  ');
  assert.strictEqual(good.ok, true);
  assert.strictEqual(good.body, 'استفدت إن الوقت أمانة');
});

test('الجدول والمسارات موجودة', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const root = path.join(__dirname, '..');
  const schema = fs.readFileSync(path.join(root, 'src', 'db', 'index.js'), 'utf8');
  const api = fs.readFileSync(path.join(root, 'src', 'api.js'), 'utf8');
  assert.ok(schema.includes('CREATE TABLE IF NOT EXISTS lecture_benefits'), 'جدول المداخلات لازم يكون في الشكل');
  assert.ok(/UNIQUE \(student_id, week_day\)/.test(schema), 'مداخلة واحدة للطالب في الأسبوع');
  assert.ok(api.includes("router.get('/lecture'"), 'مسار القراءة');
  assert.ok(api.includes("router.post('/lecture'"), 'مسار الكتابة');
  assert.ok(api.includes("router.delete('/lecture/:id'"), 'مسار المسح');
});
