'use strict';

// منطق الورقة والنقاط والتواريخ. المصدر الوحيد للحقيقة للواجهة والسيرفر.

const TZ = process.env.APP_TZ || 'Africa/Cairo';
const TARGET_STUDY = 6; // المطلوب 6 ساعات مذاكرة على الأقل

const SECTIONS = [
  {
    key: 'salah',
    // العنوان «الصلاة» لأن الصف بقى فيه م / ب / X، والنقاط للصلاة في المسجد بس
    title: 'الصلاة',
    weight: 10,
    items: [
      { key: 'salah_fajr', label: 'الفجر' },
      { key: 'salah_dhuhr', label: 'الظهر' },
      { key: 'salah_asr', label: 'العصر' },
      { key: 'salah_maghrib', label: 'المغرب' },
      { key: 'salah_isha', label: 'العشاء' },
    ],
  },
  {
    key: 'adhkar',
    title: 'الأذكار',
    weight: 4,
    items: [
      { key: 'adhkar_morning', label: 'أذكار الصباح' },
      { key: 'adhkar_evening', label: 'أذكار المساء' },
      { key: 'adhkar_after_prayer', label: 'أذكار بعد الصلاة' },
      { key: 'adhkar_tasbeeh', label: 'التسبيح' },
      { key: 'adhkar_tahleel', label: 'التهليل' },
      { key: 'adhkar_takbeer', label: 'التكبير' },
    ],
  },
  {
    key: 'sunan',
    title: 'السنن',
    weight: 3,
    items: [
      { key: 'sunan_fajr_2', label: '2 قبل الفجر' },
      { key: 'sunan_dhuhr_4_before', label: '4 قبل الظهر' },
      { key: 'sunan_dhuhr_2_after', label: '2 بعد الظهر' },
      { key: 'sunan_asr_4', label: '4 قبل العصر' },
      { key: 'sunan_maghrib_2', label: '2 بعد المغرب' },
      { key: 'sunan_isha_2', label: '2 بعد العشاء' },
      { key: 'sunan_witr', label: 'وتر بعد العشاء' },
    ],
  },
  {
    key: 'other',
    title: 'أعمال أخرى',
    weight: 5,
    items: [
      { key: 'other_fasting', label: 'الصيام' },
      { key: 'other_qiyam', label: 'قيام الليل' },
      { key: 'other_wird', label: 'الورد' },
      { key: 'other_sadaqa', label: 'الصدقة' },
      { key: 'other_birr', label: 'البر' },
      { key: 'other_amana', label: 'الأمانة' },
    ],
  },
];

const ALL_ITEMS = SECTIONS.flatMap((s) => s.items.map((i) => ({ ...i, section: s.key })));
const ITEM_KEYS = new Set(ALL_ITEMS.map((i) => i.key));
const TOTAL_ITEMS = ALL_ITEMS.length;

const STUDY_MAX_POINTS = 20;
const SLEEP_MAX_POINTS = 10;
const MAX_POINTS =
  SECTIONS.reduce((n, s) => n + s.weight * s.items.length, 0) + STUDY_MAX_POINTS + SLEEP_MAX_POINTS;

function sleepPoints(hours) {
  const h = Number(hours) || 0;
  if (h >= 7) return 10;
  if (h >= 5) return 5;
  return 0;
}

// النقاط = مجموع أوزان البنود المعلّمة + نقاط المذاكرة (تتناسب مع 6 ساعات) + نقاط النوم
function computeSheet(itemKeys, studyHours, sleepHours) {
  const checked = new Set((itemKeys || []).filter((k) => ITEM_KEYS.has(k)));
  const bySection = {};
  let points = 0;
  for (const s of SECTIONS) {
    let p = 0;
    for (const it of s.items) if (checked.has(it.key)) p += s.weight;
    bySection[s.key] = p;
    points += p;
  }
  const study = Math.max(0, Number(studyHours) || 0);
  const sleep = Math.max(0, Number(sleepHours) || 0);
  const studyPts = Math.min(STUDY_MAX_POINTS, Math.round((Math.min(study, TARGET_STUDY) / TARGET_STUDY) * STUDY_MAX_POINTS));
  const sleepPts = sleepPoints(sleep);
  points += studyPts + sleepPts;
  return {
    points,
    completion: Math.round((checked.size / TOTAL_ITEMS) * 100),
    checkedCount: checked.size,
    bySection,
    studyPoints: studyPts,
    sleepPoints: sleepPts,
    shortStudy: study < TARGET_STUDY,
  };
}

const WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
// الأسبوع من السبت للجمعة
const WEEK_ORDER = ['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'];

