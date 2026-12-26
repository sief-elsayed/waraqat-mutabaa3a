'use strict';

/* نصوص أذكار الصباح والمساء: بنتأكد إن الشاشة عندها نص كامل وتخريج لكل ذكر،
   وإن الملف محمّل في الصفحة وبيتخزن في الكاش مع باقي الهيكل. */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');

function loadAdhkar() {
  const code = fs.readFileSync(path.join(ROOT, 'public', 'adhkar-texts.js'), 'utf8');
  const sandbox = { self: {} };
  vm.runInNewContext(code, sandbox);
  return sandbox.self.ADHKAR_READ;
}

test('أذكار الصباح والمساء: العدد والنص والتخريج', () => {
  const d = loadAdhkar();
  assert.ok(d, 'ADHKAR_READ لازم يكون متعرّف');
  assert.strictEqual(d.morning.length, 23);
  assert.strictEqual(d.evening.length, 21);
  for (const set of ['morning', 'evening']) {
    const seen = new Set();
    for (const e of d[set]) {
      assert.ok(e.text && e.text.trim().length > 2, `${set}: نص فاضي`);
      assert.ok(e.count && e.count.trim(), `${set}: عدد المرات ناقص — ${e.text.slice(0, 30)}`);
      assert.ok(e.src && e.src.trim(), `${set}: التخريج ناقص — ${e.text.slice(0, 30)}`);
      const key = e.text + '|' + e.count;
      assert.ok(!seen.has(key), `${set}: ذكر مكرر بنفس العدد — ${e.text.slice(0, 30)}`);
      seen.add(key);
    }
  }
});

test('أذكار المساء مكتوبة بصيغة المساء', () => {
  const d = loadAdhkar();
  for (const e of d.evening) {
    assert.ok(!e.text.startsWith('أصبحنا'), `نص صباحي في المساء: ${e.text.slice(0, 30)}`);
    assert.ok(!e.text.includes('هذا اليوم'), `«هذا اليوم» في أذكار المساء: ${e.text.slice(0, 30)}`);
  }
  const morning = d.morning.map((e) => e.text).join(' ');
  assert.ok(morning.includes('أصبحنا'), 'أذكار الصباح لازم فيها صيغة أصبحنا');
});

test('شاشة الأذكار متوصّلة: سكربت في الصفحة وكاش جديد', () => {
  const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'public', 'sw.js'), 'utf8');
  const version = Number((sw.match(/const VERSION = (\d+);/) || [])[1]);
  assert.ok(version > 0, 'VERSION مش موجود في sw.js');
  assert.ok(html.includes(`/adhkar-texts.js?v=${version}`), 'index.html لازم يحمّل adhkar-texts بالنسخة الحالية');
  assert.ok(html.includes(`/app.js?v=${version}`), 'index.html لازم يستخدم نفس رقم النسخة');
  assert.ok(sw.includes("'/adhkar-texts.js?v=' + VERSION"), 'الملف لازم يكون في SHELL بتاع الكاش');
  const app = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
  assert.ok(app.includes("view === 'adhkar'"), 'لازم يكون فيه توجيه لشاشة الأذكار');
});
