import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { writeFile } from 'node:fs/promises';

const PORT = 3114;
const BASE = `http://127.0.0.1:${PORT}`;
const env = { ...process.env, PORT: String(PORT), SEED: '1', HOST: '127.0.0.1' };
delete env.DATABASE_URL;
const srv = spawn('node', ['server.js'], { cwd: '/workspace/waraqa', env, stdio: ['ignore', 'pipe', 'pipe'] });
let slog = ''; srv.stdout.on('data', d => slog += d); srv.stderr.on('data', d => slog += d);
for (let i = 0; i < 80; i++) { try { if ((await fetch(BASE + '/healthz')).ok) break; } catch {} await sleep(250); }

// make sure the leader's first student has a sheet today (so the delete card shows)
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
await api('/api/login', { body: { code: 'LEAD-G2A' } });
const sh = await api('/api/sheet');
const stuId = sh.data.student.id;
const save = await api('/api/sheet', { body: { student_id: stuId, items: ['salah_fajr', 'salah_duhr'], study_hours: 6, sleep_hours: 7 } });
const seededId = save.data.sheet.id;

const CDP = 9470;
const chrome = spawn('/usr/bin/google-chrome', ['--headless=new', `--remote-debugging-port=${CDP}`, '--user-data-dir=/tmp/chrome-waraqa', '--no-sandbox', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });
const j = async (p, o) => (await fetch(`http://127.0.0.1:${CDP}${p}`, o)).json();
for (let i = 0; i < 60; i++) { try { await j('/json/version'); break; } catch { await sleep(250); } }
const tab = await j('/json/new?about:blank', { method: 'PUT' });
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r));
let id = 0; const pending = new Map();
ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); return r.result && r.result.result ? r.result.result.value : JSON.stringify((r.result && r.result.exceptionDetails) || {}).slice(0, 400); };
const shot = async n => { const r = await send('Page.captureScreenshot', { format: 'png' }); await writeFile(`/downloads/${n}.png`, Buffer.from(r.result.data, 'base64')); return n; };
await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await send('Page.navigate', { url: BASE });
await sleep(2500);

const R = {};
// login through the UI
R.login = await ev(`(async()=>{
  const inp = document.querySelector('input');
  if (!inp) return 'NO_INPUT';
  inp.value = 'LEAD-G2A';
  inp.dispatchEvent(new Event('input', {bubbles:true}));
  const btn = [...document.querySelectorAll('button')].find(b => /دخول/.test(b.innerText));
  if (!btn) return 'NO_BTN';
  btn.click();
  await new Promise(r=>setTimeout(r,1500));
  return document.body.className + ' | ' + (document.querySelector('.tab.active')||{}).innerText;
})()`);
// open the sheet tab
R.openSheet = await ev(`(async()=>{
  const t = [...document.querySelectorAll('.tab')].find(b => b.dataset.view === 'sheet');
  t.click();
  await new Promise(r=>setTimeout(r,1200));
  return [(document.querySelector('h1, .sec-title, .card h2')||{}).innerText, !!document.querySelector('[data-act="delete-sheet"]'), document.querySelector('[data-act="delete-sheet"]') ? document.querySelector('[data-act="delete-sheet"]').innerText : 'NO_BUTTON'];
})()`);
await shot('waraqa-sheet-with-delete');
// click delete with confirm auto-accepted
R.afterDelete = await ev(`(async()=>{
  window.confirm = () => true;
  const btn = document.querySelector('[data-act="delete-sheet"]');
  btn.click();
  await new Promise(r=>setTimeout(r,1800));
  const toast = document.querySelector('.toast') ? document.querySelector('.toast').innerText : '';
  return [toast, !!document.querySelector('[data-act="delete-sheet"]'), document.querySelectorAll('input[data-key]:checked').length, document.getElementById('preview-pts') ? document.getElementById('preview-pts').innerText : ''];
})()`);
await shot('waraqa-sheet-after-delete');
// cancel path: re-save then refuse the confirm
R.cancelPath = await ev(`(async()=>{
  document.getElementById('study').value = '6';
  document.querySelector('[data-act="save-sheet"]').click();
  await new Promise(r=>setTimeout(r,1500));
  const has = !!document.querySelector('[data-act="delete-sheet"]');
  window.confirm = () => false;
  document.querySelector('[data-act="delete-sheet"]').click();
  await new Promise(r=>setTimeout(r,800));
  return [has, !!document.querySelector('[data-act="delete-sheet"]')];
})()`);
// api check that the sheet still exists after the cancelled delete
R.stillThere = await ev(`fetch('/api/sheet?student_id=${stuId}').then(r=>r.json()).then(d=>[!!d.sheet, d.sheet && d.sheet.id])`);
console.log(JSON.stringify(R, null, 1));
ws.close(); srv.kill('SIGTERM'); chrome.kill(); await sleep(400); process.exit(0);
