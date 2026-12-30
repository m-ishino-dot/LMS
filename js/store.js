// 端末内の保存。履歴は追記専用のイベントとして IndexedDB に、設定は localStorage に置く。
import { dayOf } from './srs.js';
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

const mem = {};
export const local = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('lms.' + k)) ?? d; } catch { return mem[k] ?? d; } },
  set(k, v) { mem[k] = v; try { localStorage.setItem('lms.' + k, JSON.stringify(v)); return true; } catch { return false; /* 容量不足や禁止時はこの画面の間だけ保持 */ } },
};
let dev = local.get('device'); if (!dev) local.set('device', dev = uid());
export const device = dev;

let db; export const all = []; const ids = new Set();
export async function open() {
  await new Promise(res => {
    try {
      const r = indexedDB.open('lms', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('events', { keyPath: 'id' });
      r.onsuccess = () => { db = r.result; res(); }; r.onerror = r.onblocked = () => res();
    } catch { res(); }
  });
  if (!db) return false;
  const rows = await new Promise((res, rej) => { const q = db.transaction('events').objectStore('events').getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  merge(rows, false);
  return true;
}
// 同じ id は1件とみなすので、どの順で何度取り込んでも結果が同じになる
export function merge(rows, persist = true) {
  const fresh = rows.filter(e => e && typeof e.id === 'string' && !ids.has(e.id) && ids.add(e.id));
  if (!fresh.length) return 0;
  all.push(...fresh); all.sort((a, b) => a.t - b.t);
  if (persist && db) { const os = db.transaction('events', 'readwrite').objectStore('events'); fresh.forEach(e => os.put(e)); }
  return fresh.length;
}
export function log(e) { const t = Date.now(); const ev = { id: uid(), t, d: dayOf(t), dev, ...e }; merge([ev]); return ev; }
