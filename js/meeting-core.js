/**
 * MeetingCore — 회의록의 순수 로직 (DOM에 의존하지 않음).
 *
 * 흐름: 음성 변환 원문 → (Claude 채팅에서 요약 요청문으로 정리) → 정리본을 붙여넣기 → parseMinutes로 항목별 분리.
 * AI API는 쓰지 않는다. 정리본의 양식(PROMPT 참고)을 규칙으로 나눈다.
 *
 * Meeting 형태: {
 *   id, createdAt, updatedAt,
 *   title(회의명), date('YYYY-MM-DD'|null), time(시각 등 일시의 나머지), place, author, attendees, affiliation(소속 구분),
 *   purpose: string,        // 1. 회의 목적 및 배경 — 줄마다 한 문단
 *   discussion: string,     // 2. 주요 논의 내용 — '## 소제목', '- 항목', '  - 하위 항목'
 *   decisions: string,      // 3. 결정 사항 — 한 줄에 하나
 *   actions: Array<{ id, task, assignee, dueText, dueDate, status, todoId }>,  // 4. 액션 아이템
 *                           // (todoId는 이전 버전에서 액션마다 할 일을 만들던 때의 연결 — 지금은 묶음으로 옮긴다)
 *   todoId: string|null,    // 이 회의의 액션 아이템을 단계로 묶은 할 일(회의 묶음). 단계 id = 액션 id
 *   actionNote: string,     // 액션 아이템 표 아래 주석
 *   next: { when, date, agenda },  // 5. 다음 회의 — when은 일시 원문, date는 해석한 날짜(없으면 null)
 *   checks: Array<{ id, text, done }>,  // 6. 확인 필요 사항(체크리스트)
 *   footer: string,         // 문서 끝 안내문
 *   speakerNames: { [번호]: 이름 }  // 지금까지 적용한 발화자 실명
 * }
 */
