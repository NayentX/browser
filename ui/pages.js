// 방문 기록·다운로드·설정 화면
const box = $('page');
let page = null, histQ = '', ticket = 0;
const btn = (t, f, p = {}) => el('button', { className: 'btn', textContent: t, onclick: f, ...p });
const icon = (n, title, f) => el('button', { className: 'ib', title, ariaLabel: title, onclick: (e) => { e.stopPropagation(); f(); } }, svg(n));
const size = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`);
function day(ms) {
  const d = new Date(ms), a = new Date(); a.setHours(0, 0, 0, 0);
  const n = Math.round((a - new Date(ms).setHours(0, 0, 0, 0)) / 864e5);
  return n === 0 ? '오늘' : n === 1 ? '어제' : d.toLocaleDateString('ko-KR', { year: d.getFullYear() === a.getFullYear() ? undefined : 'numeric', month: 'long', day: 'numeric', weekday: 'short' });
}
const clock = (ms) => new Date(ms).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });

const VIEWS = {
  async history() {
    const list = await shell.ask('history', histQ); let last = null;
    const rows = list.flatMap((x) => {
      const d = day(x.at), out = d === last ? [] : [el('h2', { textContent: d })]; last = d;
      out.push(el('div', { className: 'li go', title: x.u, onclick: (e) => shell.send(e.ctrlKey ? 'open-bg' : 'open', x.u), onauxclick: (e) => { if (e.button === 1) shell.send('open-bg', x.u); } }, el('time', { textContent: clock(x.at) }), el('b', { textContent: x.t || x.u }), el('small', { textContent: x.u.replace(/^https?:\/\//, '') }), icon('stop', '기록에서 삭제', () => shell.send('hist-remove', x.u))));
      return out;
    });
    return { title: '방문 기록', tools: [search(), ...(list.length ? [confirmBtn('모두 지우기', () => shell.send('hist-clear'))] : [])], rows: rows.length ? rows : [none(histQ ? '맞는 기록이 없어' : '아직 기록이 없어')] };
  },
  async downloads() {
    const list = await shell.ask('downloads');
    const rows = list.map((d) => {
      const run = d.state === 'progressing', info = run ? `${size(d.got)}${d.total ? ` / ${size(d.total)}` : ''}` : d.state === 'completed' ? (d.gone ? '파일이 옮겨졌거나 삭제됨' : `${size(d.got)} · ${day(d.at)} ${clock(d.at)}`) : d.state === 'cancelled' ? '취소됨' : d.state === 'paused' ? `${size(d.got)}에서 끊김` : '실패';
      const mid = el('div', {}, el('b', { textContent: d.name }), el('div', { className: 'sub', textContent: info })); mid.className = 'dl';
      if (run && d.total) { const b = el('div', { className: 'bar' }); b.style.setProperty('--p', `${(d.got / d.total) * 100}%`); mid.append(b); }
      const act = run ? [btn('취소', () => shell.send('dl-cancel', d.id))] : d.state === 'paused' ? [btn('이어받기', () => shell.send('dl-resume', d.id)), btn('취소', () => shell.send('dl-cancel', d.id))] : d.state === 'completed' && !d.gone ? [...(d.openable ? [btn('열기', () => shell.send('dl-open', d.id))] : []), btn('폴더 열기', () => shell.send('dl-show', d.id))] : [btn('다시 받기', () => shell.send('open-bg', d.url))];
      return el('div', { className: 'li' }, mid, ...act);
    });
    return { title: '다운로드', tools: list.some((d) => d.state !== 'progressing') ? [btn('목록 비우기', () => shell.send('dl-clear'))] : [], rows: rows.length ? rows : [none('받은 파일이 없어')] };
  },
  async settings() {
    const { prefs: p, engines, version, electron, chrome, ready, online, permNames, incognito, profiles, themes, win32, exts } = await shell.ask('settings');
    const row = (t, sub, ctl) => el('div', { className: 'set' }, el('div', {}, t, ...(sub ? [el('p', { textContent: sub })] : [])), ctl);
    const sw = (k, t, sub) => { const b = el('button', { className: 'sw', role: 'switch', ariaLabel: t, ariaChecked: String(p[k]), onclick: () => { b.ariaChecked = String(!p[k]); shell.send('set', { k, v: !p[k] }); } }); b.setAttribute('role', 'switch'); return row(t, sub, b); };
    const sel = el('select', { ariaLabel: '검색 엔진', onchange: () => shell.send('set', { k: 'engine', v: sel.value }) }, ...engines.map((e) => el('option', { value: e.id, textContent: e.name }))); sel.value = p.engine;
    const perms = Object.entries(p.perms);
    return { title: '설정', tools: [], rows: [
      el('h2', { textContent: '일반' }), row('검색 엔진', '', sel), sw('keepTabs', '이전 탭 이어서 열기', '끄면 켤 때마다 새 탭 하나로 시작해'), sw('rail', '사이드바 버튼 표시', '왼쪽 아이콘 줄. 숨겨도 Ctrl+B로 열 수 있어'), sw('showMarks', '북마크바 표시'), sw('status', '상태 표시줄', '아래쪽에 링크 주소, 확대 비율, 시계를 보여줘'), sw('askSave', '다운로드할 때마다 위치 묻기', '끄면 다운로드 폴더에 바로 저장해'),
      el('h2', { textContent: '개인정보' }), sw('history', '방문 기록 저장', '주소창 제안에도 쓰여'), row('방문 기록', '', btn('보기', () => shell.send('page', 'history'))), row('쿠키와 사이트 데이터', '모든 사이트에서 로그아웃돼', btn('지우기', () => shell.send('clear-site'))),
      ...(incognito ? [] : [el('h2', { id: 'exth', textContent: '확장 프로그램' }), row('확장 추가', '크롬 웹 스토어의 확장 페이지에서 바로 설치하거나 주소를 넣어', el('div', { className: 'acts' }, btn('스토어 열기', () => shell.send('ext-store')), btn('주소로 추가', () => shell.send('ext-add')))),
        ...exts.map((x) => {
          const t = el('button', { className: 'sw', ariaLabel: `${x.name} 켜기`, ariaChecked: String(x.on), onclick: () => { t.ariaChecked = String(!x.on); shell.send('ext-set', { id: x.id, on: !x.on }); } }); t.setAttribute('role', 'switch');
          const e = row(x.name, x.miss.length ? `안 되는 기능: ${x.miss.join(', ')}` : x.text, el('div', { className: 'acts' }, ...(x.button && x.on ? [btn(x.shown ? '툴바에서 숨기기' : '툴바에 보이기', () => shell.send('ext-show', x.id))] : []), ...(x.options ? [btn('설정', () => shell.send('ext-options', x.id))] : []), ...(x.builtin ? [] : [btn('삭제', () => shell.send('ext-remove', x.id))]), t));
          e.prepend(x.icon ? el('img', { className: 'exi', src: x.icon, alt: '' }) : el('div', { className: 'exi' })); e.title = `버전 ${x.version}`; return e;
        })]),
      ...(incognito ? [] : [el('h2', { textContent: '프로필' }), row('독립 프로필', '로그인, 북마크, 방문 기록, 확장 데이터를 서로 공유하지 않는 별도 브라우저', btn('새로 만들기', () => shell.send('prof-new'))),
        ...profiles.map((x) => { const c = el('div', { className: 'acts' }, ...themes.map((t) => { const b = el('button', { className: `dot-t${x.theme === t ? ' on' : ''}`, title: '색 바꾸기', ariaLabel: `색 ${t}`, onclick: () => shell.send('prof-theme', { id: x.id, theme: t }) }); b.dataset.theme = t; return b; }), btn('이름', () => shell.send('prof-rename', x.id)), ...(win32 ? [btn('바로가기', () => shell.send('prof-link', x.id))] : []), ...(x.here ? [] : [btn('열기', () => shell.send('prof-open', x.id)), btn('삭제', () => shell.send('prof-del', x.id))])); return row(x.name, x.here ? '지금 쓰는 프로필' : '', c); })]),
      ...(perms.length ? [el('h2', { textContent: '사이트 권한' }), ...perms.map(([k, v]) => { const [o, n] = k.split('|'); return row(o, `${permNames[n] || n} ${v ? '허용' : '차단'}`, btn('초기화', () => shell.send('perm-remove', k))); })] : []),
      el('h2', { textContent: '정보' }), ...(online ? [sw('autoUpdate', '자동 업데이트', '새 버전을 알아서 받고, 다시 시작할 때 적용해')] : []), row(`버전 ${version}`, `Chromium ${chrome} · Electron ${electron}`, btn(ready ? `${ready}로 업데이트` : online ? '업데이트 확인' : '업데이트 파일 열기', () => shell.send('update'))),
    ] };
  },
};
const none = (t) => el('p', { className: 'none', textContent: t });
function confirmBtn(t, f) { const b = btn(t, () => { if (b.dataset.sure) f(); else { b.dataset.sure = 1; b.textContent = '정말 지울까?'; setTimeout(() => { delete b.dataset.sure; b.textContent = t; }, 3000); } }); return b; }
let searchBox;
function search() { if (!searchBox) searchBox = el('input', { type: 'search', placeholder: '기록 검색', ariaLabel: '기록 검색', spellcheck: false, oninput: () => { histQ = searchBox.value; draw(); } }); return searchBox; }

async function draw() {
  const name = page, id = ++ticket;
  if (!VIEWS[name]) return;
  const v = await VIEWS[name]();
  if (id !== ticket || name !== page) return;
  const top = box.scrollTop, focused = document.activeElement === searchBox, caret = searchBox?.selectionStart;
  box.replaceChildren(el('div', {}, el('header', {}, el('h1', { textContent: v.title }), ...v.tools), ...v.rows));
  box.scrollTop = top;
  if (focused) { searchBox.focus(); searchBox.setSelectionRange(caret, caret); }
}
window.showPage = (p) => {
  const next = VIEWS[p] ? p : null;
  box.hidden = !next;
  if (next === page) return;
  page = next; ticket++; box.scrollTop = 0; box.replaceChildren();
  if (searchBox) searchBox.value = ''; histQ = '';
  if (page) draw();
};
shell.on('page-data', (k) => { if (k === 'goto-ext') { $('exth')?.scrollIntoView({ behavior: calm.matches ? 'auto' : 'smooth' }); return; } if (k === page) draw(); });

