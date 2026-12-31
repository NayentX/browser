const fs = require('fs');
// 방문 기록. 주소당 한 줄: { u 주소, t 제목, n 방문 수, at 마지막 방문 }
class History {
  constructor(file, limit = 5000) {
    this.file = file; this.limit = limit; this.map = new Map();
    try { for (const x of JSON.parse(fs.readFileSync(file, 'utf8'))) if (x?.u) this.map.set(x.u, x); } catch { /* 첫 실행 */ }
  }
  visit(u, t) {
    const x = this.map.get(u) || { u, t: '', n: 0 };
    this.map.delete(u); // 최근 방문이 항상 뒤로 가게
    x.n++; x.at = Date.now(); if (t) x.t = t;
    this.map.set(u, x);
    if (this.map.size > this.limit) this.map.delete(this.map.keys().next().value);
    this.later();
  }
  title(u, t) { const x = this.map.get(u); if (x && t && x.t !== t) { x.t = t; this.later(); } }
  remove(u) { this.map.delete(u); this.later(); }
  clear() { this.map.clear(); this.flush(); }
  recent(q = '', max = 300) {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean), out = [];
    for (const x of [...this.map.values()].reverse()) { const s = `${x.t} ${x.u}`.toLowerCase(); if (terms.every((w) => s.includes(w))) { out.push(x); if (out.length >= max) break; } }
    return out;
  }
  // 자주·최근 방문할수록, 주소 앞부분이 맞을수록 위로
  suggest(q, max = 6) {
    const k = q.trim().toLowerCase(), now = Date.now();
    if (!k) return [];
    return this.recent(k, 400).map((x) => {
      const bare = x.u.replace(/^https?:\/\/(www\.)?/, '').toLowerCase();
      return { x, s: Math.log2(1 + x.n) + 3 / (1 + (now - x.at) / 864e5) + (bare.startsWith(k) ? 6 : 0) + (x.t.toLowerCase().startsWith(k) ? 3 : 0) - bare.length / 80 };
    }).sort((a, b) => b.s - a.s).slice(0, max).map((r) => r.x);
  }
  later() { clearTimeout(this.timer); this.timer = setTimeout(() => this.flush(), 2000); }
  flush() { clearTimeout(this.timer); try { fs.writeFileSync(this.file, JSON.stringify([...this.map.values()])); } catch (e) { console.error(e); } }
}
module.exports = { History };
