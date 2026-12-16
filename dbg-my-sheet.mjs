import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { writeFile } from 'node:fs/promises';

const PORT = 3118;
const BASE = `http://127.0.0.1:${PORT}`;
const env = { ...process.env, PORT: String(PORT), SEED: '1', HOST: '127.0.0.1' };
delete env.DATABASE_URL;
const srv = spawn('node', ['server.js'], { cwd: '/workspace/waraqa', env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
for (let i = 0; i < 80; i++) { try { if ((await fetch(BASE + '/healthz')).ok) break; } catch {} await sleep(250); }

const ck = {};
async function api(path, opts = {}) {
  const headers = {};
  if (ck.v) headers.cookie = ck.v;
  if (opts.body) headers['content-type'] = 'application/json';
  const r = await fetch(BASE + path, { method: opts.method || (opts.body ? 'POST' : 'GET'), headers, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const set = r.headers.get('set-cookie'); if (set) ck.v = set.split(';')[0];
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data };
}
await api('/api/login', { body: { code: 'ADMIN-2026' } });
const grp = (await api('/api/group')).data;
const g = grp.groups.find(x => x.name.includes('ثانية ثانوي أ')) || grp.groups[0];
const mk = await api('/api/people', { body: { name: 'قائد طالب تجربة', role: 'leader', group_id: g.id } });
const lid = mk.data.person.id;
await api('/api/users/' + lid, { method: 'PATCH', body: { is_student: 1 } });
await api('/api/sheet', { body: { student_id: lid, items: ['salah_fajr'], study_hours: 6, sleep_hours: 7 } });
const code = (await api('/api/codes', { body: { user_id: lid } })).data.code;

const CDP = 9474;
const chrome = spawn('/usr/bin/google-chrome', ['--headless=new', `--remote-debugging-port=${CDP}`, '--user-data-dir=/tmp/chrome-dbg2', '--no-sandbox', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });
const j = async (p, o) => (await fetch(`http://127.0.0.1:${CDP}${p}`, o)).json();
for (let i = 0; i < 60; i++) { try { await j('/json/version'); break; } catch { await sleep(250); } }
const tab = await j('/json/new?about:blank', { method: 'PUT' });
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r));
let id = 0; const pending = new Map(); const consoleMsgs = [];
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data);
  if (m.method === 'Runtime.consoleAPICalled') consoleMsgs.push((m.params.args || []).map(a => a.value || a.description).join(' '));
  if (m.method === 'Runtime.exceptionThrown') consoleMsgs.push('EXC ' + JSON.stringify(m.params.exceptionDetails.exception && m.params.exceptionDetails.exception.description || m.params.exceptionDetails.text).slice(0, 200));
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
});
const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async x => { const r = await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }); return r.result && r.result.result ? r.result.result.value : JSON.stringify((r.result && r.result.exceptionDetails) || {}).slice(0, 400); };
await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await send('Page.navigate', { url: BASE });
await sleep(2200);
const out = {};
out.login = await ev(`(async () => {
  const inp = document.querySelector('input'); inp.value = '${code}';
  inp.dispatchEvent(new Event('input', {bubbles:true}));
  [...document.querySelectorAll('button')].find(b => /دخول/.test(b.innerText)).click();
  await new Promise(r => setTimeout(r, 1800));
  return [document.body.className, S.view, S.me && S.me.role, S.me && S.me.is_student];
})()`);
out.click = await ev(`(async () => {
  const my = [...document.querySelectorAll('[data-act=my-sheet]')];
  if (!my.length) return 'NO_PILL';
  my[0].click();
  await new Promise(r => setTimeout(r, 1800));
  return { view: S.view, sheetStudentId: S.sheet.studentId, sheetId: S.sheet.id, hasDelete: !!document.querySelector('[data-act=delete-sheet]'), title: (document.querySelector('#view h1, #view .sec-title') || {}).innerText };
})()`);
out.errs = consoleMsgs.slice(-8);
const r = await send('Page.captureScreenshot', { format: 'png' });
await writeFile('/downloads/dbg-my-sheet.png', Buffer.from(r.result.data, 'base64'));
console.log(JSON.stringify(out, null, 1));
ws.close(); srv.kill('SIGTERM'); chrome.kill(); await sleep(300); process.exit(0);
