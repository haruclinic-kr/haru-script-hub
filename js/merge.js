/*
 * merge.js — 두 기기에서 고친 같은 영상을 합친다. 영상이 아니라 질문·칸 단위로 비교해,
 * PC에서 고친 1번 질문과 휴대폰에서 고친 2번 질문이 둘 다 남게 한다.
 * 세 가지를 견준다: base(내가 고치기 시작할 때) / mine(내 것) / theirs(지금 저장된 것)
 */
(function (root) {
  'use strict';
  function copy(x) { return x === undefined ? undefined : JSON.parse(JSON.stringify(x)); }
  // 칸의 순서가 달라도 내용이 같으면 같은 것으로 본다.
  function key(x) { return JSON.stringify(x, function (k, v) { return v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v).sort().reduce(function (o, n) { o[n] = v[n]; return o; }, {}) : v; }); }
  function same(a, b) { return key(a) === key(b); }
  function plain(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }

  function part(o, names, inside) { return Object.keys(o).filter(function (k) { return (names.indexOf(k) >= 0) === inside; }).reduce(function (r, k) { r[k] = o[k]; return r; }, {}); }

  function merge(base, mine, theirs, label, clash) {
    if (same(mine, theirs) || same(theirs, base)) return copy(mine);
    if (same(mine, base)) return copy(theirs);
    var isItem = plain(mine) && plain(theirs) && plain(base) && 'qNo' in mine;
    if (isItem) {
      // 답변·후보·선택은 서로 물려 있어 반씩 섞으면 엉뚱한 답이 된다. 한 덩어리로 두고, 번역·확인·요청만 따로 합친다.
      var loose = ['question', 'check', 'request'], name = label + ' Q' + mine.qNo, out = merge2(part(base, loose, false), part(mine, loose, false), part(theirs, loose, false), name, clash);
      loose.forEach(function (k) { var v = merge2(base[k], mine[k], theirs[k], name, clash); if (v !== undefined) out[k] = v; });
      return out;
    }
    if (plain(base) && plain(mine) && plain(theirs)) {
      var r = {};
      Object.keys(theirs).concat(Object.keys(mine)).forEach(function (k) {
        if (k in r) return;
        var v = merge(base[k], mine[k], theirs[k], label, clash);
        if (v !== undefined) r[k] = v;
      });
      return r;
    }
    if (Array.isArray(base) && Array.isArray(mine) && Array.isArray(theirs) && base.length === mine.length && mine.length === theirs.length) {
      return mine.map(function (m, i) { return merge(base[i], m, theirs[i], label, clash); });
    }
    clash.push(label);
    return copy(mine);
  }
  function merge2(base, mine, theirs, name, clash) {
    if (same(mine, theirs) || same(theirs, base)) return copy(mine);
    if (same(mine, base)) return copy(theirs);
    clash.push(name);
    return copy(mine);
  }

  // 결과: { video, clash: 같은 곳을 다르게 고친 자리, unapproved: 합쳐지면서 승인이 풀렸는지 }
  function video(base, mine, theirs) {
    var clash = [], out;
    if (!base) { out = copy(mine); if (!same(mine, theirs)) clash.push(mine.id); return { video: out, clash: clash, unapproved: false }; }
    out = merge(base, mine, theirs, mine.id, clash);
    function body(v) { return part(v, ['status'], false); }
    // 승인한 사람이 본 내용과 합친 내용이 다르면 승인을 푼다. 보지 않은 문장이 승인된 채 촬영되지 않게 하기 위해서다.
    var seen = [mine, theirs].some(function (v) { return v.status === 'approved' && same(body(v), body(out)); }), un = out.status === 'approved' && !seen;
    if (un) out.status = 'staff';
    return { video: out, clash: clash.filter(function (c, i) { return clash.indexOf(c) === i; }), unapproved: un };
  }

  var api = { video: video, same: same };
  if (typeof module !== 'undefined') module.exports = api;
  else (root.Haru = root.Haru || {}).merge = api;
})(typeof window !== 'undefined' ? window : this);
