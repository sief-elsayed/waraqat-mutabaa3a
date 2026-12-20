'use strict';

/**
 * ساعات النوم بتتسجل للمتابعة بس ومش عليها نقاط.
 * النقاط = بنود الورقة + المذاكرة، وأقصى اليوم 148 (بعد إضافة صلاة الضحى).
 * الأوراق القديمة اللي اتسجلت والنوم كان بيدّي نقاط بتفضل زي ما هي — مفيش إعادة كتابة.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const D = require('../src/domain');

const ROOT = path.join(__dirname, '..');

function tmpDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waraqat-sleep-'));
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

test('sleep does not score: computeSheet ignores it and the maximum is 148', () => {
  const items = ['salah_fajr', 'adhkar_morning', 'sunan_witr'];
  const a = D.computeSheet(items, 6, 0);
  const b = D.computeSheet(items, 6, 5);
  const c = D.computeSheet(items, 6, 9);
  assert.equal(a.points, b.points);
  assert.equal(a.points, c.points);
  assert.equal(a.points, 10 + 4 + 3 + 20, 'الفجر + ذكر + سنة + مذاكرة ٦ ساعات');
  assert.equal(D.MAX_POINTS, 148);
  assert.equal(D.configPayload().maxPoints, 148);
  // أقصى الورقة بالبنود كلها + المذاكرة
  assert.equal(D.computeSheet([...D.ITEM_KEYS], 6, 0).points, 148);
});

test('sleep hours are stored but add no points, and old scores stay as they are', async (t) => {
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
  const baseRev = sheet.json.sheet ? Number(sheet.json.sheet.rev || 0) : null;

  const save = (sleep, rev) => api.post('/api/sheet', {
    items: ['adhkar_morning'],
    study_hours: 6,
    sleep_hours: sleep,
    student_id: studentId,
    date,
    base_rev: rev,
  });

  let r = await save(0, baseRev);
  assert.equal(r.status, 200, r.text.slice(0, 200));
  const noSleep = r.json.sheet.points;
  assert.equal(noSleep, 4 + 20, 'ذكر + مذاكرة ٦ ساعات');
  assert.equal(r.json.sheet.sleep_hours, 0);

  r = await save(9, r.json.sheet.rev);
  assert.equal(r.status, 200);
  assert.equal(r.json.sheet.points, noSleep, 'النوم مش بيزوّد نقاط');
  assert.equal(r.json.sheet.sleep_hours, 9, 'الساعات نفسها بتتسجل');

  // ورقة قديمة محفوظة بنقاط فيها نقاط نوم: القراءة ما بتعيدش الحساب
  const raw = new Database(dbPath);
  raw.prepare('UPDATE sheets SET points = 155, sleep_hours = 8 WHERE student_id = ? AND day = ?').run(studentId, date);
  raw.close();
  const got = await api.get('/api/sheet?student_id=' + studentId + '&date=' + date);
  assert.equal(got.json.sheet.points, 155, 'النقاط المخزنة ما اتلمستش');
  assert.equal(got.json.sheet.sleep_hours, 8);

  // الحد الأقصى في إعدادات التطبيق
  const me = await api.get('/api/me');
  assert.equal(me.json.config.maxPoints, 148);
});
