/**
 * SyncCore — 기기 간 동기화의 순수 로직 (DOM·네트워크에 의존하지 않음).
 *
 * 앱의 저장소(할 일·일기, 그리고 예전 회의록 데이터)를 '항목' 단위로 쪼개서 서버의 행 하나씩과 맞춘다.
 *   항목 키 = `${kind}:${id}`
 *     todo:<할 일 id>, meeting:<회의록 id>(회의록 기능은 없앴지만 이미 저장된 기록은 잃지 않게 그대로 오간다),
 *     journal:<YYYY-MM-DD>,
 *     journal-template:template(일기 양식), meta:todo-order(할 일 순서 = id 배열),
 *     note:<노트 id>, notebook:<노트북 id>
 *
 * 마지막으로 서버와 맞췄던 상태를 항목별 해시(base)로 기억해 두고,
 *   - 로컬 해시 ≠ base  → 이 기기에서 바뀜(올려야 함)
 *   - 서버 해시 ≠ base  → 다른 기기에서 바뀜(내려받아야 함)
 *   - 둘 다 바뀜        → 이 기기 쪽을 남긴다(지금 쓰고 있는 기기 우선)
 * 해시는 키 순서를 정렬한 JSON으로 만든다(서버 jsonb가 키 순서를 바꾸기 때문).
 */
