/**
 * TodoCore — 할 일 목록의 순수 상태 로직 (DOM에 의존하지 않음).
 *
 * 모든 변경 함수는 입력 배열을 수정하지 않고 새 배열을 돌려준다.
 * 실제로 바뀐 것이 없으면 입력 배열을 그대로 돌려주므로,
 * 호출하는 쪽은 `next === prev` 비교만으로 저장·렌더링을 건너뛸 수 있다.
 *
 * Todo 형태: {
 *   id: string, title: string, completed: boolean, dueDate: string|null, createdAt: number,
 *   subtasks: Array<{ id: string, title: string, completed: boolean }>,  // 최대 MAX_SUBTASKS개
 *     // 회의 묶음(meetingId가 있는 할 일)의 단계는 액션 아이템이다: 최대 MAX_GROUP_SUBTASKS개,
 *     // 선택 필드 doing(진행 중)·dueDate(기한)·assignee(담당자)를 더 가진다. 단계 id = 액션 아이템 id.
 *   completedAt: number|null,  // 완료한 시각(ms). 미완료면 null, 이전 버전 데이터의 완료 항목도 null
 *   notes: string,  // 상세 메모(최대 MAX_NOTES_LENGTH자)
 *   doing: boolean,  // 진행 중 표시(완료면 항상 false). 상태: 미완(todo) / 진행(doing) / 완료(done)
 *   meetingId: string|null,  // 회의 묶음이면 출처 회의 id (액션 아이템들이 단계로 들어 있다)
 *   actionId: string|null,  // (이전 버전) 액션 아이템 하나를 할 일 하나로 만들던 때의 액션 id
 *   assignee: string,  // 담당자(회의록 액션 아이템에서 옴, 최대 MAX_ASSIGNEE_LENGTH자)
 *   journalDate: string|null  // 일기의 계획 블록에서 등록됐으면 그 일기 날짜 'YYYY-MM-DD'
 * }
 * dueDate는 로컬 날짜 'YYYY-MM-DD' 문자열(시간대 영향 없음)이며, 같은 형식끼리는 문자열 비교로 선후를 알 수 있다.
 */
