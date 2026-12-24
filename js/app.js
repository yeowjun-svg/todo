/**
 * 할 일 앱의 화면(DOM) 계층.
 * 상태 변경은 모두 TodoCore의 순수 함수로 처리하고, 여기서는 이벤트 연결·저장·렌더링만 맡는다.
 */
(function () {
  'use strict';

  const Core = window.TodoCore;
  const STORAGE_KEY = 'todo-app/todos/v1';
  const SORT_KEY = 'todo-app/sort/v1'; // 'due'(마감일순, 기본) | 'manual'(직접 정렬)
  const MEMOS_KEY = 'todo-app/memos-open/v1'; // 메모 모두 펼치기(이 기기에만)
  const HOLD_AFTER_COMPLETE_MS = 900; // 마감일순에서 완료한 항목이 아래로 내려가기 전 잠시 자리를 지키는 시간
  const FLIP_MS = 300;
  const UNDO_TIMEOUT_MS = 6000;
  const UNDO_SHORTCUT = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘Z' : 'Ctrl+Z';
  const FILTER_LABELS = { all: '전체', active: '남은 일', completed: '완료', overdue: '기한 지남' };
  const BOARD_DONE_LIMIT = 20;
  const SECTION_TITLES = { board: '보드', notes: '기록', report: '주간 업무 보고' };

  const byId = (id) => document.getElementById(id);
  const els = {
    today: byId('today'),
    progressText: byId('progress-text'),
    progressBar: byId('progress-bar'),
    statLinks: Array.from(document.querySelectorAll('.stat[data-filter]')),
    statValues: Array.from(document.querySelectorAll('[data-stat]')),
    dueTodayNote: byId('due-today-note'),
    storageWarning: byId('storage-warning'),
    form: byId('new-todo-form'),
    input: byId('new-todo'),
    dueInput: byId('new-todo-due'),
    timeInput: byId('new-todo-time'),
    preview: byId('composer-preview'),
    tagBar: byId('tag-bar'),
    memoBar: byId('memo-bar'),
    memoToggle: byId('memo-toggle'),
    listHead: byId('list-head'),
    listTitle: byId('list-title'),
    sortButtons: Array.from(document.querySelectorAll('[data-sort]')),
    list: byId('todo-list'),
    empty: byId('empty-state'),
    emptyMessage: byId('empty-message'),
    footer: byId('footer'),
    count: byId('todo-count'),
    toggleAll: byId('toggle-all'),
    clearCompleted: byId('clear-completed'),
    toast: byId('toast'),
    toastMessage: byId('toast-message'),
    toastUndo: byId('toast-undo'),
    announcer: byId('announcer'),
    itemTemplate: byId('todo-item-template'),
    appTitle: byId('app-title'),
    board: byId('board'),
    mainCard: byId('main-card'),
    search: byId('search-input'),
    searchClear: byId('search-clear'),
    searchStatus: byId('search-status'),
    archive: byId('archive'),
    archiveGroups: byId('archive-groups'),
    archiveCount: byId('archive-count'),
    archiveClear: byId('archive-clear'),
    archiveEmpty: byId('archive-empty'),
    archiveEmptyMessage: byId('archive-empty-message'),
    archiveLink: byId('archive-link'),
    memoPanel: byId('memo-panel'),
    memoEmpty: byId('memo-empty'),
    memoEditor: byId('memo-editor'),
    memoCheck: byId('memo-check'),
    memoTitle: byId('memo-title'),
    memoMeta: byId('memo-meta'),
    memoText: byId('memo-text'),
    memoCount: byId('memo-count'),
    memoStatus: byId('memo-status'),
    memoClose: byId('memo-close'),
    calPanel: byId('calendar-panel'),
    calTitle: byId('cal-title'),
    calPrev: byId('cal-prev'),
    calNext: byId('cal-next'),
    calToday: byId('cal-today'),
    calSummary: byId('cal-summary'),
    calGrid: byId('cal-grid'),
    calDetailTitle: byId('cal-detail-title'),
    calShowMonth: byId('cal-show-month'),
    calList: byId('cal-list'),
    calListEmpty: byId('cal-list-empty'),
    calAdd: byId('cal-add'),
    subtaskTemplate: byId('subtask-template'),
    notesView: byId('journal'),
    report: byId('report'),
    viewTabs: Array.from(document.querySelectorAll('.view-tab')),
  };

  const SWIPE_LOCK_PX = 8; // 이만큼 움직여야 가로/세로 의도를 판단
  const SWIPE_COMPLETE_PX = 80; // 오른쪽으로 이 이상 밀면 완료
  const LONG_PRESS_MS = 350; // 터치에서 이만큼 누르고 있으면 항목이 들려 순서를 바꿀 수 있다
  const AUTO_SCROLL_EDGE_PX = 72; // 끄는 중 화면 위/아래 가장자리에 닿으면 자동 스크롤
  const COMPLETE_ANIM_MS = 700; // 체크 애니메이션 길이
  const LEAVE_MS = 800; // 완료 후 현재 보기에서 빠질 때 사라지는 시간
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  const storage = getStorage();
  const itemEls = new Map(); // todo id → <li> (렌더링 사이에 같은 요소를 재사용해 포커스·클릭을 보존)
  let todos = Core.loadTodos(storage, STORAGE_KEY);
  let filter = Core.parseFilter(location.hash);
  let today = Core.toDateString(new Date());
  let editingId = null;
  let undoState = null; // { snapshot, timer }
  let composing = false; // 한글 등 IME 조합 중인지
  let rendering = false;
  let domIdSeq = 0;
  const lingering = new Map(); // 완료 직후 현재 필터에서 빠지지만 사라지는 애니메이션 동안 남겨 둘 항목: id → timer
  const expanded = new Set(); // 단계 목록을 펼친 항목 id
  let gesture = null; // 진행 중인 포인터 제스처(스와이프 또는 순서 바꾸기)
  let selectedId = null; // 메모를 보고 있는 할 일
  let memoBoundId = null; // 메모 입력창에 지금 내용이 채워진 할 일
  let memoTimer = null; // 메모 자동 저장 지연 타이머
  let calYear = Number(today.slice(0, 4)); // 달력에 보이는 연·월
  let calMonth = Number(today.slice(5, 7));
  let calSelected = null; // 달력에서 고른 날짜('YYYY-MM-DD') — 없으면 그 달 전체 목록
  let tagFilter = null; // 태그(프로젝트)로 거르는 중이면 그 태그
  let query = ''; // 검색어 원문
  let terms = []; // 검색 키워드(소문자)
  let sortMode = loadSortMode();
  let memosOpen = loadMemosOpen(); // 목록에서 메모를 모두 펼쳐 보는 중
  const holding = new Map(); // 방금 완료돼 잠시 제자리를 지키는 항목: id → timer
  let skipFlip = false; // 끌어서 놓을 때는 자체 애니메이션을 쓰므로 FLIP 생략
  let openSwipeLi = null; // 왼쪽으로 밀어 버튼이 열린 항목
  let suppressClick = false; // 스와이프 직후 따라오는 click 무시
  let sectionView = sectionOfHash(location.hash); // 'board'(#/board) | 'notes'(#/notes…) | 'report'(#/report) | null(할 일)
  const changeListeners = new Set(); // 할 일 목록이 바뀌면 알림 받을 곳(업무 도구 화면)

  // ---------------------------------------------------------------- 상태 · 저장

  function getStorage() {
    try {
      return window.localStorage;
    } catch {
      return null; // 쿠키/사이트 데이터 차단 등으로 접근 자체가 막힌 경우
    }
  }

  /**
   * 상태를 교체하고 저장·렌더링한다. 바뀐 것이 없으면 false.
   * undoMessage를 주면 직전 상태로 되돌릴 수 있는 토스트를 띄운다.
   */
  function setTodos(next, undoMessage) {
    if (next === todos) return false;
    const previous = todos;
    // 반복 할 일: 완료하면 다음 회차를 만들고, 완료를 풀면 거둬들인다
    const repeated = Core.applyRepeats(next, Date.now(), today);
    if (repeated !== next && !undoMessage) {
      const known = new Set(next.map((t) => t.id));
      const fresh = repeated.filter((t) => !known.has(t.id));
      if (fresh.length === 1) {
        undoMessage = `반복 할 일 ‘${fresh[0].title}’ 다음 회차: ${dueWord(fresh[0].dueDate, fresh[0].dueTime)}`;
      } else if (fresh.length > 1) {
        undoMessage = `반복 할 일 ${fresh.length}건의 다음 회차를 만들었어요`;
      }
    }
    next = repeated;
    todos = next;
    els.storageWarning.hidden = Core.saveTodos(storage, STORAGE_KEY, todos);
    if (undoMessage) offerUndo(previous, undoMessage);
    else dismissUndo(); // 이후 변경이 생기면 예전 스냅숏으로 되돌리면 안 된다
    render();
    notifyChange();
    return true;
  }

  function notifyChange() {
    for (const listener of changeListeners) listener(todos);
  }

  /** 지금 시각 'HH:MM' */
  function nowTime() {
    return Core.toTimeString(new Date());
  }

  /** 마감 설명(시각이 있으면 시각까지) */
  function dueInfo(todo) {
    return Core.describeDue(todo.dueDate, today, todo.completed, { time: todo.dueTime, now: nowTime() });
  }

  /** 마감을 길게: '2026년 12월 20일 (일) 14:00' */
  function dueLong(todo) {
    return Core.formatDateLong(todo.dueDate) + (todo.dueTime ? ' ' + todo.dueTime : '');
  }

  /** 마감일을 짧게: '오늘' · '내일 14:00' · '12월 19일 (금)' */
  function dueWord(date, time) {
    if (!date) return '마감 없음';
    const at = time ? ' ' + time : '';
    const diff = Core.daysBetween(today, date);
    if (diff === 0) return '오늘' + at;
    if (diff === 1) return '내일' + at;
    const { label } = Core.describeDue(date, today, true);
    return `${label} (${Core.formatDateLong(date).slice(-2, -1)})${at}`;
  }

  function sectionOfHash(hash) {
    const match = /^#\/(board|journal|notes|report)(\/|$)/.exec(String(hash || ''));
    if (!match) return null;
    return match[1] === 'journal' ? 'notes' : match[1]; // 예전 일기 주소는 노트로
  }

  function loadSortMode() {
    try {
      const mode = window.localStorage.getItem(SORT_KEY);
      return mode === 'manual' || mode === 'priority' ? mode : 'due';
    } catch {
      return 'due';
    }
  }

  function loadMemosOpen() {
    try {
      return window.localStorage.getItem(MEMOS_KEY) === 'on';
    } catch {
      return false;
    }
  }

  function setMemosOpen(open) {
    memosOpen = open;
    try {
      window.localStorage.setItem(MEMOS_KEY, open ? 'on' : 'off');
    } catch {
      /* 저장소를 못 써도 이번 세션 동안은 적용 */
    }
    render();
  }

  function setSortMode(mode) {
    if (mode === sortMode) return;
    sortMode = mode;
    try {
      window.localStorage.setItem(SORT_KEY, mode);
    } catch {
      /* 저장소를 못 써도 이번 세션 동안은 적용 */
    }
    render();
  }

  /** 화면에 보일 순서. 마감일순·우선순위순이면 정렬하고, 직접 정렬이면 저장된 순서 그대로. 고정한 일은 언제나 맨 위. */
  function orderedTodos() {
    const sorted = sortMode === 'due' ? Core.sortByDue(todos, holding)
      : sortMode === 'priority' ? Core.sortByPriority(todos, holding) : todos;
    return Core.pinnedFirst(sorted, holding);
  }

  /**
   * 마감일순·우선순위순 화면에서 손으로 순서를 옮기면, 지금 보이는 순서를 기준으로 직접 정렬로 전환한다.
   * 옮기기 계산의 바탕이 될 배열을 돌려준다.
   */
  function baseForManualMove() {
    const base = orderedTodos();
    if (sortMode === 'manual') return base;
    sortMode = 'manual';
    try {
      window.localStorage.setItem(SORT_KEY, 'manual');
    } catch {
      /* 무시 */
    }
    setTimeout(() => announce('직접 정렬로 바뀌었어요. 되돌리려면 목록 위에서 정렬을 다시 고르세요.'), 400);
    return base;
  }

  function findTodo(id) {
    return todos.find((todo) => todo.id === id);
  }

  function setFilter(next) {
    filter = next;
    const hash = next === 'all' ? '#/' : '#/' + next;
    if (location.hash !== hash) location.hash = hash;
  }

  // ---------------------------------------------------------------- 렌더링

  function render() {
    rendering = true;
    try {
      // '완료' 현황은 별도 페이지(완료한 일)로 보여 준다.
      const archiveView = filter === 'completed' && !sectionView;
      document.body.dataset.view = sectionView || (archiveView ? 'archive' : 'list');
      els.mainCard.hidden = archiveView || sectionView !== null;
      els.archive.hidden = !archiveView;
      els.notesView.hidden = sectionView !== 'notes';
      els.report.hidden = sectionView !== 'report';
      els.board.hidden = sectionView !== 'board';
      els.appTitle.textContent = SECTION_TITLES[sectionView] || (archiveView ? '완료한 일' : '할 일');
      for (const tab of els.viewTabs) {
        const view = sectionView === 'notes' ? 'records' : sectionView || 'todos';
        const active = tab.dataset.view === view;
        if (active) tab.setAttribute('aria-current', 'page');
        else tab.removeAttribute('aria-current');
      }
      let matched;
      if (archiveView) {
        renderList([]);
        matched = renderArchive();
      } else if (sectionView === 'board') {
        renderList([]);
        matched = renderBoard();
      } else {
        const shown = new Set(
          Core.filterTodos(todos, filter, today)
            .filter((todo) => Core.matchesQuery(todo, terms))
            .filter((todo) => !tagFilter || Core.hasTag(todo, tagFilter))
            .map((todo) => todo.id)
        );
        collectLeavingItems(shown);
        collectHolding();
        const visible = orderedTodos().filter((todo) => shown.has(todo.id) || lingering.has(todo.id));
        renderList(visible);
        renderMemoBar(visible);
        matched = shown.size;
      }
      renderTagBar(archiveView);
      renderStatus(matched, archiveView);
      renderSearchStatus(matched, archiveView);
      renderMemo();
      renderCalendar();
    } finally {
      rendering = false;
    }
  }

  /** [메모 모두 펼치기] 버튼: 지금 목록에 메모가 있을 때만 보인다. */
  function renderMemoBar(visible) {
    const count = visible.filter((todo) => todo.notes.trim()).length;
    els.memoBar.hidden = count === 0;
    els.memoToggle.setAttribute('aria-pressed', String(memosOpen));
    els.memoToggle.textContent = memosOpen ? '메모 모두 접기' : `메모 모두 펼치기 (${count})`;
  }

  /** 보드: 검색어·태그에 맞는 할 일을 지금 정렬 순서로 넘긴다(board.js가 그린다). 맞는 건수를 돌려준다. */
  function renderBoard() {
    if (tagFilter && !todos.some((todo) => Core.hasTag(todo, tagFilter))) tagFilter = null;
    const shown = orderedTodos().filter((todo) => Core.matchesQuery(todo, terms) && (!tagFilter || Core.hasTag(todo, tagFilter)));
    window.TodoBoard?.render({ columns: Core.boardColumns(shown, BOARD_DONE_LIMIT), terms, tag: tagFilter, today, now: nowTime() });
    return shown.length;
  }

  /**
   * 방금 완료되어 현재 보기(남은 일·기한 지남)에서 빠져야 하는 항목은 바로 지우지 않고
   * 완료 애니메이션 → 서서히 사라지는 효과를 보여 준 뒤 제거한다.
   */
  function collectLeavingItems(shown) {
    for (const [id, li] of itemEls) {
      if (shown.has(id) || lingering.has(id) || reducedMotion.matches) continue;
      const todo = findTodo(id);
      if (!todo || !todo.completed || li.dataset.completed !== 'false') continue;
      li.style.setProperty('--h', li.offsetHeight + 'px');
      lingering.set(id, setTimeout(() => finishLeaving(id), LEAVE_MS));
    }
    // 다시 보여야 하는 상태로 돌아온 항목(예: 되돌리기)은 남겨 둘 필요가 없다.
    for (const [id, timer] of lingering) {
      if (shown.has(id) || !findTodo(id)) {
        clearTimeout(timer);
        lingering.delete(id);
      }
    }
  }

  /** 마감일순에서 방금 완료한 항목은 체크 애니메이션이 보이도록 잠깐 제자리에 두었다가 아래로 보낸다. */
  function collectHolding() {
    for (const [id, li] of itemEls) {
      if (holding.has(id) || sortMode === 'manual' || reducedMotion.matches) continue;
      const todo = findTodo(id);
      if (!todo || !todo.completed || li.dataset.completed !== 'false') continue;
      holding.set(id, setTimeout(() => {
        holding.delete(id);
        render();
      }, HOLD_AFTER_COMPLETE_MS));
    }
    for (const [id, timer] of holding) {
      const todo = findTodo(id);
      if (!todo || !todo.completed) {
        clearTimeout(timer);
        holding.delete(id);
      }
    }
  }

  function finishLeaving(id) {
    lingering.delete(id);
    const li = itemEls.get(id);
    if (li) withFocusRecovery(li, render);
    else render();
  }

  /**
   * id 기준으로 기존 <li>를 재사용하며 목록을 맞춘다.
   * 순서가 바뀌거나 위 항목이 사라지면 FLIP 기법으로 각 항목을 새 자리로 미끄러지게 한다.
   */
  function renderList(visible) {
    const animate = !skipFlip && !reducedMotion.matches && els.list.children.length > 0;
    const before = animate
      ? new Map(Array.from(els.list.children, (li) => [li, li.getBoundingClientRect().top]))
      : null;
    reconcileList(visible);
    if (before) playFlip(before);
  }

  function playFlip(before) {
    for (const li of els.list.children) {
      const prev = before.get(li);
      if (prev === undefined || li.classList.contains('dragging')) continue;
      const delta = prev - li.getBoundingClientRect().top;
      if (Math.abs(delta) < 1) continue;
      li.style.transition = 'none';
      li.style.transform = `translateY(${delta}px)`;
      void li.offsetWidth;
      li.style.transition = `transform ${FLIP_MS}ms cubic-bezier(0.2, 0.8, 0.2, 1)`;
      li.style.transform = '';
      clearTimeout(li._flipTimer);
      li._flipTimer = setTimeout(() => { li.style.transition = ''; }, FLIP_MS);
    }
  }

  function reconcileList(visible) {
    const visibleIds = new Set(visible.map((todo) => todo.id));
    for (const [id, li] of itemEls) {
      if (!visibleIds.has(id)) {
        if (li === openSwipeLi) openSwipeLi = null;
        li.remove();
        itemEls.delete(id);
      }
    }
    visible.forEach((todo, index) => {
      let li = itemEls.get(todo.id);
      if (!li) {
        li = createItem(todo);
        itemEls.set(todo.id, li);
      }
      updateItem(li, todo);
      const current = els.list.children[index];
      if (current !== li) els.list.insertBefore(li, current || null);
    });
  }

  function createItem(todo) {
    const li = els.itemTemplate.content.firstElementChild.cloneNode(true);
    li.dataset.id = todo.id;
    const title = li.querySelector('.todo-title');
    const due = li.querySelector('.todo-due');
    const seq = ++domIdSeq;
    title.id = 'todo-title-' + seq;
    due.id = 'todo-due-' + seq;
    const toggle = li.querySelector('.todo-toggle');
    toggle.setAttribute('aria-labelledby', title.id);
    toggle.setAttribute('aria-describedby', due.id);
    const panel = li.querySelector('.subtasks');
    panel.id = 'todo-subtasks-' + seq;
    li.querySelector('.subtask-btn').setAttribute('aria-controls', panel.id);
    li.querySelector('.subtask-summary').setAttribute('aria-controls', panel.id);
    return li;
  }

  function updateItem(li, todo) {
    const title = li.querySelector('.todo-title');
    const due = li.querySelector('.todo-due');
    const editing = todo.id === editingId;

    // 미완료 → 완료로 바뀐 순간에만 체크 애니메이션(첫 렌더링·새로고침 때는 재생하지 않음)
    const wasCompleted = li.dataset.completed;
    li.dataset.completed = String(todo.completed);
    if (wasCompleted === 'false' && todo.completed && !reducedMotion.matches) {
      li.classList.add('just-completed');
      clearTimeout(li._completeTimer);
      li._completeTimer = setTimeout(() => li.classList.remove('just-completed'), COMPLETE_ANIM_MS);
    } else if (!todo.completed) {
      li.classList.remove('just-completed');
    }
    li.classList.toggle('leaving', lingering.has(todo.id));
    if (lingering.has(todo.id) || editing) closeSwipe(li, false);

    li.classList.toggle('completed', todo.completed);
    li.classList.toggle('selected', todo.id === selectedId);
    li.querySelector('.todo-memo').hidden = !todo.notes;
    const status = li.querySelector('.todo-status');
    status.hidden = Core.getStatus(todo) !== 'doing';
    const priority = li.querySelector('.todo-priority');
    priority.hidden = !todo.priority;
    priority.dataset.level = todo.priority || '';
    priority.textContent = Core.PRIORITY_LABELS[todo.priority] || '';
    priority.title = todo.priority ? '우선순위 ' + priority.textContent : '';
    const repeat = li.querySelector('.todo-repeat');
    repeat.hidden = !todo.repeat;
    repeat.textContent = Core.repeatLabel(todo.repeat);
    repeat.title = todo.repeat ? `반복: ${Core.repeatLabel(todo.repeat)} — 완료하면 다음 회차가 생겨요` : '';
    const tagBox = li.querySelector('.todo-tags');
    const tagKey = (todo.tags || []).join('\u0001') + '\u0002' + (tagFilter || '');
    tagBox.hidden = !todo.tags || !todo.tags.length;
    if (tagBox.dataset.key !== tagKey) {
      tagBox.dataset.key = tagKey;
      tagBox.replaceChildren(...(todo.tags || []).map((tag) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'todo-tag';
        b.dataset.tag = tag;
        b.textContent = '#' + tag;
        const on = tagFilter !== null && tag.toLowerCase() === tagFilter.toLowerCase();
        b.setAttribute('aria-pressed', String(on));
        b.title = on ? '태그 거르기 해제' : `#${tag} 할 일만 보기`;
        return b;
      }));
    }
    const assignee = li.querySelector('.todo-assignee');
    assignee.hidden = !todo.assignee;
    assignee.textContent = todo.assignee;
    assignee.title = todo.assignee ? '담당자: ' + todo.assignee : '';
    li.querySelector('.memo-btn').setAttribute('aria-label', `‘${todo.title}’ 메모${todo.notes ? ' (작성됨)' : ''}`);
    li.querySelector('.memo-btn').classList.toggle('has-notes', Boolean(todo.notes));
    const noteLink = li.querySelector('.todo-note');
    noteLink.hidden = !todo.noteId;
    if (todo.noteId) noteLink.href = '#/notes/' + encodeURIComponent(todo.noteId);
    const pinned = todo.pinned === true && !todo.completed;
    li.classList.toggle('pinned', pinned);
    const pin = li.querySelector('.pin-btn');
    pin.setAttribute('aria-pressed', String(pinned));
    pin.setAttribute('aria-label', `‘${todo.title}’ 맨 위에 고정`);
    pin.title = pinned ? '맨 위 고정 풀기' : '맨 위에 고정';
    li.classList.toggle('overdue', Core.isOverdue(todo, today));
    li.classList.toggle('editing', editing);
    li.querySelector('.todo-toggle').checked = todo.completed;
    setHighlighted(title, todo.title);

    if (todo.dueDate) {
      const info = dueInfo(todo);
      const long = dueLong(todo);
      due.hidden = false;
      due.textContent = info.label;
      due.dataset.tone = info.tone;
      due.title = '마감일: ' + long;
      due.setAttribute('aria-label', `마감일 ${long}, ${info.label}`);
    } else {
      due.hidden = true;
      due.textContent = '';
      due.removeAttribute('aria-label');
    }

    li.querySelector('.edit-btn').setAttribute('aria-label', `‘${todo.title}’ 수정`);
    li.querySelector('.delete-btn').setAttribute('aria-label', `‘${todo.title}’ 삭제`);
    li.querySelector('.postpone-btn').setAttribute('aria-label', `‘${todo.title}’ 하루 미루기`);
    li.querySelector('.swipe-label').textContent = todo.completed ? '완료 취소' : '완료';

    const memo = li.querySelector('.todo-notes');
    const memoText = todo.notes.trim();
    // 접어 두었어도 검색어가 메모에 있으면 왜 검색됐는지 보이도록 펼쳐 준다
    memo.hidden = !memoText || !(memosOpen || (terms.length > 0 && Core.findMatches(memoText, terms).length > 0));
    if (!memo.hidden) setHighlighted(memo, memoText);

    updateSubtasks(li, todo);

    const form = li.querySelector('.edit-form');
    if (editing && !form) li.querySelector('.todo-body').after(createEditForm(todo));
    else if (!editing && form) form.remove();
  }

  /** 단계 요약 배지(단계 2/4)와 펼친 단계 목록을 맞춘다. */
  function updateSubtasks(li, todo) {
    const subtasks = todo.subtasks;
    const unit = '단계';
    const done = subtasks.filter((s) => s.completed).length;
    // 검색어가 단계 안에만 있으면 왜 검색됐는지 보이도록 단계 목록을 펼쳐 준다.
    const subtaskMatch = terms.length > 0 && subtasks.some((s) => Core.findMatches(s.title, terms).length > 0);
    const isOpen = expanded.has(todo.id) || subtaskMatch;

    const summary = li.querySelector('.subtask-summary');
    summary.hidden = subtasks.length === 0;
    summary.textContent = `${unit} ${done}/${subtasks.length}`;
    summary.classList.toggle('all-done', subtasks.length > 0 && done === subtasks.length);
    summary.classList.toggle('has-match', subtaskMatch);
    summary.setAttribute('aria-expanded', String(isOpen));
    summary.setAttribute('aria-label', `${unit} ${subtasks.length}개 중 ${done}개 완료, ${isOpen ? '접기' : '펼치기'}`);
    const button = li.querySelector('.subtask-btn');
    button.setAttribute('aria-expanded', String(isOpen));
    button.setAttribute('aria-label', `‘${todo.title}’ 단계 나누기`);
    button.title = '단계 나누기';

    const panel = li.querySelector('.subtasks');
    panel.hidden = !isOpen;
    if (!isOpen) return;

    // 단계 목록도 id 기준으로 요소를 재사용해 체크 중인 포커스를 잃지 않게 한다.
    const list = li.querySelector('.subtask-list');
    const existing = new Map(Array.from(list.children, (el) => [el.dataset.id, el]));
    subtasks.forEach((subtask, index) => {
      let item = existing.get(subtask.id);
      if (!item) {
        item = els.subtaskTemplate.content.firstElementChild.cloneNode(true);
        item.dataset.id = subtask.id;
        const titleId = 'subtask-title-' + ++domIdSeq;
        item.querySelector('.subtask-title').id = titleId;
        item.querySelector('.subtask-toggle').setAttribute('aria-labelledby', titleId);
      }
      existing.delete(subtask.id);
      item.classList.toggle('completed', subtask.completed);
      item.querySelector('.subtask-toggle').checked = subtask.completed;
      setHighlighted(item.querySelector('.subtask-text'), subtask.title);
      item.querySelector('.subtask-delete').setAttribute('aria-label', `단계 ‘${subtask.title}’ 삭제`);
      if (list.children[index] !== item) list.insertBefore(item, list.children[index] || null);
    });
    for (const item of existing.values()) item.remove();

    const full = subtasks.length >= Core.MAX_SUBTASKS;
    li.querySelector('.subtask-form').hidden = full;
    li.querySelector('.subtask-hint').textContent = full
      ? `단계는 최대 ${Core.MAX_SUBTASKS}개까지 만들 수 있어요.`
      : subtasks.length < 2
        ? '큰 일을 2~5개의 작은 단계로 나눠 보세요. 모든 단계를 끝내면 할 일이 완료돼요.'
        : `${Core.MAX_SUBTASKS - subtasks.length}개 더 추가할 수 있어요.`;
  }

  function setExpanded(id, open) {
    if (open) expanded.add(id);
    else expanded.delete(id);
    render();
  }

  function createEditForm(todo) {
    const form = document.createElement('form');
    form.className = 'edit-form';
    form.setAttribute('autocomplete', 'off');

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'edit-input';
    input.value = todo.title;
    input.maxLength = Core.MAX_TITLE_LENGTH;
    input.setAttribute('aria-label', '할 일 수정');
    input.setAttribute('enterkeyhint', 'done');

    const row = document.createElement('div');
    row.className = 'edit-row';

    const dueLabel = document.createElement('label');
    dueLabel.className = 'edit-due-field';
    dueLabel.append('마감일');
    const dueInput = document.createElement('input');
    dueInput.type = 'date';
    dueInput.className = 'due-input edit-due';
    dueInput.value = todo.dueDate || '';
    dueLabel.append(dueInput);

    const timeLabel = document.createElement('label');
    timeLabel.className = 'edit-due-field';
    timeLabel.append('시간');
    const timeInput = document.createElement('input');
    timeInput.type = 'time';
    timeInput.className = 'due-input edit-due edit-time';
    timeInput.value = todo.dueTime || '';
    timeLabel.append(timeInput);

    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'text-btn edit-due-clear';
    clear.textContent = '마감일 없음';

    const save = document.createElement('button');
    save.type = 'submit';
    save.className = 'btn-small';
    save.textContent = '저장';

    const extra = document.createElement('div');
    extra.className = 'edit-row edit-extra';
    const repeatLabel = document.createElement('label');
    repeatLabel.className = 'edit-due-field';
    repeatLabel.append('반복');
    const repeatSelect = document.createElement('select');
    repeatSelect.className = 'edit-repeat';
    for (const [value, text] of [['', '안 함'], ...Core.REPEAT_FREQS.map((f) => [f, Core.REPEAT_LABELS[f]])]) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = text;
      option.selected = (todo.repeat ? todo.repeat.freq : '') === value;
      repeatSelect.append(option);
    }
    repeatLabel.append(repeatSelect);
    const priorityLabel = document.createElement('label');
    priorityLabel.className = 'edit-due-field';
    priorityLabel.append('우선순위');
    const prioritySelect = document.createElement('select');
    prioritySelect.className = 'edit-repeat edit-priority';
    prioritySelect.append(new Option('높음', 'high'), new Option('보통', ''), new Option('낮음', 'low'));
    prioritySelect.value = todo.priority || '';
    priorityLabel.append(prioritySelect);
    const tagLabel = document.createElement('label');
    tagLabel.className = 'edit-due-field edit-tags-field';
    tagLabel.append('태그');
    const tagInput = document.createElement('input');
    tagInput.type = 'text';
    tagInput.className = 'edit-tags';
    tagInput.value = (todo.tags || []).map((t) => '#' + t).join(' ');
    tagInput.placeholder = '#프로젝트 #분류';
    tagInput.setAttribute('enterkeyhint', 'done');
    tagLabel.append(tagInput);
    extra.append(repeatLabel, priorityLabel, tagLabel);

    row.append(dueLabel, timeLabel, clear, save);
    form.append(input, row, extra);
    return form;
  }

  function renderStatus(visibleCount, archiveView) {
    const stats = Core.getStats(todos, today);
    const hasTodos = stats.total > 0;

    // 현황 카드
    for (const el of els.statValues) el.textContent = stats[el.dataset.stat];
    for (const link of els.statLinks) {
      if (link.dataset.filter === filter) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
      const n = stats[link.dataset.filter === 'all' ? 'total' : link.dataset.filter];
      link.setAttribute('aria-label', `${FILTER_LABELS[link.dataset.filter]} ${n}건`);
    }
    els.statLinks.find((l) => l.dataset.filter === 'overdue').classList.toggle('has-items', stats.overdue > 0);
    els.dueTodayNote.hidden = stats.dueToday === 0;
    els.dueTodayNote.textContent = `오늘 마감인 할 일이 ${stats.dueToday}건 있어요.`;

    const percent = hasTodos ? Math.round((stats.completed / stats.total) * 100) : 0;
    els.progressText.textContent = hasTodos ? `완료율 ${percent}%` : '';
    els.progressBar.style.width = percent + '%';

    // 목록 머리 · 푸터
    els.listHead.hidden = !hasTodos;
    const tagPart = tagFilter ? ` · #${tagFilter}` : '';
    els.listTitle.textContent = terms.length
      ? `검색 결과 ${visibleCount}건 · ${FILTER_LABELS[filter]}${tagPart}`
      : `${FILTER_LABELS[filter]} 할 일${tagPart}`;
    for (const button of els.sortButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.sort === sortMode));
    }
    els.footer.hidden = !hasTodos;
    const allDone = hasTodos && stats.active === 0;
    els.toggleAll.textContent = allDone ? '모두 완료 취소' : '모두 완료';
    els.count.textContent = allDone ? '모두 끝냈어요!' : `남은 할 일 ${stats.active}건`;
    els.clearCompleted.hidden = stats.completed === 0;
    els.clearCompleted.textContent = `완료 항목 삭제 (${stats.completed})`;
    els.archiveLink.hidden = stats.completed === 0;
    els.archiveLink.textContent = `완료한 일 ${stats.completed}건 보기 →`;

    els.empty.hidden = visibleCount > 0;
    if (visibleCount === 0) els.emptyMessage.textContent = emptyMessage(hasTodos);

    if (sectionView) document.title = SECTION_TITLES[sectionView];
    else if (archiveView) document.title = `완료한 일 (${stats.completed})`;
    else document.title = stats.active > 0 ? `(${stats.active}) 할 일` : '할 일';
  }

  function emptyMessage(hasTodos) {
    if (hasTodos && terms.length) return `‘${query.trim()}’와(과) 일치하는 할 일이 없어요.`;
    if (hasTodos && tagFilter) return `#${tagFilter} 태그가 붙은 ${filter === 'all' ? '' : FILTER_LABELS[filter] + ' '}할 일이 없어요.`;
    if (!hasTodos) return '아직 할 일이 없어요. 위 입력창에서 첫 할 일을 추가해 보세요.';
    if (filter === 'active') return '남은 일이 없어요. 모두 끝냈네요!';
    if (filter === 'overdue') return '기한이 지난 할 일이 없어요.';
    return '아직 완료한 할 일이 없어요.';
  }

  /** 글자를 넣되, 검색 키워드와 일치하는 부분은 <mark>로 강조한다. 내용이 같으면 DOM을 건드리지 않는다. */
  function setHighlighted(el, text) {
    const key = text + '\u0001' + terms.join('\u0002');
    if (el.dataset.hlKey === key) return;
    el.dataset.hlKey = key;
    el.textContent = '';
    let pos = 0;
    for (const [start, end] of Core.findMatches(text, terms)) {
      if (start > pos) el.append(text.slice(pos, start));
      const mark = document.createElement('mark');
      mark.textContent = text.slice(start, end);
      el.append(mark);
      pos = end;
    }
    if (pos < text.length) el.append(text.slice(pos));
  }

  function renderSearchStatus(matched, archiveView) {
    els.searchClear.hidden = query === '';
    els.search.closest('.search').classList.toggle('has-query', query !== '');
    // 노트에서도 찾아 할 일 아래에 보여 준다(journal.js)
    const noteCount = window.TodoNotes && (!sectionView || sectionView === 'board') ? window.TodoNotes.renderFound(terms) : 0;
    els.searchStatus.textContent = terms.length
      ? `‘${query.trim()}’ 검색 결과: ${archiveView ? '완료한 일' : '할 일'} ${matched}건 · 노트 ${noteCount}건`
      : '';
  }

  function setQuery(value) {
    if (value === query) return;
    if (editingId !== null) finishEditing({ save: true, restoreFocus: false });
    query = value;
    terms = Core.parseQuery(value);
    render();
  }

  // ---------------------------------------------------------------- 태그(프로젝트) 거르기

  function setTagFilter(tag) {
    const next = tag && (!tagFilter || tagFilter.toLowerCase() !== tag.toLowerCase()) ? tag : null;
    if (next === tagFilter) return;
    if (editingId !== null) finishEditing({ save: true, restoreFocus: false });
    tagFilter = next;
    render();
    announce(next ? `#${next} 할 일만 보여 줘요.` : '태그 거르기를 해제했어요.');
  }

  /** 목록 위 태그 막대: 태그마다 남은 일/전체와 진행률. 누르면 그 태그만 본다. */
  function renderTagBar(archiveView) {
    const stats = Core.tagStats(todos, today);
    if (tagFilter && !stats.some((s) => s.tag.toLowerCase() === tagFilter.toLowerCase())) tagFilter = null;
    els.tagBar.hidden = archiveView || stats.length === 0;
    if (els.tagBar.hidden) return;
    const key = JSON.stringify([stats, tagFilter]);
    if (els.tagBar.dataset.key === key) return;
    els.tagBar.dataset.key = key;
    const focusedTag = els.tagBar.contains(document.activeElement) ? document.activeElement.dataset.tag : undefined;
    const label = document.createElement('span');
    label.className = 'tag-bar-label';
    label.textContent = '프로젝트';
    const all = document.createElement('button');
    all.type = 'button';
    all.className = 'tag-chip';
    all.dataset.tag = '';
    all.textContent = '전체';
    all.setAttribute('aria-pressed', String(!tagFilter));
    const chips = stats.map((s) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tag-chip';
      b.dataset.tag = s.tag;
      const on = Boolean(tagFilter) && s.tag.toLowerCase() === tagFilter.toLowerCase();
      b.setAttribute('aria-pressed', String(on));
      const percent = Math.round((s.done / s.total) * 100);
      b.style.setProperty('--p', percent + '%');
      const name = document.createElement('span');
      name.textContent = '#' + s.tag;
      const count = document.createElement('span');
      count.className = 'tag-chip-count';
      count.textContent = `${s.done}/${s.total}`;
      b.append(name, count);
      if (s.overdue) b.dataset.alert = 'true';
      b.setAttribute('aria-label', `#${s.tag}: 전체 ${s.total}건 중 ${s.done}건 완료${s.overdue ? `, 기한 지남 ${s.overdue}건` : ''}`);
      return b;
    });
    els.tagBar.replaceChildren(label, all, ...chips);
    if (focusedTag !== undefined) els.tagBar.querySelector(`[data-tag="${CSS.escape(focusedTag)}"]`)?.focus();
  }

  // ---------------------------------------------------------------- 빠른 입력 미리보기

  /**
   * 추가할 할 일의 마감: 날짜·시간 칸에서 고른 값이 먼저, 없으면 문장에서 찾은 값.
   * 시간만 있으면 날짜는 오늘(그 시각이 지났으면 내일).
   */
  function composerDue(parsed) {
    const picked = Core.normalizeDueDate(els.dueInput.value);
    const pickedTime = Core.normalizeDueTime(els.timeInput.value);
    const time = pickedTime || (parsed && parsed.dueTime) || null;
    const known = picked || (parsed && parsed.dueDate) || null;
    const date = known || (time ? Core.dateForTime(time, today, nowTime()) : null);
    return { date, time, picked, pickedTime, autoDate: Boolean(date && !known) };
  }

  /** 입력창 문장에서 알아들은 날짜·시각·반복·태그를 아래에 보여 준다. */
  function renderPreview() {
    const text = els.input.value;
    const parsed = text.trim() ? Core.parseQuickInput(text, today, nowTime()) : null;
    const due = composerDue(parsed);
    // 시간만 고르면 날짜를 자동으로 잡으므로, 문장에서 찾은 것이 없어도 보여 준다
    if (!parsed || !(parsed.found || due.autoDate)) {
      els.preview.hidden = true;
      els.preview.textContent = '';
      return;
    }
    const parts = [];
    if (due.date) {
      const other = (due.picked && parsed.dueDate && due.picked !== parsed.dueDate) || (due.pickedTime && parsed.dueTime && due.pickedTime !== parsed.dueTime);
      parts.push(['due', '📅 ' + dueWord(due.date, due.time) + (other ? ' (고른 날짜·시간)' : '')]);
    }
    if (parsed.repeat) parts.push(['repeat', '↻ ' + Core.repeatLabel(parsed.repeat)]);
    if (parsed.priority) parts.push(['priority', '우선순위 ' + Core.PRIORITY_LABELS[parsed.priority]]);
    for (const tag of parsed.tags) parts.push(['tag', '#' + tag]);
    const title = document.createElement('span');
    title.className = 'composer-preview-title';
    title.textContent = `‘${parsed.title}’`;
    els.preview.replaceChildren(title, ...parts.map(([kind, label]) => {
      const span = document.createElement('span');
      span.className = 'composer-chip';
      span.dataset.kind = kind;
      span.textContent = label;
      return span;
    }));
    els.preview.hidden = false;
  }

  // ---------------------------------------------------------------- 완료한 일 페이지

  const timeFormat = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' });

  function archiveDateLabel(date) {
    if (date === null) return '완료 날짜 기록 없음';
    const diff = Core.daysBetween(date, today);
    if (diff === 0) return '오늘';
    if (diff === 1) return '어제';
    const long = Core.formatDateLong(date);
    return date.slice(0, 4) === today.slice(0, 4) ? long.replace(/^\d+년 /, '') : long;
  }

  function createArchiveItem(todo) {
    const li = document.createElement('li');
    li.className = 'archive-item';
    li.dataset.id = todo.id;

    const check = document.createElement('span');
    check.className = 'archive-check';
    check.setAttribute('aria-hidden', 'true');

    const body = document.createElement('div');
    body.className = 'archive-body';
    const title = document.createElement('span');
    title.className = 'archive-item-title';
    setHighlighted(title, todo.title);
    const meta = document.createElement('div');
    meta.className = 'archive-meta';
    const parts = [];
    if (todo.completedAt !== null) parts.push(`${timeFormat.format(new Date(todo.completedAt))} 완료`);
    if (todo.dueDate) parts.push(`마감 ${Core.describeDue(todo.dueDate, today, true, { time: todo.dueTime }).label}`);
    if (todo.subtasks.length) {
      const done = todo.subtasks.filter((s) => s.completed).length;
      parts.push(`단계 ${done}/${todo.subtasks.length}`);
    }
    meta.textContent = parts.join(' · ');
    body.append(title, meta);
    if (todo.subtasks.length) {
      const steps = document.createElement('p');
      steps.className = 'archive-steps';
      todo.subtasks.forEach((s, i) => {
        if (i) steps.append(' · ');
        const span = document.createElement('span');
        setHighlighted(span, s.title);
        steps.append(span);
      });
      body.append(steps);
    }

    const actions = document.createElement('div');
    actions.className = 'archive-actions';
    const restore = document.createElement('button');
    restore.type = 'button';
    restore.className = 'text-btn';
    restore.dataset.action = 'restore';
    restore.textContent = '되돌리기';
    restore.setAttribute('aria-label', `‘${todo.title}’ 할 일로 되돌리기`);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'icon-btn archive-delete';
    remove.dataset.action = 'delete';
    remove.title = '삭제';
    remove.setAttribute('aria-label', `‘${todo.title}’ 삭제`);
    remove.append(li.ownerDocument.importNode(
      els.itemTemplate.content.querySelector('.delete-btn svg'), true
    ));
    actions.append(restore, remove);

    li.append(check, body, actions);
    return li;
  }

  /** 완료한 일을 날짜별로 그린다. 그린 항목 수(검색 반영)를 돌려준다. */
  function renderArchive() {
    const matching = todos.filter((todo) => todo.completed && Core.matchesQuery(todo, terms));
    const totalDone = todos.filter((todo) => todo.completed).length;

    // 다시 그린 뒤에도 키보드 포커스를 같은(없으면 같은 위치의) 항목·버튼으로 돌려놓는다.
    const focused = document.activeElement;
    let restore = null;
    if (focused && els.archiveGroups.contains(focused)) {
      const item = focused.closest('.archive-item');
      const items = Array.from(els.archiveGroups.querySelectorAll('.archive-item'));
      restore = { id: item?.dataset.id, action: focused.dataset.action, index: items.indexOf(item) };
    }

    els.archiveGroups.textContent = '';
    for (const group of Core.groupCompletedByDate(matching)) {
      const section = document.createElement('section');
      section.className = 'archive-group';
      const heading = document.createElement('h3');
      heading.className = 'archive-date';
      heading.textContent = archiveDateLabel(group.date);
      const count = document.createElement('span');
      count.className = 'archive-date-count';
      count.textContent = `${group.items.length}건`;
      heading.append(count);
      const list = document.createElement('ul');
      list.className = 'archive-list';
      for (const todo of group.items) list.append(createArchiveItem(todo));
      section.append(heading, list);
      els.archiveGroups.append(section);
    }

    els.archiveCount.textContent = terms.length ? `${matching.length} / ${totalDone}건` : `${totalDone}건`;
    els.archiveClear.hidden = matching.length === 0;
    els.archiveClear.textContent = terms.length ? `검색된 ${matching.length}건 삭제` : '모두 삭제';
    els.archiveEmpty.hidden = matching.length > 0;
    els.archiveEmptyMessage.textContent = totalDone === 0
      ? '아직 완료한 일이 없어요. 할 일을 끝내면 여기에 날짜별로 모여요.'
      : `‘${query.trim()}’와(과) 일치하는 완료한 일이 없어요.`;

    if (restore) {
      const items = Array.from(els.archiveGroups.querySelectorAll('.archive-item'));
      const item = items.find((el) => el.dataset.id === restore.id) ||
        items[Math.min(restore.index, items.length - 1)];
      const target = item?.querySelector(`[data-action="${restore.action}"]`) || item?.querySelector('button');
      (target || els.archive.querySelector('.back-link')).focus();
    }
    return matching.length;
  }

  // ---------------------------------------------------------------- 메모(왼쪽)

  /** 할 일을 선택해 메모 패널에 띄운다. 같은 항목을 다시 고르면 그대로. */
  function selectTodo(id, { focusMemo = false } = {}) {
    if (id !== selectedId) {
      flushMemo();
      selectedId = id;
      render();
    }
    if (focusMemo && selectedId) {
      els.memoText.focus();
      // 메모 창이 뜨면 입력창으로 이동
      const rect = els.memoPanel.getBoundingClientRect();
      if (rect.top < 0 || rect.bottom > window.innerHeight) {
        els.memoPanel.scrollIntoView({ block: 'nearest', behavior: reducedMotion.matches ? 'auto' : 'smooth' });
      }
    }
  }

  function renderMemo() {
    let todo = selectedId ? findTodo(selectedId) : null;
    if (selectedId && !todo) {
      // 선택했던 할 일이 삭제됨
      selectedId = null;
      memoBoundId = null;
      clearTimeout(memoTimer);
      todo = null;
    }
    els.memoEmpty.hidden = Boolean(todo);
    els.memoEditor.hidden = !todo;
    els.memoPanel.classList.toggle('has-selection', Boolean(todo));
    if (!todo) {
      els.memoStatus.textContent = '';
      return;
    }
    els.memoTitle.textContent = todo.title;
    els.memoCheck.classList.toggle('done', todo.completed);
    const meta = [];
    meta.push({ todo: '할 일', doing: '진행 중', done: '완료' }[Core.getStatus(todo)]);
    if (todo.dueDate) meta.push(`마감 ${dueLong(todo)} · ${dueInfo(todo).label}`);
    if (todo.subtasks.length) meta.push(`단계 ${todo.subtasks.filter((s) => s.completed).length}/${todo.subtasks.length}`);
    els.memoMeta.textContent = meta.join(' · ');
    // 입력 중인 내용은 덮어쓰지 않는다: 다른 항목을 골랐거나(입력창 비포커스 상태에서) 다른 탭이 바꾼 경우에만 채운다.
    if (memoBoundId !== todo.id || (document.activeElement !== els.memoText && els.memoText.value !== todo.notes)) {
      els.memoText.value = todo.notes;
      memoBoundId = todo.id;
    }
    els.memoCount.textContent = `${Array.from(els.memoText.value).length} / ${Core.MAX_NOTES_LENGTH}`;
  }

  /** 입력이 멈추면 저장(자동 저장). */
  function scheduleMemoSave() {
    els.memoStatus.textContent = '입력 중…';
    els.memoCount.textContent = `${Array.from(els.memoText.value).length} / ${Core.MAX_NOTES_LENGTH}`;
    clearTimeout(memoTimer);
    memoTimer = setTimeout(flushMemo, 500);
  }

  function flushMemo() {
    clearTimeout(memoTimer);
    memoTimer = null;
    if (!memoBoundId || !findTodo(memoBoundId)) return;
    const changed = setTodos(Core.updateTodo(todos, memoBoundId, { notes: els.memoText.value }));
    if (changed || els.memoStatus.textContent === '입력 중…') {
      els.memoStatus.textContent = `저장됨 ${timeFormat.format(new Date())}`;
    }
  }

  // ---------------------------------------------------------------- 달력(오른쪽)

  const WEEKDAY_NAMES = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];
  const CAL_CHIPS_PER_DAY = 2;

  /** 42칸의 날짜 버튼을 한 번만 만들고, 렌더링 때마다 내용만 바꾼다(포커스 유지). */
  function buildCalendarGrid() {
    for (let i = 0; i < 42; i += 1) {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'cal-day';
      const num = document.createElement('span');
      num.className = 'cal-num';
      const chips = document.createElement('span');
      chips.className = 'cal-chips';
      chips.setAttribute('aria-hidden', 'true');
      cell.append(num, chips);
      els.calGrid.append(cell);
    }
  }

  function chipTone(todo) {
    if (todo.completed) return 'done';
    if (todo.dueDate < today) return 'overdue';
    if (todo.dueDate === today) return 'today';
    return 'normal';
  }

  function renderCalendar() {
    const monthKey = `${calYear}-${String(calMonth).padStart(2, '0')}`;
    els.calTitle.textContent = `${calYear}년 ${calMonth}월`;
    const byDate = Core.groupByDueDate(todos);
    const days = Core.monthGrid(calYear, calMonth);

    Array.from(els.calGrid.children).forEach((cell, i) => {
      const date = days[i];
      const items = byDate.get(date) || [];
      const inMonth = date.slice(0, 7) === monthKey;
      const weekday = i % 7;
      cell.dataset.date = date;
      cell.classList.toggle('other-month', !inMonth);
      cell.classList.toggle('is-today', date === today);
      cell.classList.toggle('sun', weekday === 0);
      cell.classList.toggle('sat', weekday === 6);
      cell.classList.toggle('has-overdue', items.some((t) => chipTone(t) === 'overdue'));
      cell.setAttribute('aria-pressed', String(date === calSelected));
      cell.querySelector('.cal-num').textContent = String(Number(date.slice(8)));

      const chips = cell.querySelector('.cal-chips');
      chips.textContent = '';
      for (const todo of items.slice(0, CAL_CHIPS_PER_DAY)) {
        const chip = document.createElement('span');
        chip.className = 'cal-chip';
        chip.dataset.tone = chipTone(todo);
        chip.textContent = (todo.dueTime ? todo.dueTime + ' ' : '') + todo.title;
        chips.append(chip);
      }
      if (items.length > CAL_CHIPS_PER_DAY) {
        const more = document.createElement('span');
        more.className = 'cal-more';
        more.textContent = `+${items.length - CAL_CHIPS_PER_DAY}`;
        chips.append(more);
      }
      const [, m, d] = date.split('-').map(Number);
      const open = items.filter((t) => !t.completed).length;
      cell.setAttribute('aria-label',
        `${m}월 ${d}일 ${WEEKDAY_NAMES[weekday]}${date === today ? ', 오늘' : ''}` +
        (items.length ? `, 할 일 ${items.length}건${open !== items.length ? `(완료 ${items.length - open}건)` : ''}` : ''));
    });

    // 이번 달 요약
    const monthTodos = todos.filter((t) => t.dueDate && t.dueDate.startsWith(monthKey));
    const monthDone = monthTodos.filter((t) => t.completed).length;
    const monthOverdue = monthTodos.filter((t) => Core.isOverdue(t, today)).length;
    els.calSummary.textContent = monthTodos.length
      ? `이번 달 마감 ${monthTodos.length}건 · 완료 ${monthDone}건` + (monthOverdue ? ` · 기한 지남 ${monthOverdue}건` : '')
      : '이번 달에는 마감일이 있는 할 일이 없어요.';

    // 아래 목록: 고른 날짜의 할 일, 아니면 이번 달 전체(날짜순)
    const showDay = calSelected !== null;
    let list;
    if (showDay) {
      const [y, m, d] = calSelected.split('-').map(Number);
      const weekday = new Date(y, m - 1, d).getDay();
      els.calDetailTitle.textContent = `${m}월 ${d}일 (${WEEKDAY_NAMES[weekday][0]})` + (calSelected === today ? ' · 오늘' : '');
      list = byDate.get(calSelected) || [];
    } else {
      els.calDetailTitle.textContent = `${calMonth}월 할 일`;
      list = Array.from(byDate.keys()).filter((date) => date.startsWith(monthKey)).sort()
        .flatMap((date) => byDate.get(date));
    }
    els.calShowMonth.hidden = !showDay;
    renderCalendarList(list, showDay);
    els.calListEmpty.hidden = list.length > 0;
    els.calListEmpty.textContent = showDay ? '이 날 마감인 할 일이 없어요.' : '이번 달에 마감인 할 일이 없어요.';
    els.calAdd.hidden = !showDay;
    if (showDay) {
      const [, m, d] = calSelected.split('-').map(Number);
      els.calAdd.textContent = `+ ${m}월 ${d}일 마감으로 할 일 추가`;
    }
  }

  function renderCalendarList(list, showDay) {
    const focusedId = els.calList.contains(document.activeElement)
      ? document.activeElement.closest('.cal-item')?.dataset.id
      : null;
    els.calList.textContent = '';
    let lastDate = null;
    for (const todo of list) {
      const li = document.createElement('li');
      li.className = 'cal-item';
      li.dataset.id = todo.id;
      li.dataset.tone = chipTone(todo);
      li.classList.toggle('selected', todo.id === selectedId);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'cal-item-btn';
      const date = document.createElement('span');
      date.className = 'cal-item-date';
      if (!showDay && todo.dueDate !== lastDate) {
        const [, m, d] = todo.dueDate.split('-').map(Number);
        date.textContent = `${m}/${d}`;
      }
      lastDate = todo.dueDate;
      const dot = document.createElement('span');
      dot.className = 'cal-item-dot';
      dot.setAttribute('aria-hidden', 'true');
      const title = document.createElement('span');
      title.className = 'cal-item-title';
      title.textContent = todo.title;
      const status = document.createElement('span');
      status.className = 'cal-item-status';
      status.textContent = todo.completed ? '완료' : dueInfo(todo).label;
      button.append(date, dot, title, status);
      button.setAttribute('aria-label', `${todo.title}, ${dueLong(todo)}, ${status.textContent}. 눌러서 메모 보기`);
      li.append(button);
      els.calList.append(li);
      if (todo.id === focusedId) button.focus();
    }
  }

  function goToMonth(year, month) {
    calYear = year;
    calMonth = month;
    if (calSelected && !calSelected.startsWith(`${year}-${String(month).padStart(2, '0')}`)) calSelected = null;
    renderCalendar();
  }

  function renderToday() {
    const now = new Date();
    els.today.dateTime = Core.toDateString(now);
    els.today.textContent = new Intl.DateTimeFormat('ko-KR', {
      month: 'long',
      day: 'numeric',
      weekday: 'long',
    }).format(now);
  }

  /** 스크린 리더에 짧은 안내를 읽어 준다. */
  function announce(message) {
    els.announcer.textContent = '';
    // 같은 문구가 연달아 와도 다시 읽히도록 비운 뒤 다음 틱에 채운다.
    setTimeout(() => {
      els.announcer.textContent = message;
    }, 50);
  }

  /**
   * 항목이 화면에서 사라지는 동작(삭제, 필터에서 빠지는 완료 처리 등) 뒤에도
   * 키보드 포커스가 페이지 맨 위로 튀지 않도록 근처 항목으로 옮긴다.
   */
  function withFocusRecovery(li, action) {
    const focused = document.activeElement;
    const hadFocus = li.contains(focused);
    const selector = focused && focused.classList.contains('delete-btn') ? '.delete-btn' : '.todo-toggle';
    const index = Array.prototype.indexOf.call(els.list.children, li);
    action();
    if (!hadFocus || li.isConnected) return;
    const items = els.list.children;
    const target = items[Math.min(index, items.length - 1)];
    (target ? target.querySelector(selector) : els.input).focus();
  }

  // ---------------------------------------------------------------- 편집

  function startEditing(id) {
    if (editingId === id) return;
    if (editingId !== null) finishEditing({ save: true, restoreFocus: false });
    if (!findTodo(id)) return;
    editingId = id;
    render();
    const input = itemEls.get(id)?.querySelector('.edit-input');
    if (input) {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
  }

  /**
   * 편집을 끝낸다. save가 true면 입력값(제목·마감일·시간)을 저장(제목이 비면 삭제)하고,
   * restoreFocus가 true면(키보드로 끝낸 경우) 해당 항목의 수정 버튼으로 포커스를 돌려준다.
   */
  function finishEditing({ save, restoreFocus }) {
    const id = editingId;
    if (id === null) return;
    const li = itemEls.get(id);
    const title = li?.querySelector('.edit-input')?.value;
    const dueDate = li?.querySelector('.edit-due')?.value;
    const dueTime = li?.querySelector('.edit-time')?.value;
    const repeatValue = li?.querySelector('.edit-repeat')?.value;
    const priorityValue = li?.querySelector('.edit-priority')?.value;
    const tagsValue = li?.querySelector('.edit-tags')?.value;
    editingId = null; // 렌더링 중 발생하는 blur가 다시 저장하지 않도록 먼저 해제

    const apply = () => {
      const todo = findTodo(id);
      let changed = false;
      if (save && todo && title !== undefined) {
        const deleting = Core.normalizeTitle(title) === '';
        const changes = { title, dueDate: dueDate || null, dueTime: dueTime || null };
        // 시간만 정하면 날짜는 오늘(지난 시각이면 내일)
        if (changes.dueTime && !changes.dueDate && !repeatValue) changes.dueDate = Core.dateForTime(changes.dueTime, today, nowTime());
        if (repeatValue !== undefined) {
          changes.repeat = repeatValue || null;
          // 마감일 없이 반복을 켜면 첫 회차 날짜를 잡아 준다
          if (repeatValue && !changes.dueDate) changes.dueDate = Core.firstRepeatDate({ freq: repeatValue }, today);
        }
        if (priorityValue !== undefined) changes.priority = priorityValue || null;
        if (tagsValue !== undefined) changes.tags = tagsValue;
        const next = Core.updateTodo(todos, id, changes);
        changed = setTodos(next, deleting ? `‘${todo.title}’ 삭제됨` : undefined);
      }
      if (!changed) render();
    };

    if (restoreFocus && li) {
      withFocusRecovery(li, apply);
      if (li.isConnected) li.querySelector('.edit-btn').focus();
    } else {
      apply();
    }
  }

  // ---------------------------------------------------------------- 스와이프

  function swipeActionsWidth(li) {
    return li.querySelector('.swipe-actions').offsetWidth;
  }

  function setRowOffset(li, x) {
    li.querySelector('.todo-row').style.transform = x ? `translateX(${x}px)` : '';
    li.classList.toggle('swipe-right', x > 0);
    li.classList.toggle('swipe-left', x < 0);
    li.classList.toggle('swipe-armed', x >= SWIPE_COMPLETE_PX);
  }

  function openSwipe(li) {
    if (openSwipeLi && openSwipeLi !== li) closeSwipe(openSwipeLi);
    openSwipeLi = li;
    li.classList.add('swipe-open');
    setRowOffset(li, -swipeActionsWidth(li));
  }

  function closeSwipe(li, animate = true) {
    if (!li) return;
    if (openSwipeLi === li) openSwipeLi = null;
    li.classList.remove('swipe-open');
    if (!animate) li.classList.add('swiping');
    setRowOffset(li, 0);
    if (!animate) {
      void li.offsetWidth; // 즉시 원위치(전환 효과 없이)
      li.classList.remove('swiping');
    }
  }

  /** 손가락을 놓았을 때: 충분히 오른쪽이면 완료 토글, 왼쪽이면 버튼 열기, 아니면 제자리. */
  function endSwipe(li, x) {
    li.classList.remove('swiping');
    if (x >= SWIPE_COMPLETE_PX) {
      closeSwipe(li);
      const todo = findTodo(li.dataset.id);
      if (!todo) return;
      setTodos(Core.toggleTodo(todos, todo.id));
      announce(todo.completed ? `‘${todo.title}’ 완료 취소` : `‘${todo.title}’ 완료`);
    } else if (x <= -swipeActionsWidth(li) / 2) {
      openSwipe(li);
    } else {
      closeSwipe(li);
    }
  }

  // ---------------------------------------------------------------- 순서 바꾸기(끌어서 놓기)

  function capturePointer(el, pointerId) {
    try {
      el.setPointerCapture(pointerId);
    } catch {
      /* 합성 이벤트 등 캡처할 수 없는 포인터 */
    }
  }

  /** 항목을 들어 올린다. 다른 항목들의 원래 위치(세로 중앙)를 기억해 두고 이를 기준으로 끼울 자리를 계산한다. */
  function startDrag(g, pageY) {
    if (editingId !== null) finishEditing({ save: true, restoreFocus: false });
    if (openSwipeLi) closeSwipe(openSwipeLi, false);
    const items = Array.from(els.list.children);
    for (const el of items) {
      // 진행 중인 FLIP 애니메이션을 끝내 두어야 끄는 동안 항목이 늦게 따라오지 않는다.
      el.style.transition = '';
      el.style.transform = '';
    }
    const rect = g.li.getBoundingClientRect();
    g.mode = 'drag';
    g.items = items;
    g.from = items.indexOf(g.li);
    g.to = g.from;
    g.slot = rect.height; // 다른 항목이 비켜날 거리
    g.mids = items.map((el) => {
      const r = el.getBoundingClientRect();
      return r.top + window.scrollY + r.height / 2;
    });
    g.grabOffset = pageY - (rect.top + window.scrollY + rect.height / 2);
    g.lastPageY = pageY;
    capturePointer(g.row, g.pointerId);
    els.list.classList.add('reordering');
    g.li.classList.add('dragging');
    if (g.pointerType !== 'mouse' && navigator.vibrate) navigator.vibrate(12);
    announce(`‘${findTodo(g.li.dataset.id)?.title ?? ''}’ 들어 올림. 위아래로 옮긴 뒤 놓으세요.`);
  }

  function moveDrag(g, event) {
    // 화면 가장자리 근처면 목록을 함께 스크롤한다.
    if (event.clientY < AUTO_SCROLL_EDGE_PX) window.scrollBy(0, -12);
    else if (event.clientY > window.innerHeight - AUTO_SCROLL_EDGE_PX) window.scrollBy(0, 12);
    const pageY = event.clientY + window.scrollY;
    g.lastPageY = pageY;

    const dy = pageY - g.startPageY;
    g.li.style.transform = `translateY(${dy}px)`;

    // 들고 있는 항목의 중앙이 다른 항목의 중앙을 넘어서면 그 자리로 끼운다.
    const center = pageY - g.grabOffset;
    let to = g.from;
    g.items.forEach((el, i) => {
      if (i < g.from && center < g.mids[i]) to = Math.min(to, i);
      if (i > g.from && center > g.mids[i]) to = Math.max(to, i);
    });
    g.to = to;
    g.items.forEach((el, i) => {
      if (el === g.li) return;
      let shift = 0;
      if (i < g.from && i >= to) shift = g.slot;
      else if (i > g.from && i <= to) shift = -g.slot;
      el.style.transform = shift ? `translateY(${shift}px)` : '';
    });
  }

  /** 놓으면 새 순서를 저장하고, 들고 있던 항목은 현재 위치에서 제자리로 부드럽게 내려앉는다. */
  function endDrag(g, cancelled) {
    const { li } = g;
    const visualTop = li.getBoundingClientRect().top;
    for (const el of g.items) el.style.transform = '';
    els.list.classList.remove('reordering');
    li.classList.remove('dragging');

    let moved = false;
    if (!cancelled && g.to !== g.from) {
      const target = g.items[g.to];
      const position = g.to > g.from ? 'after' : 'before';
      const base = baseForManualMove();
      skipFlip = true; // 들고 있던 항목은 아래에서 따로 내려앉히고, 나머지는 이미 비켜난 자리에 있다
      try {
        moved = setTodos(Core.moveTodo(base, li.dataset.id, target.dataset.id, position));
      } finally {
        skipFlip = false;
      }
    }

    if (!reducedMotion.matches) {
      const delta = visualTop - li.getBoundingClientRect().top;
      if (delta) {
        li.classList.add('settling');
        li.style.transform = `translateY(${delta}px)`;
        void li.offsetWidth;
        li.style.transform = '';
        setTimeout(() => li.classList.remove('settling'), 250);
      }
    }
    if (moved) announceMove(li);
  }

  function announceMove(li) {
    const position = Array.prototype.indexOf.call(els.list.children, li) + 1;
    const todo = findTodo(li.dataset.id);
    if (todo) announce(`‘${todo.title}’을(를) ${position}번째로 옮겼어요.`);
  }

  function postpone(li) {
    const todo = findTodo(li.dataset.id);
    if (!todo || todo.completed) return;
    closeSwipe(li);
    const next = Core.postponeTodo(todos, todo.id, today);
    const newDue = next.find((t) => t.id === todo.id).dueDate;
    // completed=true로 부르면 D-day 대신 짧은 날짜('12월 13일')를 돌려준다.
    const label = Core.daysBetween(today, newDue) === 1 ? '내일' : Core.describeDue(newDue, today, true).label;
    setTodos(next, `‘${todo.title}’ 마감일을 ${label}로 미뤘어요`);
  }

  function deleteItem(li) {
    const todo = findTodo(li.dataset.id);
    if (!todo) return;
    expanded.delete(todo.id);
    withFocusRecovery(li, () => setTodos(Core.removeTodo(todos, todo.id), `‘${todo.title}’ 삭제됨`));
  }

  // ---------------------------------------------------------------- 되돌리기

  function offerUndo(snapshot, message) {
    dismissUndo();
    undoState = { snapshot, timer: setTimeout(dismissUndo, UNDO_TIMEOUT_MS) };
    els.toastMessage.textContent = message;
    els.toastUndo.title = `되돌리기 (${UNDO_SHORTCUT})`;
    els.toast.hidden = false;
    announce(`${message}. ${UNDO_SHORTCUT}로 되돌릴 수 있어요.`);
  }

  function dismissUndo() {
    if (!undoState) return;
    clearTimeout(undoState.timer);
    undoState = null;
    els.toast.hidden = true;
  }

  function performUndo() {
    if (!undoState) return;
    const { snapshot } = undoState;
    dismissUndo();
    setTodos(snapshot);
    announce('되돌렸어요.');
  }

  function isTextField(el) {
    return (el instanceof HTMLInputElement && el.type === 'text') || el instanceof HTMLTextAreaElement;
  }

  // ---------------------------------------------------------------- 이벤트

  // IME 조합 상태 추적: 한글 입력 중 Enter가 조합 확정과 제출로 두 번 처리되는 문제를 막는다.
  document.addEventListener('compositionstart', () => { composing = true; });
  document.addEventListener('compositionend', () => { composing = false; });

  els.form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (composing) return;
    if (!Core.normalizeTitle(els.input.value)) {
      els.input.value = '';
      els.input.focus();
      return;
    }
    // 문장 속 날짜·시각·반복·태그를 알아듣는다. 날짜·시간 칸에서 고른 값이 있으면 그것이 먼저.
    const parsed = Core.parseQuickInput(els.input.value, today, nowTime());
    const title = Core.normalizeTitle(parsed.title);
    const { date: dueDate, time: dueTime } = composerDue(parsed);
    const id = Core.createId();
    const tags = tagFilter && !parsed.tags.some((t) => t.toLowerCase() === tagFilter.toLowerCase())
      ? [...parsed.tags, tagFilter] // 태그로 거르는 중에 추가하면 그 태그를 붙인다
      : parsed.tags;
    const next = Core.addTodo(todos, title, { id, dueDate, dueTime, tags, repeat: parsed.repeat, priority: parsed.priority });
    els.input.value = '';
    els.dueInput.value = '';
    els.timeInput.value = '';
    renderPreview();
    // 지금 보고 있는 현황에서는 새 항목이 안 보이면 전체 보기로 전환한다.
    if (!Core.filterTodos(next, filter, today).some((todo) => todo.id === id)) setFilter('all');
    // 검색 중인데 새 항목이 검색어와 맞지 않으면, 방금 추가한 일이 안 보이지 않도록 검색을 해제한다.
    if (terms.length && !Core.matchesQuery(next[0], terms)) {
      els.search.value = '';
      query = '';
      terms = [];
    }
    setTodos(next);
    if (document.activeElement === els.dueInput || document.activeElement === els.timeInput) els.input.focus();
    // 마감일순에서는 새 항목이 맨 위가 아닐 수 있으므로 보이게 스크롤하고 잠깐 강조한다.
    const added = itemEls.get(id);
    if (added) {
      added.classList.remove('just-added');
      void added.offsetWidth;
      added.classList.add('just-added');
      setTimeout(() => added.classList.remove('just-added'), 1600);
      if (typeof added.scrollIntoView === 'function') {
        added.scrollIntoView({ block: 'nearest', behavior: reducedMotion.matches ? 'auto' : 'smooth' });
      }
    }
    announce(`‘${title}’ 추가됨` + (dueDate ? `, 마감 ${Core.formatDateLong(dueDate)}${dueTime ? ' ' + dueTime : ''}` : '') +
      (parsed.repeat ? `, ${Core.repeatLabel(parsed.repeat)} 반복` : '') + (tags.length ? `, 태그 ${tags.map((t) => '#' + t).join(' ')}` : ''));
  });

  els.input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !event.isComposing && els.input.value) {
      event.preventDefault();
      els.input.value = '';
      renderPreview();
    }
  });
  els.input.addEventListener('input', renderPreview);
  els.dueInput.addEventListener('change', renderPreview);
  els.timeInput.addEventListener('change', renderPreview);

  els.memoToggle.addEventListener('click', () => setMemosOpen(!memosOpen));
  els.tagBar.addEventListener('click', (event) => {
    const chip = event.target.closest('.tag-chip');
    if (chip) setTagFilter(chip.dataset.tag || null);
  });

  els.list.addEventListener('change', (event) => {
    const li = event.target.closest('.todo');
    if (event.target.matches('.todo-toggle')) {
      withFocusRecovery(li, () => setTodos(Core.toggleTodo(todos, li.dataset.id)));
    } else if (event.target.matches('.subtask-toggle')) {
      const before = findTodo(li.dataset.id);
      setTodos(Core.toggleSubtask(todos, li.dataset.id, event.target.closest('.subtask').dataset.id));
      const after = findTodo(li.dataset.id);
      if (before && after && !before.completed && after.completed) announce(`모든 단계를 끝내 ‘${after.title}’ 완료!`);
    }
  });

  // 편집 폼 안의 버튼을 마우스로 눌러도 입력창 포커스가 빠져 편집이 끝나지 않게 한다.
  els.list.addEventListener('mousedown', (event) => {
    if (event.target.closest('.edit-form button')) event.preventDefault();
  });

  // 스와이프 직후의 click(체크박스 토글, 버튼 등)은 무시한다.
  els.list.addEventListener('click', (event) => {
    if (!suppressClick) return;
    suppressClick = false;
    event.preventDefault();
    event.stopPropagation();
  }, true);

  els.list.addEventListener('click', (event) => {
    const li = event.target.closest('.todo');
    if (!li) return;
    // 열린 스와이프 버튼 밖을 누르면 먼저 닫는다.
    if (li === openSwipeLi && !event.target.closest('.swipe-actions')) {
      closeSwipe(li);
      event.preventDefault();
      return;
    }
    const button = event.target.closest('button');
    if (!button) {
      // 행의 빈 곳이나 제목을 누르면 그 할 일을 선택해 왼쪽 메모에 띄운다.
      if (event.target.closest('.todo-notes')) {
        // 글을 끌어 고르는 중이면 창을 열지 않는다(복사할 수 있게)
        if (window.getSelection().isCollapsed) selectTodo(li.dataset.id, { focusMemo: true });
        return;
      }
      if (event.target.closest('.todo-row') && !event.target.closest('input, a, .edit-form')) selectTodo(li.dataset.id);
      return;
    }
    const id = li.dataset.id;
    const has = (cls) => button.classList.contains(cls);
    if (has('todo-tag')) {
      setTagFilter(button.dataset.tag);
    } else if (has('memo-btn')) {
      selectTodo(id, { focusMemo: true });
    } else if (has('edit-btn')) {
      startEditing(id);
    } else if (has('delete-btn') || has('swipe-delete')) {
      deleteItem(li);
    } else if (has('pin-btn')) {
      setTodos(Core.togglePin(todos, id));
      const on = findTodo(id)?.pinned === true;
      announce(on ? '맨 위에 고정했어요' : '고정을 풀었어요');
      if (event.detail === 0) button.focus({ preventScroll: true }); // 키보드로 눌렀으면 옮겨진 자리에서 포커스 유지
    } else if (has('postpone-btn') || has('swipe-postpone')) {
      postpone(li);
    } else if (has('edit-due-clear')) {
      for (const input of li.querySelectorAll('.edit-due')) input.value = '';
    } else if (has('subtask-summary')) {
      setExpanded(id, !expanded.has(id));
    } else if (has('subtask-btn')) {
      const open = !expanded.has(id);
      setExpanded(id, open);
      if (open) li.querySelector('.subtask-input').focus();
    } else if (has('subtask-delete')) {
      const sub = button.closest('.subtask');
      const subtask = findTodo(id)?.subtasks.find((s) => s.id === sub.dataset.id);
      if (!subtask) return;
      const siblings = Array.from(sub.parentElement.children);
      const index = siblings.indexOf(sub);
      setTodos(Core.removeSubtask(todos, id, subtask.id), `단계 ‘${subtask.title}’ 삭제됨`);
      // 키보드 포커스를 이웃 단계 또는 입력창으로
      if (event.detail === 0) {
        const rest = li.querySelectorAll('.subtask');
        const target = rest[Math.min(index, rest.length - 1)];
        (target ? target.querySelector('.subtask-delete') : li.querySelector('.subtask-input')).focus();
      }
    }
  });

  els.list.addEventListener('dblclick', (event) => {
    if (event.target.closest('button')) return;
    const body = event.target.closest('.todo-body');
    if (body) startEditing(body.closest('.todo').dataset.id);
  });

  els.list.addEventListener('submit', (event) => {
    if (event.target.matches('.edit-form')) {
      event.preventDefault();
      if (composing) return;
      finishEditing({ save: true, restoreFocus: true });
    } else if (event.target.matches('.subtask-form')) {
      event.preventDefault();
      if (composing) return;
      const li = event.target.closest('.todo');
      const input = event.target.querySelector('.subtask-input');
      const title = Core.normalizeTitle(input.value, Core.MAX_SUBTASK_TITLE_LENGTH);
      input.value = '';
      if (!title) return;
      setTodos(Core.addSubtask(todos, li.dataset.id, title));
      announce(`단계 ‘${title}’ 추가됨`);
      if (li.querySelector('.subtask-form').hidden) li.querySelector('.subtask-summary').focus();
    }
  });

  // ---- 제스처 (터치·펜·마우스 공통: Pointer Events)
  //  · 좌우로 밀기 → 스와이프(완료 / 미루기·삭제)
  //  · 위아래로 끌기 → 순서 바꾸기. 마우스는 바로, 터치는 길게 눌러(LONG_PRESS_MS) 항목이 들리면 끈다.
  //    (터치에서 그냥 위아래로 움직이면 평소처럼 스크롤)
  els.list.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (gesture) return; // 두 번째 손가락 무시
    const row = event.target.closest('.todo-row');
    if (!row || event.target.closest('.edit-form')) return;
    const li = row.closest('.todo');
    if (li.classList.contains('editing') || li.classList.contains('leaving')) return;
    if (openSwipeLi && openSwipeLi !== li) closeSwipe(openSwipeLi);
    gesture = {
      li,
      row,
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      startX: event.clientX,
      startY: event.clientY,
      startPageY: event.pageY,
      base: li === openSwipeLi ? -swipeActionsWidth(li) : 0,
      x: 0,
      mode: null, // null(판단 전) | 'swipe' | 'drag'
      pressTimer: null,
    };
    if (event.pointerType !== 'mouse' && li !== openSwipeLi) {
      const g = gesture;
      g.pressTimer = setTimeout(() => {
        if (gesture === g && g.mode === null) startDrag(g, g.startPageY);
      }, LONG_PRESS_MS);
    }
  });

  els.list.addEventListener('pointermove', (event) => {
    const g = gesture;
    if (!g || event.pointerId !== g.pointerId) return;
    const dx = event.clientX - g.startX;
    const dy = event.clientY - g.startY;

    if (g.mode === null) {
      if (Math.abs(dx) < SWIPE_LOCK_PX && Math.abs(dy) < SWIPE_LOCK_PX) return;
      clearTimeout(g.pressTimer);
      if (Math.abs(dx) > Math.abs(dy)) {
        g.mode = 'swipe';
        g.li.classList.add('swiping');
        capturePointer(g.row, event.pointerId);
      } else if (g.pointerType === 'mouse') {
        startDrag(g, g.startPageY);
      } else {
        gesture = null; // 터치로 위아래 → 스크롤
        return;
      }
    }

    event.preventDefault();
    if (g.mode === 'drag') {
      moveDrag(g, event);
      return;
    }
    const width = g.li.offsetWidth;
    const limitLeft = -swipeActionsWidth(g.li);
    let x = g.base + dx;
    if (x < limitLeft) x = limitLeft + (x - limitLeft) * 0.25; // 끝에서 고무줄처럼 버티는 효과
    x = Math.max(-width * 0.8, Math.min(x, width * 0.6));
    g.x = x;
    setRowOffset(g.li, x);
  });

  function onPointerEnd(event) {
    const g = gesture;
    if (!g || event.pointerId !== g.pointerId) return;
    gesture = null;
    clearTimeout(g.pressTimer);
    if (g.mode === null) return;
    suppressClick = true; // 제스처 직후 따라오는 click(체크박스 토글 등) 무시
    setTimeout(() => { suppressClick = false; }, 0);
    if (g.mode === 'drag') {
      endDrag(g, event.type === 'pointercancel');
      return;
    }
    if (event.type === 'pointercancel') {
      g.li.classList.remove('swiping');
      if (g.li === openSwipeLi) openSwipe(g.li);
      else closeSwipe(g.li);
      return;
    }
    endSwipe(g.li, g.x);
  }
  els.list.addEventListener('pointerup', onPointerEnd);
  els.list.addEventListener('pointercancel', onPointerEnd);

  // 끌어서 옮기는 동안에는 터치 스크롤·길게 누르기 메뉴를 막는다.
  els.list.addEventListener('touchmove', (event) => {
    if (gesture && gesture.mode === 'drag') event.preventDefault();
  }, { passive: false });
  els.list.addEventListener('contextmenu', (event) => {
    if (gesture && gesture.pointerType !== 'mouse') event.preventDefault();
  });

  // ---- 키보드로 순서 바꾸기: 항목 안에서 Alt + ↑/↓
  els.list.addEventListener('keydown', (event) => {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    const li = event.target.closest('.todo');
    if (!li || li.classList.contains('editing') || event.target.closest('.subtasks')) return;
    event.preventDefault();
    const items = Array.from(els.list.children).filter((el) => !el.classList.contains('leaving'));
    const index = items.indexOf(li);
    const neighbour = items[index + (event.key === 'ArrowUp' ? -1 : 1)];
    if (!neighbour) return;
    const position = event.key === 'ArrowUp' ? 'before' : 'after';
    const focused = document.activeElement;
    if (setTodos(Core.moveTodo(baseForManualMove(), li.dataset.id, neighbour.dataset.id, position))) {
      focused.focus(); // 같은 <li>를 재사용하므로 포커스가 그대로 따라간다
      announceMove(li);
    }
  });

  // 목록 바깥을 누르거나 Esc를 누르면 열린 스와이프 버튼을 닫는다.
  document.addEventListener('pointerdown', (event) => {
    if (openSwipeLi && !openSwipeLi.contains(event.target)) closeSwipe(openSwipeLi);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && openSwipeLi) closeSwipe(openSwipeLi);
  });

  els.list.addEventListener('keydown', (event) => {
    if (!event.target.closest('.edit-form') || event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      finishEditing({ save: false, restoreFocus: true });
    } else if (event.key === 'Enter' && event.target.matches('.edit-due')) {
      event.preventDefault(); // 날짜 입력칸에서도 Enter로 저장
      finishEditing({ save: true, restoreFocus: true });
    }
  });

  // 포커스가 편집 폼(제목·마감일·버튼) 밖으로 나가면 저장한다.
  els.list.addEventListener('focusout', (event) => {
    if (rendering) return;
    const form = event.target.closest('.edit-form');
    if (!form || form.contains(event.relatedTarget)) return;
    // 날짜 선택 팝업처럼 포커스가 잠시 흔들리는 경우를 위해 다음 틱에 최종 위치를 확인한다.
    setTimeout(() => {
      if (editingId === null || !form.isConnected || form.contains(document.activeElement)) return;
      if (!document.hasFocus()) return; // 다른 창·탭으로 잠깐 전환한 경우에는 편집 상태 유지
      finishEditing({ save: true, restoreFocus: false });
    }, 0);
  });

  for (const button of els.sortButtons) {
    button.addEventListener('click', () => {
      setSortMode(button.dataset.sort);
      announce(button.dataset.sort === 'due' ? '마감일이 가까운 순서로 정렬했어요.' : '직접 정한 순서로 보여 줘요.');
    });
  }

  els.toggleAll.addEventListener('click', () => {
    setTodos(Core.toggleAll(todos, Core.countActive(todos) > 0));
  });

  els.clearCompleted.addEventListener('click', (event) => {
    const count = todos.length - Core.countActive(todos);
    if (!setTodos(Core.clearCompleted(todos), `완료 항목 ${count}건 삭제됨`)) return;
    // 키보드로 눌렀다면(detail === 0) 사라진 버튼 대신 다른 곳에 포커스를 둔다.
    if (event.detail === 0) (els.footer.hidden ? els.input : els.toggleAll).focus();
  });

  els.toastUndo.addEventListener('click', (event) => {
    performUndo();
    if (event.detail === 0) els.input.focus();
  });

  document.addEventListener('keydown', (event) => {
    if (!undoState || event.defaultPrevented || event.isComposing) return;
    const isUndoKey = (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey &&
      (event.key === 'z' || event.key === 'Z' || event.code === 'KeyZ');
    if (!isUndoKey) return;
    // 글자가 들어 있는 입력창에서는 브라우저 기본 '입력 취소'를 그대로 둔다.
    if ((isTextField(event.target) && event.target.value !== '') || event.target.isContentEditable) return;
    event.preventDefault();
    performUndo();
  });

  // ---- 검색
  els.search.addEventListener('input', () => setQuery(els.search.value));
  els.search.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.isComposing) return;
    event.preventDefault();
    if (els.search.value) {
      els.search.value = '';
      setQuery('');
    } else {
      els.search.blur();
    }
  });
  els.searchClear.addEventListener('click', () => {
    els.search.value = '';
    setQuery('');
    els.search.focus();
  });
  // '/' 또는 Ctrl/⌘+K로 검색창으로 이동
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.isComposing) return;
    const inField = isTextField(event.target) || event.target.isContentEditable ||
      event.target instanceof HTMLSelectElement || (event.target instanceof HTMLInputElement && event.target.type !== 'checkbox');
    const slash = event.key === '/' && !inField && !event.ctrlKey && !event.metaKey && !event.altKey;
    const cmdK = (event.ctrlKey || event.metaKey) && (event.key === 'k' || event.key === 'K');
    if (!slash && !cmdK) return;
    if (sectionView && sectionView !== 'board') return; // 노트·주간보고 화면에는 할 일 검색창이 없다
    event.preventDefault();
    els.search.focus();
    els.search.select();
  });

  // ---- 완료한 일 페이지
  els.archiveGroups.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) {
      const item = event.target.closest('.archive-item');
      if (item) selectTodo(item.dataset.id);
      return;
    }
    const todo = findTodo(button.closest('.archive-item').dataset.id);
    if (!todo) return;
    if (button.dataset.action === 'restore') {
      setTodos(Core.toggleTodo(todos, todo.id), `‘${todo.title}’ 할 일로 되돌림`);
    } else if (button.dataset.action === 'delete') {
      setTodos(Core.removeTodo(todos, todo.id), `‘${todo.title}’ 삭제됨`);
    }
  });
  els.archiveClear.addEventListener('click', () => {
    const ids = todos.filter((t) => t.completed && Core.matchesQuery(t, terms)).map((t) => t.id);
    if (!ids.length) return;
    setTodos(Core.removeMany(todos, ids), `완료한 일 ${ids.length}건 삭제됨`);
    els.archive.querySelector('.back-link').focus();
  });

  window.addEventListener('hashchange', () => {
    const nextSection = sectionOfHash(location.hash);
    const next = nextSection ? filter : Core.parseFilter(location.hash);
    if (next === filter && nextSection === sectionView) return;
    if (editingId !== null) finishEditing({ save: true, restoreFocus: false });
    filter = next;
    sectionView = nextSection;
    render();
  });

  // 다른 탭에서 바뀐 내용을 반영한다.
  window.addEventListener('storage', (event) => {
    if (event.storageArea !== storage || (event.key !== null && event.key !== STORAGE_KEY)) return;
    todos = Core.loadTodos(storage, STORAGE_KEY);
    if (editingId !== null && !findTodo(editingId)) editingId = null;
    dismissUndo();
    render();
    notifyChange();
  });

  // 편집 중에 페이지를 떠나도 입력한 내용을 저장한다.
  window.addEventListener('pagehide', () => {
    finishEditing({ save: true, restoreFocus: false });
    flushMemo();
  });

  // ---- 메모
  els.memoText.addEventListener('input', scheduleMemoSave);
  els.memoText.addEventListener('blur', flushMemo);
  els.memoClose.addEventListener('click', () => {
    flushMemo();
    const id = selectedId;
    selectedId = null;
    render();
    if (sectionView === 'board') window.TodoBoard?.focusCard(id);
    else itemEls.get(id)?.querySelector('.memo-btn')?.focus();
  });

  // 메모 창: 바깥(어두운 배경)을 누르거나 Esc를 누르면 닫는다
  els.memoPanel.addEventListener('click', (event) => {
    if (event.target === els.memoPanel) els.memoClose.click();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.isComposing || !selectedId) return;
    if (!els.memoPanel.getClientRects().length || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    event.stopPropagation(); // 메모 창만 닫고, 뒤쪽의 다른 Esc 동작(입력 지우기 등)은 하지 않는다
    els.memoClose.click();
  }, true);

  // ---- 달력
  els.calPrev.addEventListener('click', () => {
    const { year, month } = Core.addMonths(calYear, calMonth, -1);
    goToMonth(year, month);
  });
  els.calNext.addEventListener('click', () => {
    const { year, month } = Core.addMonths(calYear, calMonth, 1);
    goToMonth(year, month);
  });
  els.calToday.addEventListener('click', () => {
    calSelected = today;
    goToMonth(Number(today.slice(0, 4)), Number(today.slice(5, 7)));
  });
  els.calGrid.addEventListener('click', (event) => {
    const cell = event.target.closest('.cal-day');
    if (!cell) return;
    const date = cell.dataset.date;
    calSelected = calSelected === date ? null : date; // 같은 날짜를 다시 누르면 이번 달 전체로
    const year = Number(date.slice(0, 4));
    const month = Number(date.slice(5, 7));
    if (year !== calYear || month !== calMonth) goToMonth(year, month);
    else renderCalendar();
  });
  els.calShowMonth.addEventListener('click', () => {
    calSelected = null;
    renderCalendar();
    els.calDetailTitle.focus?.();
  });
  els.calList.addEventListener('click', (event) => {
    const item = event.target.closest('.cal-item');
    if (!item) return;
    selectTodo(item.dataset.id);
    const li = itemEls.get(item.dataset.id);
    if (li) {
      li.scrollIntoView({ block: 'nearest', behavior: reducedMotion.matches ? 'auto' : 'smooth' });
      li.classList.remove('just-added');
      void li.offsetWidth;
      li.classList.add('just-added');
      setTimeout(() => li.classList.remove('just-added'), 1600);
    }
  });
  els.calAdd.addEventListener('click', () => {
    if (!calSelected) return;
    if (filter === 'completed') setFilter('all');
    els.dueInput.value = calSelected;
    render();
    els.input.focus();
    els.input.scrollIntoView({ block: 'nearest', behavior: reducedMotion.matches ? 'auto' : 'smooth' });
  });

  // 페이지를 켜 둔 채 날짜가 바뀌면 D-day·기한 지남을 다시 계산한다.
  // 오늘 시각이 있는 할 일은 그 시각이 지날 때 표시(‘14:00 지남’)도 바꾼다.
  let lastTick = nowTime();
  setInterval(() => {
    const now = Core.toDateString(new Date());
    const time = nowTime();
    const passed = todos.some((t) => !t.completed && t.dueDate === today && t.dueTime && t.dueTime >= lastTick && t.dueTime < time);
    lastTick = time;
    if (now === today) {
      if (passed) render();
      return;
    }
    today = now;
    renderToday();
    render();
    notifyChange();
  }, 60 * 1000);

  // ---------------------------------------------------------------- 업무 도구 화면과 주고받는 창구

  window.TodoApp = Object.freeze({
    storage,
    getTodos: () => todos,
    getToday: () => today,
    /** fn(현재 목록) → 새 목록. 바뀌면 저장·렌더링하고 true. undoMessage를 주면 되돌리기 토스트. */
    update(fn, undoMessage) {
      return setTodos(fn(todos), undoMessage);
    },
    refresh: render,
    /** 보드에서 쓰는 동작: 메모 창 열기 · 태그로 거르기(null이면 해제) · 문장으로 추가 */
    openMemo: (id) => selectTodo(id),
    toggleTag: setTagFilter,
    quickAdd(text) {
      const { title, ...rest } = Core.parseQuickInput(text, today, nowTime());
      const tags = tagFilter && !rest.tags.some((t) => t.toLowerCase() === tagFilter.toLowerCase()) ? [...rest.tags, tagFilter] : rest.tags;
      if (setTodos(Core.addTodo(todos, title, { ...rest, tags }))) announce(`‘${title}’ 추가됨`);
    },
    onChange(listener) {
      changeListeners.add(listener);
    },
    /** 할 일 화면으로 가서 그 할 일을 골라(메모 열기) 보여 준다. expand면 단계 목록도 펼친다. */
    reveal(id, { expand = false } = {}) {
      if (!findTodo(id)) return;
      if (expand) expanded.add(id);
      if (query) {
        els.search.value = '';
        els.searchClear.hidden = true;
        setQuery('');
      }
      // 완료한 일 페이지에서는 완료 항목만, 기한 지남 보기에서는 지난 항목만 보이므로 필요하면 전체로
      const todo = findTodo(id);
      if (tagFilter && !Core.hasTag(todo, tagFilter)) tagFilter = null;
      if ((filter === 'completed' && !todo.completed) || (filter !== 'completed' && filter !== 'all' && !Core.filterTodos([todo], filter, today).length)) {
        filter = 'all';
      }
      sectionView = null;
      location.hash = filter === 'all' ? '#/' : '#/' + filter;
      selectedId = null;
      selectTodo(id);
      requestAnimationFrame(() => {
        const li = itemEls.get(id);
        if (!li) return;
        li.scrollIntoView({ block: 'center', behavior: reducedMotion.matches ? 'auto' : 'smooth' });
        li.classList.remove('just-added');
        void li.offsetWidth;
        li.classList.add('just-added');
        setTimeout(() => li.classList.remove('just-added'), 1600);
      });
    },
  });

  // ---------------------------------------------------------------- 시작

  renderToday();
  buildCalendarGrid();
  if (!storage) els.storageWarning.hidden = false;
  render();
})();
