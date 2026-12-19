'use strict';

/**
 * علامات الصلاة في ورقة المتابعة: م / ب / X.
 *
 * النقاط زي ما هي: «م» بس هي اللي بتعلّم البند وتاخد نقاطه (10)،
 * و«ب» و«X» بيتسجلوا من غير نقاط. والورقة القديمة اللي ملهاش علامات
 * بندها المعلّم بيتقري «في المسجد» — من غير ما يتغير أي حساب.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');

const ROOT = path.join(__dirname, '..');

function tmpDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waraqat-salah-'));
  return { dir, dbPath: path.join(dir, 'mutaaba3a.db') };
}

async function startServer(dbPath) {
  const port = 3600 + Math.floor(Math.random() * 300);
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DB_PATH: dbPath, DATABASE_URL: '', PG_MEM: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (child.exitCode != null) throw new Error(`server exited early:\n${log}`);
    try {
      const r = await fetch(base + '/healthz');
      if (r.ok) return { base, child, log: () => log };
    } catch (_) { /* لسه بيقوم */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  child.kill('SIGKILL');
  throw new Error(`server did not start:\n${log}`);
}

function client(base) {
  let sid = null;
  const call = async (method, p, body) => {
    const r = await fetch(base + p, {
      method,
      headers: { 'Content-Type': 'application/json', ...(sid ? { Cookie: 'sid=' + sid } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await r.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (_) { json = null; }
    return { status: r.status, json, text, headers: r.headers };
  };
  return {
    get: (p) => call('GET', p),
    post: (p, body) => call('POST', p, body),
    login: async (code) => {
      const r = await call('POST', '/api/login', { code });
      assert.equal(r.status, 200, 'login ' + code);
      sid = /sid=([^;]+)/.exec(r.headers.getSetCookie().join(';'))[1];
      return r.json;
    },
  };
}

const base = { items: ['adhkar_morning', 'sunan_witr'], study_hours: 5, sleep_hours: 7 };

test('sheet prayer marks: م / ب / X recorded, points stay mosque-only', async (t) => {
  const { dir, dbPath } = tmpDb();
  const srv = await startServer(dbPath);
  t.after(() => {
    srv.child.kill('SIGKILL');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const api = client(srv.base);
  await api.login('LEAD-G2A');
  const sheet = await api.get('/api/sheet');
  assert.equal(sheet.status, 200);
  const studentId = sheet.json.student.id;
  const date = sheet.json.today;

  // ورقة من غير أي صلاة: 10 نقاط من الأذكار/السنن + 17 للمذاكرة + 10 للنوم
  const startRev = sheet.json.sheet ? Number(sheet.json.sheet.rev || 0) : null;
  let r = await api.post('/api/sheet', { ...base, student_id: studentId, date, base_rev: startRev });
  assert.equal(r.status, 200, r.text.slice(0, 200));
  const basePoints = r.json.sheet.points;
  assert.deepEqual(r.json.sheet.prayer_marks, {}, 'مفيش علامات لسه');

  // م للفجر، ب للظهر، X للعصر
  r = await api.post('/api/sheet', {
    ...base,
    student_id: studentId,
    date,
    base_rev: r.json.sheet.rev,
    marks: { salah_fajr: 'mosque', salah_dhuhr: 'home', salah_asr: 'missed' },
  });
  assert.equal(r.status, 200, r.text.slice(0, 200));
  let saved = r.json.sheet;
  assert.deepEqual(saved.prayer_marks, { salah_fajr: 'mosque', salah_dhuhr: 'home', salah_asr: 'missed' });
  assert.deepEqual(saved.items.filter((k) => k.startsWith('salah_')), ['salah_fajr'], '«م» بس هي اللي بتعلّم البند');
  assert.equal(saved.points, basePoints + 10, '«ب» و«X» مش بياخدوا نقاط');

  // إعادة القراءة بترجع نفس العلامات
  const again = await api.get('/api/sheet?student_id=' + studentId + '&date=' + date);
  assert.deepEqual(again.json.sheet.prayer_marks, saved.prayer_marks);
  assert.equal(again.json.sheet.points, basePoints + 10);

  // تحويل «ب» لـ«م» بيضيف نقاط البند، ومسح العلامة بيشيلها
  r = await api.post('/api/sheet', {
    ...base,
    student_id: studentId,
    date,
    base_rev: saved.rev,
    marks: { salah_fajr: 'mosque', salah_dhuhr: 'mosque', salah_asr: 'missed' },
  });
  assert.equal(r.json.sheet.points, basePoints + 20);
  r = await api.post('/api/sheet', {
    ...base,
    student_id: studentId,
    date,
    base_rev: r.json.sheet.rev,
    marks: { salah_fajr: 'mosque', salah_asr: 'missed' },
  });
  assert.equal(r.json.sheet.points, basePoints + 10);
  assert.equal(r.json.sheet.prayer_marks.salah_dhuhr, undefined);

  // علامة غير معروفة مرفوضة
  r = await api.post('/api/sheet', { ...base, student_id: studentId, date, marks: { salah_fajr: 'travel' } });
  assert.equal(r.status, 400);

  // عميل قديم (بنود من غير marks): البند المعلّم بيتسجل «في المسجد» ويفضل بنقاطه
  r = await api.post('/api/sheet', {
    ...base,
    student_id: studentId,
    date,
    base_rev: (await api.get('/api/sheet?student_id=' + studentId + '&date=' + date)).json.sheet.rev,
    items: [...base.items, 'salah_isha'],
  });
  assert.equal(r.status, 200, r.text.slice(0, 200));
  assert.equal(r.json.sheet.prayer_marks.salah_isha, 'mosque');
  assert.ok(r.json.sheet.items.includes('salah_isha'));
  // العميل القديم بيبعت البنود كاملة، فالفجر اللي مش في القايمة بيرجع من غير علامة
  assert.equal(r.json.sheet.prayer_marks.salah_fajr, undefined);
  assert.equal(r.json.sheet.points, basePoints + 10, 'العشاء بس');

  // تعارض: حد تاني عدّل الورقة — «سيب تعديلي» (force) لازم يطبّق العلامات
  const cur = await api.get('/api/sheet?student_id=' + studentId + '&date=' + date);
  r = await api.post('/api/sheet', { ...base, student_id: studentId, date, base_rev: cur.json.sheet.rev + 5, marks: { salah_maghrib: 'home' } });
  assert.equal(r.status, 409, 'تعارض زي الأول');
  r = await api.post('/api/sheet', { ...base, student_id: studentId, date, base_rev: cur.json.sheet.rev + 5, force: true, marks: { salah_maghrib: 'home' } });
  assert.equal(r.status, 200, r.text.slice(0, 200));
  assert.deepEqual(r.json.sheet.prayer_marks, { salah_maghrib: 'home' });
  assert.equal(r.json.sheet.points, basePoints, '«ب» من غير نقاط');
});

test('sheet prayer marks: student marks his own sheet', async (t) => {
  const { dir, dbPath } = tmpDb();
  const srv = await startServer(dbPath);
  t.after(() => {
    srv.child.kill('SIGKILL');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const api = client(srv.base);
  await api.login('STU-YOUSSEF');
  const sheet = await api.get('/api/sheet');
  assert.equal(sheet.status, 200);
  const date = sheet.json.today;

  const r = await api.post('/api/sheet', {
    items: ['adhkar_morning'],
    marks: { salah_fajr: 'mosque', salah_dhuhr: 'home' },
    study_hours: 3,
    sleep_hours: 6,
    date,
    base_rev: sheet.json.sheet ? Number(sheet.json.sheet.rev || 0) : null,
  });
  assert.equal(r.status, 200, r.text.slice(0, 200));
  assert.deepEqual(r.json.sheet.prayer_marks, { salah_fajr: 'mosque', salah_dhuhr: 'home' });
  assert.deepEqual(r.json.sheet.items.filter((k) => k.startsWith('salah_')), ['salah_fajr']);
  assert.equal(r.json.sheet.points, 4 + 10 + 10 + 5, 'أذكار 4 + الفجر 10 + مذاكرة 3 ساعات 10 + نوم 6 ساعات 5');
});

test('sheet prayer marks: old sheets read as mosque and keep their points', async (t) => {
  const { dir, dbPath } = tmpDb();
  const srv = await startServer(dbPath);
  t.after(() => {
    srv.child.kill('SIGKILL');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const api = client(srv.base);
  await api.login('LEAD-G2A');
  const sheet = await api.get('/api/sheet');
  const studentId = sheet.json.student.id;
  const date = sheet.json.today;

  // ورقة قديمة مكتوبة قبل الميزة: items بس، من غير عمود العلامات
  const raw = new Database(dbPath);
  raw.prepare('UPDATE sheets SET items = ?, points = ? WHERE student_id = ? AND day = ?')
    .run(JSON.stringify(['salah_fajr', 'salah_isha', 'adhkar_morning']), 34, studentId, date);
  raw.close();

  const got = await api.get('/api/sheet?student_id=' + studentId + '&date=' + date);
  assert.equal(got.json.sheet.prayer_marks.salah_fajr, 'mosque');
  assert.equal(got.json.sheet.prayer_marks.salah_isha, 'mosque');
  assert.equal(got.json.sheet.prayer_marks.salah_dhuhr, undefined);
  assert.equal(got.json.sheet.points, 34, 'النقاط المخزنة ما اتلمستش');

  // حفظ من غير ما يلمس الصلاة: نفس البنود ونفس النقاط
  const r = await api.post('/api/sheet', {
    items: got.json.sheet.items,
    study_hours: got.json.sheet.study_hours,
    sleep_hours: got.json.sheet.sleep_hours,
    student_id: studentId,
    date,
    base_rev: got.json.sheet.rev,
  });
  assert.equal(r.status, 200, r.text.slice(0, 200));
  assert.deepEqual(r.json.sheet.items.sort(), ['adhkar_morning', 'salah_fajr', 'salah_isha']);
  assert.equal(r.json.sheet.prayer_marks.salah_fajr, 'mosque');
});
