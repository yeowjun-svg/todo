/**
 * 노트 화면(DOM 계층) — 노션식 블록 편집기. 순수 로직은 NotesCore(노트)와 JournalCore(블록).
 * (파일 이름과 jr- 클래스는 예전 일기 기능에서 왔다. 일기 화면은 2026-12에 없앴다.)
 *
 * 주소:
 *   #/notes        노트 목록(노트북 · 태그 · 검색)
 *   #/notes/<id>   노트 하나
 *   #/journal…     예전 일기 주소 → #/notes로 보낸다
 *
 * 할 일 블록은 [할 일로]를 누르면 할 일 목록에 등록된다. 그 뒤로는 체크(완료)만 서로 맞추고 글·마감은 따로 둔다.
 * 저장돼 있던 일기는 지우지 않고, 옆 패널의 [노트로 옮기기]로 노트에 복사할 수 있다.
 */
(function () {
  'use strict';

  const J = window.JournalCore;
  const N = window.NotesCore;
  const U = window.UpnoteCore;
  const Core = window.TodoCore;
  const App = window.TodoApp;
  const History = window.NoteHistory;
  const S = window.SecretCore;

  const OLD_JOURNAL_KEY = 'todo-app/journal/v1'; // 예전 일기(읽기만 한다)
  const OLD_JOURNAL_MOVED_KEY = 'todo-app/journal-moved/v1'; // 노트로 옮겼으면 '1' — 이 기기에만
  const SAVE_MS = 400;
  const NOTES_KEY = 'todo-app/notes/v1';
  const NOTES_HOME = 'notes:'; // #/notes — 노트 목록만(열린 노트 없음)
  const NOTE_PREFIX = 'note:'; // 'note:<id>' — 열린 노트
  const NOTE_META_MS = 300;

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
    blocks: byId('jr-blocks'),
    foot: byId('jr-page-foot'),
    deleteBtn: byId('jr-delete'),
    search: byId('jr-search-input'),
    upSend: byId('up-send'),
    upOpen: byId('up-open'),
    upLinkBtn: byId('up-link-btn'),
    upStatus: byId('up-status'),
    upLinkForm: byId('up-link-form'),
    upLinkInput: byId('up-link-input'),
    upLinkCancel: byId('up-link-cancel'),
    upUnlink: byId('up-unlink'),
    upLinkError: byId('up-link-error'),
    upImport: byId('up-import'),
    upUndo: byId('up-undo'),
    upImportForm: byId('up-import-form'),
    upImportText: byId('up-import-text'),
    upImportPreview: byId('up-import-preview'),
    upImportClip: byId('up-import-clip'),
    upImportOpen: byId('up-import-open'),
    upImportReplace: byId('up-import-replace'),
    upImportAppend: byId('up-import-append'),
    upImportCancel: byId('up-import-cancel'),
    upDialog: byId('up-dialog'),
    upForm: byId('up-form'),
    upDate: byId('up-date'),
    upNotebook: byId('up-notebook'),
    upFormat: byId('up-format'),
    upTitle: byId('up-title'),
    upResend: byId('up-resend'),
    upLong: byId('up-long'),
    pageTools: byId('jr-page-tools'),
    selectAll: byId('jr-select-all'),
    selectHint: byId('jr-select-hint'),
    copy: byId('jr-copy'),
    ntSide: byId('nt-side'),
    ntHead: byId('nt-head'),
    ntTitle: byId('nt-title'),
    ntNotebook: byId('nt-notebook'),
    ntTags: byId('nt-tags'),
    ntPin: byId('nt-pin'),
    ntLock: byId('nt-lock'),
    found: byId('found-notes'),
    foundTitle: byId('found-notes-title'),
    foundList: byId('found-notes-list'),
    ntTemplate: byId('nt-template'),
    ntNewTemplate: byId('nt-new-template'),
    tdDialog: byId('td-dialog'),
    tdForm: byId('td-form'),
    tdTitle: byId('td-title'),
    tdDate: byId('td-date'),
    tdTime: byId('td-time'),
    tdExtra: byId('td-extra'),
    ntLocked: byId('nt-locked'),
    ntSub: byId('nt-sub'),
    ntSaveStatus: byId('nt-save-status'),
    ntHome: byId('nt-home'),
    ntHomeText: byId('nt-home-text'),
    ntNewForm: byId('nt-new-form'),
    ntNewTitle: byId('nt-new-title'),
    ntNewWhere: byId('nt-new-where'),
    ntListTitle: byId('nt-list-title'),
    ntList: byId('nt-list'),
    ntListEmpty: byId('nt-list-empty'),
    ntBooks: byId('nt-books'),
    ntBookActions: byId('nt-book-actions'),
    ntBookRename: byId('nt-book-rename'),
    ntBookDelete: byId('nt-book-delete'),
    ntBookForm: byId('nt-book-form'),
    ntBookName: byId('nt-book-name'),
    ntBookParent: byId('nt-book-parent'),
    ntBookError: byId('nt-book-error'),
    ntTagList: byId('nt-tag-list'),
    ntTagEmpty: byId('nt-tag-empty'),
    oldCard: byId('nt-old-journal'),
    oldText: byId('nt-old-text'),
    oldMove: byId('nt-old-move'),
    oldStatus: byId('nt-old-status'),
    slash: byId('jr-slash'),
    blockMenu: byId('jr-block-menu'),
    scSet: byId('sc-set'),
    scPanel: byId('sc-panel'),
    scPassword: byId('sc-password'),
    scOpen: byId('sc-open'),
    scError: byId('sc-error'),
    scBar: byId('sc-bar'),
    scLock: byId('sc-lock'),
    scChange: byId('sc-change'),
    scRemove: byId('sc-remove'),
    scDialog: byId('sc-dialog'),
    scForm: byId('sc-form'),
    scDialogTitle: byId('sc-dialog-title'),
    scDialogHelp: byId('sc-dialog-help'),
    scOldField: byId('sc-old-field'),
    scOld: byId('sc-old'),
    scNewField: byId('sc-new-field'),
    scNew: byId('sc-new'),
    scAgainField: byId('sc-again-field'),
    scAgain: byId('sc-again'),
    scWarn: byId('sc-warn'),
    scDialogError: byId('sc-dialog-error'),
    scCancel: byId('sc-cancel'),
    scOk: byId('sc-ok'),
    trashed: byId('nt-trashed'),
    restore: byId('nt-restore'),
    purge: byId('nt-purge'),
    focusMode: byId('nt-focus'),
    more: byId('nt-more'),
    toc: byId('nt-toc'),
    tocList: byId('nt-toc-list'),
    backlinks: byId('nt-backlinks'),
    backlinksTitle: byId('nt-backlinks-title'),
    backlinksList: byId('nt-backlinks-list'),
    sort: byId('nt-sort'),
    emptyTrash: byId('nt-empty-trash'),
    format: byId('nt-format'),
    hvDialog: byId('hv-dialog'),
    hvTitle: byId('hv-title'),
    hvEmpty: byId('hv-empty'),
    hvBody: byId('hv-body'),
    hvList: byId('hv-list'),
    hvPreview: byId('hv-preview'),
    hvRestore: byId('hv-restore'),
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
    todo: '할 일',
    quote: '인용',
    callout: '강조할 내용',
    code: '코드 (끝의 빈 줄에서 Enter를 누르면 나가요)',
    toggle: '토글 제목 (Enter로 안쪽 내용 쓰기)',
  };
  const TYPE_NAMES = Object.fromEntries(J.COMMANDS.map((c) => [c.type, c.label]));
  const RESULT_MARKERS = { bullet: '•', number: '•', quote: '❝', callout: '💡', h1: '#', h2: '#', h3: '#', text: '', todo: '☐' };

  const storage = App.storage;
  const timeFormat = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' });
  let plaintextOnly = true; // contenteditable="plaintext-only" 지원 여부(첫 블록을 만들 때 확인)

  let notes = N.loadStore(storage, NOTES_KEY);
  const FOLD_KEY = 'todo-app/note-folds/v1';
  const MAX_FOLDS = 500;
  /** 접어 둔 토글 id(이 기기에만 저장 — 접고 펴도 노트가 '수정됨'이 되지 않는다) */
  const folded = new Set(loadFolds());
  const SORT_KEY = 'todo-app/note-sort/v1';
  let noteSort = loadSort(); // 노트 목록 정렬(이 기기에만)
  let noteFilter = N.FILTER_ALL; // 노트 목록 필터: 전체 · 고정 · 노트북 없음 · 노트북 id
  let noteTag = ''; // 고른 태그(없으면 '')
  const MAX_FOUND = 20; // 통합 검색에서 상대 쪽 결과를 보여 줄 개수
  let noteMetaTimer = null;
  let allSelected = false; // 페이지 전체 선택(Ctrl+A 두 번 · [전체 선택])
  let pendingCopy = false; // 전체 선택 중 Ctrl+C: copy 이벤트가 안 오면 직접 복사
  let importUndo = null; // { noteId, blocks, tags } — 업노트에서 가져오기 직전의 본문(되돌리기용)
  let date = null; // NOTES_HOME · 'note:<id>'. 다른 화면이면 null
  let blocks = null; // 열린 페이지의 블록(편집용 사본). 열린 노트가 없으면 null
  let saveTimer = null;
  // 비밀번호 노트: notes에는 언제나 암호문만 있고, 연 내용은 blocks에만 있다
  const RELOCK_MS = 5 * 60 * 1000;
  let session = null; // { password, locks, used } — 비밀번호를 맞게 넣은 동안만(메모리에만)
  let secretLock = null; // 지금 연 비밀번호 노트의 자물쇠. 비밀번호 노트가 아니거나 잠겨 있으면 null
  let sealing = Promise.resolve(); // 암호화해 저장하는 일(순서대로)
  let sealingCount = 0;
  let results = null; // { kind: 'search'|'tag', ... } 검색 결과·태그 모아 보기를 보여 주는 중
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
    if (/^#\/journal(\/|$)/.test(h)) return NOTES_HOME; // 예전 일기 주소(즐겨찾기 등)
    if (!/^#\/notes(\/|$)/.test(h)) return null;
    let id = '';
    try {
      id = decodeURIComponent(h.slice('#/notes/'.length));
    } catch {
      id = '';
    }
    return h.startsWith('#/notes/') && id ? NOTE_PREFIX + id : NOTES_HOME;
  }

  function isNote(value) {
    return typeof value === 'string' && value.startsWith(NOTE_PREFIX);
  }

  function noteIdOf(value) {
    return isNote(value) ? value.slice(NOTE_PREFIX.length) : null;
  }

  function openNote() {
    const id = noteIdOf(date);
    return id ? notes.notes[id] || null : null;
  }

  function loadSort() {
    try {
      const value = storage?.getItem(SORT_KEY);
      return N.SORTS.some((s) => s.key === value) ? value : 'updated';
    } catch {
      return 'updated';
    }
  }

  /** 열린 노트가 읽기만 되는지(잠갔거나 휴지통에 있음) */
  function isLocked() {
    const note = openNote();
    return Boolean(note && (note.locked || note.deletedAt));
  }

  function go(target) {
    const hash = isNote(target) ? '#/notes/' + encodeURIComponent(noteIdOf(target)) : '#/notes';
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
        hideFormat();
        setFocusMode(false);
        date = null;
        blocks = null;
        secretLock = null;
      }
      return;
    }
    if (location.hash.startsWith('#/journal')) history.replaceState(null, '', '#/notes');
    if (target !== date) {
      flush();
      open(target);
    }
    if (results) closeResults(false);
  }

  function open(target) {
    closeSlash();
    closeMenu();
    clearAllSelected();
    els.upImportForm.hidden = true;
    els.upLinkForm.hidden = true;
    els.more.open = false;
    hideFormat();
    if (target !== date && date !== null) setStatus('');
    date = target;
    secretLock = null;
    els.scPassword.value = '';
    els.scError.textContent = '';
    const note = openNote();
    if (note && N.isSecret(note)) {
      blocks = null;
      els.ntTitle.value = note.title;
      els.ntTags.value = note.tags.join(', ');
      if (session) unlockOpen(session.password, { quiet: true });
    } else if (note) {
      blocks = structuredClone(note.blocks);
      els.ntTitle.value = note.title; // 제목 칸에 커서가 남아 있어도 새로 연 노트의 것으로
      els.ntTags.value = note.tags.join(', ');
    } else {
      blocks = null;
      if (isNote(target)) {
        // 지워졌거나 없는 노트: 목록으로
        date = NOTES_HOME;
        history.replaceState(null, '', '#/notes');
      }
    }
    if (!blocks) setFocusMode(false);
    renderPage();
    renderBlocks();
    renderNotesSide();
  }

  // ---------------------------------------------------------------- 저장

  function setStatus(text) {
    els.ntSaveStatus.textContent = text;
  }

  function saveNotes() {
    const ok = N.saveStore(storage, NOTES_KEY, notes);
    els.storageWarning.hidden = ok;
    return ok;
  }

  function persist() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (!blocks || !isNote(date)) return;
    if (secretLock) {
      persistSecret();
      return;
    }
    const now = Date.now();
    const before = openNote();
    notes = N.updateNote(notes, noteIdOf(date), { blocks }, now);
    if (openNote() !== before) keepVersion(before);
    setStatus(saveNotes() ? '저장됨 · ' + timeFormat.format(new Date(now)) : '저장 실패');
    renderPage();
    renderNotesSide();
  }

  /** 고치기 전 내용을 이전 버전으로 남긴다. 비밀번호 노트는 남기지 않는다. */
  function keepVersion(note, options) {
    return note && !N.isSecret(note) ? History.record(note, options) : Promise.resolve();
  }

  /** 연 비밀번호 노트를 암호화해 저장한다. 고친 내용이 암호화 없이 저장소에 들어가는 일은 없다. */
  function persistSecret() {
    const id = noteIdOf(date);
    if (isLocked()) return;
    const lock = secretLock;
    const copy = structuredClone(blocks);
    sealingCount += 1;
    setStatus('저장 중…');
    sealing = sealing.then(async () => {
      let ok = false;
      try {
        const sealed = await S.seal(copy, lock);
        const note = notes.notes[id];
        if (note && N.isSecret(note)) {
          const now = Date.now();
          notes = N.setBlocks(notes, id, sealed, now);
          ok = saveNotes();
          if (date !== null) renderNotesSide();
        } else ok = true; // 그 사이 지워졌다
      } catch {
        ok = false;
      }
      sealingCount -= 1;
      if (noteIdOf(date) === id) {
        setStatus(ok ? '암호화해 저장됨 · ' + timeFormat.format(new Date()) : '저장하지 못했어요. 내용을 복사해 두세요.');
        renderPage();
      }
    });
  }

  function scheduleSave() {
    setStatus('저장 중…');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(persist, SAVE_MS);
  }

  /** 미뤄 둔 저장을 지금 한다(화면을 떠날 때 등). */
  function flush() {
    if (saveTimer) persist();
    if (noteMetaTimer) {
      clearTimeout(noteMetaTimer);
      noteMetaTimer = null;
      saveNotes();
    }
  }

  /** 구조가 바뀐 뒤(블록 추가·삭제·이동·종류 변경): 다시 그리고 바로 저장한다. */
  function structural(focus) {
    blocks = J.fixInside(blocks);
    renderBlocks({ focus });
    persist();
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

  // ---- 토글 접기

  function loadFolds() {
    try {
      const list = JSON.parse(storage?.getItem(FOLD_KEY) || '[]');
      return Array.isArray(list) ? list.filter((id) => typeof id === 'string') : [];
    } catch {
      return [];
    }
  }

  function setFolded(id, closed) {
    if (closed) folded.add(id);
    else folded.delete(id);
    try {
      storage?.setItem(FOLD_KEY, JSON.stringify(Array.from(folded).slice(-MAX_FOLDS)));
    } catch {
      /* 저장하지 못해도 이번에는 접힌다 */
    }
    applyFolds();
  }

  /** 접힌 토글의 안쪽 줄을 숨기고 삼각형 방향을 맞춘다(다시 그리지 않아 커서가 그대로 있다). */
  function applyFolds() {
    const hidden = J.hiddenIds(blocks, folded);
    for (const row of els.blocks.querySelectorAll('.jr-block')) {
      row.hidden = hidden.has(row.dataset.id);
      row.querySelector('.jr-fold')?.setAttribute('aria-expanded', String(!folded.has(row.dataset.id)));
    }
  }

  /** 접힌 토글 안의 블록이면 그 토글을 펼친다. */
  function revealBlock(id) {
    const index = indexOfId(id);
    const head = index === -1 ? -1 : J.toggleOf(blocks, index);
    if (head !== -1 && folded.has(blocks[head].id)) setFolded(blocks[head].id, false);
  }

  function isFoldedAt(index) {
    return folded.has(blocks[index].id) && J.unitEnd(blocks, index) > index + 1;
  }

  /** index 블록 다음에 새 블록을 넣을 자리: 펼친 토글이면 안쪽 첫 줄, 접힌 토글이면 그 토글 아래. */
  function slotAfter(index) {
    const block = blocks[index];
    if (!block) return { at: index + 1, inside: false };
    if (block.toggle && isFoldedAt(index)) return { at: J.unitEnd(blocks, index), inside: false };
    return { at: index + 1, inside: Boolean(block.toggle || block.inside) };
  }

  /** 블록에 포커스(텍스트면 커서 위치까지). offset: 숫자 | 'end' */
  function focusBlock(id, offset = 'end') {
    revealBlock(id);
    const row = rowOf(id);
    if (!row) return;
    const text = row.querySelector('.jr-text');
    if (!text) {
      const cells = row.querySelectorAll('.jr-cell');
      if (cells.length) return focusCell(cells[offset === 'end' ? cells.length - 1 : 0]);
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
    let i = index + direction;
    while (blocks[i] && rowOf(blocks[i].id)?.hidden) i += direction; // 접힌 내용은 건너뛴다
    if (blocks[i]) focusBlock(blocks[i].id, offset);
  }

  // ---------------------------------------------------------------- 비밀번호 노트

  /** 열린 비밀번호 노트를 password로 연다. 맞으면 true. */
  async function unlockOpen(password, { quiet = false } = {}) {
    const target = date;
    await sealing; // 방금 고친 내용이 저장된 다음에 읽는다
    const note = openNote();
    if (date !== target || !note || !N.isSecret(note)) return false;
    const locks = session && session.password === password ? session.locks : new Map();
    const opened = await S.unseal(note.blocks, password, locks);
    if (date !== target) return false;
    if (!opened) {
      if (!quiet) els.scError.textContent = '비밀번호가 맞지 않아요.';
      return false;
    }
    session = { password, locks, used: Date.now() };
    secretLock = opened.lock;
    blocks = opened.blocks;
    els.scPassword.value = '';
    els.scError.textContent = '';
    renderBlocks();
    return true;
  }

  /** 비밀번호를 잊고(메모리에서 지우고) 열려 있던 비밀번호 노트를 닫는다. */
  function lockSecrets() {
    if (!session) return;
    const showing = Boolean(secretLock);
    flush(); // 고치던 내용은 지금의 자물쇠로 암호화해 저장한다
    session = null;
    if (!showing) return;
    for (const dialog of [els.tdDialog, els.upDialog, els.dialog]) if (dialog.open) dialog.close();
    if (results) return void ((blocks = null), (secretLock = null), renderBlocks());
    open(date);
  }

  function checkRelock() {
    if (session && Date.now() - session.used >= RELOCK_MS) lockSecrets();
  }

  let scMode = null; // 'set' 처음 정하기 · 'use' 이미 쓰는 비밀번호로 잠그기 · 'change' 바꾸기

  const secretNotes = () => Object.values(notes.notes).filter(N.isSecret);

  function openSecretDialog(change) {
    if (!S.available()) {
      setStatus('이 브라우저에서는 비밀번호를 걸 수 없어요');
      return;
    }
    flush();
    const count = secretNotes().length;
    scMode = change ? 'change' : count ? 'use' : 'set';
    els.scDialogTitle.textContent = change ? '노트 비밀번호 바꾸기' : '이 노트에 비밀번호 걸기';
    els.scDialogHelp.textContent = {
      set: `모든 비밀번호 노트에 함께 쓸 비밀번호를 정해 주세요(${S.MIN_PASSWORD}자 이상). 본문은 암호화되고, 제목과 태그는 그대로 보여요.`,
      use: '다른 비밀번호 노트에 쓰고 있는 비밀번호를 넣어 주세요. 본문은 암호화되고, 제목과 태그는 그대로 보여요.',
      change: `비밀번호 노트 ${count}건의 비밀번호를 함께 바꿔요(${S.MIN_PASSWORD}자 이상).`,
    }[scMode];
    els.scOldField.hidden = scMode === 'set';
    els.scNewField.hidden = scMode === 'use';
    els.scAgainField.hidden = scMode === 'use';
    els.scWarn.hidden = scMode === 'use';
    els.scOk.textContent = change ? '바꾸기' : '잠그기';
    for (const input of [els.scOld, els.scNew, els.scAgain]) input.value = '';
    els.scDialogError.textContent = '';
    els.scDialog.showModal();
    (scMode === 'set' ? els.scNew : els.scOld).focus();
  }

  /** 창의 [잠그기] · [바꾸기]. 문제가 있으면 보여 줄 글을 돌려준다. */
  async function submitSecret() {
    const old = els.scOld.value;
    const next = els.scNew.value;
    if (scMode !== 'use') {
      if (Array.from(next).length < S.MIN_PASSWORD) return `새 비밀번호는 ${S.MIN_PASSWORD}자 이상으로 정해 주세요.`;
      if (next !== els.scAgain.value) return '새 비밀번호 두 칸이 서로 달라요.';
    }
    await sealing;
    const locks = new Map();

    if (scMode === 'change') {
      // 모두 풀어 새로 암호화한 다음 한 번에 저장한다(중간에 실패하면 아무것도 바뀌지 않게)
      const lock = await S.makeLock(next);
      let store = notes;
      let skipped = 0;
      for (const note of secretNotes()) {
        const opened = await S.unseal(note.blocks, old, locks);
        if (opened) store = N.setBlocks(store, note.id, await S.seal(opened.blocks, lock));
        else if (note.id === noteIdOf(date)) return '지금 비밀번호가 맞지 않아요.';
        else skipped += 1;
      }
      const before = notes;
      if (Object.keys(store.notes).some((id) => store.notes[id] !== before.notes[id])) notes = store;
      if (!saveNotes()) {
        notes = before;
        return '저장하지 못했어요. 비밀번호는 그대로예요.';
      }
      session = { password: next, locks: new Map([[`${lock.iterations}|${lock.salt}`, lock]]), used: Date.now() };
      secretLock = lock;
      setStatus('비밀번호를 바꿨어요' + (skipped ? ` · ${skipped}건은 다른 비밀번호를 써서 그대로 뒀어요` : ''));
      return '';
    }

    const note = openNote();
    if (!note || !blocks || isLocked() || N.isSecret(note)) return '이 노트에는 지금 비밀번호를 걸 수 없어요.';
    let lock = null;
    if (scMode === 'use') {
      for (const other of secretNotes()) {
        const opened = await S.unseal(other.blocks, old, locks);
        if (opened) {
          lock = opened.lock;
          break;
        }
      }
      if (!lock) return '비밀번호가 맞지 않아요.';
    } else lock = await S.makeLock(next);
    const sealed = await S.seal(blocks, lock);
    const before = notes;
    notes = N.setBlocks(N.updateNote(notes, note.id, { template: false }), note.id, sealed);
    if (!saveNotes()) {
      notes = before;
      return '저장하지 못했어요. 비밀번호를 걸지 않았어요.';
    }
    await History.forget([note.id]); // 암호화하기 전의 이전 버전도 지운다
    importUndo = null;
    locks.set(`${lock.iterations}|${lock.salt}`, lock);
    session = { password: scMode === 'use' ? old : next, locks, used: Date.now() };
    secretLock = lock;
    renderPage();
    renderNotesSide();
    setStatus('비밀번호를 걸었어요');
    return '';
  }

  // ---------------------------------------------------------------- 그리기

  function renderPage() {
    els.root.classList.toggle('notes-home', date === NOTES_HOME);
    els.ntHead.hidden = !isNote(date);
    els.ntHome.hidden = date !== NOTES_HOME;
    els.pageTools.hidden = !blocks;
    els.page.hidden = Boolean(results);
    els.blocks.hidden = !blocks;
    els.foot.hidden = !blocks || isLocked();
    els.blocks.classList.toggle('is-locked', isLocked());
    const secret = Boolean(openNote() && N.isSecret(openNote()));
    els.scPanel.hidden = !secret || Boolean(blocks);
    els.scBar.hidden = !secretLock || Boolean(openNote() && openNote().deletedAt);
    els.scSet.hidden = secret;
    els.ntTemplate.closest('p').hidden = secret;
    els.upSend.closest('.up-row').hidden = secret && !blocks;
    els.more.querySelector('[data-action=history]').hidden = secret;
    renderNoteHead();
    renderInfo();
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
      if (row && active.classList.contains('jr-cell')) {
        const at = Array.from(row.querySelectorAll('.jr-cell')).indexOf(active);
        restore = { id: row.dataset.id, part: 'jr-cell', cell: at, offset: caretOffset(active) };
      } else if (row) {
        const part = active.classList.contains('jr-text') ? 'text' : active.className.split(' ')[0];
        restore = { id: row.dataset.id, offset: part === 'text' ? caretOffset(active) : 'end', part };
      }
    }
    pullLinked();
    const numbers = J.numberLabels(blocks);
    els.blocks.replaceChildren(...blocks.map((block, i) => buildRow(block, numbers.get(i))));
    applyFolds();
    renderPage();
    if (restore) {
      if (restore.part === 'jr-cell') focusCell(rowOf(restore.id)?.querySelectorAll('.jr-cell')[restore.cell], restore.offset);
      else if (!restore.part || restore.part === 'text') focusBlock(restore.id, restore.offset);
      else rowOf(restore.id)?.querySelector('.' + restore.part)?.focus({ preventScroll: true });
    }
  }

  function makeEditable(el) {
    if (isLocked()) return; // 읽기만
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

  // ---- 글 안의 서식: 표시 글자(**, ==, [[ …)도 DOM에 그대로 두고 커서가 없을 때 CSS로 숨긴다

  function decorated(nodes) {
    const TAGS = { bold: 'strong', italic: 'em', strike: 's', mark: 'mark', code: 'code' };
    return nodes.flatMap((node) => {
      if (!node.children) return [document.createTextNode(node.text)];
      const el = document.createElement(TAGS[node.type] || 'a');
      el.append(...decorated(node.children));
      if (node.type === 'url') {
        el.className = 'md-link';
        el.href = node.text;
        el.title = node.text;
      } else if (node.type === 'link') {
        el.className = 'md-link md-note';
        const target = N.findByTitle(notes, node.text);
        el.dataset.title = node.text;
        el.href = target ? '#/notes/' + encodeURIComponent(target.id) : '#/notes';
        el.classList.toggle('is-missing', !target);
        el.title = target ? '노트 열기' : '아직 없는 노트예요. 누르면 만들어요';
      }
      const sign = (text) => (text ? [Object.assign(document.createElement('span'), { className: 'md-sign', textContent: text })] : []);
      return [...sign(node.open), el, ...sign(node.close)];
    });
  }

  function fillText(el, block, text = block.text) {
    if (block.code || !text) el.textContent = text;
    else el.replaceChildren(...decorated(J.parseInline(text)));
  }

  function openLink(link) {
    if (!link.classList.contains('md-note')) {
      window.open(link.href, '_blank', 'noopener');
      return;
    }
    flush();
    const title = link.dataset.title;
    let note = N.findByTitle(notes, title);
    if (!note) {
      const from = openNote();
      const result = N.createNote(notes, { title, notebookId: from ? from.notebookId : null });
      notes = result.store;
      note = result.note;
      saveNotes();
    }
    go(NOTE_PREFIX + note.id);
  }

  // ---- 서식 막대

  /** 지금 글자를 선택한 블록 { el, block, index, start, end }. 없으면 null */
  function pickedText() {
    const el = document.activeElement;
    if (!blocks || isLocked() || !el || !el.classList.contains('jr-text')) return null;
    const found = blockOfEl(el);
    const sel = found && !found.block.code && selectionOffsets(el);
    return sel && !sel.collapsed && sel.end > sel.start ? { el, ...found, start: sel.start, end: sel.end } : null;
  }

  function hideFormat() {
    els.format.hidden = true;
  }

  function updateFormat() {
    if (els.format.hidden && els.root.hidden) return;
    if (composing || slash || menu || !pickedText()) return hideFormat();
    const rect = window.getSelection().getRangeAt(0).getBoundingClientRect();
    els.format.hidden = false;
    const { offsetWidth: width, offsetHeight: height } = els.format;
    const touch = window.matchMedia('(pointer: coarse)').matches; // 휴대폰은 위쪽에 복사·붙여넣기 메뉴가 뜬다
    let top = touch ? rect.bottom + 14 : rect.top - height - 8;
    if (top < 8) top = rect.bottom + 8;
    els.format.style.top = Math.min(top, window.innerHeight - height - 8) + 'px';
    els.format.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)) + 'px';
  }

  function applyMark(kind) {
    const picked = pickedText();
    if (!picked) {
      setStatus('먼저 글자를 선택해 주세요');
      return;
    }
    const { el, block, index } = picked;
    const next = J.toggleMark(readText(el), picked.start, picked.end, kind);
    if (!next || Array.from(next.text).length > J.MAX_BLOCK_TEXT) return;
    blocks[index] = { ...block, text: next.text };
    fillText(el, blocks[index]);
    setCaret(el, next.end);
    const end = window.getSelection().getRangeAt(0).cloneRange();
    setCaret(el, next.start);
    const start = window.getSelection().getRangeAt(0);
    window.getSelection().setBaseAndExtent(start.startContainer, start.startOffset, end.startContainer, end.startOffset);
    scheduleSave();
    updateFormat();
  }

  // ---- 표

  function focusCell(cell, offset = 'end') {
    if (!cell) return;
    cell.focus({ preventScroll: true });
    if (!isLocked()) setCaret(cell, offset);
    cell.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function buildTable(block) {
    const wrap = document.createElement('div');
    wrap.className = 'jr-table';
    const table = document.createElement('table');
    J.tableRows(block.text).forEach((cells, r) => {
      const tr = table.insertRow();
      cells.forEach((text, c) => {
        const td = document.createElement(r === 0 ? 'th' : 'td');
        const cell = document.createElement('div');
        cell.className = 'jr-cell';
        makeEditable(cell);
        cell.setAttribute('role', 'textbox');
        cell.setAttribute('aria-label', `${r + 1}줄 ${c + 1}칸`);
        fillText(cell, block, text);
        td.append(cell);
        tr.append(td);
      });
    });
    const scroll = document.createElement('div');
    scroll.className = 'jr-table-scroll';
    scroll.append(table);
    wrap.append(scroll);
    if (!isLocked()) {
      const tools = document.createElement('div');
      tools.className = 'jr-table-tools';
      for (const [action, label] of [['row', '+ 줄'], ['col', '+ 칸'], ['delRow', '이 줄 삭제'], ['delCol', '이 칸 삭제']]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.table = action;
        button.textContent = label;
        tools.append(button);
      }
      tools.addEventListener('mousedown', (event) => event.preventDefault()); // 고른 칸의 포커스 유지
      wrap.append(tools);
    }
    return wrap;
  }

  /** 화면의 표 → 2차원 배열 */
  function readTable(row) {
    return Array.from(row.querySelectorAll('tr')).map((tr) => Array.from(tr.querySelectorAll('.jr-cell')).map(readText));
  }

  function cellAt(cell) {
    return { r: cell.closest('tr').rowIndex, c: cell.closest('td, th').cellIndex };
  }

  /** 표를 바꾼 뒤 다시 그리고 (r, c) 칸에 커서를 둔다. */
  function setTable(index, rows, r, c) {
    const text = J.tableText(rows);
    if (Array.from(text).length > J.MAX_BLOCK_TEXT) {
      setStatus('표가 너무 커요. 표를 나눠 주세요.');
      return;
    }
    const { id } = blocks[index];
    blocks[index] = { ...blocks[index], text };
    structural(null);
    const tr = rowOf(id)?.querySelectorAll('tr')[Math.min(r, rows.length - 1)];
    focusCell(tr?.querySelectorAll('.jr-cell')[Math.min(c, rows[0].length - 1)]);
  }

  function tableAction(found, action) {
    const cell = found.row.contains(document.activeElement) ? document.activeElement.closest('.jr-cell') : null;
    const rows = readTable(found.row);
    const { r, c } = cell ? cellAt(cell) : { r: rows.length - 1, c: rows[0].length - 1 };
    if (action === 'row') {
      rows.splice(r + 1, 0, rows[0].map(() => ''));
      setTable(found.index, rows, r + 1, 0);
    } else if (action === 'col') {
      rows.forEach((x) => x.splice(c + 1, 0, ''));
      setTable(found.index, rows, r, c + 1);
    } else if (action === 'delRow' && rows.length > 1) {
      rows.splice(r, 1);
      setTable(found.index, rows, r, c);
    } else if (action === 'delCol' && rows[0].length > 1) {
      rows.forEach((x) => x.splice(c, 1));
      setTable(found.index, rows, r, c);
    }
  }

  function onCellKey(event, found) {
    if (event.isComposing || event.keyCode === 229) return;
    const cell = event.target;
    const cells = Array.from(found.row.querySelectorAll('.jr-cell'));
    const at = cells.indexOf(cell);
    const width = found.row.querySelectorAll('tr')[0].cells.length;
    const move = (to) => {
      event.preventDefault();
      if (cells[to]) focusCell(cells[to]);
      else focusNeighbor(found.index, to < 0 ? -1 : 1, to < 0 ? 'end' : 0);
    };
    if (event.key === 'Tab') {
      if (!event.shiftKey && at === cells.length - 1) {
        event.preventDefault();
        tableAction(found, 'row');
      } else if (event.shiftKey ? at > 0 : true) move(at + (event.shiftKey ? -1 : 1));
    } else if (event.key === 'Enter') {
      if (cells[at + width]) move(at + width);
      else {
        event.preventDefault();
        insertAfter(found.index, 'text');
      }
    } else if (event.key === 'ArrowUp' && !event.shiftKey && onFirstLine(cell)) move(at - width);
    else if (event.key === 'ArrowDown' && !event.shiftKey && onLastLine(cell)) move(at + width);
    else if (event.key === 'Escape') cell.blur();
  }

  /** 엑셀 등에서 복사한 여러 칸은 이 칸부터 채운다(모자라면 줄·칸을 늘린다). */
  function pasteCells(cell, found, pasted) {
    const src = J.tableRows(pasted.replace(/\n+$/, ''));
    if (src.length === 1 && src[0].length === 1) {
      document.execCommand('insertText', false, src[0][0]);
      return;
    }
    const rows = readTable(found.row);
    const { r, c } = cellAt(cell);
    const width = Math.max(rows[0].length, c + src[0].length);
    while (rows.length < r + src.length) rows.push([]);
    for (const x of rows) while (x.length < width) x.push('');
    src.forEach((line, i) => line.forEach((text, j) => {
      rows[r + i][c + j] = text;
    }));
    setTable(found.index, rows, r + src.length - 1, c + src[0].length - 1);
  }

  // ---- 할 일 블록 ↔ 할 일

  function linkedTodo(block) {
    return block.todoId ? App.getTodos().find((t) => t.id === block.todoId) || null : null;
  }

  /** 할 일로 보낸 블록의 체크를 그 할 일의 완료에 맞춘다(지워진 할 일이면 그대로). */
  function pullLinked() {
    if (!blocks) return;
    blocks.forEach((block, i) => {
      const todo = linkedTodo(block);
      if (todo && todo.completed !== block.checked) blocks[i] = { ...block, checked: todo.completed };
    });
  }

  /** 할 일 블록 오른쪽: 보내기 전이면 [할 일로], 보냈으면 마감과 함께 그 할 일로 가는 버튼 */
  function updateLink(row, block) {
    row.querySelector('.jr-todo-link')?.remove();
    if (block.type !== 'todo') return;
    const todo = linkedTodo(block);
    if (!todo && (block.checked || isLocked())) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'jr-todo-link';
    if (todo) {
      const due = todo.dueDate
        ? Core.describeDue(todo.dueDate, App.getToday(), todo.completed, { time: todo.dueTime, now: Core.toTimeString(new Date()) }).label
        : '';
      button.classList.add('is-linked');
      button.textContent = (todo.completed ? '완료' : due || '할 일') + ' ↗';
      button.title = '할 일 목록에서 보기';
      button.setAttribute('aria-label', `할 일 ‘${todo.title}’ 보기`);
    } else {
      button.textContent = '할 일로';
      button.title = '날짜를 정해 할 일 목록에 등록';
    }
    row.append(button);
  }

  /** 할 일이 바뀜(완료·마감·삭제): 열린 노트의 체크와 버튼을 맞춘다. */
  function onTodosChange() {
    if (!blocks) return;
    pullLinked();
    for (const block of blocks) {
      if (!block.todoId) continue;
      const row = rowOf(block.id);
      if (!row) continue;
      row.classList.toggle('checked', block.checked);
      const box = row.querySelector('.jr-check');
      if (box) box.checked = block.checked;
      updateLink(row, block);
    }
  }

  let sending = null; // { id, repeat, tags } 할 일로 보내는 중인 블록

  function openSendTodo(block) {
    const parsed = Core.parseQuickInput(J.planTitle(block.text), App.getToday(), Core.toTimeString(new Date()));
    if (!parsed.title) {
      focusBlock(block.id, 'end');
      setStatus('할 일 내용을 먼저 적어 주세요');
      return;
    }
    sending = { id: block.id, repeat: parsed.repeat, tags: parsed.tags, priority: parsed.priority };
    els.tdTitle.value = parsed.title;
    els.tdDate.value = parsed.dueDate || '';
    els.tdTime.value = parsed.dueTime || '';
    const extra = [parsed.priority ? '우선순위 ' + Core.PRIORITY_LABELS[parsed.priority] : '', parsed.repeat ? '반복 ' + Core.repeatLabel(parsed.repeat) : '', ...parsed.tags.map((t) => '#' + t)].filter(Boolean);
    els.tdExtra.textContent = extra.length ? '함께 등록: ' + extra.join(' · ') : '';
    els.tdExtra.hidden = !extra.length;
    els.tdDialog.showModal();
    (els.tdDate.value ? els.tdTitle : els.tdDate).focus();
  }

  function sendTodo() {
    const index = sending ? indexOfId(sending.id) : -1;
    const title = els.tdTitle.value.trim();
    if (index === -1 || isLocked() || !title) return;
    const time = Core.normalizeDueTime(els.tdTime.value);
    const day = Core.normalizeDueDate(els.tdDate.value) ||
      (time ? Core.dateForTime(time, App.getToday(), Core.toTimeString(new Date())) : null);
    const id = Core.createId();
    const { repeat, tags, priority } = sending;
    sending = null;
    if (!App.update((todos) => Core.addTodo(todos, title, { id, dueDate: day, dueTime: time, repeat, tags, priority, noteId: noteIdOf(date) }))) return;
    blocks[index] = { ...blocks[index], todoId: id };
    renderBlocks();
    persist();
    setStatus('할 일에 등록했어요');
  }

  function buildRow(block, number) {
    const row = document.createElement('div');
    row.className = 'jr-block';
    row.dataset.id = block.id;
    row.dataset.type = block.type;
    row.classList.toggle('inside', block.inside === true);
    row.classList.toggle('checked', block.type === 'todo' && block.checked);

    const handle = document.createElement('button');
    handle.type = 'button';
    handle.className = 'jr-handle';
    handle.title = '끌어서 옮기기 · 눌러서 메뉴';
    handle.setAttribute('aria-label', `${TYPE_NAMES[J.kindOf(block)]} 블록 메뉴`);
    handle.setAttribute('aria-haspopup', 'menu');
    handle.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>';
    row.append(handle);

    if (block.type === 'divider') {
      const hr = document.createElement('div');
      hr.className = 'jr-divider';
      if (!isLocked()) hr.tabIndex = 0;
      hr.setAttribute('role', 'separator');
      hr.setAttribute('aria-label', '구분선 (Backspace로 삭제)');
      row.append(hr);
      return row;
    }

    if (block.table) {
      row.append(buildTable(block));
      return row;
    }
    row.classList.toggle('is-code', block.code === true);

    if (block.toggle) {
      const fold = document.createElement('button');
      fold.type = 'button';
      fold.className = 'jr-fold';
      fold.title = '접기 · 펼치기';
      fold.setAttribute('aria-label', '토글 펼치기');
      fold.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M8 5l10 7-10 7z"/></svg>';
      row.append(fold);
    } else if (block.type === 'bullet' || block.type === 'number' || block.type === 'callout') {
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
      check.disabled = isLocked();
      check.setAttribute('aria-label', block.text.trim() ? `‘${J.planTitle(block.text)}’ 완료` : '완료');
      row.append(check);
    }

    const text = document.createElement('div');
    text.className = 'jr-text';
    makeEditable(text);
    text.spellcheck = !block.code;
    text.setAttribute('role', 'textbox');
    text.setAttribute('aria-multiline', 'true');
    text.setAttribute('aria-label', TYPE_NAMES[J.kindOf(block)]);
    text.dataset.placeholder = PLACEHOLDERS[J.kindOf(block)] || '';
    fillText(text, block);
    if (J.isHeading(block.type)) text.setAttribute('aria-level', block.type.slice(1));
    row.append(text);
    updateLink(row, block);

    return row;
  }

  // ---- 노트: 머리(제목·노트북·태그·고정) · 옆 패널(새 노트·검색·목록·노트북·태그)

  const dayFormat = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric' });

  function whenText(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    return d.toDateString() === new Date().toDateString() ? timeFormat.format(d) : dayFormat.format(d);
  }

  /** 노트북 고르기 상자: 노트북 없음 + 상위 · 하위(들여 씀) */
  function fillNotebookSelect(select, { none, topOnly = false, value = '' }) {
    const options = [new Option(none, '')];
    for (const { book, children } of N.notebookTree(notes)) {
      options.push(new Option(book.name, book.id));
      if (!topOnly) for (const child of children) options.push(new Option('\u3000└ ' + child.name, child.id));
    }
    select.replaceChildren(...options);
    select.value = value && notes.notebooks[value] ? value : '';
  }

  function renderNoteHead() {
    const note = openNote();
    if (!note) {
      els.trashed.hidden = true;
      document.title = '노트';
      return;
    }
    if (document.activeElement !== els.ntTitle) els.ntTitle.value = note.title;
    fillNotebookSelect(els.ntNotebook, { none: '노트북 없음', value: note.notebookId });
    if (document.activeElement !== els.ntTags) els.ntTags.value = note.tags.join(', ');
    renderUpnote(note);
    els.ntPin.setAttribute('aria-pressed', String(note.pinned));
    els.ntPin.textContent = note.pinned ? '📌 맨 위에 고정됨' : '📌 맨 위에 고정';
    els.ntHead.classList.toggle('is-trashed', Boolean(note.deletedAt));
    els.trashed.hidden = !note.deletedAt;
    els.ntLock.setAttribute('aria-pressed', String(isLocked()));
    els.ntLock.textContent = isLocked() ? '🔒 잠김 · 풀기' : '🔓 잠금';
    els.ntTemplate.setAttribute('aria-pressed', String(note.template === true));
    els.ntTemplate.textContent = note.template ? '📄 양식으로 쓰는 중' : '📄 양식으로 쓰기';
    els.ntLocked.hidden = !note.locked;
    els.scSet.disabled = isLocked();
    els.scRemove.hidden = isLocked();
    els.ntTitle.readOnly = isLocked();
    els.ntTags.readOnly = isLocked();
    els.upImport.disabled = isLocked();
    els.upUndo.disabled = isLocked();
    if (isLocked()) els.upImportForm.hidden = true;
    const bits = [];
    const path = N.notebookPath(notes, note.notebookId);
    if (path) bits.push(path);
    if (note.updatedAt) bits.push('수정 ' + whenText(note.updatedAt));
    if (blocks) bits.push(`글자 ${J.stats(blocks).chars.toLocaleString('ko-KR')}`);
    els.ntSub.textContent = bits.join(' · ');
    document.title = '노트 · ' + N.displayTitle(note);
  }

  /** 목차(제목이 둘 이상일 때)와 이 노트로 온 링크 */
  function renderInfo() {
    const note = blocks ? openNote() : null;
    const heads = blocks ? J.outline(blocks) : [];
    els.toc.hidden = heads.length < 2;
    const link = (href, text) => Object.assign(document.createElement('a'), { href, textContent: text });
    const item = (child) => {
      const li = document.createElement('li');
      li.append(child);
      return li;
    };
    els.tocList.replaceChildren(...heads.map((h) => {
      const button = Object.assign(document.createElement('button'), { type: 'button', textContent: h.text });
      button.dataset.id = h.id;
      button.dataset.level = String(h.level);
      return item(button);
    }));
    const from = note && !note.deletedAt ? N.backlinks(notes, note.id) : [];
    els.backlinks.hidden = from.length === 0;
    els.backlinksTitle.textContent = `이 노트로 링크한 노트 (${from.length})`;
    els.backlinksList.replaceChildren(...from.map((n) => item(link('#/notes/' + encodeURIComponent(n.id), N.displayTitle(n)))));
  }

  /** 노트 태그 칩들. active: 눌려 있는 태그 */
  function tagChips(active) {
    return N.allTags(notes).map(({ tag, count }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'nt-tag';
      button.dataset.tag = tag;
      button.setAttribute('aria-pressed', String(Boolean(active) && tag.toLowerCase() === active.toLowerCase()));
      button.textContent = `#${tag} ${count}`;
      return button;
    });
  }

  function filterLabel(filter) {
    if (filter === N.FILTER_PINNED) return '고정한 노트';
    if (filter === N.FILTER_NONE) return '노트북 없음';
    if (filter === N.FILTER_TRASH) return '휴지통';
    if (filter && filter !== N.FILTER_ALL && notes.notebooks[filter]) return N.notebookPath(notes, filter);
    return '전체 노트';
  }

  function bookButton(filter, label, count, depth = 0) {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'nt-book';
    button.dataset.filter = filter;
    if (depth) button.classList.add('is-child');
    if (filter === noteFilter) button.setAttribute('aria-current', 'true');
    const name = document.createElement('span');
    name.className = 'nt-book-name';
    name.textContent = label;
    const num = document.createElement('span');
    num.className = 'nt-count';
    num.textContent = String(count || 0);
    button.append(name, num);
    li.append(button);
    return li;
  }

  function renderTemplates() {
    const select = els.ntNewTemplate;
    const value = select.value;
    const { basic, mine } = N.templateList(notes);
    const group = (label, list) => {
      const el = document.createElement('optgroup');
      el.label = label;
      el.append(...list.map((t) => new Option(t.name, t.key)));
      return el;
    };
    select.replaceChildren(new Option('양식 없이', ''), group('기본 양식', basic), ...(mine.length ? [group('내 양식', mine)] : []));
    select.value = [...basic, ...mine].some((t) => t.key === value) ? value : '';
  }

  function renderNotesSide() {
    if (![N.FILTER_ALL, N.FILTER_PINNED, N.FILTER_NONE, N.FILTER_TRASH].includes(noteFilter) && !notes.notebooks[noteFilter]) {
      noteFilter = N.FILTER_ALL; // 다른 기기에서 지운 노트북
    }
    const counts = N.counts(notes);
    const items = [
      bookButton(N.FILTER_ALL, '전체 노트', counts[N.FILTER_ALL]),
      bookButton(N.FILTER_PINNED, '📌 고정', counts[N.FILTER_PINNED]),
      bookButton(N.FILTER_NONE, '노트북 없음', counts[N.FILTER_NONE]),
    ];
    for (const { book, children } of N.notebookTree(notes)) {
      items.push(bookButton(book.id, book.name, counts[book.id]));
      for (const child of children) items.push(bookButton(child.id, child.name, counts[child.id], 1));
    }
    items.push(bookButton(N.FILTER_TRASH, '🗑 휴지통', counts[N.FILTER_TRASH]));
    els.ntBooks.replaceChildren(...items);
    const bookSelected = Boolean(notes.notebooks[noteFilter]);
    els.ntBookActions.hidden = !bookSelected;
    const parentValue = els.ntBookParent.value;
    fillNotebookSelect(els.ntBookParent, { none: '최상위 노트북', topOnly: true, value: parentValue });

    els.ntNewWhere.textContent = bookSelected
      ? `‘${N.notebookPath(notes, noteFilter)}’ 노트북에 만들어요${noteTag ? ` · #${noteTag}` : ''}`
      : `노트북 없이 만들어요${noteTag ? ` · #${noteTag}` : ''}`;

    renderTemplates();
    const noteTags = N.allTags(notes);
    if (noteTag && !noteTags.some((t) => t.tag.toLowerCase() === noteTag.toLowerCase())) noteTag = '';
    const chips = tagChips(noteTag);
    els.ntTagList.replaceChildren(...chips);
    els.ntTagEmpty.hidden = chips.length > 0;

    const inTrash = noteFilter === N.FILTER_TRASH;
    const list = N.listNotes(notes, { filter: noteFilter, tag: inTrash ? '' : noteTag, sort: noteSort });
    els.sort.value = noteSort;
    els.sort.hidden = inTrash;
    els.emptyTrash.hidden = !inTrash || !list.length;
    const openId = noteIdOf(date);
    els.ntListTitle.textContent = `${filterLabel(noteFilter)}${noteTag && !inTrash ? ' · #' + noteTag : ''} (${list.length})`;
    els.ntList.replaceChildren(
      ...list.map((note) => {
        const li = document.createElement('li');
        const a = document.createElement('a');
        a.className = 'nt-item';
        a.href = '#/notes/' + encodeURIComponent(note.id);
        if (note.id === openId) a.setAttribute('aria-current', 'page');
        const title = document.createElement('span');
        title.className = 'nt-item-title';
        title.textContent = (N.isSecret(note) ? '🔐 ' : note.locked ? '🔒 ' : '') + N.displayTitle(note);
        const text = document.createElement('span');
        text.className = 'nt-item-text';
        text.textContent = N.summary(note, 50);
        const meta = document.createElement('span');
        meta.className = 'nt-item-meta';
        meta.textContent = [N.notebookPath(notes, note.notebookId), whenText(note.updatedAt), ...note.tags.map((t) => '#' + t)]
          .filter(Boolean)
          .join(' · ');
        a.append(title);
        if (text.textContent) a.append(text);
        a.append(meta);
        const pin = document.createElement('button');
        pin.type = 'button';
        pin.className = 'nt-item-pin';
        pin.dataset.id = note.id;
        pin.textContent = '📌';
        pin.title = note.pinned ? '맨 위 고정 풀기' : '맨 위에 고정';
        pin.setAttribute('aria-pressed', String(note.pinned));
        pin.setAttribute('aria-label', `‘${N.displayTitle(note)}’ 맨 위에 고정`);
        li.append(a, ...(inTrash ? [] : [pin]));
        return li;
      })
    );
    els.ntListEmpty.textContent = inTrash ? '휴지통이 비어 있어요.' : noteTag ? '찾는 노트가 없어요.' : '노트가 없어요. 위에서 새 노트를 만들어 보세요.';
    els.ntListEmpty.hidden = list.length > 0;
    const total = counts[N.FILTER_ALL];
    els.ntHomeText.textContent = total
      ? `노트 ${total}건 · 목록에서 노트를 고르거나 새로 만들어 보세요.`
      : '아직 노트가 없어요. 노트 이름을 넣고 [만들기]를 눌러 보세요.';
    renderOldJournal();
  }

  // ---- 예전 일기 → 노트

  function oldJournalMoved() {
    try {
      return storage.getItem(OLD_JOURNAL_MOVED_KEY) === '1';
    } catch {
      return false;
    }
  }

  /** 아직 노트로 옮기지 않은 예전 일기가 있으면 옮기기 카드를 보인다. 옮긴 뒤에는 결과만 잠시 남는다. */
  function renderOldJournal() {
    const count = oldJournalMoved() ? 0 : N.pendingJournals(notes, J.loadStore(storage, OLD_JOURNAL_KEY)).length;
    els.oldText.hidden = !count;
    els.oldMove.hidden = !count;
    els.oldCard.hidden = !count && !els.oldStatus.textContent;
    if (count) els.oldText.textContent = `예전에 쓴 일기 ${count}일치가 남아 있어요. ‘예전 일기’ 노트북에 하루에 노트 하나씩 옮겨 드려요.`;
  }

  els.oldMove.addEventListener('click', () => {
    flush();
    const result = N.moveJournals(notes, J.loadStore(storage, OLD_JOURNAL_KEY));
    if (!result.moved) return;
    const before = notes;
    notes = result.store;
    if (!saveNotes()) {
      notes = before;
      els.oldStatus.textContent = '저장하지 못했어요. 저장 공간을 확인한 뒤 다시 눌러 주세요.';
      renderNotesSide();
      return;
    }
    try {
      storage.setItem(OLD_JOURNAL_MOVED_KEY, '1'); // 옮긴 노트를 지워도 다시 옮기라고 하지 않게
    } catch {
      /* 무시 */
    }
    els.oldStatus.textContent = `일기 ${result.moved}일치를 노트로 옮겼어요.`;
    noteTag = '';
    const book = Object.values(notes.notebooks).find((b) => b.name === '예전 일기' && !b.parentId);
    noteFilter = book ? book.id : N.FILTER_ALL;
    renderNotesSide();
  });

  /** 열린 노트의 제목·노트북·태그·고정을 바꾼다(제목은 잠시 모았다가 저장). */
  function updateOpenNote(patch, { later = false } = {}) {
    const id = noteIdOf(date);
    if (!id || !notes.notes[id]) return;
    const next = N.updateNote(notes, id, patch);
    if (next === notes) return;
    notes = next;
    clearTimeout(noteMetaTimer);
    if (later) {
      setStatus('저장 중…');
      noteMetaTimer = setTimeout(() => {
        noteMetaTimer = null;
        setStatus(saveNotes() ? '저장됨 · ' + timeFormat.format(new Date()) : '저장 실패');
        renderNotesSide();
      }, NOTE_META_MS);
    } else {
      noteMetaTimer = null;
      setStatus(saveNotes() ? '저장됨 · ' + timeFormat.format(new Date()) : '저장 실패');
      renderNotesSide();
    }
    renderNoteHead();
  }


  // ---- 업노트: 보내기 · 연결

  function loadUpnoteSettings() {
    try {
      return U.cleanSettings(JSON.parse(storage.getItem(U.SETTINGS_KEY) || 'null'));
    } catch {
      return U.cleanSettings(null);
    }
  }

  function saveUpnoteSettings(value) {
    try {
      storage.setItem(U.SETTINGS_KEY, JSON.stringify(U.cleanSettings(value)));
    } catch {
      /* 저장 못 해도 이번 보내기는 그대로 */
    }
  }

  function renderUpnote(note) {
    const linked = Boolean(note.upnoteId);
    els.upOpen.hidden = !linked;
    if (linked) els.upOpen.href = U.openUrl(note.upnoteId);
    els.upSend.textContent = note.upnoteSentAt ? '업노트로 다시 보내기' : '업노트로 보내기';
    els.upLinkBtn.textContent = linked ? '업노트 연결 바꾸기' : '업노트 링크 연결';
    els.upUnlink.hidden = !linked;
    els.upUndo.hidden = !(importUndo && importUndo.noteId === note.id);
    els.upImportOpen.hidden = !linked;
    const bits = [];
    if (note.upnoteSentAt) bits.push('업노트로 보냄 · ' + whenText(note.upnoteSentAt));
    if (linked) bits.push('🔗 연결됨');
    else if (note.upnoteSentAt) bits.push('연결 대기(업노트에서 돌아오면 연결돼요)');
    els.upStatus.textContent = bits.join(' · ');
  }

  /** 보내기 창의 제목 미리 보기 · 긴 노트 안내 */
  function previewSend() {
    const note = openNote();
    if (!note) return null;
    const plan = U.buildSend({ ...note, blocks: blocks || note.blocks }, {
      date: els.upDate.value,
      notebook: els.upNotebook.value.trim(),
      titleFormat: els.upFormat.value,
      appUrl: location.href,
    });
    els.upTitle.textContent = plan.title;
    els.upLong.hidden = !plan.clipboard;
    return plan;
  }

  function openSendDialog() {
    flush();
    const note = openNote();
    if (!note) return;
    const settings = loadUpnoteSettings();
    els.upDate.value = U.sendDate(note, App.getToday());
    els.upNotebook.value = settings.notebook;
    els.upFormat.value = settings.titleFormat;
    els.upResend.hidden = !note.upnoteSentAt;
    if (note.upnoteSentAt) {
      els.upResend.textContent = `${whenText(note.upnoteSentAt)}에 이미 보냈어요. 다시 보내면 업노트에 새 노트가 하나 더 생겨요(업노트는 기존 노트를 고칠 수 없어요).`;
    }
    previewSend();
    els.upDialog.showModal();
    els.upDate.focus();
  }

  async function sendToUpnote() {
    const note = openNote();
    if (!note) return;
    const notebook = els.upNotebook.value.trim();
    saveUpnoteSettings({ notebook, titleFormat: els.upFormat.value });
    const plan = previewSend();
    if (!plan) return;
    if (plan.clipboard) {
      // 업노트가 열리면 이 창이 포커스를 잃어 복사할 수 없으니 먼저 복사한다
      let copied = false;
      try {
        await navigator.clipboard.writeText(plan.clipboard);
        copied = true;
      } catch {
        copied = fallbackCopy(plan.clipboard);
      }
      if (!copied) {
        setStatus('본문을 복사하지 못했어요. [복사]로 복사한 뒤 다시 보내 주세요.');
        return;
      }
    }
    updateOpenNote({ upnoteSentAt: Date.now() });
    setStatus(plan.clipboard ? '업노트를 여는 중 · 본문은 클립보드에 있어요' : '업노트를 여는 중이에요');
    openExternal(plan.url);
  }

  /** 업노트 같은 앱 주소를 연다(링크를 눌러 여는 것과 같게) */
  function openExternal(url) {
    const a = document.createElement('a');
    a.href = url;
    a.hidden = true;
    document.body.append(a);
    a.click();
    a.remove();
  }

  function closeLinkForm() {
    els.upLinkForm.hidden = true;
    els.upLinkError.textContent = '';
    els.upLinkInput.value = '';
  }

  /**
   * 업노트가 노트를 만든 뒤 x-success로 돌아왔을 때(?upnote-return=<노트 id>&noteId=<업노트 id>):
   * 연결을 저장하고 주소를 정리해 그 노트를 연다. 연결했으면 true.
   */
  function handleUpnoteReturn() {
    const back = U.parseReturn(location.search);
    if (!back) return false;
    let message = '업노트에서 노트를 만들지 않았어요.';
    const note = notes.notes[back.noteId];
    if (note && back.upnoteId) {
      notes = N.updateNote(notes, note.id, { upnoteId: back.upnoteId, upnoteSentAt: note.upnoteSentAt || Date.now() });
      saveNotes();
      message = '업노트 노트와 연결했어요';
    } else if (!note) {
      message = '연결할 노트를 찾지 못했어요(지워졌을 수 있어요).';
    }
    try {
      sessionStorage.setItem('todo-app/upnote-message', message);
    } catch {
      /* 무시 */
    }
    const path = location.pathname + (note ? '#/notes/' + encodeURIComponent(note.id) : '#/notes');
    location.replace(path); // 주소의 ?upnote-return…을 지우고 다시 연다
    return true;
  }


  // ---- 업노트에서 가져오기

  function importPlan() {
    const note = openNote();
    if (!note) return null;
    return U.textToBlocks(els.upImportText.value, { title: note.title });
  }

  function previewImport() {
    const plan = importPlan();
    const empty = !plan || !plan.blocks.length;
    els.upImportReplace.disabled = empty;
    els.upImportAppend.disabled = empty;
    if (empty) {
      els.upImportPreview.textContent = els.upImportText.value.trim() ? '가져올 내용이 없어요.' : '';
      return;
    }
    const c = plan.counts;
    const kinds = [c.list ? `목록 ${c.list}` : '', c.todo ? `체크 ${c.todo}` : ''].filter(Boolean).join(' · ');
    const tags = plan.tags.length ? ` · 태그 ${plan.tags.map((t) => '#' + t).join(' ')}` : '';
    const now = (blocks || []).filter((b) => b.type === 'divider' || b.text.trim()).length;
    els.upImportPreview.textContent = `가져올 내용: 블록 ${c.blocks}개${kinds ? ` (${kinds})` : ''}${tags} → 지금 본문 블록 ${now}개`;
  }

  /** 붙여 넣은 서식 있는 글(HTML)은 목록·체크를 살린 글로 바꿔 넣는다 */
  function insertImportText(text) {
    const area = els.upImportText;
    const start = area.selectionStart ?? area.value.length;
    const end = area.selectionEnd ?? area.value.length;
    area.value = area.value.slice(0, start) + text + area.value.slice(end);
    area.selectionStart = area.selectionEnd = start + text.length;
    previewImport();
  }

  function openImport() {
    const note = openNote();
    if (!note) return;
    els.upLinkForm.hidden = true;
    els.upImportForm.hidden = !els.upImportForm.hidden;
    if (els.upImportForm.hidden) return;
    els.upImportText.value = '';
    previewImport();
    els.upImportText.focus();
  }

  async function importFromClipboard() {
    let text = null;
    try {
      if (navigator.clipboard && navigator.clipboard.read) {
        for (const item of await navigator.clipboard.read()) {
          if (item.types.includes('text/html')) text = U.htmlToText(await (await item.getType('text/html')).text());
          if (!text && item.types.includes('text/plain')) text = await (await item.getType('text/plain')).text();
          if (text) break;
        }
      }
      if (!text) text = await navigator.clipboard.readText();
    } catch {
      text = null;
    }
    if (!text) {
      els.upImportPreview.textContent = '클립보드를 읽지 못했어요. 칸을 누르고 붙여넣기(Ctrl+V) 해 주세요.';
      els.upImportText.focus();
      return;
    }
    els.upImportText.value = text;
    previewImport();
  }

  function applyImport(mode) {
    const note = openNote();
    const plan = importPlan();
    if (!note || !plan || !plan.blocks.length || !blocks || isLocked()) return;
    flush();
    keepVersion(openNote(), { force: true });
    importUndo = { noteId: note.id, blocks: structuredClone(blocks), tags: note.tags.slice() };
    const kept = mode === 'append' ? blocks.filter((b, i) => i < blocks.length - 1 || b.type === 'divider' || b.text.trim()) : [];
    blocks = [...kept, ...plan.blocks];
    const first = plan.blocks[0];
    structural({ id: first.id, offset: 0 });
    if (plan.tags.length) updateOpenNote({ tags: [...note.tags, ...plan.tags] });
    els.upImportForm.hidden = true;
    els.upImportText.value = '';
    renderNoteHead();
    setStatus(mode === 'append' ? '업노트 내용을 끝에 덧붙였어요' : '업노트 내용으로 바꿨어요 · 잘못되면 [가져오기 되돌리기]');
  }

  function undoImport() {
    const note = openNote();
    if (!note || !importUndo || importUndo.noteId !== note.id || isLocked()) return;
    blocks = structuredClone(importUndo.blocks);
    const tags = importUndo.tags;
    importUndo = null;
    structural(blocks.length ? { id: blocks[0].id, offset: 0 } : null);
    updateOpenNote({ tags });
    renderNoteHead();
    setStatus('가져오기 전으로 되돌렸어요');
  }

  // ---- 전체 선택 · 복사

  /** 복사할 글: 노트 제목을 맨 위에 */
  function pageText() {
    return blocks ? N.noteToText({ ...(openNote() || { title: '' }), blocks }) : '';
  }

  function fallbackCopy(text) {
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

  async function copyPage() {
    flush();
    const text = pageText();
    if (!text) {
      setStatus('복사할 내용이 없어요');
      return;
    }
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      ok = fallbackCopy(text);
    }
    setStatus(ok ? '복사했어요' : '복사하지 못했어요. 전체 선택 뒤 Ctrl+C를 눌러 보세요.');
  }

  function selectAllBlocks() {
    if (!blocks) return;
    closeSlash();
    closeMenu();
    allSelected = true;
    els.blocks.classList.add('is-all-selected');
    els.selectHint.hidden = false;
    els.selectAll.setAttribute('aria-pressed', 'true');
    window.getSelection()?.removeAllRanges();
    els.blocks.tabIndex = -1;
    els.blocks.focus({ preventScroll: true });
  }

  function clearAllSelected() {
    if (!allSelected) return;
    allSelected = false;
    els.blocks.classList.remove('is-all-selected');
    els.selectHint.hidden = true;
    els.selectAll.setAttribute('aria-pressed', 'false');
  }

  /** 전체 선택 중 키: Ctrl+C 복사(copy 이벤트에서) · Delete 모두 지우기 · Esc 해제 · 그 밖의 키는 해제 */
  function onAllSelectedKey(event) {
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (['shift', 'control', 'meta', 'alt'].includes(key)) return;
    if (mod && key === 'a') {
      event.preventDefault();
      return;
    }
    if (mod && key === 'c') {
      // 복사는 'copy' 이벤트가 맡는다. 선택이 없어 이벤트가 오지 않는 브라우저면 직접 복사한다
      pendingCopy = true;
      setTimeout(() => {
        if (!pendingCopy) return;
        pendingCopy = false;
        copyPage();
      }, 0);
      return;
    }
    if (mod && key === 'x') {
      event.preventDefault();
      copyPage();
      return;
    }
    event.preventDefault();
    clearAllSelected();
    if ((key === 'backspace' || key === 'delete') && !isLocked()) {
      clearPage();
      return;
    }
    if (key === 'escape' && blocks && blocks.length) focusBlock(blocks[0].id, 0);
  }

  async function clearPage() {
    if (!blocks) return;
    const ok = await ask({ title: '페이지 내용을 모두 지울까요?', message: '이 페이지의 블록이 모두 지워져요.', ok: '모두 지우기', danger: true });
    if (!ok) return;
    keepVersion(openNote(), { force: true });
    blocks = [J.createBlock('text')];
    structural({ id: blocks[0].id, offset: 0 });
  }

  // ---- 검색 결과 · 태그 모아 보기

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
    renderPage();
    if (focusPage && isNote(date)) els.ntTitle.focus({ preventScroll: true });
    renderNotesSide();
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

  /** 결과 목록의 한 줄(블록) */
  function resultLine(target, block, terms) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'jr-result-line';
    button.dataset.target = target;
    button.dataset.id = block.id;
    button.dataset.type = block.type;
    button.classList.toggle('checked', block.type === 'todo' && block.checked);
    const marker = document.createElement('span');
    marker.className = 'jr-result-marker';
    marker.setAttribute('aria-hidden', 'true');
    marker.textContent = block.type === 'todo' && block.checked ? '☑' : RESULT_MARKERS[block.type] || '';
    const text = document.createElement('span');
    text.className = 'jr-result-text';
    text.append(highlighted(J.displayText(block), terms));
    button.append(marker, text);
    item.append(button);
    return item;
  }

  /** 결과 묶음: 머리(노트 제목) + 줄들 */
  function resultGroup(target, href, headText, lines, terms) {
    const li = document.createElement('li');
    li.className = 'jr-result';
    const head = document.createElement('a');
    head.className = 'jr-result-date';
    head.href = href;
    head.dataset.target = target;
    head.textContent = headText;
    const list = document.createElement('ul');
    list.className = 'jr-result-blocks';
    for (const block of lines) list.append(resultLine(target, block, terms));
    li.append(head, list);
    return li;
  }

  /** 앞쪽 내용 블록 몇 개(태그로 모아 볼 때 미리 보기) */
  function previewBlocks(list, max = 3) {
    return list.filter((b) => !J.isHeading(b.type) && b.type !== 'divider' && b.text.trim()).slice(0, max);
  }

  function noteHead(note) {
    const path = N.notebookPath(notes, note.notebookId);
    return `📝 ${N.displayTitle(note)}${path ? ' · ' + path : ''}`;
  }

  /** 결과 화면: 'search'(노트에서 찾기) · 'tag'(태그로 모아 보기) */
  function renderResults() {
    if (!results) return;
    const isSearch = results.kind === 'search';
    const terms = isSearch ? results.terms : [];
    const groups = isSearch
      ? N.searchNotes(notes, terms).map(({ note, blocks: list }) => ({ note, list }))
      : N.listNotes(notes, { tag: results.tag }).map((note) => ({ note, list: N.isSecret(note) ? [] : previewBlocks(note.blocks) }));
    const found = isSearch ? App.getTodos().filter((t) => Core.matchesQuery(t, terms)) : [];
    const label = isSearch ? `‘${results.query}’ 검색 결과` : `#${results.tag} 모아 보기`;
    els.resultsTitle.textContent = `${label} · 노트 ${groups.length}건${isSearch ? ` · 할 일 ${found.length}건` : ''}`;
    els.resultsEmpty.textContent = isSearch ? '일치하는 노트나 할 일이 없어요.' : '이 태그를 단 노트가 없어요.';
    els.resultsList.replaceChildren(
      ...groups.map(({ note, list }) =>
        resultGroup(NOTE_PREFIX + note.id, '#/notes/' + encodeURIComponent(note.id), noteHead(note), list, terms)),
      ...(found.length ? [todoGroup(found, terms)] : [])
    );
    els.resultsEmpty.hidden = groups.length + found.length > 0;
    els.results.hidden = false;
    els.page.hidden = true;
  }

  /** 검색에 함께 나오는 할 일 묶음: 남은 일 먼저, MAX_FOUND건까지 */
  function todoGroup(found, terms) {
    const li = document.createElement('li');
    li.className = 'jr-result';
    const head = document.createElement('p');
    head.className = 'jr-result-date jr-result-todos';
    head.textContent = `✅ 할 일 ${found.length}건` + (found.length > MAX_FOUND ? ` 중 ${MAX_FOUND}건` : '');
    const list = document.createElement('ul');
    list.className = 'jr-result-blocks';
    for (const todo of Core.sortByDue(found).slice(0, MAX_FOUND)) {
      const due = todo.dueDate ? ` · ${Core.formatDateLong(todo.dueDate).replace(/^\d+년 /, '')}${todo.dueTime ? ' ' + todo.dueTime : ''}` : '';
      const item = resultLine('', { id: todo.id, type: 'todo', checked: todo.completed, text: todo.title + due }, terms);
      item.firstElementChild.dataset.todo = todo.id;
      list.append(item);
    }
    li.append(head, list);
    return li;
  }

  /** 할 일 화면의 검색: 같은 검색어로 찾은 노트를 할 일 아래에 보여 주고 건수를 돌려준다. */
  function renderFound(terms) {
    const groups = terms.length ? N.searchNotes(notes, terms) : [];
    els.found.hidden = groups.length === 0;
    els.foundTitle.textContent = `노트 ${groups.length}건` + (groups.length > MAX_FOUND ? ` 중 ${MAX_FOUND}건` : '');
    els.foundList.replaceChildren(...groups.slice(0, MAX_FOUND).map(({ note, blocks: list }) =>
      resultGroup(NOTE_PREFIX + note.id, '#/notes/' + encodeURIComponent(note.id), noteHead(note), list.slice(0, 3), terms)));
    return groups.length;
  }

  window.TodoNotes = Object.freeze({ renderFound });

  function openFromResult(target, blockId) {
    closeResults(false);
    if (target !== date) {
      go(target);
      onRoute();
    }
    let frames = 30; // 할 일 화면에서 왔으면 노트 화면이 보일 때까지 기다린다
    const show = () => {
      if (els.root.hidden && frames > 0) {
        frames -= 1;
        requestAnimationFrame(show);
        return;
      }
      if (!blockId) {
        els.ntTitle.focus({ preventScroll: true });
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
    };
    requestAnimationFrame(show);
  }

  // ---------------------------------------------------------------- 편집 동작

  /** Enter: 커서 위치에서 블록을 나눈다. */
  function splitBlock(id) {
    const index = indexOfId(id);
    const el = textElOf(id);
    if (index === -1 || !el) return;
    const block = blocks[index];
    if (block.code) return; // 코드 안의 Enter는 줄바꿈(onKeydown)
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
    // 토글 안쪽 마지막의 빈 줄에서 Enter → 토글 밖으로
    if (block.inside && block.type === 'text' && text === '' && !blocks[index + 1]?.inside) {
      blocks = J.takeOutside(blocks, index);
      structural({ id, offset: 0 });
      return;
    }
    const slot = slotAfter(index);
    const nextType = block.toggle && !slot.inside ? 'toggle' : J.typeAfterSplit(J.kindOf(block));
    if (sel.start === 0 && sel.end === 0 && text !== '') {
      // 맨 앞에서 Enter → 위에 빈 블록을 넣고 커서는 그대로
      blocks.splice(index, 0, J.createBlock(J.isHeading(block.type) || block.toggle ? 'text' : nextType, '', { inside: block.inside }));
      structural({ id, offset: 0 });
      return;
    }
    blocks[index] = { ...block, text: before };
    const created = J.createBlock(nextType, after, { inside: slot.inside });
    blocks.splice(slot.at, 0, created);
    structural({ id: created.id, offset: 0 });
  }

  function removeBlock(index, focusDirection = -1) {
    const [removed] = blocks.splice(index, 1);
    if (!blocks.length) blocks.push(J.createBlock('text'));
    let at = Math.max(0, Math.min(blocks.length - 1, focusDirection < 0 ? index - 1 : index));
    const head = J.toggleOf(blocks, at);
    if (head !== -1 && head !== index && isFoldedAt(head)) at = head; // 접힌 토글 아래를 지우면 그 토글 제목으로
    const target = blocks[at];
    structural({ id: target.id, offset: focusDirection < 0 ? 'end' : 0 });
    return removed;
  }

  function moveBy(index, delta) {
    const block = blocks[index];
    let before;
    if (delta < 0) {
      if (index === 0) return;
      const head = J.toggleOf(blocks, index - 1);
      before = head !== -1 && (block.toggle || isFoldedAt(head)) ? head : index - 1;
    } else {
      const next = J.unitEnd(blocks, index);
      if (next >= blocks.length) return;
      before = block.toggle || (blocks[next].toggle && isFoldedAt(next)) ? J.unitEnd(blocks, next) : next + 1;
    }
    const el = textElOf(block.id);
    const offset = el ? caretOffset(el) : 'end';
    const moved = J.moveTo(blocks, index, before);
    if (moved === blocks) return;
    blocks = moved;
    structural({ id: block.id, offset });
  }

  function convertTo(index, type, { focus = true } = {}) {
    const block = blocks[index];
    if (type === 'table') {
      blocks[index] = J.convertBlock(block, type);
      structural(focus ? { id: block.id, offset: 0 } : null);
      return;
    }
    if (type === 'divider') {
      // 구분선으로 바꾸면 글은 아래 새 텍스트 블록으로
      const divider = J.createBlock('divider', '', { id: block.id, inside: block.inside });
      const rest = J.createBlock('text', block.text, { inside: block.inside });
      blocks.splice(index, 1, divider, rest);
      structural(focus ? { id: rest.id, offset: 0 } : null);
      return;
    }
    blocks[index] = J.convertBlock(block, type);
    structural(focus ? { id: block.id, offset: 'end' } : null);
  }

  function insertAfter(index, type, { at, inside } = slotAfter(index)) {
    const created = type === 'table' ? J.convertBlock(J.createBlock('text', '', { inside }), type) : J.createBlock(type, '', { inside });
    const added = type === 'divider' ? [created, J.createBlock('text', '', { inside })] : [created];
    blocks.splice(at, 0, ...added);
    structural({ id: added[added.length - 1].id, offset: 0 });
  }

  function duplicate(index) {
    const end = J.unitEnd(blocks, index);
    const copies = blocks.slice(index, end).map((b) => J.createBlock(J.kindOf(b), b.text, { checked: b.checked, inside: b.inside }));
    blocks.splice(end, 0, ...copies);
    structural({ id: copies[0].id, offset: 'end' });
  }

  // ---- 입력

  function onInput(event) {
    const el = event.target;
    if (el.classList.contains('jr-cell')) {
      const at = blockOfEl(el);
      if (!at) return;
      if (readText(el) === '' && el.childNodes.length) el.textContent = '';
      const value = J.tableText(readTable(at.row));
      if (Array.from(value).length > J.MAX_BLOCK_TEXT) {
        setStatus('표가 너무 커서 더 저장할 수 없어요. 표를 나눠 주세요.');
        return;
      }
      blocks[at.index] = { ...at.block, text: value };
      scheduleSave();
      return;
    }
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
    if (J.kindOf(block) === 'text' && !event.isComposing && !composing) {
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
      const check = found.row.querySelector('.jr-check');
      if (check) check.setAttribute('aria-label', text.trim() ? `‘${J.planTitle(text)}’ 완료` : '완료');
    }
    scheduleSave();

    if (block.code) return;
    if (!slash && /^insert/.test(event.inputType || '') && text.slice(0, caretOffset(el)).endsWith('[[')) {
      openLinkMenu(block.id, caretOffset(el) - 2);
    } else if (event.inputType === 'insertText' && event.data === '/' && !(slash && slash.kind === 'link')) {
      const at = caretOffset(el) - 1;
      if (at === 0 || /\s/.test(text[at - 1] || '')) openSlash(block.id, at);
    } else if (slash && slash.id === block.id) {
      updateSlash();
    }
  }

  function onKeydown(event) {
    const target = event.target;
    if (allSelected) return onAllSelectedKey(event);
    if (target.classList.contains('jr-divider')) return onDividerKey(event);
    if (target.classList.contains('jr-cell')) {
      const at = blockOfEl(target);
      if (at) onCellKey(event, at);
      return;
    }
    if (!target.classList.contains('jr-text')) return;
    const found = blockOfEl(target);
    if (!found) return;
    const { block, index } = found;

    if (slash && slash.id === block.id && onSlashKey(event)) return;
    if (event.key === 'Enter') shiftEnter = event.shiftKey;
    if (event.isComposing || event.keyCode === 229) {
      if (event.key === 'Enter' && !event.shiftKey && !block.code) splitAfterComposition = block.id;
      return;
    }

    const mod = event.ctrlKey || event.metaKey;
    if (mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'a') {
      // 블록 글이 이미 다 선택됐거나 빈 블록이면 페이지 전체를 선택한다(Ctrl+A 두 번)
      const length = readText(target).length;
      const offsets = selectionOffsets(target);
      if (length === 0 || (offsets && offsets.start === 0 && offsets.end === length)) {
        event.preventDefault();
        selectAllBlocks();
        return;
      }
    }
    if (mod && !event.altKey && !block.code) {
      const key = event.key.toLowerCase();
      const kind = event.shiftKey ? { x: 'strike', h: 'mark' }[key] : { b: 'bold', i: 'italic', e: 'code', k: 'link' }[key];
      if (kind) {
        event.preventDefault();
        applyMark(kind);
        return;
      }
    }
    if (block.code && event.key === 'Enter' && !event.altKey) {
      event.preventDefault();
      const text = readText(target);
      const at = selectionOffsets(target) || { start: text.length, end: text.length };
      if (mod || (!event.shiftKey && at.start === text.length && text.endsWith('\n'))) {
        blocks[index] = { ...block, text: text.replace(/\n$/, '') };
        insertAfter(index, 'text');
      } else typeCode(target, index, '\n');
      return;
    }
    if (block.code && event.key === 'Tab' && !event.shiftKey && !mod) {
      event.preventDefault();
      typeCode(target, index, '  ');
      return;
    }
    if (event.key === 'Enter' && mod && block.type === 'todo') {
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

    if (event.key === 'Tab' && !mod && !event.altKey) {
      const next = event.shiftKey ? J.takeOutside(blocks, index) : J.putInside(blocks, index);
      if (next !== blocks) {
        event.preventDefault();
        const offset = caretOffset(target);
        blocks = next;
        structural({ id: block.id, offset });
      }
      return;
    }

    const sel = selectionOffsets(target);
    if (!sel || !sel.collapsed || mod || event.altKey || event.shiftKey) return;
    const text = readText(target);

    if (event.key === 'Backspace' && sel.start === 0) {
      event.preventDefault();
      if (J.kindOf(block) !== 'text') {
        blocks[index] = J.convertBlock(block, 'text');
        structural({ id: block.id, offset: 0 });
      } else if (index > 0) {
        const prev = blocks[index - 1];
        if (text === '' && rowOf(prev.id)?.hidden) removeBlock(index); // 접힌 토글 아래의 빈 줄이면 토글 제목으로 간다
        else if (prev.table) {
          if (text === '') removeBlock(index); // 표는 지우지 않고 마지막 칸으로 간다
          else focusBlock(prev.id, 'end');
        } else if (!J.isEditable(prev)) {
          blocks.splice(index - 1, 1);
          structural({ id: block.id, offset: 0 });
        } else {
          const join = prev.text.length;
          blocks[index - 1] = { ...prev, text: prev.text + text };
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
      if (rowOf(blocks[index + 1].id)?.hidden) return setFolded(block.id, false); // 접힌 내용이 모르게 합쳐지지 않도록 먼저 펼친다
      const next = blocks[index + 1];
      if (next.table) return focusBlock(next.id, 0);
      if (!J.isEditable(next)) {
        blocks.splice(index + 1, 1);
      } else {
        blocks[index] = { ...block, text: text + next.text };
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

  /** 코드 블록의 커서 자리에 글(줄바꿈 등)을 넣는다. */
  function typeCode(el, index, insert) {
    const text = readText(el);
    const sel = selectionOffsets(el) || { start: text.length, end: text.length };
    const next = text.slice(0, sel.start) + insert + text.slice(sel.end);
    if (Array.from(next).length > J.MAX_BLOCK_TEXT) return;
    blocks[index] = { ...blocks[index], text: next };
    el.textContent = next;
    if (next.endsWith('\n')) el.append(document.createElement('br')); // 끝의 빈 줄이 보이게(readText가 뺀다)
    setCaret(el, sel.start + insert.length);
    scheduleSave();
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

  /** keydown으로 잡지 못한 Enter: '/'·'[[' 메뉴가 열려 있으면 고르고, 아니면 줄을 나눈다. */
  function enterAt(id) {
    if (slash && slash.id === id && slash.items.length) pickSlash(slash.items[slash.index]);
    else splitBlock(id);
  }

  /** 한글 조합 중 Enter 등 keydown으로 잡지 못한 줄 나누기를 여기서 처리한다. */
  function onBeforeInput(event) {
    if (event.target.classList?.contains('jr-cell')) {
      if (/^insert(Paragraph|LineBreak)$/.test(event.inputType)) event.preventDefault(); // 칸 안에는 줄바꿈이 없다
      return;
    }
    if (!event.target.classList?.contains('jr-text')) return;
    const isBreak = event.inputType === 'insertParagraph' || (event.inputType === 'insertLineBreak' && !shiftEnter);
    if (!isBreak) return;
    event.preventDefault();
    const found = blockOfEl(event.target);
    if (!found) return;
    if (composing) splitAfterComposition = found.block.id;
    else enterAt(found.block.id);
  }

  function onPaste(event) {
    const el = event.target.closest('.jr-text, .jr-cell');
    if (!el) return;
    event.preventDefault();
    const pasted = (event.clipboardData?.getData('text/plain') || '').replace(/\r\n?/g, '\n');
    if (!pasted) return;
    const found = blockOfEl(el);
    if (!found) return;
    if (el.classList.contains('jr-cell')) return pasteCells(el, found, pasted);
    if (found.block.code) return typeCode(el, found.index, pasted);
    const tables = J.pastedTables(pasted);
    if (tables) {
      const slot = slotAfter(found.index);
      const made = tables.map((text) => J.createBlock('table', text, { inside: slot.inside }));
      const empty = readText(el) === '' && J.kindOf(found.block) === 'text';
      blocks.splice(empty ? found.index : slot.at, empty ? 1 : 0, ...made);
      structural({ id: made[made.length - 1].id, offset: 'end' });
      return;
    }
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
    const { at, inside } = slotAfter(index);
    const text = readText(el);
    const sel = selectionOffsets(el) || { start: text.length, end: text.length };
    const after = text.slice(sel.end);
    blocks[index] = { ...block, text: text.slice(0, sel.start) + lines[0] };
    const created = J.linesToBlocks(lines.slice(1), { inside });
    let last = created[created.length - 1];
    const lastLength = last.text.length;
    if (J.isEditable(last)) last.text += after;
    else if (after) created.push((last = J.createBlock('text', after, { inside })));
    blocks.splice(at, 0, ...created);
    structural({ id: last.id, offset: J.isEditable(last) ? Math.min(lastLength, last.text.length) : 'end' });
  }

  function setChecked(index, checked) {
    const block = blocks[index];
    blocks[index] = { ...block, checked };
    const row = rowOf(block.id);
    row?.classList.toggle('checked', checked);
    const box = row?.querySelector('.jr-check');
    if (box) box.checked = checked;
    if (row) updateLink(row, blocks[index]);
    persist();
    if (linkedTodo(block)) {
      App.update((todos) => (todos.find((t) => t.id === block.todoId).completed === checked ? todos : Core.toggleTodo(todos, block.todoId)));
    }
  }

  function onChange(event) {
    if (!event.target.classList.contains('jr-check')) return;
    const found = blockOfEl(event.target);
    if (found) setChecked(found.index, event.target.checked);
  }

  function onClick(event) {
    const link = event.target.closest('a.md-link');
    if (link) {
      event.preventDefault();
      // 편집 중인 글의 링크는 Ctrl+클릭으로, 아니면 바로 연다
      if (!link.closest('.jr-text, .jr-cell').matches(':focus') || event.ctrlKey || event.metaKey) openLink(link);
      return;
    }
    const button = event.target.closest('button');
    if (!button || !els.blocks.contains(button)) {
      // 페이지 아래 빈 곳을 누르면 마지막 블록(또는 새 블록)으로
      if (event.target === els.blocks && blocks) {
        const last = blocks[blocks.length - 1];
        if (last && !last.inside && !last.toggle && J.isEditable(last) && last.text === '') focusBlock(last.id, 0);
        else insertAfter(blocks.length - 1, 'text', { at: blocks.length, inside: false });
      }
      return;
    }
    const found = blockOfEl(button);
    if (!found) return;
    if (button.dataset.table) {
      tableAction(found, button.dataset.table);
      return;
    }
    if (button.classList.contains('jr-fold')) {
      setFolded(found.block.id, !folded.has(found.block.id));
      return;
    }
    if (button.classList.contains('jr-todo-link')) {
      const todo = linkedTodo(found.block);
      flush();
      if (todo) App.reveal(todo.id);
      else if (!isLocked()) openSendTodo(found.block);
      return;
    }
    if (button.classList.contains('jr-handle') && event.detail === 0) {
      openMenu(found.block.id, button); // 키보드로 누른 경우(마우스는 pointerup에서 처리)
    }
  }

  // ---------------------------------------------------------------- '/' 메뉴

  function openSlash(id, start) {
    closeMenu();
    slash = { id, start, items: J.COMMANDS.slice(), index: 0 };
    renderSlash();
  }

  /** '[[' 뒤: 링크할 노트 고르기 */
  function openLinkMenu(id, start) {
    closeMenu();
    slash = { kind: 'link', id, start, items: [], index: 0 };
    updateSlash();
  }

  function linkItems(query) {
    const items = N.suggestLinks(notes, query, noteIdOf(date)).map((n) => ({ type: '', icon: '📝', label: n.title, title: n.title }));
    const title = query.trim();
    if (title && !items.some((x) => x.title.toLowerCase() === title.toLowerCase())) {
      items.push({ type: '', icon: '+', label: `‘${title}’ 새 노트로 링크`, title });
    }
    return items;
  }

  function applyLink(item) {
    const { id, start } = slash;
    closeSlash();
    const index = indexOfId(id);
    const el = textElOf(id);
    if (index === -1 || !el) return;
    const text = readText(el);
    const rest = text.slice(Math.max(caretOffset(el), start + 2)).replace(/^\]\]/, '');
    const head = `${text.slice(0, start)}[[${item.title}]]`;
    blocks[index] = { ...blocks[index], text: head + rest };
    fillText(el, blocks[index]);
    el.focus({ preventScroll: true });
    setCaret(el, head.length);
    scheduleSave();
  }

  function pickSlash(item) {
    if (slash.kind === 'link') applyLink(item);
    else applySlash(item.type);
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
    if (slash.kind === 'link') {
      const typed = text.slice(slash.start + 2, caret);
      if (text.slice(slash.start, slash.start + 2) !== '[[' || caret < slash.start + 2 || /\n|\]\]/.test(typed) || typed.length > 60) return closeSlash();
      slash.items = linkItems(typed);
      slash.index = Math.min(slash.index, Math.max(0, slash.items.length - 1));
      renderSlash();
      return;
    }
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
        : [Object.assign(document.createElement('p'), { className: 'jr-menu-empty', textContent: slash.kind === 'link' ? '링크할 노트 제목을 적어 주세요' : '일치하는 블록이 없어요' })])
    );
    els.slash.querySelectorAll('.jr-menu-item').forEach((button, i) => {
      button.dataset.index = String(i);
    });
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
      pickSlash(slash.items[slash.index]);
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
      if (command.type === J.kindOf(block)) continue;
      items.push({ ...command, action: 'convert' });
    }
    if (index > 0) items.push({ action: 'up', icon: '↑', label: '위로 옮기기', hint: 'Alt+↑' });
    if (index < blocks.length - 1) items.push({ action: 'down', icon: '↓', label: '아래로 옮기기', hint: 'Alt+↓' });
    if (block.inside) items.push({ action: 'out', icon: '⇤', label: '토글 밖으로', hint: 'Shift+Tab' });
    else if (J.putInside(blocks, index) !== blocks) items.push({ action: 'into', icon: '⇥', label: '토글 안으로', hint: 'Tab' });
    items.push({ action: 'duplicate', icon: '⧉', label: '복제' });
    items.push({ action: 'delete', icon: '🗑', label: '삭제', danger: true });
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
      case 'up': moveBy(index, -1); break;
      case 'down': moveBy(index, 1); break;
      case 'into':
      case 'out':
        blocks = item.action === 'into' ? J.putInside(blocks, index) : J.takeOutside(blocks, index);
        structural({ id, offset: 'end' });
        break;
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
    if (button && slash) pickSlash(slash.items[Number(button.dataset.index)]);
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
    if (!els.format.hidden) updateFormat();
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
    const rows = Array.from(els.blocks.querySelectorAll('.jr-block:not([hidden])'));
    let slot = rows.length;
    for (let i = 0; i < rows.length; i += 1) {
      const rect = rows[i].getBoundingClientRect();
      if (event.clientY < rect.top + rect.height / 2) {
        slot = i;
        break;
      }
    }
    drag.to = slot < rows.length ? indexOfId(rows[slot].dataset.id) : blocks.length;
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
    const next = J.moveTo(blocks, from, to);
    if (next === blocks) return;
    blocks = next;
    structural({ id, offset: 'end' });
  }

  els.blocks.addEventListener('pointerup', (event) => endDrag(event, false));
  els.blocks.addEventListener('pointercancel', (event) => endDrag(event, true));

  // ---------------------------------------------------------------- 확인 창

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
    if (id) setTimeout(() => enterAt(id), 0);
  });
  els.blocks.addEventListener('focusout', (event) => {
    if (slash && !els.blocks.contains(event.relatedTarget)) closeSlash();
    // 편집을 마친 글의 서식을 보여 준다(입력 중에는 한글 조합이 끊기지 않게 건드리지 않는다)
    const el = event.target;
    if (!el.isConnected || !el.matches('.jr-text, .jr-cell') || isLocked()) return;
    const found = blockOfEl(el);
    if (!found || found.block.code) return;
    const text = readText(el);
    if (el.firstElementChild || J.parseInline(text).some((n) => n.children)) fillText(el, found.block, text);
  });
  // 편집 중이 아닌 글의 링크를 누르면 커서를 넣지 않고 연다
  els.blocks.addEventListener('mousedown', (event) => {
    const link = event.target.closest('a.md-link');
    if (link && !link.closest('.jr-text, .jr-cell').matches(':focus')) event.preventDefault();
  });
  document.addEventListener('selectionchange', updateFormat);
  els.format.addEventListener('mousedown', (event) => event.preventDefault()); // 고른 글을 유지
  els.format.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (button) applyMark(button.dataset.mark);
  });

  els.deleteBtn.addEventListener('click', () => {
    flush();
    const note = openNote();
    if (!note || isLocked()) return;
    notes = N.trashNote(notes, note.id);
    saveNotes();
    blocks = null;
    go(NOTES_HOME);
    onRoute();
    els.ntHomeText.textContent = `‘${N.displayTitle(note)}’ 노트를 휴지통으로 옮겼어요. 노트북 목록의 [휴지통]에서 되살릴 수 있어요.`;
  });
  els.restore.addEventListener('click', () => {
    const note = openNote();
    if (!note) return;
    notes = N.restoreNote(notes, note.id);
    saveNotes();
    noteFilter = N.FILTER_ALL;
    open(date);
    setStatus('노트를 되살렸어요');
  });
  /** 휴지통의 노트를 완전히 지운다. list: 지울 노트들 */
  async function purge(list, title) {
    const ok = await ask({ title, message: '되돌릴 수 없어요. 이전 버전도 함께 지워져요.', ok: '완전히 삭제', danger: true });
    if (!ok) return;
    for (const note of list) notes = N.deleteNote(N.updateNote(notes, note.id, { locked: false }), note.id);
    saveNotes();
    History.forget(list.map((n) => n.id));
    if (isNote(date) && !openNote()) {
      blocks = null;
      go(NOTES_HOME);
    }
    renderNotesSide();
  }
  els.purge.addEventListener('click', () => {
    const note = openNote();
    if (note && note.deletedAt) purge([note], `‘${N.displayTitle(note)}’ 노트를 완전히 삭제할까요?`);
  });
  els.emptyTrash.addEventListener('click', () => {
    const list = N.listNotes(notes, { filter: N.FILTER_TRASH });
    if (list.length) purge(list, `휴지통의 노트 ${list.length}건을 완전히 삭제할까요?`);
  });

  els.sort.replaceChildren(...N.SORTS.map((s) => new Option(s.label, s.key)));
  els.sort.addEventListener('change', () => {
    noteSort = els.sort.value;
    try {
      storage?.setItem(SORT_KEY, noteSort);
    } catch {
      /* 저장하지 못해도 이번에는 적용된다 */
    }
    renderNotesSide();
  });

  // ---- 목차 · 집중 보기 · 더 보기

  els.tocList.addEventListener('click', (event) => {
    const id = event.target.closest('button')?.dataset.id;
    if (!id) return;
    revealBlock(id);
    rowOf(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });

  function setFocusMode(on) {
    document.body.classList.toggle('note-focus', on);
    els.focusMode.setAttribute('aria-pressed', String(on));
    els.focusMode.textContent = on ? '집중 보기 끝내기' : '집중 보기';
  }
  els.focusMode.addEventListener('click', () => setFocusMode(!document.body.classList.contains('note-focus')));
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || document.querySelector('dialog[open]')) return;
    if (els.more.open) els.more.open = false;
    else if (document.body.classList.contains('note-focus') && !event.target.closest?.('.jr-text, .jr-cell, input, select, textarea')) setFocusMode(false);
  });
  document.addEventListener('pointerdown', (event) => {
    if (els.more.open && !els.more.contains(event.target)) els.more.open = false;
  });

  const MORE = {
    history: openHistory,
    async duplicate() {
      await sealing;
      const copy = N.duplicateNote(notes, noteIdOf(date));
      if (!copy) return;
      notes = copy.store;
      saveNotes();
      go(NOTE_PREFIX + copy.note.id);
      onRoute();
      setStatus('사본을 만들었어요');
    },
    async link() {
      const note = openNote();
      if (!note.title) return setStatus('노트 제목을 먼저 적어 주세요');
      const text = `[[${note.title}]]`;
      let ok = true;
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        ok = fallbackCopy(text);
      }
      setStatus(ok ? '링크를 복사했어요. 다른 노트에 붙여 넣으세요' : '복사하지 못했어요');
    },
    markdown() {
      const note = openNote();
      const name = N.displayTitle(note).replace(/[\\/:*?"<>|]/g, ' ').trim().slice(0, 80) || '노트';
      window.DocxExport.downloadBytes(N.noteToMarkdown({ ...note, blocks: blocks || [] }), name + '.md', 'text/markdown;charset=utf-8');
      setStatus('마크다운 파일을 받았어요');
    },
    print() {
      document.body.classList.add('note-print');
      window.addEventListener('afterprint', () => document.body.classList.remove('note-print'), { once: true });
      window.print();
    },
  };
  els.more.addEventListener('click', (event) => {
    const action = event.target.closest('button')?.dataset.action;
    if (!action || !openNote() || !blocks) return;
    els.more.open = false;
    flush();
    MORE[action]();
  });

  // ---- 비밀번호 노트

  els.scSet.addEventListener('click', () => {
    if (blocks && !isLocked()) openSecretDialog(false);
  });
  els.scChange.addEventListener('click', () => openSecretDialog(true));
  els.scLock.addEventListener('click', lockSecrets);
  els.scPanel.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!els.scPassword.value || els.scOpen.disabled) return els.scPassword.focus();
    els.scOpen.disabled = true;
    els.scError.textContent = '';
    const ok = await unlockOpen(els.scPassword.value);
    els.scOpen.disabled = false;
    if (ok && blocks) focusBlock(blocks[0].id, 0);
    else if (!els.scPanel.hidden) els.scPassword.select();
  });
  els.scCancel.addEventListener('click', () => els.scDialog.close());
  els.scDialog.addEventListener('cancel', (event) => {
    if (els.scOk.disabled) event.preventDefault(); // 암호화하는 동안은 닫지 않는다
  });
  els.scForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (els.scOk.disabled) return;
    els.scOk.disabled = true;
    els.scCancel.disabled = true;
    els.scDialogError.textContent = '잠시만요…';
    let error;
    try {
      error = await submitSecret();
    } catch {
      error = '암호화하지 못했어요. 노트는 그대로예요.';
    }
    els.scOk.disabled = false;
    els.scCancel.disabled = false;
    els.scDialogError.textContent = error;
    if (!error) els.scDialog.close();
  });
  els.scDialog.addEventListener('close', () => {
    for (const input of [els.scOld, els.scNew, els.scAgain]) input.value = '';
  });
  els.scRemove.addEventListener('click', async () => {
    const id = noteIdOf(date);
    const ok = await ask({ title: '이 노트의 비밀번호를 없앨까요?', message: '앞으로 비밀번호 없이 볼 수 있고, 암호화되지 않은 채 저장·동기화돼요.', ok: '없애기' });
    if (!ok || noteIdOf(date) !== id || !secretLock) return;
    flush();
    await sealing;
    if (noteIdOf(date) !== id || !secretLock || !blocks) return;
    const before = notes;
    notes = N.setBlocks(notes, id, blocks);
    if (!saveNotes()) {
      notes = before;
      setStatus('저장하지 못했어요. 비밀번호는 그대로예요.');
      return;
    }
    secretLock = null;
    renderPage();
    renderNotesSide();
    setStatus('비밀번호를 없앴어요');
  });
  for (const type of ['pointerdown', 'keydown']) {
    document.addEventListener(type, () => {
      checkRelock(); // 오래 비워 둔 뒤의 첫 동작이면 먼저 잠근다
      if (session) session.used = Date.now();
    }, true);
  }
  setInterval(checkRelock, 15 * 1000);
  document.addEventListener('visibilitychange', checkRelock);
  window.addEventListener('beforeunload', (event) => {
    if (!secretLock || (!saveTimer && !sealingCount)) return;
    flush();
    event.preventDefault(); // 암호화가 끝나기 전에 닫으면 방금 쓴 글을 잃을 수 있다
  });

  // ---- 이전 버전

  let versions = [];
  const versionFormat = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit' });

  function previewVersion() {
    const v = versions[els.hvList.selectedIndex];
    els.hvPreview.textContent = v ? N.noteToText(v) : '';
    els.hvPreview.scrollTop = 0;
  }

  async function openHistory() {
    const note = openNote();
    const list = await History.list(note.id);
    if (openNote()?.id !== note.id) return;
    versions = list;
    els.hvTitle.textContent = `‘${N.displayTitle(note)}’ 이전 버전`;
    els.hvEmpty.hidden = versions.length > 0;
    els.hvBody.hidden = !versions.length;
    els.hvRestore.hidden = !versions.length || isLocked();
    els.hvList.replaceChildren(...versions.map((v, i) => new Option(versionFormat.format(new Date(v.at)), String(i))));
    els.hvList.selectedIndex = versions.length ? 0 : -1;
    previewVersion();
    els.hvDialog.returnValue = '';
    els.hvDialog.showModal();
  }
  els.hvList.addEventListener('change', previewVersion);
  els.hvDialog.addEventListener('close', async () => {
    const v = versions[els.hvList.selectedIndex];
    versions = [];
    if (els.hvDialog.returnValue !== 'ok' || !v || !blocks || isLocked()) return;
    await keepVersion(openNote(), { force: true }); // 되돌리기 전 내용도 남긴다
    blocks = structuredClone(v.blocks);
    updateOpenNote({ title: v.title });
    structural(null);
    setStatus('이전 버전으로 되돌렸어요 · 되돌리기 전 내용도 이전 버전에 남아 있어요');
  });

  els.search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      const query = els.search.value.trim();
      const terms = Core.parseQuery(query);
      // 검색어를 지우면 검색 결과만 닫는다(그 사이 연 태그 모아 보기 등은 그대로)
      if (!terms.length) {
        if (results && results.kind === 'search') closeResults(false);
      } else showResults({ kind: 'search', query, terms });
    }, 150);
  });
  els.search.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.isComposing) return;
    event.preventDefault();
    els.search.value = '';
    closeResults(false);
  });
  els.resultsClose.addEventListener('click', () => {
    els.search.value = '';
    closeResults(true);
  });
  function onResultClick(event) {
    const line = event.target.closest('.jr-result-line');
    const head = event.target.closest('a.jr-result-date');
    if (line && line.dataset.todo) App.reveal(line.dataset.todo);
    else if (line) openFromResult(line.dataset.target, line.dataset.id);
    else if (head) {
      event.preventDefault();
      openFromResult(head.dataset.target, null);
    }
  }
  els.resultsList.addEventListener('click', onResultClick);
  els.foundList.addEventListener('click', onResultClick);


  // ---- 전체 선택 · 복사

  els.selectAll.addEventListener('click', () => (allSelected ? clearAllSelected() : selectAllBlocks()));
  els.copy.addEventListener('click', () => copyPage());
  document.addEventListener('copy', (event) => {
    if (!allSelected || !blocks) return;
    pendingCopy = false;
    flush();
    event.clipboardData.setData('text/plain', pageText());
    event.preventDefault();
    setStatus('복사했어요');
  });
  document.addEventListener('pointerdown', (event) => {
    if (allSelected && !event.target.closest('#jr-page-tools')) clearAllSelected();
  });

  // ---- 노트

  els.ntNewForm.addEventListener('submit', (event) => {
    event.preventDefault();
    flush();
    const bookId = notes.notebooks[noteFilter] ? noteFilter : null;
    const form = N.fromTemplate(notes, els.ntNewTemplate.value, els.ntNewTitle.value, App.getToday()) || { title: els.ntNewTitle.value, tags: [] };
    const result = N.createNote(notes, { ...form, notebookId: bookId, tags: [...form.tags, ...(noteTag ? [noteTag] : [])] });
    notes = result.store;
    saveNotes();
    const named = Boolean(result.note.title);
    els.ntNewTitle.value = '';
    els.ntNewTemplate.value = '';
    go(NOTE_PREFIX + result.note.id);
    onRoute(); // 주소 바뀜 알림을 기다리지 않고 바로 연다(아래에서 새 노트에 포커스)
    // 이름을 넣었으면 바로 본문에, 아니면 제목부터
    if (named && blocks && blocks.length) focusBlock(blocks[0].id, 'end');
    else els.ntTitle.focus();
    setStatus('노트를 만들었어요');
  });

  let titleBefore = null; // 제목을 고치기 시작할 때의 제목(링크를 함께 고치려고)
  els.ntTitle.addEventListener('focus', () => {
    titleBefore = openNote() ? { id: openNote().id, title: openNote().title } : null;
  });
  els.ntTitle.addEventListener('change', () => {
    if (!titleBefore || !notes.notes[titleBefore.id]) return;
    const { id, title } = titleBefore;
    titleBefore = { id, title: notes.notes[id].title };
    const result = N.renameLinks(notes, id, title);
    if (!result.changed) return;
    flush();
    notes = N.renameLinks(notes, id, title).store;
    saveNotes();
    setStatus(`이 노트로 온 링크 ${result.changed}건도 새 제목으로 바꿨어요`);
  });
  els.ntTitle.addEventListener('input', () => updateOpenNote({ title: els.ntTitle.value }, { later: true }));
  els.ntTitle.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    if (blocks && blocks.length) focusBlock(blocks[0].id, 0);
  });
  els.ntNotebook.addEventListener('change', () => updateOpenNote({ notebookId: els.ntNotebook.value || null }));
  const commitTags = () => updateOpenNote({ tags: els.ntTags.value });
  els.ntTags.addEventListener('change', commitTags);
  els.ntTags.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      commitTags();
      els.ntTags.value = openNote() ? openNote().tags.join(', ') : '';
    }
  });
  els.ntPin.addEventListener('click', () => {
    const note = openNote();
    if (note) updateOpenNote({ pinned: !note.pinned });
  });
  els.ntTemplate.addEventListener('click', () => {
    const note = openNote();
    if (!note) return;
    updateOpenNote({ template: !note.template });
    setStatus(note.template ? '양식에서 뺐어요' : '새 노트를 만들 때 ‘내 양식’에서 고를 수 있어요');
  });
  els.tdForm.addEventListener('submit', (event) => {
    if (event.submitter && event.submitter.value === 'cancel') return;
    event.preventDefault();
    if (!els.tdTitle.value.trim()) {
      els.tdTitle.focus();
      return;
    }
    els.tdDialog.close();
    sendTodo();
  });
  App.onChange(onTodosChange);
  els.ntLock.addEventListener('click', () => {
    if (!openNote() || openNote().deletedAt) return;
    flush(); // 고치던 내용을 저장한 다음 잠근다
    clearAllSelected();
    closeSlash();
    closeMenu();
    const lock = !isLocked();
    updateOpenNote({ locked: lock });
    renderBlocks();
    setStatus(lock ? '잠갔어요 · 고치거나 지울 수 없어요' : '잠금을 풀었어요');
  });
  els.ntList.addEventListener('click', (event) => {
    const button = event.target.closest('.nt-item-pin');
    if (!button) return;
    flush();
    const id = button.dataset.id;
    notes = N.updateNote(notes, id, { pinned: !notes.notes[id].pinned });
    saveNotes();
    renderNotesSide();
    if (isNote(date)) renderNoteHead();
    els.ntList.querySelector(`.nt-item-pin[data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  });

  els.ntBooks.addEventListener('click', (event) => {
    const button = event.target.closest('.nt-book');
    if (!button) return;
    noteFilter = button.dataset.filter;
    els.ntBookError.textContent = '';
    renderNotesSide();
  });
  els.ntTagList.addEventListener('click', (event) => {
    const button = event.target.closest('.nt-tag');
    if (!button) return;
    noteTag = noteTag.toLowerCase() === button.dataset.tag.toLowerCase() ? '' : button.dataset.tag;
    if (noteTag) {
      els.search.value = '';
      showResults({ kind: 'tag', tag: noteTag });
    } else {
      closeResults(false);
    }
    renderNotesSide();
  });

  els.ntBookForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const result = N.createNotebook(notes, els.ntBookName.value, els.ntBookParent.value || null);
    if (result.error) {
      els.ntBookError.textContent = result.error;
      return;
    }
    notes = result.store;
    saveNotes();
    els.ntBookName.value = '';
    els.ntBookError.textContent = '';
    noteFilter = result.notebook.id;
    renderNotesSide();
    if (isNote(date)) renderNoteHead();
    setStatus(`‘${result.notebook.name}’ 노트북을 만들었어요`);
  });

  els.ntBookRename.addEventListener('click', () => {
    const book = notes.notebooks[noteFilter];
    if (!book) return;
    const name = window.prompt('노트북의 새 이름', book.name);
    if (name === null) return;
    const result = N.renameNotebook(notes, book.id, name);
    if (result.error) {
      els.ntBookError.textContent = result.error;
      return;
    }
    notes = result.store;
    saveNotes();
    els.ntBookError.textContent = '';
    renderNotesSide();
    if (isNote(date)) renderNoteHead();
  });

  els.ntBookDelete.addEventListener('click', async () => {
    const book = notes.notebooks[noteFilter];
    if (!book) return;
    flush();
    const ids = N.familyIds(notes, book.id);
    const inside = Object.values(notes.notes).filter((n) => ids.includes(n.notebookId)).length;
    const items = [];
    if (ids.length > 1) items.push(`하위 노트북 ${ids.length - 1}개도 함께 지워져요`);
    if (inside) items.push(`안에 있던 노트 ${inside}건은 지우지 않고 ‘노트북 없음’으로 옮겨요`);
    const ok = await ask({ title: `‘${book.name}’ 노트북을 삭제할까요?`, items, ok: '삭제', danger: true });
    if (!ok) return;
    notes = N.deleteNotebook(notes, book.id).store;
    saveNotes();
    noteFilter = N.FILTER_ALL;
    renderNotesSide();
    if (isNote(date)) renderNoteHead();
    setStatus('노트북을 삭제했어요');
  });


  // ---- 업노트

  els.upSend.addEventListener('click', openSendDialog);
  for (const input of [els.upDate, els.upNotebook, els.upFormat]) input.addEventListener('input', previewSend);
  els.upForm.addEventListener('submit', (event) => {
    if (event.submitter && event.submitter.value !== 'send') return; // 취소
    event.preventDefault();
    if (!els.upDate.value || !els.upNotebook.value.trim()) {
      (els.upDate.value ? els.upNotebook : els.upDate).focus();
      return;
    }
    els.upDialog.close();
    sendToUpnote();
  });
  els.upLinkBtn.addEventListener('click', () => {
    els.upLinkForm.hidden = !els.upLinkForm.hidden;
    if (!els.upLinkForm.hidden) els.upLinkInput.focus();
  });
  els.upLinkCancel.addEventListener('click', closeLinkForm);
  els.upLinkForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const id = U.parseLink(els.upLinkInput.value);
    if (!id) {
      els.upLinkError.textContent = '업노트에서 ‘링크 복사’한 주소(upnote://…noteId=…)를 붙여 넣어 주세요.';
      return;
    }
    updateOpenNote({ upnoteId: id });
    closeLinkForm();
    setStatus('업노트 노트와 연결했어요');
  });

  els.upImport.addEventListener('click', openImport);
  els.upImportOpen.addEventListener('click', () => {
    const note = openNote();
    if (note && note.upnoteId) openExternal(U.openUrl(note.upnoteId));
  });
  els.upImportCancel.addEventListener('click', () => {
    els.upImportForm.hidden = true;
    els.upImportText.value = '';
  });
  els.upImportClip.addEventListener('click', importFromClipboard);
  els.upImportText.addEventListener('input', previewImport);
  els.upImportText.addEventListener('paste', (event) => {
    const html = event.clipboardData && event.clipboardData.getData('text/html');
    const converted = html ? U.htmlToText(html) : null;
    if (!converted) return; // 일반 글은 브라우저가 그대로 붙여 넣는다
    event.preventDefault();
    insertImportText(converted);
  });
  els.upImportForm.addEventListener('submit', (event) => {
    event.preventDefault();
    applyImport(event.submitter && event.submitter.value === 'append' ? 'append' : 'replace');
  });
  els.upUndo.addEventListener('click', undoImport);

  els.upUnlink.addEventListener('click', () => {
    updateOpenNote({ upnoteId: null });
    closeLinkForm();
    setStatus('업노트 연결을 끊었어요');
  });

  window.addEventListener('hashchange', onRoute);
  window.addEventListener('pagehide', flush);
  window.addEventListener('storage', (event) => {
    if (event.storageArea !== storage) return;
    if (event.key === OLD_JOURNAL_KEY && date !== null) renderOldJournal(); // 동기화·백업으로 예전 일기를 받음
    if (event.key !== null && event.key !== NOTES_KEY) return;
    // 다른 탭·동기화에서 노트가 바뀜: 편집 중인 노트가 아니면 다시 연다
    notes = N.loadStore(storage, NOTES_KEY);
    if (date === null) return;
    const editing = els.blocks.contains(document.activeElement) || document.activeElement === els.ntTitle || document.activeElement === els.ntTags;
    if (!editing || !openNote() || isLocked()) {
      const current = date;
      date = null;
      open(current);
    } else {
      renderNotesSide();
    }
  });

  // ---------------------------------------------------------------- 시작

  if (!storage) els.storageWarning.hidden = false;
  if (handleUpnoteReturn()) return; // 업노트에서 돌아옴: 연결 저장 후 주소를 정리해 다시 연다
  onRoute();
  try {
    const message = sessionStorage.getItem('todo-app/upnote-message');
    if (message) {
      sessionStorage.removeItem('todo-app/upnote-message');
      setStatus(message);
    }
  } catch {
    /* 무시 */
  }
})();
