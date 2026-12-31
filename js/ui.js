/*
 * ui.js — 화면 부품. 아이콘, 아래에서 올라오는 시트, 안내 글(토스트), 상단 축소, 하단 바 높이, 키보드 가림 방지.
 * 대본 내용은 모른다. app.js가 불러 쓴다.
 */
(function (root) {
  'use strict';
  var H = root.Haru = root.Haru || {}, $ = function (id) { return document.getElementById(id); };
  var PATHS = {
    headphone: 'M3 15v-3a9 9 0 1 1 18 0v3M3 14a2 2 0 0 1 2-2h2v9H5a2 2 0 0 1-2-2zM21 14a2 2 0 0 0-2-2h-2v9h2a2 2 0 0 0 2-2z',
    edit: 'M12 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-7M17 3a2.83 2.83 0 0 1 4 4L11 17l-5 1 1-5zM15 5l4 4',
    monitor: 'M4 4h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V6q0-2 2-2ZM8 22h8m-4-4v4M7 9h10m-8 4h6',
    settings: 'M3 6h4m4 0h10M3 17h10m4 0h4M11 6a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M18 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
    gear: 'M9 3l.7-1h4.6l.7 2.5 2 .97 2.6-.5 2.2 3.9-1.8 2v2.3l1.8 2.2-2.2 3.8-2.6-.6-2 1.1-.7 2.3H9.7L9 19.7l-2-1.1-2.6.6-2.2-3.8L4 13.2v-2.4L2.2 8.6l2.2-3.8 2.6.6 2-1.1ZM16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
    calendar: 'M3 7q0-2 2-2h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2zM7 3v4m10-4v4M3 10h18m-13 5h1m3 0h1m3 0h1',
    down: 'm6 9 6 6 6-6', chevron: 'm9 6 6 6-6 6', arrow: 'M7 17 17 7M8 7h9v9', close: 'm6 6 12 12M6 18 18 6', plus: 'M4 12h16M12 4v16',
    video: 'M4 6h10q2 0 2 2v8q0 2-2 2H4q-2 0-2-2V8q0-2 2-2ZM16 10l6-3v10l-6-3',
    mic: 'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0zM5 10v2a7 7 0 1 0 14 0v-2M12 19v3M9 22h6',
    wave: 'M2 10v4m4-8v12m4-15v18m4-14v10m4-12v14m4-9v4',
    play: 'M7 4.5v15L19 12z', stop: 'M6 6h12v12H6z', next: 'M5 5v14l11-7zM19 5v14', prev: 'M19 5v14L8 12zM5 5v14',
    download: 'M12 3v12m-5-5 5 5 5-5M3 16v3q0 2 2 2h14q2 0 2-2v-3', upload: 'M12 15V3m-5 5 5-5 5 5M3 16v3q0 2 2 2h14q2 0 2-2v-3',
    copy: 'M10 8h10q1 0 1 1v11q0 1-1 1H10q-1 0-1-1V9q0-1 1-1ZM5 16H4q-1 0-1-1V4q0-1 1-1h10q1 0 1 1v1',
    file: 'M5 2h9l5 5v15H5ZM14 2v6h5M9 12h6m-6 4h5', check: 'm4 12 5 5L20 6', more: 'M5 12h.01M12 12h.01M19 12h.01',
    clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2', info: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v6m0-10v.4',
    link: 'M10 13a5 5 0 0 0 7 0l4-4a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-4 4a5 5 0 0 0 7 7l2-2',
    database: 'M3 6a9 3.5 0 1 0 18 0 9 3.5 0 1 0-18 0ZM3 6v12a9 3.5 0 1 0 18 0V6M3 12a9 3.5 0 0 0 18 0',
    eye: 'M2 12Q12-3 22 12 12 27 2 12M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
    share: 'M18 8a3 3 0 1 1 0-6 3 3 0 1 1 0 6ZM18 22a3 3 0 1 1 0-6 3 3 0 1 1 0 6ZM6 15a3 3 0 1 1 0-6 3 3 0 1 1 0 6ZM9 11l6-4M9 13l6 4',
    trash: 'M3 6h18m-12 0V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7'
  };
  function icon(name, size) {
    var solid = /^(play|prev|next|stop)$/.test(name);
    return '<svg width="' + (size || 20) + '" height="' + (size || 20) + '" viewBox="0 0 24 24" aria-hidden="true" fill="' + (solid ? 'currentColor' : 'none') + '" stroke="currentColor" stroke-width="' + (name === 'more' ? 3.5 : 1.8) + '" stroke-linecap="round" stroke-linejoin="round"><path d="' + PATHS[name] + '"/></svg>';
  }
  // 제목 카드의 파형 무늬. 장식이라 화면 낭독에서는 뺀다.
  var art = (function () {
    var p = '';
    for (var i = 0; i < 34; i++) {
      var t = i / 33;
      p += '<path d="M0 ' + (127 + t * 14) + ' C125 116 138 ' + (147 - t * 105) + ' 217 ' + (106 - t * 68) + ' S342 ' + (9 + 178 * t) + ' 425 ' + (53 + t * 31) + ' S531 ' + (-63 + t * 180) + ' 648 ' + (18 + 151 * t) + '"/>';
    }
    return '<svg class="art" viewBox="0 0 640 180" preserveAspectRatio="none" aria-hidden="true" fill="none" stroke="url(#inkfade)" stroke-width="1.2"><defs><linearGradient id="inkfade"><stop stop-color="#669f90" stop-opacity="0"/><stop offset="1" stop-color="#328a73" stop-opacity=".56"/></linearGradient></defs>' + p + '</svg>';
  })();

  /* ---------- 시트 ---------- */
  // 열린 창이 있으면 안내 글도 그 안으로 옮긴다. 창 밖에 두면 창 뒤에 가려 보이지 않는다.
  function host() { var open = document.querySelectorAll('dialog[open]'); return open.length ? open[open.length - 1] : document.body; }
  // html은 app.js의 esc()를 거친 값만 받는다. title은 여기서 글자로만 넣는다.
  function sheet(title, html, wide) {
    var d = $('modal');
    d.className = wide ? 'wideDialog' : '';
    $('sheetTitle').textContent = title; $('sheetBody').innerHTML = html;
    if (!d.open) d.showModal();
    d.scrollTop = 0;
  }
  function closeSheet() { ['modal', 'settings'].forEach(function (id) { if ($(id).open) $(id).close(); }); }

  var timer;
  H.toast = function (t) {
    var el = $('toast'); host().appendChild(el);
    el.textContent = t; el.classList.add('on'); clearTimeout(timer);
    timer = setTimeout(function () { el.classList.remove('on'); }, 4500);
  };

  /* ---------- 고정 영역 ---------- */
  var css = document.documentElement.style, compact = false;
  function measure() {
    var s = $('bottomSlot');
    css.setProperty('--dock-h', (s.hidden ? 0 : Math.ceil(root.innerHeight - s.getBoundingClientRect().top)) + 'px');
  }
  // 접는 위치(104)와 펴는 위치(38)를 다르게 두어, 경계에서 멈췄을 때 깜빡이지 않게 한다.
  function shrink() {
    var y = root.scrollY, next = root.innerWidth < 900 && (y > 104 || (compact && y > 38));
    if (next !== compact) { compact = next; $('top').classList.toggle('compact', next); }
  }
  function headerBottom() { return (compact ? $('mini') : $('top')).getBoundingClientRect().bottom; }

  // 다음 문장이 상단과 하단 바 사이에 다 보이면 그대로 두고, 손으로 넘기는 중이면 2초 동안 따라가지 않는다.
  var holdUntil = 0;
  function reveal(b) {
    if (performance.now() < holdUntil) return;
    var r = b.getBoundingClientRect(), s = $('bottomSlot'), bottom = s.hidden ? root.innerHeight : s.getBoundingClientRect().top;
    if (r.top < headerBottom() + 5 || r.bottom > bottom - 5) b.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  H.tts.reveal = reveal;

  // 화면이 줄어들 때(키보드가 올라올 때)와 칸을 처음 누를 때만 움직인다.
  // 그 밖의 크기 변화에 반응하면 쓰다가 위로 올려 본 화면이 다시 끌려 내려온다.
  var lastH = 0;
  function fitKeyboard(e) {
    var vv = root.visualViewport, h = vv ? vv.height : root.innerHeight, t = document.activeElement;
    var shrunk = h < lastH - 1; lastH = h;
    css.setProperty('--vis-h', h + 'px');
    if (!(shrunk || (e && e.type === 'focusin'))) return;
    if (!t || !t.matches('textarea,input[type=password]')) return;
    requestAnimationFrame(function () {
      var r = t.getBoundingClientRect(), y = vv ? vv.offsetTop : 0;
      if (r.bottom > y + h - 12 || r.top < y + 60) t.scrollIntoView({ block: r.height > h - 80 ? 'end' : 'center' });
    });
  }

  function start() {
    new ResizeObserver(measure).observe($('bottomSlot'));
    root.addEventListener('scroll', shrink, { passive: true });
    root.addEventListener('resize', function () { shrink(); measure(); });
    ['touchmove', 'wheel'].forEach(function (k) { root.addEventListener(k, function () { holdUntil = performance.now() + 2000; }, { passive: true }); });
    if (root.visualViewport) root.visualViewport.addEventListener('resize', fitKeyboard);
    document.addEventListener('focusin', fitKeyboard); fitKeyboard();
    ['modal', 'settings'].forEach(function (id) {
      var d = $(id);
      // 창 바깥을 누르면 닫는다. 안쪽 여백을 누른 것과는 좌표로 구별한다.
      d.addEventListener('click', function (e) { if (e.target !== d) return; var r = d.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close(); });
    });
    document.querySelectorAll('dialog').forEach(function (d) { d.addEventListener('close', function () { if (d.contains($('toast'))) host().appendChild($('toast')); }); });
    document.querySelectorAll('[data-icon]').forEach(function (el) { el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon, +el.dataset.size || 20)); });
  }

  H.ui = { icon: icon, art: art, sheet: sheet, closeSheet: closeSheet, measure: measure, shrink: shrink, follow: function () { holdUntil = 0; }, start: start };
})(window);
