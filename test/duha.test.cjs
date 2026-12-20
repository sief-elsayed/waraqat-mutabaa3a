'use strict';

/**
 * صلاة الضحى بند جديد في قسم السنن (٣ نقاط زي باقي السنن).
 * الورقة بقت ٢٥ بند وأقصى مجموع ١٤٨، والأوراق القديمة محفوظة نقاطها ونسبتها زي ما هي.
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waraqat-duha-'));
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

test('صلاة الضحى: بند في السنن بثلاث نقاط', () => {
  const sunan = D.SECTIONS.find((s) => s.key === 'sunan');
  const idx = sunan.items.findIndex((i) => i.key === 'sunan_duha');
  assert.ok(idx >= 0, 'البند موجود في السنن');
  assert.equal(sunan.items[idx].label, 'صلاة الضحى');
  assert.equal(sunan.items[idx - 1].key, 'sunan_fajr_2', 'مكانه بعد سنة الفجر');
  assert.equal(sunan.items.length, 8);
  assert.equal(sunan.weight, 3);
  assert.equal(D.TOTAL_ITEMS, 25);
  assert.equal(D.MAX_POINTS, 148);
  assert.equal(D.computeSheet(['sunan_duha'], 0).points, 3);
  assert.equal(D.computeSheet([...D.ITEM_KEYS], 6).points, 148);
  assert.equal(D.configPayload().totalItems, 25);
});

test('صلاة الضحى: بتتحفظ في الورقة وبتزيد ٣ نقاط، والورقة القديمة ما بتتغيرش', async (t) => {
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

  let r = await api.post('/api/sheet', {
    items: ['adhkar_morning'],
    study_hours: 6,
    sleep_hours: 8,
    student_id: studentId,
    date,
    base_rev: baseRev,
  });
  assert.equal(r.status, 200, r.text.slice(0, 200));
  const without = r.json.sheet.points;

  r = await api.post('/api/sheet', {
    items: ['adhkar_morning', 'sunan_duha'],
    study_hours: 6,
    sleep_hours: 8,
    student_id: studentId,
    date,
    base_rev: r.json.sheet.rev,
  });
  assert.equal(r.status, 200, r.text.slice(0, 200));
  assert.equal(r.json.sheet.points, without + 3, 'الضحى ٣ نقاط');
  assert.ok(r.json.sheet.items.includes('sunan_duha'));
  assert.equal(r.json.sheet.completion, Math.round((2 / 25) * 100), 'النسبة على ٢٥ بند');

  // ورقة قديمة (٢٤ بند) محفوظة: القراءة ما بتعيدش الحساب
  const raw = new Database(dbPath);
  raw.prepare('UPDATE sheets SET points = 130, completion = 83 WHERE student_id = ? AND day = ?').run(studentId, date);
  raw.close();
  const got = await api.get('/api/sheet?student_id=' + studentId + '&date=' + date);
  assert.equal(got.json.sheet.points, 130);
  assert.equal(got.json.sheet.completion, 83);
});
