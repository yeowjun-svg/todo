/* TodoCore 단위 테스트 — tests/index.html을 브라우저로 열면 실행된다. */
(function () {
  'use strict';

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

  function deepEqual(a, b) {
    if (Object.is(a, b)) return true;
    if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    return keysA.every((key) => Object.prototype.hasOwnProperty.call(b, key) && deepEqual(a[key], b[key]));
  }

  function assertEqual(actual, expected, label = '') {
    if (!deepEqual(actual, expected)) {
      throw new Error(`${label ? label + ': ' : ''}expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
  }

  function assert(condition, label) {
    if (!condition) throw new Error(label || 'assertion failed');
  }

  /** 메모리 기반 Storage 대역. failWrites면 setItem이 예외를 던진다(용량 초과 흉내). */
  function fakeStorage(initial = {}, { failWrites = false } = {}) {
    const data = { ...initial };
    return {
      data,
      getItem: (key) => (key in data ? data[key] : null),
      setItem: (key, value) => {
        if (failWrites) throw new Error('QuotaExceededError');
        data[key] = String(value);
      },
    };
  }

  const todo = (id, title, completed = false, dueDate = null, subtasks = [], completedAt = null) => ({ id, title, completed, completedAt, dueDate, createdAt: 1, subtasks, notes: '', doing: false, assignee: '', journalDate: null, tags: [], repeat: null, repeatNextId: null });
  const sample = () => [todo('a', '장보기'), todo('b', '운동하기', true), todo('c', '책 읽기')];

  // ---------------------------------------------------------------- normalizeTitle

  test('normalizeTitle: 앞뒤 공백 제거', () => {
    assertEqual(Core.normalizeTitle('  우유 사기 \n'), '우유 사기');
  });

  test('normalizeTitle: 문자열이 아니면 빈 문자열', () => {
    assertEqual(Core.normalizeTitle(undefined), '');
    assertEqual(Core.normalizeTitle(42), '');
    assertEqual(Core.normalizeTitle(null), '');
  });

  test('normalizeTitle: 최대 길이로 자르되 이모지를 반으로 자르지 않음', () => {
    const long = '😀'.repeat(Core.MAX_TITLE_LENGTH + 10);
    const result = Core.normalizeTitle(long);
    assertEqual(Array.from(result).length, Core.MAX_TITLE_LENGTH);
    assert(!/[\uD800-\uDBFF]$/.test(result), '끝에 짝 없는 서로게이트가 남음');
  });

  // ---------------------------------------------------------------- addTodo

  test('addTodo: 새 항목을 맨 앞에 추가', () => {
    const next = Core.addTodo(sample(), '  빨래  ', { id: 'n', now: 99 });
    assertEqual(next[0], { id: 'n', title: '빨래', completed: false, completedAt: null, dueDate: null, createdAt: 99, subtasks: [], notes: '', doing: false, assignee: '', journalDate: null, tags: [], repeat: null, repeatNextId: null });
    assertEqual(next.length, 4);
  });

  test('addTodo: 마감일 저장, 잘못된 날짜는 null', () => {
    assertEqual(Core.addTodo([], 'a', { dueDate: '2026-12-31' })[0].dueDate, '2026-12-31');
    assertEqual(Core.addTodo([], 'a', { dueDate: '2026-02-30' })[0].dueDate, null);
    assertEqual(Core.addTodo([], 'a', { dueDate: '' })[0].dueDate, null);
  });

  test('addTodo: 빈 제목이면 원본 배열을 그대로 반환', () => {
    const todos = sample();
    assert(Core.addTodo(todos, '   ') === todos, '참조가 바뀜');
    assert(Core.addTodo(todos, '') === todos, '참조가 바뀜');
  });

  test('addTodo: 원본 배열을 변경하지 않음', () => {
    const todos = sample();
    Core.addTodo(todos, '새 일');
    assertEqual(todos.length, 3);
  });

  test('addTodo: id를 자동으로 만들고 서로 겹치지 않음', () => {
    const first = Core.addTodo([], 'x');
    const second = Core.addTodo(first, 'y');
    assert(typeof second[0].id === 'string' && second[0].id.length > 0, 'id 없음');
    assert(second[0].id !== second[1].id, 'id 중복');
  });

  // ---------------------------------------------------------------- toggle

  test('toggleTodo: 해당 항목만 완료 상태를 뒤집음', () => {
    const todos = sample();
    const next = Core.toggleTodo(todos, 'a');
    assertEqual(next[0].completed, true);
    assert(next[1] === todos[1] && next[2] === todos[2], '다른 항목의 참조가 바뀜');
    assertEqual(todos[0].completed, false, '원본이 변경됨');
  });

  test('toggleTodo: 없는 id면 원본 반환', () => {
    const todos = sample();
    assert(Core.toggleTodo(todos, 'zzz') === todos);
  });

  test('toggleAll: 모두 완료 / 모두 미완료', () => {
    const done = Core.toggleAll(sample(), true);
    assert(done.every((t) => t.completed), '모두 완료되지 않음');
    const undone = Core.toggleAll(done, false);
    assert(undone.every((t) => !t.completed), '모두 미완료되지 않음');
  });

  test('toggleAll: 이미 같은 상태면 원본 반환', () => {
    const done = Core.toggleAll(sample(), true);
    assert(Core.toggleAll(done, true) === done);
    const empty = [];
    assert(Core.toggleAll(empty, true) === empty);
  });

  // ---------------------------------------------------------------- updateTitle

  test('updateTitle: 제목 변경(공백 정리 포함)', () => {
    const next = Core.updateTitle(sample(), 'c', '  소설 읽기 ');
    assertEqual(next[2].title, '소설 읽기');
  });

  test('updateTitle: 같은 제목이면 원본 반환', () => {
    const todos = sample();
    assert(Core.updateTitle(todos, 'a', ' 장보기 ') === todos);
  });

  test('updateTitle: 빈 제목이면 항목 삭제', () => {
    const next = Core.updateTitle(sample(), 'a', '   ');
    assertEqual(next.map((t) => t.id), ['b', 'c']);
  });

  test('updateTitle: 없는 id면 원본 반환', () => {
    const todos = sample();
    assert(Core.updateTitle(todos, 'zzz', '무엇') === todos);
    assert(Core.updateTitle(todos, 'zzz', '') === todos);
  });

  // ---------------------------------------------------------------- remove / clear

  test('removeTodo: 해당 항목 삭제', () => {
    assertEqual(Core.removeTodo(sample(), 'b').map((t) => t.id), ['a', 'c']);
  });

  test('removeTodo: 없는 id면 원본 반환', () => {
    const todos = sample();
    assert(Core.removeTodo(todos, 'zzz') === todos);
  });

  test('clearCompleted: 완료 항목만 삭제, 없으면 원본 반환', () => {
    const cleared = Core.clearCompleted(sample());
    assertEqual(cleared.map((t) => t.id), ['a', 'c']);
    assert(Core.clearCompleted(cleared) === cleared);
  });

  // ---------------------------------------------------------------- filter / count

  test('filterTodos: all / active / completed', () => {
    const todos = sample();
    assert(Core.filterTodos(todos, 'all') === todos);
    assertEqual(Core.filterTodos(todos, 'active').map((t) => t.id), ['a', 'c']);
    assertEqual(Core.filterTodos(todos, 'completed').map((t) => t.id), ['b']);
  });

  test('countActive', () => {
    assertEqual(Core.countActive(sample()), 2);
    assertEqual(Core.countActive([]), 0);
  });

  test('parseFilter: 해시 해석', () => {
    assertEqual(Core.parseFilter('#/active'), 'active');
    assertEqual(Core.parseFilter('#/completed'), 'completed');
    assertEqual(Core.parseFilter('#active'), 'active');
    assertEqual(Core.parseFilter('#/'), 'all');
    assertEqual(Core.parseFilter(''), 'all');
    assertEqual(Core.parseFilter('#/unknown'), 'all');
    assertEqual(Core.parseFilter(undefined), 'all');
  });

  // ---------------------------------------------------------------- 저장소

  test('saveTodos → loadTodos 왕복', () => {
    const storage = fakeStorage();
    assertEqual(Core.saveTodos(storage, 'k', sample()), true);
    assertEqual(Core.loadTodos(storage, 'k'), sample());
  });

  test('loadTodos: 값이 없거나 저장소가 없으면 빈 목록', () => {
    assertEqual(Core.loadTodos(fakeStorage(), 'k'), []);
    assertEqual(Core.loadTodos(null, 'k'), []);
  });

  test('loadTodos: 깨진 JSON이면 빈 목록', () => {
    assertEqual(Core.loadTodos(fakeStorage({ k: '{not json' }), 'k'), []);
  });

  test('loadTodos: getItem이 예외를 던져도 빈 목록', () => {
    const storage = { getItem() { throw new Error('SecurityError'); } };
    assertEqual(Core.loadTodos(storage, 'k'), []);
  });

  test('sanitizeTodos: 잘못된 항목·중복 id 제거, 필드 정규화', () => {
    const raw = [
      { id: 'a', title: ' 정상 ', completed: true, createdAt: 5 },
      { id: 'a', title: '중복 id', completed: false, createdAt: 6 },
      { id: 'b', title: '   ' },
      { id: 3, title: '숫자 id' },
      null,
      '문자열',
      { id: 'c', title: '필드 누락', completed: 'yes' },
    ];
    raw.push({ id: 'd', title: '마감 있음', dueDate: '2027-01-05' }, { id: 'e', title: '이상한 마감', dueDate: '내일' });
    assertEqual(Core.sanitizeTodos(raw), [
      { id: 'a', title: '정상', completed: true, completedAt: null, dueDate: null, createdAt: 5, subtasks: [], notes: '', doing: false, assignee: '', journalDate: null, tags: [], repeat: null, repeatNextId: null },
      { id: 'c', title: '필드 누락', completed: false, completedAt: null, dueDate: null, createdAt: 0, subtasks: [], notes: '', doing: false, assignee: '', journalDate: null, tags: [], repeat: null, repeatNextId: null },
      { id: 'd', title: '마감 있음', completed: false, completedAt: null, dueDate: '2027-01-05', createdAt: 0, subtasks: [], notes: '', doing: false, assignee: '', journalDate: null, tags: [], repeat: null, repeatNextId: null },
      { id: 'e', title: '이상한 마감', completed: false, completedAt: null, dueDate: null, createdAt: 0, subtasks: [], notes: '', doing: false, assignee: '', journalDate: null, tags: [], repeat: null, repeatNextId: null },
    ]);
    assertEqual(Core.sanitizeTodos({ not: 'array' }), []);
  });

  test('saveTodos: 쓰기 실패 시 false', () => {
    assertEqual(Core.saveTodos(fakeStorage({}, { failWrites: true }), 'k', sample()), false);
    assertEqual(Core.saveTodos(null, 'k', sample()), false);
  });

  // ---------------------------------------------------------------- 마감일 · 현황

  const TODAY = '2026-12-09';
  const dated = () => [
    todo('a', '지난 일', false, '2026-12-01'),
    todo('b', '오늘 일', false, TODAY),
    todo('c', '완료된 지난 일', true, '2026-11-30'),
    todo('d', '마감 없음'),
    todo('e', '다음 주', false, '2026-12-15'),
  ];

  test('normalizeDueDate: 형식·실존 날짜 검증', () => {
    assertEqual(Core.normalizeDueDate('2024-02-29'), '2024-02-29');
    assertEqual(Core.normalizeDueDate('2025-02-29'), null);
    assertEqual(Core.normalizeDueDate('2026-13-01'), null);
    assertEqual(Core.normalizeDueDate('2026-1-1'), null);
    assertEqual(Core.normalizeDueDate(null), null);
  });

  test('toDateString: 로컬 날짜', () => {
    assertEqual(Core.toDateString(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
  });

  test('daysBetween: 월·연도 경계 포함', () => {
    assertEqual(Core.daysBetween('2026-12-30', '2027-01-02'), 3);
    assertEqual(Core.daysBetween('2026-03-02', '2026-02-27'), -3);
  });

  test('describeDue: 지남 / 오늘 / 내일 / D-n / 날짜 / 완료', () => {
    assertEqual(Core.describeDue('2026-12-06', TODAY), { label: '3일 지남', tone: 'overdue' });
    assertEqual(Core.describeDue(TODAY, TODAY), { label: '오늘 마감', tone: 'today' });
    assertEqual(Core.describeDue('2026-12-10', TODAY), { label: '내일 마감', tone: 'soon' });
    assertEqual(Core.describeDue('2026-12-15', TODAY), { label: 'D-6', tone: 'soon' });
    assertEqual(Core.describeDue('2026-12-20', TODAY), { label: '12월 20일', tone: 'later' });
    assertEqual(Core.describeDue('2027-01-20', TODAY), { label: '2027년 1월 20일', tone: 'later' });
    assertEqual(Core.describeDue('2026-12-06', TODAY, true), { label: '12월 6일', tone: 'done' });
  });

  test('formatDateLong: 요일 포함', () => {
    assertEqual(Core.formatDateLong('2026-12-09'), '2026년 12월 9일 (수)');
  });

  test('getStats: 전체/진행 중/완료/기한 지남/오늘 마감', () => {
    assertEqual(Core.getStats(dated(), TODAY), { total: 5, active: 4, completed: 1, overdue: 1, dueToday: 1 });
    assertEqual(Core.getStats([], TODAY), { total: 0, active: 0, completed: 0, overdue: 0, dueToday: 0 });
  });

  test('filterTodos: overdue는 미완료 + 마감 지난 항목만', () => {
    assertEqual(Core.filterTodos(dated(), 'overdue', TODAY).map((t) => t.id), ['a']);
    assertEqual(Core.parseFilter('#/overdue'), 'overdue');
  });

  test('updateTodo: 제목·마감일 동시 변경, 같으면 원본 반환', () => {
    const todos = dated();
    const next = Core.updateTodo(todos, 'd', { title: ' 마감 생김 ', dueDate: '2026-12-24' });
    assertEqual(next[3], { ...todos[3], title: '마감 생김', dueDate: '2026-12-24' });
    assert(Core.updateTodo(todos, 'a', { title: '지난 일', dueDate: '2026-12-01' }) === todos, '변경 없는데 참조가 바뀜');
    assertEqual(Core.setDueDate(todos, 'a', null)[0].dueDate, null);
    assertEqual(Core.updateTodo(todos, 'a', { title: '' }).length, 4);
  });


  // ---------------------------------------------------------------- 미루기 · 단계

  test('addDays: 월·연도 경계', () => {
    assertEqual(Core.addDays('2026-12-31', 1), '2027-01-01');
    assertEqual(Core.addDays('2028-02-28', 1), '2028-02-29');
    assertEqual(Core.addDays('2026-03-01', -1), '2026-02-28');
  });

  test('postponeTodo: 마감 없음/지남/오늘 → 내일, 남은 마감은 +1일, 완료 항목은 그대로', () => {
    const todos = [
      todo('none', '없음'),
      todo('past', '지남', false, '2026-12-01'),
      todo('today', '오늘', false, TODAY),
      todo('later', '나중', false, '2026-12-20'),
      todo('done', '완료', true, '2026-12-01'),
    ];
    const due = (id) => Core.postponeTodo(todos, id, TODAY).find((t) => t.id === id).dueDate;
    assertEqual(due('none'), '2026-12-10');
    assertEqual(due('past'), '2026-12-10');
    assertEqual(due('today'), '2026-12-10');
    assertEqual(due('later'), '2026-12-21');
    assert(Core.postponeTodo(todos, 'done', TODAY) === todos, '완료 항목이 바뀜');
  });

  test('addSubtask: 추가·공백 무시·최대 5개', () => {
    let todos = [todo('p', '이사 준비')];
    todos = Core.addSubtask(todos, 'p', '  짐 싸기 ', { id: 's1' });
    assertEqual(todos[0].subtasks, [{ id: 's1', title: '짐 싸기', completed: false }]);
    const same = Core.addSubtask(todos, 'p', '   ');
    assert(same === todos, '빈 단계로 참조가 바뀜');
    for (let i = 2; i <= 6; i += 1) todos = Core.addSubtask(todos, 'p', '단계 ' + i);
    assertEqual(todos[0].subtasks.length, Core.MAX_SUBTASKS);
  });

  test('addSubtask: 완료된 항목에 단계를 더하면 다시 진행 중', () => {
    const todos = Core.addSubtask([todo('p', '완료됨', true)], 'p', '새 단계');
    assertEqual(todos[0].completed, false);
  });

  test('toggleSubtask: 모든 단계 완료 → 상위 완료, 하나 해제 → 상위 미완료', () => {
    const subs = [{ id: 'a', title: '1', completed: true }, { id: 'b', title: '2', completed: false }];
    let todos = [todo('p', '큰 일', false, null, subs)];
    todos = Core.toggleSubtask(todos, 'p', 'b');
    assertEqual(todos[0].completed, true);
    assertEqual(todos[0].subtasks.map((s) => s.completed), [true, true]);
    todos = Core.toggleSubtask(todos, 'p', 'a');
    assertEqual(todos[0].completed, false);
    assert(Core.toggleSubtask(todos, 'p', 'zzz') === todos, '없는 단계로 참조가 바뀜');
  });

  test('toggleSubtask: 수동으로 완료한 상위 항목은 일부 단계 체크로 풀리지 않음', () => {
    const subs = [{ id: 'a', title: '1', completed: false }, { id: 'b', title: '2', completed: false }];
    const todos = Core.toggleSubtask([todo('p', '큰 일', true, null, subs)], 'p', 'a');
    assertEqual(todos[0].completed, true);
  });

  test('removeSubtask', () => {
    const subs = [{ id: 'a', title: '1', completed: false }, { id: 'b', title: '2', completed: false }];
    const todos = [todo('p', '큰 일', false, null, subs)];
    assertEqual(Core.removeSubtask(todos, 'p', 'a')[0].subtasks.map((s) => s.id), ['b']);
    assert(Core.removeSubtask(todos, 'p', 'zzz') === todos);
  });

  test('sanitizeTodos: 단계 검증(잘못된 항목 제거, 저장된 단계는 5개가 넘어도 유지)', () => {
    const subtasks = [
      { id: 's1', title: ' 하나 ', completed: true },
      { id: 's1', title: '중복' },
      { id: 's2', title: '' },
      null,
      ...[3, 4, 5, 6, 7].map((n) => ({ id: 's' + n, title: '단계' + n })),
    ];
    const [result] = Core.sanitizeTodos([{ id: 'p', title: '상위', subtasks }]);
    assertEqual(result.subtasks.map((x) => x.id), ['s1', 's3', 's4', 's5', 's6', 's7']);
    assertEqual(result.subtasks[0], { id: 's1', title: '하나', completed: true });
    assertEqual(Core.sanitizeTodos([{ id: 'q', title: '단계 필드 없음' }])[0].subtasks, []);
  });

  // ---------------------------------------------------------------- 순서 바꾸기

  test('moveTodo: 앞/뒤로 옮기기', () => {
    const ids = (list) => list.map((t) => t.id);
    const todos = [todo('a', 'A'), todo('b', 'B'), todo('c', 'C'), todo('d', 'D')];
    assertEqual(ids(Core.moveTodo(todos, 'a', 'c', 'after')), ['b', 'c', 'a', 'd']);
    assertEqual(ids(Core.moveTodo(todos, 'd', 'b', 'before')), ['a', 'd', 'b', 'c']);
    assertEqual(ids(Core.moveTodo(todos, 'a', 'd', 'after')), ['b', 'c', 'd', 'a']);
    assertEqual(ids(Core.moveTodo(todos, 'd', 'a', 'before')), ['d', 'a', 'b', 'c']);
    assertEqual(ids(todos), ['a', 'b', 'c', 'd'], '원본이 변경됨');
  });

  test('moveTodo: 제자리·없는 id면 원본 반환', () => {
    const todos = [todo('a', 'A'), todo('b', 'B')];
    assert(Core.moveTodo(todos, 'a', 'a') === todos);
    assert(Core.moveTodo(todos, 'a', 'b', 'before') === todos, '이미 b 앞인데 참조가 바뀜');
    assert(Core.moveTodo(todos, 'zzz', 'a') === todos);
    assert(Core.moveTodo(todos, 'a', 'zzz') === todos);
  });

  test('moveTodo: 필터로 일부만 보일 때 보이는 이웃 기준으로 이동', () => {
    // 진행 중 보기에서 c를 a 앞으로: 사이의 완료 항목 b는 자리를 지킨다
    const todos = [todo('a', 'A'), todo('b', 'B', true), todo('c', 'C')];
    assertEqual(Core.moveTodo(todos, 'c', 'a', 'before').map((t) => t.id), ['c', 'a', 'b']);
  });

  test('마감 시각: 추가 · 수정 · 검증, 시각이 없으면 필드도 없다', () => {
    const plain = Core.addTodo([], 'a', { id: 'a', dueDate: TODAY });
    assert(!('dueTime' in plain[0]), '시각 없음 → 필드 없음(동기화 해시 유지)');
    assert(!('dueTime' in Core.sanitizeTodos(plain)[0]), '읽을 때도 만들지 않음');
    let todos = Core.updateTodo(plain, 'a', { dueTime: '14:30' });
    assertEqual(todos[0].dueTime, '14:30');
    assert(Core.updateTodo(todos, 'a', { dueTime: '14:30' }) === todos, '같으면 그대로');
    assertEqual(Core.updateTodo(todos, 'a', { title: 'b' })[0].dueTime, '14:30', '다른 필드만 고치면 유지');
    assertEqual(Core.sanitizeTodos(todos)[0].dueTime, '14:30');
    assertEqual(Core.postponeTodo(todos, 'a', TODAY)[0].dueTime, '14:30', '미뤄도 시각 유지');
    assert(!('dueTime' in Core.updateTodo(todos, 'a', { dueTime: null })[0]), '시각만 지우기');
    assert(!('dueTime' in Core.updateTodo(todos, 'a', { dueDate: null })[0]), '마감일을 지우면 시각도');
    assert(!('dueTime' in Core.addTodo([], 'x', { dueTime: '10:00' })[0]), '마감일 없는 시각');
    assertEqual(['24:00', '9:00', '12:60', '', null, '08:05:00'].map(Core.normalizeDueTime), [null, null, null, null, null, '08:05']);
  });

  test('마감 시각: 설명 · 정렬 · 반복 회차', () => {
    const at = (date, now) => Core.describeDue(date, TODAY, false, { time: '14:00', now }).label;
    assertEqual([at(TODAY, '13:00'), at(TODAY, '14:01'), at('2026-12-10'), at('2026-12-12'), at('2026-12-20'), at('2026-12-06')],
      ['오늘 14:00', '오늘 14:00 지남', '내일 14:00', 'D-3 14:00', '12월 20일 14:00', '3일 지남']);
    let todos = [];
    for (const [id, time] of [['늦', '17:00'], ['없', null], ['이', '09:00']]) todos = Core.addTodo(todos, id, { id, dueDate: TODAY, dueTime: time });
    assertEqual(Core.sortByDue(todos).map((t) => t.id), ['이', '늦', '없']);
    assertEqual(Core.groupByDueDate(todos).get(TODAY).map((t) => t.id), ['이', '늦', '없']);
    let r = Core.addTodo([], '회의', { id: 'r', dueDate: TODAY, dueTime: '10:00', repeat: 'weekly' });
    r = Core.applyRepeats(Core.toggleTodo(r, 'r'), Date.now(), TODAY);
    assertEqual([r[1].dueDate, r[1].dueTime], ['2026-12-16', '10:00']);
  });

  test('맨 위 고정: 켜고 끄기 · 순서 · 저장 · 반복 회차', () => {
    let todos = [];
    for (const [id, due] of [['c', null], ['b', '2026-12-20'], ['a', TODAY]]) todos = Core.addTodo(todos, id, { id, dueDate: due });
    assert(!('pinned' in Core.sanitizeTodos(todos)[0]), '고정하지 않으면 칸이 없다');
    const order = (list, hold) => Core.pinnedFirst(Core.sortByDue(list, hold), hold).map((t) => t.id).join('');
    const pinned = Core.togglePin(todos, 'c');
    assertEqual([order(todos), order(pinned), order(Core.togglePin(pinned, 'b'))], ['abc', 'cab', 'bca']);
    assertEqual(Core.sanitizeTodos(JSON.parse(JSON.stringify(pinned))).find((t) => t.id === 'c').pinned, true);
    assert(!('pinned' in Core.togglePin(pinned, 'c').find((t) => t.id === 'c')), '풀면 칸도 없어진다');
    const done = Core.toggleTodo(pinned, 'c');
    assertEqual([order(done), order(done, new Set(['c']))], ['abc', 'cab'], '완료하면 아래로');
    assert(Core.pinnedFirst(todos) === todos, '그대로면 원본');
    let r = Core.togglePin(Core.addTodo([], '회의', { id: 'r', dueDate: TODAY, repeat: 'weekly' }), 'r');
    r = Core.applyRepeats(Core.toggleTodo(r, 'r'), Date.now(), TODAY);
    assertEqual(r[1].pinned, true, '다음 회차도 고정');
  });

  test('boardColumns: 상태별로 나누고 완료는 최근 것부터', () => {
    let t = [];
    for (const id of ['d', 'c', 'b', 'a']) t = Core.addTodo(t, id, { id });
    t = Core.setStatus(t, 'b', 'doing');
    t = Core.setStatus(Core.setStatus(t, 'c', 'done', 10), 'd', 'done', 20);
    const ids = (c) => [c.todo, c.doing, c.done].map((list) => list.map((x) => x.id).join('')).concat(c.doneTotal);
    assertEqual(ids(Core.boardColumns(t)), ['a', 'b', 'dc', 2]);
    assertEqual(ids(Core.boardColumns(t, 1)), ['a', 'b', 'd', 2]);
  });

  test('우선순위: 높음·낮음만 저장, 정렬, 빠른 입력, 반복 회차', () => {
    const add = (list, id, priority, dueDate = null) => Core.addTodo(list, id, { id, priority, dueDate });
    let t = add(add(add(add([], 'd', 'low', TODAY), 'c', null), 'b', 'high'), 'a', 'high', TODAY);
    assert(!('priority' in t.find((x) => x.id === 'c')) && !('priority' in Core.sanitizeTodos([{ id: 'a', title: 'a', priority: 'x' }])[0]));
    const order = (list) => Core.sortByPriority(list).map((x) => x.id).join('');
    assertEqual([order(t), order(Core.toggleTodo(t, 'a'))], ['abcd', 'bcda']);
    assertEqual(Core.sanitizeTodos(t)[0].priority, 'high');
    assert(Core.updateTodo(t, 'a', { priority: 'high' }) === t, '같으면 원본');
    assertEqual(Core.updateTodo(t, 'a', { title: 'z' })[0].priority, 'high', '다른 칸만 바꾸면 유지');
    assert(!('priority' in Core.updateTodo(t, 'a', { priority: null })[0]), '보통이면 칸을 없앤다');
    const p = Core.parseQuickInput('내일 보고서 !높음', TODAY);
    assertEqual([p.title, p.priority, Core.parseQuickInput('서둘러!높음', TODAY).priority], ['보고서', 'high', null]);
    const r = Core.applyRepeats(Core.toggleTodo(Core.addTodo([], 'r', { id: 'r', dueDate: TODAY, repeat: 'weekly', priority: 'low' }), 'r'), Date.now(), TODAY);
    assertEqual(r[1].priority, 'low');
  });

  test('노트에서 온 할 일: noteId는 있을 때만, 반복 회차에도', () => {
    let r = Core.addTodo([], '회의', { id: 'r', dueDate: TODAY, repeat: 'weekly', noteId: 'n1' });
    assert(!('noteId' in Core.addTodo([], 'x')[0]) && !('noteId' in Core.sanitizeTodos([{ id: 'a', title: 'a', noteId: 3 }])[0]), '없으면 칸도 없다');
    assertEqual(Core.sanitizeTodos(r)[0].noteId, 'n1');
    r = Core.applyRepeats(Core.toggleTodo(r, 'r'), Date.now(), TODAY);
    assertEqual(r[1].noteId, 'n1');
  });

  test('빠른 입력: 시각', () => {
    const p = (text, now) => {
      const r = Core.parseQuickInput(text, TODAY, now);
      return [r.title, r.dueDate, r.dueTime];
    };
    assertEqual(p('내일 오후 3시 회의'), ['회의', '2026-12-10', '15:00']);
    assertEqual(p('내일 14시 30분까지 보고서'), ['보고서', '2026-12-10', '14:30']);
    assertEqual(p('내일 3시 반 회의'), ['회의', '2026-12-10', '15:30'], '1~6시는 오후');
    assertEqual(p('내일 9시 회의'), ['회의', '2026-12-10', '09:00']);
    assertEqual(p('오전 6시 운동', '05:00'), ['운동', TODAY, '06:00']);
    assertEqual(p('9:30 점검', '10:00'), ['점검', '2026-12-10', '09:30'], '지난 시각이면 내일');
    assertEqual(p('저녁 7시 약속', '10:00'), ['약속', TODAY, '19:00']);
    assertEqual(p('오후 12시 점심', '10:00'), ['점심', TODAY, '12:00']);
    assertEqual(p('정오까지 제출', '10:00'), ['제출', TODAY, '12:00']);
    assertEqual(p('매주 월요일 10시 주간회의'), ['주간회의', '2026-12-14', '10:00']);
    for (const text of ['25시 편의점', '3시간 교육', '밤 12시 마감', '2시~4시 교육']) assertEqual(p(text), [text, null, null]);
  });

  test('sortByDue: 기한 지남 → 가까운 마감 → 마감 없음 → 완료, 같은 묶음은 기존 순서 유지', () => {
    const todos = [
      todo('n1', '마감 없음 1'),
      todo('late', '다음 주', false, '2026-12-15'),
      todo('done', '완료(지난 마감)', true, '2026-12-01'),
      todo('today', '오늘', false, TODAY),
      todo('n2', '마감 없음 2'),
      todo('over', '기한 지남', false, '2026-12-05'),
      todo('today2', '오늘 2', false, TODAY),
    ];
    assertEqual(Core.sortByDue(todos).map((t) => t.id), ['over', 'today', 'today2', 'late', 'n1', 'n2', 'done']);
  });

  test('sortByDue: hold에 든 완료 항목은 제자리 유지, 이미 정렬됐으면 원본 반환', () => {
    const todos = [todo('a', 'A', true, '2026-12-10'), todo('b', 'B', false, '2026-12-20')];
    assertEqual(Core.sortByDue(todos).map((t) => t.id), ['b', 'a']);
    assert(Core.sortByDue(todos, new Set(['a'])) === todos, '제자리여야 함');
    const sorted = Core.sortByDue(todos);
    assert(Core.sortByDue(sorted) === sorted, '이미 정렬됐는데 참조가 바뀜');
  });


  // ---------------------------------------------------------------- 완료 기록 · 검색

  test('완료 시각: 완료하면 기록, 되돌리면 지움(토글·모두 완료·단계 완료)', () => {
    let todos = [todo('a', 'A'), todo('b', 'B', false, null, [{ id: 's', title: '단계', completed: false }])];
    todos = Core.toggleTodo(todos, 'a', 1000);
    assertEqual([todos[0].completed, todos[0].completedAt], [true, 1000]);
    todos = Core.toggleTodo(todos, 'a', 2000);
    assertEqual([todos[0].completed, todos[0].completedAt], [false, null]);
    todos = Core.toggleSubtask(todos, 'b', 's', 3000);
    assertEqual(todos[1].completedAt, 3000);
    todos = Core.toggleAll(todos, true, 4000);
    assertEqual(todos.map((t) => t.completedAt), [4000, 3000]);
    todos = Core.addSubtask(todos, 'b', '새 단계');
    assertEqual([todos[1].completed, todos[1].completedAt], [false, null]);
  });

  test('sanitizeTodos: completedAt은 완료 항목의 숫자만 유지', () => {
    const [a, b, c] = Core.sanitizeTodos([
      { id: 'a', title: 'A', completed: true, completedAt: 5 },
      { id: 'b', title: 'B', completed: false, completedAt: 5 },
      { id: 'c', title: 'C', completed: true, completedAt: 'x' },
    ]);
    assertEqual([a.completedAt, b.completedAt, c.completedAt], [5, null, null]);
  });

  test('groupCompletedByDate: 날짜별·최근순, 기록 없는 항목은 맨 뒤', () => {
    const at = (y, m, d, h) => new Date(y, m - 1, d, h).getTime();
    const todos = [
      todo('old', '옛 완료', true, null, [], at(2026, 12, 1, 9)),
      todo('active', '진행 중'),
      todo('legacy', '기록 없음', true),
      todo('t1', '오늘 아침', true, null, [], at(2026, 12, 9, 8)),
      todo('t2', '오늘 오후', true, null, [], at(2026, 12, 9, 15)),
    ];
    const groups = Core.groupCompletedByDate(todos);
    assertEqual(groups.map((g) => g.date), ['2026-12-09', '2026-12-01', null]);
    assertEqual(groups[0].items.map((t) => t.id), ['t2', 't1']);
  });

  test('parseQuery: 공백으로 나누고 소문자·중복 제거', () => {
    assertEqual(Core.parseQuery('  장보기  Milk milk '), ['장보기', 'milk']);
    assertEqual(Core.parseQuery(''), []);
    assertEqual(Core.parseQuery(null), []);
  });

  test('matchesQuery: 제목·단계에서 모든 키워드(AND)를 찾음, 대소문자 무시', () => {
    const t = todo('a', '주간 회의 Slides', false, null, [{ id: 's', title: '지표 정리', completed: false }]);
    assert(Core.matchesQuery(t, Core.parseQuery('회의')), '제목');
    assert(Core.matchesQuery(t, Core.parseQuery('slides')), '대소문자');
    assert(Core.matchesQuery(t, Core.parseQuery('지표')), '단계');
    assert(Core.matchesQuery(t, Core.parseQuery('회의 지표')), '제목+단계 AND');
    assert(!Core.matchesQuery(t, Core.parseQuery('회의 장보기')), '하나라도 없으면 제외');
    assert(Core.matchesQuery(t, []), '검색어 없으면 모두');
  });

  test('findMatches: 여러 번·여러 키워드, 겹치면 합침', () => {
    assertEqual(Core.findMatches('사과 사과 배', ['사과']), [[0, 2], [3, 5]]);
    assertEqual(Core.findMatches('Apple pie', ['app', 'pple']), [[0, 5]]);
    assertEqual(Core.findMatches('없음', ['x']), []);
    assertEqual(Core.findMatches('text', []), []);
  });

  test('removeMany', () => {
    const todos = [todo('a', 'A'), todo('b', 'B'), todo('c', 'C')];
    assertEqual(Core.removeMany(todos, ['a', 'c']).map((t) => t.id), ['b']);
    assert(Core.removeMany(todos, ['zzz']) === todos);
  });


  // ---------------------------------------------------------------- 메모 · 달력

  test('메모: 저장·정규화·길이 제한, 검색 대상에 포함', () => {
    let todos = [todo('a', 'A')];
    const memo = '  준비물: 우산\n링크 https://example.com  ';
    todos = Core.updateTodo(todos, 'a', { notes: memo });
    assertEqual(todos[0].notes, memo, '공백·줄바꿈은 그대로');
    assert(Core.updateTodo(todos, 'a', { notes: todos[0].notes }) === todos, '같으면 원본');
    assertEqual(Array.from(Core.normalizeNotes('가'.repeat(Core.MAX_NOTES_LENGTH + 5))).length, Core.MAX_NOTES_LENGTH);
    assertEqual(Core.normalizeNotes(42), '');
    assert(Core.matchesQuery(todos[0], Core.parseQuery('우산')), '메모 내용 검색');
    assertEqual(Core.sanitizeTodos([{ id: 'x', title: 'X', notes: 7 }])[0].notes, '');
    assertEqual(Core.sanitizeTodos([{ id: 'x', title: 'X', notes: '메모' }])[0].notes, '메모');
  });

  test('addMonths: 연도 경계', () => {
    assertEqual(Core.addMonths(2026, 12, 1), { year: 2027, month: 1 });
    assertEqual(Core.addMonths(2026, 1, -1), { year: 2025, month: 12 });
    assertEqual(Core.addMonths(2026, 5, -17), { year: 2024, month: 12 });
  });

  test('monthGrid: 42칸, 1일이 속한 주의 일요일부터', () => {
    const grid = Core.monthGrid(2026, 12); // 2026-12-01은 화요일
    assertEqual(grid.length, 42);
    assertEqual(grid[0], '2026-11-29');
    assertEqual(grid[2], '2026-12-01');
    assertEqual(grid[41], '2027-01-09');
    assertEqual(Core.monthGrid(2026, 11)[0], '2026-11-01', '1일이 일요일이면 그날부터');
  });

  test('groupByDueDate: 날짜별 묶음, 미완료 먼저, 마감 없는 항목 제외', () => {
    const map = Core.groupByDueDate([
      todo('a', 'A', true, '2026-12-10'),
      todo('b', 'B', false, '2026-12-10'),
      todo('c', 'C'),
      todo('d', 'D', false, '2026-12-12'),
    ]);
    assertEqual(Array.from(map.keys()).sort(), ['2026-12-10', '2026-12-12']);
    assertEqual(map.get('2026-12-10').map((t) => t.id), ['b', 'a']);
  });

  // ---------------------------------------------------------------- 상태 · 회의 연결

  test('setStatus: 미완 → 진행 → 완료 → 미완', () => {
    let todos = [todo('a', 'A')];
    assertEqual(Core.getStatus(todos[0]), 'todo');
    todos = Core.setStatus(todos, 'a', 'doing', 10);
    assertEqual([todos[0].doing, todos[0].completed], [true, false]);
    assertEqual(Core.getStatus(todos[0]), 'doing');
    todos = Core.setStatus(todos, 'a', 'done', 20);
    assertEqual([todos[0].doing, todos[0].completed, todos[0].completedAt], [false, true, 20]);
    todos = Core.setStatus(todos, 'a', 'todo', 30);
    assertEqual([todos[0].doing, todos[0].completed, todos[0].completedAt], [false, false, null]);
  });

  test('setStatus: 같은 상태·잘못된 값이면 원본 유지', () => {
    const todos = [todo('a', 'A')];
    assert(Core.setStatus(todos, 'a', 'todo') === todos, '같은 상태');
    assert(Core.setStatus(todos, 'a', 'wrong') === todos, '잘못된 값');
  });

  test('진행 중인 항목을 체크로 완료하면 진행 표시가 풀린다', () => {
    let todos = Core.setStatus([todo('a', 'A')], 'a', 'doing');
    todos = Core.toggleTodo(todos, 'a', 5);
    assertEqual(Core.getStatus(todos[0]), 'done');
    todos = Core.toggleTodo(todos, 'a', 6);
    assertEqual(Core.getStatus(todos[0]), 'todo');
  });

  test('addTodo: 담당자·상태 옵션', () => {
    const [a] = Core.addTodo([], '보고서', { assignee: ' 김철수 ', status: 'doing' });
    assertEqual([a.assignee, Core.getStatus(a)], ['김철수', 'doing']);
    assert(!('meetingId' in a) && !('actionId' in a), '회의 필드 없음');
    const [b] = Core.addTodo([], '끝난 일', { status: 'done', now: 7 });
    assertEqual([b.completed, b.completedAt, b.doing], [true, 7, false]);
  });

  test('sanitizeTodos: 담당자 유지, 완료 항목의 진행 표시는 버림', () => {
    const [a, b] = Core.sanitizeTodos([
      { id: 'a', title: 'A', doing: true, assignee: '이영희' },
      { id: 'b', title: 'B', completed: true, doing: true },
    ]);
    assertEqual([a.doing, a.assignee], [true, '이영희']);
    assertEqual(b.doing, false);
  });

  test('검색은 담당자도 찾는다', () => {
    const [a] = Core.addTodo([], '보고서', { assignee: '김철수' });
    assert(Core.matchesQuery(a, Core.parseQuery('철수')), '담당자 검색');
  });

  // ---------------------------------------------------------------- 예전 회의 묶음 → 일반 할 일

  test('sanitizeTodos: 예전 회의 묶음은 일반 할 일로, 액션의 담당자·기한·진행 중은 단계 이름에 붙인다', () => {
    const [g] = Core.sanitizeTodos([{
      id: 'g', title: '주간 회의', meetingId: 'm', actionId: null, completed: false, doing: true, dueDate: '2026-12-12', repeat: { freq: 'daily' },
      subtasks: [
        { id: 'a1', title: '테스트', completed: true, dueDate: '2026-12-20', assignee: '이영희', doing: false },
        { id: 'a2', title: '일정 확인', completed: false, dueDate: '2026-12-12', assignee: '박민수', doing: true },
        { id: 'a3', title: '수량표', completed: false, dueDate: null, assignee: '' },
      ],
    }]);
    assert(!('meetingId' in g) && !('actionId' in g), '회의 필드 없음');
    assertEqual([g.title, g.completed, g.doing, g.dueDate], ['주간 회의', false, true, '2026-12-12']);
    assertEqual(g.subtasks, [
      { id: 'a1', title: '테스트 (이영희 · 12/20까지)', completed: true },
      { id: 'a2', title: '일정 확인 (박민수 · 12/12까지 · 진행 중)', completed: false },
      { id: 'a3', title: '수량표', completed: false },
    ]);
    assertEqual(g.repeat, { freq: 'daily' }, '이제는 반복도 달 수 있다');
    const again = Core.sanitizeTodos([g])[0];
    assertEqual(again, g, '두 번 읽어도 같다(이름이 또 붙지 않음)');
  });

  test('sanitizeTodos: 단계가 5개를 넘는 예전 묶음도 잃지 않는다(새로 추가는 5개까지)', () => {
    const subtasks = Array.from({ length: 8 }, (_, i) => ({ id: 's' + i, title: 'S' + i, assignee: 'A' }));
    const [g] = Core.sanitizeTodos([{ id: 'g', title: '회의', meetingId: 'm', subtasks }]);
    assertEqual(g.subtasks.length, 8);
    assertEqual(g.subtasks[0], { id: 's0', title: 'S0 (A)', completed: false });
    assertEqual(Core.sanitizeTodos([g])[0].subtasks.length, 8, '다시 읽어도 8개');
    assertEqual(Core.addSubtask([g], 'g', '하나 더')[0].subtasks.length, 8, '5개 넘으면 더 추가하지 않음');
  });

  // ---------------------------------------------------------------- 태그 · 반복 · 빠른 입력

  test('태그 정리: # 떼기, 중복(대소문자) 제거, 문자열도 받기', () => {
    assertEqual(Core.normalizeTags('#A프로젝트 #a프로젝트, 보고 ##'), ['A프로젝트', '보고']);
    assertEqual(Core.normalizeTags(['#x', 'y', 3, '']), ['x', 'y']);
  });

  test('태그별 현황과 검색', () => {
    let todos = Core.addTodo([], '견적', { id: 'a', tags: ['A'], dueDate: '2026-12-01' });
    todos = Core.addTodo(todos, '보고', { id: 'b', tags: ['A', 'B'] });
    todos = Core.toggleTodo(todos, 'b', 5);
    const stats = Core.tagStats(todos, '2026-12-12');
    assertEqual(stats[0], { tag: 'A', total: 2, done: 1, open: 1, overdue: 1 });
    assert(Core.matchesQuery(todos[0], Core.parseQuery('#a')), '#태그로 검색');
    assert(Core.hasTag(todos[0], 'a'), '대소문자 무시');
  });

  test('반복 다음 회차 날짜', () => {
    const today = '2026-12-12'; // 토요일
    assertEqual(Core.nextRepeatDate({ freq: 'daily' }, '2026-12-12', today), '2026-12-13');
    assertEqual(Core.nextRepeatDate({ freq: 'weekly' }, '2026-12-01', today), '2026-12-15', '밀린 주간 일은 오늘 이후로');
    assertEqual(Core.nextRepeatDate({ freq: 'weekdays' }, '2026-12-11', today), '2026-12-14', '금 → 월');
    assertEqual(Core.nextRepeatDate({ freq: 'biweekly' }, '2026-12-14', today), '2026-12-28');
    assertEqual(Core.nextRepeatDate({ freq: 'monthly', day: 31 }, '2027-01-31', '2027-01-31'), '2027-02-28');
    assertEqual(Core.nextRepeatDate({ freq: 'monthly', day: 31 }, '2027-02-28', '2027-02-28'), '2027-03-31', '기준일 유지');
    assertEqual(Core.nextRepeatDate({ freq: 'daily' }, null, today), '2026-12-13', '마감 없으면 오늘 기준');
  });

  test('반복 할 일을 완료하면 다음 회차가 바로 아래에 생기고, 완료를 풀면 거둬들인다', () => {
    let todos = Core.addTodo([], '주간보고', { id: 'r', dueDate: '2026-12-11', repeat: 'weekly', tags: ['보고'] });
    todos = Core.addTodo(todos, '다른 일', { id: 'o' });
    todos = Core.moveTodo(todos, 'o', 'r', 'before');
    const done = Core.applyRepeats(Core.toggleTodo(todos, 'r', 10), 10, '2026-12-12');
    assertEqual(done.length, 3);
    assertEqual(done.map((t) => t.id).slice(0, 2), ['o', 'r']);
    const next = done[2];
    assertEqual([next.title, next.dueDate, next.completed, next.tags, next.repeat], ['주간보고', '2026-12-18', false, ['보고'], { freq: 'weekly' }]);
    assertEqual(done[1].repeatNextId, next.id);
    assert(Core.applyRepeats(done, 11, '2026-12-12') === done, '두 번 만들지 않는다');
    const undone = Core.applyRepeats(Core.toggleTodo(done, 'r', 12), 12, '2026-12-12');
    assertEqual(undone.map((t) => t.id), ['o', 'r']);
    assertEqual(undone[1].repeatNextId, null);
  });

  test('다음 회차를 이미 끝냈으면 원래 회차의 완료를 풀어도 남겨 둔다', () => {
    let todos = Core.addTodo([], '운동', { id: 'r', dueDate: '2026-12-12', repeat: 'daily' });
    todos = Core.applyRepeats(Core.toggleTodo(todos, 'r', 1), 1, '2026-12-12');
    const nextId = todos.find((t) => t.id === 'r').repeatNextId;
    todos = Core.toggleTodo(todos, nextId, 2);
    todos = Core.applyRepeats(Core.toggleTodo(todos, 'r', 3), 3, '2026-12-12');
    assert(todos.some((t) => t.id === nextId), '끝낸 회차는 그대로');
  });

  test('저장소에서 읽을 때 태그·반복을 검증한다', () => {
    const [t] = Core.sanitizeTodos([{ id: 'x', title: 'X', tags: ['#a', 'a'], repeat: { freq: 'monthly' }, dueDate: '2026-12-25', repeatNextId: 5 }]);
    assertEqual([t.tags, t.repeat, t.repeatNextId], [['a'], { freq: 'monthly', day: 25 }, null]);
    const [u] = Core.sanitizeTodos([{ id: 'y', title: 'Y', repeat: 'hourly' }]);
    assertEqual(u.repeat, null);
  });

  test('마감일을 바꾸면 매월 기준일도 따라간다', () => {
    let todos = Core.addTodo([], '정산', { id: 'm', dueDate: '2026-12-25', repeat: 'monthly' });
    assertEqual(todos[0].repeat, { freq: 'monthly', day: 25 });
    todos = Core.updateTodo(todos, 'm', { dueDate: '2026-12-31' });
    assertEqual(todos[0].repeat, { freq: 'monthly', day: 31 });
  });

  test('빠른 입력: 날짜 낱말', () => {
    const today = '2026-12-12'; // 토
    const p = (text) => Core.parseQuickInput(text, today);
    assertEqual(p('견적서 송부 내일').dueDate, '2026-12-13');
    assertEqual(p('견적서 송부 내일').title, '견적서 송부');
    assertEqual(p('금요일까지 보고서').dueDate, '2026-12-18');
    assertEqual(p('토요일 장보기').dueDate, '2026-12-12', '오늘이 그 요일이면 오늘');
    assertEqual(p('다음주 월요일 회의 준비').dueDate, '2026-12-14');
    assertEqual(p('이번 주 수요일 점검').dueDate, '2026-12-09');
    assertEqual(p('이번 주까지 정리').dueDate, '2026-12-11');
    assertEqual(p('3일 후 연락').dueDate, '2026-12-15');
    assertEqual(p('12/20 납품').dueDate, '2026-12-20');
    assertEqual(p('1/5 신년회').dueDate, '2027-01-05', '지난 날짜는 내년');
    assertEqual(p('12월 24일 파티').dueDate, '2026-12-24');
    assertEqual(p('2027-02-03 계약').dueDate, '2027-02-03');
    assertEqual(p('20일까지 제출').dueDate, '2026-12-20');
    assertEqual(p('5일까지 제출').dueDate, '2027-01-05');
    assertEqual(p('다음 달 3일 점검').dueDate, '2027-01-03');
  });

  test('빠른 입력: 헷갈리는 낱말은 건드리지 않는다', () => {
    const today = '2026-12-12';
    const r = Core.parseQuickInput('오늘의집 리뷰 버전 1.5 배포 3일 연속', today);
    assertEqual([r.title, r.dueDate, r.found], ['오늘의집 리뷰 버전 1.5 배포 3일 연속', null, false]);
    const only = Core.parseQuickInput('내일', today);
    assertEqual([only.title, only.dueDate], ['내일', null], '제목이 비면 원문 그대로');
  });

  test('빠른 입력: 반복과 태그', () => {
    const today = '2026-12-12';
    const a = Core.parseQuickInput('매주 월요일 주간보고 #보고 #팀', today);
    assertEqual([a.title, a.dueDate, a.repeat, a.tags], ['주간보고', '2026-12-14', { freq: 'weekly' }, ['보고', '팀']]);
    const b = Core.parseQuickInput('매월 25일 경비 정산', today);
    assertEqual([b.title, b.dueDate, b.repeat], ['경비 정산', '2026-12-25', { freq: 'monthly', day: 25 }]);
    const c = Core.parseQuickInput('평일마다 메일 확인', today);
    assertEqual([c.dueDate, c.repeat], ['2026-12-14', { freq: 'weekdays' }]);
    const d = Core.parseQuickInput('매일 운동', today);
    assertEqual([d.dueDate, d.repeat], ['2026-12-12', { freq: 'daily' }]);
    const e = Core.parseQuickInput('화요일마다 점검', today);
    assertEqual([e.dueDate, e.repeat], ['2026-12-15', { freq: 'weekly' }]);
    const f = Core.parseQuickInput('격주 목요일 1:1 면담 12/31', today);
    assertEqual([f.title, f.dueDate, f.repeat], ['1:1 면담', '2026-12-31', { freq: 'biweekly' }], '날짜를 직접 쓰면 그 날짜');
  });

  // ---------------------------------------------------------------- 결과 출력

  const failed = results.filter((r) => !r.ok);
  const summary = document.getElementById('summary');
  summary.textContent = failed.length
    ? `실패 ${failed.length}개 / 전체 ${results.length}개`
    : `모두 통과 (${results.length}개)`;
  summary.dataset.status = failed.length ? 'fail' : 'pass';
  document.title = (failed.length ? '✗ ' : '✓ ') + summary.textContent;

  const list = document.getElementById('results');
  for (const r of results) {
    const li = document.createElement('li');
    li.className = r.ok ? 'pass' : 'fail';
    li.textContent = (r.ok ? 'PASS  ' : 'FAIL  ') + r.name + (r.ok ? '' : ' — ' + r.message);
    list.append(li);
  }
})();
