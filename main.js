const { app, net, dialog, BrowserWindow, WebContentsView, session, ipcMain, Menu, clipboard, shell, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { parse, search, ENGINES } = require('./omnibox');
const { History } = require('./history');
const P = require('./panes');
const prof = require('./profiles');
const store = require('./extstore');
const { ExtApi } = require('./extapi');

const RAIL = 46, STRIP = 42, TOOLBAR = 44, MARKS = 34, ROW = 42, STATUS = 24;
const NEWTAB = pathToFileURL(path.join(__dirname, 'ui', 'newtab.html')).href;
// 셸이 직접 그리는 내부 페이지. 주소는 newtab.html#이름 이라서 뒤로/앞으로가 그대로 동작한다
const PAGES = { newtab: '새 탭', history: '방문 기록', downloads: '다운로드', settings: '설정' };
const pageUrl = (p) => (p === 'newtab' ? NEWTAB : `${NEWTAB}#${p}`);
const pageOf = (u) => Object.keys(PAGES).find((p) => pageUrl(p) === u) || null;
const boot = global.browserBoot;
const data = (f) => path.join(app.getPath('userData'), f);
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(data(f), 'utf8')); } catch { return d; } };
const writeJson = (f, v) => { if (prof.incognito) return; try { fs.writeFileSync(data(f), JSON.stringify(v)); } catch (e) { console.error(e); } };

let win, ses, hist, tabs = [], activeId = null, nextId = 1, closed = [], extensions = [];
let finding = false, found = null, ready = null, quitting = false;
let downloads = [], asks = [];
let tree = null; // 창 분할 (panes.js)
let prefs = {
  showMarks: true, engine: 'google', keepTabs: false, askSave: false, history: true, perms: {}, autoUpdate: true, rail: true, sideOpen: false, sideView: 'tabs', sideW: 264, status: true, extOff: [], extHide: [],
  bookmarks: [{ title: 'BOJ', url: 'https://acmicpc.net/' }, { title: 'solved.ac', url: 'https://solved.ac/' }, { title: 'NOJ', url: 'https://oj.nayent.kr/' }],
};
const savePrefs = () => writeJson('prefs.json', zen ? { ...prefs, ...zen } : prefs);

const urlArg = (argv) => argv.slice(1).filter((a) => /^https?:\/\//i.test(a)).slice(-1)[0];
app.on('second-instance', (_e, argv) => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); const u = urlArg(argv); if (u) createTab(u); } });
// 아이디·비밀번호를 요구하는 사이트(HTTP 인증)
app.on('login', (e, wc, _d, info, cb) => {
  const t = tabs.find((x) => x.wc === wc); if (!t || info.isProxy) return;
  e.preventDefault(); if (t.id !== activeId) activate(t.id);
  let sent = false; const stop = () => { if (!sent) { sent = true; cb(); } };
  prompt(`${info.host} 아이디`, '', (user) => { sent = true; prompt(`${info.host} 비밀번호`, '', (pw) => { cb(user, pw); cb = () => {}; }, { secret: true, cancel: () => cb() }); }, { cancel: stop });
});

const active = () => tabs.find((t) => t.id === activeId);
const isWeb = (u) => /^https?:\/\//i.test(u);
const isExt = (u) => extensions.some((e) => u.startsWith(`chrome-extension://${e.id}/`));
const allowed = (u) => isWeb(u) || !!pageOf(u) || u === 'chrome://gpu/' || isExt(u);
const host = (u) => { try { return new URL(u).host; } catch { return ''; } };
const isPage = (t) => !!t?.page;
const curUrl = (t) => (t.error || t.wc.isDestroyed() ? t.want : t.wc.getURL() || t.want);
const webIcon = (i) => (i && !i.startsWith('data:') ? i : null);

// ---------- 탭 ----------
function createTab(url = NEWTAB, { background = false, lazy = null, at = null } = {}) {
  if (!allowed(url)) return null;
  const view = new WebContentsView({ webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, plugins: true, spellcheck: false } });
  view.setBackgroundColor('#ffffff');
  const tab = { id: nextId++, view, title: PAGES[pageOf(url)] || host(url) || '새 탭', icon: null, loading: false, error: null, want: url, page: pageOf(url), committed: false, lazy: !!lazy, audible: false };
  if (lazy) { tab.title = lazy.title || tab.title; tab.icon = lazy.icon || null; }
  const wc = tab.wc = view.webContents; tab.wcId = wc.id; // 닫힌 뒤에는 view.webContents가 사라지므로 따로 들고 있는다
  if (at === null) tabs.push(tab); else tabs.splice(at, 0, tab);
  if (xapi) { xapi.watch(tab); xapi.tabEvent('onCreated', tab); }
  win.contentView.addChildView(view, 0);
  view.setVisible(false);

  const arrived = (u) => {
    const fromShell = tab.page || !tab.committed;
    tab.committed = true; tab.want = u; tab.page = pageOf(u);
    if (tab.page) { tab.title = PAGES[tab.page]; tab.icon = null; }
    layout(); showActive();
    if (tab.id === activeId && !finding) { if (fromShell && !tab.page) wc.focus(); else if (tab.page && !fromShell) win.webContents.focus(); }
    if (isWeb(u) && prefs.history && !prof.incognito) { hist.visit(u, tab.page ? '' : wc.getTitle()); pageData('history'); }
    push(); save();
  };
  wc.on('page-title-updated', (_e, t) => { if (tab.page) return; tab.title = t; hist.title(wc.getURL(), t); pageData('history'); push(); save(); });
  wc.on('page-favicon-updated', (_e, i) => {
    tab.icon = i.find((x) => /^(https?|data):/.test(x)) || null;
    const b = prefs.bookmarks.find((x) => host(x.url) === host(wc.getURL()));
    if (b && webIcon(tab.icon) && b.icon !== tab.icon) { b.icon = tab.icon; savePrefs(); }
    push();
  });
  wc.on('did-start-loading', () => { tab.loading = true; push(); });
  wc.on('did-stop-loading', () => { tab.loading = false; push(); });
  wc.on('did-start-navigation', (d) => { if (d.isMainFrame && !d.isSameDocument) { tab.error = null; tab.want = d.url; showActive(); push(); } });
  wc.on('did-navigate', (_e, u) => { tab.icon = null; arrived(u); });
  wc.on('did-navigate-in-page', (_e, u, main) => { if (main) arrived(u); });
  wc.on('did-fail-load', (_e, code, desc, u, main) => { if (main && code !== -3) fail(tab, u, desc || String(code)); });
  wc.on('render-process-gone', (_e, d) => { if (d.reason !== 'clean-exit') fail(tab, wc.getURL() || tab.want, 'CRASHED'); });
  wc.on('will-navigate', (e) => { if (!allowed(e.url)) { e.preventDefault(); external(e.url); } });
  // 작성 중인 내용이 있는 페이지를 떠날 때. 처리하지 않으면 Electron은 이동을 조용히 막는다
  wc.on('will-prevent-unload', (e) => { if (dialog.showMessageBoxSync(win, { message: '이 페이지에서 나갈까?', detail: '저장하지 않은 내용은 사라져.', buttons: ['나가기', '머무르기'], cancelId: 1, defaultId: 1 }) === 0) e.preventDefault(); else clearTimeout(tab.closing); });
  wc.setWindowOpenHandler(({ url: u, disposition }) => {
    if (!isWeb(u) && !isExt(u) && u !== 'about:blank') { external(u); return { action: 'deny' }; }
    // 로그인 팝업 등은 opener가 필요하므로 별도 창으로 유지
    if (disposition === 'new-window' || u === 'about:blank') return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, backgroundColor: '#ffffff' } };
    createTab(u, { background: disposition === 'background-tab', at: tabs.indexOf(tab) + 1 });
    return { action: 'deny' };
  });
  wc.on('focus', () => { if (tab.id !== activeId && split()?.some((p) => p.id === tab.id)) activate(tab.id, false); });
  wc.on('found-in-page', (_e, f) => { if (tab.id === activeId) { found = { at: f.matches ? f.activeMatchOrdinal : 0, n: f.matches }; push(); } });
  wc.on('context-menu', (_e, p) => contextMenu(tab, p));
  wc.on('before-input-event', shortcuts);
  wc.on('zoom-changed', (_e, d) => zoom(d === 'in' ? 0.5 : -0.5));
  wc.on('update-target-url', (_e, u) => { if (tab.id === activeId) showStatus(u); });
  wc.once('destroyed', () => { if (win && !quitting) closeTab(tab.id); }); // window.close()
  wc.on('audio-state-changed', (e) => { tab.audible = e.audible; push(); });
  wc.on('enter-html-full-screen', () => { tab.full = true; layout(); });
  wc.on('leave-html-full-screen', () => { tab.full = false; layout(); });

  if (!lazy) wc.loadURL(url).catch(() => {});
  if (!background || (!activeId && !lazy)) activate(tab.id); else push();
  if (url === NEWTAB && !background) focusBar();
  save();
  return tab;
}
function fail(tab, url, error) { tab.error = error; tab.want = url; if (error !== 'CRASHED') tab.title = host(url) || '오류'; tab.loading = false; showActive(); push(); }

const askedExternal = new Set();
async function external(u) {
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(u)?.[1]?.toLowerCase();
  if (!scheme || ['javascript', 'file', 'data', 'blob', 'about', 'chrome', 'devtools', 'view-source', 'ms-msdt', 'search-ms'].includes(scheme) || askedExternal.has(scheme)) return;
  askedExternal.add(scheme);
  const r = await dialog.showMessageBox(win, { message: '다른 앱을 열까?', detail: u.slice(0, 300), buttons: ['열기', '취소'], cancelId: 1, defaultId: 1 });
  askedExternal.delete(scheme);
  if (r.response === 0) shell.openExternal(u).catch(() => {});
}

