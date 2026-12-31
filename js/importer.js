/*
 * importer.js — 신메디컬 .xlsx의 월 탭을 초안 데이터(JSON)로 바꾸고,
 *               AI에게 줄 3안 프롬프트를 만들고, AI가 준 결과를 검사해 넣는다.
 * 원칙: 신메디컬 영어 원문은 바꾸지 않는다. 명백한 오타만 고치고 고친 곳을 알린다.
 *       업로드 폴더 링크·진행 상태·마감일 같은 운영 정보는 공개 저장소에 올라가므로 읽지 않는다.
 */
(function (root) {
  'use strict';
  var H = root.Haru = root.Haru || {};

  // 탭마다 열 순서가 달라서(11월 탭은 유형과 예시가 바뀌어 있음) 위치가 아니라 이름으로 찾는다.
  var COLUMNS = { title: /^영상\s*제목/, format: /^형식/, type: /^영상\s*유형/, hook: /^훅/, dir: /^촬영\s*방향/, body: /^콘텐츠/, closing: /^마무리/, note: /^비고/, ref: /^예시\s*영상/ };
  var TYPOS = [[/rejuvination/g, 'rejuvenation'], [/Rejuvination/g, 'Rejuvenation'], [/vise versa/g, 'vice versa']];
  var CANDIDATES = [['A', '간결·담백형'], ['B', '친절·안심형'], ['C', '주의 강조형']];

  function lines(s) { return String(s || '').replace(/\r\n?/g, '\n').split('\n').map(function (l) { return l.trim(); }).filter(Boolean); }

  // 바깥쪽을 통째로 감싼 따옴표만 벗긴다. 안쪽 따옴표는 원문의 일부라 남긴다.
  function unquote(s) {
    var m = /^["“]([\s\S]*)["”]$/.exec(s.trim());
    return m && !/["“”]/.test(m[1]) ? m[1].trim() : s.trim();
  }

  // 영어 단어가 조금 섞인 한국어 문장도 한국어로 본다("보톡스(Botox)는…").
  function isKo(s) { var h = (String(s).match(/[가-힣]/g) || []).length; return h > 0 && h * 2 >= (String(s).match(/[A-Za-z]/g) || []).length; }

  // 한 줄에 한 문장이어야 눌러 듣기와 번역 1:1 짝이 맞는다. "Dr. Jeong"에서 끊기지 않게 예외를 둔다.
  function sentences(text) {
    var out = [], cur = '';
    text.replace(/\s*\n\s*/g, ' ').split(/(\s+)/).forEach(function (w) {
      cur += w;
      if (/[.!?…]["”'’)]*$/.test(w) && !/^(Dr|Mr|Mrs|Ms|St|vs|e\.g|i\.e)\.$/i.test(w)) { out.push(cur.trim()); cur = ''; }
    });
    if (cur.trim()) out.push(cur.trim());
    // 이모지만 남은 조각은 앞 문장에 붙인다.
    return out.reduce(function (a, s) { if (a.length && !/[A-Za-z0-9가-힣]/.test(s)) a[a.length - 1] += ' ' + s; else a.push(s); return a; }, []);
  }

  /*
   * 한 칸에 영어와 한국어가 섞여 있으면 짝을 지어 {en, ko}로 만든다. 한쪽만 있으면 다른 쪽은 빈칸으로 두고,
   * missing()이 그 빈칸을 찾아 채우게 한다. 원문은 어느 언어든 그대로 둔다.
   */
  function pairUp(text, split) {
    var ls = lines(text), en = split(unquote(ls.filter(function (l) { return !isKo(l); }).join('\n'))), ko = split(unquote(ls.filter(isKo).join('\n'))), out = [];
    if (en.length && ko.length && en.length !== ko.length) return [{ en: en.join(' '), ko: ko.join(' ') }];   // 개수가 다르면 엉뚱한 짝이 되지 않게 통째로 묶는다.
    for (var i = 0; i < Math.max(en.length, ko.length); i++) out.push({ en: en[i] || '', ko: ko[i] || '' });
    return out;
  }

  /*
   * 한 영상에서 영어·한국어가 짝을 이뤄야 하는 모든 칸. 새 칸을 만들면 여기에만 더하면
   * 빠진 언어 알림과 AI 프롬프트에 함께 반영된다.
   */
  function slots(v) {
    var out = [];
    // 빈 배열은 값을 넣을 때만 만든다. 화면을 여는 것만으로 '수정됨'이 되지 않게 하기 위해서다.
    function add(k, label, koObj, koKey, enObj, enKey) {
      function put(o, key, x) { if (typeof o === 'string') { (v[o] = v[o] || [])[key] = x; } else o[key] = x; }
      function get(o, key) { return ((typeof o === 'string' ? v[o] : o) || [])[key] || ''; }
      out.push({ k: k, label: label, ko: get(koObj, koKey), en: get(enObj, enKey),
        setKo: function (x) { put(koObj, koKey, x); }, setEn: function (x) { put(enObj, enKey, x); } });
    }
    add('title', '제목', v, 'titleKo', v, 'titleEn');
    add('type', '영상유형', v, 'typeLabel', v, 'typeEn');
    (v.directionsKo || []).forEach(function (_, i) { add('directions.' + i, '촬영방향 ' + (i + 1), v.directionsKo, i, 'directionsEn', i); });
    [['hook', '훅'], ['intro', '소개'], ['closing', '마무리']].forEach(function (g) { v[g[0]].forEach(function (l, i) { add(g[0] + '.' + i, g[1] + ' ' + (i + 1), l, 'ko', l, 'en'); }); });
    (v.contentNote || []).forEach(function (_, i) { add('note.' + i, '안내', 'contentNoteKo', i, v.contentNote, i); });
    v.sections.forEach(function (s, si) {
      add('section.' + si, '섹션 ' + (si + 1), s, 'sectionTitleKo', s, 'sectionTitle');
      s.items.forEach(function (it) {
        add('q' + it.qNo, 'Q' + it.qNo + ' 질문', it.question, 'ko', it.question, 'en');
        it.answers.forEach(function (a, i) { add('q' + it.qNo + '.answer.' + i, 'Q' + it.qNo + ' 답변 ' + (i + 1), a, 'ko', a, 'en'); });
      });
    });
    add('notes', '참고', v, 'notesKo', v, 'notesEn');
    if (!v.hasDialogue) { add('summary', '영상 설명', v, 'summaryKo', v, 'summaryEn'); add('prep', '준비물', v, 'prepKo', v, 'prepEn'); }
    return out;
  }
  // 한쪽 언어만 있는 칸. 둘 다 빈칸이면 번역할 것이 없으므로 뺀다.
  function missing(v) {
    return slots(v).filter(function (s) { return !s.ko !== !s.en; }).map(function (s) {
      var lang = s.en ? 'ko' : 'en';
      return { k: s.k + '.' + lang, label: s.label, lang: lang, from: s.en || s.ko, set: lang === 'ko' ? s.setKo : s.setEn };
    });
  }

  /*
   * 훅·마무리 칸을 문장으로 나눈다. kind로 구분하는 이유:
   *   speech  = 원장님이 말하는 대사
   *   caption = 화면 자막(말하지 않지만 들어 볼 수는 있음)
   *   action  = "Dr. Jeong waves…" 같은 동작 지시(읽지도 듣지도 않음)
   */
  function spoken(raw) {
    var s = String(raw || '').trim();
    if (!s || /^\((No spoken|없음)/i.test(s)) return [];
    var kind = 'speech', m;
    if ((m = /^(On-screen (text|caption)|Closing (on-screen )?text( overlay)?|Opening text|화면\s*자막)\s*:\s*/i.exec(s))) { kind = 'caption'; s = s.slice(m[0].length); }
    else {
      s = s.replace(/^(Ending|CTA|Introduction|마무리|소개)\s*:\s*/gim, '');
      if (/^(정 원장님(이|께서)|Dr\.? Jeong|The doctor|Ends? with|No spoken)/i.test(s)) kind = 'action';
    }
    return pairUp(s, sentences).map(function (p) {
      var l = { en: p.en, ko: p.ko, speak: kind === 'speech' };
      if (kind !== 'speech') l.kind = kind;
      if (!p.en) l.src = 'ko';   // 원문이 한국어라는 표시. 검수 화면에서 원문 대신 영어 칸을 고치게 한다.
      return l;
    });
  }

  function typeOf(label, isLong) {
    if (isLong) return 'longform';
    if (/티어|tier|순위/i.test(label)) return 'tier_list';
    if (/O\s*\/\s*X|OX|Myth/i.test(label)) return 'ox_quiz';
    if (/밸런스|This or That/i.test(label)) return 'this_or_that';
    if (/빠른 질문|Rapid/i.test(label)) return 'rapid';
    if (/트렌드|ASMR|무대사/i.test(label) && !/토킹/.test(label)) return 'trend';
    return 'talking';
  }

  // 말하지 않는 영상은 프롬프터 파일과 3안이 필요 없다.
  function isSilent(label, hook) {
    return /무언|무음|무대사|대사 없음/.test(label) || (/트렌드/.test(label) && !/토킹/.test(label)) || /^\(No spoken hook/i.test(hook);
  }

  function badgeOptions(type, dir) {
    if (type === 'ox_quiz') return [{ en: 'O', ko: 'O' }, { en: 'X', ko: 'X' }];
    if (type !== 'tier_list' && type !== 'this_or_that') return [];
    var out = [], re = /([A-Z0-9][A-Z0-9'\- ]*[A-Z])\s*\(([^)]*[가-힣][^)]*)\)/g, m;
    while ((m = re.exec(dir))) if (!out.some(function (o) { return o.en === m[1]; })) out.push({ en: m[1], ko: m[2].trim() });
    return out;
  }

  // 콘텐츠 칸을 섹션과 질문으로 나눈다. 어디에도 안 맞는 줄은 버리지 않고 contentNote에 남긴다.
  function parseBody(raw) {
    var res = { intro: [], sections: [], note: [], opening: [] }, sec = null, item = null, no = 0;
    function open(title) { sec = { sectionTitle: title, sectionTitleKo: '', items: [] }; res.sections.push(sec); item = null; }
    lines(raw).forEach(function (l) {
      var m;
      if ((m = /^Introduction\s*:/i.exec(l))) { res.intro = res.intro.concat(spoken(l)); item = null; return; }
      if (/^Opening text\s*:/i.test(l)) { res.opening = spoken(l); return; }
      if (/^Section\s*\d+/i.test(l) || (/:$/.test(l) && !/^(\d+[.)]|[•·→\-])\s*/.test(l))) {
        // "Questions:" 바로 뒤에 "Section 1"이 오면 앞의 빈 제목은 필요 없다.
        if (sec && !sec.items.length) res.sections.pop();
        open(l.replace(/:$/, ''));
        return;
      }
      if ((m = /^(\d+[.)]\s+|[•·→\-]\s*)/.exec(l)) || /^(👉|❌|✅|Closing question)/.test(l)) {
        if (!sec) open('');
        item = { qNo: ++no, question: { en: m ? l.slice(m[0].length) : l, ko: '' }, badge: null, candidates: [], recommended: null, selectedCandidateId: null, isCustomEdited: false, answers: [] };
        if (isKo(item.question.en)) item.question = { en: '', ko: item.question.en, src: 'ko' };
        sec.items.push(item);
        return;
      }
      if (item && isKo(l) && item.question.en) item.question.ko += (item.question.ko ? ' ' : '') + l;
      else if (item && !isKo(l) && !item.question.en) item.question.en = l;
      else if (item) item.question[item.question.en ? 'en' : 'ko'] += '\n' + l; else res.note.push(l);
    });
    res.sections = res.sections.filter(function (s) { return s.items.length; });
    return res;
  }

  function monthOf(sheet) {
    for (var i = 0; i < Math.min(3, sheet.rows.length); i++) {
      var m = /(\d{4})년\s*(\d{1,2})월/.exec(sheet.rows[i].join(' '));
      if (m) return m[1] + '-' + ('0' + m[2]).slice(-2);
    }
    return null;
  }

  function parseSheet(sheet) {
    var month = monthOf(sheet), log = [], col = {};
    var h = sheet.rows.findIndex(function (r) { return r.some(function (c) { return COLUMNS.title.test(String(c).trim()); }); });
    if (!month || h < 0) throw new Error('"' + sheet.name + '" 탭에서 월 이름이나 "영상 제목" 열을 찾지 못했습니다.');
    Object.keys(COLUMNS).forEach(function (k) { col[k] = sheet.rows[h].findIndex(function (c) { return COLUMNS[k].test(String(c).trim()); }); });
    var noCol = ['title', 'format', 'type', 'dir', 'body'].filter(function (k) { return col[k] < 0; });
    if (noCol.length) throw new Error('"' + sheet.name + '" 탭에 필요한 열이 없습니다: ' + noCol.join(', '));

    var n = { short: 0, long: 0 }, videos = [];
    sheet.rows.slice(h + 1).forEach(function (r) {
      var cache = {};   // 같은 칸을 두 번 읽어도 오타 기록이 한 번만 남게 한다.
      function cell(k) {
        if (cache[k] != null) return cache[k];
        var s = col[k] < 0 ? '' : String(r[col[k]] == null ? '' : r[col[k]]).trim();
        TYPOS.forEach(function (t) { if (t[0].test(s)) { t[0].lastIndex = 0; s = s.replace(t[0], t[1]); log.push('오타 수정: "' + t[1] + '" (' + cell0 + ')'); } t[0].lastIndex = 0; });
        return (cache[k] = s);
      }
      var cell0 = String(r[col.title] || '').trim();
      if (!cell0) return;
      var fmt = /롱폼|long/i.test(cell('format')) ? 'long' : 'short', label = cell('type'), dir = cell('dir');
      var type = typeOf(label, fmt === 'long'), body = parseBody(cell('body')), silent = isSilent(label, cell('hook'));
      var dirs = pairUp(dir, lines), note = { ko: lines(cell('note')).filter(isKo).join(' '), en: lines(cell('note')).filter(function (l) { return !isKo(l); }).join(' ') };
      var v = {
        id: (fmt === 'long' ? 'LF' : 'SF') + ('0' + (++n[fmt])).slice(-2), format: fmt, type: type,
        typeLabel: label.replace(/\(롱폼,\s*/, '(').replace(/,?\s*Long form\)/i, ')').replace(/\s*\(\)/, ''),
        titleKo: isKo(cell('title')) ? cell('title') : '', titleEn: isKo(cell('title')) ? '' : cell('title'), hasDialogue: !silent, answerLang: 'en', status: 'draft',
        directionsKo: dirs.map(function (d) { return d.ko; }), directionsEn: dirs.map(function (d) { return d.en; }), hook: body.opening.concat(spoken(cell('hook'))), intro: body.intro, sections: body.sections,
        closing: spoken(cell('closing')), notesKo: note.ko, notesEn: note.en, typeEn: isKo(label) ? '' : label,
        // 링크가 없는 칸에는 "제공되지 않았습니다" 같은 안내문이 들어 있어 주소만 골라낸다.
        referenceUrl: (/https?:\/\/\S+/.exec(cell('ref')) || [''])[0]
      };
      // 이유 설명 없이 고르기만 하는 밸런스 게임은 현장에서 답하므로 3안을 만들지 않는다.
      if (/밸런스/.test(label) || /no explanation/i.test(cell('body'))) v.freeAnswer = true;
      if (body.note.length) v.contentNote = body.note;
      var opts = badgeOptions(type, dir);
      if (opts.length) v.badgeOptions = opts;
      if (!silent && !v.sections.length) log.push(v.id + ': 질문을 찾지 못했습니다. 원본 칸을 확인해 주세요.');
      // 대본이 없는 영상은 장면을 따라 찍어야 하므로, 무엇을 찍는지 적을 칸을 둔다(관리 탭의 AI나 검수 탭에서 채움).
      if (silent) { v.summaryKo = ''; v.summaryEn = ''; v.prepKo = ''; v.prepEn = ''; }
      if (type === 'trend' && !v.referenceUrl) log.push(v.id + ': 트렌드 영상인데 예시 영상 링크가 없습니다. 신메디컬에 확인해 주세요.');
      if (!silent && !v.hook.length) log.push(v.id + ': 훅이 비어 있습니다.');
      var gap = missing(v), noEn = gap.filter(function (g) { return g.lang === 'en'; }).length;
      if (gap.length) log.push(v.id + ': 영어가 없는 칸 ' + noEn + '개, 한국어가 없는 칸 ' + (gap.length - noEn) + '개. 아래 2번에서 AI로 채울 수 있습니다.');
      videos.push(v);
    });
    videos.sort(function (a, b) { return (a.format === 'long') - (b.format === 'long'); });   // 숏폼 전체 → 롱폼 전체
    var p = month.split('-');
    return { data: { month: month, title: p[0] + '년 ' + (+p[1]) + '월 신메디컬 촬영 대본', updatedAt: '', videos: videos }, log: log };
  }

  function readFile(file) {
    return file.arrayBuffer().then(function (buf) {
      return new Promise(function (ok, fail) {
        var w = new Worker('js/xlsx-worker.js');
        w.onmessage = function (e) {
          w.terminate();
          if (e.data.error) fail(new Error('엑셀 파일을 읽지 못했습니다: ' + e.data.error));
          else ok(e.data.sheets.filter(monthOf));
        };
        w.onerror = function () { w.terminate(); fail(new Error('엑셀 파일을 읽지 못했습니다.')); };
        w.postMessage(buf, [buf]);
      });
    });
  }

  /* ---------- AI 3안 프롬프트 ---------- */

  // 복사해 쓰는 프롬프트와 claude.js(바로 받기)가 같은 기준으로 쓰도록 규칙을 한곳에 둔다.
  var ANSWER_RULES = [
    '- 원장님 1인칭, 미국식 구어체. 짧은 문장과 쉬운 단어로, 외워 말하기 쉽게 쓴다.',
    '- 질문당 최대 3문장(빠른 질문은 1~2문장). lines 배열 한 칸에 한 문장만 넣고, 문장마다 한국어 번역(ko)을 붙인다.',
    '- 3안은 A 간결·담백형, B 친절·안심형, C 주의 강조형. 말투만 다르고 의학적 결론은 서로 같아야 한다.',
    '- 의학 표현은 보수적으로 쓴다(may, can, usually, depends on). 효과·기간을 보장하지 않고, 원본에 없는 수치·기간·제품명을 만들지 않는다.',
    '- 확실하지 않은 의학 내용은 답변에 넣지 말고 recommended.reasonKo에 "원장님 확인 필요: …"로 적는다.',
    '- 부위 하나보다 얼굴 전체의 균형, 원인 파악, 개인별 설계를 강조한다. 비교 질문은 "무엇이 더 좋은가"가 아니라 "무엇이 맞는가"로 답한다.',
    '- 호흡 표시(/), 대문자 강조, 이모지를 쓰지 않는다.'
  ];
  var STYLE_RULES = [
    '- 한국어는 존댓말로 자연스러운 대사체, 영어는 미국식 구어체로 쓴다.',
    '- 용어: thread lift 실리프팅 / threads 실 / filler 필러 / Botox 보톡스 / facelift 안면거상술 / collagen injections 콜라겐 주사 / smile lines 팔자주름 / downtime 회복 기간 / sagging 처짐 / volume loss 볼륨 감소 / Full Face Rejuvenation 풀페이스 리쥬버네이션 / Dr. Jeong 정 원장님(본인 소개는 "정 원장입니다") / Haru Clinic 하루클리닉'
  ];

  var LINE_RULE = '- 한국어는 존댓말로 자연스러운 대사체, 영어는 미국식 구어체로 쓴다. 한 문장은 한 문장으로 옮기고, 촬영방향의 번호와 ※ 표시는 그대로 둔다.';
  var GUIDE_RULE = '- summaryKo·prepKo 칸이 있으면(대본 없는 영상) summaryKo에 무엇을 어떻게 찍는 영상인지 2문장 이내로, prepKo에 준비물을 쉼표로 이어 적고, summaryEn·prepEn에 그 영어 번역을 적는다. 촬영방향과 참고에 있는 내용만 쓰고, 볼 수 없는 예시 영상의 내용은 추측하지 않는다.';

  // 여기서 AI를 직접 부르지 않는 이유: API비 0원 조건과, 공개 웹앱에 API 키를 둘 수 없기 때문이다.
  function prompt(videos) {
    var skeleton = {
      videos: videos.map(function (v) {
        var o = {
          id: v.id, translate: missing(v).reduce(function (t, m) { t[m.k] = ''; return t; }, {}),
          items: v.sections.reduce(function (a, s) { return a.concat(s.items); }, []).map(function (it) {
            var o = { qNo: it.qNo };
            if (v.badgeOptions) o.badge = { en: '', ko: '' };
            return o;
          })
        };
        if (!v.hasDialogue && !v.summaryKo && !v.summaryEn) { o.summaryKo = ''; o.summaryEn = ''; o.prepKo = ''; o.prepEn = ''; }
        return o;
      })
    };
    var src = videos.map(function (v) {
      return { id: v.id, 제목: v.titleKo, 유형: v.typeLabel, 답변필요: v.hasDialogue && !v.freeAnswer, 답변언어: v.answerLang, 촬영방향: v.directionsKo, 참고: v.notesKo || undefined,
        번역할것: missing(v).reduce(function (t, m) { t[m.k] = m.from; return t; }, {}),
        badge선택지: v.badgeOptions || undefined,
        sections: v.sections.map(function (s) { return { title: s.sectionTitle || s.sectionTitleKo, items: s.items.map(function (it) { return { qNo: it.qNo, question: it.question.en || it.question.ko }; }) }; }) };
    });
    return [
      '너는 하루클리닉 원장님 촬영 대본의 번역·답변 담당자다. 아래 [원본]에 한국어 번역을 붙이고, 질문마다 원장님 답변 3안을 만들어 JSON으로만 답한다.',
      '',
      '[답변 규칙]'
    ].concat(ANSWER_RULES, [
      '',
      '[번역 규칙]',
      '- translate에는 [원본]의 번역할것과 같은 이름의 칸이 있다. 이름이 .ko로 끝나면 한국어로, .en으로 끝나면 영어로 번역해 채운다. 빠뜨리는 칸이 없어야 한다.',
      LINE_RULE,
      STYLE_RULES[1],
      '- 원문은 어느 언어든 바꾸지 않는다. 고칠 점이 있어도 결과에 원문을 다시 쓰지 않는다.',
      '',
      '[출력 형식] 설명 없이 JSON 하나만 출력한다. 아래 틀의 빈칸을 채운다.',
      '- 답변필요가 true인 영상은 items마다 아래 두 항목을 더한다.',
      '  "candidates": [{"id":"A","lines":[{"en":"…","ko":"…"}]},{"id":"B","lines":[…]},{"id":"C","lines":[…]}],',
      '  "recommended": {"id":"A","reasonKo":"추천 이유 1~2문장"}',
      '- badge는 badge선택지 중 질문에 맞는 하나를 그대로 넣는다. 선택지가 없으면 badge를 쓰지 않는다.',
      '- 답변필요가 false이면 번역(과 badge)만 채운다.',
      GUIDE_RULE,
      '',
      JSON.stringify(skeleton),
      '',
      '[원본]',
      JSON.stringify(src, null, 1)
    ]).join('\n');
  }

  // AI가 앞뒤에 설명이나 ```json 표시를 붙여도 읽을 수 있게 첫 { 부터 마지막 } 까지만 쓴다.
  function parseAi(text) {
    var a = text.indexOf('{'), b = text.lastIndexOf('}');
    if (a < 0 || b < a) throw new Error('JSON을 찾지 못했습니다. AI 답변 전체를 붙여 넣어 주세요.');
    var o;
    try { o = JSON.parse(text.slice(a, b + 1)); } catch (e) { throw new Error('JSON 형식이 깨져 있습니다. 답변이 중간에 끊겼을 수 있으니 영상을 나눠서 다시 받아 주세요. (' + e.message + ')'); }
    if (!Array.isArray(o.videos)) throw new Error('"videos" 항목이 없습니다. 앱에서 복사한 프롬프트로 받은 답변인지 확인해 주세요.');
    return o;
  }

  function str(x) { return typeof x === 'string' ? x.trim() : ''; }

  /*
   * AI 결과를 대본에 넣는다. 원문(en 질문·훅)은 절대 건드리지 않고 번역과 후보만 받는다.
   * 이미 사람이 고친 답변(isCustomEdited)은 덮어쓰지 않고 후보만 새로 바꾼다.
   */
  // partial: 일부 질문만 받은 결과(claude.js)일 때, 받지 않은 질문을 누락으로 알리지 않는다.
  function applyAi(data, ai, partial) {
    var report = { videos: 0, items: 0, warnings: [] };
    ai.videos.forEach(function (a) {
      var v = data.videos.find(function (x) { return x.id === a.id; });
      if (!v) { report.warnings.push(str(a.id) + ': 이 달에 없는 영상이라 건너뛰었습니다.'); return; }
      report.videos++;
      v.status = 'draft';
      var fill = a.translate && typeof a.translate === 'object' ? a.translate : {};
      // 빈칸만 채운다. 신메디컬 원문과 사람이 고친 번역은 AI 결과로 바뀌지 않는다.
      missing(v).forEach(function (m) {
        if (str(fill[m.k])) m.set(str(fill[m.k])); else if (!partial) report.warnings.push(v.id + ' ' + m.label + ': ' + (m.lang === 'en' ? '영어' : '한국어') + '가 아직 비어 있습니다.');
      });
      if (!v.hasDialogue) ['summaryKo', 'summaryEn', 'prepKo', 'prepEn'].forEach(function (k) { if (!v[k] && str(a[k])) v[k] = str(a[k]); });
      var items = v.sections.reduce(function (x, s) { return x.concat(s.items); }, []);
      items.forEach(function (it) {
        var got = (Array.isArray(a.items) ? a.items : []).find(function (x) { return Number(x.qNo) === it.qNo; });
        if (!got && partial) return;
        if (!got) { report.warnings.push(v.id + ' Q' + it.qNo + ': AI 결과에 없습니다.'); return; }
        report.items++;
        if (got.badge && str(got.badge.en) && !it.isCustomEdited) it.badge = { en: str(got.badge.en), ko: str(got.badge.ko) };
        if (!v.hasDialogue || v.freeAnswer) return;
        var cands = CANDIDATES.map(function (c) {
          var g = (Array.isArray(got.candidates) ? got.candidates : []).find(function (x) { return x.id === c[0]; });
          var ls = (g && Array.isArray(g.lines) ? g.lines : []).map(function (l) { return { en: str(l.en), ko: str(l.ko) }; }).filter(function (l) { return l.en || l.ko; });
          if (!ls.length) report.warnings.push(v.id + ' Q' + it.qNo + ': ' + c[0] + '안이 비어 있습니다.');
          else if (ls.length > 3) report.warnings.push(v.id + ' Q' + it.qNo + ' ' + c[0] + '안: ' + ls.length + '문장입니다(최대 3).');
          if (ls.some(function (l) { return !l.ko || !l.en; })) report.warnings.push(v.id + ' Q' + it.qNo + ' ' + c[0] + '안: 영어나 한국어가 빠진 문장이 있습니다.');
          return { id: c[0], label: c[1], lines: ls };
        }).filter(function (c) { return c.lines.length; });
        if (!cands.length) return;
        it.candidates = cands;
        var rec = got.recommended && cands.find(function (c) { return c.id === got.recommended.id; });
        it.recommended = rec ? { id: rec.id, reasonKo: (H.rewrite || require('./rewrite.js')).note(it, got.recommended.reasonKo) } : null;
        if (!it.isCustomEdited) {
          // 추천안을 미리 골라 두면 원장님은 마음에 안 드는 것만 바꾸면 된다. 승인은 따로 받는다.
          var pick = rec || cands[0];
          it.selectedCandidateId = pick.id;
          it.answers = JSON.parse(JSON.stringify(pick.lines));
        }
      });
    });
    return report;
  }

  H.importer = { readFile: readFile, parseSheet: parseSheet, monthOf: monthOf, prompt: prompt, parseAi: parseAi, applyAi: applyAi, missing: missing, sentences: sentences, ANSWER_RULES: ANSWER_RULES, LINE_RULE: LINE_RULE, GUIDE_RULE: GUIDE_RULE, STYLE_RULES: STYLE_RULES };
  if (typeof module !== 'undefined') module.exports = H.importer;
})(typeof window !== 'undefined' ? window : globalThis);
