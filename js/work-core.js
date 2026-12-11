/**
 * WorkCore — 업무 도구의 순수 로직 (DOM에 의존하지 않음). TodoCore · MeetingCore가 먼저 로드돼 있어야 한다.
 *
 *  - 하루 브리핑: 기한 지남 · 오늘 마감 · 오늘 회의 · 어제 일기의 남은 계획 · 오늘 끝낸 일
 *  - 주간 업무보고: 한 주(월~일)의 완료 · 진행 중 · 회의 · 다음 주 계획 · 이슈를 모아 글/Word로
 *  - 캘린더 파일(.ics): 마감일 · 반복 · 회의 액션 · 다음 회의를 휴대폰/구글/아웃룩 캘린더로
 *  - 담당자별 액션 아이템과 요청 메시지(카톡·메일에 붙여넣기용)
 *
 * AI를 쓰지 않는다. 이미 있는 할 일·회의록·일기 데이터를 규칙으로 모을 뿐이다.
 */
(function (global) {
  'use strict';

  const Core = global.TodoCore;
  const M = global.MeetingCore;
  const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

  // ---------------------------------------------------------------- 공통

  function localDate(ms) {
    return Core.toDateString(new Date(ms));
  }

  /** '2026-12-09' → '12/9(수)' */
  function shortDate(date) {
    const [, m, d] = date.split('-').map(Number);
    return `${m}/${d}(${WEEKDAYS[Core.weekdayOf(date)]})`;
  }

  function between(date, start, end) {
    return Boolean(date) && date >= start && date <= end;
  }

  function tagPrefix(todo) {
    return todo.tags && todo.tags.length ? `[${todo.tags.join('·')}] ` : '';
  }

  function meetingName(meeting) {
    if (meeting.title.trim()) return meeting.title.trim();
    return meeting.date ? `${shortDate(meeting.date)} 회의` : '제목 없는 회의';
  }

  /** '2026-12-17 14:00', '오후 2시 30분' 같은 일시 문구에서 시각 'HH:MM'(없으면 null) */
  function timeOf(text) {
    const t = String(text || '');
    let m = /(\d{1,2})\s*:\s*(\d{2})/.exec(t);
    if (m) return clockText(Number(m[1]), Number(m[2]));
    m = /(오전|오후)?\s*(\d{1,2})\s*시(?:\s*(\d{1,2})\s*분|\s*(반))?/.exec(t);
    if (!m) return null;
    let hour = Number(m[2]);
    if (m[1] === '오후' && hour < 12) hour += 12;
    if (m[1] === '오전' && hour === 12) hour = 0;
    return clockText(hour, m[4] ? 30 : Number(m[3] || 0));
  }

  function clockText(h, min) {
    if (h > 23 || min > 59) return null;
    return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  }

  /** 회의 묶음의 끝나지 않은 액션(단계)들: [{ group, sub }] */
  function openGroupActions(todos) {
    const out = [];
    for (const todo of todos) {
      if (!Core.isGroup(todo) || todo.completed) continue;
      for (const sub of todo.subtasks) if (!sub.completed) out.push({ group: todo, sub });
    }
    return out;
  }

  // ---------------------------------------------------------------- 하루 브리핑

  /**
   * 오늘 볼 것들을 모은다.
   * 결과: { overdue, dueToday, dueTomorrow, doing, completedToday: 할 일[],
   *         meetingsToday: [{ meeting, time, agenda }], journalPlans: [{ date, text }], journalDate }
   */
  function buildBriefing({ todos, meetings = [], journal = null, today }) {
    const open = todos.filter((t) => !t.completed);
    const byDue = (a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0);
    const overdue = open.filter((t) => t.dueDate && t.dueDate < today).sort(byDue);
    const dueToday = open.filter((t) => t.dueDate === today);
    const tomorrow = Core.addDays(today, 1);
    const dueTomorrow = open.filter((t) => t.dueDate === tomorrow);
    const doing = open.filter((t) => t.doing && t.dueDate !== today && !(t.dueDate && t.dueDate < today));
    const completedToday = todos
      .filter((t) => t.completed && t.completedAt !== null && localDate(t.completedAt) === today)
      .sort((a, b) => a.completedAt - b.completedAt);

    const seen = new Set();
    const meetingsToday = [];
    for (const meeting of meetings) {
      if (meeting.next.date !== today) continue;
      const key = (meeting.next.when || '') + '\u0001' + (meeting.next.agenda || '');
      if (seen.has(key)) continue;
      seen.add(key);
      meetingsToday.push({ meeting, time: timeOf(meeting.next.when), agenda: M ? M.paragraphs(meeting.next.agenda).join(' · ') : meeting.next.agenda });
    }
    meetingsToday.sort((a, b) => String(a.time || '99').localeCompare(String(b.time || '99')));

    // 가장 최근(7일 안) 일기의 끝내지 못한 계획 — 할 일로 등록된 것은 할 일 목록에 이미 있으므로 뺀다
    let journalPlans = [];
    let journalDate = null;
    if (journal && journal.entries) {
      const dates = Object.keys(journal.entries).filter((d) => d < today && d >= Core.addDays(today, -7)).sort();
      for (let i = dates.length - 1; i >= 0; i -= 1) {
        const plans = journal.entries[dates[i]].blocks
          .filter((b) => b.type === 'todo' && b.text.trim() && !b.checked && !b.todoId)
          .map((b) => ({ date: dates[i], text: b.text.trim().split('\n')[0] }));
        if (plans.length) {
          journalPlans = plans;
          journalDate = dates[i];
          break;
        }
      }
    }

    return { overdue, dueToday, dueTomorrow, doing, completedToday, meetingsToday, journalPlans, journalDate };
  }

  /** 일기 '오늘 있었던 일'에 적을 줄: 오늘 끝낸 할 일 제목(회의 묶음은 액션 진행률을 덧붙인다) */
  function completedLines(todos, date) {
    return todos
      .filter((t) => t.completed && t.completedAt !== null && localDate(t.completedAt) === date)
      .sort((a, b) => a.completedAt - b.completedAt)
      .map((t) => tagPrefix(t) + t.title);
  }

  /** 마감일을 옮길 수 있는 할 일(회의 묶음은 마감이 액션에서 정해지므로 뺀다) */
  function movable(todo) {
    return !todo.completed && !Core.isGroup(todo);
  }

  /** 기한 지난 할 일의 마감을 오늘로 */
  function moveOverdueToToday(todos, today) {
    let changed = false;
    const next = todos.map((t) => {
      if (!movable(t) || !t.dueDate || t.dueDate >= today) return t;
      changed = true;
      return { ...t, dueDate: today };
    });
    return changed ? next : todos;
  }

  /** 오늘까지인(지난 것 포함) 남은 할 일을 내일로 */
  function moveRemainingToTomorrow(todos, today) {
    const tomorrow = Core.addDays(today, 1);
    let changed = false;
    const next = todos.map((t) => {
      if (!movable(t) || !t.dueDate || t.dueDate > today) return t;
      changed = true;
      return { ...t, dueDate: tomorrow };
    });
    return changed ? next : todos;
  }

  // ---------------------------------------------------------------- 주간 업무보고

  /** date가 속한 주(월~일) */
  function weekRange(date) {
    const start = Core.mondayOf(date);
    return { start, end: Core.addDays(start, 6) };
  }

  /**
   * 한 주의 업무를 모은다.
   * 결과: { title, start, end, rangeLabel, sections: [{ key, heading, items: [{ text, sub: string[] }] }] }
   *  done(완료한 일) · doing(진행 중) · meetings(이번 주 회의) · next(다음 주 계획) · issues(이슈·지연)
   */
  function buildWeeklyReport({ todos, meetings = [], weekStart, today }) {
    const start = Core.mondayOf(weekStart);
    const end = Core.addDays(start, 6);
    const nextStart = Core.addDays(end, 1);
    const nextEnd = Core.addDays(nextStart, 6);
    const actionsDone = (t) => `액션 ${t.subtasks.filter((s) => s.completed).length}/${t.subtasks.length}`;

    // 1. 완료한 일
    const done = todos
      .filter((t) => t.completed && t.completedAt !== null && between(localDate(t.completedAt), start, end))
      .sort((a, b) => a.completedAt - b.completedAt)
      .map((t) => ({
        text: `${tagPrefix(t)}${t.title} (${shortDate(localDate(t.completedAt))} 완료)`,
        sub: Core.isGroup(t) ? [actionsDone(t)] : [],
      }));

    // 2. 진행 중: 진행 중 표시했거나 이번 주 마감인 남은 일(기한 지난 일은 이슈로)
    const doing = todos
      .filter((t) => !t.completed && !(t.dueDate && t.dueDate < today) && (t.doing || between(t.dueDate, start, end)))
      .sort((a, b) => String(a.dueDate || '9').localeCompare(String(b.dueDate || '9')))
      .map((t) => {
        const bits = [];
        if (t.dueDate) bits.push(`마감 ${shortDate(t.dueDate)}`);
        if (Core.isGroup(t)) bits.push(actionsDone(t));
        else if (t.subtasks.length) bits.push(`단계 ${t.subtasks.filter((s) => s.completed).length}/${t.subtasks.length}`);
        if (t.doing) bits.push('진행 중');
        return { text: `${tagPrefix(t)}${t.title}${bits.length ? ` (${bits.join(' · ')})` : ''}`, sub: [] };
      });

    // 3. 이번 주 회의
    const weekMeetings = meetings
      .filter((m) => between(m.date, start, end))
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.createdAt || 0) - (b.createdAt || 0)))
      .map((m) => {
        const sub = [];
        const decisions = M ? M.decisionLines(m.decisions) : [];
        decisions.slice(0, 5).forEach((d) => sub.push('결정 ' + d));
        if (decisions.length > 5) sub.push(`결정 ${decisions.length - 5}건 더`);
        const actions = m.actions.filter((a) => a.task.trim());
        if (actions.length) sub.push(`액션 아이템 ${actions.length}건`);
        return { text: `${shortDate(m.date)} ${meetingName(m)}`, sub };
      });

    // 4. 다음 주 계획
    const plans = [];
    for (const t of todos) {
      if (t.completed || Core.isGroup(t) || !between(t.dueDate, nextStart, nextEnd)) continue;
      plans.push({ date: t.dueDate, text: `${shortDate(t.dueDate)} ${tagPrefix(t)}${t.title}` });
    }
    for (const { group, sub } of openGroupActions(todos)) {
      if (!between(sub.dueDate, nextStart, nextEnd)) continue;
      plans.push({ date: sub.dueDate, text: `${shortDate(sub.dueDate)} [${group.title}] ${sub.title}${sub.assignee ? ` — ${sub.assignee}` : ''}` });
    }
    const nextMeetingSeen = new Set();
    for (const m of meetings) {
      if (!between(m.next.date, nextStart, nextEnd) || nextMeetingSeen.has(m.next.date + m.next.when)) continue;
      nextMeetingSeen.add(m.next.date + m.next.when);
      const time = timeOf(m.next.when);
      const agenda = M ? M.paragraphs(m.next.agenda).join(' · ') : '';
      plans.push({ date: m.next.date, text: `${shortDate(m.next.date)}${time ? ' ' + time : ''} 회의: ${meetingName(m)} 후속${agenda ? ` — 안건: ${agenda}` : ''}` });
    }
    plans.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

    // 5. 이슈 · 지연
    const issues = [];
    for (const t of todos) {
      if (t.completed || Core.isGroup(t) || !t.dueDate || t.dueDate >= today) continue;
      issues.push({ text: `기한 지남: ${tagPrefix(t)}${t.title} (${Core.daysBetween(t.dueDate, today)}일 지남)`, sub: [] });
    }
    for (const { group, sub } of openGroupActions(todos)) {
      if (!sub.dueDate || sub.dueDate >= today) continue;
      issues.push({ text: `기한 지남: [${group.title}] ${sub.title} (${Core.daysBetween(sub.dueDate, today)}일 지남${sub.assignee ? `, ${sub.assignee}` : ''})`, sub: [] });
    }
    for (const m of meetings) {
      if (!between(m.date, start, end)) continue;
      for (const c of m.checks) {
        if (!c.done && c.text.trim()) issues.push({ text: `확인 필요: ${c.text.trim()} (${meetingName(m)})`, sub: [] });
      }
    }

    const [sy, sm, sd] = start.split('-').map(Number);
    const [ey, em, ed] = end.split('-').map(Number);
    const rangeLabel = `${sy}.${sm}.${sd}(월) ~ ${sy === ey ? '' : ey + '.'}${em}.${ed}(일)`;
    return {
      title: '주간 업무 보고',
      start,
      end,
      rangeLabel,
      sections: [
        { key: 'done', heading: `1. 이번 주 완료한 일 (${done.length}건)`, items: done },
        { key: 'doing', heading: `2. 진행 중인 일 (${doing.length}건)`, items: doing },
        { key: 'meetings', heading: `3. 이번 주 회의 (${weekMeetings.length}건)`, items: weekMeetings },
        { key: 'next', heading: `4. 다음 주 계획 (${plans.length}건)`, items: plans.map((p) => ({ text: p.text, sub: [] })) },
        { key: 'issues', heading: `5. 이슈 · 지연 (${issues.length}건)`, items: issues },
      ],
    };
  }

  /** 보고서 → 메일·메신저에 붙여넣을 글 */
  function reportToText(report) {
    const lines = [`[${report.title}] ${report.rangeLabel}`, ''];
    for (const section of report.sections) {
      lines.push(section.heading);
      if (!section.items.length) lines.push(' - 없음');
      for (const item of section.items) {
        lines.push(' - ' + item.text);
        for (const sub of item.sub) lines.push('   · ' + sub);
      }
      lines.push('');
    }
    return lines.join('\n').trimEnd() + '\n';
  }

  // ---------------------------------------------------------------- 캘린더 파일(.ics)

  function icsEscape(text) {
    return String(text).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  }

  /** 한 줄이 75바이트를 넘으면 접는다(다음 줄은 공백으로 시작). 한글이 반으로 잘리지 않게 글자 단위로 센다. */
  function fold(line) {
    const encoder = new TextEncoder();
    const out = [];
    let current = '';
    let bytes = 0;
    for (const ch of line) {
      const size = encoder.encode(ch).length;
      if (bytes + size > (out.length ? 74 : 75)) {
        out.push(current);
        current = '';
        bytes = 0;
      }
      current += ch;
      bytes += size;
    }
    out.push(current);
    return out.join('\r\n ');
  }

  function compact(date) {
    return date.replace(/-/g, '');
  }

  function stamp(ms) {
    return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  }

  function rrule(repeat, dueDate) {
    switch (repeat.freq) {
      case 'daily':
        return 'FREQ=DAILY';
      case 'weekdays':
        return 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR';
      case 'weekly':
        return 'FREQ=WEEKLY';
      case 'biweekly':
        return 'FREQ=WEEKLY;INTERVAL=2';
      case 'monthly': {
        const day = repeat.day || Number(dueDate.slice(8));
        // 31일 기준은 '그 달 마지막 날'로(30일까지만 있는 달도 건너뛰지 않게)
        return day >= 31 ? 'FREQ=MONTHLY;BYMONTHDAY=-1' : `FREQ=MONTHLY;BYMONTHDAY=${day}`;
      }
      default:
        return null;
    }
  }

  /**
   * 캘린더 파일 내용. 마감일이 있는 남은 할 일(반복은 RRULE), 회의 묶음의 남은 액션, 오늘 이후의 다음 회의.
   * options.alarm: 'HH:MM'이면 마감일 그 시각에 알림(종일 일정), null이면 알림 없음. 회의는 30분 전 알림.
   * UID가 항목 id로 고정이라 다시 가져오면(캘린더에 따라) 같은 일정이 갱신된다.
   */
  function buildIcs({ todos, meetings = [], today, now = Date.now(), alarm = '09:00' }) {
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//todo-app//ko',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'X-WR-CALNAME:할 일',
      'X-WR-TIMEZONE:Asia/Seoul',
    ];
    const dtstamp = stamp(now);
    const alarmLines = (description) => {
      if (!alarm) return [];
      const [h, min] = alarm.split(':').map(Number);
      return ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEscape(description)}`, `TRIGGER;RELATED=START:PT${h}H${min}M`, 'END:VALARM'];
    };
    const allDay = (uid, date, summary, description, extra = []) => {
      lines.push(
        'BEGIN:VEVENT',
        `UID:${uid}@todo-app`,
        `DTSTAMP:${dtstamp}`,
        `DTSTART;VALUE=DATE:${compact(date)}`,
        `DTEND;VALUE=DATE:${compact(Core.addDays(date, 1))}`,
        `SUMMARY:${icsEscape(summary)}`,
        ...(description ? [`DESCRIPTION:${icsEscape(description)}`] : []),
        ...extra,
        'TRANSP:TRANSPARENT',
        ...alarmLines(summary),
        'END:VEVENT'
      );
    };
    let count = 0;

    for (const t of todos) {
      if (t.completed || !t.dueDate || Core.isGroup(t)) continue;
      const extra = t.repeat ? [`RRULE:${rrule(t.repeat, t.dueDate)}`] : [];
      const desc = [t.tags && t.tags.length ? t.tags.map((x) => '#' + x).join(' ') : '', t.notes || ''].filter(Boolean).join('\n');
      allDay(`todo-${t.id}`, t.dueDate, t.title, desc, extra);
      count += 1;
    }
    for (const { group, sub } of openGroupActions(todos)) {
      if (!sub.dueDate) continue;
      allDay(`action-${sub.id}`, sub.dueDate, `[${group.title}] ${sub.title}`, sub.assignee ? `담당: ${sub.assignee}` : '');
      count += 1;
    }
    const seen = new Set();
    for (const m of meetings) {
      const date = m.next.date;
      if (!date || date < today || seen.has(date + m.next.when)) continue;
      seen.add(date + m.next.when);
      const summary = `회의: ${meetingName(m)} 후속`;
      const agenda = M ? M.paragraphs(m.next.agenda).join('\n') : m.next.agenda;
      const time = timeOf(m.next.when);
      if (!time) {
        allDay(`meeting-${m.id}`, date, summary, agenda);
      } else {
        const start = compact(date) + 'T' + time.replace(':', '') + '00';
        const [h, min] = time.split(':').map(Number);
        const endH = Math.min(h + 1, 23);
        const end = compact(date) + 'T' + String(endH).padStart(2, '0') + String(endH === h ? 59 : min).padStart(2, '0') + '00';
        lines.push(
          'BEGIN:VEVENT',
          `UID:meeting-${m.id}@todo-app`,
          `DTSTAMP:${dtstamp}`,
          `DTSTART:${start}`,
          `DTEND:${end}`,
          `SUMMARY:${icsEscape(summary)}`,
          ...(agenda ? [`DESCRIPTION:${icsEscape(agenda)}`] : []),
          ...(m.place ? [`LOCATION:${icsEscape(m.place)}`] : []),
          'BEGIN:VALARM',
          'ACTION:DISPLAY',
          `DESCRIPTION:${icsEscape(summary)}`,
          'TRIGGER:-PT30M',
          'END:VALARM',
          'END:VEVENT'
        );
      }
      count += 1;
    }
    lines.push('END:VCALENDAR');
    return { text: lines.map(fold).join('\r\n') + '\r\n', count };
  }

  // ---------------------------------------------------------------- 담당자별 · 요청 메시지

  const UNASSIGNED = '담당자 미정';

  /** '김철수, 이영희' · '김철수/이영희' · '김철수 및 이영희' → ['김철수', '이영희'] */
  function splitAssignees(text) {
    const names = String(text || '')
      .split(/\s*[,/·、]\s*|\s+및\s+|\s*&\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    return names.length ? names : [UNASSIGNED];
  }

  /**
   * 액션 아이템 줄(MeetingCore.collectActions 결과)을 담당자별로 묶는다. 여러 명이면 각자에게 넣는다.
   * 결과: [{ name, rows }] — 맡은 일이 많은 사람 먼저, '담당자 미정'은 맨 뒤.
   */
  function groupByAssignee(rows) {
    const map = new Map();
    for (const row of rows) {
      for (const name of splitAssignees(row.assignee)) {
        if (!map.has(name)) map.set(name, []);
        map.get(name).push(row);
      }
    }
    return Array.from(map, ([name, list]) => ({ name, rows: list })).sort((a, b) => {
      if ((a.name === UNASSIGNED) !== (b.name === UNASSIGNED)) return a.name === UNASSIGNED ? 1 : -1;
      return b.rows.length - a.rows.length || a.name.localeCompare(b.name, 'ko');
    });
  }

  function dueWords(row, today) {
    if (row.dueDate) {
      const diff = Core.daysBetween(today, row.dueDate);
      const label = shortDate(row.dueDate);
      if (diff < 0) return `${label}, ${-diff}일 지남`;
      if (diff === 0) return `${label}, 오늘`;
      return label;
    }
    const text = String(row.action && row.action.dueText ? row.action.dueText : '').trim();
    return text && text !== '미정' ? text : '미정';
  }

  /** 담당자에게 보낼 요청 메시지. 회의별로 묶어 번호를 매긴다. */
  function requestMessage(name, rows, today) {
    const groups = new Map();
    for (const row of rows) {
      if (!groups.has(row.meeting.id)) groups.set(row.meeting.id, { meeting: row.meeting, rows: [] });
      groups.get(row.meeting.id).rows.push(row);
    }
    const unassigned = name === UNASSIGNED;
    const lines = [
      unassigned
        ? '담당자가 정해지지 않은 회의 업무입니다. 담당자 지정이 필요합니다.'
        : `${/님$/.test(name) ? name : name + '님'}, 회의에서 정해진 업무 공유드립니다.`,
      '',
    ];
    let n = 0;
    for (const { meeting, rows: list } of groups.values()) {
      lines.push(`[${meeting.date ? shortDate(meeting.date) + ' ' : ''}${meetingName(meeting)}]`);
      for (const row of list) {
        n += 1;
        lines.push(`${n}. ${row.task.trim()} — 기한: ${dueWords(row, today)}${row.status === 'doing' ? ' (진행 중)' : ''}`);
      }
      lines.push('');
    }
    lines.push(unassigned ? '확인 부탁드립니다.' : '일정 확인 부탁드리며, 어려운 부분이 있으면 말씀 부탁드립니다. 감사합니다.');
    return lines.join('\n');
  }

  global.WorkCore = Object.freeze({
    UNASSIGNED,
    shortDate,
    timeOf,
    buildBriefing,
    completedLines,
    moveOverdueToToday,
    moveRemainingToTomorrow,
    weekRange,
    buildWeeklyReport,
    reportToText,
    buildIcs,
    splitAssignees,
    groupByAssignee,
    requestMessage,
  });
})(globalThis);
