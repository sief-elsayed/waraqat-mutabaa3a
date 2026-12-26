'use strict';

/* ورقة المتابعة — واجهة الموبايل (HTML/CSS/JS عادي، من غير أي build step) */

const appEl = document.getElementById('app');
// شاشات المنهج والامتحانات لسه بتتراجع — بتتفتح لما يبقى جاهز
const LEARN_UI = false;
// المواد اتشالت من التطبيق — الورقة بتسجل إجمالي دقايق المذاكرة من غير مادة
const SUBJECTS_UI = false;
const toastEl = document.getElementById('toast');

const S = {
  me: null,
  config: null,
  today: null,
  view: 'home',
  sheet: { date: null, studentId: null },
  week: { offset: 0, group: 'all', grade: 'all', system: 'all', sort: { key: 'points', dir: 'desc' } },
  msg: { to: '', draft: '' },
  group: { filter: 'all', editing: null },
  codes: { data: null, newCode: null },
  subj: { system: 'عام', grade: 'ثانية ثانوي', section: 'علمي', editing: null, adding: false },
  cur: { subjectId: null, name: '', tab: 'outline', data: null, editingUnit: null, editingLesson: null, addingUnit: false, addingLesson: null, qForm: null, building: false, picked: {} },
  exams: { data: null },
  att: { data: null, timer: null },
  sub: { id: null, name: '' },
  sr: { id: null, data: null, offset: 0 },
  home: null,
  adhkar: { tab: 'morning' },
  lecture: { draft: '', anonymous: false, editing: false, week: null, data: null },
  tick: null,
};

/* --------------------------------------------------- تثبيت التطبيق (PWA) */

let deferredInstall = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstall = e;
});

function isStandalone() {
  try {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  } catch (_) {
    return false;
  }
}

function isIOS() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function installDismissed() {
  try {
    return localStorage.getItem('install_dismissed') === '1';
  } catch (_) {
    return false;
  }
}

function installCard() {
  if (isStandalone() || installDismissed()) return '';
  const ios = isIOS();
  return `<div class="card install-card">
    <div class="inst-head"><span class="bar"></span>ثبّت التطبيق على شاشتك</div>
    <div class="inst-body">${
      ios
        ? 'من سفاري: اضغط زرار المشاركة في شريط المتصفح تحت، وبعدها «إضافة إلى الشاشة الرئيسية».'
        : deferredInstall
          ? 'هيتضاف كأيقونة زي أي تطبيق، ويفتح من غير شريط المتصفح.'
          : 'من قايمة المتصفح (⋮) اختار «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».'
    }</div>
    <div class="btn-row end">
      ${deferredInstall ? '<button class="btn small" data-act="install-app">تثبيت</button>' : ''}
      <button class="btn small outline" data-act="install-dismiss">مش دلوقتي</button>
    </div>
  </div>`;
}

function offlineBanner() {
  if (navigator.onLine) return '';
  return `<div class="banner warn"><div class="b-head"><span class="bar"></span>مفيش نت</div>
    <div class="b-body">التطبيق فاتح من النسخة المخزنة. أي تسجيل جديد محتاج نت عشان يتسجل.</div></div>`;
}

/* --------------------------------------------------------------- utilities */

function esc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function num(v) {
  const x = Number(v) || 0;
  return Number.isInteger(x) ? String(x) : x.toFixed(1).replace(/\.0$/, '');
}
function pct(part, whole) {
  if (!whole) return 0;
  return Math.max(0, Math.min(100, Math.round((part / whole) * 100)));
}

async function api(path, opts) {
  opts = opts || {};
  const init = { method: opts.method || (opts.body ? 'POST' : 'GET'), credentials: 'same-origin', headers: {} };
  if (opts.body) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(opts.body);
  }
  const res = await fetch(path, init);
  let data = null;
  try {
    data = await res.json();
  } catch (_) {}
  if (!res.ok) {
    const err = new Error((data && data.error) || 'حصل خطأ، جرب تاني.');
    err.status = res.status;
    err.data = data;
    if (res.status === 401 && path !== '/api/login') {
      S.me = null;
      renderLogin();
    }
    throw err;
  }
  return data || {};
}

let toastTimer = null;
function toast(msg, isErr) {
  toastEl.textContent = msg;
  toastEl.className = 'toast show' + (isErr ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.className = 'toast' + (isErr ? ' err' : '');
  }, isErr ? 4200 : 2600);
}

function timeLabel(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const diff = (Date.now() - d.getTime()) / 60000;
  if (diff < 1) return 'دلوقتي';
  if (diff < 60) return `قبل ${Math.round(diff)} دقيقة`;
  if (diff < 60 * 24) return `قبل ${Math.round(diff / 60)} ساعة`;
  if (diff < 60 * 24 * 2) return 'امبارح';
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: (S.config && S.config.timezone) || 'Africa/Cairo', day: 'numeric', month: 'short' }).format(d);
}

const FLAME = '<svg class="ico-flame" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="#E8590C" d="M13.6 2c.4 2.7-.7 4.2-1.8 5.4-1.2 1.3-2.6 2.7-2.6 5 0 1-.6 1.9-1.5 1.9-.9 0-1.6-1-1.6-2.1 0-1.7.9-2.7 1.7-3.8-2 1.5-3.2 3.6-3.2 5.9C4.6 18 8 21.4 12 21.4S19.4 18 19.4 14.3c0-4.8-3.6-6.9-5.8-12.3z"/></svg>';

function studentsCount(n) {
  if (n === 1) return 'طالب واحد';
  if (n === 2) return 'طالبان';
  if (n <= 10) return `${n} طلاب`;
  return `${n} طالبًا`;
}

function metaLine(parts, sep) {
  return parts.filter((x) => x != null && String(x).trim() !== '').join(sep || ' · ');
}

function secTitle(title, sub) {
  return `<div class="sec-title"><span class="bar"></span><h2>${esc(title)}</h2>${sub ? `<span class="sub">${esc(sub)}</span>` : ''}</div>`;
}

function personOption(p) {
  const bits = [p.role_label];
  if (p.group_name) bits.push(p.group_name);
  return `<option value="${p.id}">${esc(p.name)} — ${esc(bits.join(' · '))}</option>`;
}

/* ------------------------------------------------------------------- login */

function renderLogin() {
  document.body.className = 'view-login';
  appEl.innerHTML = `
    <div class="login-wrap">
      <img class="login-logo" src="/logo.svg" alt="">
      <div class="card login-card">
        <h2>ادخل بالكود الخاص بك</h2>
        <form id="login-form" autocomplete="off">
          <input id="code" class="input" name="code" placeholder="الكود" autocapitalize="characters" spellcheck="false" inputmode="text">
          <button class="btn" type="submit" id="login-btn">دخول</button>
        </form>
        <div class="err" id="login-err"></div>
      </div>
      <div class="login-foot">الكود بتاعك بتاخده من قائد مجموعتك أو من المشرف العام. لو نسيت الكود كلّم المشرف.</div>
    </div>`;
  const form = document.getElementById('login-form');
  const input = document.getElementById('code');
  const err = document.getElementById('login-err');
  const btn = document.getElementById('login-btn');
  input.focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = input.value.trim();
    if (!code) {
      err.textContent = 'اكتب الكود الأول.';
      return;
    }
    btn.disabled = true;
    err.textContent = '';
    try {
      const r = await api('/api/login', { body: { code } });
      S.me = r.user;
      const me = await api('/api/me');
      S.config = me.config;
      S.today = me.config.today;
      // بعد الدخول، الرئيسية هي نقطة البداية — مفيش «رجوع» لشاشة الدخول
      navDepth = 0;
      await go('home', { replace: true });
    } catch (ex) {
      err.textContent = ex.message;
      input.select();
    } finally {
      btn.disabled = false;
    }
  });
}

/* ------------------------------------------------------------------- shell */

function headerHtml() {
  const u = S.me;
  const gradeAddsInfo = u.stage && !(u.group_name || '').includes(u.stage);
  const meta = metaLine([u.role_label, u.group_name, gradeAddsInfo ? u.stage : null]);
  const dateLabel = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    timeZone: (S.config && S.config.timezone) || 'Africa/Cairo',
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  }).format(new Date());
  return `
    <header class="topbar">
      <img class="logo" src="/logo.svg" alt="">
      <div class="who">
        <h1><span class="hello">أهلاً </span>${esc(u.name)}</h1>
        <div class="role">${esc(meta)}</div>
        <div class="date">${esc(dateLabel)}</div>
      </div>
      <button class="btn-ghost" data-act="logout">خروج</button>
      <button class="icon-btn" data-act="go" data-view="settings" title="إعدادات">${ICON_GEAR}</button>
    </header>`;
}

function tabsHtml() {
  const tabs = [
    ['home', 'الرئيسية'],
    ['sheet', 'ورقة المتابعة'],
    ['messages', 'الرسائل'],
  ];
  const pills = [['report', 'التقرير']];
  if (S.me.role !== 'student') pills.push(['group', 'المجموعة']);
  if (LEARN_UI && S.me.role === 'student') pills.push(['exams', 'الامتحانات']);
  if (LEARN_UI && S.me.role !== 'student') pills.push(['exams', 'الامتحانات']);
  if (S.me.role !== 'student') pills.push(['lecture', 'المحاضرة']);
  if (S.me.role !== 'student') pills.push(['codes', 'الأكواد']);
  if (S.me.role !== 'student' && S.me.is_student) pills.push(['my-sheet', 'ورقتي']);
  if (SUBJECTS_UI && (S.me.role === 'admin' || S.me.role === 'supervisor')) pills.push(['subjects', 'المواد']);
  return `
    <nav class="tabs">
      ${tabs.map(([v, l]) => `<button class="tab ${S.view === v ? 'active' : ''}" data-act="go" data-view="${v}">${l}</button>`).join('')}
    </nav>
    <div class="pills">
      ${pills.map(([v, l]) => v === 'my-sheet'
        ? `<button class="pill" data-act="my-sheet">${l}</button>`
        : `<button class="pill ${S.view === v ? 'active' : ''}" data-act="go" data-view="${v}">${l}</button>`).join('')}
    </div>`;
}

function shell(body) {
  document.body.className = 'view-' + S.view;
  appEl.innerHTML = headerHtml() + tabsHtml() + backRow() + `<div id="view">${body}</div>`;
  S.skelKind = null;
  dismissBoot();
}

/* --------------------------------------------------------- الرجوع للخلف */

/* عمق التنقل: 0 = أول شاشة. زر «رجوع» بيظهر لما يكون فيه شاشة قبلها،
   وبينادي history.back() — نفس اللي بيحصل بزر الرجوع في أندرويد. */
let navDepth = 0;

function navSnapshot() {
  return {
    view: S.view,
    sheet: { date: S.sheet.date, studentId: S.sheet.studentId },
    sr: { id: S.sr.id, offset: S.sr.offset },
    sub: { id: S.sub.id },
    cur: { subjectId: S.cur.subjectId, tab: S.cur.tab },
  };
}

function navRestore(st) {
  if (!st) return;
  if (st.sheet) {
    S.sheet.date = st.sheet.date || null;
    S.sheet.studentId = st.sheet.studentId || null;
  }
  if (st.sr) {
    S.sr.id = st.sr.id || null;
    S.sr.offset = st.sr.offset || 0;
  }
  if (st.sub) S.sub.id = st.sub.id || null;
  if (st.cur) {
    S.cur.subjectId = st.cur.subjectId || null;
    S.cur.tab = st.cur.tab || 'outline';
  }
}

function backRow() {
  if (navDepth <= 0) return '';
  return `<div class="nav-back"><button class="btn small outline" data-act="nav-back">‹ رجوع</button></div>`;
}

/* هيكل فاضي بشكل المحتوى اللي جاي — بدل سبينر في نص صفحة فاضية.
   المساحة محجوزة من أول لحظة، فمفيش قفزة لما البيانات توصل. */
function skeleton(kind) {
  if (kind === 'sheet') {
    return `<div class="sk sk-line" style="height:86px"></div>
      <div class="sk sk-tall" style="height:150px"></div>
      <div class="sk sk-tall" style="height:150px"></div>
      <div class="sk sk-tall" style="height:110px"></div>`;
  }
  if (kind === 'list') {
    return `<div class="sk sk-line" style="height:52px"></div>
      ${'<div class="sk sk-row"></div>'.repeat(6)}`;
  }
  return `<div class="sk sk-line" style="height:64px"></div>
    <div class="sk-grid"><div class="sk sk-stat"></div><div class="sk sk-stat"></div>
    <div class="sk sk-stat"></div><div class="sk sk-stat"></div></div>
    <div class="sk sk-tall" style="height:132px"></div>
    <div class="sk sk-tall" style="height:132px"></div>`;
}

function loading(kind) {
  const k = kind || 'home';
  // لو نفس الهيكل معروض أصلًا (مثلًا go() عرضه قبل ما الطلب يبدأ) مانعيدهوش
  if (S.skelKind === k && document.querySelector('#view .skel')) return;
  S.skelKind = k;
  shell(`<div class="skel" aria-busy="true">${skeleton(k)}</div>`);
}

/* ------------------------------------------------------------ شاشة الإقلاع */

const BOOT_AT = Date.now();
let bootHidden = false;

function reducedMotion() {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch (_) {
    return false;
  }
}

/* الشعار بيدخل بحركة قصيرة، وبعدها الشاشة بتدوب في المحتوى.
   بتتنادى مع أول رسم، وفيها سقف زمني في index.html لو حاجة اتعلّقت. */
function dismissBoot() {
  if (bootHidden) return;
  bootHidden = true;
  const el = document.getElementById('boot');
  if (!el) return;
  if (reducedMotion()) {
    el.classList.add('boot-done', 'boot-gone');
    return;
  }
  const wait = Math.max(0, 420 - (Date.now() - BOOT_AT));
  setTimeout(() => {
    el.classList.add('boot-done');
    setTimeout(() => el.classList.add('boot-gone'), 300);
  }, wait);
}

/* -------------------------------------------------------------------- home */

/* ------------------------------------------------------------ حديث اليوم */

/* حديث/ذكر اليوم — من ملف التطبيق نفسه (public/daily-lines.js)، فبيشتغل من غير نت.
   بيتغيّر لوحده كل يوم بالتاريخ، وزرار التحديث بيقلّب على اللي بعده. */
function fmtTap(iso) {
  try {
    return new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
      timeZone: (S.config && S.config.timezone) || 'Africa/Cairo',
      day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
    }).format(new Date(iso));
  } catch (_) {
    return '';
  }
}