const drawable = (t) => t && t.committed && !t.error && !t.page;
const byId = (id) => tabs.find((t) => t.id === id);
const inTree = () => !!tree?.a && P.has(tree, activeId) && !active()?.full;
const split = () => (inTree() ? P.leaves(tree).map(byId) : null);
// 새 탭을 먼저 보이고 나서 이전 탭을 숨겨야 전환할 때 배경이 번쩍이지 않는다
function showActive() {
  if (!win) return;
  const on = (split() || [active()]).filter(drawable);
  for (const t of on) if (!t.view.getVisible()) t.view.setVisible(true);
  for (const x of tabs) if (!on.includes(x) && x.view.getVisible()) x.view.setVisible(false);
}
function wake(t) { if (t.lazy) { t.lazy = false; t.wc.loadURL(t.want).catch(() => {}); } }
function activate(id, focus = true) {
  const t = tabs.find((x) => x.id === id);
  if (!t) return;
  if (id !== activeId) { if (linkText) showStatus(''); if (finding) closeFind(false); hideOverlay('status'); hideOverlay('suggest'); }
  if (id !== activeId) closeExtPopup();
  if (id !== activeId && xapi) setImmediate(() => xapi.tabEvent('onActivated', byId(id)));
  activeId = id; t.used = Date.now();
  layout(); showActive();
  (split() || [t]).forEach(wake);
  if (focus) { win.webContents.send('blur-bar'); if (t.page || t.error) win.webContents.focus(); else t.wc.focus(); }
  push(); save();
}
const MAX_PANES = 6;
function setTree(t, focus) { tree = t?.a ? t : null; activate(focus ?? activeId); }
function unsplit() { tree = null; layout(); showActive(); push(); save(); }
function putBeside(id, target, side) {
  const base = tree && P.has(tree, target) ? tree : { id: target };
  if (side !== 'center' && P.leaves(P.remove(base, id)).length >= MAX_PANES) { toast('더 나눌 수 없어', `한 화면에 ${MAX_PANES}칸까지야`, [], 3000); return; }
  setTree(P.insert(base, target, id, side), id);
}
// 화면에 없는 탭을 최근에 쓴 순서로
const spare = () => tabs.filter((t) => t.id !== activeId && !(inTree() && P.has(tree, t.id)) && t.page !== 'newtab').sort((x, y) => (y.used || 0) - (x.used || 0));
function splitTo(side) {
  const cur = activeId, t = spare()[0] || createTab(NEWTAB, { background: true, at: tabs.indexOf(active()) + 1 });
  putBeside(t.id, cur, side); if (active()?.page === 'newtab') focusBar();
}
function usePreset(kind) {
  const n = P.PRESET[kind][1], cur = activeId, ids = [...new Set([cur, ...(inTree() ? P.leaves(tree) : []), ...spare().map((t) => t.id)])].slice(0, n);
  while (ids.length < n) ids.push(createTab(NEWTAB, { background: true }).id);
  setTree(P.preset(kind, ids), cur);
}
function focusPane(way) { if (!inTree()) return; const id = P.neighbor(P.rects(tree, stage()).panes, activeId, way); if (id) activate(id); }
function closeTab(id) {
  const i = tabs.findIndex((t) => t.id === id);
  if (i < 0) return;
  clearTimeout(tabs[i].closing);
  const [t] = tabs.splice(i, 1), url = curUrl(t), wcId = t.wcId;
  if (!quitting) xapi?.tabGone(wcId);
  if (isWeb(url)) closed.push({ url, at: i });
  asks = asks.filter((a) => { if (a.tab === id) a.cb(false); return a.tab !== id; });
  win.contentView.removeChildView(t.view);
  if (!t.wc.isDestroyed()) t.wc.close();
  let mate = null;
  if (tree && P.has(tree, id)) { const rest = P.remove(tree, id); mate = P.leaves(rest)[0]; tree = rest?.a ? rest : null; }
  if (id === activeId) {
    activeId = null; finding = false; found = null; hideOverlay('status');
    if (mate) activate(mate); else if (tabs.length) activate(tabs[Math.min(i, tabs.length - 1)].id); else createTab();
  }
  layout(); showActive(); push(); save();
}
// 사용자가 닫을 때는 작성 중인 내용이 있는지 페이지에 먼저 묻는다. 응답이 없는 페이지는 잠시 뒤 강제로 닫는다
function askClose(id) {
  const t = byId(id); if (!t) return;
  if (t.page || t.error || !t.committed || t.wc.isCrashed()) { closeTab(id); return; }
  clearTimeout(t.closing); t.closing = setTimeout(() => closeTab(id), 1500); t.wc.close({ waitForBeforeUnload: true });
}
function reopen() { const c = closed.pop(); if (c) createTab(c.url, { at: Math.min(c.at, tabs.length) }); }
function openPage(p) { const t = tabs.find((x) => x.page === p); if (t) activate(t.id); else if (active()?.page === 'newtab') active().wc.loadURL(pageUrl(p)).catch(() => {}); else createTab(pageUrl(p)); }
function openUnique(url) { const t = tabs.find((x) => x.wc.getURL().split('#')[0] === url); if (t) activate(t.id); else createTab(url); }
function moveTab({ id, to }) {
  const a = tabs.findIndex((t) => t.id === id), b = tabs.findIndex((t) => t.id === to);
  if (a < 0 || b < 0) return;
  tabs.splice(b, 0, tabs.splice(a, 1)[0]); push(); save();
}
// 화면 배치. ui/style.css의 크기와 맞아야 한다
function geometry() {
  const [w, full] = win.getContentSize(), h = full - (prefs.status ? STATUS : 0), rail = prefs.rail ? RAIL : 0;
  let side = prefs.sideOpen ? Math.min(Math.max(200, prefs.sideW), w - rail - 300) : 0;
  if (side < 180) side = 0; // 창이 좁으면 사이드바를 접는다
  const x = rail + side, y = STRIP + TOOLBAR + (prefs.showMarks ? MARKS : 0) + (finding ? ROW : 0) + (asks.some((a) => a.tab === activeId) || storeOffer(active()) ? ROW : 0);
  return { rail, side, x, y, w: Math.max(0, w - x), h: Math.max(0, h - y), full: { x: 0, y: 0, width: w, height: full } };
}
const stage = () => { const g = geometry(); return { x: g.x, y: g.y, w: g.w, h: g.h }; };
// 움직이는 동안에는 페이지 폭을 미리 넓게 잡아 두고 위치만 옮긴다. 매 프레임 폭을 바꾸면 페이지 전체를 다시 배치하느라 끊긴다
let slide = null; // { w 지금 폭, min 움직이는 동안 가장 좁은 폭 }
let splitDrag = null, slideTimer = null;
function slideStart(w, min) { slide = { w, min }; clearTimeout(slideTimer); slideTimer = setTimeout(slideEnd, 600); layout(); }
function slideEnd() { clearTimeout(slideTimer); if (slide) { slide = null; layout(); push(); } }
function layout() {
  const t = active();
  if (!t || !win) return;
  const g = geometry(), s = split();
  if (slide) { const all = g.w + g.x; g.x = g.rail + slide.w; g.w = all - g.rail - slide.min; }
  if (t.full) t.view.setBounds(g.full);
  else if (!s) t.view.setBounds({ x: g.x, y: g.y, width: g.w, height: g.h });
  else for (const p of P.rects(tree, { x: g.x, y: g.y, w: g.w, h: g.h }, splitDrag).panes) byId(p.id).view.setBounds({ x: p.x, y: p.y + 2, width: p.w, height: Math.max(0, p.h - 2) });
}
// 구분선을 끄는 동안 칸들이 겹치므로 a < b < 나머지 순서로 쌓는다
function splitGrab(path) {
  if (!inTree()) return;
  splitDrag = path;
  const under = (x, p) => x.startsWith(p), ps = P.rects(tree, stage()).panes, lvl = (p) => (under(p.path, `${path}a`) ? 0 : under(p.path, `${path}b`) ? 1 : 2);
  for (const p of ps.sort((x, y) => lvl(x) - lvl(y))) { const v = byId(p.id).view; if (v.getVisible()) win.contentView.addChildView(v); }
  win.contentView.addChildView(ovView); layout();
}
function splitState() {
  if (!inTree()) return null;
  const o = stage(), { panes, dividers } = P.rects(tree, { x: 0, y: 0, w: o.w, h: o.h });
  return { dividers, panes: panes.map((p) => ({ ...p, blank: drawable(byId(p.id)) ? null : byId(p.id).title })) };
}

let linkText = '';
function whoAmI() { const m = prof.me(); return prof.incognito ? { name: '시크릿', theme: 'incognito' } : m ? { name: m.name, theme: m.theme } : null; }
let pushQueued = false;
function push() { if (!pushQueued) { pushQueued = true; setTimeout(sendState, 8); } }
function sendState() {
  pushQueued = false;
  if (!win || win.isDestroyed()) return;
  const t = active(), h = t?.wc.navigationHistory, url = t ? curUrl(t) : '';
  const shown = pageOf(url) ? (pageOf(url) === 'newtab' ? '' : `browser://${pageOf(url)}`) : url;
  const ask = asks.find((a) => a.tab === activeId), run = downloads.filter((d) => d.state === 'progressing');
  win.setTitle(t ? `${t.title} - Browser` : 'Browser');
  const total = run.reduce((s, d) => s + d.total, 0), got = run.reduce((s, d) => s + d.got, 0);
  win.setProgressBar(run.length ? (total ? got / total : 2) : -1);
  win.webContents.send('state', {
    tabs: tabs.map((x) => ({ id: x.id, title: x.title, icon: x.icon, page: x.page && x.page !== 'newtab' ? x.page : null, web: isWeb(curUrl(x)) ? host(curUrl(x)) : '', loading: x.loading, audible: x.audible, muted: x.wc.isAudioMuted() })),
    activeId, side: { rail: prefs.rail, w: geometry().side, slide: !!slide, view: prefs.sideView }, split: splitState(), status: prefs.status ? { zoom: Math.round((t?.wc.getZoomFactor() || 1) * 100), count: tabs.length, version: boot.version } : null, link: prefs.status ? linkText : '', who: whoAmI(),
    url: shown, loading: !!t?.loading, error: t?.error || null, page: t?.error ? null : t?.page || null,
    canBack: !!h?.canGoBack(), canForward: !!h?.canGoForward(),
    bookmarks: prefs.bookmarks, showMarks: prefs.showMarks, bookmarked: prefs.bookmarks.some((b) => b.url === url), finding, found, updateReady: ready,
    ask: ask ? { text: `${ask.host}에서 ${ask.what}려고 해`, yes: '허용', no: '차단' } : storeOffer(t) ? { text: installing ? '확장을 받는 중…' : '이 확장을 브라우저에 설치할 수 있어', yes: '설치', no: null, busy: !!installing } : null,
    exts: xapi ? extensions.filter((x) => !prefs.extHide.includes(x.id)).map((x) => xapi.button(x)).filter(Boolean).slice(0, 6) : [], dl: downloads.length ? { busy: run.length, pct: total ? Math.round((got / total) * 100) : 0 } : null,
  });
}

