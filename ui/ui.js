const $ = (id) => document.getElementById(id);
const P = {
  tabs: 'M4 5h16v14H4zM4 9.500h16M10 5v4.500', marks: 'M7 4h10v16l-5-4-5 4z',
  gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1', clock: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4l3 2',
  dl: 'M12 4v11M7 11l5 5 5-5M5 20h14', sound: 'M4 10v4h3l5 4V6L7 10zM16 9.500a4 4 0 0 1 0 5', mute: 'M4 10v4h3l5 4V6L7 10zM16 10l4 4M20 10l-4 4',
  back: 'M15 5l-7 7 7 7', forward: 'M9 5l7 7-7 7', reload: 'M20 11a8 8 0 1 0-2.3 6.2M20 4v7h-7', stop: 'M6 6l12 12M18 6L6 18', plus: 'M12 5v14M5 12h14',
  star: 'M12 3.8l2.5 5.2 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8z', dots: 'M12 5h.01M12 12h.01M12 19h.01', up: 'M6 15l6-6 6 6', down: 'M6 9l6 6 6-6',
  ext: 'M10 4.5a2 2 0 0 1 4 0V6h4v4h1.500a2 2 0 0 1 0 4H18v5H6v-4.500h1a2 2 0 0 0 0-4H6V6h4z', globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c5 5 5 13 0 18M12 3c-5 5-5 13 0 18',
};
function svg(n) { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', P[n]); if (n === 'dots') p.setAttribute('stroke-width', 3); s.append(p); return s; }
for (const [id, n] of Object.entries({ new: 'plus', back: 'back', forward: 'forward', reload: 'reload', star: 'star', ext: 'ext', menu: 'dots', fp: 'up', fn: 'down', fx: 'stop', dl: 'dl', later: 'stop' })) $(id).append(svg(n));
function el(tag, props = {}, ...kids) { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; }
const PAGE_ICON = { settings: 'gear', history: 'clock', downloads: 'dl', newtab: 'plus' };
function fav(src, page) {
  if (page) { const d = el('div', { className: 'fav' }); d.append(svg(PAGE_ICON[page])); return d; }
  const blank = () => { const d = el('div', { className: 'fav' }); d.append(svg('globe')); return d; };
  if (!src) return blank();
  const i = el('img', { className: 'fav', src, alt: '', draggable: false }); i.onerror = () => i.replaceWith(blank()); return i;
}
const q = $('q');
let st = { tabs: [], bookmarks: [] }, editing = false, seq = 0, lastActive, dragId = null, dragMark = null, marksKey;

const EASE = 'cubic-bezier(.2,0,0,1)', calm = matchMedia('(prefers-reduced-motion:reduce)');
const move = (e, frames, ms) => e.animate(frames, { duration: calm.matches ? 0 : ms, easing: EASE });
const els = new Map(); // 탭 id -> { d, ... }. 요소를 재사용해야 애니메이션이 끊기지 않는다
let first = true, activeShown;

function makeTab(id) {
  const x = el('button', { className: 'ib x', title: '닫기 (Ctrl+W)' }, svg('stop'));
  const snd = el('button', { className: 'ib snd', hidden: true });
  const label = el('span'), slot = el('div', { className: 'slot' });
  const d = el('div', { className: 'tab', draggable: true }, slot, label, snd, x);
  d.setAttribute('role', 'tab');
  x.onclick = (e) => { e.stopPropagation(); shell.send('close', id); };
  d.onmousedown = (e) => {
    if (e.button !== 0 || x.contains(e.target) || snd.contains(e.target) || id === st.activeId) return;
    for (const o of els.values()) o.d.classList.toggle('on', o.d === d); // 응답을 기다리지 않고 바로 표시
    shell.send('activate', id);
  };
  d.onauxclick = (e) => { if (e.button === 1) shell.send('close', id); };
  d.oncontextmenu = (e) => { e.preventDefault(); shell.send('tab-menu', { id, x: e.clientX, y: e.clientY }); };
  snd.onclick = (e) => { e.stopPropagation(); shell.send('mute', id); };
  d.ondragstart = (e) => { dragId = id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/x-tab', String(id)); setTimeout(() => shell.send('drag-tab', id)); };
  d.ondragover = (e) => { if (dragId !== null) { e.preventDefault(); d.classList.toggle('drop', dragId !== id); } };
  d.ondragleave = () => d.classList.remove('drop');
  d.ondrop = (e) => { e.preventDefault(); d.classList.remove('drop'); if (dragId !== null && dragId !== id) shell.send('move', { id: dragId, to: id }); };
  d.ondragend = () => { dragId = null; shell.send('drag-end'); render(st); };
  return { d, x, label, slot, snd, sound: '', title: null, icon: undefined };
}
function renderTabs(s) {
  const box = $('tabs'), ids = new Set(s.tabs.map((t) => t.id));
  for (const [id, o] of els) {
    if (ids.has(id)) continue;
    els.delete(id);
    const w = o.d.offsetWidth; o.d.classList.add('gone');
    move(o.d, [{ width: `${w}px`, flexBasis: `${w}px`, minWidth: 0, opacity: 1 }, { width: 0, flexBasis: 0, minWidth: 0, paddingLeft: 0, paddingRight: 0, opacity: 0 }], 160).onfinish = () => o.d.remove();
  }
  const fresh = s.tabs.filter((t) => !els.has(t.id));
  const reorder = !fresh.length && s.tabs.map((t) => els.get(t.id).d).some((d, i, a) => i && !(a[i - 1].compareDocumentPosition(d) & 4));
  const before = reorder ? new Map([...els].map(([id, o]) => [id, o.d.getBoundingClientRect().left])) : null;
  let prev = null;
  for (const t of s.tabs) {
    let o = els.get(t.id);
    const isNew = !o;
    if (isNew) els.set(t.id, (o = makeTab(t.id)));
    if (isNew || reorder) { if (prev) prev.after(o.d); else box.prepend(o.d); }
    prev = o.d;
    if (isNew && !first) move(o.d, [{ flexBasis: 0, minWidth: 0, opacity: 0 }, { flexBasis: '220px', minWidth: '42px', opacity: 1 }], 180);
    const on = t.id === s.activeId;
    o.d.classList.toggle('on', on); o.d.classList.toggle('mate', !on && !!s.split?.panes.some((p) => p.id === t.id)); o.d.setAttribute('aria-selected', on);
    if (o.title !== t.title) { o.title = o.label.textContent = o.d.title = t.title; o.x.setAttribute('aria-label', `${t.title} 닫기`); }
    const sound = t.muted ? 'mute' : t.audible ? 'sound' : '';
    if (o.sound !== sound) { o.sound = sound; o.snd.hidden = !sound; if (sound) { o.snd.replaceChildren(svg(sound)); o.snd.title = t.muted ? '음소거 해제' : '음소거'; } }
    const icon = t.loading ? 'spin' : t.page || t.icon || '';
    if (o.icon !== icon) { o.icon = icon; o.slot.replaceChildren(t.loading ? el('div', { className: 'fav spin' }) : fav(t.icon, t.page)); }
  }
  if (before) for (const [id, o] of els) { const dx = before.get(id) - o.d.getBoundingClientRect().left; if (dx) move(o.d, [{ transform: `translateX(${dx}px)` }, { transform: 'none' }], 180); }
  first = false;
  if (activeShown !== s.activeId || fresh.length) { activeShown = s.activeId; els.get(s.activeId)?.d.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
}
let reloadIcon, extsKey;
function why(e) {
  if (e === 'CRASHED') return ['페이지가 멈췄어', '메모리가 부족하거나 페이지에 문제가 있을 수 있어.'];
  if (/INTERNET_DISCONNECTED|NETWORK_CHANGED/.test(e)) return ['인터넷에 연결되어 있지 않아', '와이파이나 랜선 연결을 확인해 봐.'];
  if (/NAME_NOT_RESOLVED|ADDRESS_INVALID/.test(e)) return ['사이트를 찾을 수 없어', '주소에 오타가 없는지 확인해 봐.'];
  if (/REFUSED|UNREACHABLE|RESET|CLOSED|EMPTY_RESPONSE/.test(e)) return ['사이트가 응답하지 않아', '서버가 꺼져 있거나 잠깐 문제가 생겼을 수 있어.'];
  if (/TIMED_OUT/.test(e)) return ['응답이 너무 오래 걸려', '잠시 뒤에 다시 시도해 봐.'];
  if (/CERT|SSL/.test(e)) return ['안전하지 않은 연결이라 막았어', '인증서가 올바르지 않아. 비밀번호 같은 정보가 새어 나갈 수 있어.'];
  return ['페이지를 열 수 없어', ''];
}
const showPage = (p) => window.showPage?.(p);
function render(s) {
  const switched = s.activeId !== lastActive;
  lastActive = s.activeId; st = s;
  if (dragId === null || s.tabs.length !== els.size) renderTabs(s);
  if (!editing || switched) { q.value = s.url;  }
  $('back').disabled = !s.canBack; $('forward').disabled = !s.canForward;
  if (reloadIcon !== s.loading) { reloadIcon = s.loading; $('reload').replaceChildren(svg(s.loading ? 'stop' : 'reload')); }
  $('menu').classList.toggle('dot', !!s.updateReady);
  $('star').classList.toggle('on', s.bookmarked); $('star').hidden = !/^https?:/.test(s.url);
  $('home').hidden = s.page !== 'newtab';
  $('warn').hidden = !/^http:\/\/(?!(localhost|127\.0\.0\.1)([:/]|$))/.test(s.url);
  $('dl').hidden = !s.dl; if (s.dl) { $('dl').classList.toggle('busy', s.dl.busy > 0); $('dl').style.setProperty('--p', `${s.dl.pct}%`); }
  $('ask').hidden = !s.ask; if (s.ask) { $('ask').firstElementChild.textContent = s.ask.text; $('yes').textContent = s.ask.yes; $('yes').disabled = !!s.ask.busy; $('no').hidden = !s.ask.no; $('no').textContent = s.ask.no || ''; $('later').hidden = !s.ask.no; }
  const xk = JSON.stringify(s.exts);
  if (xk !== extsKey) {
    extsKey = xk;
    $('extbar').replaceChildren(...s.exts.map((x) => {
      const at = (e) => { const b = e.currentTarget.getBoundingClientRect(); return { id: x.id, x: Math.round(b.right), y: Math.round(b.bottom) + 6 }; };
      const b = el('button', { className: 'ib', title: x.title, ariaLabel: x.title, onclick: (e) => shell.send('ext-click', at(e)), oncontextmenu: (e) => { e.preventDefault(); shell.send('ext-button-menu', { id: x.id, x: e.clientX, y: e.clientY }); } }, x.icon ? el('img', { src: x.icon, alt: '', draggable: false }) : svg('ext'));
      if (x.badge) b.append(el('small', { textContent: x.badge })); return b;
    }));
  }
  showPage(s.page);
  $('error').hidden = !s.error;
  if (s.error) { const [h, t] = why(s.error); $('ehead').textContent = h; $('etip').textContent = t; $('etext').textContent = s.error === 'CRASHED' ? s.url : `${s.url} · ${s.error}`; }
  $('marks').hidden = !s.showMarks; $('find').hidden = !s.finding;
  $('fc').textContent = s.found ? `${s.found.at}/${s.found.n}` : '';
  window.showSide?.(s);
  const key = JSON.stringify(s.bookmarks);
  if (key !== marksKey) {
    marksKey = key;
    const open = (b) => ({ title: `${b.title}\n${b.url}`, onclick: (e) => shell.send(e.ctrlKey ? 'open-bg' : 'open', b.url), onauxclick: (e) => { if (e.button === 1) shell.send('open-bg', b.url); }, oncontextmenu: (e) => { e.preventDefault(); shell.send('mark-menu', { url: b.url, x: e.clientX, y: e.clientY }); } });
    $('marks').replaceChildren(...s.bookmarks.map((b) => {
      const e = el('button', { ...open(b), draggable: true }, fav(b.icon), el('span', { textContent: b.title }));
      e.ondragstart = () => { dragMark = b.url; }; e.ondragend = () => { dragMark = null; };
      e.ondragover = (v) => { if (dragMark) { v.preventDefault(); e.classList.toggle('drop', dragMark !== b.url); } };
      e.ondragleave = () => e.classList.remove('drop');
      e.ondrop = () => { e.classList.remove('drop'); if (dragMark && dragMark !== b.url) shell.send('mark-move', { from: dragMark, to: b.url }); };
      return e;
    }));
    $('tiles').replaceChildren(...s.bookmarks.slice(0, 12).map((b) => el('button', open(b), el('i', {}, fav(b.icon)), el('span', { textContent: b.title }))));
  }
  if (switched) $('hq').value = '';
}
shell.on('state', render);
shell.on('blur-bar', () => document.activeElement?.blur());
shell.on('focus-bar', () => { q.focus(); q.select(); });
shell.on('focus-find', () => { $('fq').focus(); $('fq').select(); if ($('fq').value) shell.send('find', { text: $('fq').value }); });

// 주소창과 새 탭 검색창에 같은 제안 목록을 붙인다
function attach(input, form, box, idle) {
  let list = [], sel = 0, typed = '', n = 0;
  const close = () => { n++; list = []; sel = 0; shell.send('suggest-close'); };
  const query = async () => {
    const id = ++n, r = box.getBoundingClientRect();
    typed = input.value; sel = 0;
    const got = await shell.ask('suggest', { q: typed, rect: { x: r.left - 8, y: r.bottom + 2, w: r.width + 16 } });
    if (id === n) list = got || [];
  };
  const step = (d) => {
    if (!list.length) return;
    sel = (sel + d + list.length) % list.length;
    input.value = sel ? list[sel] : typed; shell.send('suggest-sel', sel);
  };
  const submit = () => {
    const v = input.value, i = sel; const had = list.length;
    n++; list = []; sel = 0;
    input.blur();
    if (had && i > 0) shell.send('suggest-pick', i); else { shell.send('suggest-close'); if (v.trim()) shell.send('go', v); }
  };
  input.addEventListener('input', () => { editing = true; if (input.value.trim()) query(); else close(); });
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (list.length) step(e.key === 'ArrowDown' ? 1 : -1); else if (input.value.trim() && e.key === 'ArrowDown') query(); }
    else if (e.key === 'Escape') { e.preventDefault(); if (list.length) { input.value = typed; close(); } else idle(); }
    else if (e.key === 'Enter' && e.ctrlKey && /^[\w-]+$/.test(input.value)) { e.preventDefault(); input.value = `www.${input.value}.com`; sel = 0; submit(); }
  });
  // 목록을 클릭할 때 먼저 닫히지 않도록 잠깐 기다린다
  input.addEventListener('blur', () => { editing = false; setTimeout(() => { if (document.activeElement !== input && list.length) close(); }, 150); });
  form.onsubmit = (e) => { e.preventDefault(); submit(); };
}
attach(q, $('bar'), $('bar'), () => { editing = false; q.value = st.url || ''; shell.send('blur'); q.select(); });
attach($('hq'), $('hf'), $('hq'), () => { $('hq').value = ''; });
let clicked = false;
q.addEventListener('mousedown', () => { clicked = document.activeElement !== q; });
q.addEventListener('mouseup', () => { if (clicked && q.selectionStart === q.selectionEnd) q.select(); clicked = false; });
q.addEventListener('focus', () => { if (!clicked) q.select(); });
q.addEventListener('blur', () => { q.value = st.url || ''; });
$('back').onclick = () => shell.send('back'); $('forward').onclick = () => shell.send('forward'); $('new').onclick = () => shell.send('new');
$('reload').onclick = () => shell.send(st.loading ? 'stop' : 'reload'); $('retry').onclick = () => shell.send('reload');
$('dl').onclick = () => shell.send('page', 'downloads'); $('yes').onclick = () => shell.send('answer', true); $('no').onclick = () => shell.send('answer', false); $('later').onclick = () => shell.send('answer', null);
$('tabs').addEventListener('wheel', (e) => { $('tabs').scrollLeft += e.deltaY || e.deltaX; }, { passive: true });
$('star').onclick = () => shell.send('bookmark');
for (const id of ['ext', 'menu']) $(id).onclick = (e) => { const r = e.currentTarget.getBoundingClientRect(); shell.send(`${id}-menu`, { x: Math.round(r.right), y: Math.round(r.bottom) + 6, right: true }); };
$('fq').oninput = () => shell.send('find', { text: $('fq').value });
$('fq').onkeydown = (e) => { if (e.key === 'Escape') shell.send('find-close'); else if (e.key === 'Enter') { e.preventDefault(); shell.send('find', { text: $('fq').value, next: true, back: e.shiftKey }); } };
$('find').onsubmit = (e) => e.preventDefault();
$('fn').onclick = () => shell.send('find', { text: $('fq').value, next: true });
$('fp').onclick = () => shell.send('find', { text: $('fq').value, next: true, back: true });
$('fx').onclick = () => shell.send('find-close');