function dailyToday() {
  if (S.today) return S.today;
  const tz = (S.config && S.config.timezone) || 'Africa/Cairo';
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function dailyOffset(day) {
  try {
    const saved = JSON.parse(localStorage.getItem('daily_off') || 'null');
    if (saved && saved.day === day) return Number(saved.n) || 0;
  } catch (_) {}
  return 0;
}

function dailyItem(offset) {
  const data = window.DAILY_LINES;
  if (!data || typeof data.dailyFor !== 'function') return null;
  return data.dailyFor(dailyToday(), offset);
}

const SPARK =
  '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M12 1.6l2 6.4 6.4 2-6.4 2-2 6.4-2-6.4-6.4-2 6.4-2z" fill="currentColor"/></svg>';

const REFRESH =
  '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4.5V11h-6"/></svg>';

function dailyLabel(item) {
  if (!item) return '';
  if (item.kind === 'ذكر') return 'ذكر';
  if (item.kind === 'آية') return 'آية';
  return 'حديث شريف';
}

function dailyCard() {
  const item = dailyItem(dailyOffset(dailyToday()));
  if (!item) return '';
  return `<div class="daily-card" id="daily-card">
    <div class="dc-head"><span class="dc-spark" aria-hidden="true">${SPARK}</span><b>${esc(dailyLabel(item))}:</b></div>
    <div class="dc-text">${esc(item.text)}</div>
    ${item.src ? `<div class="dc-src">(${esc(item.src)})</div>` : ''}
    <button class="dc-refresh" data-act="daily-refresh" aria-label="اقتراح تاني" title="اقتراح تاني">${REFRESH}</button>
  </div>`;
}

/* ----------------------------------------------------------- لوحة الشرف */

function honorCard(honor) {
  if (!honor || !honor.length) return '';
  return `<div class="card honor-card">
    ${secTitle('لوحة الشرف — أبطال الأسبوع', 'أول ٣ على كل مرحلة')}
    ${honor.map((h) => `
      <div class="honor-stage">
        <div class="hs-title">المرحلة: ${esc(h.stage)}</div>
        ${h.empty
          ? `<div class="hs-empty">${h.reason === 'no-points'
              ? 'لسه محدش عنده نقاط الأسبوع ده — اللوحة بتظهر أول ما حد يفتح ورقة.'
              : 'لا يوجد طلاب في هذه المرحلة بعد'}</div>`
          : h.top.map((s, i) => `
            <div class="hs-row">
              <span class="hs-medal m${i + 1}">${num(i + 1)}</span>
              <span class="hs-name">${esc(s.name)}${s.group_name ? `<small>${esc(s.group_name)}</small>` : ''}</span>
              <span class="hs-pts">${num(s.points)} <small>نقطة</small></span>
            </div>`).join('')}
        ${!h.empty && h.me
          ? h.me.points > 0
            ? h.me.rank > 3
              ? `<div class="hs-me">مكانك: <b>${num(h.me.rank)}</b> من ${num(h.me.count)} — <b>${num(h.me.points)}</b> نقطة</div>`
              : ''
            : '<div class="hs-me">لسه مفيش نقاط الأسبوع ده — أول ورقة تسجّلها بتبدأ العدّ.</div>'
          : ''}
      </div>`).join('')}
  </div>`;
}

/* ------------------------------------- متابعة التزام الطلاب (للمشرفين بس) */

function commitmentCard(students) {
  if (!students || !students.length) return '';
  const shown = students.slice(0, 12);
  return `<div class="card">
    ${secTitle('متابعة التزام الطلاب وتفاصيلهم', `${num(students.length)} طالب`)}
    <p class="hint">اضغط «التفاصيل» لأي طالب لعرض ما أنجزه وما لم ينجزه.</p>
    ${shown.map((s) => `
      <div class="cm-row">
        <div class="nm"><b>${esc(s.name)}</b><span>${esc(s.group_name || '')}${s.saved_today ? ` · مذاكرة النهارده ${num(s.today_study)} س` : ' · ما سجلش النهارده'}</span></div>
        <div class="val">${num(s.week_points)}<small>نقطة/أسبوع</small></div>
        <button class="btn small outline" data-act="stu-report" data-student="${s.id}">التفاصيل</button>
      </div>`).join('')}
    ${students.length > shown.length ? `<div class="btn-row end" style="margin-top:8px"><button class="btn small outline" data-act="go" data-view="group">شوف الباقي</button></div>` : ''}
  </div>`;
}

async function renderHome() {
  loading();
  const d = await api('/api/home');
  S.today = d.today;
  S.home = d;
  const u = S.me;

  // التنبيهات: الرسايل المثبّتة والجديدة
  let alerts = '';
  const pinned = d.unread.filter((m) => m.pinned);
  if (pinned.length) {
    alerts += pinned
      .map(
        (m) => `
      <div class="banner">
        <div class="b-head"><span class="bar"></span>رسالة من ${esc(m.from_role_label)} — ${esc(m.from_name)}</div>
        <div class="b-body">${esc(m.body)}</div>
        <div class="btn-row end" style="margin-top:10px">
          <button class="btn small outline" data-act="read-msg" data-id="${m.id}">تم القراءة</button>
        </div>
      </div>`
      )
      .join('');
  }
  if (!pinned.length && d.unread.length) {
    alerts += `<div class="card tight"><div class="person-row"><div class="nm"><b>عندك ${d.unread.length} رسالة جديدة</b><span>افتح صفحة الرسائل عشان تشوفها</span></div><button class="btn small" data-act="go" data-view="messages">الرسائل</button></div></div>`;
  }

  let notice = '';
  if (SUBJECTS_UI && d.context_notice && d.context_notice.kind === 'section_missing') {
    notice = `<div class="banner warn">
      <div class="b-head"><span class="bar"></span>${esc(d.context_notice.title)}</div>
      <div class="b-body">${esc(d.context_notice.body)}</div>
    </div>`;
  }

  // الترتيب مقصود: سطر اليوم فوق، وبعده العدادات الأربعة على أول شاشة.
  // كارت التثبيت والرسايل والكروت اليومية بينزلوا تحتها عشان ما يزقّوش الأرقام.
  let stats = '';
  let afterStats = '';
  let main = '';

  if (u.role === 'student') {
    const s = d.student;
    const study = s.today_study;
    stats = `
      <div class="stats">
        <div class="stat"><div class="num">${num(s.week_points)}</div><div class="cap">نقاط الأسبوع</div></div>
        <div class="stat"><div class="num">${num(s.streak)} ${FLAME}</div><div class="cap">أيام متواصلة</div></div>
        <div class="stat"><div class="num">${num(s.today_completion)}%</div><div class="cap">اكتمال ورقة اليوم</div></div>
        <div class="stat ${study < (S.config.targetStudy || 6) ? 'warn' : ''}"><div class="num">${num(study)}<small>/${num(S.config.targetStudy || 6)}</small></div><div class="cap">ساعات المذاكرة اليوم</div></div>
      </div>
      <div class="progress-wrap"><div class="progress-track"><div class="progress-fill" style="width:${pct(s.today_completion, 100)}%"></div></div></div>
      ${!s.today_saved ? `<div class="card tight"><div class="person-row"><div class="nm"><b class="warn-text">لسه ما سجلتش ورقة النهارده</b><span>دقيقة واحدة وتخلص</span></div><button class="btn small" data-act="go" data-view="sheet">افتح الورقة</button></div></div>` : ''}`;
    afterStats += lectureCard(d.lecture);
    main =
      daySections(s.day) +
      `<div class="card">
        ${secTitle('ترتيب مجموعتي', s.rank ? `أنت ${s.rank} من ${s.group_size}` : '')}
        ${s.rank_list.map((r) => `
          <div class="rank-row ${r.is_me ? 'me' : ''}">
            <div class="pos">${r.rank}</div>
            <div class="nm">${esc(r.name)}</div>
            <div class="pts">${num(r.points)} نقطة</div>
          </div>`).join('')}
        ${s.rank_list.length ? '' : '<div class="empty">مفيش بيانات لسه</div>'}
      </div>`;
  } else {
    const t = d.team;
    if (d.prayer) main += prayerCard({ prayer: d.prayer }, false);
    stats = `
      <div class="stats">
        <div class="stat"><div class="num">${num(t.total_students)}</div><div class="cap">عدد الطلاب</div></div>
        <div class="stat"><div class="num">${num(t.saved_today)}<small>/${num(t.total_students)}</small></div><div class="cap">سجلوا ورقة النهارده</div></div>
        <div class="stat ${t.short_today ? 'warn' : ''}"><div class="num">${num(t.short_today)}</div><div class="cap">تقصير في المذاكرة</div></div>
        <div class="stat"><div class="num">${num(t.avg_week_points)}</div><div class="cap">متوسط نقاط الأسبوع</div></div>
      </div>`;

    main += lectureAdminCard(d.lecture);

    if (t.groups.length > 1) {
      main += `<div class="card">${secTitle('المجموعات')}
        ${t.groups.map((g) => `
          <div class="person-row">
            <div class="nm"><b>${esc(g.name)}</b><span>${esc(metaLine([!(g.name || '').includes(g.grade) ? g.grade : null, 'قائدها: ' + g.leader_name, studentsCount(g.students)]))}</span></div>
            <div class="val">${num(g.avg_points)}<small>متوسط النقاط</small></div>
          </div>`).join('')}
      </div>`;
    }

    main += `<div class="card">${secTitle('الطلاب', 'الأسبوع الحالي')}
      ${t.students.slice(0, 15).map((s) => `
        <div class="person-row">
          <div class="nm"><b>${esc(s.name)}</b><span>${esc(s.group_name || '')}${s.saved_today ? ` · مذاكرة النهارده ${num(s.today_study)} س` : ' · ما سجلش النهارده'}</span></div>
          <div class="val">${num(s.week_points)}<small>نقطة/أسبوع</small></div>
          <button class="btn small outline" data-act="open-sheet" data-student="${s.id}">الورقة</button>
        </div>`).join('')}
      ${t.students.length ? '' : '<div class="empty">مفيش طلاب لسه</div>'}
      ${t.students.length > 15 ? `<div class="btn-row end" style="margin-top:8px"><button class="btn small outline" data-act="go" data-view="group">شوف الكل</button></div>` : ''}
    </div>`;
  }

  const honor = honorCard(d.honor);
  const commitment = u.role === 'student' ? '' : commitmentCard((d.team && d.team.students) || []);

  const body =
    offlineBanner() +
    dailyCard() +
    stats +
    afterStats +
    notice +
    alerts +
    honor +
    installCard() +
    main +
    commitment;

  shell(body);
  startTicker();
}

/* ------------------------------------------------------------------- sheet */

/* ------------------------------------------------------- تسجيل أوفلاين */

/* الطابور: الورقة بتتكتب على الجهاز الأول (localStorage) وبعدين بتتبعت.
   لو التطبيق اتقفل أو البطارية خلصت بعد «حفظ»، الورقة لسه موجودة. */
const QUEUE_KEY = 'sheet_queue';

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function queueRead() {
  try {
    const v = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
    return Array.isArray(v) ? v : [];
  } catch (_) {
    return [];
  }
}

function queueWrite(list) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(list));
  } catch (_) {}
}

function queueFor(studentId, date) {
  return queueRead().find((e) => String(e.studentId) === String(studentId) && e.date === date) || null;
}

function queueUpsert(entry) {
  const list = queueRead();
  const i = list.findIndex((e) => String(e.studentId) === String(entry.studentId) && e.date === entry.date);
  if (i >= 0) list[i] = entry;
  else list.push(entry);
  queueWrite(list);
}

function queuePatch(id, patch) {
  const list = queueRead();
  const i = list.findIndex((e) => e.id === id);
  if (i < 0) return;
  list[i] = { ...list[i], ...patch };
  queueWrite(list);
}

function queueRemove(id) {
  queueWrite(queueRead().filter((e) => e.id !== id));
}

function queuePending() {
  return queueRead().filter((e) => e.state === 'pending');
}

/* آخر نسخة من الورقة على الجهاز — عشان تفتح من غير نت */
function cacheSheet(d) {
  try {
    localStorage.setItem('sheet:' + d.student.id + ':' + d.date, JSON.stringify({ ...d, offline: false }));
  } catch (_) {}
}

function readCachedSheet(studentId, date) {
  try {
    return JSON.parse(localStorage.getItem('sheet:' + studentId + ':' + date) || 'null');
  } catch (_) {
    return null;
  }
}

function cacheMe(me) {
  try {
    localStorage.setItem('me', JSON.stringify(me));
  } catch (_) {}
}

function readCachedMe() {
  try {
    return JSON.parse(localStorage.getItem('me') || 'null');
  } catch (_) {
    return null;
  }
}

function offlineSheetPayload() {
  const today = S.today || dailyToday();
  const date = S.sheet.date || today;
  const studentId = S.sheet.studentId || (S.me && S.me.id);
  const cached = readCachedSheet(studentId, date);
  if (cached) return { ...cached, date, today, offline: true };
  return {
    date,
    date_label: date,
    today,
    student: { id: studentId, name: (S.me && S.me.name) || '' },
    editable: true,
    lock_reason: null,
    sheet: null,
    students: [],
    offline: true,
  };
}

let syncing = false;

/* مزامنة الطابور: بتشتغل مع البوت، مع رجوع النت، وكل ٢٠ ثانية لو فيه حاجة مستنية */
async function syncQueue() {
  if (syncing) return;
  const list = queuePending();
  if (!list.length) return;
  syncing = true;
  let changed = false;
  try {
    for (const e of list) {
      try {
        await api('/api/sheet', {
          body: {
            date: e.date,
            student_id: e.studentId || undefined,
            items: e.items,
            marks: e.marks,
            study_hours: e.study,
            sleep_hours: e.sleep,
            tapped_at: e.tappedAt,
            base_rev: e.baseRev,
            client_id: e.id,
            force: !!e.force,
          },
        });
        queueRemove(e.id);
        changed = true;
      } catch (err) {
        if (err.status === 409) {
          // تعارض: بنسيب النسختين ونعرض القرار للمستخدم
          queuePatch(e.id, { state: 'conflict', serverSheet: err.data && err.data.current, serverRev: err.data && err.data.rev });
          changed = true;
          break;
        }
        if (err.status === 403 || err.status === 400) {
          // مرفوض من السيرفر (قاعدة اليومين أو تاريخ قديم) — بنسيبه مع السبب
          queuePatch(e.id, { state: 'rejected', error: err.message });
          changed = true;
          continue;
        }
        // شبكة: بنوقف ونكمل في المرة الجاية
        break;
      }
    }
  } finally {
    syncing = false;
  }
  if (changed && S.view === 'sheet') await renderSheet();
  return changed;
}

