// 通信できるときは常に最新版、できないときだけ保存済みの画面を使う
const C = 'lms-1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); caches.open(C).then(k => k.put(e.request, c)); } return r; })
    .catch(async () => await caches.match(e.request, { ignoreSearch: true }) ?? Response.error()));
});
