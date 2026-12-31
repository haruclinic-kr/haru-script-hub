/*
 * app.js — 화면을 그리고 단추를 처리한다. 네 화면(연습 / 검수·수정 / 프롬프터 / 관리)이
 * 모두 같은 대본 데이터 하나(st.data)를 보므로, 한 곳에서 고치면 전부 같이 바뀐다.
 */
(function (root) {
  'use strict';
  var H = root.Haru, S = H.store, $ = function (id) { return document.getElementById(id); };
  var st = null;                       // 지금 연 달: { month, data, base, … }
  var old = null;                      // 이전 버전을 보는 중이면 { sha, date, data }
  var ui = { view: 'practice', vid: null, picked: {}, sheets: null, history: null, preview: null, month: null, req: {}, busy: {}, fold: {}, only: false, stale: false, plan: null, making: null };

  /* ---------- 공통 도구 ---------- */
  // 대본에 어떤 글자가 들어와도 태그로 해석되지 않게 모든 값을 거쳐 보낸다.
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function data() { return old ? old.data : st.data; }
  function video(id) { return data().videos.find(function (v) { return v.id === id; }); }
  function items(v) { return v.sections.reduce(function (a, s) { return a.concat(s.items); }, []); }
  function needsAnswers(v) { return v.hasDialogue && !v.freeAnswer; }
  function monthLabel(m) { var p = /^(\d{4})-(\d\d)$/.exec(m); return p ? p[1] + '년 ' + (+p[2]) + '월' : '샘플 (형식 확인용)'; }
  function plain(o) { return S.copy(o); }

  var toastTimer;
  H.toast = function (t) { $('toast').textContent = t; $('toast').classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(function () { $('toast').classList.remove('on'); }, 4500); };
  function ask(text, yes) {
    return new Promise(function (ok) {
      var d = $('dialog');
      $('dialogText').textContent = text; $('dialogYes').textContent = yes || '확인';
      d.returnValue = '';
      d.onclose = function () { ok(d.returnValue === 'yes'); };
      $('dialogYes').onclick = function () { d.close('yes'); };
      $('dialogNo').onclick = function () { d.close(''); };
      d.showModal();
    });
  }
  function copyText(t) { return navigator.clipboard.writeText(t).then(function () { H.toast('복사했습니다.'); }, function () { H.toast('복사하지 못했습니다. 내려받기를 써 주세요.'); }); }

  /* ---------- 대본 상태 ---------- */
  // 효과를 보장하는 표현은 의료광고에서 문제가 되므로 눈에 띄게만 알려 준다(막지는 않음).
  var RISKY = /guarantee|permanent|100\s*%|risk[- ]free|completely safe|no side effects?|보장|영구|부작용(이|은)? 없|완벽/i;
  function answerIssues(v, it) {
    var out = [], a = it.answers;
    if (!needsAnswers(v)) return out;
    if (!a.length || a.every(function (l) { return !l.en && !l.ko; })) return ['답변이 없습니다'];
    if (v.answerLang === 'ko' ? a.some(function (l) { return !l.ko; }) : a.some(function (l) { return !l.en; })) out.push('비어 있는 문장이 있습니다');
    if (v.answerLang === 'en' && a.some(function (l) { return l.en && !l.ko; })) out.push('번역이 빠진 문장이 있습니다');
    if (a.length > 3) out.push('3문장을 넘습니다');
    if (a.some(function (l) { return RISKY.test(l.en + ' ' + l.ko); })) out.push('효과를 보장하는 듯한 표현이 있습니다');
    return out;
  }
  // 초안 → 담당자 확인(원장님 검수 대기) → 원장님 승인. 누가 본 것인지 헷갈리지 않게 단계를 나눈다.
  var STATUS = { draft: '초안', staff: '원장님 검수 대기', approved: '원장님 승인' };
  function openChecks(v) { return items(v).filter(function (it) { return it.check && !it.check.done; }); }
  function blockers(v) { return items(v).filter(function (it) { var x = answerIssues(v, it); return x[0] === '답변이 없습니다' || x[0] === '비어 있는 문장이 있습니다'; }).map(function (it) { return 'Q' + it.qNo; }); }

  // 승인한 뒤에 내용을 고치면 다시 초안으로 돌린다. 승인한 대본과 촬영 대본이 달라지지 않게 하기 위해서다.
  function touch(v, keepStatus) {
    if (!keepStatus && v.status === 'approved') { v.status = 'draft'; H.toast('내용이 바뀌어 승인이 풀렸습니다. 확인 후 다시 승인해 주세요.'); renderChips(); var b = $('statusBadge'); if (b) b.outerHTML = badge(v); }
    if (!S.saveDraft(st)) H.toast('이 기기에 임시 저장하지 못했습니다. 바로 저장해 주세요.');
    renderSave();
  }

  /* ---------- 공통 조각 ---------- */
  function name(v) { return v.titleKo || v.titleEn; }
  // 한국어 아래에 영어를 붙인다. 한쪽만 있으면 있는 것만 보여 준다.
  function two(ko, en) { return esc(ko || en) + (ko && en && ko !== en ? '<span class="kr en">' + esc(en) + '</span>' : ''); }
  function badge(v) { return '<span id="statusBadge" class="status ' + (v.status === 'approved' ? 'ok' : v.status === 'staff' ? 'wait' : '') + '">' + (STATUS[v.status] || STATUS.draft) + '</span>'; }
  function secHead(v, extra) {
    return '<div class="sec-head"><span class="id">' + esc(v.id) + '</span><div class="ttl">' + esc(name(v)) + (v.titleKo && v.titleEn ? '<span class="en-title">' + esc(v.titleEn) + '</span>' : '') + '<span class="type">' + esc(v.typeLabel) + (v.typeEn && v.typeEn !== v.typeLabel ? ' · ' + esc(v.typeEn) : '') + '</span></div>' + badge(v).replace('id="statusBadge" ', ui.view === 'review' ? 'id="statusBadge" ' : '') + (extra || '') + '</div>';
  }
  function direction(v, isOpen) {
    return '<div class="block"><details class="dir"' + (isOpen ? ' open' : '') + '><summary>촬영방향</summary>' + v.directionsKo.map(function (d, i) { return '<p>' + two(d, (v.directionsEn || [])[i]) + '</p>'; }).join('') + '</details></div>';
  }
  // 예시 영상은 다른 회사 사이트라 화면 안에 넣지 않고 새 창(휴대폰에서는 해당 앱)으로 연다.
  function noteLines(v) {
    return (v.contentNote || []).map(function (n, i) { var ko = (v.contentNoteKo || [])[i]; return '<p class="note-en">' + esc(n) + (ko ? '<span class="kr">' + esc(ko) + '</span>' : '') + '</p>'; }).join('');
  }
  function refLink(v, label) {
    return /^https?:\/\//.test(v.referenceUrl || '') ? '<a class="reflink" href="' + esc(v.referenceUrl) + '" target="_blank" rel="noopener noreferrer">' + (label || '예시 영상 보기') + ' ↗</a>' : '';
  }
  /*
   * 대본 없는 영상(트렌드·무언)의 촬영 안내. 말할 것이 없으니 "무엇을, 어떤 순서로" 찍는지를 앞세운다.
   * 시트의 촬영방향에서 번호 줄은 촬영 순서로, ※ 줄은 알아둘 점으로 나눈다.
   */
  function shootGuide(v) {
    var all = v.directionsKo.map(function (d, i) { return { ko: d, en: (v.directionsEn || [])[i] || '' }; });
    function mark(d) { return /^※/.test(d.ko || d.en); }
    function bare(s) { return s.replace(/^(※|\d+[.)])\s*/, ''); }
    var notes = all.filter(mark), steps = all.filter(function (d) { return !mark(d); });
    return block('예시 영상', refLink(v) || '<p class="empty">신메디컬 시트에 예시 영상 링크가 없습니다. 아래 촬영 순서를 따라 주세요.</p>') +
      block('어떤 영상인가요', v.summaryKo || v.summaryEn ? '<p class="guide">' + two(v.summaryKo, v.summaryEn) + '</p>' : '') + block('준비물', v.prepKo || v.prepEn ? '<p class="guide">' + two(v.prepKo, v.prepEn) + '</p>' : '') +
      block('촬영 순서', '<ol class="shots">' + steps.map(function (d) { return '<li>' + two(bare(d.ko), bare(d.en)) + '</li>'; }).join('') + '</ol>') +
      block('알아둘 점', notes.map(function (d) { return '<p class="note-ko">' + two(bare(d.ko), bare(d.en)) + '</p>'; }).join(''));
  }
  function sayLine(l) {
    if (!l.en) return '<p class="ko-ans">' + esc(l.ko) + '</p>';
    if (l.kind === 'action') return '<p class="note-en">' + esc(l.en) + (l.ko ? '<span class="kr">' + esc(l.ko) + '</span>' : '') + '</p>';
    return '<div class="line">' + (l.kind === 'caption' ? '<span class="cap">화면 자막</span>' : '') + '<button type="button" class="say" data-tts="' + esc(l.en) + '">' + esc(l.en) + '</button>' + (l.ko ? '<span class="kr">' + esc(l.ko) + '</span>' : '') + '</div>';
  }
  function block(name, html) { return html ? '<div class="block"><div class="lbl">' + name + '</div>' + html + '</div>' : ''; }

  /* ---------- 연습 화면 ---------- */
  function practiceItem(v, it) {
    var id = v.id + '-q' + it.qNo, b = it.badge, h = '';
    h += '<div class="qgroup" id="' + id + '"><p class="q">' + (needsAnswers(v) ? '<span class="qn">Q' + it.qNo + '</span> ' : it.qNo + '. ') + esc(it.question.en || it.question.ko) + (it.question.en && it.question.ko ? '<span class="kr">' + esc(it.question.ko) + '</span>' : '') + '</p>';
    // 순위 등급은 말하는 대사라 눌러 들을 수 있고, O/X·방향은 동작이라 표시만 한다.
    if (b && b.en) h += v.type === 'tier_list' ? sayLine(b) : '<p class="pickmark">' + esc(b.en) + (b.ko && b.ko !== b.en ? ' <span>' + esc(b.ko) + '</span>' : '') + '</p>';
    if (v.freeAnswer) h += '<p class="empty">현장에서 자유롭게 답합니다.</p>';
    else if (needsAnswers(v)) {
      if (!it.answers.length) h += '<p class="empty">아직 답변이 없습니다.</p>';
      else if (v.answerLang === 'ko') h += '<div class="ans-head"><span>답변 (한국어)</span></div>' + it.answers.map(function (a) { return '<p class="ko-ans">' + two(a.ko, a.en) + '</p>'; }).join('');
      else h += '<div class="ans-head"><span>답변</span><button type="button" class="play-all" data-scope="' + id + '">이어서 듣기 ▶</button></div>' + it.answers.map(sayLine).join('');
    }
    return h + '</div>';
  }
  function practiceVideo(v) {
    var qs = v.sections.map(function (s) {
      return (v.sections.length > 1 ? '<h3 class="sect">' + esc(s.sectionTitle) + (s.sectionTitleKo ? '<span class="kr">' + esc(s.sectionTitleKo) + '</span>' : '') + '</h3>' : '') + s.items.map(practiceItem.bind(null, v)).join('');
    }).join('');
    return '<section class="content" id="' + esc(v.id) + '">' + secHead(v, v.hasDialogue ? '<button type="button" class="play-all" data-scope="' + esc(v.id) + '">전체 ▶</button>' : '') + '<div class="sec-body">' +
      (v.hasDialogue ? (refLink(v) ? block('예시 영상', refLink(v)) : '') + direction(v) : shootGuide(v)) + block('훅', v.hook.map(sayLine).join('')) + block('소개', v.intro.map(sayLine).join('')) +
      block(v.hasDialogue ? '질문' : v.sections.length ? '화면 자막' : '소리·대사', qs + noteLines(v)) +
      block('마무리', v.closing.map(sayLine).join('')) + block('참고', v.notesKo || v.notesEn ? '<p class="note-ko">' + two(v.notesKo, v.notesEn) + '</p>' : '') + '</div></section>';
  }

  /* ---------- 검수·수정 화면 ---------- */
  function koField(path, l, label) {
    if (l.src === 'ko') return '<div class="edit-pair"><p class="en-fixed">' + esc(l.ko) + '</p><textarea rows="1" data-path="' + path + '" placeholder="영어 번역" aria-label="' + esc(label) + ' 영어">' + esc(l.en) + '</textarea></div>';
    return '<div class="edit-pair"><p class="en-fixed">' + esc(l.en) + '</p><textarea rows="1" data-path="' + path + '" placeholder="한국어 번역" aria-label="' + esc(label) + ' 번역">' + esc(l.ko) + '</textarea></div>';
  }
  /*
   * 수정 요청. 이 기기에 Claude 키가 있으면(claude.js) 바로 새 안을 받아 더한다.
   * 키가 없으면 요청을 질문(it.request)에 적어 대본과 함께 저장하고, Claude가 읽어 tools/requests.js로 반영한다.
   *   kind   rewrite = 다시 써 줘(이유 + 메모) / say = 원장님이 한국어로 적은 말
   *   state  new = 처리 전 / done = 반영됨(확인 전) / seen = 확인함
   */
  var REASONS = ['너무 길다', '딱딱하다', '말하기 어렵다', '의학적으로 다르다', '원장님 말투가 아니다'];
  // 저장소가 공개라서, 메모에 환자 연락처나 주민번호가 섞이면 담기 전에 막는다.
  var PERSONAL = /01\d[-. ]?\d{3,4}[-. ]?\d{4}|\d{6}[-. ]?[1-8]\d{6}/;
  function reqText(q) { return q.kind === 'say' ? '원장님 말: ' + q.say : [(q.reasons || []).join(', '), q.memo].filter(Boolean).join(' / '); }
  function requests(state) {
    var out = [];
    st.data.videos.forEach(function (v) { items(v).forEach(function (it) { if (it.request && it.request.state === state) out.push({ v: v, it: it }); }); });
    return out;
  }
  function busyKey(m, v, it) { return m + '/' + v.id + '/' + it.qNo; }
  function isSaved(v, it) {
    var b = st.base[v.id] && items(st.base[v.id]).find(function (x) { return x.qNo === it.qNo; });
    return !!b && JSON.stringify(b.request) === JSON.stringify(it.request);
  }
  function requestBox(v, it, path) {
    var q = it.request, d = ui.req[path], p = ' data-path="' + path + '"', h = '', now = !!H.claude.key();
    if (ui.busy[busyKey(st.month, v, it)]) return '<div class="req"><strong>새 안을 쓰는 중…</strong><p>1분 안팎 걸립니다. 그동안 다른 질문을 보셔도 됩니다.</p></div>';
    if (d) {
      h = '<div class="req edit">';
      if (d.kind === 'say') h += '<strong>원장님이 하고 싶은 말</strong><p class="hint">한국어로 뜻만 편하게 적으세요. 영어 대사와 번역은 Claude가 맞춰 씁니다.</p><textarea rows="3" data-req="say"' + p + ' placeholder="예: 근육 때문이면 효과가 있지만, 뼈 때문이면 다른 방법을 봐야 한다" aria-label="원장님이 하고 싶은 말">' + esc(d.say) + '</textarea>';
      else h += '<strong>무엇이 아쉬운가요?</strong><div class="opts">' + REASONS.map(function (t, i) { var on = d.reasons.indexOf(t) >= 0; return '<button type="button" class="opt' + (on ? ' on' : '') + '" data-act="reason"' + p + ' data-i="' + i + '" aria-pressed="' + on + '">' + t + '</button>'; }).join('') + '</div><textarea rows="2" data-req="memo"' + p + ' placeholder="메모 (예: 첫 문장만 짧게, A안 느낌은 살려서)" aria-label="메모">' + esc(d.memo) + '</textarea>';
      return h + '<p class="hint">누구나 볼 수 있는 곳에 저장되니 환자 이름, 연락처, 병력은 적지 마세요.</p><div class="row">' + (now ? '<button type="button" class="primary" data-act="reqnow"' + p + '>지금 새 안 받기</button><button type="button" data-act="reqadd"' + p + '>요청만 담기</button>' : '<button type="button" class="primary" data-act="reqadd"' + p + '>요청 담기</button>') + '<button type="button" data-act="reqclose"' + p + '>닫기</button></div></div>';
    }
    if (q && q.state === 'new') return '<div class="req"><strong>' + (isSaved(v, it) ? '요청됨 · 반영 대기' : '요청 담김 · 저장 전') + '</strong><p>' + esc(reqText(q)) + '</p><div class="row">' + (now ? '<button type="button" class="primary" data-act="reqnow"' + p + '>지금 새 안 받기</button>' : '') + '<button type="button" data-act="reqopen" data-k="' + q.kind + '"' + p + '>고치기</button><button type="button" data-act="reqcancel"' + p + '>요청 취소</button></div></div>';
    if (q && q.state === 'done') h = '<div class="req done"><strong>새 안이 추가됨</strong><p>' + esc(reqText(q)) + '</p>' + (q.reply ? '<p>→ ' + esc(q.reply) + '</p>' : '') + '<p>마음에 드는 안에서 <b>이 안 선택</b>을 눌러야 촬영 답변이 바뀝니다.</p><div class="row"><button type="button" data-act="reqseen"' + p + '>확인했어요</button></div></div>';
    return h + '<div class="row reqbtns"><button type="button" data-act="reqopen" data-k="rewrite"' + p + '>다시 써 줘</button><button type="button" data-act="reqopen" data-k="say"' + p + '>원장님 말로 바꾸기</button></div>';
  }
  // 이 달의 요청을 한곳에 모아, 질문을 일일이 찾지 않아도 남은 것과 새로 반영된 것이 보이게 한다.
  function requestList() {
    var wait = requests('new'), done = requests('done');
    var chk = []; st.data.videos.forEach(function (v) { openChecks(v).forEach(function (it) { chk.push({ v: v, it: it }); }); });
    if (!wait.length && !done.length && !chk.length) return '';
    var unsaved = wait.some(function (x) { return !isSaved(x.v, x.it); });
    function row(x, t) { return '<button type="button" class="jump" data-act="jump" data-id="' + esc(x.v.id) + '" data-q="' + x.it.qNo + '"><b>' + esc(x.v.id) + ' Q' + x.it.qNo + '</b> ' + esc(typeof t === 'string' ? t : reqText(x.it.request)) + '</button>'; }
    return '<div class="card reqs">' + (chk.length ? '<details class="dir" data-fold="checks"' + (ui.fold.checks ? ' open' : '') + '><summary>원장님이 확인할 질문 ' + chk.length + '개</summary>' + chk.map(function (x) { return row(x, x.it.check.text); }).join('') + '</details>' : '') + (done.length ? '<h2>새 안이 추가됨 ' + done.length + '개</h2>' + done.map(row).join('') : '') +
      (wait.length ? '<h2>수정 요청 ' + wait.length + '개</h2>' + wait.map(row).join('') + '<p class="hint">' + (unsaved ? '아래 <b>저장</b>을 누른 뒤 ' : '저장되었습니다. ') + '채팅에 <b>"수정 요청 반영해 줘"</b>라고 말씀해 주세요. 저장 연결이 없는 기기에서는 요청을 복사해 채팅에 붙여 넣으세요.</p><button type="button" data-act="reqcopy">요청 복사</button>' : '') + '</div>';
  }
  function reviewItem(v, it, path) {
    var q0 = it.question.src === 'ko' ? 'ko' : 'en', q1 = q0 === 'ko' ? 'en' : 'ko';   // 원문은 고정, 번역만 고친다.
    var fid = v.id + '-q' + it.qNo, first = it.answers[0], issues = answerIssues(v, it), q = it.request;
    var marks = (it.check && !it.check.done ? '<span class="mark warn">원장님 확인 필요</span>' : '') + (q && q.state === 'done' ? '<span class="mark ok">새 안</span>' : q && q.state === 'new' ? '<span class="mark">수정 요청</span>' : '') + (issues.length ? '<span class="mark warn">' + esc(issues[0]) + '</span>' : '');
    var h = '<details class="qgroup fold" id="' + fid + '" data-fold="' + fid + '"' + (ui.fold[fid] ? ' open' : '') + '><summary><span class="q"><span class="qn">Q' + it.qNo + '</span> ' + esc(it.question[q0]) + '</span>' + (marks ? '<span class="marks">' + marks + '</span>' : '') +
      (needsAnswers(v) && first ? '<span class="now">' + (it.badge ? '<b>' + esc(it.badge.en) + '</b> ' : '') + esc(first.en || first.ko) + (it.answers.length > 1 ? ' …' : '') + '</span>' : '') + '</summary>' +
      (it.check ? '<div class="req check' + (it.check.done ? ' done' : '') + '"><strong>' + (it.check.done ? '원장님 확인 완료' : '원장님 확인 필요') + '</strong><p>' + esc(it.check.text) + '</p><div class="row"><button type="button" data-act="check" data-path="' + path + '">' + (it.check.done ? '확인 취소' : '원장님이 확인함') + '</button></div></div>' : '') + '<textarea rows="1" data-path="' + path + '.question.' + q1 + '" placeholder="질문 번역" aria-label="질문 번역">' + esc(it.question[q1]) + '</textarea>';
    if (v.badgeOptions) {
      h += '<div class="opts" role="group" aria-label="선택">' + v.badgeOptions.map(function (o, i) {
        var on = it.badge && it.badge.en === o.en;
        return '<button type="button" class="opt' + (on ? ' on' : '') + '" data-act="badge" data-path="' + path + '" data-i="' + i + '" aria-pressed="' + !!on + '">' + esc(o.en) + (o.ko !== o.en ? '<small>' + esc(o.ko) + '</small>' : '') + '</button>';
      }).join('') + '</div>';
    }
    if (!needsAnswers(v)) return h + '</details>';
    if (it.candidates.length) {
      var card = function (c) {
        var on = it.selectedCandidateId === c.id, rec = it.recommended && it.recommended.id === c.id;
        return '<div class="cand' + (on ? ' on' : '') + '"><div class="cand-head"><strong>' + esc(c.id) + '안 ' + esc(c.label) + '</strong>' + (rec ? '<span class="rec">추천</span>' : '') +
          '<button type="button" data-act="choose" data-path="' + path + '" data-c="' + esc(c.id) + '"' + (on && !it.isCustomEdited ? ' disabled' : '') + '>' + (on ? (it.isCustomEdited ? '원래 안으로' : '선택됨') : '이 안 선택') + '</button></div>' +
          c.lines.map(function (l) { return '<button type="button" class="cand-line say" data-tts="' + esc(l.en) + '">' + esc(l.en) + '</button><span class="kr">' + esc(l.ko) + '</span>'; }).join('') +
          (rec && it.recommended.reasonKo ? '<p class="reason">' + esc(it.recommended.reasonKo) + '</p>' : '') + '</div>';
      };
      // 다시 쓰기 전의 안(old)은 지우지 않고 접어 두어, 언제든 비교하거나 다시 고를 수 있게 한다.
      var before = it.candidates.filter(function (c) { return c.old; });
      h += '<div class="cands">' + it.candidates.filter(function (c) { return !c.old; }).map(card).join('') + '</div>';
      if (before.length) h += '<details class="dir before"><summary>이전 안 ' + before.length + '개와 비교' + (before.some(function (c) { return c.id === it.selectedCandidateId; }) ? ' (지금 ' + esc(it.selectedCandidateId) + '안 사용 중)' : '') + '</summary><div class="cands">' + before.map(card).join('') + '</div></details>';
    }
    h += requestBox(v, it, path);
    h += '<div class="ans-head"><span>촬영에 쓸 답변' + (it.isCustomEdited ? ' · 직접 수정함' : '') + '</span></div>';
    h += it.answers.map(function (a, i) {
      var p = path + '.answers.' + i;
      return '<div class="ans-edit"><div class="fields">' + (v.answerLang === 'ko' ? '' : '<textarea rows="1" class="en" data-path="' + p + '.en" placeholder="영어 문장" aria-label="영어 문장">' + esc(a.en) + '</textarea>') +
        '<textarea rows="1" data-path="' + p + '.ko" placeholder="한국어 문장" aria-label="한국어 문장">' + esc(a.ko) + '</textarea></div><div class="side">' +
        (v.answerLang === 'ko' ? '' : '<button type="button" data-act="hear" data-path="' + p + '" aria-label="듣기">▶</button>') + '<button type="button" data-act="del" data-path="' + path + '" data-i="' + i + '" aria-label="문장 삭제">✕</button></div></div>';
    }).join('');
    h += '<button type="button" class="ghost" data-act="add" data-path="' + path + '">+ 문장 추가</button><p class="issues" data-issues="' + path + '">' + esc(issues.join(' · ')) + '</p>';
    return h + '</details>';
  }
  // '확인할 것만'에 나오는 질문: 원장님 확인이 남았거나, 새 안·요청이 있거나, 답변에 빠진 곳이 있는 것
  function needsLook(v, it) { return !!(it.check && !it.check.done) || !!(it.request && it.request.state !== 'seen') || !!answerIssues(v, it).length; }
  function reviewVideo(v) {
    if (old) return '<p class="empty">이전 버전은 보기만 할 수 있습니다. 되돌리면 수정할 수 있습니다.</p>';
    var i = st.data.videos.indexOf(v), root = 'videos.' + i;
    function group(name, key) { return block(name, v[key].map(function (l) { return koField(root + '.' + key + '.' + v[key].indexOf(l) + (l.src === 'ko' ? '.en' : '.ko'), l, name); }).join('')); }
    var qs = v.sections.map(function (s, si) {
      return (v.sections.length > 1 ? '<h3 class="sect">' + esc(s.sectionTitle) + '</h3><textarea rows="1" data-path="' + root + '.sections.' + si + '.sectionTitleKo" placeholder="섹션 번역" aria-label="섹션 번역">' + esc(s.sectionTitleKo) + '</textarea>' : '') +
        s.items.map(function (it, k) { return ui.only && !needsLook(v, it) ? '' : reviewItem(v, it, root + '.sections.' + si + '.items.' + k); }).join('');
    }).join('');
    var all = items(v), look = all.filter(needsLook.bind(null, v)).length;
    if (all.length) qs = '<div class="opts tools"><button type="button" class="opt' + (ui.only ? '' : ' on') + '" data-act="only" data-v="0">전체 ' + all.length + '</button><button type="button" class="opt' + (ui.only ? ' on' : '') + '" data-act="only" data-v="1">확인할 것만 ' + look + '</button><button type="button" data-act="foldall" data-v="1">모두 펼치기</button><button type="button" data-act="foldall" data-v="0">모두 접기</button></div>' + (ui.only && !look ? '<p class="empty">확인이 필요한 질문이 없습니다.</p>' : '') + qs;
    // 신메디컬이 준 제목·촬영방향은 고정하고, 붙인 영어만 고칠 수 있게 한다.
    function enField(ko, key, label) { return ko ? '<div class="edit-pair"><p class="en-fixed">' + esc(ko) + '</p><textarea rows="1" data-path="' + root + '.' + key + '" placeholder="영어 번역" aria-label="' + label + ' 영어">' + esc(key.split('.').reduce(function (o, k) { return o ? o[k] : ''; }, v)) + '</textarea></div>' : ''; }
    var gap = H.importer.missing(v);
    var extra = '<div class="block"><details class="dir"><summary>제목·촬영방향 영어 고치기</summary>' + enField(v.titleKo, 'titleEn', '제목') + enField(v.typeLabel, 'typeEn', '영상유형') + v.directionsKo.map(function (d, k) { return enField(d, 'directionsEn.' + k, '촬영방향'); }).join('') + '</details></div>';
    return requestList() + '<section class="content">' + secHead(v) + '<div class="sec-body">' + (gap.length ? '<p class="issues gap">한쪽 언어가 없는 칸 ' + gap.length + '개: ' + esc(gap.slice(0, 6).map(function (g) { return g.label; }).join(', ')) + (gap.length > 6 ? ' 외' : '') + '</p>' : '') + direction(v) + extra +
      (needsAnswers(v) ? block('답변 언어', '<div class="opts"><button type="button" class="opt' + (v.answerLang === 'en' ? ' on' : '') + '" data-act="lang" data-l="en">영어로 답변</button><button type="button" class="opt' + (v.answerLang === 'ko' ? ' on' : '') + '" data-act="lang" data-l="ko">한국어로만 답변</button></div>') : '') +
      group('훅', 'hook') + group('소개', 'intro') + block(v.hasDialogue ? '질문' : v.sections.length ? '화면 자막' : '소리·대사', qs + noteLines(v)) + group('마무리', 'closing') +
      (v.hasDialogue ? '' : block('촬영 안내', '<textarea rows="1" data-path="' + root + '.summaryKo" placeholder="어떤 영상인가요" aria-label="어떤 영상인가요">' + esc(v.summaryKo) + '</textarea><textarea rows="1" data-path="' + root + '.summaryEn" placeholder="어떤 영상인가요 (영어)" aria-label="어떤 영상인가요 영어">' + esc(v.summaryEn) + '</textarea><textarea rows="1" data-path="' + root + '.prepKo" placeholder="준비물" aria-label="준비물">' + esc(v.prepKo) + '</textarea><textarea rows="1" data-path="' + root + '.prepEn" placeholder="준비물 (영어)" aria-label="준비물 영어">' + esc(v.prepEn) + '</textarea>')) +
      block('예시 영상 링크', '<textarea rows="1" data-path="' + root + '.referenceUrl" placeholder="https://" aria-label="예시 영상 링크">' + esc(v.referenceUrl) + '</textarea>') +
      block('참고', '<textarea rows="1" data-path="' + root + '.notesKo" placeholder="참고 사항" aria-label="참고">' + esc(v.notesKo) + '</textarea><textarea rows="1" data-path="' + root + '.notesEn" placeholder="참고 사항 (영어)" aria-label="참고 영어">' + esc(v.notesEn) + '</textarea>') +
      '<div class="block approve">' + (v.status === 'approved' ? '<p class="hint">원장님이 승인한 대본입니다.</p><button type="button" data-act="unapprove">승인 취소</button>' : (openChecks(v).length ? '<p class="issues">원장님이 확인할 질문이 ' + openChecks(v).length + '개 남았습니다: ' + openChecks(v).map(function (it) { return 'Q' + it.qNo; }).join(', ') + '</p>' : '') + (v.status === 'staff' ? '<p class="hint">담당자 확인이 끝나 원장님 검수를 기다리고 있습니다.</p>' : '<button type="button" data-act="staff">담당자 확인 완료 (원장님 검수로 넘기기)</button>') + '<button type="button" class="primary" data-act="approve">원장님 검수 완료 · 승인</button>') + '</div></div></section>';
  }

  /* ---------- 프롬프터 화면 ---------- */
  function prompterView() {
    var share = H.prompter.canShare(), on = data().videos.filter(function (v) { return ui.picked[v.id] && H.prompter.needed(v); });
    var rows = data().videos.map(function (v) {
      if (!H.prompter.needed(v)) return '<div class="prow off"><span class="id">' + esc(v.id) + '</span><span class="ttl">' + two(v.titleKo, v.titleEn) + '<small>말하는 대사가 없어 파일이 필요 없습니다.</small></span><div class="row"><button type="button" data-act="guide" data-id="' + esc(v.id) + '">촬영 안내</button>' + refLink(v, '예시 영상') + '</div></div>';
      return '<div class="prow"><label><input type="checkbox" data-pick="' + esc(v.id) + '"' + (ui.picked[v.id] ? ' checked' : '') + '><span class="id">' + esc(v.id) + '</span><span class="ttl">' + two(v.titleKo, v.titleEn) + '</span></label>' + badge(v).replace('id="statusBadge" ', '') +
        '<div class="row"><button type="button" class="primary" data-act="txt" data-ids="' + esc(v.id) + '">내려받기</button>' + (share ? '<button type="button" data-act="share" data-ids="' + esc(v.id) + '">공유</button>' : '') +
        '<button type="button" data-act="copytxt" data-ids="' + esc(v.id) + '">복사</button><button type="button" data-act="preview" data-ids="' + esc(v.id) + '">' + (ui.preview === v.id ? '닫기' : '미리보기') + '</button></div>' +
        (ui.preview === v.id ? '<pre>' + esc(H.prompter.text([v])) + '</pre>' : '') + '</div>';
    }).join('');
    var ids = on.map(function (v) { return v.id; }).join(',');
    var width = H.prompter.mode();
    return '<div class="card"><h2>프롬프터용 .txt</h2><div class="opts"><button type="button" class="opt' + (width === 'phone' ? ' on' : '') + '" data-act="width" data-w="phone">휴대폰용 짧은 줄</button><button type="button" class="opt' + (width === 'wide' ? ' on' : '') + '" data-act="width" data-w="wide">넓은 화면용 긴 줄</button></div><p class="hint">복사를 눌러 Desview 앱의 새 대본에 붙여 넣거나, 내려받은 파일을 앱에서 불러오세요. 휴대폰용은 갤럭시 S25 엣지를 세로로 볼 때에 맞춰 호흡 단위로 줄을 나눕니다. 줄이 앱에서 또 접히면 글자 크기를 조금 줄여 주세요. 승인 전 대본은 파일 이름에 "초안"이 붙습니다.</p>' + rows +
      '<div class="merge"><strong>' + (on.length ? on.length + '편 선택' : '여러 편을 한 파일로 합치려면 왼쪽에서 선택하세요.') + '</strong>' + (on.length ? '<div class="row"><button type="button" class="primary" data-act="txt" data-ids="' + esc(ids) + '">합본 내려받기</button>' + (share ? '<button type="button" data-act="share" data-ids="' + esc(ids) + '">합본 공유</button>' : '') + '</div>' : '') + '</div></div>';
  }

  /* ---------- 관리 화면 ---------- */
  // 이미 있는 달의 엑셀을 다시 고르면 달라진 원문만 보여 준다(update.js).
  function planView() {
    var p = ui.plan;
    if (!p || p.month !== st.month) return '';
    return '<div class="plan"><strong>' + esc(monthLabel(p.month)) + ': 바뀐 곳 ' + p.changes.length + '개</strong>' + p.changes.map(function (c, i) {
      return '<label class="change"><input type="checkbox" data-change="' + i + '"' + (p.off[i] ? '' : ' checked') + '><span><b>' + esc(c.id) + ' ' + esc(c.label) + '</b><span class="was">' + esc(c.from) + '</span><span class="new">' + esc(c.to) + '</span>' + (c.note ? '<small>' + esc(c.note) + '</small>' : '') + '</span></label>';
    }).join('') + (p.gone.length ? '<p class="hint">새 엑셀에 없는 영상: ' + esc(p.gone.join(', ')) + '. 지우지 않고 그대로 두었습니다.</p>' : '') +
      (p.changes.length ? '<p class="hint">고른 것만 바뀝니다. 원문이 그대로인 번역과 답변은 남고, 원문이 바뀐 곳은 번역을 비워 다시 채우게 합니다.</p><div class="row"><button type="button" class="primary" data-act="planapply">고른 것 반영</button><button type="button" data-act="planclose">닫기</button></div>' : '<p class="hint">새로 반영할 내용이 없습니다.</p><button type="button" data-act="planclose">닫기</button>') + '</div>';
  }
  function needText(v) {
    var n = H.claude.count(v), t = [n.items ? '답변 ' + n.items + '개' : '', n.gaps ? '빈칸 ' + n.gaps + '개' : ''].filter(Boolean).join(', ');
    return t ? '<small class="todo">' + t + ' 필요</small>' : '<small>채워짐</small>';
  }
  function pickEmpty() { ui.ai = {}; st.data.videos.forEach(function (v) { var n = H.claude.count(v); if (n.items || n.gaps) ui.ai[v.id] = true; }); }
  function makeView() {
    if (ui.making) return '<div class="req"><strong>만드는 중… ' + ui.making.done + ' / ' + ui.making.total + '</strong><p>다 될 때까지 이 창을 닫지 마세요. 받은 것부터 차례로 대본에 들어갑니다.</p></div>';
    return H.claude.key() ? '<div class="row"><button type="button" class="primary" data-act="make">고른 영상 바로 만들기</button></div><p class="hint">비어 있는 번역과 답변만 만들고, 이미 있는 내용은 바꾸지 않습니다. 한 달치에 몇 분 걸리고 API 크레딧을 씁니다.</p>' : '<p class="hint">아래 5번에서 Claude 키를 연결하면 복사하지 않고 바로 만들 수 있습니다.</p>';
  }
  function manageView() {
    var talk = st.data.videos.filter(function (v) { return v.sections.length || v.hook.length || !v.hasDialogue; });
    var h = '<div class="card"><h2>1. 엑셀 가져오기</h2><p class="hint">신메디컬에서 받은 .xlsx를 고르면 월 탭을 찾아 초안을 만듭니다.</p><input type="file" id="xlsx" accept=".xlsx" aria-label="엑셀 파일">';
    if (ui.sheets) h += '<div class="row wrap">' + ui.sheets.map(function (s, i) { return '<button type="button" data-act="sheet" data-i="' + i + '">' + esc(monthLabel(H.importer.monthOf(s))) + ' 가져오기</button>'; }).join('') + '</div>';
    h += planView();
    if (ui.log) h += '<ul class="log">' + ui.log.map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('') + '</ul>';
    h += '</div><div class="card"><h2>2. AI로 번역과 답변 3안 받기</h2>' +
      (talk.length ? '<div class="picklist">' + talk.map(function (v) { return '<label><input type="checkbox" data-ai="' + esc(v.id) + '"' + (ui.ai && ui.ai[v.id] ? ' checked' : '') + '> ' + '<span>' + esc(v.id) + ' ' + esc(name(v)) + needText(v) + '</span></label>'; }).join('') + '</div>' + makeView() + '<details class="dir" data-fold="copyai"' + (ui.fold.copyai || !H.claude.key() ? ' open' : '') + '><summary>복사해서 다른 AI에 맡기기</summary><p class="hint">프롬프트를 복사해 ChatGPT, 제미나이, Claude 중 편한 곳에 붙여 넣고, 받은 답변 전체를 아래 칸에 붙여 넣으세요. 롱폼은 한 편씩 받는 편이 안전합니다.</p><div class="row"><button type="button" data-act="prompt">프롬프트 복사</button></div>' +
      '<textarea id="aiText" rows="5" placeholder="AI가 준 답변을 여기에 붙여 넣기" aria-label="AI 답변"></textarea><div class="row"><button type="button" data-act="applyai">대본에 넣기</button></div></details>' : '<p class="empty">이 달에는 번역하거나 답변할 영상이 없습니다.</p>');
    if (ui.aiLog) h += '<ul class="log">' + ui.aiLog.map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('') + '</ul>';
    h += '</div><div class="card"><h2>3. 이전 버전</h2><p class="hint">저장할 때마다 남은 기록입니다. 예전 대본을 열어 보고 그대로 연습하거나 되돌릴 수 있습니다.</p>';
    if (!ui.history) h += '<button type="button" data-act="history">기록 불러오기</button>';
    else if (!ui.history.length) h += '<p class="empty">아직 저장 기록이 없습니다.</p>';
    else h += '<ul class="hist">' + ui.history.map(function (c, i) { return '<li><span>' + esc(new Date(c.date).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' })) + '<small>' + esc(c.message) + '</small></span><button type="button" data-act="version" data-i="' + i + '">' + (i ? '열기' : '최신') + '</button></li>'; }).join('') + '</ul>';
    // 이름·만료일(90일)·권한을 미리 채운 주소라, 사용자는 저장소만 고르면 된다.
    var url = 'https://github.com/settings/personal-access-tokens/new?name=haru-script-hub&expires_in=90&contents=write';
    h += '</div><div class="card"><h2>4. 저장 연결</h2>' + (S.token() ? '<p>이 기기는 저장할 수 있게 연결되어 있습니다.</p><div class="row"><button type="button" data-act="forget">연결 해제</button></div>' :
      '<p class="hint">대본을 고쳐 저장할 기기에서만 한 번 하면 됩니다. 보기, 듣기, 내려받기는 연결 없이 됩니다.</p><ol class="steps"><li><a href="' + url + '" target="_blank" rel="noopener noreferrer">GitHub 토큰 만들기</a>를 엽니다.</li><li>Repository access에서 Only select repositories를 고르고 <b>' + esc(S.repo.split('/')[1]) + '</b>만 선택합니다.</li><li>Permissions에 Contents가 <b>Read and write</b>인지 확인합니다. 다른 권한은 주지 않습니다.</li><li>맨 아래 <b>Generate token</b>을 누릅니다. 만료일은 90일로 채워져 있고, 지나면 새로 만들면 됩니다.</li><li>만들어진 토큰을 아래에 붙여 넣습니다.</li></ol>' +
      '<input type="password" id="token" autocomplete="off" placeholder="github_pat_…" aria-label="GitHub 토큰"><div class="row"><button type="button" class="primary" data-act="token">연결</button></div><p class="hint">토큰은 이 브라우저에만 저장됩니다. 메신저나 대본 안에 붙여 넣지 말고, 여럿이 쓰는 PC에서는 연결하지 마세요. 기기를 잃어버리면 <a href="https://github.com/settings/personal-access-tokens" target="_blank" rel="noopener noreferrer">토큰 목록</a>에서 바로 삭제하면 됩니다.</p>') + '</div>';
    h += '<div class="card"><h2>5. Claude 바로 연결 (선택)</h2>' + (H.claude.key() ? '<p>이 기기에서는 "다시 써 줘"와 "원장님 말로 바꾸기"를 누르면 바로 새 안이 나옵니다.</p><div class="row"><button type="button" data-act="cforget">연결 해제</button></div>' :
      '<p class="hint">키를 넣지 않아도 됩니다. 요청을 저장해 두면 채팅에서 Claude가 반영합니다. 키를 넣은 기기에서는 기다리지 않고 바로 새 안을 받습니다. Max, Ultra, Team 구독에 매달 포함된 API 크레딧이 있으면 거기서 먼저 쓰입니다.</p><ol class="steps"><li>구독에 포함된 API 크레딧을 쓰려면 claude.ai의 설정 → 결제에서 API 크레딧을 받을 Console 조직을 먼저 연결합니다.</li><li>같은 조직의 <a href="https://platform.claude.com/settings/workspaces" target="_blank" rel="noopener noreferrer">Console 워크스페이스</a>에서 이 앱 전용 워크스페이스를 만들고, Spend limits에서 월 한도를 낮게(예: 20달러) 정합니다.</li><li><a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener noreferrer">API 키</a> 화면에서 그 워크스페이스를 고르고 Create key를 누릅니다. 범위(Scope)를 물으면 그 워크스페이스 하나만 고르고, 만료일도 정해 두면 더 안전합니다.</li><li>만들어진 키를 아래에 붙여 넣습니다.</li></ol><input type="password" id="ckey" autocomplete="off" placeholder="sk-ant-…" aria-label="Claude API 키"><div class="row"><button type="button" class="primary" data-act="ckey">연결</button></div><p class="hint">키는 이 브라우저에만 저장되고 Anthropic에만 보냅니다. 채팅이나 대본에 붙여 넣지 말고, 여럿이 쓰는 PC에서는 연결하지 마세요. 잃어버린 기기의 키는 Console에서 바로 삭제하세요.</p>') + '</div>';
    h += '<div class="card"><h2>6. 갤럭시에서 남성 음성으로 바꾸기</h2><p class="hint">안드로이드 Chrome은 목소리를 직접 고를 수 없고 휴대폰 설정을 따릅니다. 메뉴 이름은 기종과 버전에 따라 조금 다를 수 있습니다.</p><ol class="steps"><li>휴대폰 설정에서 "TTS" 또는 "글자 읽어주기"를 검색합니다.</li><li>기본 엔진을 Google 음성 인식 및 합성으로 고릅니다.</li><li>엔진 옆 톱니바퀴에서 음성 데이터 설치 → English (United States)를 고릅니다.</li><li>Voice 1, 2, 3…을 들어 보고 남성 목소리를 선택합니다.</li><li>브라우저를 완전히 닫았다가 다시 엽니다.</li></ol></div>';
    h += '<div class="card"><h2>7. 파일로 보관</h2><div class="row"><button type="button" data-act="json">이 달 JSON 내려받기</button></div></div>';
    return h;
  }

  /* ---------- 그리기 ---------- */
  function renderChips() {
    var show = ui.view === 'practice' || ui.view === 'review';
    $('chips').hidden = !show;
    if (!show) return;
    $('chips').innerHTML = data().videos.map(function (v) {
      return '<button type="button" data-vid="' + esc(v.id) + '" class="' + (v.id === ui.vid ? 'on' : '') + (v.status === 'approved' ? ' ok' : openChecks(v).length ? ' todo' : '') + '" title="' + esc(name(v)) + '">' + esc(v.id) + (v.status === 'approved' ? ' ✓' : '') + '</button>';
    }).join('');
  }
  function renderSave() {
    var ch = st ? S.changed(st) : [];
    $('savebar').hidden = !ch.length || !!old;
    $('saveText').textContent = ch.join(', ') + ' 저장 안 됨';
    document.body.classList.toggle('has-save', !$('savebar').hidden);
  }
  function renderNotice() {
    $('notice').innerHTML = old ? '<div class="old"><strong>' + esc(new Date(old.date).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' })) + ' 버전을 보는 중</strong><div class="row"><button type="button" data-act="restore1">' + esc(ui.vid) + '만 되돌리기</button><button type="button" data-act="restoreall">전체 되돌리기</button><button type="button" data-act="closeold">최신으로</button></div></div>' :
      ui.stale ? '<div class="old"><strong>다른 기기에서 저장한 내용이 있습니다.</strong><p>불러와도 이 기기에서 고친 내용은 그대로 남습니다.</p><div class="row"><button type="button" class="primary" data-act="reload">불러오기</button></div></div>' :
      st && !st.live && !st.isNew ? '<div class="old"><strong>최신본을 확인하지 못했습니다.</strong><p>이 기기에서 볼 수 있는 ' + esc(st.data.updatedAt) + ' 저장본입니다. 인터넷이 연결되면 다시 확인합니다.</p></div>' : '';
  }
  // 내용 길이에 맞춰 입력칸 높이를 늘린다. 휴대폰에서 칸 안쪽 스크롤은 쓰기 어렵다.
  function grow(t) { t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; }

  function render(keepScroll) {
    var y = root.scrollY;
    H.tts.stop();
    if (!video(ui.vid)) ui.vid = data().videos.length ? data().videos[0].id : null;
    document.querySelectorAll('#tabs button').forEach(function (b) { b.classList.toggle('on', b.dataset.view === ui.view); });
    renderChips(); renderSave(); renderNotice();
    var v = video(ui.vid), m = $('main');
    if (ui.view === 'manage') m.innerHTML = manageView();
    else if (!v) m.innerHTML = '<p class="empty">이 달에는 아직 영상이 없습니다. 관리 탭에서 엑셀을 가져와 주세요.</p>';
    else if (ui.view === 'practice') m.innerHTML = practiceVideo(v);
    else if (ui.view === 'review') m.innerHTML = reviewVideo(v);
    else m.innerHTML = prompterView();
    m.querySelectorAll('textarea[data-path]').forEach(grow);
    // 들을 문장이 없는 영상(트렌드)에서는 음성 조절을 숨겨 촬영 안내가 바로 보이게 한다.
    $('audio').hidden = ui.view !== 'practice' || !m.querySelector('button.say');
    // 지금 보는 영상 주소를 남겨, 링크를 보내면 상대도 같은 화면이 열린다.
    history.replaceState(null, '', '#' + [st.month, ui.view, ui.vid].filter(Boolean).join('/'));
    root.scrollTo(0, keepScroll ? y : 0);
  }

  function fillMonths(list) {
    // 저장 전인 새 달도 목록에 보여야 창을 닫았다 열었을 때 이어서 할 수 있다.
    S.draftMonths().concat(st ? [st.month] : []).forEach(function (m) { if (list.indexOf(m) < 0) list.unshift(m); });
    $('month').innerHTML = list.map(function (m) { return '<option value="' + esc(m) + '">' + esc(monthLabel(m)) + '</option>'; }).join('');
  }
  function openMonth(m, vid, quiet) {
    return S.open(m).then(function (s) {
      st = s; old = null; ui.vid = vid || null; ui.picked = {}; ui.history = null; ui.preview = null; ui.req = {}; ui.stale = false;
      if (!quiet) { ui.aiLog = null; ui.plan = null; pickEmpty(); }
      $('month').value = m;
      render();
      if (!quiet && S.changed(st).length) H.toast('저장하지 않은 수정을 이어서 불러왔습니다.');
    });
  }

  /* ---------- 동작 ---------- */
  function at(path) { return path.split('.').reduce(function (o, k) { return o[k]; }, st.data); }
  function pickVideos(ids) { return ids.split(',').map(video); }
  function fail(e) { H.toast(e.message || String(e)); }

  var actions = {
    width: function (b) { H.prompter.setMode(b.dataset.w); render(true); },
    guide: function (b) { ui.view = 'practice'; ui.vid = b.dataset.id; render(); },
    badge: function (b) { var it = at(b.dataset.path), v = video(ui.vid), o = v.badgeOptions[+b.dataset.i]; it.badge = it.badge && it.badge.en === o.en ? null : plain(o); touch(v); render(true); },
    choose: function (b) {
      var it = at(b.dataset.path), v = video(ui.vid), c = it.candidates.find(function (x) { return x.id === b.dataset.c; });
      (it.isCustomEdited && it.answers.length ? ask('직접 고친 답변이 ' + c.id + '안으로 바뀝니다. 계속할까요?', '바꾸기') : Promise.resolve(true)).then(function (ok) {
        if (!ok) return;
        it.answers = plain(c.lines); it.selectedCandidateId = c.id; it.isCustomEdited = false;
        if (c.badge) it.badge = plain(c.badge);
        touch(v); render(true);
      });
    },
    reqopen: function (b) { var q = at(b.dataset.path).request, keep = q && q.state === 'new' && q.kind === b.dataset.k ? q : {}; ui.req[b.dataset.path] = { kind: b.dataset.k, reasons: (keep.reasons || []).slice(), memo: keep.memo || '', say: keep.say || '' }; render(true); },
    reqclose: function (b) { delete ui.req[b.dataset.path]; render(true); },
    reason: function (b) { var l = ui.req[b.dataset.path].reasons, t = REASONS[+b.dataset.i], i = l.indexOf(t); if (i < 0) l.push(t); else l.splice(i, 1); render(true); },
    reqadd: function (b) {
      var q = readRequest(b.dataset.path);
      if (!q) return;
      at(b.dataset.path).request = q; delete ui.req[b.dataset.path];
      touch(video(ui.vid)); render(true); H.toast('요청을 담았습니다. 다 담은 뒤 저장을 눌러 주세요.');
    },
    reqnow: function (b) {
      var path = b.dataset.path, it = at(path), v = video(ui.vid), q = ui.req[path] ? readRequest(path) : it.request;
      if (!q) return;
      var from = st, vid = v.id, k = busyKey(st.month, v, it);
      ui.busy[k] = true; render(true);
      H.claude.rewrite(v, it, q).then(function (r) {
        // 기다리는 동안 저장하거나 다른 달로 옮겼을 수 있어, 도착한 시점의 대본에서 질문을 다시 찾는다.
        var to = st.month === from.month ? st : from, tv = to.data.videos.find(function (x) { return x.id === vid; }), ti = tv && items(tv).find(function (x) { return x.qNo === it.qNo; });
        if (!ti) throw new Error('질문이 바뀌어 새 안을 넣지 못했습니다.');
        H.rewrite.add(ti, q, r, tv.badgeOptions);
        S.saveDraft(to); if (to === st) { delete ui.req[path]; ui.fold[vid + '-q' + it.qNo] = true; }
        H.toast(vid + ' Q' + it.qNo + '에 새 안을 추가했습니다. 고른 뒤 저장해 주세요.');
      }).catch(fail).finally(function () {
        delete ui.busy[k];
        // 다른 칸에 글을 쓰는 중이면 화면을 다시 그리지 않는다. 커서가 사라지기 때문이다. 입력을 마치면 그린다.
        var a = document.activeElement;
        if (a && a.tagName === 'TEXTAREA') a.addEventListener('blur', function () { setTimeout(function () { render(true); }, 200); }, { once: true });
        else render(true);
      });
    },
    ckey: function () {
      var k = $('ckey').value.trim();
      if (!k) return;
      // 관리자 키(sk-ant-admin)나 구독 로그인 값은 권한이 훨씬 커서 받지 않는다.
      if (!/^sk-ant-(?!admin|oat|ort)[\w-]{16,}$/.test(k)) { H.toast('Console에서 만든 일반 API 키만 쓸 수 있습니다. 관리자(Admin) 키는 넣지 마세요.'); return; }
      H.claude.setKey(k);
      H.claude.check().then(function () { render(true); H.toast('연결했습니다. 이제 "다시 써 줘"에서 바로 새 안을 받을 수 있습니다.'); }).catch(function (e) { H.claude.setKey(''); fail(e); });
    },
    cforget: function () { H.claude.setKey(''); render(true); H.toast('이 기기에서 Claude 키를 지웠습니다.'); },
    reqcancel: function (b) { delete at(b.dataset.path).request; touch(video(ui.vid), true); render(true); },
    reqseen: function (b) { at(b.dataset.path).request.state = 'seen'; touch(video(ui.vid), true); render(true); },
    reqcopy: function () { copyText('[' + st.month + ' 수정 요청]\n' + requests('new').map(function (x) { return x.v.id + ' Q' + x.it.qNo + ': ' + reqText(x.it.request); }).join('\n')); },
    jump: function (b) { ui.vid = b.dataset.id; ui.fold[b.dataset.id + '-q' + b.dataset.q] = true; ui.only = false; render(); var t = $(b.dataset.id + '-q' + b.dataset.q); if (t) t.scrollIntoView(); },
    add: function (b) { var it = at(b.dataset.path); it.answers.push({ en: '', ko: '' }); it.isCustomEdited = true; touch(video(ui.vid)); render(true); },
    del: function (b) { var it = at(b.dataset.path); it.answers.splice(+b.dataset.i, 1); it.isCustomEdited = true; touch(video(ui.vid)); render(true); },
    hear: function (b) { b.setAttribute('data-tts', at(b.dataset.path).en); if (b.classList.contains('playing')) H.tts.stop(); else H.tts.play([b]); },
    lang: function (b) { var v = video(ui.vid); if (v.answerLang === b.dataset.l) return; v.answerLang = b.dataset.l; touch(v); render(true); },
    approve: function () {
      var v = video(ui.vid), bad = needsAnswers(v) ? blockers(v) : [];
      if (bad.length) { H.toast('답변이 비어 있어 승인할 수 없습니다: ' + bad.join(', ')); return; }
      var wait = items(v).filter(function (it) { return it.request && it.request.state === 'new'; }).map(function (it) { return 'Q' + it.qNo; });
      if (wait.length) { H.toast('아직 반영되지 않은 수정 요청이 있습니다: ' + wait.join(', ') + '. 반영을 기다리거나 요청을 취소해 주세요.'); return; }
      var chk = openChecks(v).map(function (it) { return 'Q' + it.qNo; });
      if (chk.length) { H.toast('원장님이 확인할 질문이 남아 있어 승인할 수 없습니다: ' + chk.join(', ')); return; }
      v.status = 'approved'; touch(v, true); render(true); H.toast(v.id + ' 승인했습니다. 저장을 눌러야 다른 기기에도 보입니다.');
    },
    staff: function () { var v = video(ui.vid); v.status = 'staff'; touch(v, true); render(true); H.toast(v.id + '을 원장님 검수로 넘겼습니다. 저장을 눌러 주세요.'); },
    check: function (b) { var it = at(b.dataset.path), v = video(ui.vid); it.check.done = !it.check.done; touch(v, it.check.done); render(true); },
    only: function (b) { ui.only = b.dataset.v === '1'; render(true); },
    foldall: function (b) { var v = video(ui.vid), open = b.dataset.v === '1'; items(v).forEach(function (it) { ui.fold[v.id + '-q' + it.qNo] = open; }); render(true); },
    reload: function () { refresh(true); },
    unapprove: function () { var v = video(ui.vid); v.status = 'draft'; touch(v, true); render(true); },
    txt: function (b) { var vs = pickVideos(b.dataset.ids); H.prompter.download(H.prompter.fileName(st.month, vs), H.prompter.text(vs)); },
    share: function (b) { var vs = pickVideos(b.dataset.ids); H.prompter.share(H.prompter.fileName(st.month, vs), H.prompter.text(vs)).catch(function (e) { if (e.name !== 'AbortError') H.toast('공유하지 못했습니다. 내려받기를 써 주세요.'); }); },
    copytxt: function (b) { copyText(H.prompter.text(pickVideos(b.dataset.ids))); },
    preview: function (b) { ui.preview = ui.preview === b.dataset.ids ? null : b.dataset.ids; render(true); },
    json: function () { H.prompter.download(st.month + '.json', JSON.stringify(st.data, null, 2) + '\n', 'application/json'); },
    sheet: function (b) {
      var r; try { r = H.importer.parseSheet(ui.sheets[+b.dataset.i]); } catch (e) { fail(e); return; }
      var exists = Array.prototype.some.call($('month').options, function (o) { return o.value === r.data.month; });
      // 이미 답변을 채운 달을 엑셀로 덮어쓰면 작업이 사라지므로, 달라진 곳만 골라 반영하게 한다.
      if (exists) {
        (st.month === r.data.month ? Promise.resolve() : openMonth(r.data.month)).then(function () {
          var p = H.update.plan(st.data, r.data);
          ui.log = null; ui.plan = { month: st.month, fresh: r.data, changes: p.changes, gone: p.gone, off: {} }; ui.view = 'manage'; render(true);
          H.toast(p.changes.length ? '바뀐 곳 ' + p.changes.length + '개를 찾았습니다. 아래에서 확인해 주세요.' : '이미 가져온 내용과 같습니다.');
        }).catch(fail);
        return;
      }
      st = { month: r.data.month, data: r.data, base: {}, isNew: true }; old = null; ui.plan = null; ui.vid = null; pickEmpty(); ui.picked = {}; ui.history = null; ui.aiLog = null;
      ui.log = [monthLabel(st.month) + ' ' + r.data.videos.length + '편을 가져왔습니다. 아래 저장을 누르면 월 목록에 추가됩니다.'].concat(r.log);
      S.saveDraft(st); fillMonths(Array.prototype.map.call($('month').options, function (o) { return o.value; })); $('month').value = st.month; render(true);
    },
    planclose: function () { ui.plan = null; render(true); },
    planapply: function () {
      // 목록을 보는 동안 대본이 바뀌었을 수 있으니, 지금 대본과 다시 견줘 고른 것만 넣는다.
      var id = function (c) { return c.id + '|' + c.label + '|' + c.to; }, on = ui.plan.changes.filter(function (c, i) { return !ui.plan.off[i]; }).map(id);
      var now = H.update.plan(st.data, ui.plan.fresh).changes.filter(function (c) { return on.indexOf(id(c)) >= 0; });
      if (!now.length) { H.toast('반영할 곳을 골라 주세요.'); return; }
      H.update.apply(st.data, now);
      ui.plan = null; pickEmpty(); ui.log = ['바뀐 곳 ' + now.length + '개를 반영했습니다. 비워진 번역은 아래 2번에서 채우고, 확인한 뒤 저장해 주세요.'];
      S.saveDraft(st); render(true);
    },
    make: function () {
      var from = st, list = [], logs = [], failed = {};
      st.data.videos.forEach(function (v) { if (ui.ai[v.id]) H.claude.jobs(v).forEach(function (j) { list.push({ id: v.id, v: plain(v), j: j }); }); });
      if (!list.length) { H.toast('고른 영상에 새로 만들 것이 없습니다.'); return; }
      ui.making = { done: 0, total: list.length }; ui.busy.make = true; ui.aiLog = null; render(true);
      var stop = null;
      function next() {
        var t = list.shift();
        if (!t || stop) return Promise.resolve();
        return H.claude.draft(t.v, t.j).then(function (r) {
          var to = st.month === from.month ? st : from, copyData = plain(to.data);
          logs = logs.concat(H.importer.applyAi(copyData, { videos: [r] }, true).warnings);
          to.data = copyData; S.saveDraft(to);
        }).catch(function (e) { failed[t.id] = e.message; if (e.stop) stop = e; }).then(function () {
          ui.making.done++;
          if (ui.view === 'manage' && !/TEXTAREA|INPUT/.test((document.activeElement || {}).tagName || '')) render(true); else renderSave();
          return next();
        });
      }
      // 두 개씩만 함께 보낸다. 더 많이 보내면 새 계정의 분당 한도에 걸리기 쉽다.
      Promise.all([next(), next()]).then(function () {
        var bad = Object.keys(failed);
        ui.making = null; delete ui.busy.make;
        if (st.month === from.month) pickEmpty();
        ui.aiLog = [bad.length ? '일부를 만들지 못했습니다. 다시 누르면 빠진 것만 이어서 만듭니다.' : '모두 만들었습니다. 검수·수정 탭에서 확인하고 저장해 주세요.'].concat(bad.map(function (k) { return k + ': ' + failed[k]; }), logs);
        if (ui.view === 'manage') render(true); H.toast(ui.aiLog[0]);
      });
    },
    prompt: function () {
      var vs = st.data.videos.filter(function (v) { return ui.ai && ui.ai[v.id]; });
      if (!vs.length) { H.toast('먼저 영상을 골라 주세요.'); return; }
      copyText(H.importer.prompt(vs));
    },
    applyai: function () {
      var r, next = plain(st.data);
      try { r = H.importer.applyAi(next, H.importer.parseAi($('aiText').value)); } catch (e) { fail(e); return; }
      st.data = next;
      ui.aiLog = ['영상 ' + r.videos + '편, 질문 ' + r.items + '개를 넣었습니다. 검수·수정 탭에서 확인해 주세요.'].concat(r.warnings);
      S.saveDraft(st); render(true);
    },
    history: function (b) { b.disabled = true; S.history(st.month).then(function (l) { ui.history = l; render(true); }).catch(function (e) { b.disabled = false; fail(e); }); },
    version: function (b) {
      var c = ui.history[+b.dataset.i];
      S.version(st.month, c.sha).then(function (d) { old = { sha: c.sha, date: c.date, data: d }; ui.view = 'practice'; render(); }).catch(fail);
    },
    closeold: function () { old = null; render(); },
    // 되돌리기도 '수정'으로 다룬다. 저장해야 확정되고, 지금 버전은 기록에 그대로 남는다.
    restore1: function () { restore([video(ui.vid)]); },
    restoreall: function () { restore(old.data.videos); },
    token: function () {
      var t = $('token').value.trim();
      if (!t) return;
      // 예전 방식(ghp_) 토큰은 계정의 모든 저장소를 열 수 있어 받지 않는다. 한 저장소만 되는 토큰이면 새어도 피해가 작다.
      if (!/^github_pat_\w+$/.test(t)) { H.toast('github_pat_로 시작하는 토큰만 쓸 수 있습니다. 위 순서대로 새로 만들어 주세요.'); return; }
      S.setToken(t);
      S.check().then(function () { H.toast('연결했습니다. 쓰기 권한은 첫 저장 때 확인됩니다.'); render(true); }).catch(function (e) { S.setToken(''); fail(e); });
    },
    forget: function () { S.setToken(''); render(true); H.toast('이 기기에서 토큰을 지웠습니다.'); }
  };
  function readRequest(path) {
    var d = ui.req[path], say = d.kind === 'say', q = say ? { kind: 'say', say: d.say.trim(), state: 'new' } : { kind: 'rewrite', reasons: d.reasons, memo: d.memo.trim(), state: 'new' };
    if (say ? !q.say : !reqText(q)) { H.toast(say ? '하고 싶은 말을 적어 주세요.' : '이유를 고르거나 메모를 적어 주세요.'); return null; }
    if (PERSONAL.test(reqText(q))) { H.toast('전화번호나 주민등록번호처럼 보이는 숫자가 있습니다. 지운 뒤 담아 주세요.'); return null; }
    return q;
  }
  function restore(videos) {
    ask('지금 대본을 이 버전으로 바꿉니다. 저장하기 전에는 확정되지 않고, 현재 버전은 기록에 남습니다.', '되돌리기').then(function (ok) {
      if (!ok) return;
      videos.forEach(function (v) { var i = st.data.videos.findIndex(function (x) { return x.id === v.id; }); if (i >= 0) st.data.videos[i] = plain(v); else st.data.videos.push(plain(v)); });
      old = null; S.saveDraft(st); render(); H.toast('되돌렸습니다. 확인한 뒤 저장해 주세요.');
    });
  }

  /*
   * 다른 기기의 저장을 따라간다. 쓰던 글이 없으면 바로 바꾸고, 있으면 안내만 띄워 입력이 끊기지 않게 한다.
   * 토큰이 없으면 GitHub가 한 시간에 60번만 답해 주므로 확인 간격을 넓힌다.
   */
  var checked = 0, checking = false;
  function refresh(force) {
    var vid = ui.vid, view = ui.view, y = root.scrollY, before = JSON.stringify(st.data);
    return openMonth(st.month, vid, true).then(function () { ui.view = view; render(); root.scrollTo(0, y); if (force || before !== JSON.stringify(st.data)) H.toast('최신 대본을 불러왔습니다.'); }).catch(fail);
  }
  function follow(gap) {
    if (!st || old || checking || document.hidden || Date.now() - checked < gap || Object.keys(ui.busy).length || $('saveBtn').disabled) return;
    var asked = st; checking = true; checked = Date.now();
    S.isStale(st).then(function (yes) {
      if (!yes || st !== asked || old || $('saveBtn').disabled) return;
      var a = document.activeElement, writing = S.changed(st).length || Object.keys(ui.req).length || Object.keys(ui.busy).length || (a && /TEXTAREA|INPUT/.test(a.tagName)) || document.querySelector('.playing') || $('dialog').open || ($('aiText') && $('aiText').value);
      if (writing) { ui.stale = true; renderNotice(); } else return refresh();
    }).finally(function () { checking = false; });
  }
  setInterval(function () { follow(S.token() ? 30000 : 300000); }, 15000);
  document.addEventListener('visibilitychange', function () { follow(10000); });
  root.addEventListener('focus', function () { follow(10000); });
  root.addEventListener('online', function () { checked = 0; follow(0); });

  function save() {
    if (!S.token()) { ui.view = 'manage'; render(); H.toast('저장하려면 먼저 "저장 연결"을 해 주세요. 수정한 내용은 이 기기에 남아 있습니다.'); return; }
    var btn = $('saveBtn'), working = st; btn.disabled = true; btn.textContent = '저장 중…';
    S.save(working, function (ids) { return ask(ids.join(', ') + '을 다른 기기에서도 다르게 고쳤습니다. 이 부분을 내 내용으로 바꿀까요? 다른 곳의 수정은 그대로 합쳐지고, 상대가 저장한 내용은 이전 버전에 남습니다.', '내 내용으로'); })
      .then(function (ok) { if (ok) { ui.history = null; ui.stale = false; if (st === working) render(true); H.toast(ok.unapproved && ok.unapproved.length ? '저장했습니다. ' + ok.unapproved.join(', ') + '은 다른 기기의 수정이 합쳐져 승인이 풀렸습니다. 다시 확인해 주세요.' : '저장했습니다.'); } })
      .catch(fail).finally(function () { btn.disabled = false; btn.textContent = '저장'; renderSave(); });
  }

  /* ---------- 이벤트 ---------- */
  document.addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.view) { ui.view = b.dataset.view; render(); return; }
    if (b.dataset.vid) { ui.vid = b.dataset.vid; render(); return; }
    if (b.dataset.act) { actions[b.dataset.act](b); return; }
    if (b.classList.contains('say')) { if (b.classList.contains('playing')) H.tts.stop(); else H.tts.play([b]); return; }
    if (b.classList.contains('play-all')) {
      if (b.classList.contains('playing')) H.tts.stop();
      else H.tts.play(Array.prototype.slice.call($(b.dataset.scope).querySelectorAll('button.say')), b);
    }
  });
  document.addEventListener('input', function (e) {
    var t = e.target, path = t.dataset.path;
    if (!path || !st) return;
    if (t.dataset.req) { ui.req[path][t.dataset.req] = t.value; grow(t); return; }   // '요청 담기'를 눌러야 대본에 들어간다.
    // 예전 달 데이터에는 촬영방향 영어 칸이 없을 수 있어, 처음 적을 때 만든다.
    var made = /^(videos\.\d+)\.directionsEn\./.exec(path);
    if (made && !at(made[1]).directionsEn) at(made[1]).directionsEn = [];
    var parts = path.split('.'), key = parts.pop(), parent = at(parts.join('.')), i = path.indexOf('.answers.');
    parent[key] = t.value.replace(/\s*\n\s*/g, ' ');   // 한 칸은 한 문장이라 줄바꿈은 빈칸으로 바꾼다.
    if (i >= 0) {
      var ip = path.slice(0, i), it = at(ip), back = !it.isCustomEdited && document.querySelector('[data-act="choose"][data-path="' + ip + '"][data-c="' + it.selectedCandidateId + '"]');
      it.isCustomEdited = true;
      // 화면을 다시 그리면 입력하던 커서가 사라지므로, 원래 안으로 돌아가는 단추만 살린다.
      if (back) { back.disabled = false; back.textContent = '원래 안으로'; }
      document.querySelector('[data-issues="' + ip + '"]').textContent = answerIssues(video(ui.vid), it).join(' · ');
    }
    grow(t); touch(video(ui.vid));
  });
  // 접고 편 상태를 기억해, 단추를 누를 때마다 다시 접히지 않게 한다.
  document.addEventListener('toggle', function (e) { var k = e.target.dataset && e.target.dataset.fold; if (!k) return; ui.fold[k] = e.target.open; if (e.target.open) e.target.querySelectorAll('textarea').forEach(grow); }, true);
  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t.dataset.change) ui.plan.off[t.dataset.change] = !t.checked;
    else if (t.dataset.pick) { ui.picked[t.dataset.pick] = t.checked; render(true); }
    else if (t.dataset.ai) { ui.ai[t.dataset.ai] = t.checked; }
    else if (t.id === 'month') openMonth(t.value).catch(function (err) { fail(err); $('month').value = st.month; });
    else if (t.id === 'xlsx' && t.files[0]) {
      // 새 파일을 읽는 동안 앞 파일의 단추가 남아 있으면 옛 내용을 가져올 수 있어 먼저 지운다.
      ui.sheets = null; ui.plan = null; document.querySelectorAll('[data-act="sheet"]').forEach(function (b) { b.remove(); });
      H.importer.readFile(t.files[0]).then(function (s) { ui.sheets = s.reverse(); ui.log = s.length ? null : ['월 탭을 찾지 못했습니다.']; render(true); }).catch(fail);
    }
  });
  $('saveBtn').addEventListener('click', save);
  $('stopBtn').addEventListener('click', H.tts.stop);
  $('discardBtn').addEventListener('click', function () {
    ask('저장하지 않은 수정을 모두 버립니다. 되돌릴 수 없습니다.', '버리기').then(function (ok) {
      if (!ok) return;
      var isNew = st.isNew; S.dropDraft(st.month);
      if (isNew) location.replace(location.pathname); else openMonth(st.month, ui.vid).catch(fail);
    });
  });

  /* ---------- 시작 ---------- */
  H.tts.bindControls();
  // 인터넷이 끊겨도 열리게 화면 파일을 보관한다(sw.js). 지원하지 않는 브라우저에서는 그냥 넘어간다.
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () { /* 없어도 쓰는 데 지장 없다 */ });
  S.read('data/months.json').then(function (r) {
    fillMonths(r.data.slice());
    var h = location.hash.slice(1).split('/'), known = Array.prototype.some.call($('month').options, function (o) { return o.value === h[0]; });
    if (['practice', 'review', 'prompter', 'manage'].indexOf(h[1]) >= 0) ui.view = h[1];
    return openMonth(known ? h[0] : $('month').value, h[2]);
  }).catch(function (e) { $('main').innerHTML = '<p class="empty">' + esc(e.message) + '</p>'; });
})(window);
