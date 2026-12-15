/* --------------------------------------------------- المنهج والأسئلة والامتحانات */

function curTabs() {
  const tabs = [['outline', 'المنهج'], ['questions', 'الأسئلة'], ['exams', 'الامتحانات']];
  return `<div class="seg">${tabs.map(([k, l]) => `<button class="seg-btn ${S.cur.tab === k ? 'active' : ''}" data-act="cur-tab" data-tab="${k}">${l}</button>`).join('')}</div>`;
}

function unitBlock(u, idx, total) {
  const lessons = u.lessons || [];
  if (S.cur.editingUnit === u.id) {
    return `<div class="unit editing">
      <div class="field"><label>اسم الوحدة</label><input class="input" id="eu-${u.id}" value="${esc(u.title)}"></div>
      <div class="btn-row"><button class="btn small" data-act="unit-save" data-id="${u.id}">حفظ</button>
        <button class="btn small outline" data-act="cur-cancel">إلغاء</button>
        <button class="btn small danger push-end" data-act="unit-del" data-id="${u.id}">حذف</button></div>
    </div>`;
  }
  const rows = lessons.map((l, i) => {
    if (S.cur.editingLesson === l.id) {
      return `<div class="lesson editing">
        <div class="field"><label>اسم الدرس</label><input class="input" id="el-${l.id}" value="${esc(l.title)}"></div>
        <div class="btn-row"><button class="btn small" data-act="lesson-save" data-id="${l.id}">حفظ</button>
          <button class="btn small outline" data-act="cur-cancel">إلغاء</button>
          <button class="btn small danger push-end" data-act="lesson-del" data-id="${l.id}">حذف</button></div>
      </div>`;
    }
    return `<div class="lesson">
      <div class="s-main"><b>${esc(l.title)}</b></div>
      <div class="mini-acts">
        <button class="mini" data-act="lesson-up" data-id="${l.id}" data-unit="${u.id}" ${i === 0 ? 'disabled' : ''} aria-label="فوق">↑</button>
        <button class="mini" data-act="lesson-down" data-id="${l.id}" data-unit="${u.id}" ${i === lessons.length - 1 ? 'disabled' : ''} aria-label="تحت">↓</button>
        <button class="mini wide" data-act="lesson-edit" data-id="${l.id}">تعديل</button>
      </div>
    </div>`;
  }).join('');

  return `<div class="unit">
    <div class="unit-head">
      <div class="s-main"><b>${esc(u.title)}</b><span class="s-meta">${lessonsCount(lessons.length)}</span></div>
      <div class="mini-acts">
        <button class="mini" data-act="unit-up" data-id="${u.id}" ${idx === 0 ? 'disabled' : ''} aria-label="فوق">↑</button>
        <button class="mini" data-act="unit-down" data-id="${u.id}" ${idx === total - 1 ? 'disabled' : ''} aria-label="تحت">↓</button>
        <button class="mini wide" data-act="unit-edit" data-id="${u.id}">تعديل</button>
      </div>
    </div>
    ${rows}
    ${S.cur.addingLesson === u.id
      ? `<div class="lesson editing">
          <div class="field"><label>درس جديد في «${esc(u.title)}»</label><input class="input" id="nl-${u.id}" placeholder="اسم الدرس"></div>
          <div class="btn-row"><button class="btn small" data-act="lesson-create" data-unit="${u.id}">أضف</button>
            <button class="btn small outline" data-act="cur-cancel">إلغاء</button></div>
        </div>`
      : `<button class="add-line" data-act="lesson-add" data-unit="${u.id}">＋ درس</button>`}
  </div>`;
}

function lessonsCount(n) {
  if (!n) return 'مفيش دروس لسه';
  if (n === 1) return 'درس واحد';
  if (n === 2) return 'درسان';
  if (n <= 10) return `${n} دروس`;
  return `${n} درسًا`;
}

function questionsCount(n) {
  if (!n) return 'مفيش أسئلة';
  if (n === 1) return 'سؤال واحد';
  if (n === 2) return 'سؤالان';
  if (n <= 10) return `${n} أسئلة`;
  return `${n} سؤالًا`;
}

function marksCount(n) {
  return `${num(n)} درجة`;
}

