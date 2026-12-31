/*
 * rewrite.js — 다시 쓴 안을 질문에 더하는 규칙. 웹앱(바로 받기)과 tools/requests.js(나중에 반영)가 함께 쓴다.
 * 새 안은 추가만 한다. 지금 촬영에 쓸 답변과 승인 상태는 사람이 '이 안 선택'을 눌러야 바뀐다.
 */
(function (root) {
  'use strict';
  function copy(x) { return JSON.parse(JSON.stringify(x)); }
  function text(x) { return typeof x === 'string' ? x.trim() : ''; }

  // 추천 이유 속 "원장님 확인 필요: …"를 따로 떼어 it.check에 둔다. 추천이 바뀌어도 확인할 일이 사라지지 않게 하기 위해서다.
  function note(it, reason) {
    var m = /^([\s\S]*?)\s*원장님 확인 필요\s*:\s*([\s\S]+)$/.exec(text(reason));
    if (!m) return text(reason);
    var old = it.check, add = m[2].trim();
    if (!old || old.done) it.check = { text: add, done: false };
    else if (old.text.indexOf(add) < 0) old.text += ' / ' + add;
    return m[1].trim();
  }

  // r: { candidates: [{ label, lines: [{en, ko}], badge? }], recommended: 순번, reasonKo, reply }
  function add(it, request, r, badgeOptions) {
    var list = r && Array.isArray(r.candidates) ? r.candidates : [], say = request.kind === 'say', round = 2;
    if (list.length !== (say ? 1 : 3)) throw new Error('새 안의 개수가 맞지 않습니다.');
    var fresh = list.map(function (c, i) {
      var lines = (Array.isArray(c.lines) ? c.lines : []).map(function (l) { return { en: text(l.en), ko: text(l.ko) }; });
      if (!lines.length || lines.length > 3 || lines.some(function (l) { return !l.en || !l.ko; })) throw new Error('안마다 1~3문장, 영어와 한국어가 모두 있어야 합니다.');
      var o = { id: say ? 'D' : 'ABC'[i], label: say ? '원장님 말씀' : text(c.label) || ['간결·담백형', '친절·안심형', '주의 강조형'][i], lines: lines };
      // O/X처럼 고르는 질문은 답이 바뀌면 카드도 바뀌므로, 안에 붙여 두었다가 선택할 때 함께 바꾼다.
      var b = (badgeOptions || []).find(function (x) { return x.en === c.badge; });
      if (b) o.badge = copy(b);
      return o;
    });
    // 안 이름이 겹치면 어느 안을 골랐는지 알 수 없으므로 A2, A3처럼 회차를 붙인다.
    while (it.candidates.some(function (c) { return c.id.slice(1) === String(round); })) round++;
    fresh.forEach(function (c) { c.id += round; });
    // 직접 고친 답변은 다른 곳에 없다. 새 안을 고르면 사라지므로 이전 안으로도 남겨 둔다.
    if (it.isCustomEdited && it.answers.length) {
      it.candidates.push({ id: 'M' + round, label: '직접 고친 답변', lines: copy(it.answers) });
      it.selectedCandidateId = 'M' + round; it.isCustomEdited = false;
    }
    it.candidates.forEach(function (c) { c.old = true; });
    it.candidates = fresh.concat(it.candidates);
    var pick = fresh[r.recommended] || fresh[0];
    var reason = note(it, say && text(r.reasonKo) && !/원장님 확인 필요/.test(r.reasonKo) ? '원장님 확인 필요: ' + r.reasonKo : r.reasonKo);
    it.recommended = say ? null : { id: pick.id, reasonKo: reason };
    it.request = Object.assign(copy(request), { state: 'done', reply: text(r.reply) });
  }

  var api = { add: add, note: note };
  if (typeof module !== 'undefined') module.exports = api;
  else (root.Haru = root.Haru || {}).rewrite = api;
})(typeof window !== 'undefined' ? window : this);