async function renderSheet() {
  loading('sheet');
  const qs = new URLSearchParams();
  if (S.sheet.date) qs.set('date', S.sheet.date);
  if (S.me.role !== 'student' && S.sheet.studentId) qs.set('student_id', String(S.sheet.studentId));
  let d;
  let offline = false;
  try {
    d = await api('/api/sheet?' + qs.toString());
    cacheSheet(d);
  } catch (e) {
    if (e.status) throw e; // خطأ حقيقي من السيرفر — يظهر زي ما هو
    d = offlineSheetPayload();
    offline = true;
  }
  S.today = d.today;
  S.sheet.date = d.date;
  S.sheet.studentId = S.me.role === 'student' ? null : d.student.id;

  // لو فيه تعديل مستني على الجهاز، هو الأحدث — بنعرضه فوق نسخة السيرفر
  const queued = queueFor(d.student.id, d.date);
  const pending = queued && queued.state === 'pending' ? queued : null;
  const conflicted = queued && queued.state === 'conflict' ? queued : null;
  const rejected = queued && queued.state === 'rejected' ? queued : null;

  const baseSheet = d.sheet || { items: [], study_hours: '', sleep_hours: '' };
  // أحدث نية للطالب هي اللي بتتعرض (مستنية، متعارضة، أو مرفوضة) —
  // عشان اللي يشوفه في الفورم هو نفسه اللي بيتقرر عليه
  const overlay = queued || null;
  const sheet = overlay
    ? { ...baseSheet, items: overlay.items, prayer_marks: overlay.marks || baseSheet.prayer_marks, manual_hours: overlay.study, study_hours: overlay.study, sleep_hours: overlay.sleep }
    : baseSheet;
  S.sheet.id = d.sheet && d.sheet.id ? d.sheet.id : null;
  S.sheet.rev = d.sheet ? Number(d.sheet.rev || 0) : null;
  S.sheet.studentName = d.student.name;
  S.sheet.dateLabel = d.date_label;
  const checked = new Set(sheet.items || []);
  // علامات الصلاة: م / ب / X — والورقة القديمة اللي ملهاش علامات، بندها المعلّم = «في المسجد»
  const salahMarks = { ...(sheet.prayer_marks || {}) };
  for (const it of (S.config.sections.find((x) => x.key === 'salah') || { items: [] }).items) {
    if (!salahMarks[it.key] && checked.has(it.key)) salahMarks[it.key] = 'mosque';
  }
  const isToday = d.date === d.today;
  const isYesterday = d.date === new Intl.DateTimeFormat('en-CA', { timeZone: S.config.timezone }).format(new Date(Date.now() - 86400000));
  // الورقة بتتعدل في يومها أو اليوم اللي بعده بس (السيرفر هو اللي بيحكم، والواجهة بتوضّح السبب)
  const locked = d.editable === false;
  const lockReason = d.lock_reason || 'مش هينفع تعدل ورقة أقدم من يوم.';

  let body = locked
    ? `<div class="banner warn">
        <div class="b-head"><span class="bar"></span>الورقة للقراءة بس</div>
        <div class="b-body">${esc(lockReason)}<br><span class="hint">التسجيل متاح في يوم الورقة نفسه أو اليوم اللي بعده، عشان يبان مين سجّل ومين لأ.</span></div>
      </div>`
    : '';

  if (offline) {
    body += `<div class="banner warn">
      <div class="b-head"><span class="bar"></span>مفيش نت — شغال من النسخة اللي على جهازك</div>
      <div class="b-body">أي تعديل بيتحفظ على جهازك الأول، وبيتبعت لوحده أول ما النت يرجع.</div>
    </div>`;
  }
  if (pending) {
    body += `<div class="banner ok-banner">
      <div class="b-head"><span class="bar"></span>محفوظة على جهازك — لسه ما اتبعتتش</div>
      <div class="b-body">اتسجلت ${esc(fmtTap(pending.tappedAt))}، وهتتبعت لوحدها أول ما النت يرجع.</div>
    </div>`;
  }
  if (rejected) {
    body += `<div class="banner warn">
      <div class="b-head"><span class="bar"></span>تعديل على الجهاز ما اتبعتش</div>
      <div class="b-body">${esc(rejected.error || 'السيرفر رفض التعديل.')}<br><span class="hint">التعديل لسه محفوظ على جهازك لحد ما تحدده.</span></div>
      <div class="btn-row end"><button class="btn small outline" data-act="conflict-theirs" data-id="${esc(rejected.id)}">امسحه من الجهاز</button></div>
    </div>`;
  }
  if (conflicted) {
    const minePts = previewPoints(conflicted.items, conflicted.study);
    const theirs = conflicted.serverSheet || {};
    body += `<div class="banner warn">
      <div class="b-head"><span class="bar"></span>الورقة اتعدلت من حد تاني</div>
      <div class="b-body">
        تعديلك اللي على الجهاز لسه محفوظ (${num(minePts)} نقطة)، ونسخة السيرفر اتغيرت بعد ما فتحت الورقة (${num(theirs.points || 0)} نقطة).
        اختار تحتفظ بإيه — مفيش حاجة بتتكتب لوحدها.
      </div>
      <div class="btn-row end">
        <button class="btn small outline" data-act="conflict-theirs" data-id="${esc(conflicted.id)}">سيب تعديلهم</button>
        <button class="btn small" data-act="conflict-mine" data-id="${esc(conflicted.id)}">سيب تعديلي أنا</button>
      </div>
    </div>`;
  }

  body += `
    <div class="card">
      ${secTitle('ورقة المتابعة', d.student.name)}
      <div class="field"><label>اليوم</label>
        <select class="input" data-act="sheet-day">
          <option value="${d.today}" ${isToday ? 'selected' : ''}>النهارده — ${esc(d.date_label)}</option>
          <option value="__yesterday" ${isYesterday ? 'selected' : ''}>امبارح</option>
          <option value="__pick" ${!isToday && !isYesterday ? 'selected' : ''}>تاريخ تاني…</option>
        </select>
      </div>
      <div class="field" id="date-pick-wrap" style="${!isToday && !isYesterday ? '' : 'display:none'}">
        <label>اختار التاريخ</label>
        <input type="date" class="input" id="date-pick" value="${d.date}" max="${d.today}">
      </div>`;

  if (S.me.role !== 'student' && d.students.length) {
    body += `<div class="field"><label>الطالب</label>
      <select class="input" data-act="sheet-student">
        ${d.students.map((s) => `<option value="${s.id}" ${s.id === d.student.id ? 'selected' : ''}>${esc(s.name)}${s.group_name ? ' — ' + esc(s.group_name) : ''}</option>`).join('')}
      </select></div>`;
  }
  body += `</div>`;

  for (const sec of S.config.sections) {
    if (sec.key === 'salah') {
      body += `<div class="card">${secTitle(sec.title, `${sec.weight} نقاط للصلاة في المسجد`)}
        <div class="salah-list">
          ${sec.items.map((it) => {
            const mark = salahMarks[it.key] || '';
            return `<div class="salah-row${mark === 'mosque' ? ' done' : ''}${mark === 'home' ? ' home' : ''}${mark === 'missed' ? ' missed' : ''}" data-row="${it.key}" data-mark="${mark}">
              <input type="checkbox" class="sr-only" data-key="${it.key}" ${mark === 'mosque' ? 'checked' : ''}${locked ? ' disabled' : ''} tabindex="-1" aria-hidden="true">
              <span class="salah-label">${esc(it.label)}</span>
              <div class="salah-choices">
                ${PRAYER_MARK_ORDER.map((k) => `<button type="button" class="salah-choice s-${k}${mark === k ? ' on' : ''}" data-act="salah-mark" data-key="${it.key}" data-mark="${k}"${locked ? ' disabled' : ''} aria-pressed="${mark === k}" aria-label="${esc(it.label + ' — ' + PRAYER_MARK_HINT[k])}" title="${esc(PRAYER_MARK_HINT[k])}">${PRAYER_MARK_LETTER[k]}</button>`).join('')}
              </div>
            </div>`;
          }).join('')}
        </div>
        <div class="salah-summary" id="salah-summary"></div>
        <div class="hint">م = في المسجد (بتاخد نقاط البند)، ب = في البيت، X = خرجت عن وقتها.</div>
      </div>`;
      continue;
    }
    body += `<div class="card">${secTitle(sec.title, `${sec.weight} نقطة للبند`)}
      <div class="checks">
        ${sec.items.map((it) => `
          <label class="chk">
            <input type="checkbox" data-key="${it.key}" ${checked.has(it.key) ? 'checked' : ''}${locked ? ' disabled' : ''}>
            <span>${esc(it.label)}</span>
          </label>`).join('')}
      </div></div>`;
  }

  body += `
    <div class="card">
      ${secTitle('المذاكرة والنوم')}
      <div class="field">
        <label>ساعات المذاكرة المكتوبة (المطلوب ${num(S.config.targetStudy)} على الأقل)</label>
        <input type="number" class="input" id="study" min="0" max="24" step="0.5" value="${sheet.manual_hours == null ? '' : num(sheet.manual_hours)}" inputmode="decimal"${locked ? ' disabled' : ''}>
      </div>
      ${sheet.timer_minutes ? `<div class="hint">+ ${fmtMin(sheet.timer_minutes)} من مؤقّت المذاكرة = <b>${num(sheet.study_hours)} ساعة</b> إجمالي النهارده</div>` : ''}
      <div class="field">
        <label>ساعات النوم</label>
        <input type="number" class="input" id="sleep" min="0" max="24" step="0.5" value="${sheet.sleep_hours === '' ? '' : num(sheet.sleep_hours)}" inputmode="decimal"${locked ? ' disabled' : ''}>
        <div class="hint">للمتابعة بس — مفيش عليها نقاط.</div>
      </div>
      <div class="hint" id="short-hint"></div>
    </div>

    ${locked
      ? `<div class="save-bar locked"><div class="pts">${esc(lockReason)}</div></div>`
      : `<div class="save-bar">
      <div class="pts">النقاط المتوقعة: <b id="preview-pts">0</b>${offline ? ' · هتتحفظ على الجهاز' : ''}</div>
      <button class="btn" data-act="save-sheet">حفظ</button>
    </div>`}`;

  if (S.sheet.id && !locked && (S.me.role === 'leader' || S.me.role === 'admin')) {
    body += `
    <div class="card">
      ${secTitle('مسح الورقة')}
      <p class="hint">لو الورقة اتسجلت بالغلط — طالب غلط أو يوم غلط — امسحها من هنا. المسح بيرجّع اليوم زي ما كان قبل التسجيل.</p>
      <button class="btn danger block" data-act="delete-sheet">امسح الورقة</button>
    </div>`;
  }

  shell(body);
  updatePreview();
  updateSalahSummary();
  const pick = document.getElementById('date-pick');
  if (pick) {
    pick.addEventListener('change', () => {
      if (!pick.value) return;
      S.sheet.date = pick.value;
      renderSheet();
    });
  }
}

function sheetFormValues() {
  const items = [...document.querySelectorAll('input[data-key]:checked')].map((el) => el.dataset.key);
  const marks = {};
  document.querySelectorAll('.salah-row[data-row]').forEach((row) => {
    if (row.dataset.mark) marks[row.dataset.row] = row.dataset.mark;
  });
  const study = Number(document.getElementById('study').value) || 0;
  const sleep = Number(document.getElementById('sleep').value) || 0;
  return { items, marks, study, sleep };
}

// ملخّص صغير تحت الصلوات: كام في المسجد وكام في البيت وكام خرجت عن وقتها
function updateSalahSummary() {
  const el = document.getElementById('salah-summary');
  if (!el) return;
  const counts = { mosque: 0, home: 0, missed: 0 };
  document.querySelectorAll('.salah-row[data-row]').forEach((row) => {
    if (counts[row.dataset.mark] != null) counts[row.dataset.mark] += 1;
  });
  const parts = [];
  if (counts.mosque) parts.push(`<span class="s-mosque"><b>${num(counts.mosque)}</b> في المسجد</span>`);
  if (counts.home) parts.push(`<span class="s-home"><b>${num(counts.home)}</b> في البيت</span>`);
  if (counts.missed) parts.push(`<span class="s-missed"><b>${num(counts.missed)}</b> خرجت عن وقتها</span>`);
  el.innerHTML = parts.length ? parts.join(' · ') : 'لسه مفيش صلاة متسجلة';
}

// النقاط: بنود الورقة + المذاكرة. ساعات النوم للمتابعة بس ومش عليها نقاط.
function previewPoints(items, study) {
  const cfg = S.config;
  const set = new Set(items);
  let pts = 0;
  for (const sec of cfg.sections) for (const it of sec.items) if (set.has(it.key)) pts += sec.weight;
  const target = cfg.targetStudy || 6;
  pts += Math.min(20, Math.round((Math.min(study, target) / target) * 20));
  return pts;
}

function updatePreview() {
  if (!document.getElementById('preview-pts')) return;
  const v = sheetFormValues();
  document.getElementById('preview-pts').textContent = num(previewPoints(v.items, v.study));
  const total = S.config.totalItems || 24;
  const hint = document.getElementById('short-hint');
  if (hint) {
    const short = v.study < (S.config.targetStudy || 6);
    hint.innerHTML = short
      ? `<span class="warn-text">المذاكرة أقل من ${num(S.config.targetStudy)} ساعات — اليوم بيتحسب تقصير.</span> (${v.items.length}/${total} بند معلّم)`
      : `تمام، ساعات المذاكرة كافية. (${v.items.length}/${total} بند معلّم)`;
  }
}

async function deleteSheet(btn) {
  if (!S.sheet.id) return;
  const who = S.sheet.studentName ? 'ورقة ' + S.sheet.studentName : 'الورقة دي';
  const when = S.sheet.dateLabel ? ' يوم ' + S.sheet.dateLabel : '';
  if (!confirm('هتمسح ' + who + when + '؟ مش هينفع ترجعها.')) return;
  btn.disabled = true;
  try {
    const r = await api('/api/sheet/' + S.sheet.id, { method: 'DELETE' });
    toast('اتمسحت ✓ ' + num(r.deleted ? r.deleted.points : 0) + ' نقطة');
    S.sheet.id = null;
    await renderSheet();
  } catch (e) {
    toast(e.message, true);
  } finally {
    btn.disabled = false;
  }
}

async function saveSheet(btn) {
  const v = sheetFormValues();
  const date = S.sheet.date || S.today;
  const studentId = S.sheet.studentId || S.me.id;

  // ١) على الجهاز الأول — قبل أي شبكة. لو التطبيق اتقفل بعد كده، الورقة موجودة.
  const entry = {
    id: uid(),
    studentId,
    date,
    items: v.items,
    marks: v.marks,
    study: v.study,
    sleep: v.sleep,
    tappedAt: new Date().toISOString(),
    baseRev: S.sheet.rev == null ? null : S.sheet.rev,
    state: 'pending',
  };
  queueUpsert(entry);

  btn.disabled = true;
  try {
    // ٢) بعدين بنحاول نبعتها (وإحنا أونلاين أصلًا في أغلب الأحوال)
    await syncQueue();
    const left = queueFor(studentId, date);
    if (!left) {
      toast('تم الحفظ ✓');
      if (S.sheet.date === S.today && S.me.role === 'student') {
        setTimeout(() => go('home'), 700);
      } else if (S.me.role !== 'student') {
        await renderSheet();
      }
    } else if (left.state === 'conflict') {
      toast('الورقة اتعدلت من حد تاني — راجع الاختيار', true);
      await renderSheet();
    } else if (left.state === 'rejected') {
      toast(left.error || 'التعديل ما اتبعتش', true);
      await renderSheet();
    } else {
      toast('اتحفظت على جهازك، وهتتبعت أول ما النت يرجع.');
      await renderSheet();
    }
  } finally {
    btn.disabled = false;
  }
}

/* ---------------------------------------------------------------- messages */

/* --------------------------------------- «ماذا استفدت من المحاضرة» */
/* الباب بيفتح بعد العشاء يوم الجمعة ويفضل لحد آخر السبت (بيجي من السيرفر). */

function lectureCard(L) {
  if (!L) return '';
  const head = secTitle('ماذا استفدت من المحاضرة', L.week_label);
  const entry = L.entry;

  if (!L.open) {
    const when =
      L.state === 'waiting'
        ? `بتفتح بعد العشاء النهارده${L.isha_time ? ' (' + L.isha_time + ')' : ''}`
        : L.state === 'before'
          ? `بتفتح الجمعة بعد العشاء${L.isha_time ? ' (' + L.isha_time + ')' : ''}`
          : `الكتابة اتقفلت · الجمعة الجاية ${esc(L.next_week_label || '')} بعد العشاء`;
    return `<div class="card">${head}
      <div class="hint">${esc(when)}</div>
      ${entry ? `<div class="lec-text">${esc(entry.body)}</div>
        <div class="lec-meta">${entry.anonymous ? 'ظهرت من غير اسمك' : 'ظهرت باسمك'} · القيد اتقفل</div>` : ''}
    </div>`;
  }

  if (entry && !S.lecture.editing) {
    return `<div class="card">${head}
      <div class="lec-text">${esc(entry.body)}</div>
      <div class="lec-meta">${entry.anonymous ? 'ظاهرة من غير اسمك' : 'ظاهرة باسمك'} · تقدر تعدّلها لحد آخر السبت</div>
      <div class="btn-row end"><button class="btn small outline" data-act="lecture-edit">عدّل</button></div>
    </div>`;
  }

  return `<div class="card">${head}
    <div class="hint">اكتب اللي استفدت منه في محاضرة ${esc(L.week_label)}. الكتابة والتعديل لحد آخر السبت.</div>
    <textarea class="input lec-input" id="lecture-body" maxlength="${num(L.max_len || 1000)}" placeholder="اللي استفدت منه...">${esc(S.lecture.draft || '')}</textarea>
    <label class="lec-anon">
      <input type="checkbox" id="lecture-anon" ${S.lecture.anonymous ? 'checked' : ''}>
      <span>خلي اسمي مخفي</span>
    </label>
    <div class="hint">لو الاسم مخفي، المداخلة بتظهر باسم «طالب» ومحدش في التطبيق بيعرف صاحبها.</div>
    <div class="btn-row end">
      ${entry ? '<button class="btn small outline" data-act="lecture-cancel">إلغاء</button>' : ''}
      <button class="btn" data-act="lecture-save">حفظ</button>
    </div>
  </div>`;
}

function lectureAdminCard(L) {
  if (!L) return '';
  const c = L.counts || { wrote: 0, hidden: 0, students: 0 };
  const state = L.open
    ? 'مفتوح دلوقتي'
    : L.state === 'waiting'
      ? 'بيفتح بعد العشاء'
      : L.state === 'before'
        ? 'لسه ما فتحش'
        : 'اتقفل';
  return `<div class="card">
    ${secTitle('ماذا استفدت من المحاضرة', L.week_label)}
    <div class="lec-counts">
      <div class="lec-count"><b>${num(c.wrote)}</b><span>كتبوا</span></div>
      <div class="lec-count"><b>${num(c.hidden)}</b><span>من غير اسم</span></div>
      <div class="lec-count"><b>${num(c.students)}</b><span>الطلاب</span></div>
    </div>
    <div class="hint">${esc(state)}${L.isha_time ? ' · العشاء ' + esc(L.isha_time) : ''}</div>
    <div class="btn-row end"><button class="btn small" data-act="go" data-view="lecture">شوف المداخلات</button></div>
  </div>`;
}

