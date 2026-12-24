/**
 * 앱을 닫아 둬도 오는 마감 알림(웹 푸시) — 이 기기를 서버에 등록·해제한다.
 * 동기화에 로그인돼 있어야 한다(서버가 할 일의 마감을 보고 알린다). 서버 쪽은 docs/push-setup.sql, supabase/functions/push-due.
 * 알림을 띄우는 것은 sw.js의 'push', 켜고 끄는 화면은 work.js.
 */
(function () {
  'use strict';

  const TABLE = '/rest/v1/push_subscriptions';

  function supported() {
    return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  }

  function sync() {
    const s = window.TodoSync;
    return s && s.userId && s.userId() ? s : null;
  }

  function timeout(promise, ms) {
    return Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('시간 초과')), ms))]);
  }

  function keyBytes(text) {
    const s = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(s, (c) => c.charCodeAt(0));
  }

  async function current() {
    const reg = await navigator.serviceWorker.getRegistration();
    return reg ? reg.pushManager.getSubscription() : null;
  }

  function sameKey(subscription, key) {
    const used = subscription.options && subscription.options.applicationServerKey;
    if (!used) return true;
    const a = new Uint8Array(used);
    return a.length === key.length && a.every((b, i) => b === key[i]);
  }

  /**
   * 이 기기를 등록하거나 알림 시각을 고친다. 알림 권한은 먼저 받아 둔다.
   * @returns {'on'|'unsupported'|'signed-out'|'not-ready'|'failed'}
   */
  async function enable(time) {
    if (!supported()) return 'unsupported';
    const server = sync();
    if (!server) return 'signed-out';
    try {
      const text = await server.request('/rest/v1/rpc/push_public_key', { method: 'POST', body: {} });
      if (!text) return 'not-ready';
      const key = keyBytes(text);
      const reg = await timeout(navigator.serviceWorker.ready, 10000);
      let sub = await reg.pushManager.getSubscription();
      if (sub && !sameKey(sub, key)) {
        await sub.unsubscribe();
        sub = null;
      }
      if (!sub) sub = await timeout(reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }), 20000);
      const { endpoint, keys } = sub.toJSON();
      await server.request(`${TABLE}?on_conflict=user_id,endpoint`, {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: { user_id: server.userId(), endpoint, p256dh: keys.p256dh, auth: keys.auth, remind_time: time, updated_at: new Date().toISOString() },
      });
      return 'on';
    } catch (error) {
      return error && error.status === 404 ? 'not-ready' : 'failed'; // 404: 서버 준비(SQL) 전
    }
  }

  /** 이 기기 등록을 지운다. 구독 자체를 없애므로 서버에 못 닿아도 알림은 오지 않는다. */
  async function disable() {
    if (!supported()) return;
    try {
      const sub = await current();
      if (!sub) return;
      const server = sync();
      const removed = server
        ? server.request(`${TABLE}?endpoint=eq.${encodeURIComponent(sub.endpoint)}`, { method: 'DELETE' }).catch(() => {})
        : null;
      await sub.unsubscribe();
      if (removed) await timeout(removed, 4000);
    } catch {
      /* 다음에 켤 때 다시 맞춘다 */
    }
  }

  /** 서버를 거쳐 이 기기로 시험 알림. 보냈으면 true */
  async function test() {
    try {
      const sub = await current();
      const server = sync();
      if (!sub || !server) return false;
      return (await server.request('/rest/v1/rpc/push_test', { method: 'POST', body: { p_endpoint: sub.endpoint } })) === true;
    } catch {
      return false;
    }
  }

  window.TodoPush = Object.freeze({ supported, enable, disable, test });
})();
