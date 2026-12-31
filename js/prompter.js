/*
 * prompter.js — 대본 데이터에서 Desview P8 앱용 .txt를 그 자리에서 만든다.
 * 왜 그 자리에서 만드는가: 파일을 따로 보관하면 대본과 어긋난다(1월분에서 실제로 생긴 문제).
 * 형식은 1월분 SF04-7.txt, LF01-8.txt와 같다. 서식 없는 UTF-8, 줄바꿈은 LF.
 */
(function (root) {
  'use strict';
  var H = root.Haru = root.Haru || {};
  var MAX_CHARS = 40, MAX_WORDS = 8;   // 앱에서 한 줄이 다시 접히지 않고 한 호흡에 읽히는 길이
  var SEPARATOR = '\n\n══════════════════════════\n\n\n';

  function set(words) { return words.split(' ').reduce(function (o, w) { o[w] = 1; return o; }, Object.create(null)); }
  // 이 단어 앞에서 끊으면 자연스럽다(접속사·전치사).
  var BREAK_BEFORE = set('and but so because while when if that which who where instead rather for with without from into before after than unless although even');
  // 이 단어로 줄이 끝나면 어색하다(관사·조동사 등).
  var WEAK_END = set("a an the of to how can be my your with and or for in on at four stick i i'd it is");

  function fits(s) { return s.length <= MAX_CHARS && s.split(' ').length <= MAX_WORDS; }
  function bare(w) { return w.toLowerCase().replace(/^["',.()]+|["',.()]+$/g, ''); }

  /*
   * 문장을 짧은 줄로 나눈다. 단어·순서·구두점은 그대로 두고 배치만 바꾼다.
   * 앞에서부터 40자씩 자르면 마지막 줄에 한 단어만 남기 쉬워서,
   * 모든 나눔을 점수로 비교해 가장 고른 것을 고른다(1월 변환기와 같은 점수표).
   */
  function wrap(sentence) {
    var s = String(sentence || '').replace(/\s+/g, ' ').trim();
    if (!s || fits(s)) return s ? [s] : [];
    var ws = s.split(' '), n = ws.length, best = new Array(n + 1);
    best[n] = { cost: 0, lines: [] };
    for (var i = n - 1; i >= 0; i--) {
      for (var j = i + 1; j <= n; j++) {
        var line = ws.slice(i, j).join(' ');
        // 한 단어가 40자를 넘으면 더 나눌 수 없으므로 그대로 둔다.
        if (!fits(line) && j > i + 1) break;
        if (!best[j]) continue;
        var c = 2000;
        if (j < n) {
          c += Math.pow(MAX_CHARS - line.length, 2);
          if (WEAK_END[bare(ws[j - 1])]) c += 400;
          if (/,$/.test(ws[j - 1])) c -= 150;
          if (BREAK_BEFORE[bare(ws[j])]) c -= 100;
        }
        if (!best[i] || c + best[j].cost < best[i].cost) best[i] = { cost: c + best[j].cost, lines: [line].concat(best[j].lines) };
      }
    }
    return best[0].lines;
  }

  // 촬영방향에 "약 3초간 멈췄다가"처럼 쉬는 지시가 있으면 질문 옆에 ▼로 알려 준다.
  function pauseMark(video) {
    var m = (video.directionsKo || []).join('\n').match(/(\d+)초[^.\n]*(기다|멈)/);
    return m ? '  ▼ ' + m[1] + '초' : '';
  }

  // 순위 등급은 원장님이 소리 내어 말하지만, O/X 카드나 가리키는 방향은 말하지 않는다.
  function badgeIsSpoken(video) { return video.type === 'tier_list'; }

  function oneVideo(video) {
    var out = [video.id + ' · ' + video.titleKo, '영상유형 : ' + video.typeLabel].concat(video.directionsKo || []);
    if (video.notesKo) out.push('참고 : ' + video.notesKo);
    out.push('', '──── 시작 ────', '');

    function label(name) { out.push('', '【' + name + '】'); }
    function pair(p) {
      if (p.en) out = out.concat(wrap(p.en));
      if (p.ko) out.push(p.ko);
      out.push('');
    }
    function block(name, lines) {
      if (!lines || !lines.length) return;
      label(name);
      lines.forEach(function (l) {
        if (l.speak === false) { out.push('「' + l.en + '」'); if (l.ko) out.push(l.ko); out.push(''); }  // 읽지 않는 안내
        else pair(l);
      });
    }

    block('훅', video.hook);
    block('소개', video.intro);
    var pause = pauseMark(video), n = 0;
    (video.sections || []).forEach(function (sec) {
      // 롱폼처럼 여러 섹션일 때만 섹션 이름을 보여 준다. 하나뿐이면 "Questions:" 같은 군더더기다.
      if (video.sections.length > 1) out.push('', '「' + sec.sectionTitle + '」' + (sec.sectionTitleKo ? ' ' + sec.sectionTitleKo : ''));
      sec.items.forEach(function (it) {
        n++;
        label('질문 ' + n);
        out.push('「' + (video.freeAnswer ? 'R' : 'Q') + n + ' ' + it.question.en.replace(/\s*\n\s*/g, ' ') + '」' + (video.freeAnswer ? '' : pause));
        if (it.question.ko) out.push(it.question.ko);
        out.push('');
        if (video.freeAnswer) { out.push('(자유 답변)', ''); return; }
        label('답변 ' + n);
        var b = it.badge;
        if (b && b.en) {
          if (badgeIsSpoken(video)) pair(b);
          else out.push('「' + b.en + '」' + (b.ko && b.ko !== b.en ? ' ' + b.ko : ''), '');
        }
        var ans = it.answers || [];
        if (!ans.length) out.push('(답변 미작성)', '');
        ans.forEach(function (a) {
          // 한국어로만 답하는 영상은 영어를 빼야 읽을 때 헷갈리지 않는다(1월 롱폼에서 정한 방식).
          if (video.answerLang === 'ko') { if (a.ko) out.push(a.ko, ''); }
          else pair(a);
        });
      });
    });
    block('마무리', video.closing);
    out.push('──── 끝 ────', '');
    return out.join('\n');
  }

  function monthName(month) {
    var m = /^(\d\d)(\d\d)-(\d\d)$/.exec(month);
    return m ? m[2] + '년' + m[3] + '월' : month;
  }
  // 승인 전 파일이 촬영에 쓰이지 않도록 파일 이름에 '초안'을 붙인다.
  function fileName(month, videos) {
    var ids = videos.map(function (v) { return v.id; });
    var draft = videos.some(function (v) { return v.status !== 'approved'; });
    return monthName(month) + '_' + (ids.length > 1 ? '합본_' : '') + (ids.length > 4 ? ids[0] + '외' + (ids.length - 1) + '편' : ids.join('-')) + (draft ? '_초안' : '') + '.txt';
  }

  H.prompter = {
    wrap: wrap,
    needed: function (v) { return v.hasDialogue; },
    text: function (videos) { return videos.map(oneVideo).join(SEPARATOR); },
    fileName: fileName,
    download: function (name, text, type) {
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: type || 'text/plain;charset=utf-8' }));
      a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 10000);
    },
    // 갤럭시에서는 공유 창으로 파일을 바로 다른 앱에 넘길 수 있다. 안 되는 기기에서는 단추를 숨긴다.
    canShare: function () {
      try { return !!navigator.canShare && navigator.canShare({ files: [new File(['a'], 'a.txt', { type: 'text/plain' })] }); } catch (e) { return false; }
    },
    share: function (name, text) { return navigator.share({ files: [new File([text], name, { type: 'text/plain' })], title: name }); }
  };
  if (typeof module !== 'undefined') module.exports = H.prompter;
})(typeof window !== 'undefined' ? window : globalThis);
