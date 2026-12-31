/*
 * requests.js — 검수 화면에서 저장한 수정 요청을 읽고 반영한다. 웹앱이 아니라 Claude가 터미널에서 쓴다.
 *   node tools/requests.js list 2027-02
 *   node tools/requests.js apply 2027-02 결과.json
 * 결과.json: [{ "id":"SF03", "qNo":7, "reply":"무엇을 바꿨는지 한 줄",
 *   "candidates":[{ "label":"간결·담백형", "lines":[{"en":"…","ko":"…"}], "badge":"O" }, …], "recommended":0, "reasonKo":"…" }]
 * 다시 써 줘는 3개, 원장님 말은 1개. badge는 선택지가 있는 영상에서만 쓴다.
 * 직접 덮어쓰지 않고 이 도구를 쓰는 이유: 이전 안과 직접 고친 답변을 빠짐없이 남기기 위해서다.
 */
'use strict';
var fs = require('fs'), path = require('path'), rewrite = require('../js/rewrite.js');

function items(v) { return v.sections.reduce(function (a, s) { return a.concat(s.items); }, []); }
function pending(data) {
  var out = [];
  data.videos.forEach(function (v) { items(v).forEach(function (it) { if (it.request && it.request.state === 'new') out.push({ v: v, it: it }); }); });
  return out;
}

function apply(data, results) {
  results.forEach(function (r) {
    var hit = pending(data).find(function (x) { return x.v.id === r.id && x.it.qNo === r.qNo; });
    if (!hit) throw new Error(r.id + ' Q' + r.qNo + ': 처리할 요청이 없습니다.');
    if (!r.reply) throw new Error(r.id + ' Q' + r.qNo + ': reply가 필요합니다.');
    rewrite.add(hit.it, hit.it.request, r, hit.v.badgeOptions);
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