(function (global) {
  'use strict';

  const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
  const DAY_MS = 24 * 60 * 60 * 1000;
  const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
  const STATUSES = Object.freeze(['todo', 'doing', 'done']);
  const STATUS_LABELS = Object.freeze({ todo: '미완', doing: '진행', done: '완료' });
  const IMMINENT_DAYS = 3; // 마감까지 이 일수 이하로 남으면 '임박'
  const CIRCLED = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳';

  const DEFAULT_ACTION_NOTE = '※ 담당자·기한은 전사본에서 명시적으로 지정되지 않아 맥락상 추정했으며 확정 필요.';
  const DEFAULT_FOOTER =
    '※ 본 회의록은 녹취 내용을 AI가 자동 분석하여 작성한 문서입니다. 전사 품질이 낮아 다수 항목이 추정이므로, 내용의 정확성은 원본 녹취를 기준으로 검토하시기 바랍니다.';

  /** 정리본의 큰 항목. 제목에서 번호·괄호·기호를 떼어 낸 뒤 이 규칙과 통째로 맞춰 본다. */
  const SECTIONS = [
    { key: 'info', re: /^회의\s*(정보|개요)$/ },
    { key: 'purpose', re: /^(회의\s*)?목적(\s*및\s*배경)?$/ },
    { key: 'discussion', re: /^(주요\s*)?논의(\s*내용)?$/ },
    { key: 'decisions', re: /^결정(\s*사항)?$/ },
    { key: 'actions', re: /^(액션\s*아이템|action\s*items?)(\s*\(.*\))?$/i },
    { key: 'next', re: /^다음\s*회의(\s*일정)?$/ },
    { key: 'checks', re: /^확인\s*필요(\s*사항)?(\s*\(.*\))?$/ },
  ];

  const INFO_KEYS = {
    회의명: 'title', 회의제목: 'title', 제목: 'title',
    일시: 'datetime', 날짜: 'datetime', 회의일시: 'datetime',
    장소: 'place', 회의장소: 'place',
    작성자: 'author',
    참석자: 'attendees',
    소속구분: 'affiliation', 소속: 'affiliation',
  };

  // ---------------------------------------------------------------- 공통

  function createId() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') return global.crypto.randomUUID();
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  const str = (value) => (typeof value === 'string' ? value : '');

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function makeDate(y, m, d) {
    const date = new Date(Date.UTC(y, m - 1, d));
    if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
    return `${y}-${pad2(m)}-${pad2(d)}`;
  }

  function validDate(value) {
    if (typeof value !== 'string') return null;
    const match = DATE_RE.exec(value);
    return match ? makeDate(Number(match[1]), Number(match[2]), Number(match[3])) : null;
  }

  function daysBetween(from, to) {
    const utc = (s) => Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)));
    return Math.round((utc(to) - utc(from)) / DAY_MS);
  }

  /** '2026-09-29' → '2026년 9월 29일 (화)' */
  function formatDateLong(date) {
    const [y, m, d] = date.split('-').map(Number);
    return `${y}년 ${m}월 ${d}일 (${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]})`;
  }

  /** '2026-10-05' → '10월 5일' (기준 연도와 다르면 연도까지) */
  function formatDateShort(date, baseDate) {
    const [y, m, d] = date.split('-').map(Number);
    const sameYear = baseDate && Number(baseDate.slice(0, 4)) === y;
    return sameYear ? `${m}월 ${d}일` : `${y}년 ${m}월 ${d}일`;
  }

  /** 마크다운 강조(**굵게**, __굵게__, `코드`)를 걷어 낸다. */
  function stripInline(text) {
    return text.replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1').replace(/`([^`]+)`/g, '$1');
  }

  // ---------------------------------------------------------------- 날짜 해석

  /**
   * 기한 문구에서 날짜를 찾는다. 'YYYY-MM-DD', 'YYYY.M.D', 'YYYY년 M월 D일', 'M월 D일', 'M/D'.
   * 연도가 없으면 기준일(회의 날짜)의 연도로 보고, 기준일보다 한 달 넘게 앞서면 다음 해로 본다.
   * '10월 초', '미정', '입고 즉시'처럼 날짜가 아니면 null.
   */
  function parseDate(text, baseDate) {
    if (typeof text !== 'string') return null;
    const t = text.trim();
    let m = /(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})\s*일?/.exec(t);
    if (m) return makeDate(Number(m[1]), Number(m[2]), Number(m[3]));
    m = /(?:^|[^\d])(\d{1,2})\s*월\s*(\d{1,2})\s*일/.exec(t) || /(?:^|[^\d/])(\d{1,2})\/(\d{1,2})(?![\d/])/.exec(t);
    if (!m) return null;
    const base = validDate(baseDate);
    let year = base ? Number(base.slice(0, 4)) : new Date().getFullYear();
    let date = makeDate(year, Number(m[1]), Number(m[2]));
    if (date && base && daysBetween(base, date) < -31) date = makeDate(year + 1, Number(m[1]), Number(m[2]));
    return date;
  }

  /** '2026년 9월 29일 (화) 14:00' → { date: '2026-09-29', time: '14:00' }. 날짜가 없으면 date: null, time: 원문. */
  function parseDateTime(text) {
    const t = str(text).trim();
    const m = /(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})\s*일?/.exec(t);
    if (!m) return { date: null, time: t };
    const date = makeDate(Number(m[1]), Number(m[2]), Number(m[3]));
    if (!date) return { date: null, time: t };
    const rest = (t.slice(0, m.index) + ' ' + t.slice(m.index + m[0].length))
      .replace(/\(\s*[일월화수목금토]\s*(요일)?\s*\)/, '')
      .replace(/\s+/g, ' ')
      .trim();
    return { date, time: rest };
  }

  /** 상태 문구 → 'todo' | 'doing' | 'done' */
  function parseStatus(text) {
    const t = str(text).replace(/\s+/g, '');
    if (/완료|done|종료/i.test(t)) return 'done';
    if (/진행|doing|착수/i.test(t)) return 'doing';
    return 'todo';
  }

  // ---------------------------------------------------------------- 정리본 → 항목 분리

  /** 줄이 큰 항목 제목이면 그 key, 아니면 null. '2-1.' 같은 소제목은 큰 항목이 아니다. */
  function sectionOf(line) {
    let t = stripInline(line.trim());
    if (!t) return null;
    if (/^#{0,6}\s*\d+\s*-\s*\d+/.test(t)) return null;
    t = t
      .replace(/^#{1,6}\s*/, '')
      .replace(/^[[【]\s*/, '')
      .replace(/\s*[\]】]\s*:?$/, '')
      .replace(/^(\d{1,2}|[①-⑩]|[IVX]+)\s*[.)]?\s*/, '')
      .replace(/:$/, '')
      .trim();
    for (const section of SECTIONS) if (section.re.test(t)) return section.key;
    return null;
  }

  /** 글머리표(-, *, •, ·, ▪, ○, ◦, ①…, 1.)를 떼어 낸 본문. */
  function stripBullet(text) {
    return text
      .replace(/^\s*(?:[-*•·▪○◦●■□▶►]|\d{1,2}[.)](?!\d)|[①-⑳])\s*/, '')
      .trim();
  }

  /** 'key: value' 또는 '| key | value |' → [key, value]. 아니면 null. */
  function keyValue(line) {
    let t = stripInline(line.trim());
    if (t.startsWith('|')) {
      const cells = splitRow(t);
      if (cells.length >= 2 && !/^-+$/.test(cells[0])) return [cells[0], cells.slice(1).join(' ').trim()];
      return null;
    }
    t = stripBullet(t);
    const m = /^([^:：]{1,12})[:：]\s*(.*)$/.exec(t);
    return m ? [m[1].trim(), m[2].trim()] : null;
  }

  function splitRow(line) {
    let t = line.trim();
    if (t.includes('|')) {
      if (t.startsWith('|')) t = t.slice(1);
      if (t.endsWith('|')) t = t.slice(0, -1);
      return t.split('|').map((c) => stripInline(c.trim()));
    }
    return t.split('\t').map((c) => stripInline(c.trim()));
  }

  /** 논의 내용 한 줄을 저장 형식('## 소제목' / '- 항목' / '  - 하위 항목')으로. */
  function normalizeDiscussionLine(raw) {
    const line = raw.replace(/\t/g, '  ');
    const t = stripInline(line.trim());
    if (!t) return null;
    const heading = /^(?:#{1,6}\s*)?(?:\d+\s*-\s*\d+\s*[.)]?\s*)(.+)$/.exec(t) || /^#{1,6}\s*(.+)$/.exec(t);
    if (heading) return '## ' + heading[1].trim();
    const indent = /^\s*/.exec(line)[0].length;
    const text = stripBullet(t);
    if (!text) return null;
    return (indent >= 2 ? '  - ' : '- ') + text;
  }

  /**
   * 정리본 텍스트를 회의록 초안으로 나눈다. 저장 전 화면에서 고칠 수 있도록 모든 칸을 채워 돌려준다.
   * options: { id, now, today }
   */
  function parseMinutes(text, options = {}) {
    const meeting = emptyMeeting(options);
    meeting.actionNote = '';
    meeting.footer = '';
    const buckets = { info: [], purpose: [], discussion: [], decisions: [], actions: [], next: [], checks: [] };
    let current = 'info';
    const lines = str(text).replace(/\r\n?/g, '\n').split('\n');
    for (const raw of lines) {
      if (/^\s*```/.test(raw)) continue; // 코드 블록 표시
      if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(raw)) continue; // 구분선
      const key = sectionOf(raw);
      if (key) {
        current = key;
        continue;
      }
      const t = stripInline(raw.trim());
      if (/^#?\s*회\s*의\s*록$/.test(t)) continue; // 문서 제목
      if (/^※\s*본\s*회의록은/.test(t)) {
        meeting.footer = t;
        continue;
      }
      buckets[current].push(raw);
    }

    // 회의 정보
    for (const line of buckets.info) {
      const kv = keyValue(line);
      if (!kv) continue;
      const field = INFO_KEYS[kv[0].replace(/\s+/g, '')];
      if (!field) continue;
      if (field === 'datetime') Object.assign(meeting, parseDateTime(kv[1]));
      else meeting[field] = kv[1];
    }

    // 1. 목적 및 배경: 빈 줄을 빼고 줄마다 한 문단
    meeting.purpose = buckets.purpose.map((l) => stripBullet(stripInline(l.trim()))).filter(Boolean).join('\n');

    // 2. 주요 논의
    meeting.discussion = buckets.discussion.map(normalizeDiscussionLine).filter(Boolean).join('\n');

    // 3. 결정 사항
    meeting.decisions = buckets.decisions.map((l) => stripBullet(stripInline(l.trim()))).filter(Boolean).join('\n');

    // 4. 액션 아이템
    const notes = [];
    for (const line of buckets.actions) {
      const t = stripInline(line.trim());
      if (!t) continue;
      if (t.startsWith('※')) {
        notes.push(t);
        continue;
      }
      const action = parseActionRow(t, meeting.date);
      if (action) meeting.actions.push(action);
    }
    meeting.actionNote = notes.join('\n');

    // 5. 다음 회의
    const agenda = [];
    for (const line of buckets.next) {
      const t = stripBullet(stripInline(line.trim()));
      if (!t) continue;
      const kv = /^(일시|날짜|일정|안건|의제)\s*[:：]\s*(.*)$/.exec(t);
      if (kv && /일시|날짜|일정/.test(kv[1])) meeting.next.when = kv[2].trim();
      else agenda.push(kv ? kv[2].trim() : t);
    }
    meeting.next.agenda = agenda.join('\n');
    meeting.next.date = parseDate(meeting.next.when, meeting.date);

    // 6. 확인 필요 사항
    for (const line of buckets.checks) {
      let t = stripInline(line.trim());
      if (!t) continue;
      const done = /^[-*]?\s*(\[[xX✓v]\]|☑|✅)/.test(t);
      t = stripBullet(t.replace(/^[-*]?\s*(\[[ xX✓v]?\]|☐|☑|✅)\s*/, '')).trim();
      if (t) meeting.checks.push({ id: createId(), text: t, done });
    }
    return meeting;
  }

  /** 액션 아이템 한 줄(표의 행 또는 '-' 목록) → action. 머리행·구분행은 null. */
  function parseActionRow(line, baseDate) {
    let cells;
    if (line.includes('|') || line.includes('\t')) {
      cells = splitRow(line);
      if (cells.every((c) => /^:?-{2,}:?$/.test(c) || c === '')) return null; // |---|---|
      if (cells.some((c) => /^(업무\s*내용|담당자?|기한|상태)$/.test(c))) return null; // 머리행
    } else {
      // '- 업무 내용 / 담당: 김철수 / 기한: 10월 5일 / 상태: 미완' 형태
      const parts = stripBullet(line).split(/\s+\/\s+|\s*;\s*/);
      const fields = { task: parts[0] };
      for (const part of parts.slice(1)) {
        const kv = /^(담당자?|기한|마감|상태)\s*[:：]\s*(.*)$/.exec(part.trim());
        if (!kv) fields.task += ' / ' + part;
        else if (kv[1].startsWith('담당')) fields.assignee = kv[2];
        else if (kv[1] === '상태') fields.status = kv[2];
        else fields.due = kv[2];
      }
      cells = ['', fields.task, fields.assignee || '', fields.due || '', fields.status || ''];
    }
    if (cells.length >= 5) {
      if (!/^\d*$/.test(cells[0])) cells = ['', ...cells];
    } else {
      cells = ['', ...cells];
    }
    const [, task, assignee = '', due = '', status = ''] = cells;
    if (!task) return null;
    return {
      id: createId(),
      task: task.trim(),
      assignee: assignee.trim(),
      dueText: due.trim() || '미정',
      dueDate: parseDate(due, baseDate),
      status: parseStatus(status),
      todoId: null,
    };
  }

  // ---------------------------------------------------------------- 발화자 이름

  // '발화자 2', '발화자 2·6·8', '발1', '발6·8', '참석자 3', '화자 1' — 앞 글자가 한글·영문이면(예: '개발1팀') 제외,
  // 뒤에 '명·개·대·시…'가 오면 수량으로 보고 제외한다.
  const SPEAKER_RE = /(?<![가-힣A-Za-z0-9])(발화자|참석자|화자|발)\s?(\d{1,2}(?:\s?[·,]\s?\d{1,2})*)(?!\d)/g;

  function speakerMatches(text) {
    const found = [];
    SPEAKER_RE.lastIndex = 0;
    let m;
    while ((m = SPEAKER_RE.exec(text))) {
      const label = m[1];
      const list = m[2];
      const after = text.slice(m.index + m[0].length);
      if (/^\s?(명|인|개|대|분|시|월|일|년|번|차|회|건|%)/.test(after)) continue;
      found.push({ index: m.index, length: m[0].length, label, list, numbers: list.split(/\s?[·,]\s?/).map(Number) });
    }
    return found;
  }

  /** 회의록의 모든 글에서 발화자 번호를 찾는다(오름차순). */
  function findSpeakers(meeting) {
    const set = new Set();
    for (const text of meetingTexts(meeting)) {
      for (const match of speakerMatches(text)) match.numbers.forEach((n) => set.add(n));
    }
    return Array.from(set).sort((a, b) => a - b);
  }

  /** 글 안의 '발화자 N' · '발N'을 실명으로 바꾼다. 이름이 없는 번호는 그대로 둔다. */
  function replaceSpeakers(text, names) {
    if (!text) return text;
    const matches = speakerMatches(text);
    if (!matches.length) return text;
    let out = '';
    let last = 0;
    for (const match of matches) {
      const named = match.numbers.map((n) => (names[n] || '').trim());
      if (named.every((name) => !name)) continue;
      const sep = match.list.includes(',') ? ', ' : '·';
      const parts = match.numbers.map((n, i) =>
        named[i] ? named[i] : match.label === '발' ? `발${n}` : `${match.label} ${n}`
      );
      out += text.slice(last, match.index) + parts.join(sep);
      last = match.index + match.length;
    }
    return out + text.slice(last);
  }

  /** 회의록 전체(모든 칸)에 발화자 실명을 적용한 새 회의록. names: { 번호: 이름 } */
  function renameSpeakers(meeting, names) {
    const clean = {};
    for (const [n, name] of Object.entries(names || {})) {
      if (typeof name === 'string' && name.trim()) clean[n] = name.trim();
    }
    if (!Object.keys(clean).length) return meeting;
    const r = (text) => replaceSpeakers(text, clean);
    return {
      ...meeting,
      title: r(meeting.title),
      place: r(meeting.place),
      author: r(meeting.author),
      attendees: r(meeting.attendees),
      affiliation: r(meeting.affiliation),
      purpose: r(meeting.purpose),
      discussion: r(meeting.discussion),
      decisions: r(meeting.decisions),
      actions: meeting.actions.map((a) => ({ ...a, task: r(a.task), assignee: r(a.assignee) })),
      actionNote: r(meeting.actionNote),
      next: { ...meeting.next, when: r(meeting.next.when), agenda: r(meeting.next.agenda) },
      checks: meeting.checks.map((c) => ({ ...c, text: r(c.text) })),
      speakerNames: { ...meeting.speakerNames, ...clean },
    };
  }

  function meetingTexts(meeting) {
    return [
      meeting.title, meeting.place, meeting.author, meeting.attendees, meeting.affiliation,
      meeting.purpose, meeting.discussion, meeting.decisions, meeting.actionNote,
      meeting.next.when, meeting.next.agenda,
      ...meeting.actions.flatMap((a) => [a.task, a.assignee]),
      ...meeting.checks.map((c) => c.text),
    ].filter(Boolean);
  }

  // ---------------------------------------------------------------- 문서 구조(화면 미리보기 · Word 공용)

  /** 논의 내용 → [{ type: 'h', text } | { type: 'li', level: 0|1, text }]. 소제목 번호는 2-1, 2-2… 로 다시 매긴다. */
  function discussionBlocks(text) {
    const blocks = [];
    let h = 0;
    for (const line of str(text).split('\n')) {
      const normalized = normalizeDiscussionLine(line);
      if (!normalized) continue;
      if (normalized.startsWith('## ')) {
        h += 1;
        blocks.push({ type: 'h', text: `2-${h}. ${normalized.slice(3)}` });
      } else if (normalized.startsWith('  - ')) {
        blocks.push({ type: 'li', level: 1, text: normalized.slice(4) });
      } else {
        blocks.push({ type: 'li', level: 0, text: normalized.slice(2) });
      }
    }
    return blocks;
  }

  /** 결정 사항 → ['① …', '② …'] */
  function decisionLines(text) {
    return str(text)
      .split('\n')
      .map((l) => stripBullet(l.trim()))
      .filter(Boolean)
      .map((l, i) => (i < CIRCLED.length ? CIRCLED[i] : `(${i + 1})`) + ' ' + l);
  }

  function paragraphs(text) {
    return str(text).split('\n').map((l) => l.trim()).filter(Boolean);
  }

  /** 정보 표의 '일시' 칸 */
  function formatWhen(meeting) {
    if (!meeting.date) return meeting.time || '';
    return formatDateLong(meeting.date) + (meeting.time ? ' ' + meeting.time : '');
  }

  /** 액션 아이템 표의 '기한' 칸 */
  function formatDue(action, baseDate) {
    if (action.dueDate) return formatDateShort(action.dueDate, baseDate);
    return (action.dueText || '').trim() || '미정';
  }

  /** 저장 파일 이름: 회의록_YYYYMMDD.docx (날짜가 없으면 오늘) */
  function fileName(meeting, today) {
    const date = (meeting.date || today || '').replace(/-/g, '');
    return `회의록_${date || '날짜없음'}.docx`;
  }

  // ---------------------------------------------------------------- 상태 · 마감

  /** 회의 묶음 할 일에서 이 액션 아이템에 해당하는 단계(없으면 null) */
  function linkedSubtask(action, todosById, meeting) {
    const group = meeting && meeting.todoId && todosById ? todosById.get(meeting.todoId) : null;
    return group ? group.subtasks.find((s) => s.id === action.id) || null : null;
  }

  /** 액션 아이템의 현재 상태. 회의 묶음 할 일에 단계로 들어 있으면 그 단계의 상태를 따른다. */
  function actionStatus(action, todosById, meeting) {
    const sub = linkedSubtask(action, todosById, meeting);
    if (sub) return sub.completed ? 'done' : sub.doing ? 'doing' : 'todo';
    return STATUSES.includes(action.status) ? action.status : 'todo';
  }

  /** 회의 묶음 할 일로 보낼 액션 아이템 목록(내용이 빈 행은 뺀다) */
  function groupItems(meeting) {
    return meeting.actions
      .filter((a) => a.task.trim())
      .map((a) => ({ id: a.id, title: a.task.trim(), dueDate: a.dueDate, assignee: a.assignee.trim(), status: a.status }));
  }

  /** 회의 묶음 할 일의 제목 */
  function groupTitle(meeting) {
    if (meeting.title.trim()) return meeting.title.trim();
    return meeting.date ? `${formatDateShort(meeting.date, meeting.date)} 회의` : '회의 액션 아이템';
  }

  /**
   * 마감 상태: 'done'(완료) | 'undecided'(미정) | 'overdue'(초과) | 'imminent'(임박: 오늘~3일) | 'later'
   * label: '3일 지남' · '오늘 마감' · 'D-2' · '10월 5일' · '미정'
   */
  function dueInfo(dueDate, today, status) {
    if (!dueDate) return { tone: status === 'done' ? 'done' : 'undecided', label: '미정', diff: null };
    const diff = daysBetween(today, dueDate);
    const short = formatDateShort(dueDate, today);
    if (status === 'done') return { tone: 'done', label: short, diff };
    if (diff < 0) return { tone: 'overdue', label: `${-diff}일 지남`, diff };
    if (diff === 0) return { tone: 'imminent', label: '오늘 마감', diff };
    if (diff <= IMMINENT_DAYS) return { tone: 'imminent', label: `D-${diff}`, diff };
    return { tone: 'later', label: short, diff };
  }

  /** 할 일 목록 → Map(id → 할 일) */
  function indexTodos(todos) {
    return new Map((todos || []).map((t) => [t.id, t]));
  }

  /**
   * 모든 회의의 액션 아이템을 한 줄로 모은다. 연결된 할 일이 있으면 그 할 일의 제목·담당자·마감을 쓴다.
   * 결과: [{ meeting, action, todo, task, assignee, dueDate, dueText, status, due }]
   * 정렬: 초과 → 임박 → 날짜순 → 미정 → 완료
   */
  function collectActions(meetings, todos, today) {
    const byId = indexTodos(todos);
    const rows = [];
    for (const meeting of meetings) {
      const group = meeting.todoId ? byId.get(meeting.todoId) || null : null;
      for (const action of meeting.actions) {
        if (!action.task.trim()) continue;
        const sub = linkedSubtask(action, byId, meeting);
        const status = actionStatus(action, byId, meeting);
        const dueDate = action.dueDate;
        rows.push({
          meeting,
          action,
          todo: sub ? group : null,
          task: action.task,
          assignee: action.assignee,
          dueDate,
          dueText: dueDate ? '' : action.dueText,
          status,
          due: dueInfo(dueDate, today, status),
        });
      }
    }
    const rank = (r) => (r.status === 'done' ? 3 : r.dueDate ? 0 : 2);
    return rows.sort((a, b) => {
      if (rank(a) !== rank(b)) return rank(a) - rank(b);
      if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) return a.dueDate < b.dueDate ? -1 : 1;
      return meetingOrder(b.meeting, a.meeting);
    });
  }

  /** 회의 선후 비교(날짜 → 만든 시각). a가 뒤면 양수. */
  function meetingOrder(a, b) {
    const da = a.date || '';
    const db = b.date || '';
    if (da !== db) return da < db ? -1 : 1;
    return (a.createdAt || 0) - (b.createdAt || 0);
  }

  /** 최근 회의가 먼저 오도록 정렬한 새 배열 */
  function sortMeetings(meetings) {
    return meetings.slice().sort((a, b) => meetingOrder(b, a));
  }

  /**
   * 이 회의보다 앞선 회의들의 미완료 액션 아이템(이월 항목).
   * meeting이 없으면 모든 회의의 미완료 항목.
   */
  function carryOver(meetings, todos, today, meeting) {
    return collectActions(meetings, todos, today).filter((row) => {
      if (row.status === 'done') return false;
      if (!meeting) return true;
      return row.meeting.id !== meeting.id && meetingOrder(row.meeting, meeting) < 0;
    });
  }

  /**
   * 다음 회의 일정: 오늘 이후 가장 가까운 날짜. 없으면 가장 최근 회의에 적힌 '미정' 일정.
   * 결과: { meeting, date, when, agenda, diff } | null
   */
  function upcomingMeeting(meetings, today) {
    let best = null;
    for (const meeting of meetings) {
      const date = meeting.next.date;
      if (!date || date < today) continue;
      if (!best || date < best.date) best = { meeting, date };
    }
    if (best) {
      const m = best.meeting;
      return { meeting: m, date: best.date, when: m.next.when, agenda: m.next.agenda, diff: daysBetween(today, best.date) };
    }
    const latest = sortMeetings(meetings).find((m) => m.next.when || m.next.agenda);
    if (!latest || (latest.next.date && latest.next.date < today)) return null;
    return { meeting: latest, date: null, when: latest.next.when, agenda: latest.next.agenda, diff: null };
  }

  function uncheckedChecks(meeting) {
    return meeting.checks.filter((c) => !c.done);
  }

  // ---------------------------------------------------------------- 검색

  function parseQuery(query) {
    if (typeof query !== 'string') return [];
    return Array.from(new Set(query.normalize('NFC').toLowerCase().split(/\s+/).filter(Boolean)));
  }

  /** 모든 키워드가 회의록 어딘가(회의명·참석자·본문·액션·확인 사항)에 있으면 true. */
  function matchesMeeting(meeting, terms) {
    if (!terms.length) return true;
    const haystack = [...meetingTexts(meeting), meeting.date || '', meeting.time || '']
      .join('\n').normalize('NFC').toLowerCase();
    return terms.every((term) => haystack.includes(term));
  }

  // ---------------------------------------------------------------- 저장

  function emptyMeeting(options = {}) {
    const now = options.now ?? Date.now();
    return {
      id: options.id ?? createId(),
      createdAt: now,
      updatedAt: now,
      title: '',
      date: null,
      time: '',
      place: '',
      author: '',
      attendees: '',
      affiliation: '',
      purpose: '',
      discussion: '',
      decisions: '',
      actions: [],
      actionNote: DEFAULT_ACTION_NOTE,
      next: { when: '', date: null, agenda: '' },
      checks: [],
      footer: DEFAULT_FOOTER,
      speakerNames: {},
      todoId: null,
    };
  }

  function emptyAction() {
    return { id: createId(), task: '', assignee: '', dueText: '미정', dueDate: null, status: 'todo', todoId: null };
  }

  function sanitizeMeeting(item) {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.id) return null;
    const base = emptyMeeting({ id: item.id, now: Number.isFinite(item.createdAt) ? item.createdAt : 0 });
    const next = item.next && typeof item.next === 'object' ? item.next : {};
    const seen = new Set();
    const actions = (Array.isArray(item.actions) ? item.actions : []).filter((a) => {
      if (!a || typeof a !== 'object' || typeof a.id !== 'string' || seen.has(a.id)) return false;
      seen.add(a.id);
      return true;
    });
    const names = {};
    if (item.speakerNames && typeof item.speakerNames === 'object') {
      for (const [n, name] of Object.entries(item.speakerNames)) if (typeof name === 'string') names[n] = name;
    }
    return {
      ...base,
      updatedAt: Number.isFinite(item.updatedAt) ? item.updatedAt : base.createdAt,
      title: str(item.title),
      date: validDate(item.date),
      time: str(item.time),
      place: str(item.place),
      author: str(item.author),
      attendees: str(item.attendees),
      affiliation: str(item.affiliation),
      purpose: str(item.purpose),
      discussion: str(item.discussion),
      decisions: str(item.decisions),
      actions: actions.map((a) => ({
        id: a.id,
        task: str(a.task),
        assignee: str(a.assignee),
        dueText: str(a.dueText),
        dueDate: validDate(a.dueDate),
        status: STATUSES.includes(a.status) ? a.status : 'todo',
        todoId: typeof a.todoId === 'string' && a.todoId ? a.todoId : null,
      })),
      actionNote: typeof item.actionNote === 'string' ? item.actionNote : base.actionNote,
      next: { when: str(next.when), date: validDate(next.date), agenda: str(next.agenda) },
      checks: (Array.isArray(item.checks) ? item.checks : [])
        .filter((c) => c && typeof c === 'object' && typeof c.id === 'string')
        .map((c) => ({ id: c.id, text: str(c.text), done: c.done === true })),
      footer: typeof item.footer === 'string' ? item.footer : base.footer,
      speakerNames: names,
      todoId: typeof item.todoId === 'string' && item.todoId ? item.todoId : null,
    };
  }

  function sanitizeMeetings(value) {
    if (!Array.isArray(value)) return [];
    const seen = new Set();
    const out = [];
    for (const item of value) {
      const meeting = sanitizeMeeting(item);
      if (!meeting || seen.has(meeting.id)) continue;
      seen.add(meeting.id);
      out.push(meeting);
    }
    return out;
  }

  function loadMeetings(storage, key) {
    if (!storage) return [];
    try {
      const raw = storage.getItem(key);
      return raw ? sanitizeMeetings(JSON.parse(raw)) : [];
    } catch {
      return [];
    }
  }

  function saveMeetings(storage, key, meetings) {
    if (!storage) return false;
    try {
      storage.setItem(key, JSON.stringify(meetings));
      return true;
    } catch {
      return false;
    }
  }

  // ---------------------------------------------------------------- 요약 요청문(Claude 채팅용)

  const PROMPT = `아래 회의 녹취(음성 변환) 원문을 회의록으로 정리해 주세요.

[작성 규칙]
- 아래 [출력 양식]의 항목 제목과 순서를 그대로 지키고, 양식 밖의 설명·인사말·마크다운 굵게(**)는 쓰지 마세요.
- 발화자는 원문의 번호를 그대로 쓰고 실명을 추측하지 마세요. 본문에서는 (발1), (발2·6)처럼 줄여 씁니다.
- 원문이 불명확해 추정한 내용은 끝에 [불명확]을 붙이고, 그런 항목은 '6. 확인 필요 사항'에도 모아 주세요.
- 주요 논의 내용은 주제별 소제목(## 2-1. …)으로 묶고, 항목은 "- "로, 하위 항목은 두 칸 들여 "  - "로 씁니다.
- 결정 사항은 한 줄에 하나씩 "- "로 씁니다.
- 액션 아이템은 표로 쓰고, 기한은 날짜가 언급되면 YYYY-MM-DD, 언급이 없으면 "미정"으로 씁니다. 상태는 모두 "미완"으로 씁니다.
- 담당자·기한을 맥락으로 추정했다면 "(추정)"을 붙이세요.
- 다음 회의 일시가 정해졌으면 YYYY-MM-DD HH:MM, 정해지지 않았으면 "미정"으로 씁니다.

[출력 양식]
[회의 정보]
회의명:
일시: YYYY-MM-DD HH:MM
장소:
작성자:
참석자: 발화자 1, 발화자 2, …
소속 구분:

[1. 회의 목적 및 배경]
(2~3문장 문단. 문단마다 줄 바꿈)

[2. 주요 논의 내용]
## 2-1. 소제목
- 논의 내용 (발1)
  - 하위 내용

[3. 결정 사항]
- 결정 내용

[4. 액션 아이템]
| 번호 | 업무 내용 | 담당자 | 기한 | 상태 |
| 1 | 업무 내용 | 발화자 2 | 미정 | 미완 |
※ 담당자·기한 관련 주석(필요할 때만)

[5. 다음 회의]
일시:
안건:

[6. 확인 필요 사항]
- 확인이 필요한 내용

[녹취 원문]
(여기에 음성 변환 원문을 붙여넣으세요)
`;

  global.MeetingCore = Object.freeze({
    STATUSES,
    STATUS_LABELS,
    IMMINENT_DAYS,
    DEFAULT_ACTION_NOTE,
    DEFAULT_FOOTER,
    PROMPT,
    createId,
    parseDate,
    parseDateTime,
    parseStatus,
    parseMinutes,
    sectionOf,
    findSpeakers,
    replaceSpeakers,
    renameSpeakers,
    discussionBlocks,
    decisionLines,
    paragraphs,
    formatDateLong,
    formatDateShort,
    formatWhen,
    formatDue,
    fileName,
    actionStatus,
    linkedSubtask,
    groupItems,
    groupTitle,
    dueInfo,
    indexTodos,
    collectActions,
    sortMeetings,
    carryOver,
    upcomingMeeting,
    uncheckedChecks,
    parseQuery,
    matchesMeeting,
    emptyMeeting,
    emptyAction,
    sanitizeMeetings,
    loadMeetings,
    saveMeetings,
  });
})(globalThis);