(function (global) {
  'use strict';

  const KEYS = Object.freeze({
    todos: 'todo-app/todos/v1',
    meetings: 'todo-app/meetings/v1',
    journal: 'todo-app/journal/v1',
    notes: 'todo-app/notes/v1',
  });
  const ORDER_ID = 'meta:todo-order';
  const TEMPLATE_ID = 'journal-template:template';

  // ---------------------------------------------------------------- 해시

  /** 키를 정렬한 JSON 문자열. undefined 값의 키는 빠진다(JSON.stringify와 같게). */
  function canonical(value) {
    if (value === null || typeof value !== 'object') {
      const s = JSON.stringify(value);
      return s === undefined ? 'null' : s;
    }
    if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
  }

  /** cyrb53: 짧고 충돌이 드문 53비트 문자열 해시. */
  function cyrb53(str) {
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }

  /** 항목 데이터의 해시. 지워진 항목(null)은 null. */
  function hashOf(data) {
    return data === null || data === undefined ? null : cyrb53(canonical(data));
  }

  // ---------------------------------------------------------------- 저장소 ↔ 항목

  function parse(raw, fallback) {
    if (typeof raw !== 'string' || !raw) return fallback;
    try {
      const value = JSON.parse(raw);
      return value === null || value === undefined ? fallback : value;
    } catch {
      return fallback;
    }
  }

  function parseArray(raw) {
    const value = parse(raw, []);
    return Array.isArray(value) ? value.filter((x) => x && typeof x === 'object' && typeof x.id === 'string' && x.id) : [];
  }

  function parseJournal(raw) {
    const value = parse(raw, null);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { version: 1, entries: {}, template: null };
    const entries = value.entries && typeof value.entries === 'object' && !Array.isArray(value.entries) ? value.entries : {};
    return { ...value, entries, template: Array.isArray(value.template) ? value.template : null };
  }

  function parseNotes(raw) {
    const value = parse(raw, null);
    const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { version: 1, notebooks: {}, notes: {} };
    return { ...value, notebooks: obj(value.notebooks), notes: obj(value.notes) };
  }

  /**
   * 저장소 원문({todos, meetings, journal, notes}: 문자열|null)을 항목 맵으로 바꾼다.
   * @returns {Map<string, any>} 키 → 데이터
   */
  function itemsFromRaws(raws) {
    const items = new Map();
    const todos = parseArray(raws.todos);
    for (const todo of todos) items.set('todo:' + todo.id, todo);
    if (todos.length) items.set(ORDER_ID, todos.map((t) => t.id));
    for (const meeting of parseArray(raws.meetings)) items.set('meeting:' + meeting.id, meeting);
    const journal = parseJournal(raws.journal);
    for (const [date, entry] of Object.entries(journal.entries)) {
      if (entry && typeof entry === 'object') items.set('journal:' + date, entry);
    }
    if (journal.template) items.set(TEMPLATE_ID, journal.template);
    const notes = parseNotes(raws.notes);
    for (const [id, book] of Object.entries(notes.notebooks)) {
      if (id && book && typeof book === 'object') items.set('notebook:' + id, book);
    }
    for (const [id, note] of Object.entries(notes.notes)) {
      if (id && note && typeof note === 'object') items.set('note:' + id, note);
    }
    return items;
  }

  /** 항목 맵 → 키별 해시 맵(일반 객체). */
  function hashItems(items) {
    const hashes = {};
    for (const [key, data] of items) hashes[key] = hashOf(data);
    return hashes;
  }

  function splitKey(key) {
    const i = key.indexOf(':');
    return { kind: key.slice(0, i), id: key.slice(i + 1) };
  }

  /** 순서 배열대로 줄 세운다. 순서에 없는 항목은 원래 순서대로 뒤에 붙인다. */
  function applyOrder(list, order) {
    if (!Array.isArray(order) || !order.length) return list;
    const rank = new Map(order.map((id, i) => [id, i]));
    const known = list.filter((x) => rank.has(x.id)).sort((a, b) => rank.get(a.id) - rank.get(b.id));
    const rest = list.filter((x) => !rank.has(x.id));
    return known.concat(rest);
  }

  /**
   * 서버에서 받은 변경을 저장소 원문에 반영한다.
   * @param raws {todos, meetings, journal} 원문
   * @param changes Array<{key, data}> — data가 null이면 지움
   * @returns {{raws, changed: string[]}} 새 원문과 바뀐 저장소 이름들('todos'|'meetings'|'journal'|'notes')
   */
  function applyChanges(raws, changes) {
    const next = { ...raws };
    const changed = new Set();
    let todos = null;
    let meetings = null;
    let journal = null;
    let notes = null;
    let order;
    const upsert = (list, item) => {
      const i = list.findIndex((x) => x.id === item.id);
      if (i === -1) list.push(item);
      else list[i] = item;
    };
    for (const { key, data } of changes) {
      const { kind, id } = splitKey(key);
      if (key === ORDER_ID) {
        order = data;
        changed.add('todos');
      } else if (kind === 'todo') {
        todos = todos || parseArray(raws.todos);
        if (data) upsert(todos, { ...data, id });
        else todos = todos.filter((x) => x.id !== id);
        changed.add('todos');
      } else if (kind === 'meeting') {
        meetings = meetings || parseArray(raws.meetings);
        if (data) upsert(meetings, { ...data, id });
        else meetings = meetings.filter((x) => x.id !== id);
        changed.add('meetings');
      } else if (kind === 'journal') {
        journal = journal || parseJournal(raws.journal);
        journal.entries = { ...journal.entries };
        if (data) journal.entries[id] = data;
        else delete journal.entries[id];
        changed.add('journal');
      } else if (kind === 'note' || kind === 'notebook') {
        notes = notes || parseNotes(raws.notes);
        const field = kind === 'note' ? 'notes' : 'notebooks';
        notes[field] = { ...notes[field] };
        if (data) notes[field][id] = { ...data, id };
        else delete notes[field][id];
        changed.add('notes');
      } else if (key === TEMPLATE_ID) {
        journal = journal || parseJournal(raws.journal);
        journal.template = Array.isArray(data) ? data : null;
        changed.add('journal');
      }
    }
    if (changed.has('todos')) {
      todos = todos || parseArray(raws.todos);
      if (order !== undefined) todos = applyOrder(todos, order);
      next.todos = JSON.stringify(todos);
    }
    if (meetings) next.meetings = JSON.stringify(meetings);
    if (journal) next.journal = JSON.stringify(journal);
    if (notes) next.notes = JSON.stringify(notes);
    return { raws: next, changed: [...changed] };
  }

  // ---------------------------------------------------------------- 맞추기 계획

  /**
   * 한 번의 동기화에서 무엇을 받고 무엇을 올릴지 정한다.
   * @param base 지난번 맞춘 해시 {key: hash}
   * @param localItems 지금 로컬 항목 Map
   * @param rows 서버에서 받은 행 Array<{kind, id, data, deleted}>
   * @returns {{apply: Array<{key,data}>, push: Array<{key,data}>, base: object}}
   *   apply: 로컬에 반영할 서버 변경, push: 서버에 올릴 로컬 변경,
   *   base: 반영까지 끝났을 때의 해시(올릴 항목은 아직 옛 값 — 올리고 나서 바꾼다)
   */
  function plan(base, localItems, rows) {
    const nextBase = { ...base };
    const apply = [];
    const pushKeys = new Set();
    const localHash = (key) => (localItems.has(key) ? hashOf(localItems.get(key)) : null);
    const baseHash = (key) => (key in base ? base[key] : null);

    for (const row of rows) {
      const key = row.kind + ':' + row.id;
      const data = row.deleted ? null : row.data ?? null;
      const remote = hashOf(data);
      const before = baseHash(key);
      if (remote === before) continue; // 서버 쪽은 그대로
      const local = localHash(key);
      if (local === remote) {
        // 양쪽이 이미 같은 값
      } else if (local !== before) {
        pushKeys.add(key); // 양쪽 다 바뀜: 이 기기 우선
        continue;
      } else {
        apply.push({ key, data });
      }
      if (remote === null) delete nextBase[key];
      else nextBase[key] = remote;
    }

    // 로컬에서 바뀐 항목(추가·수정·삭제)
    const keys = new Set([...Object.keys(base), ...localItems.keys()]);
    for (const key of keys) {
      if (localHash(key) !== baseHash(key) && localHash(key) !== (key in nextBase ? nextBase[key] : null)) pushKeys.add(key);
    }
    // 서버 변경을 반영할 항목은 올리지 않는다
    for (const { key } of apply) pushKeys.delete(key);

    const push = [...pushKeys].map((key) => ({ key, data: localItems.has(key) ? localItems.get(key) : null }));
    return { apply, push, base: nextBase };
  }

  /** 올린 항목들을 base에 기록한다. */
  function markPushed(base, pushed) {
    const next = { ...base };
    for (const { key, data } of pushed) {
      const hash = hashOf(data);
      if (hash === null) delete next[key];
      else next[key] = hash;
    }
    return next;
  }

  // ---------------------------------------------------------------- 한꺼번에 지우기 막기

  /** 지운 것을 확인받는 기준: 한 번에 이만큼 이상 지우거나, 남은 항목을 모두 지울 때 */
  const MASS_DELETE_MIN = 5;
  const CONTENT_KINDS = Object.freeze(['todo', 'meeting', 'journal', 'note', 'notebook']);

  /**
   * 올릴 변경 중 '한꺼번에 지우기'로 볼 만한 삭제를 센다.
   * 브라우저 데이터 삭제처럼 저장소가 비어 버린 경우, 이를 사용자가 지운 것으로 알고 서버·다른 기기까지
   * 지우지 않도록 올리기 전에 확인받는 데 쓴다.
   * @param base 지난번 맞춘 해시 {key: hash}
   * @param push plan()의 push — Array<{key, data}>
   * @returns {{risky: boolean, keys: string[], counts: {todo, meeting, journal, note, notebook}, total: number}}
   *   keys: 지우려는 내용 항목 키, total: 지난번 맞춘 내용 항목 수
   */
  function massDeletion(base, push) {
    const counts = { todo: 0, meeting: 0, journal: 0, note: 0, notebook: 0 };
    const keys = [];
    for (const { key, data } of push) {
      const { kind } = splitKey(key);
      if (data !== null || !CONTENT_KINDS.includes(kind)) continue;
      counts[kind] += 1;
      keys.push(key);
    }
    const total = Object.keys(base || {}).filter((key) => CONTENT_KINDS.includes(splitKey(key).kind)).length;
    const n = keys.length;
    const risky = n >= MASS_DELETE_MIN || (n >= 2 && n === total);
    return { risky, keys, counts, total };
  }

  /** 확인창에 쓸 문장: '할 일 13건 · 회의록 2건' */
  function deletionText(counts) {
    const parts = [];
    if (counts.todo) parts.push(`할 일 ${counts.todo}건`);
    if (counts.meeting) parts.push(`회의록 ${counts.meeting}건`);
    if (counts.journal) parts.push(`예전 일기 ${counts.journal}일치`);
    if (counts.note) parts.push(`노트 ${counts.note}건`);
    if (counts.notebook) parts.push(`노트북 ${counts.notebook}개`);
    return parts.join(' · ');
  }

  /**
   * 삭제를 올리지 않고 서버 내용으로 되돌릴 때: 그 항목들을 base에서 빼 두면
   * 다음 동기화에서 '이 기기에 없고 서버에 있는 항목'이 되어 내려받는다.
   * 할 일을 되돌릴 때는 할 일 순서(meta:todo-order)도 함께 빼서 서버의 순서를 그대로 받는다.
   */
  function forgetKeys(base, keys) {
    const next = { ...base };
    for (const key of keys) delete next[key];
    if (keys.some((key) => splitKey(key).kind === 'todo')) delete next[ORDER_ID];
    return next;
  }

  /** 서버에 보낼 행 모양. */
  function toRow(userId, { key, data }) {
    const { kind, id } = splitKey(key);
    return { user_id: userId, kind, id, data: data === null ? null : data, deleted: data === null };
  }

  // ---------------------------------------------------------------- 구글 캘린더 구독 파일

  /** 구독 파일을 두는 저장 공간(Supabase Storage 공개 버킷) 이름 */
  const CALENDAR_BUCKET = 'calendar';

  /** 추측할 수 없는 파일 이름용 글자: 무작위 바이트(Uint8Array) → 소문자 16진수 */
  function calendarToken(bytes) {
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  /** 버킷 안 경로: '<사용자 id>/<토큰>.ics' (사용자 폴더에만 쓸 수 있게 DB 규칙이 막는다) */
  function calendarPath(userId, token) {
    return `${userId}/${token}.ics`;
  }

  /** 목록 조회 결과(이름 배열)에서 구독 파일 경로 찾기. 없으면 null. */
  function findCalendarPath(userId, names) {
    const name = (names || []).find((n) => typeof n === 'string' && /^[0-9a-f]{32,}\.ics$/.test(n));
    return name ? `${userId}/${name}` : null;
  }

  /** 구글 캘린더에 넣을 공개 주소 */
  function calendarUrl(baseUrl, path) {
    return `${String(baseUrl).replace(/\/+$/, '')}/storage/v1/object/public/${CALENDAR_BUCKET}/${path}`;
  }

  global.SyncCore = Object.freeze({
    KEYS,
    ORDER_ID,
    TEMPLATE_ID,
    canonical,
    hashOf,
    itemsFromRaws,
    hashItems,
    splitKey,
    applyOrder,
    applyChanges,
    plan,
    markPushed,
    MASS_DELETE_MIN,
    massDeletion,
    deletionText,
    forgetKeys,
    toRow,
    CALENDAR_BUCKET,
    calendarToken,
    calendarPath,
    findCalendarPath,
    calendarUrl,
  });
})(typeof window !== 'undefined' ? window : globalThis);