function qFormHtml(outline) {
  const f = S.cur.qForm || { type: 'mcq', options: ['', '', ''], answer: '0' };
  const lessons = [];
  for (const u of outline.units || []) for (const l of u.lessons) lessons.push({ id: l.id, title: `${u.title} · ${l.title}` });
  return `<div class="unit editing">
    <div class="form-grid">
      <div class="field"><label>نوع السؤال</label>
        <select class="input" id="q-type">
          <option value="mcq" ${f.type === 'mcq' ? 'selected' : ''}>اختيار من متعدد</option>
          <option value="tf" ${f.type === 'tf' ? 'selected' : ''}>صح / غلط</option>
          <option value="short" ${f.type === 'short' ? 'selected' : ''}>إجابة قصيرة</option>
        </select>
      </div>
      <div class="field"><label>الدرجة</label><input class="input" id="q-mark" type="number" min="1" max="20" value="${f.mark || 1}"></div>
    </div>
    <div class="field"><label>نص السؤال</label><input class="input" id="q-text" placeholder="اكتب السؤال"></div>
    ${f.type === 'mcq'
      ? `<div class="field"><label>الاختيارات (الصح هو اللي هتختاره)</label>
          ${f.options.map((o, i) => `<div class="opt-row">
            <input class="input" id="q-opt-${i}" placeholder="اختيار ${i + 1}" value="${esc(o || '')}">
            <label class="radio"><input type="radio" name="q-correct" value="${i}" ${String(f.answer) === String(i) ? 'checked' : ''}> صح</label>
          </div>`).join('')}
          <button class="add-line" data-act="q-add-opt">＋ اختيار</button>
        </div>`
      : ''}
    ${f.type === 'tf'
      ? `<div class="field"><label>الإجابة الصحيحة</label>
          <select class="input" id="q-answer-tf"><option value="true">صح</option><option value="false">غلط</option></select></div>`
      : ''}
    ${f.type === 'short'
      ? `<div class="field"><label>الإجابة النموذجية (اختياري — للتصحيح اليدوي)</label><input class="input" id="q-answer-short" placeholder="اتركها فاضية لو مش عايزها"></div>`
      : ''}
    <div class="field"><label>الدرس (اختياري)</label>
      <select class="input" id="q-lesson"><option value="">من غير درس</option>
        ${lessons.map((l) => `<option value="${l.id}">${esc(l.title)}</option>`).join('')}
      </select>
    </div>
    <div class="btn-row"><button class="btn small" data-act="q-create">أضف السؤال</button>
      <button class="btn small outline" data-act="q-cancel">إلغاء</button></div>
  </div>`;
}

function qRow(q) {
  const correct = q.type === 'mcq' ? (q.options[Number(q.answer)] || '') : q.type === 'tf' ? (q.answer === 'true' ? 'صح' : 'غلط') : (q.answer || '—');
  return `<div class="srow">
    <div class="s-main">
      <b>${esc(q.text)}</b>
      <span class="s-meta">${esc(q.type_label)} · ${marksCount(q.mark)}${q.type !== 'short' ? ' · الصح: ' + esc(correct) : ''}</span>
    </div>
    <button class="icon-btn tap" data-act="q-del" data-id="${q.id}">حذف</button>
  </div>`;
}

function examRow(e) {
  return `<div class="srow">
    <div class="s-main"><b>${esc(e.title)}</b>
      <span class="s-meta">${questionsCount(e.questions_count)} · ${marksCount(e.total_mark)} · ${num(e.time_limit_minutes)} دقيقة</span></div>
    <button class="icon-btn tap" data-act="exam-results" data-id="${e.id}">النتائج</button>
  </div>`;
}

