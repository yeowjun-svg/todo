/**
 * NotesCore — 노트(날짜와 무관한 자유 메모)의 순수 로직. DOM·네트워크에 의존하지 않는다.
 *
 * 저장소 'todo-app/notes/v1':
 *   { version, notebooks: { [id]: Notebook }, notes: { [id]: Note } }
 *   Notebook = { id, name, parentId(null=최상위), createdAt, updatedAt }   — 2단계까지(최상위 · 하위)
 *   Note     = { id, title, notebookId(null=노트북 없음), tags[], pinned, journalDate(옛 일기에서 온 노트면 그 날짜|null),
 *               upnoteId(연결된 업노트 노트 id|null), upnoteSentAt(업노트로 보낸 시각|null),
 *               blocks[], createdAt, updatedAt }
 *   휴지통에 넣은 노트에는 deletedAt(넣은 시각)이 있다. 목록·검색·태그·양식에는 나오지 않는다.
 * 노트 본문 블록은 JournalCore.createBlock으로 만든다(이름은 예전 일기 기능에서 왔다).
 * id를 열쇠로 둔 객체라 동기화(SyncCore)에서 항목 하나씩(note:<id>, notebook:<id>) 주고받는다.
 */
(function (global) {
  'use strict';

  const Core = global.TodoCore;
  const J = global.JournalCore;

  const VERSION = 1;
  const MAX_TITLE = 200;
  const MAX_NOTEBOOK_NAME = 60;
  const MAX_NOTEBOOKS = 200;
  const MAX_NOTES = 5000;
  const UNTITLED = '제목 없음';

  /** 목록 필터: 전체 · 고정 · 노트북 없음 · 노트북 id */
  const FILTER_ALL = 'all';
  const FILTER_PINNED = 'pinned';
  const FILTER_NONE = 'none';
  const FILTER_TRASH = 'trash';
  const SORTS = Object.freeze([
    { key: 'updated', label: '최근에 고친 순' },
    { key: 'created', label: '최근에 만든 순' },
    { key: 'title', label: '제목순' },
  ]);

  function emptyStore() {
    return { version: VERSION, notebooks: {}, notes: {} };
  }

  const time = (value) => (Number.isFinite(value) ? value : 0);
  const cleanTitle = (value) => Core.normalizeTitle(value, MAX_TITLE);
  const cleanName = (value) => Core.normalizeTitle(value, MAX_NOTEBOOK_NAME);

  /** 비밀번호 노트의 첫 블록 머리글(암호화는 SecretCore). 예전 버전 앱에서는 이 글이 그대로 보인다. */
  const SECRET_HEAD = '🔐 비밀번호로 잠근 노트예요. 이 글을 고치지 말고 앱을 새로 고쳐 주세요. SECRET1|';

  /** 본문이 암호문인 노트인지 */
  const isSecret = (note) => Boolean(note.blocks[0] && note.blocks[0].text.startsWith(SECRET_HEAD));

  /** 휴지통에 없는 노트들 */
  const live = (store) => Object.values(store.notes).filter((n) => !n.deletedAt);

  // ---------------------------------------------------------------- 정리(읽을 때)

  function sanitizeNotebook(id, value) {
    if (!value || typeof value !== 'object') return null;
    const name = cleanName(value.name);
    if (!name) return null;
    return {
      id,
      name,
      parentId: typeof value.parentId === 'string' && value.parentId && value.parentId !== id ? value.parentId : null,
      createdAt: time(value.createdAt),
      updatedAt: time(value.updatedAt),
    };
  }

  /** 업노트 노트 id: 영문·숫자·- 만(링크 주소에 그대로 넣으므로) */
  function cleanUpnoteId(value) {
    return typeof value === 'string' && /^[0-9a-z][0-9a-z-]{7,99}$/i.test(value) ? value : null;
  }

  function sanitizeNote(id, value) {
    if (!value || typeof value !== 'object') return null;
    const blocks = J.sanitizeBlocks(value.blocks);
    return {
      id,
      title: cleanTitle(value.title),
      notebookId: typeof value.notebookId === 'string' && value.notebookId ? value.notebookId : null,
      tags: Core.normalizeTags(value.tags),
      pinned: value.pinned === true,
      journalDate: Core.normalizeDueDate(value.journalDate),
      upnoteId: cleanUpnoteId(value.upnoteId),
      upnoteSentAt: Number.isFinite(value.upnoteSentAt) ? value.upnoteSentAt : null,
      blocks: blocks.length ? blocks : [J.createBlock('text')],
      createdAt: time(value.createdAt),
      updatedAt: time(value.updatedAt),
      ...(value.template === true ? { template: true } : {}), // 새 노트의 양식으로 쓰는 노트
      ...(Number.isFinite(value.deletedAt) && value.deletedAt > 0 ? { deletedAt: value.deletedAt } : {}), // 휴지통
      ...(value.locked === true ? { locked: true } : {}), // 잠근 노트에만 있는 칸(없는 노트의 동기화 해시를 바꾸지 않게)
    };
  }

  /**
   * 저장된 값 → 깨끗한 저장소. 2단계를 넘는 노트북(부모가 하위 노트북이거나 없는 노트북)은 최상위로,
   * 없는 노트북을 가리키는 노트는 '노트북 없음'으로 보여 준다.
   */
  function sanitizeStore(value) {
    const store = emptyStore();
    if (!value || typeof value !== 'object') return store;
    const books = value.notebooks && typeof value.notebooks === 'object' ? value.notebooks : {};
    for (const [id, raw] of Object.entries(books).slice(0, MAX_NOTEBOOKS)) {
      const book = id && sanitizeNotebook(id, raw);
      if (book) store.notebooks[id] = book;
    }
    for (const book of Object.values(store.notebooks)) {
      const parent = book.parentId && store.notebooks[book.parentId];
      if (!parent || parent.parentId) book.parentId = null;
    }
    const notes = value.notes && typeof value.notes === 'object' ? value.notes : {};
    for (const [id, raw] of Object.entries(notes).slice(0, MAX_NOTES)) {
      const note = id && sanitizeNote(id, raw);
      if (!note) continue;
      if (note.notebookId && !store.notebooks[note.notebookId]) note.notebookId = null;
      store.notes[id] = note;
    }
    return store;
  }

  function loadStore(storage, key) {
    if (!storage) return emptyStore();
    try {
      const raw = storage.getItem(key);
      return raw ? sanitizeStore(JSON.parse(raw)) : emptyStore();
    } catch {
      return emptyStore();
    }
  }

  /** 저장한다. 성공하면 true. */
  function saveStore(storage, key, store) {
    if (!storage) return false;
    try {
      storage.setItem(key, JSON.stringify(store));
      return true;
    } catch {
      return false;
    }
  }

  // ---------------------------------------------------------------- 노트북

  /** 최상위 노트북들(이름순)과 각 하위 노트북들. */
  function notebookTree(store) {
    const byName = (a, b) => a.name.localeCompare(b.name, 'ko') || a.createdAt - b.createdAt;
    const all = Object.values(store.notebooks);
    return all
      .filter((b) => !b.parentId)
      .sort(byName)
      .map((book) => ({ book, children: all.filter((c) => c.parentId === book.id).sort(byName) }));
  }

  /** 노트북과 그 하위 노트북 id들. */
  function familyIds(store, id) {
    if (!store.notebooks[id]) return [];
    return [id, ...Object.values(store.notebooks).filter((b) => b.parentId === id).map((b) => b.id)];
  }

  /** 노트북 경로 이름: '고객사 / A사' */
  function notebookPath(store, id) {
    const book = id && store.notebooks[id];
    if (!book) return '';
    const parent = book.parentId && store.notebooks[book.parentId];
    return parent ? `${parent.name} / ${book.name}` : book.name;
  }

  /**
   * 노트북을 만든다. parentId가 있으면 그 아래(하위는 최상위 노트북 아래에만).
   * @returns {{store, notebook} | {error: string}}
   */
  function createNotebook(store, name, parentId = null, { id = Core.createId(), now = Date.now() } = {}) {
    const clean = cleanName(name);
    if (!clean) return { error: '노트북 이름을 입력해 주세요.' };
    if (Object.keys(store.notebooks).length >= MAX_NOTEBOOKS) return { error: `노트북은 ${MAX_NOTEBOOKS}개까지 만들 수 있어요.` };
    let parent = null;
    if (parentId) {
      parent = store.notebooks[parentId];
      if (!parent) return { error: '상위 노트북을 찾을 수 없어요.' };
      if (parent.parentId) return { error: '노트북은 2단계(상위 · 하위)까지 만들 수 있어요.' };
    }
    const siblings = Object.values(store.notebooks).filter((b) => (b.parentId || null) === (parent ? parent.id : null));
    if (siblings.some((b) => b.name.toLowerCase() === clean.toLowerCase())) return { error: `‘${clean}’ 노트북이 이미 있어요.` };
    const notebook = { id, name: clean, parentId: parent ? parent.id : null, createdAt: now, updatedAt: now };
    return { store: { ...store, notebooks: { ...store.notebooks, [id]: notebook } }, notebook };
  }

  /** 이름 바꾸기. @returns {{store} | {error}} */
  function renameNotebook(store, id, name, now = Date.now()) {
    const book = store.notebooks[id];
    if (!book) return { error: '노트북을 찾을 수 없어요.' };
    const clean = cleanName(name);
    if (!clean) return { error: '노트북 이름을 입력해 주세요.' };
    if (clean === book.name) return { store };
    const clash = Object.values(store.notebooks).some(
      (b) => b.id !== id && (b.parentId || null) === (book.parentId || null) && b.name.toLowerCase() === clean.toLowerCase()
    );
    if (clash) return { error: `‘${clean}’ 노트북이 이미 있어요.` };
    return { store: { ...store, notebooks: { ...store.notebooks, [id]: { ...book, name: clean, updatedAt: now } } } };
  }

  /**
   * 노트북을 지운다(하위 노트북도 함께). 그 안의 노트는 지우지 않고 '노트북 없음'으로 옮긴다.
   * @returns {{store, removedBooks: number, movedNotes: number}}
   */
  function deleteNotebook(store, id, now = Date.now()) {
    const ids = new Set(familyIds(store, id));
    if (!ids.size) return { store, removedBooks: 0, movedNotes: 0 };
    const notebooks = { ...store.notebooks };
    for (const bookId of ids) delete notebooks[bookId];
    const notes = { ...store.notes };
    let movedNotes = 0;
    for (const note of Object.values(store.notes)) {
      if (note.notebookId && ids.has(note.notebookId)) {
        notes[note.id] = { ...note, notebookId: null, updatedAt: now };
        movedNotes += 1;
      }
    }
    return { store: { ...store, notebooks, notes }, removedBooks: ids.size, movedNotes };
  }

  // ---------------------------------------------------------------- 노트

  /** 새 노트(빈 텍스트 블록 하나). @returns {{store, note}} */
  function createNote(
    store,
    { title = '', notebookId = null, tags = [], journalDate = null, blocks = null, id = Core.createId(), now = Date.now() } = {}
  ) {
    const body = blocks ? J.sanitizeBlocks(blocks) : [];
    const note = {
      id,
      title: cleanTitle(title),
      notebookId: notebookId && store.notebooks[notebookId] ? notebookId : null,
      tags: Core.normalizeTags(tags),
      pinned: false,
      journalDate: Core.normalizeDueDate(journalDate),
      upnoteId: null,
      upnoteSentAt: null,
      blocks: body.length ? body : [J.createBlock('text')],
      createdAt: now,
      updatedAt: now,
    };
    return { store: { ...store, notes: { ...store.notes, [id]: note } }, note };
  }

  /**
   * 노트를 고친다. patch: { title, notebookId, tags, pinned, locked, template, blocks } 중 일부.
   * 잠긴 노트는 제목·태그·본문을 바꾸지 않는다(고정·양식·노트북 옮기기·잠금 풀기는 된다).
   * 고정·잠금·양식만 바꾸면 고친 시각은 그대로 둔다.
   * 바뀐 것이 없으면 원래 저장소를 그대로 돌려준다.
   */
  function updateNote(store, id, changes, now = Date.now()) {
    const note = store.notes[id];
    if (!note) return store;
    const patch = { ...changes };
    if (note.locked && patch.locked !== false) for (const key of ['title', 'tags', 'blocks']) delete patch[key];
    const next = { ...note };
    if ('title' in patch) next.title = cleanTitle(patch.title);
    if ('notebookId' in patch) next.notebookId = patch.notebookId && store.notebooks[patch.notebookId] ? patch.notebookId : null;
    if ('tags' in patch) next.tags = Core.normalizeTags(patch.tags);
    if ('pinned' in patch) next.pinned = patch.pinned === true;
    if (patch.locked === true) next.locked = true;
    else if ('locked' in patch) delete next.locked;
    if (patch.template === true) next.template = true;
    else if ('template' in patch) delete next.template;
    if ('journalDate' in patch) next.journalDate = Core.normalizeDueDate(patch.journalDate);
    if ('upnoteId' in patch) next.upnoteId = cleanUpnoteId(patch.upnoteId);
    if ('upnoteSentAt' in patch) next.upnoteSentAt = Number.isFinite(patch.upnoteSentAt) ? patch.upnoteSentAt : null;
    if ('blocks' in patch) {
      const blocks = J.sanitizeBlocks(patch.blocks);
      next.blocks = blocks.length ? blocks : [J.createBlock('text')];
    }
    const same = ['title', 'notebookId', 'journalDate', 'upnoteId', 'upnoteSentAt'].every((k) => next[k] === note[k]) &&
      JSON.stringify(next.tags) === JSON.stringify(note.tags) &&
      JSON.stringify(next.blocks) === JSON.stringify(note.blocks);
    if (same && ['pinned', 'locked', 'template'].every((k) => next[k] === note[k])) return store;
    if (!same) next.updatedAt = now;
    return { ...store, notes: { ...store.notes, [id]: next } };
  }

  /** 휴지통에 넣는다. 잠긴 노트는 넣지 않는다. */
  function trashNote(store, id, now = Date.now()) {
    const note = store.notes[id];
    if (!note || note.locked || note.deletedAt) return store;
    return { ...store, notes: { ...store.notes, [id]: { ...note, deletedAt: now } } };
  }

  /** 휴지통에서 되살린다. */
  function restoreNote(store, id) {
    if (!store.notes[id] || !store.notes[id].deletedAt) return store;
    const { deletedAt: _drop, ...note } = store.notes[id];
    return { ...store, notes: { ...store.notes, [id]: note } };
  }

  /** 휴지통을 비운다(되돌릴 수 없음). */
  function emptyTrash(store) {
    const notes = Object.fromEntries(Object.entries(store.notes).filter(([, n]) => !n.deletedAt));
    return { ...store, notes };
  }

  /** 사본을 만든다. 할 일 연결 · 고정 · 잠금 · 업노트 연결은 빼고 체크는 남긴다. @returns {{store, note}|null} */
  function duplicateNote(store, id, options = {}) {
    const note = store.notes[id];
    if (!note) return null;
    return createNote(store, {
      ...options,
      title: displayTitle(note) + ' (사본)',
      notebookId: note.notebookId,
      tags: note.tags,
      blocks: note.blocks.map((b) => J.createBlock(J.kindOf(b), b.text, { checked: b.checked, inside: b.inside })),
    });
  }

  // ---------------------------------------------------------------- 노트 링크([[제목]])

  const titleKey = (title) => cleanTitle(title).normalize('NFC').toLowerCase();

  /** 제목이 같은 노트(여럿이면 최근에 고친 것). 없으면 null. */
  function findByTitle(store, title) {
    const key = titleKey(title);
    if (!key) return null;
    return live(store).filter((n) => titleKey(n.title) === key).sort((a, b) => b.updatedAt - a.updatedAt)[0] || null;
  }

  /** 이 노트로 링크를 건 다른 노트들(최근에 고친 순) */
  function backlinks(store, id) {
    const note = store.notes[id];
    if (!note || !titleKey(note.title)) return [];
    return live(store)
      .filter((n) => n.id !== id && J.linkTitles(n.blocks).some((t) => titleKey(t) === titleKey(note.title) && findByTitle(store, t).id === id))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /**
   * 노트 id의 제목이 before에서 바뀌었을 때, 다른 노트의 링크도 새 제목으로 고친다(고친 시각은 그대로).
   * before 제목의 다른 노트가 남아 있으면 그 노트로 가는 링크로 보고 두고, 새 제목이 비었으면 두지 않고 끝낸다.
   * @returns {{store, changed: number}}
   */
  function renameLinks(store, id, before) {
    const note = store.notes[id];
    const key = titleKey(before);
    if (!note || !key || !note.title || titleKey(note.title) === key || findByTitle(store, before)) return { store, changed: 0 };
    const notes = { ...store.notes };
    let changed = 0;
    for (const other of Object.values(store.notes)) {
      if (other.id === id || !J.linkTitles(other.blocks).some((t) => titleKey(t) === key)) continue;
      changed += 1;
      notes[other.id] = {
        ...other,
        blocks: other.blocks.map((b) => (b.code ? b : { ...b, text: J.replaceLinks(b.text, (t) => (titleKey(t) === key ? note.title : null)) })),
      };
    }
    return changed ? { store: { ...store, notes }, changed } : { store, changed };
  }

  /** '[[' 뒤에 적은 글로 고를 노트들(제목이 그 글로 시작하는 것 먼저) */
  function suggestLinks(store, query, exceptId, max = 8) {
    const q = titleKey(query);
    return live(store)
      .filter((n) => n.id !== exceptId && n.title && titleKey(n.title).includes(q))
      .sort((a, b) => Number(titleKey(b.title).startsWith(q)) - Number(titleKey(a.title).startsWith(q)) || b.updatedAt - a.updatedAt)
      .slice(0, max);
  }

  /** 본문을 통째로 바꾼다(암호화 · 비밀번호 바꾸기용). 잠긴 노트도 바꾸고, now를 주지 않으면 고친 시각은 그대로 둔다. */
  function setBlocks(store, id, blocks, now = null) {
    const note = store.notes[id];
    if (!note) return store;
    return { ...store, notes: { ...store.notes, [id]: { ...note, blocks: J.sanitizeBlocks(blocks), updatedAt: now || note.updatedAt } } };
  }

  /** 노트를 지운다(되돌릴 수 없음). 잠긴 노트는 지우지 않는다. */
  function deleteNote(store, id) {
    if (!store.notes[id] || store.notes[id].locked) return store;
    const notes = { ...store.notes };
    delete notes[id];
    return { ...store, notes };
  }

  function displayTitle(note) {
    return (note && note.title) || UNTITLED;
  }

  /** 본문 첫 줄 요약(빈 줄은 건너뜀). */
  function summary(note, max = 60) {
    if (isSecret(note)) return '비밀번호로 잠근 노트';
    const block = note.blocks.find((b) => b.type !== 'divider' && b.text.trim() !== '');
    if (!block) return '';
    const line = J.displayText(block).trim().split('\n')[0];
    const chars = Array.from(line);
    return chars.length > max ? chars.slice(0, max).join('') + '…' : line;
  }

  /** 검색 대상 글: 제목 · 본문 · #태그 · 노트북 이름(비밀번호 노트의 본문은 빼고) */
  function haystack(store, note) {
    return [note.title, ...(isSecret(note) ? [] : note.blocks.map(J.displayText)), ...note.tags.map((t) => '#' + t), notebookPath(store, note.notebookId)]
      .join('\n')
      .normalize('NFC')
      .toLowerCase();
  }

  /** filter(전체·고정·노트북 없음·노트북 id)에 드는지. 노트북을 고르면 하위 노트북의 노트도 함께. */
  function inFilter(store, note, filter) {
    if (filter === FILTER_TRASH) return true;
    if (!filter || filter === FILTER_ALL) return true;
    if (filter === FILTER_PINNED) return note.pinned;
    if (filter === FILTER_NONE) return !note.notebookId;
    return familyIds(store, filter).includes(note.notebookId);
  }

  /**
   * 목록에 보일 노트: 필터 · 태그 · 검색어(띄어 쓴 키워드는 모두 들어 있어야 함)를 적용하고
   * 고정한 노트를 위로, 그다음 sort(SORTS의 key) 순서로. 휴지통은 최근에 넣은 순서로.
   */
  function listNotes(store, { filter = FILTER_ALL, tag = '', query = '', sort = 'updated' } = {}) {
    const terms = Core.parseQuery(query);
    const tagKey = tag ? tag.toLowerCase() : '';
    const trash = filter === FILTER_TRASH;
    const order = {
      created: (a, b) => b.createdAt - a.createdAt,
      title: (a, b) => displayTitle(a).localeCompare(displayTitle(b), 'ko', { numeric: true }),
    }[sort] || (() => 0);
    return (trash ? Object.values(store.notes).filter((n) => n.deletedAt) : live(store))
      .filter((note) => inFilter(store, note, filter))
      .filter((note) => !tagKey || note.tags.some((t) => t.toLowerCase() === tagKey))
      .filter((note) => !terms.length || terms.every((term) => haystack(store, note).includes(term)))
      .sort((a, b) => (trash ? b.deletedAt - a.deletedAt : Number(b.pinned) - Number(a.pinned)) || order(a, b) || b.updatedAt - a.updatedAt || a.createdAt - b.createdAt);
  }

  /** 필터별 노트 수: { all, pinned, none, [notebookId]: 하위 포함 수 } */
  function counts(store) {
    const out = { [FILTER_ALL]: 0, [FILTER_PINNED]: 0, [FILTER_NONE]: 0 };
    const direct = {};
    out[FILTER_TRASH] = Object.values(store.notes).filter((n) => n.deletedAt).length;
    for (const note of live(store)) {
      out[FILTER_ALL] += 1;
      if (note.pinned) out[FILTER_PINNED] += 1;
      if (!note.notebookId) out[FILTER_NONE] += 1;
      else direct[note.notebookId] = (direct[note.notebookId] || 0) + 1;
    }
    for (const id of Object.keys(store.notebooks)) {
      out[id] = familyIds(store, id).reduce((sum, bookId) => sum + (direct[bookId] || 0), 0);
    }
    return out;
  }

  /** 쓰인 태그와 노트 수(많이 쓴 순, 같으면 이름순). */
  function allTags(store) {
    const map = new Map();
    for (const note of live(store)) {
      for (const tag of note.tags) {
        const key = tag.toLowerCase();
        const item = map.get(key) || { tag, count: 0 };
        item.count += 1;
        map.set(key, item);
      }
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'ko'));
  }

  // ---------------------------------------------------------------- 양식(템플릿)

  const T = (type, text = '') => [type, text];
  /** 기본 양식: [블록 종류, 글] */
  const TEMPLATES = Object.freeze([
    { id: 'daily', name: '일간회의', blocks: [
      T('bullet', '참석자: '),
      T('h2', '어제 한 일'), T('bullet'),
      T('h2', '오늘 할 일'), T('todo'),
      T('h2', '이슈 · 요청 사항'), T('bullet'),
      T('h2', '결정 사항'), T('bullet'),
    ] },
    { id: 'weekly', name: '주간회의', blocks: [
      T('bullet', '참석자: '),
      T('h2', '지난주 실적'), T('bullet'),
      T('h2', '이번 주 계획'), T('bullet'),
      T('h2', '이슈 · 지연'), T('bullet'),
      T('h2', '협조 요청'), T('bullet'),
      T('h2', '결정 사항'), T('bullet'),
      T('h2', '할 일'), T('todo'),
    ] },
    { id: 'partner', name: '업체회의', blocks: [
      T('bullet', '업체명 / 담당자: '), T('bullet', '일시 / 장소: '), T('bullet', '참석자: '),
      T('h2', '회의 목적'), T('bullet'),
      T('h2', '논의 내용'), T('bullet'),
      T('h2', '합의 · 결정 사항'), T('bullet'),
      T('h2', '업체 요청 사항'), T('bullet'),
      T('h2', '우리 할 일'), T('todo'),
      T('h2', '다음 일정'), T('bullet'),
    ] },
    { id: 'ncr', name: '부적합 보고', blocks: [
      T('bullet', '발생일 / 발견 공정: '), T('bullet', '품명 / 품번: '), T('bullet', '업체: '),
      T('bullet', '수량(부적합 / 검사): '),
      T('h2', '부적합 내용'), T('bullet', '기준: '), T('bullet', '실제: '),
      T('h2', '즉시 조치'), T('todo', '부적합품 격리 · 식별'), T('todo', '재고 · 재공 선별'),
      T('h2', '원인 분석'), T('bullet', '발생 원인: '), T('bullet', '유출 원인: '),
      T('h2', '재발 방지 대책'), T('todo'),
      T('h2', '유효성 확인'), T('bullet', '확인 방법 / 결과: '),
    ] },
  ]);

  /** 고를 수 있는 양식: 기본 양식과, 양식으로 쓰기로 한 내 노트(이름순). [{ key, name }] */
  function templateList(store) {
    return {
      basic: TEMPLATES.map((t) => ({ key: 'basic:' + t.id, name: t.name })),
      mine: live(store)
        .filter((n) => n.template && !isSecret(n))
        .map((n) => ({ key: 'note:' + n.id, name: displayTitle(n) }))
        .sort((a, b) => a.name.localeCompare(b.name, 'ko')),
    };
  }

  /**
   * 양식으로 만들 새 노트의 내용(createNote에 넣을 값). 제목을 안 쓰면 '2026-12-24 (목) 일간회의'.
   * 내 노트에서 가져올 때 체크와 할 일 연결은 빼고 새 블록으로 만든다. 없는 양식이면 null.
   */
  function fromTemplate(store, key, title, today) {
    const [kind, id] = [String(key).slice(0, String(key).indexOf(':')), String(key).slice(String(key).indexOf(':') + 1)];
    const basic = kind === 'basic' ? TEMPLATES.find((t) => t.id === id) : null;
    const note = kind === 'note' ? store.notes[id] : null;
    if (!basic && !note) return null;
    const list = basic ? basic.blocks : note.blocks.map((b) => [J.kindOf(b), b.text, b.inside]);
    const day = Core.formatDateLong(today).slice(-2, -1);
    return {
      title: cleanTitle(title) || `${today} (${day}) ${basic ? basic.name : displayTitle(note)}`,
      tags: basic ? [] : note.tags.slice(),
      blocks: list.map(([type, text, inside]) => J.createBlock(type, text, { inside })),
    };
  }

  // ---------------------------------------------------------------- 예전 일기 → 노트

  const OLD_JOURNAL_BOOK = 'journal-archive';
  const OLD_JOURNAL_NAME = '예전 일기';
  const oldJournalId = (date) => 'journal-' + date;

  /** 아직 노트로 옮기지 않은 예전 일기 날짜들(내용이 있는 날만, 오래된 순). journal: JournalCore 저장소 */
  function pendingJournals(store, journal) {
    return Object.keys(journal.entries)
      .filter((date) => J.hasContent(journal.entries[date]) && !store.notes[oldJournalId(date)])
      .sort();
  }

  /**
   * 예전 일기를 하루에 노트 하나씩 ‘예전 일기’ 노트북으로 복사한다. 일기 원본은 건드리지 않는다.
   * 노트 id를 날짜로 정해 두어, 여러 기기에서 눌러도 동기화 뒤에 두 벌이 되지 않는다.
   * 할 일 연결(todoId·날짜)은 빼고 체크만 남긴다. @returns {{store, moved: number}}
   */
  function moveJournals(store, journal, now = Date.now()) {
    const dates = pendingJournals(store, journal);
    if (!dates.length) return { store, moved: 0 };
    let next = store;
    let book = next.notebooks[OLD_JOURNAL_BOOK] ||
      Object.values(next.notebooks).find((b) => !b.parentId && b.name === OLD_JOURNAL_NAME);
    if (!book) {
      const made = createNotebook(next, OLD_JOURNAL_NAME, null, { id: OLD_JOURNAL_BOOK, now });
      if (made.store) ({ store: next, notebook: book } = made);
    }
    for (const date of dates) {
      const entry = journal.entries[date];
      next = createNote(next, {
        id: oldJournalId(date),
        title: `${Core.formatDateLong(date)} 일기`,
        notebookId: book ? book.id : null,
        tags: entry.tags,
        journalDate: date,
        blocks: entry.blocks.map((b) => J.createBlock(b.type, b.text, { checked: b.checked })),
        now: entry.updatedAt || entry.createdAt || now,
      }).store;
    }
    return { store: next, moved: dates.length };
  }

  /**
   * 통합 검색용: 모든 키워드가 들어 있는 노트와, 키워드가 나오는 블록들(최근에 고친 순).
   * 제목·태그·노트북 이름에만 맞으면 blocks는 비어 있다.
   */
  function searchNotes(store, terms) {
    if (!terms.length) return [];
    return live(store)
      .filter((note) => terms.every((term) => haystack(store, note).includes(term)))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((note) => ({
        note,
        blocks: (isSecret(note) ? [] : note.blocks).filter((b) => {
          const text = J.displayText(b).normalize('NFC').toLowerCase();
          return text && terms.some((t) => text.includes(t));
        }),
      }));
  }

  /** 복사용 글: 제목 + 본문 */
  function noteToText(note) {
    const body = J.blocksToText(note.blocks);
    return body ? `${displayTitle(note)}\n\n${body}` : displayTitle(note);
  }

  /** 마크다운 파일 내용: # 제목 + 본문 + #태그 */
  function noteToMarkdown(note) {
    const tags = note.tags.map((t) => '#' + t).join(' ');
    return ['# ' + displayTitle(note), J.blocksToMarkdown(note.blocks).trim(), tags].filter(Boolean).join('\n\n') + '\n';
  }

  global.NotesCore = Object.freeze({
    VERSION,
    MAX_TITLE,
    MAX_NOTEBOOK_NAME,
    UNTITLED,
    FILTER_ALL,
    FILTER_PINNED,
    FILTER_NONE,
    FILTER_TRASH,
    SORTS,
    SECRET_HEAD,
    isSecret,
    setBlocks,
    emptyStore,
    sanitizeStore,
    loadStore,
    saveStore,
    notebookTree,
    familyIds,
    notebookPath,
    createNotebook,
    renameNotebook,
    deleteNotebook,
    createNote,
    updateNote,
    deleteNote,
    trashNote,
    restoreNote,
    emptyTrash,
    duplicateNote,
    findByTitle,
    backlinks,
    renameLinks,
    suggestLinks,
    noteToMarkdown,
    displayTitle,
    summary,
    listNotes,
    counts,
    allTags,
    templateList,
    fromTemplate,
    pendingJournals,
    moveJournals,
    searchNotes,
    noteToText,
  });
})(globalThis);
