import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 3112;
const BASE = `http://127.0.0.1:${PORT}`;
const env = { ...process.env, PORT: String(PORT), SEED: '1', HOST: '127.0.0.1' };
delete env.DATABASE_URL;

const srv = spawn('node', ['server.js'], { cwd: '/workspace/waraqa', env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
srv.stdout.on('data', (d) => (log += d));
srv.stderr.on('data', (d) => (log += d));

async function waitUp() {
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(BASE + '/healthz');
      if (r.ok) return await r.json();
    } catch {}
    await sleep(250);
  }
  throw new Error('server did not start:\n' + log);
}

function jar() {
  const j = {};
  return {
    async req(path, opts = {}) {
      const headers = { ...(opts.headers || {}) };
      if (j.cookie) headers.cookie = j.cookie;
      if (opts.body) headers['content-type'] = 'application/json';
      const r = await fetch(BASE + path, {
        method: opts.method || (opts.body ? 'POST' : 'GET'),
        headers,
        body: opts.body ? JSON.stringify(opts.body) : undefined,
      });
      const set = r.headers.get('set-cookie');
      if (set) j.cookie = set.split(';')[0];
      let data = null;
      try { data = await r.json(); } catch {}
      return { status: r.status, data };
    },
  };
}

const out = {};
const brief = (r) => ({ status: r.status, error: r.data && r.data.error, keys: r.data && Object.keys(r.data) });

try {
  out.health = await waitUp();

  const leader = jar();
  out.loginLeader = brief(await leader.req('/api/login', { body: { code: 'LEAD-G2A' } }));
  const me = await leader.req('/api/me');
  const firstKey = me.data.config.sections[0].items[0].key;
  out.firstKey = firstKey;

  const s0 = await leader.req('/api/sheet');
  const studentId = s0.data.student.id;
  out.student = { id: studentId, name: s0.data.student.name };

  const save = await leader.req('/api/sheet', { body: { student_id: studentId, items: [firstKey], study_hours: 3, sleep_hours: 7 } });
  out.save = brief(save);
  const sheetId = save.data && save.data.sheet && save.data.sheet.id;
  out.sheetId = sheetId;

  const g = await leader.req('/api/sheet?student_id=' + studentId);
  out.getIdMatches = !!(g.data.sheet && g.data.sheet.id === sheetId);

  const h1 = await leader.req('/api/home');
  out.homeBefore = { saved: h1.data.counters && h1.data.counters.saved_today, points: h1.data.counters && h1.data.counters.points };

  const del = await leader.req('/api/sheet/' + sheetId, { method: 'DELETE' });
  out.delete = { status: del.status, body: del.data };

  const g2 = await leader.req('/api/sheet?student_id=' + studentId);
  out.sheetAfterDelete = g2.data.sheet;
  const h2 = await leader.req('/api/home');
  out.homeAfter = { saved: h2.data.counters && h2.data.counters.saved_today, points: h2.data.counters && h2.data.counters.points };

  out.deleteAgain = brief(await leader.req('/api/sheet/' + sheetId, { method: 'DELETE' }));
  out.deleteBad = brief(await leader.req('/api/sheet/abc', { method: 'DELETE' }));
  out.deleteAnon = brief(await (jar()).req('/api/sheet/1', { method: 'DELETE' }));

  // other leader
  const other = jar();
  out.loginOther = brief(await other.req('/api/login', { body: { code: 'LEAD-G3' } }));
  const s2 = await leader.req('/api/sheet', { body: { student_id: studentId, items: [firstKey], study_hours: 6, sleep_hours: 7 } });
  out.savedAgain = s2.data.sheet.id;
  out.deleteOtherLeader = brief(await other.req('/api/sheet/' + s2.data.sheet.id, { method: 'DELETE' }));

  // student
  const stu = jar();
  out.loginStu = brief(await stu.req('/api/login', { body: { code: 'STU-YOUSSEF' } }));
  const stuSave = await stu.req('/api/sheet', { body: { items: [firstKey], study_hours: 6, sleep_hours: 7 } });
  out.studentSave = brief(stuSave);
  out.deleteByStudent = brief(await stu.req('/api/sheet/' + (stuSave.data.sheet && stuSave.data.sheet.id), { method: 'DELETE' }));

  // supervisor
  const sup = jar();
  out.loginSup = brief(await sup.req('/api/login', { body: { code: 'SUP-2026' } }));
  out.deleteBySupervisor = brief(await sup.req('/api/sheet/' + s2.data.sheet.id, { method: 'DELETE' }));

  // admin
  const adm = jar();
  out.loginAdmin = brief(await adm.req('/api/login', { body: { code: 'ADMIN-2026' } }));
  const delAdmin = await adm.req('/api/sheet/' + s2.data.sheet.id, { method: 'DELETE' });
  out.deleteByAdmin = { status: delAdmin.status, deleted: delAdmin.data && delAdmin.data.deleted, saved_today: delAdmin.data && delAdmin.data.saved_today };
} catch (e) {
  out.error = String((e && e.stack) || e);
}
console.log(JSON.stringify(out, null, 1));
srv.kill('SIGTERM');
await sleep(400);
process.exit(0);
