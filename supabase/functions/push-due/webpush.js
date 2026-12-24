/**
 * 웹 푸시 보내기 (외부 라이브러리 없이 WebCrypto만 사용)
 *  - 내용 암호화: RFC 8291 / RFC 8188 (aes128gcm)
 *  - 서버 증명(VAPID): RFC 8292 (ES256 JWT)
 * tests/push.html에서 RFC 8291 부록 A의 예제로 확인한다.
 */
const enc = new TextEncoder();

export function toB64u(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64u(text) {
  const s = atob(String(text).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

/** 구독 키(p256dh·auth)로 내용을 암호화한 본문. test: { keys, salt }는 시험에서만 넣는다. */
export async function encrypt(text, p256dh, auth, test = null) {
  const curve = { name: 'ECDH', namedCurve: 'P-256' };
  const uaPublic = fromB64u(p256dh);
  const keys = test ? test.keys : await crypto.subtle.generateKey(curve, true, ['deriveBits']);
  const salt = test ? test.salt : crypto.getRandomValues(new Uint8Array(16));
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, curve, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, keys.privateKey, 256));

  const ikm = await hkdf(fromB64u(auth), shared, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const body = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, concat(enc.encode(text), Uint8Array.of(2))),
  );
  // salt(16) · 레코드 크기 4096(4) · 키 길이(1) · 서버 공개 키(65) · 암호문
  return concat(salt, Uint8Array.of(0, 0, 16, 0, asPublic.length), asPublic, body);
}

/** 새 서버 키 { publicKey, privateKey(JWK) } */
export async function createVapid() {
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return {
    publicKey: toB64u(await crypto.subtle.exportKey('raw', keys.publicKey)),
    privateKey: await crypto.subtle.exportKey('jwk', keys.privateKey),
  };
}

/** Authorization 헤더 값. subject: 'https://…'(연락처) */
export async function vapidHeader(endpoint, vapid, subject, now = Date.now()) {
  const part = (o) => toB64u(enc.encode(JSON.stringify(o)));
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject };
  const input = part({ typ: 'JWT', alg: 'ES256' }) + '.' + part(claims);
  const key = await crypto.subtle.importKey('jwk', vapid.privateKey, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sign = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(input));
  return `vapid t=${input}.${toB64u(sign)}, k=${vapid.publicKey}`;
}

/** 알려진 브라우저 푸시 서버인지(그 밖의 주소로는 보내지 않는다) */
export function isPushService(endpoint) {
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.port) return false;
  return url.hostname === 'fcm.googleapis.com' ||
    ['.push.services.mozilla.com', '.notify.windows.com', '.push.apple.com'].some((s) => url.hostname.endsWith(s));
}

/** 한 기기로 보낸다. @returns 'sent' | 'gone'(구독이 없어짐) | 'retry' */
export async function send(row, vapid, subject) {
  if (!isPushService(row.endpoint)) return 'gone';
  try {
    const response = await fetch(row.endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: await vapidHeader(row.endpoint, vapid, subject),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: '1800', // 휴대폰이 꺼져 있으면 30분까지만 보관
        Urgency: 'high',
      },
      body: await encrypt(JSON.stringify(row.payload), row.p256dh, row.auth),
    });
    await response.body?.cancel();
    if (response.ok) return 'sent';
    if (response.status !== 404 && response.status !== 410) console.error('push failed', response.status);
    return response.status === 404 || response.status === 410 ? 'gone' : 'retry';
  } catch (error) {
    console.error('push error', error instanceof Error ? error.message : 'unknown');
    return 'retry';
  }
}