// ---------- 세션 저장 ----------
let saveTimer;
function writeState() {
  const keep = tabs.map((t) => ({ u: curUrl(t), title: t.title, icon: webIcon(t.icon), a: t.id === activeId, id: t.id })).filter((x) => isWeb(x.u));
  writeJson('tabs.json', { urls: keep.map(({ u, title, icon }) => ({ u, title, icon })), active: keep.findIndex((x) => x.a), tree: tree && P.leaves(tree).every((id) => keep.some((x) => x.id === id)) ? P.map(tree, (l) => ({ id: keep.findIndex((x) => x.id === l.id) })) : null });
  if (win && !win.isDestroyed()) writeJson('window.json', { ...win.getNormalBounds(), max: win.isMaximized() });
}
function save() { if (quitting) return; clearTimeout(saveTimer); saveTimer = setTimeout(() => { if (!quitting) writeState(); }, 400); }
function restore() {
  // 업데이트하려고 다시 시작한 경우에는 설정과 상관없이 한 번 복원한다
  const once = fs.existsSync(data('restore-once')); fs.rmSync(data('restore-once'), { force: true });
  const s = prefs.keepTabs || once ? readJson('tabs.json', {}) : {};
  const made = (s.urls || []).map((x) => (typeof x === 'string' ? { u: x } : x)).map((x) => createTab(x.u, { background: true, lazy: x })).filter(Boolean);
  try { if (s.tree?.a && P.leaves(s.tree).every((i) => made[i]) && new Set(P.leaves(s.tree)).size === P.leaves(s.tree).length) tree = P.map(s.tree, (l) => ({ id: made[l.id].id })); } catch { tree = null; }
  if (made.length) activate((made[s.active] || made[0]).id); else createTab();
}
function windowBounds() {
  const b = readJson('window.json', null);
  if (!b || !(b.width >= 480) || !(b.height >= 360)) return { width: 1360, height: 860 };
  // 모니터 구성이 바뀌어 창이 화면 밖으로 나가면 위치는 버린다
  const on = screen.getAllDisplays().some(({ workArea: a }) => b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 10 && b.y < a.y + a.height - 40);
  return on ? { x: b.x, y: b.y, width: b.width, height: b.height, max: b.max } : { width: b.width, height: b.height, max: b.max };
}

