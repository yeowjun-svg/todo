/**
 * JournalCore — 일기(노션식 블록 문서)의 순수 로직 (DOM에 의존하지 않음). TodoCore가 먼저 로드돼 있어야 한다.
 *
 * 저장 형태: {
 *   version: 1,
 *   entries: { 'YYYY-MM-DD': Entry },   // 하루에 한 페이지
 *   template: Block[] | null            // 새 일기의 시작 양식. null이면 기본 양식
 * }
 * Entry: { date: 'YYYY-MM-DD', blocks: Block[], createdAt: number, updatedAt: number }
 * Block: {
 *   id: string,
 *   type: 'text'|'h1'|'h2'|'h3'|'bullet'|'number'|'todo'|'quote'|'callout'|'divider',
 *   text: string,           // 줄바꿈(\n) 포함 가능, 구분선은 ''
 *   checked: boolean,       // todo 블록의 체크 상태
 *   dueDate: string|null,   // todo 블록의 날짜. 날짜가 있고 내용이 있으면 할 일로 등록된다
 *   todoId: string|null     // 연결된 할 일 id (양방향 연동)
 * }
 *
 * 변경 함수는 입력을 수정하지 않고, 바뀐 것이 없으면 입력을 그대로 돌려준다.
 */
(function (global) {
  'use strict';

  const Core = global.TodoCore;

  const VERSION = 1;
  const TYPES = Object.freeze(['text', 'h1', 'h2', 'h3', 'bullet', 'number', 'todo', 'quote', 'callout', 'divider']);
  const HEADING_LEVEL = Object.freeze({ h1: 1, h2: 2, h3: 3 });
  const LIST_TYPES = Object.freeze(['bullet', 'number', 'todo']);
  const MAX_BLOCK_TEXT = 5000;
  const MAX_BLOCKS = 1000;
  const TEMPLATE_KEY = 'template';

  /** '/' 메뉴 항목. keywords는 한글·영문 검색어(공백 구분). */
  const COMMANDS = Object.freeze([
    { type: 'text', label: '텍스트', hint: '', icon: 'T', keywords: '텍스트 본문 글 text paragraph' },
    { type: 'h1', label: '제목 1', hint: '#', icon: 'H1', keywords: '제목1 큰제목 헤딩 heading h1' },
    { type: 'h2', label: '제목 2', hint: '##', icon: 'H2', keywords: '제목2 중간제목 헤딩 heading h2' },
    { type: 'h3', label: '제목 3', hint: '###', icon: 'H3', keywords: '제목3 작은제목 헤딩 heading h3' },
    { type: 'bullet', label: '글머리 기호', hint: '-', icon: '•', keywords: '글머리 목록 리스트 불릿 bullet list' },
    { type: 'number', label: '번호 목록', hint: '1.', icon: '1.', keywords: '번호 목록 순서 숫자 number numbered list' },
    { type: 'todo', label: '할 일 · 계획', hint: '[]', icon: '☐', keywords: '할일 계획 체크 체크박스 투두 todo check plan' },
    { type: 'quote', label: '인용', hint: '>', icon: '❝', keywords: '인용 인용문 quote' },
    { type: 'callout', label: '콜아웃', hint: '', icon: '💡', keywords: '콜아웃 강조 메모 박스 결심 callout' },
    { type: 'divider', label: '구분선', hint: '---', icon: '—', keywords: '구분선 선 가로선 divider line hr' },
  ]);

  /** 줄 머리에 적으면 블록 종류가 바뀌는 단축 표기(텍스트 블록에서만). */
  const SHORTCUTS = Object.freeze([
    ['### ', 'h3'],
    ['## ', 'h2'],
    ['# ', 'h1'],
    ['- ', 'bullet'],
    ['* ', 'bullet'],
    ['1. ', 'number'],
    ['[] ', 'todo'],
    ['[ ] ', 'todo'],
    ['> ', 'quote'],
    ['! ', 'callout'],
  ]);

  // ---------------------------------------------------------------- 블록

  function isEditable(type) {
    return type !== 'divider';
  }

  function isHeading(type) {
    return type in HEADING_LEVEL;
  }

  function clampText(value) {
    if (typeof value !== 'string') return '';
    const text = value.replace(/\r\n?/g, '\n');
    const chars = Array.from(text);
    return chars.length > MAX_BLOCK_TEXT ? chars.slice(0, MAX_BLOCK_TEXT).join('') : text;
  }

  function createBlock(type = 'text', text = '', extra = {}) {
    const kind = TYPES.includes(type) ? type : 'text';
    return {
      id: extra.id ?? Core.createId(),
      type: kind,
      text: kind === 'divider' ? '' : clampText(text),
      checked: kind === 'todo' && extra.checked === true,
      dueDate: kind === 'todo' ? Core.normalizeDueDate(extra.dueDate) : null,
      todoId: kind === 'todo' && typeof extra.todoId === 'string' && extra.todoId ? extra.todoId : null,
    };
  }

  /**
   * 블록 종류를 바꾼다. 할 일 블록에서 다른 종류로 바뀌면 체크·날짜·연결이 사라진다
   * (연결된 할 일은 화면 쪽에서 함께 지운다).
   */
  function convertBlock(block, type) {
    if (!TYPES.includes(type) || block.type === type) return block;
    return createBlock(type, block.text, { id: block.id });
  }

  /** 기본 일기 양식: 오늘 있었던 일 · 이슈와 내 생각 · 결심 · 계획 */
  function defaultTemplate() {
    return [
      createBlock('h2', '오늘 있었던 일'),
      createBlock('bullet'),
      createBlock('h2', '이슈와 내 생각'),
      createBlock('text'),
      createBlock('h2', '결심'),
      createBlock('callout'),
      createBlock('h2', '계획'),
      createBlock('todo'),
    ];
  }

  /** 양식을 복사해 새 블록 목록을 만든다(새 id, 체크·날짜·연결 없음). */
  function blocksFromTemplate(template) {
    const source = Array.isArray(template) && template.length ? template : defaultTemplate();
    return source.map((block) => createBlock(block.type, block.text));
  }

  /** 줄 머리 단축 표기 확인: '## 제목' → { type: 'h2', text: '제목' }. 해당 없으면 null. */
  function detectShortcut(text) {
    if (typeof text !== 'string') return null;
    if (text === '---' || text === '***') return { type: 'divider', text: '' };
    for (const [prefix, type] of SHORTCUTS) {
      if (text.startsWith(prefix)) return { type, text: text.slice(prefix.length) };
    }
    return null;
  }

  /** Enter로 블록을 나눌 때 새 블록의 종류: 목록은 이어 가고, 나머지는 텍스트. */
  function typeAfterSplit(type) {
    return LIST_TYPES.includes(type) ? type : 'text';
  }

  /** '/' 메뉴 검색. 빈 검색어면 전부. 라벨이 검색어로 시작하는 항목이 먼저. */
  function filterCommands(query) {
    const q = String(query || '').normalize('NFC').toLowerCase().replace(/\s+/g, '');
    if (!q) return COMMANDS.slice();
    const scored = [];
    for (const command of COMMANDS) {
      const label = command.label.toLowerCase().replace(/\s+/g, '');
      const words = command.keywords.toLowerCase().split(/\s+/);
      let score = -1;
      if (label.startsWith(q)) score = 0;
      else if (words.some((w) => w.startsWith(q))) score = 1;
      else if (label.includes(q) || words.some((w) => w.includes(q))) score = 2;
      if (score >= 0) scored.push([score, command]);
    }
    return scored.sort((a, b) => a[0] - b[0]).map(([, command]) => command);
  }

  /** 번호 목록의 번호: 블록 index → 번호(연속된 number 블록마다 1부터). */
  function numberLabels(blocks) {
    const labels = new Map();
    let n = 0;
    blocks.forEach((block, i) => {
      if (block.type === 'number') {
        n += 1;
        labels.set(i, n);
      } else {
        n = 0;
      }
    });
    return labels;
  }

  /** 블록 순서 바꾸기: from 위치의 블록을 to 위치로. */
  function moveBlock(blocks, from, to) {
    if (from === to || from < 0 || to < 0 || from >= blocks.length || to >= blocks.length) return blocks;
    const next = blocks.slice();
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    return next;
  }

  // ---------------------------------------------------------------- 일기 · 저장소

  function emptyStore() {
    return { version: VERSION, entries: {}, template: null };
  }

  function createEntry(date, blocks, now = Date.now()) {
    return { date, blocks, tags: [], createdAt: now, updatedAt: now };
  }

  /** 제목·빈 블록만 있는 일기는 '내용 없음'. 달력 표시·목록에 쓴다. */
  function hasContent(entry) {
    return Boolean(entry) && entry.blocks.some((b) => !isHeading(b.type) && b.text.trim() !== '');
  }

  /** 첫 줄 요약: 제목이 아닌 첫 내용 블록의 첫 줄. */
  function summary(entry, max = 60) {
    const block = entry.blocks.find((b) => !isHeading(b.type) && b.text.trim() !== '');
    if (!block) return '';
    const line = block.text.trim().split('\n')[0];
    const chars = Array.from(line);
    return chars.length > max ? chars.slice(0, max).join('') + '…' : line;
  }

  function sanitizeBlocks(value) {
    if (!Array.isArray(value)) return [];
    const seen = new Set();
    const blocks = [];
    for (const item of value) {
      if (blocks.length >= MAX_BLOCKS) break;
      if (!item || typeof item !== 'object' || !TYPES.includes(item.type)) continue;
      const id = typeof item.id === 'string' && item.id && !seen.has(item.id) ? item.id : Core.createId();
      seen.add(id);
      blocks.push(createBlock(item.type, item.text, { ...item, id }));
    }
    return blocks;
  }

  function sanitizeStore(value) {
    const store = emptyStore();
    if (!value || typeof value !== 'object') return store;
    const entries = value.entries && typeof value.entries === 'object' ? value.entries : {};
    for (const [key, entry] of Object.entries(entries)) {
      const date = Core.normalizeDueDate(key);
      if (!date || !entry || typeof entry !== 'object') continue;
      const blocks = sanitizeBlocks(entry.blocks);
      if (!blocks.length) continue;
      store.entries[date] = {
        date,
        blocks,
        tags: Core.normalizeTags(entry.tags), // 태그(노트와 함께 모아 보기). 예전 일기에는 없다
        createdAt: Number.isFinite(entry.createdAt) ? entry.createdAt : 0,
        updatedAt: Number.isFinite(entry.updatedAt) ? entry.updatedAt : 0,
      };
    }
    if (Array.isArray(value.template)) {
      const template = sanitizeBlocks(value.template).map((b) => createBlock(b.type, b.text, { id: b.id }));
      store.template = template.length ? template : null;
    }
    return store;
  }

  function loadStore(storage, key) {
    if (!storage) return emptyStore();
    try {
      const raw = storage.getItem(key);
      return raw ? sanitizeStore(JSON.parse(raw)) : emptyStore();
    } catch {
      return emptyStore();
    }
  }

  function saveStore(storage, key, store) {
    if (!storage) return false;
    try {
      storage.setItem(key, JSON.stringify(store));
      return true;
    } catch {
      return false;
    }
  }

  /** 날짜 목록(최근 순). */
  function entryDates(store) {
    return Object.keys(store.entries).sort().reverse();
  }

  // ---------------------------------------------------------------- 할 일 연동

  /** 할 일 제목으로 쓸 글: 줄바꿈은 공백으로 합치고 TodoCore 규칙으로 다듬는다. */
  function planTitle(text) {
    return Core.normalizeTitle(String(text || '').replace(/\s*\n\s*/g, ' '));
  }

  function linkedTodoIds(blocks) {
    return blocks.filter((b) => b.type === 'todo' && b.todoId).map((b) => b.todoId);
  }

  /** 날짜가 있고 내용이 있는데 아직 연결되지 않은 할 일 블록 → 할 일로 등록해야 한다. */
  function needsLink(block) {
    return block.type === 'todo' && !block.todoId && block.dueDate !== null && planTitle(block.text) !== '';
  }

  /**
   * 일기 블록 → 할 일 목록. 연결된 블록마다 제목·마감일·완료 상태를 할 일에 반영한다.
   * 블록 내용이 비어 있으면 제목은 그대로 둔다(할 일이 지워지지 않게). '진행 중' 표시는 체크가 풀려 있으면 유지.
   */
  function pushBlocksToTodos(todos, blocks, now = Date.now()) {
    let next = todos;
    for (const block of blocks) {
      if (block.type !== 'todo' || !block.todoId) continue;
      const todo = next.find((t) => t.id === block.todoId);
      if (!todo) continue;
      const changes = { dueDate: block.dueDate };
      const title = planTitle(block.text);
      if (title) changes.title = title;
      next = Core.updateTodo(next, todo.id, changes);
      if (block.checked !== todo.completed) next = Core.setStatus(next, todo.id, block.checked ? 'done' : 'todo', now);
    }
    return next;
  }

  /** 블록을 새 할 일로 등록한다. → { todos, block } (block에 todoId가 채워짐). 내용이 없으면 그대로. */
  function linkBlock(todos, block, date, now = Date.now()) {
    const title = planTitle(block.text);
    if (block.type !== 'todo' || block.todoId || !title) return { todos, block };
    const id = Core.createId();
    const next = Core.addTodo(todos, title, {
      id,
      now,
      dueDate: block.dueDate,
      journalDate: date,
      status: block.checked ? 'done' : 'todo',
    });
    return { todos: next, block: { ...block, todoId: id } };
  }

  /**
   * 할 일 목록 → 일기 블록. 연결된 할 일의 제목·마감일·완료를 블록에 반영하고,
   * 할 일이 지워졌으면 연결을 끊는다(날짜도 지워 다시 등록되지 않게). skip(Set)에 든 블록 id는 건너뛴다(입력 중).
   */
  function syncBlocksFromTodos(blocks, todosById, skip = new Set()) {
    let changed = false;
    const next = blocks.map((block) => {
      if (block.type !== 'todo' || !block.todoId || skip.has(block.id)) return block;
      const todo = todosById.get(block.todoId);
      if (!todo) {
        changed = true;
        return { ...block, todoId: null, dueDate: null };
      }
      const patch = {};
      if (block.checked !== todo.completed) patch.checked = todo.completed;
      if (block.dueDate !== todo.dueDate) patch.dueDate = todo.dueDate;
      if (planTitle(block.text) !== todo.title) patch.text = todo.title;
      if (!Object.keys(patch).length) return block;
      changed = true;
      return { ...block, ...patch };
    });
    return changed ? next : blocks;
  }

  /** 저장소 전체에 syncBlocksFromTodos를 적용한다. skipDate의 일기에서는 skip 블록을 건너뛴다. */
  function syncStoreFromTodos(store, todos, { skipDate = null, skip = new Set() } = {}) {
    const byId = new Map(todos.map((t) => [t.id, t]));
    let entries = null;
    for (const [date, entry] of Object.entries(store.entries)) {
      const blocks = syncBlocksFromTodos(entry.blocks, byId, date === skipDate ? skip : new Set());
      if (blocks === entry.blocks) continue;
      entries = entries || { ...store.entries };
      entries[date] = { ...entry, blocks };
    }
    return entries ? { ...store, entries } : store;
  }

  // ---------------------------------------------------------------- 검색 · 모아 보기

  /** 키워드(소문자, 모두 포함)를 가진 일기와 일치한 블록들. 최근 순. */
  function search(store, terms) {
    if (!terms.length) return [];
    const results = [];
    for (const date of entryDates(store)) {
      const entry = store.entries[date];
      const tags = (entry.tags || []).map((t) => '#' + t);
      const whole = [...entry.blocks.map((b) => b.text), ...tags].join('\n').normalize('NFC').toLowerCase();
      if (!terms.every((t) => whole.includes(t))) continue;
      const blocks = entry.blocks.filter((b) => {
        const text = b.text.normalize('NFC').toLowerCase();
        return terms.some((t) => text.includes(t));
      });
      results.push({ date, blocks });
    }
    return results;
  }

  /** 태그가 붙은 일기 날짜들(최근 날짜부터). 대소문자 무시. */
  function datesWithTag(store, tag) {
    const key = String(tag || '').toLowerCase();
    if (!key) return [];
    return entryDates(store).filter((d) => (store.entries[d].tags || []).some((t) => t.toLowerCase() === key));
  }

  /** 일기에 쓰인 태그와 일기 수(많이 쓴 순, 같으면 이름순). */
  function allTags(store) {
    const map = new Map();
    for (const entry of Object.values(store.entries)) {
      for (const tag of entry.tags || []) {
        const key = tag.toLowerCase();
        const item = map.get(key) || { tag, count: 0 };
        item.count += 1;
        map.set(key, item);
      }
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'ko'));
  }

  /** 일기들에 쓰인 제목 목록(많이 쓴 순, 같으면 먼저 나온 순). 모아 보기 선택지. */
  function headingNames(store) {
    const counts = new Map();
    for (const date of entryDates(store).reverse()) {
      for (const block of store.entries[date].blocks) {
        const name = block.text.trim();
        if (isHeading(block.type) && name) counts.set(name, (counts.get(name) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([name]) => name);
  }

  /** 한 일기에서 제목 name 아래의 내용 블록(같거나 더 높은 단계의 다음 제목 전까지, 빈 블록 제외). */
  function sectionBlocks(blocks, name) {
    const found = [];
    let level = 0;
    for (const block of blocks) {
      if (isHeading(block.type)) {
        const l = HEADING_LEVEL[block.type];
        if (level && l <= level) level = 0;
        if (!level && block.text.trim() === name) level = l;
        continue;
      }
      if (level && block.type !== 'divider' && block.text.trim() !== '') found.push(block);
    }
    return found;
  }

  /** 모든 일기에서 제목 name 아래 내용을 모은다(최근 순). */
  function collectSection(store, name) {
    const results = [];
    for (const date of entryDates(store)) {
      const blocks = sectionBlocks(store.entries[date].blocks, name);
      if (blocks.length) results.push({ date, blocks });
    }
    return results;
  }

  /**
   * 제목 heading 아래에 글머리 기호 줄을 덧붙인다(그 구역에 이미 같은 글이 있으면 건너뛴다).
   * 구역 안의 빈 글머리·텍스트 블록(양식의 자리 표시)은 치운다. 제목이 없으면 맨 끝에 제목 2와 함께 만든다.
   * 결과: { blocks, added } — 덧붙인 것이 없으면 blocks는 입력 그대로.
   */
  function appendToSection(blocks, heading, texts) {
    const items = texts.map(clampText).map((t) => t.trim()).filter(Boolean);
    let start = -1;
    let end = blocks.length;
    let level = 0;
    for (let i = 0; i < blocks.length; i += 1) {
      const block = blocks[i];
      if (!isHeading(block.type)) continue;
      if (start === -1) {
        if (block.text.trim() === heading) {
          start = i;
          level = HEADING_LEVEL[block.type];
        }
      } else if (HEADING_LEVEL[block.type] <= level) {
        end = i;
        break;
      }
    }
    if (start === -1) {
      const fresh = Array.from(new Set(items));
      if (!fresh.length) return { blocks, added: 0 };
      return { blocks: [...blocks, createBlock('h2', heading), ...fresh.map((t) => createBlock('bullet', t))], added: fresh.length };
    }
    const section = blocks.slice(start + 1, end);
    const have = new Set(section.map((b) => b.text.trim()));
    const fresh = [];
    for (const t of items) {
      if (have.has(t)) continue;
      have.add(t);
      fresh.push(t);
    }
    if (!fresh.length) return { blocks, added: 0 };
    const kept = section.filter((b) => !((b.type === 'bullet' || b.type === 'text') && b.text.trim() === ''));
    return {
      blocks: [...blocks.slice(0, start + 1), ...kept, ...fresh.map((t) => createBlock('bullet', t)), ...blocks.slice(end)],
      added: fresh.length,
    };
  }

  // ---------------------------------------------------------------- 내보내기 · 가져오기

  function blocksToMarkdown(blocks) {
    const numbers = numberLabels(blocks);
    const lines = [];
    blocks.forEach((block, i) => {
      const text = block.text;
      const indent = (prefix) => {
        const [first, ...rest] = text.split('\n');
        const pad = ' '.repeat(prefix.length);
        return [prefix + first, ...rest.map((line) => (line ? pad + line : ''))].join('\n');
      };
      const quoted = (prefix) => text.split('\n').map((line, j) => (j === 0 ? prefix : '> ') + line).join('\n');
      switch (block.type) {
        case 'h1': lines.push('## ' + text.replace(/\n/g, ' ')); break;
        case 'h2': lines.push('### ' + text.replace(/\n/g, ' ')); break;
        case 'h3': lines.push('#### ' + text.replace(/\n/g, ' ')); break;
        case 'bullet': lines.push(indent('- ')); break;
        case 'number': lines.push(indent(numbers.get(i) + '. ')); break;
        case 'todo': {
          const due = block.dueDate ? ` (📅 ${block.dueDate})` : '';
          lines.push(indent(block.checked ? '- [x] ' : '- [ ] ') + due);
          break;
        }
        case 'quote': lines.push(quoted('> ')); break;
        case 'callout': lines.push(quoted('> 💡 ')); break;
        case 'divider': lines.push('---'); break;
        default: lines.push(text);
      }
    });
    // 목록끼리는 붙이고, 나머지는 빈 줄로 나눈다.
    let out = '';
    blocks.forEach((block, i) => {
      if (i > 0) {
        const prev = blocks[i - 1].type;
        const tight = LIST_TYPES.includes(prev) && LIST_TYPES.includes(block.type);
        out += tight ? '\n' : '\n\n';
      }
      out += lines[i];
    });
    return out;
  }

  /**
   * 블록을 붙여넣기 좋은 일반 글로(메신저·메일·Word용). 목록 표시는 •, 번호, ☐/☑로 남기고
   * 블록 사이는 한 줄씩 띄운다(목록끼리는 붙인다). 끝의 빈 블록은 뺀다.
   */
  function blocksToText(blocks) {
    const list = Array.isArray(blocks) ? blocks.slice() : [];
    while (list.length && list[list.length - 1].type !== 'divider' && !list[list.length - 1].text.trim()) list.pop();
    const numbers = numberLabels(list);
    let out = '';
    list.forEach((block, i) => {
      const text = block.text;
      const indent = (prefix) => {
        const [first, ...rest] = text.split('\n');
        const pad = ' '.repeat(Array.from(prefix).length);
        return [prefix + first, ...rest.map((line) => (line ? pad + line : ''))].join('\n');
      };
      let line;
      switch (block.type) {
        case 'bullet': line = indent('• '); break;
        case 'number': line = indent(numbers.get(i) + '. '); break;
        case 'todo': line = indent(block.checked ? '☑ ' : '☐ ') + (block.dueDate ? ` (${block.dueDate})` : ''); break;
        case 'quote': line = text.split('\n').map((l) => '│ ' + l).join('\n'); break;
        case 'callout': line = indent('💡 '); break;
        case 'divider': line = '────────'; break;
        default: line = text;
      }
      if (i > 0) {
        const tight = LIST_TYPES.includes(list[i - 1].type) && LIST_TYPES.includes(block.type);
        out += tight ? '\n' : '\n\n';
      }
      out += line;
    });
    return out;
  }

  /** 일기 전체를 마크다운으로(오래된 날짜부터). 빈 블록은 뺀다. */
  function storeToMarkdown(store) {
    const parts = ['# 일기', ''];
    for (const date of entryDates(store).reverse()) {
      const blocks = store.entries[date].blocks.filter((b) => b.type === 'divider' || b.text.trim() !== '');
      if (!blocks.length) continue;
      parts.push('# ' + Core.formatDateLong(date), '', blocksToMarkdown(blocks), '');
    }
    return parts.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }

  /** 백업 파일 내용: 일기·양식과, 일기에 연결된 할 일. */
  function buildBackup(store, todos, now = Date.now()) {
    const ids = new Set();
    for (const entry of Object.values(store.entries)) linkedTodoIds(entry.blocks).forEach((id) => ids.add(id));
    return {
      app: 'todo-journal',
      version: VERSION,
      exportedAt: new Date(now).toISOString(),
      journal: store,
      todos: todos.filter((t) => ids.has(t.id)),
    };
  }

  /** 백업 파일 글 → { store, todos }. 형식이 맞지 않으면 사용자에게 보여 줄 메시지로 Error. */
  function parseBackup(text) {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error('JSON 파일이 아니에요. 이 앱에서 내보낸 일기 백업 파일을 골라 주세요.');
    }
    if (!data || data.app !== 'todo-journal' || !data.journal) {
      throw new Error('일기 백업 파일이 아니에요. [JSON으로 백업]으로 만든 파일을 골라 주세요.');
    }
    return { store: sanitizeStore(data.journal), todos: Core.sanitizeTodos(data.todos) };
  }

  /** 가져온 일기를 합친다. 같은 날짜는 가져온 쪽으로 바뀐다. 양식은 가져온 쪽에 있을 때만 바꾼다. */
  function mergeStores(current, incoming) {
    const dates = Object.keys(incoming.entries);
    const replaced = dates.filter((d) => d in current.entries);
    return {
      store: {
        ...current,
        entries: { ...current.entries, ...incoming.entries },
        template: incoming.template || current.template,
      },
      added: dates.length - replaced.length,
      replaced: replaced.length,
    };
  }

  global.JournalCore = Object.freeze({
    appendToSection,
    VERSION,
    TYPES,
    COMMANDS,
    MAX_BLOCK_TEXT,
    TEMPLATE_KEY,
    isEditable,
    isHeading,
    createBlock,
    convertBlock,
    defaultTemplate,
    blocksFromTemplate,
    detectShortcut,
    typeAfterSplit,
    filterCommands,
    numberLabels,
    moveBlock,
    emptyStore,
    createEntry,
    hasContent,
    summary,
    sanitizeBlocks,
    sanitizeStore,
    loadStore,
    saveStore,
    entryDates,
    planTitle,
    linkedTodoIds,
    needsLink,
    pushBlocksToTodos,
    linkBlock,
    syncBlocksFromTodos,
    syncStoreFromTodos,
    search,
    datesWithTag,
    allTags,
    headingNames,
    sectionBlocks,
    collectSection,
    blocksToMarkdown,
    blocksToText,
    storeToMarkdown,
    buildBackup,
    parseBackup,
    mergeStores,
  });
})(globalThis);
