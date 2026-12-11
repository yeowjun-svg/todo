/*
 * 서비스 워커 — 휴대폰에서 마감 알림을 띄우고(안드로이드 크롬은 서비스 워커로만 알림 가능),
 * 홈 화면 앱으로 설치할 수 있게 한다. 파일을 따로 저장(캐시)하지 않으므로 앱을 고치면 바로 새 버전이 열린다.
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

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
