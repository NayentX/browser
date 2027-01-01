const $ = (id) => document.getElementById(id), m = $('m');
const ICON = { search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16.500 16.500L20 20', go: 'M5 12h14M13 6l6 6-6 6', tab: 'M4 6h16v12H4zM4 10h16', star: 'M12 3.8l2.5 5.2 5.7.8-4.1 4 1 5.700-5.1-2.700-5.1 2.700 1-5.700-4.100-4 5.700-.8z', hist: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4l3 2' };
const el = (t, p = {}, ...k) => { const e = Object.assign(document.createElement(t), p); e.append(...k); return e; };
function svg(n) { const N = 'http://www.w3.org/2000/svg', s = document.createElementNS(N, 'svg'), p = document.createElementNS(N, 'path'); s.setAttribute('viewBox', '0 0 24 24'); p.setAttribute('d', ICON[n]); s.append(p); return s; }
// 팔레트가 가만히 있는 커서 밑에 뜰 때 생기는 가짜 이동은 무시한다
let px = null, py = null;
const moved = (e) => { const r = px !== null && (e.screenX !== px || e.screenY !== py); px = e.screenX; py = e.screenY; return r; };
let asking = false, panes = [];
let mode = null, rows = [], at = -1, pct, all = [];
function mark(i, scroll = true) { rows[at]?.classList.remove('at'); at = i; rows[i]?.classList.add('at'); if (scroll) rows[i]?.scrollIntoView({ block: 'nearest' }); }
const pick = (i, sub) => ov.send('pick', i, sub);
function pop(e) { e.hidden = false; e.classList.remove('in'); void e.offsetWidth; e.classList.add('in'); }

