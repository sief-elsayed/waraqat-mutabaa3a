import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 3113;
const BASE = `http://127.0.0.1:${PORT}`;
const env = { ...process.env, PORT: String(PORT), SEED: '1', HOST: '127.0.0.1' };
delete env.DATABASE_URL;
const srv = spawn('node', ['server.js'], { cwd: '/workspace/waraqa', env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
for (let i = 0; i < 80; i++) { try { if ((await fetch(BASE + '/healthz')).ok) break; } catch {} await sleep(250); }

const cookie = {};
async function req(path, opts = {}) {
  const headers = {};
  if (cookie.v) headers.cookie = cookie.v;
  if (opts.body) headers['content-type'] = 'application/json';
  const r = await fetch(BASE + path, { method: opts.method || (opts.body ? 'POST' : 'GET'), headers, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const set = r.headers.get('set-cookie'); if (set) cookie.v = set.split(';')[0];
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data };
}
const savedCount = (h) => {
  const rows = (h.data.team && h.data.team.students) || h.data.students || [];
  const list = Array.isArray(rows) ? rows : [];
  return list.filter(r => r.saved_today).length + '/' + list.length;
};
const out = {};
await req('/api/login', { body: { code: 'LEAD-G2A' } });
const s0 = await req('/api/sheet');
const hh = await req('/api/home');
const rows0 = (hh.data.team && hh.data.team.students) || [];
const free = rows0.filter(r => !r.saved_today)[0];
const sid = free ? free.id : s0.data.student.id;
const h1 = await req('/api/home');
out.teamShape = Object.keys(h1.data);
out.before = savedCount(h1);
const save = await req('/api/sheet', { body: { student_id: sid, items: ['salah_fajr'], study_hours: 6, sleep_hours: 7 } });
const h2 = await req('/api/home');
out.afterSave = savedCount(h2);
const del = await req('/api/sheet/' + save.data.sheet.id, { method: 'DELETE' });
const h3 = await req('/api/home');
out.afterDelete = savedCount(h3);
out.deleteStatus = del.status;
console.log(JSON.stringify(out, null, 1));
srv.kill('SIGTERM'); await sleep(300); process.exit(0);