(function (global) {
  'use strict';

  const MAX_TITLE_LENGTH = 200;
  const MAX_SUBTASKS = 5;
  const MAX_SUBTASK_TITLE_LENGTH = 100;
  const MAX_NOTES_LENGTH = 5000;
  const MAX_ASSIGNEE_LENGTH = 100;
  const MAX_GROUP_SUBTASKS = 50; // 회의 묶음의 액션 아이템 수
  const MAX_GROUP_SUBTASK_TITLE_LENGTH = 300;
  const STATUSES = Object.freeze(['todo', 'doing', 'done']);
  const FILTERS = Object.freeze(['all', 'active', 'completed', 'overdue']);
  const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
  const DAY_MS = 24 * 60 * 60 * 1000;
  const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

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
   */
  function describeDue(dueDate, today, completed = false) {
    const { y, m, d } = dateParts(dueDate);
    const sameYear = y === dateParts(today).y;
    const short = sameYear ? `${m}월 ${d}일` : `${y}년 ${m}월 ${d}일`;
    if (completed) return { label: short, tone: 'done' };
    const diff = daysBetween(today, dueDate);
    if (diff < 0) return { label: `${-diff}일 지남`, tone: 'overdue' };
    if (diff === 0) return { label: '오늘 마감', tone: 'today' };
    if (diff === 1) return { label: '내일 마감', tone: 'soon' };
    if (diff < 7) return { label: `D-${diff}`, tone: 'soon' };
    return { label: short, tone: 'later' };
  }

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

  /**
   * 새 할 일을 목록 맨 앞에 추가한다. 제목이 비어 있으면 원본을 돌려준다.
   * options: { id, now, dueDate }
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
      meetingId: typeof options.meetingId === 'string' && options.meetingId ? options.meetingId : null,
      actionId: typeof options.actionId === 'string' && options.actionId ? options.actionId : null,
      assignee: normalizeTitle(options.assignee, MAX_ASSIGNEE_LENGTH),
      journalDate: normalizeDueDate(options.journalDate),
    };
    if (options.status === 'done') {
      todo.completed = true;
      todo.completedAt = todo.createdAt;
    }
    return [todo, ...todos];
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

  /**
   * 할 일 자체를 완료/미완료로. 회의 묶음은 단계(액션 아이템)도 함께 바꾼다:
   * 묶음을 완료하면 모든 액션이 완료, 완료를 풀면 모든 액션이 미완으로 돌아간다.
   */
  function setTodoCompleted(todo, completed, now) {
    if (todo.completed === completed) return todo;
    if (!isGroup(todo) || !todo.subtasks.length) return withCompleted(todo, completed, now);
    const subtasks = todo.subtasks.map((s) => withSubtaskStatus(s, completed ? 'done' : 'todo'));
    return applyGroupState({ ...todo, subtasks }, now);
  }

  // ---------------------------------------------------------------- 회의 묶음

  function isGroup(todo) {
    return typeof todo.meetingId === 'string' && todo.meetingId !== '';
  }

  /** 단계의 상태: 'todo' | 'doing' | 'done' */
  function getSubtaskStatus(subtask) {
    if (subtask.completed) return 'done';
    return subtask.doing ? 'doing' : 'todo';
  }

  function withSubtaskStatus(subtask, status) {
    if (getSubtaskStatus(subtask) === status && (status !== 'done' || !subtask.doing)) return subtask;
    const next = { ...subtask, completed: status === 'done' };
    if (status === 'doing' || 'doing' in subtask) next.doing = status === 'doing';
    return next;
  }

  /**
   * 회의 묶음의 상위 상태를 단계로부터 다시 계산한다.
   *  완료: 액션이 1개 이상이고 모두 완료 · 진행: 완료 전인데 진행 중이거나 끝난 액션이 있음
   *  마감일: 끝나지 않은 액션 중 가장 이른 기한(없으면 마감 없음)
   */
  function applyGroupState(todo, now = Date.now()) {
    const subtasks = todo.subtasks;
    const completed = subtasks.length > 0 && subtasks.every((s) => s.completed);
    const open = subtasks.filter((s) => !s.completed);
    const dueDates = open.map((s) => s.dueDate).filter(Boolean).sort();
    let next = withCompleted(todo, completed, now);
    const doing = !completed && subtasks.some((s) => s.completed || s.doing);
    const dueDate = dueDates[0] || null;
    if (next.doing !== doing || next.dueDate !== dueDate) next = { ...next, doing, dueDate };
    return next;
  }

  /** 회의 묶음의 단계(액션 아이템) 상태를 바꾼다. 상위 할 일의 완료·진행·마감일도 다시 계산한다. */
  function setSubtaskStatus(todos, todoId, subtaskId, status, now = Date.now()) {
    if (!STATUSES.includes(status)) return todos;
    return updateById(todos, todoId, (todo) => {
      const index = todo.subtasks.findIndex((s) => s.id === subtaskId);
      if (index === -1) return todo;
      const sub = withSubtaskStatus(todo.subtasks[index], status);
      if (sub === todo.subtasks[index]) return todo;
      const subtasks = todo.subtasks.map((s, i) => (i === index ? sub : s));
      return isGroup(todo) ? applyGroupState({ ...todo, subtasks }, now) : { ...todo, subtasks };
    });
  }

  /**
   * 회의록의 액션 아이템으로 회의 묶음 할 일을 만들거나 맞춘다.
   * group: { todoId, meetingId, title, items: [{ id, title, dueDate, assignee, status }] }
   * - 묶음이 없으면 목록 맨 앞에 새로 만든다(items의 status를 그대로 쓴다).
   * - 있으면 제목·액션 내용·기한·담당자를 맞추고, 없어진 액션은 지운다. 이미 있던 액션의 상태는 유지한다.
   * 바뀐 것이 없으면 원본 배열을 돌려준다.
   */
  function syncMeetingGroup(todos, group, now = Date.now()) {
    const title = normalizeTitle(group.title) || '회의 액션 아이템';
    const items = (group.items || []).slice(0, MAX_GROUP_SUBTASKS);
    const current = todos.find((todo) => todo.id === group.todoId);
    const build = (existing) =>
      items.map((item) => {
        const prev = existing ? existing.find((s) => s.id === item.id) : null;
        const base = prev || withSubtaskStatus({ id: item.id, title: '', completed: false, doing: false }, item.status || 'todo');
        return {
          id: item.id,
          title: normalizeTitle(item.title, MAX_GROUP_SUBTASK_TITLE_LENGTH) || '(내용 없음)',
          completed: base.completed,
          doing: !base.completed && base.doing === true,
          dueDate: normalizeDueDate(item.dueDate),
          assignee: normalizeTitle(item.assignee, MAX_ASSIGNEE_LENGTH),
        };
      });
    if (!current) {
      const todo = {
        id: group.todoId ?? createId(),
        title,
        completed: false,
        completedAt: null,
        dueDate: null,
        notes: '',
        createdAt: now,
        subtasks: build(null),
        doing: false,
        meetingId: group.meetingId,
        actionId: null,
        assignee: '',
      };
      return [applyGroupState(todo, now), ...todos];
    }
    const subtasks = build(current.subtasks);
    const same =
      current.title === title &&
      current.meetingId === group.meetingId &&
      subtasks.length === current.subtasks.length &&
      subtasks.every((s, i) => {
        const c = current.subtasks[i];
        return c.id === s.id && c.title === s.title && c.completed === s.completed && (c.doing === true) === s.doing &&
          (c.dueDate || null) === s.dueDate && (c.assignee || '') === s.assignee;
      });
    if (same) return todos;
    return updateById(todos, current.id, (todo) =>
      applyGroupState({ ...todo, title, meetingId: group.meetingId, subtasks }, now)
    );
  }

  /**
   * 제목·마감일을 바꾼다. changes에 없는 필드는 그대로 둔다.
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
    return updateById(todos, id, (todo) => {
      const same = Object.keys(patch).every((key) => todo[key] === patch[key]);
      return same ? todo : { ...todo, ...patch };
    });
  }

  /** 제목을 바꾼다. 새 제목이 비어 있으면 해당 항목을 삭제한다. */
  function updateTitle(todos, id, title) {
    return updateTodo(todos, id, { title });
  }

  function setDueDate(todos, id, dueDate) {
    return updateTodo(todos, id, { dueDate });
  }

  /**
   * 마감일을 하루 미룬다. 기한이 지났거나 마감일이 없으면 '내일'로, 앞으로 남은 마감일은 +1일.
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

  /** 마감일별로 묶는다(Map: 'YYYY-MM-DD' → 할 일[]). 각 날짜 안에서는 미완료가 먼저, 그다음 기존 순서. */
  function groupByDueDate(todos) {
    const map = new Map();
    for (const todo of todos) {
      if (!todo.dueDate) continue;
      if (!map.has(todo.dueDate)) map.set(todo.dueDate, []);
      map.get(todo.dueDate).push(todo);
    }
    for (const list of map.values()) {
      list.sort((a, b) => Number(a.completed) - Number(b.completed));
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
    const haystack = [todo.title, ...todo.subtasks.map((s) => s.title + '\n' + (s.assignee || '')), todo.notes || '', todo.assignee || '']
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
      const subtasks = todo.subtasks.map((s, i) => (i === index ? withSubtaskStatus(s, nowDone ? 'done' : 'todo') : s));
      if (isGroup(todo)) return applyGroupState({ ...todo, subtasks }, now);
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

  function sanitizeSubtasks(value, group = false) {
    if (!Array.isArray(value)) return [];
    const max = group ? MAX_GROUP_SUBTASKS : MAX_SUBTASKS;
    const maxTitle = group ? MAX_GROUP_SUBTASK_TITLE_LENGTH : MAX_SUBTASK_TITLE_LENGTH;
    const seen = new Set();
    const subtasks = [];
    for (const item of value) {
      if (subtasks.length >= max) break;
      if (!item || typeof item !== 'object') continue;
      const title = normalizeTitle(item.title, maxTitle);
      if (typeof item.id !== 'string' || !item.id || !title || seen.has(item.id)) continue;
      seen.add(item.id);
      const subtask = { id: item.id, title, completed: item.completed === true };
      if (group) {
        subtask.doing = !subtask.completed && item.doing === true;
        subtask.dueDate = normalizeDueDate(item.dueDate);
        subtask.assignee = normalizeTitle(item.assignee, MAX_ASSIGNEE_LENGTH);
      }
      subtasks.push(subtask);
    }
    return subtasks;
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
   * 마감일순 정렬: 미완료 중 마감일 있는 항목(가까운 날짜 먼저 — 기한 지난 항목이 맨 위)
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
        if (a.rank === 0 && a.todo.dueDate !== b.todo.dueDate) return a.todo.dueDate < b.todo.dueDate ? -1 : 1;
        return a.index - b.index;
      })
      .map((entry) => entry.todo);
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
      todos.push({
        id,
        title,
        completed: item.completed === true,
        dueDate: normalizeDueDate(item.dueDate), // 이전 버전 데이터(필드 없음)는 '마감 없음'
        createdAt: Number.isFinite(item.createdAt) ? item.createdAt : 0,
        completedAt: item.completed === true && Number.isFinite(item.completedAt) ? item.completedAt : null,
        subtasks: sanitizeSubtasks(item.subtasks, typeof item.meetingId === 'string' && item.meetingId !== ''),
        notes: normalizeNotes(item.notes),
        // 이전 버전 데이터에는 아래 필드가 없다: 미완 · 회의 연결 없음 · 담당자 없음
        doing: item.completed !== true && item.doing === true,
        meetingId: typeof item.meetingId === 'string' && item.meetingId ? item.meetingId : null,
        actionId: typeof item.actionId === 'string' && item.actionId ? item.actionId : null,
        assignee: normalizeTitle(item.assignee, MAX_ASSIGNEE_LENGTH),
        journalDate: normalizeDueDate(item.journalDate), // 일기 연결 없음이면 null
      });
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
    MAX_GROUP_SUBTASKS,
    getStatus,
    setStatus,
    isGroup,
    getSubtaskStatus,
    setSubtaskStatus,
    syncMeetingGroup,
    normalizeNotes,
    addMonths,
    monthGrid,
    groupByDueDate,
    moveTodo,
    sortByDue,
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
    toDateString,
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
