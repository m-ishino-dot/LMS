// 設定のひかえ。別の画面(Safari とホーム画面のアプリなど)は保存場所が分かれるため、1つの文字列で移せるようにする。
// ひかえにはトークンとAPIキーが入る。画面からコピーするだけで、どこにも送らない。
const MARK = 'LMS1.';
export function pack(cfg) {
  const { at, ...c } = cfg; let s = ''; for (const b of new TextEncoder().encode(JSON.stringify(c))) s += String.fromCharCode(b);
  return MARK + btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const num = (v, a, b) => Number.isFinite(v) && v >= a && v <= b;
// 形の正しい項目だけを取り出す。読めなければ null
export function unpack(code) {
  let c; try { const t = code.replace(/\s/g, ''); if (!t.startsWith(MARK)) return null; c = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(t.slice(MARK.length).replace(/-/g, '+').replace(/_/g, '/')), x => x.charCodeAt()))); } catch { return null; }
  if (!c || typeof c !== 'object') return null;
  const out = {};
  for (const k of ['repo', 'token', 'key', 'goal']) if (typeof c[k] === 'string') out[k] = c[k];
  if (['1', '2'].includes(c.who)) out.who = c.who;
  if (num(c.limit, 1, 200)) out.limit = c.limit; if (num(c.nq, 5, 50)) out.nq = c.nq;
  for (const k of ['spell', 'listen']) if (typeof c[k] === 'boolean') out[k] = c[k];
  if (c.min) out.min = Object.fromEntries(['study', 'test', 'reflect', 'rest', 'review'].filter(k => num(c.min[k], 1, 60)).map(k => [k, c.min[k]]));
  if (c.photo && typeof c.photo === 'object') out.photo = Object.fromEntries(['vocab', 'grammar', 'reading', 'terms'].filter(k => num(c.photo[k]?.study, 1, 60) && num(c.photo[k]?.test, 1, 40)).map(k => [k, { study: c.photo[k].study, test: c.photo[k].test }]));
  if (Array.isArray(c.turns)) out.turns = c.turns.filter(t => typeof t?.m === 'string').slice(0, 6);
  if (Array.isArray(c.schedule)) out.schedule = c.schedule.filter(x => typeof x?.id === 'string' && /^\d\d:\d\d$/.test(x.time) && Array.isArray(x.days)).map(x => ({ id: x.id, time: x.time, days: x.days.filter(d => Number.isInteger(d) && d >= 0 && d <= 6) }));
  return out;
}
// localStorage に書いた直後にアプリが終了すると残らないことがあるため、IndexedDB にも同じ設定を置き、新しいほうを使う
const db = () => new Promise((res, rej) => { const r = indexedDB.open('lms-settings', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
export const vault = {
  get: () => db().then(d => new Promise(res => { const q = d.transaction('kv').objectStore('kv').get('settings'); q.onsuccess = () => res(q.result); q.onerror = () => res(); })).catch(() => undefined),
  put: v => { const copy = structuredClone(v); return db().then(d => new Promise(res => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(copy, 'settings'); t.oncomplete = () => res(true); t.onerror = t.onabort = () => res(false); })).catch(() => false); },
};
