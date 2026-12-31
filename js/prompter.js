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

  /*
   * 줄 길이 두 가지. 갤럭시 S25 엣지를 세로로 들면 화면 폭이 좁아 40자는 글자를 작게 해야만 들어간다.
   * phone은 큰 글자로도 다시 접히지 않게 영어 28자, 한국어 16자 안에서 호흡 단위로 나눈다.
   * wide는 1월분과 같은 형식(영어 40자, 한국어는 나누지 않음)이다.
   */
  var PHONE_EN = 28, PHONE_KO = 16, MODE_KEY = 'haru_prompter_width';
  function mode() { try { return localStorage.getItem(MODE_KEY) === 'wide' ? 'wide' : 'phone'; } catch (e) { return 'phone'; } }
  function setMode(m) { try { localStorage.setItem(MODE_KEY, m); } catch (e) { /* 기억만 못 한다 */ } }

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

  /*
   * 휴대폰용 나누기. 길이를 고르게 하는 것보다 말할 때 쉬는 자리에서 끊는 것을 앞세운다.
   * cut(앞 단어, 뒤 단어)는 그 자리에서 끊는 것이 얼마나 어색한지를 점수로 준다(작을수록 자연스러움).
   */
  function breathe(text, max, cut) {
    var ws = String(text || '').replace(/\s+/g, ' ').trim().split(' '), n = ws.length, best = new Array(n + 1);
    if (!ws[0]) return [];
    best[n] = { cost: 0, lines: [] };
    for (var i = n - 1; i >= 0; i--) {
      for (var j = i + 1; j <= n; j++) {
        var line = ws.slice(i, j).join(' ');
        if (line.length > max && j > i + 1) break;
        // 너무 짧은 줄이 이어지면 눈이 자주 내려가야 해서 줄 하나마다 기본 점수를 매긴다.
        var short = Math.max(0, max * 0.45 - line.length), c = 100 + short * short * 3 + (j < n ? cut(ws[j - 1], ws[j]) : 0) + best[j].cost;
        if (!best[i] || c < best[i].cost) best[i] = { cost: c, lines: [line].concat(best[j].lines) };
      }
    }
    return best[0].lines;
  }
  var HOLD = set("a an the this that these those my your our their his her its to of in on at for with from by as and or but so if when can could may might will would should don't doesn't can't won't isn't i i'd i'll we we'll it's you're is are was be very more less too not no one each every both how what which who dr");
  var BEFORE = set('and but so because while when if that which who where for with without from into before after than unless although even in on at by about like instead');
  var PAIRS = /^(dr jeong|thread lift|lip lift|lip filler|jaw botox|skin botox|upper lip|haru clinic|collagen injections|chewing muscle|temple muscle|salivary gland|sweat glands|flying in|come back|fly home|flown home)$/;
  function cutEn(a, b) {
    var x = bare(a), y = bare(b);
    if (PAIRS.test(x + ' ' + y)) return 260;   // 마침표보다 먼저 본다. "Dr. Jeong"이 갈라지지 않게 하기 위해서다.
    if (/[,;:—.?!]["')]*$/.test(a)) return -80;
    if (HOLD[x]) return 200;
    return BEFORE[y] ? -30 : 70;
  }
  function cutKo(a, b) {
    if (/[,.?!]["']*$/.test(a)) return -80;
    // "수 있어요", "때문이에요"처럼 앞말에 붙여 읽는 말 앞에서는 끊지 않는다.
    if (/^(수|것|거|게|건|때|때문|뿐|만큼|정도|중|줄|적|분|편|쪽|데|있|없|않|못|돼|됩|주세요|주는|줄|드려|드릴|보세요|볼 |해요|합니다|아니)/.test(b)) return 220;
    if (/^(보여|보이|보일|보인|봐|있|주|가|오|내)/.test(b) && /[아어여려해져]$/.test(a)) return 220;
    if (/^(더|덜|가장|아주|꼭|잘|안|못|한|두|세|네|몇|각|이|그|저|제|이런|그런|약|다|조금|너무|많이|바로|먼저|다시|함께|매일|어떤|어느|다른|같은)$/.test(a)) return 200;
    if (/(고|면|서|지만|는데|은데|니까|도록|거나|때는|려면|라면|지|며)$/.test(a)) return -40;
    if (/(의|있는|없는|않은|하는|되는|나는|한|할|된|던|인|린|든|난|진|친|올|를 수)$/.test(a)) return 130;   // 꾸미는 말은 뒤 명사와 붙여 읽는다.
    if (/(은|는|이|가|도|에|에서|에는|으로|로|부터|까지|보다|처럼)$/.test(a)) return 30;
    return 80;
  }
  function linesEn(s) { return mode() === 'wide' ? wrap(s) : breathe(s, PHONE_EN, cutEn); }
  function linesKo(s) { return mode() === 'wide' ? [s] : breathe(s, PHONE_KO, cutKo); }

  // 촬영방향에 "약 3초간 멈췄다가"처럼 쉬는 지시가 있으면 질문 옆에 ▼로 알려 준다.
  function pauseMark(video) {
    var m = (video.directionsKo || []).join('\n').match(/(\d+)초[^.\n]*(기다|멈)/);
    return m ? '  ▼ ' + m[1] + '초' : '';
  }

  // 순위 등급은 원장님이 소리 내어 말하지만, O/X 카드나 가리키는 방향은 말하지 않는다.
  function badgeIsSpoken(video) { return video.type === 'tier_list'; }

  function oneVideo(video) {
    // 시작 전 확인용 카드. 한국어 바로 아래에 영어를 붙인다.
    var out = [video.id + ' · ' + (video.titleKo || video.titleEn)];
    if (video.titleKo && video.titleEn) out.push(video.titleEn);
    out.push('영상유형 : ' + video.typeLabel + (video.typeEn && video.typeEn !== video.typeLabel ? ' / ' + video.typeEn : ''));
    (video.directionsKo || []).forEach(function (d, i) { [d, (video.directionsEn || [])[i]].forEach(function (x) { if (x) out.push(x); }); });
    if (video.notesKo || video.notesEn) out.push('참고 : ' + [video.notesKo, video.notesEn].filter(Boolean).join('\n'));
    out.push('', '──── 시작 ────', '');

    // 읽지 않는 안내는 겹낫표로 감싼다. 앱에는 서식이 없어 이 표시로만 대사와 구별된다.
    function cue(s, after) { var ls = mode() === 'wide' ? [s] : linesEn(s); ls = ls.slice(); ls[0] = '「' + ls[0]; ls[ls.length - 1] += '」' + (after || ''); return ls; }
    function label(name) { out.push('', '【' + name + '】'); }
    function pair(p) {
      if (p.en) out = out.concat(linesEn(p.en));
      if (p.ko) out = out.concat(linesKo(p.ko));
      out.push('');
    }
    function block(name, lines) {
      if (!lines || !lines.length) return;
      label(name);
      lines.forEach(function (l) {
        if (l.speak === false) { out = out.concat(l.en ? cue(l.en) : [], l.ko ? linesKo(l.ko) : [], ''); }  // 읽지 않는 안내
        else pair(l);
      });
    }

    block('훅', video.hook);
    block('소개', video.intro);
    var pause = pauseMark(video), n = 0;
    (video.sections || []).forEach(function (sec) {
      // 롱폼처럼 여러 섹션일 때만 섹션 이름을 보여 준다. 하나뿐이면 "Questions:" 같은 군더더기다.
      if (video.sections.length > 1) out = out.concat('', cue(sec.sectionTitle), sec.sectionTitleKo ? linesKo(sec.sectionTitleKo) : []);
      sec.items.forEach(function (it) {
        n++;
        label('질문 ' + n);
        out = out.concat(cue((video.freeAnswer ? 'R' : 'Q') + n + ' ' + (it.question.en || it.question.ko).replace(/\s*\n\s*/g, ' '), video.freeAnswer ? '' : pause), it.question.en && it.question.ko ? linesKo(it.question.ko) : []);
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
          if (video.answerLang === 'ko') { if (a.ko) out = out.concat(linesKo(a.ko), ''); }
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
    wrap: wrap, mode: mode, setMode: setMode,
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