function menuMode(d) {
  m.replaceChildren(...d.items.map((it, i) => {
    if (it.sep) return el('div', { className: 's' });
    if (it.zoom) {
      const b = (t, sub, title) => el('button', { textContent: t, title, tabIndex: -1, onclick: () => pick(i, sub) });
      pct = b(`${it.zoom}%`, 0, '원래 크기 (Ctrl+0)'); pct.className = 'pct';
      return el('div', { className: `i z${it.off ? ' off' : ''}` }, el('span', { textContent: it.label }), b('−', -1, '축소 (Ctrl+-)'), pct, b('+', 1, '확대 (Ctrl+=)'));
    }
    const r = el('div', { className: `i${it.off ? ' off' : ''}${it.hot ? ' hot' : ''}` }, el('span', { textContent: it.label }));
    if ('checked' in it) { r.append(el('div', { className: `sw${it.checked ? ' on' : ''}` })); r.setAttribute('aria-checked', it.checked); } else if (it.key) r.append(el('small', { textContent: it.key }));
    r.setAttribute('role', 'checked' in it ? 'menuitemcheckbox' : 'menuitem');
    if (!it.off) { const n = rows.push(r) - 1; r.dataset.i = i; r.onmousemove = (e) => { if (moved(e) && at !== n) mark(n, false); }; r.onclick = () => pick(i); }
    return r;
  }));
  m.hidden = false;
  const w = m.offsetWidth, h = m.offsetHeight, x = d.right ? d.x - w : d.x;
  const X = Math.max(8, Math.min(x, innerWidth - w - 8)), Y = Math.max(44, Math.min(d.up ? d.y - h : d.y, innerHeight - h - 8));
  Object.assign(m.style, { left: `${X}px`, top: `${Y}px`, transformOrigin: `${d.x - X}px ${d.y - Y}px` });
  pop(m); m.focus();
}
// 검색어가 들어간 부분을 강조
function hi(text, terms) {
  const low = text.toLowerCase(), cut = terms.map((t) => [low.indexOf(t), t.length]).filter(([i]) => i >= 0).sort((a, b) => a[0] - b[0]), out = []; let p = 0;
  for (const [i, n] of cut) { if (i < p) continue; out.push(text.slice(p, i), el('mark', { textContent: text.slice(i, i + n) })); p = i + n; }
  out.push(text.slice(p)); return out;
}
function filter() {
  const terms = $('pq').value.toLowerCase().split(/\s+/).filter(Boolean);
  let list = all.map((it, i) => ({ it, i }));
  if (terms.length) list = list.map((x) => { const l = x.it.label.toLowerCase(), s = `${l} ${(x.it.sub || '').toLowerCase()} ${x.it.kind}`; return { ...x, s: terms.every((t) => s.includes(t)) ? (l.startsWith(terms[0]) ? 2 : 0) + (terms.every((t) => l.includes(t)) ? 1 : 0) + (x.it.kind === '기록' ? 0 : 0.5) : -1 }; }).filter((x) => x.s >= 0).sort((a, b) => b.s - a.s);
  else list = list.filter((x) => x.it.kind === '탭' || x.it.kind === '명령');
  rows = list.slice(0, 60).map(({ it, i }, n) => {
    const r = el('div', { className: 'row' }, el('b', {}, ...hi(it.label, terms)), el('span', { className: 'sub' }, ...hi(it.sub || '', terms)), el('small', { textContent: it.key || (it.kind === '명령' ? '' : it.kind) }));
    r.setAttribute('role', 'option'); r.dataset.i = i; r.onmousemove = (e) => { if (moved(e) && at !== n) mark(n, false); }; r.onclick = () => pick(i); return r;
  });
  at = -1; $('pl').replaceChildren(...(rows.length ? rows : [el('p', { textContent: '맞는 항목이 없어' })])); $('pl').scrollTop = 0; mark(rows.length ? 0 : -1);
}
function suggestMode(d) {
  rows = d.items.map((it, i) => { const r = el('div', { className: 'row' }, svg(it.kind), el('b', { textContent: it.label }), el('span', { className: 'sub', textContent: it.sub })); r.setAttribute('role', 'option'); r.onmousedown = (e) => { e.preventDefault(); if (e.button === 0) pick(i); }; r.onmousemove = (e) => { if (moved(e) && at !== i) mark(i, false); }; return r; });
  $('g').replaceChildren(...rows); $('g').hidden = false; at = -1; mark(0);
}
function toastMode(d) {
  $('t').replaceChildren(el('h1', { textContent: d.title, title: d.title }), el('p', { textContent: d.text || '', title: d.text || '' }), el('div', {}, ...d.items.map((it, i) => el('button', { textContent: it.label, className: it.hot ? 'hot' : '', onclick: () => pick(i) }))), el('button', { className: 'c', textContent: '×', title: '닫기', ariaLabel: '닫기', onclick: () => ov.send('close') }));
  pop($('t'));
}
ov.on('zoom', (p) => { if (pct) pct.textContent = `${p}%`; });
ov.on('select', (i) => mark(i));
ov.on('overlay', (d) => {
  const was = mode; mode = d?.mode || null; pct = null;
  for (const id of ['m', 'p', 'g', 't', 'u', 'd']) if (!(id === 'g' && mode === 'suggest')) $(id).hidden = true;
  rows = []; at = -1; px = py = null; asking = false;
  document.documentElement.dataset.theme = d?.theme || document.documentElement.dataset.theme || 'ocean';
  if (mode === 'menu') menuMode(d);
  else if (mode === 'drop') { panes = d.panes; $('dz').hidden = true; $('d').hidden = false; }
  else if (mode === 'palette' && d.input) { asking = true; all = []; $('pq').type = d.secret ? 'password' : 'text'; $('pq').value = d.value; $('pq').placeholder = d.title; $('pl').replaceChildren(el('p', { textContent: 'Enter로 확인, Esc로 취소' })); pop($('p')); $('pq').focus(); $('pq').select(); }
  else if (mode === 'palette') { $('pq').type = 'text'; $('pq').placeholder = '명령, 탭, 북마크, 방문 기록'; all = d.items; $('pq').value = ''; pop($('p')); filter(); $('pq').focus(); }
  else if (mode === 'suggest') suggestMode(d);
  else if (mode === 'toast') { toastMode(d); if (was && was !== 'toast') $('t').classList.remove('in'); }
  else if (mode === 'status') { $('u').textContent = d.text; $('u').className = d.right ? 'r' : ''; $('u').hidden = false; }
});
$('pq').oninput = () => { if (!asking) filter(); };
$('u').onmouseenter = () => ov.send('status-hit');
addEventListener('mousedown', (e) => { if ((mode === 'menu' && !m.contains(e.target)) || (mode === 'palette' && !$('p').contains(e.target))) ov.send('close'); });
addEventListener('contextmenu', (e) => e.preventDefault());
addEventListener('keydown', (e) => {
  if (mode !== 'menu' && mode !== 'palette') return;
  if (e.isComposing) return;
  const n = rows.length, k = e.key;
  if (k === 'Escape' || k === 'Tab' || k === 'Alt') ov.send('close');
  else if (k === 'ArrowDown') { if (n) mark((at + 1) % n); }
  else if (k === 'ArrowUp') { if (n) mark(at <= 0 ? n - 1 : at - 1); }
  else if (k === 'Enter' && asking) ov.send('submit', $('pq').value);
  else if (k === 'Enter' || (k === ' ' && mode === 'menu')) { if (at >= 0) pick(+rows[at].dataset.i); }
  else return;
  e.preventDefault();
});

// 탭 드롭: 칸의 가장자리면 그쪽으로 나누고, 가운데면 그 칸에 넣는다
function zone(e) {
  const p = panes.find((v) => e.clientX >= v.x && e.clientX < v.x + v.w && e.clientY >= v.y && e.clientY < v.y + v.h); if (!p) return null;
  const x = (e.clientX - p.x) / p.w, y = (e.clientY - p.y) / p.h, d = { left: x, right: 1 - x, top: y, bottom: 1 - y }, side = Object.keys(d).reduce((a, b) => (d[b] < d[a] ? b : a));
  return { target: p.id, p, side: d[side] < 0.28 ? side : 'center' };
}
$('d').addEventListener('dragover', (e) => {
  e.preventDefault(); const z = zone(e), b = $('dz'); b.hidden = !z; if (!z) return;
  const { p, side } = z, h = side === 'top' || side === 'bottom', v = side === 'left' || side === 'right';
  Object.assign(b.style, { left: `${p.x + (side === 'right' ? p.w / 2 : 0)}px`, top: `${p.y + (side === 'bottom' ? p.h / 2 : 0)}px`, width: `${v ? p.w / 2 : p.w}px`, height: `${h ? p.h / 2 : p.h}px` });
});
$('d').addEventListener('dragleave', () => { $('dz').hidden = true; });
$('d').addEventListener('drop', (e) => { e.preventDefault(); const z = zone(e); if (z) ov.send('drop', { target: z.target, side: z.side }); });
$('d').addEventListener('mousedown', () => ov.send('close')); // 끌기가 비정상 종료돼도 화면이 막히지 않게