function parseDay(s) {
  const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
function dayStr(dt) {
  return dt.toISOString().slice(0, 10);
}
function isValidDay(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(parseDay(s).getTime());
}
function addDays(day, n) {
  const dt = parseDay(day);
  dt.setUTCDate(dt.getUTCDate() + n);
  return dayStr(dt);
}
function weekStartOf(day) {
  const dt = parseDay(day);
  const off = (dt.getUTCDay() + 1) % 7; // السبت = 0
  dt.setUTCDate(dt.getUTCDate() - off);
  return dayStr(dt);
}
function weekDaysOf(start) {
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}
function todayStr() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function arabicDate(day, withWeekday = true) {
  const dt = parseDay(day);
  const d = dt.getUTCDate();
  const m = MONTHS[dt.getUTCMonth()];
  const y = dt.getUTCFullYear();
  return withWeekday ? `${WEEKDAYS[dt.getUTCDay()]}، ${d} ${m} ${y}` : `${d} ${m} ${y}`;
}
function shortDate(day) {
  const dt = parseDay(day);
  return `${dt.getUTCDate()}/${dt.getUTCMonth() + 1}`;
}
function weekdayOf(day) {
  return WEEKDAYS[parseDay(day).getUTCDay()];
}

// عدّادات الأذكار (ضغط = زيادة واحد)
const ADHKAR = [
  { key: 'morning', label: 'أذكار الصباح', target: 33 },
  { key: 'evening', label: 'أذكار المساء', target: 33 },
  { key: 'after_prayer', label: 'أذكار بعد الصلاة', target: 33 },
  { key: 'tasbeeh', label: 'التسبيح', target: 33 },
  { key: 'tahleel', label: 'التهليل', target: 10 },
  { key: 'takbeer', label: 'التكبير', target: 34 },
];

const PRAYER_PLACES = { mosque: 'في المسجد', home: 'في البيت' };

// علامات الصلاة في ورقة المتابعة: م = في المسجد، ب = في البيت، X = خرجت عن وقتها.
// «م» هي الوحيدة اللي بتاخد نقاط البند (10) زي ما هي — الباقي بيتسجل من غير نقاط.
const SALAH_SECTION = SECTIONS.find((s) => s.key === 'salah');
const SALAH_KEYS = SALAH_SECTION.items.map((i) => i.key);
const PRAYER_MARKS = { mosque: 'في المسجد', home: 'في البيت', missed: 'خرجت عن وقتها' };
const PRAYER_MARK_VALUES = Object.keys(PRAYER_MARKS);

// الأنظمة والصفوف والشعب والمواد — كلها في src/subject-catalog.js
const CAT = require('./subject-catalog');
const SYSTEMS = CAT.SYSTEMS;
const GRADES = CAT.GRADES;
const SECTIONS_BY_SYSTEM_GRADE = CAT.SECTIONS_BY_SYSTEM_GRADE;
const DEFAULT_SECTION = CAT.DEFAULT_SECTION;
const sectionsFor = CAT.sectionsFor;
/**
 * سياق الطالب: النظام + الصف + الشعبة.
 * الطالب ممكن يحددهم بنفسه، ولو مش محددين بيرثهم من المجموعة، ولو الاتنين فاضيين → عام.
 */
function studentContext(user, group) {
  const system = (user && user.system) || (group && group.system) || 'عام';
  const grade = (user && (user.stage || user.grade)) || (group && group.grade) || null;
  const section = (user && user.section) || (group && group.section) || null;
  return { system, grade, section };
}

/**
 * هل المادة دي بتنطبق على السياق ده؟
 * 'all' في النظام / null في الصف والشعبة = مشتركة.
 */
function subjectApplies(ctx, s) {
  if (!s || !s.active) return false;
  if (s.hidden) return false;
  const sys = s.system || 'all';
  if (sys !== 'all' && sys !== ctx.system) return false;
  if (s.grade && s.grade !== ctx.grade) return false;
  if (s.section && s.section !== ctx.section) return false;
  return true;
}

function subjectOrder(a, b) {
  const ka = a.kind === 'religious' ? 0 : 1;
  const kb = b.kind === 'religious' ? 0 : 1;
  if (ka !== kb) return ka - kb;
  return (a.sort - b.sort) || (a.id - b.id);
}

// توافق للخلف: شعب الصف في نظام عام
const TRACKS_BY_GRADE = {
  'أولى ثانوي': [],
  'ثانية ثانوي': sectionsFor('عام', 'ثانية ثانوي'),
  'ثالثة ثانوي': sectionsFor('عام', 'ثالثة ثانوي'),
};
const SUBJECT_DEFAULTS = CAT.SUBJECT_DEFAULTS;

// توافق للخلف
const DEFAULT_SUBJECTS = SUBJECT_DEFAULTS;

const ROLE_LABELS = {
  student: 'طالب',
  leader: 'قائد مجموعة',
  supervisor: 'المشرف العام',
  admin: 'أدمن',
};

function configPayload() {
  return {
    adhkar: ADHKAR,
    grades: GRADES,
    systems: SYSTEMS,
    sectionsBySystemGrade: SECTIONS_BY_SYSTEM_GRADE,
    defaultSection: DEFAULT_SECTION,
    tracksByGrade: TRACKS_BY_GRADE,
    prayerPlaces: PRAYER_PLACES,
    prayerMarks: PRAYER_MARKS,
    sections: SECTIONS,
    totalItems: TOTAL_ITEMS,
    maxPoints: MAX_POINTS,
    targetStudy: TARGET_STUDY,
    weekOrder: WEEK_ORDER,
    roleLabels: ROLE_LABELS,
    today: todayStr(),
    timezone: TZ,
  };
}

module.exports = {
  TZ,
  TARGET_STUDY,
  SECTIONS,
  ALL_ITEMS,
  ITEM_KEYS,
  TOTAL_ITEMS,
  MAX_POINTS,
  ROLE_LABELS,
  WEEK_ORDER,
  ADHKAR,
  PRAYER_PLACES,
  PRAYER_MARKS,
  PRAYER_MARK_VALUES,
  SALAH_KEYS,
  SYSTEMS,
  GRADES,
  SECTIONS_BY_SYSTEM_GRADE,
  DEFAULT_SECTION,
  sectionsFor,
  studentContext,
  subjectApplies,
  subjectOrder,
  TRACKS_BY_GRADE,
  SUBJECT_DEFAULTS,
  DEFAULT_SUBJECTS,
  computeSheet,
  parseDay,
  dayStr,
  isValidDay,
  addDays,
  weekStartOf,
  weekDaysOf,
  todayStr,
  arabicDate,
  shortDate,
  weekdayOf,
  configPayload,
};
