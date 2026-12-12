/**
 * WorkCore — 업무 도구의 순수 로직 (DOM에 의존하지 않음). TodoCore가 먼저 로드돼 있어야 한다.
 *
 *  - 하루 브리핑: 기한 지남 · 오늘 마감 · 내일 마감 · 진행 중 · 최근 일기의 남은 계획 · 오늘 끝낸 일
 *  - 주간 업무보고: 한 주(월~일)의 완료 · 진행 중 · 다음 주 계획 · 이슈를 모아 글/Word로
 *  - 캘린더 파일(.ics): 마감일 · 반복을 휴대폰/구글/아웃룩 캘린더로
 *
 * AI를 쓰지 않는다. 이미 있는 할 일·일기 데이터를 규칙으로 모을 뿐이다.
 */
(function (global) {
  'use strict';

  const Core = global.TodoCore;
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

  // ---------------------------------------------------------------- 하루 브리핑

  /**
   * 오늘 볼 것들을 모은다.
   * 결과: { overdue, dueToday, dueTomorrow, doing, completedToday: 할 일[], journalPlans: [{ date, text }], journalDate }
   */
  function buildBriefing({ todos, journal = null, today }) {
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

    return { overdue, dueToday, dueTomorrow, doing, completedToday, journalPlans, journalDate };
  }

  /** 일기 '오늘 있었던 일'에 적을 줄: 오늘 끝낸 할 일 제목(태그가 있으면 앞에) */
  function completedLines(todos, date) {
    return todos
      .filter((t) => t.completed && t.completedAt !== null && localDate(t.completedAt) === date)
      .sort((a, b) => a.completedAt - b.completedAt)
      .map((t) => tagPrefix(t) + t.title);
  }

  function movable(todo) {
    return !todo.completed;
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

  function stepsDone(todo) {
    return `단계 ${todo.subtasks.filter((s) => s.completed).length}/${todo.subtasks.length}`;
  }

  /**
   * 한 주의 업무를 모은다.
   * 결과: { title, start, end, rangeLabel, sections: [{ key, heading, items: [{ text, sub: string[] }] }] }
   *  done(완료한 일) · doing(진행 중) · next(다음 주 계획) · issues(이슈·지연)
   */
  function buildWeeklyReport({ todos, weekStart, today }) {
    const start = Core.mondayOf(weekStart);
    const end = Core.addDays(start, 6);
    const nextStart = Core.addDays(end, 1);
    const nextEnd = Core.addDays(nextStart, 6);

    // 1. 완료한 일
    const done = todos
      .filter((t) => t.completed && t.completedAt !== null && between(localDate(t.completedAt), start, end))
      .sort((a, b) => a.completedAt - b.completedAt)
      .map((t) => ({ text: `${tagPrefix(t)}${t.title} (${shortDate(localDate(t.completedAt))} 완료)`, sub: [] }));

    // 2. 진행 중: 진행 중 표시했거나 이번 주 마감인 남은 일(기한 지난 일은 이슈로)
    const doing = todos
      .filter((t) => !t.completed && !(t.dueDate && t.dueDate < today) && (t.doing || between(t.dueDate, start, end)))
      .sort((a, b) => String(a.dueDate || '9').localeCompare(String(b.dueDate || '9')))
      .map((t) => {
        const bits = [];
        if (t.dueDate) bits.push(`마감 ${shortDate(t.dueDate)}`);
        if (t.subtasks.length) bits.push(stepsDone(t));
        if (t.doing) bits.push('진행 중');
        return { text: `${tagPrefix(t)}${t.title}${bits.length ? ` (${bits.join(' · ')})` : ''}`, sub: [] };
      });

    // 3. 다음 주 계획
    const plans = todos
      .filter((t) => !t.completed && between(t.dueDate, nextStart, nextEnd))
      .sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0))
      .map((t) => ({ text: `${shortDate(t.dueDate)} ${tagPrefix(t)}${t.title}`, sub: [] }));

    // 4. 이슈 · 지연
    const issues = todos
      .filter((t) => !t.completed && t.dueDate && t.dueDate < today)
      .sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0))
      .map((t) => ({ text: `기한 지남: ${tagPrefix(t)}${t.title} (${Core.daysBetween(t.dueDate, today)}일 지남)`, sub: [] }));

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
        { key: 'next', heading: `3. 다음 주 계획 (${plans.length}건)`, items: plans },
        { key: 'issues', heading: `4. 이슈 · 지연 (${issues.length}건)`, items: issues },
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
   * 캘린더 파일 내용: 마감일이 있는 남은 할 일(반복은 RRULE)을 종일 일정으로.
   * options.alarm: 'HH:MM'이면 마감일 그 시각에 알림, null이면 알림 없음.
   * options.notes: false면 메모를 넣지 않는다(구독 주소처럼 주소만 알면 볼 수 있는 곳에 올릴 때).
   * UID가 할 일 id로 고정이라 다시 가져오면(캘린더에 따라) 같은 일정이 갱신된다.
   */
  function buildIcs({ todos, now = Date.now(), alarm = '09:00', notes = true }) {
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
    let count = 0;
    for (const t of todos) {
      if (t.completed || !t.dueDate) continue;
      const desc = [t.tags && t.tags.length ? t.tags.map((x) => '#' + x).join(' ') : '', notes ? t.notes || '' : ''].filter(Boolean).join('\n');
      lines.push(
        'BEGIN:VEVENT',
        `UID:todo-${t.id}@todo-app`,
        `DTSTAMP:${dtstamp}`,
        `DTSTART;VALUE=DATE:${compact(t.dueDate)}`,
        `DTEND;VALUE=DATE:${compact(Core.addDays(t.dueDate, 1))}`,
        `SUMMARY:${icsEscape(t.title)}`,
        ...(desc ? [`DESCRIPTION:${icsEscape(desc)}`] : []),
        ...(t.repeat ? [`RRULE:${rrule(t.repeat, t.dueDate)}`] : []),
        'TRANSP:TRANSPARENT'
      );
      if (alarm) {
        const [h, min] = alarm.split(':').map(Number);
        lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEscape(t.title)}`, `TRIGGER;RELATED=START:PT${h}H${min}M`, 'END:VALARM');
      }
      lines.push('END:VEVENT');
      count += 1;
    }
    lines.push('END:VCALENDAR');
    return { text: lines.map(fold).join('\r\n') + '\r\n', count };
  }

  /** 캘린더 내용이 바뀌었는지 비교할 값: 만든 시각(DTSTAMP) 줄은 빼고 본다. */
  function icsFingerprint(text) {
    return String(text)
      .split('\r\n')
      .filter((line) => !line.startsWith('DTSTAMP:'))
      .join('\n');
  }

  global.WorkCore = Object.freeze({
    shortDate,
    buildBriefing,
    completedLines,
    moveOverdueToToday,
    moveRemainingToTomorrow,
    weekRange,
    buildWeeklyReport,
    reportToText,
    buildIcs,
    icsFingerprint,
  });
})(globalThis);
