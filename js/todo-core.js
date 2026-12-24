/**
 * TodoCore — 할 일 목록의 순수 상태 로직 (DOM에 의존하지 않음).
 *
 * 모든 변경 함수는 입력 배열을 수정하지 않고 새 배열을 돌려준다.
 * 실제로 바뀐 것이 없으면 입력 배열을 그대로 돌려주므로,
 * 호출하는 쪽은 `next === prev` 비교만으로 저장·렌더링을 건너뛸 수 있다.
 *
 * Todo 형태: {
 *   id: string, title: string, completed: boolean, dueDate: string|null, createdAt: number,
 *   subtasks: Array<{ id: string, title: string, completed: boolean }>,  // 새로 추가는 MAX_SUBTASKS개까지
 *     // (예전 회의록 기능의 '회의 묶음'에서 옮겨 온 할 일은 단계가 더 많을 수 있다 — 최대 MAX_STORED_SUBTASKS개)
 *   completedAt: number|null,  // 완료한 시각(ms). 미완료면 null, 이전 버전 데이터의 완료 항목도 null
 *   notes: string,  // 상세 메모(최대 MAX_NOTES_LENGTH자)
 *   doing: boolean,  // 진행 중 표시(완료면 항상 false). 상태: 미완(todo) / 진행(doing) / 완료(done)
 *   assignee: string,  // 담당자(예전 회의록 기능에서 옴, 최대 MAX_ASSIGNEE_LENGTH자)
 *   dueTime?: string,  // 마감 시각 'HH:MM'(24시간). 마감일이 있고 시간을 정했을 때만 있는 필드
 *   priority?: 'high'|'low',  // 우선순위. 보통이면 필드가 없다
 *   noteId?: string,  // 노트의 할 일 블록에서 보낸 할 일이면 그 노트 id
 *   pinned?: true,  // 맨 위에 고정한 할 일에만 있는 필드(dueTime과 같은 이유)
 *   journalDate: string|null,  // 예전 일기 기능에서 등록된 할 일이면 그 일기 날짜(지금은 화면에 쓰지 않음)
 *   tags: string[],  // 프로젝트·분류 태그('#' 없이, 최대 MAX_TAGS개)
 *   repeat: null | { freq: 'daily'|'weekdays'|'weekly'|'biweekly'|'monthly', day?: 1~31 },  // 반복 규칙(day는 매월의 기준일)
 *   repeatNextId: string|null  // 반복 할 일을 완료해 만든 다음 회차의 id(완료를 풀면 그 회차를 거둬들인다)
 * }
 * 예전 버전의 회의 묶음(meetingId가 있던 할 일)은 읽을 때 일반 할 일로 바뀐다(sanitizeTodos).
 * dueDate는 로컬 날짜 'YYYY-MM-DD' 문자열(시간대 영향 없음)이며, 같은 형식끼리는 문자열 비교로 선후를 알 수 있다.
 * dueTime은 시간이 없으면 필드 자체를 두지 않는다: 항상 null로 채우면 시간을 쓰지 않는 할 일까지 모두
 * '바뀐 항목'이 되어(동기화는 항목 해시로 비교) 다른 기기에서 고친 내용을 덮어쓸 수 있다.
 */
