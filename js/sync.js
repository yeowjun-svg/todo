/**
 * 기기 간 동기화 (Supabase) — 로그인, 서버와 주고받기, 화면 표시.
 *
 * 앱의 다른 부분은 건드리지 않는다. 저장소(localStorage)를 몇 초마다 살펴 바뀐 항목을 올리고,
 * 서버에서 받은 변경은 저장소에 쓴 뒤 'storage' 이벤트를 보내 각 화면이 다시 읽게 한다
 * (다른 탭에서 바뀐 것과 같은 길로 반영된다).
 * 비교·병합 규칙은 sync-core.js.
 */
(function () {
  'use strict';

  const S = window.SyncCore;
  const config = window.SYNC_CONFIG || {};
  const BASE_URL = typeof config.url === 'string' ? config.url.replace(/\/+$/, '') : '';
  const ANON_KEY = typeof config.anonKey === 'string' ? config.anonKey.trim() : '';
  const CONFIGURED = Boolean(BASE_URL && ANON_KEY);

  const SESSION_KEY = 'todo-app/sync/session/v1';
  const STATE_KEY = 'todo-app/sync/state/v1';
  const WATCH_MS = 2000; // 로컬 변경 확인 간격
  const PUSH_DELAY_MS = 1500; // 고친 뒤 올리기까지 기다리는 시간
  const POLL_MS = 30 * 1000; // 화면이 보일 때 서버 확인 간격
  const PAGE = 500; // 한 번에 받는 행 수
  const CHUNK = 100; // 한 번에 올리는 행 수

  const byId = (id) => document.getElementById(id);
  const els = {
    button: byId('sync-button'),
    label: byId('sync-label'),
    dialog: byId('sync-dialog'),
    off: byId('sync-off'),
    form: byId('sync-form'),
    email: byId('sync-email'),
    password: byId('sync-password'),
    error: byId('sync-error'),
    login: byId('sync-login'),
    account: byId('sync-account'),
    who: byId('sync-who'),
    detail: byId('sync-detail'),
    now: byId('sync-now'),
    logout: byId('sync-logout'),
    backupExport: byId('backup-export'),
    backupImport: byId('backup-import'),
    backupFile: byId('backup-file'),
    backupConfirm: byId('backup-confirm'),
    backupSummary: byId('backup-summary'),
    backupLines: byId('backup-lines'),
    backupCancel: byId('backup-cancel'),
    backupApply: byId('backup-apply'),
    backupStatus: byId('backup-status'),
  };
  if (!els.button || !S) return;

  let storage = null;
  try {
    storage = window.localStorage;
  } catch {
    storage = null;
  }

  function readJson(key) {
    try {
      const raw = storage && storage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function writeJson(key, value) {
    try {
      if (value === null) storage.removeItem(key);
      else storage.setItem(key, JSON.stringify(value));
    } catch {
      // 저장소를 못 쓰면 이번 실행 동안만 기억한다
    }
  }

  let session = readJson(SESSION_KEY); // {access_token, refresh_token, expires_at, user:{id,email}}
  if (!session || !session.refresh_token || !session.user || !session.user.id) session = null;
  let state = readJson(STATE_KEY); // {userId, base, lastSync}
  if (!state || typeof state.base !== 'object' || !state.base) state = null;

  let status = 'off'; // off | signed-out | syncing | ok | offline | error
  let message = '';
  let cursor = 0; // 이번 실행에서 받은 마지막 rev(처음엔 전부 받아 비교한다)
  let running = false;
  let again = false;
  let pushTimer = null;
  let lastRaws = null;

  // ---------------------------------------------------------------- 서버 요청

  class SyncError extends Error {
    constructor(kind, text) {
      super(text);
      this.kind = kind; // 'offline' | 'auth' | 'server'
    }
  }

  async function request(path, { method = 'GET', body, headers = {}, auth = true, keepalive = false } = {}) {
    const init = {
      method,
      keepalive,
      headers: { apikey: ANON_KEY, 'Content-Type': 'application/json', ...headers },
    };
    if (auth && session) init.headers.Authorization = 'Bearer ' + session.access_token;
    if (body !== undefined) init.body = JSON.stringify(body);
    let response;
    try {
      response = await fetch(BASE_URL + path, init);
    } catch {
      throw new SyncError('offline', '인터넷에 연결되지 않았어요.');
    }
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    if (!response.ok) {
      const detail = (data && (data.error_description || data.msg || data.message || data.error)) || response.statusText;
      const kind = response.status === 401 || response.status === 403 ? 'auth' : 'server';
      const error = new SyncError(kind, String(detail || '서버 오류'));
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function saveSession(data) {
    const expiresAt = Number.isFinite(data.expires_at)
      ? data.expires_at
      : Math.floor(Date.now() / 1000) + (Number(data.expires_in) || 3600);
    session = {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_at: expiresAt,
      user: { id: data.user && data.user.id, email: (data.user && data.user.email) || '' },
    };
    writeJson(SESSION_KEY, session);
  }

  function dropSession(text) {
    session = null;
    writeJson(SESSION_KEY, null);
    setStatus('signed-out', text || '');
  }

  async function refreshSession() {
    try {
      const data = await request('/auth/v1/token?grant_type=refresh_token', {
        method: 'POST',
        auth: false,
        body: { refresh_token: session.refresh_token },
      });
      saveSession({ ...data, user: data.user || session.user });
    } catch (error) {
      if (error.kind === 'offline') throw error;
      dropSession('로그인이 만료됐어요. 다시 로그인해 주세요.');
      throw new SyncError('auth', '로그인이 만료됐어요.');
    }
  }

  /** 로그인한 상태로 요청한다. 토큰이 만료됐으면 새로 받아 한 번 더 시도한다. */
  async function authed(path, options) {
    if (!session) throw new SyncError('auth', '로그인이 필요해요.');
    if (session.expires_at * 1000 - Date.now() < 60 * 1000) await refreshSession();
    try {
      return await request(path, options);
    } catch (error) {
      if (error.kind !== 'auth' || error.status !== 401) throw error;
      await refreshSession();
      return request(path, options);
    }
  }

  // ---------------------------------------------------------------- 저장소

  function readRaws() {
    const raws = {};
    for (const [name, key] of Object.entries(S.KEYS)) {
      try {
        raws[name] = storage.getItem(key);
      } catch {
        raws[name] = null;
      }
    }
    return raws;
  }

  function rawsKey(raws) {
    return Object.keys(S.KEYS)
      .map((name) => raws[name] || '')
      .join('\u0000');
  }

  /** 받은 변경을 저장소에 쓰고, 각 화면이 다시 읽도록 storage 이벤트를 보낸다. */
  function writeRaws(raws, changed) {
    for (const name of changed) {
      const key = S.KEYS[name];
      let oldValue = null;
      try {
        oldValue = storage.getItem(key);
        storage.setItem(key, raws[name]);
      } catch {
        continue;
      }
      let event;
      try {
        event = new StorageEvent('storage', { key, oldValue, newValue: raws[name], storageArea: storage, url: location.href });
      } catch {
        continue;
      }
      window.dispatchEvent(event);
    }
  }

  function saveState() {
    writeJson(STATE_KEY, state);
  }

  // ---------------------------------------------------------------- 동기화

  async function pull() {
    const rows = [];
    let after = cursor;
    for (;;) {
      const page = await authed(
        `/rest/v1/items?select=kind,id,data,deleted,rev&rev=gt.${after}&order=rev.asc&limit=${PAGE}`,
      );
      if (!Array.isArray(page)) break;
      rows.push(...page);
      if (page.length) after = page[page.length - 1].rev;
      if (page.length < PAGE) break;
    }
    return { rows, after };
  }

  async function push(changes) {
    for (let i = 0; i < changes.length; i += CHUNK) {
      const chunk = changes.slice(i, i + CHUNK);
      await authed('/rest/v1/items?on_conflict=user_id,kind,id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: chunk.map((change) => S.toRow(session.user.id, change)),
      });
      state.base = S.markPushed(state.base, chunk);
      saveState();
    }
  }

  async function sync() {
    if (!CONFIGURED || !session || !storage) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    clearTimeout(pushTimer);
    pushTimer = null;
    setStatus('syncing');
    try {
      // 다른 탭이 먼저 맞췄을 수 있으니 저장된 기록을 다시 읽는다
      const saved = readJson(STATE_KEY);
      if (saved && saved.base && typeof saved.base === 'object') state = saved;
      if (!state || state.userId !== session.user.id) {
        state = { userId: session.user.id, base: {}, lastSync: 0 };
        cursor = 0;
      }
      const { rows, after } = await pull();

      // 받은 변경 반영(여기부터 push 전까지는 기다림 없이 한 번에)
      const raws = readRaws();
      const planned = S.plan(state.base, S.itemsFromRaws(raws), rows);
      if (planned.apply.length) {
        const result = S.applyChanges(raws, planned.apply);
        writeRaws(result.raws, result.changed);
      }
      state.base = planned.base;
      cursor = after;
      saveState();

      // 반영한 뒤의 로컬 상태로 올릴 것을 다시 계산한다
      const latest = readRaws();
      lastRaws = rawsKey(latest);
      const outgoing = S.plan(state.base, S.itemsFromRaws(latest), []).push;
      if (outgoing.length) await push(outgoing);

      state.lastSync = Date.now();
      saveState();
      setStatus('ok');
    } catch (error) {
      if (!session) {
        // dropSession이 이미 상태를 바꿨다
      } else if (error.kind === 'offline') {
        setStatus('offline', '연결되면 자동으로 맞춰요.');
      } else {
        setStatus('error', error.message);
      }
    } finally {
      running = false;
      if (again) {
        again = false;
        schedule(300);
      }
    }
  }

  function schedule(delay = PUSH_DELAY_MS) {
    if (!CONFIGURED || !session) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(sync, delay);
  }

  /** 로컬 저장소가 바뀌었는지 살핀다. 바뀌었으면 잠시 뒤 올린다. */
  function watch() {
    if (!CONFIGURED || !session || !storage) return;
    const key = rawsKey(readRaws());
    if (lastRaws === null) {
      lastRaws = key;
      return;
    }
    if (key !== lastRaws) {
      lastRaws = key;
      schedule();
    }
  }

  // ---------------------------------------------------------------- 로그인

  async function signIn(email, password) {
    const data = await request('/auth/v1/token?grant_type=password', {
      method: 'POST',
      auth: false,
      body: { email, password },
    });
    if (!data || !data.access_token || !data.user) throw new SyncError('server', '로그인 응답이 올바르지 않아요.');
    saveSession(data);
    cursor = 0;
  }

  function signOut() {
    const current = session;
    session = null;
    writeJson(SESSION_KEY, null);
    writeJson(STATE_KEY, null);
    state = null;
    cursor = 0;
    if (current) {
      fetch(BASE_URL + '/auth/v1/logout', {
        method: 'POST',
        headers: { apikey: ANON_KEY, Authorization: 'Bearer ' + current.access_token },
      }).catch(() => {});
    }
    setStatus('signed-out');
  }

  function loginMessage(error) {
    if (error.kind === 'offline') return error.message;
    if (/invalid login credentials/i.test(error.message)) return '이메일 또는 비밀번호가 맞지 않아요.';
    if (/email not confirmed/i.test(error.message)) return '이메일 확인이 끝나지 않은 계정이에요.';
    return '로그인하지 못했어요: ' + error.message;
  }

  // ---------------------------------------------------------------- 화면

  const LABELS = {
    off: '동기화 꺼짐',
    'signed-out': '로그인',
    syncing: '동기화 중…',
    ok: '동기화됨',
    offline: '오프라인',
    error: '동기화 오류',
  };

  function timeText(ms) {
    if (!ms) return '';
    const date = new Date(ms);
    const sameDay = date.toDateString() === new Date().toDateString();
    return sameDay
      ? date.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })
      : date.toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }

  function setStatus(next, text = '') {
    status = next;
    message = text;
    render();
  }

  function render() {
    els.button.dataset.status = status;
    els.label.textContent = LABELS[status];
    const last = state && state.lastSync ? '마지막 동기화 ' + timeText(state.lastSync) : '';
    els.button.title = [LABELS[status], message, last].filter(Boolean).join(' · ');

    els.off.hidden = CONFIGURED;
    els.form.hidden = !CONFIGURED || Boolean(session);
    els.account.hidden = !CONFIGURED || !session;
    if (session) {
      els.who.textContent = session.user.email || '로그인됨';
      els.detail.textContent =
        status === 'syncing' ? '맞추는 중이에요…' : [message, last].filter(Boolean).join(' · ') || '아직 동기화하지 않았어요.';
      els.now.disabled = status === 'syncing';
    } else if (status === 'signed-out' && message) {
      els.error.textContent = message;
    }
  }

  els.button.addEventListener('click', () => {
    els.error.textContent = status === 'signed-out' ? message : '';
    render();
    if (typeof els.dialog.showModal === 'function') els.dialog.showModal();
    else els.dialog.setAttribute('open', '');
    if (!els.form.hidden) (els.email.value ? els.password : els.email).focus();
  });

  els.dialog.addEventListener('click', (event) => {
    if (event.target === els.dialog || event.target.closest('[data-sync-close]')) els.dialog.close();
  });

  els.form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const email = els.email.value.trim();
    const password = els.password.value;
    if (!email || !password) {
      els.error.textContent = '이메일과 비밀번호를 입력해 주세요.';
      return;
    }
    els.login.disabled = true;
    els.error.textContent = '';
    try {
      await signIn(email, password);
      els.password.value = '';
      message = '';
      render();
      await sync();
    } catch (error) {
      els.error.textContent = loginMessage(error);
    } finally {
      els.login.disabled = false;
    }
  });

  els.now.addEventListener('click', () => sync());
  els.logout.addEventListener('click', () => {
    signOut();
    els.dialog.close();
  });

  // ---------------------------------------------------------------- 전체 백업·옮기기

  const B = window.BackupCore;
  let pendingImport = null;

  function backupStatus(text, isError = false) {
    els.backupStatus.textContent = text;
    els.backupStatus.classList.toggle('is-error', isError);
  }

  function hideConfirm() {
    pendingImport = null;
    els.backupConfirm.hidden = true;
    els.backupLines.replaceChildren();
  }

  els.backupExport.addEventListener('click', () => {
    if (!storage) {
      backupStatus('이 브라우저에서는 저장소를 쓸 수 없어요.', true);
      return;
    }
    const backup = B.buildBackup(readRaws());
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = B.fileName();
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    const days = backup.journal && backup.journal.entries ? Object.keys(backup.journal.entries).length : 0;
    backupStatus(`받았어요 — 할 일 ${backup.todos.length}건, 회의록 ${backup.meetings.length}건, 일기 ${days}일`);
  });

  els.backupImport.addEventListener('click', () => {
    hideConfirm();
    backupStatus('');
    els.backupFile.value = '';
    els.backupFile.click();
  });

  els.backupFile.addEventListener('change', async () => {
    const file = els.backupFile.files && els.backupFile.files[0];
    if (!file) return;
    try {
      const parsed = B.parseBackup(await file.text(), {
        todos: window.TodoCore && window.TodoCore.sanitizeTodos,
        meetings: window.MeetingCore && window.MeetingCore.sanitizeMeetings,
        journal: window.JournalCore && window.JournalCore.sanitizeStore,
      });
      const plan = B.planMerge(readRaws(), parsed.raws);
      if (!plan.total) {
        backupStatus('이미 모두 들어 있어요. 바꿀 것이 없어요.');
        return;
      }
      pendingImport = plan;
      const when = parsed.exportedAt ? new Date(parsed.exportedAt) : null;
      els.backupSummary.textContent =
        (when && !Number.isNaN(when.getTime()) ? timeText(when.getTime()) + '에 받은 백업. ' : '') + '이 기기에 이렇게 합쳐요:';
      els.backupLines.replaceChildren(
        ...B.describe(plan.counts).map((line) => {
          const li = document.createElement('li');
          li.textContent = line;
          return li;
        }),
      );
      els.backupConfirm.hidden = false;
      els.backupApply.focus();
    } catch (error) {
      backupStatus(error.message, true);
    }
  });

  els.backupCancel.addEventListener('click', () => {
    hideConfirm();
    backupStatus('');
  });

  els.backupApply.addEventListener('click', () => {
    if (!pendingImport) return;
    const raws = readRaws();
    const result = S.applyChanges(raws, pendingImport.changes);
    writeRaws(result.raws, result.changed);
    const lines = B.describe(pendingImport.counts);
    hideConfirm();
    backupStatus('가져왔어요 — ' + lines.join(' · ') + (session ? '. 곧 다른 기기에도 맞춰져요.' : ''));
    schedule(300);
  });

  els.dialog.addEventListener('close', () => {
    hideConfirm();
    backupStatus('');
  });

  // ---------------------------------------------------------------- 시작

  if (!CONFIGURED) {
    setStatus('off');
    return;
  }
  setStatus(session ? 'ok' : 'signed-out');
  if (session) sync();

  setInterval(watch, WATCH_MS);
  setInterval(() => {
    if (document.visibilityState === 'visible' && navigator.onLine !== false) sync();
  }, POLL_MS);
  document.addEventListener('visibilitychange', () => {
    // 숨겨질 때 바로 올리고(휴대폰은 앱을 내리면 곧 멈춘다), 다시 보이면 받아 온다
    watch();
    sync();
  });
  window.addEventListener('online', () => sync());
  window.addEventListener('focus', () => schedule(200));
  // 다른 탭이 로그인·로그아웃하면 따라간다
  window.addEventListener('storage', (event) => {
    if (event.storageArea !== storage || event.key !== SESSION_KEY) return;
    const next = readJson(SESSION_KEY);
    if (next && next.refresh_token) {
      session = next;
      sync();
    } else if (session) {
      session = null;
      state = null;
      setStatus('signed-out');
    }
  });

  window.TodoSync = Object.freeze({ sync, status: () => status });
})();
