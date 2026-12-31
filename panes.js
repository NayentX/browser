// 창 분할 트리. 잎 = { id }, 가지 = { dir: 'row' | 'col', r: 비율, a, b }
const DIV = 6, MIN = 0.12;
const leaves = (n) => (!n ? [] : n.a ? [...leaves(n.a), ...leaves(n.b)] : [n.id]);
const has = (n, id) => leaves(n).includes(id);
const map = (n, f) => (n.a ? { ...n, a: map(n.a, f), b: map(n.b, f) } : f(n));
function remove(n, id) {
  if (!n) return null;
  if (!n.a) return n.id === id ? null : n;
  const a = remove(n.a, id), b = remove(n.b, id);
  return a && b ? { ...n, a, b } : a || b;
}
// side: left | right | top | bottom | center(자리 바꿔 넣기)
function insert(n, target, id, side) {
  if (target === id) return n;
  const base = remove(n, id);
  if (side === 'center') return map(base, (l) => (l.id === target ? { id } : l));
  const dir = side === 'left' || side === 'right' ? 'row' : 'col', first = side === 'left' || side === 'top';
  return map(base, (l) => (l.id === target ? { dir, r: 0.5, a: { id: first ? id : target }, b: { id: first ? target : id } } : l));
}
const at = (n, path) => [...path].reduce((x, c) => x?.[c], n);
function setRatio(n, path, r) { const x = at(n, path); if (x?.a) x.r = Math.max(MIN, Math.min(1 - MIN, r)); }
// drag: 끌고 있는 가지의 경로. 그동안 양쪽 크기는 최대로 고정하고 위치만 옮겨서 페이지가 매번 다시 배치되지 않게 한다
function rects(n, box, drag = null, path = '', out = { panes: [], dividers: [] }) {
  if (!n) return out;
  if (!n.a) { out.panes.push({ id: n.id, path, ...box }); return out; }
  const row = n.dir === 'row', size = Math.max(0, (row ? box.w : box.h) - DIV), s = Math.round(size * n.r), most = Math.round(size * (1 - MIN)), d = drag === path;
  const part = (from, len) => (row ? { x: box.x + from, y: box.y, w: Math.max(0, len), h: box.h } : { x: box.x, y: box.y + from, w: box.w, h: Math.max(0, len) });
  out.dividers.push({ path, dir: n.dir, ...part(s, DIV), area: box });
  rects(n.a, part(0, d ? most : s), drag, `${path}a`, out);
  rects(n.b, part(s + DIV, d ? most : size - s), drag, `${path}b`, out);
  return out;
}
// 이 id에서 방향키 쪽으로 가장 가까운 칸
function neighbor(list, id, way) {
  const p = list.find((x) => x.id === id); if (!p) return null;
  const cx = p.x + p.w / 2, cy = p.y + p.h / 2;
  const ok = { left: (q) => q.x + q.w <= p.x, right: (q) => q.x >= p.x + p.w, up: (q) => q.y + q.h <= p.y, down: (q) => q.y >= p.y + p.h }[way];
  return list.filter((q) => q !== p && ok(q)).sort((a, b) => Math.hypot(a.x + a.w / 2 - cx, a.y + a.h / 2 - cy) - Math.hypot(b.x + b.w / 2 - cx, b.y + b.h / 2 - cy))[0]?.id ?? null;
}
// 배치 프리셋
function preset(kind, ids) {
  const L = (i) => ({ id: ids[i] }), row = (a, b, r = 0.5) => ({ dir: 'row', r, a, b }), col = (a, b, r = 0.5) => ({ dir: 'col', r, a, b });
  return { cols2: () => row(L(0), L(1)), rows2: () => col(L(0), L(1)), cols3: () => row(L(0), row(L(1), L(2)), 1 / 3), main: () => row(L(0), col(L(1), L(2)), 0.6), grid: () => row(col(L(0), L(2)), col(L(1), L(3))) }[kind]();
}
const PRESET = { cols2: ['좌우 2칸', 2], rows2: ['위아래 2칸', 2], cols3: ['좌우 3칸', 3], main: ['왼쪽 크게 + 오른쪽 2칸', 3], grid: ['2×2', 4] };
module.exports = { DIV, leaves, has, map, remove, insert, setRatio, rects, neighbor, preset, PRESET };
