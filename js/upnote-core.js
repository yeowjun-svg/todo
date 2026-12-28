/**
 * UpnoteCore — 노트를 업노트로 보내고 업노트 노트와 연결하는 순수 로직(DOM·네트워크 없음).
 *
 * 업노트의 x-callback-url(실제 기기 시험: tests/upnote.html, Windows PC에서 확인)
 *   새 노트:  upnote://x-callback-url/note/new?title=&text=&notebook=&markdown=true&x-success=
 *             → 만든 뒤 x-success 주소에 '&noteId=<업노트 노트 id>'를 붙여 열어 준다(자동 연결에 씀)
 *   노트 열기: upnote://x-callback-url/openNote?noteId=<id>   (업노트 '링크 복사' 주소와 같은 모양)
 *   본문 길이: 주소 약 8,500자는 됐고 약 33,800자는 안 됐다 → 넘으면 본문은 클립보드로 넘긴다.
 * 업노트에는 이미 있는 노트를 고치는 주소가 없어서, 다시 보내면 새 노트가 생긴다.
 * 업노트 → 앱(가져오기): 업노트에 내용을 읽어 주는 기능이 없어서, 업노트에서 복사한 글(서식 있는 HTML 또는
 * 일반 글)을 받아 블록으로 바꾼다(htmlToText → textToBlocks).
 */
