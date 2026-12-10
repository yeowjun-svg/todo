/* MeetingCore · DocxExport 단위 테스트 — tests/meeting.html을 브라우저로 열면 실행된다. */
(function () {
  'use strict';

  const M = window.MeetingCore;
  const Core = window.TodoCore;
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

  // Claude 채팅이 요약 요청문대로 정리해 돌려준 결과(예시)
  const SAMPLE = `[회의 정보]
회의명: RF파워 출하 기준 협의
일시: 2026-09-29 14:00
장소: 아산 2공장 회의실
작성자: 발화자 6
참석자: 발화자 1, 발화자 2, 발화자 3, 발화자 6
소속 구분: 당사(발화자 1·3·6) / RST(발화자 2)

[1. 회의 목적 및 배경]
RF파워의 출력 임피던스 조건(50Ω/62Ω) 차이에 따른 편차와 출하 기준 정립을 위해 개최되었다.
아울러 발주·포캐스트의 구두 소통 문제도 함께 논의되었다.

[2. 주요 논의 내용]
## 2-1. 진행 현황
- 최근 입고분 점검 진행 중 (발1)
- 삼성 건 처리 완료 여부 확인 요청 (발1) [불명확]
## 2-2. 펌프 과열
- 냉각 대안
  - 배관 연장 시 가스 온도 약 20~30℃ 하락 (발8)
* 후속: 내부 검토(발6·8)

[3. 결정 사항]
- 기본은 50Ω로 제작 후 아산에서 판단한다.
- 신규 입고 10대는 양 조건 테스트를 원칙으로 한다.

[4. 액션 아이템]
| 번호 | 업무 내용 | 담당자 | 기한 | 상태 |
|---|---|---|---|---|
| 1 | 신규 입고분 양 조건 테스트 실시 | 발화자 2·6 (추정) | 2026-10-05 | 미완 |
| 2 | 하이닉스 PCN 일정 확인 | 발화자 3 | 10월 초 | 진행 |
| 3 | 회의록 공유 | 작성자 | 미정 | 초안 완료 |
※ 담당자·기한은 맥락상 추정했으며 확정 필요.

[5. 다음 회의]
일시: 2026-10-13 10:00
안건: 월별 소요 수량 리뷰
- 임피던스 테스트 결과

[6. 확인 필요 사항]
- 시험 파워 "10km"(10kW 추정)
- [x] 봉인지 수량 10개

※ 본 회의록은 녹취 내용을 AI가 자동 분석하여 작성한 문서입니다.`;

  // ---------------------------------------------------------------- 항목 분리

  test('parseMinutes: 회의 정보', () => {
    const m = M.parseMinutes(SAMPLE);
    assertEqual(m.title, 'RF파워 출하 기준 협의');
    assertEqual([m.date, m.time], ['2026-09-29', '14:00']);
    assertEqual(m.place, '아산 2공장 회의실');
    assertEqual(m.author, '발화자 6');
    assertEqual(m.attendees, '발화자 1, 발화자 2, 발화자 3, 발화자 6');
    assertEqual(m.affiliation, '당사(발화자 1·3·6) / RST(발화자 2)');
  });

  test('parseMinutes: 목적·논의·결정', () => {
    const m = M.parseMinutes(SAMPLE);
    assertEqual(m.purpose.split('\n').length, 2);
    assertEqual(m.discussion.split('\n'), [
      '## 진행 현황',
      '- 최근 입고분 점검 진행 중 (발1)',
      '- 삼성 건 처리 완료 여부 확인 요청 (발1) [불명확]',
      '## 펌프 과열',
      '- 냉각 대안',
      '  - 배관 연장 시 가스 온도 약 20~30℃ 하락 (발8)',
      '- 후속: 내부 검토(발6·8)',
    ]);
    assertEqual(m.decisions.split('\n'), [
      '기본은 50Ω로 제작 후 아산에서 판단한다.',
      '신규 입고 10대는 양 조건 테스트를 원칙으로 한다.',
    ]);
  });

  test('parseMinutes: 액션 아이템 표(머리행·구분행 제외, 기한·상태 해석)', () => {
    const m = M.parseMinutes(SAMPLE);
    assertEqual(m.actions.length, 3);
    const [a, b, c] = m.actions;
    assertEqual([a.task, a.assignee, a.dueText, a.dueDate, a.status],
      ['신규 입고분 양 조건 테스트 실시', '발화자 2·6 (추정)', '2026-10-05', '2026-10-05', 'todo']);
    assertEqual([b.dueText, b.dueDate, b.status], ['10월 초', null, 'doing']);
    assertEqual([c.dueText, c.dueDate, c.status], ['미정', null, 'done']);
    assertEqual(m.actionNote, '※ 담당자·기한은 맥락상 추정했으며 확정 필요.');
  });

  test('parseMinutes: 다음 회의·확인 필요·안내문', () => {
    const m = M.parseMinutes(SAMPLE);
    assertEqual(m.next, { when: '2026-10-13 10:00', date: '2026-10-13', agenda: '월별 소요 수량 리뷰\n임피던스 테스트 결과' });
    assertEqual(m.checks.map((c) => [c.text, c.done]), [['시험 파워 "10km"(10kW 추정)', false], ['봉인지 수량 10개', true]]);
    assertEqual(m.footer, '※ 본 회의록은 녹취 내용을 AI가 자동 분석하여 작성한 문서입니다.');
  });

  test('parseMinutes: 마크다운 제목·굵게·코드 블록으로 와도 나눈다', () => {
    const text = '```\n## 1. 회의 목적 및 배경\n**목적** 문단\n### 3. 결정 사항\n1. 첫 결정\n2. 둘째 결정\n## 4. 액션 아이템 (Action Items)\n- 보고서 작성 / 담당: 김철수 / 기한: 10월 5일\n```';
    const m = M.parseMinutes(text);
    assertEqual(m.purpose, '목적 문단');
    assertEqual(m.decisions, '첫 결정\n둘째 결정');
    assertEqual(m.actions.length, 1);
    assertEqual([m.actions[0].task, m.actions[0].assignee, m.actions[0].dueText], ['보고서 작성', '김철수', '10월 5일']);
  });

  test('sectionOf: 소제목(2-3.)이나 본문 속 단어는 큰 항목이 아니다', () => {
    assertEqual(M.sectionOf('2-3. 결정 지연 이슈'), null);
    assertEqual(M.sectionOf('- 결정 사항은 다음 회의로'), null);
    assertEqual(M.sectionOf('[3. 결정 사항]'), 'decisions');
    assertEqual(M.sectionOf('6. 확인 필요 사항 (전사 불명확 항목)'), 'checks');
    assertEqual(M.sectionOf('## 4. 액션 아이템 (Action Items)'), 'actions');
  });

  // ---------------------------------------------------------------- 날짜

  test('parseDate: 여러 표기와 연도 추정', () => {
    assertEqual(M.parseDate('2026-10-05'), '2026-10-05');
    assertEqual(M.parseDate('2026.10.5'), '2026-10-05');
    assertEqual(M.parseDate('2026년 10월 5일'), '2026-10-05');
    assertEqual(M.parseDate('10월 5일까지', '2026-09-29'), '2026-10-05');
    assertEqual(M.parseDate('10/5', '2026-09-29'), '2026-10-05');
    assertEqual(M.parseDate('1월 10일', '2026-12-20'), '2027-01-10', '해를 넘김');
    assertEqual(M.parseDate('10월 초', '2026-09-29'), null);
    assertEqual(M.parseDate('미정'), null);
    assertEqual(M.parseDate('2026-02-30'), null);
  });

  test('parseDateTime: 날짜와 시각 분리', () => {
    assertEqual(M.parseDateTime('2026년 9월 29일 (화) 14:00~15:30'), { date: '2026-09-29', time: '14:00~15:30' });
    assertEqual(M.parseDateTime('미정'), { date: null, time: '미정' });
  });

  test('dueInfo: 초과·임박(3일 이내)·여유·미정·완료', () => {
    const today = '2026-12-10';
    assertEqual(M.dueInfo('2026-12-08', today, 'todo').tone, 'overdue');
    assertEqual(M.dueInfo('2026-12-08', today, 'todo').label, '2일 지남');
    assertEqual(M.dueInfo('2026-12-10', today, 'doing').label, '오늘 마감');
    assertEqual(M.dueInfo('2026-12-13', today, 'todo').tone, 'imminent');
    assertEqual(M.dueInfo('2026-12-14', today, 'todo').tone, 'later');
    assertEqual(M.dueInfo(null, today, 'todo').tone, 'undecided');
    assertEqual(M.dueInfo('2026-12-01', today, 'done').tone, 'done');
  });

  // ---------------------------------------------------------------- 발화자

  test('findSpeakers: 발화자 N, 발N, 목록(·), 수량은 제외', () => {
    const m = M.parseMinutes(SAMPLE);
    assertEqual(M.findSpeakers(m), [1, 2, 3, 6, 8]);
    const only = { ...M.emptyMeeting(), purpose: '참석자 5명, 개발1팀, 발주 2건, 발화자 4' };
    assertEqual(M.findSpeakers(only), [4]);
  });

  test('replaceSpeakers: 실명으로 일괄 변경, 이름 없는 번호는 유지', () => {
    const names = { 1: '김철수', 2: '이영희', 6: '박민수' };
    assertEqual(M.replaceSpeakers('확인 요청 (발1)', names), '확인 요청 (김철수)');
    assertEqual(M.replaceSpeakers('발화자 2·6·8 (추정)', names), '이영희·박민수·발화자 8 (추정)');
    assertEqual(M.replaceSpeakers('(발6·8)', names), '(박민수·발8)');
    assertEqual(M.replaceSpeakers('발화자 1, 발화자 2', names), '김철수, 이영희');
    assertEqual(M.replaceSpeakers('발주 10건', names), '발주 10건');
  });

  test('renameSpeakers: 모든 칸에 적용하고 이름을 기억한다', () => {
    const m = M.renameSpeakers(M.parseMinutes(SAMPLE), { 1: '김철수', 2: '이영희', 3: '최수진', 6: '박민수', 8: '' });
    assertEqual(m.attendees, '김철수, 이영희, 최수진, 박민수');
    assertEqual(m.author, '박민수');
    assertEqual(m.actions[0].assignee, '이영희·박민수 (추정)');
    assert(m.discussion.includes('(김철수)'), '논의 내용');
    assert(m.discussion.includes('내부 검토(박민수·발8)'), '부분 적용');
    assertEqual(m.speakerNames, { 1: '김철수', 2: '이영희', 3: '최수진', 6: '박민수' });
    assertEqual(M.findSpeakers(m), [8]);
  });

  // ---------------------------------------------------------------- 상태 · 이월 · 다음 회의

  test('actionStatus: 회의 묶음 할 일의 단계 상태를 따른다', () => {
    const meeting = { ...M.emptyMeeting({ id: 'm' }), todoId: 'g', actions: [{ ...M.emptyAction(), id: 'a1', task: '일', status: 'todo' }] };
    let todos = Core.syncMeetingGroup([], { todoId: 'g', meetingId: 'm', title: '회의', items: M.groupItems(meeting) });
    assertEqual(M.actionStatus(meeting.actions[0], M.indexTodos(todos), meeting), 'todo');
    todos = Core.setSubtaskStatus(todos, 'g', 'a1', 'doing');
    assertEqual(M.actionStatus(meeting.actions[0], M.indexTodos(todos), meeting), 'doing');
    todos = Core.removeTodo(todos, 'g');
    assertEqual(M.actionStatus({ ...meeting.actions[0], status: 'done' }, M.indexTodos(todos), meeting), 'done', '묶음이 지워지면 저장된 상태');
  });

  test('groupItems · groupTitle: 빈 액션은 빼고, 제목이 없으면 날짜로', () => {
    const meeting = { ...M.emptyMeeting(), date: '2026-12-08', actions: [
      { ...M.emptyAction(), id: 'a', task: ' 보고 ', assignee: '김', dueDate: '2026-12-12', status: 'doing' },
      { ...M.emptyAction(), id: 'b', task: '  ' },
    ] };
    assertEqual(M.groupItems(meeting), [{ id: 'a', title: '보고', dueDate: '2026-12-12', assignee: '김', status: 'doing' }]);
    assertEqual(M.groupTitle(meeting), '12월 8일 회의');
    assertEqual(M.groupTitle({ ...meeting, title: '주간 회의' }), '주간 회의');
  });

  function meetingOn(id, date, actions, next) {
    return { ...M.emptyMeeting({ id, now: 1 }), date, actions, next: next || { when: '', date: null, agenda: '' } };
  }
  const act = (id, status, dueDate = null) => ({ ...M.emptyAction(), id, task: id, status, dueDate });

  test('carryOver: 앞선 회의들의 미완료 항목만', () => {
    const m1 = meetingOn('m1', '2026-11-01', [act('a', 'todo'), act('b', 'done')]);
    const m2 = meetingOn('m2', '2026-11-15', [act('c', 'doing', '2026-12-01')]);
    const m3 = meetingOn('m3', '2026-12-01', [act('d', 'todo')]);
    const rows = M.carryOver([m1, m2, m3], [], '2026-12-10', m3);
    assertEqual(rows.map((r) => r.action.id), ['c', 'a']);
    assertEqual(M.carryOver([m1, m2, m3], [], '2026-12-10').map((r) => r.action.id), ['c', 'd', 'a'], '마감 미정은 최근 회의부터');
  });

  test('collectActions: 초과 → 날짜순 → 미정 → 완료', () => {
    const m = meetingOn('m', '2026-12-01', [
      act('later', 'todo', '2026-12-20'), act('none', 'todo'), act('done', 'done', '2026-12-02'), act('over', 'todo', '2026-12-05'),
    ]);
    const rows = M.collectActions([m], [], '2026-12-10');
    assertEqual(rows.map((r) => r.action.id), ['over', 'later', 'none', 'done']);
    assertEqual(rows.map((r) => r.due.tone), ['overdue', 'later', 'undecided', 'done']);
  });

  test('upcomingMeeting: 오늘 이후 가장 가까운 일정, 없으면 최근 회의의 미정 일정', () => {
    const a = meetingOn('a', '2026-11-01', [], { when: '2026-12-20', date: '2026-12-20', agenda: 'A' });
    const b = meetingOn('b', '2026-12-01', [], { when: '2026-12-15', date: '2026-12-15', agenda: 'B' });
    const c = meetingOn('c', '2026-12-05', [], { when: '미정', date: null, agenda: 'C' });
    assertEqual(M.upcomingMeeting([a, b, c], '2026-12-10').meeting.id, 'b');
    assertEqual(M.upcomingMeeting([a, b, c], '2026-12-10').diff, 5);
    const past = meetingOn('p', '2026-11-01', [], { when: '2026-11-08', date: '2026-11-08', agenda: '' });
    assertEqual(M.upcomingMeeting([past, c], '2026-12-10').meeting.id, 'c');
    assertEqual(M.upcomingMeeting([past], '2026-12-10'), null);
  });

  test('matchesMeeting: 회의명·참석자·본문·액션에서 AND 검색', () => {
    const m = M.parseMinutes(SAMPLE);
    assert(M.matchesMeeting(m, M.parseQuery('펌프 과열')), '본문');
    assert(M.matchesMeeting(m, M.parseQuery('pcn')), '액션, 대소문자');
    assert(!M.matchesMeeting(m, M.parseQuery('펌프 없는말')), 'AND');
  });

  test('sanitizeMeetings: 깨진 데이터 정리', () => {
    const [m] = M.sanitizeMeetings([
      { id: 'x', title: 3, date: '2026-13-01', actions: [{ id: 'a', task: 'T', status: 'weird' }, { id: 'a' }, null], checks: [{ id: 'c', text: 'C', done: 1 }] },
      { title: 'id 없음' },
    ]);
    assertEqual([m.title, m.date, m.actions.length, m.actions[0].status, m.checks[0].done], ['', null, 1, 'todo', false]);
    assertEqual(M.sanitizeMeetings('nope'), []);
  });

  // ---------------------------------------------------------------- 문서 구조 · Word

  test('discussionBlocks: 소제목 번호를 2-1부터 다시 매긴다', () => {
    const blocks = M.discussionBlocks('## 가\n- 하나\n  - 둘\n## 2-7. 나\n- 셋');
    assertEqual(blocks, [
      { type: 'h', text: '2-1. 가' }, { type: 'li', level: 0, text: '하나' }, { type: 'li', level: 1, text: '둘' },
      { type: 'h', text: '2-2. 나' }, { type: 'li', level: 0, text: '셋' },
    ]);
  });

  test('decisionLines: ①② 번호', () => {
    assertEqual(M.decisionLines('가\n\n- 나'), ['① 가', '② 나']);
  });

  test('formatWhen · formatDue · fileName', () => {
    const m = M.parseMinutes(SAMPLE);
    assertEqual(M.formatWhen(m), '2026년 9월 29일 (화) 14:00');
    assertEqual(M.formatDue(m.actions[0], m.date), '10월 5일');
    assertEqual(M.formatDue(m.actions[1], m.date), '10월 초');
    assertEqual(M.fileName(m), '회의록_20260929.docx');
  });

  test('crc32: 알려진 값', () => {
    assertEqual(Docx.crc32(new TextEncoder().encode('123456789')).toString(16), 'cbf43926');
  });

  test('buildDocumentXml: 양식 요소(제목·표·주석·안내문·확인 완료 표시)', () => {
    const m = M.parseMinutes(SAMPLE);
    const xml = Docx.buildDocumentXml(m, (a) => a.status);
    assert(xml.includes('회  의  록'), '제목');
    assert(xml.includes('w:fill="D9E2F3"'), '표 머리 배경');
    assert(xml.includes('4. 액션 아이템 (Action Items)'), '액션 제목');
    assert(xml.includes('6. 확인 필요 사항 (전사 불명확 항목)'), '확인 제목');
    assert(xml.includes('봉인지 수량 10개 (확인 완료)'), '확인 완료 표시');
    assert(xml.includes('※ 담당자·기한은 맥락상 추정했으며 확정 필요.'), '표 아래 주석');
    assert(xml.includes('w:color="999999"/></w:pBdr><w:spacing w:before="300"/>'), '문서 끝 안내문');
    assert(xml.includes('① 기본은 50Ω'), '결정 번호');
    assert(xml.includes('>진행<'), '상태 칸');
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    assert(!doc.querySelector('parsererror'), 'XML 형식 오류');
  });

  test('buildDocx: ZIP 구조', () => {
    const bytes = Docx.buildDocx(M.parseMinutes(SAMPLE), (a) => a.status, Date.UTC(2026, 11, 10));
    const view = new DataView(bytes.buffer);
    assertEqual(view.getUint32(0, true), 0x04034b50, '첫 머리');
    assertEqual(view.getUint32(bytes.length - 22, true), 0x06054b50, '끝 레코드');
    assertEqual(view.getUint16(bytes.length - 12, true), 12, '파일 수');
    // 자동 점검용으로 남겨 둔다
    let binary = '';
    for (const b of bytes) binary += String.fromCharCode(b);
    document.getElementById('docx-sample').textContent = btoa(binary);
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
