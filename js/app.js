/*
 * app.js — 화면을 그리고 단추를 처리한다. 네 화면(연습 / 검수·수정 / 프롬프터 / 관리)이
 * 모두 같은 대본 데이터 하나(st.data)를 보므로, 한 곳에서 고치면 전부 같이 바뀐다.
 */
(function (root) {
  'use strict';
  var H = root.Haru, S = H.store, $ = function (id) { return document.getElementById(id); }, icon = H.ui.icon;
  var st = null;                       // 지금 연 달: { month, data, base, … }
  var old = null;                      // 이전 버전을 보는 중이면 { sha, date, data }
  var ui = { view: 'practice', vid: null, picked: {}, sheets: null, history: null, preview: null, month: null, req: {}, busy: {}, fold: {}, only: false, multi: false, cmp: false, stale: false, trans: true, pos: 0, edit: null, meta: false, aiText: '', plan: null, making: null };

  /* ---------- 공통 도구 ---------- */
  // 대본에 어떤 글자가 들어와도 태그로 해석되지 않게 모든 값을 거쳐 보낸다.
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function data() { return old ? old.data : st.data; }
  function video(id) { return data().videos.find(function (v) { return v.id === id; }); }
  function items(v) { return v.sections.reduce(function (a, s) { return a.concat(s.items); }, []); }
  function needsAnswers(v) { return v.hasDialogue && !v.freeAnswer; }
  function monthLabel(m) { var p = /^(\d{4})-(\d\d)$/.exec(m); return p ? p[1] + '년 ' + (+p[2]) + '월' : '샘플 (형식 확인용)'; }
  function plain(o) { return S.copy(o); }

  function ask(text, yes) {
    return new Promise(function (ok) {
      var d = $('dialog');
      $('dialogText').textContent = text; $('dialogYes').textContent = yes || '확인';
      d.returnValue = '';
      d.onclose = function () { if (spot) spot.t = performance.now(); ok(d.returnValue === 'yes'); };
      $('dialogYes').onclick = function () { d.close('yes'); };
      $('dialogNo').onclick = function () { d.close(''); };
      d.showModal();
    });
  }
  // 자동 복사가 막힌 브라우저에서는 글을 펼쳐 직접 복사하게 한다. 성공했을 때만 true를 돌려준다.
  function copyText(t, done) {
    return Promise.resolve().then(function () { return navigator.clipboard.writeText(t); }).then(function () { H.toast(done || '복사했습니다.'); return true; }, function () {
      H.ui.sheet('직접 복사', '<p>이 브라우저가 자동 복사를 허용하지 않았습니다. 아래 글을 길게 눌러 모두 복사해 주세요.</p><textarea id="manual" rows="9" readonly>' + esc(t) + '</textarea>');
      $('manual').select(); return false;
    });
  }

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

  /* ---------- 되돌리기 ----------
   * 채택·수정 적용·승인처럼 대본을 바꾸는 단추는 누르기 직전의 대본을 한 번 적어 둔다(snap).
   * 실제로 바뀌면(touch) 그 뒤에 뜨는 안내 글에 '되돌리기' 단추를 붙인다. 한 단계만 되돌린다.
   */
  var UNDO_TEXT = { check: '확인 표시를 바꿨습니다.', badge: '선택을 바꿨습니다.', lang: '답변 언어를 바꿨습니다.', unapprove: '승인을 취소했습니다.', reqadd: '수정 요청을 남겼습니다.', reqcancel: '수정 요청을 취소했습니다.', reqseen: '새 안을 확인했습니다.' };
  var UNDOABLE = { choose: 1, applyedit: 1, approve: 1, unapprove: 1, staff: 1, check: 1, badge: 1, lang: 1, reqadd: 1, reqcancel: 1, reqseen: 1 };
  var snap = null, undo = null, undoUntil = 0, rawToast = H.toast;
  function doUndo() {
    if (!undo || !st || st.month !== undo.month) return;
    st.data = JSON.parse(undo.json); ui.edit = undo.edit; keepEdit(); undo = null;
    S.saveDraft(st); render(true); rawToast('되돌렸습니다.');
  }
  H.toast = function (t, label, fn) {
    if (!label && undo && performance.now() < undoUntil) { undoUntil = 0; rawToast(t, '되돌리기', doUndo); } else rawToast(t, label, fn);
  };

  // 승인한 뒤에 내용을 고치면 다시 초안으로 돌린다. 승인한 대본과 촬영 대본이 달라지지 않게 하기 위해서다.
  function touch(v, keepStatus) {
    if (snap) { undo = snap; snap = null; undoUntil = performance.now() + 600; }
    if (!keepStatus && v.status === 'approved') { v.status = 'draft'; H.toast('내용이 바뀌어 승인이 풀렸습니다. 확인 후 다시 승인해 주세요.'); renderChips(); var b = $('statusBadge'); if (b) b.outerHTML = badge(v, 'statusBadge'); }
    if (!S.saveDraft(st)) H.toast('이 기기에 임시 저장하지 못했습니다. 바로 저장해 주세요.');
    renderSave();
  }

  /* ---------- 공통 조각 ---------- */
  function name(v) { return v.titleKo || v.titleEn; }
  // 한국어 아래에 영어를 붙인다. 한쪽만 있으면 있는 것만 보여 준다.
  function two(ko, en) { return esc(ko || en) + (ko && en && ko !== en ? '<span class="kr en">' + esc(en) + '</span>' : ''); }
  function badge(v, id) { return '<span' + (id ? ' id="' + id + '"' : '') + ' class="tag ' + (v.status === 'approved' ? 'green' : v.status === 'staff' ? 'blue' : 'amber') + '">' + (STATUS[v.status] || STATUS.draft) + '</span>'; }
  function hero(v) {
    var practice = ui.view === 'practice';
    return '<section class="hero">' + '<div class="heroTop"><button type="button" class="pick" data-act="videos" aria-label="' + esc(v.id) + ' 영상 바꾸기">' + esc(v.id) + ' ' + icon('down', 15) + '</button><span class="format">' + esc(v.typeLabel) + '</span>' + badge(v, 'statusBadge') + '</div>' +
      '<h1>' + esc(name(v)) + '</h1>' + (v.titleKo && v.titleEn && v.titleKo !== v.titleEn ? '<span class="en-title" lang="en">' + esc(v.titleEn) + '</span>' : '') +
      '<div class="heroBottom"><button type="button" data-act="directions">' + icon('video', 18) + ' 촬영 방향 ' + icon('chevron', 15) + '</button>' +
      (practice ? '<button type="button" data-act="translate" role="switch" aria-checked="' + ui.trans + '" aria-label="한국어 번역">한국어 번역 <i class="switch"></i></button>' : old ? '' : '<button type="button" data-act="meta">' + icon('edit', 16) + ' 번역·참고 수정</button>') + '</div></section>';
  }
  function pageHead(title, sub) { return '<div class="pagehead"><h1>' + title + '</h1><p>' + sub + '</p></div>'; }
  function segments(label, list) {
    return '<div class="segments" role="group" aria-label="' + label + '">' + list.map(function (x) { return '<button type="button" data-act="' + x.act + '" data-v="' + x.v + '" aria-pressed="' + !!x.on + '">' + x.html + '</button>'; }).join('') + '</div>';
  }
  function noteLines(v) {
    return (v.contentNote || []).map(function (n, i) { var ko = (v.contentNoteKo || [])[i]; return '<div class="cue"><b>촬영 안내</b>' + esc(n) + (ko ? '<span class="kr">' + esc(ko) + '</span>' : '') + '</div>'; }).join('');
  }
  // 예시 영상은 다른 회사 사이트라 화면 안에 넣지 않고 새 창(휴대폰에서는 해당 앱)으로 연다.
  function refLink(v, plainLink) {
    return /^https?:\/\//.test(v.referenceUrl || '') ? '<a' + (plainLink ? '' : ' class="btn"') + ' href="' + esc(v.referenceUrl) + '" target="_blank" rel="noopener noreferrer">예시 영상 ' + icon('arrow', 16) + '</a>' : '';
  }
  /*
   * 촬영 안내. 대본 없는 영상(트렌드·무언)에서는 본문이 되고, 대사가 있는 영상에서는 '촬영 방향' 시트에 나온다.
   * 시트의 촬영방향에서 번호 줄은 촬영 순서로, ※ 줄은 알아둘 점으로 나눈다.
   */
  function shootGuide(v) {
    var all = (v.directionsKo || []).map(function (d, i) { return { ko: d, en: (v.directionsEn || [])[i] || '' }; });
    function mark(d) { return /^※/.test(d.ko || d.en); }
    function bare(s) { return s.replace(/^(※|\d+[.)])\s*/, ''); }
    function part(title, html) { return html ? '<h3>' + title + '</h3>' + html : ''; }
    var notes = all.filter(mark), steps = all.filter(function (d) { return !mark(d); });
    return '<div class="guide">' + (refLink(v) || (v.hasDialogue ? '' : '<p class="muted">신메디컬 시트에 예시 영상 링크가 없습니다. 아래 촬영 순서를 따라 주세요.</p>')) +
      part('어떤 영상인가요', v.summaryKo || v.summaryEn ? '<p>' + two(v.summaryKo, v.summaryEn) + '</p>' : '') + part('준비물', v.prepKo || v.prepEn ? '<p>' + two(v.prepKo, v.prepEn) + '</p>' : '') +
      part('촬영 순서', steps.length ? '<ol>' + steps.map(function (d) { return '<li>' + two(bare(d.ko), bare(d.en)) + '</li>'; }).join('') + '</ol>' : '') +
      part('알아둘 점', notes.map(function (d) { return '<p>' + two(bare(d.ko), bare(d.en)) + '</p>'; }).join('')) +
      part('영상유형', '<p>' + two(v.typeLabel, v.typeEn) + '</p>') + '</div>';
  }
  // 문장 하나만 듣는 작은 단추(검수 후보, 화면 자막). 하단 재생기의 문장 수에는 들어가지 않는다.
  function audition(en) { return '<button type="button" class="audition say" data-tts="' + esc(en) + '">' + icon('play', 15) + '<span lang="en">' + esc(en) + '</span></button>'; }
  // 말하는 대사는 누를 수 있는 카드로, 촬영 동작과 화면 자막은 흐린 안내로 보여 준다.
  function sayLine(v, l) {
    var ko = l.en && l.ko ? '<span class="kr">' + esc(l.ko) + '</span>' : '';
    if (!l.en) return '<p class="ko-ans">' + esc(l.ko) + '</p>';
    if (l.kind === 'action' || l.kind === 'caption' || l.speak === false || !v.hasDialogue)
      return '<div class="cue">' + (l.kind === 'action' ? '<b>촬영 동작</b>' : l.kind === 'caption' ? '<b>화면 자막</b>' : '') + (l.kind === 'action' ? esc(l.en) : audition(l.en)) + ko + '</div>';
    return '<button type="button" class="say line" data-tts="' + esc(l.en) + '"><span class="playdot">' + icon('play', 17) + icon('wave', 19) + '</span><span><span class="en" lang="en">' + esc(l.en) + '</span>' + ko + '</span></button>';
  }

  /* ---------- 연습 화면 ---------- */
  function listenBtn(id) { return '<button type="button" class="listen" data-scope="' + id + '">' + icon('play', 16) + '이어서 듣기</button>'; }
  function lineBlock(v, key, label) {
    var id = v.id + '-' + key, html = v[key].map(sayLine.bind(null, v)).join('');
    return html ? '<section class="panel block" id="' + esc(id) + '" data-label="' + label + '"><div class="labelrow"><h2>' + icon('wave', 20) + label + '</h2>' + (html.indexOf('say line') >= 0 ? listenBtn(esc(id)) : '') + '</div>' + html + '</section>' : '';
  }
  function practiceItem(v, total, it) {
    var id = esc(v.id + '-q' + it.qNo), b = it.badge, q = it.question, spoken = b && b.en && v.type === 'tier_list', h = '';
    // 순위 등급은 말하는 대사라 눌러 들을 수 있고, O/X·방향은 동작이라 표시만 한다.
    if (v.hasDialogue) {
      if (spoken) h += sayLine(v, b);
      if (v.freeAnswer) h += '<div class="cue">현장에서 자유롭게 답합니다.</div>';
      else if (!it.answers.length) h += '<div class="cue">아직 답변이 없습니다. 검수·수정에서 채워 주세요.</div>';
      else h += v.answerLang === 'ko' ? it.answers.map(function (a) { return '<p class="ko-ans">' + two(a.ko, a.en) + '</p>'; }).join('') : it.answers.map(sayLine.bind(null, v)).join('');
      h = '<div class="labelrow"><h2>' + icon('mic', 18) + ' 원장님 답변' + (v.answerLang === 'ko' && !v.freeAnswer ? ' (한국어)' : '') + '</h2>' + (h.indexOf('say line') >= 0 ? listenBtn(id) : '') + '</div>' + h;
    }
    return '<section class="panel block qa" id="' + id + '" data-label="Q' + it.qNo + '"><div class="question"><div class="qmeta"><b>Q' + it.qNo + '</b><span>/ ' + total + '</span>' +
      (b && b.en && !spoken ? '<span class="mark">' + esc(b.en) + (b.ko && b.ko !== b.en ? ' · ' + esc(b.ko) : '') + '</span>' : '') + '</div><div class="quote">' + esc(q.en || q.ko) + '</div>' + (q.en && q.ko ? '<span class="kr">' + esc(q.ko) + '</span>' : '') + '</div>' + h + '</section>';
  }
  function sectionName(v, s) { return v.sections.length > 1 ? '<h2 class="sectionname">' + two(s.sectionTitleKo, s.sectionTitle) + '</h2>' : ''; }
  function practiceVideo(v) {
    var total = items(v).length, notes = noteLines(v);
    return hero(v) + (v.hasDialogue ? '' : '<section class="panel guideBox"><h2>촬영 안내</h2>' + shootGuide(v) + '</section>') + lineBlock(v, 'hook', '오프닝') + lineBlock(v, 'intro', '소개') +
      v.sections.map(function (s) { return sectionName(v, s) + s.items.map(practiceItem.bind(null, v, total)).join(''); }).join('') + (notes ? '<section class="panel block">' + notes + '</section>' : '') + lineBlock(v, 'closing', '마무리') +
      (v.notesKo || v.notesEn ? '<details class="panel notes" data-fold="notes"' + (ui.fold.notes ? ' open' : '') + '><summary>참고 사항</summary><p>' + two(v.notesKo, v.notesEn) + '</p></details>' : '');
  }

  /* ---------- 하단 재생기 (연습 화면에만) ---------- */
  function lineList() { return Array.prototype.slice.call(document.querySelectorAll('#main .line[data-tts]')); }
  function updatePlayer() {
    if ($('audio').hidden) return;
    var ls = lineList(), now = ls.findIndex(function (b) { return b.classList.contains('playing'); }), on = now >= 0;
    ui.pos = on ? now : Math.min(ui.pos, ls.length - 1);
    $('trackName').textContent = ls[ui.pos].closest('[data-label]').dataset.label;
    $('trackNum').textContent = (ui.pos + 1) + ' / ' + ls.length + ' 문장';
    $('progress').style.width = (ui.pos + 1) / ls.length * 100 + '%';
    $('speedBtn').textContent = ($('rate').value === '1' ? '1.0' : $('rate').value) + '×';
    $('speedBtn').setAttribute('aria-label', '재생 속도 ' + $('speedBtn').textContent);
    $('playBtn').innerHTML = icon(on ? 'stop' : 'play', 25);
    $('playBtn').setAttribute('aria-label', on ? '정지' : ui.pos === 0 || ui.pos === ls.length - 1 ? '처음부터 듣기' : '지금 문장부터 이어 듣기');
    $('prevBtn').disabled = ui.pos === 0; $('nextBtn').disabled = ui.pos === ls.length - 1;
    document.querySelectorAll('#main .listen').forEach(function (b) { b.innerHTML = b.classList.contains('playing') ? icon('stop', 16) + '정지' : icon('play', 16) + '이어서 듣기'; });
  }
  // tts.js는 재생 중인 단추에 playing 표시만 한다. 그 표시를 지켜보다가 재생기를 맞춘다.
  new MutationObserver(updatePlayer).observe($('main'), { subtree: true, attributes: true, attributeFilter: ['class'] });
  function step(d) { var ls = lineList(); ui.pos = Math.min(ls.length - 1, Math.max(0, ui.pos + d)); H.ui.follow(); H.tts.reveal(ls[ui.pos]); H.tts.play([ls[ui.pos]]); }

  /* ---------- 검수·수정 화면 ---------- */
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
      else h += '<strong>무엇이 아쉬운가요?</strong><div class="opts">' + REASONS.map(function (t, i) { var on = d.reasons.indexOf(t) >= 0; return '<button type="button" data-act="reason"' + p + ' data-i="' + i + '" aria-pressed="' + on + '">' + t + '</button>'; }).join('') + '</div><textarea rows="2" data-req="memo"' + p + ' placeholder="메모 (예: 첫 문장만 짧게, A안 느낌은 살려서)" aria-label="메모">' + esc(d.memo) + '</textarea>';
      return h + '<p class="hint">누구나 볼 수 있는 곳에 저장되니 환자 이름, 연락처, 병력은 적지 마세요.</p><div class="row">' + (now ? '<button type="button" class="btn primary" data-act="reqnow"' + p + '>지금 새 안 받기</button><button type="button" class="btn" data-act="reqadd"' + p + '>요청만 담기</button>' : '<button type="button" class="btn primary" data-act="reqadd"' + p + '>요청 담기</button>') + '<button type="button" class="btn" data-act="reqclose"' + p + '>닫기</button></div></div>';
    }
    if (q && q.state === 'new') return '<div class="req"><strong>' + (isSaved(v, it) ? '요청됨 · 반영 대기' : '요청 담김 · 저장 전') + '</strong><p>' + esc(reqText(q)) + '</p><div class="row">' + (now ? '<button type="button" class="btn primary" data-act="reqnow"' + p + '>지금 새 안 받기</button>' : '') + '<button type="button" class="btn" data-act="reqopen" data-k="' + q.kind + '"' + p + '>고치기</button><button type="button" class="btn" data-act="reqcancel"' + p + '>요청 취소</button></div></div>';
    if (q && q.state === 'done') h = '<div class="req done"><strong>새 안이 추가됨</strong><p>' + esc(reqText(q)) + '</p>' + (q.reply ? '<p>→ ' + esc(q.reply) + '</p>' : '') + '<p>마음에 드는 안에서 <b>안 채택</b>을 눌러야 촬영 답변이 바뀝니다.</p><div class="row"><button type="button" class="btn" data-act="reqseen"' + p + '>확인했어요</button></div></div>';
    return h + '<div class="row reqbtns"><button type="button" class="btn" data-act="reqopen" data-k="rewrite"' + p + '>다시 써 줘</button><button type="button" class="btn" data-act="reqopen" data-k="say"' + p + '>원장님 말로 바꾸기</button></div>';
  }
  // 이 달의 요청을 한곳에 모아, 질문을 일일이 찾지 않아도 남은 것과 새로 반영된 것이 보이게 한다.
  function requestList() {
    var wait = requests('new'), done = requests('done');
    var chk = []; st.data.videos.forEach(function (v) { openChecks(v).forEach(function (it) { chk.push({ v: v, it: it }); }); });
    if (!wait.length && !done.length && !chk.length) return '';
    var unsaved = wait.some(function (x) { return !isSaved(x.v, x.it); });
    function row(x, t) { return '<button type="button" class="jump" data-act="jump" data-id="' + esc(x.v.id) + '" data-q="' + x.it.qNo + '"><b>' + esc(x.v.id) + ' Q' + x.it.qNo + '</b> ' + esc(typeof t === 'string' ? t : reqText(x.it.request)) + '</button>'; }
    return '<div class="panel reqs">' + (chk.length ? '<details data-fold="checks"' + (ui.fold.checks ? ' open' : '') + '><summary>' + icon('info', 17) + '원장님이 확인할 질문 ' + chk.length + '개</summary>' + chk.map(function (x) { return row(x, x.it.check.text); }).join('') + '</details>' : '') + (done.length ? '<h2>새 안이 추가됨 ' + done.length + '개</h2>' + done.map(row).join('') : '') +
      (wait.length ? '<h2>수정 요청 ' + wait.length + '개</h2>' + wait.map(row).join('') + '<p>' + (unsaved ? '<b>저장</b>을 누른 뒤 ' : '저장되었습니다. ') + '채팅에 <b>"수정 요청 반영해 줘"</b>라고 말씀해 주세요. 저장 연결이 없는 기기에서는 요청을 복사해 채팅에 붙여 넣으세요.</p><button type="button" class="btn" data-act="reqcopy">요청 복사</button>' : '') + '</div>';
  }
  /* ---------- 답변 직접 수정 ----------
   * 고치는 동안은 ui.edit에만 두고 '수정 적용'을 눌러야 대본에 들어간다. 취소해도 다른 질문의 수정은 그대로다.
   * 휴대폰에서 창이 닫혀도 쓰던 글을 잃지 않게 이 기기에 함께 남긴다. 한 번에 한 질문만 고친다.
   */
  var EDIT_KEY = 'haru_edit';
  function keepEdit() { try { if (ui.edit) localStorage.setItem(EDIT_KEY, JSON.stringify(ui.edit)); else localStorage.removeItem(EDIT_KEY); } catch (e) { /* 기억만 못 한다 */ } }
  function loadEdit() { try { var e = JSON.parse(localStorage.getItem(EDIT_KEY)); return e && Array.isArray(e.lines) && e.vid ? e : null; } catch (e) { return null; } }
  function isEditing(v, it) { var e = ui.edit; return !!e && e.month === st.month && e.vid === v.id && e.qNo === it.qNo; }
  function unapplied(month) { var e = ui.edit; return !!e && (!month || e.month === month) && JSON.stringify(e.lines) !== e.was; }
  function editName() { return (ui.edit.month === st.month ? '' : monthLabel(ui.edit.month) + ' ') + ui.edit.vid + ' Q' + ui.edit.qNo; }
  function showEdit() { ui.view = 'review'; ui.vid = ui.edit.vid; ui.only = false; ui.fold[ui.edit.vid + '-q' + ui.edit.qNo] = true; render(); var t = document.querySelector('.editor'); if (t) t.scrollIntoView(); }
  function editor(v) {
    var ko = v.answerLang === 'ko';
    return '<div class="editor"><h3>촬영 답변 직접 수정</h3>' + ui.edit.lines.map(function (l, i) {
      return '<div class="pair"><div class="pairtitle">문장 ' + (i + 1) + '<div>' + (ko ? '' : '<button type="button" data-act="hear" data-i="' + i + '">' + icon('play', 14) + ' 듣기</button>') + '<button type="button" data-act="del" data-i="' + i + '" aria-label="' + (i + 1) + '번 문장 삭제">' + icon('trash', 17) + '</button></div></div>' +
        (ko ? ['ko'] : ['en', 'ko']).map(function (k) { return '<label>' + (k === 'en' ? '영어' : '한국어') + '<textarea rows="1" data-edit="' + k + '" data-i="' + i + '"' + (k === 'en' ? ' lang="en"' : '') + '>' + esc(l[k]) + '</textarea></label>'; }).join('') + '</div>';
    }).join('') + '<button type="button" class="add" data-act="add">' + icon('plus', 16) + '문장 추가</button><p class="warning" id="editIssues">' + esc(answerIssues(v, { answers: ui.edit.lines }).join(' · ')) + '</p>' +
      '<div class="row"><button type="button" class="btn" data-act="canceledit">취소</button><button type="button" class="btn primary" data-act="applyedit">수정 적용</button></div></div>';
  }

  function candidate(v, it, path, c) {
    var on = it.selectedCandidateId === c.id, live = on && !it.isCustomEdited, rec = !!it.recommended && it.recommended.id === c.id, first = c.lines[0] || {};
    // 추천안과 지금 쓰는 안만 펼쳐 두고, 나머지는 첫 문장만 보여 스크롤을 줄인다. 넓은 화면은 나란히 다 편다.
    var open = rec || live || ui.cmp || root.innerWidth >= 1000;
    return '<details class="candidate' + (live ? ' applied' : '') + '"' + (open ? ' open' : '') + '><summary><span><strong>' + esc(c.id) + '안</strong> ' + esc(c.label) + (rec ? '<b class="tag green">AI 추천</b>' : '') + (live ? '<b class="tag blue">적용 중</b>' : '') + '</span>' + icon('down', 18) + '<small>' + esc(v.answerLang === 'ko' ? first.ko : first.en) + '</small></summary><div class="cb">' +
      (c.badge ? '<p class="tag amber">' + esc(c.badge.en) + '</p>' : '') + c.lines.map(function (l) { return (l.en ? audition(l.en) + '<p>' + esc(l.ko) + '</p>' : '<p class="ko-ans">' + esc(l.ko) + '</p>'); }).join('') +
      (rec && it.recommended.reasonKo ? '<div class="reason"><b>추천 이유</b>' + esc(it.recommended.reasonKo) + '</div>' : '') + '</div>' +
      '<button type="button" class="btn' + (live ? ' selected' : '') + '" data-act="choose" data-path="' + path + '" data-c="' + esc(c.id) + '"' + (live ? ' disabled' : '') + '>' + (live ? icon('check', 17) + '적용 중' : on ? esc(c.id) + '안으로 되돌리기' : esc(c.id) + '안 채택') + '</button></details>';
  }
  function reviewItem(v, it, path) {
    var fid = v.id + '-q' + it.qNo, first = it.answers[0], issues = answerIssues(v, it), q = it.request, src = it.question.src === 'ko' ? 'ko' : 'en', edit = isEditing(v, it);
    var marks = (it.check && !it.check.done ? '<button type="button" class="taglink" data-act="jump" data-id="' + esc(v.id) + '" data-q="' + it.qNo + '"><span class="tag red">원장님 확인 필요 ›</span></button>' : '') + (q && q.state === 'done' ? '<span class="tag green">새 안</span>' : q && q.state === 'new' ? '<span class="tag blue">수정 요청</span>' : '') + (edit ? '<span class="tag amber">편집 중</span>' : '') + (issues.length ? '<span class="tag red">' + esc(issues[0]) + '</span>' : '') +
      (it.isCustomEdited ? '<span class="tag blue">직접 수정</span>' : needsAnswers(v) && it.selectedCandidateId ? '<span class="muted">' + esc(it.selectedCandidateId) + '안 적용</span>' : '');
    var h = '<details class="panel rev" id="' + esc(fid) + '" data-fold="' + esc(fid) + '"' + (ui.fold[fid] ? ' open' : '') + '><summary class="rq"><b>Q' + it.qNo + '</b><span class="rqtext"><span>' + esc(it.question.ko || it.question.en) + '</span>' + (marks ? '<span class="marks">' + marks + '</span>' : '') +
      (needsAnswers(v) && first ? '<span class="now">' + esc(first.en || first.ko) + '</span>' : '') + '</span>' + icon('down', 18) + '</summary><div class="rb">' + (it.question.en && it.question.ko ? '<p class="sourceQ" lang="en">' + esc(it.question.en) + '</p>' : it.question[src] ? '' : '<p class="warning">질문이 비어 있습니다.</p>') +
      (it.check ? '<div class="req check' + (it.check.done ? ' done' : '') + '"><strong>' + (it.check.done ? '원장님 확인 완료' : '원장님 확인 필요') + '</strong><p>' + esc(it.check.text) + '</p><div class="row"><button type="button" class="btn" data-act="check" data-path="' + path + '">' + (it.check.done ? '확인 취소' : '원장님이 확인함') + '</button></div></div>' : '');
    if (v.badgeOptions) {
      h += '<div class="opts" role="group" aria-label="선택">' + v.badgeOptions.map(function (o, i) {
        return '<button type="button" data-act="badge" data-path="' + path + '" data-i="' + i + '" aria-pressed="' + !!(it.badge && it.badge.en === o.en) + '">' + esc(o.en) + (o.ko !== o.en ? ' ' + esc(o.ko) : '') + '</button>';
      }).join('') + '</div>';
    }
    if (!needsAnswers(v)) return h + '</div></details>';
    if (it.candidates.length) {
      // 다시 쓰기 전의 안(old)은 지우지 않고 접어 두어, 언제든 비교하거나 다시 고를 수 있게 한다.
      var card = candidate.bind(null, v, it, path), now = it.candidates.filter(function (c) { return !c.old; }), before = it.candidates.filter(function (c) { return c.old; });
      h += '<div class="compare"><span>답변 후보 ' + now.length + '개</span>' + (now.length > 1 ? '<button type="button" class="cmp" data-act="compare">' + (ui.cmp ? '추천안 중심' : '모두 비교') + '</button>' : '') + '</div><div class="cands">' + now.map(card).join('') + '</div>';
      if (before.length) h += '<details class="before" data-fold="' + esc(fid) + '-old"' + (ui.fold[fid + '-old'] ? ' open' : '') + '><summary>' + icon('clock', 16) + '이전 안 ' + before.length + '개와 비교' + (before.some(function (c) { return c.id === it.selectedCandidateId; }) ? ' (지금 ' + esc(it.selectedCandidateId) + '안 사용 중)' : '') + '</summary><div class="cands">' + before.map(card).join('') + '</div></details>';
    }
    if (it.isCustomEdited || !it.candidates.length) h += '<div class="custom"><h3>촬영에 쓸 답변' + (it.isCustomEdited ? ' <span class="tag blue">직접 수정</span>' : '') + '</h3>' + (it.answers.map(function (a) { return v.answerLang !== 'ko' && a.en ? audition(a.en) + '<p>' + esc(a.ko) + '</p>' : '<p class="ko-ans">' + esc(a.ko) + '</p>'; }).join('') || '<p>아직 답변이 없습니다.</p>') + '</div>';
    h += '<div class="editbar"><strong>' + (it.isCustomEdited ? '직접 수정한 답변 적용 중' : it.selectedCandidateId ? esc(it.selectedCandidateId) + '안 적용 중' : '촬영 답변') + '</strong>' + (edit ? '' : '<button type="button" class="btn" data-act="edit" data-path="' + path + '">' + icon('edit', 17) + '직접 수정</button>') + '</div>' +
      (issues.length && !edit ? '<p class="warning">' + esc(issues.join(' · ')) + '</p>' : '') + (edit ? editor(v) : '') + requestBox(v, it, path);
    return h + '</div></details>';
  }
  // '확인할 것만'에 나오는 질문: 원장님 확인이 남았거나, 새 안·요청이 있거나, 답변에 빠진 곳이 있는 것
  function needsLook(v, it) { return !!(it.check && !it.check.done) || !!(it.request && it.request.state !== 'seen') || !!answerIssues(v, it).length; }
  function reviewVideo(v) {
    if (old) return hero(v) + '<p class="panel guideBox">이전 버전은 보기만 할 수 있습니다. 되돌리면 수정할 수 있습니다.</p>';
    var path = 'videos.' + st.data.videos.indexOf(v), all = items(v), look = all.filter(needsLook.bind(null, v)).length, gap = H.importer.missing(v), left = openChecks(v);
    // 처음 여는 영상은 첫 질문 하나만 펴 둔다. 한 번이라도 접거나 편 적이 있으면 그 상태를 따른다.
    if (all.length && !all.some(function (it) { return (v.id + '-q' + it.qNo) in ui.fold; })) ui.fold[v.id + '-q' + all[0].qNo] = true;
    var qs = v.sections.map(function (s, si) {
      var list = s.items.map(function (it, k) { return ui.only && !needsLook(v, it) ? '' : reviewItem(v, it, path + '.sections.' + si + '.items.' + k); }).join('');
      return list ? sectionName(v, s) + '<div class="reviewList">' + list + '</div>' : '';
    }).join('');
    return hero(v) + requestList() +
      (gap.length ? '<div class="gapnote"><p class="warning">한쪽 언어가 없는 칸 ' + gap.length + '개: ' + esc(gap.slice(0, 6).map(function (g) { return g.label; }).join(', ')) + (gap.length > 6 ? ' 외' : '') + '</p><button type="button" class="btn" data-act="meta">채우기</button></div>' : '') +
      (all.length ? '<div class="reviewtools">' + segments('보여 줄 질문', [{ act: 'only', v: 0, on: !ui.only, html: '전체 ' + all.length }, { act: 'only', v: 1, on: ui.only, html: '확인할 것만 ' + look }]) + '<button type="button" class="plain" data-act="foldall" data-v="' + (ui.multi ? 0 : 1) + '">' + (ui.multi ? '모두 접기' : '모두 펼치기') + '</button></div>' : '<section class="panel guideBox"><h2>촬영 안내</h2>' + shootGuide(v) + noteLines(v) + '</section>') +
      (ui.only && !look && all.length ? '<p class="panel guideBox">확인이 필요한 질문이 없습니다.</p>' : '') + qs +
      (needsAnswers(v) ? '<div class="reviewhead"><span>답변 언어</span>' + segments('답변 언어', [{ act: 'lang', v: 'en', on: v.answerLang !== 'ko', html: '영어' }, { act: 'lang', v: 'ko', on: v.answerLang === 'ko', html: '한국어만' }]) + '</div>' : '') +
      '<section class="approve panel"><h3>' + esc(v.id) + ' 대본 ' + badge(v) + '</h3>' +
      (v.status === 'approved' ? '<p>원장님이 승인한 대본입니다. 내용을 고치면 다시 초안으로 돌아갑니다.</p>' : (left.length ? '<p class="warning">원장님이 확인할 질문이 ' + left.length + '개 남았습니다: ' + left.map(function (it) { return '<button type="button" class="qlink" data-act="jump" data-id="' + esc(v.id) + '" data-q="' + it.qNo + '">Q' + it.qNo + '</button>'; }).join(' ') + ' <small>번호를 누르면 그 자리로 갑니다.</small></p>' : '') + '<p>' + (v.status === 'staff' ? '담당자 확인이 끝나 원장님 검수를 기다리고 있습니다.' : 'AI 추천안은 자동으로 들어가 있을 뿐, 아직 검수된 것이 아닙니다.') + '</p>') +
      '<div class="row">' + (v.status === 'approved' ? '<button type="button" class="btn" data-act="unapprove">승인 취소</button>' : (v.status === 'staff' ? '<button type="button" class="btn" data-act="unapprove">담당자 확인 취소</button>' : '<button type="button" class="btn" data-act="staff">담당자 확인 완료</button>') + '<button type="button" class="btn primary" data-act="approve">원장님 검수 완료 · 승인</button>') +
      '<button type="button" class="btn" data-act="save">저장</button></div></section>';
  }
  /*
   * 번역·참고 수정 시트. 신메디컬 원문은 고정하고 붙인 번역만 고친다. 입력하는 즉시 이 기기에 임시 저장된다(data-path).
   * 자주 쓰지 않는 칸이라 검수 화면에서 빼서 한곳에 모았다.
   */
  function metaSheet(v) {
    var path = 'videos.' + st.data.videos.indexOf(v);
    function field(label, from, key) { var x = key.split('.').reduce(function (o, k) { return o ? o[k] : ''; }, v); return '<label class="edit-pair"><b>' + label + '</b>' + (from ? '<span class="en-fixed">' + esc(from) + '</span>' : '') + '<textarea rows="1" data-path="' + path + '.' + key + '">' + esc(x) + '</textarea></label>'; }
    function pair(label, key, l) { var ko = l.src === 'ko'; return field(label + (ko ? ' 영어' : ' 번역'), ko ? l.ko : l.en, key + (ko ? '.en' : '.ko')); }
    function group(label, key) { return v[key].map(function (l, i) { return pair(label + ' ' + (i + 1), key + '.' + i, l); }).join(''); }
    var qs = v.sections.map(function (s, si) {
      return (v.sections.length > 1 ? field('섹션 ' + (si + 1) + ' 번역', s.sectionTitle, 'sections.' + si + '.sectionTitleKo') : '') + s.items.map(function (it, k) { return pair('Q' + it.qNo + ' 질문', 'sections.' + si + '.items.' + k + '.question', it.question); }).join('');
    }).join('');
    // 한 줄로 길게 늘어놓지 않고 종류별로 묶어, 고칠 곳을 바로 찾게 한다.
    function box(title, html, open) { var n = (html.match(/<textarea/g) || []).length; return html ? '<details class="mgroup"' + (open ? ' open' : '') + '><summary><span>' + title + '</span><small>' + n + '칸</small>' + icon('down', 16) + '</summary>' + html + '</details>' : ''; }
    H.ui.sheet('번역·참고 수정', '<p class="sheetnote">고치는 대로 이 기기에 임시 저장됩니다. 다 고친 뒤 화면의 저장을 눌러야 다른 기기에도 보입니다.</p>' +
      box('대사 번역', group('오프닝', 'hook') + group('소개', 'intro') + group('마무리', 'closing'), true) + box('질문 번역', qs, true) +
      box('제목·촬영 방향 영어', (v.titleKo ? field('제목 영어', v.titleKo, 'titleEn') : '') + (v.typeLabel ? field('영상유형 영어', v.typeLabel, 'typeEn') : '') + v.directionsKo.map(function (d, k) { return d ? field('촬영 방향 ' + (k + 1) + ' 영어', d, 'directionsEn.' + k) : ''; }).join('')) +
      box('촬영 안내', v.hasDialogue ? '' : field('어떤 영상인가요', '', 'summaryKo') + field('어떤 영상인가요 (영어)', '', 'summaryEn') + field('준비물', '', 'prepKo') + field('준비물 (영어)', '', 'prepEn'), true) +
      box('예시 영상·참고', field('예시 영상 링크', '', 'referenceUrl') + field('참고 사항', '', 'notesKo') + field('참고 사항 (영어)', '', 'notesEn')) +
      '<div class="sheetfoot"><button type="button" class="btn primary" data-act="closesheet">' + icon('check', 17) + '다 고쳤어요</button></div>', 'side');
    ui.meta = true;
    $('sheetBody').querySelectorAll('textarea').forEach(grow);
  }

  /* ---------- 프롬프터 화면 ---------- */
  function printable() { return data().videos.filter(H.prompter.needed); }
  function picked() { return printable().filter(function (v) { return ui.picked[v.id]; }); }   // 누른 순서가 아니라 대본 순서를 따른다.
  function prompterView() {
    var ready = printable(), guides = data().videos.filter(function (v) { return !H.prompter.needed(v); }), w = H.prompter.mode();
    return '<div class="expTitle">' + pageHead('프롬프터 대본', 'Desview용 .txt · ' + ready.length + '편') + '<button type="button" class="help" data-act="help">' + icon('info', 17) + ' 불러오는 방법</button></div>' +
      '<div class="outputopts">' + segments('출력 줄 길이', [{ act: 'width', v: 'phone', on: w === 'phone', html: icon('file', 17) + '휴대폰용 짧은 줄' }, { act: 'width', v: 'wide', on: w === 'wide', html: icon('monitor', 17) + '넓은 화면용 긴 줄' }]) + '<small>다운로드와 복사에 함께 적용됩니다.</small></div>' +
      (ready.length ? '<div class="pickhead"><span>여러 편을 체크하면 한 파일로 합칠 수 있어요.</span><button type="button" data-act="all" id="allBtn"></button></div>' : '<p class="panel guideBox">이 달에는 내려받을 대본이 없습니다.</p>') +
      '<div class="exportList">' + ready.map(function (v) {
        var id = esc(v.id);
        return '<article id="exp-' + id + '" class="panel exportItem' + (ui.picked[v.id] ? ' picked' : '') + '"><label><input type="checkbox" data-pick="' + id + '"' + (ui.picked[v.id] ? ' checked' : '') + '><span><b>' + id + '</b>' + badge(v) + '<strong>' + two(v.titleKo, v.titleEn) + '</strong>' +
          (unapplied(st.month) && ui.edit.vid === v.id ? '<span class="unapplied">Q' + ui.edit.qNo + '에 적용하지 않은 수정이 있어 빠져 있습니다.</span>' : '') + '</span></label>' +
          '<div class="exportButtons"><button type="button" class="btn primary" data-act="txt" data-ids="' + id + '" aria-label="' + id + ' .txt 내려받기">' + icon('download', 19) + ' .txt</button>' +
          '<button type="button" class="btn" data-act="copytxt" data-ids="' + id + '" aria-label="' + id + ' 복사">' + icon('copy', 18) + '복사</button>' +
          '<button type="button" class="btn" data-act="more" data-ids="' + id + '" aria-label="' + id + ' 더보기" aria-haspopup="dialog">' + icon('more', 21) + '</button></div></article>';
      }).join('') + '</div>' +
      (guides.length ? '<details class="panel notes" data-fold="guides"' + (ui.fold.guides ? ' open' : '') + '><summary>촬영 안내만 있는 영상 ' + guides.length + '편</summary>' + guides.map(function (v) {
        return '<div class="guideonly"><button type="button" class="option" data-act="guide" data-id="' + esc(v.id) + '"><b>' + esc(v.id) + '</b><span>' + esc(name(v)) + '</span></button>' + refLink(v, true) + '</div>';
      }).join('') + '</details>' : '') + '<p class="filetip">' + icon('info', 16) + '승인 전 대본은 파일 이름에 "초안"이 붙습니다.</p>';
  }
  function renderMerge() {
    var on = picked(), drafts = on.filter(function (v) { return v.status !== 'approved'; }).length, ids = esc(on.map(function (v) { return v.id; }).join(','));
    if ($('allBtn')) $('allBtn').textContent = on.length && on.length === printable().length ? '선택 해제' : '전체 선택';
    $('mergeBar').innerHTML = !on.length ? '' : '<div class="batchBody"><button type="button" class="resetpick" data-act="clear" aria-label="' + on.length + '편 선택, 선택 해제"><span><strong>' + on.length + '편 선택 ' + icon('close', 14) + '</strong><small>' + (drafts ? '초안 ' + drafts + '편 포함' : '모두 승인됨') + '</small></span></button><span class="batchNames">' + on.map(function (v) { return esc(v.id); }).join(' · ') + '</span>' +
      '<button type="button" class="btn primary" data-act="txt" data-ids="' + ids + '">' + icon('download', 19) + ' 합본 .txt 받기</button><button type="button" class="plain" data-act="more" data-ids="' + ids + '" aria-label="합본 더보기" aria-haspopup="dialog">' + icon('more') + '</button></div>';
  }

  /* ---------- 관리 화면 ----------
   * 매달 하는 일(엑셀 가져오기, AI 답변 넣기)은 펼쳐 두고, 한 번만 하는 설정과 긴 설명은 접어 둔다.
   */
  function fold(key, symbol, title, state, body) {
    return '<details class="mg-fold" data-fold="' + key + '"' + (ui.fold[key] ? ' open' : '') + '><summary>' + icon(symbol, 18) + '<span>' + title + '</span>' + (state ? '<small>' + state + '</small>' : '') + icon('down', 16) + '</summary><div class="mg-foldbody">' + body + '</div></details>';
  }
  // 이미 있는 달의 엑셀을 다시 고르면 달라진 원문만 보여 준다(update.js).
  function planView() {
    var p = ui.plan;
    if (!p || p.month !== st.month) return '';
    return '<div class="plan"><strong>' + esc(monthLabel(p.month)) + ': 바뀐 곳 ' + p.changes.length + '개</strong>' + p.changes.map(function (c, i) {
      return '<label class="change"><input type="checkbox" data-change="' + i + '"' + (p.off[i] ? '' : ' checked') + '><span><b>' + esc(c.id) + ' ' + esc(c.label) + '</b><span class="was">' + esc(c.from) + '</span><span class="new">' + esc(c.to) + '</span>' + (c.note ? '<small>' + esc(c.note) + '</small>' : '') + '</span></label>';
    }).join('') + (p.gone.length ? '<p>새 엑셀에 없는 영상: ' + esc(p.gone.join(', ')) + '. 지우지 않고 그대로 두었습니다.</p>' : '') +
      (p.changes.length ? '<p>고른 것만 바뀝니다. 원문이 그대로인 번역과 답변은 남고, 원문이 바뀐 곳은 번역을 비워 다시 채우게 합니다.</p><div class="row"><button type="button" class="btn" data-act="planclose">닫기</button><button type="button" class="btn primary" data-act="planapply">고른 것 반영</button></div>' : '<p>새로 반영할 내용이 없습니다.</p><div class="row"><button type="button" class="btn" data-act="planclose">닫기</button></div>') + '</div>';
  }
  function needText(v) {
    var n = H.claude.count(v), t = [n.items ? '답변 ' + n.items + '개' : '', n.gaps ? '빈칸 ' + n.gaps + '개' : ''].filter(Boolean).join(', ');
    return t ? '<small class="todo">' + t + ' 비어 있음</small>' : '<small>다 채워짐</small>';
  }
  function pickEmpty() { ui.ai = {}; st.data.videos.forEach(function (v) { var n = H.claude.count(v); if (n.items || n.gaps) ui.ai[v.id] = true; }); }
  function makeView() {
    var n = (st.data.videos || []).filter(function (v) { return ui.ai && ui.ai[v.id]; }).length;
    if (ui.making) return '<div class="mg-way"><div class="req"><strong>번역·답변을 쓰는 중… ' + ui.making.done + ' / ' + ui.making.total + '</strong><p>다 될 때까지 이 창을 닫지 마세요. 받은 것부터 차례로 대본에 들어갑니다.</p></div></div>';
    return '<div class="mg-way"><strong>방법 1. 여기서 바로 채우기</strong>' + (H.claude.key() ?
      '<p>연결해 둔 Claude가 고른 대본의 빈칸을 써서 바로 넣습니다. 이미 있는 내용은 바꾸지 않습니다. 한 달치에 몇 분 걸리고 API 크레딧을 씁니다.</p><button type="button" class="btn primary mg-wide" data-act="make">' + icon('edit', 18) + '<span id="makeLabel">' + (n ? '고른 ' + n + '편 번역·답변 채우기' : '대본을 먼저 골라 주세요') + '</span></button>' :
      '<p>아래 "Claude 바로 연결"에 키를 넣은 기기에서만 쓸 수 있습니다. 연결하지 않아도 방법 2로 똑같이 채울 수 있습니다.</p>') + '</div>';
  }
  function logList(list) { return list && list.length ? '<ul class="mg-log">' + list.map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('') + '</ul>' : ''; }
  function manageView() {
    var talk = st.data.videos.filter(function (v) { return v.sections.length || v.hook.length || !v.hasDialogue; });
    var chosen = talk.filter(function (v) { return ui.ai && ui.ai[v.id]; }).length;
    var h = pageHead('대본 관리', '월별 기획안을 가져오고, 비어 있는 번역과 답변 초안을 채웁니다.') + '<div class="mg-grid">';
    h += '<section class="panel mg-upload"><h3><span>01</span>엑셀 가져오기</h3><p>신메디컬에서 받은 .xlsx를 고르면 월 탭을 찾아 초안을 만듭니다. 이미 가져온 달을 다시 고르면 고쳐 온 곳만 보여 주고, 고른 것만 반영합니다.</p>' +
      '<label class="mg-file"><input type="file" id="xlsx" accept=".xlsx" aria-label="엑셀 파일">' + icon('upload', 24) + '<strong>엑셀 파일 선택</strong><span>신메디컬 기획안 · .xlsx</span></label>';
    if (ui.sheets) h += ui.sheets.map(function (s, i) { return '<div class="mg-line"><span><strong>' + esc(monthLabel(H.importer.monthOf(s))) + '</strong></span><button type="button" class="btn" data-act="sheet" data-i="' + i + '">가져오기</button></div>'; }).join('');
    h += planView() + logList(ui.log) + '</section>';
    h += '<section class="panel mg-ai"><h3><span>02</span>번역·답변 초안 채우기</h3><p class="mg-lead">엑셀에서 가져온 대본에는 번역과 원장님 답변이 비어 있습니다. AI가 <b>한국어·영어 번역</b>과 <b>답변 후보 A·B·C</b>를 글로 써서 그 빈칸을 채웁니다. 영상을 만드는 기능이 아닙니다.</p>' +
      (talk.length ? '<div class="mg-step"><i>①</i>채울 대본 고르기</div><div class="mg-count"><strong>' + esc(monthLabel(st.month)) + ' 대본</strong><span id="aiCount" aria-live="polite">' + chosen + '편 선택</span></div><div class="mg-list" role="group" aria-label="번역과 답변을 채울 대본">' +
        talk.map(function (v) { return '<label><input type="checkbox" data-ai="' + esc(v.id) + '"' + (ui.ai && ui.ai[v.id] ? ' checked' : '') + '><b>' + esc(v.id) + '</b><span>' + esc(name(v)) + needText(v) + '</span></label>'; }).join('') + '</div><div class="mg-step"><i>②</i>채우는 방법 고르기 (둘 중 하나)</div>' + makeView() +
        '<div class="mg-way"><details class="mg-fold mg-copy" data-fold="copyai"' + (ui.fold.copyai || !H.claude.key() ? ' open' : '') + '><summary><span><strong>방법 2. 다른 AI에 복사해서 받기</strong></span>' + icon('down', 16) + '</summary><div class="mg-foldbody"><p>가. 요청문을 복사합니다. 나. ChatGPT, 제미나이, Claude 중 편한 곳에 붙여 넣습니다. 다. 받은 답 전체를 아래 칸에 붙여 넣고 "대본에 넣기"를 누릅니다. 롱폼은 한 편씩 받는 편이 안전합니다.</p>' +
        '<button type="button" class="btn mg-wide" data-act="prompt">' + icon('copy', 18) + '고른 대본의 요청문 복사</button>' +
        '<label class="mg-label" for="aiText">AI에게 받은 답</label><textarea id="aiText" rows="4" spellcheck="false" placeholder="AI가 준 답 전체를 여기에 붙여 넣기" aria-label="AI에게 받은 답">' + esc(ui.aiText) + '</textarea>' +
        '<button type="button" class="btn primary mg-wide" data-act="applyai">' + icon('check', 18) + '대본에 넣기</button></div></details></div><p class="mg-lead">채운 뒤에는 검수·수정 탭에서 확인하고 저장해 주세요. 원장님 승인 전까지는 초안입니다.</p>' : '<p>이 달에는 번역하거나 답변을 채울 대본이 없습니다.</p>') + logList(ui.aiLog) + '</section>';

    var hist = '<p>저장할 때마다 남은 기록입니다. 예전 대본을 열어 보고 그대로 연습하거나 되돌릴 수 있습니다.</p>';
    if (!ui.history) hist += '<button type="button" class="btn mg-wide" data-act="history">기록 불러오기</button>';
    else if (!ui.history.length) hist += '<p>아직 저장 기록이 없습니다.</p>';
    else hist += ui.history.map(function (c, i) { return '<div class="mg-line"><span>' + esc(new Date(c.date).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' })) + '<small>' + esc(c.message) + '</small></span><button type="button" class="btn" data-act="version" data-i="' + i + '"' + (i ? '' : ' disabled') + '>' + (i ? '열기' : '최신') + '</button></div>'; }).join('');
    // 이름·만료일(90일)·권한을 미리 채운 주소라, 사용자는 저장소만 고르면 된다.
    var url = 'https://github.com/settings/personal-access-tokens/new?name=haru-script-hub&expires_in=90&contents=write';
    var link = S.token() ? '<p>이 기기는 저장할 수 있게 연결되어 있습니다.</p><button type="button" class="btn" data-act="forget">연결 해제</button>' :
      '<p>대본을 고쳐 저장할 기기에서만 한 번 하면 됩니다. 보기, 듣기, 내려받기는 연결 없이 됩니다.</p><ol><li><a href="' + url + '" target="_blank" rel="noopener noreferrer">GitHub 토큰 만들기</a>를 엽니다.</li><li>Repository access에서 Only select repositories를 고르고 <b>' + esc(S.repo.split('/')[1]) + '</b>만 선택합니다.</li><li>Permissions에 Contents가 <b>Read and write</b>인지 확인합니다. 다른 권한은 주지 않습니다.</li><li>맨 아래 <b>Generate token</b>을 누릅니다. 만료일은 90일로 채워져 있고, 지나면 새로 만들면 됩니다.</li><li>만들어진 토큰을 아래에 붙여 넣습니다.</li></ol>' +
      '<input type="password" id="token" autocomplete="off" placeholder="github_pat_…" aria-label="GitHub 토큰"><button type="button" class="btn primary" data-act="token">연결</button><p>토큰은 이 브라우저에만 저장됩니다. 메신저나 대본 안에 붙여 넣지 말고, 여럿이 쓰는 PC에서는 연결하지 마세요. 기기를 잃어버리면 <a href="https://github.com/settings/personal-access-tokens" target="_blank" rel="noopener noreferrer">토큰 목록</a>에서 바로 삭제하면 됩니다.</p>';
    var claude = H.claude.key() ? '<p>이 기기에서는 "다시 써 줘"와 "원장님 말로 바꾸기"를 누르면 바로 새 안이 나옵니다.</p><button type="button" class="btn" data-act="cforget">연결 해제</button>' :
      '<p>키를 넣지 않아도 됩니다. 요청을 저장해 두면 채팅에서 Claude가 반영합니다. 키를 넣은 기기에서는 기다리지 않고 바로 새 안을 받습니다. Max, Ultra, Team 구독에 매달 포함된 API 크레딧이 있으면 거기서 먼저 쓰입니다.</p><ol><li>구독에 포함된 API 크레딧을 쓰려면 claude.ai의 설정 → 결제에서 API 크레딧을 받을 Console 조직을 먼저 연결합니다.</li><li>같은 조직의 <a href="https://platform.claude.com/settings/workspaces" target="_blank" rel="noopener noreferrer">Console 워크스페이스</a>에서 이 앱 전용 워크스페이스를 만들고, Spend limits에서 월 한도를 낮게(예: 20달러) 정합니다.</li><li><a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener noreferrer">API 키</a> 화면에서 그 워크스페이스를 고르고 Create key를 누릅니다. 범위(Scope)를 물으면 그 워크스페이스 하나만 고르고, 만료일도 정해 두면 더 안전합니다.</li><li>만들어진 키를 아래에 붙여 넣습니다.</li></ol><input type="password" id="ckey" autocomplete="off" placeholder="sk-ant-…" aria-label="Claude API 키"><button type="button" class="btn primary" data-act="ckey">연결</button><p>키는 이 브라우저에만 저장되고 Anthropic에만 보냅니다. 채팅이나 대본에 붙여 넣지 말고, 여럿이 쓰는 PC에서는 연결하지 마세요. 잃어버린 기기의 키는 Console에서 바로 삭제하세요.</p>';
    var voice = '<p>안드로이드 Chrome은 목소리를 직접 고를 수 없고 휴대폰 설정을 따릅니다. 메뉴 이름은 기종과 버전에 따라 조금 다를 수 있습니다.</p><ol><li>휴대폰 설정에서 "TTS" 또는 "글자 읽어주기"를 검색합니다.</li><li>기본 엔진을 Google 음성 인식 및 합성으로 고릅니다.</li><li>엔진 옆 톱니바퀴에서 음성 데이터 설치 → English (United States)를 고릅니다.</li><li>Voice 1, 2, 3…을 들어 보고 남성 목소리를 선택합니다.</li><li>브라우저를 완전히 닫았다가 다시 엽니다.</li></ol>';
    h += '<section class="panel mg-more" aria-label="기록과 설정">' + fold('mg-history', 'clock', '이전 버전', ui.history ? ui.history.length + '개' : '', hist) +
      fold('mg-token', 'link', '저장 연결', S.token() ? '연결됨' : '연결 안 됨', link) + fold('mg-claude', 'edit', 'Claude 바로 연결 (선택)', H.claude.key() ? '연결됨' : '연결 안 됨', claude) +
      fold('mg-voice', 'mic', '갤럭시에서 남성 음성으로 바꾸기', '', voice) +
      fold('mg-json', 'database', '파일로 보관', '', '<p>이 달의 모든 영상과 답변 후보, 고친 문장을 파일 하나로 내려받습니다.</p><button type="button" class="btn mg-wide" data-act="json">' + icon('download', 18) + '이 달 JSON 내려받기</button>') + '</section>';
    return h + '</div>';
  }

  /* ---------- 그리기 ---------- */
  function videoList() {
    return [['short', '숏폼'], ['long', '롱폼']].map(function (g) {
      var list = data().videos.filter(function (v) { return (v.format === 'long' ? 'long' : 'short') === g[0]; });
      return !list.length ? '' : '<div class="listhead">' + g[1] + ' <span>' + list.length + '</span></div>' + list.map(function (v) {
        var on = v.id === ui.vid, n = openChecks(v).length;
        return '<button type="button" class="vrow' + (on ? ' selected' : '') + '" data-vid="' + esc(v.id) + '"' + (on ? ' aria-current="true"' : '') + '><b>' + esc(v.id) + '</b><span>' + esc(name(v)) + (v.status === 'approved' ? ' <i class="tag green">승인</i>' : n ? ' <i class="tag red link" data-jumpv="' + esc(v.id) + '" title="확인할 곳으로 가기">확인 ' + n + ' ›</i>' : '') + '</span></button>';
      }).join('');
    }).join('');
  }
  // 좁은 화면에서 본문 맨 위에 놓는 번호 줄. 옆으로 밀어 고른다. 넓은 화면에서는 왼쪽 목록이 같은 일을 한다.
  function strip() {
    return '<nav class="strip" aria-label="영상 번호">' + data().videos.map(function (v) {
      var on = v.id === ui.vid, n = openChecks(v).length;
      return '<button type="button" data-vid="' + esc(v.id) + '"' + (on ? ' aria-current="true"' : '') + ' aria-label="' + esc(v.id + ' ' + name(v)) + (n ? ', 확인 ' + n + '개' : v.status === 'approved' ? ', 승인' : '') + '">' + esc(v.id) + (v.status === 'approved' ? '<i class="ok">' + icon('check', 11) + '</i>' : n ? '<i>' + n + '</i>' : '') + '</button>';
    }).join('') + '</nav>';
  }
  // 영상 맨 아래의 이전·다음 단추. 끝까지 읽은 뒤 위로 올라가지 않고 다음 영상으로 간다.
  function pager(v) {
    var list = data().videos, i = list.indexOf(v), a = list[i - 1], b = list[i + 1];
    function one(x, cls, word) { return x ? '<button type="button" class="' + cls + '" data-vid="' + esc(x.id) + '"><small>' + word + '</small><span><b>' + esc(x.id) + '</b> ' + esc(name(x)) + '</span></button>' : '<span></span>'; }
    return list.length > 1 ? '<nav class="pager" aria-label="이전·다음 영상">' + one(a, 'prev', '‹ 이전 영상') + one(b, 'next', '다음 영상 ›') + '</nav>' : '';
  }
  // 넓은 화면의 왼쪽 목록. 연습·검수·프롬프터에서 같은 자리에 둔다. 좁은 화면에서는 번호 줄과 제목의 영상 번호가 대신한다.
  function renderChips() {
    var show = ui.view !== 'manage' && !!data().videos.length;
    $('chips').hidden = !show; $('shell').classList.toggle('two', show);
    $('chips').innerHTML = show ? '<div class="railtitle">촬영 대본 <span>' + data().videos.length + '편</span></div>' + videoList() : '';
  }
  function renderMini() {
    var v = (ui.view === 'practice' || ui.view === 'review') && video(ui.vid), tab = document.querySelector('#tabs [data-view="' + ui.view + '"]');
    $('mini').innerHTML = '<button type="button" data-act="menu" aria-haspopup="dialog">' + icon(tab.dataset.icon) + tab.textContent + icon('down', 16) + '</button>' +
      (v ? '<button type="button" data-act="videos" aria-haspopup="dialog"><b>' + esc(v.id) + '</b><span>' + esc(name(v)) + '</span>' + icon('down', 16) + '</button>' : '<button type="button" data-act="months" aria-haspopup="dialog">' + esc(monthLabel(st.month)) + icon('down', 16) + '</button>');
  }
  var saving = false;
  function renderSave() {
    var ch = st ? S.changed(st) : [];
    // 저장할 것이 있을 때만, 어느 화면에서든 본문 맨 위에 보인다. 검수 화면에는 맨 아래 승인 칸에도 저장 단추가 있다.
    $('savebar').hidden = !!old || !st || !ch.length;
    $('saveText').textContent = saving ? '저장 중…' : ch.length ? '저장 전 · ' + ch.join(', ') : '저장된 상태';
    $('saveHint').textContent = ch.length ? '이 기기에 임시 저장됨. 저장을 눌러야 다른 기기에도 보입니다.' : '새로 고친 내용이 없습니다.';
    $('discardBtn').hidden = !ch.length;
    document.querySelectorAll('#saveBtn,[data-act="save"]').forEach(function (b) { b.disabled = saving || !ch.length; b.textContent = saving ? '저장 중…' : '저장'; });
  }
  function renderNotice() {
    $('notice').innerHTML = old ? '<div class="old"><strong>' + esc(new Date(old.date).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' })) + ' 버전을 보는 중</strong><div class="row"><button type="button" class="btn" data-act="restore1">' + esc(ui.vid) + '만 되돌리기</button><button type="button" class="btn" data-act="restoreall">전체 되돌리기</button><button type="button" class="btn" data-act="closeold">최신으로</button></div></div>' :
      ui.stale ? '<div class="old"><strong>다른 기기에서 저장한 내용이 있습니다.</strong><p>불러와도 이 기기에서 고친 내용은 그대로 남습니다.</p><div class="row"><button type="button" class="btn primary" data-act="reload">불러오기</button></div></div>' :
      ui.saved && st && ui.saved.month === st.month && !S.changed(st).length ? '<div class="old saved"><strong>' + icon('check', 17) + esc(ui.saved.ids.join(', ')) + ' 저장했습니다 · ' + esc(ui.saved.at.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })) + '</strong><div class="row"><button type="button" class="btn" data-act="undosave">저장 취소</button><button type="button" class="plain" data-act="savedok">닫기</button></div></div>' :
      st && !st.live && !st.isNew ? '<div class="old"><strong>최신본을 확인하지 못했습니다.</strong><p>이 기기에서 볼 수 있는 ' + esc(st.data.updatedAt) + ' 저장본입니다. 인터넷이 연결되면 다시 확인합니다.</p></div>' : '';
  }
  // 내용 길이에 맞춰 입력칸 높이를 늘린다. 휴대폰에서 칸 안쪽 스크롤은 쓰기 어렵다.
  function grow(t) { t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; }

  /*
   * 화면 아래 고정 자리는 하나뿐이고, 무엇을 보일지는 여기서만 정한다.
   * 연습에 읽을 대사가 있으면 재생기, 프롬프터에서 고른 것이 있으면 합본 바, 그 밖에는 아무것도 없다.
   */
  function renderBottom() {
    renderMerge();
    var audio = ui.view === 'practice' && lineList().length > 0, merge = ui.view === 'prompter' && picked().length > 0;
    $('audio').hidden = !audio; $('mergeBar').hidden = !merge;
    $('bottomSlot').className = audio ? 'player' : 'bundle';
    $('bottomSlot').hidden = !audio && !merge;
    updatePlayer(); H.ui.measure();
  }

  /* ---------- 누른 자리 지키기 ----------
   * 단추를 누르면 화면을 다시 그리거나 다른 질문이 접히면서 보던 곳이 밀린다.
   * 누르기 직전에 단추와 그 둘레의 위치를 적어 두었다가(mark), 그린 뒤 같은 자리로 되돌린다(settle).
   */
  var spot = null;
  function mark(b) {
    var m = $('main'), a = b.closest('[id]');
    if (!m.contains(b)) { spot = null; return; }
    var bar = b.closest('.editbar,.candidate,.req,.rq');
    spot = { t: performance.now(), b: b, id: a && a !== m ? a.id : '', act: b.dataset.act, c: b.dataset.c, top: b.getBoundingClientRect().top,
      bar: bar ? bar.className.split(' ')[0] : '', barTop: bar ? bar.getBoundingClientRect().top : 0, scopeTop: a ? a.getBoundingClientRect().top : 0 };
  }
  function settle() {
    var s = spot, scope = s && s.id ? $(s.id) : null, n = null, was = 0;
    spot = null;
    // 누른 지 오래된 기록은 쓰지 않는다(자동 새로 고침이 엉뚱한 곳으로 끌고 가지 않게).
    if (!s || performance.now() - s.t > 1500) return false;
    if (document.contains(s.b) && s.b.getClientRects().length) { n = s.b; was = s.top; }
    else if (scope) {
      var same = s.act && s.c ? scope.querySelector('[data-act="' + s.act + '"][data-c="' + CSS.escape(s.c) + '"]') : null;
      var bar = s.bar === 'editbar' || s.bar === 'rq' ? scope.querySelector('.' + s.bar) : null;
      if (same && same.getClientRects().length) { n = same; was = s.top; }
      else if (bar) { n = bar; was = s.barTop; }
      else { n = scope; was = s.scopeTop; }
    }
    if (!n) return false;
    var d = n.getBoundingClientRect().top - was;
    if (Math.abs(d) > 1) root.scrollBy({ top: d, behavior: 'instant' });
    // 고치던 칸이 사라져 엉뚱한 곳이 보이면 그 질문의 답변 줄을 보여 준다.
    var r = n.getBoundingClientRect();
    if (r.bottom < 70 || r.top > root.innerHeight - 40) { var e = scope && (scope.querySelector('.editbar') || scope); if (e) e.scrollIntoView({ block: 'center', behavior: 'instant' }); }
    return true;
  }
  root.addEventListener('wheel', function () { spot = null; }, { passive: true });
  root.addEventListener('touchmove', function () { spot = null; }, { passive: true });

  // 확인할 곳으로 바로 간다: 그 영상의 검수 화면을 열고, 질문을 펴고, 확인 상자(없으면 질문)를 화면 가운데에 두고 잠깐 강조한다.
  function goTo(vid, qNo) {
    var v = video(vid); if (!v) return;
    if (!qNo) { var first = openChecks(v)[0] || items(v).filter(function (it) { return needsLook(v, it); })[0]; qNo = first && first.qNo; }
    H.ui.closeSheet(); ui.view = 'review'; ui.vid = vid; ui.only = false;
    if (qNo) ui.fold[vid + '-q' + qNo] = true;
    render();
    var q = qNo && $(vid + '-q' + qNo), t = q && (q.querySelector('.req.check:not(.done)') || q.querySelector('.req') || q.querySelector('.rq'));
    if (!t) return;
    t.scrollIntoView({ block: 'center', behavior: 'instant' }); H.ui.shrink();
    t.classList.add('flash'); setTimeout(function () { t.classList.remove('flash'); }, 2200);
  }

  function render(keepScroll) {
    var y = root.scrollY;
    H.tts.stop();
    if (!video(ui.vid)) ui.vid = data().videos.length ? data().videos[0].id : null;
    if (ui.shown !== st.month + ui.vid) { ui.shown = st.month + ui.vid; ui.pos = 0; }
    document.body.dataset.view = ui.view; document.body.classList.toggle('notrans', !ui.trans);
    document.querySelectorAll('#tabs button').forEach(function (b) { if (b.dataset.view === ui.view) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    renderChips(); renderMini(); renderNotice();
    var v = video(ui.vid), m = $('main');
    if (ui.view === 'manage') m.innerHTML = manageView();
    else if (!v) m.innerHTML = '<p class="panel guideBox">이 달에는 아직 영상이 없습니다. 관리 탭에서 엑셀을 가져와 주세요.</p>';
    else if (ui.view === 'practice') m.innerHTML = strip() + practiceVideo(v) + pager(v);
    else if (ui.view === 'review') m.innerHTML = strip() + reviewVideo(v) + pager(v);
    else m.innerHTML = strip() + prompterView();
    var cur = m.querySelector('.strip [aria-current]'); if (cur) cur.parentNode.scrollLeft = cur.offsetLeft - cur.parentNode.clientWidth / 2 + cur.offsetWidth / 2;
    renderSave(); renderBottom();
    m.querySelectorAll('textarea[data-path],textarea[data-edit]').forEach(grow);
    // 지금 보는 영상 주소를 남겨, 링크를 보내면 상대도 같은 화면이 열린다.
    history.replaceState(null, '', '#' + [st.month, ui.view, ui.vid].filter(Boolean).join('/'));
    root.scrollTo({ top: keepScroll ? y : 0, behavior: 'instant' });
    if (keepScroll) settle(); else spot = null;
    H.ui.shrink();
  }
  // 질문 하나를 다시 그린 뒤 그 질문이 화면에 남게 한다.
  function renderAt(id) { var had = !!spot; render(true); var t = $(id); if (!had && t && t.getBoundingClientRect().top < 60) t.scrollIntoView(); }

  function fillMonths(list) {
    // 저장 전인 새 달도 목록에 보여야 창을 닫았다 열었을 때 이어서 할 수 있다.
    S.draftMonths().concat(st ? [st.month] : []).forEach(function (m) { if (list.indexOf(m) < 0) list.unshift(m); });
    $('month').innerHTML = list.map(function (m) { return '<option value="' + esc(m) + '">' + esc(monthLabel(m)) + '</option>'; }).join('');
  }
  function openMonth(m, vid, quiet) {
    return S.open(m).then(function (s) {
      st = s; old = null; ui.vid = vid || null; ui.picked = {}; ui.history = null; ui.preview = null; ui.req = {}; ui.stale = false;
      if (!quiet) { ui.aiLog = null; ui.aiText = ''; ui.plan = null; pickEmpty(); }
      $('month').value = m;
      // 고치던 질문이 그 사이 없어졌으면 편집 중 표시도 지운다.
      if (ui.edit && ui.edit.month === m && !(video(ui.edit.vid) && items(video(ui.edit.vid)).some(function (it) { return it.qNo === ui.edit.qNo; }))) { ui.edit = null; keepEdit(); }
      render();
      if (!quiet && S.changed(st).length) H.toast('저장하지 않은 수정을 이어서 불러왔습니다.');
    });
  }

  /* ---------- 동작 ---------- */
  function changeMonth(m) { return openMonth(m).catch(function (err) { fail(err); $('month').value = st.month; }); }
  function at(path) { return path.split('.').reduce(function (o, k) { return o[k]; }, st.data); }
  function pickVideos(ids) { return ids.split(',').map(video); }
  function fail(e) { H.toast(e.message || String(e)); }

  var actions = {
    /* --- 화면 이동과 시트 --- */
    closesheet: function () { H.ui.closeSheet(); },
    menu: function () { H.ui.sheet('화면 선택', '<nav aria-label="화면 선택">' + $('tabs').innerHTML + '</nav><button type="button" class="option" data-act="months">' + icon('calendar') + ' ' + esc(monthLabel(st.month)) + ' ' + icon('down') + '</button>'); },
    videos: function () { H.ui.sheet('촬영 대본', videoList()); },
    months: function () {
      H.ui.sheet('촬영 월 선택', Array.prototype.map.call($('month').options, function (o) { return '<button type="button" class="option" data-act="month" data-v="' + esc(o.value) + '">' + esc(o.textContent) + (o.value === st.month ? icon('check') : '') + '</button>'; }).join(''));
    },
    month: function (b) { H.ui.closeSheet(); changeMonth(b.dataset.v); },
    directions: function () { var v = video(ui.vid); H.ui.sheet('촬영 방향', shootGuide(v) + (v.notesKo || v.notesEn ? '<div class="guide"><h3>참고</h3><p>' + two(v.notesKo, v.notesEn) + '</p></div>' : ''), 'side'); },
    translate: function (b) { ui.trans = !ui.trans; b.setAttribute('aria-checked', ui.trans); document.body.classList.toggle('notrans', !ui.trans); },
    meta: function () { metaSheet(video(ui.vid)); },
    help: function () {
      H.ui.sheet('Desview에서 불러오기', '<div class="guide"><h3>복사해 붙여 넣기</h3><p>카드의 복사를 누르고 Desview 앱의 새 대본에 붙여 넣으세요.</p><h3>파일로 불러오기</h3><p>.txt를 눌러 내려받은 뒤, Desview 앱에서 파일 불러오기로 같은 이름의 파일을 고르세요.</p>' +
        '<p>휴대폰용은 갤럭시 S25 엣지를 세로로 볼 때에 맞춰 호흡 단위로 줄을 나눕니다. 줄이 앱에서 또 접히면 글자 크기를 조금 줄여 주세요.</p></div>');
    },

    /* --- 하단 재생기 --- */
    settings: function () { $('settings').showModal(); },
    play: function () {
      var ls = lineList();
      if (document.querySelector('#main .playing')) { H.tts.stop(); return; }
      if (ui.pos >= ls.length - 1) ui.pos = 0;   // 끝까지 들은 뒤에는 처음부터 다시 듣는다.
      H.ui.follow(); H.tts.reveal(ls[ui.pos]); H.tts.play(ls.slice(ui.pos));
    },
    prev: function () { step(-1); },
    next: function () { step(1); },
    speed: function () {
      H.ui.sheet('재생 속도', Array.prototype.map.call($('rate').options, function (o) { return '<button type="button" class="option" data-act="setrate" data-v="' + o.value + '">' + esc(o.textContent) + (o.value === $('rate').value ? icon('check') : '') + '</button>'; }).join(''));
    },
    setrate: function (b) { $('rate').value = b.dataset.v; $('rate').dispatchEvent(new Event('change', { bubbles: true })); H.ui.closeSheet(); H.toast('다음 문장부터 ' + $('speedBtn').textContent + ' 속도로 읽습니다.'); },

    /* --- 답변 직접 수정 --- */
    edit: function (b) {
      var it = at(b.dataset.path), v = video(ui.vid);
      (unapplied() ? ask(editName() + '에 적용하지 않은 수정이 있습니다. 그 수정을 버리고 이 질문을 고칠까요?', '버리고 고치기') : Promise.resolve(true)).then(function (ok) {
        if (!ok) return;
        var lines = plain(it.answers); if (!lines.length) lines.push({ en: '', ko: '' });
        ui.edit = { month: st.month, vid: v.id, qNo: it.qNo, path: b.dataset.path, lines: lines, was: JSON.stringify(lines) }; keepEdit();
        var had = !!spot; render(true); var t = document.querySelector('.editor'); if (t && !had) t.scrollIntoView();
      });
    },
    add: function () { ui.edit.lines.push({ en: '', ko: '' }); keepEdit(); render(true); var t = document.querySelectorAll('.editor .pair'); t[t.length - 1].querySelector('textarea').focus(); },
    del: function (b) { ui.edit.lines.splice(+b.dataset.i, 1); keepEdit(); render(true); },
    hear: function (b) {
      var t = ui.edit.lines[+b.dataset.i].en.trim();
      if (!t) { H.toast('먼저 영어 문장을 적어 주세요.'); return; }
      b.setAttribute('data-tts', t); if (b.classList.contains('playing')) H.tts.stop(); else H.tts.play([b]);
    },
    canceledit: function () { var id = ui.edit.vid + '-q' + ui.edit.qNo; ui.edit = null; keepEdit(); renderAt(id); },
    applyedit: function () {
      var e = ui.edit, v = video(e.vid), it = v && items(v).find(function (x) { return x.qNo === e.qNo; });
      if (!it) { H.toast('질문이 바뀌어 수정을 넣지 못했습니다.'); return; }
      var lines = e.lines.map(function (l) { return { en: l.en.trim(), ko: l.ko.trim() }; }), wasApproved = v.status === 'approved';
      ui.edit = null; keepEdit();
      // 열었다가 그대로 닫은 것은 수정이 아니다. 승인도 풀지 않는다.
      if (JSON.stringify(lines) !== JSON.stringify(it.answers)) {
        it.answers = lines; it.isCustomEdited = true; touch(v);
        if (!wasApproved) H.toast('Q' + it.qNo + '에 수정본을 적용했습니다. 저장을 눌러야 다른 기기에도 보입니다.');
      }
      renderAt(v.id + '-q' + it.qNo);
    },
    compare: function () { ui.cmp = !ui.cmp; render(true); },
    save: function () { save(); },

    /* --- 프롬프터 --- */
    all: function () { var on = picked().length !== printable().length; ui.picked = {}; if (on) printable().forEach(function (v) { ui.picked[v.id] = true; }); render(true); },
    clear: function () { ui.picked = {}; render(true); },
    more: function (b) {
      var ids = esc(b.dataset.ids), vs = pickVideos(b.dataset.ids), share = H.prompter.canShare();
      H.ui.sheet(vs.length > 1 ? '선택 합본 · ' + vs.length + '편' : vs[0].id + ' · 더보기', '<button type="button" class="option" data-act="preview" data-ids="' + ids + '">' + icon('eye') + '미리보기</button><button type="button" class="option" data-act="share" data-ids="' + ids + '"' + (share ? '' : ' disabled') + '>' + icon('share') + '공유</button>' +
        (share ? '' : '<p class="muted">이 브라우저는 파일 공유를 지원하지 않습니다. .txt나 복사를 써 주세요.</p>'));
    },
    width: function (b) { H.prompter.setMode(b.dataset.v); render(true); },
    guide: function (b) { H.ui.closeSheet(); ui.view = 'practice'; ui.vid = b.dataset.id; render(); },
    badge: function (b) { var it = at(b.dataset.path), v = video(ui.vid), o = v.badgeOptions[+b.dataset.i]; it.badge = it.badge && it.badge.en === o.en ? null : plain(o); touch(v); render(true); },
    choose: function (b) {
      var it = at(b.dataset.path), v = video(ui.vid), c = it.candidates.find(function (x) { return x.id === b.dataset.c; }), mine = isEditing(v, it);
      // 직접 고친 답변은 다른 곳에 없으므로, 다른 안으로 덮기 전에 반드시 묻는다. 고치던 중인 글도 마찬가지다.
      ((it.isCustomEdited && it.answers.length) || (mine && unapplied()) ? ask('직접 고친 답변이 ' + c.id + '안으로 바뀝니다. 계속할까요?', '바꾸기') : Promise.resolve(true)).then(function (ok) {
        if (!ok) return;
        if (mine) { ui.edit = null; keepEdit(); }
        it.answers = plain(c.lines); it.selectedCandidateId = c.id; it.isCustomEdited = false;
        if (c.badge) it.badge = plain(c.badge);
        var wasApproved = v.status === 'approved';
        touch(v); renderAt(v.id + '-q' + it.qNo);
        if (!wasApproved) H.toast('Q' + it.qNo + '에 ' + c.id + '안을 적용했습니다.');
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
    jump: function (b) { goTo(b.dataset.id, b.dataset.q); },
    undosave: undoSave,
    savedok: function () { ui.saved = null; renderNotice(); },
    lang: function (b) { var v = video(ui.vid); if (v.answerLang === b.dataset.v) return; v.answerLang = b.dataset.v; touch(v); render(true); },
    approve: function () {
      var v = video(ui.vid), bad = needsAnswers(v) ? blockers(v) : [];
      if (unapplied(st.month) && ui.edit.vid === v.id) { H.toast('Q' + ui.edit.qNo + '에 적용하지 않은 수정이 있습니다. 수정 적용이나 취소를 먼저 눌러 주세요.'); showEdit(); return; }
      if (bad.length) { H.toast('답변이 비어 있어 승인할 수 없습니다: ' + bad.join(', ')); return; }
      var wait = items(v).filter(function (it) { return it.request && it.request.state === 'new'; }).map(function (it) { return 'Q' + it.qNo; });
      if (wait.length) { H.toast('아직 반영되지 않은 수정 요청이 있습니다: ' + wait.join(', ') + '. 반영을 기다리거나 요청을 취소해 주세요.'); return; }
      var chk = openChecks(v).map(function (it) { return 'Q' + it.qNo; });
      if (chk.length) { goTo(v.id, openChecks(v)[0].qNo); H.toast('원장님이 확인할 질문이 남아 있어 승인할 수 없습니다: ' + chk.join(', ') + '. 첫 번째로 이동했습니다.'); return; }
      v.status = 'approved'; touch(v, true); render(true); H.toast(v.id + ' 승인했습니다. 저장을 눌러야 다른 기기에도 보입니다.');
    },
    staff: function () { var v = video(ui.vid); v.status = 'staff'; touch(v, true); render(true); H.toast(v.id + '을 원장님 검수로 넘겼습니다. 저장을 눌러 주세요.'); },
    check: function (b) { var it = at(b.dataset.path), v = video(ui.vid); it.check.done = !it.check.done; touch(v, it.check.done); render(true); },
    only: function (b) { ui.only = b.dataset.v === '1'; render(true); },
    foldall: function (b) { var v = video(ui.vid), open = b.dataset.v === '1'; ui.multi = open; items(v).forEach(function (it) { ui.fold[v.id + '-q' + it.qNo] = open; }); render(true); },
    reload: function () { refresh(true); },
    unapprove: function () { var v = video(ui.vid), was = v.status; v.status = 'draft'; touch(v, true); render(true); H.toast(was === 'staff' ? '담당자 확인을 취소했습니다.' : v.id + ' 승인을 취소했습니다. 저장을 눌러야 다른 기기에도 보입니다.'); },
    // 내려받기·복사·미리보기·공유는 모두 같은 H.prompter.text() 결과를 쓴다. 화면의 번역 숨김이나 접힘은 영향을 주지 않는다.
    txt: function (b) {
      var vs = pickVideos(b.dataset.ids), file = H.prompter.fileName(st.month, vs);
      try { H.prompter.download(file, H.prompter.text(vs)); H.toast(file + ' 다운로드를 요청했습니다.'); } catch (e) { H.toast('파일을 만들지 못했습니다. 복사를 써 주세요.'); }
    },
    share: function (b) {
      var vs = pickVideos(b.dataset.ids);
      H.prompter.share(H.prompter.fileName(st.month, vs), H.prompter.text(vs)).then(H.ui.closeSheet, function (e) { if (e.name !== 'AbortError') H.toast('공유하지 못했습니다. .txt나 복사를 써 주세요.'); });
    },
    copytxt: function (b) {
      var vs = pickVideos(b.dataset.ids), keep = b.innerHTML;
      copyText(H.prompter.text(vs), vs.map(function (v) { return v.id; }).join(', ') + ' 대본을 복사했습니다. Desview에 붙여 넣으세요.').then(function (ok) {
        if (!ok) return;
        b.innerHTML = icon('check', 17) + '복사됨'; setTimeout(function () { b.innerHTML = keep; }, 1800);
      });
    },
    preview: function (b) {
      var vs = pickVideos(b.dataset.ids);
      H.ui.sheet(H.prompter.fileName(st.month, vs), '<div class="previewText"><small>' + (H.prompter.mode() === 'phone' ? '휴대폰용 짧은 줄' : '넓은 화면용 긴 줄') + '</small><pre>' + esc(H.prompter.text(vs)) + '</pre></div>', true);
    },
    json: function () { H.prompter.download(st.month + '.json', JSON.stringify(st.data, null, 2) + '\n', 'application/json'); H.toast(st.month + '.json 다운로드를 요청했습니다.'); },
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
      if (!list.length) { H.toast(Object.keys(ui.ai || {}).some(function (k) { return ui.ai[k]; }) ? '고른 대본은 이미 다 채워져 있습니다.' : '먼저 채울 대본을 골라 주세요.'); return; }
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
        ui.aiLog = [bad.length ? '일부를 채우지 못했습니다. 다시 누르면 빠진 것만 이어서 채웁니다.' : '고른 대본의 번역과 답변을 모두 채웠습니다. 검수·수정 탭에서 확인하고 저장해 주세요.'].concat(bad.map(function (k) { return k + ': ' + failed[k]; }), logs);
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
      st.data = next; ui.aiText = '';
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
    if (!st || old || checking || document.hidden || Date.now() - checked < gap || Object.keys(ui.busy).length || saving) return;
    var asked = st; checking = true; checked = Date.now();
    S.isStale(st).then(function (yes) {
      if (!yes || st !== asked || old || saving) return;
      var a = document.activeElement, writing = S.changed(st).length || ui.edit || document.querySelector('dialog[open]') || Object.keys(ui.req).length || Object.keys(ui.busy).length || (a && /TEXTAREA|INPUT/.test(a.tagName)) || document.querySelector('.playing') || ui.aiText;
      if (writing) { ui.stale = true; renderNotice(); } else return refresh();
    }).finally(function () { checking = false; });
  }
  setInterval(function () { follow(S.token() ? 30000 : 300000); }, 15000);
  document.addEventListener('visibilitychange', function () { follow(10000); });
  root.addEventListener('focus', function () { follow(10000); });
  root.addEventListener('online', function () { checked = 0; follow(0); });

  function save() {
    if (saving) return;
    // 적용하지 않은 수정은 대본에 없으므로, 빠진 채 저장되지 않게 먼저 알린다.
    if (unapplied(st.month)) { H.toast(editName() + '에 적용하지 않은 수정이 있습니다. 수정 적용이나 취소를 먼저 눌러 주세요.'); showEdit(); return; }
    if (!S.token()) { ui.view = 'manage'; ui.fold['mg-token'] = true; render(); H.toast('저장하려면 먼저 "저장 연결"을 해 주세요. 수정한 내용은 이 기기에 남아 있습니다.'); return; }
    // 저장 직전의 저장본을 적어 두어, 저장한 뒤에도 '저장 취소'로 돌아갈 수 있게 한다.
    var working = st, before = S.copy(working.base), ids = S.changed(working); saving = true; renderSave();
    S.save(working, function (ids) { return ask(ids.join(', ') + '을 다른 기기에서도 다르게 고쳤습니다. 이 부분을 내 내용으로 바꿀까요? 다른 곳의 수정은 그대로 합쳐지고, 상대가 저장한 내용은 이전 버전에 남습니다.', '내 내용으로'); })
.then(function (ok) { if (ok) { ui.history = null; ui.stale = false; ui.saved = undoing ? null : { month: working.month, before: before, ids: ids, at: new Date() }; undoing = false; if (st === working) render(true); H.toast(ok.unapproved && ok.unapproved.length ? '저장했습니다. ' + ok.unapproved.join(', ') + '은 다른 기기의 수정이 합쳐져 승인이 풀렸습니다. 다시 확인해 주세요.' : '저장했습니다.'); } })
      .catch(fail).finally(function () { saving = false; undoing = false; renderSave(); });
  }
  // 방금 저장한 것을 저장 전으로 되돌린다. 되돌린 내용을 다시 저장하는 방식이라 방금 것도 이전 버전에 남는다.
  var undoing = false;
  function undoSave() {
    var u = ui.saved;
    if (!u || !st || st.month !== u.month || saving) return;
    ask('방금 저장한 ' + u.ids.join(', ') + '을(를) 저장하기 전 내용으로 되돌릴까요? 방금 저장한 내용은 관리 탭의 이전 버전에 남습니다.', '저장 취소').then(function (ok) {
      if (!ok) return;
      st.data.videos = st.data.videos.map(function (v) { return u.ids.indexOf(v.id) >= 0 && u.before[v.id] ? S.copy(u.before[v.id]) : v; });
      S.saveDraft(st); ui.saved = null; undoing = true; render(true); save();
    });
  }

  /* ---------- 이벤트 ---------- */
  document.addEventListener('click', function (e) {
    // 영상 목록의 '확인 N' 표시를 누르면 그 영상의 확인할 곳으로 바로 간다.
    var j = e.target.closest('[data-jumpv]');
    if (j) { goTo(j.dataset.jumpv); return; }
    var b = e.target.closest('button');   // 단추 안의 아이콘을 눌러도 단추를 찾는다.
    if (!b) return;
    if (b.dataset.view) { H.ui.closeSheet(); ui.view = b.dataset.view; render(); return; }
    if (b.dataset.vid) {
      H.ui.closeSheet(); ui.vid = b.dataset.vid; render();
      // 프롬프터는 한 화면에 모든 영상이 있으므로, 고른 영상의 카드로 내려가 잠깐 강조한다.
      var card = ui.view === 'prompter' && ($('exp-' + ui.vid) || document.querySelector('.guideonly [data-id="' + CSS.escape(ui.vid) + '"]'));
      if (card) { var box = card.closest('details'); if (box && !box.open) { box.open = true; ui.fold.guides = true; } card.scrollIntoView({ block: 'center', behavior: 'instant' }); H.ui.shrink(); card.classList.add('flash'); setTimeout(function () { card.classList.remove('flash'); }, 2200); }
      return;
    }
    if (b.dataset.act) {
      var act = b.dataset.act;
      mark(b);
      snap = UNDOABLE[act] && st && !old ? { month: st.month, json: JSON.stringify(st.data), edit: ui.edit } : null;
      actions[act](b);
      // 안내 글 없이 바뀌는 단추(확인함, 선택 배지 등)에도 되돌리기를 보여 준다.
      if (undo && performance.now() < undoUntil) H.toast(UNDO_TEXT[act] || '바꿨습니다.');
      return;
    }
    if (b.classList.contains('say')) { if (b.classList.contains('playing')) H.tts.stop(); else H.tts.play([b]); return; }
    if (b.classList.contains('listen')) {
      if (b.classList.contains('playing')) H.tts.stop();
      else { H.ui.follow(); H.tts.play(Array.prototype.slice.call($(b.dataset.scope).querySelectorAll('.line[data-tts]')), b); }
    }
  });
  // 글자를 넣는 동안에는 화면을 다시 그리지 않는다. 한글 조합이 끊기고 커서가 사라지기 때문이다.
  document.addEventListener('input', function (e) {
    var t = e.target, path = t.dataset.path;
    if (t.id === 'aiText') { ui.aiText = t.value; return; }
    if (t.dataset.edit && ui.edit) {
      ui.edit.lines[+t.dataset.i][t.dataset.edit] = t.value.replace(/\s*\n\s*/g, ' ');   // 한 칸은 한 문장이라 줄바꿈은 빈칸으로 바꾼다.
      $('editIssues').textContent = answerIssues(video(ui.edit.vid), { answers: ui.edit.lines }).join(' · ');
      grow(t); keepEdit(); return;
    }
    if (!path || !st) return;
    if (t.dataset.req) { ui.req[path][t.dataset.req] = t.value; grow(t); return; }   // '요청 담기'를 눌러야 대본에 들어간다.
    // 예전 달 데이터에는 촬영방향 영어 칸이 없을 수 있어, 처음 적을 때 만든다.
    var made = /^(videos\.\d+)\.directionsEn\./.exec(path);
    if (made && !at(made[1]).directionsEn) at(made[1]).directionsEn = [];
    var parts = path.split('.'), key = parts.pop();
    at(parts.join('.'))[key] = t.value.replace(/\s*\n\s*/g, ' ');
    grow(t); touch(video(ui.vid));
  });
  // 접고 편 상태를 기억해, 단추를 누를 때마다 다시 접히지 않게 한다.
  // 접힌 것을 펼 때: 누른 제목 줄의 자리를 적어 둔다(다른 질문이 접히면 위로 밀리기 때문).
  document.addEventListener('click', function (e) { var s = e.target.closest('summary'); if (s && !e.target.closest('button')) mark(s); }, true);
  document.addEventListener('toggle', function (e) {
    var t = e.target, k = t.dataset && t.dataset.fold;
    if (!k) return;
    ui.fold[k] = t.open;
    if (!t.open) return;
    t.querySelectorAll('textarea').forEach(grow);
    // 질문은 한 번에 하나만 펴서 화면이 길어지지 않게 한다. '모두 펼치기'를 누른 동안과 고치던 질문은 그대로 둔다.
    // 화면을 다시 그릴 때도 이 신호가 오므로, 방금 그 제목 줄을 직접 누른 경우에만 다른 질문을 접는다.
    if (t.classList.contains('rev') && !ui.multi && spot && spot.b.parentNode === t) {
      document.querySelectorAll('.rev[open]').forEach(function (d) { if (d !== t && !d.querySelector('.editor')) { d.open = false; ui.fold[d.dataset.fold] = false; } });
      settle();
    }
  }, true);
  document.addEventListener('change', function (e) {
    var t = e.target;
    // 체크만 바꾸고 화면 전체는 다시 그리지 않아, 누른 자리가 움직이지 않는다.
    if (t.dataset.change) ui.plan.off[t.dataset.change] = !t.checked;
    else if (t.dataset.pick) { ui.picked[t.dataset.pick] = t.checked; t.closest('article').classList.toggle('picked', t.checked); renderBottom(); }
    else if (t.dataset.ai) { ui.ai[t.dataset.ai] = t.checked; if ($('aiCount')) { var n = st.data.videos.filter(function (v) { return ui.ai[v.id]; }).length; $('aiCount').textContent = n + '편 선택'; if ($('makeLabel')) $('makeLabel').textContent = n ? '고른 ' + n + '편 번역·답변 채우기' : '대본을 먼저 골라 주세요'; } }
    else if (t.id === 'month') changeMonth(t.value);
    else if (t.id === 'rate') updatePlayer();
    else if (t.id === 'xlsx' && t.files[0]) {
      // 새 파일을 읽는 동안 앞 파일의 단추가 남아 있으면 옛 내용을 가져올 수 있어 먼저 지운다.
      ui.sheets = null; ui.plan = null; document.querySelectorAll('[data-act="sheet"]').forEach(function (b) { b.closest('.mg-line').remove(); });
      // 새 파일을 읽는 동안 앞 파일의 단추가 남아 있으면 옛 내용을 가져올 수 있어 먼저 지운다.
      ui.sheets = null; ui.plan = null; document.querySelectorAll('[data-act="sheet"]').forEach(function (b) { b.remove(); });
      H.importer.readFile(t.files[0]).then(function (s) { ui.sheets = s.reverse(); ui.log = s.length ? null : ['월 탭을 찾지 못했습니다.']; render(true); }).catch(fail);
    }
  });
  $('saveBtn').addEventListener('click', save);
  // 번역·참고 시트에서 고친 내용은 시트를 닫을 때 화면에 반영한다.
  $('modal').addEventListener('close', function () { if (ui.meta) { ui.meta = false; render(true); } });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) H.tts.stop(); });
  document.querySelector('.skip').addEventListener('click', function (e) { e.preventDefault(); $('main').focus(); });
  $('stopBtn').addEventListener('click', H.tts.stop);
  $('discardBtn').addEventListener('click', function () {
    ask('저장하지 않은 수정을 모두 버립니다. 되돌릴 수 없습니다.', '버리기').then(function (ok) {
      if (!ok) return;
      var isNew = st.isNew; S.dropDraft(st.month);
      if (ui.edit && ui.edit.month === st.month) { ui.edit = null; keepEdit(); }
      if (isNew) location.replace(location.pathname); else openMonth(st.month, ui.vid).catch(fail);
    });
  });

  /* ---------- 시작 ---------- */
  H.ui.start();
  H.tts.bindControls();
  ui.edit = loadEdit();
  // 인터넷이 끊겨도 열리게 화면 파일을 보관한다(sw.js). 지원하지 않는 브라우저에서는 그냥 넘어간다.
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () { /* 없어도 쓰는 데 지장 없다 */ });
  S.read('data/months.json').then(function (r) {
    fillMonths(r.data.slice());
    var h = location.hash.slice(1).split('/'), known = Array.prototype.some.call($('month').options, function (o) { return o.value === h[0]; });
    if (['practice', 'review', 'prompter', 'manage'].indexOf(h[1]) >= 0) ui.view = h[1];
    return openMonth(known ? h[0] : $('month').value, h[2]);
  }).catch(function (e) { $('main').innerHTML = '<p class="empty">' + esc(e.message) + '</p>'; });
})(window);
