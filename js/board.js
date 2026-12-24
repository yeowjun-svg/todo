/**
 * 보드 화면(#/board) — 할 일을 할 일 | 진행 중 | 완료 세 칸으로 보고 옮긴다.
 * 무엇을 보여 줄지(검색·태그·정렬)는 app.js가 정해 TodoBoard.render로 넘긴다. 옮기면 상태만 바뀌고 순서는 정렬을 따른다.
 */
(function () {
  'use strict';

  const Core = window.TodoCore;
  const App = window.TodoApp;
  const root = document.getElementById('board');
  const LABELS = { todo: '할 일', doing: '진행 중', done: '완료' };
  const ORDER = Object.keys(LABELS);
  const HOLD_MS = 350; // 휴대폰: 길게 눌러 들기(짧게 밀면 스크롤)
  const MOVE_PX = 6;
  const EDGE_PX = 48;

  const lists = Object.fromEntries(ORDER.map((s) => [s, root.querySelector(`[data-list="${s}"]`)]));
  const counts = Object.fromEntries(ORDER.map((s) => [s, root.querySelector(`[data-count="${s}"]`)]));
  const columns = root.querySelector('.board-columns');
  const tagNote = document.getElementById('board-tag');
  const more = document.getElementById('board-more');
  const form = document.getElementById('board-form');

  let lastKey = '';
  let drag = null;
  let pending = null; // 끄는 동안 들어온 그리기 요청
  let suppressClick = false;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function highlight(node, text, terms) {
    let at = 0;
    for (const [start, end] of Core.findMatches(text, terms)) {
      node.append(text.slice(at, start), el('mark', '', text.slice(start, end)));
      at = end;
    }
    node.append(text.slice(at));
  }

  function moveButton(todo, status, icon) {
    const button = el('button', 'board-move', icon);
    button.type = 'button';
    button.dataset.to = status;
    button.title = `${LABELS[status]}(으)로 옮기기`;
    button.setAttribute('aria-label', `‘${todo.title}’ ${LABELS[status]}(으)로 옮기기`);
    return button;
  }

  function card(todo, status, view) {
    const li = el('li', 'board-card');
    li.dataset.id = todo.id;
    li.dataset.status = status;
    li.classList.toggle('overdue', Core.isOverdue(todo, view.today));
    const title = el('button', 'board-title');
    title.type = 'button';
    title.title = '눌러서 메모 열기';
    if (todo.pinned && status !== 'done') title.append('📌 ');
    highlight(title, todo.title, view.terms);

    const meta = el('div', 'board-meta');
    if (todo.dueDate) {
      const info = Core.describeDue(todo.dueDate, view.today, todo.completed, { time: todo.dueTime, now: view.now });
      const due = el('span', 'todo-due', info.label);
      due.dataset.tone = info.tone;
      meta.append(due);
    }
    if (todo.priority) {
      const level = el('span', 'todo-priority', Core.PRIORITY_LABELS[todo.priority]);
      level.dataset.level = todo.priority;
      meta.append(level);
    }
    if (todo.subtasks.length) meta.append(el('span', 'board-sub', `단계 ${todo.subtasks.filter((s) => s.completed).length}/${todo.subtasks.length}`));
    if (todo.notes) meta.append(el('span', 'todo-memo', '메모'));
    for (const tag of todo.tags || []) {
      const b = el('button', 'todo-tag', '#' + tag);
      b.type = 'button';
      b.dataset.tag = tag;
      b.title = `#${tag} 할 일만 보기`;
      meta.append(b);
    }

    const at = ORDER.indexOf(status);
    const moves = el('div', 'board-moves');
    if (at > 0) moves.append(moveButton(todo, ORDER[at - 1], '‹'));
    if (at < ORDER.length - 1) moves.append(moveButton(todo, ORDER[at + 1], '›'));
    li.append(title, meta, moves);
    return li;
  }

  /** view: { columns: {todo, doing, done, doneTotal}, terms, tag, today, now } */
  function render(view) {
    if (drag && drag.active) {
      pending = view;
      return;
    }
    const key = JSON.stringify(view);
    if (key === lastKey) return;
    lastKey = key;
    const active = root.contains(document.activeElement) ? document.activeElement : null;
    const focus = active && active.closest('.board-card') ? { id: active.closest('.board-card').dataset.id, title: active.classList.contains('board-title') } : null;

    for (const status of ORDER) {
      const items = view.columns[status];
      counts[status].textContent = String(status === 'done' ? view.columns.doneTotal : items.length);
      lists[status].replaceChildren(...(items.length
        ? items.map((todo) => card(todo, status, view))
        : [el('li', 'board-empty', view.terms.length || view.tag ? '맞는 일이 없어요' : status === 'doing' ? '시작한 일을 여기로 옮겨 보세요' : '비어 있어요')]));
    }
    tagNote.hidden = !view.tag;
    tagNote.textContent = view.tag ? `#${view.tag}만 보는 중 ✕` : '';
    const hidden = view.columns.doneTotal - view.columns.done.length;
    more.hidden = hidden <= 0;
    more.textContent = `완료한 일 ${hidden}건 더 보기 →`;

    if (focus) {
      const li = root.querySelector(`.board-card[data-id="${CSS.escape(focus.id)}"]`);
      li?.querySelector(focus.title ? '.board-title' : '.board-move:last-child')?.focus({ preventScroll: true });
    }
  }

  function moveCard(id, status) {
    const todo = App.getTodos().find((t) => t.id === id);
    if (!todo || Core.getStatus(todo) === status) return;
    // 반복 할 일을 완료하면 app.js가 '다음 회차' 안내를 띄우므로 문구를 넘기지 않는다
    const message = todo.repeat && status === 'done' ? undefined : `‘${todo.title}’ → ${LABELS[status]}`;
    App.update((todos) => Core.setStatus(todos, id, status), message);
  }

  root.addEventListener('click', (event) => {
    if (suppressClick) {
      suppressClick = false;
      event.preventDefault();
      return;
    }
    const button = event.target.closest('button');
    if (!button) return;
    const li = button.closest('.board-card');
    if (button === tagNote) App.toggleTag(null);
    else if (button.dataset.tag) App.toggleTag(button.dataset.tag);
    else if (button.dataset.to) moveCard(li.dataset.id, button.dataset.to);
    else if (button.classList.contains('board-title')) App.openMemo(li.dataset.id);
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const input = form.elements.title;
    if (!Core.normalizeTitle(input.value)) return;
    App.quickAdd(input.value);
    input.value = '';
    input.focus();
  });

  // ---------------------------------------------------------------- 끌어서 옮기기

  function columnAt(x, y) {
    return document.elementFromPoint(x, y)?.closest('.board-column') || null;
  }

  function lift() {
    drag.active = true;
    clearTimeout(drag.timer);
    const rect = drag.li.getBoundingClientRect();
    drag.dx = drag.x - rect.left;
    drag.dy = drag.y - rect.top;
    drag.ghost = drag.li.cloneNode(true);
    drag.ghost.classList.add('board-ghost');
    drag.ghost.style.width = rect.width + 'px';
    document.body.append(drag.ghost);
    drag.li.classList.add('lifted');
    root.classList.add('dragging');
    if (drag.type !== 'mouse' && navigator.vibrate) navigator.vibrate(12);
    follow();
    drag.scroll = setInterval(edgeScroll, 16);
  }

  function follow() {
    drag.ghost.style.left = drag.x - drag.dx + 'px';
    drag.ghost.style.top = drag.y - drag.dy + 'px';
    drag.over = columnAt(drag.x, drag.y);
    for (const column of root.querySelectorAll('.board-column')) column.classList.toggle('over', column === drag.over);
  }

  /** 화면 가장자리에 대면 옆 칸(휴대폰)이나 위아래로 넘긴다. */
  function edgeScroll() {
    const box = columns.getBoundingClientRect();
    if (drag.x < box.left + EDGE_PX) columns.scrollLeft -= 8;
    else if (drag.x > box.right - EDGE_PX) columns.scrollLeft += 8;
    if (drag.y < EDGE_PX) window.scrollBy(0, -8);
    else if (drag.y > window.innerHeight - EDGE_PX) window.scrollBy(0, 8);
    follow();
  }

  function finish(commit) {
    if (!drag) return;
    const { li, ghost, over, active, timer, scroll } = drag;
    clearTimeout(timer);
    clearInterval(scroll);
    drag = null;
    if (!active) return;
    ghost.remove();
    li.classList.remove('lifted');
    root.classList.remove('dragging');
    for (const column of root.querySelectorAll('.board-column')) column.classList.remove('over');
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 0);
    if (pending) {
      const view = pending;
      pending = null;
      render(view);
    }
    if (commit && over) moveCard(li.dataset.id, over.dataset.status);
  }

  columns.addEventListener('pointerdown', (event) => {
    const li = event.target.closest('.board-card');
    if (drag || !li || event.button !== 0 || event.target.closest('.board-move, .todo-tag')) return;
    drag = { li, id: event.pointerId, type: event.pointerType, x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, active: false, over: null };
    if (event.pointerType !== 'mouse') drag.timer = setTimeout(lift, HOLD_MS);
  });
  window.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (drag.active) return follow();
    if (Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < MOVE_PX) return;
    if (drag.type === 'mouse') lift();
    else finish(false); // 길게 누르기 전에 움직이면 스크롤
  });
  window.addEventListener('pointerup', (event) => {
    if (drag && event.pointerId === drag.id) finish(true);
  });
  window.addEventListener('pointercancel', (event) => {
    if (drag && event.pointerId === drag.id) finish(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && drag && drag.active) finish(false);
  });
  columns.addEventListener('touchmove', (event) => {
    if (drag && drag.active) event.preventDefault();
  }, { passive: false });
  columns.addEventListener('contextmenu', (event) => {
    if (drag && drag.type !== 'mouse') event.preventDefault();
  });

  /** 메모 창을 닫은 뒤 보던 카드로 포커스를 돌려준다. */
  function focusCard(id) {
    root.querySelector(`.board-card[data-id="${CSS.escape(id)}"] .board-title`)?.focus({ preventScroll: true });
  }

  window.TodoBoard = Object.freeze({ render, focusCard });
  App.refresh(); // 주소가 #/board인 채로 열었을 때
})();