async function renderLecture() {
  loading('list');
  const q = S.lecture.week ? '?week=' + encodeURIComponent(S.lecture.week) : '';
  const d = await api('/api/lecture' + q);
  S.lecture.data = d;
  S.lecture.week = d.week_day;
  const c = d.counts || { wrote: 0, hidden: 0, removed: 0, students: 0 };
  const isAdmin = S.me && S.me.role === 'admin';

  const rows = (d.entries || [])
    .map(
      (e) => `<div class="lec-row ${e.hidden ? 'lec-off' : ''}">
      <div class="lec-row-top">
        <b>${esc(e.anonymous ? 'طالب' : e.name || 'طالب')}</b>
        ${!e.anonymous && e.group_name ? `<span>${esc(e.group_name)}</span>` : ''}
        ${e.anonymous ? '<span class="lec-hid">من غير اسم</span>' : ''}
        ${e.hidden ? '<span class="lec-hid lec-hid-off">مخفية</span>' : ''}
        ${e.hidden ? '' : `<button class="lec-btn" data-act="lecture-hide" data-id="${e.id}">إخفاء</button>`}
      </div>
      <div class="lec-text">${esc(e.body)}</div>
      ${e.hidden && isAdmin ? `<div class="lec-meta">أخفاها ${esc(e.hidden_by || '—')}${e.hidden_at ? ' · ' + esc(timeLabel(e.hidden_at)) : ''}</div>` : ''}
    </div>`
    )
    .join('');

  // أرشيف الأسابيع: كل أسبوع من أول واحد، الأحدث الأول، مقسّم بالشهر
  let weekHtml = '';
  let lastMonth = '';
  for (const w of d.weeks || []) {
    if (w.month !== lastMonth) {
      weekHtml += `<div class="wk-month">${esc(w.month)}</div>`;
      lastMonth = w.month;
    }
    weekHtml += `<button class="wk ${w.week_day === d.week_day ? 'on' : ''}" data-act="lecture-week" data-week="${w.week_day}">
        <span class="wk-d">${esc(w.short)}</span>
        <span class="wk-n">${num(w.count)}${w.hidden ? ' · ' + num(w.hidden) + ' مخفية' : ''}</span>
      </button>`;
  }

  shell(`
    <div class="lec-head">
      <h1>المحاضرة</h1>
      <p>${esc(d.week_label)} · ${d.open ? 'مفتوح' : 'مقفول'}${d.isha_time ? ' · العشاء ' + esc(d.isha_time) : ''}</p>
    </div>
    <div class="card">
      <div class="lec-counts">
        <div class="lec-count"><b>${num(c.wrote)}</b><span>كتبوا</span></div>
        <div class="lec-count"><b>${num(c.hidden)}</b><span>من غير اسم</span></div>
        ${isAdmin ? `<div class="lec-count"><b>${num(c.removed)}</b><span>مخفية</span></div>` : ''}
        <div class="lec-count"><b>${num(c.students)}</b><span>الطلاب</span></div>
      </div>
      <div class="wk-scroll">${weekHtml}</div>
    </div>
    <div class="card">
      ${rows || '<div class="empty">محدش كتب حاجة الأسبوع ده</div>'}
      <div class="hint">مفيش حذف خالص: «إخفاء» بتشيل المداخلة من القائمة وبس، وبتفضل في السجل.</div>
    </div>
  `);
}

/* ------------------------------------------------- أذكار الصباح والمساء */
/* شاشة قراءة بس: النص كامل، وعدد المرات، والتخريج.
   العدّادات اللي في الرئيسية زي ما هي — الشاشة دي بتقرأ بس. */
function renderAdhkar() {
  const D = window.ADHKAR_READ;
  const tab = S.adhkar && S.adhkar.tab === 'evening' ? 'evening' : 'morning';
  if (!D || !D[tab]) {
    return shell('<div class="card"><div class="empty">نصوص الأذكار مش محمّلة. جرّب تحدّث الصفحة.</div></div>');
  }
  const list = D[tab];
  const rows = list
    .map(
      (e, i) => `<article class="zk">
      <div class="zk-top">
        <span class="zk-n">${num(i + 1)}</span>
        <span class="zk-count">${esc(e.count)}</span>
      </div>
      <p class="zk-text">${esc(e.text)}</p>
      <div class="zk-src">${esc(e.src)}</div>
    </article>`
    )
    .join('');
  shell(`
    <div class="zk-head">
      <h1>أذكار الصباح والمساء</h1>
      <p>${num(list.length)} ذكر — من «حصن المسلم»</p>
    </div>
    <div class="zk-tabs">
      <button class="zk-tab ${tab === 'morning' ? 'on' : ''}" data-act="zk-tab" data-tab="morning">الصباح <b>${num(D.morning.length)}</b></button>
      <button class="zk-tab ${tab === 'evening' ? 'on' : ''}" data-act="zk-tab" data-tab="evening">المساء <b>${num(D.evening.length)}</b></button>
    </div>
    <div class="zk-list">${rows}</div>
    <div class="zk-foot">النصوص والتخريج من «حصن المسلم من أذكار الكتاب والسنة» — سعيد بن علي بن وهف القحطاني.</div>
  `);
}

async function renderMessages() {
  loading('list');
  const d = await api('/api/messages');
  const unread = d.inbox.filter((m) => !m.read_at);

  const people = d.people;
  if (!S.msg.to && people.length) S.msg.to = String(people[0].id);
  if (S.msg.to && !people.some((p) => String(p.id) === String(S.msg.to))) S.msg.to = people.length ? String(people[0].id) : '';

  let body = '';
  if (people.length) {
    body += `<div class="card">
      ${secTitle('رسالة جديدة')}
      <div class="field"><label>المستلم</label>
        <select class="input" data-act="msg-to">
          ${people.map((p) => `<option value="${p.id}" ${String(p.id) === String(S.msg.to) ? 'selected' : ''}>${esc(p.name)} — ${esc(metaLine([p.role_label, p.group_name]))}</option>`).join('')}
        </select>
      </div>
      <div class="field"><label>نص الرسالة</label>
        <textarea class="input" id="msg-body" placeholder="اكتب رسالتك">${esc(S.msg.draft || '')}</textarea>
      </div>
      <div class="btn-row end"><button class="btn" data-act="send-msg">إرسال</button></div>
    </div>`;
  } else {
    body += `<div class="card"><div class="empty">مفيش حد متاح تبعتله من حسابك.</div></div>`;
  }

  body += `<div class="card">${secTitle('الرسائل الواردة', unread.length ? `${unread.length} جديدة` : '')}
    ${d.inbox.length ? d.inbox.map((m) => `
      <div class="msg ${m.read_at ? '' : 'unread'} ${m.pinned ? 'pinned' : ''}">
        <div class="head">
          ${m.read_at ? '' : '<span class="dot"></span>'}
          <span class="from">${esc(m.from_name)}</span>
          <span class="tag">${esc(m.from_role_label)}</span>
          <span class="time">${esc(timeLabel(m.created_at))}</span>
        </div>
        <div class="body">${esc(m.body)}</div>
      </div>`).join('') : '<div class="empty">لا توجد رسائل</div>'}
  </div>`;

  body += `<div class="card">${secTitle('المرسلة')}
    ${d.sent.length ? d.sent.map((m) => `
      <div class="msg">
        <div class="head">
          <span class="from">إلى ${esc(m.to_name)}</span>
          <span class="tag">${esc(m.to_role_label)}</span>
          <span class="time">${esc(timeLabel(m.created_at))}${m.read_at ? ' · اتقرأت' : ''}</span>
        </div>
        <div class="body">${esc(m.body)}</div>
      </div>`).join('') : '<div class="empty">لا توجد رسائل مرسلة</div>'}
  </div>`;

  shell(body);
  S.msg.draft = '';

  if (unread.length) {
    api('/api/messages/read', { body: { ids: unread.map((m) => m.id) } }).catch(() => {});
  }
}

async function sendMessage(btn) {
  const body = (document.getElementById('msg-body').value || '').trim();
  if (!body) {
    toast('اكتب نص الرسالة الأول.', true);
    return;
  }
  btn.disabled = true;
  try {
    const r = await api('/api/messages', { body: { to_id: Number(S.msg.to), body } });
    toast(r.pinned ? 'اتبعتت ✓ وهتظهر للطالب أول ما يفتح التطبيق' : 'اتبعتت ✓');
    document.getElementById('msg-body').value = '';
    renderMessages();
  } catch (e) {
    toast(e.message, true);
    btn.disabled = false;
  }
}

/* ------------------------------------------------------------------ report */

const SORT_LABELS = {
  name: 'الطالب',
  total_hours: 'إجمالي الساعات',
  avg_hours: 'المتوسط',
  points: 'النقاط',
  delta_points: 'الفرق',
  group_rank: 'الترتيب',
};