(function (global) {
  'use strict';

  const Core = global.TodoCore;
  const J = global.JournalCore;

  const SCHEME = 'upnote://x-callback-url/';
  const MAX_URL = 8500; // 시험으로 확인한 안전한 주소 길이
  const DAYS = ['일', '월', '화', '수', '목', '금', '토'];
  const DEFAULTS = Object.freeze({ notebook: '장비사업부 일간회의', titleFormat: '{날짜} ({요일}) 일간회의' });
  const SETTINGS_KEY = 'todo-app/upnote/v1'; // 이 기기의 보내기 설정(노트북 이름 · 제목 형식)
  const RETURN_PARAM = 'upnote-return'; // x-success로 돌아올 때 우리 노트 id
  const PASTE_NOTE = '본문은 클립보드에 복사돼 있어요. 여기에 붙여넣기(Ctrl+V · 길게 눌러 붙여넣기) 해 주세요.';

  function cleanSettings(value) {
    const v = value && typeof value === 'object' ? value : {};
    const text = (x, fallback, max) => {
      const s = typeof x === 'string' ? x.trim() : '';
      return s ? Array.from(s).slice(0, max).join('') : fallback;
    };
    return {
      notebook: text(v.notebook, DEFAULTS.notebook, 100),
      titleFormat: text(v.titleFormat, DEFAULTS.titleFormat, 100),
    };
  }

  /** 보낼 날짜: 옛 일기에서 온 노트면 그 날짜, 아니면 오늘 */
  function sendDate(note, today) {
    return (note && Core.normalizeDueDate(note.journalDate)) || today;
  }

  /** 제목 형식의 {날짜} · {요일}을 채운다. 예: '{날짜} ({요일}) 일간회의' → '2026-12-21 (월) 일간회의' */
  function formatTitle(format, date) {
    const d = Core.normalizeDueDate(date);
    if (!d) return String(format || '');
    const [y, m, day] = d.split('-').map(Number);
    const weekday = DAYS[new Date(y, m - 1, day).getDay()];
    return String(format || DEFAULTS.titleFormat).replace(/\{날짜\}/g, d).replace(/\{요일\}/g, weekday);
  }

  /** 업노트로 보낼 본문(마크다운): 빈 끝 블록은 빼고, 태그는 마지막 줄에 #태그로 */
  function noteBody(note) {
    const blocks = (note.blocks || []).slice();
    while (blocks.length && blocks[blocks.length - 1].type !== 'divider' && !blocks[blocks.length - 1].text.trim()) blocks.pop();
    const body = J.blocksToMarkdown(blocks);
    const tags = (note.tags || []).map((t) => '#' + t).join(' ');
    return [body, tags].filter(Boolean).join('\n\n');
  }

  function query(params) {
    return Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
      .join('&');
  }

  /** 앱으로 돌아올 주소: 업노트가 끝에 &noteId=…를 붙인다 */
  function returnUrl(appUrl, noteId, result = 'success') {
    const base = String(appUrl).split('#')[0].split('?')[0];
    return `${base}?${RETURN_PARAM}=${encodeURIComponent(noteId)}${result === 'success' ? '' : '&upnote-result=' + result}`;
  }

  /**
   * 보내기 주소를 만든다. 주소가 너무 길면 본문 대신 붙여넣기 안내를 넣고, 본문은 clipboard로 돌려준다.
   * @returns {{url: string, clipboard: string|null, title: string, length: number}}
   */
  function buildSend(note, { date, notebook, titleFormat, appUrl }) {
    const title = formatTitle(titleFormat, date);
    const text = noteBody(note);
    const common = {
      title,
      notebook,
      markdown: 'true',
      'x-success': returnUrl(appUrl, note.id),
      'x-error': returnUrl(appUrl, note.id, 'error'),
      'x-cancel': returnUrl(appUrl, note.id, 'cancel'),
    };
    let url = SCHEME + 'note/new?' + query({ ...common, text });
    let clipboard = null;
    if (url.length > MAX_URL) {
      clipboard = text;
      url = SCHEME + 'note/new?' + query({ ...common, text: PASTE_NOTE });
    }
    return { url, clipboard, title, length: url.length };
  }

  /** 업노트 노트 열기 주소 */
  function openUrl(upnoteId) {
    return upnoteId ? SCHEME + 'openNote?noteId=' + encodeURIComponent(upnoteId) : '';
  }

  /**
   * 업노트 '링크 복사' 주소(또는 노트 id)에서 노트 id를 꺼낸다. 아니면 null.
   * 예: upnote://x-callback-url/openNote?noteId=01a2963c-f47a-746e-9bf5-2c22c3355672
   */
  function parseLink(value) {
    const s = String(value || '').trim();
    if (!s) return null;
    const match = /[?&]noteId=([^&#\s]+)/i.exec(s);
    let id = match ? match[1] : /^[0-9a-z][0-9a-z-]{7,}$/i.test(s) ? s : null;
    if (!id) return null;
    try {
      id = decodeURIComponent(id);
    } catch {
      return null;
    }
    return /^[0-9a-z][0-9a-z-]{7,}$/i.test(id) ? id : null;
  }

  /**
   * 업노트에서 돌아온 주소(?upnote-return=<우리 노트 id>&noteId=<업노트 id>)를 읽는다.
   * @returns {{noteId, upnoteId, result}|null}
   */
  function parseReturn(search) {
    const params = new URLSearchParams(search || '');
    const noteId = params.get(RETURN_PARAM);
    if (!noteId) return null;
    const result = params.get('upnote-result') || 'success';
    return { noteId, upnoteId: result === 'success' ? parseLink(params.get('noteId')) : null, result };
  }


  // ---------------------------------------------------------------- 가져오기(업노트 → 앱)

  const TAG_LINE = /^#[^\s#]+(?:\s+#[^\s#]+)*$/; // '#부적합 #고객사'처럼 태그만 있는 줄(보낼 때 붙인 줄)

  /** 한 줄 → {type, text, checked} (빈 줄은 null) */
  function lineToBlock(raw) {
    const line = raw.replace(/\s+$/, '');
    const t = line.trim();
    if (!t) return null;
    let m;
    if (/^(-{3,}|\*{3,}|_{3,}|─{3,})$/.test(t)) return { type: 'divider', text: '' };
    if ((m = /^(#{1,6})\s+(.*)$/.exec(t))) {
      // 보낼 때 h1→'## ', h2→'### ', h3→'#### '로 보냈으므로 그대로 되돌린다('#'은 제목 1)
      const n = m[1].length;
      return { type: n <= 2 ? 'h1' : n === 3 ? 'h2' : 'h3', text: m[2] };
    }
    if ((m = /^(?:[-*+•]\s+)?\[( |x|X)?\]\s*(.*)$/.exec(t))) return { type: 'todo', text: m[2], checked: /x/i.test(m[1] || '') };
    if ((m = /^([☐☑✅✔])\s*(.*)$/.exec(t))) return { type: 'todo', text: m[2], checked: m[1] !== '☐' };
    if ((m = /^[-*+•]\s+(.*)$/.exec(t))) return { type: 'bullet', text: m[1] };
    if ((m = /^\d{1,3}[.)]\s+(.*)$/.exec(t))) return { type: 'number', text: m[1] };
    if ((m = /^>\s*💡\s*(.*)$/.exec(t)) || (m = /^💡\s+(.*)$/.exec(t))) return { type: 'callout', text: m[1] };
    if ((m = /^(?:>|│)\s?(.*)$/.exec(t))) return { type: 'quote', text: m[1] };
    return { type: 'text', text: line.replace(/^\s+/, '') };
  }

  /**
   * 업노트에서 복사한 글 → 블록. 빈 줄은 건너뛰고, 맨 앞 줄이 노트 제목과 같으면 빼고,
   * 맨 끝의 '#태그'만 있는 줄은 태그로 돌려준다.
   * @returns {{blocks, tags: string[], counts: {blocks, list, todo}}}
   */
  function textToBlocks(text, { title = '' } = {}) {
    const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    while (lines.length && !lines[0].trim()) lines.shift();
    if (title && lines.length && lines[0].trim().replace(/^#+\s*/, '') === String(title).trim()) lines.shift();
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    let tags = [];
    if (lines.length && TAG_LINE.test(lines[lines.length - 1].trim())) tags = Core.normalizeTags(lines.pop());
    const blocks = [];
    const isRow = (l) => /^\s*\|.*\|\s*$/.test(l || '');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const close = /^\s*```/.test(line) ? lines.findIndex((l, j) => j > i && l.trim() === '```') : -1;
      if (close !== -1) {
        blocks.push(J.createBlock('code', lines.slice(i + 1, close).join('\n')));
        i = close;
        continue;
      }
      if (isRow(line) && isRow(lines[i + 1])) {
        const rows = [];
        for (; isRow(lines[i]); i += 1) {
          const cells = lines[i].trim().slice(1, -1).split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
          if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells);
        }
        i -= 1;
        blocks.push(J.createBlock('table', J.tableText(rows)));
        continue;
      }
      const b = lineToBlock(line);
      if (b) blocks.push(J.createBlock(b.type, b.text, { checked: b.checked }));
    }
    return {
      blocks,
      tags,
      counts: {
        blocks: blocks.length,
        list: blocks.filter((b) => b.type === 'bullet' || b.type === 'number').length,
        todo: blocks.filter((b) => b.type === 'todo').length,
      },
    };
  }

  /**
   * 복사한 서식 있는 글(HTML) → 마크다운 모양의 글. 목록 · 번호 · 체크 · 제목 · 인용 · 구분선을 살린다.
   * 브라우저(DOMParser)에서만 동작하고, 없으면 null.
   */
  function htmlToText(html) {
    if (!html || typeof global.DOMParser !== 'function') return null;
    const doc = new global.DOMParser().parseFromString(String(html), 'text/html');
    const out = [];
    const MARK = { b: '**', strong: '**', i: '*', em: '*', s: '~~', del: '~~', strike: '~~', mark: '==', code: '`' };
    /** 글 안의 굵게 · 기울임 · 취소선 · 형광펜 · 코드를 표시 글자로 살린다 */
    const marked = (node, breaks) => Array.from(node.childNodes).map((c) => {
      if (c.nodeType === 3) return c.data;
      if (c.nodeType !== 1) return '';
      const name = c.tagName.toLowerCase();
      if (name === 'br') return breaks ? '\n' : ' ';
      const text = marked(c, breaks);
      const body = text.trim();
      return MARK[name] && body && !body.includes('\n') ? text.replace(body, () => MARK[name] + body + MARK[name]) : text;
    }).join('');
    const inline = (node) => marked(node, false).replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim();
    const isChecked = (li) => {
      const box = li.querySelector('input[type="checkbox"]');
      if (box) return box.checked || box.hasAttribute('checked');
      const flag = li.getAttribute('data-checked') ?? li.getAttribute('aria-checked');
      if (flag !== null) return flag === 'true' || flag === '';
      return /\b(checked|done|completed)\b/i.test(li.className || '');
    };
    const isTask = (li, list) =>
      Boolean(li.querySelector(':scope > input[type="checkbox"], :scope > label > input[type="checkbox"], :scope > * > input[type="checkbox"]')) ||
      li.hasAttribute('data-checked') || li.getAttribute('role') === 'checkbox' ||
      /task|check|todo/i.test((list.getAttribute('data-type') || '') + ' ' + (list.className || '') + ' ' + (li.className || ''));
    const walk = (node) => {
      for (const el of node.childNodes) {
        if (el.nodeType === 3) {
          const t = el.data.replace(/\s+/g, ' ').trim();
          if (t) out.push(t);
          continue;
        }
        if (el.nodeType !== 1) continue;
        const tag = el.tagName.toLowerCase();
        if (/^h[1-6]$/.test(tag)) out.push('#'.repeat(Number(tag[1])) + ' ' + inline(el));
        else if (tag === 'pre') out.push('```', el.textContent.replace(/\n$/, ''), '```');
        else if (tag === 'table') {
          const rows = Array.from(el.querySelectorAll('tr')).map((tr) => Array.from(tr.children).map((c) => inline(c).replace(/\s+/g, ' ').replace(/\|/g, '\\|')));
          if (rows.length === 1) rows.push(rows[0].map(() => '')); // 한 줄짜리도 표로 읽히게
          rows.forEach((r) => out.push('| ' + r.join(' | ') + ' |'));
          out.push('');
        }
        else if (tag === 'hr') out.push('---');
        else if (tag === 'br') out.push('');
        else if (tag === 'blockquote') inline(el).split(/\n+/).forEach((l) => l && out.push('> ' + l));
        else if (tag === 'ul' || tag === 'ol') {
          let n = 0;
          for (const li of el.children) {
            if (li.tagName.toLowerCase() !== 'li') continue;
            n += 1;
            const nested = Array.from(li.querySelectorAll(':scope > ul, :scope > ol'));
            const own = li.cloneNode(true);
            own.querySelectorAll(':scope > ul, :scope > ol').forEach((x) => x.remove());
            const text = inline(own);
            if (isTask(li, el)) out.push((isChecked(li) ? '- [x] ' : '- [ ] ') + text);
            else out.push((tag === 'ol' ? n + '. ' : '- ') + text);
            nested.forEach((x) => walk({ childNodes: [x] })); // 하위 목록은 펼쳐서 이어 붙인다
          }
        } else if (['p', 'div', 'section', 'article', 'li'].includes(tag)) {
          const hasBlock = el.querySelector('p, div, ul, ol, h1, h2, h3, h4, h5, h6, blockquote, hr, pre, table');
          if (hasBlock) walk(el);
          else {
            const t = marked(el, true).replace(/\u00a0/g, ' ');
            t.split('\n').forEach((l) => out.push(l.trim()));
          }
        } else walk(el);
      }
    };
    walk(doc.body);
    const text = out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    return text || null;
  }

  global.UpnoteCore = Object.freeze({
    MAX_URL,
    DEFAULTS,
    SETTINGS_KEY,
    RETURN_PARAM,
    PASTE_NOTE,
    cleanSettings,
    sendDate,
    formatTitle,
    noteBody,
    returnUrl,
    buildSend,
    openUrl,
    parseLink,
    parseReturn,
    lineToBlock,
    textToBlocks,
    htmlToText,
  });
})(globalThis);
