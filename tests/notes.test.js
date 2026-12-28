/* NotesCore · 복사용 글(blocksToText) · 노트 동기화/백업 단위 테스트 — tests/notes.html을 브라우저로 열면 실행된다. */
(function () {
  'use strict';

  const N = window.NotesCore;
  const J = window.JournalCore;
  const S = window.SyncCore;
  const B = window.BackupCore;
  const results = [];

  function test(name, fn) {
    try {
      fn();
      results.push({ name, ok: true });
    } catch (error) {
      results.push({ name, ok: false, message: error.message });
    }
  }

  function assertEqual(actual, expected, label = '') {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a !== e) throw new Error(`${label ? label + ': ' : ''}expected ${e}, got ${a}`);
  }

  function assert(condition, label) {
    if (!condition) throw new Error(label || 'assertion failed');
  }

  let clock = 1000;
  const tick = () => (clock += 1000);
  let seq = 0;
  const nextId = () => 'id' + (seq += 1);

  function book(store, name, parentId = null) {
    const result = N.createNotebook(store, name, parentId, { id: nextId(), now: tick() });
    if (result.error) throw new Error(result.error);
    return result;
  }

  function note(store, title, extra = {}) {
    return N.createNote(store, { title, id: nextId(), now: tick(), ...extra });
  }

  // ---------------------------------------------------------------- 복사용 글

  test('blocksToText: 목록 표시를 살리고 블록 사이를 띄운다', () => {
    const blocks = [
      J.createBlock('h2', '회의'),
      J.createBlock('bullet', '가\n나'),
      J.createBlock('bullet', '다'),
      J.createBlock('todo', '확인', { checked: true }),
      J.createBlock('number', '하나'),
      J.createBlock('number', '둘'),
      J.createBlock('quote', '인용'),
      J.createBlock('divider'),
      J.createBlock('text', '본문'),
      J.createBlock('text', ''),
    ];
    assertEqual(J.blocksToText(blocks), '회의\n\n• 가\n  나\n• 다\n☑ 확인\n1. 하나\n2. 둘\n\n│ 인용\n\n────────\n\n본문');
  });

  test('blocksToText: 빈 페이지는 빈 글', () => {
    assertEqual(J.blocksToText([J.createBlock('text', '')]), '');
    assertEqual(J.blocksToText([]), '');
  });

  // ---------------------------------------------------------------- 노트북

  test('노트북: 이름 넣어 만들기 · 2단계까지 · 같은 자리 같은 이름 막기', () => {
    let store = N.emptyStore();
    const top = book(store, '  고객사  ');
    store = top.store;
    assertEqual(top.notebook.name, '고객사', '앞뒤 공백 정리');
    const child = book(store, 'A사', top.notebook.id);
    store = child.store;
    assertEqual(N.notebookPath(store, child.notebook.id), '고객사 / A사');
    assert(N.createNotebook(store, '', null).error, '빈 이름');
    assert(N.createNotebook(store, '고객사', null).error.includes('이미'), '같은 이름');
    assert(!N.createNotebook(store, '고객사', top.notebook.id).error, '다른 자리면 같은 이름 가능');
    assert(N.createNotebook(store, '3단계', child.notebook.id).error.includes('2단계'), '3단계 막기');
    assertEqual(N.notebookTree(store).map((t) => [t.book.name, t.children.map((c) => c.name)]), [['고객사', ['A사']]]);
  });

  test('노트북 이름 바꾸기', () => {
    let store = book(N.emptyStore(), '협력사').store;
    const id = Object.keys(store.notebooks)[0];
    store = book(store, '회의').store;
    assert(N.renameNotebook(store, id, '회의').error, '겹치는 이름');
    store = N.renameNotebook(store, id, '협력사 품질').store;
    assertEqual(store.notebooks[id].name, '협력사 품질');
  });

  test('노트북 삭제: 하위도 지우고 노트는 노트북 없음으로 옮긴다', () => {
    let store = N.emptyStore();
    const top = book(store, '고객사');
    store = top.store;
    const child = book(store, 'A사', top.notebook.id);
    store = child.store;
    const a = note(store, '노트1', { notebookId: child.notebook.id });
    store = a.store;
    const b = note(store, '노트2', { notebookId: top.notebook.id });
    store = b.store;
    const result = N.deleteNotebook(store, top.notebook.id, tick());
    assertEqual([result.removedBooks, result.movedNotes], [2, 2]);
    assertEqual(Object.keys(result.store.notebooks), []);
    assertEqual(Object.keys(result.store.notes).length, 2, '노트는 그대로');
    assert(Object.values(result.store.notes).every((n) => n.notebookId === null), '노트북 없음');
  });

  // ---------------------------------------------------------------- 노트

  test('노트 만들기: 이름 · 노트북 · 태그 · 빈 본문 블록 하나', () => {
    let store = book(N.emptyStore(), '회의').store;
    const bookId = Object.keys(store.notebooks)[0];
    const made = note(store, '  12월 품질회의 ', { notebookId: bookId, tags: '#회의, 품질 #회의' });
    assertEqual(made.note.title, '12월 품질회의');
    assertEqual(made.note.notebookId, bookId);
    assertEqual(made.note.tags, ['회의', '품질']);
    assertEqual(made.note.blocks.length, 1);
    assertEqual(N.displayTitle(note(N.emptyStore(), '').note), '제목 없음');
    assertEqual(note(N.emptyStore(), 'x', { notebookId: '없는노트북' }).note.notebookId, null, '없는 노트북');
  });

  test('노트 고치기: 바뀐 것만 반영하고 시각을 바꾼다', () => {
    let store = note(N.emptyStore(), '제목').store;
    const id = Object.keys(store.notes)[0];
    assert(N.updateNote(store, id, { title: '제목' }, tick()) === store, '같으면 그대로');
    store = N.updateNote(store, id, { title: '새 제목', pinned: true, tags: ['A'], blocks: [J.createBlock('text', '본문')] }, 9999);
    const n = store.notes[id];
    assertEqual([n.title, n.pinned, n.tags, n.blocks[0].text, n.updatedAt], ['새 제목', true, ['A'], '본문', 9999]);
    store = N.updateNote(store, id, { blocks: [] }, tick());
    assertEqual(store.notes[id].blocks.length, 1, '본문은 최소 한 블록');
    assert(N.deleteNote(store, id).notes[id] === undefined, '삭제');
  });

  test('목록: 고정 먼저 · 최근 수정순 · 필터(노트북은 하위 포함) · 태그 · 검색', () => {
    let store = N.emptyStore();
    const top = book(store, '고객사');
    store = top.store;
    const child = book(store, 'A사', top.notebook.id);
    store = child.store;
    const n1 = note(store, '첫 노트', { notebookId: child.notebook.id, tags: ['부적합'] });
    store = n1.store;
    const n2 = note(store, '둘째 노트', { notebookId: top.notebook.id });
    store = n2.store;
    const n3 = note(store, '셋째 노트');
    store = n3.store;
    store = N.updateNote(store, n1.note.id, { pinned: true, blocks: [J.createBlock('text', '도금 불량 회의')] }, tick());
    const titles = (opts) => N.listNotes(store, opts).map((n) => n.title);
    assertEqual(titles(), ['첫 노트', '셋째 노트', '둘째 노트'], '고정 먼저, 최근순');
    assertEqual(titles({ filter: top.notebook.id }), ['첫 노트', '둘째 노트'], '하위 노트북 포함');
    assertEqual(titles({ filter: child.notebook.id }), ['첫 노트']);
    assertEqual(titles({ filter: N.FILTER_NONE }), ['셋째 노트']);
    assertEqual(titles({ filter: N.FILTER_PINNED }), ['첫 노트']);
    assertEqual(titles({ tag: '부적합' }), ['첫 노트']);
    assertEqual(titles({ query: '도금 회의' }), ['첫 노트'], '본문 AND 검색');
    assertEqual(titles({ query: 'a사' }), ['첫 노트'], '노트북 이름도 검색');
    assertEqual(titles({ query: '없는말' }), []);
    const c = N.counts(store);
    assertEqual([c.all, c.pinned, c.none, c[top.notebook.id], c[child.notebook.id]], [3, 1, 1, 2, 1]);
    assertEqual(N.allTags(store), [{ tag: '부적합', count: 1 }]);
  });

  test('노트 복사용 글: 제목 + 본문', () => {
    let made = note(N.emptyStore(), '회의 메모');
    const n = { ...made.note, blocks: [J.createBlock('bullet', '안건 1'), J.createBlock('bullet', '안건 2')] };
    assertEqual(N.noteToText(n), '회의 메모\n\n• 안건 1\n• 안건 2');
    assertEqual(N.noteToText(made.note), '회의 메모', '빈 본문');
  });

  test('저장소 정리: 깨진 값 · 3단계 노트북 · 없는 노트북을 가리키는 노트', () => {
    const store = N.sanitizeStore({
      notebooks: {
        a: { name: '상위' },
        b: { name: '하위', parentId: 'a' },
        c: { name: '손자', parentId: 'b' },
        d: { name: '' },
      },
      notes: {
        n1: { title: '노트', notebookId: 'zzz', blocks: 'x', tags: '#a' },
        n2: null,
      },
    });
    assertEqual(Object.keys(store.notebooks).sort(), ['a', 'b', 'c']);
    assertEqual(store.notebooks.c.parentId, null, '3단계는 최상위로');
    assertEqual(store.notes.n1.notebookId, null);
    assertEqual(store.notes.n1.blocks.length, 1);
    assertEqual(store.notes.n1.tags, ['a']);
    assertEqual(Object.keys(store.notes), ['n1']);
    assertEqual(N.sanitizeStore('깨짐'), N.emptyStore());
  });

  // ---------------------------------------------------------------- 동기화 · 백업

  test('동기화: 노트·노트북이 항목 하나씩 오가고 반영된다', () => {
    let store = book(N.emptyStore(), '회의').store;
    const bookId = Object.keys(store.notebooks)[0];
    store = note(store, '메모', { notebookId: bookId }).store;
    const noteId = Object.keys(store.notes)[0];
    const raws = { todos: '[]', meetings: '[]', journal: null, notes: JSON.stringify(store) };
    const items = S.itemsFromRaws(raws);
    assert(items.has('note:' + noteId) && items.has('notebook:' + bookId), '항목으로 나뉨');
    const empty = { todos: '[]', meetings: '[]', journal: null, notes: null };
    const applied = S.applyChanges(empty, [
      { key: 'notebook:' + bookId, data: items.get('notebook:' + bookId) },
      { key: 'note:' + noteId, data: items.get('note:' + noteId) },
    ]);
    assertEqual(applied.changed, ['notes']);
    const back = N.sanitizeStore(JSON.parse(applied.raws.notes));
    assertEqual(back.notes[noteId].title, '메모');
    assertEqual(back.notes[noteId].notebookId, bookId);
    const removed = S.applyChanges(applied.raws, [{ key: 'note:' + noteId, data: null }]);
    assertEqual(Object.keys(JSON.parse(removed.raws.notes).notes), [], '지움');
  });

  test('한꺼번에 지우기 확인: 노트도 센다', () => {
    const base = { 'note:a': 'h', 'note:b': 'h', 'notebook:x': 'h' };
    const found = S.massDeletion(base, [{ key: 'note:a', data: null }, { key: 'note:b', data: null }, { key: 'notebook:x', data: null }]);
    assert(found.risky, '전부 지움');
    assertEqual(S.deletionText(found.counts), '노트 2건 · 노트북 1개');
  });

  test('전체 백업: 노트가 담기고, 노트 없는 예전 백업도 읽힌다', () => {
    const store = note(N.emptyStore(), '백업 노트').store;
    const raws = { todos: '[]', meetings: '[]', journal: null, notes: JSON.stringify(store) };
    const backup = B.buildBackup(raws, 0);
    assertEqual(Object.values(backup.notes.notes)[0].title, '백업 노트');
    const parsed = B.parseBackup(JSON.stringify(backup), { notes: N.sanitizeStore });
    const plan = B.planMerge({ todos: '[]', meetings: '[]', journal: null, notes: null }, parsed.raws);
    assertEqual(plan.counts.notes, { added: 1, replaced: 0 });
    assert(B.describe(plan.counts).includes('노트: 1건 추가'), '설명');
    const old = B.parseBackup(JSON.stringify({ app: 'todo-app', version: 1, todos: [], meetings: [], journal: null }));
    assertEqual(old.raws.notes, null, '예전 백업');
  });

  // ---------------------------------------------------------------- 예전 일기 → 노트 · 찾기

  const journalStore = () =>
    J.sanitizeStore({
      entries: {
        '2026-12-17': { blocks: [{ type: 'text', text: '도금 불량 대응 회의' }], tags: ['#부적합', '고객사', '부적합'] },
        '2026-12-18': { blocks: [{ type: 'h2', text: '계획' }, { type: 'todo', text: '샘플 재측정', todoId: 't1', dueDate: '2026-12-20' }], tags: ['고객사'] },
        '2026-12-16': { blocks: [{ type: 'text', text: '평범한 날' }] },
      },
    });

  test('양식: 기본 네 가지로 새 노트, 제목은 날짜와 요일', () => {
    const store = N.emptyStore();
    assertEqual(N.templateList(store).basic.map((t) => t.name), ['일간회의', '주간회의', '업체회의', '부적합 보고']);
    for (const { key, name } of N.templateList(store).basic) {
      const form = N.fromTemplate(store, key, '', '2026-12-24');
      assertEqual(form.title, `2026-12-24 (목) ${name}`);
      assert(form.blocks.length > 5 && form.blocks.some((b) => b.type === 'todo'), name);
    }
    assertEqual(N.fromTemplate(store, 'basic:daily', ' 내 제목 ', '2026-12-24').title, '내 제목');
    assertEqual([N.fromTemplate(store, '', '', '2026-12-24'), N.fromTemplate(store, 'note:없음', '', '2026-12-24')], [null, null]);
  });

  test('양식: 내 노트를 양식으로 — 체크와 할 일 연결은 뺀다', () => {
    const made = N.createNote(N.emptyStore(), { title: '점검표', tags: ['설비'], blocks: [J.createBlock('todo', '전원', { checked: true, todoId: 't1' })], now: 10 });
    const id = made.note.id;
    assertEqual(N.templateList(made.store).mine, []);
    const store = N.sanitizeStore(JSON.parse(JSON.stringify(N.updateNote(made.store, id, { template: true }, 20))));
    assertEqual([store.notes[id].template, store.notes[id].updatedAt], [true, 10]);
    assertEqual(N.templateList(store).mine, [{ key: 'note:' + id, name: '점검표' }]);
    const form = N.fromTemplate(store, 'note:' + id, '', '2026-12-24');
    const [b] = form.blocks;
    assertEqual([form.title, form.tags, b.text, b.checked, b.todoId], ['2026-12-24 (목) 점검표', ['설비'], '전원', false, null]);
    assert(b.id !== store.notes[id].blocks[0].id, '새 블록 id');
    assert(!('template' in N.updateNote(store, id, { template: false }).notes[id]), '빼면 칸도 없어진다');
  });

  test('잠금: 고치기·지우기를 막고, 고정·잠금 풀기는 된다', () => {
    const { store: s0, note } = N.createNote(N.emptyStore(), { title: '중요', blocks: [J.createBlock('text', '본문')], now: 10 });
    assert(!('locked' in N.sanitizeStore(s0).notes[note.id]), '잠그지 않으면 칸이 없다(동기화 해시 유지)');
    const locked = N.updateNote(s0, note.id, { locked: true }, 20);
    assertEqual([locked.notes[note.id].locked, locked.notes[note.id].updatedAt], [true, 10]);
    assertEqual(N.sanitizeStore(JSON.parse(JSON.stringify(locked))).notes[note.id].locked, true, '저장 뒤에도');
    assert(N.updateNote(locked, note.id, { title: 'x', tags: ['y'], blocks: [] }) === locked, '고치기 막음');
    assert(N.deleteNote(locked, note.id) === locked, '지우기 막음');
    assertEqual(N.updateNote(locked, note.id, { pinned: true }).notes[note.id].pinned, true);
    const open = N.updateNote(locked, note.id, { locked: false });
    assert(!('locked' in open.notes[note.id]), '풀면 칸도 없어진다');
    assertEqual(Object.keys(N.deleteNote(open, note.id).notes), []);
  });

  test('예전 일기 → 노트: 내용 있는 날만, 원본 그대로, 다시 눌러도 두 벌이 안 된다', () => {
    const journal = journalStore();
    journal.entries['2026-12-15'] = J.sanitizeStore({ entries: { '2026-12-15': { blocks: [{ type: 'h2', text: '계획' }] } } }).entries['2026-12-15'];
    const before = JSON.stringify(journal);
    const start = N.emptyStore();
    assertEqual(N.pendingJournals(start, journal), ['2026-12-16', '2026-12-17', '2026-12-18'], '제목뿐인 날은 제외');
    const { store, moved } = N.moveJournals(start, journal, 5);
    assertEqual(moved, 3);
    assertEqual(JSON.stringify(journal), before, '원본 그대로');
    const made = store.notes['journal-2026-12-18'];
    assertEqual([made.title, made.tags, made.journalDate], ['2026년 12월 18일 (금) 일기', ['고객사'], '2026-12-18']);
    assertEqual(N.notebookPath(store, made.notebookId), '예전 일기');
    const todo = made.blocks.find((b) => b.type === 'todo');
    assertEqual([todo.text, todo.todoId, todo.dueDate], ['샘플 재측정', null, null], '할 일 연결 없음');
    const again = N.moveJournals(store, journal);
    assert(again.moved === 0 && again.store === store, '다시 눌러도 그대로');
    // 같은 이름의 노트북이 이미 있으면 거기에
    const own = book(N.emptyStore(), '예전 일기').store;
    const put = N.moveJournals(own, journal).store;
    assertEqual(Object.keys(put.notebooks), Object.keys(own.notebooks));
    assertEqual(put.notes['journal-2026-12-18'].notebookId, Object.keys(own.notebooks)[0]);
  });

  test('옛 일기 날짜(journalDate): 고치기 · 지우기 · 잘못된 날짜는 없음', () => {
    let store = note(N.emptyStore(), '메모').store;
    const id = Object.keys(store.notes)[0];
    assertEqual(store.notes[id].journalDate, null);
    store = N.updateNote(store, id, { journalDate: '2026-12-18' }, tick());
    assertEqual(store.notes[id].journalDate, '2026-12-18');
    store = N.updateNote(store, id, { journalDate: '이상한값' }, tick());
    assertEqual(store.notes[id].journalDate, null);
    assertEqual(N.sanitizeStore({ notes: { a: { title: 'x', journalDate: '2026-02-30' } } }).notes.a.journalDate, null, '없는 날짜');
  });

  test('찾기: 맞는 블록 · 제목만 맞으면 블록 없음', () => {
    let store = note(N.emptyStore(), '도금 협력사', { tags: ['부적합'] }).store;
    const id = Object.keys(store.notes)[0];
    store = N.updateNote(store, id, { blocks: [J.createBlock('text', '두께 측정'), J.createBlock('text', '도금 재작업')] }, tick());
    const hits = N.searchNotes(store, ['도금']);
    assertEqual(hits.length, 1);
    assertEqual(hits[0].blocks.map((b) => b.text), ['도금 재작업']);
    assertEqual(N.searchNotes(store, ['협력사'])[0].blocks, [], '제목만 맞음');
    assertEqual(N.searchNotes(store, ['도금', '없는말']), []);
    assertEqual(N.searchNotes(store, []), []);
  });

  // ---------------------------------------------------------------- 업노트 보내기 · 연결

  const UP = window.UpnoteCore;
  const APP = 'https://yeowjun-svg.github.io/todo/index.html#/notes/n1';
  const parseUpnote = (url) => new URL(url.replace('upnote://', 'http://upnote.test/'));

  test('업노트: 날짜는 관련 일기, 없으면 오늘 · 제목 형식 채우기', () => {
    assertEqual(UP.sendDate({ journalDate: '2026-12-17' }, '2026-12-21'), '2026-12-17');
    assertEqual(UP.sendDate({ journalDate: null }, '2026-12-21'), '2026-12-21');
    assertEqual(UP.formatTitle('{날짜} ({요일}) 일간회의', '2026-12-21'), '2026-12-21 (월) 일간회의');
    assertEqual(UP.formatTitle('{요일}요일 회의 {날짜}', '2026-12-20'), '일요일 회의 2026-12-20');
    assertEqual(UP.cleanSettings(null), { notebook: '장비사업부 일간회의', titleFormat: '{날짜} ({요일}) 일간회의' });
    assertEqual(UP.cleanSettings({ notebook: '  품질회의 ', titleFormat: '' }).notebook, '품질회의');
  });

  test('업노트: 보내기 주소 — 노트북 · 날짜 제목 · 마크다운 본문 + #태그 · 돌아올 주소', () => {
    const n = { id: 'n1', tags: ['부적합', '고객사'], blocks: [J.createBlock('h1', '안건'), J.createBlock('todo', '샘플 재측정', { checked: true }), J.createBlock('text', '')] };
    const plan = UP.buildSend(n, { date: '2026-12-21', notebook: '장비사업부 일간회의', titleFormat: '{날짜} ({요일}) 일간회의', appUrl: APP });
    const q = parseUpnote(plan.url);
    assert(plan.url.startsWith('upnote://x-callback-url/note/new?'), '새 노트 주소');
    assertEqual(q.searchParams.get('title'), '2026-12-21 (월) 일간회의');
    assertEqual(q.searchParams.get('notebook'), '장비사업부 일간회의');
    assertEqual(q.searchParams.get('markdown'), 'true');
    assertEqual(q.searchParams.get('text'), '## 안건\n\n- [x] 샘플 재측정\n\n#부적합 #고객사', '본문');
    assertEqual(q.searchParams.get('x-success'), 'https://yeowjun-svg.github.io/todo/index.html?upnote-return=n1');
    assertEqual(q.searchParams.get('x-cancel'), 'https://yeowjun-svg.github.io/todo/index.html?upnote-return=n1&upnote-result=cancel');
    assertEqual(plan.clipboard, null, '짧으면 클립보드 없음');
  });

  test('업노트: 주소가 길면 본문은 클립보드로, 업노트에는 붙여넣기 안내', () => {
    const long = Array.from({ length: 120 }, (_, i) => J.createBlock('bullet', `${i}번째 회의 내용입니다 도금 두께 측정 결과`));
    const plan = UP.buildSend({ id: 'n1', tags: [], blocks: long }, { date: '2026-12-21', notebook: '장비사업부 일간회의', titleFormat: '{날짜}', appUrl: APP });
    assert(plan.clipboard && plan.clipboard.includes('119번째'), '본문 전체가 클립보드로');
    assert(plan.url.length <= UP.MAX_URL, '주소는 한도 안');
    assertEqual(parseUpnote(plan.url).searchParams.get('text'), UP.PASTE_NOTE);
    assertEqual(parseUpnote(plan.url).searchParams.get('title'), '2026-12-21', '제목은 그대로');
  });

  test('업노트: 링크에서 노트 id 꺼내기 · 열기 주소', () => {
    const id = '01a2963c-f47a-746e-9bf5-2c22c3355672';
    assertEqual(UP.parseLink('upnote://x-callback-url/openNote?noteId=' + id), id);
    assertEqual(UP.parseLink('  ' + id + ' '), id, 'id만');
    assertEqual(UP.parseLink('https://example.com/?x=1'), null);
    assertEqual(UP.parseLink('upnote://x-callback-url/openNote?noteId=<script>'), null, '이상한 값');
    assertEqual(UP.parseLink(''), null);
    assertEqual(UP.openUrl(id), 'upnote://x-callback-url/openNote?noteId=' + id);
  });

  test('업노트: 돌아온 주소 읽기 (성공 · 취소)', () => {
    assertEqual(UP.parseReturn('?upnote-return=n1&noteId=01a29799-ea02-739c-8af7-760d3566267f'),
      { noteId: 'n1', upnoteId: '01a29799-ea02-739c-8af7-760d3566267f', result: 'success' });
    assertEqual(UP.parseReturn('?upnote-return=n1&upnote-result=cancel'), { noteId: 'n1', upnoteId: null, result: 'cancel' });
    assertEqual(UP.parseReturn('?x=1'), null);
  });

  test('노트: 업노트 연결 칸 저장·정리', () => {
    let store = note(N.emptyStore(), '회의').store;
    const id = Object.keys(store.notes)[0];
    assertEqual([store.notes[id].upnoteId, store.notes[id].upnoteSentAt], [null, null]);
    store = N.updateNote(store, id, { upnoteId: '01a29799-ea02-739c-8af7-760d3566267f', upnoteSentAt: 77 }, tick());
    assertEqual([store.notes[id].upnoteId, store.notes[id].upnoteSentAt], ['01a29799-ea02-739c-8af7-760d3566267f', 77]);
    assertEqual(N.updateNote(store, id, { upnoteId: 'bad id!' }, tick()).notes[id].upnoteId, null, '이상한 id는 버림');
    assertEqual(N.sanitizeStore({ notes: { a: { title: 'x', upnoteId: 'javascript:alert(1)' } } }).notes.a.upnoteId, null);
  });

  // ---------------------------------------------------------------- 업노트에서 가져오기

  const kinds = (list) => list.map((b) => b.type + (b.type === 'todo' ? (b.checked ? '+' : '-') : '') + ':' + b.text);

  test('가져오기: 줄 → 블록 (제목 · 목록 · 번호 · 체크 · 인용 · 구분선)', () => {
    const text = ['# 큰 제목', '### 작은 제목', '- 목록', '• 점 목록', '3. 셋째', '- [ ] 할 일', '- [x] 끝낸 일', '☑ 끝남', '[] 빈 칸',
      '> 인용', '> 💡 알림', '---', '   본문 줄  '].join('\n');
    assertEqual(kinds(UP.textToBlocks(text).blocks), [
      'h1:큰 제목', 'h2:작은 제목', 'bullet:목록', 'bullet:점 목록', 'number:셋째', 'todo-:할 일', 'todo+:끝낸 일', 'todo+:끝남', 'todo-:빈 칸',
      'quote:인용', 'callout:알림', 'divider:', 'text:본문 줄',
    ]);
  });

  test('가져오기: 빈 줄 건너뛰기 · 첫 줄이 제목이면 빼기 · 끝의 #태그 줄은 태그로', () => {
    const r = UP.textToBlocks('\n2026-12-21 (월) 일간회의\n\n본문\n\n- 항목\n\n#부적합 #고객사\n', { title: '2026-12-21 (월) 일간회의' });
    assertEqual(kinds(r.blocks), ['text:본문', 'bullet:항목']);
    assertEqual(r.tags, ['부적합', '고객사']);
    assertEqual(r.counts, { blocks: 2, list: 1, todo: 0 });
    assertEqual(kinds(UP.textToBlocks('# 안건 정리').blocks), ['h1:안건 정리'], '# 뒤에 띄어쓰기면 제목(태그 아님)');
  });

  test('가져오기: 보낸 그대로 다시 가져오면 같은 블록 (왕복)', () => {
    const sent = { id: 'n1', tags: ['부적합'], blocks: [
      J.createBlock('h1', '안건'), J.createBlock('bullet', '첫째'), J.createBlock('number', '하나'), J.createBlock('number', '둘'),
      J.createBlock('todo', '재측정', { checked: true }), J.createBlock('todo', '통보'), J.createBlock('quote', '인용'), J.createBlock('text', '마지막'),
    ] };
    const body = parseUpnote(UP.buildSend(sent, { date: '2026-12-21', notebook: 'x', titleFormat: '{날짜}', appUrl: APP }).url).searchParams.get('text');
    const back = UP.textToBlocks(body);
    assertEqual(kinds(back.blocks), kinds(sent.blocks));
    assertEqual(back.tags, ['부적합']);
  });

  test('가져오기: 서식 있는 복사(HTML) → 목록 · 번호 · 체크 살리기', () => {
    const html = '<h2>안건</h2><p>본문 문장</p><ul><li>점 하나</li><li>점 둘</li></ul><ol><li>번호 하나</li><li>번호 둘</li></ol>' +
      '<ul data-type="taskList"><li data-checked="true"><label><input type="checkbox" checked></label><div><p>끝낸 일</p></div></li>' +
      '<li data-checked="false"><label><input type="checkbox"></label><div><p>남은 일</p></div></li></ul><blockquote>인용</blockquote><hr>';
    const text = UP.htmlToText(html);
    assertEqual(text, '## 안건\n본문 문장\n- 점 하나\n- 점 둘\n1. 번호 하나\n2. 번호 둘\n- [x] 끝낸 일\n- [ ] 남은 일\n> 인용\n---');
    assertEqual(kinds(UP.textToBlocks(text).blocks), ['h1:안건', 'text:본문 문장', 'bullet:점 하나', 'bullet:점 둘', 'number:번호 하나', 'number:번호 둘', 'todo+:끝낸 일', 'todo-:남은 일', 'quote:인용', 'divider:']);
    assertEqual(UP.htmlToText(''), null);
  });

  // ---------------------------------------------------------------- 업노트식 기능

  test('글 서식: 조각을 이으면 원래 글과 같고, 표시를 빼면 읽기 좋은 글', () => {
    const join = (nodes) => nodes.map((n) => (n.children ? n.open + join(n.children) + n.close : n.text)).join('');
    const cases = [
      ['**납기** 지연', '납기 지연'], ['*강조*는 ~~취소~~ ==중요==', '강조는 취소 중요'], ['`a*b*c` 그대로', 'a*b*c 그대로'],
      ['***둘 다***', '둘 다'], ['**굵고 *기운* 글**', '굵고 기운 글'], ['[[[A사] 회의]] 참고', '[A사] 회의 참고'], ['[[회의[A]]]', '회의[A]'],
      ['3*4*5 = 60, 네~~ 알겠~~ a == b == c', null], ['** 띄움 **', null], ['https://a.com/x?y=1. 끝', null], ['****', null], ['', null],
    ];
    for (const [text, expected] of cases) {
      assertEqual(join(J.parseInline(text)), text, '왕복');
      assertEqual(J.plain(text), expected === null ? text : expected);
    }
    assertEqual(J.parseInline('보기 https://a.com/x.').map((n) => n.text), ['보기 ', 'https://a.com/x', '.']);
  });

  test('글 서식: 넣고 빼기', () => {
    const on = J.toggleMark('납기 지연 건', 0, 3, 'bold');
    assertEqual(on, { text: '**납기** 지연 건', start: 2, end: 4 });
    assertEqual(J.toggleMark(on.text, on.start, on.end, 'bold'), { text: '납기 지연 건', start: 0, end: 2 });
    assertEqual(J.toggleMark(on.text, 0, 6, 'bold').text, '납기 지연 건', '표시까지 고름');
    const both = J.toggleMark(on.text, 2, 4, 'italic');
    assertEqual(both.text, '***납기*** 지연 건');
    assertEqual(J.toggleMark(both.text, both.start, both.end, 'bold').text, '*납기* 지연 건');
    assertEqual(J.toggleMark('가\n나', 0, 3, 'mark').text, '==가==\n==나==', '줄마다');
    assertEqual(J.toggleMark('가 나', 1, 2, 'bold'), null, '빈칸만');
  });

  test('표 · 코드: 저장해도 남고, 글 · 마크다운으로 바뀐다', () => {
    const table = J.createBlock('table', '품명\t수량\n펌프\t3|4');
    const code = J.createBlock('code', 'a **b**\n  c');
    const [t2, c2] = J.sanitizeBlocks(JSON.parse(JSON.stringify([table, code])));
    assertEqual([t2.type, t2.table, c2.type, c2.code], ['text', true, 'text', true], '예전 버전에서도 글이 남는 종류');
    assertEqual(J.blocksToText([table, code]), '품명\t수량\n펌프\t3|4\n\na **b**\n  c');
    const md = J.blocksToMarkdown([table, code]);
    assertEqual(md, '| 품명 | 수량 |\n| --- | --- |\n| 펌프 | 3\\|4 |\n\n```\na **b**\n  c\n```');
    assertEqual(UP.textToBlocks(md).blocks.map((b) => [J.kindOf(b), b.text]), [['table', table.text], ['code', code.text]], '왕복');
    assertEqual(J.convertBlock(table, 'text').text, '품명 | 수량\n펌프 | 3|4');
    assertEqual(J.tableRows(J.convertBlock(J.createBlock('text'), 'table').text).map((r) => r.length), [3, 3, 3]);
    assertEqual(J.pastedTables('a\tb\r\nc\td\r\n'), ['a\tb\nc\td'], '엑셀');
    assertEqual([J.pastedTables('a\tb'), J.pastedTables('a\nb'), J.pastedTables('a\tb\nc')], [null, null, null]);
    const big = Array.from({ length: 900 }, (_, i) => `품목${i}\t${i}`).join('\n');
    const parts = J.pastedTables(big);
    assert(parts.length > 1 && parts.join('\n') === big && parts.every((p) => p.length <= J.MAX_BLOCK_TEXT), '큰 표는 나눈다');
    assertEqual(J.linesToBlocks(['# 제목', '```', 'x', '- y', '```', '- z']).map(J.kindOf), ['h1', 'code', 'bullet']);
  });

  test('가져오기: 표 · 굵게 · 형광펜 · 코드를 살린다', () => {
    const text = UP.htmlToText('<p>납기 <b>지연 </b>건<br>다음 <mark>확인</mark></p><table><tr><th>품명</th><th>수량</th></tr><tr><td>펌프</td><td>3</td></tr></table><pre>a\n  b</pre>');
    assertEqual(UP.textToBlocks(text).blocks.map((b) => [J.kindOf(b), b.text]),
      [['text', '납기 **지연** 건'], ['text', '다음 ==확인=='], ['table', '품명\t수량\n펌프\t3'], ['code', 'a\n  b']]);
  });

  function made(store, title, text, now) {
    return N.createNote(store, { id: title, title, blocks: [{ type: 'text', text }], now }).store;
  }

  test('노트 링크: 찾기 · 역링크 · 제목을 바꾸면 링크도', () => {
    let store = made(made(made(N.emptyStore(), '업체 회의', '', 1), '메모', '[[업체 회의]] 참고', 2), '코드', '', 3);
    store.notes['코드'].blocks = [J.createBlock('code', '[[업체 회의]]')];
    assertEqual(N.backlinks(store, '업체 회의').map((n) => n.id), ['메모']);
    assertEqual(N.suggestLinks(store, '회의', '메모').map((n) => n.id), ['업체 회의']);
    store = N.updateNote(store, '업체 회의', { title: 'A사 회의' }, 9);
    const { store: next, changed } = N.renameLinks(store, '업체 회의', '업체 회의');
    assertEqual([changed, next.notes['메모'].blocks[0].text, next.notes['메모'].updatedAt], [1, '[[A사 회의]] 참고', 2]);
    assertEqual(next.notes['코드'].blocks[0].text, '[[업체 회의]]', '코드는 그대로');
    assertEqual(N.renameLinks(made(store, '업체 회의2', '', 4), '업체 회의', '업체 회의2').changed, 0, '같은 제목의 다른 노트가 있으면 두기');
  });

  test('휴지통: 목록·검색·태그에서 빠지고, 되살리기 · 비우기', () => {
    let store = made(made(N.emptyStore(), '가', '펌프', 1), '나', '펌프', 2);
    store = N.updateNote(store, '가', { tags: ['T'] }, 3);
    const before = store.notes['가'];
    store = N.trashNote(store, '가', 50);
    assertEqual([N.listNotes(store).length, N.searchNotes(store, ['펌프']).length, N.allTags(store).length], [1, 1, 0]);
    assertEqual([N.counts(store)[N.FILTER_ALL], N.counts(store)[N.FILTER_TRASH]], [1, 1]);
    assertEqual(N.listNotes(store, { filter: N.FILTER_TRASH }).map((n) => n.id), ['가']);
    assertEqual(N.sanitizeStore(JSON.parse(JSON.stringify(store))).notes['가'].deletedAt, 50, '저장');
    assertEqual(N.restoreNote(store, '가').notes['가'], before);
    assertEqual(Object.keys(N.emptyTrash(store).notes), ['나']);
    const locked = N.updateNote(store, '나', { locked: true });
    assert(N.trashNote(locked, '나') === locked, '잠긴 노트');
  });

  test('정렬 · 사본 · 목차 · 글자 수 · 마크다운 파일', () => {
    const store = made(made(N.emptyStore(), '나10', 'x', 5), '나9', 'y', 1);
    const ids = (sort) => N.listNotes(store, { sort }).map((n) => n.id);
    assertEqual([ids('updated'), ids('created'), ids('title')], [['나10', '나9'], ['나10', '나9'], ['나9', '나10']]);
    const copy = N.duplicateNote(store, '나10', { id: 'c', now: 7 }).note;
    assertEqual([copy.title, copy.blocks[0].text, copy.blocks[0].id !== store.notes['나10'].blocks[0].id], ['나10 (사본)', 'x', true]);
    const blocks = [J.createBlock('h1', '**안건**'), J.createBlock('text', '가 나다'), J.createBlock('h2', '')];
    assertEqual(J.outline(blocks).map((o) => [o.level, o.text]), [[1, '안건']]);
    assertEqual(J.stats(blocks), { chars: 5, words: 3 });
    assertEqual(N.noteToMarkdown({ title: '회의', tags: ['A'], blocks: [J.createBlock('bullet', '점')] }), '# 회의\n\n- 점\n\n#A\n');
  });

  // ---------------------------------------------------------------- 결과 표시

  const failed = results.filter((r) => !r.ok);
  const summaryEl = document.getElementById('summary');
  summaryEl.textContent = failed.length
    ? `실패 ${failed.length}건 / 전체 ${results.length}건`
    : `모두 통과 (${results.length}건)`;
  summaryEl.dataset.status = failed.length ? 'fail' : 'pass';
  const list = document.getElementById('results');
  for (const r of results) {
    const li = document.createElement('li');
    li.className = r.ok ? 'pass' : 'fail';
    li.textContent = (r.ok ? '✓ ' : '✗ ') + r.name + (r.ok ? '' : ' — ' + r.message);
    list.append(li);
  }
})();
