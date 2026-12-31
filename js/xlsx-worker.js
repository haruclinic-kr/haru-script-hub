/*
 * xlsx-worker.js — 엑셀 파일을 별도 작업 공간(Web Worker)에서 읽는다.
 * 왜 분리하는가: 외부에서 받은 파일을 푸는 라이브러리가 저장된 GitHub 토큰이 있는
 * 화면 영역에 손댈 수 없게 하고, 큰 파일을 읽는 동안 화면이 멈추지 않게 하기 위해서다.
 */
importScripts('../lib/xlsx.mini.min.js');
self.onmessage = function (e) {
  try {
    var wb = XLSX.read(new Uint8Array(e.data), { type: 'array' });
    self.postMessage({ sheets: wb.SheetNames.map(function (name) {
      return { name: name, rows: XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: '', blankrows: false }) };
    }) });
  } catch (err) { self.postMessage({ error: String(err && err.message || err) }); }
};
