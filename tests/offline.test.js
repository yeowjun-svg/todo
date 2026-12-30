/* 인터넷 없이 열기(sw.js) 테스트 — 저장된 화면 파일이 빠짐없는지 본다. https나 127.0.0.1에서만 된다. */
(async function () {
  'use strict';

  const results = [];
  const check = (name, ok, message = '') => results.push({ name, ok: Boolean(ok), message });

  try {
    await navigator.serviceWorker.register('../sw.js', { scope: '../' });
    await navigator.serviceWorker.ready;
    const index = new URL('../index.html', location.href).href;
    const html = await (await fetch(index, { cache: 'no-store' })).text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const files = [...doc.querySelectorAll('script[src], link[href]')]
      .map((el) => new URL(el.getAttribute('src') || el.getAttribute('href'), index))
      .filter((url) => url.origin === location.origin)
      .map((url) => url.href);

    // 저장은 뒤에서 이뤄지므로 잠시 기다린다
    let cache;
    let page;
    for (let i = 0; i < 40; i += 1) {
      cache = await caches.open('todo-app-shell');
      page = await cache.match(index);
      if (page) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    check('화면(index.html)이 저장돼 있다', page);
    const version = (text) => (/name="app-version" content="([^"]+)"/.exec(text) || [])[1];
    const savedVersion = page && version(await page.text());
    check('저장된 화면이 서버와 같은 버전이다', savedVersion === version(html), `저장 ${savedVersion}, 서버 ${version(html)}`);
    const missing = [];
    for (const url of files) if (!(await cache.match(url))) missing.push(url);
    check(`화면이 부르는 파일 ${files.length}개가 모두 저장돼 있다`, files.length > 15 && !missing.length, missing.join(', '));
    const extra = (await cache.keys()).map((r) => r.url).filter((url) => url !== index && !files.includes(url));
    check('옛 버전 파일이 남아 있지 않다', !extra.length, extra.join(', '));
  } catch (error) {
    check('실행', false, error.message);
  }

  const failed = results.filter((r) => !r.ok);
  const summary = document.getElementById('summary');
  summary.textContent = failed.length ? `실패 ${failed.length}건 / 전체 ${results.length}건` : `모두 통과 (${results.length}건)`;
  summary.dataset.status = failed.length ? 'fail' : 'pass';
  for (const r of results) {
    const li = document.createElement('li');
    li.className = r.ok ? 'pass' : 'fail';
    li.textContent = (r.ok ? '✓ ' : '✗ ') + r.name + (r.ok ? '' : ' — ' + r.message);
    document.getElementById('results').append(li);
  }
})();
