/**
 * SecretCore — 비밀번호 노트의 암호화(브라우저 내장 WebCrypto). DOM에 의존하지 않는다.
 *
 * 본문 블록 전체를 AES-256-GCM으로 암호화한다. 열쇠는 비밀번호에서 PBKDF2-SHA256(ITERATIONS번)으로 만들고,
 * 비밀번호와 열쇠는 어디에도 저장하지 않는다. 그래서 비밀번호를 잊으면 누구도 내용을 되살릴 수 없다.
 *
 * 암호문은 노트의 새 칸이 아니라 텍스트 블록들에 담는다: 첫 블록은 머리글(NotesCore.SECRET_HEAD), 나머지는 base64 조각.
 * 모르는 칸은 예전 버전 앱이 저장할 때 지워 버리지만, 텍스트 블록은 그대로 남아 내용을 잃지 않는다.
 */
(function (global) {
  'use strict';

  const J = global.JournalCore;
  const N = global.NotesCore;

  const ITERATIONS = 600000;
  const MAX_ITERATIONS = 5000000; // 망가진 노트가 화면을 멈추게 하지 않도록
  const MIN_PASSWORD = 6;
  const CHUNK = 4800;
  const MAX_CHUNKS = 900;

  const available = () => Boolean(global.crypto && global.crypto.subtle);

  function toBase64(bytes) {
    let text = '';
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(text);
  }

  const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

  async function deriveKey(password, salt, iterations) {
    const raw = new TextEncoder().encode(password.normalize('NFC')); // 기기마다 한글 자모가 다르게 들어와도 같게
    const base = await crypto.subtle.importKey('raw', raw, 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt: fromBase64(salt), iterations },
      base,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  /** 새 자물쇠 { key, salt, iterations }. 여러 노트가 함께 써도 된다(암호화할 때마다 iv가 새로 생긴다). */
  async function makeLock(password, { iterations = ITERATIONS } = {}) {
    const salt = toBase64(crypto.getRandomValues(new Uint8Array(16)));
    return { key: await deriveKey(password, salt, iterations), salt, iterations };
  }

  /** 본문 블록 → 암호문이 담긴 블록들 */
  async function seal(blocks, lock) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plain = new TextEncoder().encode(JSON.stringify(blocks));
    const data = toBase64(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, lock.key, plain)));
    const chunks = data.match(new RegExp(`.{1,${CHUNK}}`, 'g'));
    if (chunks.length > MAX_CHUNKS) throw new Error('too-long');
    const head = `${N.SECRET_HEAD}${lock.iterations}|${lock.salt}|${toBase64(iv)}`;
    return [head, ...chunks].map((text) => J.createBlock('text', text));
  }

  /**
   * 암호문 블록 → { blocks, lock }. 비밀번호가 틀리거나 내용이 망가졌으면 null.
   * locks: 이번에 이미 만든 자물쇠들(salt → lock). 있으면 다시 만들지 않는다.
   */
  async function unseal(sealed, password, locks = new Map()) {
    if (!N.isSecret({ blocks: sealed })) return null;
    const [rounds, salt, iv] = sealed[0].text.slice(N.SECRET_HEAD.length).split('|');
    const iterations = Number(rounds);
    if (!Number.isInteger(iterations) || iterations < 1 || iterations > MAX_ITERATIONS) return null;
    try {
      const id = `${iterations}|${salt}`;
      const lock = locks.get(id) || { key: await deriveKey(password, salt, iterations), salt, iterations };
      const data = fromBase64(sealed.slice(1).map((b) => b.text).join(''));
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(iv) }, lock.key, data);
      const blocks = J.sanitizeBlocks(JSON.parse(new TextDecoder().decode(plain)));
      locks.set(id, lock);
      return { blocks: blocks.length ? blocks : [J.createBlock('text')], lock };
    } catch {
      return null;
    }
  }

  global.SecretCore = Object.freeze({ ITERATIONS, MIN_PASSWORD, available, makeLock, seal, unseal });
})(globalThis);
