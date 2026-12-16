import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { writeFile } from 'node:fs/promises';

const PORT = 3117;
const BASE = `http://127.0.0.1:${PORT}`;
const env = { ...process.env, PORT: String(PORT), SEED: '1', HOST: '127.0.0.1' };
delete env.DATABASE_URL;
const srv = spawn('node', ['server.js'], { cwd: '/workspace/waraqa', env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
for (let i = 0; i < 80; i++) { try { if ((await fetch(BASE + '/healthz')).ok) break; } catch {} await sleep(250); }

function jar() {
  const j = {};
  return async function req(path, opts = {}) {
    const headers = {};
    if (j.v) headers.cookie = j.v;
    if (opts.body) headers['content-type'] = 'application/json';
    const r = await fetch(BASE + path, { method: opts.method || (opts.body ? 'POST' : 'GET'), headers, body: opts.body ? JSON.stringify(opts.body) : undefined });
    const set = r.headers.get('set-cookie'); if (set) j.v = set.split(';')[0];
    let data = null; try { data = await r.json(); } catch {}
    return { status: r.status, data };
  };
}
const R = {};
const admin = jar();
await admin('/api/login', { body: { code: 'ADMIN-2026' } });

// the seeded leader of g2a
const grp0 = (await admin('/api/group')).data;
const g2a = grp0.groups.find(g => g.name.includes('ثانية ثانوي أ')) || grp0.groups[0];
const leaderName = g2a.leader_name;
R.leaderName = leaderName;

// find his user id through /api/codes (admin sees all) or by creating: use /api/people list? use codes rows
const codes = (await admin('/api/codes')).data;
const rows = codes.codes || codes.people || [];
R.codesShape = Array.isArray(rows) ? rows.length : Object.keys(codes);
const leaderRow = rows.find(c => c.person === leaderName);
R.leaderCodeRow = leaderRow ? { person: leaderRow.person, role: leaderRow.role, id: leaderRow.user_id || leaderRow.id } : null;

// set is_student=1 on that leader: need his user id -> create a code for him? Instead use PATCH by searching /api/group students after flag... use the admin /api/codes create for leader? simpler: PATCH needs id.
// get id from the codes row's person via /api/people? fall back: mark by name using the students list after we know the id from the code we create
let leaderId = leaderRow && leaderRow.user_id;
if (!leaderId) {
  // create a fresh person as leader and use him instead
  const mk = await admin('/api/people', { body: { name: 'قائد طالب تجربة', role: 'leader', group_id: g2a.id } });
  leaderId = mk.data.person.id;
  R.createdLeader = mk.data.person;
}
R.leaderId = leaderId;

// flag him as a student
R.flag = await admin('/api/users/' + leaderId, { method: 'PATCH', body: { is_student: 1 } });

// 1) appears in students list + weekly + group counters
const grp = (await admin('/api/group')).data;
R.inGroupStudents = (grp.students || []).some(s => s.id === leaderId);
R.groupStudentsCount = (grp.students || []).length;
const weekly = (await admin('/api/weekly')).data;
const wkRows = weekly.students || weekly.rows || [];
R.inWeekly = JSON.stringify(wkRows).includes(String(leaderId)) || JSON.stringify(weekly).includes('قائد طالب تجربة');

// 2) save a sheet for himself
const save = await admin('/api/sheet', { body: { student_id: leaderId, items: ['salah_fajr'], study_hours: 6, sleep_hours: 7 } });
R.sheetForFlaggedLeader = { status: save.status, id: save.data && save.data.sheet && save.data.sheet.id, points: save.data && save.data.sheet && save.data.sheet.points, error: save.data && save.data.error };

// 3) a normal leader (not flagged) still rejected
const mkLeader2 = await admin('/api/people', { body: { name: 'قائد مش طالب', role: 'leader', group_id: g2a.id } });
R.sheetForPlainLeader = { status: (await admin('/api/sheet', { body: { student_id: mkLeader2.data.person.id, items: ['salah_fajr'], study_hours: 6, sleep_hours: 7 } })).status };

// 4) own-sheet window = 7 days even though he is a leader (checked as the leader himself)
const old = new Date(Date.now() - 10 * 86400000).toISOString().slice(0, 10);
const asLeader = jar();
const lc = await admin('/api/codes', { body: { user_id: leaderId } });
await asLeader('/api/login', { body: { code: lc.data.code } });
const ownOld = await asLeader('/api/sheet', { body: { date: old, items: ['salah_fajr'], study_hours: 6, sleep_hours: 7 } });
R.ownOldSheet = { status: ownOld.status, error: ownOld.data && ownOld.data.error };
const ownRecent = await asLeader('/api/sheet', { body: { date: new Date(Date.now() - 3 * 86400000).toISOString().slice(0,10), items: ['salah_fajr'], study_hours: 6, sleep_hours: 7 } });
R.own3DaysAgo = ownRecent.status;
// but he can still back-fill a real student's sheet 10 days back (30-day staff window)
const anyStudent = (grp.students || []).find(s => s.role === 'student' && s.id !== leaderId);
R.otherOldSheet = anyStudent ? { status: (await admin('/api/sheet', { body: { student_id: anyStudent.id, date: old, items: ['salah_fajr'], study_hours: 6, sleep_hours: 7 } })).status } : 'NO_STUDENT';

// 5) his own weekly report
R.ownWeekly = (await admin('/api/students/' + leaderId + '/weekly')).status;

// 6) he can delete his own sheet (he leads the group)
const del = await admin('/api/sheet/' + (save.data && save.data.sheet && save.data.sheet.id), { method: 'DELETE' });
R.deleteOwn = { status: del.status, deleted: del.data && del.data.deleted && del.data.deleted.id };

// 7) is_student is exposed on /api/me and group rows
R.meFlagged = null;
const leader = jar();
const newCode = await admin('/api/codes', { body: { user_id: leaderId } });
if (newCode.data && newCode.data.code) {
  await leader('/api/login', { body: { code: newCode.data.code } });
  const me = (await leader('/api/me')).data;
  R.meFlagged = { role: me.user && me.user.role, is_student: me.user && me.user.is_student };
  const ownSave = await leader('/api/sheet', { body: { items: ['salah_fajr'], study_hours: 6, sleep_hours: 7 } });
  R.selfSave = { status: ownSave.status, id: ownSave.data && ownSave.data.sheet && ownSave.data.sheet.id };
  const ownGet = await leader('/api/sheet?student_id=' + leaderId);
  R.selfGet = { status: ownGet.status, id: ownGet.data && ownGet.data.sheet && ownGet.data.sheet.id };
}

// 8) UI check in headless chrome
const CDP = 9472;
const chrome = spawn('/usr/bin/google-chrome', ['--headless=new', `--remote-debugging-port=${CDP}`, '--user-data-dir=/tmp/chrome-isstudent', '--no-sandbox', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });
const j = async (p, o) => (await fetch(`http://127.0.0.1:${CDP}${p}`, o)).json();
for (let i = 0; i < 60; i++) { try { await j('/json/version'); break; } catch { await sleep(250); } }
const tab = await j('/json/new?about:blank', { method: 'PUT' });
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r));
let id = 0; const pending = new Map();
ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async x => { const r = await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }); return r.result && r.result.result ? r.result.result.value : JSON.stringify((r.result && r.result.exceptionDetails) || {}).slice(0, 300); };
const shot = async n => { const r = await send('Page.captureScreenshot', { format: 'png' }); await writeFile(`/downloads/${n}.png`, Buffer.from(r.result.data, 'base64')); return n; };
await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await send('Page.navigate', { url: BASE });
await sleep(2200);
const code = newCode.data && newCode.data.code;
R.ui = await ev(`(async () => {
  const inp = document.querySelector('input'); inp.value = '${code}';
  inp.dispatchEvent(new Event('input', {bubbles:true}));
  [...document.querySelectorAll('button')].find(b => /دخول/.test(b.innerText)).click();
  await new Promise(r => setTimeout(r, 1800));
  const pills = [...document.querySelectorAll('.pill, .tab')].map(b => b.innerText);
  const my = [...document.querySelectorAll('.pill')].find(b => b.innerText.includes('ورقتي'));
  if (!my) return { pills, hasMySheet: false };
  my.click();
  await new Promise(r => setTimeout(r, 1500));
  return { pills, hasMySheet: true, title: (document.querySelector('h1, .sec-title, .card h2') || {}).innerText, hasDelete: !!document.querySelector('[data-act=delete-sheet]') };
})()`);
await shot('isstudent-my-sheet');

// admin group screen checkbox
const adm = jar();
await adm('/api/login', { body: { code: 'ADMIN-2026' } });
R.adminUi = await ev(`(async () => {
  document.querySelector('[data-act=logout]').click();
  await new Promise(r => setTimeout(r, 800));
  const inp = document.querySelector('input'); inp.value = 'ADMIN-2026';
  inp.dispatchEvent(new Event('input', {bubbles:true}));
  [...document.querySelectorAll('button')].find(b => /دخول/.test(b.innerText)).click();
  await new Promise(r => setTimeout(r, 1800));
  const g = [...document.querySelectorAll('.pill')].find(b => b.innerText === 'المجموعة');
  g.click();
  await new Promise(r => setTimeout(r, 1500));
  const boxes = [...document.querySelectorAll('[data-act=toggle-is-student]')];
  return { count: boxes.length, checked: boxes.filter(b => b.checked).length };
})()`);
await shot('isstudent-group-checkbox');
console.log(JSON.stringify(R, null, 1));
ws.close(); srv.kill('SIGTERM'); chrome.kill(); await sleep(300); process.exit(0);
