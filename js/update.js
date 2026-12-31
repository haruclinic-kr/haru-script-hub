/*
 * update.js — 이미 가져온 달의 엑셀을 신메디컬이 고쳐 보냈을 때, 달라진 원문만 찾아 고른 것만 반영한다.
 * 통째로 다시 가져오면 번역·답변·원장님 확인이 사라지므로, 원문이 그대로인 줄의 작업은 모두 남긴다.
 *   원문이 바뀐 줄   → 예전 번역은 틀릴 수 있어 비우고, '한쪽 언어가 없는 칸'으로 다시 채우게 한다.
 *   바뀐 질문        → 답변은 남기되 원장님 확인 표시를 붙인다.
 *   시트에서 빠진 영상 → 지우지 않고 알려만 준다.
 */
(function (root) {
  'use strict';
  function copy(x) { return JSON.parse(JSON.stringify(x)); }
  function norm(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }
  // 원문: 시트에 영어가 있으면 영어, 없으면 한국어. 번역만 고친 것은 바뀐 것으로 보지 않는다.
  function lang(p) { return norm(p.en) ? 'en' : 'ko'; }
  function sameLine(cur, fresh) { var l = lang(fresh); return norm(cur[l]) === norm(fresh[l]); }
  function items(v) { return v.sections.reduce(function (a, s) { return a.concat(s.items); }, []); }

  // 새 줄마다 원문이 같은 옛 줄을 찾아 번역을 이어받는다.
  function carry(cur, fresh) {
    var left = cur.slice();
    return fresh.map(function (f) {
      var i = left.findIndex(function (c) { return sameLine(c, f); });
      return i >= 0 ? left.splice(i, 1)[0] : copy(f);
    });
  }
  function sameList(cur, fresh) { return cur.length === fresh.length && fresh.every(function (f, i) { return sameLine(cur[i], f); }); }
  function show(list) { return list.map(function (l) { return l[lang(l)]; }).filter(Boolean).join('\n') || '(없음)'; }
  function pairs(ko, en) { var n = Math.max((ko || []).length, (en || []).length), out = []; for (var i = 0; i < n; i++) out.push({ ko: (ko || [])[i] || '', en: (en || [])[i] || '' }); return out; }

  // 질문은 글자가 같은 것부터 짝짓고, 남은 것은 순서대로 짝지어 '고친 질문'으로 본다.
  function pairQuestions(cur, fresh) {
    var left = cur.slice(), out = fresh.map(function (f) {
      var i = left.findIndex(function (c) { return sameLine(c.question, f.question); });
      return { fresh: f, cur: i >= 0 ? left.splice(i, 1)[0] : null, changed: false };
    });
    // 질문 수가 같을 때만 순서로 짝짓는다. 늘거나 줄었으면 엉뚱한 질문에 답변이 붙을 수 있다.
    if (left.length === out.filter(function (p) { return !p.cur; }).length) out.forEach(function (p) { if (!p.cur) { p.cur = left.shift(); p.changed = true; } });
    return { list: out, gone: left };
  }

  function videoChanges(cur, f) {
    var out = [];
    function add(label, from, to, apply, note) { out.push({ id: cur.id, label: label, from: from, to: to, apply: apply, note: note || '' }); }
    function field(label, ko, en) {
      var c = { ko: cur[ko], en: cur[en] }, n = { ko: f[ko], en: f[en] };
      if ((norm(n.ko) || norm(n.en)) && !sameLine(c, n)) add(label, show([c]), show([n]), function (v) { v[ko] = n.ko || ''; v[en] = n.en || ''; });
    }
    field('제목', 'titleKo', 'titleEn');
    // 영상유형은 시트의 글자를 그대로 두는 칸이라 typeLabel만 비교한다.
    if (norm(f.typeLabel) !== norm(cur.typeLabel)) add('영상유형', cur.typeLabel, f.typeLabel, function (v) { v.typeLabel = f.typeLabel; v.typeEn = f.typeEn; v.type = f.type; v.hasDialogue = f.hasDialogue; });
    var dc = pairs(cur.directionsKo, cur.directionsEn), df = pairs(f.directionsKo, f.directionsEn);
    if (!sameList(dc, df)) add('촬영방향', show(dc), show(df), function (v) {
      var r = carry(pairs(v.directionsKo, v.directionsEn), df);
      v.directionsKo = r.map(function (l) { return l.ko; }); v.directionsEn = r.map(function (l) { return l.en; });
      if (f.badgeOptions) v.badgeOptions = copy(f.badgeOptions); else delete v.badgeOptions;
    }, f.hasDialogue ? '' : '촬영 안내의 영상 설명과 준비물도 맞는지 확인해 주세요.');
    [['hook', '훅'], ['intro', '소개'], ['closing', '마무리']].forEach(function (g) {
      if (!sameList(cur[g[0]], f[g[0]])) add(g[1], show(cur[g[0]]), show(f[g[0]]), function (v) { v[g[0]] = carry(v[g[0]], f[g[0]]); });
    });
    var nc = pairs(cur.contentNoteKo, cur.contentNote), nf = pairs(f.contentNoteKo, f.contentNote);
    if (!sameList(nc, nf)) add('소리·대사 안내', show(nc), show(nf), function (v) {
      var r = carry(pairs(v.contentNoteKo, v.contentNote), nf);
      v.contentNote = r.map(function (l) { return l.en; }); v.contentNoteKo = r.map(function (l) { return l.ko; });
    });

    var q = pairQuestions(items(cur), items(f)), order = q.list.some(function (p, i) { return p.cur && p.cur.qNo !== i + 1; });
    var heads = cur.sections.map(function (s) { return { en: s.sectionTitle, ko: s.sectionTitleKo }; }), headsF = f.sections.map(function (s) { return { en: s.sectionTitle, ko: s.sectionTitleKo }; });
    var from = [], to = [];
    q.list.forEach(function (p) {
      var t = 'Q' + p.fresh.qNo + ' ' + show([p.fresh.question]);
      if (!p.cur) { to.push('추가: ' + t); } else if (p.changed) { from.push('Q' + p.cur.qNo + ' ' + show([p.cur.question])); to.push('고침: ' + t); }
    });
    q.gone.forEach(function (it) { from.push('Q' + it.qNo + ' ' + show([it.question])); to.push('삭제: Q' + it.qNo); });
    if (!to.length && order) to.push('질문 순서가 바뀜');
    if (!to.length && !sameList(heads, headsF)) { from.push(show(heads)); to.push('섹션 제목: ' + show(headsF)); }
    if (to.length) add('질문', from.join('\n') || '(그대로)', to.join('\n'), function (v) {
      var m = pairQuestions(items(v), items(f)).list, k = 0, old = v.sections;
      v.sections = f.sections.map(function (s) {
        var same = old.find(function (o) { return norm(o.sectionTitle) === norm(s.sectionTitle); });
        return { sectionTitle: s.sectionTitle, sectionTitleKo: s.sectionTitleKo || (same ? same.sectionTitleKo : ''), items: s.items.map(function (it) {
          var p = m[k++];
          if (!p.cur) return copy(it);
          if (p.changed) {
            var text = '신메디컬이 질문을 고쳤습니다(이전: ' + show([p.cur.question]) + '). 답변이 새 질문에 맞는지.';
            p.cur.question = copy(it.question);
            p.cur.check = { text: p.cur.check && !p.cur.check.done ? p.cur.check.text + ' / ' + text : text, done: false };
          }
          p.cur.qNo = it.qNo;
          return p.cur;
        }) };
      });
    }, q.gone.length ? '삭제되는 질문의 답변도 함께 빠집니다. 이전 버전에는 남아 있습니다.' : '');

    field('참고', 'notesKo', 'notesEn');
    if (f.referenceUrl && norm(f.referenceUrl) !== norm(cur.referenceUrl)) add('예시 영상 링크', cur.referenceUrl || '(없음)', f.referenceUrl, function (v) { v.referenceUrl = f.referenceUrl; });
    return out;
  }

  // 결과: { changes: [{id, label, from, to, note, apply(v)} 또는 {add: 영상}], gone: [시트에 없는 영상] }
  function plan(data, fresh) {
    var left = data.videos.slice(), changes = [];
    function title(v) { return norm(v.titleKo || v.titleEn); }
    function take(test) { var i = left.findIndex(test); return i >= 0 ? left.splice(i, 1)[0] : null; }
    // 중간에 영상이 끼어들면 SF 번호가 밀리므로, 번호가 아니라 제목으로 먼저 짝짓는다.
    var pairsV = fresh.videos.map(function (f) { return { f: f, c: take(function (c) { return c.format === f.format && (norm(c.titleKo) === title(f) || norm(c.titleEn) === title(f)); }) }; });
    // 제목이 바뀐 영상은 같은 번호이면서 질문이나 훅이 하나라도 같을 때만 같은 영상으로 본다.
    pairsV.forEach(function (p) {
      if (p.c) return;
      p.c = take(function (c) {
        if (c.format !== p.f.format) return false;
        var had = items(c).map(function (i) { return i.question; }).concat(c.hook, pairs(c.directionsKo, c.directionsEn));
        var now = items(p.f).map(function (i) { return i.question; }).concat(p.f.hook, pairs(p.f.directionsKo, p.f.directionsEn));
        var hit = now.filter(function (n) { return had.some(function (h) { return sameLine(h, n); }); }).length;
        return hit * 2 >= now.length && hit > 0;
      });
    });
    var used = data.videos.map(function (v) { return v.id; });
    pairsV.forEach(function (p) {
      if (p.c) { changes = changes.concat(videoChanges(p.c, p.f)); return; }
      // 이미 쓰는 번호(파일 이름, 촬영 기록)를 바꾸지 않도록 새 영상에는 다음 빈 번호를 준다.
      var v = copy(p.f), pre = v.format === 'long' ? 'LF' : 'SF', n = 1;
      while (used.indexOf(pre + ('0' + n).slice(-2)) >= 0) n++;
      v.id = pre + ('0' + n).slice(-2); used.push(v.id);
      changes.push({ id: v.id, label: '새 영상', from: '(없음)', to: v.titleKo || v.titleEn, note: '', add: v });
    });
    return { changes: changes, gone: left.map(function (v) { return v.id + ' ' + (v.titleKo || v.titleEn); }) };
  }

  function apply(data, changes) {
    changes.forEach(function (c) {
      if (c.add) {
        data.videos.push(copy(c.add));
        data.videos.sort(function (a, b) { return (a.format === 'long') - (b.format === 'long') || (a.id < b.id ? -1 : 1); });
        return;
      }
      var v = data.videos.find(function (x) { return x.id === c.id; });
      if (!v) return;
      c.apply(v); v.status = 'draft';
    });
  }

  var api = { plan: plan, apply: apply };
  if (typeof module !== 'undefined') module.exports = api;
  else (root.Haru = root.Haru || {}).update = api;
})(typeof window !== 'undefined' ? window : this);