// ---------- 확장 ----------
let xapi = null, extKeys = {}, extPop = null;
const extDirs = new Map(); // id -> { dir, builtin, m } 꺼 둔 확장도 포함
const extName = (x, t) => store.text(x.path || x.dir, x.manifest || x.m, t);
function optionsUrl(e) { const p = e.manifest.options_ui?.page || e.manifest.options_page; return p ? new URL(p, e.url).href : null; }
async function turnOn(dir) {
  const x = await ses.extensions.loadExtension(dir);
  extensions = [...extensions.filter((e) => e.id !== x.id), x]; extKeys = xapi.keys(); return x;
}
function turnOff(id) {
  closeExtPopup(); tabs.filter((t) => curUrl(t).startsWith(`chrome-extension://${id}/`)).forEach((t) => closeTab(t.id));
  if (extensions.some((e) => e.id === id)) ses.extensions.removeExtension(id);
  extensions = extensions.filter((e) => e.id !== id); xapi.forget(id); extKeys = xapi.keys();
}
function extId(dir, m) { return m.key ? store.idOfKey(Buffer.from(m.key, 'base64')) : require('crypto').createHash('sha256').update(dir, process.platform === 'win32' ? 'utf16le' : 'utf8').digest('hex').slice(0, 32).replace(/./g, (c) => String.fromCharCode(97 + parseInt(c, 16))); }
async function loadExtensions() {
  xapi = new ExtApi({ ses, hist, tabs: () => tabs, active, win: () => win, url: curUrl, createTab, closeTab, activate, moveTab, reopen, toast, refresh: push, closed: () => closed, name: extName, clickExt, openOptions: (x) => { if (optionsUrl(x)) openUnique(optionsUrl(x)); }, marks: () => prefs.bookmarks, setMarks: (l) => { prefs.bookmarks = l; savePrefs(); push(); }, searchUrl: (q) => search(q, prefs.engine).url });
  xapi.start();
  const userDir = data('extensions'), fresh = data('ext-updates');
  fs.mkdirSync(userDir, { recursive: true });
  // 받아 둔 확장 업데이트는 확장을 올리기 전인 지금 바꿔 넣는다
  if (fs.existsSync(fresh)) for (const id of fs.readdirSync(fresh)) try { const to = path.join(userDir, id); if (/^[a-p]{32}$/.test(id) && fs.existsSync(to)) { fs.rmSync(to, { recursive: true, force: true }); fs.renameSync(path.join(fresh, id), to); } else fs.rmSync(path.join(fresh, id), { recursive: true, force: true }); } catch (e) { console.error('확장 업데이트 실패:', id, e.message); }
  for (const [dir, builtin] of [[path.join(__dirname, 'extensions'), true], [userDir, false]]) for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name); let m;
    try { m = JSON.parse(fs.readFileSync(path.join(p, 'manifest.json'), 'utf8').replace(/^\uFEFF/, '')); } catch { continue; }
    const id = extId(p, m); if (extDirs.has(id) && builtin === false && extDirs.get(id).builtin) continue;
    extDirs.set(id, { dir: p, builtin, m });
    if (prefs.extOff.includes(id)) continue;
    try { await turnOn(p); } catch (e) { console.error('확장 로드 실패:', name, e.message); }
  }
}
function setExt(id, on) {
  const d = extDirs.get(id); if (!d) return;
  prefs.extOff = prefs.extOff.filter((x) => x !== id); if (!on) prefs.extOff.push(id); savePrefs();
  if (on) turnOn(d.dir).catch((e) => toast('확장을 켜지 못했어', e.message, [], 6000)).finally(() => { push(); pageData('settings'); }); else { turnOff(id); push(); pageData('settings'); }
}
async function removeExt(id) {
  const d = extDirs.get(id); if (!d || d.builtin) return;
  const a = await dialog.showMessageBox(win, { message: `'${extName(d, d.m.name)}' 확장을 삭제할까?`, detail: '확장이 저장한 설정도 지워져.', buttons: ['삭제', '취소'], cancelId: 1, defaultId: 1 }); if (a.response !== 0) return;
  turnOff(id); extDirs.delete(id); prefs.extOff = prefs.extOff.filter((x) => x !== id); savePrefs();
  await ses.clearStorageData({ origin: `chrome-extension://${id}` }).catch(() => {});
  try { fs.rmSync(d.dir, { recursive: true, force: true }); } catch (e) { toast('파일을 다 지우지 못했어', e.message, [], 5000); }
  push(); pageData('settings');
}
const SAY = { tabs: '열린 탭의 주소와 제목 보기', history: '방문 기록 읽기·수정', bookmarks: '북마크 읽기·수정', cookies: '사이트 쿠키 읽기·수정', downloads: '다운로드 시작', webRequest: '웹 요청 내용 보기', declarativeNetRequest: '콘텐츠 차단', notifications: '알림 표시', webNavigation: '방문하는 페이지 알기', clipboardRead: '클립보드 읽기', sessions: '최근 닫은 탭 보기', management: '다른 확장 보기' };
const MISS = { userScripts: '사용자 스크립트 실행', nativeMessaging: '다른 프로그램과 연결', debugger: '디버거 연결', proxy: '프록시 설정', tabCapture: '탭 녹화', desktopCapture: '화면 녹화', tabGroups: '탭 그룹' };
function permSet(m) { const h = [...(m.host_permissions || []), ...(m.content_scripts || []).flatMap((c) => c.matches || []), ...(m.permissions || []).filter((p) => p.includes('://') || p === '<all_urls>')]; return { api: (m.permissions || []).filter((p) => SAY[p]), host: [...new Set(h)] }; }
function permText(m) {
  const { api, host: h } = permSet(m), wide = h.some((x) => x === '<all_urls>' || /^(\*|https?):\/\/\*\//.test(x)), names = [...new Set(h.map((x) => x.replace(/^[^:]+:\/\//, '').split('/')[0].replace(/^\*\./, '')))];
  const l = [...(wide ? ['모든 사이트의 내용 읽기·수정'] : names.length ? [`${names.slice(0, 4).join(', ')}${names.length > 4 ? ` 외 ${names.length - 4}곳` : ''}의 내용 읽기·수정`] : []), ...api.map((p) => SAY[p])];
  const miss = (m.permissions || []).filter((p) => MISS[p]).map((p) => MISS[p]);
  return `${l.length ? `할 수 있는 일:\n${l.map((x) => `• ${x}`).join('\n')}` : '특별한 권한이 필요 없어.'}${miss.length ? `\n\n이 브라우저에서 안 되는 기능:\n${miss.map((x) => `• ${x}`).join('\n')}` : ''}`;
}
const extNew = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 4; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
let installing = null;
async function installExt(input) {
  const id = store.idFrom(input); if (!id) { toast('확장을 찾을 수 없어', '크롬 웹 스토어의 확장 주소를 넣어줘', [], 5000); return; }
  if (extDirs.has(id)) { toast('이미 설치된 확장이야', extName(extDirs.get(id), extDirs.get(id).m.name), [], 4000); return; }
  if (installing) return;
  installing = id; push(); const stage = data('ext-staging');
  try {
    fs.mkdirSync(stage, { recursive: true });
    const got = store.unpack(await store.download(id, process.versions.chrome, net.fetch), stage, id), m = JSON.parse(fs.readFileSync(path.join(got.dir, 'manifest.json'), 'utf8')), name = store.text(got.dir, m, m.name);
    if (m.theme || m.app) throw new Error('테마와 앱은 지원하지 않아');
    const a = await dialog.showMessageBox(win, { message: `'${name}' 확장을 설치할까?`, detail: permText(m), buttons: ['설치', '취소'], cancelId: 1, defaultId: 0 }); if (a.response !== 0) return;
    const dir = path.join(data('extensions'), id); fs.rmSync(dir, { recursive: true, force: true }); fs.renameSync(got.dir, dir);
    extDirs.set(id, { dir, builtin: false, m });
    try { const x = await turnOn(dir); toast('확장을 설치했어', name, [...(optionsUrl(x) ? [{ label: '설정', click: () => openUnique(optionsUrl(x)) }] : []), ...(isWeb(curUrl(active())) ? [{ label: '페이지 새로고침', click: reload }] : [])], 7000); } catch (e) { extDirs.delete(id); fs.rmSync(dir, { recursive: true, force: true }); throw e; }
  } catch (e) { toast('확장을 설치하지 못했어', e.message, [], 8000); } finally { installing = null; fs.rmSync(stage, { recursive: true, force: true }); push(); pageData('settings'); }
}
// 하루에 한 번 확장 업데이트를 받아 두고 다음에 켤 때 적용. 권한이 늘어나면 먼저 묻는다
async function updateExts() {
  if (prof.incognito || Date.now() - (prefs.extCheck || 0) < 864e5) return;
  prefs.extCheck = Date.now(); savePrefs(); const to = data('ext-updates');
  for (const [id, d] of extDirs) {
    if (d.builtin || !d.m.update_url?.includes('google.com')) continue;
    try {
      const u = `https://clients2.google.com/service/update2/crx?response=updatecheck&acceptformat=crx3&prodversion=${process.versions.chrome}&x=${encodeURIComponent(`id=${id}&v=${d.m.version}&uc`)}`;
      const v = /<updatecheck[^>]*\sversion="([\d.]+)"/.exec(await (await net.fetch(u, { credentials: 'omit' })).text())?.[1]; if (!v || !extNew(v, d.m.version)) continue;
      fs.mkdirSync(to, { recursive: true });
      const got = store.unpack(await store.download(id, process.versions.chrome, net.fetch), to, id), m = JSON.parse(fs.readFileSync(path.join(got.dir, 'manifest.json'), 'utf8')), a = permSet(d.m), b = permSet(m);
      if (b.api.some((p) => !a.api.includes(p)) || b.host.some((p) => !a.host.includes(p))) { const r = await dialog.showMessageBox(win, { message: `'${extName(d, d.m.name)}' 새 버전이 권한을 더 요구해. 업데이트할까?`, detail: permText(m), buttons: ['업데이트', '지금 버전 유지'], cancelId: 1, defaultId: 1 }); if (r.response !== 0) fs.rmSync(got.dir, { recursive: true, force: true }); }
    } catch (e) { console.error('확장 업데이트 확인 실패:', id, e.message); }
  }
}
// ---- 툴바 버튼을 누르면 뜨는 팝업
function closeExtPopup() { if (!extPop) return; const { view } = extPop; extPop = null; win.contentView.removeChildView(view); if (!view.webContents?.isDestroyed()) view.webContents?.close(); if (xapi) xapi.grant = null; }
function clickExt(id, at) {
  const x = extensions.find((e) => e.id === id); if (!x || !x.manifest.action) return;
  if (extPop?.id === id) { closeExtPopup(); return; }
  closeExtPopup(); hideOverlay('menu', false); const url = xapi.click(x); if (!url) return;
  const [w, h] = win.getContentSize(), right = Math.min(at?.x ?? w - 52, w - 8), top = at?.y ?? STRIP + TOOLBAR;
  const view = new WebContentsView({ webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: true, enablePreferredSizeMode: true, spellcheck: false } }), wc = view.webContents, me = extPop = { id, view };
  const fit = (pw, ph) => { const cw = Math.max(40, Math.min(800, pw, w - 16)), ch = Math.max(30, Math.min(600, ph, h - top - 8)); view.setBounds({ x: Math.max(8, right - cw), y: top, width: cw, height: ch }); };
  view.setBackgroundColor('#ffffff'); view.setBorderRadius(10); fit(320, 200); view.setVisible(false);
  wc.on('preferred-size-changed', (_e, s) => { if (extPop === me && s.width && s.height) fit(s.width, s.height); });
  wc.on('before-input-event', (e, i) => { if (i.type === 'keyDown' && i.key === 'Escape') { e.preventDefault(); setImmediate(closeExtPopup); } });
  wc.setWindowOpenHandler(({ url: u }) => { if (isWeb(u) || isExt(u)) setImmediate(() => { closeExtPopup(); createTab(u); }); return { action: 'deny' }; });
  wc.on('will-navigate', (e) => { if (!e.url.startsWith(x.url)) { e.preventDefault(); if (isWeb(e.url)) { createTab(e.url); } } });
  wc.once('destroyed', () => { if (extPop === me) closeExtPopup(); });
  wc.once('did-finish-load', () => { if (extPop !== me) return; view.setVisible(true); wc.focus(); setTimeout(() => wc.on('blur', () => setTimeout(() => { if (extPop === me && !wc.isDestroyed() && !wc.isFocused() && !wc.isDevToolsOpened()) closeExtPopup(); }, 80)), 200); });
  win.contentView.addChildView(view); wc.loadURL(url).catch(() => closeExtPopup());
}
function extButtonMenu({ id, x, y }) {
  const e = extensions.find((v) => v.id === id); if (!e) return;
  popup([{ label: '설정', enabled: !!optionsUrl(e), click: () => openUnique(optionsUrl(e)) }, { label: '툴바에서 숨기기', click: () => { prefs.extHide.push(id); savePrefs(); push(); } }, { label: '끄기', click: () => setExt(id, false) }, { label: '삭제', enabled: !extDirs.get(id)?.builtin, click: () => removeExt(id) }], { x, y });
}
// 지금 탭이 스토어의 확장 페이지면 설치를 제안한다
function storeOffer(t) { if (prof.incognito || !t || t.error) return null; const id = /^https:\/\/chromewebstore\.google\.com\/detail\//.test(curUrl(t)) && store.idFrom(curUrl(t)); return id && !extDirs.has(id) ? id : null; }

// ---------- 권한 ----------
const PERM = { notifications: '알림을 보내', geolocation: '위치를 확인하', media: '카메라·마이크를 쓰', 'clipboard-read': '클립보드를 읽으' };
const PERM_OK = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock']);
function setupPermissions() {
  const origin = (u) => { try { return new URL(u).origin; } catch { return ''; } };
  ses.setPermissionCheckHandler((_wc, p, o) => PERM_OK.has(p) || prefs.perms[`${origin(o)}|${p}`] === true);
  ses.setPermissionRequestHandler((wc, p, cb, d) => {
    if (PERM_OK.has(p)) return cb(true);
    const tab = tabs.find((t) => t.wc === wc), o = origin(d.requestingUrl || wc.getURL()), key = `${o}|${p}`;
    if (!tab || !PERM[p] || !o.startsWith('http')) return cb(false);
    if (key in prefs.perms) return cb(prefs.perms[key]);
    const same = asks.find((a) => a.key === key && a.tab === tab.id);
    if (same) { const prev = same.cb; same.cb = (v) => { prev(v); cb(v); }; return; }
    asks.push({ tab: tab.id, key, host: host(o), what: PERM[p], cb }); layout(); push();
  });
}
function answer(v) {
  const i = asks.findIndex((a) => a.tab === activeId); if (i < 0) { if (v === true && storeOffer(active())) installExt(storeOffer(active())); return; }
  const [a] = asks.splice(i, 1);
  if (v !== null) { prefs.perms[a.key] = v; savePrefs(); }
  a.cb(v === true); layout(); push();
}

// ---------- 다운로드 ----------
const OPENABLE = /\.(pdf|txt|md|png|jpe?g|gif|webp|svg|zip|7z|csv|json|in|out|cpp|cc|c|h|py|java|docx?|xlsx?|pptx?|hwpx?|mp[34]|wav|mid)$/i;
function setupDownloads() {
  downloads = readJson('downloads.json', []).filter((d) => d?.path);
  ses.on('will-download', (_e, item, wc) => {
    const dir = app.getPath('downloads'), { name, ext } = path.parse(item.getFilename());
    let p = path.join(dir, name + ext);
    for (let i = 1; fs.existsSync(p) || downloads.some((d) => d.state === 'progressing' && d.path === p); i++) p = path.join(dir, `${name} (${i})${ext}`);
    if (prefs.askSave) item.setSaveDialogOptions({ defaultPath: p }); else item.setSavePath(p);
    const d = { id: Date.now() + Math.random(), name: path.basename(p), path: p, url: item.getURL(), state: 'progressing', got: 0, total: item.getTotalBytes(), at: Date.now() };
    Object.defineProperty(d, 'item', { value: item, enumerable: false });
    downloads.unshift(d); downloads.length = Math.min(downloads.length, 100);
    // 다운로드만 하려고 열린 빈 탭은 닫는다
    const t = tabs.find((x) => x.wc === wc);
    if (t && !t.committed && tabs.length > 1) setImmediate(() => { closeTab(t.id); closed.pop(); });
    let tries = 0;
    item.on('updated', (_x, state) => {
      if (item.getReceivedBytes() > d.got) tries = 0;
      d.got = item.getReceivedBytes(); d.total = item.getTotalBytes();
      // 연결이 끊기면 done이 아니라 여기로 온다. 몇 번 이어받아 보고 안 되면 멈춘 상태로 보여준다
      if (state === 'interrupted') {
        if (++tries <= 3 && item.canResume()) setTimeout(() => { if (d.state === 'progressing' && item.canResume()) item.resume(); }, tries * 1000);
        else { d.state = 'paused'; toast(d.name, '다운로드가 끊겼어', [{ label: '이어받기', click: () => resumeDownload(d) }], 10000); }
      }
      push(); pageData('downloads');
    });
    item.once('done', (_x, state) => {
      d.state = state; d.got = item.getReceivedBytes();
      if (item.getSavePath()) { d.path = item.getSavePath(); d.name = path.basename(d.path); }
      if (state === 'cancelled' && !item.getSavePath()) downloads = downloads.filter((x) => x !== d);
      writeJson('downloads.json', downloads.filter((x) => !['progressing', 'paused'].includes(x.state))); push(); pageData('downloads');
      if (state === 'completed') toast(d.name, '다운로드 완료', [...(OPENABLE.test(d.name) ? [{ label: '열기', click: () => shell.openPath(d.path) }] : []), { label: '폴더 열기', click: () => shell.showItemInFolder(d.path) }], 6000);
      else if (state === 'interrupted') toast(d.name, '다운로드 실패', [{ label: '다시 시도', click: () => ses.downloadURL(d.url) }], 8000);
    });
    push(); pageData('downloads');
  });
}
function resumeDownload(d) { if (d?.state !== 'paused') return; if (d.item?.canResume()) { d.state = 'progressing'; d.item.resume(); } else { downloads = downloads.filter((x) => x !== d); ses.downloadURL(d.url); } push(); pageData('downloads'); }
function pageData(kind) { if (active()?.page === kind || (prefs.sideOpen && prefs.sideView === kind)) win.webContents.send('page-data', kind); }

// ---------- 오버레이: 메뉴·팔레트·주소 제안·알림·링크 주소 ----------
// 웹뷰는 HTML보다 위에 그려지므로, 그 위에 뜰 것은 전부 투명한 뷰 하나에 그린다
const RANK = { status: 0, toast: 1, suggest: 2, menu: 3, palette: 3, drop: 4 };
let ovView, ov = null, ovHide = null, pendingToast = null, toastTimer = null, statusRight = false;
function setupOverlay() {
  ovView = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'ui', 'menu-preload.js'), sandbox: true, backgroundThrottling: false } });
  ovView.setBackgroundColor('#00000000');
  ovView.setVisible(false);
  const wc = ovView.webContents;
  wc.on('will-navigate', (e) => e.preventDefault());
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('before-input-event', (e, i) => { if (i.type === 'keyDown' && i.control && i.shift && i.code === 'KeyP') { e.preventDefault(); setImmediate(() => hideOverlay('palette')); } });
  win.contentView.addChildView(ovView);
  win.on('blur', () => { if (!extPop?.view.webContents?.isDevToolsOpened()) closeExtPopup(); hideOverlay('menu', false); hideOverlay('suggest'); hideOverlay('status'); });
  win.on('resize', () => { closeExtPopup(); hideOverlay('menu'); hideOverlay('palette'); hideOverlay('suggest'); hideOverlay('status'); if (ov?.mode === 'toast') ovView.setBounds(toastBounds()); });
  return wc.loadFile(path.join(__dirname, 'ui', 'menu.html'));
}
function showOverlay(mode, payload, items, bounds, focus = false) {
  if (ov && RANK[ov.mode] > RANK[mode]) return false;
  if (ov?.mode === 'toast' && mode !== 'toast') pendingToast = { payload: ov.payload, items: ov.items };
  clearTimeout(ovHide); ovHide = null;
  ov = { mode, payload, items, owner: ov?.owner || (active()?.page || active()?.error ? win.webContents : active()?.wc) };
  win.contentView.addChildView(ovView); // 항상 맨 위로
  ovView.setBounds(bounds); ovView.setVisible(true);
  ovView.webContents.send('overlay', { mode, theme: whoAmI()?.theme || 'ocean', ...payload });
  if (focus) ovView.webContents.focus();
  return true;
}
function hideOverlay(mode, refocus = true) {
  if (!ov || ov.mode !== mode) return;
  const { owner, cancel } = ov; ov = null; if (cancel) setImmediate(cancel);
  ovView.webContents.send('overlay', null);
  // 빈 화면이 한 번 그려진 뒤 숨겨야 다음에 열 때 옛 내용이 비치지 않는다
  clearTimeout(ovHide); ovHide = setTimeout(() => { ovHide = null; if (!ov) ovView.setVisible(false); }, 50);
  if (refocus && (mode === 'menu' || mode === 'palette') && owner && !owner.isDestroyed()) owner.focus();
  if (pendingToast && mode !== 'toast') { const p = pendingToast; pendingToast = null; showOverlay('toast', p.payload, p.items, toastBounds()); }
}
const fullBounds = () => { const [width, height] = win.getContentSize(); return { x: 0, y: 0, width, height }; };
// 탭을 끌어다 화면 가장자리에 놓으면 그쪽으로 나뉜다. 웹뷰가 드롭을 가로채지 않게 그 위에 덮는다
function dragTab(id) {
  const t = byId(id); if (!t || (tabs.length < 2 && !inTree())) return;
  const o = stage(), panes = inTree() ? P.rects(tree, { x: 0, y: 0, w: o.w, h: o.h }).panes : [{ id: activeId, x: 0, y: 0, w: o.w, h: o.h }];
  hideOverlay('menu', false); hideOverlay('palette', false);
  showOverlay('drop', { panes, id }, [id], { x: o.x, y: o.y, width: o.w, height: o.h });
}
function dropTab(id, target, side) {
  if (id === target) {
    // 보고 있던 탭을 끌면 자기 위에 놓게 된다. 직전에 보던 탭과 나눈다
    const o = !inTree() && side !== 'center' && spare()[0];
    if (o) putBeside(id, o.id, side);
    return;
  } if (side === 'center' && !(inTree() && P.has(tree, target))) { activate(id); return; } putBeside(id, target, side);
}
const zoomPct = () => Math.round((active()?.wc.getZoomFactor() || 1) * 100);
const SEP = { sep: true };
const plain = (i) => ({ sep: i.sep, label: i.label, sub: i.sub, key: i.key, icon: i.icon, kind: i.kind, off: i.enabled === false, hot: !!i.hot, ...(i.zoom && { zoom: zoomPct() }), ...('checked' in i && { checked: i.checked }) });
function popup(items, at) { hideOverlay('palette', false); showOverlay('menu', { ...at, items: items.map(plain) }, items, fullBounds(), true); }

