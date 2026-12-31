// 주소창 입력 -> { url, hint } (hint는 문제 번호 등 특수 입력일 때만)
const enc = encodeURIComponent;
const ENGINES = {
  google: { name: 'Google', url: 'https://www.google.com/search?q=' },
  naver: { name: '네이버', url: 'https://search.naver.com/search.naver?query=' },
  duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=' },
  bing: { name: 'Bing', url: 'https://www.bing.com/search?q=' },
};
function search(s, engine) { const e = ENGINES[engine] || ENGINES.google; return { url: e.url + enc(s), search: e.name }; }
function parse(raw, engine) {
  const s = raw.trim();
  if (!s) return null;
  if (/^chrome:\/\/gpu\/?$/i.test(s)) return { url: 'chrome://gpu/' };
  let m;
  if ((m = s.match(/^browser:\/\/(settings|history|downloads|newtab)\/?$/i))) return { page: m[1].toLowerCase() };
  if (/^\d{4,5}$/.test(s)) return { url: `https://www.acmicpc.net/problem/${s}`, hint: `백준 ${s}번` };
  if ((m = s.match(/^s\s+(.+)$/i))) return { url: `https://solved.ac/search?query=${enc(m[1])}`, hint: `solved.ac 검색: ${m[1]}` };
  if ((m = s.match(/^u\s+(\w+)$/i))) return { url: `https://solved.ac/profile/${m[1]}`, hint: `solved.ac 프로필: ${m[1]}` };
  if (/^noj$/i.test(s)) return { url: 'https://oj.nayent.kr/', hint: 'NOJ' };
  if (/^boj$/i.test(s)) return { url: 'https://www.acmicpc.net/', hint: 'BOJ' };
  if (/^https?:\/\//i.test(s)) { try { return { url: new URL(s).href }; } catch { /* 검색으로 */ } }
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?([/?#]\S*)?$/i.test(s)) return { url: `http://${s}` };
  if (/^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)*\.\p{L}{2,}(:\d+)?([/?#]\S*)?$/u.test(s)) return { url: `https://${s}` };
  return search(s, engine);
}
module.exports = { parse, search, ENGINES };