async function renderReport() {
  loading('list');
  const qs = new URLSearchParams({ week_offset: String(S.week.offset), group: S.week.group, grade: S.week.grade, system: S.week.system || 'all' });
  const d = await api('/api/weekly?' + qs.toString());
  S.week.data = d;

  const showGroup = d.can_filter_group || d.groups.length > 1;
  let body = `
    <div class="card">
      ${secTitle('التقرير الأسبوعي', d.week_label)}
      <div class="week-nav">
        <button class="btn small outline" data-act="week-prev">‹ اللي فات</button>
        <button class="btn small outline" data-act="week-next" ${d.week_offset >= 0 ? 'disabled' : ''}>الجاي ›</button>
        <button class="btn small outline" data-act="week-now">الأسبوع الحالي</button>
      </div>`;
  if (d.can_filter_group && d.systems && d.systems.length) {
    body += `<div class="field"><label>النظام</label>
        <select class="input" data-act="week-system">
          <option value="all" ${(S.week.system || 'all') === 'all' ? 'selected' : ''}>كل الأنظمة</option>
          ${d.systems.map((g) => `<option value="${esc(g.system)}" ${S.week.system === g.system ? 'selected' : ''}>${esc(g.system)}</option>`).join('')}
        </select>
      </div>`;
  }
  if (d.can_filter_group && d.grades && d.grades.length) {
    body += `<div class="form-grid">
      <div class="field"><label>الصف</label>
        <select class="input" data-act="week-grade">
          <option value="all" ${S.week.grade === 'all' ? 'selected' : ''}>كل الصفوف</option>
          ${d.grades.map((g) => `<option value="${esc(g.grade)}" ${S.week.grade === g.grade ? 'selected' : ''}>${esc(g.grade)}</option>`).join('')}
        </select>
      </div>
      <div class="field"><label>المجموعة</label>
        <select class="input" data-act="week-group">
          <option value="all" ${S.week.group === 'all' ? 'selected' : ''}>كل المجموعات</option>
          ${d.groups.map((g) => `<option value="${g.id}" ${String(g.id) === String(S.week.group) ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}
        </select>
      </div>
    </div>`;
  } else if (d.can_filter_group && d.groups.length) {
    body += `<div class="field"><label>المجموعة</label>
      <select class="input" data-act="week-group">
        <option value="all" ${S.week.group === 'all' ? 'selected' : ''}>كل المجموعات</option>
        ${d.groups.map((g) => `<option value="${g.id}" ${String(g.id) === String(S.week.group) ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}
      </select></div>`;
  }
  body += `<div class="btn-row end">
      <a class="btn small outline" href="/api/weekly.csv?week_offset=${d.week_offset}&group=${encodeURIComponent(S.week.group)}&grade=${encodeURIComponent(S.week.grade)}&system=${encodeURIComponent(S.week.system || 'all')}" download>⬇ تحميل CSV</a>
    </div>
    <div class="hint">الأسبوع من السبت للجمعة · اضغط على عنوان العمود للترتيب<br>
      ${d.partial
        ? `<span class="cmp-note">مقارنة بنفس الأيام: ${num(d.elapsed_days)} أيام من الأسبوع ده مقابل نفس ${num(d.elapsed_days)} أيام من الأسبوع اللي فات.</span>`
        : '<span class="cmp-note">مقارنة أسبوع كامل بأسبوع كامل.</span>'}</div>
    </div>
    <div class="card tight">
      ${d.totals ? `<div class="stat-row avg-row">
        <div class="stat"><b>${num(d.totals.avg_commitment_pct)}%</b><small>متوسط الالتزام</small></div>
        <div class="stat"><b>${num(d.totals.avg_shortfall_pct)}%</b><small>متوسط التقصير</small></div>
        <div class="stat"><b>${num(d.totals.avg_total_hours)} س</b><small>متوسط الساعات</small></div>
      </div>
      <div class="hint">الالتزام = الساعات ÷ (٦ ساعات × ${num(d.elapsed_days)} ${d.elapsed_days === 1 ? 'يوم' : 'أيام'} عدّت من الأسبوع) · التقصير = الناقص عن نفس المتوقع</div>` : ''}
      <div class="rc-sort">
        <div class="field" style="margin:0"><label>ترتيب حسب</label>
          <select class="input" data-act="rc-sort">
            <option value="points" ${S.week.sort.key === 'points' ? 'selected' : ''}>النقاط</option>
            <option value="total_hours" ${S.week.sort.key === 'total_hours' ? 'selected' : ''}>إجمالي الساعات</option>
            <option value="delta_points" ${S.week.sort.key === 'delta_points' ? 'selected' : ''}>الفرق عن الأسبوع اللي فات</option>
            <option value="group_rank" ${S.week.sort.key === 'group_rank' ? 'selected' : ''}>ترتيب المجموعة</option>
            <option value="shortfall_pct" ${S.week.sort.key === 'shortfall_pct' ? 'selected' : ''}>الأقل التزامًا (التقصير)</option>
            <option value="commitment_pct" ${S.week.sort.key === 'commitment_pct' ? 'selected' : ''}>نسبة الالتزام</option>
            <option value="name" ${S.week.sort.key === 'name' ? 'selected' : ''}>الاسم</option>
          </select>
        </div>
      </div>
      <div class="report-cards" id="rep-cards"></div>
      <div class="table-wrap"><table class="rep" id="rep-table"></table></div>
      <div class="scroll-hint">اسحب الجدول يمين وشمال تشوف باقي أيام الأسبوع</div>
    </div>`;

  shell(body);
  fillReportTable();
}

function sortedRows() {
  const d = S.week.data;
  if (!d) return [];
  const rows = d.rows.slice();
  const { key, dir } = S.week.sort;
  const sign = dir === 'asc' ? 1 : -1;
  rows.sort((a, b) => {
    let av, bv;
    if (key.startsWith('d')) {
      const i = Number(key.slice(1));
      av = a.hours[i];
      bv = b.hours[i];
    } else if (key === 'name') {
      return sign * a.name.localeCompare(b.name, 'ar');
    } else {
      av = a[key];
      bv = b[key];
    }
    if (av === bv) return a.name.localeCompare(b.name, 'ar');
    return sign * ((av > bv) - (av < bv));
  });
  return rows;
}

function fillReportTable() {
  const d = S.week.data;
  const table = document.getElementById('rep-table');
  if (!d || !table) return;
  const showGroup = d.can_filter_group || d.groups.length > 1;
  const { key, dir } = S.week.sort;
  const target = S.config.targetStudy || 6;
  const rows = sortedRows();

  const th = (k, label, extra) =>
    `<th class="sortable ${key === k ? 'active' : ''} ${extra || ''}" data-act="sort" data-key="${k}">${label}${
      key === k ? `<span class="arrow">${dir === 'asc' ? '▲' : '▼'}</span>` : ''
    }</th>`;

  let html = `<thead><tr>
    <th style="width:34px">#</th>
    ${th('name', 'الطالب', 'name')}
    ${showGroup ? '<th>المجموعة</th>' : ''}
    ${d.days.map((day, i) => th('d' + i, `${day.label}<br><span style="font-weight:600;opacity:.7">${day.short}</span>`)).join('')}
    ${th('total_hours', 'الإجمالي')}
    ${th('avg_hours', 'المتوسط')}
    ${th('points', 'النقاط')}
    ${th('delta_points', d.partial ? `فرق النقاط<br><span style="font-weight:600;opacity:.7">نفس ${num(d.elapsed_days)} أيام</span>` : 'فرق النقاط')}
    ${th('group_rank', 'ترتيب المجموعة')}
  </tr></thead><tbody>`;

  if (!rows.length) {
    html += `<tr><td colspan="14" class="empty">مفيش بيانات في الأسبوع ده</td></tr>`;
  }
  rows.forEach((r, i) => {
    const days = r.hours
      .map((h) => {
        if (!h) return '<td class="h0">·</td>';
        return `<td class="${h < target ? 'low' : ''}">${num(h)}</td>`;
      })
      .join('');
    const delta =
      r.delta_points > 0
        ? `<span class="delta up">▲ ${num(r.delta_points)}</span>`
        : r.delta_points < 0
        ? `<span class="delta down">▼ ${num(Math.abs(r.delta_points))}</span>`
        : '<span class="delta flat">—</span>';
    const hoursDelta = r.delta_hours ? `<div style="font-size:10px;color:#8b9484">${r.delta_hours > 0 ? '+' : ''}${num(r.delta_hours)} س</div>` : '';
    html += `<tr>
      <td>${i + 1}</td>
      <td class="name">${esc(r.name)}</td>
      ${showGroup ? `<td>${esc(r.group_name || '')}</td>` : ''}
      ${days}
      <td><b>${num(r.total_hours)}</b></td>
      <td>${num(r.avg_hours)}</td>
      <td class="pts">${num(r.points)}</td>
      <td>${delta}${hoursDelta}</td>
      <td><span class="rankbadge ${r.group_rank === 1 ? 'top' : ''}">${r.group_rank}</span></td>
    </tr>`;
  });
  html += `</tbody><tfoot><tr>
    <td></td><td class="name">الإجمالي</td>${showGroup ? '<td></td>' : ''}
    <td colspan="${d.days.length}">${num(d.totals.students)} طالب</td>
    <td>${num(d.totals.total_hours)}</td>
    <td>${num(d.totals.avg_hours)}</td>
    <td>${num(d.totals.points)}</td>
    <td>${d.totals.delta_points > 0 ? '▲ ' + num(d.totals.delta_points) : d.totals.delta_points < 0 ? '▼ ' + num(Math.abs(d.totals.delta_points)) : '—'}</td>
    <td></td>
  </tr></tfoot>`;
  table.innerHTML = html;
  fillReportCards(rows);
}

function fillReportCards(rows) {
  const box = document.getElementById('rep-cards');
  const d = S.week.data;
  if (!box || !d) return;
  const showGroup = d.can_filter_group || d.groups.length > 1;
  const target = S.config.targetStudy || 6;

  if (!rows.length) {
    box.innerHTML = '<div class="empty">مفيش بيانات في الأسبوع ده</div>';
    return;
  }

  box.innerHTML = rows
    .map((r) => {
      const delta =
        r.delta_points > 0
          ? `<b class="delta up">▲ ${num(r.delta_points)}</b>`
          : r.delta_points < 0
          ? `<b class="delta down">▼ ${num(Math.abs(r.delta_points))}</b>`
          : '<b class="delta flat">—</b>';
      const hoursDelta =
        r.delta_hours > 0
          ? `<b class="delta up">+${num(r.delta_hours)} س</b>`
          : r.delta_hours < 0
          ? `<b class="delta down">${num(Math.abs(r.delta_hours))} س ▼</b>`
          : '<b class="delta flat">—</b>';
      const days = r.hours
        .map(
          (h, i) => `<span class="rc-day ${!h ? 'zero' : h < target ? 'low' : ''}">
            <i>${esc(d.days[i].label.replace(/^ال/, '').slice(0, 3))}</i><b>${h ? num(h) : '·'}</b>
          </span>`
        )
        .join('');
      return `<div class="rc">
        <div class="rc-top">
          <span class="rankbadge ${r.group_rank === 1 ? 'top' : ''}" title="ترتيب المجموعة">${r.group_rank}</span>
          <b class="rc-name">${esc(r.name)}</b>
          <span class="rc-delta"><i>فرق النقاط</i>${delta}</span>
        </div>
        ${showGroup ? `<div class="rc-sub">${esc(metaLine([r.group_name, r.grade]))}</div>` : ''}
        <div class="rc-mid">
          <span><i>إجمالي الساعات</i><b>${num(r.total_hours)} س</b></span>
          <span><i>النقاط</i><b>${num(r.points)}</b></span>
          <span><i>المتوسط اليومي</i><b>${num(r.avg_hours)} س</b></span>
          <span><i>فرق الساعات</i>${hoursDelta}</span>
        </div>
        <div class="rc-days">${days}</div>
      </div>`;
    })
    .join('');
}

/* ------------------------------------------------------------------- group */

async function renderGroup() {
  loading('list');
  const d = await api('/api/group');
  S.group.data = d;
  const showGroupCol = d.groups.length > 1;
  const filtered = d.students.filter((s) => S.group.filter === 'all' || String(s.group_id) === String(S.group.filter));
  const target = S.config.targetStudy || 6;

  let body = '';
  if (d.groups.length > 1) {
    body += `<div class="card">${secTitle('المجموعات')}
      ${d.groups.map((g) => `
        <div class="person-row">
          <div class="nm"><b>${esc(g.name)}</b><span>${esc(metaLine([!(g.name || '').includes(g.grade) ? g.grade : null, 'قائدها: ' + (g.leader_name || '—'), studentsCount(g.students)]))}</span></div>
          <div class="val">${num(g.avg_week_points)}<small>متوسط النقاط</small></div>
          <div class="val">${num(g.avg_study_today)}<small>ساعات النهارده</small></div>
        </div>`).join('')}
    </div>`;
  }

  if (SUBJECTS_UI && d.section_missing_count) {
    body += `<div class="banner warn">
      <div class="b-head"><span class="bar"></span>${num(d.section_missing_count)} ${d.section_missing_count === 1 ? 'طالب' : 'طلاب'} من غير شعبة</div>
      <div class="b-body">موادهم ناقصة ومش ظاهرلهم منهجهم كامل. اضغط «تعديل» على الطالب وحدد شعبتة.</div>
    </div>`;
  }

  body += `<div class="card">
    ${secTitle('تفاصيل المجموعة (اليوم)', d.today_label)}
    ${d.groups.length > 1 ? `<div class="field"><label>فلتر المجموعة</label>
      <select class="input" data-act="group-filter">
        <option value="all" ${S.group.filter === 'all' ? 'selected' : ''}>كل المجموعات</option>
        ${d.groups.map((g) => `<option value="${g.id}" ${String(g.id) === String(S.group.filter) ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}
      </select></div>` : ''}
    ${filtered.length ? filtered.map((s) => `
      <div class="person-row">
        <div class="nm">
          <b>${esc(s.name)}</b>${SUBJECTS_UI && s.section_missing ? ' <span class="chip">شعبة ناقصة</span>' : ''}${s.saved_today && s.today_study < target ? ' <span class="chip">تقصير</span>' : ''}
          <span>${esc(metaLine([s.group_name, !(s.group_name || '').includes(s.stage || '\u0000') ? s.stage : null, s.saved_today ? `النهارده ${num(s.today_study)} س / ${num(s.today_points)} نقطة` : 'ما سجلش النهارده']))}</span>
        </div>
        <div class="val">${num(s.week_points)}<small>نقاط الأسبوع</small></div>
        <div class="btn-row acts">
          <button class="btn small outline" data-act="stu-report" data-student="${s.id}">تقرير</button>
          <button class="btn small outline" data-act="open-sheet" data-student="${s.id}">الورقة</button>
          <button class="btn small outline" data-act="open-msg" data-student="${s.id}">رسالة</button>
          ${S.me.role === 'admin' ? `<button class="btn small outline" data-act="stu-edit" data-student="${s.id}">تعديل</button>` : ''}
          ${S.me.role === 'admin' ? `<label class="chk-inline"><input type="checkbox" data-act="toggle-is-student" data-student="${s.id}" ${s.is_student ? 'checked' : ''}> طالب كمان</label>` : ''}
          ${S.me.role === 'leader' ? `<button class="btn small danger" data-act="escalate" data-student="${s.id}">تصعيد</button>` : ''}
        </div>
      </div>`).join('') : '<div class="empty">مفيش طلاب</div>'}
  </div>`;

  const ed = S.group.editing && d.students.find((x) => x.id === Number(S.group.editing));
  if (ed) {
    body += `<div class="card">
      ${secTitle('تعديل بيانات ' + ed.name, 'النظام والصف')}
      <div class="field"><label>الاسم</label><input class="input" id="u-name" value="${esc(ed.name)}"></div>
      <div class="form-grid">
        <div class="field"><label>النظام</label>
          <select class="input" id="u-system">
            ${(S.config.systems || []).map((x) => `<option value="${esc(x)}" ${x === ed.system ? 'selected' : ''}>${esc(x)}</option>`).join('')}
          </select>
        </div>
        <div class="field"><label>الصف</label>
          <select class="input" id="u-stage">
            ${(S.config.grades || []).map((x) => `<option value="${esc(x)}" ${x === ed.stage ? 'selected' : ''}>${esc(x)}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="btn-row end"><button class="btn small" data-act="stu-save" data-student="${ed.id}">حفظ</button>
        <button class="btn small outline" data-act="stu-cancel">إلغاء</button></div>
    </div>`;
  }

  shell(body);
}

/* ------------------------------------------------------------------- codes */

function codeItem(c) {
  return `<div class="code-item">
    <div class="code-line">
      <code>${esc(c.code)}</code>${c.masked ? ' <span class="badge">متمسك</span>' : ''}
      <span class="badge">${esc(c.role_label)}</span>
      ${c.active ? '<span class="badge">شغال</span>' : '<span class="badge off">متوقف</span>'}
      <span class="badge ${c.reusable ? '' : 'one'}">${c.reusable ? 'مستمر' : `مرة واحدة · ${c.uses}/${c.max_uses}`}</span>
    </div>
    <div class="code-sub">${esc(c.person)}${c.group_name ? ' · ' + esc(c.group_name) : ''}${c.created_by_name ? ' · عمله ' + esc(c.created_by_name) : ''}</div>
    <div class="btn-row acts">
      ${c.masked ? '' : `<button class="btn small outline" data-act="copy-code" data-code="${esc(c.code)}">نسخ</button>`}
      <button class="btn small outline" data-act="toggle-code" data-id="${c.id}">${c.active ? 'إيقاف' : 'تشغيل'}</button>
      <button class="btn small danger" data-act="del-code" data-id="${c.id}">حذف</button>
    </div>
  </div>`;
}

/* ------------------------------------------------------------- إدارة المواد */

function subjFilters(d) {
  const sys = S.subj.system;
  const grade = S.subj.grade;
  const secs = (d.sectionsBySystemGrade || {})[sys + '|' + grade] || [];
  if (secs.length && S.subj.section && !secs.includes(S.subj.section)) S.subj.section = secs[0];
  return `<div class="form-grid three">
    <div class="field"><label>النظام</label>
      <select class="input" data-act="subj-system">
        ${(d.systems || []).map((x) => `<option value="${esc(x)}" ${x === sys ? 'selected' : ''}>${esc(x)}</option>`).join('')}
      </select>
    </div>
    <div class="field"><label>الصف</label>
      <select class="input" data-act="subj-grade">
        ${(d.grades || []).map((x) => `<option value="${esc(x)}" ${x === grade ? 'selected' : ''}>${esc(x)}</option>`).join('')}
      </select>
    </div>
    <div class="field"><label>الشعبة</label>
      <select class="input" data-act="subj-section">
        <option value="" ${!S.subj.section ? 'selected' : ''}>كل الشعب</option>
        ${secs.map((x) => `<option value="${esc(x)}" ${x === S.subj.section ? 'selected' : ''}>${esc(x)}</option>`).join('')}
      </select>
    </div>
  </div>`;
}

function subjRow(s) {
  if (S.subj.editing === s.id) {
    return `<div class="srow editing" data-id="${s.id}">
      <div class="field"><label>اسم المادة</label><input class="input" id="e-name-${s.id}" value="${esc(s.name)}"></div>
      <div class="form-grid">
        <div class="field"><label>المستهدف الأسبوعي (دقيقة)</label><input class="input" id="e-target-${s.id}" type="number" min="0" max="3000" step="15" value="${s.weekly_target_minutes}"></div>
        <div class="field"><label>المجموع</label>
          <select class="input" id="e-total-${s.id}">
            <option value="1" ${s.counts_total ? 'selected' : ''}>بتتحسب في المجموع</option>
            <option value="0" ${!s.counts_total ? 'selected' : ''}>خارج المجموع</option>
          </select>
        </div>
      </div>
      <div class="btn-row">
        <button class="btn small" data-act="subj-save" data-id="${s.id}">حفظ</button>
        <button class="btn small outline" data-act="subj-cancel">إلغاء</button>
        <button class="btn small danger push-end" data-act="subj-hide" data-id="${s.id}">${s.active ? 'إخفاء' : 'إرجاع'}</button>
      </div>
    </div>`;
  }
  const tags = [];
  if (s.kind === 'religious') tags.push('حلقة');
  tags.push(s.counts_total ? 'مجموع' : 'خارج المجموع');
  if (s.hidden) tags.push('مخفية');
  if (!s.active) tags.push('موقوفة');
  const target = s.weekly_target_minutes ? `${num(Math.round((s.weekly_target_minutes / 60) * 10) / 10)} س/أسبوع` : 'بدون مستهدف';
  return `<div class="srow ${s.active ? '' : 'off'}">
    <div class="s-main">
      <b>${esc(s.name)}</b>
      <span class="s-meta">${esc(target)}${tags.length ? ' · ' + tags.map(esc).join(' · ') : ''}</span>
    </div>
    ${LEARN_UI ? `<button class="icon-btn tap" data-act="subj-open" data-id="${s.id}" data-name="${esc(s.name)}" aria-label="المنهج">المنهج</button>` : ''}
    <button class="icon-btn tap" data-act="subj-edit" data-id="${s.id}" aria-label="تعديل">تعديل</button>
  </div>`;
}

async function renderSubjects() {
  loading('list');
  const q = new URLSearchParams({ system: S.subj.system, grade: S.subj.grade });
  if (S.subj.section) q.set('section', S.subj.section);
  const d = await api('/api/admin/subjects?' + q.toString());
  S.subj.data = d;

  const list = (d.subjects || []).filter((x) => x.system === S.subj.system);
  const shared = (d.subjects || []).filter((x) => x.system === 'all');
  const active = list.filter((x) => x.active).length;

  let body = `<div class="card">
    ${secTitle('إدارة المواد', `${active} مادة`)}
    ${subjFilters(d)}
    <div class="hint">المواد بتتحدد بالنظام + الصف + الشعبة. أي تعديل هنا بيوصل للطلاب على طول.</div>
  </div>`;

  body += `<div class="card">
    <div class="list-head"><span class="lg-title">${esc(S.subj.system)} · ${esc(S.subj.grade)}${S.subj.section ? ' · ' + esc(S.subj.section) : ''}</span>
      <button class="btn small" data-act="subj-new">＋ مادة</button>
    </div>
    ${S.subj.adding ? `<div class="srow editing">
      <div class="field"><label>اسم المادة الجديدة</label><input class="input" id="n-name" placeholder="مثال: الرياضيات"></div>
      <div class="form-grid">
        <div class="field"><label>المستهدف (دقيقة/أسبوع)</label><input class="input" id="n-target" type="number" min="0" step="15" value="120"></div>
        <div class="field"><label>المجموع</label>
          <select class="input" id="n-total"><option value="1">بتتحسب في المجموع</option><option value="0">خارج المجموع</option></select>
        </div>
      </div>
      <div class="btn-row"><button class="btn small" data-act="subj-create">أضف</button><button class="btn small outline" data-act="subj-cancel">إلغاء</button></div>
    </div>` : ''}
    ${list.length ? list.map(subjRow).join('') : '<div class="empty">مفيش مواد للصف/الشعبة دي — اضغط «＋ مادة» وابدأ.</div>'}
  </div>`;

  body += `<div class="card">
    ${secTitle('مواد الحلقة (لكل الأنظمة)')}
    ${shared.map(subjRow).join('')}
  </div>`;

  shell(body);
}

async function renderCodes() {
  loading('list');
  const d = await api('/api/codes');
  S.codes.data = d;
  const isAdmin = S.me.role === 'admin';

  let body = '';

  if (S.codes.newCode) {
    body += `<div class="banner">
      <div class="b-head"><span class="bar"></span>كود جديد جاهز</div>
      <div class="b-body">
        <div class="big-code">${esc(S.codes.newCode.code)}</div>
        <div style="text-align:center;font-size:13px">لـ ${esc(S.codes.newCode.person)} · ${S.codes.newCode.reusable ? 'كود مستمر' : 'استخدام مرة واحدة'}</div>
      </div>
      <div class="btn-row end" style="margin-top:8px">
        <button class="btn small" data-act="copy-code" data-code="${esc(S.codes.newCode.code)}">انسخ الكود</button>
        <button class="btn small outline" data-act="dismiss-code">تم</button>
      </div>
    </div>`;
  }

  if (d.can_manage_people) {
    body += `<div class="card">
      ${secTitle('إضافة شخص بالاسم')}
      <div class="field"><label>الاسم</label><input class="input" id="p-name" placeholder="مثال: محمد أحمد علي"></div>
      <div class="form-grid">
        <div class="field"><label>الدور</label>
          <select class="input" id="p-role">
            <option value="student">طالب</option>
            <option value="leader">قائد مجموعة</option>
            ${isAdmin ? '<option value="supervisor">مشرف عام</option>' : ''}
          </select>
        </div>
        <div class="field"><label>المجموعة</label>
          <select class="input" id="p-group">
            ${d.groups.map((g) => `<option value="${g.id}">${esc(metaLine([g.name, g.grade]))}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="form-grid">
        <div class="field"><label>الصف</label>
          <select class="input" id="p-stage">
            <option value="">زي المجموعة</option>
            ${(S.config.grades || []).map((g) => `<option value="${esc(g)}">${esc(g)}</option>`).join('')}
          </select>
        </div>
        <div class="field"><label>النظام</label>
          <select class="input" id="p-system">
            <option value="">زي المجموعة</option>
            ${(S.config.systems || []).map((g) => `<option value="${esc(g)}">${esc(g)}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="btn-row end"><button class="btn" data-act="create-person">أضف الشخص واعمل كود</button></div>
    </div>`;
  }

  if (d.people.length) {
    body += `<div class="card">
      ${secTitle('كود لشخص موجود')}
      <div class="field"><label>الشخص</label>
        <select class="input" id="c-user">
          ${d.people.map((p) => `<option value="${p.id}">${esc(p.name)} — ${esc(metaLine([p.role_label, p.group_name]))}</option>`).join('')}
        </select>
      </div>
      <div class="form-grid">
        <div class="field"><label>نوع الكود</label>
          <select class="input" id="c-type">
            <option value="reusable">مستمر (استخدام غير محدود)</option>
            <option value="once">استخدام مرة واحدة</option>
          </select>
        </div>
        <div class="field"><label>كود مخصص (اختياري)</label><input class="input" id="c-custom" placeholder="اتركه فاضي لتوليد كود" style="direction:ltr;text-align:left"></div>
      </div>
      <div class="btn-row end"><button class="btn" data-act="create-code">اعمل الكود</button></div>
      <div class="hint">تقدر تعمل كود لأي حد ما عدا حسابات الأدمن.</div>
    </div>`;
  }

  if (d.can_add_students) {
    body += `<div class="card">
      ${secTitle('إضافة طالب')}
      <div class="field"><label>اسم الطالب</label><input class="input" id="s-name" placeholder="الاسم كامل"></div>
      <div class="form-grid">
        <div class="field"><label>المجموعة</label>
          <select class="input" id="s-group">
            ${d.groups.map((g) => `<option value="${g.id}" ${S.me.group_id && g.id === S.me.group_id ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}
          </select>
        </div>
        <div class="field"><label>الصف</label>
          <select class="input" id="s-stage">
            <option value="">زي المجموعة</option>
            ${(S.config.grades || []).map((g) => `<option value="${esc(g)}">${esc(g)}</option>`).join('')}
          </select>
        </div>
        <div class="field"><label>النظام</label>
          <select class="input" id="s-system">
            <option value="">زي المجموعة</option>
            ${(S.config.systems || []).map((g) => `<option value="${esc(g)}">${esc(g)}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="btn-row end"><button class="btn" data-act="create-student">أضف الطالب واعمل كود</button></div>
    </div>`;
  }

  if (isAdmin) {
    body += `<div class="card">
      ${secTitle('إضافة مجموعة')}
      <div class="form-grid">
        <div class="field"><label>اسم المجموعة</label><input class="input" id="g-name" placeholder="مثال: مجموعة الفرقان"></div>
        <div class="field" style="display:flex;align-items:flex-end"><button class="btn block" data-act="create-group">أضف</button></div>
      </div>
    </div>`;
  }

  body += `<div class="card">
    ${secTitle('الأكواد', `${d.codes.length} كود`)}
    ${(d.codes || []).some((c) => c.masked) ? '<div class="hint">الأكواد اللي عملها غيرك متمسكة (••••). لو محتاج كود لحد، اعمله من فوق — الكود القديم مش هيتعرض عليك.</div>' : ''}
    ${d.codes.length ? d.codes.map(codeItem).join('') : '<div class="empty">مفيش أكواد لسه</div>'}
  </div>`;

  shell(body);
}


/* -------------------------------------------------------------- يوم الطالب */

// حروف علامة الصلاة في الورقة: م = في المسجد، ب = في البيت، X = خرجت عن وقتها
const PRAYER_MARK_ORDER = ['mosque', 'home', 'missed'];
const PRAYER_MARK_LETTER = { mosque: 'م', home: 'ب', missed: 'X' };
const PRAYER_MARK_HINT = { mosque: 'في المسجد', home: 'في البيت', missed: 'خرجت عن وقتها' };

const ICON_GEAR = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2 2 2 0 1 1-4 0 1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 15a2 2 0 1 1 0-4 1.7 1.7 0 0 0 1.5-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 3a2 2 0 1 1 4 0 1.7 1.7 0 0 0 2.9 1.5l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.7 1.7 0 0 0 21 11a2 2 0 1 1 0 4z"/></svg>';
const ICON_MOSQUE = '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><path d="M12 2c2 2.4 3.4 3.6 3.4 5.2 0 1-.5 1.9-1.4 2.4V13h-4V9.6C9.1 9.1 8.6 8.2 8.6 7.2 8.6 5.6 10 4.4 12 2zM4 13h16v7a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-7zm7 2v6h2v-6h-2z"/></svg>';
const ICON_HOME = '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><path d="M12 3l9 8h-3v9h-5v-6h-2v6H6v-9H3z"/></svg>';

function fmtMin(m) {
  const v = Math.max(0, Math.round(Number(m) || 0));
  if (v < 60) return `${v} د`;
  const h = Math.floor(v / 60);
  const r = v % 60;
  return r ? `${h} س ${r} د` : `${h} س`;
}

function clockText(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  const p = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`;
}

function countdownText(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  if (h) return `${h} س ${m} د`;
  if (m) return `${m} دقيقة`;
  return 'أقل من دقيقة';
}

function prayerCard(day, canLog = true) {
  const p = day.prayer;
  const strip = p.times.filter((t) => t.loggable).map((t) => {
    const tag = canLog ? 'button' : 'div';
    const classes = `prayer ${p.current === t.key ? 'now' : ''} ${canLog && t.place ? 'done' : ''}`;
    return `<${tag} class="${classes}"${canLog ? ` data-act="prayer-cycle" data-key="${t.key}"` : ''}>
      <span class="p-label">${esc(t.label)}</span>
      <span class="p-time">${esc(t.time)}</span>
      ${canLog ? `<span class="p-mark">${t.place === 'mosque' ? ICON_MOSQUE : t.place === 'home' ? ICON_HOME : ''}</span>` : ''}
    </${tag}>`;
  }).join('');
  const next = p.next;
  return `<div class="card">
    ${secTitle('مواقيت الصلاة', p.location.city)}
    ${p.calculation ? `<div class="hint">${esc(p.calculation)}</div>` : ''}
    <div class="prayer-strip${canLog ? '' : ' read-only'}">${strip}</div>
    ${next && p.is_today ? `<div class="next-line">باقي على <b>${esc(next.label)}</b> <span id="next-countdown" data-ts="${next.ts}">${countdownText(next.in_ms)}</span></div>` : ''}
    ${canLog ? '<div class="hint">دوس على الصلاة عشان تسجلها: مرة = في المسجد، تاني = في البيت، تالت = مسح.</div>' : ''}
  </div>`;
}

function timerCard(day) {
  const t = day.timer;
  const subjects = day.subjects || [];
  const running = t.running;
  const startMs = running && t.started_at ? Date.parse(t.started_at) : 0;
  return `<div class="card">
    ${secTitle('مؤقّت المذاكرة', `النهارده ${fmtMin(t.minutes_today)}`)}
    <div class="timer-row">
      <div class="timer-clock ${running ? 'live' : ''}" id="timer-clock" data-start="${startMs}">${running ? clockText(Date.now() - startMs) : clockText(0)}</div>
      <div class="timer-btns">
        ${running ? `<button class="btn" data-act="timer-stop">إيقاف وحفظ</button>` : `<button class="btn" data-act="timer-start">ابدأ الجلسة</button>`}
      </div>
    </div>
    ${SUBJECTS_UI && subjects.length ? `<div class="field" style="margin-top:10px"><label>المادة اللي بتذاكرها</label>
      <select class="input" id="timer-subject">
        ${subjects.map((s) => `<option value="${s.id}" ${String(s.id) === String(t.subject_id) ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
      </select>
    </div>` : ''}
    <div class="hint">إجمالي النهارده ${num(t.total_study_hours)} ساعة (مكتوب + مؤقّت). المؤقّت بيتحسب في الورقة لما تحفظ.</div>
  </div>`;
}

function adhkarCard(day) {
  return `<div class="card">
    ${secTitle('الأذكار', day.adhkar.filter((a) => a.done).length + ' من ' + day.adhkar.length)}
    <div class="adhkar-list">
      ${day.adhkar
        .map(
          (a) => `<div class="adhkar-row ${a.done ? 'done' : ''}">
        <button class="adhkar-tap" data-act="adhkar-tap" data-key="${a.key}">
          <span class="a-label">${esc(a.label)}</span>
          <span class="a-count">${num(a.count)}/${num(a.target)}</span>
          <span class="a-plus">+</span>
        </button>
        ${a.count ? `<button class="a-reset" data-act="adhkar-reset" data-key="${a.key}" title="تصفير">↺</button>` : ''}
      </div>`
        )
        .join('')}
    </div>
    <button class="btn small outline zk-open" data-act="open-adhkar">اقرأ الأذكار كاملة</button>
  </div>`;
}

function subjectRow(s) {
  return `<div class="subj">
    <div class="subj-top">
      <b>${esc(s.name)}</b>
      <span><bdi>${num(s.minutes)} / ${num(s.target)}</bdi> · ${s.pct}%</span>
      <button class="subj-add" data-act="subj-add" data-id="${s.id}" title="ضيف 15 دقيقة">+15</button>
    </div>
    <div class="subj-bar"><i style="width:${s.pct}%"></i></div>
  </div>`;
}

function subjectsCard(day, sharedOnly) {
  const rel = day.subjects.filter((s) => s.kind === 'religious');
  const wor = day.subjects.filter((s) => s.kind === 'worldly');
  return `<div class="card">
    ${secTitle('مواد المذاكرة', sharedOnly ? 'المواد المشتركة بس — شعبتك لسه مش متحددة' : 'دقايق الأسبوع / المستهدف')}
    <div class="subj-group">ديني</div>
    ${rel.map(subjectRow).join('')}
    <div class="subj-group">دنيوي</div>
    ${wor.map(subjectRow).join('')}
  </div>`;
}

function reviewCard(day) {
  const items = day.review || [];
  const open = items.filter((i) => i.status === 'open');
  return `<div class="card">
    ${secTitle('محتاج مراجعة', open.length ? `${open.length} بند` : '')}
    ${
      items.length
        ? items
            .map(
              (r) => `<div class="rev-row ${r.status === 'done' ? 'done' : ''}">
        <button class="rev-check" data-act="review-toggle" data-id="${r.id}" data-status="${r.status}">✓</button>
        <div class="rev-t"><b>${esc(r.title)}</b>${SUBJECTS_UI && r.subject_name ? `<span>${esc(r.subject_name)}</span>` : ''}</div>
        <button class="rev-del" data-act="review-del" data-id="${r.id}">×</button>
      </div>`
            )
            .join('')
        : '<div class="empty">مفيش حاجة محتاجة مراجعة</div>'
    }
    <div class="rev-add">
      <input class="input" id="rev-title" placeholder="إيه اللي محتاج مراجعة؟">
      ${SUBJECTS_UI ? `<select class="input" id="rev-subject">
        <option value="">من غير مادة</option>
        ${(day.subjects || []).map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}
      </select>` : ''}
      <button class="btn small" data-act="review-add">أضف</button>
    </div>
  </div>`;
}

function daySections(day) {
  if (!day) return '';
  const sharedOnly = !!(S.home && S.home.context_notice && S.home.context_notice.kind === 'section_missing');
  return prayerCard(day) + timerCard(day) + adhkarCard(day) + (SUBJECTS_UI ? subjectsCard(day, sharedOnly) : '') + reviewCard(day);
}

function startTicker() {
  if (S.tick) clearInterval(S.tick);
  const clock = document.getElementById('timer-clock');
  const next = document.getElementById('next-countdown');
  if (!clock && !next) return;
  S.tick = setInterval(() => {
    const c = document.getElementById('timer-clock');
    if (c) {
      const start = Number(c.dataset.start) || 0;
      if (start) c.textContent = clockText(Date.now() - start);
    }
    const n = document.getElementById('next-countdown');
    if (n) {
      const ts = Number(n.dataset.ts);
      if (ts) n.textContent = countdownText(ts - Date.now());
    }
  }, 1000);
}

/* ---------------------------------------------------------------- إعدادات */

/* --------------------------------------------------------------- تنبيهات */

function urlB64ToUint8Array(base64) {
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function pushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

/* حالة التنبيهات على الجهاز ده + نص صريح عن حدود كل نظام */
async function pushCard() {
  const isAdmin = S.me && S.me.role === 'admin';
  let key = null;
  try {
    key = await api('/api/push/key');
  } catch (_) {
    key = null;
  }

  let note = '';
  let action = '';
  const ios = isIOS();
  const installed = isStandalone();

  if (!pushSupported()) {
    note = ios && !installed
      ? 'على الآيفون: التنبيهات بتشتغل بس بعد ما تضيف التطبيق للشاشة الرئيسية (زرار المشاركة ← «إضافة إلى الشاشة الرئيسية»)، وبعد كده افتحه من الأيقونة وشغّل التنبيهات من هنا. لازم كمان iOS 16.4 أو أحدث.'
      : 'المتصفح ده مش بيدعم تنبيهات الويب.';
  } else if (Notification.permission === 'denied') {
    note = 'التنبيهات مقفولة من إعدادات المتصفح. افتحها من إعدادات الموقع في المتصفح، وبعدها شغّلها من هنا.';
  } else if (key && key.subscribed) {
    note = 'التنبيهات شغالة على الجهاز ده.';
    action = `<button class="btn small outline" data-act="push-test">جرّب التنبيه</button>
      <button class="btn small outline" data-act="push-off">اقفل التنبيهات</button>`;
  } else {
    note = 'التنبيهات مش مفعّلة على الجهاز ده.';
    action = `<button class="btn small" data-act="push-on">شغّل التنبيهات</button>`;
  }

  return `<div class="card">
    ${secTitle('تنبيهات الفجر والعشاء')}
    <p class="hint">مع الفجر: ذكر وأذكار الصباح وجملة تحفيز. ومع العشاء: تذكير لو ورقة النهارده لسه فاضية — ولو مسجلها مفيش تنبيه.</p>
    <div class="kv"><span>الجهاز ده</span><b>${esc(pushSupported() ? 'مدعوم' : 'مش مدعوم')}</b></div>
    <p class="hint" id="push-state">${esc(note)}</p>
    <div class="btn-row end">${action}</div>
    <div class="hint">المواقيت بتتحسب من موقعك في الإعدادات فوق، ولو مش محدد فبمواقيت القاهرة. التنبيه بيوصل والتطبيق مقفول كمان (أندرويد، وأيفون بعد الإضافة للشاشة الرئيسية).</div>
    ${isAdmin ? `<div class="hint" id="cron-line">الكرون: <bdi id="cron-token">…</bdi></div>` : ''}
  </div>`;
}

async function enablePush() {
  if (!pushSupported()) return;
  try {
    const key = (await api('/api/push/key')).public_key;
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') {
      toast('لازم تسمح بالتنبيهات من المتصفح.');
      return renderSettings();
    }
    const reg = await navigator.serviceWorker.ready;
    const existing = await reg.pushManager.getSubscription();
    const sub = existing || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8Array(key) }));
    await api('/api/push/subscribe', { body: { subscription: sub.toJSON() } });
    toast('التنبيهات اتشغلت.');
  } catch (e) {
    toast(e.message || 'مش عارفين نشغّل التنبيهات على الجهاز ده.');
  }
  return renderSettings();
}

async function disablePush() {
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      await api('/api/push/unsubscribe', { body: { endpoint: sub.endpoint } });
      await sub.unsubscribe();
    }
    toast('التنبيهات اتقفلت.');
  } catch (e) {
    toast(e.message || 'حصل خطأ.');
  }
  return renderSettings();
}

async function testPush() {
  try {
    const r = await api('/api/push/test', { body: {} });
    toast(r.delivered ? `اتبعت لـ ${r.delivered} جهاز.` : 'التنبيه اتبعت بس مش وصل — شوف إعدادات المتصفح.');
  } catch (e) {
    toast(e.message || 'مش عارفين نبعت تنبيه تجريبي.');
  }
}

async function renderSettings() {
  loading('list');
  const s = await api('/api/settings');
  const isDark = document.documentElement.dataset.theme === 'dark';
  const body = `
    <div class="card">
      ${secTitle('المظهر')}
      <div class="theme-row">
        <button class="theme-opt ${!isDark ? 'active' : ''}" data-act="set-theme" data-theme="light">
          <span class="swatch light"></span> فاتح (زي شاشات المعهد)
        </button>
        <button class="theme-opt ${isDark ? 'active' : ''}" data-act="set-theme" data-theme="dark">
          <span class="swatch dark"></span> ليلي
        </button>
      </div>
    </div>

    <div class="card">
      ${secTitle('موقعك لمواقيت الصلاة', s.lat != null && s.lng != null ? (s.city || 'موقعك') : s.default_location.city)}
      <div class="field"><label>المدينة (للاسم بس)</label>
        <input class="input" id="loc-city" value="${esc(s.city || '')}" placeholder="مثال: شبرا الخيمة">
      </div>
      <div class="form-grid">
        <div class="field"><label>خط العرض</label><input class="input" id="loc-lat" value="${s.lat != null ? s.lat : ''}" placeholder="${s.default_location.lat}" inputmode="decimal"></div>
        <div class="field"><label>خط الطول</label><input class="input" id="loc-lng" value="${s.lng != null ? s.lng : ''}" placeholder="${s.default_location.lng}" inputmode="decimal"></div>
      </div>
      <div class="btn-row end">
        <button class="btn small outline" data-act="locate">استخدم موقعي الحالي</button>
        <button class="btn small" data-act="save-location">حفظ</button>
      </div>
      <div class="hint">لو مفيش إحداثيات محفوظة، المواقيت المعروضة بتتحسب على ${esc(s.default_location.city)}. ده مش بيغيّر توقيت التنبيهات.</div>
    </div>

    ${await pushCard()}

    <div class="card">
      ${secTitle('حسابك')}
      <div class="kv"><span>الاسم</span><b>${esc(S.me.name)}</b></div>
      <div class="kv"><span>الدور</span><b>${esc(S.me.role_label)}</b></div>
      ${S.me.group_name ? `<div class="kv"><span>المجموعة</span><b>${esc(S.me.group_name)}</b></div>` : ''}
      <div class="btn-row end" style="margin-top:10px"><button class="btn small outline" data-act="logout">خروج</button></div>
    </div>`;

  shell(body);

  // الأدمن بس: توكن الكرون الخارجي (GitHub Actions) وحالة آخر إرسال
  if (S.me && S.me.role === 'admin') {
    const el = document.getElementById('cron-token');
    if (el) {
      try {
        const st = await api('/api/admin/notify');
        el.textContent = st.token;
        el.title = `آخر تشغيل: ${st.watermark || '—'} · أجهزة مسجّلة: ${st.subscriptions}`;
      } catch (_) {
        el.textContent = '—';
      }
    }
  }
}

async function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem('theme', theme);
  } catch (_) {}
  await api('/api/settings', { body: { theme } }).catch(() => {});
  if (S.view === 'settings') renderSettings();
  else toast(theme === 'dark' ? 'المظهر الليلي اتفعّل' : 'رجعنا للمظهر الفاتح');
}

/* ---------------------------------------------------------------- actions */

function bootView() {
  try {
    const v = new URLSearchParams(location.search).get('view');
    if (v) { history.replaceState(null, '', location.pathname); return v; }
  } catch (_) {}
  return null;
}

function kindFor(view) {
  if (view === 'sheet') return 'sheet';
  if (view === 'home') return 'home';
  return 'list';
}

async function go(view, opts) {
  const fromHistory = !!(opts && opts.fromHistory);
  const sameView = S.view === view && !fromHistory;
  S.view = view;
  if (!fromHistory) {
    // كل انتقال بيسجل خطوة في تاريخ المتصفح، فزر الرجوع (وأندرويد)
    // بيرجع للشاشة اللي قبلها بدل ما يقفل التطبيق.
    // أول شاشة بعد الدخول بتستبدل الحالة بدل ما تضيف خطوة.
    try {
      if (opts && opts.replace) {
        history.replaceState(navSnapshot(), '', '#' + view);
      } else {
        history.pushState(navSnapshot(), '', '#' + view);
        navDepth++;
      }
    } catch (_) {}
  }
  // الهيكل بيظهر لحظة اللمس، مش بعد ما الطلب يبدأ
  if (S.me) loading(kindFor(view));
  try {
    if (view === 'home') await renderHome();
    else if (view === 'adhkar') renderAdhkar();
    else if (view === 'lecture') await renderLecture();
    else if (view === 'sheet') await renderSheet();
    else if (view === 'messages') await renderMessages();
    else if (view === 'report') await renderReport();
    else if (view === 'group') await renderGroup();
    else if (view === 'codes') await renderCodes();
    else if (view === 'subjects') await renderSubjects();
    else if (view === 'curriculum') await renderCurriculum();
    else if (view === 'exams') await renderExams();
    else if (view === 'attempt') await renderAttempt();
    else if (view === 'subject') await renderSubjectDetail();
    else if (view === 'student') await renderStudentReport();
    else if (view === 'settings') await renderSettings();
  } catch (e) {
    if (e.status === 401) return;
    if (!e.status) {
      shell(`<div class="banner warn">
        <div class="b-head"><span class="bar"></span>مفيش نت</div>
        <div class="b-body">الشاشة دي محتاجة نت. ورقة المتابعة بتفتح وبتتسجل من غير نت.</div>
        <div class="btn-row end">
          <button class="btn small" data-act="go" data-view="sheet">افتح الورقة</button>
          <button class="btn small outline" data-act="retry-view">جرب تاني</button>
        </div>
      </div>`);
      return;
    }
    shell(`<div class="card"><div class="empty">${esc(e.message)}</div></div>`);
  }
}

async function cyclePrayer(key) {
  const day = (S.home && S.home.student && S.home.student.day) || null;
  const cur = day ? (day.prayer.times.find((t) => t.key === key) || {}).place : null;
  const nextPlace = !cur ? 'mosque' : cur === 'mosque' ? 'home' : null;
  const r = await api('/api/prayer', { body: { prayer: key, place: nextPlace } });
  if (S.home && S.home.student) S.home.student.day = r.day;
  toast(nextPlace === 'mosque' ? 'اتسجلت في المسجد ✓' : nextPlace === 'home' ? 'اتسجلت في البيت ✓' : 'اتمسحت');
  return renderHome();
}

async function tapAdhkar(key) {
  const r = await api('/api/adhkar', { body: { adhkar: key } });
  const day = S.home && S.home.student ? S.home.student.day : null;
  if (day) {
    const item = day.adhkar.find((a) => a.key === key);
    if (item) {
      item.count = r.count;
      item.done = r.done;
    }
    const card = document.querySelector('.adhkar-list');
    if (card) {
      // تحديث سريع في المكان من غير ما نعمل رندر كامل (عشان الضغط يبقى سلس)
      const rows = card.querySelectorAll('.adhkar-row');
      const idx = day.adhkar.findIndex((a) => a.key === key);
      const row = rows[idx];
      if (row) {
        row.classList.toggle('done', r.done);
        const cnt = row.querySelector('.a-count');
        if (cnt) cnt.textContent = `${r.count}/${r.target}`;
      }
      if (r.done) toast('خلصت الورد ✓');
      return;
    }
  }
  return renderHome();
}

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    toast('اتنسخ ✓');
  } catch (_) {
    toast('انسخه بإيدك: ' + text, true);
  }
}

async function onClick(e) {
  const el = e.target.closest('[data-act]');
  if (!el || el.tagName === 'A') return;
  const act = el.dataset.act;

  try {
    if (act === 'logout') {
      await api('/api/logout', { method: 'POST' });
      S.me = null;
      S.sheet = { date: null, studentId: null };
      renderLogin();
      return;
    }
    if (act === 'go') return go(el.dataset.view);
    if (act === 'subj-system') { S.subj.system = el.value; S.subj.editing = null; S.subj.adding = false; return renderSubjects(); }
    if (act === 'subj-grade') { S.subj.grade = el.value; S.subj.editing = null; S.subj.adding = false; return renderSubjects(); }
    if (act === 'subj-section') { S.subj.section = el.value; S.subj.editing = null; S.subj.adding = false; return renderSubjects(); }
    if (act === 'subj-edit') { S.subj.editing = Number(el.dataset.id); S.subj.adding = false; return renderSubjects(); }
    if (act === 'subj-cancel') { S.subj.editing = null; S.subj.adding = false; return renderSubjects(); }
    if (act === 'subj-new') { S.subj.adding = true; S.subj.editing = null; return renderSubjects(); }
    if (act === 'subj-create') {
      const name = document.getElementById('n-name').value.trim();
      if (name.length < 2) return toast('اكتب اسم المادة');
      await api('/api/admin/subjects', { body: {
        name,
        system: S.subj.system,
        grade: S.subj.grade,
        section: S.subj.section || null,
        weekly_target_minutes: Number(document.getElementById('n-target').value) || 0,
        counts_total: document.getElementById('n-total').value === '1',
      } });
      S.subj.adding = false;
      toast('اتضافت ✓');
      return renderSubjects();
    }
    if (act === 'subj-save') {
      const id = Number(el.dataset.id);
      const name = document.getElementById('e-name-' + id).value.trim();
      if (name.length < 2) return toast('اكتب اسم المادة');
      await api('/api/admin/subjects/' + id, { method: 'PATCH', body: {
        name,
        weekly_target_minutes: Number(document.getElementById('e-target-' + id).value) || 0,
        counts_total: document.getElementById('e-total-' + id).value === '1',
      } });
      S.subj.editing = null;
      toast('اتحفظت ✓');
      return renderSubjects();
    }
    if (act === 'subj-hide') {
      const id = Number(el.dataset.id);
      const cur = (S.subj.data.subjects || []).find((x) => x.id === id);
      await api('/api/admin/subjects/' + id, { method: 'PATCH', body: { active: !cur.active } });
      S.subj.editing = null;
      return renderSubjects();
    }
    if (act === 'week-system') { S.week.system = el.value; return renderReport(); }
    if (act === 'stu-edit') { S.group.editing = Number(el.dataset.student); return renderGroup(); }
    if (act === 'retry-online') { location.reload(); return; }
    if (act === 'install-app') {
      if (!deferredInstall) return;
      deferredInstall.prompt();
      const choice = await deferredInstall.userChoice.catch(() => null);
      deferredInstall = null;
      if (choice && choice.outcome === 'accepted') {
        toast('اتثبّت ✓');
        return renderHome();
      }
      return;
    }
    if (act === 'install-dismiss') {
      try { localStorage.setItem('install_dismissed', '1'); } catch (_) {}
      return renderHome();
    }
    if (act === 'stu-report') { S.sr.id = Number(el.dataset.student); S.sr.offset = 0; return go('student'); }
    if (act === 'sr-prev-student') { S.sr.id = Number(el.dataset.id); S.sr.offset = 0; return renderStudentReport(); }
    if (act === 'sr-next-student') { S.sr.id = Number(el.dataset.id); S.sr.offset = 0; return renderStudentReport(); }
    if (act === 'sr-week-prev') { S.sr.offset -= 1; return renderStudentReport(); }
    if (act === 'sr-week-next') { if (S.sr.offset < 0) S.sr.offset += 1; return renderStudentReport(); }
    if (act === 'sr-week-now') { S.sr.offset = 0; return renderStudentReport(); }
    if (act === 'stu-cancel') { S.group.editing = null; return renderGroup(); }
    if (act === 'stu-save') {
      const id = Number(el.dataset.student);
      const body = {
        name: document.getElementById('u-name').value.trim(),
        system: document.getElementById('u-system').value,
        stage: document.getElementById('u-stage').value,
      };
      const r = await api('/api/users/' + id, { method: 'PATCH', body });
      const ch = r.subjects_changed || {};
      S.group.editing = null;
      toast('اتحفظ ✓');
      return renderGroup();
    }
    if (act === 'lecture-save') {
      const ta = document.getElementById('lecture-body');
      const anon = document.getElementById('lecture-anon');
      const body = ta ? ta.value : '';
      S.lecture.draft = body;
      S.lecture.anonymous = !!(anon && anon.checked);
      await api('/api/lecture', { body: { body, anonymous: S.lecture.anonymous } });
      S.lecture.editing = false;
      S.lecture.draft = '';
      S.lecture.anonymous = false;
      toast('اتحفظ ✓');
      return renderHome();
    }
    if (act === 'lecture-edit') {
      const L = S.home && S.home.lecture;
      S.lecture.editing = true;
      S.lecture.draft = (L && L.entry && L.entry.body) || '';
      S.lecture.anonymous = !!(L && L.entry && L.entry.anonymous);
      return renderHome();
    }
    if (act === 'lecture-cancel') {
      S.lecture.editing = false;
      S.lecture.draft = '';
      S.lecture.anonymous = false;
      return renderHome();
    }
    if (act === 'lecture-hide') {
      if (!confirm('تخفي المداخلة؟ مش هتتمسح، هتختفي من القائمة وبس.')) return;
      await api('/api/lecture/' + el.dataset.id + '/hide', { body: {} });
      toast('اتخفت');
      return renderLecture();
    }
    if (act === 'lecture-week') {
      S.lecture.week = el.dataset.week;
      return renderLecture();
    }
    if (act === 'open-adhkar') { S.adhkar.tab = 'morning'; return go('adhkar'); }
    if (act === 'zk-tab') {
      S.adhkar.tab = el.dataset.tab === 'evening' ? 'evening' : 'morning';
      return renderAdhkar();
    }
    if (act === 'nav-back') {
      if (navDepth > 0) history.back();
      return;
    }
    if (act === 'retry-view') return go(S.view);
    if (act === 'conflict-mine') {
      queuePatch(el.dataset.id, { state: 'pending', force: true, baseRev: null });
      await syncQueue();
      return renderSheet();
    }
    if (act === 'conflict-theirs') {
      queueRemove(el.dataset.id);
      return renderSheet();
    }
    if (act === 'push-on') return enablePush();
    if (act === 'push-off') return disablePush();
    if (act === 'push-test') return testPush();
    if (act === 'daily-refresh') {
      const day = dailyToday();
      const next = dailyOffset(day) + 1;
      try {
        localStorage.setItem('daily_off', JSON.stringify({ day, n: next }));
      } catch (_) {}
      const card = document.getElementById('daily-card');
      if (card) card.outerHTML = dailyCard();
      return;
    }
    if (act === 'salah-mark') {
      const row = el.closest('.salah-row');
      const box = row.querySelector('input[data-key]');
      const want = el.dataset.mark;
      const cur = row.dataset.mark || '';
      // نفس الحرف تاني = مسح العلامة
      const next = cur === want ? '' : want;
      row.dataset.mark = next;
      box.checked = next === 'mosque';
      row.querySelectorAll('.salah-choice').forEach((b) => {
        const on = b.dataset.mark === next;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
      });
      row.classList.toggle('done', next === 'mosque');
      row.classList.toggle('home', next === 'home');
      row.classList.toggle('missed', next === 'missed');
      updatePreview();
      updateSalahSummary();
      return;
    }
    if (act === 'save-sheet') return saveSheet(el);
    if (act === 'delete-sheet') return deleteSheet(el);
    if (act === 'send-msg') return sendMessage(el);
    if (act === 'read-msg') {
      await api('/api/messages/read', { body: { ids: [Number(el.dataset.id)] } });
      return renderHome();
    }
    if (act === 'my-sheet') {
      S.sheet.studentId = S.me.id;
      S.sheet.date = null;
      return go('sheet');
    }
    if (act === 'toggle-is-student') {
      const id = Number(el.dataset.student);
      const on = el.checked;
      el.disabled = true;
      try {
        await api('/api/users/' + id, { method: 'PATCH', body: { is_student: on } });
        toast(on ? 'بقى بيتحسب مع الطلاب ✓' : 'شيلناه من حساب الطلاب ✓');
        await renderGroup();
      } catch (e) {
        toast(e.message, true);
        el.checked = !on;
        el.disabled = false;
      }
      return;
    }
    if (act === 'open-sheet') {
      S.sheet.studentId = Number(el.dataset.student);
      S.sheet.date = null;
      return go('sheet');
    }
    if (act === 'open-msg') {
      S.msg.to = String(el.dataset.student);
      return go('messages');
    }
    if (act === 'escalate') {
      const st = (S.group.data.students || []).find((s) => String(s.id) === String(el.dataset.student));
      const sup = (S.group.data.people || []).find((p) => p.role === 'supervisor');
      if (!sup) return toast('مفيش مشرف عام مسجل.', true);
      S.msg.to = String(sup.id);
      S.msg.draft = `المشرف العام، الطالب ${st ? st.name : ''} عنده تقصير الأسبوع ده: نقاط ${st ? num(st.week_points) : ''} ومذاكرة ${st ? num(st.week_hours) : ''} ساعة. محتاج متابعة من حضرتك.`;
      return go('messages');
    }
    if (act === 'week-prev') {
      S.week.offset -= 1;
      return renderReport();
    }
    if (act === 'week-next') {
      if (S.week.offset < 0) S.week.offset += 1;
      return renderReport();
    }
    if (act === 'week-now') {
      S.week.offset = 0;
      return renderReport();
    }
    if (act === 'sort') {
      const k = el.dataset.key;
      if (S.week.sort.key === k) S.week.sort.dir = S.week.sort.dir === 'asc' ? 'desc' : 'asc';
      else S.week.sort = { key: k, dir: k === 'name' ? 'asc' : 'desc' };
      return fillReportTable();
    }
    if (act === 'copy-code') return copyText(el.dataset.code);
    if (act === 'dismiss-code') {
      S.codes.newCode = null;
      return renderCodes();
    }
    if (act === 'create-code') {
      const userId = Number(document.getElementById('c-user').value);
      const reusable = document.getElementById('c-type').value === 'reusable';
      const custom = document.getElementById('c-custom').value.trim();
      el.disabled = true;
      const r = await api('/api/codes', { body: { user_id: userId, reusable, code: custom || undefined } });
      S.codes.newCode = { code: r.code, person: r.person, reusable: r.reusable };
      toast('اتعمل الكود ✓');
      return renderCodes();
    }
    if (act === 'create-person') {
      const name = document.getElementById('p-name').value.trim();
      const role = document.getElementById('p-role').value;
      const group_id = Number(document.getElementById('p-group').value) || null;
      const stage = document.getElementById('p-stage').value.trim();
      const system = (document.getElementById('p-system') || {}).value || '';
      if (name.length < 3) return toast('اكتب الاسم كامل.', true);
      el.disabled = true;
      const r = await api('/api/people', { body: { name, role, group_id, stage, system } });
      S.codes.newCode = r.code ? { code: r.code, person: r.person.name, reusable: true } : null;
      toast(`اتضاف ${r.person.name} ✓`);
      return renderCodes();
    }
    if (act === 'create-student') {
      const name = document.getElementById('s-name').value.trim();
      const group_id = Number(document.getElementById('s-group').value);
      const stage = document.getElementById('s-stage').value.trim();
      if (name.length < 3) return toast('اكتب اسم الطالب كامل.', true);
      el.disabled = true;
      const system = (document.getElementById('s-system') || {}).value || '';
      const grp = (S.codes.data && S.codes.data.groups || []).find((g) => String(g.id) === String(group_id));
      if (grp && SUBJECTS_UI) {
        const sys = system || grp.system || 'عام';
        const gr = stage || grp.grade || '';
        const secs = (S.config.sectionsBySystemGrade || {})[sys + '|' + gr] || [];
        const sec = grp.section || '';
        if (secs.length && !sec) return toast(`الصف ده فيه شعب (${secs.join(' · ')}) — لازم تحدد شعبة الطالب من شاشة المجموعة.`, true);
      }
      const r = await api('/api/students', { body: { name, group_id, stage, system } });
      S.codes.newCode = { code: r.code, person: r.student.name, reusable: r.reusable };
      toast('اتضاف الطالب ✓');
      return renderCodes();
    }
    if (act === 'create-group') {
      const name = document.getElementById('g-name').value.trim();
      if (name.length < 2) return toast('اكتب اسم المجموعة.', true);
      el.disabled = true;
      await api('/api/groups', { body: { name } });
      toast('اتضافت المجموعة ✓');
      return renderCodes();
    }
    if (act === 'toggle-code') {
      await api('/api/codes/' + el.dataset.id + '/toggle', { method: 'POST' });
      return renderCodes();
    }
    if (act === 'set-theme') return setTheme(el.dataset.theme);
    if (act === 'prayer-cycle') return cyclePrayer(el.dataset.key);
    if (act === 'timer-start') {
      const sel = document.getElementById('timer-subject');
      const r = await api('/api/timer/start', { body: { subject_id: sel ? Number(sel.value) : null } });
      toast(r.already ? 'المؤقّت شغال بالفعل' : 'ابدأنا الجلسة، ربنا يوفقك');
      return renderHome();
    }
    if (act === 'timer-stop') {
      const r = await api('/api/timer/stop', { body: {} });
      toast(`تم حفظ ${fmtMin(r.minutes)} مذاكرة ✓`);
      return renderHome();
    }
    if (act === 'adhkar-tap') return tapAdhkar(el.dataset.key);
    if (act === 'adhkar-reset') {
      await api('/api/adhkar', { body: { adhkar: el.dataset.key, count: 0 } });
      return renderHome();
    }
    if (act === 'subj-add') {
      const r = await api('/api/subjects/' + el.dataset.id + '/minutes', { body: { minutes: 15 } });
      toast('اتضاف 15 دقيقة ✓');
      return renderHome();
    }
    if (act === 'review-add') {
      const title = (document.getElementById('rev-title').value || '').trim();
      const subjEl = document.getElementById('rev-subject');
      const subj = subjEl ? subjEl.value : '';
      if (title.length < 2) return toast('اكتب اسم الحاجة الأول.', true);
      await api('/api/review', { body: { title, subject_id: subj ? Number(subj) : null } });
      toast('اتضافت للمراجعة ✓');
      return renderHome();
    }
    if (act === 'review-toggle') {
      const next = el.dataset.status === 'done' ? 'open' : 'done';
      await api('/api/review/' + el.dataset.id, { method: 'PATCH', body: { status: next } });
      return renderHome();
    }
    if (act === 'review-del') {
      await api('/api/review/' + el.dataset.id, { method: 'DELETE' });
      return renderHome();
    }
    if (act === 'locate') {
      if (!navigator.geolocation) return toast('جهازك مش بيدعم تحديد الموقع.', true);
      toast('بنجيب موقعك…');
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          const lat = Number(pos.coords.latitude.toFixed(4));
          const lng = Number(pos.coords.longitude.toFixed(4));
          await api('/api/settings', { body: { lat, lng, city: 'موقعي' } });
          toast('اتحدد موقعك ✓');
          renderSettings();
        },
        () => toast('مقدرناش نجيب الموقع، اكتب الإحداثيات بإيدك.', true),
        { timeout: 10000 }
      );
      return;
    }
    if (act === 'save-location') {
      const city = (document.getElementById('loc-city').value || '').trim();
      const lat = document.getElementById('loc-lat').value.trim();
      const lng = document.getElementById('loc-lng').value.trim();
      await api('/api/settings', { body: { lat: lat || null, lng: lng || null, city: city || null } });
      toast('اتحفظ ✓');
      return renderSettings();
    }
    if (act === 'del-code') {
      if (!confirm('تحذف الكود ده؟')) return;
      await api('/api/codes/' + el.dataset.id, { method: 'DELETE' });
      toast('اتحذف');
      return renderCodes();
    }
  } catch (ex) {
    toast(ex.message, true);
    el.disabled = false;
  }
}

