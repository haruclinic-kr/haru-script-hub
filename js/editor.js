/*
 * editor.js — 대본의 저장소. 불러오기, 임시 저장, GitHub에 저장(커밋), 이전 버전 조회를 맡는다.
 * 왜 GitHub API인가: 서버 없이도 저장할 때마다 이력이 남아 언제든 예전 대본을 다시 쓸 수 있다.
 * 토큰은 이 브라우저의 localStorage에만 두고, GitHub(api.github.com) 외에는 보내지 않는다.
 */
(function (root) {
  'use strict';
  var H = root.Haru = root.Haru || {};
  var DEFAULT_REPO = 'haruclinic-kr/haru-script-hub', BRANCH = 'main', TOKEN_KEY = 'haru_gh_token';
  var SECRET = /github_pat_\w{10}|gh[pousr]_\w{20}|sk-[\w-]{20}|AIza[\w-]{30}|AKIA[A-Z0-9]{16}/;

  // GitHub Pages 주소에서 저장소를 알아낸다. 저장소를 복제해 써도 코드를 고칠 필요가 없다.
  var REPO = (function () {
    var m = /^([\w-]+)\.github\.io$/i.exec(location.hostname), p = location.pathname.split('/')[1];
    return m && p ? m[1] + '/' + p : DEFAULT_REPO;
  })();

  function token() { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; } }
  function setToken(t) { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); }

  // 한글이 깨지지 않도록 UTF-8 바이트를 거쳐 base64로 바꾼다.
  function toB64(s) { var b = new TextEncoder().encode(s), o = ''; for (var i = 0; i < b.length; i += 8192) o += String.fromCharCode.apply(null, b.subarray(i, i + 8192)); return btoa(o); }
  function fromB64(s) { var r = atob(s.replace(/\s/g, '')), b = new Uint8Array(r.length); for (var i = 0; i < r.length; i++) b[i] = r.charCodeAt(i); return new TextDecoder().decode(b); }

  var MESSAGES = {
    401: '토큰이 만료되었거나 잘못되었습니다. 관리 탭에서 새 토큰을 넣어 주세요.',
    403: '토큰에 이 저장소의 쓰기 권한이 없거나, 잠시 요청이 많았습니다. 토큰의 Contents 권한이 "Read and write"인지 확인해 주세요.',
    404: '저장소나 파일을 찾지 못했습니다. 토큰을 만들 때 이 저장소를 선택했는지 확인해 주세요.',
    409: '방금 다른 기기에서 저장했습니다. 다시 저장해 주세요.'
  };

  function api(path, opt) {
    opt = opt || {};
    var headers = { Accept: 'application/vnd.github+json' }, ctl = new AbortController();
    if (token()) headers.Authorization = 'Bearer ' + token();
    var timer = setTimeout(function () { ctl.abort(); }, opt.timeout || 20000);
    return fetch('https://api.github.com/repos/' + REPO + path, { method: opt.method || 'GET', headers: headers, body: opt.body && JSON.stringify(opt.body), cache: 'no-store', signal: ctl.signal })
      .then(function (r) {
        if (r.ok) return r.json();
        var e = new Error(MESSAGES[r.status] || 'GitHub 오류 (' + r.status + ')');
        e.status = r.status; throw e;
      }, function () { throw new Error('GitHub에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.'); })
      .finally(function () { clearTimeout(timer); });
  }

  function getFile(path, ref, timeout) {
    return api('/contents/' + path + '?ref=' + encodeURIComponent(ref || BRANCH), { timeout: timeout })
      .then(function (f) { return { sha: f.sha, data: JSON.parse(fromB64(f.content)) }; });
  }
  function putFile(path, data, message, sha) {
    // 공개 저장소이므로, 실수로 대본 칸에 붙여 넣은 토큰·API 키가 올라가기 전에 막는다.
    if (SECRET.test(JSON.stringify(data))) return Promise.reject(new Error('대본 안에 토큰이나 API 키처럼 보이는 글자가 있어 저장을 막았습니다. 지운 뒤 다시 저장해 주세요.'));
    var body = { message: message, branch: BRANCH, content: toB64(JSON.stringify(data, null, 2) + '\n') };
    if (sha) body.sha = sha;
    return api('/contents/' + path, { method: 'PUT', body: body });
  }

  /*
   * 최신본 읽기. GitHub Pages는 저장 후 반영까지 1분 이상 걸리고 최대 10분 캐시되므로
   * API를 먼저 읽고, 안 되면(횟수 제한·연결 문제) Pages에 올라간 파일을 읽는다.
   */
  function read(path) {
    return getFile(path, BRANCH, 6000).then(function (r) { keep(path, r.data); return { data: r.data, sha: r.sha, live: true }; }, function () {
      return fetch(path + '?t=' + Date.now(), { cache: 'no-store' }).then(function (r) {
        if (!r.ok) throw new Error(path + ' 파일을 불러오지 못했습니다.');
        return r.json();
      }).then(function (d) { return { data: d, live: false }; });
    });
  }

  // 읽은 최신본을 이 기기에 보관한다. 인터넷이 없을 때 sw.js가 이것을 돌려준다.
  function keep(path, data) {
    if (!root.caches) return;
    caches.open('haru-data').then(function (c) { return c.put(path, new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } })); }).catch(function () { /* 보관은 못 해도 보는 데는 지장이 없다 */ });
  }

  function copy(x) { return JSON.parse(JSON.stringify(x)); }
  function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
  function snapshot(data) { var o = {}; data.videos.forEach(function (v) { o[v.id] = copy(v); }); return o; }

  // 저장하지 않은 수정은 이 기기에 임시로 남긴다. 휴대폰에서 창이 닫혀도 잃지 않기 위해서다.
  function draftKey(m) { return 'haru_draft_' + m; }
  function saveDraft(st) {
    var ch = changed(st);
    try {
      if (!ch.length) localStorage.removeItem(draftKey(st.month));
      else localStorage.setItem(draftKey(st.month), JSON.stringify({
        isNew: st.isNew, title: st.data.title, videos: st.data.videos.filter(function (v) { return ch.indexOf(v.id) >= 0; }),
        base: ch.reduce(function (o, id) { if (st.base[id]) o[id] = st.base[id]; return o; }, {})
      }));
      return true;
    } catch (e) { return false; }
  }
  function loadDraft(m) { try { return JSON.parse(localStorage.getItem(draftKey(m))); } catch (e) { return null; } }
  function dropDraft(m) { try { localStorage.removeItem(draftKey(m)); } catch (e) { /* 없으면 그만 */ } }
  function draftMonths() {
    var out = [];
    try { for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k.indexOf('haru_draft_') === 0) out.push(k.slice(11)); } } catch (e) { /* 저장소 사용 불가 */ }
    return out;
  }

  function changed(st) { return st.data.videos.filter(function (v) { return !same(v, st.base[v.id]); }).map(function (v) { return v.id; }); }

  // 영상 단위로 합친다. 다른 기기에서 저장한 영상은 살리고, 내가 고친 영상만 바꿔 넣는다.
  function overlay(data, videos) {
    videos.forEach(function (v) {
      var i = data.videos.findIndex(function (x) { return x.id === v.id; });
      if (i >= 0) data.videos[i] = copy(v); else data.videos.push(copy(v));
    });
    return data;
  }

  function open(month) {
    var d = loadDraft(month);
    return read('data/' + month + '.json').then(function (r) { return r; }, function (e) {
      if (d && d.isNew) return { data: { month: month, title: d.title, updatedAt: '', videos: [] }, live: false, isNew: true };
      throw e;
    }).then(function (r) {
      var st = { month: month, data: r.data, base: snapshot(r.data), isNew: !!r.isNew, live: r.live, sha: r.sha };
      if (d) {
        // 첫 버전에서는 훅·마무리 번역을 고치면 줄 전체가 글자로 바뀌었다. 그때 남은 임시 저장을 살린다.
        d.videos.forEach(function (v) {
          ['hook', 'intro', 'closing'].forEach(function (k) {
            v[k] = v[k].map(function (l, i) { var b = d.base[v.id] && d.base[v.id][k][i]; return typeof l === 'string' && b ? Object.assign(copy(b), { ko: l }) : l; });
          });
        });
        d.videos.forEach(function (v) {
          var now = st.base[v.id];
          if (!now) { overlay(st.data, [v]); return; }
          var m = H.merge.video(d.base[v.id], v, now);
          overlay(st.data, [m.video]);
          // 같은 곳을 다르게 고쳤으면 예전 원본을 기준으로 남겨, 저장할 때 다시 물어보게 한다.
          if (m.clash.length) { if (d.base[v.id]) st.base[v.id] = d.base[v.id]; else delete st.base[v.id]; }
        });
        saveDraft(st);
      }
      return st;
    });
  }

  function nowKst() { return new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' '); }

  /*
   * 저장. 최신본을 다시 읽어 내가 고친 질문만 합친 뒤 커밋한다.
   * 같은 질문을 다른 기기에서도 다르게 고쳤을 때만 confirmOverwrite(목록)로 물어보고, 거절하면 저장하지 않는다.
   */
  function save(st, confirmOverwrite, message) {
    var ids = changed(st), path = 'data/' + st.month + '.json';
    var mine = copy(st.data.videos.filter(function (v) { return ids.indexOf(v.id) >= 0; }));
    if (!ids.length) return Promise.resolve(false);
    return getFile(path).catch(function (e) { if (e.status === 404) return null; throw e; }).then(function (remote) {
      var clash = [], unapproved = [], sent = mine.map(function (v) {
        var rv = remote && remote.data.videos.find(function (x) { return x.id === v.id; });
        if (!rv) return v;
        var m = H.merge.video(st.base[v.id], v, rv);
        clash = clash.concat(m.clash); if (m.unapproved) unapproved.push(v.id);
        return m.video;
      });
      return Promise.resolve(clash.length ? confirmOverwrite(clash) : true).then(function (ok) {
        if (!ok) return false;
        var out = overlay(remote ? remote.data : { month: st.month, title: st.data.title, updatedAt: '', videos: [] }, sent);
        out.updatedAt = nowKst();
        return putFile(path, out, message || st.month + ' ' + ids.join(', ') + ' 대본 수정', remote && remote.sha).then(function (r) {
          st.sha = r && r.content && r.content.sha; keep(path, out);
          return addMonth(st.month);
        }).then(function () {
          // 저장하는 동안 새로 고친 내용이 있으면 그대로 두고, 저장된 내용만 기준으로 바꾼다.
          var later = st.data.videos.map(function (v) {
            var m = mine.find(function (x) { return x.id === v.id; }) || st.base[v.id], o = out.videos.find(function (x) { return x.id === v.id; });
            return m && same(m, v) ? null : m && o ? H.merge.video(m, v, o).video : v;
          }).filter(Boolean);
          st.base = snapshot(out); st.isNew = false; st.live = true;
          st.data = overlay(copy(out), later);
          saveDraft(st);
          return { unapproved: unapproved };
        });
      });
    });
  }

  // 다른 기기에서 저장했는지 본다. 읽지 못하면(끊김·횟수 제한) 조용히 넘어간다.
  function isStale(st) {
    if (st.isNew) return Promise.resolve(false);
    return getFile('data/' + st.month + '.json', BRANCH, 6000).then(function (r) { return r.sha !== st.sha; }, function () { return false; });
  }

  // 새 달이면 월 목록에도 넣는다. 최근 달이 위로 오고 샘플은 맨 아래에 둔다.
  function addMonth(month) {
    return getFile('data/months.json').then(function (r) {
      if (r.data.indexOf(month) >= 0) return;
      var list = r.data.concat(month).sort(function (a, b) { return (a === 'sample') - (b === 'sample') || (a < b ? 1 : -1); });
      return putFile('data/months.json', list, month + ' 월 추가', r.sha);
    });
  }

  function history(month) {
    return api('/commits?per_page=50&sha=' + BRANCH + '&path=' + encodeURIComponent('data/' + month + '.json')).then(function (list) {
      return list.map(function (c) { return { sha: c.sha, message: c.commit.message.split('\n')[0], date: c.commit.committer.date }; });
    });
  }

  H.store = {
    repo: REPO, token: token, setToken: setToken, read: read, open: open, save: save, isStale: isStale, changed: changed, saveDraft: saveDraft, dropDraft: dropDraft, draftMonths: draftMonths,
    history: history, version: function (month, sha) { return getFile('data/' + month + '.json', sha).then(function (r) { return r.data; }); },
    check: function () { return api(''); }, copy: copy, snapshot: snapshot
  };
})(window);
