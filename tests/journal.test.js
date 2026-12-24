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
    assertEqual(J.filterCommands('체크')[0].type, 'todo');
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

  // ---------------------------------------------------------------- 예전 일기 읽기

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

  // ---------------------------------------------------------------- 글로 바꾸기

  test('예전 일기 읽기: 내용 있는 날 구분, 깨진 데이터는 빈 저장소', () => {
    const storage = (value) => ({ getItem: () => value });
    const store = J.loadStore(storage(JSON.stringify({ version: 1, entries: {
      '2026-12-10': { blocks: [block('h2', '오늘'), block('bullet', '')] },
      '2026-12-11': { blocks: [block('h2', '오늘'), block('bullet', '회의')], tags: ['#A', 'A'] },
    } })), 'k');
    assertEqual([J.hasContent(store.entries['2026-12-10']), J.hasContent(store.entries['2026-12-11'])], [false, true]);
    assertEqual(store.entries['2026-12-11'].tags, ['A']);
    assertEqual(J.loadStore(storage('{깨짐'), 'k'), J.emptyStore());
    assertEqual(J.loadStore(null, 'k'), J.emptyStore());
  });

  test('planTitle: 줄바꿈은 공백으로, 앞뒤 공백 제거', () => {
    assertEqual(J.planTitle('  보고서\n  마무리 '), '보고서 마무리');
    assertEqual(J.planTitle(''), '');
  });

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
