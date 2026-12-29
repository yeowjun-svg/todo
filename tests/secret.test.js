/* SecretCore(비밀번호 노트 암호화) 테스트 — tests/secret.html을 브라우저로 열면 실행된다. */
(async function () {
  'use strict';

  const N = window.NotesCore;
  const J = window.JournalCore;
  const S = window.SecretCore;
  const results = [];
  const FAST = { iterations: 1000 };

  async function test(name, fn) {
    try {
      await fn();
      results.push({ name, ok: true });
    } catch (error) {
      results.push({ name, ok: false, message: error.message });
    }
  }
  function assertEqual(actual, expected, label = '') {
    const [a, e] = [JSON.stringify(actual), JSON.stringify(expected)];
    if (a !== e) throw new Error(`${label} expected ${e}, got ${a}`);
  }

  const blocks = [J.createBlock('h1', '단가'), J.createBlock('todo', '펌프 **120만원** 🔧', { checked: true }), J.createBlock('table', '가\t나\n다\t라')];

  await test('잠그고 연다: 같은 블록, 틀린 비밀번호는 null', async () => {
    const lock = await S.makeLock('비밀번호1234', FAST);
    const sealed = await S.seal(blocks, lock);
    const text = JSON.stringify(sealed);
    assertEqual([text.includes('단가'), text.includes('120만원'), text.includes('비밀번호1234')], [false, false, false], '내용이 보이지 않음');
    assertEqual((await S.unseal(sealed, '비밀번호1234')).blocks, blocks);
    assertEqual((await S.unseal(sealed, '비밀번호1234'.normalize('NFD'))).blocks, blocks, '자모가 나뉜 한글');
    assertEqual(await S.unseal(sealed, '비밀번호1235'), null);
    const again = await S.seal(blocks, lock);
    assertEqual(again[0].text === sealed[0].text, false, 'iv는 매번 새로');
  });

  await test('기본 반복 횟수로도 열린다', async () => {
    const sealed = await S.seal(blocks, await S.makeLock('abcdef'));
    assertEqual(sealed[0].text.includes('|600000|'), true);
    assertEqual((await S.unseal(sealed, 'abcdef')).blocks, blocks);
  });

  await test('망가진 내용은 열리지 않는다', async () => {
    const sealed = await S.seal(blocks, await S.makeLock('abcdef', FAST));
    const bad = structuredClone(sealed);
    bad[1].text = (bad[1].text[0] === 'A' ? 'B' : 'A') + bad[1].text.slice(1);
    assertEqual(await S.unseal(bad, 'abcdef'), null, '한 글자 바뀜');
    assertEqual(await S.unseal([{ ...sealed[0], text: sealed[0].text.replace('|1000|', '|99999999999|') }, ...sealed.slice(1)], 'abcdef'), null, '횟수');
    assertEqual(await S.unseal(blocks, 'abcdef'), null, '비밀번호 노트가 아님');
  });

  await test('긴 노트: 저장소를 거쳐도 그대로', async () => {
    const long = Array.from({ length: 60 }, (_, i) => J.createBlock('text', `${i} ` + '가나다'.repeat(1000)));
    const sealed = await S.seal(long, await S.makeLock('abcdef', FAST));
    let store = N.createNote(N.emptyStore(), { id: 'n', title: '긴 노트', now: 1 }).store;
    store = N.sanitizeStore(JSON.parse(JSON.stringify(N.setBlocks(store, 'n', sealed))));
    assertEqual([N.isSecret(store.notes.n), store.notes.n.updatedAt], [true, 1]);
    assertEqual((await S.unseal(store.notes.n.blocks, 'abcdef')).blocks.map((b) => b.text), long.map((b) => b.text));
  });

  await test('목록 · 검색 · 양식에 본문이 나오지 않는다', async () => {
    const sealed = await S.seal(blocks, await S.makeLock('abcdef', FAST));
    let store = N.createNote(N.emptyStore(), { id: 'n', title: '거래처', tags: ['A'], now: 1 }).store;
    store = N.updateNote(N.setBlocks(store, 'n', sealed), 'n', { template: true });
    assertEqual(N.summary(store.notes.n), '비밀번호로 잠근 노트');
    assertEqual([N.searchNotes(store, ['단가']).length, N.searchNotes(store, ['secret1']).length], [0, 0]);
    assertEqual(N.searchNotes(store, ['거래처']).map((r) => r.blocks.length), [0], '제목으로는 찾는다');
    assertEqual(N.templateList(store).mine, []);
    const locked = N.updateNote(store, 'n', { locked: true });
    assertEqual(N.isSecret(N.setBlocks(locked, 'n', blocks).notes.n), false, '잠긴 노트도 비밀번호를 바꿀 수 있다');
  });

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
