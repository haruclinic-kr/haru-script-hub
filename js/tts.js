/*
 * tts.js — 브라우저에 내장된 무료 음성(Web Speech API)으로 영어 대사를 읽어 준다.
 * 왜 내장 음성인가: 서버비·API비가 0원이고, 대본을 고치면 음성도 바로 바뀐다.
 * 한계: 어떤 목소리가 나오는지는 기기에 달려 있다. 특히 안드로이드 Chrome은
 *       "영어 미국" 하나만 알려 주고 실제 목소리는 휴대폰 TTS 설정을 따른다.
 */
(function (root) {
  'use strict';
  var H = root.Haru = root.Haru || {};
  var synth = root.speechSynthesis || null;

  // PC·Apple에서 남성으로 알려진 이름. 앞쪽일수록 중저음에 가까워 먼저 고른다.
  var MALE_NAMES = ['Microsoft Mark', 'Microsoft Guy', 'Microsoft David', 'Microsoft Christopher', 'Microsoft Eric',
    'Microsoft Andrew', 'Microsoft Brian', 'Aaron', 'Alex', 'Evan', 'Nathan', 'Tom', 'Fred', 'Reed', 'Rocko', 'Eddy'];
  // 안드로이드 음성은 사람 이름 대신 코드로 나오는 경우가 있다(구글 iol·iom·tpd, 삼성 SMTm = male).
  var MALE_CODES = /en[-_]us[-_]x[-_](iol|iom|tpd)|SMTm\d/i;

  function store(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* 시크릿 모드 등: 기억만 못 할 뿐 재생은 된다 */ } }
  function load(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }

  function isAndroid() { return /Android/i.test(navigator.userAgent); }
  // 안드로이드는 en_US처럼 밑줄을 쓰므로 비교 전에 모양을 맞춘다.
  function normLang(l) { return String(l || '').replace('_', '-').toLowerCase(); }

  function isMale(v) {
    var s = v.name + ' ' + v.voiceURI;
    if (/female/i.test(s)) return false;
    return /\bmale\b/i.test(s) || MALE_CODES.test(s) || MALE_NAMES.some(function (n) { return v.name.indexOf(n) === 0; });
  }

  // 미국 영어만 보여 준다. 하나도 없을 때만 다른 영어로 대신한다.
  function voices() {
    if (!synth) return [];
    var all = synth.getVoices();
    var us = all.filter(function (v) { return normLang(v.lang) === 'en-us'; });
    var list = us.length ? us : all.filter(function (v) { return /^en\b/.test(normLang(v.lang)); });
    return list.slice().sort(function (a, b) { return (isMale(b) ? 1 : 0) - (isMale(a) ? 1 : 0); });
  }

  // 순서: 사용자가 고른 음성 → 이름에 male → 알려진 남성 이름 → 남성 코드 → 첫 번째
  function pick(list) {
    var saved = load('haru_voice');
    var hit = list.find(function (v) { return v.voiceURI === saved; });
    if (hit) return hit;
    hit = list.find(function (v) { return /\bmale\b/i.test(v.name) && !/female/i.test(v.name); });
    if (hit) return hit;
    for (var i = 0; i < MALE_NAMES.length; i++) {
      hit = list.find(function (v) { return v.name.indexOf(MALE_NAMES[i]) === 0; });
      if (hit) return hit;
    }
    return list.find(isMale) || list[0] || null;
  }

  // 화면에는 보이지만 소리로 읽으면 어색한 것(이모지, 짧은 괄호 지시, 호흡 표시)을 뺀다.
  function clean(text) {
    return String(text || '')
      .replace(/^(On-screen text|Closing text( overlay)?|Opening text|Ending|Introduction)\s*:\s*/i, '')
      .replace(/\(([^)]*)\)/g, function (m, inner) { return inner.trim().split(/\s+/).length <= 3 ? ' ' : m; })
      .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{1F1E6}-\u{1F1FF}]/gu, '')
      .replace(/\s*\/\s*/g, ', ')
      .replace(/["“”]/g, '').replace(/\s{2,}/g, ' ').trim();
  }

  var current = null;   // 크롬은 참조가 사라지면 재생 중에도 끝 신호를 안 보내므로 붙들어 둔다.
  var run = 0;          // 재생 번호. 멈춘 뒤 늦게 도착한 '끝' 신호가 다음 문장을 틀지 않게 한다.

  function stop() {
    run++;
    if (synth) synth.cancel();
    document.querySelectorAll('.playing').forEach(function (b) { b.classList.remove('playing'); });
  }

  // 버튼 목록을 차례로 읽는다. 문장 하나를 누른 경우는 길이 1짜리 목록이다.
  function play(buttons, groupBtn) {
    stop();
    if (!synth) { H.toast('이 브라우저는 음성 재생을 지원하지 않습니다. Chrome이나 Edge로 열어 주세요.'); return; }
    var my = run, i = 0;
    if (groupBtn) groupBtn.classList.add('playing');
    function next() {
      if (my !== run) return;
      if (i >= buttons.length) { if (groupBtn) groupBtn.classList.remove('playing'); return; }
      var b = buttons[i++];
      var text = clean(b.getAttribute('data-tts'));
      if (!text) { next(); return; }
      var u = new SpeechSynthesisUtterance(text), v = pick(voices());
      if (v) u.voice = v;
      u.lang = 'en-US';   // 안드로이드에서 en_US를 그대로 넣으면 한국어 음성으로 읽는 경우가 있어 고정한다.
      u.rate = parseFloat(load('haru_rate')) || 1;
      u.pitch = parseFloat(load('haru_pitch')) || 0.8;
      var ended = false;
      function done(e) {
        if (ended || my !== run) return;
        ended = true;
        b.classList.remove('playing');
        if (e && e.type === 'error') {
          stop();
          H.toast('음성을 재생하지 못했습니다. 화면을 새로 고치거나 음성 설정에서 다른 음성을 골라 주세요.');
          return;
        }
        next();
      }
      u.onend = done; u.onerror = done;
      b.classList.add('playing');
      if (buttons.length > 1 && H.tts.reveal) H.tts.reveal(b);   // 화면 밖일 때만 따라간다(ui.js)
      current = u;
      synth.speak(u);
    }
    // 안드로이드는 cancel 직후의 speak를 삼키는 일이 있어 잠깐 쉬고 시작한다.
    setTimeout(next, isAndroid() ? 80 : 0);
  }

  // 상단 음성 메뉴를 채운다. 목록이 늦게 오는 브라우저가 있어 voiceschanged 때 다시 부른다.
  function bindControls() {
    var sel = document.getElementById('voice'), info = document.getElementById('voiceName');
    var rate = document.getElementById('rate'), pitch = document.getElementById('pitch');
    function fill() {
      var list = voices(), now = pick(list);
      sel.innerHTML = '';
      if (!list.length) { info.textContent = '이 기기에서 미국 영어 음성을 찾지 못했습니다. Chrome이나 Edge로 열어 주세요.'; return; }
      list.forEach(function (v) {
        var o = document.createElement('option');
        o.value = v.voiceURI;
        o.textContent = (isMale(v) ? '남성 · ' : '') + v.name.replace(/ - English \(United States\)/, '');
        sel.appendChild(o);
      });
      sel.value = now.voiceURI;
      info.textContent = '현재 음성: ' + now.name;
      if (isAndroid() && !isMale(now)) {
        info.textContent += ' · 남성 목소리는 휴대폰 설정의 "TTS(글자 읽어주기)"에서 바꿉니다. 방법은 관리 탭에 있습니다.';
      }
    }
    sel.addEventListener('change', function () { store('haru_voice', sel.value); fill(); });
    rate.value = load('haru_rate') || '1';
    pitch.value = load('haru_pitch') || '0.8';
    rate.addEventListener('change', function () { store('haru_rate', rate.value); });
    pitch.addEventListener('change', function () { store('haru_pitch', pitch.value); });
    fill();
    if (synth && synth.addEventListener) synth.addEventListener('voiceschanged', fill);
    root.addEventListener('pagehide', stop);
  }

  H.tts = { play: play, stop: stop, clean: clean, bindControls: bindControls };
})(window);
