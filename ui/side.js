// 왼쪽 사이드바와 나란히 보기 구분선
const SIDE = { tabs: '탭', marks: '북마크', history: '방문 기록', downloads: '다운로드' };
const RAIL_ICON = { tabs: 'tabs', marks: 'marks', history: 'clock', downloads: 'dl' };
const RAIL_KEY = { tabs: ' (Ctrl+Shift+E)', history: ' (Ctrl+Shift+H)' };
let sideView = null, sideKey = '', sideTicket = 0, renaming = null;
const railBtns = {};
for (const v of Object.keys(SIDE)) { const b = el('button', { className: 'ib', title: SIDE[v] + (RAIL_KEY[v] || ''), ariaLabel: SIDE[v], onclick: () => shell.send('side', v) }, svg(RAIL_ICON[v])); railBtns[v] = b; $('rail').append(b); }
$('rail').append(el('div', { className: 'gap' }), el('button', { className: 'ib', title: '설정 (Ctrl+,)', ariaLabel: '설정', onclick: () => shell.send('page', 'settings') }, svg('gear')));

const sRow = (ic, text, sub, on, acts, p) => el('div', { className: `sr${on ? ' on' : ''}`, title: p.title || text, ...p }, ic, el('span', { textContent: text }), ...(sub ? [el('small', { textContent: sub })] : []), ...acts);
const sAct = (n, t, f) => el('button', { className: 'ib', title: t, ariaLabel: t, onclick: (e) => { e.stopPropagation(); f(); } }, svg(n));
const openers = (u) => ({ onclick: (e) => shell.send(e.ctrlKey ? 'open-bg' : 'open', u), onauxclick: (e) => { if (e.button === 1) shell.send('open-bg', u); } });
const LIST = {
  tabs: (f) => st.tabs.filter((t) => f(t.title, t.web)).map((t) => sRow(t.loading ? el('div', { className: 'fav spin' }) : fav(t.icon, t.page), t.title, '', t.id === st.activeId, [sAct('stop', '닫기', () => shell.send('close', t.id))], { onclick: () => shell.send('activate', t.id), onauxclick: (e) => { if (e.button === 1) shell.send('close', t.id); }, oncontextmenu: (e) => { e.preventDefault(); shell.send('tab-menu', { id: t.id, x: e.clientX, y: e.clientY }); } })),
  marks: (f) => st.bookmarks.filter((b) => f(b.title, b.url)).map((b) => {
    if (renaming === b.url) {
      const i = el('input', { value: b.title, spellcheck: false }), done = (ok) => { if (renaming !== b.url) return; renaming = null; if (ok) shell.send('mark-rename', { url: b.url, title: i.value }); drawSide(); };
      i.onkeydown = (e) => { if (e.isComposing) return; if (e.key === 'Enter') done(true); else if (e.key === 'Escape') done(false); }; i.onblur = () => done(true);
      setTimeout(() => { i.focus(); i.select(); });
      return el('div', { className: 'sr' }, fav(b.icon), i);
    }
    return sRow(fav(b.icon), b.title, '', st.url === b.url, [], { title: `${b.title}\n${b.url}`, ...openers(b.url), oncontextmenu: (e) => { e.preventDefault(); shell.send('mark-menu', { url: b.url, x: e.clientX, y: e.clientY }); } });
  }),
  async history(_f, q) {
    let last = null;
    return (await shell.ask('history', q)).slice(0, 200).flatMap((x) => { const d = day(x.at), h = d === last ? [] : [el('h3', { textContent: d })]; last = d; return [...h, sRow(fav(null), x.t || x.u, clock(x.at), false, [sAct('stop', '기록에서 삭제', () => shell.send('hist-remove', x.u))], { title: x.u, ...openers(x.u) })]; });
  },
  async downloads(f) {
    return (await shell.ask('downloads')).filter((d) => f(d.name)).map((d) => { const run = d.state === 'progressing', ok = d.state === 'completed' && !d.gone; return sRow(fav(null, 'downloads'), d.name, run ? (d.total ? `${Math.round((d.got / d.total) * 100)}%` : size(d.got)) : ok ? size(d.got) : d.gone ? '없음' : d.state === 'paused' ? '끊김' : '실패', false, run ? [sAct('stop', '취소', () => shell.send('dl-cancel', d.id))] : [], { onclick: () => { if (d.state === 'paused') shell.send('dl-resume', d.id); else if (ok) shell.send(d.openable ? 'dl-open' : 'dl-show', d.id); } }); });
  },
};
const EMPTY = { tabs: '맞는 탭이 없어', marks: '북마크가 없어', history: '기록이 없어', downloads: '받은 파일이 없어' };
async function drawSide() {
  const v = sideView, id = ++sideTicket; if (!v) return;
  const q = $('sq').value.trim().toLowerCase(), terms = q.split(/\s+/).filter(Boolean);
  const rows = await LIST[v]((...s) => terms.every((t) => s.join(' ').toLowerCase().includes(t)), q);
  if (id !== sideTicket) return;
  const top = $('sl').scrollTop;
  $('sl').replaceChildren(...(rows.length ? rows : [el('p', { textContent: q && v !== 'tabs' ? '맞는 항목이 없어' : EMPTY[v] })])); $('sl').scrollTop = top;
}
$('sq').oninput = drawSide;
$('sq').onkeydown = (e) => { if (e.isComposing) return; if (e.key === 'Escape') { if ($('sq').value) { $('sq').value = ''; drawSide(); } else shell.send('blur'); } else if (e.key === 'Enter') $('sl').querySelector('.sr')?.click(); };

