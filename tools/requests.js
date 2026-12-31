/*
 * requests.js — 검수 화면에서 저장한 수정 요청을 읽고 반영한다. 웹앱이 아니라 Claude가 터미널에서 쓴다.
 *   node tools/requests.js list 2027-02
 *   node tools/requests.js apply 2027-02 결과.json
 * 결과.json: [{ "id":"SF03", "qNo":7, "reply":"무엇을 바꿨는지 한 줄",
 *   "candidates":[{ "label":"간결·담백형", "lines":[{"en":"…","ko":"…"}] }, …], "recommended":0, "reasonKo":"…", "badge":{"en":"O","ko":"O"} }]
 * 직접 덮어쓰지 않고 이 도구를 쓰는 이유: 이전 안과 직접 고친 답변을 빠짐없이 남기기 위해서다.
 */
'use strict';
var fs = require('fs'), path = require('path');

function items(v) { return v.sections.reduce(function (a, s) { return a.concat(s.items); }, []); }
function pending(data) {
  var out = [];
  data.videos.forEach(function (v) { items(v).forEach(function (it) { if (it.request && it.request.state === 'new') out.push({ v: v, it: it }); }); });
  return out;
}
function copy(x) { return JSON.parse(JSON.stringify(x)); }

function apply(data, results) {
  results.forEach(function (r) {
    var hit = pending(data).find(function (x) { return x.v.id === r.id && x.it.qNo === r.qNo; }), name = r.id + ' Q' + r.qNo;
    if (!hit) throw new Error(name + ': 처리할 요청이 없습니다.');
    if (!r.reply || !r.candidates.length) throw new Error(name + ': reply와 candidates가 필요합니다.');
    r.candidates.forEach(function (c) {
      if (!c.lines.length || c.lines.length > 3 || c.lines.some(function (l) { return !l.en || !l.ko; })) throw new Error(name + ': 안마다 1~3문장, 영어와 한국어가 모두 있어야 합니다.');
    });
    var it = hit.it, round = 2;
    // 안 이름이 겹치면 어느 안을 골랐는지 알 수 없으므로 A2, A3처럼 회차를 붙인다.
    while (it.candidates.some(function (c) { return c.id.slice(1) === String(round); })) round++;
    // 직접 고친 답변은 다른 곳에 없으므로 이전 안으로 옮겨 둔다.
    if (it.isCustomEdited && it.answers.length) it.candidates.push({ id: 'M' + round, label: '직접 고친 답변', lines: copy(it.answers) });
    it.candidates.forEach(function (c) { c.old = true; });
    var fresh = r.candidates.map(function (c, i) { return { id: (it.request.kind === 'say' ? 'D' : 'ABC'[i]) + round, label: c.label, lines: c.lines }; });
    if (it.request.kind === 'say' && fresh.length > 1) throw new Error(name + ': 원장님 말은 한 가지 안으로 반영합니다.');
    var pick = fresh[r.recommended || 0];
    it.candidates = fresh.concat(it.candidates);
    it.recommended = it.request.kind === 'say' ? null : { id: pick.id, reasonKo: r.reasonKo || '' };
    it.selectedCandidateId = pick.id; it.isCustomEdited = false; it.answers = copy(pick.lines);
    if (r.badge) it.badge = r.badge;
    it.request.state = 'done'; it.request.reply = r.reply;
    hit.v.status = 'draft';
  });
  return data;
}

module.exports = { pending: pending, apply: apply };

if (require.main === module) {
  var file = path.join(__dirname, '..', 'data', process.argv[3] + '.json'), data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (process.argv[2] === 'apply') {
    var res = JSON.parse(fs.readFileSync(process.argv[4], 'utf8'));
    apply(data, res);
    data.updatedAt = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
    fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
    console.log(res.length + '개 반영, 남은 요청 ' + pending(data).length + '개');
  } else {
    console.log(JSON.stringify(pending(data).map(function (x) { return { id: x.v.id, title: x.v.titleKo, qNo: x.it.qNo, question: x.it.question, badge: x.it.badge, badgeOptions: x.v.badgeOptions, request: x.it.request, now: x.it.answers, candidates: x.it.candidates.filter(function (c) { return !c.old; }) }; }), null, 1));
  }
}
