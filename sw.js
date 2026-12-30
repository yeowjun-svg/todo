/*
 * 서비스 워커 — 마감 알림(안드로이드 크롬은 서비스 워커로만 알림 가능), 홈 화면 앱 설치, 인터넷 없이 열기.
 *
 * 인터넷이 되면 언제나 서버의 파일을 쓴다. 받을 때마다 "바뀌었는지" 확인(no-cache)하게 해서
 * 휴대폰 브라우저가 예전 파일을 그대로 쓰는 일을 막는다(안 바뀌었으면 304로 짧게 끝난다).
 * 그때 화면 파일(index.html과 거기서 부르는 css·js·아이콘)을 기기에 저장해 두고, 연결이 안 될 때만 저장본으로 연다.
 * 할 일·노트는 여기 저장하지 않는다(localStorage에 있다).
 */
const SHELL = 'todo-app-shell';
const INDEX = new URL('index.html', self.registration.scope).href;
const PAGE_WAIT = 4000; // 신호가 약할 때 이만큼 기다린 뒤 저장본으로 연다
const FONT_WAIT = 3000;
const savedPages = new Set(); // 저장본으로 연 화면(client id) — css·js도 저장본을 써서 버전이 섞이지 않게 한다

self.addEventListener('install', (event) => {
  self.skipWaiting();
  // 여기서 저장하지 못해도 설치는 끝낸다. 다음에 앱을 열 때 다시 저장한다.
  event.waitUntil(fetch(INDEX, { cache: 'no-cache' }).then(saveShell).catch(() => {}));
});
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

/**
 * index.html 응답과 거기서 부르는 파일을 저장한다. 하나라도 못 받으면 아무것도 바꾸지 않는다.
 * css·js 주소에는 ?v=버전이 붙어 있어 새 파일이 옛 파일을 덮어쓰지 않는다. index.html을 마지막에 바꾸므로
 * 중간에 끊겨도 저장본은 한 버전으로 온전하다.
 */
async function saveShell(response) {
  if (!response.ok) return;
  const html = await response.clone().text();
  if (!html.includes('<meta name="app-version"')) return; // 이 앱의 화면이 아니다(와이파이 로그인 화면 등)
  const urls = [...html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="([^"]+)"/g)]
    .map((match) => new URL(match[1], INDEX))
    .filter((url) => url.origin === self.location.origin)
    .map((url) => url.href);
  const files = await Promise.all(urls.map((url) => fetch(url, { cache: 'no-cache' })));
  if (files.some((file) => !file.ok)) return;
  const cache = await caches.open(SHELL);
  await Promise.all(files.map((file, i) => cache.put(urls[i], file)));
  await cache.put(INDEX, response);
  const keep = new Set([INDEX, ...urls]);
  for (const request of await cache.keys()) if (!keep.has(request.url)) await cache.delete(request);
}

const saved = async (url) => (await caches.open(SHELL)).match(url);
const after = (ms, value) => new Promise((resolve) => setTimeout(resolve, ms, value));

function fromServer(request) {
  return (
    fetch(request, { cache: 'no-cache' })
      // 주소가 바뀐(리다이렉트) 페이지 응답은 그대로 돌려줄 수 없으니 원래 요청으로 다시 받는다.
      .then((response) => (response.redirected ? fetch(request) : response))
      .catch(() => fetch(request))
  );
}

/** 앱 화면: 서버 → (끊겼거나 너무 느리면) 저장본 */
async function openPage(event) {
  const server = fromServer(event.request);
  event.waitUntil(server.then((response) => saveShell(response.clone())).catch(() => {}));
  const copy = await saved(INDEX);
  if (!copy) return server;
  const response = await Promise.race([server.catch(() => null), after(PAGE_WAIT, null)]);
  if (response && response.status < 500) return response;
  savedPages.add(event.resultingClientId);
  return copy;
}

async function openFile(event) {
  if (savedPages.has(event.clientId)) {
    const copy = await saved(event.request.url);
    if (copy) return copy;
  }
  try {
    return await fromServer(event.request);
  } catch (error) {
    const copy = await saved(event.request.url);
    if (copy) return copy;
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    // 글꼴 css를 기다리느라 화면이 하얗게 멈추지 않게 한다(못 받으면 기기 글꼴). 동기화 서버 등은 브라우저에 맡긴다.
    if (request.destination === 'style') {
      const none = () => new Response('', { headers: { 'Content-Type': 'text/css' } });
      event.respondWith(Promise.race([fetch(request).catch(none), after(FONT_WAIT).then(none)]));
    }
    return;
  }
  const page = url.origin + url.pathname;
  const isApp = request.mode === 'navigate' && (page === INDEX || page === self.registration.scope);
  event.respondWith(isApp ? openPage(event) : openFile(event));
});

// 서버가 보낸 마감 알림(앱이 닫혀 있어도 온다). 내용: { title, body, tag }
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  event.waitUntil(
    self.registration.showNotification(data.title || '할 일 알림', {
      body: data.body || '',
      tag: data.tag || 'todo-brief',
      icon: 'icons/icon-192.png',
      badge: 'icons/icon-192.png',
    })
  );
});

// 알림을 누르면 열려 있는 앱 창으로 가고, 없으면 새로 연다.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if ('focus' in client) return client.focus();
      }
      return self.clients.openWindow('./index.html#/');
    })
  );
});