// 사이드바 폭. 여기서 프레임마다 폭을 정하고 메인에 알려 웹페이지가 같이 움직이게 한다
let cur = 0, goal = 0, raf = 0, grabbed = false;
function setW(w) { cur = Math.round(w); $('body').style.setProperty('--side', `${cur}px`); $('side').hidden = cur <= 0; }
function slideTo(to) {
  cancelAnimationFrame(raf);
  const from = cur, ms = 190; let t0 = null;
  if (calm.matches || document.hidden) { setW(to); shell.send('slide-end'); return; }
  const step = (t) => {
    t0 ??= t; const k = Math.min(1, (t - t0) / ms);
    setW(from + (to - from) * (1 - (1 - k) ** 3)); shell.send('slide', cur);
    if (k < 1) raf = requestAnimationFrame(step); else { shell.send('slide-end'); if (!cur) $('sl').replaceChildren(); }
  };
  raf = requestAnimationFrame(step);
}
window.showSide = (s) => {
  $('rail').hidden = !s.side.rail;
  const open = s.side.w > 0, v = open ? s.side.view : null;
  if (!grabbed && s.side.w !== goal) { goal = s.side.w; if (goal) $('body').style.setProperty('--sin', `${goal}px`); if (s.side.slide) slideTo(goal); else { cancelAnimationFrame(raf); setW(goal); } }
  for (const k in railBtns) railBtns[k].classList.toggle('on', k === v);
  // 목록에 보이는 내용이 바뀐 때만 다시 그린다
  const key = v === 'tabs' ? JSON.stringify([s.tabs, s.activeId]) : v === 'marks' ? JSON.stringify([s.bookmarks, s.url]) : '';
  if (v !== sideView) { sideView = v; sideKey = key; renaming = null; $('sq').value = ''; if (v) { $('side').querySelector('h2').textContent = SIDE[v]; $('sq').placeholder = `${SIDE[v]} 검색`; $('sl').scrollTop = 0; drawSide(); } }
  else if (key !== sideKey) { sideKey = key; if (!renaming) drawSide(); }

  placeSplit(s.split); showStatus(s);
};
// 칸 위치는 메인이 계산해서 보내준다(stage 기준 px)
const divs = new Map();
function placeSplit(sp) {
  const box = (e, p) => Object.assign(e.style, { left: `${p.x}px`, top: `${p.y}px`, width: `${p.w}px`, height: `${p.h}px` });
  const mine = sp?.panes.find((p) => p.id === st.activeId);
  $('stage').classList.toggle('split', !!sp);
  if (mine) box($('pane'), mine); else $('pane').removeAttribute('style');
  $('ghosts').replaceChildren(...(sp ? sp.panes.filter((p) => p.blank && p.id !== st.activeId).map((p) => { const g = el('div', { className: 'ghost', textContent: p.blank, onclick: () => shell.send('activate', p.id) }); box(g, p); return g; }) : []));
  const seen = new Set();
  for (const d of sp?.dividers || []) {
    seen.add(d.path); let e = divs.get(d.path);
    if (!e) {
      e = el('div'); divs.set(d.path, e); $('stage').append(e); const me = e;
      drag(e, () => shell.send('split-grab', d.path), (x, y) => {
        const { area: a, dir } = me.info, r = $('stage').getBoundingClientRect(), row = dir === 'row';
        shell.send('ratio', { path: d.path, v: Math.max(0.01, Math.min(0.99, ((row ? x - r.left - a.x : y - r.top - a.y) - 3) / ((row ? a.w : a.h) - 6))) });
      }, () => shell.send('split-drop'));
      e.ondblclick = () => { shell.send('ratio', { path: d.path, v: 0.5 }); shell.send('split-drop'); };
    }
    e.info = d; e.className = `divide ${d.dir}${e.classList.contains('drag') ? ' drag' : ''}`; box(e, d);
  }
  for (const [k, e] of divs) if (!seen.has(k)) { e.remove(); divs.delete(k); }
}
// 상태 표시줄
function showStatus(s) {
  const b = s.status; document.documentElement.dataset.theme = s.who?.theme || 'ocean';
  $('badge').hidden = !s.who; $('status').hidden = !b;
  if (s.who) { $('badge').textContent = s.who.name; $('badge').title = s.who.theme === 'incognito' ? '방문 기록과 쿠키가 남지 않아. 받은 파일은 남아.' : '독립 프로필'; }
  if (!b) return;
  $('sbsplit').textContent = s.split ? `${s.split.panes.length}칸 분할` : '분할'; $('sbzoom').hidden = b.zoom === 100; $('sbzoom').textContent = `${b.zoom}%`; $('sbtabs').textContent = `탭 ${b.count}`;
  $('link').textContent = s.link;
}
const tick = () => { const d = new Date(); $('clock').textContent = d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false }); setTimeout(tick, 60050 - (d % 60000)); };
tick();
const above = (e) => { const r = e.currentTarget.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top) - 6, up: true }; };
$('sbsplit').onclick = (e) => shell.send('split-menu', above(e)); $('sbzoom').onclick = () => shell.send('zoom0'); $('sbtabs').onclick = () => shell.send('side', 'tabs'); $('sbcmd').onclick = () => shell.send('palette');
$('badge').onclick = (e) => { const r = e.currentTarget.getBoundingClientRect(); shell.send('profile-menu', { x: r.left, y: r.bottom + 6 }); };
shell.on('link', (t) => { $('link').textContent = t; });
// 이동은 한 프레임에 한 번만 처리
function drag(e, start, move, end) {
  let id = 0, x = 0, y = 0;
  e.onpointerdown = (d) => {
    if (d.button) return;
    d.preventDefault(); e.setPointerCapture(d.pointerId); e.classList.add('drag'); start(); x = d.clientX; y = d.clientY;
    e.onpointermove = (v) => { x = v.clientX; y = v.clientY; id ||= requestAnimationFrame(() => { id = 0; move(x, y); }); };
  };
  e.onlostpointercapture = () => { if (id) { cancelAnimationFrame(id); id = 0; move(x, y); } e.onpointermove = null; e.classList.remove('drag'); end(); };
}
drag($('sgrip'), () => { cancelAnimationFrame(raf); grabbed = true; $('side').classList.add('drag'); shell.send('side-grab'); },
  (x) => { const l = $('rail').offsetWidth; setW(Math.max(200, Math.min(520, innerWidth - l - 300, x - l))); shell.send('slide', cur); },
  () => { grabbed = false; goal = cur; $('body').style.setProperty('--sin', `${cur}px`); $('side').classList.remove('drag'); shell.send('side-drop', cur); });
shell.on('page-data', (k) => { if (k === sideView) drawSide(); });
shell.on('rename-mark', (u) => { renaming = u; drawSide(); });
shell.send('ready');
