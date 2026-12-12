/* WorkCore(브리핑·주간보고·캘린더) · JournalCore.appendToSection 단위 테스트 — tests/work.html을 브라우저로 열면 실행된다. */
(function () {
  'use strict';

  const W = window.WorkCore;
  const Core = window.TodoCore;
  const J = window.JournalCore;
  const Docx = window.DocxExport;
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
    const b = JSON.stringify(expected);
    if (a !== b) throw new Error(`${label ? label + ': ' : ''}expected ${b}, got ${a}`);
  }

  function assert(condition, label) {
    if (!condition) throw new Error(label || 'assertion failed');
  }

  const TODAY = '2026-12-12'; // 토요일
  const at = (date, hour = 10) => new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8)), hour).getTime();

  function sampleTodos() {
    let todos = [];
    todos = Core.addTodo(todos, '견적서 송부', { id: 'a', dueDate: '2026-12-09', tags: ['A'] });
    todos = Core.addTodo(todos, '보고서', { id: 'b', dueDate: '2026-12-12' });
    todos = Core.addTodo(todos, '자료 정리', { id: 'c', dueDate: '2026-12-15' });
    todos = Core.addTodo(todos, '설계 검토', { id: 'd', status: 'doing' });
    todos = Core.addTodo(todos, '메일 회신', { id: 'e', dueDate: '2026-12-10' });
    todos = Core.setStatus(todos, 'e', 'done', at('2026-12-10'));
    todos = Core.addTodo(todos, '오늘 끝낸 일', { id: 'f' });
    todos = Core.setStatus(todos, 'f', 'done', at(TODAY, 9));
    todos = Core.addTodo(todos, '샘플 발송', { id: 'g', dueDate: '2026-12-08', assignee: '이영희' });
    return todos;
  }

  // ---------------------------------------------------------------- 브리핑

  test('브리핑: 기한 지남 · 오늘 마감 · 진행 중 · 오늘 끝낸 일', () => {
    const b = W.buildBriefing({ todos: sampleTodos(), today: TODAY });
    assertEqual(b.overdue.map((t) => t.id), ['g', 'a'], '오래된 기한부터');
    assertEqual(b.dueToday.map((t) => t.id), ['b']);
    assertEqual(b.doing.map((t) => t.id), ['d']);
    assertEqual(b.completedToday.map((t) => t.id), ['f']);
  });

  test('브리핑: 최근 일기의 남은 계획', () => {
    const journal = {
      entries: {
        '2026-12-10': { blocks: [J.createBlock('todo', '오래된 계획')] },
        '2026-12-11': {
          blocks: [
            J.createBlock('todo', '전화하기'),
            J.createBlock('todo', '끝낸 일', { checked: true }),
            J.createBlock('todo', '할 일로 등록됨', { todoId: 'z' }),
          ],
        },
      },
    };
    const b = W.buildBriefing({ todos: [], journal, today: TODAY });
    assert(!('meetingsToday' in b), '회의 없음');
    assertEqual(b.journalDate, '2026-12-11');
    assertEqual(b.journalPlans.map((p) => p.text), ['전화하기']);
  });

  test('남은 일 옮기기: 기한 지난 일 → 오늘, 오늘까지 → 내일', () => {
    const todos = sampleTodos();
    const a = W.moveOverdueToToday(todos, TODAY);
    assertEqual(['a', 'g', 'e'].map((id) => a.find((t) => t.id === id).dueDate), [TODAY, TODAY, '2026-12-10'], '완료한 일은 그대로');
    const b = W.moveRemainingToTomorrow(todos, TODAY);
    assertEqual(['a', 'b', 'c'].map((id) => b.find((t) => t.id === id).dueDate), ['2026-12-13', '2026-12-13', '2026-12-15']);
    assert(W.moveOverdueToToday([], TODAY).length === 0);
  });

  test('일기에 적을 오늘 끝낸 일', () => {
    assertEqual(W.completedLines(sampleTodos(), TODAY), ['오늘 끝낸 일']);
  });

  // ---------------------------------------------------------------- 주간보고

  test('주간보고: 이번 주(월~일) 완료 · 진행 · 다음 주 · 이슈', () => {
    const todos = Core.addTodo(sampleTodos(), '다음 주 발표', { id: 'n', dueDate: '2026-12-16' });
    const r = W.buildWeeklyReport({ todos, weekStart: '2026-12-10', today: TODAY });
    assertEqual([r.start, r.end, r.rangeLabel], ['2026-12-07', '2026-12-13', '2026.12.7(월) ~ 12.13(일)']);
    assertEqual(r.sections.map((x) => x.key), ['done', 'doing', 'next', 'issues']);
    const s = Object.fromEntries(r.sections.map((x) => [x.key, x.items.map((i) => i.text)]));
    assertEqual(s.done, ['메일 회신 (12/10(목) 완료)', '오늘 끝낸 일 (12/12(토) 완료)']);
    assertEqual(s.doing, ['보고서 (마감 12/12(토))', '설계 검토 (진행 중)']);
    assertEqual(s.next, ['12/15(화) 자료 정리', '12/16(수) 다음 주 발표']);
    assertEqual(s.issues, ['기한 지남: 샘플 발송 (4일 지남)', '기한 지남: [A] 견적서 송부 (3일 지남)']);
  });

  test('주간보고 글: 빈 항목은 없음', () => {
    const r = W.buildWeeklyReport({ todos: [], weekStart: TODAY, today: TODAY });
    const text = W.reportToText(r);
    assert(text.startsWith('[주간 업무 보고] 2026.12.7(월) ~ 12.13(일)\n'), text);
    assertEqual(text.split('\n').filter((l) => l === ' - 없음').length, 4);
  });

  test('주간보고 Word: 열리는 docx(zip) 바이트', () => {
    const r = W.buildWeeklyReport({ todos: sampleTodos(), weekStart: TODAY, today: TODAY });
    const bytes = Docx.buildReportDocx(r, Date.UTC(2026, 11, 12));
    assertEqual([bytes[0], bytes[1]], [0x50, 0x4b]);
    const xml = Docx.buildReportXml(r);
    assert(xml.includes('주간 업무 보고') && xml.includes('견적서 송부'), '내용 포함');
  });

  // ---------------------------------------------------------------- 캘린더

  test('캘린더 파일: 남은 마감 · 반복 규칙', () => {
    let todos = sampleTodos();
    todos = Core.addTodo(todos, '경비, 정산; 마감', { id: 'r', dueDate: '2026-12-31', repeat: 'monthly' });
    const { text, count } = W.buildIcs({ todos, now: Date.UTC(2026, 11, 12, 1, 2, 3) });
    assert(text.startsWith('BEGIN:VCALENDAR\r\n') && text.endsWith('END:VCALENDAR\r\n'), '감싸기');
    assertEqual(count, 5, '할 일 5(완료·마감 없는 것 제외)');
    assert(text.includes('UID:todo-a@todo-app'), 'UID');
    assert(text.includes('DTSTART;VALUE=DATE:20261209\r\nDTEND;VALUE=DATE:20261210'), '종일');
    assert(text.includes('SUMMARY:경비\\, 정산\\; 마감'), '이스케이프');
    assert(text.includes('RRULE:FREQ=MONTHLY;BYMONTHDAY=-1'), '31일 → 말일');
    assert(text.includes('SUMMARY:샘플 발송'), '담당자 있는 일');
    assert(text.includes('TRIGGER;RELATED=START:PT9H0M'), '알림 9시');
    assert(!text.includes('메일 회신'), '완료 제외');
    assert(text.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75), '75바이트 접기');
  });

  test('캘린더 파일: 구독용은 메모를 빼고, 비교 값은 만든 시각을 무시한다', () => {
    const todos = Core.updateTodo(Core.addTodo([], '보고', { id: 'm', dueDate: '2026-12-20', tags: ['A'] }), 'm', { notes: '비밀 메모' });
    assert(todos[0].notes === '비밀 메모', '메모 준비');
    const withNotes = W.buildIcs({ todos, now: 1 }).text;
    const feed = W.buildIcs({ todos, now: 1, notes: false }).text;
    assert(withNotes.includes('비밀 메모') && !feed.includes('비밀 메모'), '메모 빼기');
    assert(feed.includes('DESCRIPTION:#A'), '태그는 남김');
    const later = W.buildIcs({ todos, now: 99999999, notes: false }).text;
    assert(feed !== later && W.icsFingerprint(feed) === W.icsFingerprint(later), '만든 시각만 다르면 같은 값');
  });

  test('캘린더 파일: 긴 한글 제목은 글자가 깨지지 않게 접는다', () => {
    const todos = Core.addTodo([], '가'.repeat(60), { id: 'l', dueDate: '2026-12-20' });
    const { text } = W.buildIcs({ todos, alarm: null });
    const folded = text.split('\r\n').filter((l) => l.startsWith('SUMMARY:') || l.startsWith(' ')).join('\r\n');
    assertEqual(folded.replace(/\r\n /g, ''), 'SUMMARY:' + '가'.repeat(60));
    assert(!text.includes('VALARM'), '알림 없음');
  });

  // ---------------------------------------------------------------- 일기에 덧붙이기

  test('일기 구역에 덧붙이기: 빈 자리 표시는 치우고 중복은 건너뛴다', () => {
    const blocks = J.defaultTemplate(); // 오늘 있었던 일 · (빈 글머리) · 이슈와 내 생각 …
    const a = J.appendToSection(blocks, '오늘 있었던 일', ['견적 송부', '보고서']);
    assertEqual(a.added, 2);
    assertEqual(a.blocks.slice(0, 4).map((b) => [b.type, b.text]), [['h2', '오늘 있었던 일'], ['bullet', '견적 송부'], ['bullet', '보고서'], ['h2', '이슈와 내 생각']]);
    const b = J.appendToSection(a.blocks, '오늘 있었던 일', ['보고서', '회의']);
    assertEqual(b.added, 1);
    assertEqual(b.blocks.slice(1, 4).map((x) => x.text), ['견적 송부', '보고서', '회의']);
    const c = J.appendToSection(b.blocks, '오늘 있었던 일', ['회의']);
    assert(c.blocks === b.blocks && c.added === 0, '바뀐 것 없으면 그대로');
  });

  test('일기 구역이 없으면 끝에 제목과 함께 만든다', () => {
    const r = J.appendToSection([J.createBlock('text', '메모')], '오늘 있었던 일', ['A', 'A']);
    assertEqual(r.blocks.map((b) => [b.type, b.text]), [['text', '메모'], ['h2', '오늘 있었던 일'], ['bullet', 'A']]);
  });

  // ---------------------------------------------------------------- 결과 출력

  const failed = results.filter((r) => !r.ok);
  const summary = document.getElementById('summary');
  summary.textContent = failed.length ? `실패 ${failed.length}건 / 전체 ${results.length}건` : `모두 통과 (${results.length}건)`;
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
