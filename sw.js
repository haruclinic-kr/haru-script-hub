/*
 * sw.js — 인터넷이 끊겨도 웹앱이 열리게 화면 파일을 이 기기에 보관한다.
 * 연결되어 있으면 언제나 새 파일을 먼저 받고, 안 될 때만 보관한 것을 쓴다(옛 화면이 계속 보이는 일을 막는다).
 * 대본은 editor.js가 최신본을 읽을 때마다 'haru-data'에 넣어 둔다. GitHub·Claude로 가는 요청은 건드리지 않는다.
 */
'use strict';
var SHELL = 'haru-shell', DATA = 'haru-data', WAIT = 5000;
var FILES = ['./', 'css/style.css', 'js/tts.js', 'js/ui.js', 'js/prompter.js', 'js/importer.js', 'js/rewrite.js', 'js/merge.js', 'js/update.js', 'js/claude.js', 'js/editor.js', 'js/app.js',
  'fonts/Pretendard-Regular.subset.woff2', 'fonts/Pretendard-SemiBold.subset.woff2', 'fonts/Pretendard-Bold.subset.woff2'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(SHELL).then(function (c) { return c.addAll(FILES.map(function (f) { return new Request(f, { cache: 'reload' }); })); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });

self.addEventListener('fetch', function (e) {
  var u = new URL(e.request.url), scope = new URL(self.registration.scope);
  if (e.request.method !== 'GET' || u.origin !== scope.origin || u.pathname.indexOf(scope.pathname) !== 0) return;
  var isData = /\/data\/[^/]+\.json$/.test(u.pathname), page = e.request.mode === 'navigate';
  function kept() { return caches.open(isData ? DATA : SHELL).then(function (c) { return c.match(page ? './' : e.request, { ignoreSearch: true }); }); }
  var fresh = fetch(page ? new Request(e.request.url, { cache: 'no-cache' }) : e.request).then(function (r) {
    if (r.ok && !isData) { var copy = r.clone(); caches.open(SHELL).then(function (c) { return c.put(page ? './' : u.origin + u.pathname, copy); }); }
    return r;
  });
  // 병원 와이파이가 느릴 때 빈 화면으로 오래 기다리지 않게 5초가 지나면 보관한 것을 먼저 보여 준다.
  var slow = new Promise(function (ok) { setTimeout(ok, WAIT); }).then(kept).then(function (r) { return r || fresh; });
  e.respondWith(Promise.race([fresh, slow]).catch(function () { return kept().then(function (r) { return r || Response.error(); }); }));
  e.waitUntil(fresh.catch(function () { /* 보관한 것을 이미 돌려주었다 */ }));
});
