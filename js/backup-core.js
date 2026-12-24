/**
 * BackupCore — 할 일·노트 전체 백업과 불러오기의 순수 로직.
 * (회의록·일기 기능은 없앴지만, 예전에 저장된 데이터도 잃지 않게 백업에 함께 담는다.)
 *
 * 다른 기기·다른 주소(예: 예전에 파일로 열던 앱 → 인터넷 주소의 앱)로 데이터를 옮길 때 쓴다.
 * 항목 단위 비교는 SyncCore를 그대로 쓴다: 백업에만 있는 항목은 추가, 내용이 다른 항목은
 * 백업 쪽으로 바꾸고, 이 기기에만 있는 항목은 그대로 둔다(지우지 않는다).
 */
(function (global) {
  'use strict';

  const S = global.SyncCore;
  const APP = 'todo-app';
  const VERSION = 1;
  const KINDS = Object.freeze({
    todo: 'todos',
    meeting: 'meetings',
    journal: 'journal',
    'journal-template': 'template',
    note: 'notes',
    notebook: 'notebooks',
  });

  function parseRaw(raw, fallback) {
    try {
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  /** 저장소 원문 → 백업 객체. */
  function buildBackup(raws, now = Date.now()) {
    const todos = parseRaw(raws.todos, []);
    const meetings = parseRaw(raws.meetings, []);
    const journal = parseRaw(raws.journal, null);
    const notes = parseRaw(raws.notes, null);
    return {
      app: APP,
      version: VERSION,
      exportedAt: new Date(now).toISOString(),
      todos: Array.isArray(todos) ? todos : [],
      meetings: Array.isArray(meetings) ? meetings : [],
      journal: journal && typeof journal === 'object' && !Array.isArray(journal) ? journal : null,
      notes: notes && typeof notes === 'object' && !Array.isArray(notes) ? notes : null,
    };
  }

  /**
   * 백업 파일 내용 → 저장소 원문 모양. 형식이 틀리면 한국어 메시지로 throw.
   * clean: {todos, meetings, journal} — 앱이 읽을 때와 같은 정리 함수(있으면 미리 적용해서
   * 앱이 저장한 값과 그대로 비교되게 한다. 없으면 받은 그대로).
   */
  function parseBackup(text, clean = {}) {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error('백업 파일을 읽지 못했어요. JSON 파일인지 확인해 주세요.');
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('백업 파일 형식이 아니에요.');
    if (data.app === 'todo-journal') {
      // 예전 일기 탭에서 받은 백업: 일기와 거기서 등록한 할 일만 들어 있다. 불러온 뒤 노트로 옮길 수 있다
      data = { ...data, app: APP };
    }
    if (data.app !== APP) throw new Error('이 앱의 전체 백업 파일이 아니에요.');
    if (typeof data.version !== 'number' || data.version > VERSION) {
      throw new Error('더 새로운 버전의 앱에서 만든 백업이에요. 앱을 새로 고친 뒤 다시 시도해 주세요.');
    }
    const tidy = (fn, value) => (typeof fn === 'function' ? fn(value) : value);
    const todos = tidy(clean.todos, Array.isArray(data.todos) ? data.todos : []);
    const meetings = tidy(clean.meetings, Array.isArray(data.meetings) ? data.meetings : []);
    const journal = data.journal && typeof data.journal === 'object' ? tidy(clean.journal, data.journal) : null;
    // 노트가 없던 예전 백업에는 notes가 없다
    const notes = data.notes && typeof data.notes === 'object' && !Array.isArray(data.notes) ? tidy(clean.notes, data.notes) : null;
    return {
      raws: {
        todos: JSON.stringify(todos),
        meetings: JSON.stringify(meetings),
        journal: journal ? JSON.stringify(journal) : null,
        notes: notes ? JSON.stringify(notes) : null,
      },
      exportedAt: typeof data.exportedAt === 'string' ? data.exportedAt : '',
    };
  }

  function emptyCounts() {
    const zero = () => ({ added: 0, replaced: 0 });
    return { todos: zero(), meetings: zero(), journal: zero(), template: zero(), notes: zero(), notebooks: zero() };
  }

  /**
   * 백업을 현재 저장소에 합칠 계획.
   * @returns {{changes: Array<{key,data}>, counts, total: number}}
   */
  function planMerge(currentRaws, backupRaws) {
    const local = S.itemsFromRaws(currentRaws);
    const incoming = S.itemsFromRaws(backupRaws);
    const changes = [];
    const counts = emptyCounts();
    for (const [key, data] of incoming) {
      if (key === S.ORDER_ID) continue; // 순서는 아래에서 따로
      const group = KINDS[S.splitKey(key).kind];
      if (!group) continue;
      if (!local.has(key)) {
        counts[group].added += 1;
      } else if (S.hashOf(local.get(key)) !== S.hashOf(data)) {
        counts[group].replaced += 1;
      } else {
        continue;
      }
      changes.push({ key, data });
    }
    // 이 기기에 할 일이 하나도 없으면 백업의 순서를 그대로 쓴다(있으면 새 항목은 뒤에 붙는다)
    if (!local.has(S.ORDER_ID) && incoming.has(S.ORDER_ID)) changes.push({ key: S.ORDER_ID, data: incoming.get(S.ORDER_ID) });
    const total = Object.values(counts).reduce((sum, c) => sum + c.added + c.replaced, 0);
    return { changes, counts, total };
  }

  /** 합칠 계획을 사람이 읽는 줄들로. */
  function describe(counts) {
    const lines = [];
    const part = (name, unit, c) => {
      const bits = [];
      if (c.added) bits.push(`${c.added}${unit} 추가`);
      if (c.replaced) bits.push(`${c.replaced}${unit} 바꿈`);
      if (bits.length) lines.push(`${name}: ${bits.join(', ')}`);
    };
    part('할 일', '건', counts.todos);
    part('회의록', '건', counts.meetings);
    part('예전 일기', '일', counts.journal);
    if (counts.template.added || counts.template.replaced) lines.push('예전 일기 양식: 바꿈');
    part('노트', '건', counts.notes);
    part('노트북', '개', counts.notebooks);
    return lines;
  }

  function fileName(now = new Date()) {
    const p = (n) => String(n).padStart(2, '0');
    return `할일앱-전체백업-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}.json`;
  }

  global.BackupCore = Object.freeze({ APP, VERSION, buildBackup, parseBackup, planMerge, describe, fileName });
})(typeof window !== 'undefined' ? window : globalThis);
