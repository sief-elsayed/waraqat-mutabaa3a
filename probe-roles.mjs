import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 3116;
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

const out = {};
const admin = jar();
await admin('/api/login', { body: { code: 'ADMIN-2026' } });
const groups = (await admin('/api/group')).data;
const gid = (groups.groups && groups.groups[0] && groups.groups[0].id) || 2;

// 1) can we create a person who is a leader?
const mkLeader = await admin('/api/people', { body: { name: 'قائد ومشرف تجربة', role: 'leader', group_id: gid } });
out.createLeader = { status: mkLeader.status, body: mkLeader.data };
const leaderId = mkLeader.data && mkLeader.data.person && mkLeader.data.person.id;

// 2) try to create a person with two roles
const mkBoth = await admin('/api/people', { body: { name: 'شخص بدورين', role: 'student,leader', group_id: gid } });
out.twoRolesAttempt = { status: mkBoth.status, error: mkBoth.data && mkBoth.data.error };

// 3) record a sheet for the leader
const sheetForLeader = await admin('/api/sheet', { body: { student_id: leaderId, items: ['salah_fajr'], study_hours: 6, sleep_hours: 7 } });
out.sheetForLeader = { status: sheetForLeader.status, error: sheetForLeader.data && sheetForLeader.data.error };

// 4) does the leader show in the group's students list / weekly report?
const grp = await admin('/api/group');
const inGroupStudents = (grp.data.students || []).some((s) => s.id === leaderId);
const weekly = await admin('/api/weekly');
const inWeekly = JSON.stringify(weekly.data).includes('قائد ومشرف تجربة');
out.lists = { inGroupStudents, inWeekly };

// 5) can the leader fetch a sheet for himself?
const leader = jar();
const codes = (await admin('/api/codes')).data;
const leaderCodeRow = (codes.people || codes.codes || []).find ? null : null;
// create a code for the leader as admin and log in with it
const newCode = await admin('/api/codes', { body: { user_id: leaderId } });
out.codeForLeader = { status: newCode.status, code: newCode.data && newCode.data.code, role: newCode.data && newCode.data.role };
if (newCode.data && newCode.data.code) {
  const login = await leader('/api/login', { body: { code: newCode.data.code } });
  out.leaderLogin = { status: login.status, role: login.data && login.data.user && login.data.user.role };
  const own = await leader('/api/sheet?student_id=' + leaderId);
  out.leaderOwnSheet = { status: own.status, sheet: own.data && own.data.sheet, student: own.data && own.data.student && own.data.student.name };
  const ownDay = await leader('/api/day?student_id=' + leaderId);
  out.leaderOwnDay = { status: ownDay.status };
  const ownWeek = await leader('/api/weekly');
  const selfInWeek = JSON.stringify(ownWeek.data).includes('قائد ومشرف تجربة');
  out.leaderSelfInWeek = selfInWeek;
}

// 6) supervisor who is also a student: create a supervisor and try a sheet
const mkSup = await admin('/api/people', { body: { name: 'مشرف تجربة', role: 'supervisor' } });
const supId = mkSup.data && mkSup.data.person && mkSup.data.person.id;
const sheetForSup = await admin('/api/sheet', { body: { student_id: supId, items: ['salah_fajr'], study_hours: 6, sleep_hours: 7 } });
out.sheetForSupervisor = { status: sheetForSup.status, error: sheetForSup.data && sheetForSup.data.error };

// 7) can a leader edit his own sheet via the delete route? (delete of nonexistent own sheet)
const delOwn = await admin('/api/sheet/999999', { method: 'DELETE' });
out.deleteShape = { status: delOwn.status, error: delOwn.data && delOwn.data.error };

console.log(JSON.stringify(out, null, 1));
srv.kill('SIGTERM'); await sleep(300); process.exit(0);
