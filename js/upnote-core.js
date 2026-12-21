/**
 * UpnoteCore — 노트를 업노트로 보내고 업노트 노트와 연결하는 순수 로직(DOM·네트워크 없음).
 *
 * 업노트의 x-callback-url(실제 기기 시험: tests/upnote.html, Windows PC에서 확인)
 *   새 노트:  upnote://x-callback-url/note/new?title=&text=&notebook=&markdown=true&x-success=
 *             → 만든 뒤 x-success 주소에 '&noteId=<업노트 노트 id>'를 붙여 열어 준다(자동 연결에 씀)
 *   노트 열기: upnote://x-callback-url/openNote?noteId=<id>   (업노트 '링크 복사' 주소와 같은 모양)
 *   본문 길이: 주소 약 8,500자는 됐고 약 33,800자는 안 됐다 → 넘으면 본문은 클립보드로 넘긴다.
 * 업노트에는 이미 있는 노트를 고치는 주소가 없어서, 다시 보내면 새 노트가 생긴다.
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

  /** 보낼 날짜: 노트의 관련 일기 날짜, 없으면 오늘 */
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
  });
})(globalThis);
