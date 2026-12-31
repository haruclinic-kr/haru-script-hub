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
        return r.json().catch(function () { return {}; }).then(function (b) { if (!r.ok) throw Object.assign(new Error(message(r.status, b)), { known: true }); return b; });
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
    return call('/v1/messages', { timeout: 120000, body: {
      model: MODEL, max_tokens: 16000, system: system, messages: [{ role: 'user', content: JSON.stringify(user, null, 1) }],
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: schema(v) } }, fallbacks: 'default'
    } }).then(function (r) {
      if (r.stop_reason !== 'end_turn') throw new Error(r.stop_reason === 'refusal' ? 'Claude가 이 요청에는 답하지 않았습니다. 메모를 바꾸거나 "요청만 담기"를 써 주세요.' : '답변이 끝까지 오지 않았습니다. 다시 눌러 주세요.');
      try { return JSON.parse(r.content.filter(function (b) { return b.type === 'text'; }).map(function (b) { return b.text; }).join('')); }
      catch (e) { throw new Error('답변을 읽지 못했습니다. 다시 눌러 주세요.'); }
    });
  }

  // 모델 목록 조회는 요금이 들지 않아, 키가 맞는지 확인하는 데 쓴다.
  H.claude = { key: key, setKey: setKey, check: function () { return call('/v1/models?limit=1', { timeout: 15000 }); }, rewrite: rewrite };
})(window);