function onChange(e) {
  const t = e.target;
  if (t.matches('input[data-key]') || t.id === 'study' || t.id === 'sleep') updatePreview();
  if (t.dataset.act === 'sheet-day') {
    const v = t.value;
    if (v === '__pick') {
      const wrap = document.getElementById('date-pick-wrap');
      if (wrap) wrap.style.display = '';
      const pick = document.getElementById('date-pick');
      if (pick) pick.focus();
      return;
    }
    if (v === '__yesterday') {
      const y = new Intl.DateTimeFormat('en-CA', { timeZone: S.config.timezone }).format(new Date(Date.now() - 86400000));
      S.sheet.date = y;
    } else {
      S.sheet.date = v;
    }
    return renderSheet();
  }
  if (t.dataset.act === 'sheet-student') {
    S.sheet.studentId = Number(t.value);
    return renderSheet();
  }
  if (t.dataset.act === 'msg-to') {
    S.msg.to = t.value;
  }
  if (t.dataset.act === 'week-group') {
    S.week.group = t.value;
    return renderReport();
  }
  if (t.dataset.act === 'week-grade') {
    S.week.grade = t.value;
    S.week.group = 'all';
    return renderReport();
  }
  if (t.dataset.act === 'rc-sort') {
    const k = t.value;
    S.week.sort = { key: k, dir: k === 'name' || k === 'group_rank' ? 'asc' : 'desc' };
    return fillReportTable();
  }
  if (t.dataset.act === 'group-filter') {
    S.group.filter = t.value;
    return renderGroup();
  }
}