const TOAST = { w: 356, h: 132 };
const toastBounds = () => { const [w, h] = win.getContentSize(); return { x: Math.max(0, w - TOAST.w - 6), y: Math.max(0, h - TOAST.h - 6 - (prefs.status ? STATUS : 0)), width: TOAST.w, height: TOAST.h }; };
function toast(title, text, items = [], ms = 0) {
  if (!win || quitting) return;
  const payload = { title, text, items: items.map(plain) };
  clearTimeout(toastTimer);
  if (!showOverlay('toast', payload, items, toastBounds())) pendingToast = { payload, items };
  if (ms) toastTimer = setTimeout(() => { pendingToast = null; hideOverlay('toast'); }, ms);
}
function showStatus(u) {
  if (!win || quitting) return;
  if (prefs.status) { let x = u; try { x = decodeURI(u); } catch { /* 그대로 */ } linkText = x.slice(0, 300); win.webContents.send('link', linkText); return; }
  if (!u) { hideOverlay('status'); return; }
  let text = u; try { text = decodeURI(u); } catch { /* 그대로 */ }
  if (ov?.mode !== 'status') statusRight = false;
  const [w, h] = win.getContentSize(), width = Math.min(620, Math.round(w * 0.6));
  showOverlay('status', { text: text.slice(0, 300), right: statusRight }, [], { x: statusRight ? w - width : 0, y: h - 28, width, height: 28 });
}
ipcMain.on('ov', (e, cmd, a, b) => {
  if (e.sender !== ovView?.webContents || !ov) return;
  if (cmd === 'close') { if (ov.mode === 'toast') { clearTimeout(toastTimer); pendingToast = null; } hideOverlay(ov.mode); return; }
  if (cmd === 'status-hit' && ov.mode === 'status') { const t = ov.payload.text; statusRight = !statusRight; const [w, h] = win.getContentSize(), b2 = ovView.getBounds(); showOverlay('status', { text: t, right: statusRight }, [], { ...b2, x: statusRight ? w - b2.width : 0, y: h - 28 }); return; }
  if (cmd === 'submit' && ov.done) { const f = ov.done, v = ov.payload.secret ? String(a) : String(a).trim(); if (v) ov.cancel = null; hideOverlay('palette'); if (v) f(v); return; }
  if (cmd === 'drop' && ov.mode === 'drop') { const { tab, target, side } = { tab: ov.items[0], ...a }; hideOverlay('drop'); if (byId(tab) && byId(target) && ['left', 'right', 'top', 'bottom', 'center'].includes(side)) dropTab(tab, target, side); return; }
  if (cmd !== 'pick') return;
  const it = ov.items[a];
  if (!it || it.enabled === false) return;
  if (it.zoom) { zoom(b * 0.5); ovView.webContents.send('zoom', zoomPct()); return; }
  if (ov.mode === 'toast') { clearTimeout(toastTimer); pendingToast = null; }
  hideOverlay(ov.mode); it.click?.();
});

// ---------- 명령 ----------
const nav = (f) => { const t = active(); if (t) f(t.wc, t); };
const go = (r) => { if (r) nav((wc) => wc.loadURL(r.page ? pageUrl(r.page) : r.url).catch(() => {})); };
const reload = () => nav((wc, t) => { if (t.error) { const u = t.want; t.error = null; wc.loadURL(u).catch(() => {}); } else wc.reload(); });
const goBack = () => nav((wc, t) => { if (wc.navigationHistory.canGoBack()) { t.error = null; wc.navigationHistory.goBack(); } });
const goForward = () => nav((wc, t) => { if (wc.navigationHistory.canGoForward()) { t.error = null; wc.navigationHistory.goForward(); } });
function focusBar() { win.webContents.focus(); win.webContents.send('focus-bar'); }
function cycle(d) { const i = tabs.findIndex((t) => t.id === activeId); activate(tabs[(i + d + tabs.length) % tabs.length].id); }
function zoom(d) { nav((wc, t) => { if (!t.page) wc.setZoomLevel(d === 0 ? 0 : Math.max(-5, Math.min(5, wc.getZoomLevel() + d))); }); }
function toggleBookmark() {
  const t = active(); if (!t || t.error) return;
  const url = t.wc.getURL(); if (!isWeb(url)) return;
  if (prof.incognito) { toast('시크릿 창에서는 저장하지 않아', '북마크는 일반 창에서 추가해줘', [], 3000); return; }
  const i = prefs.bookmarks.findIndex((b) => b.url === url);
  if (i >= 0) prefs.bookmarks.splice(i, 1); else prefs.bookmarks.push({ title: t.title || url, url, icon: webIcon(t.icon) });
  savePrefs(); push();
}
function toggleMarks() { prefs.showMarks = !prefs.showMarks; savePrefs(); layout(); push(); pageData('settings'); }
function setSide(view) {
  const from = slide ? slide.w : geometry().side;
  if (view && !(prefs.sideOpen && prefs.sideView === view)) { prefs.sideView = view; prefs.sideOpen = true; } else prefs.sideOpen = !prefs.sideOpen;
  const to = geometry().side;
  if (from !== to) slideStart(from, Math.min(from, to));
  savePrefs(); push();
}
function openFind() { const t = active(); if (!t || t.error || t.page) return; finding = true; layout(); push(); win.webContents.focus(); win.webContents.send('focus-find'); }
function closeFind(focus = true) { if (!finding) return; finding = false; found = null; const t = active(); t?.wc.stopFindInPage('keepSelection'); layout(); if (focus) t?.wc.focus(); push(); }
function mute(t) { t.wc.setAudioMuted(!t.wc.isAudioMuted()); push(); }
const print = () => nav((wc, t) => { if (!t.page && !t.error) wc.print(); });
const devtools = () => nav((wc, t) => { if (!t.page) wc.toggleDevTools(); });
function restart() { try { fs.writeFileSync(data('restore-once'), ''); } catch { /* 탭만 복원되지 않음 */ } app.relaunch(); win.close(); }

