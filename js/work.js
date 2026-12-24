/**
 * 업무 도구 화면(DOM 계층). 계산은 WorkCore, 할 일은 TodoApp 창구로만 바꾼다.
 *
 *  - 오늘 브리핑(할 일 화면 위): 기한 지남 · 오늘 마감 · 하루 마무리
 *  - 주간 업무 보고(#/report): 글로 복사 · Word로 저장
 *  - 캘린더로 내보내기(.ics) · 마감 알림(앱이 열려 있을 때)
 */
(function () {
  'use strict';

  const W = window.WorkCore;
  const Core = window.TodoCore;
  const App = window.TodoApp;
  const Docx = window.DocxExport;

  const BRIEF_KEY = 'todo-app/briefing/v1'; // { collapsed } — 이 기기에만
  const NOTIFY_KEY = 'todo-app/notify/v1'; // { enabled, time, last, timed, push } — 이 기기에만
  const SHOW_ITEMS = 3; // 줄마다 이름을 보여 줄 할 일 수

  const byId = (id) => document.getElementById(id);
  const els = {
    briefing: byId('briefing'),
    summary: byId('brief-summary'),
    toggle: byId('brief-toggle'),
    body: byId('brief-body'),
    lines: byId('brief-lines'),
    empty: byId('brief-empty'),
    close: byId('brief-close'),
    ics: byId('brief-ics'),
    notifyBtn: byId('brief-notify-btn'),
    notify: byId('brief-notify'),
    notifyOn: byId('notify-on'),
    notifyTime: byId('notify-time'),
    notifyTest: byId('notify-test'),
    status: byId('brief-status'),
    report: byId('report'),
    reportRange: byId('report-range'),
    reportPrev: byId('report-prev'),
    reportNext: byId('report-next'),
    reportThis: byId('report-this'),
    reportCopy: byId('report-copy'),
    reportWord: byId('report-word'),
    reportStatus: byId('report-status'),
    reportMemos: byId('report-memos'),
    reportBody: byId('report-body'),
  };

  const storage = App.storage;
  let reportWeek = Core.mondayOf(App.getToday());
  let statusTimer = null;

  // ---------------------------------------------------------------- 공통

  function readJson(key, fallback) {
    try {
      const raw = storage && storage.getItem(key);
      return raw ? { ...fallback, ...JSON.parse(raw) } : { ...fallback };
    } catch {
      return { ...fallback };
    }
  }

  function writeJson(key, value) {
    try {
      if (storage) storage.setItem(key, JSON.stringify(value));
    } catch {
      /* 저장소를 못 써도 이번 세션 동안은 동작 */
    }
  }

  function today() {
    return App.getToday();
  }

  function isListView() {
    return document.body.dataset.view === 'list';
  }

  function showStatus(el, text) {
    el.textContent = text;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      el.textContent = '';
    }, 8000);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.append(area);
      area.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
      area.remove();
      return ok;
    }
  }

  // ---------------------------------------------------------------- 오늘 브리핑

  function briefState() {
    return readJson(BRIEF_KEY, { collapsed: false });
  }

  /** 할 일 이름 버튼(누르면 그 할 일로 간다) 몇 개 + '외 N건' */
  function todoLinks(list) {
    const frag = document.createDocumentFragment();
    list.slice(0, SHOW_ITEMS).forEach((todo, i) => {
      if (i) frag.append(' · ');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'brief-link';
      b.dataset.todo = todo.id;
      b.textContent = (todo.dueTime && todo.dueDate >= today() ? todo.dueTime + ' ' : '') + todo.title;
      frag.append(b);
    });
    if (list.length > SHOW_ITEMS) frag.append(` 외 ${list.length - SHOW_ITEMS}건`);
    return frag;
  }

  function line(tone, label, content, action) {
    const li = document.createElement('li');
    li.className = 'brief-line';
    li.dataset.tone = tone;
    const head = document.createElement('span');
    head.className = 'brief-label';
    head.textContent = label;
    const body = document.createElement('span');
    body.className = 'brief-items';
    if (content) body.append(content);
    li.append(head, body);
    if (action) li.append(action);
    return li;
  }

  function actionButton(text, act) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn-small brief-act';
    b.dataset.act = act;
    b.textContent = text;
    return b;
  }

  function renderBriefing() {
    if (!isListView()) return;
    const now = today();
    const b = W.buildBriefing({ todos: App.getTodos(), today: now });
    const collapsed = briefState().collapsed;

    const counts = [];
    if (b.overdue.length) counts.push(`기한 지남 ${b.overdue.length}`);
    if (b.dueToday.length) counts.push(`오늘 마감 ${b.dueToday.length}`);
    els.summary.textContent = collapsed ? counts.join(' · ') || '밀린 일 없음' : '';
    els.toggle.textContent = collapsed ? '펼치기' : '접기';
    els.toggle.setAttribute('aria-expanded', String(!collapsed));
    els.body.hidden = collapsed;
    els.briefing.classList.toggle('collapsed', collapsed);
    if (collapsed) return;

    const lines = [];
    if (b.overdue.length) {
      lines.push(line('overdue', `기한 지남 ${b.overdue.length}건`, todoLinks(b.overdue), actionButton('모두 오늘로', 'overdue-today')));
    }
    if (b.dueToday.length) lines.push(line('today', `오늘 마감 ${b.dueToday.length}건`, todoLinks(b.dueToday)));
    if (b.dueTomorrow.length) lines.push(line('soon', `내일 마감 ${b.dueTomorrow.length}건`, todoLinks(b.dueTomorrow)));
    if (b.doing.length) lines.push(line('doing', `진행 중 ${b.doing.length}건`, todoLinks(b.doing)));
    els.lines.replaceChildren(...lines);
    els.lines.hidden = lines.length === 0;
    els.empty.hidden = lines.length > 0;

    // 하루 마무리: 오늘까지인 남은 일을 내일로
    const remaining = App.getTodos().filter((t) => !t.completed && t.dueDate && t.dueDate <= now);
    const parts = [];
    const title = document.createElement('span');
    title.className = 'brief-close-title';
    title.textContent = '하루 마무리';
    parts.push(title);
    const done = document.createElement('span');
    done.textContent = `오늘 끝낸 일 ${b.completedToday.length}건`;
    parts.push(done);
    if (remaining.length) {
      const left = document.createElement('span');
      left.textContent = `오늘까지인 남은 일 ${remaining.length}건`;
      parts.push(left, actionButton('내일로 미루기', 'to-tomorrow'));
    }
    els.close.replaceChildren(...parts);

    renderNotifySettings();
  }

  function setCollapsed(collapsed) {
    writeJson(BRIEF_KEY, { ...briefState(), collapsed });
    renderBriefing();
  }

  els.toggle.addEventListener('click', () => setCollapsed(!briefState().collapsed));

  els.briefing.addEventListener('click', (event) => {
    const link = event.target.closest('button.brief-link');
    if (link) {
      App.reveal(link.dataset.todo, { expand: true });
      return;
    }
    const button = event.target.closest('button[data-act]');
    if (!button) return;
    const now = today();
    if (button.dataset.act === 'overdue-today') {
      const before = App.getTodos();
      const n = before.filter((t) => !t.completed && t.dueDate && t.dueDate < now).length;
      App.update((todos) => W.moveOverdueToToday(todos, now), `기한 지난 할 일 ${n}건의 마감을 오늘로 옮겼어요`);
    } else if (button.dataset.act === 'to-tomorrow') {
      const n = App.getTodos().filter((t) => !t.completed && t.dueDate && t.dueDate <= now).length;
      App.update((todos) => W.moveRemainingToTomorrow(todos, now), `오늘까지인 남은 할 일 ${n}건을 내일로 미뤘어요`);
    }
  });

  // ---------------------------------------------------------------- 캘린더로 내보내기

  els.ics.addEventListener('click', () => {
    const settings = notifySettings();
    const { text, count } = W.buildIcs({ todos: App.getTodos(), alarm: settings.time });
    if (!count) {
      showStatus(els.status, '캘린더로 보낼 일정이 없어요. 마감일이 있는 남은 할 일이 있어야 해요.');
      return;
    }
    Docx.downloadBytes(text, `할일_캘린더_${today().replace(/-/g, '')}.ics`, 'text/calendar;charset=utf-8');
    showStatus(els.status,
      `할 일 ${count}건을 캘린더 파일로 받았어요. 파일을 열면 휴대폰·구글·아웃룩 캘린더에 추가돼요(마감일 ${settings.time}, 시간을 정한 일은 10분 전 알림 포함). ` +
      '바뀐 일정은 다시 내보내 주세요(자동으로 따라오게 하려면 동기화 창의 ‘구글 캘린더 구독’).');
  });

  // ---------------------------------------------------------------- 마감 알림

  function notifySettings() {
    const s = readJson(NOTIFY_KEY, { enabled: false, time: '09:00', last: null, timed: [], push: null });
    if (!/^\d{2}:\d{2}$/.test(s.time)) s.time = '09:00';
    return s;
  }

  function notifySupported() {
    return 'Notification' in window;
  }

  function renderNotifySettings() {
    const s = notifySettings();
    const granted = notifySupported() && Notification.permission === 'granted';
    els.notifyOn.checked = s.enabled && granted;
    if (document.activeElement !== els.notifyTime) els.notifyTime.value = s.time;
    els.notifyBtn.textContent = s.enabled && granted ? `마감 알림 ${s.time}` : '마감 알림';
    els.notifyBtn.classList.toggle('on', s.enabled && granted);
  }

  /** 오늘 알릴 내용(없으면 null) */
  function notifyBody() {
    const b = W.buildBriefing({ todos: App.getTodos(), today: today() });
    const name = (t) => (t.dueTime && t.dueDate === today() ? t.dueTime + ' ' : '') + t.title;
    const lines = [];
    if (b.overdue.length) lines.push(`기한 지남 ${b.overdue.length}건: ${b.overdue.slice(0, 2).map((t) => t.title).join(', ')}${b.overdue.length > 2 ? ' 외' : ''}`);
    if (b.dueToday.length) lines.push(`오늘 마감 ${b.dueToday.length}건: ${b.dueToday.slice(0, 2).map(name).join(', ')}${b.dueToday.length > 2 ? ' 외' : ''}`);
    return lines.length ? lines.join('\n') : null;
  }

  async function showNotification(title, body, tag = 'todo-brief') {
    const options = { body, tag, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png' };
    try {
      const reg = navigator.serviceWorker && (await navigator.serviceWorker.getRegistration());
      if (reg) {
        await reg.showNotification(title, options);
        return true;
      }
    } catch {
      /* 아래 방식으로 */
    }
    try {
      new Notification(title, options); // eslint-disable-line no-new
      return true;
    } catch {
      return false;
    }
  }

  /** 시간을 정한 할 일: 10분 전부터 한 번씩 알린다. 이미 알린 것은 timed에 적어 둔다(시각을 바꾸면 다시 알림). */
  function checkTimedNotify(s, now) {
    const done = (Array.isArray(s.timed) ? s.timed : []).filter((key) => key.endsWith('@' + today()));
    const keyOf = (t) => `${t.id}/${t.dueTime}@${today()}`;
    const fresh = W.dueSoon(App.getTodos(), now).filter((t) => !done.includes(keyOf(t)));
    if (!fresh.length) return s;
    const next = { ...s, timed: [...done, ...fresh.map(keyOf)] };
    writeJson(NOTIFY_KEY, next);
    for (const t of fresh) showNotification(`${t.dueTime} ${t.title}`, '마감 시간이에요.', 'todo-' + t.id);
    return next;
  }

  /** 정한 시각이 지났고 오늘 아직 안 알렸으면 알린다(하루 한 번, 여러 탭이 열려 있어도 한 번). */
  function checkNotify() {
    let s = notifySettings();
    if (!s.enabled || !notifySupported() || Notification.permission !== 'granted') return;
    if (s.push) return; // 서버가 알린다(두 번 울리지 않게)
    const now = new Date();
    s = checkTimedNotify(s, now);
    const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    if (hm < s.time || s.last === today()) return;
    writeJson(NOTIFY_KEY, { ...s, last: today() });
    const body = notifyBody();
    if (body) showNotification('오늘 할 일 알림', body);
  }

  const PUSH_TEXT = {
    on: '앱을 닫아 둬도 알려 드려요.',
    'signed-out': '지금은 앱이 열려 있을 때만 알려요. 오른쪽 위 [로그인]으로 동기화를 켜면 닫아 둬도 알려 드려요.',
    unsupported: '이 브라우저에서는 앱이 열려 있을 때만 알려요.',
    'not-ready': '서버 준비 전이라, 지금은 앱이 열려 있을 때만 알려요.',
    failed: '서버에 등록하지 못해, 지금은 앱이 열려 있을 때만 알려요. 다음에 앱을 열 때 다시 시도해요.',
  };

  /** 이 기기를 서버 알림에 등록하고 결과를 적어 둔다. push: 등록한 날짜 | null */
  async function registerPush() {
    const result = await window.TodoPush.enable(notifySettings().time);
    const s = notifySettings();
    if (!s.enabled) {
      if (result === 'on') await window.TodoPush.disable(); // 등록하는 사이에 껐다
      return result;
    }
    // 일시적인 실패면 예전 등록은 그대로 살아 있다
    if (result !== 'failed') writeJson(NOTIFY_KEY, { ...s, push: result === 'on' ? today() : null });
    return result;
  }

  /** 켜 둔 기기는 하루 한 번 등록을 다시 확인한다(로그인한 뒤 · 브라우저가 구독을 바꾼 경우). */
  let pushBusy = false;
  async function ensurePush() {
    const s = notifySettings();
    if (pushBusy || !s.enabled || !notifySupported() || Notification.permission !== 'granted') return;
    const signedIn = window.TodoSync && window.TodoSync.userId && window.TodoSync.userId();
    if (!signedIn) {
      if (s.push) writeJson(NOTIFY_KEY, { ...s, push: null });
      return;
    }
    if (s.push === today()) return;
    pushBusy = true;
    try {
      await registerPush();
    } finally {
      pushBusy = false;
    }
  }

  els.notifyBtn.addEventListener('click', () => {
    const open = els.notify.hidden;
    els.notify.hidden = !open;
    els.notifyBtn.setAttribute('aria-expanded', String(open));
  });

  els.notifyOn.addEventListener('change', async () => {
    const s = notifySettings();
    if (!els.notifyOn.checked) {
      writeJson(NOTIFY_KEY, { ...s, enabled: false, push: null });
      renderNotifySettings();
      showStatus(els.status, '마감 알림을 껐어요.');
      await window.TodoPush.disable();
      return;
    }
    if (!notifySupported()) {
      els.notifyOn.checked = false;
      showStatus(els.status, '이 브라우저는 알림을 지원하지 않아요. [캘린더로 내보내기]를 쓰면 휴대폰 캘린더가 알려 줘요.');
      return;
    }
    const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (permission !== 'granted') {
      els.notifyOn.checked = false;
      writeJson(NOTIFY_KEY, { ...s, enabled: false });
      showStatus(els.status, '알림 권한이 없어요. 브라우저 주소창 왼쪽의 사이트 설정에서 알림을 허용해 주세요.');
      return;
    }
    // 지금 시각이 이미 지났으면 오늘 것은 건너뛰고 내일부터(켜자마자 울리지 않게)
    const now = new Date();
    const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    writeJson(NOTIFY_KEY, { ...s, enabled: true, last: hm >= s.time ? today() : s.last });
    renderNotifySettings();
    const plan = `매일 ${s.time}, 그리고 시간을 정한 일은 10분 전에 알려 드릴게요.`;
    showStatus(els.status, plan);
    const result = await registerPush();
    if (notifySettings().enabled) showStatus(els.status, `${plan} ${PUSH_TEXT[result]}`);
  });

  els.notifyTime.addEventListener('change', async () => {
    const value = /^\d{2}:\d{2}$/.test(els.notifyTime.value) ? els.notifyTime.value : '09:00';
    const s = notifySettings();
    writeJson(NOTIFY_KEY, { ...s, time: value });
    renderNotifySettings();
    if (!s.enabled) return;
    showStatus(els.status, `알림 시각을 ${value}로 바꿨어요.`);
    if (s.push && (await registerPush()) !== 'on') {
      const now = notifySettings();
      writeJson(NOTIFY_KEY, { ...now, push: null }); // 다음에 열 때 다시 등록
      showStatus(els.status, '서버의 알림 시각을 바꾸지 못했어요. 인터넷에 연결된 뒤 앱을 다시 열어 주세요.');
    }
  });

  els.notifyTest.addEventListener('click', async () => {
    if (!notifySupported()) {
      showStatus(els.status, '이 브라우저는 알림을 지원하지 않아요.');
      return;
    }
    const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (permission !== 'granted') {
      showStatus(els.status, '알림 권한이 없어요. 브라우저의 사이트 설정에서 알림을 허용해 주세요.');
      return;
    }
    // 켜자마자 눌렀으면 서버 등록이 끝난 뒤에 보낸다
    if (notifySettings().enabled && !notifySettings().push) {
      showStatus(els.status, '이 기기를 서버에 등록하는 중이에요…');
      await registerPush();
    }
    if (notifySettings().push && (await window.TodoPush.test())) {
      showStatus(els.status, '서버에서 ‘알림 시험’을 보냈어요. 앱을 닫고 잠시 기다려 보세요(1분에 한 번 보낼 수 있어요).');
      return;
    }
    const ok = await showNotification('오늘 할 일 알림(미리 보기)', notifyBody() || '오늘 마감이나 밀린 일이 없어요.');
    showStatus(els.status, ok ? '앱에서 직접 띄운 미리 보기예요(서버 알림은 아니에요).' : '알림을 띄우지 못했어요. 홈 화면에 추가한 앱이나 PC 브라우저에서 시도해 주세요.');
  });

  // ---------------------------------------------------------------- 주간 업무 보고

  function currentReport() {
    return W.buildWeeklyReport({ todos: App.getTodos(), weekStart: reportWeek, today: today(), notes: els.reportMemos.checked });
  }

  function renderReport() {
    if (document.body.dataset.view !== 'report') return;
    const report = currentReport();
    const thisWeek = Core.mondayOf(today());
    els.reportRange.textContent = report.rangeLabel + (reportWeek === thisWeek ? ' · 이번 주' : '');
    els.reportThis.disabled = reportWeek === thisWeek;
    els.reportBody.replaceChildren(...report.sections.map((section) => {
      const block = document.createElement('section');
      block.className = 'report-section';
      block.dataset.key = section.key;
      const h = document.createElement('h3');
      h.className = 'report-heading';
      h.textContent = section.heading;
      const ul = document.createElement('ul');
      ul.className = 'report-list';
      if (!section.items.length) {
        const li = document.createElement('li');
        li.className = 'report-none';
        li.textContent = '없음';
        ul.append(li);
      }
      for (const item of section.items) {
        const li = document.createElement('li');
        li.textContent = item.text;
        if (item.sub.length) {
          const sub = document.createElement('ul');
          for (const text of item.sub) {
            const s = document.createElement('li');
            s.textContent = text;
            sub.append(s);
          }
          li.append(sub);
        }
        ul.append(li);
      }
      block.append(h, ul);
      return block;
    }));
    document.title = `주간 업무 보고 · ${report.rangeLabel}`;
  }

  function moveWeek(delta) {
    reportWeek = delta === 0 ? Core.mondayOf(today()) : Core.addDays(reportWeek, delta * 7);
    els.reportStatus.textContent = '';
    renderReport();
  }

  // 메모 넣기: 이 기기에 기억한다(기본은 넣기)
  const REPORT_MEMOS_KEY = 'todo-app/report-memos/v1';
  try {
    els.reportMemos.checked = App.storage?.getItem(REPORT_MEMOS_KEY) !== 'off';
  } catch {
    /* 저장소를 못 읽으면 기본값 */
  }
  els.reportMemos.addEventListener('change', () => {
    try {
      App.storage?.setItem(REPORT_MEMOS_KEY, els.reportMemos.checked ? 'on' : 'off');
    } catch {
      /* 저장하지 못해도 이번에는 적용된다 */
    }
    renderReport();
  });

  els.reportPrev.addEventListener('click', () => moveWeek(-1));
  els.reportNext.addEventListener('click', () => moveWeek(1));
  els.reportThis.addEventListener('click', () => moveWeek(0));

  els.reportCopy.addEventListener('click', async () => {
    const ok = await copyText(W.reportToText(currentReport()));
    showStatus(els.reportStatus, ok ? '복사했어요. 메일·메신저에 붙여넣으세요.' : '복사하지 못했어요. 화면의 글을 직접 선택해 복사해 주세요.');
  });

  els.reportWord.addEventListener('click', () => {
    const report = currentReport();
    Docx.downloadBytes(Docx.buildReportDocx(report), `주간보고_${report.start.replace(/-/g, '')}.docx`, Docx.MIME);
    showStatus(els.reportStatus, 'Word 파일을 받았어요.');
  });

  // ---------------------------------------------------------------- 갱신 · 시작

  function refresh() {
    renderBriefing();
    renderReport();
  }

  App.onChange(refresh);
  window.addEventListener('hashchange', () => setTimeout(refresh, 0)); // app.js가 화면을 바꾼 뒤에
  window.addEventListener('storage', (event) => {
    if (event.key === null || event.key === BRIEF_KEY) refresh();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    refresh();
    checkNotify();
    ensurePush();
  });
  setInterval(() => {
    checkNotify();
    ensurePush();
  }, 60 * 1000);
  setTimeout(ensurePush, 3000); // sync.js가 준비된 뒤

  // 알림을 휴대폰에서도 띄우려면 서비스 워커가 필요하다(파일로 열었을 때는 등록하지 않는다).
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('sw.js').catch(() => {
      /* 등록 실패해도 앱은 그대로 동작 */
    });
  }

  refresh();
  checkNotify();
})();
