'use strict';

const { db } = require('./db');
const D = require('./domain');
const { prayerTimesUtc } = require('./prayer');

// مولّد أرقام ثابت عشان الداتا التجريبية تطلع نفسها كل مرة
function makeRnd(seed) {
  let s = seed >>> 0;
  return function rnd() {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const DEMO_CODES = [
  { code: 'ADMIN-2026', who: 'admin', max: 0 },
  { code: 'SUP-2026', who: 'supervisor', max: 0 },
  { code: 'LEAD-G3', who: 'leader1', max: 0 },
  { code: 'LEAD-G2A', who: 'leader2', max: 0 },
  { code: 'LEAD-G2B', who: 'leader3', max: 0 },
  { code: 'LEAD-G1A', who: 'leader4', max: 0 },
  { code: 'LEAD-G1B', who: 'leader5', max: 0 },
  { code: 'STU-YOUSSEF', who: 'student1', max: 0 },
  { code: 'STU-OMAR', who: 'student2', max: 1 },
  { code: 'STU-MAHMOUD', who: 'student17', max: 0 },
];

/* ---------- وضع العرض (ديمو) ----------
   بيتفتح بـ DEMO_MODE=1 على خدمة منفصلة بقاعدة بيانات منفصلة.
   أسماء ومجموعات وأكواد واضحة إنها تجريبية، ومش بتلمس نسخة المعهد. */
const DEMO_MODE = process.env.DEMO_MODE === '1';

const DEMO_GROUPS = [
  { key: 'd1', name: 'مجموعة تجريبية أ', grade: 'ثانية ثانوي', system: 'عام', section: 'علمي', leader: 'أ. قائد تجريبي ١' },
  { key: 'd2', name: 'مجموعة تجريبية ب', grade: 'ثانية ثانوي', system: 'عام', section: 'علمي', leader: 'أ. قائد تجريبي ٢' },
  { key: 'd3', name: 'مجموعة تجريبية ج', grade: 'ثانية ثانوي', system: 'عام', section: 'علمي', leader: 'أ. قائد تجريبي ٣' },
];

const DEMO_STUDENT_PLAN = [
  ['d1', ['طالب تجريبي ١', 'طالب تجريبي ٢', 'طالب تجريبي ٣', 'طالب تجريبي ٤', 'طالب تجريبي ٥', 'طالب تجريبي ٦', 'طالب تجريبي ٧']],
  ['d2', ['طالب تجريبي ٨', 'طالب تجريبي ٩', 'طالب تجريبي ١٠', 'طالب تجريبي ١١', 'طالب تجريبي ١٢', 'طالب تجريبي ١٣', 'طالب تجريبي ١٤']],
  ['d3', ['طالب تجريبي ١٥', 'طالب تجريبي ١٦', 'طالب تجريبي ١٧', 'طالب تجريبي ١٨', 'طالب تجريبي ١٩', 'طالب تجريبي ٢٠']],
];

const DEMO_MODE_CODES = [
  { code: 'DEMO-ADMIN', who: 'admin', max: 0 },
  { code: 'DEMO-LEADER', who: 'leader1', max: 0 },
  { code: 'DEMO-STU-1', who: 'student1', max: 0 },
  { code: 'DEMO-STU-2', who: 'student2', max: 0 },
];

// هيكل المجموعات: مجموعة لتالتة ثانوي، اتنين لتانية، اتنين لأولى
// المعهد فيه التلات أنظمة مع بعض، فالمجموعات موزعة عليهم
const GROUP_PLAN = [
  { key: 'g3', name: 'ثالثة ثانوي', grade: 'ثالثة ثانوي', system: 'عام', section: 'علوم', leader: 'أ. خالد إبراهيم' },
  { key: 'g2a', name: 'ثانية ثانوي أ', grade: 'ثانية ثانوي', system: 'عام', section: 'علمي', leader: 'أ. أحمد سامي فؤاد' },
  { key: 'g2b', name: 'ثانية ثانوي ب', grade: 'ثانية ثانوي', system: 'بكالوريا', section: 'الطب وعلوم الحياة', leader: 'أ. محمود فتحي' },
  { key: 'g1a', name: 'أولى ثانوي أ', grade: 'أولى ثانوي', system: 'أزهر', section: 'علمي', leader: 'أ. مصطفى كامل' },
  { key: 'g1b', name: 'أولى ثانوي ب', grade: 'أولى ثانوي', system: 'أزهر', section: 'بكالوريا أزهرية', leader: 'أ. طارق عبد العزيز' },
];

const STUDENT_PLAN = [
  ['g3', ['محمود سيد', 'إبراهيم عادل', 'أحمد فتحي', 'حسن علي']],
  ['g2a', ['يوسف عبد الله', 'عمر خالد', 'مصطفى حسن', 'زياد طارق', 'عبد الله محمد']],
  ['g2b', ['كريم مصطفى', 'طه إسلام', 'سيف الدين أشرف', 'أنس محمود']],
  ['g1a', ['مالك حسام', 'يوسف شعبان', 'عمرو ياسر', 'هشام عاطف']],
  ['g1b', ['بلال شريف', 'مروان خليل', 'أيمن صلاح', 'نادر فوزي']],
];

// كتالوج المواد: بيتزرع ويتصلّح بنفسه.
// الحارس الوحيد هو عدد صفوف الكتالوج نفسها (catalog_seed = 1) — مش عمود nullable
// ولا نسخة مخزّنة، عشان قاعدة بيانات اتختمت غلط تصلّح نفسها في أول بوت.
const SUBJECT_MODEL_VERSION = '3';

async function getMeta(key) {
  const row = await db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
  return row ? row.value : null;
}
async function setMeta(key, value) {
  await db.prepare(
    `INSERT INTO meta (key, value) VALUES (?,?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value`
  ).run(key, String(value));
}

async function catalogCount() {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM subjects WHERE catalog_seed = 1').get();
  return Number(row ? row.n : 0);
}

async function insertCatalog() {
  const list = D.SUBJECT_DEFAULTS;
  const ins = db.prepare(
    'INSERT INTO subjects (name, kind, weekly_target_minutes, sort, active, system, grade, section, counts_total, hidden, catalog_seed) VALUES (?,?,?,?,1,?,?,?,?,?,1)'
  );
  for (let i = 0; i < list.length; i++) {
    const s = list[i];
    await ins.run(s.name, s.kind, s.weekly_target_minutes, i, s.system, s.grade, s.section, s.counts_total, s.hidden || 0);
  }
}

async function ensureSubjects() {
  const expected = D.SUBJECT_DEFAULTS.length;
  let have = await catalogCount();

  if (have === expected) {
    // الكتالوج موجود. بنقفل أي صفوف قديمة (بذرة v7 اللي اتعملها backfill لـ system='all')
    // حتى لو حد شغّلها تاني — عشان الطالب ميشوفش ١١ مادة قديمة مع الـ٢٢٧ الجديدة.
    const off = await db.prepare(
      "UPDATE subjects SET active = 0 WHERE catalog_seed = 0 AND system = 'all' AND grade IS NULL AND section IS NULL AND active = 1"
    ).run();
    const stamp = await getMeta('subject_model');
    if (stamp !== SUBJECT_MODEL_VERSION) await setMeta('subject_model', SUBJECT_MODEL_VERSION);
    return { repaired: false, count: have, expected, legacy_closed: off.changes || 0 };
  }

  // كتالوج ناقص أو مش موجود (قاعدة قديمة، أو بذرة جزئية): نمسح صفوف الكتالوج ونعيد زرعها.
  // المواد اللي عملها الأدمن (catalog_seed = 0) مش بتتمسح.
  if (have > 0) {
    await db.prepare('DELETE FROM subjects WHERE catalog_seed = 1').run();
    have = 0;
  }

  try {
    await db.tx(insertCatalog);
  } catch (err) {
    // على Postgres الترانزاكشن مش مضمون يلف كل الإدخالات، فبنعيد المحاولة صف صف
    // وبعدها بنتحقق من العدد قبل ما نختم.
    await insertCatalog();
  }

  const after = await catalogCount();
  if (after !== expected) {
    throw new Error(`كتالوج المواد ناقص: ${after} من ${expected} — مش هختم النسخة.`);
  }

  // المواد القديمة (بذرة v7 المسطحة اللي اتعملها backfill لـ system='all') بتتقفل مش بتتمسح
  const off = await db.prepare(
    "UPDATE subjects SET active = 0 WHERE catalog_seed = 0 AND system = 'all' AND grade IS NULL AND section IS NULL AND active = 1"
  ).run();

  await setMeta('subject_model', SUBJECT_MODEL_VERSION);
  return { repaired: true, count: after, expected, legacy_closed: off.changes || 0 };
}

async function seed({ force = false } = {}) {
  await ensureSubjects();
  const usersRow = await db.prepare('SELECT COUNT(*) AS n FROM users').get();
  const count = Number(usersRow ? usersRow.n : 0);
  if (count > 0 && !force) return { seeded: false, reason: 'already has data' };
  if (force) {
    await db.exec('DELETE FROM messages; DELETE FROM sheets; DELETE FROM sessions; DELETE FROM codes; DELETE FROM users; DELETE FROM groups;');
    await db.exec('DELETE FROM study_sessions; DELETE FROM subject_logs; DELETE FROM prayer_logs; DELETE FROM adhkar_logs; DELETE FROM review_items; DELETE FROM user_settings;');
    if (db.engine === 'sqlite') await db.exec("DELETE FROM sqlite_sequence WHERE name IN ('messages','sheets','codes','users','groups','study_sessions','subject_logs','prayer_logs','adhkar_logs','review_items')");
  }

  const today = D.todayStr();
  const GROUPS = DEMO_MODE ? DEMO_GROUPS : GROUP_PLAN;
  const STUDENTS_PLAN = DEMO_MODE ? DEMO_STUDENT_PLAN : STUDENT_PLAN;
  const CODES = DEMO_MODE ? DEMO_MODE_CODES : DEMO_CODES;

  const insGroup = await db.prepare("INSERT INTO groups (name, grade, system, section, created_at) VALUES (?,?,?,?,datetime('now'))");
  const insUser = await db.prepare("INSERT INTO users (name, role, group_id, stage, phone, created_at) VALUES (?,?,?,?,?,datetime('now'))");
  const insCode = await db.prepare("INSERT INTO codes (code, user_id, max_uses, created_by, created_at) VALUES (?,?,?,?,datetime('now'))");

  const runSeed = () => db.tx(async () => {
    const groupIds = {};
    for (const g of GROUPS) groupIds[g.key] = (await insGroup.run(g.name, g.grade, g.system, g.section)).lastInsertRowid;

    const admin = (await insUser.run('إدارة المعهد', 'admin', null, null, null)).lastInsertRowid;
    const supervisor = (await insUser.run('أ. عبد الرحمن مصطفى', 'supervisor', null, null, '01000000001')).lastInsertRowid;
    const leaderIds = {};
    for (let i = 0; i < GROUPS.length; i++) {
      const g = GROUPS[i];
      leaderIds[g.key] = (await insUser.run(g.leader, 'leader', groupIds[g.key], g.grade, `0100000001${i}`)).lastInsertRowid;
    }

    const skills = [0.85, 0.6, 0.72, 0.45, 0.66, 0.9, 0.55, 0.78, 0.4, 0.68, 0.5, 0.74, 0.62, 0.8, 0.48, 0.7, 0.58, 0.88, 0.42, 0.76, 0.64];
    let si = 0;
    const students = [];
    for (const [gkey, names] of STUDENTS_PLAN) {
      const g = GROUPS.find((x) => x.key === gkey);
      for (const nm of names) {
        students.push({
          name: nm,
          group: groupIds[gkey],
          stage: g.grade,
          ctx: { system: g.system, grade: g.grade, section: g.section },
          skill: skills[si % skills.length],
          id: (await insUser.run(nm, 'student', groupIds[gkey], g.grade, `0110000${String(1000 + si).slice(1)}`)).lastInsertRowid,
        });
        si++;
      }
    }

    // 14 يوم ورا بعض، آخرهم النهارده
    const rnd = makeRnd(424242);
    const insSheet = await db.prepare(`
      INSERT INTO sheets (student_id, day, items, study_hours, manual_hours, timer_minutes, sleep_hours, points, completion, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,datetime('now'))
      ON CONFLICT (student_id, day) DO UPDATE SET
        items=excluded.items, study_hours=excluded.study_hours, manual_hours=excluded.manual_hours,
        timer_minutes=excluded.timer_minutes, sleep_hours=excluded.sleep_hours,
        points=excluded.points, completion=excluded.completion
    `);
    const allSubjects = await db.prepare('SELECT * FROM subjects WHERE active = 1 ORDER BY id').all();
    const insSubLog = await db.prepare(`
      INSERT INTO subject_logs (student_id, day, subject_id, minutes) VALUES (?,?,?,?)
      ON CONFLICT (student_id, day, subject_id) DO UPDATE SET minutes = subject_logs.minutes + excluded.minutes
    `);

    for (const st of students) {
      for (let back = 13; back >= 0; back--) {
        const day = D.addDays(today, -back);
        const dow = D.parseDay(day).getUTCDay(); // 5=الجمعة
        // الجمعة أخف شوية، وفيه يوم أو يومين فاضي
        const skip = rnd() < 0.06;
        if (skip) continue;
        const effort = Math.min(1, Math.max(0.15, st.skill + (rnd() - 0.5) * 0.35 + (dow === 5 ? -0.15 : 0)));
        const items = [];
        for (const sec of D.SECTIONS) {
          for (const it of sec.items) {
            const p = sec.key === 'salah' ? effort * 0.95 : sec.key === 'adhkar' ? effort * 0.9 : effort * 0.75;
            if (rnd() < p) items.push(it.key);
          }
        }
        const study = Math.round((effort * 8 + (rnd() - 0.5) * 2) * 10) / 10;
        const sleep = Math.round((6 + rnd() * 3) * 10) / 10;
        const calc = D.computeSheet(items, study, sleep);
        // توزيع ساعات المذاكرة على المواد (ديني/دنيوي) عشان نسب المواد تبان حقيقية
        const totalMin = Math.round(study * 60);
        const mine = allSubjects.filter((x) => D.subjectApplies(st.ctx, x));
        const religious = mine.filter((x) => x.kind === 'religious');
        const worldly = mine.filter((x) => x.kind === 'worldly');
        // الديني حوالي 55% من الوقت، والباقي للدنيوي، وكل مادة بتاخد جزء عشوائي
        const relMin = Math.round(totalMin * (0.45 + rnd() * 0.2));
        const distribute = async (list, total) => {
          const weights = list.map(() => 0.4 + rnd());
          const sum = weights.reduce((a, b) => a + b, 0);
          for (let i = 0; i < list.length; i++) {
            const m = Math.round((weights[i] / sum) * total);
            if (m > 0) await insSubLog.run(st.id, day, list[i].id, m);
          }
        };
        await distribute(religious, relMin);
        await distribute(worldly, totalMin - relMin);
        // الطالب الأول عنده مؤقّت شغال النهارده (45 دقيقة) كعيّنة
        const isDemoTimer = st.name === (DEMO_MODE ? students[0].name : 'يوسف عبد الله') && day === today;
        const timerMin = isDemoTimer ? 45 : 0;
        const manual = isDemoTimer ? Math.max(0, Math.round((study - 0.75) * 10) / 10) : study;
        await insSheet.run(st.id, day, JSON.stringify(items), study, manual, timerMin, sleep, calc.points, calc.completion);
        if (isDemoTimer) {
          await db.prepare("INSERT INTO study_sessions (student_id, day, subject_id, started_at, ended_at, minutes, source) VALUES (?,?,?,datetime('now','-45 minutes'),datetime('now'),45,'timer')").run(
            st.id,
            day,
            religious[0].id
          );
        }
      }
    }

    // سجلات الصلاة والأذكار والمراجعة لليوم
    const insPrayer = await db.prepare(`INSERT INTO prayer_logs (student_id, day, prayer, place) VALUES (?,?,?,?)
      ON CONFLICT (student_id, day, prayer) DO UPDATE SET place = excluded.place`);
    const insAdhkar = await db.prepare(`INSERT INTO adhkar_logs (student_id, day, adhkar, count, target) VALUES (?,?,?,?,?)
      ON CONFLICT (student_id, day, adhkar) DO UPDATE SET count = excluded.count, target = excluded.target`);
    const insReview = await db.prepare("INSERT INTO review_items (student_id, title, subject_id, note, created_at) VALUES (?,?,?,?,datetime('now'))");
    const subjectsAll = allSubjects;
    const reviewBank = [
      { title: 'سورة البقرة: أول 20 آية', subject: 'قرآن' },
      { title: 'أحكام الطهارة — باب الوضوء', subject: 'فقه' },
      { title: 'حديث «إنما الأعمال بالنيات»', subject: 'حديث' },
      { title: 'غزوة بدر — الأسباب والنتائج', subject: 'سيرة' },
      { title: 'أركان الإيمان وشرحها', subject: 'توحيد' },
      { title: 'تفسير سورة الفاتحة', subject: 'تفسير' },
      { title: 'قواعد النحو: المبتدأ والخبر', subject: 'لغة عربية' },
      { title: 'قوانين المساحات والحجوم', subject: 'رياضيات' },
    ];
    for (const st of students) {
      const pt = prayerTimesUtc(today, 30.0444, 31.2357);
      for (const pr of ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha']) {
        if (pt[pr].getTime() > Date.now()) continue; // لسه ما جاش وقتها
        if (rnd() < 0.8) await insPrayer.run(st.id, today, pr, rnd() < 0.55 ? 'mosque' : 'home');
      }
      for (const a of D.ADHKAR) {
        const c = Math.round(a.target * (0.3 + rnd() * 0.8));
        await insAdhkar.run(st.id, today, a.key, Math.min(a.target, c), a.target);
      }
      const nItems = 1 + Math.floor(rnd() * 3);
      const used = new Set();
      for (let i = 0; i < nItems; i++) {
        const item = reviewBank[Math.floor(rnd() * reviewBank.length)];
        if (used.has(item.title)) continue;
        used.add(item.title);
        const sub = subjectsAll.find((x) => x.name === item.subject);
        await insReview.run(st.id, item.title, sub ? sub.id : null, null);
      }
    }

    /* -------- منهج وأسئلة وامتحان تجريبيين — بيانات عرض فقط --------
       أسماء الوحدات والدروس دي مكتوبة من معرفة عامة، مش منقولة من توزيع منهج رسمي،
       وعشان كده مش بتتزرع في داتابيز المعهد. بتتفتح بـ DEMO_CURRICULUM=1 للعرض بس. */
    if (process.env.DEMO_CURRICULUM === '1') {
      /* -------- منهج وأسئلة وامتحان تجريبيين (داتا عرض — الأدمن يقدر يمسحها) -------- */
      const subjOf = (name, system, grade, section) =>
        allSubjects.find((x) => x.name === name && x.system === system && x.grade === grade && (!section || x.section === section));

      const CURRICULUM = [
        {
          subject: subjOf('الفيزياء', 'عام', 'ثالثة ثانوي', 'علوم'),
          units: [
            ['الوحدة الأولى: الموجات', ['الحركة الموجية', 'الموجات المستعرضة والطولية', 'خصائص الموجات الصوتية']],
            ['الوحدة الثانية: الكهربية التيارية', ['التيار الكهربي وقانون أوم', 'توصيل المقاومات على التوالي والتوازي']],
          ],
        },
        {
          subject: subjOf('الكيمياء', 'عام', 'ثالثة ثانوي', 'علوم'),
          units: [['الوحدة الأولى: الكيمياء الكهربية', ['الخلايا الجلفانية', 'التآكل والوقاية منه', 'التحليل الكهربي']]],
        },
        {
          subject: subjOf('الأحياء', 'عام', 'ثالثة ثانوي', 'علوم'),
          units: [['الوحدة الأولى: الدعامة والحركة', ['الدعامة في النبات', 'الدعامة في الحيوان', 'الحركة في الإنسان']]],
        },
        {
          subject: subjOf('فقه', 'all', null, null),
          units: [['الوحدة الأولى: الطهارة', ['الوضوء وشروطه', 'الغسل والتيمم']]],
        },
      ];

      const insUnit = await db.prepare('INSERT INTO units (subject_id, title, sort, active) VALUES (?,?,?,1)');
      const insLesson = await db.prepare('INSERT INTO lessons (unit_id, title, sort, active) VALUES (?,?,?,1)');
      const lessonIds = {};
      for (const c of CURRICULUM) {
        if (!c.subject) continue;
        let ui = 0;
        for (const [utitle, lessons] of c.units) {
          const uid = (await insUnit.run(c.subject.id, utitle, ui++)).lastInsertRowid;
          let li = 0;
          for (const l of lessons) {
            const lid = (await insLesson.run(uid, l, li++)).lastInsertRowid;
            lessonIds[c.subject.name + '|' + l] = lid;
          }
        }
      }

      const physics = subjOf('الفيزياء', 'عام', 'ثالثة ثانوي', 'علوم');
      const insQ = await db.prepare(
        'INSERT INTO questions (subject_id, lesson_id, type, text, options, answer, mark, active, created_at) VALUES (?,?,?,?,?,?,?,1,datetime(\'now\'))'
      );
      const qIds = [];
      if (physics) {
        qIds.push((await insQ.run(physics.id, lessonIds['الفيزياء|خصائص الموجات الصوتية'] || null, 'mcq', 'وحدة قياس التردد هي:', JSON.stringify(['الهيرتز', 'المتر', 'الثانية', 'الجول']), '0', 2)).lastInsertRowid);
        qIds.push((await insQ.run(physics.id, lessonIds['الفيزياء|الحركة الموجية'] || null, 'mcq', 'العلاقة بين سرعة الموجة وطولها الموجي وترددها:', JSON.stringify(['ع = λ × ت', 'ع = λ ÷ ت', 'ت = ع × λ', 'λ = ع × ت']), '0', 2)).lastInsertRowid);
        qIds.push((await insQ.run(physics.id, lessonIds['الفيزياء|التيار الكهربي وقانون أوم'] || null, 'tf', 'المقاومة الكهربية تزيد بزيادة طول السلك', null, 'true', 1)).lastInsertRowid);
        qIds.push((await insQ.run(physics.id, null, 'short', 'اشرح الفرق بين الموجة المستعرضة والموجة الطولية بمثال لكل منهما.', null, null, 3)).lastInsertRowid);
      }

      if (physics && qIds.length) {
        const examId = (await db.prepare(
          'INSERT INTO exams (subject_id, title, time_limit_minutes, active, created_by, created_at) VALUES (?,?,?,1,?,datetime(\'now\'))'
        ).run(physics.id, 'امتحان الفيزياء — الوحدة الأولى', 20, admin)).lastInsertRowid;
        let qi = 0;
        for (const qid of qIds) {
          await db.prepare('INSERT INTO exam_questions (exam_id, question_id, sort) VALUES (?,?,?)').run(examId, qid, qi++);
        }
        // محاولات مصححة عشان شاشة النتايج يبان فيها متوسط حقيقي
        const tries = [
          { idx: 0, answers: ['0', '0', 'true', 'الموجة المستعرضة تهتز فيها الجزيئات عموديًا على اتجاه انتشار الموجة مثل موجات الضوء، والطولية في اتجاه الانتشار مثل الصوت.'], shortMark: 3 },
          { idx: 1, answers: ['0', '2', 'true', 'الموجة المستعرضة حركتها عمودية والطولية أفقية.'], shortMark: 2 },
          { idx: 2, answers: ['1', '0', 'false', ''], shortMark: null },
        ];
        const insAtt = await db.prepare(
          "INSERT INTO attempts (exam_id, student_id, started_at, submitted_at, answers, score, auto_score, manual_pending, status) VALUES (?,?,datetime('now','-2 hours'),datetime('now','-100 minutes'),?,?,?,?,?)"
        );
        for (const t of tries) {
          const st = students[t.idx];
          if (!st) continue;
          const qRows = await db.prepare(
            'SELECT q.* FROM exam_questions eq JOIN questions q ON q.id = eq.question_id WHERE eq.exam_id = ? ORDER BY eq.sort'
          ).all(examId);
          const answers = [];
          let auto = 0;
          let pending = 0;
          for (let i = 0; i < qRows.length; i++) {
            const q = qRows[i];
            const value = t.answers[i] || null;
            let finalMark = null;
            if (q.type === 'mcq' || q.type === 'tf') {
              finalMark = value != null && String(value) === String(q.answer) ? q.mark : 0;
              auto += finalMark;
            } else if (value) {
              finalMark = t.shortMark;
              if (finalMark == null) pending += 1;
            }
            answers.push({ qid: q.id, value, final_mark: finalMark, mark: q.mark });
          }
          const score = answers.reduce((a, x) => a + (Number(x.final_mark) || 0), 0);
          await insAtt.run(examId, st.id, JSON.stringify(answers), score, auto, pending, pending ? 'submitted' : 'graded');
        }
      }


    }

    // سجلات صلاة وأذكار للأيام اللي فاتت عشان تقرير الطالب الأسبوعي يبان فيه بيانات حقيقية
    for (const st of students) {
      for (let back = 13; back >= 1; back--) {
        const day = D.addDays(today, -back);
        const pt = prayerTimesUtc(day, 30.0444, 31.2357);
        for (const pr of ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha']) {
          if (rnd() < 0.78) await insPrayer.run(st.id, day, pr, rnd() < 0.5 ? 'mosque' : 'home');
        }
        for (const a of D.ADHKAR) {
          if (rnd() < 0.12) continue;
          const full = rnd() < 0.6;
          const c = full ? a.target : Math.round(a.target * (0.3 + rnd() * 0.6));
          await insAdhkar.run(st.id, day, a.key, Math.min(a.target, c), a.target);
        }
      }
    }

    const byKey = DEMO_MODE
      ? {
          admin,
          supervisor,
          leader1: leaderIds.d1,
          student1: students[0].id,
          student2: students[1].id,
        }
      : {
          admin,
          supervisor,
          leader1: leaderIds.g3,
          leader2: leaderIds.g2a,
          leader3: leaderIds.g2b,
          leader4: leaderIds.g1a,
          leader5: leaderIds.g1b,
          student1: students[0].id,
          student2: students[1].id,
          student17: students[16].id,
        };
    for (const c of CODES) await insCode.run(c.code, byKey[c.who], c.max, admin);


    // رسايل تجريبية
    const insMsg = await db.prepare('INSERT INTO messages (from_id, to_id, body, pinned, created_at, read_at) VALUES (?,?,?,?,?,?)');
    const ago = (h) => new Date(Date.now() - h * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
    if (DEMO_MODE) {
      await insMsg.run(leaderIds.d1, students[0].id, 'شكرًا على اجتهادك الأسبوع ده، كمّل كده.', 0, ago(30), ago(20));
      await insMsg.run(students[2].id, leaderIds.d1, 'أستاذ، أنا مسافر يوم الجمعة، ممكن أقدّم ورد الخميس؟', 0, ago(9), null);
      await insMsg.run(supervisor, students[0].id, 'لاحظت إن الورد ناقص الأسبوع ده. عايز أشوفك بكرة بعد العصر.', 1, ago(3), null);
      await insMsg.run(leaderIds.d2, supervisor, 'فيه طالب عنده تقصير في المذاكرة الأسبوع ده، محتاج متابعة.', 0, ago(26), ago(25));
    } else {
      await insMsg.run(leaderIds.g2a, students[0].id, 'بارك الله فيك يا يوسف على اجتهادك الأسبوع ده، كمّل كده.', 0, ago(30), ago(20));
      await insMsg.run(students[2].id, leaderIds.g2a, 'أستاذ أحمد، أنا مسافر يوم الجمعة، ممكن أقدّم ورد الخميس؟', 0, ago(9), null);
      await insMsg.run(supervisor, students[0].id, 'يا يوسف، لاحظت إن الورد ناقص الأسبوع ده. عايز أشوفك بكرة بعد العصر في المسجد.', 1, ago(3), null);
      await insMsg.run(supervisor, students[3].id, 'يا زياد، ساعات المذاكرة عندك أقل من 6 ساعات أغلب الأيام. ابدأ النهارده بساعتين زيادة.', 1, ago(4), null);
      await insMsg.run(leaderIds.g2a, supervisor, 'المشرف العام، زياد طارق عنده تقصير في المذاكرة الأسبوع ده، محتاج متابعة من حضرتك.', 0, ago(26), ago(25));
      await insMsg.run(leaderIds.g3, students[1].id, 'حسن، أنت غايب عن الورد من 3 أيام. إيه اللي حصل؟', 0, ago(50), null);
    }

    return { seeded: true, groups: GROUPS.length, users: 3 + GROUPS.length + students.length, subjects: subjectsAll.length };
  });

  return await runSeed();
}

if (require.main === module) {
  const force = process.argv.includes('--force');
  const res = seed({ force });
  console.log(res.seeded ? 'Seed OK' : `Seed skipped: ${res.reason}`);
  console.log('Demo codes:', DEMO_CODES.map((c) => c.code).join(', '));
}

module.exports = { seed, ensureSubjects, DEMO_CODES, GROUP_PLAN, DEMO_MODE, DEMO_MODE_CODES };
