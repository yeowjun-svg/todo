/* SyncCore 단위 테스트 — tests/sync.html을 브라우저로 열면 실행된다. */
(function () {
  'use strict';

  const S = window.SyncCore;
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

  const todo = (id, title, extra = {}) => ({ id, title, completed: false, ...extra });
  const raws = ({ todos = [], meetings = [], journal = null } = {}) => ({
    todos: JSON.stringify(todos),
    meetings: JSON.stringify(meetings),
    journal: journal ? JSON.stringify(journal) : null,
  });
  const row = (key, data, rev = 1) => {
    const { kind, id } = S.splitKey(key);
    return { kind, id, data, deleted: data === null, rev };
  };
  const keys = (list) => list.map((x) => x.key).sort();

  // ---------------------------------------------------------------- 해시

  test('canonical: 키 순서와 상관없이 같은 문자열', () => {
    assertEqual(S.canonical({ b: 1, a: [{ d: 2, c: null }] }), S.canonical({ a: [{ c: null, d: 2 }], b: 1 }));
    assertEqual(S.canonical({ a: undefined, b: 1 }), '{"b":1}');
    assert(S.hashOf({ a: 1 }) !== S.hashOf({ a: 2 }), '값이 다르면 해시도 다름');
    assertEqual(S.hashOf(null), null);
  });

  // ---------------------------------------------------------------- 저장소 ↔ 항목

  test('itemsFromRaws: 할 일·순서·회의록·일기·양식을 항목으로', () => {
    const items = S.itemsFromRaws(
      raws({
        todos: [todo('a', 'A'), todo('b', 'B')],
        meetings: [{ id: 'm1', title: '회의' }],
        journal: { version: 1, entries: { '2026-12-11': { date: '2026-12-11', blocks: [] } }, template: [{ id: 'x' }] },
      }),
    );
    assertEqual([...items.keys()].sort(), [
      'journal-template:template',
      'journal:2026-12-11',
      'meeting:m1',
      'meta:todo-order',
      'todo:a',
      'todo:b',
    ]);
    assertEqual(items.get('meta:todo-order'), ['a', 'b']);
  });

  test('itemsFromRaws: 비었거나 깨진 원문은 빈 결과', () => {
    assertEqual(S.itemsFromRaws({ todos: null, meetings: '{깨짐', journal: '[]' }).size, 0);
  });

  test('applyChanges: 추가·수정·삭제와 할 일 순서', () => {
    const before = raws({ todos: [todo('a', 'A'), todo('b', 'B')] });
    const { raws: after, changed } = S.applyChanges(before, [
      { key: 'todo:c', data: todo('c', 'C') },
      { key: 'todo:a', data: null },
      { key: 'todo:b', data: todo('b', 'B2') },
      { key: 'meta:todo-order', data: ['c', 'b'] },
    ]);
    assertEqual(changed, ['todos']);
    assertEqual(JSON.parse(after.todos).map((t) => t.id + t.title), ['cC', 'bB2']);
    assertEqual(after.meetings, before.meetings, '다른 저장소는 그대로');
  });

  test('applyChanges: 순서에 없는 할 일은 뒤에 붙는다', () => {
    assertEqual(S.applyOrder([{ id: 'x' }, { id: 'a' }, { id: 'b' }], ['b', 'a']).map((t) => t.id), ['b', 'a', 'x']);
  });

  test('applyChanges: 일기 날짜·양식, 저장소가 없을 때도', () => {
    const { raws: after, changed } = S.applyChanges(raws(), [
      { key: 'journal:2026-12-11', data: { date: '2026-12-11', blocks: [{ id: 'b1' }] } },
      { key: 'journal-template:template', data: [{ id: 't' }] },
      { key: 'meeting:m1', data: { title: '회의' } },
    ]);
    assertEqual(changed.sort(), ['journal', 'meetings']);
    const journal = JSON.parse(after.journal);
    assertEqual(Object.keys(journal.entries), ['2026-12-11']);
    assertEqual(journal.template, [{ id: 't' }]);
    assertEqual(JSON.parse(after.meetings), [{ title: '회의', id: 'm1' }], 'id는 키에서 채운다');
    const removed = S.applyChanges(after, [
      { key: 'journal:2026-12-11', data: null },
      { key: 'journal-template:template', data: null },
    ]).raws;
    assertEqual(JSON.parse(removed.journal), { version: 1, entries: {}, template: null });
  });

  // ---------------------------------------------------------------- 맞추기 계획

  function baseOf(r) {
    return S.hashItems(S.itemsFromRaws(r));
  }

  test('plan: 처음 로그인하면 로컬 항목을 모두 올린다', () => {
    const local = S.itemsFromRaws(raws({ todos: [todo('a', 'A')] }));
    const p = S.plan({}, local, []);
    assertEqual(p.apply, []);
    assertEqual(keys(p.push), ['meta:todo-order', 'todo:a']);
  });

  test('plan: 다른 기기의 변경만 있으면 받기만 한다', () => {
    const r = raws({ todos: [todo('a', 'A')] });
    const base = baseOf(r);
    const p = S.plan(base, S.itemsFromRaws(r), [row('todo:a', todo('a', 'A2'), 5), row('todo:b', todo('b', 'B'), 6)]);
    assertEqual(keys(p.apply), ['todo:a', 'todo:b']);
    assertEqual(p.push, []);
    assertEqual(p.base['todo:a'], S.hashOf(todo('a', 'A2')));
  });

  test('plan: 서버 값이 지난번과 같으면(내가 올린 것) 무시한다', () => {
    const r = raws({ todos: [todo('a', 'A')] });
    const base = baseOf(r);
    const p = S.plan(base, S.itemsFromRaws(r), [row('todo:a', { completed: false, title: 'A', id: 'a' })]);
    assertEqual([p.apply, p.push], [[], []], 'jsonb가 키 순서를 바꿔도 같은 값');
  });

  test('plan: 이 기기에서 고친 것·지운 것을 올린다', () => {
    const before = raws({ todos: [todo('a', 'A'), todo('b', 'B')] });
    const base = baseOf(before);
    const now = S.itemsFromRaws(raws({ todos: [todo('a', 'A 고침')] }));
    const p = S.plan(base, now, []);
    assertEqual(keys(p.push), ['meta:todo-order', 'todo:a', 'todo:b']);
    assertEqual(p.push.find((x) => x.key === 'todo:b').data, null, '지운 것은 null');
  });

  test('plan: 양쪽에서 같은 항목을 고치면 이 기기 쪽을 올린다', () => {
    const before = raws({ todos: [todo('a', 'A')] });
    const base = baseOf(before);
    const now = S.itemsFromRaws(raws({ todos: [todo('a', '여기서 고침')] }));
    const p = S.plan(base, now, [row('todo:a', todo('a', '저기서 고침'))]);
    assertEqual(p.apply, []);
    assertEqual(keys(p.push), ['todo:a']);
    assertEqual(p.push[0].data.title, '여기서 고침');
  });

  test('plan: 양쪽이 이미 같은 값이면 주고받지 않는다', () => {
    const base = baseOf(raws({ todos: [todo('a', 'A')] }));
    const now = S.itemsFromRaws(raws({ todos: [todo('a', '같음')] }));
    const p = S.plan(base, now, [row('todo:a', todo('a', '같음'))]);
    assertEqual([p.apply, p.push], [[], []]);
    assertEqual(p.base['todo:a'], S.hashOf(todo('a', '같음')));
  });

  test('plan: 다른 기기에서 지운 항목은 여기서도 지운다', () => {
    const r = raws({ todos: [todo('a', 'A')], meetings: [{ id: 'm', title: 'M' }] });
    const p = S.plan(baseOf(r), S.itemsFromRaws(r), [row('meeting:m', null)]);
    assertEqual(p.apply, [{ key: 'meeting:m', data: null }]);
    assert(!('meeting:m' in p.base), 'base에서도 빠짐');
  });

  test('두 기기 왕복: A가 추가 → B가 받음 → B가 고침 → A가 받음', () => {
    const server = new Map();
    const pushTo = (changes) => changes.forEach((c) => server.set(c.key, c.data));
    const rows = () => [...server].map(([key, data]) => row(key, data));
    function device() {
      return { raws: raws(), base: {} };
    }
    function syncOnce(d) {
      const p = S.plan(d.base, S.itemsFromRaws(d.raws), rows());
      if (p.apply.length) d.raws = S.applyChanges(d.raws, p.apply).raws;
      d.base = p.base;
      const out = S.plan(d.base, S.itemsFromRaws(d.raws), []).push;
      pushTo(out);
      d.base = S.markPushed(d.base, out);
    }
    const A = device();
    const B = device();
    A.raws = raws({ todos: [todo('a', '보고서')] });
    syncOnce(A);
    syncOnce(B);
    assertEqual(JSON.parse(B.raws.todos).map((t) => t.title), ['보고서']);
    B.raws = raws({ todos: [todo('a', '보고서', { completed: true }), todo('b', '전화')] });
    syncOnce(B);
    syncOnce(A);
    assertEqual(JSON.parse(A.raws.todos).map((t) => [t.title, t.completed]), [['보고서', true], ['전화', false]]);
    // 이제 더 주고받을 것이 없다
    assertEqual(S.plan(A.base, S.itemsFromRaws(A.raws), rows()).push, []);
    assertEqual(S.plan(B.base, S.itemsFromRaws(B.raws), rows()).apply, []);
  });

  test('toRow: 지운 항목은 deleted', () => {
    assertEqual(S.toRow('u', { key: 'journal:2026-12-11', data: null }), {
      user_id: 'u',
      kind: 'journal',
      id: '2026-12-11',
      data: null,
      deleted: true,
    });
    assertEqual(S.splitKey('journal-template:template'), { kind: 'journal-template', id: 'template' });
  });

  // ---------------------------------------------------------------- 전체 백업

  const BK = window.BackupCore;

  test('캘린더 구독 파일: 토큰 · 경로 · 공개 주소 · 기존 파일 찾기', () => {
    const token = S.calendarToken(new Uint8Array([0, 15, 255, 16]));
    assertEqual(token, '000fff10');
    assertEqual(S.calendarPath('u-1', 'ab'), 'u-1/ab.ics');
    assertEqual(S.calendarUrl('https://x.supabase.co/', 'u-1/ab.ics'), 'https://x.supabase.co/storage/v1/object/public/calendar/u-1/ab.ics');
    const t32 = 'a'.repeat(32);
    assertEqual(S.findCalendarPath('u', ['메모.txt', '.emptyFolderPlaceholder', t32 + '.ics']), 'u/' + t32 + '.ics');
    assertEqual(S.findCalendarPath('u', ['short.ics']), null, '짧은 이름은 무시');
    assertEqual(S.findCalendarPath('u', []), null);
  });

  test('BackupCore: 백업 → 불러오기 왕복', () => {
    const r = raws({
      todos: [todo('a', 'A')],
      meetings: [{ id: 'm', title: 'M' }],
      journal: { version: 1, entries: { '2026-12-11': { date: '2026-12-11', blocks: [] } }, template: null },
    });
    const backup = BK.buildBackup(r, Date.UTC(2026, 11, 11));
    assertEqual([backup.app, backup.version, backup.exportedAt], ['todo-app', 1, '2026-12-11T00:00:00.000Z']);
    const parsed = BK.parseBackup(JSON.stringify(backup));
    const plan = BK.planMerge(raws(), parsed.raws);
    assertEqual(plan.total, 3);
    const after = S.applyChanges(raws(), plan.changes).raws;
    assertEqual(JSON.parse(after.todos).map((t) => t.title), ['A']);
    assertEqual(JSON.parse(after.meetings).map((m) => m.title), ['M']);
    assertEqual(Object.keys(JSON.parse(after.journal).entries), ['2026-12-11']);
  });

  test('BackupCore: 합칠 때 추가·바꿈만 세고, 이 기기에만 있는 항목은 둔다', () => {
    const local = raws({ todos: [todo('a', 'A'), todo('b', 'B'), todo('only', '여기만')] });
    const incoming = raws({ todos: [todo('a', 'A'), todo('b', 'B 고침'), todo('c', 'C')] });
    const plan = BK.planMerge(local, incoming);
    assertEqual(plan.counts.todos, { added: 1, replaced: 1 });
    assertEqual(BK.describe(plan.counts), ['할 일: 1건 추가, 1건 바꿈']);
    assert(!plan.changes.some((c) => c.key === 'meta:todo-order'), '이 기기 순서는 그대로');
    const after = JSON.parse(S.applyChanges(local, plan.changes).raws.todos);
    assertEqual(after.map((t) => t.title), ['A', 'B 고침', '여기만', 'C']);
    assertEqual(BK.planMerge(raws({ todos: after }), incoming).total, 0, '두 번 불러와도 그대로');
  });

  test('BackupCore: 잘못된 파일은 알아듣기 쉬운 메시지', () => {
    const message = (text) => {
      try {
        BK.parseBackup(text);
        return '';
      } catch (error) {
        return error.message;
      }
    };
    assert(message('{깨짐').includes('JSON'), 'JSON 아님');
    assert(message('[]').includes('형식'), '배열');
    assert(message(JSON.stringify({ app: 'todo-app', version: 9 })).includes('새로운 버전'), '새 버전');
    assert(BK.fileName(new Date(2026, 11, 1)) === '할일앱-전체백업-2026-12-01.json');
  });

  test('BackupCore: 예전 일기 탭의 백업도 불러온다', () => {
    const entry = { date: '2026-12-11', blocks: [{ id: 'b', type: 'text', text: 'x' }] };
    const parsed = BK.parseBackup(JSON.stringify({ app: 'todo-journal', version: 1, journal: { version: 1, entries: { '2026-12-11': entry }, template: null }, todos: [{ id: 't', title: 'a' }] }));
    const plan = BK.planMerge({ todos: '[]', meetings: '[]', journal: null, notes: null }, parsed.raws);
    assertEqual([plan.counts.journal.added, plan.counts.todos.added], [1, 1]);
  });

  // ---------------------------------------------------------------- 한꺼번에 지우기 막기

  const keyBase = (keyList) => Object.fromEntries(keyList.map((k) => [k, 'h']));
  const gone = (keyList) => keyList.map((key) => ({ key, data: null }));

  test('massDeletion: 저장소가 비어 전부 지우려 하면 확인 대상', () => {
    const todoKeys = Array.from({ length: 13 }, (_, i) => 'todo:t' + i);
    const base = keyBase([...todoKeys, 'meeting:m1', 'meeting:m2', 'meta:todo-order']);
    // 실제 사고와 같은 모양: 저장소가 비면 plan이 모든 항목의 삭제를 올리려 한다
    const pushed = S.plan(base, S.itemsFromRaws(raws()), []).push;
    const found = S.massDeletion(base, pushed);
    assert(found.risky, '확인 대상');
    assertEqual(found.counts, { todo: 13, meeting: 2, journal: 0, note: 0, notebook: 0 });
    assertEqual(found.total, 15);
    assert(!found.keys.includes('meta:todo-order'), '순서 정보는 세지 않음');
    assertEqual(S.deletionText(found.counts), '할 일 13건 · 회의록 2건');
  });

  test('massDeletion: 한두 건 지우기는 묻지 않는다', () => {
    const base = keyBase(['todo:a', 'todo:b', 'todo:c', 'todo:d']);
    assert(!S.massDeletion(base, gone(['todo:a'])).risky, '1건');
    assert(!S.massDeletion(base, gone(['todo:a', 'todo:b'])).risky, '4건 중 2건');
    assert(!S.massDeletion(base, [{ key: 'todo:a', data: todo('a', '고침') }]).risky, '수정은 삭제 아님');
  });

  test('massDeletion: 5건 이상이거나 남은 것을 모두 지우면 묻는다', () => {
    const many = Array.from({ length: 8 }, (_, i) => 'todo:t' + i);
    assert(S.massDeletion(keyBase(many), gone(many.slice(0, 5))).risky, '5건');
    assert(!S.massDeletion(keyBase(many), gone(many.slice(0, 4))).risky, '8건 중 4건');
    assert(S.massDeletion(keyBase(['todo:a', 'todo:b']), gone(['todo:a', 'todo:b'])).risky, '2건 모두');
    assert(!S.massDeletion(keyBase(['todo:a']), gone(['todo:a'])).risky, '마지막 1건은 그냥 지움');
  });

  test('forgetKeys: 되돌리면 다음 동기화에서 서버 내용을 다시 받는다', () => {
    const t = { a: todo('a', '가'), b: todo('b', '나'), c: todo('c', '다') };
    const serverRows = Object.values(t).map((x, i) => row('todo:' + x.id, x, i + 1));
    serverRows.push(row(S.ORDER_ID, ['c', 'a', 'b'], 9));
    const realBase = S.hashItems(S.itemsFromRaws(raws({ todos: Object.values(t) })));
    const found = S.massDeletion(realBase, S.plan(realBase, S.itemsFromRaws(raws()), []).push);
    assert(found.risky, '전부 지움');
    const next = S.forgetKeys(realBase, found.keys);
    const p = S.plan(next, S.itemsFromRaws(raws()), serverRows);
    assertEqual(keys(p.apply), [S.ORDER_ID, 'todo:a', 'todo:b', 'todo:c'], '서버에서 받음(순서 포함)');
    assertEqual(p.push.filter((x) => x.data === null).length, 0, '지움은 올리지 않음');
    // 받은 뒤 다시 계산해도 올릴 것이 없다(서버와 같아짐)
    const restored = S.applyChanges(raws(), p.apply).raws;
    assertEqual(S.plan(p.base, S.itemsFromRaws(restored), []).push, [], '되돌린 뒤 올릴 것 없음');
    assertEqual(JSON.parse(restored.todos).map((x) => x.id), ['c', 'a', 'b'], '서버 순서 그대로');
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
