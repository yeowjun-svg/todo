/*
 * 서비스 워커 — 휴대폰에서 마감 알림을 띄우고(안드로이드 크롬은 서비스 워커로만 알림 가능),
 * 홈 화면 앱으로 설치할 수 있게 한다. 파일을 따로 저장(캐시)하지 않는다.
 * 또한 이 앱의 파일을 받을 때마다 서버에 "바뀌었는지" 확인(no-cache)하게 해서,
 * 휴대폰 브라우저가 예전 파일을 그대로 쓰는 일을 막는다(안 바뀌었으면 304로 짧게 끝난다).
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const request = event.request;
  // 이 앱 주소의 GET만 다룬다. 동기화 서버·글꼴 등 다른 주소는 브라우저에 그대로 맡긴다.
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(request, { cache: 'no-cache' })
      // 주소가 바뀐(리다이렉트) 페이지 응답은 그대로 돌려줄 수 없으니 원래 요청으로 다시 받는다.
      .then((response) => (response.redirected ? fetch(request) : response))
      .catch(() => fetch(request))
  );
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