function setReady(v) {
  if (!v || boot.up.cmp(v, boot.version) <= 0 || v === ready) return;
  ready = v; push();
  toast('업데이트 준비 완료', `${v} · 열린 탭은 그대로 복원돼`, [{ label: '다시 시작', hot: true, click: restart }, { label: '나중에' }]);
}
const checkInbox = () => setReady(boot.up.installPending(boot.root, boot.inbox, boot.base));
// GitHub 릴리스 확인. latest.json = { version, minElectron, sha256 }
const REPO = /^[\w.-]+\/[\w.-]+$/.exec(require('./package.json').updateRepo || '')?.[0] || null;
let checking = false;
async function checkOnline(manual = false) {
  if (!REPO || checking) return;
  checking = true;
  const from = process.env.PSB_FEED && !app.isPackaged ? process.env.PSB_FEED : `https://github.com/${REPO}/releases/latest/download`;
  try {
    const get = async (f) => { const x = await net.fetch(`${from}/${f}`, { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(60000) }); if (!x.ok) throw new Error(`서버 응답 ${x.status}`); return x; };
    const info = await (await get('latest.json')).json();
    if (!/^\d+\.\d+\.\d+$/.test(info.version)) throw new Error('업데이트 정보가 올바르지 않음');
    if (boot.up.cmp(info.version, ready || boot.version) <= 0) { if (manual) toast(ready ? '업데이트 준비 완료' : '최신 버전이야', ready || boot.version, ready ? [{ label: '다시 시작', hot: true, click: restart }] : [], ready ? 0 : 4000); return; }
    if (boot.up.cmp(process.versions.electron, info.minElectron) < 0) { toast('새 설치 파일이 나왔어', `${info.version} · 이번엔 다시 설치해야 해`, [{ label: '받기', hot: true, click: () => ses.downloadURL(`${from}/Browser-Setup.exe`) }, { label: '나중에' }]); return; }
    const buf = Buffer.from(await (await get('Browser-update.upd')).arrayBuffer());
    if (boot.up.sha(buf) !== info.sha256) throw new Error('받은 파일이 손상됨');
    const f = data('update.tmp'); fs.writeFileSync(f, buf);
    try { setReady(boot.up.install(boot.root, f, boot.base)); } finally { fs.rmSync(f, { force: true }); }
  } catch (e) { console.error('업데이트 확인 실패:', e.message); if (manual) toast('업데이트를 확인하지 못했어', e.message, [], 6000); } finally { checking = false; }
}
async function pickUpdate() {
  const r = await dialog.showOpenDialog(win, { title: '업데이트 파일 선택', defaultPath: app.getPath('downloads'), filters: [{ name: '브라우저 업데이트', extensions: ['upd'] }], properties: ['openFile'] });
  if (r.canceled) return;
  try {
    const v = boot.up.install(boot.root, r.filePaths[0], boot.base);
    if (boot.up.cmp(v, boot.version) <= 0) toast('이미 최신이야', `지금 버전 ${boot.version}`, [], 4000); else { ready = null; setReady(v); }
  } catch (e) { toast('업데이트하지 못했어', e.message, [], 8000); }
}
function commands() {
  const t = active(), page = !!t && !t.page && !t.error, wc = t?.wc;
  return {
    newTab: { label: '새 탭', key: 'Ctrl+T', click: () => createTab() },
    reopen: { label: '닫은 탭 다시 열기', key: 'Ctrl+Shift+T', enabled: closed.length > 0, click: reopen },
    closeTab: { label: '탭 닫기', key: 'Ctrl+W', click: () => askClose(activeId) },
    dup: { label: '탭 복제', enabled: page, click: () => createTab(curUrl(t), { at: tabs.indexOf(t) + 1 }) },
    reload: { label: '새로고침', key: 'Ctrl+R', click: reload },
    hard: { label: '캐시 무시하고 새로고침', key: 'Ctrl+Shift+R', enabled: page, click: () => wc.reloadIgnoringCache() },
    find: { label: '페이지에서 찾기', key: 'Ctrl+F', enabled: page, click: openFind },
    print: { label: '인쇄', key: 'Ctrl+P', enabled: page, click: print },
    dev: { label: '개발자 도구', key: 'F12', enabled: page, click: devtools },
    star: { label: t && prefs.bookmarks.some((b) => b.url === curUrl(t)) ? '북마크 삭제' : '북마크 추가', key: 'Ctrl+D', enabled: page, click: toggleBookmark },
    side: { label: '사이드바', key: 'Ctrl+B', checked: prefs.sideOpen, click: () => setSide() },
    splitR: { label: '오른쪽으로 분할', key: 'Ctrl+\\', click: () => splitTo('right') },
    splitD: { label: '아래로 분할', key: 'Ctrl+Shift+\\', click: () => splitTo('bottom') },
    ...Object.fromEntries(Object.entries(P.PRESET).map(([k, [name]]) => [`p_${k}`, { label: `분할 배치: ${name}`, click: () => usePreset(k) }])),
    even: { label: '분할 크기 똑같이', enabled: inTree(), click: () => { const f = (n) => { if (n.a) { const c = (x) => (x.a && x.dir === n.dir ? c(x.a) + c(x.b) : 1); n.r = c(n.a) / (c(n.a) + c(n.b)); f(n.a); f(n.b); } }; f(tree); layout(); push(); save(); } },
    unsplit: { label: '분할 해제', enabled: inTree(), click: unsplit },
    statusBar: { label: '상태 표시줄', checked: prefs.status, click: () => { prefs.status = !prefs.status; linkText = ''; savePrefs(); layout(); push(); pageData('settings'); } },
    zen: { label: zen ? '젠 모드 끄기' : '젠 모드', key: 'Ctrl+Shift+Z', click: toggleZen },
    incognito: { label: '새 시크릿 창', key: 'Ctrl+Shift+N', click: () => prof.openIncognito(boot, __dirname, prefs) },
    profiles: { label: '프로필', key: 'Ctrl+Shift+M', click: () => profileMenu() },
    marks: { label: '북마크바', key: 'Ctrl+Shift+B', checked: prefs.showMarks, click: toggleMarks },
    copyUrl: { label: '주소 복사', key: 'Ctrl+Shift+C', enabled: page, click: () => { clipboard.writeText(curUrl(t)); toast('주소를 복사했어', curUrl(t), [], 2000); } },
    history: { label: '방문 기록', key: 'Ctrl+H', click: () => openPage('history') },
    downloads: { label: '다운로드', key: 'Ctrl+J', click: () => openPage('downloads') },
    settings: { label: '설정', key: 'Ctrl+,', click: () => openPage('settings') },
    full: { label: '전체 화면', key: 'F11', click: () => win.setFullScreen(!win.isFullScreen()) },
    update: { label: ready ? `다시 시작해서 ${ready}로 업데이트` : REPO ? '업데이트 확인' : '업데이트 파일 열기', key: boot.version, hot: !!ready, click: ready ? restart : REPO ? () => checkOnline(true) : pickUpdate },
    ...(REPO && { updateFile: { label: '업데이트 파일 열기', click: pickUpdate } }),
    extAdd: { label: '확장 추가', enabled: !prof.incognito, click: () => prompt('크롬 웹 스토어의 확장 주소나 ID', '', installExt) },
    extStore: { label: '크롬 웹 스토어 열기', click: () => createTab('https://chromewebstore.google.com/category/extensions?hl=ko') },
    extManage: { label: '확장 관리', click: () => { openPage('settings'); setTimeout(() => win?.webContents.send('page-data', 'goto-ext'), 250); } },
    extDir: { label: '확장 폴더 열기', click: () => shell.openPath(data('extensions')) },
    palette: { label: '명령 팔레트', key: 'Ctrl+Shift+P', click: () => setImmediate(palette) },
    quit: { label: '종료', click: () => win.close() },
  };
}
function mainMenu(at) {
  const c = commands();
  popup([...(ready ? [c.update, SEP] : []), c.newTab, c.reopen, SEP, { label: '크기', zoom: true, enabled: !active()?.page }, { ...c.find, label: '찾기' }, c.print, c.dev, SEP, { ...c.splitR, label: '창 분할', key: '', click: () => splitMenu(at) }, c.history, c.downloads, SEP, c.side, c.marks, SEP, c.incognito, ...(prof.incognito ? [] : [{ ...c.profiles, click: () => profileMenu(at) }]), SEP, c.palette, c.settings, c.quit], at);
}
function splitMenu(at) {
  const c = commands();
  popup([c.splitR, c.splitD, SEP, ...Object.entries(P.PRESET).map(([k, [name]]) => ({ label: name, click: () => usePreset(k) })), SEP, c.even, c.unsplit], at);
}
let zen = null;
function toggleZen() {
  if (zen) { Object.assign(prefs, zen); zen = null; } else { zen = { rail: prefs.rail, sideOpen: prefs.sideOpen, showMarks: prefs.showMarks, status: prefs.status }; Object.assign(prefs, { rail: false, sideOpen: false, showMarks: false, status: false }); }
  slide = null; layout(); push();
}
function openProfile(p) { try { prof.open(p.id, boot, __dirname); } catch (e) { toast('프로필을 열지 못했어', e.message, [], 6000); } }
function newProfile() { prompt('새 프로필 이름', '', (v) => { const p = prof.create(v); pageData('settings'); openProfile(p); }); }
function profileMenu(at) {
  const [w] = win.getContentSize(), l = prof.list();
  popup([
    ...(prof.id ? [{ label: '기본 프로필', click: () => openMain() }] : []),
    ...l.filter((p) => p.id !== prof.id).map((p) => ({ label: p.name, click: () => openProfile(p) })), ...(l.length || prof.id ? [SEP] : []),
    { label: '새 프로필 만들기', click: newProfile }, { label: '프로필 관리', click: () => openPage('settings') },
  ], at || { x: w - 8, y: STRIP + TOOLBAR, right: true });
}
function openMain() { require('child_process').spawn(process.execPath, app.isPackaged ? [] : [boot.base, `--user-data-dir=${prof.home}`], { detached: true, stdio: 'ignore' }).unref(); }
// 한 줄 입력
function prompt(title, value, done, { secret = false, cancel = null } = {}) { hideOverlay('menu', false); hideOverlay('palette', false); showOverlay('palette', { input: true, secret, title, value, items: [] }, [], fullBounds(), true); ov.done = done; ov.cancel = cancel; }
function extMenu(at) {
  popup([...(extensions.length ? extensions.map((e) => { const b = xapi.button(e); return { label: extName(e, e.manifest.name).slice(0, 40), key: b?.badge || '', enabled: !!b || !!optionsUrl(e), click: () => { if (b?.popup || (b && !optionsUrl(e))) clickExt(e.id, at); else openUnique(optionsUrl(e)); } }; }) : [{ label: '설치된 확장 없음', enabled: false }]), SEP, commands().extAdd, commands().extManage], at);
}
function palette() {
  if (ov?.mode === 'palette') { hideOverlay('palette'); return; }
  hideOverlay('menu', false);
  const c = commands(); delete c.palette;
  const items = [
    ...tabs.filter((t) => t.id !== activeId && t.page !== 'newtab').map((t) => ({ label: t.title, sub: host(curUrl(t)), kind: '탭', click: () => activate(t.id) })),
    ...Object.values(c).filter((x) => x.enabled !== false).map((x) => ({ ...x, kind: '명령' })),
    ...extensions.filter(optionsUrl).map((e) => ({ label: `${extName(e, e.manifest.name)} 설정`, kind: '명령', click: () => openUnique(optionsUrl(e)) })),
    ...prefs.bookmarks.map((b) => ({ label: b.title, sub: b.url, kind: '북마크', click: () => go({ url: b.url }) })),
    ...hist.recent('', 400).map((x) => ({ label: x.t || x.u, sub: x.u, kind: '기록', click: () => go({ url: x.u }) })),
  ];
  showOverlay('palette', { items: items.map(plain) }, items, fullBounds(), true);
}
function tabMenu({ id, x, y }) {
  const t = tabs.find((v) => v.id === id); if (!t) return;
  const i = tabs.indexOf(t), url = curUrl(t);
  popup([
    { label: '새로고침', click: () => { if (t.id !== activeId) activate(t.id); reload(); } },
    { label: '복제', enabled: isWeb(url), click: () => createTab(url, { at: i + 1 }) },
    { label: t.wc.isAudioMuted() ? '음소거 해제' : '음소거', click: () => mute(t) },
    { label: '오른쪽에 나란히', enabled: id !== activeId, click: () => putBeside(id, activeId, 'right') }, { label: '아래에 나란히', enabled: id !== activeId, click: () => putBeside(id, activeId, 'bottom') }, SEP,
    { label: '닫기', key: 'Ctrl+W', click: () => askClose(id) },
    { label: '다른 탭 모두 닫기', enabled: tabs.length > 1, click: () => { activate(id); tabs.filter((v) => v.id !== id).forEach((v) => closeTab(v.id)); } },
    { label: '오른쪽 탭 닫기', enabled: i < tabs.length - 1, click: () => { if (tabs.findIndex((v) => v.id === activeId) > i) activate(id); tabs.slice(i + 1).forEach((v) => closeTab(v.id)); } },
  ], { x, y });
}
function contextMenu(tab, p) {
  const wc = tab.wc, m = [], sel = p.selectionText.trim(), next = tabs.indexOf(tab) + 1;
  if (isWeb(p.linkURL)) m.push({ label: '새 탭에서 열기', click: () => createTab(p.linkURL, { background: true, at: next }) }, { label: '옆에 열기', click: () => { const n = createTab(p.linkURL, { background: true, at: next }); if (n) putBeside(n.id, tab.id, 'right'); } }, { label: '링크 복사', click: () => clipboard.writeText(p.linkURL) }, SEP);
  if (p.mediaType === 'image' && p.hasImageContents) m.push({ label: '이미지 복사', click: () => wc.copyImageAt(p.x, p.y) }, ...(isWeb(p.srcURL) ? [{ label: '이미지 저장', click: () => wc.downloadURL(p.srcURL) }] : []), SEP);
  if (p.isEditable) m.push(
    { label: '잘라내기', key: 'Ctrl+X', enabled: p.editFlags.canCut, click: () => wc.cut() },
    { label: '복사', key: 'Ctrl+C', enabled: p.editFlags.canCopy, click: () => wc.copy() },
    { label: '붙여넣기', key: 'Ctrl+V', enabled: p.editFlags.canPaste, click: () => wc.paste() }, SEP);
  else if (sel) m.push({ label: '복사', key: 'Ctrl+C', click: () => wc.copy() }, { label: `“${sel.length > 16 ? `${sel.slice(0, 16)}…` : sel}” 검색`, click: () => createTab(search(sel, prefs.engine).url, { at: next }) }, SEP);
  const more = xapi ? xapi.menu(p, tab) : []; if (more.length) m.push(...more, SEP);
  m.push(
    { label: '뒤로', key: 'Alt+←', enabled: wc.navigationHistory.canGoBack(), click: goBack },
    { label: '새로고침', key: 'Ctrl+R', click: reload },
    { label: '검사', click: () => wc.inspectElement(p.x, p.y) });
  const b = tab.view.getBounds();
  popup(m, { x: b.x + p.x, y: b.y + p.y });
}