function onInput(e) {
  if (e.target.id === 'study' || e.target.id === 'sleep') updatePreview();
}

/* ------------------------------------------- تقرير الطالب الأسبوعي */

function pctBand(p) {
  return p >= 80 ? 'pass' : p >= 50 ? 'warn' : 'short';
}

function deltaText(v, unit) {
  const n = Number(v) || 0;
  if (!n) return 'زي الأسبوع اللي فات';
  return `${n > 0 ? '▲' : '▼'} ${num(Math.abs(n))}${unit || ''}`;
}

async function renderStudentReport() {
  loading('list');
  const d = await api('/api/students/' + S.sr.id + '/weekly?week_offset=' + S.sr.offset);
  S.sr.data = d;
  const t = d.totals;
  const c = d.compare;

  const nav = `<div class="btn-row week-nav">
      <button class="btn small outline" data-act="sr-week-prev">‹ اللي فات</button>
      <button class="btn small outline" data-act="sr-week-next" ${S.sr.offset >= 0 ? 'disabled' : ''}>الجاي ›</button>
      ${S.sr.offset ? '<button class="btn small outline" data-act="sr-week-now">الأسبوع الحالي</button>' : ''}
    </div>`;

  let body = `<div class="card">
    ${secTitle(d.student.name, metaLine([d.student.group_name, d.week_label]))}
    ${nav}
    <div class="stat-row">
      <div class="stat"><b>${num(t.hours)} س</b><small>ساعات الأسبوع</small></div>
      <div class="stat"><b>${num(t.points)}</b><small>نقاط</small></div>
      <div class="stat"><b><bdi>${t.rank ? `${num(t.rank)} من ${num(t.group_size)}` : '—'}</bdi></b><small>ترتيب المجموعة</small></div>
      <div class="stat"><b>${num(t.streak)}</b><small>أيام متواصلة</small></div>
    </div>
    <div class="hint">${d.partial ? `مقارنة بنفس الأيام: ${num(d.elapsed_days)} أيام من الأسبوع ده مقابل نفسها من اللي فات.` : 'أسبوع كامل من السبت للجمعة.'}</div>
  </div>`;

  body += `<div class="card">
    ${secTitle('النِسب', `المتوقع ${num(t.expected_hours)} ساعة`)}
    <div class="pct-grid">
      <div class="pct-box ${pctBand(t.commitment_pct)}">
        <b>${num(t.commitment_pct)}%</b><small>نسبة الالتزام</small>
      </div>
      ${t.shortfall_pct > 0
        ? `<div class="pct-box short"><b>${num(t.shortfall_pct)}%</b><small>نسبة التقصير · ${num(t.shortfall_hours)} ساعة</small></div>`
        : `<div class="pct-box pass"><b>٠</b><small>مفيش تقصير</small></div>`}
      <div class="pct-box neutral">
        <b><bdi>${num(t.saved_days)} من ${num(d.elapsed_days)}</bdi></b><small>أيام مسجّلة</small>
      </div>
    </div>
    <div class="defs">
      <div>• ${esc(d.definitions.commitment)}</div>
      <div>• ${esc(d.definitions.shortfall)}</div>
      <div>• ${esc(d.definitions.progress)}</div>
    </div>
  </div>`;

  body += `<div class="card">
    ${secTitle('اليوم بيوم', 'ساعات · نقاط · صلاة · أذكار · نوم')}
    ${d.days.map((day) => `<div class="day-row ${day.saved ? '' : 'missed'}">
      <div class="day-name"><b>${esc(day.label)}</b><span>${esc(day.short)}</span></div>
      <div class="day-h"><b>${num(day.hours)}</b><small>ساعة</small></div>
      <div class="day-p"><b>${num(day.points)}</b><small>نقطة</small></div>
      <div class="day-flags">
        ${day.saved ? '<span class="tag ok">الورقة ✓</span>' : '<span class="tag off">مفيش ورقة</span>'}
        <span class="tag"><bdi>الصلاة ${num(day.prayers)} من ٥</bdi></span>
        <span class="tag"><bdi>الأذكار ${num(day.adhkar_done)} من ${num(day.adhkar_total)}</bdi></span>
        <span class="tag">نوم ${day.sleep_hours == null ? '—' : num(day.sleep_hours) + ' س'}</span>
      </div>
    </div>`).join('')}
  </div>`;

  body += `<div class="card">
    ${secTitle('مقارنة بنفس الأيام', `${num(c.same_days)} ${c.same_days === 1 ? 'يوم' : 'أيام'} من الأسبوع اللي فات`)}
    <div class="cmp-row"><span>الساعات</span><b>${num(c.prev_hours)} ← ${num(t.hours)}</b><i class="${c.delta_hours >= 0 ? 'up' : 'down'}">${deltaText(c.delta_hours, ' س')}</i></div>
    <div class="cmp-row"><span>النقاط</span><b>${num(c.prev_points)} ← ${num(t.points)}</b><i class="${c.delta_points >= 0 ? 'up' : 'down'}">${deltaText(c.delta_points)}</i></div>
    <div class="cmp-row"><span>نسبة الالتزام</span><b>${num(c.prev_commitment_pct)}% ← ${num(t.commitment_pct)}%</b><i class="${c.delta_commitment >= 0 ? 'up' : 'down'}">${deltaText(c.delta_commitment, ' نقطة')}</i></div>
  </div>`;

  body += `<div class="btn-row stu-nav">
    ${d.nav.prev_id ? `<button class="btn outline" data-act="sr-prev-student" data-id="${d.nav.prev_id}">‹ الطالب اللي فات</button>` : '<span></span>'}
    ${d.nav.next_id ? `<button class="btn outline" data-act="sr-next-student" data-id="${d.nav.next_id}">الطالب اللي بعده ›</button>` : '<span></span>'}
  </div>
  <div class="hint" style="text-align:center">${num(d.nav.index + 1)} من ${num(d.nav.count)} في قايمتك</div>`;

  shell(body);
}

