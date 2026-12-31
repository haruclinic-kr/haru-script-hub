/*
 * claude.js — 선택 기능. 이 기기에 Claude API 키를 넣어 두면 '다시 써 줘'를 누르는 즉시 새 안을 받는다.
 * 키는 이 브라우저의 localStorage에만 두고 api.anthropic.com에만 보낸다. 대본 데이터·커밋·오류 문구에는 넣지 않는다.
 * 공식 SDK를 쓰지 않는 이유: 빌드 과정 없이 파일만 올리는 웹앱이라, 요청 하나를 위해 큰 라이브러리를 싣지 않는다.
 */
(function (root) {
  'use strict';
  var H = root.Haru = root.Haru || {}, KEY = 'haru_claude_key', MODEL = 'claude-opus-5-6';

  function key() { try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; } }
  function setKey(k) { if (k) localStorage.setItem(KEY, k); else localStorage.removeItem(KEY); }

  // 서버가 준 문구를 그대로 보여 주지 않는다. 키 일부가 섞여 화면에 남는 일을 막고, 할 일을 바로 알려 주기 위해서다.
  function message(status, body) {
    var raw = (body && body.error && body.error.message) || '';
    if (status === 401) return 'Claude 키가 잘못되었거나 삭제되었습니다. 관리 탭에서 새 키를 넣어 주세요.';
    if (status === 402 || /credit balance/i.test(raw)) return 'Claude API 크레딧이 부족합니다. Console의 결제 화면을 확인하거나, "요청만 담기"를 써 주세요.';
    if (status === 403 || status === 404) return '이 키로는 Claude Opus 5.6을 쓸 수 없습니다. 키를 만든 워크스페이스 설정을 확인해 주세요.';
    if (status === 429) return '사용 한도에 닿았습니다. 잠시 뒤 다시 누르거나 Console의 월 한도를 확인해 주세요.';
    if (status >= 500) return 'Claude 서버가 잠시 바쁩니다. 조금 뒤 다시 눌러 주세요.';
    return 'Claude가 요청을 받지 않았습니다 (' + status + '). "요청만 담기"로 남겨 주세요.';
  }

  function call(path, opt) {
    var ctl = new AbortController(), timer = setTimeout(function () { ctl.abort(); }, opt.timeout);
    var headers = { 'x-api-key': key(), 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true' };
    if (opt.body) { headers['content-type'] = 'application/json'; headers['anthropic-beta'] = 'server-side-fallback-2026-07-01'; }
    return fetch('https://api.anthropic.com' + path, { method: opt.body ? 'POST' : 'GET', headers: headers, body: opt.body && JSON.stringify(opt.body), signal: ctl.signal, referrerPolicy: 'no-referrer' })
      .then(function (r) {
        // stop: 키·크레딧 문제처럼 다시 보내도 소용없는 오류. 여러 건을 만들 때 남은 요청을 멈추는 데 쓴다.
        return r.json().catch(function () { return {}; }).then(function (b) { if (!r.ok) throw Object.assign(new Error(message(r.status, b)), { known: true, stop: r.status < 500 && r.status !== 429 }); return b; });
      }).catch(function (e) { throw e.known ? e : new Error('Claude에 연결하지 못했거나 시간이 너무 오래 걸렸습니다. 다시 눌러 주세요.'); })
      .finally(function () { clearTimeout(timer); });
  }

  function obj(props) { return { type: 'object', properties: props, required: Object.keys(props), additionalProperties: false }; }
  function schema(v) {
    var s = { type: 'string' }, c = { label: s, lines: { type: 'array', items: obj({ en: s, ko: s }) } };
    if (v.badgeOptions) c.badge = { type: 'string', enum: v.badgeOptions.map(function (b) { return b.en; }) };
    return obj({ candidates: { type: 'array', items: obj(c) }, recommended: { type: 'integer' }, reasonKo: s, reply: s });
  }

  function rewrite(v, it, request) {
    var say = request.kind === 'say';
    var system = ['너는 하루클리닉 원장님 촬영 대본의 답변 담당자다. 질문 하나의 답변을 요청에 맞게 다시 쓴다.', '', '[답변 규칙]'].concat(H.importer.ANSWER_RULES, ['', '[번역 규칙]'], H.importer.STYLE_RULES, ['', '[이번 작업]'],
      say ? ['- candidates에는 정확히 1개만 넣는다. "원장님이 하고 싶은 말"의 뜻과 의학적 결론을 그대로 따르고, 없는 내용을 더하지 않는다. label은 "원장님 말씀", recommended는 0, reasonKo는 확인이 필요한 점이 있을 때만 적는다.']
        : ['- candidates에는 정확히 3개를 A 간결·담백형, B 친절·안심형, C 주의 강조형 순서로 넣는다. label에는 형태 이름만 쓴다. recommended는 추천하는 안의 순번(0~2), reasonKo는 추천 이유 1~2문장이다.', '- 아쉬운 점과 메모를 반드시 반영하고, 지금 안과 똑같은 문장을 되풀이하지 않는다. 아쉬운 점이 "의학적으로 다르다"인데 무엇이 다른지 적혀 있지 않으면 단정을 줄이고 reasonKo에 "원장님 확인 필요: …"로 적는다.'],
      v.badgeOptions ? ['- badge에는 그 답변에 맞는 선택지를 고른다. 요청에서 답을 바꾸라고 하지 않았으면 지금 선택을 유지한다.'] : [],
      ['- reply에는 무엇을 어떻게 바꿨는지 한국어 한 문장으로 적는다.']).join('\n');
    var user = {
      영상: v.titleKo || v.titleEn, 유형: v.typeLabel, 촬영방향: v.directionsKo, 질문: it.question, 선택지: v.badgeOptions, '지금 선택': it.badge ? it.badge.en : undefined,
      '원장님이 확인할 점': it.check ? it.check.text + (it.check.done ? ' (확인 완료)' : ' (확인 전)') : undefined,
      '지금 답변': it.answers, '지금 안': it.candidates.filter(function (c) { return !c.old; }).map(function (c) { return { label: c.label, lines: c.lines }; }),
      요청: say ? { '원장님이 하고 싶은 말': request.say } : { '아쉬운 점': request.reasons, 메모: request.memo }
    };
    return ask1(system, user, schema(v), 120000);
  }

  function ask1(system, user, format, timeout) {
    return call('/v1/messages', { timeout: timeout, body: {
      model: MODEL, max_tokens: 16000, system: system, messages: [{ role: 'user', content: JSON.stringify(user, null, 1) }],
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: format } }, fallbacks: 'default'
    } }).then(function (r) {
      if (r.stop_reason !== 'end_turn') throw new Error(r.stop_reason === 'refusal' ? 'Claude가 이 요청에는 답하지 않았습니다. 메모를 바꾸거나 "요청만 담기"를 써 주세요.' : '답변이 끝까지 오지 않았습니다. 다시 눌러 주세요.');
      try { return JSON.parse(r.content.filter(function (b) { return b.type === 'text'; }).map(function (b) { return b.text; }).join('')); }
      catch (e) { throw new Error('답변을 읽지 못했습니다. 다시 눌러 주세요.'); }
    });
  }

  // 비어 있는 것만 만든다: 한쪽 언어가 없는 칸, 답변 3안이 없는 질문, 고르지 않은 O/X, 촬영 안내.
  function needs(v) {
    var items = v.sections.reduce(function (a, s) { return a.concat(s.items); }, []), talk = v.hasDialogue && !v.freeAnswer;
    return {
      gaps: H.importer.missing(v), guide: !v.hasDialogue && !v.summaryKo && !v.summaryEn,
      items: items.filter(function (it) { return talk ? !it.candidates.length : !!v.badgeOptions && !it.badge; })
    };
  }
  function count(v) { var n = needs(v); return { gaps: n.gaps.length + (n.guide ? 1 : 0), items: n.items.length }; }

  // 롱폼을 한 번에 부탁하면 답이 길어 중간에 끊기기 쉽다. 질문 5개씩 나눠 받는다.
  function jobs(v) {
    var n = needs(v), out = [], SIZE = 5;
    if (n.gaps.length || n.guide) out.push({ gaps: n.gaps, guide: n.guide, items: [] });
    for (var i = 0; i < n.items.length; i += SIZE) out.push({ gaps: [], guide: false, items: n.items.slice(i, i + SIZE) });
    return out;
  }
  function draft(v, job) {
    var s = { type: 'string' }, props = {}, talk = v.hasDialogue && !v.freeAnswer, ask = [];
    if (job.gaps.length) {
      props.translate = { type: 'array', items: obj({ k: s, text: s }) };
      ask.push('- translate에는 번역할것의 이름(k)마다 번역(text)을 하나씩, 빠짐없이 넣는다. 이름이 .ko로 끝나면 한국어로, .en으로 끝나면 영어로 번역한다.', H.importer.LINE_RULE);
    }
    if (job.guide) { ['summaryKo', 'summaryEn', 'prepKo', 'prepEn'].forEach(function (k) { props[k] = s; }); ask.push(H.importer.GUIDE_RULE); }
    if (job.items.length) {
      var it = { qNo: { type: 'integer' } };
      if (v.badgeOptions) it.badge = { type: 'string', enum: v.badgeOptions.map(function (b) { return b.en; }) };
      if (talk) {
        it.candidates = { type: 'array', items: obj({ id: { type: 'string', enum: ['A', 'B', 'C'] }, lines: { type: 'array', items: obj({ en: s, ko: s }) } }) };
        it.recommended = obj({ id: { type: 'string', enum: ['A', 'B', 'C'] }, reasonKo: s });
      }
      props.items = { type: 'array', items: obj(it) };
      ask.push('- items에는 만들 질문을 빠짐없이 넣는다.' + (talk ? ' 질문마다 candidates에 A, B, C를 하나씩 넣고, recommended에 추천하는 안과 이유 1~2문장을 적는다.' : ''), v.badgeOptions ? '- badge는 질문에 맞는 선택지 하나를 고른다. 의학적으로 애매하면 reasonKo에 "원장님 확인 필요: …"를 적는다.' : '');
    }
    var system = ['너는 하루클리닉 원장님 촬영 대본의 번역·답변 담당자다.', '', '[답변 규칙]'].concat(H.importer.ANSWER_RULES, ['', '[번역 규칙]'], H.importer.STYLE_RULES, ['', '[이번 작업]'], ask.filter(Boolean)).join('\n');
    var user = {
      영상: v.titleKo || v.titleEn, 유형: v.typeLabel, 촬영방향: v.directionsKo.map(function (d, i) { return d || (v.directionsEn || [])[i]; }), 참고: v.notesKo || v.notesEn || undefined,
      훅: v.hook.map(function (l) { return l.en || l.ko; }), '질문 전체': v.sections.map(function (x) { return { 섹션: x.sectionTitle || x.sectionTitleKo, 질문: x.items.map(function (q) { return q.qNo + '. ' + (q.question.en || q.question.ko); }) }; }),
      선택지: v.badgeOptions, 번역할것: job.gaps.length ? job.gaps.map(function (g) { return { k: g.k, 원문: g.from }; }) : undefined, '만들 질문': job.items.length ? job.items.map(function (q) { return q.qNo; }) : undefined
    };
    return ask1(system, user, obj(props), 240000).then(function (r) {
      // 복사해 붙여 넣는 방식과 같은 모양으로 바꿔, 넣는 규칙(applyAi)을 하나로 쓴다.
      return {
        id: v.id, summaryKo: r.summaryKo, summaryEn: r.summaryEn, prepKo: r.prepKo, prepEn: r.prepEn,
        translate: (r.translate || []).reduce(function (o, x) { o[x.k] = x.text; return o; }, {}),
        items: (r.items || []).map(function (x) { return { qNo: x.qNo, candidates: x.candidates, recommended: x.recommended, badge: (v.badgeOptions || []).find(function (b) { return b.en === x.badge; }) }; })
      };
    });
  }

  // 모델 목록 조회는 요금이 들지 않아, 키가 맞는지 확인하는 데 쓴다.
  H.claude = { key: key, setKey: setKey, check: function () { return call('/v1/models?limit=1', { timeout: 15000 }); }, rewrite: rewrite, count: count, jobs: jobs, draft: draft };
})(window);
