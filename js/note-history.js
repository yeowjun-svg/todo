/**
 * NoteHistory — 노트의 이전 버전을 이 기기에만(IndexedDB) 남긴다. 동기화·백업에는 넣지 않는다.
 * 고치기 시작할 때의 내용과, 계속 고치는 동안 GAP_MS마다의 내용을 노트마다 KEEP개까지 둔다.
 * IndexedDB를 쓸 수 없으면 조용히 아무 일도 하지 않는다(노트 저장에는 영향 없음).
 */
(function (global) {
  'use strict';

  const DB_NAME = 'todo-note-history';
  const STORE = 'versions';
  const GAP_MS = 10 * 60 * 1000;
  const KEEP = 30;
  const last = new Map(); // 노트 id → 마지막으로 남긴 시각
  let opening = null;

  function db() {
    if (!opening) {
      opening = new Promise((resolve, reject) => {
        const request = global.indexedDB.open(DB_NAME, 1);
        request.onupgradeneeded = () => {
          request.result.createObjectStore(STORE, { keyPath: 'key', autoIncrement: true }).createIndex('noteId', 'noteId');
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      opening.catch(() => {});
    }
    return opening;
  }

  const done = (request) => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  async function all(noteId) {
    const store = (await db()).transaction(STORE).objectStore(STORE);
    return done(store.index('noteId').getAll(noteId));
  }

  /** 고치기 직전의 노트를 남긴다. force가 아니면 GAP_MS에 한 번만. 내용이 직전 버전과 같으면 남기지 않는다. */
  async function record(note, { force = false, now = Date.now() } = {}) {
    if (!note || (!force && now - (last.get(note.id) || 0) < GAP_MS)) return;
    last.set(note.id, now);
    if (!note.blocks.some((b) => b.text.trim())) return;
    try {
      const list = await all(note.id);
      const data = { title: note.title, blocks: note.blocks };
      const prev = list[list.length - 1];
      if (prev && JSON.stringify({ title: prev.title, blocks: prev.blocks }) === JSON.stringify(data)) return;
      const store = (await db()).transaction(STORE, 'readwrite').objectStore(STORE);
      store.add({ noteId: note.id, at: note.updatedAt || now, ...data });
      list.slice(0, Math.max(0, list.length + 1 - KEEP)).forEach((v) => store.delete(v.key));
    } catch {
      /* 이전 버전을 남기지 못해도 노트는 그대로 저장된다 */
    }
  }

  /** 이전 버전들(최근 것부터) [{ key, at, title, blocks }] */
  async function list(noteId) {
    try {
      return (await all(noteId)).reverse();
    } catch {
      return [];
    }
  }

  /** 완전히 지운 노트의 이전 버전도 지운다. */
  async function forget(noteIds) {
    try {
      for (const id of noteIds) {
        const versions = await all(id);
        const store = (await db()).transaction(STORE, 'readwrite').objectStore(STORE);
        versions.forEach((v) => store.delete(v.key));
      }
    } catch {
      /* 무시 */
    }
  }

  global.NoteHistory = Object.freeze({ KEEP, record, list, forget });
})(globalThis);
