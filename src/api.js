'use strict';

const crypto = require('crypto');
const express = require('express');
const { db } = require('./db');
const D = require('./domain');
const DAILY = require('./daily');
const { dayPrayers, METHODS } = require('./prayer');
const notify = require('./notify');
const LECTURE = require('./lecture');

const router = express.Router();
const COOKIE = 'sid';
const SESSION_DAYS = 60;

/* ------------------------------------------------------------------ helpers */

const stmt = {
  userByToken: db.prepare(`
    SELECT u.*, g.name AS group_name, g.grade AS group_grade, g.system AS group_system, g.section AS group_section
    FROM sessions s JOIN users u ON u.id = s.user_id
    LEFT JOIN groups g ON g.id = u.group_id
    WHERE s.token = ?`),
  userById: db.prepare(`
    SELECT u.*, g.name AS group_name, g.grade AS group_grade, g.system AS group_system, g.section AS group_section FROM users u
    LEFT JOIN groups g ON g.id = u.group_id WHERE u.id = ?`),
  studentsOfGroup: db.prepare(`
    SELECT u.*, g.name AS group_name, g.grade AS group_grade, g.system AS group_system, g.section AS group_section FROM users u
    LEFT JOIN groups g ON g.id = u.group_id
    WHERE (u.role='student' OR u.is_student=1) AND u.active=1 AND u.group_id = ? ORDER BY u.name`),
  allStudents: db.prepare(`
    SELECT u.*, g.name AS group_name, g.grade AS group_grade, g.system AS group_system, g.section AS group_section FROM users u
    LEFT JOIN groups g ON g.id = u.group_id
    WHERE (u.role='student' OR u.is_student=1) AND u.active=1 ORDER BY g.name, u.name`),
  groups: db.prepare('SELECT * FROM groups ORDER BY id'),
  groupById: db.prepare('SELECT * FROM groups WHERE id = ?'),
  leaderOfGroup: db.prepare("SELECT * FROM users WHERE role='leader' AND active=1 AND group_id = ? ORDER BY id LIMIT 1"),
  supervisors: db.prepare("SELECT * FROM users WHERE role='supervisor' AND active=1 ORDER BY id"),
  sheet: db.prepare('SELECT * FROM sheets WHERE student_id = ? AND day = ?'),
  sheetsRange: db.prepare('SELECT * FROM sheets WHERE student_id = ? AND day BETWEEN ? AND ?'),
  unread: db.prepare(`
    SELECT m.*, u.name AS from_name, u.role AS from_role
    FROM messages m JOIN users u ON u.id = m.from_id
    WHERE m.to_id = ? AND m.read_at IS NULL ORDER BY m.created_at DESC`),
};

async function sessionUser(req) {
  const token = req.cookies && req.cookies[COOKIE];
  if (!token) return null;
  const row = await stmt.userByToken.get(token);
  if (!row || !row.active) return null;
  return row;
}

function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    name: u.name,
    role: u.role,
    role_label: D.ROLE_LABELS[u.role],
    group_id: u.group_id,
    group_name: u.group_name || null,
    stage: u.stage || null,
    is_student: !!u.is_student,
    system: ctxOf(u).system,
    section: ctxOf(u).section,
    section_own: u.section || null,
    section_missing: sectionState(u, { system: u.group_system, grade: u.group_grade, section: u.group_section }).missing,
  };
}

/** هل الصف ده فيه شعب؟ لو أيوة، الشعبة إجبارية ومينفعش طالب يفضل من غيرها */
function sectionNeeded(system, grade) {
  return D.sectionsFor(system || 'عام', grade || '').length > 0;
}

/** حالة الشعبة للطالب: مطلوبة؟ ناقصة؟ وإيه الاختيارات */
function sectionState(user, group) {
  const ctx = D.studentContext(user || {}, group || {});
  const options = D.sectionsFor(ctx.system, ctx.grade);
  return {
    system: ctx.system,
    grade: ctx.grade,
    section: ctx.section,
    options,
    needed: options.length > 0,
    missing: options.length > 0 && !ctx.section,
  };
}

/** سياق الطالب: نظام + صف + شعبة (الطالب بيرث من مجموعته لو مش محدد) */
function ctxOf(u) {
  return D.studentContext(u || {}, {
    grade: (u && u.group_grade) || null,
    system: (u && u.group_system) || null,
    section: (u && u.group_section) || null,
  });
}

function fail(res, code, message) {
  return res.status(code).json({ error: message });
}

// مهلة التعديل: يوم الورقة نفسه + اليوم اللي بعده، لكل الأدوار.
// بعد كده الورقة للقراءة فقط (منعًا للتزوير، ولكي يبان مين سجّل ومين لأ).
const EDIT_WINDOW_DAYS = 1;
// تسجيل أوفلاين: بنقبل وقت ضغط قديم لحد كام يوم، وبنتجاهل وقت في المستقبل
const TAP_MAX_AGE_DAYS = 3;
const TAP_SKEW_MINUTES = 5;

function editLock(date, today, verb = 'تعدل') {
  if (date < D.addDays(today, -EDIT_WINDOW_DAYS)) return `مش هينفع ${verb} ورقة أقدم من يوم.`;
  return null;
}

async function requireAuth(req, res, next) {
  const u = await sessionUser(req);
  if (!u) return fail(res, 401, 'الجلسة انتهت، ادخل بالكود من جديد.');
  req.user = u;
  next();
}

function isStaff(u) {
  return u.role === 'leader' || u.role === 'supervisor' || u.role === 'admin';
}

function byArabicName(a, b) {
  return String(a.name).localeCompare(String(b.name), 'ar');
}

async function groupIdsOfGrade(grade) {
  return new Set((await db.prepare('SELECT id FROM groups WHERE grade = ?').all(grade)).map((r) => r.id));
}

async function visibleStudents(user, groupFilter, gradeFilter) {
  let list;
  if (user.role === 'student') list = [await stmt.userById.get(user.id)];
  else if (user.role === 'leader') list = user.group_id ? await stmt.studentsOfGroup.all(user.group_id) : [];
  else if (groupFilter && groupFilter !== 'all') list = await stmt.studentsOfGroup.all(Number(groupFilter));
  else list = await stmt.allStudents.all();
  if (gradeFilter && gradeFilter !== 'all') {
    const ids = await groupIdsOfGrade(gradeFilter);
    list = list.filter((s) => ids.has(s.group_id));
  }
  return list.slice().sort(byArabicName);
}

async function systemsList() {
  return (await db.prepare('SELECT system, COUNT(*) AS n FROM groups WHERE system IS NOT NULL GROUP BY system ORDER BY MIN(id)').all())
    .map((r) => ({ system: r.system, groups: r.n }));
}

async function gradesList() {
  return (await db.prepare('SELECT grade, COUNT(*) AS n FROM groups WHERE grade IS NOT NULL GROUP BY grade ORDER BY MIN(id)').all())
    .map((r) => ({ grade: r.grade, groups: r.n }));
}

function canSeeStudent(user, student) {
  if (!student) return false;
  if (user.role === 'student') return student.id === user.id;
  if (user.role === 'leader') return student.group_id && student.group_id === user.group_id;
  return user.role === 'supervisor' || user.role === 'admin';
}

function isoUtc(sqliteTs) {
  if (!sqliteTs) return null;
  return sqliteTs.replace(' ', 'T') + 'Z';
}

function parsePrayerMarks(raw) {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch (_) {
    return {};
  }
}

// علامات الصلاة للعرض: المخزنة، والورقة القديمة اللي ملهاش علامات بندها المعلّم = «في المسجد»
function salahMarksOf(row, items) {
  const stored = parsePrayerMarks(row && row.prayer_marks);
  const out = {};
  for (const key of D.SALAH_KEYS) {
    const v = stored[key];
    if (D.PRAYER_MARK_VALUES.includes(v)) out[key] = v;
    else if (items.includes(key)) out[key] = 'mosque';
  }
  return out;
}

function sheetRow(row) {
  if (!row) return null;
  let items = [];
  try {
    items = JSON.parse(row.items || '[]');
  } catch (_) {
    items = [];
  }
  return {
    id: row.id,
    day: row.day,
    items,
    // م / ب / X لكل صلاة — النقاط لسه على «في المسجد» بس
    prayer_marks: salahMarksOf(row, items),
    study_hours: row.study_hours,
    manual_hours: row.manual_hours != null ? row.manual_hours : row.study_hours,
    timer_minutes: row.timer_minutes || 0,
    sleep_hours: row.sleep_hours,
    points: row.points,
    completion: row.completion,
    updated_at: isoUtc(row.updated_at),
    // rev بيزيد مع كل كتابة — الأساس اللي بيكشف تعارض القائد والطالب
    rev: Number(row.rev || 0),
    // وقت ضغط «حفظ» على جهاز الطالب (مش وقت وصول الطلب)
    tapped_at: isoUtc(row.tapped_at),
    // اتسجلت من برّه وقتها (أوفلاين) — بتظهر للقائد في التقرير
    synced_late: !!row.synced_late,
  };
}

async function computeStreak(studentId, today) {
  const rows = await db.prepare('SELECT day, points, items FROM sheets WHERE student_id = ? AND day <= ? ORDER BY day DESC LIMIT 120').all(studentId, today);
  const map = new Map(rows.map((r) => [r.day, r]));
  let day = map.has(today) ? today : D.addDays(today, -1);
  let streak = 0;
  while (streak < 400) {
    const r = map.get(day);
    if (!r) break;
    let items = [];
    try {
      items = JSON.parse(r.items || '[]');
    } catch (_) {}
    if (items.length === 0 && r.points <= 0) break;
    streak++;
    day = D.addDays(day, -1);
  }
  return streak;
}

async function rangeTotals(studentId, start, dayCount) {
  const days = D.weekDaysOf(start).slice(0, Math.max(1, Math.min(7, dayCount)));
  const rows = await stmt.sheetsRange.all(studentId, days[0], days[days.length - 1]);
  const totalHours = Math.round(rows.reduce((a, r) => a + r.study_hours, 0) * 10) / 10;
  return { points: rows.reduce((a, r) => a + r.points, 0), total_hours: totalHours, days: days.length };
}

async function weekTotals(studentId, start) {
  const days = D.weekDaysOf(start);
  const rows = await stmt.sheetsRange.all(studentId, days[0], days[6]);
  const byDay = new Map(rows.map((r) => [r.day, r]));
  const hours = days.map((d) => {
    const r = byDay.get(d);
    return r ? Math.round(r.study_hours * 10) / 10 : 0;
  });
  const totalHours = Math.round(hours.reduce((a, b) => a + b, 0) * 10) / 10;
  const points = rows.reduce((a, r) => a + r.points, 0);
  const savedDays = rows.length;
  return {
    days,
    hours,
    total_hours: totalHours,
    avg_hours: savedDays ? Math.round((totalHours / 7) * 10) / 10 : 0,
    points,
    saved_days: savedDays,
    short_days: rows.filter((r) => r.study_hours < D.TARGET_STUDY).length,
  };
}

async function makeCode(prefix) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 40; attempt++) {
    let body = '';
    const bytes = crypto.randomBytes(6);
    for (let i = 0; i < 6; i++) body += alphabet[bytes[i] % alphabet.length];
    const code = `${prefix}-${body}`;
    if (!await db.prepare('SELECT 1 FROM codes WHERE code = ?').get(code)) return code;
  }
  throw new Error('تعذر توليد كود فريد');
}

function codePrefix(user) {
  if (user.role === 'admin') return 'ADM';
  if (user.role === 'supervisor') return 'SUP';
  if (user.role === 'leader') return 'LEAD';
  return 'STU';
}

/* --------------------------------------------------------------------- auth */

const loginAttempts = new Map(); // ip -> {count, resetAt}
function throttle(ip) {
  const now = Date.now();
  const rec = loginAttempts.get(ip);
  if (!rec || rec.resetAt < now) {
    loginAttempts.set(ip, { count: 1, resetAt: now + 10 * 60 * 1000 });
    return true;
  }
  rec.count++;
  return rec.count <= 20;
}

router.post('/login', async (req, res) => {
  const ip = req.ip || 'unknown';
  if (!throttle(ip)) return fail(res, 429, 'محاولات كتير، استنى شوية وجرب تاني.');

  const raw = String((req.body && req.body.code) || '').trim();
  if (!raw) return fail(res, 400, 'اكتب الكود الأول.');

  const row = await db.prepare(
      `SELECT c.*, u.name, u.role, u.group_id, u.active AS user_active, g.name AS group_name
       FROM codes c JOIN users u ON u.id = c.user_id
       LEFT JOIN groups g ON g.id = u.group_id
       WHERE c.code = ?`
    )
    .get(raw);

  if (!row || !row.active) return fail(res, 401, 'الكود غير صحيح أو متوقف.');
  if (row.max_uses > 0 && row.uses >= row.max_uses) return fail(res, 401, 'الكود ده استُخدم قبل كده ومبقاش شغال.');
  if (!row.user_active) return fail(res, 401, 'الحساب متوقف، كلّم المشرف.');

  const token = crypto.randomBytes(32).toString('hex');
  await db.prepare("INSERT INTO sessions (token, user_id, created_at, last_seen_at) VALUES (?,?,datetime('now'),datetime('now'))").run(token, row.user_id);
  await db.prepare("UPDATE codes SET uses = uses + 1, last_used_at = datetime('now') WHERE id = ?").run(row.id);

  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.COOKIE_SECURE === '1',
    maxAge: SESSION_DAYS * 24 * 3600 * 1000,
  });

  const user = await stmt.userById.get(row.user_id);
  res.json({ ok: true, user: publicUser(user) });
});

router.post('/logout', async (req, res) => {
  const token = req.cookies && req.cookies[COOKIE];
  if (token) await db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  res.clearCookie(COOKIE);
  res.json({ ok: true });
});

router.get('/me', async (req, res) => {
  const u = await sessionUser(req);
  if (!u) return res.json({ user: null, config: D.configPayload() });
  const st = await settingsOf(u.id);
  res.json({
    user: publicUser(u),
    config: D.configPayload(),
    settings: { theme: st.theme || 'light', lat: st.lat, lng: st.lng, city: st.city },
  });
});

/* --------------------------------------------------------------------- home */

