/*
 * 앱 버전 확인 — 휴대폰이 예전 파일을 붙들고 있지 않게 한다.
 * index.html의 <meta name="app-version">이 지금 열린 화면의 버전이다.
 * 앱을 다시 볼 때(홈 화면 앱으로 돌아올 때 등) 서버의 index.html을 캐시 없이 받아 버전을 비교하고,
 * 다르면 "새 버전이 나왔어요" 안내와 [새로 고침] 버튼을 띄운다. 입력 중인 내용이 날아가지 않게 저절로 새로 고치지는 않는다.
 */
(function () {
  'use strict';

  const meta = document.querySelector('meta[name="app-version"]');
  const current = meta ? meta.content : '';
  window.APP_VERSION = current;

  // 파일로 열었을 때(file://)는 비교할 서버가 없다.
  if (!current || !/^https?:$/.test(location.protocol)) return;

  const CHECK_GAP = 60 * 1000; // 너무 자주 받지 않도록 1분 간격
  let lastCheck = 0;
  let notified = false;

  function readVersion(html) {
    const match = /<meta\s+name="app-version"\s+content="([^"]+)"/.exec(html);
    return match ? match[1] : '';
  }

  function showNotice() {
    const notice = document.getElementById('update-notice');
    if (!notice || notified) return;
    notified = true;
    notice.hidden = false;
    document.getElementById('update-reload').addEventListener('click', () => location.reload());
  }

  function check() {
    const now = Date.now();
    if (notified || now - lastCheck < CHECK_GAP) return;
    lastCheck = now;
    fetch('index.html?check=' + now, { cache: 'no-store' })
      .then((response) => (response.ok ? response.text() : ''))
      .then((html) => {
        const latest = readVersion(html);
        if (latest && latest !== current) showNotice();
      })
      .catch(() => {
        /* 오프라인이면 다음에 다시 확인 */
      });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check();
  });
  window.addEventListener('focus', check);
  window.addEventListener('load', () => setTimeout(check, 3000));
})();
