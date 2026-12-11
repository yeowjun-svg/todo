/**
 * 일기 화면(DOM 계층) — 노션식 블록 편집기. 순수 로직은 JournalCore, 할 일은 app.js가 연 TodoApp 창구로만 바꾼다.
 *
 * 주소:
 *   #/journal              오늘 일기
 *   #/journal/YYYY-MM-DD   그 날의 일기
 *   #/journal/template     새 일기의 양식 고치기
 *
 * 할 일 연동(양방향):
 *   할 일 블록에 날짜를 달거나 [할 일로 등록]을 누르면 할 일이 생기고, 그 뒤로는 내용·날짜·체크가 서로 반영된다.
 *   블록을 지우거나 다른 종류로 바꾸면 연결된 할 일도 지워진다(할 일 화면의 토스트로 되돌릴 수 있음).
 *   할 일 쪽에서 지우면 블록은 남고 연결만 끊긴다.
 */
(function () {
  'use strict';

  const J = window.JournalCore;
  const Core = window.TodoCore;
  const App = window.TodoApp;

  const KEY = 'todo-app/journal/v1';
  const SAVE_MS = 400;
  const PUSH_MS = 700;
  const TEMPLATE = J.TEMPLATE_KEY;
  const DATE_ROUTE = /^#\/journal\/(\d{4}-\d{2}-\d{2})$/;

  const byId = (id) => document.getElementById(id);
  const els = {
    root: byId('journal'),
    storageWarning: byId('jr-storage-warning'),
    results: byId('jr-results'),
    resultsTitle: byId('jr-results-title'),
    resultsClose: byId('jr-results-close'),
    resultsList: byId('jr-results-list'),
    resultsEmpty: byId('jr-results-empty'),
    page: byId('jr-page'),
    prevDay: byId('jr-prev-day'),
    nextDay: byId('jr-next-day'),
    dateTitle: byId('jr-date-title'),
    dateSub: byId('jr-date-sub'),
    saveStatus: byId('jr-save-status'),
    start: byId('jr-start'),
    startTemplate: byId('jr-start-template'),
    startBlank: byId('jr-start-blank'),
    blocks: byId('jr-blocks'),
    foot: byId('jr-page-foot'),
    deleteBtn: byId('jr-delete'),
    calTitle: byId('jr-cal-title'),
    calPrev: byId('jr-cal-prev'),
    calNext: byId('jr-cal-next'),
    calToday: byId('jr-cal-today'),
    calGrid: byId('jr-cal-grid'),
    calCount: byId('jr-cal-count'),
    search: byId('jr-search-input'),
    collect: byId('jr-collect-select'),
    recent: byId('jr-recent'),
    recentEmpty: byId('jr-recent-empty'),
    templateLink: byId('jr-template-link'),
    exportJson: byId('jr-export-json'),
    exportMd: byId('jr-export-md'),
    importBtn: byId('jr-import'),
    importFile: byId('jr-import-file'),
    slash: byId('jr-slash'),
    blockMenu: byId('jr-block-menu'),
    dialog: byId('mt-dialog'),
    dialogTitle: byId('mt-dialog-title'),
    dialogMessage: byId('mt-dialog-message'),
    dialogList: byId('mt-dialog-list'),
    dialogOk: byId('mt-dialog-ok'),
    dialogCancel: byId('mt-dialog-cancel'),
  };

  const PLACEHOLDERS = {
    text: '‘/’를 눌러 블록 추가',
    h1: '제목 1',
    h2: '제목 2',
    h3: '제목 3',
    bullet: '목록',
    number: '목록',
    todo: '할 일 · 계획',
    quote: '인용',
    callout: '결심, 다짐처럼 강조할 내용',
  };
  const TYPE_NAMES = Object.fromEntries(J.COMMANDS.map((c) => [c.type, c.label]));
  const RESULT_MARKERS = { bullet: '•', number: '•', quote: '❝', callout: '💡', h1: '#', h2: '#', h3: '#', text: '', todo: '☐' };

  const storage = App.storage;
  const timeFormat = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' });
  let plaintextOnly = true; // contenteditable="plaintext-only" 지원 여부(첫 블록을 만들 때 확인)

  let store = J.loadStore(storage, KEY);
  let date = null; // 열린 일기 날짜('YYYY-MM-DD') 또는 TEMPLATE. 다른 화면이면 null
  let blocks = null; // 열린 페이지의 블록(편집용 사본). 일기가 없으면 null
  let linked = new Set(); // 할 일에 마지막으로 반영한 연결 id들
  const dirty = new Set(); // 할 일에 아직 반영하지 않은 블록 id(입력 중)
  let saveTimer = null;
  let pushTimer = null;
  let pushing = false; // 우리가 할 일을 바꾸는 중(그 알림은 무시)
  let today = App.getToday();
  let calYear = Number(today.slice(0, 4));
  let calMonth = Number(today.slice(5, 7));
  let results = null; // { kind: 'search'|'collect', ... } 검색 결과·모아 보기를 보여 주는 중
  let searchTimer = null;
  let slash = null; // { id, start, items, index } '/' 메뉴
  let menu = null; // { id, items, index } 블록 메뉴
  let composing = false;
  let splitAfterComposition = null; // 한글 조합 중 Enter → 조합이 끝난 뒤 나눌 블록 id
  let shiftEnter = false;
  let drag = null;

  // ---------------------------------------------------------------- 주소

  function parseRoute(hash) {
    const h = String(hash || '');
    if (!/^#\/journal(\/|$)/.test(h)) return null;
    if (h === '#/journal/' + TEMPLATE) return TEMPLATE;
    const match = DATE_ROUTE.exec(h);
    if (match && Core.normalizeDueDate(match[1])) return match[1];
    return today;
  }

  function isDate(value) {
    return value !== null && value !== TEMPLATE;
  }

  function go(target) {
    const hash = '#/journal/' + target;
    if (location.hash === hash) onRoute();
    else location.hash = hash;
  }

  function onRoute() {
    const target = parseRoute(location.hash);
    if (target === null) {
      if (date !== null) {
        flush();
        closeSlash();
        closeMenu();
        date = null;
        blocks = null;
      }
      return;
    }
    // '#/journal'만 열었으면 주소에 오늘 날짜를 적어 둔다(뒤로 가기·새로고침에도 같은 날)
    if (!DATE_ROUTE.test(location.hash) && target !== TEMPLATE) {
      history.replaceState(null, '', '#/journal/' + target);
    }
    if (target !== date) {
      flush();
      open(target);
    }
    if (results) closeResults(false);
  }

  function open(target) {
    closeSlash();
    closeMenu();
    date = target;
    dirty.clear();
    if (target === TEMPLATE) {
      blocks = structuredClone(store.template || J.defaultTemplate());
    } else {
      const entry = store.entries[target];
      blocks = entry ? structuredClone(entry.blocks) : null;
      calYear = Number(target.slice(0, 4));
      calMonth = Number(target.slice(5, 7));
    }
    linked = new Set(J.linkedTodoIds(blocks || []));
    els.saveStatus.textContent = '';
    renderPage();
    renderBlocks();
    renderSide();
  }

  // ---------------------------------------------------------------- 저장 · 할 일 연동

  function setStatus(text) {
    els.saveStatus.textContent = text;
  }

  function persist() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (!blocks || date === null) return;
    const now = Date.now();
    if (date === TEMPLATE) {
      store = { ...store, template: blocks.map((b) => J.createBlock(b.type, b.text, { id: b.id })) };
    } else {
      const prev = store.entries[date];
      const copy = structuredClone(blocks);
      const entry = prev ? { ...prev, blocks: copy, updatedAt: now } : J.createEntry(date, copy, now);
      store = { ...store, entries: { ...store.entries, [date]: entry } };
    }
    const ok = J.saveStore(storage, KEY, store);
    els.storageWarning.hidden = ok;
    setStatus(ok ? '저장됨 · ' + timeFormat.format(new Date(now)) : '저장 실패');
    renderPage();
    renderSide();
  }

  function scheduleSave() {
    setStatus('저장 중…');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(persist, SAVE_MS);
  }

  function schedulePush() {
    clearTimeout(pushTimer);
    pushTimer = setTimeout(syncTodos, PUSH_MS);
  }

  /** 미뤄 둔 저장·할 일 반영을 지금 한다(화면을 떠날 때 등). */
  function flush() {
    if (pushTimer) syncTodos();
    if (saveTimer) persist();
  }

  /**
   * 열린 일기의 할 일 블록을 할 일 목록에 반영한다:
   * 날짜가 생긴 블록은 등록하고(force에 든 블록은 날짜 없이도), 연결된 블록은 내용·날짜·체크를 맞추고,
   * 사라진 연결(블록 삭제·종류 변경)은 할 일에서도 지운다.
   */
  function syncTodos(force = new Set()) {
    clearTimeout(pushTimer);
    pushTimer = null;
    dirty.clear();
    if (!blocks || !isDate(date)) return;
    const current = new Set(J.linkedTodoIds(blocks));
    const removed = Array.from(linked).filter((id) => !current.has(id));
    const before = App.getTodos();
    const removedTitles = before.filter((t) => removed.includes(t.id)).map((t) => t.title);
    let added = 0;
    pushing = true;
    try {
      App.update((todos) => {
        let next = todos;
        blocks.forEach((block, i) => {
          if (!J.needsLink(block) && !(force.has(block.id) && block.type === 'todo' && !block.todoId)) return;
          const result = J.linkBlock(next, block, date);
          if (result.block === block) return;
          next = result.todos;
          blocks[i] = result.block;
          added += 1;
        });
        next = J.pushBlocksToTodos(next, blocks);
        if (removed.length) next = Core.removeMany(next, removed);
        return next;
      }, removedTitles.length
        ? removedTitles.length === 1
          ? `일기에서 지운 계획 ‘${removedTitles[0]}’도 할 일에서 삭제됨`
          : `일기에서 지운 계획 ${removedTitles.length}건도 할 일에서 삭제됨`
        : undefined);
    } finally {
      pushing = false;
    }
    linked = new Set(J.linkedTodoIds(blocks));
    if (added) {
      persist();
      renderBlocks({ keepFocus: true });
    }
  }

  /** 할 일 쪽에서 바뀐 내용을 일기에 반영한다(다른 탭·할 일 화면에서의 수정·체크·삭제). */
  function onTodosChange(todos) {
    if (pushing) return;
    if (saveTimer) persist();
    const editingDate = isDate(date) && blocks ? date : null;
    const next = J.syncStoreFromTodos(store, todos, { skipDate: editingDate, skip: dirty });
    if (next === store) return;
    store = next;
    els.storageWarning.hidden = J.saveStore(storage, KEY, store);
    if (editingDate && store.entries[editingDate] && store.entries[editingDate].blocks !== blocks) {
      const fresh = store.entries[editingDate].blocks;
      if (JSON.stringify(fresh) !== JSON.stringify(blocks)) {
        blocks = structuredClone(fresh);
        linked = new Set(J.linkedTodoIds(blocks));
        renderBlocks({ keepFocus: true });
      }
    }
    renderSide();
    if (results) renderResults();
  }

  /** 구조가 바뀐 뒤(블록 추가·삭제·이동·종류 변경): 다시 그리고 바로 저장·반영한다. */
  function structural(focus) {
    renderBlocks({ focus });
    persist();
    syncTodos();
  }

  // ---------------------------------------------------------------- 글자 · 커서

  function fragmentText(node) {
    let out = '';
    const walk = (parent) => {
      for (const child of parent.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) out += child.data;
        else if (child.nodeName === 'BR') out += '\n';
        else if (child.nodeType === Node.ELEMENT_NODE) {
          // contenteditable="true"로 대체된 브라우저는 줄마다 <div>를 만든다
          if (/^(DIV|P)$/.test(child.nodeName) && out && !out.endsWith('\n')) out += '\n';
          walk(child);
        }
      }
    };
    walk(node);
    return out;
  }

  function readText(el) {
    const text = fragmentText(el);
    // 끝에 붙는 줄바꿈 하나는 브라우저가 빈 줄을 보이려고 넣은 것
    return text.endsWith('\n') && el.lastChild && el.lastChild.nodeName === 'BR' ? text.slice(0, -1) : text;
  }

  function selectionOffsets(el) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) return null;
    const pre = document.createRange();
    pre.selectNodeContents(el);
    pre.setEnd(range.startContainer, range.startOffset);
    const start = fragmentText(pre.cloneContents()).length;
    pre.setEnd(range.endContainer, range.endOffset);
    const end = fragmentText(pre.cloneContents()).length;
    return { start, end, collapsed: range.collapsed };
  }

  function caretOffset(el) {
    const offsets = selectionOffsets(el);
    return offsets ? offsets.start : 0;
  }

  function setCaret(el, offset) {
    const range = document.createRange();
    let remaining = offset === 'end' ? Infinity : offset;
    let placed = false;
    const walk = (parent) => {
      for (const child of parent.childNodes) {
        if (placed) return;
        if (child.nodeType === Node.TEXT_NODE) {
          if (remaining <= child.data.length) {
            range.setStart(child, remaining);
            placed = true;
            return;
          }
          remaining -= child.data.length;
        } else if (child.nodeName === 'BR') {
          if (remaining === 0) {
            range.setStartBefore(child);
            placed = true;
            return;
          }
          remaining -= 1;
        } else {
          walk(child);
        }
      }
    };
    walk(el);
    if (!placed) {
      range.selectNodeContents(el);
      range.collapse(false);
    }
    range.collapse(true);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function caretRect(el) {
    const sel = window.getSelection();
    if (sel && sel.rangeCount) {
      const range = sel.getRangeAt(0).cloneRange();
      range.collapse(true);
      const rect = range.getClientRects()[0];
      if (rect && (rect.width || rect.height)) return rect;
    }
    return el.getBoundingClientRect();
  }

  function lineHeight(el) {
    return parseFloat(getComputedStyle(el).lineHeight) || 24;
  }

  function onFirstLine(el) {
    const text = readText(el);
    const offset = caretOffset(el);
    if (!text.slice(0, offset).includes('\n') && el.scrollHeight <= lineHeight(el) * 1.6) return true;
    const rect = caretRect(el);
    if (rect === null) return true;
    return rect.top - el.getBoundingClientRect().top < lineHeight(el) * 0.8;
  }

  function onLastLine(el) {
    const text = readText(el);
    const offset = caretOffset(el);
    if (!text.slice(offset).includes('\n') && el.scrollHeight <= lineHeight(el) * 1.6) return true;
    const rect = caretRect(el);
    return el.getBoundingClientRect().bottom - rect.bottom < lineHeight(el) * 0.8;
  }

  // ---------------------------------------------------------------- 블록 찾기 · 포커스

  function indexOfId(id) {
    return blocks ? blocks.findIndex((b) => b.id === id) : -1;
  }

  function rowOf(id) {
    return els.blocks.querySelector(`.jr-block[data-id="${CSS.escape(id)}"]`);
  }

  function textElOf(id) {
    return rowOf(id)?.querySelector('.jr-text') || null;
  }

  function blockOfEl(el) {
    const row = el.closest('.jr-block');
    if (!row) return null;
    const index = indexOfId(row.dataset.id);
    return index === -1 ? null : { block: blocks[index], index, row };
  }

  /** 블록에 포커스(텍스트면 커서 위치까지). offset: 숫자 | 'end' */
  function focusBlock(id, offset = 'end') {
    const row = rowOf(id);
    if (!row) return;
    const text = row.querySelector('.jr-text');
    if (!text) {
      row.querySelector('.jr-divider')?.focus();
      return;
    }
    text.focus({ preventScroll: true });
    setCaret(text, offset);
    const rect = text.getBoundingClientRect();
    if (rect.top < 80 || rect.bottom > window.innerHeight - 40) {
      text.scrollIntoView({ block: 'nearest' });
    }
  }

  function focusNeighbor(index, direction, offset) {
    const target = blocks[index + direction];
    if (target) focusBlock(target.id, offset);
  }

  // ---------------------------------------------------------------- 그리기

  function relativeLabel(target) {
    const diff = Core.daysBetween(today, target);
    if (diff === 0) return '오늘';
    if (diff === -1) return '어제';
    if (diff === 1) return '내일';
    return diff < 0 ? `${-diff}일 전` : `${diff}일 뒤`;
  }

  function renderPage() {
    const template = date === TEMPLATE;
    els.page.hidden = Boolean(results);
    els.prevDay.hidden = template;
    els.nextDay.hidden = template;
    if (template) {
      els.dateTitle.textContent = '일기 양식';
      els.dateSub.textContent = '새 일기를 ‘양식으로 시작’하면 이 내용이 복사돼요. 할 일 블록은 날짜·연결 없이 복사돼요.';
    } else if (date) {
      els.dateTitle.textContent = Core.formatDateLong(date);
      const plans = (blocks || []).filter((b) => b.type === 'todo' && b.text.trim());
      const done = plans.filter((b) => b.checked).length;
      const sub = [relativeLabel(date)];
      if (plans.length) sub.push(`할 일 ${done}/${plans.length}`);
      els.dateSub.textContent = sub.join(' · ');
    }
    els.start.hidden = Boolean(blocks);
    els.blocks.hidden = !blocks;
    els.foot.hidden = !blocks;
    els.deleteBtn.textContent = template ? '기본 양식으로 되돌리기' : '이 날 일기 삭제';
    els.deleteBtn.hidden = template && !store.template;
    document.title = template ? '일기 양식' : date ? `일기 · ${Core.formatDateLong(date)}` : '일기';
  }

  /**
   * 블록 목록을 다시 그린다. focus: { id, offset }이면 그 블록에, keepFocus면 지금 포커스 자리를 되살린다.
   */
  function renderBlocks({ focus = null, keepFocus = false } = {}) {
    if (!blocks) {
      els.blocks.replaceChildren();
      renderPage();
      return;
    }
    let restore = focus;
    if (!restore && keepFocus && els.blocks.contains(document.activeElement)) {
      const active = document.activeElement;
      const row = active.closest('.jr-block');
      if (row) {
        const part = active.classList.contains('jr-text') ? 'text' : active.className.split(' ')[0];
        restore = { id: row.dataset.id, offset: part === 'text' ? caretOffset(active) : 'end', part };
      }
    }
    const numbers = J.numberLabels(blocks);
    els.blocks.replaceChildren(...blocks.map((block, i) => buildRow(block, numbers.get(i))));
    renderPage();
    if (restore) {
      if (!restore.part || restore.part === 'text') focusBlock(restore.id, restore.offset);
      else rowOf(restore.id)?.querySelector('.' + restore.part)?.focus({ preventScroll: true });
    }
  }

  function makeEditable(el) {
    if (plaintextOnly) {
      try {
        el.contentEditable = 'plaintext-only';
        if (el.contentEditable === 'plaintext-only') return;
      } catch {
        /* 지원하지 않음 */
      }
      plaintextOnly = false;
    }
    el.contentEditable = 'true';
  }

  function buildRow(block, number) {
    const template = date === TEMPLATE;
    const row = document.createElement('div');
    row.className = 'jr-block';
    row.dataset.id = block.id;
    row.dataset.type = block.type;
    row.classList.toggle('checked', block.type === 'todo' && block.checked);

    const handle = document.createElement('button');
    handle.type = 'button';
    handle.className = 'jr-handle';
    handle.title = '끌어서 옮기기 · 눌러서 메뉴';
    handle.setAttribute('aria-label', `${TYPE_NAMES[block.type]} 블록 메뉴`);
    handle.setAttribute('aria-haspopup', 'menu');
    handle.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>';
    row.append(handle);

    if (block.type === 'divider') {
      const hr = document.createElement('div');
      hr.className = 'jr-divider';
      hr.tabIndex = 0;
      hr.setAttribute('role', 'separator');
      hr.setAttribute('aria-label', '구분선 (Backspace로 삭제)');
      row.append(hr);
      return row;
    }

    if (block.type === 'bullet' || block.type === 'number' || block.type === 'callout') {
      const marker = document.createElement('span');
      marker.className = 'jr-marker';
      marker.setAttribute('aria-hidden', 'true');
      marker.textContent = block.type === 'bullet' ? '•' : block.type === 'number' ? number + '.' : '💡';
      row.append(marker);
    } else if (block.type === 'todo') {
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.className = 'jr-check';
      check.checked = block.checked;
      check.disabled = template;
      check.setAttribute('aria-label', block.text.trim() ? `‘${J.planTitle(block.text)}’ 완료` : '완료');
      row.append(check);
    }

    const text = document.createElement('div');
    text.className = 'jr-text';
    makeEditable(text);
    text.spellcheck = true;
    text.setAttribute('role', 'textbox');
    text.setAttribute('aria-multiline', 'true');
    text.setAttribute('aria-label', TYPE_NAMES[block.type]);
    text.dataset.placeholder = PLACEHOLDERS[block.type] || '';
    text.textContent = block.text;
    if (J.isHeading(block.type)) text.setAttribute('aria-level', block.type.slice(1));
    row.append(text);

    if (block.type === 'todo' && !template) row.append(buildPlan(block));
    return row;
  }

  function buildPlan(block) {
    const plan = document.createElement('div');
    plan.className = 'jr-plan';
    const due = document.createElement('input');
    due.type = 'date';
    due.className = 'jr-due';
    due.value = block.dueDate || '';
    due.title = block.todoId ? '할 일 마감일' : '날짜를 고르면 할 일로 등록돼요';
    due.setAttribute('aria-label', block.todoId ? '할 일 마감일' : '계획 날짜(고르면 할 일로 등록)');
    plan.classList.toggle('has-due', Boolean(block.dueDate));
    if (block.dueDate && block.todoId) {
      const info = Core.describeDue(block.dueDate, today, block.checked);
      plan.dataset.tone = info.tone;
    }
    plan.append(due);
    const button = document.createElement('button');
    button.type = 'button';
    if (block.todoId) {
      button.className = 'jr-linked';
      button.textContent = '할 일 ↗';
      button.title = '할 일 화면에서 보기';
      button.setAttribute('aria-label', '연결된 할 일 보기');
    } else {
      button.className = 'jr-link';
      button.textContent = '할 일로 등록';
      button.title = '이 계획을 할 일 목록에 추가해요(날짜는 나중에 정해도 돼요)';
    }
    plan.append(button);
    return plan;
  }

  // ---- 옆 패널: 달력 · 최근 일기 · 모아 보기

  function buildCalendar() {
    for (let i = 0; i < 42; i += 1) {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'jr-day';
      els.calGrid.append(cell);
    }
  }

  function renderSide() {
    const monthKey = `${calYear}-${String(calMonth).padStart(2, '0')}`;
    els.calTitle.textContent = `${calYear}년 ${calMonth}월`;
    const days = Core.monthGrid(calYear, calMonth);
    let count = 0;
    Array.from(els.calGrid.children).forEach((cell, i) => {
      const d = days[i];
      const has = J.hasContent(store.entries[d]);
      const inMonth = d.slice(0, 7) === monthKey;
      if (has && inMonth) count += 1;
      cell.dataset.date = d;
      cell.textContent = String(Number(d.slice(8)));
      cell.classList.toggle('other-month', !inMonth);
      cell.classList.toggle('is-today', d === today);
      cell.classList.toggle('has-entry', has);
      cell.classList.toggle('sun', i % 7 === 0);
      cell.classList.toggle('sat', i % 7 === 6);
      if (d === date) cell.setAttribute('aria-current', 'date');
      else cell.removeAttribute('aria-current');
      cell.setAttribute('aria-label', `${Number(d.slice(5, 7))}월 ${Number(d.slice(8))}일${has ? ', 일기 있음' : ''}`);
    });
    els.calCount.textContent = count ? `이번 달 일기 ${count}편` : '이번 달에 쓴 일기가 없어요.';

    const recent = J.entryDates(store).filter((d) => J.hasContent(store.entries[d])).slice(0, 7);
    els.recent.replaceChildren(
      ...recent.map((d) => {
        const li = document.createElement('li');
        const a = document.createElement('a');
        a.href = '#/journal/' + d;
        a.className = 'jr-recent-item';
        if (d === date) a.setAttribute('aria-current', 'page');
        const when = document.createElement('span');
        when.className = 'jr-recent-date';
        when.textContent = `${Core.describeDue(d, today, true).label} · ${relativeLabel(d)}`;
        const text = document.createElement('span');
        text.className = 'jr-recent-text';
        text.textContent = J.summary(store.entries[d], 40);
        a.append(when, text);
        li.append(a);
        return li;
      })
    );
    els.recentEmpty.hidden = recent.length > 0;

    const names = J.headingNames(store);
    const selected = els.collect.value;
    els.collect.replaceChildren(
      new Option(names.length ? '제목을 고르세요' : '아직 모을 제목이 없어요', ''),
      ...names.map((name) => new Option(name, name))
    );
    els.collect.value = names.includes(selected) ? selected : '';
    els.templateLink.toggleAttribute('aria-current', date === TEMPLATE);
  }

  // ---- 검색 결과 · 모아 보기

  function showResults(next) {
    flush();
    results = next;
    renderResults();
  }

  function closeResults(focusPage = true) {
    if (!results) return;
    results = null;
    els.results.hidden = true;
    els.page.hidden = false;
    if (els.collect.value) els.collect.value = '';
    if (focusPage) els.dateTitle.focus({ preventScroll: true });
  }

  function highlighted(text, terms) {
    const frag = document.createDocumentFragment();
    let at = 0;
    for (const [start, end] of Core.findMatches(text, terms)) {
      frag.append(text.slice(at, start));
      const mark = document.createElement('mark');
      mark.textContent = text.slice(start, end);
      frag.append(mark);
      at = end;
    }
    frag.append(text.slice(at));
    return frag;
  }

  function renderResults() {
    if (!results) return;
    const isSearch = results.kind === 'search';
    const groups = isSearch ? J.search(store, results.terms) : J.collectSection(store, results.name);
    els.resultsTitle.textContent = isSearch
      ? `‘${results.query}’ 검색 결과 · ${groups.length}일`
      : `‘${results.name}’ 모아 보기 · ${groups.length}일`;
    els.resultsList.replaceChildren(
      ...groups.map(({ date: d, blocks: found }) => {
        const li = document.createElement('li');
        li.className = 'jr-result';
        const head = document.createElement('a');
        head.className = 'jr-result-date';
        head.href = '#/journal/' + d;
        head.textContent = `${Core.formatDateLong(d)} · ${relativeLabel(d)}`;
        const list = document.createElement('ul');
        list.className = 'jr-result-blocks';
        for (const block of found) {
          const item = document.createElement('li');
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'jr-result-line';
          button.dataset.date = d;
          button.dataset.id = block.id;
          button.dataset.type = block.type;
          button.classList.toggle('checked', block.type === 'todo' && block.checked);
          const marker = document.createElement('span');
          marker.className = 'jr-result-marker';
          marker.setAttribute('aria-hidden', 'true');
          marker.textContent = block.type === 'todo' && block.checked ? '☑' : RESULT_MARKERS[block.type] || '';
          const text = document.createElement('span');
          text.className = 'jr-result-text';
          text.append(highlighted(block.text, isSearch ? results.terms : []));
          button.append(marker, text);
          if (block.type === 'todo' && block.dueDate) {
            const due = document.createElement('span');
            due.className = 'jr-result-due';
            due.textContent = Core.describeDue(block.dueDate, today, block.checked).label;
            button.append(due);
          }
          item.append(button);
          list.append(item);
        }
        li.append(head, list);
        return li;
      })
    );
    els.resultsEmpty.hidden = groups.length > 0;
    els.resultsEmpty.textContent = isSearch ? '일치하는 일기가 없어요.' : '이 제목 아래에 적은 내용이 없어요.';
    els.results.hidden = false;
    els.page.hidden = true;
  }

  function openFromResult(target, blockId) {
    closeResults(false);
    if (target !== date) go(target);
    requestAnimationFrame(() => {
      if (!blockId) {
        els.dateTitle.focus({ preventScroll: true });
        return;
      }
      focusBlock(blockId, 'end');
      const row = rowOf(blockId);
      if (row) {
        row.scrollIntoView({ block: 'center' });
        row.classList.remove('flash');
        void row.offsetWidth;
        row.classList.add('flash');
        setTimeout(() => row.classList.remove('flash'), 1600);
      }
    });
  }

  // ---------------------------------------------------------------- 편집 동작

  /** Enter: 커서 위치에서 블록을 나눈다. */
  function splitBlock(id) {
    const index = indexOfId(id);
    const el = textElOf(id);
    if (index === -1 || !el) return;
    const block = blocks[index];
    const text = readText(el);
    const sel = selectionOffsets(el) || { start: text.length, end: text.length };
    const before = text.slice(0, sel.start);
    const after = text.slice(sel.end);

    // 빈 목록 항목에서 Enter → 목록에서 빠져나와 텍스트로
    if (['bullet', 'number', 'todo', 'quote', 'callout'].includes(block.type) && text === '') {
      blocks[index] = J.convertBlock({ ...block, text: '' }, 'text');
      structural({ id, offset: 0 });
      return;
    }
    const nextType = J.typeAfterSplit(block.type);
    if (sel.start === 0 && sel.end === 0 && text !== '') {
      // 맨 앞에서 Enter → 위에 빈 블록을 넣고 커서는 그대로
      blocks.splice(index, 0, J.createBlock(J.isHeading(block.type) ? 'text' : nextType));
      structural({ id, offset: 0 });
      return;
    }
    blocks[index] = { ...block, text: before };
    if (block.todoId) dirty.add(block.id);
    const created = J.createBlock(nextType, after);
    blocks.splice(index + 1, 0, created);
    structural({ id: created.id, offset: 0 });
  }

  function removeBlock(index, focusDirection = -1) {
    const [removed] = blocks.splice(index, 1);
    if (!blocks.length) blocks.push(J.createBlock('text'));
    const target = blocks[Math.max(0, Math.min(blocks.length - 1, focusDirection < 0 ? index - 1 : index))];
    structural({ id: target.id, offset: focusDirection < 0 ? 'end' : 0 });
    return removed;
  }

  function moveBy(index, delta) {
    const to = index + delta;
    if (to < 0 || to >= blocks.length) return;
    const el = textElOf(blocks[index].id);
    const offset = el ? caretOffset(el) : 'end';
    const id = blocks[index].id;
    blocks = J.moveBlock(blocks, index, to);
    structural({ id, offset });
  }

  function convertTo(index, type, { focus = true } = {}) {
    const block = blocks[index];
    if (type === 'divider') {
      // 구분선으로 바꾸면 글은 아래 새 텍스트 블록으로
      const divider = J.createBlock('divider', '', { id: block.id });
      const rest = J.createBlock('text', block.text);
      blocks.splice(index, 1, divider, rest);
      structural(focus ? { id: rest.id, offset: 0 } : null);
      return;
    }
    blocks[index] = J.convertBlock(block, type);
    structural(focus ? { id: block.id, offset: 'end' } : null);
  }

  function insertAfter(index, type) {
    const created = J.createBlock(type);
    blocks.splice(index + 1, 0, created);
    if (type === 'divider') {
      const rest = J.createBlock('text');
      blocks.splice(index + 2, 0, rest);
      structural({ id: rest.id, offset: 0 });
    } else {
      structural({ id: created.id, offset: 0 });
    }
  }

  function duplicate(index) {
    const block = blocks[index];
    const copy = J.createBlock(block.type, block.text, { checked: block.checked });
    blocks.splice(index + 1, 0, copy);
    structural({ id: copy.id, offset: 'end' });
  }

  function linkNow(index) {
    const block = blocks[index];
    if (!J.planTitle(block.text)) {
      focusBlock(block.id, 'end');
      setStatus('계획 내용을 먼저 적어 주세요');
      return;
    }
    syncTodos(new Set([block.id]));
    persist();
    renderBlocks({ focus: null });
    rowOf(block.id)?.querySelector('.jr-linked')?.focus();
    setStatus('할 일에 등록했어요');
  }

  function unlink(index) {
    const block = blocks[index];
    if (!block.todoId) return;
    const todoId = block.todoId;
    blocks[index] = { ...block, todoId: null, dueDate: null };
    linked.delete(todoId);
    pushing = true;
    try {
      App.update((todos) => Core.updateTodo(todos, todoId, { journalDate: null }));
    } finally {
      pushing = false;
    }
    structural({ id: block.id, offset: 'end' });
    setStatus('연결을 끊었어요(할 일은 그대로 있어요)');
  }

  // ---- 입력

  function onInput(event) {
    const el = event.target;
    if (!el.classList.contains('jr-text')) return;
    const found = blockOfEl(el);
    if (!found) return;
    const { block, index } = found;
    let text = readText(el);
    if (text === '' && el.childNodes.length) el.textContent = ''; // 남은 <br> 정리(빈 칸 안내 글이 보이도록)
    if (Array.from(text).length > J.MAX_BLOCK_TEXT) {
      text = J.createBlock('text', text).text;
      el.textContent = text;
      setCaret(el, 'end');
    }

    // 줄 머리 단축 표기(텍스트 블록, 방금 적은 표기 바로 뒤에 커서가 있을 때만)
    if (block.type === 'text' && !event.isComposing && !composing) {
      const shortcut = J.detectShortcut(text);
      if (shortcut && caretOffset(el) === text.length - shortcut.text.length) {
        closeSlash();
        if (shortcut.type === 'divider') {
          blocks[index] = { ...block, text: '' };
          convertTo(index, 'divider');
        } else {
          blocks[index] = J.convertBlock({ ...block, text: shortcut.text }, shortcut.type);
          structural({ id: block.id, offset: 0 });
        }
        return;
      }
    }

    blocks[index] = { ...block, text };
    if (block.type === 'todo') {
      dirty.add(block.id);
      schedulePush();
      const check = found.row.querySelector('.jr-check');
      if (check) check.setAttribute('aria-label', text.trim() ? `‘${J.planTitle(text)}’ 완료` : '완료');
    }
    scheduleSave();

    if (event.inputType === 'insertText' && event.data === '/') {
      const at = caretOffset(el) - 1;
      if (at === 0 || /\s/.test(text[at - 1] || '')) openSlash(block.id, at);
    } else if (slash && slash.id === block.id) {
      updateSlash();
    }
  }

  function onKeydown(event) {
    const target = event.target;
    if (target.classList.contains('jr-divider')) return onDividerKey(event);
    if (target.classList.contains('jr-due') && event.key === 'Escape') {
      target.blur();
      return;
    }
    if (!target.classList.contains('jr-text')) return;
    const found = blockOfEl(target);
    if (!found) return;
    const { block, index } = found;

    if (slash && slash.id === block.id && onSlashKey(event)) return;
    if (event.key === 'Enter') shiftEnter = event.shiftKey;
    if (event.isComposing || event.keyCode === 229) {
      if (event.key === 'Enter' && !event.shiftKey) splitAfterComposition = block.id;
      return;
    }

    const mod = event.ctrlKey || event.metaKey;
    if (event.key === 'Enter' && mod && block.type === 'todo' && date !== TEMPLATE) {
      event.preventDefault();
      setChecked(index, !block.checked);
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      splitBlock(block.id);
      return;
    }
    if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      moveBy(index, event.key === 'ArrowUp' ? -1 : 1);
      return;
    }
    if (mod && event.key === '/') {
      event.preventDefault();
      openMenu(block.id, found.row.querySelector('.jr-handle'));
      return;
    }
    if (event.key === 'Escape') {
      target.blur();
      return;
    }

    const sel = selectionOffsets(target);
    if (!sel || !sel.collapsed || mod || event.altKey || event.shiftKey) return;
    const text = readText(target);

    if (event.key === 'Backspace' && sel.start === 0) {
      event.preventDefault();
      if (block.type !== 'text') {
        blocks[index] = J.convertBlock(block, 'text');
        structural({ id: block.id, offset: 0 });
      } else if (index > 0) {
        const prev = blocks[index - 1];
        if (!J.isEditable(prev.type)) {
          blocks.splice(index - 1, 1);
          structural({ id: block.id, offset: 0 });
        } else {
          const join = prev.text.length;
          blocks[index - 1] = { ...prev, text: prev.text + text };
          if (prev.todoId) dirty.add(prev.id);
          blocks.splice(index, 1);
          structural({ id: prev.id, offset: join });
        }
      } else if (text === '' && blocks.length > 1) {
        removeBlock(index, 1);
      }
      return;
    }
    if (event.key === 'Delete' && sel.start === text.length && index < blocks.length - 1) {
      event.preventDefault();
      const next = blocks[index + 1];
      if (!J.isEditable(next.type)) {
        blocks.splice(index + 1, 1);
      } else {
        blocks[index] = { ...block, text: text + next.text };
        if (block.todoId) dirty.add(block.id);
        blocks.splice(index + 1, 1);
      }
      structural({ id: block.id, offset: text.length });
      return;
    }
    if (event.key === 'ArrowUp' && index > 0 && onFirstLine(target)) {
      event.preventDefault();
      focusNeighbor(index, -1, 'end');
    } else if (event.key === 'ArrowDown' && index < blocks.length - 1 && onLastLine(target)) {
      event.preventDefault();
      focusNeighbor(index, 1, 0);
    } else if (event.key === 'ArrowLeft' && sel.start === 0 && index > 0) {
      event.preventDefault();
      focusNeighbor(index, -1, 'end');
    } else if (event.key === 'ArrowRight' && sel.start === text.length && index < blocks.length - 1) {
      event.preventDefault();
      focusNeighbor(index, 1, 0);
    }
  }

  function onDividerKey(event) {
    const found = blockOfEl(event.target);
    if (!found) return;
    const { index } = found;
    if (event.key === 'Backspace' || event.key === 'Delete') {
      event.preventDefault();
      removeBlock(index, event.key === 'Delete' ? 1 : -1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      insertAfter(index, 'text');
    } else if (event.key === 'ArrowUp' && index > 0) {
      event.preventDefault();
      focusNeighbor(index, -1, 'end');
    } else if (event.key === 'ArrowDown' && index < blocks.length - 1) {
      event.preventDefault();
      focusNeighbor(index, 1, 0);
    } else if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      moveBy(index, event.key === 'ArrowUp' ? -1 : 1);
    }
  }

  /** 한글 조합 중 Enter 등 keydown으로 잡지 못한 줄 나누기를 여기서 처리한다. */
  function onBeforeInput(event) {
    if (!event.target.classList?.contains('jr-text')) return;
    const isBreak = event.inputType === 'insertParagraph' || (event.inputType === 'insertLineBreak' && !shiftEnter);
    if (!isBreak) return;
    event.preventDefault();
    const found = blockOfEl(event.target);
    if (!found) return;
    if (composing) splitAfterComposition = found.block.id;
    else splitBlock(found.block.id);
  }

  function onPaste(event) {
    const el = event.target.closest('.jr-text');
    if (!el) return;
    event.preventDefault();
    const pasted = (event.clipboardData?.getData('text/plain') || '').replace(/\r\n?/g, '\n');
    if (!pasted) return;
    const found = blockOfEl(el);
    if (!found) return;
    const lines = pasted.split('\n');
    if (lines.length === 1) {
      // 한 줄은 브라우저 입력으로 넣어 Ctrl+Z가 되게 한다
      if (!document.execCommand('insertText', false, pasted)) {
        const text = readText(el);
        const sel = selectionOffsets(el) || { start: text.length, end: text.length };
        el.textContent = text.slice(0, sel.start) + pasted + text.slice(sel.end);
        setCaret(el, sel.start + pasted.length);
        el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' }));
      }
      return;
    }
    // 여러 줄: 줄마다 블록으로(‘- ’, ‘# ’ 같은 표기는 블록 종류로)
    const { block, index } = found;
    const text = readText(el);
    const sel = selectionOffsets(el) || { start: text.length, end: text.length };
    const after = text.slice(sel.end);
    blocks[index] = { ...block, text: text.slice(0, sel.start) + lines[0] };
    if (block.todoId) dirty.add(block.id);
    const created = lines.slice(1).map((line) => {
      const shortcut = J.detectShortcut(line);
      return shortcut ? J.createBlock(shortcut.type, shortcut.text) : J.createBlock('text', line);
    });
    let last = created[created.length - 1];
    const lastLength = last.text.length;
    if (J.isEditable(last.type)) last.text += after;
    else if (after) created.push((last = J.createBlock('text', after)));
    blocks.splice(index + 1, 0, ...created);
    structural({ id: last.id, offset: J.isEditable(last.type) ? Math.min(lastLength, last.text.length) : 'end' });
  }

  function setChecked(index, checked) {
    const block = blocks[index];
    blocks[index] = { ...block, checked };
    const row = rowOf(block.id);
    row?.classList.toggle('checked', checked);
    const box = row?.querySelector('.jr-check');
    if (box) box.checked = checked;
    persist();
    syncTodos();
    renderPage();
  }

  function onChange(event) {
    const found = blockOfEl(event.target);
    if (!found) return;
    const { block, index } = found;
    if (event.target.classList.contains('jr-check')) {
      setChecked(index, event.target.checked);
    } else if (event.target.classList.contains('jr-due')) {
      const due = Core.normalizeDueDate(event.target.value);
      blocks[index] = { ...block, dueDate: due };
      persist();
      syncTodos();
      renderBlocks({ keepFocus: true });
      if (blocks[index].todoId && !block.todoId) setStatus('할 일에 등록했어요');
      else if (due === null && !block.todoId && !J.planTitle(block.text)) setStatus('');
      else if (due && !J.planTitle(block.text)) setStatus('내용을 적으면 할 일로 등록돼요');
    }
  }

  function onClick(event) {
    const button = event.target.closest('button');
    if (!button || !els.blocks.contains(button)) {
      // 페이지 아래 빈 곳을 누르면 마지막 블록(또는 새 블록)으로
      if (event.target === els.blocks && blocks) {
        const last = blocks[blocks.length - 1];
        if (last && J.isEditable(last.type) && last.text === '') focusBlock(last.id, 0);
        else insertAfter(blocks.length - 1, 'text');
      }
      return;
    }
    const found = blockOfEl(button);
    if (!found) return;
    if (button.classList.contains('jr-link')) linkNow(found.index);
    else if (button.classList.contains('jr-linked')) {
      flush();
      App.reveal(found.block.todoId);
    } else if (button.classList.contains('jr-handle') && event.detail === 0) {
      openMenu(found.block.id, button); // 키보드로 누른 경우(마우스는 pointerup에서 처리)
    }
  }

  // ---------------------------------------------------------------- '/' 메뉴

  function openSlash(id, start) {
    closeMenu();
    slash = { id, start, items: J.COMMANDS.slice(), index: 0 };
    renderSlash();
  }

  function closeSlash() {
    if (!slash) return;
    slash = null;
    els.slash.hidden = true;
    els.slash.replaceChildren();
  }

  function updateSlash() {
    const el = textElOf(slash.id);
    if (!el || document.activeElement !== el) return closeSlash();
    const text = readText(el);
    const caret = caretOffset(el);
    if (text[slash.start] !== '/' || caret <= slash.start) return closeSlash();
    const query = text.slice(slash.start + 1, caret);
    if (query.includes('\n') || query.length > 20) return closeSlash();
    const items = J.filterCommands(query);
    if (!items.length && /\s$/.test(query)) return closeSlash();
    slash.items = items;
    slash.index = Math.min(slash.index, Math.max(0, items.length - 1));
    renderSlash();
  }

  function renderSlash() {
    const el = textElOf(slash.id);
    if (!el) return closeSlash();
    els.slash.replaceChildren(
      ...(slash.items.length
        ? slash.items.map((command, i) => menuButton(command, i === slash.index, 'option'))
        : [Object.assign(document.createElement('p'), { className: 'jr-menu-empty', textContent: '일치하는 블록이 없어요' })])
    );
    els.slash.hidden = false;
    placeMenu(els.slash, caretRect(el));
    els.slash.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }

  function menuButton(command, active, role) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'jr-menu-item';
    button.setAttribute('role', role);
    button.tabIndex = -1;
    button.dataset.type = command.type;
    if (role === 'option') button.setAttribute('aria-selected', String(active));
    else button.classList.toggle('active', active);
    const icon = document.createElement('span');
    icon.className = 'jr-menu-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = command.icon;
    const label = document.createElement('span');
    label.className = 'jr-menu-label';
    label.textContent = command.label;
    button.append(icon, label);
    if (command.hint) {
      const hint = document.createElement('kbd');
      hint.className = 'jr-menu-hint';
      hint.textContent = command.hint;
      button.append(hint);
    }
    return button;
  }

  function placeMenu(menuEl, rect) {
    const width = menuEl.offsetWidth || 260;
    const height = menuEl.offsetHeight || 300;
    let top = rect.bottom + 6;
    if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - 6);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    menuEl.style.top = top + 'px';
    menuEl.style.left = left + 'px';
  }

  /** '/' 메뉴가 열려 있을 때의 키. 처리했으면 true. */
  function onSlashKey(event) {
    if (event.isComposing || event.keyCode === 229) return false;
    const count = slash.items.length;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!count) return false;
      event.preventDefault();
      slash.index = (slash.index + (event.key === 'ArrowDown' ? 1 : -1) + count) % count;
      renderSlash();
      return true;
    }
    if ((event.key === 'Enter' || event.key === 'Tab') && count) {
      event.preventDefault();
      applySlash(slash.items[slash.index].type);
      return true;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      closeSlash();
      return true;
    }
    return false;
  }

  function applySlash(type) {
    const { id, start } = slash;
    closeSlash();
    const index = indexOfId(id);
    const el = textElOf(id);
    if (index === -1 || !el) return;
    const text = readText(el);
    const caret = Math.max(caretOffset(el), start + 1);
    const rest = text.slice(0, start) + text.slice(caret);
    const block = { ...blocks[index], text: rest };
    blocks[index] = block;
    if (rest.trim() === '') {
      blocks[index] = { ...block, text: '' };
      convertTo(index, type);
    } else {
      insertAfter(index, type);
    }
  }

  // ---------------------------------------------------------------- 블록 메뉴

  function openMenu(id, anchor) {
    closeSlash();
    const index = indexOfId(id);
    if (index === -1) return;
    const block = blocks[index];
    const items = [];
    for (const command of J.COMMANDS) {
      if (command.type === block.type) continue;
      items.push({ ...command, action: 'convert' });
    }
    if (block.type === 'todo' && block.todoId) items.push({ action: 'unlink', icon: '⛓', label: '할 일 연결 끊기(할 일은 남김)' });
    if (index > 0) items.push({ action: 'up', icon: '↑', label: '위로 옮기기', hint: 'Alt+↑' });
    if (index < blocks.length - 1) items.push({ action: 'down', icon: '↓', label: '아래로 옮기기', hint: 'Alt+↓' });
    items.push({ action: 'duplicate', icon: '⧉', label: '복제' });
    items.push({ action: 'delete', icon: '🗑', label: block.todoId ? '삭제(연결된 할 일도 삭제)' : '삭제', danger: true });
    menu = { id, items, index: 0, anchor };
    const group = (text) => Object.assign(document.createElement('p'), { className: 'jr-menu-group', textContent: text });
    const firstOther = items.findIndex((x) => x.action !== 'convert');
    els.blockMenu.replaceChildren(
      group('이 블록을 바꾸기'),
      ...items.flatMap((item, i) => {
        const button = menuButton({ type: item.type || '', icon: item.icon, label: item.label, hint: item.hint || '' }, i === 0, 'menuitem');
        button.dataset.index = String(i);
        button.classList.toggle('danger', Boolean(item.danger));
        return i === firstOther ? [group('블록'), button] : [button];
      })
    );
    els.blockMenu.hidden = false;
    anchor?.setAttribute('aria-expanded', 'true');
    placeMenu(els.blockMenu, (anchor || rowOf(id)).getBoundingClientRect());
    els.blockMenu.querySelector('.jr-menu-item')?.focus();
  }

  function closeMenu(restoreFocus = false) {
    if (!menu) return;
    const { id, anchor } = menu;
    menu = null;
    els.blockMenu.hidden = true;
    els.blockMenu.replaceChildren();
    anchor?.setAttribute('aria-expanded', 'false');
    if (restoreFocus) focusBlock(id, 'end');
  }

  function runMenu(itemIndex) {
    const { id, items } = menu;
    const item = items[itemIndex];
    closeMenu();
    const index = indexOfId(id);
    if (index === -1 || !item) return;
    switch (item.action) {
      case 'convert': convertTo(index, item.type); break;
      case 'unlink': unlink(index); break;
      case 'up': moveBy(index, -1); break;
      case 'down': moveBy(index, 1); break;
      case 'duplicate': duplicate(index); break;
      case 'delete': removeBlock(index); break;
    }
  }

  els.blockMenu.addEventListener('click', (event) => {
    const button = event.target.closest('.jr-menu-item');
    if (button) runMenu(Number(button.dataset.index));
  });
  els.blockMenu.addEventListener('keydown', (event) => {
    if (!menu) return;
    const buttons = Array.from(els.blockMenu.querySelectorAll('.jr-menu-item'));
    const current = buttons.indexOf(document.activeElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next].focus();
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      buttons[event.key === 'Home' ? 0 : buttons.length - 1].focus();
    } else if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      closeMenu(true);
    }
  });

  els.slash.addEventListener('mousedown', (event) => event.preventDefault()); // 편집 중인 블록의 포커스 유지
  els.slash.addEventListener('click', (event) => {
    const button = event.target.closest('.jr-menu-item');
    if (button && slash) applySlash(button.dataset.type);
  });

  document.addEventListener('pointerdown', (event) => {
    if (menu && !els.blockMenu.contains(event.target) && !event.target.closest('.jr-handle')) closeMenu();
    if (slash && !els.slash.contains(event.target) && !event.target.closest('.jr-text')) closeSlash();
  });
  window.addEventListener('resize', () => {
    closeSlash();
    closeMenu();
  });
  window.addEventListener('scroll', () => {
    if (slash) renderSlash();
    if (menu) closeMenu();
  }, { passive: true });

  // ---------------------------------------------------------------- 끌어서 옮기기

  els.blocks.addEventListener('pointerdown', (event) => {
    const handle = event.target.closest('.jr-handle');
    if (!handle || event.button !== 0) return;
    const row = handle.closest('.jr-block');
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    drag = { id: row.dataset.id, row, handle, startY: event.clientY, moved: false, to: null, pointerId: event.pointerId };
  });

  els.blocks.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (!drag.moved && Math.abs(event.clientY - drag.startY) < 5) return;
    if (!drag.moved) {
      drag.moved = true;
      closeMenu();
      closeSlash();
      drag.row.classList.add('dragging');
      document.body.classList.add('jr-dragging');
      drag.line = document.createElement('div');
      drag.line.className = 'jr-drop-line';
      els.blocks.append(drag.line);
    }
    const rows = Array.from(els.blocks.querySelectorAll('.jr-block'));
    let slot = rows.length;
    for (let i = 0; i < rows.length; i += 1) {
      const rect = rows[i].getBoundingClientRect();
      if (event.clientY < rect.top + rect.height / 2) {
        slot = i;
        break;
      }
    }
    drag.to = slot;
    const box = els.blocks.getBoundingClientRect();
    const y = slot < rows.length ? rows[slot].getBoundingClientRect().top : rows[rows.length - 1].getBoundingClientRect().bottom;
    drag.line.style.top = y - box.top - 1 + 'px';
    if (event.clientY < 60) window.scrollBy(0, -12);
    else if (event.clientY > window.innerHeight - 60) window.scrollBy(0, 12);
  });

  function endDrag(event, cancelled) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const { id, moved, to, handle, row } = drag;
    drag.line?.remove();
    row.classList.remove('dragging');
    document.body.classList.remove('jr-dragging');
    drag = null;
    if (cancelled) return;
    if (!moved) {
      if (menu && menu.id === id) closeMenu();
      else openMenu(id, handle);
      return;
    }
    const from = indexOfId(id);
    if (from === -1 || to === null) return;
    const target = to > from ? to - 1 : to;
    if (target === from) return;
    blocks = J.moveBlock(blocks, from, target);
    structural({ id, offset: 'end' });
  }

  els.blocks.addEventListener('pointerup', (event) => endDrag(event, false));
  els.blocks.addEventListener('pointercancel', (event) => endDrag(event, true));

  // ---------------------------------------------------------------- 내보내기 · 가져오기

  function download(fileName, content, type) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  function stamp() {
    return today.replace(/-/g, '');
  }

  function ask({ title, message = '', items = [], ok = '확인', cancel = '취소', danger = false }) {
    els.dialogTitle.textContent = title;
    els.dialogMessage.textContent = message;
    els.dialogMessage.hidden = !message;
    els.dialogList.replaceChildren(
      ...items.map((text) => Object.assign(document.createElement('li'), { textContent: text }))
    );
    els.dialogList.hidden = !items.length;
    els.dialogOk.textContent = ok;
    els.dialogOk.classList.toggle('danger', danger);
    els.dialogCancel.textContent = cancel || '취소';
    els.dialogCancel.hidden = !cancel;
    els.dialog.returnValue = '';
    const form = els.dialog.querySelector('form');
    return new Promise((resolve) => {
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        form.removeEventListener('submit', onSubmit);
        els.dialog.removeEventListener('close', onClose);
        els.dialogCancel.hidden = false;
        resolve(result);
      };
      const onSubmit = (event) => finish(event.submitter?.value === 'ok');
      const onClose = () => finish(els.dialog.returnValue === 'ok');
      form.addEventListener('submit', onSubmit);
      els.dialog.addEventListener('close', onClose);
      els.dialog.showModal();
      (cancel ? els.dialogCancel : els.dialogOk).focus();
    });
  }

  els.exportJson.addEventListener('click', () => {
    flush();
    const backup = J.buildBackup(store, App.getTodos());
    download(`일기_백업_${stamp()}.json`, JSON.stringify(backup, null, 2), 'application/json');
  });

  els.exportMd.addEventListener('click', () => {
    flush();
    download(`일기_${stamp()}.md`, J.storeToMarkdown(store), 'text/markdown;charset=utf-8');
  });

  els.importBtn.addEventListener('click', () => els.importFile.click());
  els.importFile.addEventListener('change', async () => {
    const file = els.importFile.files[0];
    els.importFile.value = '';
    if (!file) return;
    let incoming;
    try {
      incoming = J.parseBackup(await file.text());
    } catch (error) {
      await ask({ title: '불러올 수 없어요', message: error.message, cancel: null });
      return;
    }
    flush();
    const merged = J.mergeStores(store, incoming.store);
    const have = new Set(App.getTodos().map((t) => t.id));
    const restore = incoming.todos.filter((t) => !have.has(t.id));
    const items = [`새로 추가되는 날: ${merged.added}일`];
    if (merged.replaced) items.push(`이미 있어서 파일 내용으로 바뀌는 날: ${merged.replaced}일`);
    if (restore.length) items.push(`함께 되살리는 할 일: ${restore.length}건`);
    if (incoming.store.template) items.push('일기 양식도 파일의 양식으로 바뀌어요');
    const ok = await ask({
      title: '백업 불러오기',
      message: `‘${file.name}’에서 일기 ${merged.added + merged.replaced}일치를 불러와요.`,
      items,
      ok: '불러오기',
      danger: merged.replaced > 0,
    });
    if (!ok) return;
    store = merged.store;
    els.storageWarning.hidden = J.saveStore(storage, KEY, store);
    if (restore.length) {
      pushing = true;
      try {
        App.update((todos) => [...restore, ...todos]);
      } finally {
        pushing = false;
      }
    }
    onTodosChange(App.getTodos()); // 할 일이 없는 연결은 끊는다
    const current = date;
    date = null;
    open(current || today);
    setStatus('백업을 불러왔어요');
  });

  // ---------------------------------------------------------------- 이벤트

  els.blocks.addEventListener('input', onInput);
  els.blocks.addEventListener('beforeinput', onBeforeInput);
  els.blocks.addEventListener('keydown', onKeydown);
  els.blocks.addEventListener('paste', onPaste);
  els.blocks.addEventListener('change', onChange);
  els.blocks.addEventListener('click', onClick);
  els.blocks.addEventListener('compositionstart', () => {
    composing = true;
  });
  els.blocks.addEventListener('compositionend', () => {
    composing = false;
    const id = splitAfterComposition;
    splitAfterComposition = null;
    if (id) setTimeout(() => splitBlock(id), 0);
  });
  els.blocks.addEventListener('focusout', (event) => {
    if (slash && !els.blocks.contains(event.relatedTarget)) closeSlash();
  });

  els.startTemplate.addEventListener('click', () => {
    blocks = J.blocksFromTemplate(store.template);
    const first = blocks.find((b) => !J.isHeading(b.type)) || blocks[0];
    structural({ id: first.id, offset: 0 });
  });
  els.startBlank.addEventListener('click', () => {
    blocks = [J.createBlock('text')];
    structural({ id: blocks[0].id, offset: 0 });
  });

  els.deleteBtn.addEventListener('click', async () => {
    if (date === TEMPLATE) {
      const ok = await ask({ title: '기본 양식으로 되돌릴까요?', message: '고친 양식은 사라지고 처음 양식(오늘 있었던 일 · 이슈와 내 생각 · 결심 · 계획)으로 돌아가요.', ok: '되돌리기' });
      if (!ok) return;
      store = { ...store, template: null };
      els.storageWarning.hidden = J.saveStore(storage, KEY, store);
      date = null;
      open(TEMPLATE);
      return;
    }
    flush();
    const ids = J.linkedTodoIds(blocks || []);
    const ok = await ask({
      title: `${Core.formatDateLong(date)} 일기를 삭제할까요?`,
      message: ids.length ? `이 일기에서 등록한 할 일 ${ids.length}건도 함께 삭제돼요. 되돌릴 수 없어요.` : '되돌릴 수 없어요.',
      ok: '삭제',
      danger: true,
    });
    if (!ok) return;
    const entries = { ...store.entries };
    delete entries[date];
    store = { ...store, entries };
    els.storageWarning.hidden = J.saveStore(storage, KEY, store);
    if (ids.length) {
      pushing = true;
      try {
        App.update((todos) => Core.removeMany(todos, ids));
      } finally {
        pushing = false;
      }
    }
    blocks = null;
    linked = new Set();
    renderBlocks();
    renderSide();
    setStatus('삭제했어요');
    els.startTemplate.focus();
  });

  els.prevDay.addEventListener('click', () => go(Core.addDays(date, -1)));
  els.nextDay.addEventListener('click', () => go(Core.addDays(date, 1)));

  els.calPrev.addEventListener('click', () => {
    ({ year: calYear, month: calMonth } = Core.addMonths(calYear, calMonth, -1));
    renderSide();
  });
  els.calNext.addEventListener('click', () => {
    ({ year: calYear, month: calMonth } = Core.addMonths(calYear, calMonth, 1));
    renderSide();
  });
  els.calToday.addEventListener('click', () => go(today));
  els.calGrid.addEventListener('click', (event) => {
    const cell = event.target.closest('.jr-day');
    if (cell) go(cell.dataset.date);
  });

  els.search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      const query = els.search.value.trim();
      const terms = Core.parseQuery(query);
      if (!terms.length) closeResults(false);
      else showResults({ kind: 'search', query, terms });
    }, 150);
  });
  els.search.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.isComposing) return;
    event.preventDefault();
    els.search.value = '';
    closeResults(false);
  });
  els.collect.addEventListener('change', () => {
    if (!els.collect.value) return closeResults(false);
    els.search.value = '';
    showResults({ kind: 'collect', name: els.collect.value });
  });
  els.resultsClose.addEventListener('click', () => {
    els.search.value = '';
    closeResults(true);
  });
  els.resultsList.addEventListener('click', (event) => {
    const line = event.target.closest('.jr-result-line');
    const head = event.target.closest('.jr-result-date');
    if (line) openFromResult(line.dataset.date, line.dataset.id);
    else if (head) {
      event.preventDefault();
      openFromResult(head.getAttribute('href').slice('#/journal/'.length), null);
    }
  });

  App.onChange(onTodosChange);

  window.addEventListener('hashchange', onRoute);
  window.addEventListener('pagehide', flush);
  window.addEventListener('storage', (event) => {
    if (event.storageArea !== storage || (event.key !== null && event.key !== KEY)) return;
    store = J.loadStore(storage, KEY);
    // 이 탭에서 편집 중이 아니면 다른 탭의 내용을 그대로 보여 준다
    if (date !== null && !els.blocks.contains(document.activeElement)) {
      const current = date;
      date = null;
      open(current);
    } else {
      renderSide();
    }
  });

  // 페이지를 켜 둔 채 날짜가 바뀌면 '오늘'·'어제' 표시를 고친다.
  setInterval(() => {
    const now = App.getToday();
    if (now === today) return;
    today = now;
    if (date !== null) {
      renderPage();
      renderSide();
    }
  }, 60 * 1000);

  // ---------------------------------------------------------------- 다른 화면(업무 도구)과 주고받는 창구

  window.JournalApp = Object.freeze({
    /**
     * target 날짜 일기의 제목 heading 아래에 글머리 줄들을 덧붙인다(이미 있는 줄은 건너뜀).
     * 일기가 없으면 양식으로 만든 뒤 덧붙인다. 덧붙인 줄 수를 돌려준다.
     */
    appendToSection(target, heading, texts) {
      if (!Core.normalizeDueDate(target)) return 0;
      flush();
      const editing = date === target && blocks;
      const base = editing
        ? blocks
        : store.entries[target] ? structuredClone(store.entries[target].blocks) : J.blocksFromTemplate(store.template);
      const result = J.appendToSection(base, heading, texts);
      if (!result.added) return 0;
      if (editing) {
        blocks = result.blocks;
        renderBlocks();
        persist();
        return result.added;
      }
      const now = Date.now();
      const prev = store.entries[target];
      const entry = prev ? { ...prev, blocks: result.blocks, updatedAt: now } : J.createEntry(target, result.blocks, now);
      store = { ...store, entries: { ...store.entries, [target]: entry } };
      els.storageWarning.hidden = J.saveStore(storage, KEY, store);
      if (date === target) {
        date = null; // 같은 날 '시작' 화면이 열려 있었으면 새로 연다
        open(target);
      } else if (date !== null) {
        renderSide();
      }
      return result.added;
    },
  });

  // ---------------------------------------------------------------- 시작

  if (!storage) els.storageWarning.hidden = false;
  buildCalendar();
  onTodosChange(App.getTodos()); // 할 일 쪽에서 바뀐 것(다른 버전에서 지운 할 일 등)을 먼저 반영
  onRoute();
})();