async function renderCurriculum() {
  loading();
  const outline = await api('/api/subjects/' + S.cur.subjectId + '/outline');
  S.cur.data = outline;
  S.cur.name = outline.subject.name;
  const meta = metaLine([outline.subject.system === 'all' ? 'كل الأنظمة' : outline.subject.system, outline.subject.grade, outline.subject.section]);

  let body = `<div class="card">
    ${secTitle(S.cur.name, meta)}
    ${curTabs()}
  </div>`;

  if (S.cur.tab === 'outline') {
    const units = outline.units || [];
    body += `<div class="card">
      <div class="list-head"><span class="lg-title">${units.length ? `${units.length} وحدة` : 'مفيش وحدات لسه'}</span>
        <button class="btn small" data-act="unit-add">＋ وحدة</button></div>
      ${S.cur.addingUnit ? `<div class="unit editing">
        <div class="field"><label>اسم الوحدة</label><input class="input" id="nu-title" placeholder="مثال: الوحدة الأولى"></div>
        <div class="btn-row"><button class="btn small" data-act="unit-create">أضف</button>
          <button class="btn small outline" data-act="cur-cancel">إلغاء</button></div>
      </div>` : ''}
      ${units.length ? units.map((u, i) => unitBlock(u, i, units.length)).join('') : '<div class="empty">ابدأ بإضافة أول وحدة، وبعدها ضيف الدروس جواها.</div>'}
    </div>`;
  }

  if (S.cur.tab === 'questions') {
    const bank = await api('/api/admin/questions?subject_id=' + S.cur.subjectId);
    body += `<div class="card">
      <div class="list-head"><span class="lg-title">${questionsCount((bank.questions || []).length)}</span>
        <button class="btn small" data-act="q-new">＋ سؤال</button></div>
      ${S.cur.qForm ? qFormHtml(outline) : ''}
      ${(bank.questions || []).length ? bank.questions.map(qRow).join('') : '<div class="empty">مفيش أسئلة في بنك المادة دي.</div>'}
    </div>`;
  }

  if (S.cur.tab === 'exams') {
    const exams = await api('/api/admin/exams?subject_id=' + S.cur.subjectId);
    const bank = await api('/api/admin/questions?subject_id=' + S.cur.subjectId);
    const qs = bank.questions || [];
    body += `<div class="card">
      <div class="list-head"><span class="lg-title">${(exams.exams || []).length ? `${exams.exams.length} امتحان` : 'مفيش امتحانات'}</span>
        <button class="btn small" data-act="exam-new">＋ امتحان</button></div>
      ${S.cur.building ? `<div class="unit editing">
        <div class="field"><label>اسم الامتحان</label><input class="input" id="x-title" placeholder="مثال: امتحان الوحدة الأولى"></div>
        <div class="field"><label>المدة (دقيقة)</label><input class="input" id="x-limit" type="number" min="1" max="180" value="20"></div>
        <div class="field"><label>اختار الأسئلة (${qs.length} متاح)</label>
          ${qs.length ? qs.map((q) => `<label class="pick"><input type="checkbox" class="x-pick" value="${q.id}">
            <span>${esc(q.text)}<small>${esc(q.type_label)} · ${marksCount(q.mark)}</small></span></label>`).join('') : '<div class="empty">ضيف أسئلة الأول من تاب «الأسئلة».</div>'}
        </div>
        <div class="btn-row"><button class="btn small" data-act="exam-create">أنشئ الامتحان</button>
          <button class="btn small outline" data-act="cur-cancel">إلغاء</button></div>
      </div>` : ''}
      ${(exams.exams || []).length ? exams.exams.map(examRow).join('') : '<div class="empty">ابنِ امتحان من بنك الأسئلة.</div>'}
      ${S.cur.results ? `<div class="results-box" id="x-results">جاري تحميل النتايج…</div>` : ''}
    </div>`;
  }

  shell(body);
  if (S.cur.results) await loadResults(S.cur.results);
}

