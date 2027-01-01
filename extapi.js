// 확장이 부르는 chrome.* API의 메인 쪽 구현
const { ipcMain, app, BrowserWindow } = require('electron');
const path = require('path'), fs = require('fs');

// 매치 패턴(https://*.a.com/*) 검사
function matches(p, url) {
  let u; try { u = new URL(url); } catch { return false; }
  if (p === '<all_urls>') return /^https?:$/.test(u.protocol);
  const m = /^(\*|https?|file|ftp):\/\/([^/]*)(\/.*)$/.exec(p); if (!m) return false;
  const [, s, h, w] = m, H = u.hostname;
  if (s === '*' ? !/^https?:$/.test(u.protocol) : `${s}:` !== u.protocol) return false;
  const hn = h.replace(/:\*?\d*$/, '');
  if (hn !== '*' && !(hn.startsWith('*.') ? H === hn.slice(2) || H.endsWith(hn.slice(1)) : H === hn)) return false;
  return new RegExp(`^${w.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(u.pathname + u.search);
}
const WIN = 1;
class ExtApi {
  // h: main.js가 넘기는 브라우저 기능 모음
  constructor(h) { this.h = h; this.ext = new Map(); this.heard = new Map(); this.menus = new Map(); this.act = new Map(); this.pages = new Set(); this.notes = new Map(); this.grant = null; }
  start() {
    const { ses } = this.h, file = path.join(__dirname, 'ext-preload.js');
    ses.registerPreloadScript({ type: 'service-worker', id: 'ext-sw', filePath: file });
    ses.registerPreloadScript({ type: 'frame', id: 'ext-frame', filePath: file });
    ses.serviceWorkers.on('running-status-changed', ({ versionId, runningStatus }) => {
      if (runningStatus !== 'starting') return;
      const sw = ses.serviceWorkers.getWorkerFromVersionID(versionId); if (!sw?.scope.startsWith('chrome-extension://')) return;
      sw.ipc.removeHandler('ext-call'); sw.ipc.handle('ext-call', (_e, what, a) => this.handle(this.byUrl(sw.scope), what, a, null));
    });
    ipcMain.handle('ext-call', (e, what, a) => {
      const x = e.sender.session === ses && e.senderFrame && this.byUrl(e.senderFrame.url); if (!x) return { error: '권한 없음' };
      if (!this.pages.has(e.sender)) { this.pages.add(e.sender); e.sender.once('destroyed', () => this.pages.delete(e.sender)); }
      return this.handle(x, what, a, e.sender);
    });
  }
  byUrl(u) { const id = /^chrome-extension:\/\/([a-p]{32})\//.exec(u)?.[1]; return this.h.ses.extensions.getAllExtensions().find((x) => x.id === id) || null; }
  all() { return this.h.ses.extensions.getAllExtensions(); }
  state(id) { if (!this.act.has(id)) this.act.set(id, { badge: {}, title: {}, popup: {}, icon: {} }); return this.act.get(id); }
  forget(id) { for (const m of [this.menus, this.act, this.heard]) m.delete(id); }
  perm(x, p) { return (x.manifest.permissions || []).includes(p); }
  hosts(x) { return [...(x.manifest.host_permissions || []), ...(x.manifest.permissions || []).filter((p) => p.includes('://') || p === '<all_urls>')]; }
  can(x, url) { return this.hosts(x).some((p) => matches(p, url)); }

  async handle(x, what, a, page) {
    if (!x) return { error: '확장을 찾을 수 없음' };
    if (what === 'listen') { if (!this.heard.has(x.id)) this.heard.set(x.id, new Set()); this.heard.get(x.id).add(String(a[0])); return null; }
    if (what !== 'call') return null;
    const [name, args] = a, [ns, m] = String(name).split('.'), f = Object.hasOwn(API, ns) && Object.hasOwn(API[ns], m) && API[ns][m];
    if (GATED.has(ns) && !this.perm(x, ns)) return { error: `'${ns}' 권한이 없음` };
    if (!f) return { error: `${name}은(는) 지원하지 않음` };
    try { return { value: (await f.call(this, x, args, page)) ?? null }; } catch (e) { return { error: e.message }; }
  }
  // 듣고 있는 확장에만 보낸다. 잠든 서비스 워커는 깨운다
  async emit(name, args, only = null) {
    for (const x of this.all()) {
      if ((only && x.id !== only) || !this.heard.get(x.id)?.has(name)) continue;
      const a = typeof args === 'function' ? args(x) : args; if (!a) continue;
      for (const wc of this.pages) if (!wc.isDestroyed() && wc.getURL().startsWith(x.url)) wc.send('ext-event', name, a);
      if (!x.manifest.background?.service_worker) continue;
      try { const sw = await this.h.ses.serviceWorkers.startWorkerForScope(x.url); if (!sw.isDestroyed()) sw.send('ext-event', name, a); } catch { /* 워커가 없는 확장 */ }
    }
  }
  tab(x, t) {
    const i = this.h.tabs().indexOf(t), url = this.h.url(t), see = this.perm(x, 'tabs') || this.can(x, url) || this.grant === `${x.id}|${t.id}`, on = t === this.h.active(), b = t.view.getBounds();
    return { id: t.wc.id, index: i, windowId: WIN, active: on, highlighted: on, selected: on, pinned: false, incognito: false, discarded: !!t.lazy, autoDiscardable: true, groupId: -1, frozen: false, audible: t.audible, mutedInfo: { muted: t.wc.isAudioMuted() }, status: t.loading ? 'loading' : 'complete', width: b.width, height: b.height, lastAccessed: t.used || 0, ...(see && { url: t.page ? 'chrome://newtab/' : url, title: t.title, ...(t.icon && { favIconUrl: t.icon }) }) };
  }
  find(id) { const t = id === undefined || id === null ? this.h.active() : this.h.tabs().find((v) => v.wc.id === id); if (!t) throw new Error(`No tab with id: ${id}.`); return t; }
  window() { const b = this.h.win().getBounds(); return { id: WIN, focused: this.h.win().isFocused(), top: b.y, left: b.x, width: b.width, height: b.height, incognito: false, type: 'normal', state: this.h.win().isMaximized() ? 'maximized' : 'normal', alwaysOnTop: false }; }
  // 확장이 열 수 있는 주소
  target(x, u) { if (!u) return null; const v = new URL(u, x.url).href; if (/^https?:/.test(v) || v.startsWith(x.url)) return v; if (/^(chrome|about|edge):/.test(v)) return null; throw new Error('열 수 없는 주소'); }

  // ---- 탭 이벤트 (main.js가 부름)
  tabEvent(name, t, extra) {
    if (!t || t.wc.isDestroyed()) return;
    if (name === 'onUpdated') this.emit('tabs.onUpdated', (x) => { const v = this.tab(x, t), c = { ...extra }; if (!v.url) { delete c.url; delete c.title; delete c.favIconUrl; } return Object.keys(c).length ? [v.id, c, v] : null; });
    else if (name === 'onCreated') this.emit('tabs.onCreated', (x) => [this.tab(x, t)]);
    else if (name === 'onActivated') { this.emit('tabs.onActivated', [{ tabId: t.wc.id, windowId: WIN }]); this.emit('tabs.onHighlighted', [{ tabIds: [t.wc.id], windowId: WIN }]); }
  }
  tabGone(id) { this.emit('tabs.onRemoved', [id, { windowId: WIN, isWindowClosing: false }]); }
  watch(t) {
    const { wc } = t, nav = (n, d) => this.emit(`webNavigation.${n}`, (x) => (this.perm(x, 'webNavigation') ? [{ tabId: wc.id, frameId: 0, parentFrameId: -1, processId: 0, timeStamp: Date.now(), frameType: 'outermost_frame', documentLifecycle: 'active', url: wc.getURL(), ...d }] : null));
    const web = (u) => /^https?:/.test(u), fid = (f) => (!f || !f.parent ? 0 : f.frameTreeNodeId), safe = (g) => { try { return g(); } catch { return null; } };
    wc.on('did-start-navigation', (d) => { if (!d.isSameDocument && web(d.url)) { const f = safe(() => d.frame); nav('onBeforeNavigate', { url: d.url, frameId: d.isMainFrame ? 0 : fid(f) }); if (d.isMainFrame) { for (const s of this.act.values()) for (const k of Object.values(s)) delete k[wc.id]; this.tabEvent('onUpdated', t, { status: 'loading', url: d.url }); } } });
    wc.on('did-frame-navigate', (_e, url, _c, _s, main, pid, rid) => { if (!web(url)) return; const { webFrameMain } = require('electron'), f = safe(() => webFrameMain.fromId(pid, rid)); nav('onCommitted', { url, frameId: main ? 0 : fid(f), transitionType: main ? 'link' : 'auto_subframe', transitionQualifiers: [] }); });
    wc.on('dom-ready', () => { if (web(wc.getURL())) nav('onDOMContentLoaded'); });
    wc.on('did-finish-load', () => { if (web(wc.getURL())) { nav('onCompleted'); this.tabEvent('onUpdated', t, { status: 'complete' }); } });
    wc.on('did-navigate-in-page', (_e, url, main) => { if (main && web(url)) { nav(url.includes('#') ? 'onReferenceFragmentUpdated' : 'onHistoryStateUpdated', { url, transitionType: 'link', transitionQualifiers: [] }); this.tabEvent('onUpdated', t, { url }); } });
    wc.on('page-title-updated', (_e, title) => { if (!t.page) this.tabEvent('onUpdated', t, { title }); });
  }

  // ---- 툴바 버튼
  button(x) {
    const s = this.state(x.id), t = this.h.active()?.wc.id, pick = (o) => o[t] ?? o.all, m = x.manifest.action; if (!m) return null;
    return { id: x.id, title: pick(s.title) || this.h.name(x, m.default_title) || this.h.name(x, x.manifest.name), badge: String(pick(s.badge) ?? '').slice(0, 5), icon: pick(s.icon) || this.icon(x, m.default_icon) || this.icon(x, x.manifest.icons), popup: this.popup(x) };
  }
  popup(x) { const s = this.state(x.id).popup, v = s[this.h.active()?.wc.id] ?? s.all ?? x.manifest.action?.default_popup; return v ? new URL(v, x.url).href : null; }
  icon(x, d) {
    if (!d) return null; const p = typeof d === 'string' ? d : d[Object.keys(d).map(Number).sort((a, b) => a - b).find((n) => n >= 32) ?? Object.keys(d).at(-1)]; if (!p) return null;
    const f = path.resolve(x.path, `.${path.sep}${String(p).replace(/^chrome-extension:\/\/[a-p]+/, '').replace(/^\/+/, '')}`); if (!f.startsWith(path.resolve(x.path) + path.sep)) return null;
    try { const b = fs.readFileSync(f); return b.length < 200000 ? `data:image/${/\.svg$/i.test(f) ? 'svg+xml' : 'png'};base64,${b.toString('base64')}` : null; } catch { return null; }
  }
  click(x) { const t = this.h.active(); this.grant = `${x.id}|${t.id}`; const u = this.popup(x); if (u) return u; this.emit('action.onClicked', [this.tab(x, t)], x.id); return null; }

  // ---- 우클릭 메뉴
  menu(p, t) {
    const url = t.wc.getURL(), kinds = new Set(['all']); if (p.linkURL) kinds.add('link'); if (p.mediaType && p.mediaType !== 'none') kinds.add(p.mediaType); if (p.selectionText) kinds.add('selection'); if (p.isEditable) kinds.add('editable'); if (kinds.size === 1) kinds.add('page'); if (p.frameURL) kinds.add('frame');
    const out = [];
    for (const x of this.all()) {
      const list = [...(this.menus.get(x.id)?.values() || [])].filter((i) => i.visible !== false && i.type !== 'separator' && (i.contexts || ['page']).some((c) => kinds.has(c) || c === 'all') && (!i.documentUrlPatterns || i.documentUrlPatterns.some((q) => matches(q, url))) && (!i.targetUrlPatterns || i.targetUrlPatterns.some((q) => matches(q, p.linkURL || p.srcURL || ''))));
      // 하위 메뉴가 없으므로 잎만 펼쳐서 보여준다
      const parents = new Set(list.map((i) => i.parentId)), leaf = list.filter((i) => !parents.has(i.id)).slice(0, 8);
      for (const i of leaf) out.push({ label: String(i.title || '').replace('%s', p.selectionText.trim().slice(0, 30)).replace(/&(?=\S)/g, ''), key: leaf.length > 1 || !i.title ? '' : this.h.name(x, x.manifest.name).slice(0, 16), enabled: i.enabled !== false, ...(i.type === 'checkbox' && { checked: !!i.checked }), click: () => {
        const was = !!i.checked; if (i.type === 'checkbox') i.checked = !was; this.grant = `${x.id}|${t.id}`;
        this.emit('contextMenus.onClicked', [{ menuItemId: i.id, ...(i.parentId !== undefined && { parentMenuItemId: i.parentId }), editable: p.isEditable, pageUrl: url, ...(p.linkURL && { linkUrl: p.linkURL }), ...(p.srcURL && { srcUrl: p.srcURL, mediaType: p.mediaType }), ...(p.selectionText && { selectionText: p.selectionText }), ...(i.type === 'checkbox' && { checked: !was, wasChecked: was }) }, this.tab(x, t)], x.id);
      } });
    }
    return out;
  }

  // ---- 단축키 (manifest의 commands)
  keys() {
    const out = {};
    for (const x of this.all()) for (const [n, c] of Object.entries(x.manifest.commands || {})) { const k = combo(c.suggested_key?.[process.platform === 'win32' ? 'windows' : 'linux'] || c.suggested_key?.default); if (k && !out[k]) out[k] = () => { if (/^_execute_(action|browser_action)$/.test(n)) this.h.clickExt(x.id); else this.emit('commands.onCommand', (y) => [n, this.tab(y, this.h.active())], x.id); }; }
    return out;
  }
}
function combo(s) {
  if (!s) return null; const p = s.split('+').map((v) => v.trim()), k = p.pop();
  const code = /^[A-Z]$/i.test(k) ? `Key${k.toUpperCase()}` : /^\d$/.test(k) ? `Digit${k}` : { Comma: 'Comma', Period: 'Period', Space: 'Space', Up: 'ArrowUp', Down: 'ArrowDown', Left: 'ArrowLeft', Right: 'ArrowRight' }[k] || (/^F\d+$/.test(k) ? k : null);
  if (!code) return null; const has = (...v) => p.some((q) => v.includes(q)), m = `${has('Ctrl', 'Command', 'MacCtrl') ? 'C' : ''}${has('Alt') ? 'A' : ''}${has('Shift') ? 'S' : ''}`; return m ? `${m}+${code}` : null;
}
const GATED = new Set(['cookies', 'history', 'bookmarks', 'sessions', 'downloads', 'notifications', 'contextMenus', 'webNavigation', 'topSites', 'search']);
const noop = () => null;
const perTab = (k, key) => function set(x, [d = {}]) { const s = this.state(x.id)[k], v = key(x, d, this); const t = d.tabId ?? 'all'; if (v === null || v === undefined) delete s[t]; else s[t] = v; this.h.refresh(); };
const mark = (b, i) => ({ id: String(i + 10), parentId: '1', index: i, title: b.title, url: b.url, dateAdded: 0, syncing: false });
const API = {
  tabs: {
    query(x, [q = {}]) {
      const pats = q.url && [].concat(q.url);
      return this.h.tabs().map((t) => this.tab(x, t)).filter((t) => (q.active === undefined || t.active === q.active) && (q.highlighted === undefined || t.highlighted === q.highlighted) && (q.audible === undefined || t.audible === q.audible) && (q.muted === undefined || t.mutedInfo.muted === q.muted) && (q.index === undefined || t.index === q.index) && (q.status === undefined || t.status === q.status) && (q.pinned === undefined || q.pinned === false) && (q.windowId === undefined || [WIN, -2].includes(q.windowId)) && (q.title === undefined || (t.title || '').includes(q.title.replace(/\*/g, ''))) && (!pats || (t.url && pats.some((p) => matches(p, t.url)))));
    },
    get(x, [id]) { return this.tab(x, this.find(id)); },
    getCurrent(x, _a, page) { const t = this.h.tabs().find((v) => v.wc === page); return t ? this.tab(x, t) : null; },
    create(x, [p = {}]) { const t = this.h.createTab(this.target(x, p.url) || undefined, { background: p.active === false, at: p.index ?? null }); if (!t) throw new Error('탭을 열지 못함'); return this.tab(x, t); },
    update(x, a) { const [id, p = {}] = typeof a[0] === 'object' ? [undefined, a[0]] : a, t = this.find(id); if (p.url) { const u = this.target(x, p.url); if (u) t.wc.loadURL(u).catch(() => {}); } if (p.active || p.highlighted) this.h.activate(t.id); if (p.muted !== undefined) { t.wc.setAudioMuted(!!p.muted); this.h.refresh(); } return this.tab(x, t); },
    remove(_x, [ids]) { for (const id of [].concat(ids)) this.h.closeTab(this.find(id).id); },
    duplicate(x, [id]) { const t = this.find(id); return this.tab(x, this.h.createTab(this.h.url(t), { at: this.h.tabs().indexOf(t) + 1 })); },
    move(x, [id, { index = -1 } = {}]) { const t = this.find([].concat(id)[0]), l = this.h.tabs(), to = l[index < 0 ? l.length - 1 : Math.min(index, l.length - 1)]; this.h.moveTab({ id: t.id, to: to.id }); return this.tab(x, t); },
    async captureVisibleTab(x, a) { const t = this.h.active(), o = a.find((v) => v && typeof v === 'object') || {}; if (!this.can(x, this.h.url(t)) && this.grant !== `${x.id}|${t.id}`) throw new Error('이 페이지를 캡처할 권한이 없음'); const i = await t.wc.capturePage(); return o.format === 'png' ? i.toDataURL() : `data:image/jpeg;base64,${i.toJPEG(o.quality ?? 92).toString('base64')}`; },
    getZoom(_x, [id]) { return this.find(id).wc.getZoomFactor(); },
    setZoom(_x, a) { const [id, z] = a.length > 1 ? a : [undefined, a[0]]; this.find(id).wc.setZoomFactor(z || 1); this.h.refresh(); },
    highlight(_x, [o]) { const t = this.h.tabs()[[].concat(o.tabs)[0]]; if (t) this.h.activate(t.id); return this.window(); },
    detectLanguage: () => 'und', goBack(_x, [id]) { this.find(id).wc.navigationHistory.goBack(); }, goForward(_x, [id]) { this.find(id).wc.navigationHistory.goForward(); }, group: () => -1, ungroup: noop,
  },
  windows: {
    ...Object.fromEntries(['getCurrent', 'getLastFocused', 'get'].map((k) => [k, function one(x, a) { const o = a.find((v) => v && typeof v === 'object'); return { ...this.window(), ...(o?.populate && { tabs: this.h.tabs().map((t) => this.tab(x, t)) }) }; }])),
    getAll(x, [o] = []) { return [{ ...this.window(), ...(o?.populate && { tabs: this.h.tabs().map((t) => this.tab(x, t)) }) }]; },
    create(x, [p = {}]) { const t = [].concat(p.url || []).map((u) => this.h.createTab(this.target(x, u) || undefined)).at(-1) || this.h.createTab(); return { ...this.window(), tabs: [this.tab(x, t)] }; },
    update(_x, [, p = {}]) { if (p.focused) this.h.win().focus(); return this.window(); }, remove: noop,
  },
  commands: { getAll(x) { return Object.entries(x.manifest.commands || {}).map(([name, c]) => ({ name, description: this.h.name(x, c.description || ''), shortcut: c.suggested_key?.windows || c.suggested_key?.default || '' })); } },
  runtime: { openOptionsPage(x) { this.h.openOptions(x); }, noop },
  action: {
    setBadgeText: perTab('badge', (_x, d) => d.text ?? null), getBadgeText(x, [d = {}]) { const s = this.state(x.id).badge; return s[d.tabId] ?? s.all ?? ''; },
    setTitle: perTab('title', (_x, d) => d.title || null), getTitle(x, [d = {}]) { const s = this.state(x.id).title; return s[d.tabId] ?? s.all ?? this.h.name(x, x.manifest.action?.default_title || ''); },
    setPopup: perTab('popup', (_x, d) => d.popup ?? null), getPopup(x) { return this.popup(x) || ''; },
    setIcon: perTab('icon', (x, d, me) => (typeof d.data === 'string' && d.data.startsWith('data:image/png;base64,') && d.data.length < 300000 ? d.data : me.icon(x, d.path))),
    enable: noop, disable: noop, isEnabled: () => true, openPopup(x) { this.h.clickExt(x.id); }, setBadgeBackgroundColor: noop, getBadgeBackgroundColor: () => [47, 185, 138, 255], setBadgeTextColor: noop, getUserSettings: () => ({ isOnToolbar: true }),
  },
  contextMenus: {
    create(x, [p]) { if (!this.menus.has(x.id)) this.menus.set(x.id, new Map()); const m = this.menus.get(x.id); if (m.has(p.id)) throw new Error(`Cannot create item with duplicate id ${p.id}`); if (m.size < 200) m.set(p.id, p); },
    update(x, [id, p]) { const i = this.menus.get(x.id)?.get(id); if (i) Object.assign(i, p); }, remove(x, [id]) { this.menus.get(x.id)?.delete(id); }, removeAll(x) { this.menus.delete(x.id); },
  },
  webNavigation: {
    getAllFrames(x, [{ tabId } = {}]) { const t = this.find(tabId); return t.wc.mainFrame.framesInSubtree.map((f) => ({ frameId: f.parent ? f.frameTreeNodeId : 0, parentFrameId: !f.parent ? -1 : f.parent.parent ? f.parent.frameTreeNodeId : 0, url: f.url, processId: 0, errorOccurred: false, documentLifecycle: 'active', frameType: f.parent ? 'sub_frame' : 'outermost_frame' })); },
    getFrame(x, [d]) { return API.webNavigation.getAllFrames.call(this, x, [d]).find((f) => f.frameId === d.frameId) || null; },
  },
  notifications: {
    create(x, a) { const [id, o] = typeof a[0] === 'string' ? a : [`n${Date.now()}`, a[0]]; this.notes.set(`${x.id}|${id}`, true); this.h.toast(String(o.title || this.h.name(x, x.manifest.name)).slice(0, 100), String(o.message || '').slice(0, 200), [{ label: '보기', click: () => this.emit('notifications.onClicked', [id], x.id) }, ...(o.buttons || []).slice(0, 2).map((b, i) => ({ label: String(b.title).slice(0, 20), click: () => this.emit('notifications.onButtonClicked', [id, i], x.id) }))], 7000); return id; },
    clear(x, [id]) { return this.notes.delete(`${x.id}|${id}`); }, update: () => true, getAll: () => ({}), getPermissionLevel: () => 'granted',
  },
  cookies: {
    async get(x, [d]) { return (await API.cookies.getAll.call(this, x, [d]))[0] || null; },
    async getAll(x, [d = {}]) { const l = await this.h.ses.cookies.get({ ...(d.url && { url: d.url }), ...(d.name && { name: d.name }), ...(d.domain && { domain: d.domain }) }); return l.filter((c) => this.can(x, `http${c.secure ? 's' : ''}://${c.domain.replace(/^\./, '')}${c.path}`)).map((c) => ({ ...c, storeId: '0', sameSite: c.sameSite || 'unspecified' })); },
    async set(x, [d]) { if (!this.can(x, d.url)) throw new Error('이 사이트의 쿠키 권한이 없음'); await this.h.ses.cookies.set({ url: d.url, name: d.name, value: d.value, domain: d.domain, path: d.path, secure: d.secure, httpOnly: d.httpOnly, expirationDate: d.expirationDate, sameSite: d.sameSite }); return API.cookies.get.call(this, x, [{ url: d.url, name: d.name }]); },
    async remove(x, [d]) { if (!this.can(x, d.url)) throw new Error('이 사이트의 쿠키 권한이 없음'); await this.h.ses.cookies.remove(d.url, d.name); return { url: d.url, name: d.name, storeId: '0' }; },
    getAllCookieStores() { return [{ id: '0', tabIds: this.h.tabs().map((t) => t.wc.id) }]; },
  },
  history: {
    search(_x, [q = {}]) { return this.h.hist.recent(q.text || '', q.maxResults || 100).filter((v) => v.at >= (q.startTime || 0) && v.at <= (q.endTime || Infinity)).map((v, i) => ({ id: String(i), url: v.u, title: v.t, lastVisitTime: v.at, visitCount: v.n, typedCount: 0 })); },
    getVisits: () => [], addUrl(_x, [d]) { if (/^https?:/.test(d.url)) this.h.hist.visit(d.url, d.title); }, deleteUrl(_x, [d]) { this.h.hist.remove(d.url); },
  },
  bookmarks: {
    getTree() { return [{ id: '0', title: '', index: 0, children: [{ id: '1', parentId: '0', index: 0, title: '북마크바', children: this.h.marks().map(mark) }] }]; },
    getChildren(_x, [id]) { return id === '1' ? this.h.marks().map(mark) : []; }, getRecent(_x, [n]) { return this.h.marks().map(mark).slice(-n).reverse(); },
    search(_x, [q]) { const s = (typeof q === 'string' ? q : q.query || q.url || q.title || '').toLowerCase(); return this.h.marks().map(mark).filter((b) => `${b.title} ${b.url}`.toLowerCase().includes(s)); },
    get(_x, [ids]) { return this.h.marks().map(mark).filter((b) => [].concat(ids).includes(b.id)); },
    create(_x, [d]) { if (!/^https?:/.test(d.url || '')) throw new Error('폴더는 지원하지 않음'); this.h.setMarks([...this.h.marks(), { title: d.title || d.url, url: d.url }]); return this.h.marks().map(mark).at(-1); },
    remove(_x, [id]) { this.h.setMarks(this.h.marks().filter((_b, i) => String(i + 10) !== id)); },
    update(_x, [id, d]) { this.h.setMarks(this.h.marks().map((b, i) => (String(i + 10) === id ? { ...b, title: d.title ?? b.title, url: /^https?:/.test(d.url || '') ? d.url : b.url } : b))); return this.h.marks().map(mark).find((b) => b.id === id); },
  },
  sessions: { getRecentlyClosed(_x, [o] = []) { return this.h.closed().slice(-(o?.maxResults || 25)).reverse().map((c, i) => ({ lastModified: Math.floor(Date.now() / 1000), tab: { sessionId: String(i), url: c.url, title: c.url, index: c.at, windowId: WIN, active: false, pinned: false, incognito: false, highlighted: false } })); }, restore(x) { this.h.reopen(); return { lastModified: 0, tab: this.tab(x, this.h.active()) }; }, getDevices: () => [] },
  downloads: { download(_x, [d]) { if (!/^(https?|data|blob):/.test(d.url)) throw new Error('받을 수 없는 주소'); this.h.ses.downloadURL(d.url); return 1; }, search: () => [] },
  search: { query(_x, [d]) { this.h.createTab(this.h.searchUrl(String(d.text || ''))); } },
  topSites: { get() { return [...this.h.hist.map.values()].sort((a, b) => b.n - a.n).slice(0, 10).map((v) => ({ url: v.u, title: v.t })); } },
  fontSettings: { getFontList: () => ['Malgun Gothic', 'Segoe UI', 'Arial', 'Consolas', 'Times New Roman'].map((f) => ({ fontId: f, displayName: f })) },
  sidePanel: { open(x) { const p = x.manifest.side_panel?.default_path; if (p) this.h.createTab(new URL(p, x.url).href); }, setOptions: noop, getOptions: () => ({}), setPanelBehavior: noop, getPanelBehavior: () => ({ openPanelOnActionClick: false }) },
  identity: { getProfileUserInfo: () => ({ email: '', id: '' }) }, omnibox: { setDefaultSuggestion: noop },
};
module.exports = { ExtApi, matches, combo };