router.get('/home', requireAuth, async (req, res) => {
  const user = req.user;
  const today = D.todayStr();
  const payload = {
    today,
    today_label: D.arabicDate(today),
    user: publicUser(user),
    unread: [],
    student: null,
    team: null,
    daily: DAILY.dailyFor(today),
  };

  payload.unread = (await stmt.unread.all(user.id)).map((m) => ({
    id: m.id,
    body: m.body,
    from_name: m.from_name,
    from_role_label: D.ROLE_LABELS[m.from_role] || m.from_role,
    pinned: !!m.pinned,
    created_at: isoUtc(m.created_at),
  }));

  if (user.role === 'student') {
    const start = D.weekStartOf(today);
    const week = await weekTotals(user.id, start);
    const todaySheet = sheetRow(await stmt.sheet.get(user.id, today));
    const groupMates = user.group_id ? await stmt.studentsOfGroup.all(user.group_id) : [user];
    const mateRows = [];
    for (const s of groupMates) {
      const w = await weekTotals(s.id, start);
      mateRows.push({ id: s.id, name: s.name, points: w.points });
    }
    const ranked = mateRows
      .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name, 'ar'))
      .map((s, i) => ({ ...s, rank: i + 1, is_me: s.id === user.id }));
    payload.student = {
      week_points: week.points,
      streak: await computeStreak(user.id, today),
      today_completion: todaySheet ? todaySheet.completion : 0,
      today_study: todaySheet ? todaySheet.study_hours : 0,
      today_points: todaySheet ? todaySheet.points : 0,
      today_saved: !!todaySheet,
      rank: (ranked.find((r) => r.is_me) || {}).rank || null,
      group_size: ranked.length,
      rank_list: ranked.slice(0, 12),
      week_hours: week.total_hours,
      day: await buildDay(user, today),
    };
  } else {
    payload.prayer = prayerSchedule(today, await settingsOf(user.id));
    const students = await visibleStudents(user, 'all');
    const start = D.weekStartOf(today);
    const rows = await Promise.all(students.map(async (s) => {
      const sheet = sheetRow(await stmt.sheet.get(s.id, today));
      const week = await weekTotals(s.id, start);
      return {
        id: s.id,
        name: s.name,
        group_id: s.group_id,
        group_name: s.group_name,
        today_study: sheet ? sheet.study_hours : 0,
        today_points: sheet ? sheet.points : 0,
        today_completion: sheet ? sheet.completion : 0,
        saved_today: !!sheet,
        week_points: week.points,
        week_hours: week.total_hours,
        short_days: week.short_days,
      };
    }));
    const groupList = [];
    for (const g of (await stmt.groups.all()).filter((x) => user.role !== 'leader' || x.id === user.group_id)) {
      {
        const inGroup = rows.filter((r) => r.group_id === g.id);
        const leader = await stmt.leaderOfGroup.get(g.id);
        groupList.push({
          id: g.id,
          name: g.name,
          grade: g.grade,
          system: g.system,
          section: g.section,
          leader_name: leader ? leader.name : '—',
          students: inGroup.length,
          avg_points: inGroup.length ? Math.round(inGroup.reduce((a, r) => a + r.week_points, 0) / inGroup.length) : 0,
          avg_study_today: inGroup.length
            ? Math.round((inGroup.reduce((a, r) => a + r.today_study, 0) / inGroup.length) * 10) / 10
            : 0,
          short_today: inGroup.filter((r) => r.saved_today && r.today_study < D.TARGET_STUDY).length,
          missing_today: inGroup.filter((r) => !r.saved_today).length,
        });
      }
    }

    payload.team = {
      students: rows.sort((a, b) => b.week_points - a.week_points),
      groups: groupList,
      total_students: rows.length,
      saved_today: rows.filter((r) => r.saved_today).length,
      short_today: rows.filter((r) => r.saved_today && r.today_study < D.TARGET_STUDY).length,
      avg_week_points: rows.length ? Math.round(rows.reduce((a, r) => a + r.week_points, 0) / rows.length) : 0,
    };
  }

  if (user.role === 'student') {
    const st = sectionState(user, { system: user.group_system, grade: user.group_grade, section: user.group_section });
    if (SUBJECTS_ENABLED && st.missing) {
      payload.context_notice = {
        kind: 'section_missing',
        title: 'شعبتك لسه مش متحددة',
        body: `إنت في ${st.grade}، والصف ده فيه شعب (${st.options.join(' · ')}). المواد اللي ظاهرة تحت دي المواد المشتركة بس — قول لقائد مجموعتك يحدد شعبتك عشان تظهرلك موادك كاملة.`,
        options: st.options,
      };
    }
  }
  payload.honor = await honorBoard(user, today);
  payload.lecture = await lecturePayload(user);
  res.json(payload);
});

/**
 * لوحة الشرف — أول ٣ في كل مرحلة بالأسبوع الحالي (السبت → الجمعة).
 * الطالب بيشوف مرحلته هو بس؛ القائد والمشرف والأدمن بيشوفوا المعهد كله.
 */
async function honorBoard(user, today) {
  const start = D.weekStartOf(today);
  const stageOf = (s) => s.stage || s.group_grade || null;
  const myStage = user.stage || user.group_grade || null;

  let roster = await stmt.allStudents.all();
  let stages = D.GRADES.slice();
  if (user.role === 'student') {
    roster = roster.filter((s) => stageOf(s) === myStage);
    stages = myStage ? [myStage] : [];
  }

  const out = [];
  for (const stage of stages) {
    const inStage = roster.filter((s) => stageOf(s) === stage);
    const scored = [];
    for (const s of inStage) {
      const w = await weekTotals(s.id, start);
      scored.push({ id: s.id, name: s.name, group_name: s.group_name || null, points: w.points });
    }
    scored.sort((a, b) => b.points - a.points || a.name.localeCompare(b.name, 'ar'));

    // مفيش لوحة لو المرحلة فاضية، أو لو محدش فيها عنده نقاط الأسبوع ده —
    // نفس المسار (empty) مع سبب مختلف، عشان الواجهة ما يبقاش عندها حالتين.
    const noStudents = inStage.length === 0;
    const noPoints = scored.every((s) => !(Number(s.points) > 0));
    const row = {
      stage,
      count: inStage.length,
      empty: noStudents || noPoints,
      reason: noStudents ? 'no-students' : noPoints ? 'no-points' : null,
      top: noStudents || noPoints ? [] : scored.slice(0, 3),
    };
    // الطالب بيشوف مكانه هو لو مش في التلاتة الأوائل (من غير أسماء اللي فوقه)
    if (user.role === 'student') {
      const i = scored.findIndex((s) => s.id === user.id);
      if (i >= 0) row.me = { rank: i + 1, points: scored[i].points, count: scored.length };
    }
    out.push(row);
  }
  return out;
}

/* -------------------------------------------------------------------- sheet */

router.get('/sheet', requireAuth, async (req, res) => {
  const user = req.user;
  const today = D.todayStr();
  const date = D.isValidDay(req.query.date) ? req.query.date : today;
  let student = user;
  if (req.query.student_id) {
    const target = await stmt.userById.get(Number(req.query.student_id));
    if (!canSeeStudent(user, target)) return fail(res, 403, 'مالكش صلاحية تشوف ورقة الطالب ده.');
    student = target;
  } else if (user.role !== 'student') {
    // القائد/المشرف من غير تحديد طالب: أول طالب متاح
    const list = await visibleStudents(user, 'all');
    if (!list.length) return fail(res, 404, 'مفيش طلاب متاحين.');
    student = list[0];
  }
  const sheet = sheetRow(await stmt.sheet.get(student.id, date));
  const lock = editLock(date, today);
  res.json({
    date,
    date_label: D.arabicDate(date),
    today,
    student: publicUser(student),
    editable: !lock,
    lock_reason: lock,
    sheet,
    students: user.role === 'student' ? [] : (await visibleStudents(user, 'all')).map(publicUser),
  });
});