// ---------- 단축키 ----------
// 한글 입력 상태에서도 되도록 code로 판정. Alt+숫자는 토탐정 단축키라 건드리지 않는다
const KEYS = {
  'C+KeyK': focusBar, 'C+KeyL': focusBar, F6: focusBar, 'C+KeyT': () => createTab(), 'CS+KeyT': reopen, 'C+KeyW': () => askClose(activeId), 'C+F4': () => askClose(activeId),
  'C+Tab': () => cycle(1), 'CS+Tab': () => cycle(-1), 'C+PageDown': () => cycle(1), 'C+PageUp': () => cycle(-1),
  'C+KeyR': reload, F5: reload, 'CS+KeyR': () => commands().hard.click(), 'C+F5': () => commands().hard.click(),
  'C+Equal': () => zoom(0.5), 'CS+Equal': () => zoom(0.5), 'C+NumpadAdd': () => zoom(0.5), 'C+Minus': () => zoom(-0.5), 'C+NumpadSubtract': () => zoom(-0.5), 'C+Digit0': () => zoom(0), 'C+Numpad0': () => zoom(0),
  'C+KeyF': openFind, 'C+KeyD': toggleBookmark, 'C+KeyP': print, 'CS+KeyB': toggleMarks, 'CS+KeyP': palette, 'CS+KeyA': palette, 'C+KeyB': () => setSide(), 'C+Backslash': () => splitTo('right'), 'CS+Backslash': () => splitTo('bottom'), 'CA+ArrowLeft': () => focusPane('left'), 'CA+ArrowRight': () => focusPane('right'), 'CA+ArrowUp': () => focusPane('up'), 'CA+ArrowDown': () => focusPane('down'), 'CS+KeyZ': toggleZen, 'CS+KeyN': () => commands().incognito.click(), 'CS+KeyM': () => { if (!prof.incognito) profileMenu(); }, 'CS+KeyE': () => setSide('tabs'), 'CS+KeyH': () => setSide('history'),
  'C+KeyH': () => openPage('history'), 'C+KeyJ': () => openPage('downloads'), 'C+Comma': () => openPage('settings'),
  'A+ArrowLeft': goBack, 'A+ArrowRight': goForward, F11: () => win.setFullScreen(!win.isFullScreen()), F12: devtools, 'CS+KeyI': devtools, 'CS+KeyC': () => { const c = commands().copyUrl; if (c.enabled) c.click(); },
};
for (let n = 1; n <= 9; n++) KEYS[`C+Digit${n}`] = () => { const t = n === 9 ? tabs.at(-1) : tabs[n - 1]; if (t) activate(t.id); };
function shortcuts(e, i) {
  if (i.type !== 'keyDown') return;
  const mod = `${i.control || i.meta ? 'C' : ''}${i.alt ? 'A' : ''}${i.shift ? 'S' : ''}`;
  const f = i.code === 'Escape' && !mod && finding ? closeFind : (KEYS[(mod ? `${mod}+` : '') + i.code] || extKeys[`${mod}+${i.code}`]);
  if (f) { e.preventDefault(); setImmediate(f); }
}