async function loadResults(examId) {
  const box = document.getElementById('x-results');
  if (!box) return;
  try {
    const d = await api('/api/exams/' + examId + '/results');
    box.innerHTML = `<div class="list-head"><span class="lg-title">${esc(d.exam.title)}</span>
        <button class="icon-btn tap" data-act="exam-results-close">إغلاق</button></div>
      <div class="stat-row">
        <div class="stat"><b>${num(d.count)}</b><small>عملوا الامتحان</small></div>
        <div class="stat"><b>${num(d.average)} / ${num(d.exam.total_mark)}</b><small>متوسط الفصل</small></div>
        <div class="stat"><b>${num(d.class_average_pct)}%</b><small>نسبة المتوسط</small></div>
      </div>
      ${d.rows.length ? d.rows.map((r) => `<div class="srow">
        <div class="s-main"><b>${esc(r.name)}</b>
          <span class="s-meta">${esc(metaLine([r.group_name, `${num(r.score)} من ${num(r.total_mark)}`, `${num(r.pct)}%`]))}${r.manual_pending ? ' · فيه ' + num(r.manual_pending) + ' إجابة مستنية تصحيح' : ''}</span></div>
      </div>`).join('') : '<div class="empty">محدش عمل الامتحان ده لسه.</div>'}`;
  } catch (e) {
    box.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

/* --------------------------------------------------------- امتحانات الطالب */

function examCard(e) {
  const att = e.attempt;
  let action = '<button class="btn small" data-act="exam-start" data-id="' + e.id + '">ابدأ</button>';
  let note = '';
  if (att) {
    if (att.status === 'open') {
      action = `<button class="btn small" data-act="attempt-open" data-id="${att.id}">كمّل</button>`;
      note = 'محاولة مفتوحة';
    } else {
      action = `<button class="btn small outline" data-act="attempt-open" data-id="${att.id}">النتيجة</button>`;
      note = `${num(att.score)} من ${num(e.total_mark)}` + (att.manual_pending ? ' · فيه إجابات مستنية تصحيح' : '');
    }
  }
  return `<div class="exam-card">
    <div class="s-main">
      <b>${esc(e.title)}</b>
      <span class="s-meta">${esc(metaLine([e.subject_name, questionsCount(e.questions_count), marksCount(e.total_mark), `${num(e.time_limit_minutes)} دقيقة`]))}</span>
      ${note ? `<span class="s-meta strong">${esc(note)}</span>` : ''}
    </div>
    ${action}
  </div>`;
}

async function renderExams() {
  loading();
  const d = await api('/api/exams');
  S.exams.data = d;
  const list = d.exams || [];
  const staff = S.me.role !== 'student';
  const body = `<div class="card">
    ${secTitle('الامتحانات', list.length ? `${list.length} امتحان` : '')}
    ${list.length ? list.map((e) => (staff ? examStaffCard(e) : examCard(e))).join('') : '<div class="empty">مفيش امتحانات متاحة دلوقتي.</div>'}
    ${staff ? '<div class="hint">النتايج بتظهر لكل الطلاب اللي عملوا الامتحان في مجموعتك، مع متوسط الفصل.</div>' : '<div class="hint">الامتحان بيبدأ لما تضغط «ابدأ»، والوقت بيعدّ من اللحظة دي.</div>'}
    ${S.cur.results ? '<div class="results-box" id="x-results">جاري تحميل النتايج…</div>' : ''}
  </div>`;
  shell(body);
  if (S.cur.results) await loadResults(S.cur.results);
}

function examStaffCard(e) {
  return `<div class="exam-card">
    <div class="s-main"><b>${esc(e.title)}</b>
      <span class="s-meta">${esc(metaLine([e.subject_name, questionsCount(e.questions_count), marksCount(e.total_mark), `${num(e.time_limit_minutes)} دقيقة`]))}</span></div>
    <button class="btn small outline" data-act="exam-results" data-id="${e.id}">النتائج</button>
  </div>`;
}

function attemptQuestion(q, reveal) {
  const answered = q.answer != null && q.answer !== '';
  let input = '';
  if (q.type === 'mcq') {
    input = q.options.map((o, i) => `<label class="pick ${answered && String(q.answer) === String(i) ? 'picked' : ''}">
      <input type="radio" name="q-${q.id}" class="att-opt" data-qid="${q.id}" value="${i}" ${String(q.answer) === String(i) ? 'checked' : ''} ${reveal ? 'disabled' : ''}>
      <span>${esc(o)}</span></label>`).join('');
  } else if (q.type === 'tf') {
    input = `<label class="pick ${q.answer === 'true' ? 'picked' : ''}"><input type="radio" name="q-${q.id}" class="att-opt" data-qid="${q.id}" value="true" ${q.answer === 'true' ? 'checked' : ''} ${reveal ? 'disabled' : ''}><span>صح</span></label>
      <label class="pick ${q.answer === 'false' ? 'picked' : ''}"><input type="radio" name="q-${q.id}" class="att-opt" data-qid="${q.id}" value="false" ${q.answer === 'false' ? 'checked' : ''} ${reveal ? 'disabled' : ''}><span>غلط</span></label>`;
  } else {
    input = `<input class="input att-text" data-qid="${q.id}" value="${esc(q.answer || '')}" placeholder="اكتب إجابتك" ${reveal ? 'disabled' : ''}>`;
  }
  let verdict = '';
  if (reveal) {
    if (q.type === 'short') {
      verdict = q.needs_manual ? '<span class="s-meta strong">مستنية تصحيح</span>' : `<span class="s-meta strong">${num(q.mark_got || 0)} من ${num(q.mark)}</span>`;
    } else {
      const ok = String(q.answer) === String(q.correct);
      verdict = `<span class="verdict ${ok ? 'ok' : 'bad'}">${ok ? 'صح' : 'غلط'} · ${num(q.mark_got || 0)} من ${num(q.mark)}</span>`;
    }
  }
  return `<div class="q-card">
    <div class="q-head"><span class="q-n">${q.n}</span>
      <div class="s-main"><b>${esc(q.text)}</b><span class="s-meta">${esc(q.type_label)} · ${marksCount(q.mark)}</span></div></div>
    <div class="q-body">${input}</div>
    ${verdict}
  </div>`;
}

async function renderAttempt() {
  loading();
  const d = await api('/api/attempts/' + S.att.id);
  S.att.data = d;
  const reveal = d.status !== 'open';
  const mm = Math.floor(d.seconds_left / 60);
  const ss = d.seconds_left % 60;
  const body = `<div class="card attempt-top">
      ${secTitle(d.title, d.subject_name)}
      <div class="stat-row">
        <div class="stat"><b>${num(d.total_mark)}</b><small>الدرجة الكلية</small></div>
        <div class="stat"><b>${num(d.questions.length)}</b><small>سؤال</small></div>
        <div class="stat"><b id="att-clock">${reveal ? '—' : `${num(mm)}:${String(ss).padStart(2, '0')}`}</b><small>${reveal ? 'خلص' : 'الوقت الباقي'}</small></div>
      </div>
      ${reveal ? `<div class="score-banner">نتيجتك: <b>${num(d.score)}</b> من ${num(d.total_mark)}${d.manual_pending ? ' — فيه إجابات لسه بتتصحح' : ''}</div>` : ''}
    </div>
    ${d.questions.map((q) => attemptQuestion(q, reveal)).join('')}
    ${reveal ? '' : `<div class="btn-row end sticky-cta"><button class="btn" data-act="att-submit" data-id="${d.attempt_id}">سلّم الامتحان</button></div>`}`;
  shell(body);
  if (!reveal) startAttemptClock(d.seconds_left);
}

function startAttemptClock(secondsLeft) {
  if (S.att.timer) clearInterval(S.att.timer);
  let left = secondsLeft;
  S.att.timer = setInterval(() => {
    left -= 1;
    const el = document.getElementById('att-clock');
    if (!el) return clearInterval(S.att.timer);
    if (left <= 0) {
      clearInterval(S.att.timer);
      el.textContent = 'خلص الوقت';
      submitAttempt();
      return;
    }
    el.textContent = `${num(Math.floor(left / 60))}:${String(left % 60).padStart(2, '0')}`;
  }, 1000);
}

function collectAnswers() {
  const out = new Map();
  document.querySelectorAll('.att-opt:checked').forEach((el) => out.set(Number(el.dataset.qid), el.value));
  document.querySelectorAll('.att-text').forEach((el) => {
    if (el.value.trim()) out.set(Number(el.dataset.qid), el.value.trim());
  });
  return [...out.entries()].map(([qid, value]) => ({ qid, value }));
}

async function submitAttempt() {
  const d = S.att.data;
  if (!d) return;
  if (S.att.timer) clearInterval(S.att.timer);
  const r = await api('/api/attempts/' + d.attempt_id + '/submit', { body: { answers: collectAnswers() } });
  toast(`تم التسليم — نتيجتك ${num(r.result.score)} من ${num(r.result.total_mark)}`);
  S.att.id = d.attempt_id;
  return renderAttempt();
}


/* ------------------------------------------------------------- أحداث الشاشة */

function findUnit(unitId) {
  return ((S.cur.data && S.cur.data.units) || []).find((u) => u.id === Number(unitId));
}

async function swapSort(kind, item, other) {
  const path = kind === 'unit' ? '/api/admin/units/' : '/api/admin/lessons/';
  await api(path + item.id, { method: 'PATCH', body: { sort: other.sort } });
  await api(path + other.id, { method: 'PATCH', body: { sort: item.sort } });
}

async function onLearnClick(e) {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  const id = Number(el.dataset.id);

  if (act === 'subj-view') {
    S.sub = { id, name: el.dataset.name || '' };
    return go('subject');
  }
  if (act === 'subj-open') {
    S.cur = { subjectId: id, name: el.dataset.name || '', tab: 'outline', data: null, editingUnit: null, editingLesson: null, addingUnit: false, addingLesson: null, qForm: null, building: false, results: null };
    return go('curriculum');
  }
  if (act === 'cur-tab') {
    S.cur.tab = el.dataset.tab;
    S.cur.qForm = null;
    S.cur.building = false;
    S.cur.editingUnit = null;
    S.cur.editingLesson = null;
    S.cur.addingUnit = false;
    S.cur.addingLesson = null;
    return renderCurriculum();
  }
  if (act === 'cur-cancel') {
    S.cur.editingUnit = null;
    S.cur.editingLesson = null;
    S.cur.addingUnit = false;
    S.cur.addingLesson = null;
    S.cur.qForm = null;
    S.cur.building = false;
    return renderCurriculum();
  }

  /* الوحدات */
  if (act === 'unit-add') { S.cur.addingUnit = true; return renderCurriculum(); }
  if (act === 'unit-create') {
    const title = document.getElementById('nu-title').value.trim();
    if (title.length < 2) return toast('اكتب اسم الوحدة');
    await api('/api/admin/units', { body: { subject_id: S.cur.subjectId, title } });
    S.cur.addingUnit = false;
    toast('اتضافت ✓');
    return renderCurriculum();
  }
  if (act === 'unit-edit') { S.cur.editingUnit = id; return renderCurriculum(); }
  if (act === 'unit-save') {
    const title = document.getElementById('eu-' + id).value.trim();
    if (title.length < 2) return toast('اكتب اسم الوحدة');
    await api('/api/admin/units/' + id, { method: 'PATCH', body: { title } });
    S.cur.editingUnit = null;
    return renderCurriculum();
  }
  if (act === 'unit-del') {
    await api('/api/admin/units/' + id, { method: 'DELETE' });
    S.cur.editingUnit = null;
    toast('اتشالت');
    return renderCurriculum();
  }
  if (act === 'unit-up' || act === 'unit-down') {
    const units = (S.cur.data && S.cur.data.units) || [];
    const i = units.findIndex((u) => u.id === id);
    const j = act === 'unit-up' ? i - 1 : i + 1;
    if (i < 0 || j < 0 || j >= units.length) return;
    await swapSort('unit', units[i], units[j]);
    return renderCurriculum();
  }

  /* الدروس */
  if (act === 'lesson-add') { S.cur.addingLesson = Number(el.dataset.unit); return renderCurriculum(); }
  if (act === 'lesson-create') {
    const unitId = Number(el.dataset.unit);
    const title = document.getElementById('nl-' + unitId).value.trim();
    if (title.length < 2) return toast('اكتب اسم الدرس');
    await api('/api/admin/lessons', { body: { unit_id: unitId, title } });
    S.cur.addingLesson = null;
    toast('اتضاف ✓');
    return renderCurriculum();
  }
  if (act === 'lesson-edit') { S.cur.editingLesson = id; return renderCurriculum(); }
  if (act === 'lesson-save') {
    const title = document.getElementById('el-' + id).value.trim();
    if (title.length < 2) return toast('اكتب اسم الدرس');
    await api('/api/admin/lessons/' + id, { method: 'PATCH', body: { title } });
    S.cur.editingLesson = null;
    return renderCurriculum();
  }
  if (act === 'lesson-del') {
    await api('/api/admin/lessons/' + id, { method: 'DELETE' });
    S.cur.editingLesson = null;
    return renderCurriculum();
  }
  if (act === 'lesson-up' || act === 'lesson-down') {
    const unit = findUnit(el.dataset.unit);
    if (!unit) return;
    const list = unit.lessons || [];
    const i = list.findIndex((l) => l.id === id);
    const j = act === 'lesson-up' ? i - 1 : i + 1;
    if (i < 0 || j < 0 || j >= list.length) return;
    await swapSort('lesson', list[i], list[j]);
    return renderCurriculum();
  }

  /* الأسئلة */
  if (act === 'q-new') { S.cur.qForm = { type: 'mcq', options: ['', '', ''], answer: '0', mark: 1 }; return renderCurriculum(); }
  if (act === 'q-add-opt') { S.cur.qForm.options.push(''); return renderCurriculum(); }
  if (act === 'q-cancel') { S.cur.qForm = null; return renderCurriculum(); }
  if (act === 'q-create') {
    const f = S.cur.qForm || {};
    const text = document.getElementById('q-text').value.trim();
    if (text.length < 3) return toast('اكتب نص السؤال');
    const body = {
      subject_id: S.cur.subjectId,
      type: f.type,
      text,
      mark: Number(document.getElementById('q-mark').value) || 1,
      lesson_id: document.getElementById('q-lesson').value || null,
    };
    if (f.type === 'mcq') {
      const opts = f.options.map((_, i) => (document.getElementById('q-opt-' + i) || {}).value || '').map((x) => x.trim());
      if (opts.filter(Boolean).length < 2) return toast('اكتب اختيارين على الأقل');
      const picked = document.querySelector('input[name="q-correct"]:checked');
      if (!picked) return toast('اختار الإجابة الصحيحة');
      body.options = opts.filter(Boolean);
      body.answer = Number(picked.value);
    } else if (f.type === 'tf') {
      body.answer = document.getElementById('q-answer-tf').value;
    } else {
      body.answer = (document.getElementById('q-answer-short') || {}).value || null;
    }
    await api('/api/admin/questions', { body });
    S.cur.qForm = null;
    toast('اتضاف السؤال ✓');
    return renderCurriculum();
  }
  if (act === 'q-del') {
    await api('/api/admin/questions/' + id, { method: 'DELETE' });
    toast('اتشال');
    return renderCurriculum();
  }

  /* الامتحانات */
  if (act === 'exam-new') { S.cur.building = true; return renderCurriculum(); }
  if (act === 'exam-create') {
    const title = document.getElementById('x-title').value.trim();
    if (title.length < 2) return toast('اكتب اسم الامتحان');
    const picked = [...document.querySelectorAll('.x-pick:checked')].map((x) => Number(x.value));
    if (!picked.length) return toast('اختار سؤال واحد على الأقل');
    await api('/api/admin/exams', {
      body: { subject_id: S.cur.subjectId, title, time_limit_minutes: Number(document.getElementById('x-limit').value) || 20, question_ids: picked },
    });
    S.cur.building = false;
    toast('الامتحان جاهز ✓');
    return renderCurriculum();
  }
  if (act === 'exam-results') {
    S.cur.results = id;
    if (S.view === 'exams') return renderExams();
    await renderCurriculum();
    return;
  }
  if (act === 'exam-results-close') {
    S.cur.results = null;
    if (S.view === 'exams') return renderExams();
    return renderCurriculum();
  }

  /* امتحان الطالب */
  if (act === 'exam-start') {
    try {
      const r = await api('/api/exams/' + id + '/start', { method: 'POST', body: {} });
      S.att.id = r.attempt_id;
      return go('attempt');
    } catch (err) {
      return toast(err.message, true);
    }
  }
  if (act === 'attempt-open') {
    S.att.id = id;
    return go('attempt');
  }
  if (act === 'att-submit') return submitAttempt();
}

document.addEventListener('click', onLearnClick);
document.addEventListener('change', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  if (el.dataset.act === 'cur-tab') return;
  if (el.id === 'q-type' && S.cur.qForm) {
    S.cur.qForm.type = el.value;
    renderCurriculum();
  }
});

/* ------------------------------------------- تفاصيل المادة للطالب (منهج مقروء) */

async function renderSubjectDetail() {
  loading();
  const d = await api('/api/subjects/' + S.sub.id + '/outline');
  const units = d.units || [];
  const lessonsTotal = units.reduce((a, u) => a + u.lessons.length, 0);
  const body = `<div class="card">
      ${secTitle(d.subject.name, metaLine([d.subject.system === 'all' ? 'كل الأنظمة' : d.subject.system, d.subject.grade, d.subject.section]))}
      <div class="stat-row">
        <div class="stat"><b>${num(units.length)}</b><small>وحدة</small></div>
        <div class="stat"><b>${num(lessonsTotal)}</b><small>درس</small></div>
      </div>
    </div>
    ${units.length
      ? units.map((u, i) => `<div class="card unit-card">
          <div class="unit-head"><div class="s-main"><b>${esc(u.title)}</b><span class="s-meta">${lessonsCount(u.lessons.length)}</span></div>
            <span class="unit-n">${num(i + 1)}</span></div>
          ${u.lessons.length
            ? u.lessons.map((l, j) => `<div class="lesson"><span class="lesson-n">${num(j + 1)}</span><div class="s-main"><b>${esc(l.title)}</b>${l.note ? `<span class="s-meta">${esc(l.note)}</span>` : ''}</div></div>`).join('')
            : '<div class="empty">مفيش دروس متضافة في الوحدة دي</div>'}
        </div>`).join('')
      : '<div class="card"><div class="empty">المنهج لسه مش متضاف للمادة دي.</div></div>'}`;
  shell(body);
}
