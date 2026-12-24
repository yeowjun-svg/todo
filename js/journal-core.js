/**
 * JournalCore — 노트 본문 '블록'의 순수 로직 (DOM에 의존하지 않음). TodoCore가 먼저 로드돼 있어야 한다.
 * (이름은 예전 일기 기능에서 왔다. 일기 화면은 2026-12에 없앴고, 저장돼 있던 일기는 지우지 않는다 —
 *  아래 '예전 일기 읽기'로 읽어 노트로 옮기거나 백업·동기화에 그대로 담는다.)
 *
 * Block: {
 *   id: string,
 *   type: 'text'|'h1'|'h2'|'h3'|'bullet'|'number'|'todo'|'quote'|'callout'|'divider',
 *   text: string,           // 줄바꿈(\n) 포함 가능, 구분선은 ''
 *   checked: boolean,       // todo 블록의 체크 상태
 *   dueDate: string|null,   // 예전 일기의 계획 날짜(노트에서는 쓰지 않음)
 *   todoId: string|null     // 예전 일기에서 등록한 할 일 id(노트에서는 쓰지 않음)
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

  /** '/' 메뉴 항목. keywords는 한글·영문 검색어(공백 구분). */
  const COMMANDS = Object.freeze([
    { type: 'text', label: '텍스트', hint: '', icon: 'T', keywords: '텍스트 본문 글 text paragraph' },
    { type: 'h1', label: '제목 1', hint: '#', icon: 'H1', keywords: '제목1 큰제목 헤딩 heading h1' },
    { type: 'h2', label: '제목 2', hint: '##', icon: 'H2', keywords: '제목2 중간제목 헤딩 heading h2' },
    { type: 'h3', label: '제목 3', hint: '###', icon: 'H3', keywords: '제목3 작은제목 헤딩 heading h3' },
    { type: 'bullet', label: '글머리 기호', hint: '-', icon: '•', keywords: '글머리 목록 리스트 불릿 bullet list' },
    { type: 'number', label: '번호 목록', hint: '1.', icon: '1.', keywords: '번호 목록 순서 숫자 number numbered list' },
    { type: 'todo', label: '할 일', hint: '[]', icon: '☐', keywords: '할일 계획 체크 체크박스 투두 todo check plan' },
    { type: 'quote', label: '인용', hint: '>', icon: '❝', keywords: '인용 인용문 quote' },
    { type: 'callout', label: '콜아웃', hint: '', icon: '💡', keywords: '콜아웃 강조 메모 박스 callout' },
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
   * 블록 종류를 바꾼다. 할 일 블록에서 다른 종류로 바뀌면 체크가 사라진다.
   */
  function convertBlock(block, type) {
    if (!TYPES.includes(type) || block.type === type) return block;
    return createBlock(type, block.text, { id: block.id });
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

  // ---------------------------------------------------------------- 예전 일기 읽기

  /** 예전 일기 저장소: { version, entries: { 'YYYY-MM-DD': { date, blocks, tags, createdAt, updatedAt } }, template } */
  function emptyStore() {
    return { version: VERSION, entries: {}, template: null };
  }

  /** 제목·빈 블록만 있는 일기는 '내용 없음'. */
  function hasContent(entry) {
    return Boolean(entry) && entry.blocks.some((b) => !isHeading(b.type) && b.text.trim() !== '');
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
        tags: Core.normalizeTags(entry.tags),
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

  // ---------------------------------------------------------------- 글로 바꾸기

  /** 한 줄 이름: 줄바꿈은 공백으로 합치고 TodoCore 규칙으로 다듬는다. */
  function planTitle(text) {
    return Core.normalizeTitle(String(text || '').replace(/\s*\n\s*/g, ' '));
  }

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

  global.JournalCore = Object.freeze({
    VERSION,
    TYPES,
    COMMANDS,
    MAX_BLOCK_TEXT,
    isEditable,
    isHeading,
    createBlock,
    convertBlock,
    detectShortcut,
    typeAfterSplit,
    filterCommands,
    numberLabels,
    moveBlock,
    emptyStore,
    hasContent,
    sanitizeBlocks,
    sanitizeStore,
    loadStore,
    planTitle,
    blocksToMarkdown,
    blocksToText,
  });
})(globalThis);