/* -------------------------------------------------------------------- boot */

async function boot() {
  document.addEventListener('click', onClick);
  window.addEventListener('popstate', (e) => {
    navDepth = Math.max(0, navDepth - 1);
    const st = e.state;
    if (!st || !st.view) {
      go('home', { fromHistory: true });
      return;
    }
    navRestore(st);
    go(st.view, { fromHistory: true });
  });
  document.addEventListener('change', onChange);
  document.addEventListener('input', onInput);
  // أول ما النت يرجع، الطابور بيتبعت لوحده
  window.addEventListener('online', () => {
    syncQueue().catch(() => {});
  });
  setInterval(() => {
    if (queuePending().length) syncQueue().catch(() => {});
  }, 20000);
  try {
    const me = await api('/api/me');
    if (!me.user) return renderLogin();
    cacheMe(me);
    S.me = me.user;
    S.config = me.config;
    S.today = me.config.today;
    const stored = (() => {
      try {
        return localStorage.getItem('theme');
      } catch (_) {
        return null;
      }
    })();
    if (stored) document.documentElement.dataset.theme = stored;
    if (me.settings && me.settings.theme) document.documentElement.dataset.theme = me.settings.theme;
    // أول شاشة بتحل مكان الحالة الحالية، فمفيش «رجوع» منها
    navDepth = 0;
    await go(bootView() || 'home', { replace: true });
    syncQueue().catch(() => {});
  } catch (e) {
    // من غير نت: بدل كارت «مفيش نت» اللي ما بيعملش حاجة، بنفتح الورقة من
    // النسخة اللي على الجهاز لو عارفين مين المستخدم
    const cached = readCachedMe();
    if (!navigator.onLine && cached && cached.user) {
      S.me = cached.user;
      S.config = cached.config || S.config;
      S.today = (cached.config && cached.config.today) || dailyToday();
      if (cached.settings && cached.settings.theme) document.documentElement.dataset.theme = cached.settings.theme;
      await go('sheet');
      return;
    }
    if (!navigator.onLine) return renderOffline();
    renderLogin();
  }
}

function renderOffline() {
  document.body.className = 'view-login';
  appEl.innerHTML = `<div class="offline-wrap">
    <img class="logo" src="/logo.svg" alt="">
    <div class="card">
      <div class="inst-head"><span class="bar"></span>مفيش نت</div>
      <div class="inst-body">التطبيق محتاج نت عشان يجيب بياناتك. لو النت رجع، اضغط «جرب تاني».</div>
      <div class="btn-row end"><button class="btn small" data-act="retry-online">جرب تاني</button></div>
    </div>
  </div>`;
}

window.addEventListener('offline', () => {
  if (S.view === 'home') toast('النت قطع — التسجيل محتاج نت');
});

boot();
