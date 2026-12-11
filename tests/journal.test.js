/* JournalCore 단위 테스트 — tests/journal.html을 브라우저로 열면 실행된다. */
(function () {
  'use strict';

  const J = window.JournalCore;
  const Core = window.TodoCore;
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

  const block = (type, text = '', extra = {}) => J.createBlock(type, text, { id: extra.id || type + ':' + text, ...extra });

  // ---------------------------------------------------------------- 블록

  test('createBlock: 알 수 없는 종류는 텍스트, 할 일 전용 필드는 할 일 블록에만', () => {
    assertEqual(J.createBlock('nope', 'a', { id: 'x' }), { id: 'x', type: 'text', text: 'a', checked: false, dueDate: null, todoId: null });
    const t = J.createBlock('bullet', 'b', { id: 'y', checked: true, dueDate: '2026-12-12', todoId: 't' });
    assertEqual([t.checked, t.dueDate, t.todoId], [false, null, null]);
    const todo = J.createBlock('todo', 'c', { id: 'z', checked: true, dueDate: '2026-02-30', todoId: 't' });
    assertEqual([todo.checked, todo.dueDate, todo.todoId], [true, null, 't'], '없는 날짜는 null');
    assertEqual(J.createBlock('divider', '무시', { id: 'd' }).text, '');
  });

  test('createBlock: 줄바꿈 정규화와 길이 제한', () => {
    assertEqual(J.createBlock('text', 'a\r\nb\rc').text, 'a\nb\nc');
    assertEqual(Array.from(J.createBlock('text', '가'.repeat(J.MAX_BLOCK_TEXT + 10)).text).length, J.MAX_BLOCK_TEXT);
  });

  test('convertBlock: id·내용 유지, 할 일에서 바꾸면 연결이 사라짐', () => {
    const t = block('todo', '보고서', { checked: true, dueDate: '2026-12-12', todoId: 'x' });
    const p = J.convertBlock(t, 'text');
    assertEqual([p.id, p.type, p.text, p.todoId, p.dueDate], [t.id, 'text', '보고서', null, null]);
    assert(J.convertBlock(t, 'todo') === t, '같은 종류면 그대로');
    assert(J.convertBlock(t, 'nope') === t, '모르는 종류면 그대로');
  });

  test('detectShortcut: 줄 머리 표기', () => {
    assertEqual(J.detectShortcut('# 제목'), { type: 'h1', text: '제목' });
    assertEqual(J.detectShortcut('## '), { type: 'h2', text: '' });
    assertEqual(J.detectShortcut('### 작은'), { type: 'h3', text: '작은' });
    assertEqual(J.detectShortcut('- 항목'), { type: 'bullet', text: '항목' });
    assertEqual(J.detectShortcut('1. 첫째'), { type: 'number', text: '첫째' });
    assertEqual(J.detectShortcut('[] 계획'), { type: 'todo', text: '계획' });
    assertEqual(J.detectShortcut('[ ] 계획'), { type: 'todo', text: '계획' });
    assertEqual(J.detectShortcut('> 말'), { type: 'quote', text: '말' });
    assertEqual(J.detectShortcut('---'), { type: 'divider', text: '' });
    assertEqual(J.detectShortcut('#해시태그'), null);
    assertEqual(J.detectShortcut('그냥 글'), null);
  });

  test('typeAfterSplit: 목록은 이어 가고 나머지는 텍스트', () => {
    assertEqual(['bullet', 'number', 'todo', 'h1', 'quote', 'text'].map(J.typeAfterSplit), ['bullet', 'number', 'todo', 'text', 'text', 'text']);
  });

  test('filterCommands: 한글·영문 검색, 라벨 일치가 먼저', () => {
    assertEqual(J.filterCommands('').length, J.COMMANDS.length);
    assertEqual(J.filterCommands('제목').map((c) => c.type), ['h1', 'h2', 'h3']);
    assertEqual(J.filterCommands('할일')[0].type, 'todo');
    assertEqual(J.filterCommands('계획')[0].type, 'todo');
    assertEqual(J.filterCommands('h2')[0].type, 'h2');
    assertEqual(J.filterCommands('구분')[0].type, 'divider');
    assertEqual(J.filterCommands('없는명령'), []);
  });

  test('numberLabels: 연속된 번호 목록마다 1부터', () => {
    const blocks = [block('number', 'a'), block('number', 'b'), block('text', 'x'), block('number', 'c')];
    assertEqual(Array.from(J.numberLabels(blocks).entries()), [[0, 1], [1, 2], [3, 1]]);
  });

  test('moveBlock: 순서 바꾸기, 범위 밖이면 그대로', () => {
    const blocks = [block('text', 'a'), block('text', 'b'), block('text', 'c')];
    assertEqual(J.moveBlock(blocks, 0, 2).map((b) => b.text), ['b', 'c', 'a']);
    assertEqual(J.moveBlock(blocks, 2, 0).map((b) => b.text), ['c', 'a', 'b']);
    assert(J.moveBlock(blocks, 1, 1) === blocks);
    assert(J.moveBlock(blocks, 0, 5) === blocks);
  });

  test('blocksFromTemplate: 기본 양식은 4개 섹션, 복사본은 새 id·연결 없음', () => {
    const blocks = J.blocksFromTemplate(null);
    assertEqual(blocks.filter((b) => b.type === 'h2').map((b) => b.text), ['오늘 있었던 일', '이슈와 내 생각', '결심', '계획']);
    const template = [block('todo', '운동', { checked: true, dueDate: '2026-12-12', todoId: 't' })];
    const copy = J.blocksFromTemplate(template)[0];
    assert(copy.id !== template[0].id, '새 id');
    assertEqual([copy.text, copy.checked, copy.dueDate, copy.todoId], ['운동', false, null, null]);
  });

  test('hasContent · summary: 제목과 빈 블록은 내용이 아님', () => {
    const entry = J.createEntry('2026-12-11', [block('h2', '오늘'), block('bullet', ''), block('text', '  첫 줄\n둘째 줄')]);
    assert(J.hasContent(entry));
    assertEqual(J.summary(entry), '첫 줄');
    assert(!J.hasContent(J.createEntry('2026-12-11', [block('h2', '오늘'), block('text', '  ')])));
    assertEqual(J.summary(J.createEntry('d', [block('text', '가'.repeat(70))]), 5), '가가가가가…');
  });

  // ---------------------------------------------------------------- 저장소

  test('sanitizeStore: 잘못된 날짜·블록·빈 일기를 거르고 중복 id를 새로 만든다', () => {
    const store = J.sanitizeStore({
      entries: {
        '2026-12-11': { blocks: [{ id: 'a', type: 'text', text: 'x' }, { id: 'a', type: 'h1', text: 'y' }, { type: 'weird' }, null], createdAt: 5 },
        '2026-13-01': { blocks: [{ id: 'b', type: 'text', text: 'z' }] },
        '2026-12-10': { blocks: [] },
      },
      template: [{ id: 't', type: 'todo', text: '운동', todoId: 'x', checked: true }],
    });
    assertEqual(Object.keys(store.entries), ['2026-12-11']);
    const blocks = store.entries['2026-12-11'].blocks;
    assertEqual(blocks.map((b) => b.type), ['text', 'h1']);
    assert(blocks[1].id !== 'a', '중복 id는 새로');
    assertEqual([store.entries['2026-12-11'].createdAt, store.entries['2026-12-11'].updatedAt], [5, 0]);
    assertEqual([store.template[0].todoId, store.template[0].checked], [null, false], '양식에는 연결 없음');
    assertEqual(J.sanitizeStore('x'), J.emptyStore());
  });

  test('loadStore · saveStore: 왕복과 실패 처리', () => {
    const data = {};
    const storage = { getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
    const store = { ...J.emptyStore(), entries: { '2026-12-11': J.createEntry('2026-12-11', [block('text', '안녕')], 1) } };
    assert(J.saveStore(storage, 'k', store));
    assertEqual(J.loadStore(storage, 'k'), store);
    data.k = '{깨짐';
    assertEqual(J.loadStore(storage, 'k'), J.emptyStore());
    assert(!J.saveStore({ setItem() { throw new Error('full'); } }, 'k', store));
    assert(!J.saveStore(null, 'k', store));
  });

  // ---------------------------------------------------------------- 할 일 연동

  test('planTitle: 줄바꿈은 공백으로, 앞뒤 공백 제거', () => {
    assertEqual(J.planTitle('  보고서\n  마무리 '), '보고서 마무리');
    assertEqual(J.planTitle(''), '');
  });

  test('needsLink: 날짜와 내용이 있고 연결 전인 할 일 블록만', () => {
    assert(J.needsLink(block('todo', '보고서', { dueDate: '2026-12-12' })));
    assert(!J.needsLink(block('todo', '보고서')), '날짜 없음');
    assert(!J.needsLink(block('todo', '  ', { dueDate: '2026-12-12' })), '내용 없음');
    assert(!J.needsLink(block('todo', '보고서', { dueDate: '2026-12-12', todoId: 't' })), '이미 연결');
  });

  test('linkBlock: 할 일을 만들고 일기 날짜·마감일·체크를 넘긴다', () => {
    const b = block('todo', '보고서\n마무리', { dueDate: '2026-12-15', checked: true });
    const { todos, block: linked } = J.linkBlock([], b, '2026-12-11', 100);
    assertEqual(todos.length, 1);
    const t = todos[0];
    assertEqual([t.id, t.title, t.dueDate, t.journalDate, t.completed, t.completedAt], [linked.todoId, '보고서 마무리', '2026-12-15', '2026-12-11', true, 100]);
    const empty = block('todo', ' ');
    const same = J.linkBlock(todos, empty, '2026-12-11');
    assert(same.todos === todos && same.block === empty, '내용이 없으면 그대로');
  });

  test('pushBlocksToTodos: 제목·마감일·완료를 할 일에 반영, 빈 내용은 제목 유지', () => {
    let todos = Core.addTodo([], '원래 제목', { id: 't1', dueDate: '2026-12-12', status: 'doing' });
    todos = J.pushBlocksToTodos(todos, [block('todo', '새 제목', { todoId: 't1', dueDate: '2026-12-20' })], 5);
    assertEqual([todos[0].title, todos[0].dueDate, todos[0].doing, todos[0].completed], ['새 제목', '2026-12-20', true, false], '체크 안 됐으면 진행 중 유지');
    todos = J.pushBlocksToTodos(todos, [block('todo', '', { todoId: 't1', dueDate: null, checked: true })], 6);
    assertEqual([todos[0].title, todos[0].dueDate, todos[0].completed, todos[0].completedAt], ['새 제목', null, true, 6]);
    const same = J.pushBlocksToTodos(todos, [block('todo', '새 제목', { todoId: 't1', checked: true })]);
    assert(same === todos, '바뀐 게 없으면 그대로');
    assert(J.pushBlocksToTodos(todos, [block('todo', 'x', { todoId: 'missing' })]) === todos, '없는 할 일은 무시');
  });

  test('syncBlocksFromTodos: 할 일 → 블록, 지워진 할 일은 연결과 날짜를 끊는다', () => {
    const todos = Core.addTodo([], '수정된 제목', { id: 't1', dueDate: '2026-12-25', status: 'done' });
    const byId = new Map(todos.map((t) => [t.id, t]));
    const blocks = [
      block('todo', '옛 제목', { id: 'b1', todoId: 't1', dueDate: '2026-12-12' }),
      block('todo', '지워짐', { id: 'b2', todoId: 'gone', dueDate: '2026-12-12' }),
      block('text', '상관없음', { id: 'b3' }),
    ];
    const next = J.syncBlocksFromTodos(blocks, byId);
    assertEqual([next[0].text, next[0].dueDate, next[0].checked], ['수정된 제목', '2026-12-25', true]);
    assertEqual([next[1].todoId, next[1].dueDate, next[1].text], [null, null, '지워짐']);
    assert(next[2] === blocks[2]);
    assert(J.syncBlocksFromTodos(next, byId) === next, '맞춰진 뒤에는 그대로');
    const skipped = J.syncBlocksFromTodos(blocks, byId, new Set(['b1']));
    assert(skipped[0] === blocks[0], '입력 중인 블록은 건너뜀');
  });

  test('syncBlocksFromTodos: 공백만 다른 제목은 블록을 건드리지 않는다(입력 중 커서 보호)', () => {
    const todos = Core.addTodo([], '보고서', { id: 't1' });
    const blocks = [block('todo', '보고서 ', { todoId: 't1' })];
    assert(J.syncBlocksFromTodos(blocks, new Map(todos.map((t) => [t.id, t]))) === blocks);
  });

  test('syncStoreFromTodos: 바뀐 일기만 새로 만든다', () => {
    const a = J.createEntry('2026-12-10', [block('todo', 'A', { todoId: 'gone' })], 1);
    const b = J.createEntry('2026-12-11', [block('text', 'B')], 1);
    const store = { ...J.emptyStore(), entries: { '2026-12-10': a, '2026-12-11': b } };
    const next = J.syncStoreFromTodos(store, []);
    assert(next !== store && next.entries['2026-12-11'] === b);
    assertEqual(next.entries['2026-12-10'].blocks[0].todoId, null);
    assert(J.syncStoreFromTodos(next, []) === next);
  });

  // ---------------------------------------------------------------- 검색 · 모아 보기

  const sample = () => ({
    ...J.emptyStore(),
    entries: {
      '2026-12-10': J.createEntry('2026-12-10', [
        block('h2', '결심', { id: 'a1' }), block('callout', '일찍 자기', { id: 'a2' }),
        block('h2', '계획', { id: 'a3' }), block('todo', '보고서 쓰기', { id: 'a4' }),
      ]),
      '2026-12-11': J.createEntry('2026-12-11', [
        block('h2', '오늘 있었던 일', { id: 'b1' }), block('bullet', '회의에서 보고서 이슈', { id: 'b2' }),
        block('h2', '결심', { id: 'b3' }), block('h3', '세부', { id: 'b4' }), block('text', '운동하기', { id: 'b5' }),
        block('text', '', { id: 'b6' }), block('h2', '계획', { id: 'b7' }), block('todo', '헬스장 등록', { id: 'b8' }),
      ]),
    },
  });

  test('search: 모든 키워드가 들어 있는 일기, 최근 순, 일치한 블록', () => {
    const r = J.search(sample(), ['보고서']);
    assertEqual(r.map((x) => x.date), ['2026-12-11', '2026-12-10']);
    assertEqual(r[0].blocks.map((b) => b.id), ['b2']);
    assertEqual(J.search(sample(), ['보고서', '운동']).map((x) => x.date), ['2026-12-11'], 'AND');
    assertEqual(J.search(sample(), []), []);
  });

  test('headingNames: 많이 쓴 제목 순', () => {
    assertEqual(J.headingNames(sample()).slice(0, 2), ['결심', '계획']);
  });

  test('sectionBlocks: 다음 같은 단계 제목 전까지, 하위 제목 아래도 포함, 빈 블록 제외', () => {
    const blocks = sample().entries['2026-12-11'].blocks;
    assertEqual(J.sectionBlocks(blocks, '결심').map((b) => b.id), ['b5']);
    assertEqual(J.sectionBlocks(blocks, '계획').map((b) => b.id), ['b8']);
    assertEqual(J.sectionBlocks(blocks, '없음'), []);
  });

  test('collectSection: 날짜별로 모은다', () => {
    const r = J.collectSection(sample(), '결심');
    assertEqual(r.map((x) => [x.date, x.blocks.map((b) => b.text)]), [['2026-12-11', ['운동하기']], ['2026-12-10', ['일찍 자기']]]);
  });

  // ---------------------------------------------------------------- 내보내기 · 가져오기

  test('blocksToMarkdown: 블록 종류별 표기, 목록은 붙여 쓰기', () => {
    const md = J.blocksToMarkdown([
      block('h1', '큰'), block('text', '문단\n둘째 줄'), block('bullet', 'a'), block('bullet', 'b\nc'),
      block('number', '하나'), block('number', '둘'), block('todo', '계획', { checked: true, dueDate: '2026-12-12' }),
      block('quote', '인용\n이어서'), block('callout', '결심'), block('divider'),
    ]);
    assertEqual(md, [
      '## 큰', '', '문단\n둘째 줄', '', '- a\n- b\n  c\n1. 하나\n2. 둘\n- [x] 계획 (📅 2026-12-12)', '',
      '> 인용\n> 이어서', '', '> 💡 결심', '', '---',
    ].join('\n'));
  });

  test('storeToMarkdown: 오래된 날짜부터, 빈 블록 제외', () => {
    const md = J.storeToMarkdown(sample());
    assert(md.indexOf('2026년 12월 10일') < md.indexOf('2026년 12월 11일'), '날짜 순서');
    assert(md.includes('- [ ] 헬스장 등록'));
    assert(!/\n{3,}/.test(md), '빈 줄은 하나만');
  });

  test('buildBackup · parseBackup: 연결된 할 일만 담고 되읽는다', () => {
    const store = sample();
    store.entries['2026-12-10'].blocks[3] = block('todo', '보고서 쓰기', { id: 'a4', todoId: 't1' });
    let todos = Core.addTodo([], '보고서 쓰기', { id: 't1', journalDate: '2026-12-10' });
    todos = Core.addTodo(todos, '상관없는 일', { id: 't2' });
    const backup = J.buildBackup(store, todos, 0);
    assertEqual(backup.todos.map((t) => t.id), ['t1']);
    const parsed = J.parseBackup(JSON.stringify(backup));
    assertEqual(parsed.store, J.sanitizeStore(store));
    assertEqual(parsed.todos[0].journalDate, '2026-12-10');
  });

  test('parseBackup: 잘못된 파일은 알기 쉬운 메시지로', () => {
    let message = '';
    try { J.parseBackup('{x'); } catch (e) { message = e.message; }
    assert(message.includes('JSON'), message);
    try { J.parseBackup('{"app":"other"}'); } catch (e) { message = e.message; }
    assert(message.includes('백업 파일이 아니'), message);
  });

  test('mergeStores: 같은 날짜는 가져온 쪽으로, 양식은 있을 때만', () => {
    const current = sample();
    current.template = [block('text', '내 양식')];
    const incoming = {
      ...J.emptyStore(),
      entries: {
        '2026-12-11': J.createEntry('2026-12-11', [block('text', '바뀜')]),
        '2026-12-01': J.createEntry('2026-12-01', [block('text', '새 날')]),
      },
    };
    const { store, added, replaced } = J.mergeStores(current, incoming);
    assertEqual([added, replaced], [1, 1]);
    assertEqual(store.entries['2026-12-11'].blocks[0].text, '바뀜');
    assertEqual(Object.keys(store.entries).sort(), ['2026-12-01', '2026-12-10', '2026-12-11']);
    assertEqual(store.template[0].text, '내 양식');
  });

  test('TodoCore: journalDate 필드(추가·수정·검증)', () => {
    let todos = Core.addTodo([], 'a', { id: 'x', journalDate: '2026-12-11' });
    assertEqual(todos[0].journalDate, '2026-12-11');
    todos = Core.updateTodo(todos, 'x', { journalDate: null });
    assertEqual(todos[0].journalDate, null);
    assertEqual(Core.sanitizeTodos([{ id: 'y', title: 'b', journalDate: 'bad' }])[0].journalDate, null);
    assertEqual(Core.addTodo([], 'c').at(0).journalDate, null);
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