(function (global) {
  'use strict';

  const MAX_TITLE_LENGTH = 200;
  const MAX_SUBTASKS = 5;
  const MAX_SUBTASK_TITLE_LENGTH = 100;
  const MAX_NOTES_LENGTH = 5000;
  const MAX_ASSIGNEE_LENGTH = 100;
  const MAX_STORED_SUBTASKS = 50; // 예전 회의 묶음에서 옮겨 온 할 일의 단계 수
  const MAX_STORED_SUBTASK_TITLE_LENGTH = 300;
  const STATUSES = Object.freeze(['todo', 'doing', 'done']);
  const FILTERS = Object.freeze(['all', 'active', 'completed', 'overdue']);
  const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
  const DAY_MS = 24 * 60 * 60 * 1000;
  const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
  const PRIORITY_LABELS = Object.freeze({ high: '높음', low: '낮음' });
  const MAX_TAGS = 10;
  const MAX_TAG_LENGTH = 30;
  const REPEAT_FREQS = Object.freeze(['daily', 'weekdays', 'weekly', 'biweekly', 'monthly']);
  const REPEAT_LABELS = Object.freeze({ daily: '매일', weekdays: '평일마다', weekly: '매주', biweekly: '격주', monthly: '매월' });

  // ---------------------------------------------------------------- 날짜

  /** 'YYYY-MM-DD' 형식의 실제 존재하는 날짜면 그대로, 아니면 null. */
  function normalizeDueDate(value) {
    if (typeof value !== 'string') return null;
    const match = DATE_RE.exec(value.trim());
    if (!match) return null;
    const [, y, m, d] = match.map(Number);
    const date = new Date(Date.UTC(y, m - 1, d));
    const valid = date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
    return valid ? match[0] : null;
  }

  /** 'HH:MM'(24시간) 형식의 올바른 시각이면 그대로, 아니면 null. '14:30:00'처럼 초가 붙으면 뗀다. */
  function normalizeDueTime(value) {
    if (typeof value !== 'string') return null;
    const match = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?$/.exec(value.trim());
    return match ? `${match[1]}:${match[2]}` : null;
  }

  /** 할 일에 마감 시각을 넣거나 뺀 사본. 마감일이 없으면 시각도 없다. */
  function withDueTime(todo, dueTime) {
    const { dueTime: _old, ...rest } = todo;
    const time = rest.dueDate ? normalizeDueTime(dueTime) : null;
    return time ? { ...rest, dueTime: time } : rest;
  }

  /** Date → 로컬 기준 'HH:MM'. */
  function toTimeString(date) {
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  }

  /** 날짜 없이 시각만 정했을 때의 날짜: 오늘, 그 시각이 이미 지났으면 내일. */
  function dateForTime(time, today, now) {
    return now && time < now ? addDays(today, 1) : today;
  }

  /** 마감 빠른 순 비교: 날짜 → 시각(같은 날이면 시각을 정한 일이 먼저, 이른 시각부터). 둘 다 마감일이 있어야 한다. */
  function compareDue(a, b) {
    if (a.dueDate !== b.dueDate) return a.dueDate < b.dueDate ? -1 : 1;
    const x = a.dueTime || '99:99';
    const y = b.dueTime || '99:99';
    return x === y ? 0 : x < y ? -1 : 1;
  }

  /** Date → 로컬 기준 'YYYY-MM-DD'. */
  function toDateString(date) {
    return [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, '0'),
      String(date.getDate()).padStart(2, '0'),
    ].join('-');
  }

  function dateParts(dateString) {
    const [y, m, d] = dateString.split('-').map(Number);
    return { y, m, d, utc: Date.UTC(y, m - 1, d) };
  }

  /** 'YYYY-MM-DD'에 n일을 더한다(월·연도 경계 처리). */
  function addDays(dateString, n) {
    const date = new Date(dateParts(dateString).utc + n * DAY_MS);
    return [
      date.getUTCFullYear(),
      String(date.getUTCMonth() + 1).padStart(2, '0'),
      String(date.getUTCDate()).padStart(2, '0'),
    ].join('-');
  }

  /** from → to 까지의 날짜 차이(일). to가 더 늦으면 양수. */
  function daysBetween(from, to) {
    return Math.round((dateParts(to).utc - dateParts(from).utc) / DAY_MS);
  }

  /** '2026-12-20' → '2026년 12월 20일 (일)' */
  function formatDateLong(dateString) {
    const { y, m, d, utc } = dateParts(dateString);
    return `${y}년 ${m}월 ${d}일 (${WEEKDAYS[new Date(utc).getUTCDay()]})`;
  }

  /**
   * 마감일을 오늘 기준으로 설명한다.
   * tone: 'done'(완료됨) | 'overdue'(지남) | 'today' | 'soon'(1~6일 남음) | 'later'
   * time('HH:MM')이 있으면 시각까지: '오늘 14:00' · '내일 14:00' · 'D-3 14:00'. now('HH:MM')를 주면 오늘 지난 시각은 '오늘 14:00 지남'.
   */
  function describeDue(dueDate, today, completed = false, { time = null, now = null } = {}) {
    const { y, m, d } = dateParts(dueDate);
    const sameYear = y === dateParts(today).y;
    const at = time ? ' ' + time : '';
    const short = (sameYear ? `${m}월 ${d}일` : `${y}년 ${m}월 ${d}일`) + at;
    if (completed) return { label: short, tone: 'done' };
    const diff = daysBetween(today, dueDate);
    if (diff < 0) return { label: `${-diff}일 지남`, tone: 'overdue' };
    if (diff === 0) return { label: time ? `오늘${at}${now && now > time ? ' 지남' : ''}` : '오늘 마감', tone: 'today' };
    if (diff === 1) return { label: time ? `내일${at}` : '내일 마감', tone: 'soon' };
    if (diff < 7) return { label: `D-${diff}${at}`, tone: 'soon' };
    return { label: short, tone: 'later' };
  }

  /** 기한 지남은 날짜 기준이다(오늘 마감은 시각이 지나도 '오늘'에 남고, 내일부터 기한 지남). */
  function isOverdue(todo, today) {
    return !todo.completed && todo.dueDate !== null && todo.dueDate < today;
  }

  /** 현황 집계: 전체 / 진행 중 / 완료 / 기한 지남 / 오늘 마감 */
  function getStats(todos, today) {
    const stats = { total: todos.length, active: 0, completed: 0, overdue: 0, dueToday: 0 };
    for (const todo of todos) {
      if (todo.completed) {
        stats.completed += 1;
        continue;
      }
      stats.active += 1;
      if (todo.dueDate !== null && todo.dueDate < today) stats.overdue += 1;
      else if (todo.dueDate === today) stats.dueToday += 1;
    }
    return stats;
  }

  /** 앞뒤 공백을 없애고 최대 길이로 자른다. 문자열이 아니면 빈 문자열. */
  function normalizeTitle(text, maxLength = MAX_TITLE_LENGTH) {
    if (typeof text !== 'string') return '';
    const trimmed = text.trim();
    // 이모지 같은 서로게이트 쌍이 반으로 잘리지 않도록 코드 포인트 단위로 센다.
    const chars = Array.from(trimmed);
    if (chars.length <= maxLength) return trimmed;
    return chars.slice(0, maxLength).join('').trimEnd();
  }

  function createId() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      return global.crypto.randomUUID();
    }
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  /** 우선순위 필드: 높음·낮음일 때만 만든다. */
  function priorityField(value) {
    return value === 'high' || value === 'low' ? { priority: value } : {};
  }

  function noteLink(noteId) {
    return typeof noteId === 'string' && noteId ? { noteId } : {};
  }

  /**
   * 새 할 일을 목록 맨 앞에 추가한다. 제목이 비어 있으면 원본을 돌려준다.
   * options: { id, now, dueDate, dueTime, ... }
   */
  function addTodo(todos, title, options = {}) {
    const normalized = normalizeTitle(title);
    if (!normalized) return todos;
    const todo = {
      id: options.id ?? createId(),
      title: normalized,
      completed: false,
      completedAt: null,
      dueDate: normalizeDueDate(options.dueDate),
      notes: '',
      createdAt: options.now ?? Date.now(),
      subtasks: [],
      doing: options.status === 'doing',
      assignee: normalizeTitle(options.assignee, MAX_ASSIGNEE_LENGTH),
      journalDate: normalizeDueDate(options.journalDate),
      tags: normalizeTags(options.tags),
      repeat: normalizeRepeat(options.repeat, options.dueDate),
      repeatNextId: null,
      ...priorityField(options.priority),
      ...noteLink(options.noteId),
    };
    if (options.status === 'done') {
      todo.completed = true;
      todo.completedAt = todo.createdAt;
    }
    return [withDueTime(todo, options.dueTime), ...todos];
  }

  /** id가 일치하는 항목에 update를 적용한다. 대상이 없거나 결과가 같으면 원본 유지. */
  function updateById(todos, id, update) {
    const index = todos.findIndex((todo) => todo.id === id);
    if (index === -1) return todos;
    const current = todos[index];
    const updated = update(current);
    if (updated === current) return todos;
    const next = todos.slice();
    next[index] = updated;
    return next;
  }

  /** 완료 상태를 바꾸며 완료 시각을 함께 기록(완료)하거나 지운다(미완료). 상태가 같으면 그대로. */
  function withCompleted(todo, completed, now) {
    if (todo.completed === completed) return todo;
    return { ...todo, completed, completedAt: completed ? now : null, doing: false };
  }

  /** 상태: 'todo'(미완) | 'doing'(진행) | 'done'(완료) */
  function getStatus(todo) {
    if (todo.completed) return 'done';
    return todo.doing ? 'doing' : 'todo';
  }

  /** 상태를 바꾼다. 완료로 바꾸면 완료 시각을 기록하고, 완료에서 벗어나면 지운다. 같으면 그대로. */
  function setStatus(todos, id, status, now = Date.now()) {
    if (!STATUSES.includes(status)) return todos;
    return updateById(todos, id, (todo) => {
      if (getStatus(todo) === status) return todo;
      const next = withCompleted(todo, status === 'done', now);
      return { ...next, doing: status === 'doing' };
    });
  }

  function toggleTodo(todos, id, now = Date.now()) {
    return updateById(todos, id, (todo) => setTodoCompleted(todo, !todo.completed, now));
  }

  /** 모든 항목의 완료 상태를 completed로 맞춘다. */
  function toggleAll(todos, completed, now = Date.now()) {
    if (todos.every((todo) => todo.completed === completed)) return todos;
    return todos.map((todo) => setTodoCompleted(todo, completed, now));
  }

  function setTodoCompleted(todo, completed, now) {
    return withCompleted(todo, completed, now);
  }

  /**
   * 제목·마감일·마감 시각 등을 바꾼다. changes에 없는 필드는 그대로 둔다. 마감일을 없애면 시각도 없어진다.
   * 제목이 주어졌는데 비어 있으면 해당 항목을 삭제한다. 마감일이 형식에 맞지 않으면 '마감 없음'(null).
   */
  function updateTodo(todos, id, changes) {
    const patch = {};
    if ('title' in changes) {
      const title = normalizeTitle(changes.title);
      if (!title) return removeTodo(todos, id);
      patch.title = title;
    }
    if ('dueDate' in changes) patch.dueDate = normalizeDueDate(changes.dueDate);
    if ('notes' in changes) patch.notes = normalizeNotes(changes.notes);
    if ('assignee' in changes) patch.assignee = normalizeTitle(changes.assignee, MAX_ASSIGNEE_LENGTH);
    if ('journalDate' in changes) patch.journalDate = normalizeDueDate(changes.journalDate);
    if ('tags' in changes) patch.tags = normalizeTags(changes.tags);
    return updateById(todos, id, (todo) => {
      const p = { ...patch };
      if ('repeat' in changes) {
        p.repeat = normalizeRepeat(changes.repeat, p.dueDate ?? todo.dueDate);
      } else if (p.dueDate && p.dueDate !== todo.dueDate && todo.repeat && todo.repeat.freq === 'monthly') {
        p.repeat = { freq: 'monthly', day: dateParts(p.dueDate).d }; // 매월 기준일을 새 마감일로
      }
      const { priority: before, ...rest } = todo;
      const level = priorityField('priority' in changes ? changes.priority : before);
      const next = withDueTime({ ...rest, ...p, ...level }, 'dueTime' in changes ? changes.dueTime : todo.dueTime);
      const same = Object.keys(p).every((key) => sameValue(todo[key], p[key])) &&
        next.dueTime === todo.dueTime && next.priority === before;
      return same ? todo : next;
    });
  }

  /** 문자열·숫자·null은 그대로, 배열·객체는 내용으로 비교한다. */
  function sameValue(a, b) {
    if (a === b) return true;
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
    return JSON.stringify(a) === JSON.stringify(b);
  }

  /** 제목을 바꾼다. 새 제목이 비어 있으면 해당 항목을 삭제한다. */
  function updateTitle(todos, id, title) {
    return updateTodo(todos, id, { title });
  }

  function setDueDate(todos, id, dueDate) {
    return updateTodo(todos, id, { dueDate });
  }

  /**
   * 마감일을 하루 미룬다(시각은 그대로). 기한이 지났거나 마감일이 없으면 '내일'로, 앞으로 남은 마감일은 +1일.
   * 완료된 항목은 바꾸지 않는다.
   */
  function postponeTodo(todos, id, today) {
    return updateById(todos, id, (todo) => {
      if (todo.completed) return todo;
      const base = todo.dueDate && todo.dueDate > today ? todo.dueDate : today;
      return { ...todo, dueDate: addDays(base, 1) };
    });
  }

  /** 여러 항목을 한 번에 삭제한다(검색 결과만 지우기 등). */
  function removeMany(todos, ids) {
    const set = new Set(ids);
    const next = todos.filter((todo) => !set.has(todo.id));
    return next.length === todos.length ? todos : next;
  }

  /** 메모: 문자열만, 최대 길이로 자름(앞뒤 공백·줄바꿈은 사용자가 쓴 그대로 둔다). */
  function normalizeNotes(value) {
    if (typeof value !== 'string') return '';
    const chars = Array.from(value);
    return chars.length > MAX_NOTES_LENGTH ? chars.slice(0, MAX_NOTES_LENGTH).join('') : value;
  }

  // ---------------------------------------------------------------- 태그

  /** '#A프로젝트' → 'A프로젝트'. 공백은 없애고 최대 길이로 자른다. 비면 ''. */
  function normalizeTag(value) {
    if (typeof value !== 'string') return '';
    const tag = value.normalize('NFC').replace(/^#+/, '').replace(/[\s,#]+/g, '');
    return Array.from(tag).slice(0, MAX_TAG_LENGTH).join('');
  }

  /** 배열 또는 '#A #B, C' 같은 문자열 → 중복 없는 태그 배열(대소문자 무시, 최대 MAX_TAGS개). */
  function normalizeTags(value) {
    const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[\s,]+/) : [];
    const seen = new Set();
    const tags = [];
    for (const item of list) {
      const tag = normalizeTag(item);
      const key = tag.toLowerCase();
      if (!tag || seen.has(key)) continue;
      seen.add(key);
      tags.push(tag);
      if (tags.length >= MAX_TAGS) break;
    }
    return tags;
  }

  function hasTag(todo, tag) {
    const key = String(tag).toLowerCase();
    return (todo.tags || []).some((t) => t.toLowerCase() === key);
  }

  /** 태그별 현황: [{ tag, total, done, open, overdue }] — 할 일이 많은 태그 먼저, 같으면 이름순. */
  function tagStats(todos, today) {
    const map = new Map();
    for (const todo of todos) {
      for (const tag of todo.tags || []) {
        const key = tag.toLowerCase();
        if (!map.has(key)) map.set(key, { tag, total: 0, done: 0, open: 0, overdue: 0 });
        const s = map.get(key);
        s.total += 1;
        if (todo.completed) s.done += 1;
        else s.open += 1;
        if (today && isOverdue(todo, today)) s.overdue += 1;
      }
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total || a.tag.localeCompare(b.tag, 'ko'));
  }

  // ---------------------------------------------------------------- 반복

  function weekdayOf(dateString) {
    return new Date(dateParts(dateString).utc).getUTCDay();
  }

  /** y년 m월의 day일. 그 달에 없는 날(31일 등)이면 그 달 마지막 날. */
  function clampedDate(y, m, day) {
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return `${y}-${String(m).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
  }

  /** 반복 규칙 정리. 매월은 기준일(day)을 기억해 31일 → 2월 28일 → 3월 31일처럼 밀리지 않게 한다. */
  function normalizeRepeat(value, dueDate) {
    if (!value) return null;
    const freq = typeof value === 'string' ? value : value.freq;
    if (!REPEAT_FREQS.includes(freq)) return null;
    if (freq !== 'monthly') return { freq };
    const day = Number.isInteger(value.day) && value.day >= 1 && value.day <= 31
      ? value.day
      : normalizeDueDate(dueDate) ? dateParts(dueDate).d : null;
    return day ? { freq, day } : { freq };
  }

  function repeatLabel(repeat) {
    if (!repeat) return '';
    if (repeat.freq === 'monthly' && repeat.day) return `매월 ${repeat.day}일`;
    return REPEAT_LABELS[repeat.freq] || '';
  }

  /** 반복 규칙에 따라 date 다음 회차의 날짜 */
  function stepRepeat(repeat, date) {
    switch (repeat.freq) {
      case 'daily':
        return addDays(date, 1);
      case 'weekdays': {
        let next = addDays(date, 1);
        while (weekdayOf(next) === 0 || weekdayOf(next) === 6) next = addDays(next, 1);
        return next;
      }
      case 'weekly':
        return addDays(date, 7);
      case 'biweekly':
        return addDays(date, 14);
      case 'monthly': {
        const { y, m, d } = dateParts(date);
        const { year, month } = addMonths(y, m, 1);
        return clampedDate(year, month, repeat.day || d);
      }
      default:
        return addDays(date, 1);
    }
  }

  /**
   * 반복 할 일을 끝냈을 때 다음 회차의 마감일: 마감일(없으면 오늘)에서 한 회차 뒤로,
   * 그래도 오늘 이전이면 오늘보다 뒤가 될 때까지 넘긴다(밀린 일을 끝내도 지난 날짜가 생기지 않게).
   */
  function nextRepeatDate(repeat, dueDate, today) {
    const base = normalizeDueDate(dueDate) || today;
    let next = stepRepeat(repeat, base);
    for (let guard = 0; next <= today && guard < 2000; guard += 1) next = stepRepeat(repeat, next);
    return next;
  }

  /** 마감일 없이 반복만 정했을 때 첫 회차: 오늘(평일마다는 다음 평일, 매월 N일은 다가오는 N일). */
  function firstRepeatDate(repeat, today) {
    if (repeat.freq === 'weekdays') {
      let date = today;
      while (weekdayOf(date) === 0 || weekdayOf(date) === 6) date = addDays(date, 1);
      return date;
    }
    if (repeat.freq === 'monthly' && repeat.day) {
      const { y, m } = dateParts(today);
      const date = clampedDate(y, m, repeat.day);
      if (date >= today) return date;
      const next = addMonths(y, m, 1);
      return clampedDate(next.year, next.month, repeat.day);
    }
    return today;
  }

  /**
   * 반복 할 일 처리(상태를 바꾼 뒤 한 번 부른다):
   *  - 완료됐는데 다음 회차가 없으면 다음 회차를 만들어 바로 아래에 넣는다(제목·마감 시각·메모·태그·담당자·단계 복사, 단계는 미완으로).
   *  - 완료를 풀었는데 다음 회차가 있으면, 그 회차가 아직 끝나지 않았을 때 거둬들인다.
   * 바뀐 것이 없으면 원본 배열.
   */
  function applyRepeats(todos, now = Date.now(), today = toDateString(new Date(now))) {
    const byId = new Map(todos.map((t) => [t.id, t]));
    const remove = new Set();
    const spawned = new Map(); // 원본 id → 새 회차
    let changed = false;
    const mapped = todos.map((todo) => {
      if (!todo.repeat) return todo;
      if (todo.completed && !todo.repeatNextId) {
        const copy = withDueTime({
          id: createId(),
          title: todo.title,
          completed: false,
          completedAt: null,
          dueDate: nextRepeatDate(todo.repeat, todo.dueDate, today),
          notes: todo.notes || '',
          createdAt: now,
          subtasks: (todo.subtasks || []).map((s) => ({ id: createId(), title: s.title, completed: false })),
          doing: false,
          assignee: todo.assignee || '',
          journalDate: null,
          tags: (todo.tags || []).slice(),
          repeat: { ...todo.repeat },
          repeatNextId: null,
          ...(todo.pinned ? { pinned: true } : {}),
          ...priorityField(todo.priority),
          ...noteLink(todo.noteId),
        }, todo.dueTime);
        spawned.set(todo.id, copy);
        changed = true;
        return { ...todo, repeatNextId: copy.id };
      }
      if (!todo.completed && todo.repeatNextId) {
        const next = byId.get(todo.repeatNextId);
        if (next && !next.completed && !next.repeatNextId) remove.add(next.id);
        changed = true;
        return { ...todo, repeatNextId: null };
      }
      return todo;
    });
    if (!changed) return todos;
    const out = [];
    for (const todo of mapped) {
      if (remove.has(todo.id)) continue;
      out.push(todo);
      if (spawned.has(todo.id)) out.push(spawned.get(todo.id));
    }
    return out;
  }

  // ---------------------------------------------------------------- 빠른 입력(문장 해석)

  const WEEKDAY_INDEX = { 일: 0, 월: 1, 화: 2, 수: 3, 목: 4, 금: 5, 토: 6 };
  const END = '(?:까지|에|부터)?(?=\\s)';

  /** 오늘 이후(오늘 포함) 가장 가까운 그 요일 */
  function upcomingWeekday(today, weekday) {
    return addDays(today, (weekday - weekdayOf(today) + 7) % 7);
  }

  /** 월요일에 시작하는 주의 월요일 */
  function mondayOf(date) {
    return addDays(date, -((weekdayOf(date) + 6) % 7));
  }

  /** 연도 없이 쓴 월·일: 올해 그 날이 이미 지났으면 내년 */
  function monthDayDate(m, d, today, year) {
    const y = year || dateParts(today).y;
    const date = normalizeDueDate(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
    if (!date) return null;
    if (!year && date < today) return normalizeDueDate(`${y + 1}-${date.slice(5)}`);
    return date;
  }

  /**
   * 말로 쓴 시(時)를 24시간으로. 맞지 않으면 null.
   * guess면 오전·오후를 안 쓴 1~6시를 오후로 본다('3시 회의'·'3:00' → 15시, '03:00'처럼 두 자리로 쓴 것은 그대로).
   */
  function toHour24(word, hour, guess) {
    if (!word) return hour > 23 ? null : guess && hour >= 1 && hour <= 6 ? hour + 12 : hour;
    if (hour > 12) return word === '오전' || word === '아침' || word === '새벽' || hour > 23 ? null : hour; // '오후 15시'
    if (word === '오전' || word === '아침' || word === '새벽') return hour === 12 ? (word === '아침' ? null : 0) : hour;
    if (word === '낮') return hour >= 1 && hour <= 5 ? hour + 12 : hour >= 10 ? hour : null;
    if (word === '밤' && (hour === 12 || hour < 6)) return null; // '밤 12시·1시'는 날짜가 바뀌어 애매하다
    return hour === 12 ? (word === '오후' ? 12 : null) : hour === 0 ? null : hour + 12;
  }

  /**
   * 할 일 입력 문장을 해석한다(AI 없이 규칙으로).
   *  날짜: 오늘·내일·모레·글피 · N일 후 · (이번 주/다음 주) 금요일 · 이번 주까지 · 12/20 · 12월 20일 · 20일까지 · 다음 달 5일
   *  시각: 14:30 · 오후 3시 · 오전 9시 30분 · 3시 반 · 정오 (오전·오후 없이 쓴 1~6시는 오후로 본다)
   *  반복: 매일 · 평일마다 · 매주 (월요일) · 격주 (화요일) · 월요일마다 · 매월 (25일) · 매달
   *  태그: #A프로젝트
   * 날짜 없이 시각만 쓰면 오늘, now('HH:MM')보다 이르면 내일로 잡는다.
   * 결과: { title, dueDate, dueTime, repeat, tags, found: 날짜·시각·반복·태그를 찾았는지 }
   * 해석한 낱말은 제목에서 뺀다. 빼고 나니 제목이 비면 원문을 제목으로 쓰고 아무것도 해석하지 않은 것으로 본다.
   */
  function parseQuickInput(text, today, now = null) {
    const original = typeof text === 'string' ? text.trim() : '';
    let rest = ' ' + original.replace(/\s+/g, ' ') + ' ';
    let dueDate = null;
    let dueTime = null;
    let repeat = null;
    let repeatDate = null;
    const tags = [];
    let priority = null;
    const take = (pattern, fn) => {
      rest = rest.replace(new RegExp(pattern, 'g'), (...m) => (fn(m) === false ? m[0] : ' '));
    };

    take('(?<=\\s)#([^\\s#]+)(?=\\s)', (m) => {
      const tag = normalizeTag(m[1]);
      if (!tag) return false;
      if (!tags.some((t) => t.toLowerCase() === tag.toLowerCase()) && tags.length < MAX_TAGS) tags.push(tag);
    });

    // 우선순위: !높음 · !보통 · !낮음
    take('(?<=\\s)!(높음|보통|낮음)(?=\\s)', (m) => {
      if (priority) return false;
      priority = { 높음: 'high', 보통: 'normal', 낮음: 'low' }[m[1]];
    });

    // 반복
    take('(?<=\\s)매일(?:마다)?(?=\\s)', () => {
      if (repeat) return false;
      repeat = { freq: 'daily' };
    });
    take('(?<=\\s)(?:평일마다|매\\s?평일)(?=\\s)', () => {
      if (repeat) return false;
      repeat = { freq: 'weekdays' };
    });
    take('(?<=\\s)(매주|격주)(?:\\s?([월화수목금토일])요일(?:마다)?)?(?=\\s)', (m) => {
      if (repeat) return false;
      repeat = { freq: m[1] === '격주' ? 'biweekly' : 'weekly' };
      if (m[2]) repeatDate = upcomingWeekday(today, WEEKDAY_INDEX[m[2]]);
    });
    take('(?<=\\s)([월화수목금토일])요일마다(?=\\s)', (m) => {
      if (repeat) return false;
      repeat = { freq: 'weekly' };
      repeatDate = upcomingWeekday(today, WEEKDAY_INDEX[m[1]]);
    });
    take('(?<=\\s)(?:매월|매달)(?:\\s?(\\d{1,2})일)?(?:마다)?(?=\\s)', (m) => {
      if (repeat) return false;
      const day = m[1] ? Number(m[1]) : null;
      if (day !== null && (day < 1 || day > 31)) return false;
      repeat = day ? { freq: 'monthly', day } : { freq: 'monthly' };
      if (day) repeatDate = firstRepeatDate(repeat, today);
    });

    // 날짜(처음 찾은 하나만)
    const setDate = (date) => {
      if (dueDate || !date) return false;
      dueDate = date;
    };
    take('(?<=\\s)(오늘|내일|모레|글피)' + END, (m) =>
      setDate(addDays(today, { 오늘: 0, 내일: 1, 모레: 2, 글피: 3 }[m[1]])));
    take('(?<=\\s)(\\d{1,3})일\\s?(?:후|뒤)(?:에|까지)?(?=\\s)', (m) => setDate(addDays(today, Number(m[1]))));
    take('(?<=\\s)(이번\\s?주|금주|다음\\s?주|담주|다다음\\s?주)\\s?([월화수목금토일])요일' + END, (m) => {
      const offset = /다다음/.test(m[1]) ? 14 : /다음|담/.test(m[1]) ? 7 : 0;
      return setDate(addDays(mondayOf(today), offset + (WEEKDAY_INDEX[m[2]] + 6) % 7));
    });
    take('(?<=\\s)([월화수목금토일])요일' + END, (m) => setDate(upcomingWeekday(today, WEEKDAY_INDEX[m[1]])));
    take('(?<=\\s)(이번\\s?주|금주|다음\\s?주|담주)(?:까지|중|중에|안에)(?=\\s)', (m) => {
      const offset = /다음|담/.test(m[1]) ? 7 : 0;
      return setDate(addDays(mondayOf(today), offset + 4)); // 그 주 금요일
    });
    take('(?<=\\s)(\\d{4})[-.](\\d{1,2})[-.](\\d{1,2})\\.?' + END, (m) =>
      setDate(monthDayDate(Number(m[2]), Number(m[3]), today, Number(m[1]))));
    take('(?<=\\s)(\\d{1,2})/(\\d{1,2})' + END, (m) => setDate(monthDayDate(Number(m[1]), Number(m[2]), today, null)));
    take('(?<=\\s)(?:(\\d{4})년\\s?)?(\\d{1,2})월\\s?(\\d{1,2})일' + END, (m) =>
      setDate(monthDayDate(Number(m[2]), Number(m[3]), today, m[1] ? Number(m[1]) : null)));
    take('(?<=\\s)(다음\\s?달|담달)\\s?(\\d{1,2})일' + END, (m) => {
      const { y, m: month } = dateParts(today);
      const next = addMonths(y, month, 1);
      return setDate(normalizeDueDate(`${next.year}-${String(next.month).padStart(2, '0')}-${String(Number(m[2])).padStart(2, '0')}`));
    });
    take('(?<=\\s)(\\d{1,2})일(?:까지|에)(?=\\s)', (m) => {
      const { y, m: month } = dateParts(today);
      let date = normalizeDueDate(`${y}-${String(month).padStart(2, '0')}-${String(Number(m[1])).padStart(2, '0')}`);
      if (date && date < today) {
        const next = addMonths(y, month, 1);
        date = normalizeDueDate(`${next.year}-${String(next.month).padStart(2, '0')}-${String(Number(m[1])).padStart(2, '0')}`);
      }
      return setDate(date);
    });

    // 시각(처음 찾은 하나만)
    const setTime = (hour, minute) => {
      if (dueTime || hour === null || hour > 23 || minute > 59) return false;
      dueTime = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
    };
    const MERIDIEM = '(?:(오전|오후|아침|낮|저녁|밤|새벽)\\s?)?';
    take('(?<=\\s)' + MERIDIEM + '(\\d{1,2}):(\\d{2})' + END, (m) => setTime(toHour24(m[1], Number(m[2]), m[2].length === 1), Number(m[3])));
    take('(?<=\\s)' + MERIDIEM + '(\\d{1,2})시(?:\\s?(?:(\\d{1,2})분|(반)))?' + END, (m) =>
      setTime(toHour24(m[1], Number(m[2]), true), m[4] ? 30 : Number(m[3] || 0)));
    take('(?<=\\s)정오' + END, () => setTime(12, 0));

    const title = rest.replace(/\s+/g, ' ').trim();
    if (!title) return { title: original, dueDate: null, dueTime: null, repeat: null, tags: [], priority: null, found: false };
    if (repeat && !dueDate) dueDate = repeatDate || firstRepeatDate(repeat, today);
    if (dueTime && !dueDate) dueDate = dateForTime(dueTime, today, now);
    if (repeat && repeat.freq === 'monthly' && !repeat.day && dueDate) repeat = { freq: 'monthly', day: dateParts(dueDate).d };
    if (priority === 'normal') priority = null;
    return { title, dueDate, dueTime, repeat, tags, priority, found: Boolean(dueDate || repeat || tags.length || priority) };
  }

  // ---------------------------------------------------------------- 달력

  /** (year, month)에 delta개월을 더한다. month는 1~12. */
  function addMonths(year, month, delta) {
    const index = year * 12 + (month - 1) + delta;
    return { year: Math.floor(index / 12), month: (index % 12) + 1 };
  }

  /** 달력 6주(42칸)의 날짜 목록. 해당 월 1일이 속한 주의 일요일부터 시작한다. */
  function monthGrid(year, month) {
    const first = `${year}-${String(month).padStart(2, '0')}-01`;
    const weekday = new Date(dateParts(first).utc).getUTCDay(); // 0 = 일요일
    const start = addDays(first, -weekday);
    return Array.from({ length: 42 }, (_, i) => addDays(start, i));
  }

  /** 마감일별로 묶는다(Map: 'YYYY-MM-DD' → 할 일[]). 각 날짜 안에서는 미완료가 먼저, 그다음 이른 시각, 기존 순서. */
  function groupByDueDate(todos) {
    const map = new Map();
    for (const todo of todos) {
      if (!todo.dueDate) continue;
      if (!map.has(todo.dueDate)) map.set(todo.dueDate, []);
      map.get(todo.dueDate).push(todo);
    }
    for (const list of map.values()) {
      list.sort((a, b) => Number(a.completed) - Number(b.completed) || compareDue(a, b));
    }
    return map;
  }

  // ---------------------------------------------------------------- 검색

  /** 검색어를 공백으로 나눈 소문자 키워드 목록으로. 비어 있으면 []. */
  function parseQuery(query) {
    if (typeof query !== 'string') return [];
    return Array.from(new Set(query.normalize('NFC').toLowerCase().split(/\s+/).filter(Boolean)));
  }

  /** 모든 키워드가 제목 또는 단계 중 어딘가에 들어 있으면 true. 키워드가 없으면 항상 true. */
  function matchesQuery(todo, terms) {
    if (!terms.length) return true;
    const haystack = [todo.title, ...todo.subtasks.map((s) => s.title), todo.notes || '', todo.assignee || '',
      ...(todo.tags || []).map((tag) => '#' + tag)]
      .join('\n').normalize('NFC').toLowerCase();
    return terms.every((term) => haystack.includes(term));
  }

  /** text 안에서 키워드가 나오는 구간 [시작, 끝) 목록(겹치면 합침). 강조 표시에 쓴다. */
  function findMatches(text, terms) {
    if (!terms.length || !text) return [];
    const lower = text.normalize('NFC').toLowerCase();
    if (lower.length !== text.length) return []; // 대소문자 변환으로 길이가 바뀌는 드문 문자는 강조 생략
    const ranges = [];
    for (const term of terms) {
      let from = 0;
      for (;;) {
        const at = lower.indexOf(term, from);
        if (at === -1) break;
        ranges.push([at, at + term.length]);
        from = at + term.length;
      }
    }
    ranges.sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const range of ranges) {
      const last = merged[merged.length - 1];
      if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
      else merged.push(range.slice());
    }
    return merged;
  }

  /**
   * 완료 항목을 완료한 날짜(로컬)별로 묶는다. 최근 날짜·최근 시각이 먼저.
   * 완료 시각이 기록되지 않은(이전 버전) 항목은 date: null 묶음으로 맨 뒤에.
   */
  function groupCompletedByDate(todos) {
    const done = todos.filter((todo) => todo.completed);
    const withTime = done.filter((todo) => todo.completedAt !== null).sort((a, b) => b.completedAt - a.completedAt);
    const groups = [];
    for (const todo of withTime) {
      const date = toDateString(new Date(todo.completedAt));
      const last = groups[groups.length - 1];
      if (last && last.date === date) last.items.push(todo);
      else groups.push({ date, items: [todo] });
    }
    const unknown = done.filter((todo) => todo.completedAt === null);
    if (unknown.length) groups.push({ date: null, items: unknown });
    return groups;
  }

  // ---------------------------------------------------------------- 하위 작업(단계)

  /** 단계를 추가한다. 비어 있거나 이미 MAX_SUBTASKS개면 원본 유지. 새 단계가 생기면 상위 항목은 미완료로. */
  function addSubtask(todos, todoId, title, options = {}) {
    const normalized = normalizeTitle(title, MAX_SUBTASK_TITLE_LENGTH);
    if (!normalized) return todos;
    return updateById(todos, todoId, (todo) => {
      if (todo.subtasks.length >= MAX_SUBTASKS) return todo;
      const subtask = { id: options.id ?? createId(), title: normalized, completed: false };
      return { ...withCompleted(todo, false), subtasks: [...todo.subtasks, subtask] };
    });
  }

  /**
   * 단계의 완료 상태를 뒤집는다.
   * 모든 단계가 끝나면 상위 항목도 완료되고, 단계를 다시 미완료로 돌리면 상위 항목도 미완료가 된다.
   */
  function toggleSubtask(todos, todoId, subtaskId, now = Date.now()) {
    return updateById(todos, todoId, (todo) => {
      const index = todo.subtasks.findIndex((s) => s.id === subtaskId);
      if (index === -1) return todo;
      const nowDone = !todo.subtasks[index].completed;
      const subtasks = todo.subtasks.map((s, i) => (i === index ? { ...s, completed: nowDone } : s));
      const completed = subtasks.every((s) => s.completed) ? true : nowDone ? todo.completed : false;
      return { ...withCompleted(todo, completed, now), subtasks };
    });
  }

  function removeSubtask(todos, todoId, subtaskId) {
    return updateById(todos, todoId, (todo) => {
      const subtasks = todo.subtasks.filter((s) => s.id !== subtaskId);
      return subtasks.length === todo.subtasks.length ? todo : { ...todo, subtasks };
    });
  }

  /** 저장된 단계 검증. 예전 회의 묶음에서 옮겨 온 할 일을 위해 추가 한도(MAX_SUBTASKS)보다 넉넉히 읽는다. */
  function sanitizeSubtasks(value) {
    if (!Array.isArray(value)) return [];
    const seen = new Set();
    const subtasks = [];
    for (const item of value) {
      if (subtasks.length >= MAX_STORED_SUBTASKS) break;
      if (!item || typeof item !== 'object') continue;
      const title = normalizeTitle(item.title, MAX_STORED_SUBTASK_TITLE_LENGTH);
      if (typeof item.id !== 'string' || !item.id || !title || seen.has(item.id)) continue;
      seen.add(item.id);
      subtasks.push({ id: item.id, title, completed: item.completed === true });
    }
    return subtasks;
  }

  /**
   * 예전 회의 묶음의 단계(액션 아이템)를 일반 단계로: 담당자·기한·진행 중 표시를 이름 뒤에 붙여 남긴다.
   * '샘플 발송' + 김철수 · 12/16 · 진행 중 → '샘플 발송 (김철수 · 12/16까지 · 진행 중)'
   */
  function flattenGroupSubtasks(value) {
    if (!Array.isArray(value)) return value;
    return value.map((item) => {
      if (!item || typeof item !== 'object' || typeof item.title !== 'string') return item;
      const extra = [];
      const assignee = normalizeTitle(item.assignee, MAX_ASSIGNEE_LENGTH);
      if (assignee) extra.push(assignee);
      const due = normalizeDueDate(item.dueDate);
      if (due) extra.push(`${Number(due.slice(5, 7))}/${Number(due.slice(8))}까지`);
      if (item.completed !== true && item.doing === true) extra.push('진행 중');
      const title = item.title.trim();
      return { ...item, title: extra.length && title ? `${title} (${extra.join(' · ')})` : title };
    });
  }

  /**
   * id 항목을 targetId 항목의 앞(before) 또는 뒤(after)로 옮긴다.
   * 필터로 일부만 보일 때도 '보이는 이웃' 기준으로 옮길 수 있도록 인덱스 대신 기준 항목을 받는다.
   */
  function moveTodo(todos, id, targetId, position = 'before') {
    if (id === targetId) return todos;
    const item = todos.find((todo) => todo.id === id);
    if (!item || !todos.some((todo) => todo.id === targetId)) return todos;
    const rest = todos.filter((todo) => todo.id !== id);
    let index = rest.findIndex((todo) => todo.id === targetId);
    if (position === 'after') index += 1;
    const next = [...rest.slice(0, index), item, ...rest.slice(index)];
    return next.every((todo, i) => todo === todos[i]) ? todos : next;
  }

  /**
   * 마감일순 정렬: 미완료 중 마감일 있는 항목(가까운 날짜·시각 먼저 — 기한 지난 항목이 맨 위)
   * → 미완료 중 마감일 없는 항목 → 완료 항목. 같은 묶음 안에서는 기존(직접 정한) 순서를 유지한다.
   * hold에 든 id는 완료됐어도 미완료처럼 취급한다(완료 애니메이션 동안 자리를 지키게 하려고).
   * 순서가 그대로면 원본 배열을 돌려준다.
   */
  function sortByDue(todos, hold) {
    const rank = (todo) => {
      if (todo.completed && !(hold && hold.has(todo.id))) return 2;
      return todo.dueDate ? 0 : 1;
    };
    const sorted = todos
      .map((todo, index) => ({ todo, index, rank: rank(todo) }))
      .sort((a, b) => {
        if (a.rank !== b.rank) return a.rank - b.rank;
        return (a.rank === 0 && compareDue(a.todo, b.todo)) || a.index - b.index;
      })
      .map((entry) => entry.todo);
    return sorted.every((todo, i) => todo === todos[i]) ? todos : sorted;
  }

  /** 우선순위순 정렬: 높음 → 보통 → 낮음 → 완료. 같은 우선순위 안에서는 마감일순. hold는 sortByDue와 같다. */
  function sortByPriority(todos, hold) {
    const rank = (todo) => {
      if (todo.completed && !(hold && hold.has(todo.id))) return 3;
      return todo.priority === 'high' ? 0 : todo.priority === 'low' ? 2 : 1;
    };
    const sorted = sortByDue(todos, hold).slice().sort((a, b) => rank(a) - rank(b));
    return sorted.every((todo, i) => todo === todos[i]) ? todos : sorted;
  }

  /**
   * 보드의 세 칸으로 나눈다. 할 일·진행 중은 받은 순서 그대로, 완료는 최근에 끝낸 순으로 doneLimit건까지(전체 수는 doneTotal).
   */
  function boardColumns(todos, doneLimit = Infinity) {
    const done = todos.filter((todo) => todo.completed).sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0));
    return {
      todo: todos.filter((todo) => getStatus(todo) === 'todo'),
      doing: todos.filter((todo) => getStatus(todo) === 'doing'),
      done: done.slice(0, doneLimit),
      doneTotal: done.length,
    };
  }

  /** 맨 위 고정을 켜고 끈다. */
  function togglePin(todos, id) {
    return updateById(todos, id, (todo) => {
      const { pinned, ...rest } = todo;
      return pinned ? rest : { ...rest, pinned: true };
    });
  }

  /** 고정한 미완료 할 일을 맨 위로(나머지 순서는 그대로). 순서가 그대로면 원본 배열. hold는 sortByDue와 같다. */
  function pinnedFirst(todos, hold) {
    const top = (todo) => todo.pinned === true && (!todo.completed || Boolean(hold && hold.has(todo.id)));
    const sorted = [...todos.filter(top), ...todos.filter((todo) => !top(todo))];
    return sorted.every((todo, i) => todo === todos[i]) ? todos : sorted;
  }

  function removeTodo(todos, id) {
    const next = todos.filter((todo) => todo.id !== id);
    return next.length === todos.length ? todos : next;
  }

  function clearCompleted(todos) {
    const next = todos.filter((todo) => !todo.completed);
    return next.length === todos.length ? todos : next;
  }

  /** filter: 'all' | 'active' | 'completed' | 'overdue'('overdue'는 today 필요) */
  function filterTodos(todos, filter, today) {
    if (filter === 'active') return todos.filter((todo) => !todo.completed);
    if (filter === 'completed') return todos.filter((todo) => todo.completed);
    if (filter === 'overdue') return todos.filter((todo) => isOverdue(todo, today));
    return todos;
  }

  function countActive(todos) {
    return todos.reduce((count, todo) => count + (todo.completed ? 0 : 1), 0);
  }

  /** URL 해시('#/active' 등)를 필터 이름으로 바꾼다. 알 수 없는 값은 'all'. */
  function parseFilter(hash) {
    const name = String(hash || '').replace(/^#\/?/, '');
    return FILTERS.includes(name) ? name : 'all';
  }

  /** 저장소에서 읽은 값을 검증해 올바른 항목만 남긴다(중복 id 제거 포함). */
  function sanitizeTodos(value) {
    if (!Array.isArray(value)) return [];
    const seen = new Set();
    const todos = [];
    for (const item of value) {
      if (!item || typeof item !== 'object') continue;
      const id = item.id;
      const title = normalizeTitle(item.title);
      if (typeof id !== 'string' || !id || !title || seen.has(id)) continue;
      seen.add(id);
      todos.push(withDueTime({
        id,
        title,
        completed: item.completed === true,
        dueDate: normalizeDueDate(item.dueDate), // 이전 버전 데이터(필드 없음)는 '마감 없음'
        createdAt: Number.isFinite(item.createdAt) ? item.createdAt : 0,
        completedAt: item.completed === true && Number.isFinite(item.completedAt) ? item.completedAt : null,
        // 예전 회의 묶음(meetingId)은 일반 할 일로: 액션의 담당자·기한은 단계 이름에 붙인다
        subtasks: sanitizeSubtasks(typeof item.meetingId === 'string' && item.meetingId ? flattenGroupSubtasks(item.subtasks) : item.subtasks),
        notes: normalizeNotes(item.notes),
        // 이전 버전 데이터에는 아래 필드가 없다: 미완 · 담당자 없음
        doing: item.completed !== true && item.doing === true,
        assignee: normalizeTitle(item.assignee, MAX_ASSIGNEE_LENGTH),
        journalDate: normalizeDueDate(item.journalDate), // 일기 연결 없음이면 null
        tags: normalizeTags(item.tags),
        repeat: normalizeRepeat(item.repeat, item.dueDate),
        repeatNextId: typeof item.repeatNextId === 'string' && item.repeatNextId ? item.repeatNextId : null,
        ...(item.pinned === true ? { pinned: true } : {}),
        ...priorityField(item.priority),
        ...noteLink(item.noteId),
      }, item.dueTime));
    }
    return todos;
  }

  /** 저장소에서 목록을 읽는다. 저장소가 없거나 데이터가 깨졌으면 빈 목록. */
  function loadTodos(storage, key) {
    if (!storage) return [];
    try {
      const raw = storage.getItem(key);
      return raw ? sanitizeTodos(JSON.parse(raw)) : [];
    } catch {
      return [];
    }
  }

  /** 목록을 저장한다. 성공하면 true, 저장소를 쓸 수 없으면 false. */
  function saveTodos(storage, key, todos) {
    if (!storage) return false;
    try {
      storage.setItem(key, JSON.stringify(todos));
      return true;
    } catch {
      return false;
    }
  }

  global.TodoCore = Object.freeze({
    MAX_TITLE_LENGTH,
    MAX_SUBTASKS,
    MAX_SUBTASK_TITLE_LENGTH,
    FILTERS,
    addDays,
    MAX_NOTES_LENGTH,
    MAX_ASSIGNEE_LENGTH,
    STATUSES,
    MAX_TAGS,
    REPEAT_FREQS,
    REPEAT_LABELS,
    normalizeTag,
    normalizeTags,
    hasTag,
    tagStats,
    normalizeRepeat,
    repeatLabel,
    nextRepeatDate,
    firstRepeatDate,
    applyRepeats,
    parseQuickInput,
    weekdayOf,
    mondayOf,
    getStatus,
    setStatus,
    normalizeNotes,
    addMonths,
    monthGrid,
    groupByDueDate,
    moveTodo,
    sortByDue,
    sortByPriority,
    boardColumns,
    PRIORITY_LABELS,
    togglePin,
    pinnedFirst,
    removeMany,
    parseQuery,
    matchesQuery,
    findMatches,
    groupCompletedByDate,
    postponeTodo,
    addSubtask,
    toggleSubtask,
    removeSubtask,
    normalizeTitle,
    createId,
    addTodo,
    toggleTodo,
    toggleAll,
    updateTodo,
    updateTitle,
    setDueDate,
    removeTodo,
    clearCompleted,
    filterTodos,
    countActive,
    normalizeDueDate,
    normalizeDueTime,
    dateForTime,
    compareDue,
    toDateString,
    toTimeString,
    daysBetween,
    formatDateLong,
    describeDue,
    isOverdue,
    getStats,
    parseFilter,
    sanitizeTodos,
    loadTodos,
    saveTodos,
  });
})(globalThis);