router.post('/sheet', requireAuth, async (req, res) => {
  const user = req.user;
  const today = D.todayStr();
  const body = req.body || {};
  const date = D.isValidDay(body.date) ? body.date : today;

  if (date > today) return fail(res, 400, 'مينفعش تسجل ورقة في المستقبل.');

  let student = user;
  if (body.student_id && Number(body.student_id) !== user.id) {
    const target = await stmt.userById.get(Number(body.student_id));
    if (!canSeeStudent(user, target)) return fail(res, 403, 'مالكش صلاحية تعدّل ورقة الطالب ده.');
    if (user.role === 'student') return fail(res, 403, 'الطالب بيسجل ورقته هو بس.');
    student = target;
  }
  const isStudentRow = student.role === 'student' || !!student.is_student;
  if (!isStudentRow) return fail(res, 400, 'الورقة بتتسجل للطلاب بس.');

  // قاعدة التعديل للكل: يوم الورقة نفسه أو اليوم اللي بعده بس.
  // الحكم بيتاخد على **وقت الضغط على «حفظ»** (tapped_at) مش وقت وصول الطلب،
  // عشان ورقة اتسجلت ١١:٥٠ بالليل واتزامنت ١٢:١٠ بعد نص الليل تبقى مقبولة.
  const nowMs = Date.now();
  let tapMs = Date.parse(String(body.tapped_at || '')) || 0;
  if (!tapMs || tapMs > nowMs + TAP_SKEW_MINUTES * 60000) tapMs = nowMs; // ساعة الجهاز في المستقبل → دلوقتي
  if (nowMs - tapMs > TAP_MAX_AGE_DAYS * 86400000) {
    return fail(res, 403, 'مش هينفع تعدل ورقة أقدم من يوم.');
  }
  const tapDay = new Intl.DateTimeFormat('en-CA', { timeZone: D.TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(tapMs));
  if (tapDay < date || tapDay > D.addDays(date, 1)) return fail(res, 403, 'مش هينفع تعدل ورقة أقدم من يوم.');

  const items = Array.isArray(body.items) ? body.items.filter((k) => D.ITEM_KEYS.has(k)) : [];

  // علامات الصلاة (م / ب / X): البند المعلّم في قسم الصلاة لازم يطابق العلامة.
  // «م» هي اللي بتتحسب بنقاط البند، و«ب» و«X» بيتسجلوا من غير نقاط.
  const rawMarks = body.marks && typeof body.marks === 'object' && !Array.isArray(body.marks) ? body.marks : null;
  const marks = {};
  if (rawMarks) {
    for (const key of D.SALAH_KEYS) {
      const v = rawMarks[key];
      if (v == null || v === '') continue;
      if (!D.PRAYER_MARK_VALUES.includes(String(v))) return fail(res, 400, 'علامة صلاة غير معروفة.');
      marks[key] = String(v);
    }
  }
  const salahSet = new Set(D.SALAH_KEYS);
  for (const key of D.SALAH_KEYS) {
    // عميل قديم (مفيش marks): البند المعلّم معناه «في المسجد»
    if (!marks[key] && items.includes(key)) marks[key] = 'mosque';
  }
  const finalItems = [
    ...items.filter((k) => !salahSet.has(k)),
    ...D.SALAH_KEYS.filter((k) => marks[k] === 'mosque'),
  ];
  const marksJson = JSON.stringify(marks);

  const manual = Math.max(0, Math.min(24, Number(body.study_hours) || 0));
  const sleep = Math.max(0, Math.min(24, Number(body.sleep_hours) || 0));
  const timerMinutes = (await db.prepare('SELECT COALESCE(SUM(minutes),0) AS m FROM study_sessions WHERE student_id = ? AND day = ?').get(student.id, date)).m;
  const study = Math.round((manual + timerMinutes / 60) * 10) / 10;
  const calc = D.computeSheet(finalItems, study);

  // التعارض: الورقة اتغيرت بعد ما العميل فتحها؟ بنرجّع نسخة السيرفر ونسيب القرار للمستخدم.
  const current = await db.prepare('SELECT * FROM sheets WHERE student_id = ? AND day = ?').get(student.id, date);
  const curRev = current ? Number(current.rev || 0) : 0;
  const hasBase = body.base_rev !== undefined && body.base_rev !== null && body.base_rev !== '';
  const baseRev = hasBase ? Number(body.base_rev) : null;
  const force = body.force === true || body.force === 1;
  const clientId = String(body.client_id || '').slice(0, 64) || null;

  // إعادة إرسال لنفس الضغطة (الاتصال قطع والعميل مش عارف إذا وصلت):
  // بنرجّع اللي محفوظ زي ما هو، من غير كتابة تانية ومن غير تعارض.
  if (clientId && current && current.client_id === clientId) {
    return res.json({
      ok: true,
      duplicate: true,
      date,
      student: publicUser(student),
      sheet: sheetRow(current),
      calc,
      rev: curRev,
      synced_late: !!current.synced_late,
    });
  }
  if (!force && current && (!hasBase || Number.isNaN(baseRev) || baseRev !== curRev)) {
    return res.status(409).json({
      error: 'الورقة اتعدلت من حد تاني بعد ما فتحتها.',
      conflict: true,
      rev: curRev,
      current: sheetRow(current),
    });
  }

  const rev = curRev + 1;
  const late = tapDay !== today || nowMs - tapMs > 5 * 60000;
  const tappedIso = new Date(tapMs).toISOString().slice(0, 19).replace('T', ' ');

  await db.prepare(
    `INSERT INTO sheets (student_id, day, items, prayer_marks, study_hours, manual_hours, timer_minutes, sleep_hours, points, completion, updated_at, rev, tapped_at, synced_late, client_id)
     VALUES (?,?,?,?,?,?,?,?,?,?,datetime('now'),?,?,?,?)
     ON CONFLICT (student_id, day) DO UPDATE SET
       items = excluded.items, prayer_marks = excluded.prayer_marks,
       study_hours = excluded.study_hours, manual_hours = excluded.manual_hours,
       timer_minutes = excluded.timer_minutes, sleep_hours = excluded.sleep_hours,
       points = excluded.points, completion = excluded.completion, updated_at = datetime('now'),
       rev = excluded.rev, tapped_at = excluded.tapped_at, synced_late = excluded.synced_late,
       client_id = excluded.client_id`
  ).run(student.id, date, JSON.stringify(finalItems), marksJson, study, manual, timerMinutes, sleep, calc.points, calc.completion, rev, tappedIso, late ? 1 : 0, clientId);

  res.json({
    ok: true,
    date,
    student: publicUser(student),
    sheet: sheetRow(await stmt.sheet.get(student.id, date)),
    calc,
    rev,
    synced_late: late,
  });
});

/* مسح ورقة واحدة بالرقم — القائد صاحب مجموعة الطالب أو الأدمن بس */
router.delete('/sheet/:id', requireAuth, async (req, res) => {
  const user = req.user;
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return fail(res, 400, 'رقم الورقة غلط.');

  const row = await db.prepare(
    `SELECT s.*, u.name AS student_name, u.group_id AS student_group
     FROM sheets s JOIN users u ON u.id = s.student_id
     WHERE s.id = ?`
  ).get(id);
  if (!row) return fail(res, 404, 'مفيش ورقة بالرقم ده.');

  const ownsGroup = user.role === 'leader' && user.group_id && row.student_group === user.group_id;
  if (!(user.role === 'admin' || ownsGroup)) {
    return fail(res, 403, 'مالكش صلاحية تمسح ورقة الطالب ده.');
  }

  // المسح تعديل في السجل، فبياخد نفس المهلة: يوم الورقة أو اللي بعده بس.
  const lock = editLock(row.day, D.todayStr(), 'تمسح');
  if (lock) return fail(res, 403, lock);

  let items = [];
  try {
    items = JSON.parse(row.items || '[]');
  } catch (_) {
    items = [];
  }

  await db.prepare('DELETE FROM sheets WHERE id = ?').run(id);

  const today = D.todayStr();
  const left = await stmt.sheet.get(row.student_id, row.day);
  res.json({
    ok: true,
    deleted: {
      id: row.id,
      student: { id: row.student_id, name: row.student_name },
      day: row.day,
      date_label: D.arabicDate(row.day),
      points: row.points,
      completion: row.completion,
      study_hours: row.study_hours,
      manual_hours: row.manual_hours,
      timer_minutes: row.timer_minutes,
      sleep_hours: row.sleep_hours,
      items,
      updated_at: isoUtc(row.updated_at),
    },
    today,
    saved_today: !!left,
  });
});

/* ------------------------------------------------------------------- weekly */

function sortRows(rows, key) {
  const byName = (a, b) => a.name.localeCompare(b.name, 'ar');
  if (key === 'shortfall') return rows.sort((a, b) => b.shortfall_pct - a.shortfall_pct || byName(a, b));
  if (key === 'commitment') return rows.sort((a, b) => a.commitment_pct - b.commitment_pct || byName(a, b));
  if (key === 'hours') return rows.sort((a, b) => b.total_hours - a.total_hours || byName(a, b));
  return rows.sort((a, b) => b.points - a.points || byName(a, b));
}

async function buildWeekly(user, weekOffset, groupFilter, gradeFilter, systemFilter, sortKey) {
  const today = D.todayStr();
  const baseStart = D.weekStartOf(today);
  const start = D.addDays(baseStart, weekOffset * 7);
  const end = D.addDays(start, 6);
  const prevStart = D.addDays(start, -7);

  // لو بنعرض الأسبوع الحالي، بنقارن نفس عدد الأيام المنقضية من الأسبوع اللي فات
  const isCurrentWeek = start === baseStart;
  const elapsedDays = isCurrentWeek ? ((D.parseDay(today).getUTCDay() + 1) % 7) + 1 : 7;
  const partial = isCurrentWeek && elapsedDays < 7;

  const expected = expectedHoursFor(elapsedDays);
  let students = await visibleStudents(user, groupFilter, gradeFilter);
  if (systemFilter && systemFilter !== 'all') {
    students = students.filter((s) => ctxOf(s).system === systemFilter);
  }
  const rows = await Promise.all(students.map(async (s) => {
    const cur = await weekTotals(s.id, start);
    const prev = await rangeTotals(s.id, prevStart, elapsedDays);
    return {
      student_id: s.id,
      name: s.name,
      group_id: s.group_id,
      group_name: s.group_name,
      grade: ctxOf(s).grade,
      system: ctxOf(s).system,
      section: ctxOf(s).section,
      hours: cur.hours,
      total_hours: cur.total_hours,
      avg_hours: cur.avg_hours,
      points: cur.points,
      saved_days: cur.saved_days,
      short_days: cur.short_days,
      prev_points: prev.points,
      prev_total_hours: prev.total_hours,
      delta_points: cur.points - prev.points,
      delta_hours: Math.round((cur.total_hours - prev.total_hours) * 10) / 10,
      expected_hours: expected,
      ...percentPair(cur.total_hours, expected),
      band: bandOf(percentPair(cur.total_hours, expected).commitment_pct),
      streak: await computeStreak(s.id, today),
    };
  }));

  // الترتيب جوه كل مجموعة حسب النقاط
  const byGroup = new Map();
  for (const r of rows) {
    if (!byGroup.has(r.group_id)) byGroup.set(r.group_id, []);
    byGroup.get(r.group_id).push(r);
  }
  for (const list of byGroup.values()) {
    list.sort((a, b) => b.points - a.points || b.total_hours - a.total_hours || a.name.localeCompare(b.name, 'ar'));
    list.forEach((r, i) => {
      r.group_rank = i + 1;
    });
  }

  const groups = (await stmt.groups.all())
    .filter((g) => user.role !== 'leader' || g.id === user.group_id)
    .filter((g) => !groupFilter || groupFilter === 'all' || Number(groupFilter) === g.id)
    .filter((g) => !gradeFilter || gradeFilter === 'all' || g.grade === gradeFilter)
    .filter((g) => !systemFilter || systemFilter === 'all' || g.system === systemFilter)
    .map((g) => ({ id: g.id, name: g.name, grade: g.grade, system: g.system, section: g.section }));

  const days = D.weekDaysOf(start).map((d) => ({ day: d, label: D.weekdayOf(d), short: D.shortDate(d) }));

  return {
    week_start: start,
    week_end: end,
    week_label: `${D.arabicDate(start, false)} — ${D.arabicDate(end, false)}`,
    week_offset: weekOffset,
    days,
    groups,
    rows: sortRows(rows, sortKey),
    totals: {
      students: rows.length,
      total_hours: Math.round(rows.reduce((a, r) => a + r.total_hours, 0) * 10) / 10,
      avg_hours: rows.length ? Math.round((rows.reduce((a, r) => a + r.avg_hours, 0) / rows.length) * 10) / 10 : 0,
      points: rows.reduce((a, r) => a + r.points, 0),
      delta_points: rows.reduce((a, r) => a + r.delta_points, 0),
      expected_hours: expected,
      avg_commitment_pct: rows.length ? Math.round(rows.reduce((a, r) => a + r.commitment_pct, 0) / rows.length) : 0,
      avg_shortfall_pct: rows.length ? Math.round(rows.reduce((a, r) => a + r.shortfall_pct, 0) / rows.length) : 0,
      avg_total_hours: rows.length ? Math.round((rows.reduce((a, r) => a + r.total_hours, 0) / rows.length) * 10) / 10 : 0,
    },
    sort: sortKey || 'points',
    can_filter_group: user.role === 'supervisor' || user.role === 'admin',
    grade_filter: gradeFilter || 'all',
    system_filter: systemFilter || 'all',
    grades: await gradesList(),
    systems: await systemsList(),
    partial,
    elapsed_days: elapsedDays,
    compare_note: partial
      ? `مقارنة بنفس الأيام: ${elapsedDays} أيام من الأسبوع ده مقابل نفس ${elapsedDays} أيام من الأسبوع اللي فات`
      : 'مقارنة أسبوع كامل بأسبوع كامل',
  };
}

router.get('/weekly', requireAuth, async (req, res) => {
  const offset = Math.max(-52, Math.min(2, Number(req.query.week_offset) || 0));
  const group = req.query.group || 'all';
  const grade = req.query.grade || 'all';
  const system = req.query.system || 'all';
  res.json(await buildWeekly(req.user, offset, group, grade, system, req.query.sort));
});

router.get('/weekly.csv', requireAuth, async (req, res) => {
  const offset = Math.max(-52, Math.min(2, Number(req.query.week_offset) || 0));
  const group = req.query.group || 'all';
  const grade = req.query.grade || 'all';
  const system = req.query.system || 'all';
  const data = await buildWeekly(req.user, offset, group, grade, system, req.query.sort);

  const esc = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const cmpLabel = data.partial ? ` (نفس ${data.elapsed_days} أيام)` : ' (أسبوع كامل)';
  const head = ['#', 'الطالب', 'المجموعة', 'النظام', 'الصف', 'الشعبة', ...data.days.map((d) => `${d.label} ${d.short}`), 'إجمالي الساعات', 'المتوسط اليومي', 'النقاط', 'الفرق في النقاط' + cmpLabel, 'الفرق في الساعات' + cmpLabel, 'ترتيب المجموعة'];
  const lines = [head.map(esc).join(',')];
  data.rows.forEach((r, i) => {
    lines.push(
      [
        i + 1,
        r.name,
        r.group_name || '',
        r.system || '',
        r.grade || '',
        r.section || '',
        ...r.hours,
        r.total_hours,
        r.avg_hours,
        r.points,
        r.delta_points,
        r.delta_hours,
        r.group_rank,
      ]
        .map(esc)
        .join(',')
    );
  });
  lines.push(['', 'الإجمالي', '', '', ...data.days.map(() => ''), data.totals.total_hours, data.totals.avg_hours, data.totals.points, data.totals.delta_points, '', ''].map(esc).join(','));

  const csv = '\uFEFF' + lines.join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="weekly-report-${data.week_start}.csv"`);
  res.send(csv);
});

/* ------------------------------------------------------------------- people */

async function recipientsFor(user) {
  const out = [];
  const add = (u) => {
    if (!u || u.id === user.id || !u.active) return;
    if (!out.some((o) => o.id === u.id)) out.push(u);
  };
  if (user.role === 'student') {
    if (user.group_id) add(await stmt.leaderOfGroup.get(user.group_id));
  } else if (user.role === 'leader') {
    if (user.group_id) (await stmt.studentsOfGroup.all(user.group_id)).forEach(add);
    (await stmt.supervisors.all()).forEach(add);
  } else if (user.role === 'supervisor') {
    (await stmt.allStudents.all()).forEach(add);
    (await db.prepare("SELECT u.*, g.name AS group_name FROM users u LEFT JOIN groups g ON g.id=u.group_id WHERE u.role='leader' AND u.active=1 ORDER BY u.name").all()).forEach(add);
    (await db.prepare("SELECT u.* FROM users u WHERE u.role='admin' AND u.active=1").all()).forEach(add);
  } else {
    (await db.prepare('SELECT u.*, g.name AS group_name FROM users u LEFT JOIN groups g ON g.id=u.group_id WHERE u.active=1 ORDER BY u.role, u.name').all()).forEach(add);
  }
  return out.map(publicUser);
}

router.get('/people', requireAuth, async (req, res) => {
  res.json({ people: await recipientsFor(req.user) });
});

function canMessage(user, target) {
  if (!target || target.id === user.id) return false;
  if (user.role === 'student') {
    return target.role === 'leader' && target.group_id === user.group_id;
  }
  if (user.role === 'leader') {
    if (target.role === 'supervisor') return true;
    return target.role === 'student' && target.group_id === user.group_id;
  }
  if (user.role === 'supervisor') {
    return ['student', 'leader', 'admin'].includes(target.role);
  }
  return true;
}

/* ----------------------------------------------------------------- messages */

router.get('/messages', requireAuth, async (req, res) => {
  const user = req.user;
  const inbox = (await db.prepare(
      `SELECT m.*, u.name AS from_name, u.role AS from_role, g.name AS from_group
       FROM messages m JOIN users u ON u.id = m.from_id
       LEFT JOIN groups g ON g.id = u.group_id
       WHERE m.to_id = ? ORDER BY m.created_at DESC LIMIT 200`
    )
    .all(user.id))
    .map((m) => ({
      id: m.id,
      body: m.body,
      from_name: m.from_name,
      from_role_label: D.ROLE_LABELS[m.from_role] || m.from_role,
      from_group: m.from_group,
      pinned: !!m.pinned,
      created_at: isoUtc(m.created_at),
      read_at: isoUtc(m.read_at),
    }));
  const sent = (await db.prepare(
      `SELECT m.*, u.name AS to_name, u.role AS to_role
       FROM messages m JOIN users u ON u.id = m.to_id
       WHERE m.from_id = ? ORDER BY m.created_at DESC LIMIT 200`
    )
    .all(user.id))
    .map((m) => ({
      id: m.id,
      body: m.body,
      to_name: m.to_name,
      to_role_label: D.ROLE_LABELS[m.to_role] || m.to_role,
      created_at: isoUtc(m.created_at),
      read_at: isoUtc(m.read_at),
    }));
  res.json({ inbox, sent, people: await recipientsFor(user) });
});

router.post('/messages', requireAuth, async (req, res) => {
  const user = req.user;
  const toId = Number((req.body || {}).to_id);
  const body = String((req.body || {}).body || '').trim();
  if (!body) return fail(res, 400, 'اكتب نص الرسالة.');
  if (body.length > 2000) return fail(res, 400, 'الرسالة طويلة أوي.');
  const target = await stmt.userById.get(toId);
  if (!target) return fail(res, 404, 'المستلم مش موجود.');
  if (!canMessage(user, target)) return fail(res, 403, 'مالكش صلاحية تبعت للشخص ده.');

  const pinned = user.role === 'supervisor' && target.role === 'student' ? 1 : 0;
  const info = await db.prepare("INSERT INTO messages (from_id, to_id, body, pinned, created_at) VALUES (?,?,?,?,datetime('now'))")
    .run(user.id, target.id, body, pinned);
  res.json({ ok: true, id: info.lastInsertRowid, pinned: !!pinned });
});

router.post('/messages/read', requireAuth, async (req, res) => {
  const ids = Array.isArray((req.body || {}).ids) ? req.body.ids.map(Number).filter(Boolean) : [];
  if (!ids.length) return res.json({ ok: true, updated: 0 });
  const stmtRead = await db.prepare("UPDATE messages SET read_at = datetime('now') WHERE id = ? AND to_id = ? AND read_at IS NULL");
  let updated = 0;
  for (const id of ids) updated += (await stmtRead.run(id, req.user.id)).changes;
  res.json({ ok: true, updated });
});

/* ------------------------------------------- تقرير الطالب الأسبوعي والنِسب */

// النِسب بتتحسب على الأيام اللي عدّت بس، عشان يوم الثلاثاء مايبانش فشل ٦٠٪
function expectedHoursFor(elapsedDays) {
  return Math.round((D.TARGET_STUDY || 6) * elapsedDays * 10) / 10;
}

function percentPair(hours, expected) {
  if (!expected) return { commitment_pct: 0, shortfall_pct: 0, shortfall_hours: 0 };
  const done = Math.max(0, Math.min(hours, expected * 10));
  const commitment = Math.round((done / expected) * 100);
  const shortfallHours = Math.max(0, Math.round((expected - hours) * 10) / 10);
  return {
    commitment_pct: commitment, // ممكن يعدي ١٠٠ لو الطالب زوّد — بنعرضه زي ما هو
    shortfall_hours: shortfallHours,
    shortfall_pct: Math.round((shortfallHours / expected) * 100),
  };
}

function bandOf(pct) {
  if (pct >= 80) return 'pass';
  if (pct >= 50) return 'warn';
  return 'short';
}

async function studentWeekReport(student, weekOffset) {
  const today = D.todayStr();
  const baseStart = D.weekStartOf(today);
  const start = D.addDays(baseStart, weekOffset * 7);
  const days = D.weekDaysOf(start);
  const isCurrent = start === baseStart;
  const elapsed = isCurrent ? ((D.parseDay(today).getUTCDay() + 1) % 7) + 1 : 7;

  const rows = await stmt.sheetsRange.all(student.id, days[0], days[6]);
  const byDay = new Map(rows.map((r) => [r.day, r]));
  const prayers = await db.prepare(
    'SELECT day, COUNT(*) AS n FROM prayer_logs WHERE student_id = ? AND day BETWEEN ? AND ? GROUP BY day'
  ).all(student.id, days[0], days[6]);
  const prayerMap = new Map(prayers.map((p) => [p.day, p.n]));
  const adhkar = await db.prepare(
    'SELECT day, SUM(CASE WHEN count >= target AND target > 0 THEN 1 ELSE 0 END) AS done, COUNT(*) AS total FROM adhkar_logs WHERE student_id = ? AND day BETWEEN ? AND ? GROUP BY day'
  ).all(student.id, days[0], days[6]);
  const adhkarMap = new Map(adhkar.map((a) => [a.day, a]));

  const dayRows = days.map((d) => {
    const r = byDay.get(d);
    const ad = adhkarMap.get(d);
    return {
      day: d,
      label: D.weekdayOf(d),
      short: D.shortDate(d),
      hours: r ? Math.round(r.study_hours * 10) / 10 : 0,
      points: r ? r.points : 0,
      sleep_hours: r ? Math.round(r.sleep_hours * 10) / 10 : null,
      completion: r ? r.completion : 0,
      saved: !!r,
      prayers: prayerMap.get(d) || 0,
      adhkar_done: ad ? Number(ad.done) || 0 : 0,
      adhkar_total: ad ? Number(ad.total) || 0 : 0,
    };
  });

  const totalHours = Math.round(dayRows.reduce((a, d) => a + d.hours, 0) * 10) / 10;
  const points = dayRows.reduce((a, d) => a + d.points, 0);
  const expected = expectedHoursFor(elapsed);
  const pcts = percentPair(totalHours, expected);

  // مقارنة بنفس الأيام من الأسبوع اللي فات
  const prev = await rangeTotals(student.id, D.addDays(start, -7), elapsed);
  const prevExpected = expected;
  const prevPcts = percentPair(prev.total_hours, prevExpected);

  const rank = await groupRankOf(student, today);

  return {
    student: { id: student.id, name: student.name, group_name: student.group_name || null },
    week_start: start,
    week_end: days[6],
    week_label: `${D.arabicDate(start, false)} — ${D.arabicDate(days[6], false)}`,
    week_offset: weekOffset,
    partial: isCurrent && elapsed < 7,
    elapsed_days: elapsed,
    days: dayRows,
    totals: {
      hours: totalHours,
      points,
      avg_hours: Math.round((totalHours / elapsed) * 10) / 10,
      saved_days: dayRows.filter((d) => d.saved).length,
      expected_hours: expected,
      ...pcts,
      band: bandOf(pcts.commitment_pct),
      streak: await computeStreak(student.id, today),
      rank: rank.rank,
      group_size: rank.size,
    },
    compare: {
      same_days: elapsed,
      prev_hours: prev.total_hours,
      prev_points: prev.points,
      prev_commitment_pct: prevPcts.commitment_pct,
      delta_hours: Math.round((totalHours - prev.total_hours) * 10) / 10,
      delta_points: points - prev.points,
      delta_commitment: pcts.commitment_pct - prevPcts.commitment_pct,
    },
    definitions: {
      commitment: `نسبة الالتزام = الساعات اللي عملها ÷ (٦ ساعات × ${elapsed} ${elapsed === 1 ? 'يوم' : 'أيام'} عدّت من الأسبوع)`,
      shortfall: 'نسبة التقصير = الساعات الناقصة عن نفس المتوقع ÷ المتوقع',
      progress: 'نسبة إتمام الورقة = بنود اليوم اللي اتعلّمت من إجمالي بنود الورقة',
    },
  };
}

async function groupRankOf(student, today) {
  const start = D.weekStartOf(today);
  const mates = student.group_id ? await stmt.studentsOfGroup.all(student.group_id) : [student];
  const scored = [];
  for (const m of mates) {
    const w = await weekTotals(m.id, start);
    scored.push({ id: m.id, points: w.points, hours: w.total_hours });
  }
  scored.sort((a, b) => b.points - a.points || b.hours - a.hours);
  const i = scored.findIndex((x) => x.id === student.id);
  return { rank: i >= 0 ? i + 1 : null, size: scored.length };
}

router.get('/students/:id/weekly', requireAuth, async (req, res) => {
  const student = await stmt.userById.get(Number(req.params.id));
  if (!student || (student.role !== 'student' && !student.is_student)) return fail(res, 404, 'الطالب مش موجود.');
  if (!canSeeStudent(req.user, student)) return fail(res, 403, 'مالكش صلاحية تشوف تقرير الطالب ده.');
  const offset = Math.max(-52, Math.min(2, Number(req.query.week_offset) || 0));

  // التنقل بين الطلاب بنفس ترتيب القايمة اللي جاي منها
  const list = (await visibleStudents(req.user, 'all')).filter((s) => s.id !== student.id);
  const idx = list.findIndex((s) => s.id === student.id);
  const allIds = (await visibleStudents(req.user, 'all')).map((s) => s.id);
  const pos = allIds.indexOf(student.id);

  res.json({
    ...(await studentWeekReport(student, offset)),
    nav: {
      index: pos,
      count: allIds.length,
      prev_id: pos > 0 ? allIds[pos - 1] : null,
      next_id: pos >= 0 && pos < allIds.length - 1 ? allIds[pos + 1] : null,
    },
  });
});

/* -------------------------------------------------------------------- group */

router.get('/group', requireAuth, async (req, res) => {
  const user = req.user;
  const today = D.todayStr();
  const start = D.weekStartOf(today);
  const students = await Promise.all((await visibleStudents(user, 'all')).map(async (s) => {
    const sheet = sheetRow(await stmt.sheet.get(s.id, today));
    const week = await weekTotals(s.id, start);
    return {
      ...publicUser(s),
      today_study: sheet ? sheet.study_hours : 0,
      today_points: sheet ? sheet.points : 0,
      today_completion: sheet ? sheet.completion : 0,
      saved_today: !!sheet,
      week_points: week.points,
      week_hours: week.total_hours,
      short_days: week.short_days,
      streak: await computeStreak(s.id, today),
    };
  }));
  const groups = [];
  for (const g of (await stmt.groups.all()).filter((x) => user.role !== 'leader' || x.id === user.group_id)) {
      const inGroup = students.filter((s) => s.group_id === g.id);
      const leader = await stmt.leaderOfGroup.get(g.id);
      groups.push({
        id: g.id,
        name: g.name,
        grade: g.grade,
        system: g.system,
        section: g.section,
        leader_name: leader ? leader.name : null,
        students: inGroup.length,
        avg_week_points: inGroup.length ? Math.round(inGroup.reduce((a, s) => a + s.week_points, 0) / inGroup.length) : 0,
        avg_study_today: inGroup.length
          ? Math.round((inGroup.reduce((a, s) => a + s.today_study, 0) / inGroup.length) * 10) / 10
          : 0,
      });
  }
  res.json({
    today,
    today_label: D.arabicDate(today),
    students,
    groups,
    grades: await gradesList(),
    section_missing_count: students.filter((s) => s.section_missing).length,
    people: await recipientsFor(user),
  });
});

/* -------------------------------------------------------------------- codes */

// قائد المجموعة والمشرف العام بيعملوا أكواد لأي حد (ما عدا حسابات الأدمن)
function canCreateCodeFor(user, target) {
  if (!target || !target.active) return false;
  if (target.role === 'admin') return false;          // مفيش كود لحساب أدمن
  if (user.role === 'admin') return true;
  if (user.role === 'supervisor') return true;        // المشرف العام: أي حد ما عدا الأدمن
  if (user.role === 'leader') return target.role === 'student'; // القائد: أي طالب في المعهد، مش قادة ولا مشرفين
  return false;
}

// قيمة الكود تظهر لصاحب الحساب، ولمين عمله، وللأدمن، ولقائد المجموعة على طلابه
function codeVisible(user, c) {
  if (user.role === 'admin') return true;
  if (Number(c.created_by) === Number(user.id)) return true;
  if (Number(c.user_id) === Number(user.id)) return true;
  if ((user.role === 'leader' || user.role === 'supervisor') && c.role === 'student') {
    return Number(c.group_id) === Number(user.group_id);
  }
  return false;
}

async function codeRows(user) {
  const rows = (await db.prepare(
      `SELECT c.*, u.name, u.role, u.group_id, g.name AS group_name, cb.name AS created_by_name
       FROM codes c JOIN users u ON u.id = c.user_id
       LEFT JOIN groups g ON g.id = u.group_id
       LEFT JOIN users cb ON cb.id = c.created_by
       ORDER BY c.created_at DESC, c.id DESC`
    )
    .all())
    .filter((c) => {
      if (c.role === 'admin') return false; // مفيش كود لحساب أدمن، حتى للأدمن نفسه
      if (user.role === 'admin') return true;
      if (user.role === 'supervisor' || user.role === 'leader') {
        // اللي عمله بنفسه (لأي حد) + كوده هو + أكواد طلاب مجموعته.
        // مش بيشوف أكواد قادة/مشرفين تانيين ولا طلاب مجموعة تانية خالص.
        return (
          Number(c.created_by) === Number(user.id) ||
          Number(c.user_id) === Number(user.id) ||
          (c.role === 'student' && Number(c.group_id) === Number(user.group_id))
        );
      }
      return false;
    });
  return rows.map((c) => ({
    id: c.id,
    // قيمة الكود بتظهر لصاحبه وللأدمن بس — غير كده بتتمسك (••••) عشان الشاشة تفضل مفيدة
    // من غير ما حد يقرأ كود حد تاني وياخد جلسة بيه.
    code: codeVisible(user, c) ? c.code : '••••',
    masked: !codeVisible(user, c),
    person: c.name,
    role: c.role,
    role_label: D.ROLE_LABELS[c.role] || c.role,
    group_id: c.group_id,
    group_name: c.group_name,
    max_uses: c.max_uses,
    uses: c.uses,
    reusable: c.max_uses === 0,
    active: !!c.active,
    remaining: c.max_uses === 0 ? null : Math.max(0, c.max_uses - c.uses),
    created_by_name: c.created_by_name,
    created_at: isoUtc(c.created_at),
    last_used_at: isoUtc(c.last_used_at),
  }));
}

router.get('/codes', requireAuth, async (req, res) => {
  const user = req.user;
  if (user.role === 'student') return fail(res, 403, 'مالكش صلاحية.');
  // القايمة بتطابق نفس صلاحية إنشاء الكود بالظبط
  const people = user.role === 'leader'
    ? await db.prepare(
        `SELECT u.*, g.name AS group_name FROM users u LEFT JOIN groups g ON g.id=u.group_id
         WHERE u.active=1 AND u.role='student' ORDER BY g.name, u.name`
      ).all()
    : await db.prepare(
        `SELECT u.*, g.name AS group_name FROM users u LEFT JOIN groups g ON g.id=u.group_id
         WHERE u.active=1 AND u.role <> 'admin' ORDER BY u.role, u.name`
      ).all();
  people.sort((a, b) => String(a.role).localeCompare(String(b.role)) || byArabicName(a, b));
  res.json({
    codes: await codeRows(user),
    people: people.map(publicUser),
    groups: await stmt.groups.all(),
    can_manage_people: user.role === 'admin' || user.role === 'supervisor',
    can_add_students: isStaff(user),
  });
});

router.post('/codes', requireAuth, async (req, res) => {
  const user = req.user;
  if (user.role === 'student') return fail(res, 403, 'مالكش صلاحية.');
  const body = req.body || {};
  const target = await stmt.userById.get(Number(body.user_id));
  if (!target) return fail(res, 404, 'اختار الشخص الأول.');
  if (!canCreateCodeFor(user, target)) return fail(res, 403, 'مالكش صلاحية تعمل كود للشخص ده.');

  const reusable = body.reusable !== false;
  const maxUses = reusable ? 0 : Math.max(1, Math.min(100, Number(body.max_uses) || 1));
  const custom = String(body.code || '').trim();
  let code;
  if (custom) {
    if (!/^[A-Za-z0-9_-]{4,32}$/.test(custom)) return fail(res, 400, 'الكود لازم حروف وأرقام إنجليزي من 4 لـ 32 حرف.');
    if (await db.prepare('SELECT 1 FROM codes WHERE code = ?').get(custom)) return fail(res, 400, 'الكود ده موجود بالفعل.');
    code = custom;
  } else {
    code = await makeCode(codePrefix(target));
  }
  const info = await db.prepare('INSERT INTO codes (code, user_id, max_uses, created_by) VALUES (?,?,?,?)')
    .run(code, target.id, maxUses, user.id);
  res.json({ ok: true, id: info.lastInsertRowid, code, person: target.name, reusable, max_uses: maxUses });
});

router.post('/codes/:id/toggle', requireAuth, async (req, res) => {
  const user = req.user;
  const row = await db.prepare('SELECT * FROM codes WHERE id = ?').get(Number(req.params.id));
  if (!row) return fail(res, 404, 'الكود مش موجود.');
  const target = await stmt.userById.get(row.user_id);
  if (!canCreateCodeFor(user, target)) return fail(res, 403, 'مالكش صلاحية.');
  await db.prepare('UPDATE codes SET active = ? WHERE id = ?').run(row.active ? 0 : 1, row.id);
  res.json({ ok: true, active: !row.active });
});

router.delete('/codes/:id', requireAuth, async (req, res) => {
  const user = req.user;
  const row = await db.prepare('SELECT * FROM codes WHERE id = ?').get(Number(req.params.id));
  if (!row) return fail(res, 404, 'الكود مش موجود.');
  const target = await stmt.userById.get(row.user_id);
  if (!canCreateCodeFor(user, target)) return fail(res, 403, 'مالكش صلاحية.');
  await db.prepare('DELETE FROM codes WHERE id = ?').run(row.id);
  res.json({ ok: true });
});

/* ------------------------------------------------------------------- people */

router.post('/students', requireAuth, async (req, res) => {
  const user = req.user;
  if (!isStaff(user)) return fail(res, 403, 'مالكش صلاحية.');
  const body = req.body || {};
  const name = String(body.name || '').trim();
  if (name.length < 3) return fail(res, 400, 'اكتب اسم الطالب كامل.');
  const groupId = Number(body.group_id) || user.group_id;
  if (!groupId) return fail(res, 400, 'اختار المجموعة.');
  if (!await stmt.groupById.get(groupId)) return fail(res, 400, 'المجموعة مش موجودة.');
  const stage = String(body.stage || '').trim() || null;
  const system = body.system ? String(body.system) : null;
  const section = body.section ? String(body.section) : null;
  const grp = await stmt.groupById.get(groupId);
  const st = sectionState({ stage, system, section }, { system: grp.system, grade: grp.grade, section: grp.section });
  if (SUBJECTS_ENABLED && st.missing) return fail(res, 400, `الصف ده فيه شعب (${st.options.join(' · ')}) — لازم تحدد شعبة الطالب.`);
  const info = await db.prepare("INSERT INTO users (name, role, group_id, stage, system, section, created_at) VALUES (?, 'student', ?, ?, ?, ?, datetime('now'))")
    .run(name, groupId, stage, system, section);
  const studentId = info.lastInsertRowid;
  const reusable = body.reusable !== false;
  const code = await makeCode('STU');
  await db.prepare('INSERT INTO codes (code, user_id, max_uses, created_by) VALUES (?,?,?,?)').run(
    code,
    studentId,
    reusable ? 0 : Math.max(1, Number(body.max_uses) || 1),
    user.id
  );
  res.json({ ok: true, student: publicUser(await stmt.userById.get(studentId)), code, reusable });
});

router.post('/people', requireAuth, async (req, res) => {
  const user = req.user;
  if (!['admin', 'supervisor'].includes(user.role)) return fail(res, 403, 'الأدمن والمشرف العام بس اللي بيضيفوا الناس بالاسم.');
  const body = req.body || {};
  const name = String(body.name || '').trim();
  const role = String(body.role || '');
  if (name.length < 3) return fail(res, 400, 'اكتب الاسم كامل.');
  const allowed = user.role === 'admin' ? ['leader', 'supervisor', 'admin', 'student'] : ['leader', 'student'];
  if (!allowed.includes(role)) return fail(res, 400, 'الدور غير صحيح أو مالكش صلاحية عليه.');
  const groupId = body.group_id ? Number(body.group_id) : null;
  if (role === 'leader' && !groupId) return fail(res, 400, 'قائد المجموعة لازم يكون له مجموعة.');
  const stage = String(body.stage || '').trim() || null;
  const system = body.system ? String(body.system) : null;
  const section = body.section ? String(body.section) : null;
  if (role === 'student') {
    const grp = groupId ? await stmt.groupById.get(groupId) : null;
    const st = sectionState({ stage, system, section }, grp ? { system: grp.system, grade: grp.grade, section: grp.section } : {});
    if (SUBJECTS_ENABLED && st.missing) return fail(res, 400, `الصف ده فيه شعب (${st.options.join(' · ')}) — لازم تحدد شعبة الطالب.`);
  }
  const info = await db.prepare("INSERT INTO users (name, role, group_id, stage, system, section, created_at) VALUES (?,?,?,?,?,?,datetime('now'))").run(name, role, groupId, stage, system, section);
  const person = await stmt.userById.get(info.lastInsertRowid);
  let code = null;
  if (body.with_code !== false) {
    code = await makeCode(codePrefix(person));
    await db.prepare('INSERT INTO codes (code, user_id, max_uses, created_by) VALUES (?,?,?,?)').run(code, person.id, 0, user.id);
  }
  res.json({ ok: true, person: publicUser(person), code });
});

router.post('/groups', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return fail(res, 403, 'الأدمن بس.');
  const body = req.body || {};
  const name = String(body.name || '').trim();
  if (name.length < 2) return fail(res, 400, 'اكتب اسم المجموعة.');
  const grade = String(body.grade || '').trim() || null;
  const system = body.system ? String(body.system) : null;
  const section = body.section ? String(body.section) : null;
  const info = await db.prepare("INSERT INTO groups (name, grade, system, section, created_at) VALUES (?,?,?,?,datetime('now'))").run(name, grade, system, section);
  res.json({ ok: true, group: { id: info.lastInsertRowid, name, grade, system, section } });
});

router.patch('/users/:id', requireAuth, async (req, res) => {
  const user = req.user;
  const target = await stmt.userById.get(Number(req.params.id));
  if (!target) return fail(res, 404, 'الشخص مش موجود.');
  const body = req.body || {};
  const adminOnly = body.role !== undefined || body.group_id !== undefined || body.active !== undefined || body.system !== undefined || body.section !== undefined || body.is_student !== undefined;
  if (adminOnly && user.role !== 'admin') return fail(res, 403, 'الأدمن بس.');
  if (!adminOnly && !canCreateCodeFor(user, target)) return fail(res, 403, 'مالكش صلاحية.');

  const name = body.name !== undefined ? String(body.name).trim() : target.name;
  const stage = body.stage !== undefined ? String(body.stage).trim() || null : target.stage;
  const groupId = body.group_id !== undefined ? (body.group_id ? Number(body.group_id) : null) : target.group_id;
  const pickText = (v) => (v == null || String(v) === 'null' ? null : String(v).trim() || null);
  const system = body.system !== undefined ? pickText(body.system) : (target.system || null);
  const section = body.section !== undefined ? pickText(body.section) : (target.section || null);
  const active = body.active !== undefined ? (body.active ? 1 : 0) : target.active;
  const isStudent = body.is_student !== undefined ? (body.is_student ? 1 : 0) : (target.is_student ? 1 : 0);
  const role = body.role !== undefined ? String(body.role) : target.role;
  if (!['student', 'leader', 'supervisor', 'admin'].includes(role)) return fail(res, 400, 'الدور غير صحيح.');

  const grpAfter = groupId ? await stmt.groupById.get(groupId) : null;
  const stAfter = sectionState({ stage, system, section }, grpAfter ? { system: grpAfter.system, grade: grpAfter.grade, section: grpAfter.section } : {});
  if (SUBJECTS_ENABLED && role === 'student' && stAfter.missing) {
    return fail(res, 400, `النظام/الصف ده فيه شعب (${stAfter.options.join(' · ')}) — لازم تحدد الشعبة في نفس الخطوة.`);
  }
  const before = (await subjectsFor(ctxOf(target))).map((x) => x.id).sort();
  await db.prepare('UPDATE users SET name = ?, stage = ?, group_id = ?, active = ?, role = ?, system = ?, section = ?, is_student = ? WHERE id = ?').run(
    name,
    stage,
    groupId,
    active,
    role,
    system,
    section,
    isStudent,
    target.id
  );
  if (!active) await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
  const updated = await stmt.userById.get(target.id);
  const after = (await subjectsFor(ctxOf(updated))).map((x) => x.id).sort();
  const added = after.filter((id) => !before.includes(id)).length;
  const removed = before.filter((id) => !after.includes(id)).length;
  res.json({
    ok: true,
    person: publicUser(updated),
    subjects_changed: { added, removed, total: after.length, kept_history: true },
  });
});


/* -------------------------------------------------------------- يوم الطالب */

// Display fallback only. Push delivery keeps its separate location in notify.js.
// GeoNames city centre: https://www.geonames.org/349076/shubra-al-khaymah.html
const DISPLAY_DEFAULT_LOCATION = { lat: 30.12511, lng: 31.25053, city: 'شبرا الخيمة' };

function prayerSchedule(date, settings, now = new Date(), isToday = date === D.todayStr()) {
  const custom = settings.lat != null && settings.lng != null;
  const location = custom
    ? { lat: settings.lat, lng: settings.lng, city: settings.city || 'موقعك' }
    : DISPLAY_DEFAULT_LOCATION;
  const prayer = dayPrayers(date, location.lat, location.lng, D.TZ, now, custom ? METHODS.mwl : METHODS.egyptian);
  prayer.location = { ...location, custom };
  if (!custom) prayer.calculation = 'حساب محلي بالطريقة المصرية';
  prayer.is_today = isToday;
  if (!isToday) prayer.next = null;
  return prayer;
}

async function settingsOf(userId) {
  const row = await db.prepare('SELECT * FROM user_settings WHERE user_id = ?').get(userId);
  return row || { user_id: userId, lat: null, lng: null, city: null, theme: 'light' };
}

async function subjectsList() {
  return await db.prepare("SELECT * FROM subjects WHERE active = 1 ORDER BY CASE kind WHEN 'religious' THEN 0 ELSE 1 END, sort, id").all();
}

// كتالوج الأدمن: كل المواد، حتى المخفية والمقفولة، لصف/شعبة معينة
async function subjectCatalog({ system, grade, section, includeInactive = false } = {}) {
  const rows = await db.prepare('SELECT * FROM subjects ORDER BY system, grade, section, sort, id').all();
  return rows
    .filter((s) => includeInactive || s.active)
    .filter((s) => !system || s.system === system || s.system === 'all')
    .filter((s) => !grade || !s.grade || s.grade === grade)
    .filter((s) => section === undefined || !s.section || s.section === section)
    .sort(D.subjectOrder);
}

/** المواد اللي بتظهر لطالب معيّن حسب نظامه وصفه وشعبته */
async function subjectsFor(ctx) {
  const rows = await db.prepare("SELECT * FROM subjects WHERE active = 1 AND hidden = 0 ORDER BY sort, id").all();
  return rows.filter((s) => D.subjectApplies(ctx, s)).sort(D.subjectOrder);
}

async function subjectProgress(student, weekStart) {
  const studentId = typeof student === 'object' ? student.id : student;
  const ctx = typeof student === 'object' ? ctxOf(student) : null;
  const days = D.weekDaysOf(weekStart);
  const rows = await db.prepare('SELECT subject_id, SUM(minutes) AS m FROM subject_logs WHERE student_id = ? AND day BETWEEN ? AND ? GROUP BY subject_id')
    .all(studentId, days[0], days[6]);
  const map = new Map(rows.map((r) => [r.subject_id, r.m]));
  const list = ctx ? await subjectsFor(ctx) : await subjectsList();
  return list.map((s) => {
    const minutes = map.get(s.id) || 0;
    const target = s.weekly_target_minutes || 0;
    return {
      id: s.id,
      name: s.name,
      kind: s.kind,
      system: s.system,
      counts_total: s.counts_total ? 1 : 0,
      minutes,
      target,
      pct: target ? Math.min(100, Math.round((minutes / target) * 100)) : 0,
    };
  });
}

async function timerState(studentId, day) {
  const open = await db.prepare('SELECT * FROM study_sessions WHERE student_id = ? AND ended_at IS NULL ORDER BY id DESC LIMIT 1')
    .get(studentId);
  const total = (await db.prepare('SELECT COALESCE(SUM(minutes),0) AS m FROM study_sessions WHERE student_id = ? AND day = ?').get(studentId, day)).m;
  return {
    running: !!open,
    started_at: open ? isoUtc(open.started_at) : null,
    subject_id: open ? open.subject_id : null,
    session_id: open ? open.id : null,
    minutes_today: total,
    minutes_open: open ? Math.max(0, Math.round((Date.now() - Date.parse(open.started_at + 'Z')) / 60000)) : 0,
  };
}

async function recalcSheet(studentId, day) {
  const row = await stmt.sheet.get(studentId, day);
  if (!row) return null;
  let items = [];
  try {
    items = JSON.parse(row.items || '[]');
  } catch (_) {}
  const timer = (await db.prepare('SELECT COALESCE(SUM(minutes),0) AS m FROM study_sessions WHERE student_id = ? AND day = ?').get(studentId, day)).m;
  const manual = row.manual_hours != null ? row.manual_hours : row.study_hours;
  const total = Math.round((manual + timer / 60) * 10) / 10;
  const calc = D.computeSheet(items, total);
  await db.prepare(
    `UPDATE sheets SET manual_hours = ?, timer_minutes = ?, study_hours = ?, points = ?, completion = ?, updated_at = datetime('now')
     WHERE student_id = ? AND day = ?`
  ).run(manual, timer, total, calc.points, calc.completion, studentId, day);
  return { manual, timer, total, calc };
}

async function addSubjectMinutes(studentId, day, subjectId, minutes) {
  if (!subjectId) return;
  const m = Math.max(1, Math.min(600, Math.round(minutes)));
  await db.prepare(
    `INSERT INTO subject_logs (student_id, day, subject_id, minutes) VALUES (?,?,?,?)
     ON CONFLICT (student_id, day, subject_id) DO UPDATE SET minutes = subject_logs.minutes + excluded.minutes`
  ).run(studentId, day, subjectId, m);
}

async function buildDay(student, date, now = new Date()) {
  const today = D.todayStr();
  const settings = await settingsOf(student.id);
  const prayer = prayerSchedule(date, settings, now, date === today);
  const logs = await db.prepare('SELECT prayer, place FROM prayer_logs WHERE student_id = ? AND day = ?').all(student.id, date);
  const logMap = new Map(logs.map((l) => [l.prayer, l.place]));
  prayer.times = prayer.times.map((t) => ({ ...t, place: logMap.get(t.key) || null }));
  prayer.logged_count = logs.length;
  prayer.mosque_count = logs.filter((l) => l.place === 'mosque').length;

  const counts = await db.prepare('SELECT adhkar, count FROM adhkar_logs WHERE student_id = ? AND day = ?').all(student.id, date);
  const countMap = new Map(counts.map((c) => [c.adhkar, c.count]));
  const adhkar = D.ADHKAR.map((a) => ({ ...a, count: countMap.get(a.key) || 0, done: (countMap.get(a.key) || 0) >= a.target }));

  const review = (await db.prepare(
      `SELECT r.*, s.name AS subject_name FROM review_items r
       LEFT JOIN subjects s ON s.id = r.subject_id
       WHERE r.student_id = ? ORDER BY (r.status = 'open') DESC, r.id DESC LIMIT 40`
    )
    .all(student.id))
    .map((r) => ({ id: r.id, title: r.title, subject_name: SUBJECTS_ENABLED ? r.subject_name : null, note: r.note, status: r.status, created_at: isoUtc(r.created_at) }));

  const sheet = sheetRow(await stmt.sheet.get(student.id, date));
  const timer = await timerState(student.id, date);
  const totalStudy = Math.round(((sheet ? sheet.manual_hours || 0 : 0) + timer.minutes_today / 60) * 10) / 10;

  return {
    date,
    date_label: D.arabicDate(date),
    is_today: date === today,
    prayer,
    timer: { ...timer, total_study_hours: totalStudy },
    adhkar,
    subjects: SUBJECTS_ENABLED ? await subjectProgress(student, D.weekStartOf(date)) : [],
    review,
    sheet: sheet ? { ...sheet, manual_hours: sheet.manual_hours, timer_minutes: sheet.timer_minutes, study_hours: totalStudy } : null,
    theme: settings.theme || 'light',
  };
}

async function dayTarget(req) {
  const user = req.user;
  if (req.query.student_id && Number(req.query.student_id) !== user.id) {
    const target = await stmt.userById.get(Number(req.query.student_id));
    if (!canSeeStudent(user, target)) return null;
    return target;
  }
  return user;
}

router.get('/day', requireAuth, async (req, res) => {
  const student = await dayTarget(req);
  if (!student) return fail(res, 403, 'مالكش صلاحية.');
  const date = D.isValidDay(req.query.date) ? req.query.date : D.todayStr();
  res.json(await buildDay(student, date));
});

/* ------------------------------------------------------------------ مؤقّت */

router.post('/timer/start', requireAuth, async (req, res) => {
  if (req.user.role !== 'student') return fail(res, 403, 'المؤقّت للطلبة.');
  const today = D.todayStr();
  const open = await db.prepare('SELECT * FROM study_sessions WHERE student_id = ? AND ended_at IS NULL').get(req.user.id);
  if (open) return res.json({ ok: true, already: true, timer: await timerState(req.user.id, today) });
  const subjectId = Number((req.body || {}).subject_id) || null;
  await db.prepare("INSERT INTO study_sessions (student_id, day, subject_id, started_at, source) VALUES (?,?,?,datetime('now'),'timer')").run(
    req.user.id,
    today,
    subjectId
  );
  res.json({ ok: true, timer: await timerState(req.user.id, today) });
});

router.post('/timer/stop', requireAuth, async (req, res) => {
  if (req.user.role !== 'student') return fail(res, 403, 'المؤقّت للطلبة.');
  const today = D.todayStr();
  const open = await db.prepare('SELECT * FROM study_sessions WHERE student_id = ? AND ended_at IS NULL').get(req.user.id);
  if (!open) return fail(res, 400, 'مفيش مؤقّت شغال.');
  const minutes = Math.max(1, Math.round((Date.now() - Date.parse(open.started_at + 'Z')) / 60000));
  const subjectId = Number((req.body || {}).subject_id) || open.subject_id;
  await db.prepare("UPDATE study_sessions SET ended_at = datetime('now'), minutes = ?, subject_id = ? WHERE id = ?").run(minutes, subjectId, open.id);
  await addSubjectMinutes(req.user.id, open.day, subjectId, minutes);
  const recalc = await recalcSheet(req.user.id, open.day);
  res.json({ ok: true, minutes, timer: await timerState(req.user.id, today), sheet: recalc });
});

router.post('/timer/discard', requireAuth, async (req, res) => {
  const open = await db.prepare('SELECT * FROM study_sessions WHERE student_id = ? AND ended_at IS NULL').get(req.user.id);
  if (!open) return res.json({ ok: true });
  await db.prepare("DELETE FROM study_sessions WHERE id = ?").run(open.id);
  res.json({ ok: true, timer: await timerState(req.user.id, D.todayStr()) });
});

router.post('/subjects/:id/minutes', requireAuth, async (req, res) => {
  if (req.user.role !== 'student') return fail(res, 403, 'ده للطلبة.');
  const subject = await db.prepare('SELECT * FROM subjects WHERE id = ? AND active = 1').get(Number(req.params.id));
  if (!subject) return fail(res, 404, 'المادة مش موجودة.');
  const minutes = Math.max(1, Math.min(600, Number((req.body || {}).minutes) || 0));
  const today = D.todayStr();
  await addSubjectMinutes(req.user.id, today, subject.id, minutes);
  await db.prepare("INSERT INTO study_sessions (student_id, day, subject_id, started_at, ended_at, minutes, source) VALUES (?,?,?,datetime('now'),datetime('now'),?,'manual')").run(
    req.user.id,
    today,
    subject.id,
    minutes
  );
  await recalcSheet(req.user.id, today);
  res.json({ ok: true, day: await buildDay(req.user, today) });
});

/* ------------------------------------------------------------------ صلاة */

router.post('/prayer', requireAuth, async (req, res) => {
  if (req.user.role !== 'student') return fail(res, 403, 'ده للطلبة.');
  const body = req.body || {};
  const prayer = String(body.prayer || '');
  const place = String(body.place || '');
  const today = D.todayStr();
  const date = D.isValidDay(body.date) ? body.date : today;
  if (!['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'].includes(prayer)) return fail(res, 400, 'الصلاة غير معروفة.');
  if (place && !['mosque', 'home'].includes(place)) return fail(res, 400, 'اختار في المسجد ولا في البيت.');
  if (!place) {
    await db.prepare('DELETE FROM prayer_logs WHERE student_id = ? AND day = ? AND prayer = ?').run(req.user.id, date, prayer);
  } else {
    await db.prepare(
      `INSERT INTO prayer_logs (student_id, day, prayer, place) VALUES (?,?,?,?)
       ON CONFLICT (student_id, day, prayer) DO UPDATE SET place = excluded.place, at = datetime('now')`
    ).run(req.user.id, date, prayer, place);
  }
  res.json({ ok: true, day: await buildDay(req.user, date) });
});

/* ------------------------------------------------------------------ أذكار */

router.post('/adhkar', requireAuth, async (req, res) => {
  if (req.user.role !== 'student') return fail(res, 403, 'ده للطلبة.');
  const body = req.body || {};
  const key = String(body.adhkar || '');
  const conf = D.ADHKAR.find((a) => a.key === key);
  if (!conf) return fail(res, 400, 'الذكر غير معروف.');
  const today = D.todayStr();
  const date = D.isValidDay(body.date) ? body.date : today;
  const current = await db.prepare('SELECT count FROM adhkar_logs WHERE student_id = ? AND day = ? AND adhkar = ?').get(req.user.id, date, key);
  const base = body.count != null ? Number(body.count) : (current ? current.count : 0) + 1;
  const count = Math.max(0, Math.min(conf.target * 10, Math.round(base) || 0));
  await db.prepare(
    `INSERT INTO adhkar_logs (student_id, day, adhkar, count, target) VALUES (?,?,?,?,?)
     ON CONFLICT (student_id, day, adhkar) DO UPDATE SET count = excluded.count, target = excluded.target`
  ).run(req.user.id, date, key, count, conf.target);
  res.json({ ok: true, adhkar: key, count, target: conf.target, done: count >= conf.target });
});

/* -------------------------------------------------------------- مراجعة */

router.get('/review', requireAuth, async (req, res) => {
  const student = await dayTarget(req);
  if (!student) return fail(res, 403, 'مالكش صلاحية.');
  const items = await db.prepare(
      `SELECT r.*, s.name AS subject_name FROM review_items r
       LEFT JOIN subjects s ON s.id = r.subject_id
       WHERE r.student_id = ? ORDER BY (r.status = 'open') DESC, r.id DESC LIMIT 40`
    )
    .all(student.id);
  res.json({ items: items.map((r) => ({ id: r.id, title: r.title, subject_name: r.subject_name, note: r.note, status: r.status })) });
});

router.post('/review', requireAuth, async (req, res) => {
  if (req.user.role !== 'student') return fail(res, 403, 'ده للطلبة.');
  const body = req.body || {};
  const title = String(body.title || '').trim();
  if (title.length < 2) return fail(res, 400, 'اكتب اسم الحاجة اللي محتاجة مراجعة.');
  const subjectId = Number(body.subject_id) || null;
  const info = await db.prepare('INSERT INTO review_items (student_id, title, subject_id, note) VALUES (?,?,?,?)')
    .run(req.user.id, title.slice(0, 200), subjectId, String(body.note || '').trim().slice(0, 400) || null);
  res.json({ ok: true, id: info.lastInsertRowid });
});

router.patch('/review/:id', requireAuth, async (req, res) => {
  const row = await db.prepare('SELECT * FROM review_items WHERE id = ?').get(Number(req.params.id));
  if (!row) return fail(res, 404, 'مش موجود.');
  if (row.student_id !== req.user.id && !canSeeStudent(req.user, await stmt.userById.get(row.student_id))) {
    return fail(res, 403, 'مالكش صلاحية.');
  }
  const status = (req.body || {}).status === 'done' ? 'done' : 'open';
  await db.prepare("UPDATE review_items SET status = ?, done_at = CASE WHEN ? = 'done' THEN datetime('now') ELSE NULL END WHERE id = ?").run(
    status,
    status,
    row.id
  );
  res.json({ ok: true, status });
});

router.delete('/review/:id', requireAuth, async (req, res) => {
  const row = await db.prepare('SELECT * FROM review_items WHERE id = ?').get(Number(req.params.id));
  if (!row) return fail(res, 404, 'مش موجود.');
  if (row.student_id !== req.user.id) return fail(res, 403, 'مالكش صلاحية.');
  await db.prepare('DELETE FROM review_items WHERE id = ?').run(row.id);
  res.json({ ok: true });
});

/* --------------------------------------- «ماذا استفدت من المحاضرة» */

// وقت العشاء يوم الجمعة بنفس طريقة مواقيت التطبيق ونفس موقع المستخدم،
// عشان الباب يفتح على وقت العشاء الحقيقي مش على ساعة ثابتة.
async function lectureWindow(user, weekDay) {
  const today = D.todayStr();
  const friday = D.isValidDay(weekDay) ? weekDay : LECTURE.latestFriday(today);
  const settings = await settingsOf(user.id);
  const sched = prayerSchedule(friday, settings, new Date(), friday === today);
  const isha = (sched.times || []).find((t) => t.key === 'isha') || null;
  const win = LECTURE.windowState({ today, friday, now: new Date(), ishaTs: isha ? isha.ts : null });
  return { ...win, isha_time: isha ? isha.time : null, city: (sched.location && sched.location.city) || null, today };
}

function lectureClosedMessage(win) {
  if (win.state === 'before') return 'الباب بيفتح الجمعة بعد العشاء.';
  if (win.state === 'waiting') return 'لسه ما دخلش وقت العشاء. الباب بيفتح بعد العشاء على طول.';
  return 'باب الكتابة اتقفل. المداخلة بتتقفل آخر يوم السبت.';
}

// مداخلات أسبوع معين. القائد بيشوف مجموعته بس، والمشرف والأدمن بيشوفوا الكل.
// المداخلة المخفية بتخرج من القائمة للكل ما عدا الأدمن، وبتفضل في الداتابيز للأبد.
async function lectureEntries(user, weekDay) {
  if (user.role !== 'leader' && user.role !== 'supervisor' && user.role !== 'admin') return [];
  const rows = await db.prepare(
      `SELECT b.*, u.name AS student_name, u.group_id AS student_group, g.name AS group_name,
              hb.name AS hidden_by_name
       FROM lecture_benefits b
       JOIN users u ON u.id = b.student_id
       LEFT JOIN groups g ON g.id = u.group_id
       LEFT JOIN users hb ON hb.id = b.hidden_by
       WHERE b.week_day = ?
       ORDER BY b.updated_at DESC, b.id DESC`
    )
    .all(weekDay);
  const scoped = user.role === 'leader' ? rows.filter((r) => r.student_group && r.student_group === user.group_id) : rows;
  if (user.role === 'admin') return scoped;
  return scoped.filter((r) => !r.hidden_at);
}

// أول أسبوع فتح فيه الباب: أول أسبوع متسجل في meta، أو أقدم مداخلة، أيهما أقدم.
// ده اللي بيخلي الأسبوع اللي محدش كتب فيه يظهر في الأرشيف كمان.
async function lectureFirstWeek(currentFriday) {
  const row = await db.prepare("SELECT value FROM meta WHERE key = 'lecture_first_week'").get();
  let first = row && row.value && D.isValidDay(row.value) ? row.value : null;
  const min = await db.prepare('SELECT MIN(week_day) AS d FROM lecture_benefits').get();
  if (min && min.d && (!first || min.d < first)) first = min.d;
  if (!first) {
    first = currentFriday;
    await db.prepare("INSERT INTO meta (key, value) VALUES ('lecture_first_week', ?) ON CONFLICT (key) DO NOTHING").run(first);
  }
  return first;
}

// أرشيف الأسابيع: كل أسبوع من أول واحد للأحدث، مفيش قطع ولا حد أقصى.
// القائمة دايمًا لآخر أسبوع (أسبوع النهارده)، حتى لو القائد فاتح أسبوع قديم.
async function lectureWeeks(user, latestFriday, selectedFriday) {
  const latest = latestFriday;
  let first = await lectureFirstWeek(latest);
  if (selectedFriday && selectedFriday < first) first = selectedFriday;
  const days = LECTURE.weekList(first, latest);
  const counts = new Map();
  // القائد بيعدّ مجموعته بس، والمشرف والأدمن بيعدّوا الكل
  const byGroup = user.role === 'leader';
  const rows = await db
    .prepare(
      `SELECT b.week_day, COUNT(*) AS n, SUM(CASE WHEN b.hidden_at IS NULL THEN 0 ELSE 1 END) AS hid
       FROM lecture_benefits b JOIN users u ON u.id = b.student_id
       ${byGroup ? 'WHERE u.group_id = ?' : ''}
       GROUP BY b.week_day`
    )
    .all(...(byGroup ? [user.group_id] : []));
  for (const r of rows) counts.set(r.week_day, { n: Number(r.n) || 0, hid: Number(r.hid) || 0 });
  return days.map((day) => {
    const c = counts.get(day) || { n: 0, hid: 0 };
    const label = D.arabicDate(day);
    return {
      week_day: day,
      label,
      short: D.arabicDate(day, false),
      month: D.arabicDate(day, false).split(' ').slice(1).join(' '),
      count: c.n - c.hid,
      total: user.role === 'admin' ? c.n : c.n - c.hid,
      hidden: user.role === 'admin' ? c.hid : null,
      is_current: day === (selectedFriday || latest),
    };
  });
}

// نفس الشكل بيتستخدم في /home وفي /lecture
async function lecturePayload(user, weekDay) {
  const win = await lectureWindow(user, weekDay);
  const base = {
    week_day: win.friday,
    week_label: D.arabicDate(win.friday),
    saturday_label: D.arabicDate(win.saturday),
    state: win.state,
    open: win.open,
    isha_time: win.isha_time,
    city: win.city,
    today: win.today,
    next_week_label: D.arabicDate(D.addDays(win.friday, 7)),
    max_len: LECTURE.MAX_LEN,
  };

  if (user.role === 'student') {
    const row = await db.prepare('SELECT * FROM lecture_benefits WHERE student_id = ? AND week_day = ?').get(user.id, win.friday);
    return {
      ...base,
      can_write: win.open,
      entry: row
        ? { body: row.body, anonymous: !!row.anonymous, created_at: isoUtc(row.created_at), updated_at: isoUtc(row.updated_at) }
        : null,
    };
  }

  const rows = await lectureEntries(user, win.friday);
  const students = await visibleStudents(user, 'all');
  const isAdmin = user.role === 'admin';
  return {
    ...base,
    counts: {
      wrote: rows.filter((r) => !r.hidden_at).length,
      hidden: rows.filter((r) => !r.hidden_at && r.anonymous).length,
      removed: rows.filter((r) => r.hidden_at).length,
      students: students.length,
    },
    entries: rows.map((r) => ({
      id: r.id,
      body: r.body,
      anonymous: !!r.anonymous,
      // المداخلة المخفية: مفيش اسم ولا مجموعة، عشان محدش يوصل لصاحبها
      name: r.anonymous ? null : r.student_name,
      group_name: r.anonymous ? null : r.group_name || null,
      hidden: !!r.hidden_at,
      hidden_at: isAdmin ? isoUtc(r.hidden_at) : null,
      hidden_by: isAdmin ? r.hidden_by_name || null : null,
      created_at: isoUtc(r.created_at),
      updated_at: isoUtc(r.updated_at),
    })),
    weeks: await lectureWeeks(user, LECTURE.latestFriday(base.today), win.friday),
  };
}

router.get('/lecture', requireAuth, async (req, res) => {
  res.json(await lecturePayload(req.user, req.query.week));
});

router.post('/lecture', requireAuth, async (req, res) => {
  const user = req.user;
  if (user.role !== 'student') return fail(res, 403, 'الكتابة في المحاضرة للطلبة بس.');
  const body = req.body || {};
  const win = await lectureWindow(user, body.week_day);
  if (!win.open) return fail(res, 403, lectureClosedMessage(win));
  const cleaned = LECTURE.cleanBody(body.body);
  if (!cleaned.ok) return fail(res, 400, cleaned.error);
  const anonymous = body.anonymous ? 1 : 0;

  const existing = await db.prepare('SELECT id FROM lecture_benefits WHERE student_id = ? AND week_day = ?').get(user.id, win.friday);
  if (existing) {
    await db
      .prepare("UPDATE lecture_benefits SET body = ?, anonymous = ?, group_id = ?, updated_at = datetime('now') WHERE id = ?")
      .run(cleaned.body, anonymous, user.group_id || null, existing.id);
  } else {
    await db
      .prepare(
        `INSERT INTO lecture_benefits (student_id, group_id, week_day, body, anonymous, created_at, updated_at)
         VALUES (?,?,?,?,?,datetime('now'),datetime('now'))`
      )
      .run(user.id, user.group_id || null, win.friday, cleaned.body, anonymous);
  }
  res.json({ ok: true, week_day: win.friday, updated: !!existing, anonymous: !!anonymous });
});

// مفيش مسح خالص: القائد/المشرف/الأدمن بيخفوا المداخلة المسيئة.
// المداخلة بتفضل في الداتابيز للأبد، ومعاها مين أخفاها وامتى، والأدمن بس بيشوفها.
router.post('/lecture/:id/hide', requireAuth, async (req, res) => {
  const user = req.user;
  if (user.role === 'student') return fail(res, 403, 'مش من صلاحيتك.');
  const row = await db
    .prepare('SELECT b.id, b.hidden_at, u.group_id AS student_group FROM lecture_benefits b JOIN users u ON u.id = b.student_id WHERE b.id = ?')
    .get(Number(req.params.id));
  if (!row) return fail(res, 404, 'المداخلة مش موجودة.');
  if (user.role === 'leader' && row.student_group !== user.group_id) return fail(res, 403, 'المداخلة دي مش في مجموعتك.');
  if (row.hidden_at) return res.json({ ok: true, hidden: true, already: true });
  await db.prepare("UPDATE lecture_benefits SET hidden_at = datetime('now'), hidden_by = ? WHERE id = ?").run(user.id, row.id);
  res.json({ ok: true, hidden: true, already: false });
});

// المواد اتشالت من التطبيق (قرار المستخدم ١٥/١٢: التطبيق للمتابعة بس).
// الجداول والصفوف موجودة ومش بتتمسح، والمسارات بترجع 404، والواجهة مخفية.
const SUBJECTS_ENABLED = process.env.SUBJECTS_ENABLED === '1';
router.use(['/admin/subjects', '/subjects'], (req, res, next) => {
  if (SUBJECTS_ENABLED) return next();
  return fail(res, 404, 'مش موجود.');
});

/* ------------------------------------------------- إدارة المواد (الكتالوج) */

function canEditSubjects(u) {
  return u.role === 'admin' || u.role === 'supervisor';
}

function validSystem(v) {
  return v === 'all' || D.SYSTEMS.includes(v);
}

router.get('/admin/subjects', requireAuth, async (req, res) => {
  if (!canEditSubjects(req.user)) return fail(res, 403, 'إدارة المواد للأدمن والمشرف العام.');
  const system = req.query.system || null;
  const grade = req.query.grade || null;
  const section = req.query.section !== undefined ? (req.query.section || null) : undefined;
  const all = await subjectCatalog({ system, grade, section, includeInactive: true });
  res.json({
    systems: D.SYSTEMS,
    grades: D.GRADES,
    sectionsBySystemGrade: D.SECTIONS_BY_SYSTEM_GRADE,
    defaultSection: D.DEFAULT_SECTION,
    filter: { system, grade, section: section === undefined ? null : section },
    subjects: all.map((s) => ({
      id: s.id,
      name: s.name,
      kind: s.kind,
      system: s.system,
      grade: s.grade,
      section: s.section,
      weekly_target_minutes: s.weekly_target_minutes,
      counts_total: s.counts_total ? 1 : 0,
      hidden: s.hidden ? 1 : 0,
      active: s.active ? 1 : 0,
    })),
  });
});

router.post('/admin/subjects', requireAuth, async (req, res) => {
  if (!canEditSubjects(req.user)) return fail(res, 403, 'إدارة المواد للأدمن والمشرف العام.');
  const b = req.body || {};
  const name = String(b.name || '').trim();
  if (name.length < 2) return fail(res, 400, 'اكتب اسم المادة.');
  const system = String(b.system || 'all');
  if (!validSystem(system)) return fail(res, 400, 'النظام غير صحيح.');
  const grade = b.grade ? String(b.grade) : null;
  const section = b.section ? String(b.section) : null;
  const kind = b.kind === 'religious' ? 'religious' : 'worldly';
  const target = Math.max(0, Math.min(3000, Number(b.weekly_target_minutes) || 0));
  const countsTotal = b.counts_total === false || b.counts_total === 0 ? 0 : 1;
  const hidden = b.hidden ? 1 : 0;
  const maxSort = (await db.prepare('SELECT COALESCE(MAX(sort),0) AS m FROM subjects').get()).m || 0;
  const info = await db.prepare(
    'INSERT INTO subjects (name, kind, weekly_target_minutes, sort, active, system, grade, section, counts_total, hidden) VALUES (?,?,?,?,1,?,?,?,?,?)'
  ).run(name, kind, target, Number(maxSort) + 1, system, grade, section, countsTotal, hidden);
  res.json({ ok: true, id: info.lastInsertRowid });
});

router.patch('/admin/subjects/:id', requireAuth, async (req, res) => {
  if (!canEditSubjects(req.user)) return fail(res, 403, 'إدارة المواد للأدمن والمشرف العام.');
  const cur = await db.prepare('SELECT * FROM subjects WHERE id = ?').get(Number(req.params.id));
  if (!cur) return fail(res, 404, 'المادة مش موجودة.');
  const b = req.body || {};
  const name = b.name !== undefined ? String(b.name).trim() : cur.name;
  if (name.length < 2) return fail(res, 400, 'اكتب اسم المادة.');
  const system = b.system !== undefined ? String(b.system) : cur.system;
  if (!validSystem(system)) return fail(res, 400, 'النظام غير صحيح.');
  const grade = b.grade !== undefined ? (b.grade ? String(b.grade) : null) : cur.grade;
  const section = b.section !== undefined ? (b.section ? String(b.section) : null) : cur.section;
  const kind = b.kind !== undefined ? (b.kind === 'religious' ? 'religious' : 'worldly') : cur.kind;
  const target = b.weekly_target_minutes !== undefined ? Math.max(0, Math.min(3000, Number(b.weekly_target_minutes) || 0)) : cur.weekly_target_minutes;
  const countsTotal = b.counts_total !== undefined ? (b.counts_total ? 1 : 0) : cur.counts_total;
  const hidden = b.hidden !== undefined ? (b.hidden ? 1 : 0) : cur.hidden;
  const active = b.active !== undefined ? (b.active ? 1 : 0) : cur.active;
  await db.prepare(
    'UPDATE subjects SET name = ?, kind = ?, weekly_target_minutes = ?, system = ?, grade = ?, section = ?, counts_total = ?, hidden = ?, active = ? WHERE id = ?'
  ).run(name, kind, target, system, grade, section, countsTotal, hidden, active, cur.id);
  res.json({ ok: true, id: cur.id });
});

router.delete('/admin/subjects/:id', requireAuth, async (req, res) => {
  if (!canEditSubjects(req.user)) return fail(res, 403, 'إدارة المواد للأدمن والمشرف العام.');
  const cur = await db.prepare('SELECT * FROM subjects WHERE id = ?').get(Number(req.params.id));
  if (!cur) return fail(res, 404, 'المادة مش موجودة.');
  // بنقفلها مش بنمسحها: سجلات الطلاب القديمة بتفضل في مكانها
  await db.prepare('UPDATE subjects SET active = 0 WHERE id = ?').run(cur.id);
  res.json({ ok: true, id: cur.id, deactivated: true });
});

/* -------------------------------------------------------- تنبيهات الويب */

// مفتاح VAPID العام + هل المستخدم عنده اشتراك شغال
router.get('/push/key', requireAuth, async (req, res) => {
  const v = await notify.ensureVapid();
  const mine = await db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ? AND active = 1').get(req.user.id);
  res.json({ public_key: v.publicKey, subscribed: Number(mine.n) > 0 });
});

// تسجيل جهاز (الاشتراك بييجي من المتصفح نفسه)
router.post('/push/subscribe', requireAuth, async (req, res) => {
  const body = req.body || {};
  const sub = body.subscription || {};
  const endpoint = String(sub.endpoint || '');
  const keys = sub.keys || {};
  if (!/^https:\/\/\S+$/.test(endpoint) || !keys.p256dh || !keys.auth) {
    return fail(res, 400, 'اشتراك التنبيهات غير صالح.');
  }
  await db.prepare(
    `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, ua, active, created_at, last_seen_at)
     VALUES (?,?,?,?,?,1,datetime('now'),datetime('now'))
     ON CONFLICT (endpoint) DO UPDATE SET
       user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
       ua = excluded.ua, active = 1, last_seen_at = datetime('now')`
  ).run(
    req.user.id,
    endpoint.slice(0, 800),
    String(keys.p256dh).slice(0, 200),
    String(keys.auth).slice(0, 200),
    String(req.headers['user-agent'] || '').slice(0, 200)
  );
  res.json({ ok: true });
});

// إلغاء التسجيل من نفس الجهاز
router.post('/push/unsubscribe', requireAuth, async (req, res) => {
  const endpoint = String((req.body || {}).endpoint || '');
  if (endpoint) {
    await db.prepare('UPDATE push_subscriptions SET active = 0 WHERE endpoint = ? AND user_id = ?').run(endpoint, req.user.id);
  }
  res.json({ ok: true });
});

// تنبيه تجريبي لأجهزة المستخدم نفسه — عشان يتأكد إنه شغال فعلًا
router.post('/push/test', requireAuth, async (req, res) => {
  const result = await notify.sendRaw(req.user.id, {
    title: 'تنبيه تجريبي',
    body: 'لو وصلتك الرسالة دي، يبقى تنبيهات الفجر والعشاء شغالة على الجهاز ده.',
    tag: 'test',
    url: '/',
  });
  if (!result.devices) return fail(res, 400, 'مفيش جهاز مسجّل للتنبيهات.');
  res.json({ ok: true, ...result });
});

/* الكرون الخارجي (GitHub Actions): مفيش جلسة هنا، التوكن هو المفتاح */
router.all('/cron/notify', async (req, res) => {
  const token = String(req.query.token || (req.body && req.body.token) || '');
  const expected = await notify.cronToken();
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  const same = a.length === b.length && crypto.timingSafeEqual(a, b);
  if (!same) return fail(res, 403, 'توكن غير صحيح.');
  const result = await notify.tick(new Date());
  res.json({ ok: true, ...result });
});

/* حالة التنبيهات + التوكن — للأدمن بس */
router.get('/admin/notify', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return fail(res, 403, 'ده للأدمن.');
  res.json({ ...(await notify.status()), token: await notify.cronToken() });
});

/* ---------------------------------------------------------------- إعدادات */

router.get('/settings', requireAuth, async (req, res) => {
  const s = await settingsOf(req.user.id);
  res.json({
    lat: s.lat,
    lng: s.lng,
    city: s.city,
    theme: s.theme || 'light',
    default_location: DISPLAY_DEFAULT_LOCATION,
    subjects: SUBJECTS_ENABLED ? await subjectsFor(ctxOf(req.user)) : [],
  });
});

router.post('/settings', requireAuth, async (req, res) => {
  const body = req.body || {};
  const cur = await settingsOf(req.user.id);
  const lat = body.lat != null && body.lat !== '' ? Number(body.lat) : cur.lat;
  const lng = body.lng != null && body.lng !== '' ? Number(body.lng) : cur.lng;
  const city = body.city != null ? String(body.city).trim().slice(0, 60) || null : cur.city;
  const theme = body.theme === 'dark' ? 'dark' : body.theme === 'light' ? 'light' : cur.theme || 'light';
  if (lat != null && (Number.isNaN(lat) || lat < -90 || lat > 90)) return fail(res, 400, 'إحداثيات غير صحيحة.');
  if (lng != null && (Number.isNaN(lng) || lng < -180 || lng > 180)) return fail(res, 400, 'إحداثيات غير صحيحة.');
  await db.prepare(
    `INSERT INTO user_settings (user_id, lat, lng, city, theme) VALUES (?,?,?,?,?)
     ON CONFLICT (user_id) DO UPDATE SET lat = excluded.lat, lng = excluded.lng, city = excluded.city, theme = excluded.theme`
  ).run(req.user.id, lat, lng, city, theme);
  res.json({ ok: true, lat, lng, city, theme });
});


/* ------------------------------------------------- المنهج: وحدات ودروس */

// المنهج والامتحانات مقفولين (قرار المستخدم ١٥/١٢: التطبيق للمتابعة بس).
// الداتا والجداول موجودة ومش بتتمسح — المسارات بترجع 404 والواجهة مخفية.
const LEARN_ENABLED = process.env.LEARN_ENABLED === '1';
router.use(['/admin/units', '/admin/lessons', '/admin/questions', '/admin/exams', '/exams', '/attempts'], (req, res, next) => {
  if (LEARN_ENABLED) return next();
  return fail(res, 404, 'مش موجود.');
});

function canManageCurriculum(u) {
  return u.role === 'admin' || u.role === 'supervisor';
}

async function subjectById(id) {
  return await db.prepare('SELECT * FROM subjects WHERE id = ?').get(Number(id));
}

// المنهج (وحدات → دروس) لمادة معينة
async function outlineOf(subjectId) {
  const units = await db.prepare('SELECT * FROM units WHERE subject_id = ? AND active = 1 ORDER BY sort, id').all(Number(subjectId));
  const lessons = await db.prepare(
    `SELECT l.* FROM lessons l JOIN units u ON u.id = l.unit_id
     WHERE u.subject_id = ? AND l.active = 1 ORDER BY l.sort, l.id`
  ).all(Number(subjectId));
  const byUnit = new Map();
  for (const l of lessons) {
    if (!byUnit.has(l.unit_id)) byUnit.set(l.unit_id, []);
    byUnit.get(l.unit_id).push({ id: l.id, title: l.title, note: l.note, sort: l.sort });
  }
  return units.map((u) => ({
    id: u.id,
    title: u.title,
    sort: u.sort,
    lessons: byUnit.get(u.id) || [],
  }));
}

router.get('/subjects/:id/outline', requireAuth, async (req, res) => {
  if (!LEARN_ENABLED) return fail(res, 404, 'مش موجود.');
  const subject = await subjectById(req.params.id);
  if (!subject) return fail(res, 404, 'المادة مش موجودة.');
  res.json({
    subject: { id: subject.id, name: subject.name, system: subject.system, grade: subject.grade, section: subject.section },
    units: await outlineOf(subject.id),
    can_manage: canManageCurriculum(req.user),
  });
});

router.post('/admin/units', requireAuth, async (req, res) => {
  if (!canManageCurriculum(req.user)) return fail(res, 403, 'المنهج للأدمن والمشرف العام.');
  const b = req.body || {};
  const subject = await subjectById(b.subject_id);
  if (!subject) return fail(res, 400, 'اختار المادة.');
  const title = String(b.title || '').trim();
  if (title.length < 2) return fail(res, 400, 'اكتب اسم الوحدة.');
  const max = (await db.prepare('SELECT COALESCE(MAX(sort),0) AS m FROM units WHERE subject_id = ?').get(subject.id)).m || 0;
  const info = await db.prepare('INSERT INTO units (subject_id, title, sort, active) VALUES (?,?,?,1)').run(subject.id, title, Number(max) + 1);
  res.json({ ok: true, id: info.lastInsertRowid });
});

router.patch('/admin/units/:id', requireAuth, async (req, res) => {
  if (!canManageCurriculum(req.user)) return fail(res, 403, 'المنهج للأدمن والمشرف العام.');
  const cur = await db.prepare('SELECT * FROM units WHERE id = ?').get(Number(req.params.id));
  if (!cur) return fail(res, 404, 'الوحدة مش موجودة.');
  const b = req.body || {};
  const title = b.title !== undefined ? String(b.title).trim() : cur.title;
  if (title.length < 2) return fail(res, 400, 'اكتب اسم الوحدة.');
  const sort = b.sort !== undefined ? Number(b.sort) || 0 : cur.sort;
  await db.prepare('UPDATE units SET title = ?, sort = ? WHERE id = ?').run(title, sort, cur.id);
  res.json({ ok: true, id: cur.id });
});

router.delete('/admin/units/:id', requireAuth, async (req, res) => {
  if (!canManageCurriculum(req.user)) return fail(res, 403, 'المنهج للأدمن والمشرف العام.');
  await db.prepare('UPDATE units SET active = 0 WHERE id = ?').run(Number(req.params.id));
  await db.prepare('UPDATE lessons SET active = 0 WHERE unit_id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

router.post('/admin/lessons', requireAuth, async (req, res) => {
  if (!canManageCurriculum(req.user)) return fail(res, 403, 'المنهج للأدمن والمشرف العام.');
  const b = req.body || {};
  const unit = await db.prepare('SELECT * FROM units WHERE id = ?').get(Number(b.unit_id));
  if (!unit) return fail(res, 400, 'اختار الوحدة.');
  const title = String(b.title || '').trim();
  if (title.length < 2) return fail(res, 400, 'اكتب اسم الدرس.');
  const max = (await db.prepare('SELECT COALESCE(MAX(sort),0) AS m FROM lessons WHERE unit_id = ?').get(unit.id)).m || 0;
  const info = await db.prepare('INSERT INTO lessons (unit_id, title, note, sort, active) VALUES (?,?,?,?,1)')
    .run(unit.id, title, b.note ? String(b.note).slice(0, 300) : null, Number(max) + 1);
  res.json({ ok: true, id: info.lastInsertRowid });
});

router.patch('/admin/lessons/:id', requireAuth, async (req, res) => {
  if (!canManageCurriculum(req.user)) return fail(res, 403, 'المنهج للأدمن والمشرف العام.');
  const cur = await db.prepare('SELECT * FROM lessons WHERE id = ?').get(Number(req.params.id));
  if (!cur) return fail(res, 404, 'الدرس مش موجود.');
  const b = req.body || {};
  const title = b.title !== undefined ? String(b.title).trim() : cur.title;
  if (title.length < 2) return fail(res, 400, 'اكتب اسم الدرس.');
  const sort = b.sort !== undefined ? Number(b.sort) || 0 : cur.sort;
  const note = b.note !== undefined ? (b.note ? String(b.note).slice(0, 300) : null) : cur.note;
  await db.prepare('UPDATE lessons SET title = ?, sort = ?, note = ? WHERE id = ?').run(title, sort, note, cur.id);
  res.json({ ok: true, id: cur.id });
});

router.delete('/admin/lessons/:id', requireAuth, async (req, res) => {
  if (!canManageCurriculum(req.user)) return fail(res, 403, 'المنهج للأدمن والمشرف العام.');
  await db.prepare('UPDATE lessons SET active = 0 WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

/* --------------------------------------------------------- بنك الأسئلة */

const Q_TYPES = { mcq: 'اختيار من متعدد', tf: 'صح / غلط', short: 'إجابة قصيرة' };

function parseOptions(raw) {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.map(String) : [];
  } catch (_) {
    return [];
  }
}

router.get('/admin/questions', requireAuth, async (req, res) => {
  if (!canManageCurriculum(req.user)) return fail(res, 403, 'بنك الأسئلة للأدمن والمشرف العام.');
  const subjectId = Number(req.query.subject_id) || null;
  if (!subjectId) return fail(res, 400, 'اختار المادة.');
  const rows = await db.prepare('SELECT * FROM questions WHERE subject_id = ? AND active = 1 ORDER BY id DESC').all(subjectId);
  res.json({
    types: Q_TYPES,
    questions: rows.map((q) => ({
      id: q.id,
      type: q.type,
      type_label: Q_TYPES[q.type] || q.type,
      text: q.text,
      options: parseOptions(q.options),
      answer: q.answer,
      mark: q.mark,
      lesson_id: q.lesson_id,
    })),
  });
});

router.post('/admin/questions', requireAuth, async (req, res) => {
  if (!canManageCurriculum(req.user)) return fail(res, 403, 'بنك الأسئلة للأدمن والمشرف العام.');
  const b = req.body || {};
  const subject = await subjectById(b.subject_id);
  if (!subject) return fail(res, 400, 'اختار المادة.');
  const type = ['mcq', 'tf', 'short'].includes(b.type) ? b.type : 'mcq';
  const text = String(b.text || '').trim();
  if (text.length < 3) return fail(res, 400, 'اكتب نص السؤال.');
  let options = null;
  let answer = null;
  if (type === 'mcq') {
    const opts = Array.isArray(b.options) ? b.options.map((x) => String(x).trim()).filter(Boolean) : [];
    if (opts.length < 2) return fail(res, 400, 'الاختيار من متعدد لازم اختيارين على الأقل.');
    options = JSON.stringify(opts.slice(0, 6));
    const idx = Number(b.answer);
    if (Number.isNaN(idx) || idx < 0 || idx >= opts.length) return fail(res, 400, 'اختار الإجابة الصحيحة.');
    answer = String(idx);
  } else if (type === 'tf') {
    answer = b.answer === true || b.answer === 'true' ? 'true' : 'false';
  } else {
    answer = b.answer ? String(b.answer).slice(0, 400) : null;
  }
  const mark = Math.max(1, Math.min(20, Number(b.mark) || 1));
  const lessonId = b.lesson_id ? Number(b.lesson_id) : null;
  const info = await db.prepare(
    'INSERT INTO questions (subject_id, lesson_id, type, text, options, answer, mark, active, created_at) VALUES (?,?,?,?,?,?,?,1,datetime(\'now\'))'
  ).run(subject.id, lessonId, type, text, options, answer, mark);
  res.json({ ok: true, id: info.lastInsertRowid });
});

router.patch('/admin/questions/:id', requireAuth, async (req, res) => {
  if (!canManageCurriculum(req.user)) return fail(res, 403, 'بنك الأسئلة للأدمن والمشرف العام.');
  const cur = await db.prepare('SELECT * FROM questions WHERE id = ?').get(Number(req.params.id));
  if (!cur) return fail(res, 404, 'السؤال مش موجود.');
  const b = req.body || {};
  const text = b.text !== undefined ? String(b.text).trim() : cur.text;
  if (text.length < 3) return fail(res, 400, 'اكتب نص السؤال.');
  const mark = b.mark !== undefined ? Math.max(1, Math.min(20, Number(b.mark) || 1)) : cur.mark;
  await db.prepare('UPDATE questions SET text = ?, mark = ? WHERE id = ?').run(text, mark, cur.id);
  res.json({ ok: true, id: cur.id });
});

router.delete('/admin/questions/:id', requireAuth, async (req, res) => {
  if (!canManageCurriculum(req.user)) return fail(res, 403, 'بنك الأسئلة للأدمن والمشرف العام.');
  await db.prepare('UPDATE questions SET active = 0 WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

/* ------------------------------------------------------------- الامتحانات */

async function examRows(ids) {
  const out = [];
  for (const id of ids) {
    const e = await db.prepare('SELECT * FROM exams WHERE id = ?').get(id);
    if (!e) continue;
    const qs = await db.prepare(
      `SELECT q.* FROM exam_questions eq JOIN questions q ON q.id = eq.question_id
       WHERE eq.exam_id = ? AND q.active = 1 ORDER BY eq.sort, eq.id`
    ).all(e.id);
    out.push({
      id: e.id,
      title: e.title,
      subject_id: e.subject_id,
      time_limit_minutes: e.time_limit_minutes,
      active: e.active,
      total_mark: qs.reduce((a, q) => a + q.mark, 0),
      questions_count: qs.length,
    });
  }
  return out;
}

router.get('/admin/exams', requireAuth, async (req, res) => {
  if (!canManageCurriculum(req.user)) return fail(res, 403, 'الامتحانات للأدمن والمشرف العام.');
  const subjectId = Number(req.query.subject_id) || null;
  if (!subjectId) return fail(res, 400, 'اختار المادة.');
  const rows = await db.prepare('SELECT id FROM exams WHERE subject_id = ? AND active = 1 ORDER BY id DESC').all(subjectId);
  res.json({ exams: await examRows(rows.map((r) => r.id)) });
});

router.post('/admin/exams', requireAuth, async (req, res) => {
  if (!canManageCurriculum(req.user)) return fail(res, 403, 'الامتحانات للأدمن والمشرف العام.');
  const b = req.body || {};
  const subject = await subjectById(b.subject_id);
  if (!subject) return fail(res, 400, 'اختار المادة.');
  const title = String(b.title || '').trim();
  if (title.length < 2) return fail(res, 400, 'اكتب اسم الامتحان.');
  const limit = Math.max(1, Math.min(180, Number(b.time_limit_minutes) || 20));
  const ids = Array.isArray(b.question_ids) ? b.question_ids.map(Number).filter(Boolean) : [];
  if (!ids.length) return fail(res, 400, 'اختار سؤال واحد على الأقل.');
  const info = await db.prepare(
    'INSERT INTO exams (subject_id, title, time_limit_minutes, active, created_by, created_at) VALUES (?,?,?,1,?,datetime(\'now\'))'
  ).run(subject.id, title, limit, req.user.id);
  const examId = info.lastInsertRowid;
  let i = 0;
  for (const qid of ids) {
    const q = await db.prepare('SELECT * FROM questions WHERE id = ? AND subject_id = ? AND active = 1').get(qid, subject.id);
    if (!q) continue;
    await db.prepare('INSERT INTO exam_questions (exam_id, question_id, sort) VALUES (?,?,?)').run(examId, qid, i++);
  }
  res.json({ ok: true, id: examId, questions: i });
});

router.delete('/admin/exams/:id', requireAuth, async (req, res) => {
  if (!canManageCurriculum(req.user)) return fail(res, 403, 'الامتحانات للأدمن والمشرف العام.');
  await db.prepare('UPDATE exams SET active = 0 WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

// الامتحانات المتاحة للطالب (مواد نظامه/صفه/شعبته) + نتيجته
router.get('/exams', requireAuth, async (req, res) => {
  const ctx = ctxOf(req.user);
  const mine = await subjectsFor(ctx);
  const byId = new Map(mine.map((s) => [s.id, s]));
  const out = [];
  for (const s of mine) {
    const rows = await db.prepare('SELECT id FROM exams WHERE subject_id = ? AND active = 1 ORDER BY id DESC').all(s.id);
    for (const e of await examRows(rows.map((r) => r.id))) {
      const att = await db.prepare('SELECT * FROM attempts WHERE exam_id = ? AND student_id = ? ORDER BY id DESC LIMIT 1').get(e.id, req.user.id);
      out.push({
        ...e,
        subject_name: byId.get(s.id) ? byId.get(s.id).name : '',
        attempt: att
          ? { id: att.id, status: att.status, score: att.score, submitted_at: isoUtc(att.submitted_at), manual_pending: att.manual_pending }
          : null,
      });
    }
  }
  res.json({ exams: out });
});

router.post('/exams/:id/start', requireAuth, async (req, res) => {
  if (req.user.role !== 'student') return fail(res, 403, 'الامتحانات للطلاب.');
  const exam = await db.prepare('SELECT * FROM exams WHERE id = ? AND active = 1').get(Number(req.params.id));
  if (!exam) return fail(res, 404, 'الامتحان مش موجود.');
  const subject = await subjectById(exam.subject_id);
  const ctx = ctxOf(req.user);
  if (!subject || !D.subjectApplies(ctx, subject)) return fail(res, 403, 'الامتحان ده مش من موادك.');
  const open = await db.prepare("SELECT * FROM attempts WHERE exam_id = ? AND student_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1").get(exam.id, req.user.id);
  if (open) return res.json({ ok: true, attempt_id: open.id, resumed: true });
  const done = await db.prepare("SELECT * FROM attempts WHERE exam_id = ? AND student_id = ? AND status != 'open' ORDER BY id DESC LIMIT 1").get(exam.id, req.user.id);
  if (done) return fail(res, 400, 'عملت الامتحان ده خلاص.');
  const info = await db.prepare("INSERT INTO attempts (exam_id, student_id, started_at, answers, status) VALUES (?,?,datetime('now'),'[]','open')").run(exam.id, req.user.id);
  res.json({ ok: true, attempt_id: info.lastInsertRowid });
});

async function attemptPayload(attempt, { reveal = false } = {}) {
  const exam = await db.prepare('SELECT * FROM exams WHERE id = ?').get(attempt.exam_id);
  const subject = await subjectById(exam.subject_id);
  const qs = await db.prepare(
    `SELECT q.* FROM exam_questions eq JOIN questions q ON q.id = eq.question_id
     WHERE eq.exam_id = ? ORDER BY eq.sort, eq.id`
  ).all(exam.id);
  let answers = [];
  try {
    answers = JSON.parse(attempt.answers || '[]');
  } catch (_) {}
  const ansMap = new Map(answers.map((a) => [Number(a.qid), a]));
  const startedMs = Date.parse(String(attempt.started_at).replace(' ', 'T') + 'Z');
  const endsMs = startedMs + exam.time_limit_minutes * 60000;
  return {
    attempt_id: attempt.id,
    exam_id: exam.id,
    title: exam.title,
    subject_name: subject ? subject.name : '',
    time_limit_minutes: exam.time_limit_minutes,
    ends_at: new Date(endsMs).toISOString(),
    seconds_left: Math.max(0, Math.round((endsMs - Date.now()) / 1000)),
    status: attempt.status,
    score: attempt.score,
    total_mark: qs.reduce((a, q) => a + q.mark, 0),
    manual_pending: attempt.manual_pending,
    questions: qs.map((q, i) => {
      const a = ansMap.get(q.id) || {};
      const base = {
        id: q.id,
        n: i + 1,
        type: q.type,
        type_label: Q_TYPES[q.type] || q.type,
        text: q.text,
        mark: q.mark,
        options: parseOptions(q.options),
        answer: a.value != null ? String(a.value) : null,
      };
      if (reveal) {
        base.correct = q.answer;
        base.mark_got = a.final_mark != null ? a.final_mark : null;
        base.needs_manual = q.type === 'short' && a.final_mark == null;
      }
      return base;
    }),
  };
}

router.get('/attempts/:id', requireAuth, async (req, res) => {
  const att = await db.prepare('SELECT * FROM attempts WHERE id = ?').get(Number(req.params.id));
  if (!att) return fail(res, 404, 'المحاولة مش موجودة.');
  if (att.student_id !== req.user.id && !isStaff(req.user)) return fail(res, 403, 'مش محاولتك.');
  const reveal = att.status !== 'open';
  res.json(await attemptPayload(att, { reveal }));
});

router.post('/attempts/:id/submit', requireAuth, async (req, res) => {
  const att = await db.prepare('SELECT * FROM attempts WHERE id = ?').get(Number(req.params.id));
  if (!att) return fail(res, 404, 'المحاولة مش موجودة.');
  if (att.student_id !== req.user.id) return fail(res, 403, 'مش محاولتك.');
  if (att.status !== 'open') return fail(res, 400, 'اتسلّم خلاص.');
  const b = req.body || {};
  const incoming = Array.isArray(b.answers) ? b.answers : [];
  const exam = await db.prepare('SELECT * FROM exams WHERE id = ?').get(att.exam_id);
  const qs = await db.prepare(
    `SELECT q.* FROM exam_questions eq JOIN questions q ON q.id = eq.question_id WHERE eq.exam_id = ? ORDER BY eq.sort`
  ).all(exam.id);
  const inMap = new Map(incoming.map((a) => [Number(a.qid), a.value]));
  const answers = [];
  let auto = 0;
  let pending = 0;
  for (const q of qs) {
    const raw = inMap.has(q.id) ? inMap.get(q.id) : null;
    const value = raw == null ? null : String(raw).slice(0, 600);
    let finalMark = null;
    if (q.type === 'mcq' || q.type === 'tf') {
      finalMark = value != null && String(value) === String(q.answer) ? q.mark : 0;
      auto += finalMark;
    } else if (value && String(value).trim()) {
      pending += 1;
    }
    answers.push({ qid: q.id, value, final_mark: finalMark, mark: q.mark });
  }
  const score = Math.round(auto * 10) / 10;
  await db.prepare(
    "UPDATE attempts SET answers = ?, submitted_at = datetime('now'), score = ?, auto_score = ?, manual_pending = ?, status = 'submitted' WHERE id = ?"
  ).run(JSON.stringify(answers), score, score, pending, att.id);
  const fresh = await db.prepare('SELECT * FROM attempts WHERE id = ?').get(att.id);
  res.json({ ok: true, result: await attemptPayload(fresh, { reveal: true }) });
});

// تصحيح الإجابات القصيرة (أدمن/مشرف/قائد المجموعة)
router.patch('/attempts/:id/grade', requireAuth, async (req, res) => {
  const att = await db.prepare('SELECT * FROM attempts WHERE id = ?').get(Number(req.params.id));
  if (!att) return fail(res, 404, 'المحاولة مش موجودة.');
  const student = await stmt.userById.get(att.student_id);
  if (!canSeeStudent(req.user, student)) return fail(res, 403, 'مالكش صلاحية.');
  if (att.status === 'open') return fail(res, 400, 'الطالب لسه بيمتحن.');
  const marks = (req.body || {}).marks || {};
  let answers = [];
  try {
    answers = JSON.parse(att.answers || '[]');
  } catch (_) {}
  const qs = await db.prepare(
    `SELECT q.* FROM exam_questions eq JOIN questions q ON q.id = eq.question_id WHERE eq.exam_id = ?`
  ).all(att.exam_id);
  const qMap = new Map(qs.map((q) => [q.id, q]));
  let total = 0;
  let pending = 0;
  for (const a of answers) {
    const q = qMap.get(Number(a.qid));
    if (!q) continue;
    if (q.type === 'short') {
      if (marks[a.qid] !== undefined) {
        const m = Math.max(0, Math.min(q.mark, Number(marks[a.qid]) || 0));
        a.final_mark = m;
      }
      if (a.final_mark == null) pending += 1;
    }
    total += Number(a.final_mark) || 0;
  }
  const score = Math.round(total * 10) / 10;
  await db.prepare("UPDATE attempts SET answers = ?, score = ?, manual_pending = ?, status = ? WHERE id = ?")
    .run(JSON.stringify(answers), score, pending, pending ? 'submitted' : 'graded', att.id);
  res.json({ ok: true, score, manual_pending: pending });
});

// نتائج الامتحان لقائد المجموعة والمشرف العام (بمتوسط الفصل)
router.get('/exams/:id/results', requireAuth, async (req, res) => {
  if (!isStaff(req.user)) return fail(res, 403, 'النتايج للقادة والمشرفين.');
  const exam = await db.prepare('SELECT * FROM exams WHERE id = ?').get(Number(req.params.id));
  if (!exam) return fail(res, 404, 'الامتحان مش موجود.');
  const subject = await subjectById(exam.subject_id);
  const rows = await db.prepare("SELECT * FROM attempts WHERE exam_id = ? AND status != 'open' ORDER BY score DESC, id").all(exam.id);
  const totalMark = (await db.prepare(
    `SELECT COALESCE(SUM(q.mark),0) AS m FROM exam_questions eq JOIN questions q ON q.id = eq.question_id WHERE eq.exam_id = ?`
  ).get(exam.id)).m;
  const out = [];
  for (const r of rows) {
    const st = await stmt.userById.get(r.student_id);
    if (!canSeeStudent(req.user, st)) continue;
    out.push({
      attempt_id: r.id,
      student_id: r.student_id,
      name: st ? st.name : '',
      group_name: st ? st.group_name : null,
      score: r.score,
      total_mark: totalMark,
      pct: totalMark ? Math.round((r.score / totalMark) * 100) : 0,
      manual_pending: r.manual_pending,
      status: r.status,
      submitted_at: isoUtc(r.submitted_at),
    });
  }
  const avg = out.length ? Math.round((out.reduce((a, r) => a + r.score, 0) / out.length) * 10) / 10 : 0;
  res.json({
    exam: { id: exam.id, title: exam.title, subject_name: subject ? subject.name : '', total_mark: totalMark, time_limit_minutes: exam.time_limit_minutes },
    rows: out,
    average: avg,
    count: out.length,
    class_average_pct: totalMark && out.length ? Math.round((avg / totalMark) * 100) : 0,
  });
});

module.exports = { router, sessionUser, COOKIE };
