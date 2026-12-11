/**
 * 회의록 화면(DOM 계층). 순수 로직은 MeetingCore, 할 일 상태는 app.js가 연 TodoApp 창구로만 바꾼다.
 *
 * 주소:
 *   #/meetings          목록 — 다음 회의, 액션 아이템 모아 보기(미완료·임박/초과·마감 미정), 회의록 검색
 *   #/meetings/new      새 회의록 — 요약 요청문 복사, 정리본 붙여넣기
 *   #/meetings/draft    저장 전 초안 편집
 *   #/meetings/<id>     저장된 회의록 편집(자동 저장)
 */
(function () {
  'use strict';

  const M = window.MeetingCore;
  const Core = window.TodoCore;
  const App = window.TodoApp;
  const Docx = window.DocxExport;
  const W = window.WorkCore;

  const KEY = 'todo-app/meetings/v1';
  const DRAFT_KEY = 'todo-app/meeting-draft/v1';
  const AUTOSAVE_MS = 500;

  const byId = (id) => document.getElementById(id);
  const els = {
    root: byId('meetings'),
    storageWarning: byId('mt-storage-warning'),
    home: byId('mt-home'),
    nextBody: byId('mt-next-body'),
    openCount: byId('mt-open-count'),
    openDetail: byId('mt-open-detail'),
    filterButtons: Array.from(document.querySelectorAll('[data-action-filter]')),
    actionList: byId('mt-action-list'),
    actionEmpty: byId('mt-action-empty'),
    search: byId('mt-search-input'),
    searchStatus: byId('mt-search-status'),
    list: byId('mt-list'),
    listEmpty: byId('mt-list-empty'),
    importView: byId('mt-import'),
    copyPrompt: byId('mt-copy-prompt'),
    pasteClipboard: byId('mt-paste-clipboard'),
    copyStatus: byId('mt-copy-status'),
    promptText: byId('mt-prompt-text'),
    paste: byId('mt-paste'),
    importError: byId('mt-import-error'),
    parse: byId('mt-parse'),
    blank: byId('mt-blank'),
    editor: byId('mt-editor'),
    saveStatus: byId('mt-save-status'),
    draftNote: byId('mt-draft-note'),
    speakers: byId('mt-speakers'),
    speakerDone: byId('mt-speaker-done'),
    rename: byId('mt-rename'),
    actionRows: byId('mt-action-rows'),
    addAction: byId('mt-add-action'),
    registerAll: byId('mt-register-all'),
    registerOption: byId('mt-register-option'),
    registerOnSave: byId('mt-register-on-save'),
    nextDate: byId('mt-next-date'),
    checks: byId('mt-checks'),
    checksCount: byId('mt-checks-count'),
    checkInput: byId('mt-check-input'),
    checkAdd: byId('mt-check-add'),
    carry: byId('mt-carry'),
    carryList: byId('mt-carry-list'),
    deleteBtn: byId('mt-delete'),
    cancelDraft: byId('mt-cancel'),
    exportBtn: byId('mt-export'),
    dialog: byId('mt-dialog'),
    dialogTitle: byId('mt-dialog-title'),
    dialogMessage: byId('mt-dialog-message'),
    dialogList: byId('mt-dialog-list'),
    dialogOk: byId('mt-dialog-ok'),
    dialogCancel: byId('mt-dialog-cancel'),
  };

  const storage = App.storage;
  const timeFormat = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' });

  let meetings = M.loadMeetings(storage, KEY);
  let route = { name: 'none', id: null };
  let work = null; // 편집 중인 회의록(사본)
  let workIsDraft = false;
  let saveTimer = null;
  let actionFilter = 'open';
  let terms = [];
  let composing = false;
  let flashStatus = ''; // 편집기를 연 직후 보여 줄 안내(저장 직후 등)
  let assigneeGroups = []; // 담당자별 보기: [{ name, rows }]

  // ---------------------------------------------------------------- 저장 · 공통

  function today() {
    return App.getToday();
  }

  function todosById() {
    return M.indexTodos(App.getTodos());
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function findMeeting(id) {
    return meetings.find((m) => m.id === id) || null;
  }

  function meetingLabel(meeting) {
    if (meeting.title.trim()) return meeting.title.trim();
    return meeting.date ? `${M.formatDateShort(meeting.date, today())} 회의` : '제목 없는 회의';
  }

  function saveMeetings() {
    const ok = M.saveMeetings(storage, KEY, meetings);
    els.storageWarning.hidden = ok;
    publishTitles();
    return ok;
  }

  /** 할 일 화면의 '회의' 배지에 쓸 이름: 회의 날짜(없으면 회의명) */
  function publishTitles() {
    App.setMeetingTitles(
      new Map(meetings.map((m) => [m.id, m.date ? `${M.formatDateShort(m.date, today())} 회의록` : meetingLabel(m)]))
    );
  }

  function loadDraft() {
    if (!storage) return work && workIsDraft ? work : null;
    try {
      const raw = storage.getItem(DRAFT_KEY);
      return raw ? M.sanitizeMeetings([JSON.parse(raw)])[0] || null : null;
    } catch {
      return null;
    }
  }

  function saveDraft(meeting) {
    if (!storage) return;
    try {
      if (meeting) storage.setItem(DRAFT_KEY, JSON.stringify(meeting));
      else storage.removeItem(DRAFT_KEY);
    } catch {
      /* 저장소를 못 써도 이번 세션 동안은 화면에 남아 있다 */
    }
  }

  /** 편집 중인 내용을 반영한다. 저장된 회의록은 잠시 뒤 자동 저장, 초안은 초안 보관함에. */
  function markDirty() {
    if (!work) return;
    clearTimeout(saveTimer);
    if (workIsDraft) {
      saveTimer = setTimeout(() => {
        if (work && workIsDraft) saveDraft(work);
      }, 250);
      return;
    }
    els.saveStatus.textContent = '입력 중…';
    saveTimer = setTimeout(commitWork, AUTOSAVE_MS);
  }

  /** 저장된 회의록의 편집 내용을 저장하고, 연결된 할 일(제목·마감·담당자)도 맞춘다. */
  function commitWork() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (!work || workIsDraft) return;
    const index = meetings.findIndex((m) => m.id === work.id);
    if (index === -1) return;
    work.updatedAt = Date.now();
    meetings = meetings.slice();
    meetings[index] = clone(work);
    saveMeetings();
    syncLinkedTodos(work);
    els.saveStatus.textContent = `저장됨 ${timeFormat.format(new Date())}`;
  }

  function groupTodo(meeting) {
    return meeting && meeting.todoId ? todosById().get(meeting.todoId) || null : null;
  }

  /**
   * 회의 묶음 할 일을 회의록에 맞춘다(제목 = 회의명, 단계 = 액션 아이템).
   * create가 false면 이미 묶음이 있을 때만 맞춘다(묶음을 지운 경우 다시 만들지 않는다).
   * 묶음을 새로 만들었으면 meeting.todoId를 채운다. 액션 수를 돌려준다.
   */
  function syncGroup(meeting, { create = false } = {}) {
    const exists = Boolean(groupTodo(meeting));
    if (!exists && !create) return 0;
    const items = M.groupItems(meeting);
    if (!exists && !items.length) return 0;
    const todoId = exists ? meeting.todoId : M.createId();
    App.update((todos) =>
      Core.syncMeetingGroup(todos, { todoId, meetingId: meeting.id, title: M.groupTitle(meeting), items })
    );
    meeting.todoId = todoId;
    return items.length;
  }

  function syncLinkedTodos(meeting) {
    syncGroup(meeting);
  }

  /**
   * 할 일 쪽에서 상태가 바뀌면(체크·진행 표시) 액션 아이템에 저장된 상태도 맞춘다.
   * 할 일이 나중에 지워져도 회의록에는 마지막 상태가 남는다.
   */
  function syncStatusesFromTodos() {
    const byIdMap = todosById();
    let changed = false;
    meetings = meetings.map((meeting) => {
      let touched = false;
      const actions = meeting.actions.map((action) => {
        const sub = M.linkedSubtask(action, byIdMap, meeting);
        if (!sub) return action;
        const status = Core.getSubtaskStatus(sub);
        if (status === action.status) return action;
        touched = true;
        return { ...action, status };
      });
      if (!touched) return meeting;
      changed = true;
      return { ...meeting, actions };
    });
    if (changed) saveMeetings();
    if (work) {
      for (const action of work.actions) {
        const sub = M.linkedSubtask(action, byIdMap, work);
        if (sub) action.status = Core.getSubtaskStatus(sub);
      }
      if (workIsDraft) saveDraft(work);
    }
  }

  // ---------------------------------------------------------------- 대화상자

  /** 확인 대화상자. 확인을 누르면 true. */
  function ask({ title, message = '', items = [], ok = '확인', cancel = '취소', danger = false }) {
    els.dialogTitle.textContent = title;
    els.dialogMessage.textContent = message;
    els.dialogMessage.hidden = !message;
    els.dialogList.replaceChildren(
      ...items.map((text) => {
        const li = document.createElement('li');
        li.textContent = text;
        return li;
      })
    );
    els.dialogList.hidden = !items.length;
    els.dialogOk.textContent = ok;
    els.dialogOk.classList.toggle('danger', danger);
    els.dialogCancel.textContent = cancel;
    els.dialog.returnValue = '';
    const form = els.dialog.querySelector('form');
    return new Promise((resolve) => {
      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        form.removeEventListener('submit', onSubmit);
        els.dialog.removeEventListener('close', onClose);
        resolve(ok);
      };
      // 버튼을 누르면 submit이 바로 오고, Esc로 닫으면 close만 온다
      const onSubmit = (event) => finish(event.submitter?.value === 'ok');
      const onClose = () => finish(els.dialog.returnValue === 'ok');
      form.addEventListener('submit', onSubmit);
      els.dialog.addEventListener('close', onClose);
      els.dialog.showModal();
      els.dialogCancel.focus();
    });
  }

  // ---------------------------------------------------------------- 주소 · 화면 전환

  function parseRoute(hash) {
    const match = /^#\/meetings(?:\/([^/?#]+))?\/?$/.exec(String(hash || ''));
    if (!match) return { name: 'none', id: null };
    const part = match[1] ? decodeURIComponent(match[1]) : '';
    if (!part) return { name: 'home', id: null };
    if (part === 'new') return { name: 'new', id: null };
    if (part === 'draft') return { name: 'draft', id: null };
    return { name: 'edit', id: part };
  }

  function go(hash) {
    if (location.hash === hash) onRoute();
    else location.hash = hash;
  }

  function onRoute() {
    const next = parseRoute(location.hash);
    const sameEditor = next.name === route.name && next.id === route.id && work;
    // 다른 화면으로 나가기 전에 편집 중인 내용을 저장
    if (!sameEditor && work) {
      if (workIsDraft) saveDraft(work);
      else commitWork();
    }
    route = next;
    if (route.name === 'none') {
      work = null;
      return;
    }
    els.home.hidden = route.name !== 'home';
    els.importView.hidden = route.name !== 'new';
    els.editor.hidden = route.name !== 'draft' && route.name !== 'edit';
    if (route.name === 'draft') {
      if (!sameEditor) {
        const draft = loadDraft();
        if (!draft) return go('#/meetings/new');
        work = draft;
        workIsDraft = true;
        openEditor();
      }
    } else if (route.name === 'edit') {
      if (!sameEditor) {
        const meeting = findMeeting(route.id);
        if (!meeting) return go('#/meetings');
        work = clone(meeting);
        workIsDraft = false;
        openEditor();
      }
    } else {
      work = null;
    }
    if (route.name === 'home') renderHome();
    if (route.name === 'new') renderImport();
  }

  // ---------------------------------------------------------------- 목록 화면

  function dueBadge(due) {
    const badge = document.createElement('span');
    badge.className = 'todo-due mt-due-badge';
    badge.dataset.tone = due.tone;
    badge.textContent = due.tone === 'undecided' ? '마감 미정' : due.label;
    return badge;
  }

  function statusSelect(value, label) {
    const select = document.createElement('select');
    select.className = 'mt-status';
    select.dataset.status = value;
    select.setAttribute('aria-label', label);
    for (const status of M.STATUSES) {
      const option = document.createElement('option');
      option.value = status;
      option.textContent = M.STATUS_LABELS[status];
      option.selected = status === value;
      select.append(option);
    }
    return select;
  }

  /** 액션 아이템 한 줄(목록·이월 항목 공용) */
  function actionListItem(row) {
    const li = document.createElement('li');
    li.className = 'mt-action-item';
    li.dataset.tone = row.due.tone;
    li.dataset.meeting = row.meeting.id;
    li.dataset.action = row.action.id;

    const select = statusSelect(row.status, `‘${row.task}’ 상태`);
    const body = document.createElement('div');
    body.className = 'mt-action-body';
    const task = document.createElement('p');
    task.className = 'mt-action-task';
    task.textContent = row.task || '(내용 없음)';
    const meta = document.createElement('div');
    meta.className = 'mt-action-meta';
    meta.append(dueBadge(row.due));
    if (row.assignee) {
      const who = document.createElement('span');
      who.className = 'todo-assignee';
      who.textContent = row.assignee;
      meta.append(who);
    }
    const source = document.createElement('a');
    source.className = 'mt-source';
    source.href = '#/meetings/' + encodeURIComponent(row.meeting.id);
    source.textContent = (row.meeting.date ? M.formatDateShort(row.meeting.date, today()) + ' · ' : '') + meetingLabel(row.meeting);
    meta.append(source);
    if (row.todo) {
      const reveal = document.createElement('button');
      reveal.type = 'button';
      reveal.className = 'mt-reveal';
      reveal.dataset.todo = row.todo.id;
      reveal.textContent = '할 일 보기';
      meta.append(reveal);
    }
    body.append(task, meta);
    li.append(select, body);
    return li;
  }

  const ACTION_FILTERS = {
    open: (r) => r.status !== 'done',
    urgent: (r) => r.status !== 'done' && (r.due.tone === 'overdue' || r.due.tone === 'imminent'),
    undecided: (r) => r.status !== 'done' && !r.dueDate,
    all: () => true,
    assignee: (r) => r.status !== 'done',
  };
  const FILTER_EMPTY = {
    open: '미완료 액션 아이템이 없어요.',
    urgent: '마감이 임박했거나 지난 액션 아이템이 없어요.',
    undecided: '마감일이 미정인 액션 아이템이 없어요.',
    all: '아직 액션 아이템이 없어요.',
    assignee: '미완료 액션 아이템이 없어요.',
  };

  function renderHome() {
    const now = today();
    const rows = M.collectActions(meetings, App.getTodos(), now);

    // 다음 회의
    const up = M.upcomingMeeting(meetings, now);
    const nodes = [];
    if (!up) {
      const p = document.createElement('p');
      p.className = 'mt-muted';
      p.textContent = '예정된 다음 회의가 없어요.';
      nodes.push(p);
    } else {
      const when = document.createElement('p');
      when.className = 'mt-next-when';
      if (up.date) {
        when.textContent = M.formatDateLong(up.date);
        const time = M.parseDateTime(up.when).time.replace(/^\d{1,2}\s*월\s*\d{1,2}\s*일\s*/, '');
        if (time && time !== up.when) when.textContent += ' ' + time;
        const dday = document.createElement('span');
        dday.className = 'mt-dday';
        dday.textContent = up.diff === 0 ? '오늘' : `D-${up.diff}`;
        when.append(' ', dday);
      } else {
        when.textContent = up.when || '일시 미정';
      }
      nodes.push(when);
      if (up.agenda) {
        const agenda = document.createElement('p');
        agenda.className = 'mt-next-agenda';
        agenda.textContent = '안건: ' + M.paragraphs(up.agenda).join(' · ');
        nodes.push(agenda);
      }
      const src = document.createElement('a');
      src.className = 'mt-source';
      src.href = '#/meetings/' + encodeURIComponent(up.meeting.id);
      src.textContent = '출처: ' + meetingLabel(up.meeting);
      nodes.push(src);
    }
    els.nextBody.replaceChildren(...nodes);

    // 미완료 요약
    const open = rows.filter(ACTION_FILTERS.open);
    els.openCount.textContent = String(open.length);
    const overdue = open.filter((r) => r.due.tone === 'overdue').length;
    const imminent = open.filter((r) => r.due.tone === 'imminent').length;
    const undecided = open.filter((r) => !r.dueDate).length;
    els.openDetail.textContent = open.length
      ? `초과 ${overdue} · 임박 ${imminent} · 마감 미정 ${undecided}`
      : meetings.length ? '모두 끝냈어요!' : '회의록을 추가하면 액션 아이템이 여기에 모여요.';
    els.openDetail.dataset.alert = String(overdue > 0);

    // 액션 아이템 모아 보기
    for (const button of els.filterButtons) {
      const name = button.dataset.actionFilter;
      button.setAttribute('aria-pressed', String(name === actionFilter));
      const n = rows.filter(ACTION_FILTERS[name]).length;
      button.textContent = `${button.textContent.replace(/\s*\d+$/, '')} ${n}`;
    }
    const shown = rows.filter(ACTION_FILTERS[actionFilter]);
    if (actionFilter === 'assignee') {
      assigneeGroups = W.groupByAssignee(shown);
      els.actionList.replaceChildren(...assigneeGroups.map(assigneeGroupItem));
    } else {
      els.actionList.replaceChildren(...shown.map(actionListItem));
    }
    els.actionEmpty.hidden = shown.length > 0;
    els.actionEmpty.textContent = FILTER_EMPTY[actionFilter];

    renderMeetingList();
  }

  /** 담당자 한 명의 남은 액션 아이템 묶음 + [요청 메시지 복사] */
  function assigneeGroupItem(group, index) {
    const li = document.createElement('li');
    li.className = 'mt-assignee-group';
    const head = document.createElement('div');
    head.className = 'mt-assignee-head';
    const name = document.createElement('strong');
    name.className = 'mt-assignee-name';
    name.textContent = group.name;
    const count = document.createElement('span');
    count.className = 'mt-assignee-count';
    const late = group.rows.filter((r) => r.due.tone === 'overdue').length;
    count.textContent = `${group.rows.length}건` + (late ? ` · 기한 지남 ${late}건` : '');
    count.dataset.alert = String(late > 0);
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'btn-small mt-request';
    copy.dataset.group = String(index);
    copy.textContent = '요청 메시지 복사';
    copy.setAttribute('aria-label', `${group.name}에게 보낼 요청 메시지 복사`);
    const status = document.createElement('span');
    status.className = 'mt-copy-status';
    status.setAttribute('role', 'status');
    head.append(name, count, copy, status);
    const list = document.createElement('ul');
    list.className = 'mt-action-list';
    list.append(...group.rows.map(actionListItem));
    li.append(head, list);
    return li;
  }

  function renderMeetingList() {
    const sorted = M.sortMeetings(meetings);
    const shown = sorted.filter((m) => M.matchesMeeting(m, terms));
    const byIdMap = todosById();
    els.list.replaceChildren(
      ...shown.map((meeting) => {
        const li = document.createElement('li');
        const a = document.createElement('a');
        a.className = 'mt-list-item';
        a.href = '#/meetings/' + encodeURIComponent(meeting.id);
        const date = document.createElement('span');
        date.className = 'mt-list-date';
        date.textContent = meeting.date ? M.formatDateLong(meeting.date) : '날짜 없음';
        const title = document.createElement('span');
        title.className = 'mt-list-title';
        title.textContent = meetingLabel(meeting);
        const meta = document.createElement('span');
        meta.className = 'mt-list-meta';
        const actions = meeting.actions.filter((x) => x.task.trim());
        const done = actions.filter((x) => M.actionStatus(x, byIdMap, meeting) === 'done').length;
        const chips = [];
        if (actions.length) chips.push(chip(`액션 ${done}/${actions.length} 완료`, done === actions.length ? 'done' : ''));
        const left = M.uncheckedChecks(meeting).length;
        if (left) chips.push(chip(`확인 필요 ${left}건`, 'warn'));
        if (meeting.next.date) chips.push(chip(`다음 회의 ${M.formatDateShort(meeting.next.date, today())}`, ''));
        if (meeting.attendees) {
          const who = document.createElement('span');
          who.className = 'mt-list-attendees';
          who.textContent = meeting.attendees;
          chips.push(who);
        }
        meta.append(...chips);
        a.append(date, title, meta);
        li.append(a);
        return li;
      })
    );
    els.listEmpty.hidden = shown.length > 0;
    els.listEmpty.textContent = meetings.length
      ? `‘${els.search.value.trim()}’와(과) 일치하는 회의록이 없어요.`
      : '아직 회의록이 없어요. [+ 새 회의록]으로 시작해 보세요.';
    els.searchStatus.textContent = terms.length ? `검색 결과 ${shown.length}건` : '';
    renderDraftBanner();
  }

  function chip(text, tone) {
    const span = document.createElement('span');
    span.className = 'mt-chip';
    if (tone) span.dataset.tone = tone;
    span.textContent = text;
    return span;
  }

  function renderDraftBanner() {
    let banner = byId('mt-draft-banner');
    const draft = loadDraft();
    if (!draft) {
      banner?.remove();
      return;
    }
    if (!banner) {
      banner = document.createElement('p');
      banner.className = 'notice mt-draft-banner';
      banner.id = 'mt-draft-banner';
      els.home.prepend(banner);
    }
    const link = document.createElement('a');
    link.href = '#/meetings/draft';
    link.textContent = '이어서 작성 →';
    banner.replaceChildren(`저장하지 않은 초안(${meetingLabel(draft)})이 있어요. `, link);
  }

  // ---------------------------------------------------------------- 새 회의록(붙여넣기)

  function renderImport() {
    els.promptText.textContent = M.PROMPT;
    els.importError.hidden = true;
    els.copyStatus.textContent = '';
    setTimeout(() => els.paste.focus(), 0);
  }

  async function copyPrompt() {
    const ok = await copyText(M.PROMPT);
    els.copyStatus.textContent = ok
      ? '복사했어요. ChatGPT·Claude 같은 AI 채팅에 붙여넣고 원문을 넣어 보내세요.'
      : '복사하지 못했어요. 아래 ‘요청문 내용 보기’에서 직접 복사해 주세요.';
    if (!ok) els.promptText.closest('details').open = true;
  }

  /** 클립보드에 글을 넣는다. 성공하면 true. */
  async function copyText(text) {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      // file:// 등에서 클립보드 API를 못 쓰면 예전 방식으로
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.append(area);
      area.select();
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
      area.remove();
    }
    return ok;
  }

  /** [복사한 결과 붙여넣기]: 클립보드의 글을 붙여넣고 바로 항목을 나눈다. */
  async function pasteFromClipboard() {
    let text = '';
    try {
      text = await navigator.clipboard.readText();
    } catch {
      showImportError('클립보드를 읽지 못했어요. 아래 칸을 길게 누르거나 Ctrl+V로 붙여넣어 주세요.');
      return;
    }
    if (!text.trim()) {
      showImportError('클립보드가 비어 있어요. AI 채팅에서 정리된 결과를 먼저 복사해 주세요.');
      return;
    }
    els.paste.value = text;
    parsePasted();
  }

  /**
   * 휴대폰의 '공유'로 받은 글(주소의 ?text=…, manifest의 share_target)을 새 회의록으로 연다.
   * 정리본 양식이면 바로 초안으로, 아니면 붙여넣기 칸에 넣어 둔다.
   */
  function takeSharedText() {
    const params = new URLSearchParams(location.search);
    if (!params.has('text') && !params.has('title') && !params.has('url')) return false;
    const text = params.get('text') || [params.get('title'), params.get('url')].filter(Boolean).join('\n');
    history.replaceState(null, '', location.pathname + '#/meetings/new');
    window.dispatchEvent(new HashChangeEvent('hashchange')); // 할 일·일기 화면도 주소를 다시 읽게
    if (!text.trim()) return true;
    els.paste.value = text;
    if (!parsePasted({ quiet: true })) {
      els.importError.textContent = '공유받은 내용을 아래에 넣어 두었어요. 회의록 양식이 아니면 먼저 요약 요청문으로 AI 채팅에서 정리해 주세요.';
      els.importError.hidden = false;
    }
    return true;
  }

  function startDraft(meeting) {
    work = meeting;
    workIsDraft = true;
    saveDraft(work);
    route = { name: 'none', id: null }; // 같은 주소라도 편집기를 새로 연다
    go('#/meetings/draft');
  }

  function parsePasted({ quiet = false } = {}) {
    const text = els.paste.value;
    if (!text.trim()) {
      showImportError('붙여넣은 내용이 없어요.');
      return false;
    }
    const meeting = M.parseMinutes(text, { now: Date.now() });
    const found =
      meeting.title || meeting.purpose || meeting.discussion || meeting.decisions ||
      meeting.actions.length || meeting.checks.length;
    if (!found) {
      if (quiet) return false;
      showImportError(
        '양식을 찾지 못했어요. [회의 정보], [1. 회의 목적 및 배경], [4. 액션 아이템] 같은 항목 제목이 들어 있는지 확인해 주세요. ' +
          '음성 변환 원문이라면 먼저 요약 요청문으로 AI 채팅(ChatGPT·Claude 등)에서 정리해 주세요.'
      );
      return false;
    }
    if (!meeting.actionNote) meeting.actionNote = M.DEFAULT_ACTION_NOTE;
    if (!meeting.footer) meeting.footer = M.DEFAULT_FOOTER;
    els.paste.value = '';
    startDraft(meeting);
    return true;
  }

  function showImportError(message) {
    els.importError.textContent = message;
    els.importError.hidden = false;
    els.paste.focus();
  }

  // ---------------------------------------------------------------- 편집 화면

  function openEditor() {
    fillEditor();
    els.saveStatus.textContent =
      flashStatus || (workIsDraft ? '초안' : `마지막 저장 ${new Date(work.updatedAt).toLocaleString('ko-KR')}`);
    flashStatus = '';
    window.scrollTo({ top: 0 });
  }

  function getPath(obj, path) {
    return path.split('.').reduce((o, k) => (o == null ? o : o[k]), obj);
  }

  function setPath(obj, path, value) {
    const keys = path.split('.');
    const last = keys.pop();
    const target = keys.reduce((o, k) => o[k], obj);
    target[last] = value;
  }

  /** work의 내용을 입력칸에 모두 채운다. */
  function fillEditor() {
    for (const input of els.editor.querySelectorAll('[data-field]')) {
      const value = getPath(work, input.dataset.field);
      input.value = value ?? '';
    }
    els.nextDate.value = work.next.date || '';
    els.draftNote.hidden = !workIsDraft;
    els.deleteBtn.hidden = workIsDraft;
    els.cancelDraft.hidden = !workIsDraft;
    els.registerOption.hidden = !workIsDraft;
    els.editor.querySelector('#mt-save').textContent = workIsDraft ? '저장' : '지금 저장';
    els.actionRows.replaceChildren();
    renderActionRows();
    renderChecks();
    renderSpeakers();
    renderCarry();
  }

  // ---- 발화자

  function renderSpeakers() {
    const numbers = M.findSpeakers(work);
    els.speakers.replaceChildren(
      ...numbers.map((n) => {
        const label = document.createElement('label');
        label.className = 'mt-speaker';
        const name = document.createElement('span');
        name.textContent = `발화자 ${n}`;
        const input = document.createElement('input');
        input.className = 'mt-input';
        input.type = 'text';
        input.maxLength = 30;
        input.placeholder = '실명';
        input.dataset.speaker = String(n);
        label.append(name, input);
        return label;
      })
    );
    els.rename.hidden = numbers.length === 0;
    els.rename.disabled = true;
    const applied = Object.entries(work.speakerNames);
    const parts = [];
    if (applied.length) parts.push('적용됨: ' + applied.map(([n, name]) => `${n} → ${name}`).join(', '));
    if (!numbers.length) parts.push(applied.length ? '남은 발화자 표기가 없어요.' : '본문에 ‘발화자 N’ 표기가 없어요.');
    els.speakerDone.textContent = parts.join(' · ');
    els.speakerDone.hidden = !parts.length;
  }

  function applySpeakerNames() {
    const names = {};
    for (const input of els.speakers.querySelectorAll('[data-speaker]')) {
      if (input.value.trim()) names[input.dataset.speaker] = input.value.trim();
    }
    if (!Object.keys(names).length) return;
    work = M.renameSpeakers(work, names);
    fillEditor();
    markDirty();
    els.saveStatus.textContent = `발화자 ${Object.keys(names).length}명의 이름을 바꿨어요`;
  }

  // ---- 액션 아이템

  function renderActionRows() {
    const byIdMap = todosById();
    const existing = new Map(Array.from(els.actionRows.children, (li) => [li.dataset.id, li]));
    const ids = new Set(work.actions.map((a) => a.id));
    for (const [id, li] of existing) if (!ids.has(id)) li.remove();
    work.actions.forEach((action, index) => {
      let li = existing.get(action.id);
      if (!li) li = createActionRow(action);
      if (els.actionRows.children[index] !== li) els.actionRows.insertBefore(li, els.actionRows.children[index] || null);
      updateActionRow(li, action, index, byIdMap);
    });
    // 저장된 회의록인데 할 일 묶음이 없으면(등록 안 함 · 할 일 쪽에서 삭제) 등록 버튼을 보여 준다
    const hasGroup = Boolean(work.todoId && byIdMap.has(work.todoId));
    els.registerAll.hidden = workIsDraft || hasGroup || !work.actions.some((a) => a.task.trim());
    els.registerAll.textContent = work.todoId ? '할 일에 다시 묶어 등록' : '할 일에 묶어서 등록';
  }

  function createActionRow(action) {
    const li = document.createElement('li');
    li.className = 'mt-action-row';
    li.dataset.id = action.id;

    const no = document.createElement('span');
    no.className = 'mt-action-no';

    const task = document.createElement('textarea');
    task.className = 'mt-input mt-task';
    task.rows = 1;
    task.dataset.afield = 'task';
    task.placeholder = '업무 내용';

    const assignee = document.createElement('input');
    assignee.className = 'mt-input';
    assignee.type = 'text';
    assignee.maxLength = 100;
    assignee.dataset.afield = 'assignee';
    assignee.placeholder = '담당자';

    const due = document.createElement('div');
    due.className = 'mt-due';
    const dueText = document.createElement('input');
    dueText.className = 'mt-input';
    dueText.type = 'text';
    dueText.maxLength = 60;
    dueText.dataset.afield = 'dueText';
    dueText.placeholder = '미정';
    const duePick = document.createElement('input');
    duePick.className = 'mt-date-pick';
    duePick.type = 'date';
    duePick.dataset.afield = 'dueDate';
    const badge = document.createElement('span');
    badge.className = 'todo-due mt-due-badge';
    due.append(dueText, duePick, badge);

    const status = statusSelect(action.status, '상태');
    status.dataset.afield = 'status';

    const tools = document.createElement('div');
    tools.className = 'mt-action-tools';
    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'mt-link-btn';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'icon-btn mt-remove';
    remove.dataset.act = 'remove';
    remove.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6 6 18"/></svg>';
    tools.append(link, remove);

    li.append(no, task, assignee, due, status, tools);
    return li;
  }

  function updateActionRow(li, action, index, byIdMap) {
    const sub = M.linkedSubtask(action, byIdMap, work);
    const status = M.actionStatus(action, byIdMap, work);
    const info = M.dueInfo(action.dueDate, today(), status);
    li.dataset.tone = info.tone;
    li.querySelector('.mt-action-no').textContent = String(index + 1);
    const label = action.task.trim() || `${index + 1}번`;
    for (const input of li.querySelectorAll('[data-afield]')) {
      if (input === document.activeElement) continue; // 입력 중인 칸은 건드리지 않는다
      const field = input.dataset.afield;
      if (field === 'status') {
        input.value = status;
        input.dataset.status = status;
      } else if (field === 'dueDate') {
        input.value = action.dueDate || '';
      } else {
        input.value = action[field] ?? '';
      }
    }
    li.querySelector('[data-afield="task"]').setAttribute('aria-label', `${index + 1}번 업무 내용`);
    li.querySelector('[data-afield="assignee"]').setAttribute('aria-label', `${label} 담당자`);
    li.querySelector('[data-afield="dueText"]').setAttribute('aria-label', `${label} 기한`);
    li.querySelector('[data-afield="dueDate"]').setAttribute('aria-label', `${label} 기한 날짜 고르기`);
    li.querySelector('[data-afield="status"]').setAttribute('aria-label', `${label} 상태`);
    li.querySelector('.mt-remove').setAttribute('aria-label', `${label} 삭제`);
    autoGrow(li.querySelector('.mt-task'));

    const badge = li.querySelector('.mt-due-badge');
    badge.dataset.tone = info.tone;
    badge.textContent = info.tone === 'undecided' ? '마감 미정' : info.label;
    badge.hidden = info.tone === 'later' || info.tone === 'done';

    const link = li.querySelector('.mt-link-btn');
    link.hidden = workIsDraft || !sub;
    link.dataset.act = 'reveal';
    link.textContent = '할 일 보기';
    link.classList.add('linked');
  }

  function autoGrow(area) {
    area.style.height = 'auto';
    area.style.height = area.scrollHeight + 'px';
  }

  function findAction(id) {
    return work.actions.find((a) => a.id === id);
  }

  /** 액션 아이템들을 회의 묶음 할 일 하나로 등록한다(이미 있으면 맞춘다). 묶은 액션 수를 돌려준다. */
  function registerActions(meeting) {
    return syncGroup(meeting, { create: true });
  }

  function setActionStatus(meetingId, actionId, status) {
    const inWork = work && work.id === meetingId ? findAction(actionId) : null;
    const meeting = findMeeting(meetingId);
    const saved = meeting ? meeting.actions.find((a) => a.id === actionId) : null;
    const action = inWork || saved;
    if (!action) return;
    const owner = inWork ? work : meeting;
    const sub = M.linkedSubtask(action, todosById(), owner);
    if (inWork) inWork.status = status;
    if (saved) {
      meetings = meetings.map((m) =>
        m.id !== meetingId ? m : { ...m, actions: m.actions.map((a) => (a.id === actionId ? { ...a, status } : a)) }
      );
      saveMeetings();
    }
    if (workIsDraft && inWork) saveDraft(work);
    if (sub) App.update((todos) => Core.setSubtaskStatus(todos, owner.todoId, actionId, status));
    else refresh();
  }

  // ---- 확인 필요 사항

  function renderChecks() {
    els.checks.replaceChildren(
      ...work.checks.map((check) => {
        const li = document.createElement('li');
        li.className = 'mt-check';
        li.dataset.id = check.id;
        li.classList.toggle('done', check.done);
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = check.done;
        box.dataset.cfield = 'done';
        box.setAttribute('aria-label', `확인 완료: ${check.text}`);
        const text = document.createElement('input');
        text.className = 'mt-input';
        text.type = 'text';
        text.maxLength = 300;
        text.value = check.text;
        text.dataset.cfield = 'text';
        text.setAttribute('aria-label', '확인 필요 사항');
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'icon-btn';
        remove.dataset.act = 'remove-check';
        remove.setAttribute('aria-label', `‘${check.text}’ 삭제`);
        remove.innerHTML =
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6 6 18"/></svg>';
        li.append(box, text, remove);
        return li;
      })
    );
    updateChecksCount();
  }

  function updateChecksCount() {
    const left = M.uncheckedChecks(work).length;
    els.checksCount.textContent = work.checks.length ? (left ? `남은 항목 ${left}건` : '모두 확인했어요') : '';
    els.checksCount.dataset.left = String(left > 0);
  }

  function addCheck() {
    const text = els.checkInput.value.trim();
    if (!text) return;
    work.checks.push({ id: M.createId(), text, done: false });
    els.checkInput.value = '';
    renderChecks();
    markDirty();
    els.checkInput.focus();
  }

  // ---- 이전 회의의 미완료 항목

  function renderCarry() {
    const anchor = { ...work, date: work.date || today(), createdAt: workIsDraft ? Infinity : work.createdAt };
    const rows = M.carryOver(meetings, App.getTodos(), today(), anchor);
    els.carry.hidden = rows.length === 0;
    els.carryList.replaceChildren(...rows.map(actionListItem));
    byId('mt-carry-title').textContent = `이전 회의의 미완료 항목 ${rows.length}건`;
  }

  // ---- 저장 · 삭제 · Word

  async function saveEditor() {
    if (!work) return;
    if (!workIsDraft) {
      commitWork();
      return;
    }
    clearTimeout(saveTimer);
    const meeting = clone(work);
    meeting.createdAt = Date.now();
    meeting.updatedAt = meeting.createdAt;
    let registered = 0;
    if (els.registerOnSave.checked) registered = registerActions(meeting);
    meetings = [...meetings, meeting];
    saveMeetings();
    saveDraft(null);
    work = null;
    route = { name: 'none', id: null };
    flashStatus = registered ? `저장했어요 · 액션 ${registered}건을 할 일 하나로 묶어 등록` : '저장했어요';
    go('#/meetings/' + encodeURIComponent(meeting.id));
  }

  async function exportWord() {
    if (!work) return;
    const left = M.uncheckedChecks(work).filter((c) => c.text.trim());
    if (left.length) {
      const proceed = await ask({
        title: `확인 필요 사항이 ${left.length}건 남아 있어요`,
        message: '확인하지 않은 항목은 Word에 그대로 실려요. 그래도 저장할까요?',
        items: left.map((c) => c.text),
        ok: '그래도 저장',
        cancel: '돌아가서 확인',
      });
      if (!proceed) {
        els.checks.querySelector('.mt-check:not(.done) input[type="text"]')?.focus();
        return;
      }
    }
    if (!workIsDraft) commitWork();
    const byIdMap = todosById();
    Docx.download(work, (action) => M.actionStatus(action, byIdMap, work), M.fileName(work, today()));
    els.saveStatus.textContent = `Word로 저장했어요 (${M.fileName(work, today())})`;
  }

  async function deleteMeeting() {
    if (!work || workIsDraft) return;
    const ok = await ask({
      title: '회의록을 삭제할까요?',
      message: groupTodo(work)
        ? `‘${meetingLabel(work)}’ 회의록과, 할 일 목록에 묶어 둔 액션 아이템(‘${groupTodo(work).title}’)을 함께 삭제해요.`
        : `‘${meetingLabel(work)}’ 회의록을 삭제해요.`,
      ok: '삭제',
      danger: true,
    });
    if (!ok) return;
    clearTimeout(saveTimer);
    const group = groupTodo(work);
    meetings = meetings.filter((m) => m.id !== work.id);
    saveMeetings();
    if (group) App.update((todos) => Core.removeTodo(todos, group.id));
    work = null;
    route = { name: 'none', id: null };
    go('#/meetings');
  }

  async function discardDraft() {
    const ok = await ask({ title: '초안을 버릴까요?', message: '붙여넣은 내용과 고친 내용이 모두 사라져요.', ok: '버리기', danger: true });
    if (!ok) return;
    clearTimeout(saveTimer);
    saveDraft(null);
    work = null;
    route = { name: 'none', id: null };
    go('#/meetings');
  }

  // ---------------------------------------------------------------- 다시 그리기

  /** 할 일·회의록이 바뀌었을 때 지금 화면을 맞춘다(입력 중인 칸은 그대로). */
  function refresh() {
    if (route.name === 'home') renderHome();
    else if (work) {
      renderActionRows();
      renderCarry();
    }
  }

  // ---------------------------------------------------------------- 이벤트

  // 목록 화면
  for (const button of els.filterButtons) {
    button.addEventListener('click', () => {
      actionFilter = button.dataset.actionFilter;
      renderHome();
    });
  }

  els.search.addEventListener('compositionstart', () => { composing = true; });
  els.search.addEventListener('compositionend', () => {
    composing = false;
    terms = M.parseQuery(els.search.value);
    renderMeetingList();
  });
  els.search.addEventListener('input', () => {
    if (composing) return;
    terms = M.parseQuery(els.search.value);
    renderMeetingList();
  });
  els.search.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && els.search.value) {
      els.search.value = '';
      terms = [];
      renderMeetingList();
    }
  });

  // 목록·이월 항목: 상태 변경, 할 일 보기
  for (const list of [els.actionList, els.carryList]) {
    list.addEventListener('change', (event) => {
      const select = event.target.closest('.mt-status');
      if (!select) return;
      const li = select.closest('.mt-action-item');
      setActionStatus(li.dataset.meeting, li.dataset.action, select.value);
    });
    list.addEventListener('click', async (event) => {
      const reveal = event.target.closest('.mt-reveal');
      if (reveal) App.reveal(reveal.dataset.todo, { expand: true });
      const request = event.target.closest('.mt-request');
      if (request) {
        const group = assigneeGroups[Number(request.dataset.group)];
        if (!group) return;
        const ok = await copyText(W.requestMessage(group.name, group.rows, today()));
        const status = request.nextElementSibling;
        status.textContent = ok ? '복사했어요. 카톡·메일에 붙여넣으세요.' : '복사하지 못했어요.';
        setTimeout(() => { status.textContent = ''; }, 6000);
      }
    });
  }

  // 새 회의록
  els.copyPrompt.addEventListener('click', copyPrompt);
  els.parse.addEventListener('click', () => parsePasted());
  els.pasteClipboard.addEventListener('click', pasteFromClipboard);
  els.blank.addEventListener('click', () => {
    const meeting = M.emptyMeeting();
    meeting.date = today();
    startDraft(meeting);
  });
  els.paste.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) parsePasted();
  });

  // 편집 화면: 입력
  els.editor.addEventListener('input', (event) => {
    if (!work) return;
    const target = event.target;

    if (target.dataset.field) {
      const field = target.dataset.field;
      let value = target.value;
      if (field === 'date') value = value || null;
      setPath(work, field, value);
      if (field === 'next.when') {
        work.next.date = M.parseDate(value, work.date);
        els.nextDate.value = work.next.date || '';
      }
      if (field === 'date') {
        work.next.date = M.parseDate(work.next.when, work.date);
        renderCarry();
      }
      markDirty();
      return;
    }

    if (target === els.nextDate) {
      work.next.date = target.value || null;
      const time = (work.next.when.match(/\d{1,2}:\d{2}(\s*[~-]\s*\d{1,2}:\d{2})?/) || [''])[0];
      work.next.when = target.value ? (target.value + (time ? ' ' + time : '')) : '미정';
      els.editor.querySelector('[data-field="next.when"]').value = work.next.when;
      markDirty();
      return;
    }

    if (target.dataset.speaker !== undefined) {
      els.rename.disabled = !Array.from(els.speakers.querySelectorAll('[data-speaker]')).some((i) => i.value.trim());
      return;
    }

    const row = target.closest('.mt-action-row');
    if (row && target.dataset.afield) {
      const action = findAction(row.dataset.id);
      if (!action) return;
      const field = target.dataset.afield;
      if (field === 'task' || field === 'assignee') {
        action[field] = target.value;
        if (field === 'task') autoGrow(target);
      } else if (field === 'dueText') {
        action.dueText = target.value;
        action.dueDate = M.parseDate(target.value, work.date);
      } else if (field === 'dueDate') {
        action.dueDate = target.value || null;
        action.dueText = action.dueDate ? M.formatDateShort(action.dueDate, work.date || today()) : '미정';
      }
      if (field !== 'status') {
        updateActionRow(row, action, work.actions.indexOf(action), todosById());
        markDirty();
      }
      return;
    }

    const check = target.closest('.mt-check');
    if (check && target.dataset.cfield === 'text') {
      const item = work.checks.find((c) => c.id === check.dataset.id);
      if (item) item.text = target.value;
      markDirty();
    }
  });

  els.editor.addEventListener('change', (event) => {
    if (!work) return;
    const target = event.target;
    const row = target.closest('.mt-action-row');
    if (row && target.dataset.afield === 'status') {
      target.dataset.status = target.value;
      if (workIsDraft) {
        findAction(row.dataset.id).status = target.value;
        saveDraft(work);
        renderActionRows();
      } else {
        commitWork();
        setActionStatus(work.id, row.dataset.id, target.value);
      }
      return;
    }
    if (row && target.dataset.afield === 'dueText') {
      // 입력을 마치면 기한 표기를 정리('10/5' → '10월 5일')
      const action = findAction(row.dataset.id);
      if (action && action.dueDate) {
        action.dueText = M.formatDateShort(action.dueDate, work.date || today());
        target.value = action.dueText;
        markDirty();
      } else if (action && !target.value.trim()) {
        action.dueText = '미정';
        target.value = '';
        markDirty();
      }
      return;
    }
    const check = target.closest('.mt-check');
    if (check && target.dataset.cfield === 'done') {
      const item = work.checks.find((c) => c.id === check.dataset.id);
      if (!item) return;
      item.done = target.checked;
      check.classList.toggle('done', item.done);
      updateChecksCount();
      markDirty();
    }
  });

  els.editor.addEventListener('click', async (event) => {
    if (!work) return;
    const button = event.target.closest('button[data-act]');
    if (!button) return;
    const row = button.closest('.mt-action-row');
    const act = button.dataset.act;
    if (act === 'remove' && row) {
      // 묶음 할 일의 해당 단계도 저장할 때 함께 빠진다
      const action = findAction(row.dataset.id);
      work.actions = work.actions.filter((a) => a !== action);
      renderActionRows();
      markDirty();
    } else if (act === 'reveal' && row) {
      commitWork();
      App.reveal(work.todoId, { expand: true });
    } else if (act === 'remove-check') {
      const id = button.closest('.mt-check').dataset.id;
      work.checks = work.checks.filter((c) => c.id !== id);
      renderChecks();
      markDirty();
    }
  });

  els.addAction.addEventListener('click', () => {
    const action = M.emptyAction();
    work.actions.push(action);
    renderActionRows();
    markDirty();
    els.actionRows.lastElementChild?.querySelector('.mt-task')?.focus();
  });

  els.registerAll.addEventListener('click', () => {
    commitWork();
    const n = registerActions(work);
    commitWork();
    renderActionRows();
    els.saveStatus.textContent = n ? `액션 ${n}건을 할 일 하나로 묶어 등록했어요` : '등록할 액션 아이템이 없어요';
  });

  els.rename.addEventListener('click', applySpeakerNames);
  els.speakers.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      applySpeakerNames();
    }
  });

  els.checkAdd.addEventListener('click', addCheck);
  els.checkInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      addCheck();
    }
  });
  // 한 줄 입력칸에서 Enter를 눌러도 폼이 제출(초안 저장)되지 않도록
  els.editor.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target.matches('input:not([type="checkbox"])')) event.preventDefault();
  });

  els.editor.addEventListener('submit', (event) => {
    event.preventDefault();
    saveEditor();
  });
  els.exportBtn.addEventListener('click', exportWord);
  els.deleteBtn.addEventListener('click', deleteMeeting);
  els.cancelDraft.addEventListener('click', discardDraft);

  // 할 일이 바뀌면(체크·상태·삭제) 회의록의 상태와 화면을 맞춘다
  App.onChange(() => {
    syncStatusesFromTodos();
    refresh();
  });

  // 다른 탭에서 바꾼 회의록 반영
  window.addEventListener('storage', (event) => {
    if (event.storageArea !== storage || (event.key !== null && event.key !== KEY)) return;
    meetings = M.loadMeetings(storage, KEY);
    publishTitles();
    if (work && !workIsDraft && !findMeeting(work.id)) {
      work = null;
      route = { name: 'none', id: null };
      go('#/meetings');
      return;
    }
    refresh();
  });

  window.addEventListener('hashchange', onRoute);
  window.addEventListener('pagehide', () => {
    if (!work) return;
    if (workIsDraft) saveDraft(work);
    else commitWork();
  });

  // ---------------------------------------------------------------- 시작

  /**
   * 이전 버전 데이터 옮기기: 액션 아이템마다 따로 만들었던 할 일을 회의별 묶음 하나로 합친다.
   * 각 할 일의 상태(미완·진행·완료)는 묶음의 단계로 그대로 옮긴다.
   */
  function migrateLegacyTodos() {
    const byIdMap = todosById();
    let changed = false;
    const removeIds = [];
    const groups = [];
    meetings = meetings.map((meeting) => {
      if (!meeting.actions.some((a) => a.todoId)) return meeting;
      changed = true;
      let found = false;
      const actions = meeting.actions.map((action) => {
        if (!action.todoId) return action;
        const todo = byIdMap.get(action.todoId);
        if (!todo) return { ...action, todoId: null };
        found = true;
        removeIds.push(todo.id);
        return { ...action, todoId: null, status: Core.getStatus(todo) };
      });
      const next = { ...meeting, actions };
      if (found && !(next.todoId && byIdMap.has(next.todoId))) {
        next.todoId = M.createId();
        groups.push(next);
      }
      return next;
    });
    if (!changed) return;
    saveMeetings();
    if (!removeIds.length && !groups.length) return;
    App.update((todos) => {
      let next = Core.removeMany(todos, removeIds);
      for (const meeting of groups) {
        next = Core.syncMeetingGroup(next, {
          todoId: meeting.todoId,
          meetingId: meeting.id,
          title: M.groupTitle(meeting),
          items: M.groupItems(meeting),
        });
      }
      return next;
    });
  }

  if (!storage) els.storageWarning.hidden = false;
  publishTitles();
  migrateLegacyTodos();
  syncStatusesFromTodos();
  if (!takeSharedText()) onRoute();
})();