// ---------- 셸 화면과 통신 ----------
const fromUi = (e) => win && e.sender === win.webContents;
function suggest(q, rect) {
  const k = q.trim();
  if (!k) { hideOverlay('suggest'); return []; }
  const r = parse(k, prefs.engine), seen = new Set(), items = [];
  const add = (x) => { if (items.length < 8 && !seen.has(x.value)) { seen.add(x.value); items.push(x); } };
  add({ label: r.search ? k : r.hint || k, sub: r.search ? `${r.search} 검색` : '이동', kind: r.search ? 'search' : 'go', value: k, click: () => go(r) });
  const low = k.toLowerCase(), hit = (...s) => low.split(/\s+/).every((w) => s.join(' ').toLowerCase().includes(w));
  tabs.filter((t) => t.id !== activeId && !t.page && hit(t.title, curUrl(t))).slice(0, 2).forEach((t) => add({ label: t.title, sub: '열린 탭으로 이동', kind: 'tab', value: curUrl(t), click: () => activate(t.id) }));
  prefs.bookmarks.filter((b) => hit(b.title, b.url)).slice(0, 3).forEach((b) => add({ label: b.title, sub: b.url, kind: 'star', value: b.url, click: () => go({ url: b.url }) }));
  hist.suggest(k).forEach((x) => add({ label: x.t || x.u, sub: x.u, kind: 'hist', value: x.u, click: () => go({ url: x.u }) }));
  if (!r.search) add({ label: k, sub: `${search(k, prefs.engine).search} 검색`, kind: 'search', value: `${k} `, click: () => go(search(k, prefs.engine)) });
  const w = Math.min(rect.w, 900);
  showOverlay('suggest', { items: items.map(plain) }, items, { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(w), height: items.length * 38 + 28 });
  return items.map((x) => x.value.trim());
}
ipcMain.handle('ask', async (e, what, a) => {
  if (!fromUi(e)) return null;
  if (what === 'parse') return parse(String(a), prefs.engine);
  if (what === 'suggest') return suggest(String(a.q), a.rect);
  if (what === 'history') return hist.recent(String(a || ''), 500);
  if (what === 'downloads') return downloads.map((d) => ({ ...d, openable: OPENABLE.test(d.name), gone: d.state === 'completed' && !fs.existsSync(d.path) }));
  if (what === 'settings') return { prefs, engines: Object.entries(ENGINES).map(([id, x]) => ({ id, name: x.name })), version: boot.version, electron: process.versions.electron, chrome: process.versions.chrome, ready, online: !!REPO, exts: [...extDirs].map(([id, d]) => { const x = extensions.find((e) => e.id === id); return { id, name: extName(d, d.m.name), version: d.m.version, text: extName(d, d.m.description).slice(0, 160), icon: xapi.icon({ path: d.dir, manifest: d.m }, d.m.icons), on: !!x, builtin: d.builtin, options: !!x && !!optionsUrl(x), button: !!d.m.action, shown: !prefs.extHide.includes(id), miss: (d.m.permissions || []).filter((p) => MISS[p]).map((p) => MISS[p]) }; }), incognito: prof.incognito, profiles: prof.list().map((p) => ({ ...p, here: p.id === prof.id })), themes: prof.THEMES, win32: process.platform === 'win32', permNames: { notifications: '알림', geolocation: '위치', media: '카메라·마이크', 'clipboard-read': '클립보드 읽기' } };
  return null;
});
const UI = {
  ready: () => push(), new: () => createTab(), activate, close: askClose, move: moveTab, back: goBack, forward: goForward, reload, stop: () => nav((wc) => wc.stop()),
  go: (v) => { hideOverlay('suggest'); go(parse(String(v), prefs.engine)); }, open: (u) => { if (allowed(u)) go({ url: u }); }, 'open-bg': (u) => createTab(u, { background: true }),
  blur: () => { hideOverlay('suggest'); nav((wc, t) => { if (!t.page && !t.error) wc.focus(); }); },
  'suggest-close': () => hideOverlay('suggest'), 'suggest-sel': (i) => { if (ov?.mode === 'suggest') ovView.webContents.send('select', i); },
  'suggest-pick': (i) => { const it = ov?.mode === 'suggest' && ov.items[i]; if (it) { hideOverlay('suggest'); it.click(); } },
  bookmark: toggleBookmark, mute: (id) => { const t = tabs.find((x) => x.id === id); if (t) mute(t); }, 'tab-menu': tabMenu, 'ext-menu': extMenu, 'ext-click': ({ id, x, y }) => clickExt(id, { x, y }), 'ext-button-menu': extButtonMenu, 'ext-set': ({ id, on }) => setExt(id, !!on), 'ext-remove': removeExt, 'ext-add': () => commands().extAdd.click(), 'ext-store': () => commands().extStore.click(), 'ext-options': (id) => { const e = extensions.find((v) => v.id === id); if (e && optionsUrl(e)) openUnique(optionsUrl(e)); }, 'ext-show': (id) => { prefs.extHide = prefs.extHide.includes(id) ? prefs.extHide.filter((v) => v !== id) : [...prefs.extHide, id]; savePrefs(); push(); pageData('settings'); }, 'menu-menu': mainMenu, page: openPage, answer,
  'mark-menu': ({ url, x, y }) => popup([{ label: '새 탭에서 열기', click: () => createTab(url) }, { label: '주소 복사', click: () => clipboard.writeText(url) }, { label: '이름 바꾸기', click: () => { if (!(prefs.sideOpen && prefs.sideView === 'marks')) setSide('marks'); setTimeout(() => { win.webContents.focus(); win.webContents.send('rename-mark', url); }, 60); } }, { label: '삭제', click: () => { prefs.bookmarks = prefs.bookmarks.filter((b) => b.url !== url); savePrefs(); push(); } }], { x, y }),
  'mark-move': ({ from, to }) => { const l = prefs.bookmarks, a = l.findIndex((b) => b.url === from), b = l.findIndex((v) => v.url === to); if (a >= 0 && b >= 0) { l.splice(b, 0, l.splice(a, 1)[0]); savePrefs(); push(); } },
  'find-close': () => closeFind(), side: setSide, // 창이 그리는 매 프레임의 폭을 받아 페이지 위치를 맞춘다
  slide: (w) => { if (slide && w >= 0 && w < 4000) { slide.w = Math.round(w); layout(); } }, 'slide-end': slideEnd,
  'side-grab': () => { slideStart(geometry().side, 200); clearTimeout(slideTimer); }, 'side-drop': (w) => { if (w >= 200) prefs.sideW = Math.min(520, Math.round(w)); savePrefs(); slideEnd(); push(); },
  'split-grab': splitGrab, 'split-drop': () => { splitDrag = null; layout(); push(); save(); }, 'split-menu': splitMenu, unsplit, 'drag-tab': dragTab, 'drag-end': () => setTimeout(() => hideOverlay('drop'), 60), 'profile-menu': (at) => { if (!prof.incognito) profileMenu(at); }, zoom0: () => zoom(0), palette,
  'prof-new': newProfile, 'prof-open': (id) => { const p = prof.list().find((x) => x.id === id); if (p) openProfile(p); }, 'prof-rename': (id) => { const p = prof.list().find((x) => x.id === id); if (p) prompt('프로필 이름', p.name, (v) => { prof.update(id, { name: v.slice(0, 40) }); pageData('settings'); push(); }); },
  'prof-theme': ({ id, theme }) => { if (prof.THEMES.includes(theme)) { prof.update(id, { theme }); pageData('settings'); push(); } }, 'prof-link': (id) => { const p = prof.list().find((x) => x.id === id); toast(p && prof.shortcut(p, path.join(process.resourcesPath, 'app', 'icon.ico')) ? '바탕화면에 바로가기를 만들었어' : '바로가기를 만들지 못했어', p?.name || '', [], 4000); },
  'prof-del': async (id) => { const p = prof.list().find((x) => x.id === id); if (!p) return; const r = await dialog.showMessageBox(win, { message: `'${p.name}' 프로필을 삭제할까?`, detail: '이 프로필의 로그인, 북마크, 방문 기록이 모두 지워지고 되돌릴 수 없어.', buttons: ['삭제', '취소'], cancelId: 1, defaultId: 1 }); if (r.response === 0) { try { prof.remove(id); } catch (e) { toast('삭제하지 못했어', e.message, [], 5000); } pageData('settings'); } },
  ratio: ({ path, v }) => { if (tree && v > 0 && v < 1) { P.setRatio(tree, String(path), v); layout(); push(); } },
  'mark-rename': ({ url, title }) => { const b = prefs.bookmarks.find((x) => x.url === url); if (b && String(title).trim()) { b.title = String(title).trim().slice(0, 200); savePrefs(); } push(); },
  find: (a) => nav((wc) => { if (a.text) wc.findInPage(a.text, { forward: !a.back, findNext: !a.next }); else { wc.stopFindInPage('clearSelection'); found = null; push(); } }),
  'hist-remove': (u) => { hist.remove(u); pageData('history'); }, 'hist-clear': () => { hist.clear(); pageData('history'); },
  'dl-open': (id) => { const d = downloads.find((x) => x.id === id); if (d && OPENABLE.test(d.name)) shell.openPath(d.path); }, 'dl-show': (id) => { const d = downloads.find((x) => x.id === id); if (d) shell.showItemInFolder(d.path); },
  'dl-resume': (id) => resumeDownload(downloads.find((x) => x.id === id)), 'dl-cancel': (id) => downloads.find((x) => x.id === id)?.item?.cancel(), 'dl-clear': () => { downloads = downloads.filter((d) => ['progressing', 'paused'].includes(d.state)); writeJson('downloads.json', []); push(); pageData('downloads'); },
  set: ({ k, v }) => { if (!['engine', 'keepTabs', 'askSave', 'history', 'showMarks', 'autoUpdate', 'rail', 'status'].includes(k) || typeof v !== typeof prefs[k]) return; prefs[k] = v; savePrefs(); layout(); push(); pageData('settings'); },
  'perm-remove': (k) => { delete prefs.perms[k]; savePrefs(); pageData('settings'); }, update: () => commands().update.click(),
  'clear-site': async () => {
    const r = await dialog.showMessageBox(win, { message: '모든 사이트에서 로그아웃될 거야. 지울까?', detail: '쿠키, 캐시, 사이트 저장 데이터를 지워. 북마크와 토탐정 데이터는 남아.', buttons: ['지우기', '취소'], cancelId: 1, defaultId: 1 });
    if (r.response !== 0) return;
    await ses.clearStorageData({ storages: ['cookies', 'indexdb', 'localstorage', 'cachestorage'] }).catch(() => {}); await ses.clearCache(); toast('사이트 데이터를 지웠어', '', [], 3000);
  },
};
ipcMain.on('ui', (e, cmd, arg) => { if (fromUi(e) && Object.hasOwn(UI, cmd)) UI[cmd](arg); });

// ---------- 시작 ----------
app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  prefs = { ...prefs, ...readJson('prefs.json', {}) };
  if (!Array.isArray(prefs.bookmarks)) prefs.bookmarks = [];
  // BOJ가 www 없는 주소로 옮겼다
  for (const b of prefs.bookmarks) if (/^https:\/\/www\.acmicpc\.net\//.test(b.url)) b.url = b.url.replace('//www.', '//');
  hist = new History(data('history.json'));
  ses = session.fromPartition(prof.incognito ? 'incognito' : 'persist:main'); // persist:가 없으면 메모리에만 남는다
  prof.mark(); if (!prof.incognito && !prof.id) { prof.sweep(); setInterval(prof.sweep, 60000).unref?.(); }
  if (process.platform === 'win32' && prof.id) app.setAppUserModelId(`Browser.nayent.${prof.id}`);
  setupPermissions(); setupDownloads();
  const { max, ...bounds } = windowBounds();
  win = new BrowserWindow({
    ...bounds, minWidth: 480, minHeight: 360, show: false, backgroundColor: '#075048', title: 'Browser', icon: path.join(__dirname, 'icon.png'),
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: '#d5e8e5', height: STRIP - 2 },
    webPreferences: { preload: path.join(__dirname, 'ui-preload.js'), sandbox: true, spellcheck: false, ...(prof.incognito && { partition: 'shell' }) },
  });
  win.once('ready-to-show', () => { if (max) win.maximize(); win.show(); });
  win.webContents.on('before-input-event', shortcuts);
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.on('resize', () => { layout(); push(); save(); }); win.on('move', save);
  win.on('app-command', (e, c) => { if (c === 'browser-backward') { e.preventDefault(); goBack(); } else if (c === 'browser-forward') { e.preventDefault(); goForward(); } });
  win.on('close', () => { quitting = true; clearTimeout(saveTimer); if (zen) toggleZen(); writeState(); if (!prof.incognito) hist.flush(); prof.unmark(); });
  win.on('closed', () => { win = null; app.quit(); });
  await win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  const test = !app.isPackaged && process.env.PSB_TEST ? require(process.env.PSB_TEST) : null;
  if (test) await test.before({ ses });
  await setupOverlay();
  if (!prof.incognito) await loadExtensions(); // Electron은 메모리 세션에 확장을 올릴 수 없다
  restore();
  { const u = urlArg(process.argv); if (u) createTab(u); }
  boot.ok();
  const auto = () => { if (prefs.autoUpdate && app.isPackaged && !prof.incognito) { checkOnline(); updateExts(); } };
  setTimeout(auto, 8000); setInterval(auto, 4 * 3600e3);
  setInterval(checkInbox, 20000); win.on('focus', checkInbox);
  if (test) test.run({ app, win, ses, createTab, tabs: () => tabs, active, extensions, activate, ov: () => ov, ovView, prefs: () => prefs, hist, downloads: () => downloads, asks: () => asks, toast, popup, closeTab, checkOnline, tree: () => tree, P, layout, prof, boot, dragTab, setTree, commands, installExt, extDirs, xapi: () => xapi, extPop: () => extPop, clickExt, setExt, exts: () => extensions });
});
app.on('window-all-closed', () => app.quit());
