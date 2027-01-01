// Electron에 없는 chrome.* API를 확장의 서비스 워커와 확장 페이지에 채워 넣는다. 실제 동작은 extapi.js(메인)에 있다.
const { contextBridge, ipcRenderer } = require('electron');
// 서비스 워커 프리로드에는 location이 없어서 메인 월드 안에서 한 번 더 검사한다
if (typeof location === 'undefined' || location.protocol === 'chrome-extension:') contextBridge.executeInMainWorld({
  func: (invoke, listen) => {
    if (self.location.protocol !== 'chrome-extension:' || typeof chrome === 'undefined') return;
    const events = new Map(), root = {};
    const put = (o, k, v) => { try { Object.defineProperty(o, k, { value: v, configurable: true, writable: true, enumerable: true }); } catch { /* 고정된 속성 */ } };
    const event = (name) => {
      const fs = new Set(); events.set(name, fs);
      return { addListener: (f) => { if (!fs.size) invoke('listen', [name]); fs.add(f); }, removeListener: (f) => fs.delete(f), hasListener: (f) => fs.has(f), hasListeners: () => fs.size > 0, addRules() {}, removeRules() {}, getRules() {} };
    };
    listen((name, args) => { for (const f of events.get(name) || []) try { f(...args); } catch (e) { console.error(e); } });
    // 콜백과 프라미스 두 방식을 모두 받는다
    const api = (name) => (...a) => {
      const cb = typeof a.at(-1) === 'function' ? a.pop() : null; while (a.length && a.at(-1) === undefined) a.pop();
      const p = invoke('call', [name, JSON.parse(JSON.stringify(a))]).then((r) => { if (r.error) throw new Error(r.error); return r.value === null ? undefined : r.value; });
      if (!cb) return p;
      p.then((v) => cb(v), (e) => { const d = Object.getOwnPropertyDescriptor(chrome.runtime, 'lastError'); put(chrome.runtime, 'lastError', { message: e.message }); try { cb(); } finally { if (d) Object.defineProperty(chrome.runtime, 'lastError', d); else delete chrome.runtime.lastError; } });
    };
    const space = (ns, { methods = [], on = [], values = {}, over = false }) => {
      if (!chrome[ns]) put(chrome, ns, root[ns] ||= {});
      const o = chrome[ns], has = (k) => { try { return o[k] !== undefined; } catch { return false; } };
      for (const m of methods) if (over || !has(m)) put(o, m, api(`${ns}.${m}`));
      for (const e of on) if (over || !has(e)) put(o, e, event(`${ns}.${e}`));
      for (const k in values) if (!has(k)) put(o, k, values[k]);
    };
    // browser.* 이름으로 부르는 확장도 같은 객체를 쓰게 한다
    if (self.browser !== chrome) { try { delete self.browser; } catch { /* 고정 */ } put(self, 'browser', chrome); }
    const perms = chrome.runtime.getManifest(), want = new Set([...(perms.permissions || []), ...(perms.optional_permissions || [])]), need = (ns, d) => { if (want.has(ns)) space(ns, d); };
    space('tabs', { over: true, methods: ['query', 'get', 'getCurrent', 'create', 'update', 'remove', 'duplicate', 'move', 'captureVisibleTab', 'getZoom', 'setZoom', 'highlight', 'detectLanguage', 'goBack', 'goForward', 'group', 'ungroup'], on: ['onCreated', 'onUpdated', 'onActivated', 'onRemoved', 'onMoved', 'onReplaced', 'onAttached', 'onDetached', 'onHighlighted', 'onZoomChange'], values: { TAB_ID_NONE: -1 } });
    space('windows', { methods: ['getCurrent', 'getLastFocused', 'getAll', 'get', 'create', 'update', 'remove'], on: ['onFocusChanged', 'onCreated', 'onRemoved', 'onBoundsChanged'], values: { WINDOW_ID_NONE: -1, WINDOW_ID_CURRENT: -2 } });
    space('commands', { methods: ['getAll'], on: ['onCommand', 'onChanged'] });
    if (chrome.extension) { for (const k of ['isAllowedFileSchemeAccess', 'isAllowedIncognitoAccess']) if (!chrome.extension[k]) put(chrome.extension, k, (cb) => (cb ? cb(false) : Promise.resolve(false))); if (!chrome.extension.getViews) put(chrome.extension, 'getViews', () => []); }
    put(chrome.runtime, 'openOptionsPage', api('runtime.openOptionsPage'));
    if (!chrome.runtime.setUninstallURL) put(chrome.runtime, 'setUninstallURL', api('runtime.noop'));
    if (perms.action) {
      space('action', { over: true, methods: ['setBadgeText', 'getBadgeText', 'setTitle', 'getTitle', 'setPopup', 'getPopup', 'enable', 'disable', 'isEnabled', 'openPopup', 'setBadgeBackgroundColor', 'getBadgeBackgroundColor', 'setBadgeTextColor', 'getUserSettings'], on: ['onClicked', 'onUserSettingsChanged'] });
      const icon = api('action.setIcon');
      put(chrome.action, 'setIcon', async (d, cb) => {
        const o = { tabId: d?.tabId, path: d?.path };
        // ImageData는 그대로 보낼 수 없어 PNG로 바꾼다
        const i = d?.imageData && (d.imageData.data ? d.imageData : d.imageData[Object.keys(d.imageData).sort((a, b) => b - a)[0]]);
        if (i) try { const c = new OffscreenCanvas(i.width, i.height); c.getContext('2d').putImageData(i, 0, 0); const b = new Uint8Array(await (await c.convertToBlob()).arrayBuffer()); o.data = `data:image/png;base64,${btoa(String.fromCharCode(...b))}`; } catch { /* 기본 아이콘 유지 */ }
        await icon(o); cb?.();
      });
    }
    const menus = { methods: ['update', 'remove', 'removeAll'], on: ['onClicked'], values: { ACTION_MENU_TOP_LEVEL_LIMIT: 6, ContextType: Object.fromEntries(['all', 'page', 'frame', 'selection', 'link', 'editable', 'image', 'video', 'audio', 'launcher', 'browser_action', 'page_action', 'action'].map((x) => [x.toUpperCase(), x])), ItemType: { NORMAL: 'normal', CHECKBOX: 'checkbox', RADIO: 'radio', SEPARATOR: 'separator' } } };
    if (want.has('contextMenus')) {
      space('contextMenus', menus); let n = 0; const make = api('contextMenus.create');
      if (!chrome.contextMenus.create) put(chrome.contextMenus, 'create', (p, cb) => { const id = p.id ?? ++n, { onclick, ...rest } = p; make({ ...rest, id }).then(() => cb?.(), (e) => { if (!cb) console.warn(e.message); else cb(); }); return id; });
    }
    need('webNavigation', { methods: ['getFrame', 'getAllFrames'], on: ['onBeforeNavigate', 'onCommitted', 'onDOMContentLoaded', 'onCompleted', 'onErrorOccurred', 'onHistoryStateUpdated', 'onReferenceFragmentUpdated', 'onCreatedNavigationTarget', 'onTabReplaced'] });
    need('notifications', { methods: ['create', 'clear', 'update', 'getAll', 'getPermissionLevel'], on: ['onClicked', 'onClosed', 'onButtonClicked', 'onPermissionLevelChanged', 'onShowSettings'] });
    need('cookies', { methods: ['get', 'getAll', 'set', 'remove', 'getAllCookieStores'], on: ['onChanged'] });
    need('history', { methods: ['search', 'getVisits', 'addUrl', 'deleteUrl'], on: ['onVisited', 'onVisitRemoved'] });
    need('bookmarks', { methods: ['getTree', 'getRecent', 'search', 'get', 'getChildren', 'create', 'remove', 'update'], on: ['onCreated', 'onRemoved', 'onChanged', 'onMoved', 'onChildrenReordered', 'onImportBegan', 'onImportEnded'] });
    need('sessions', { methods: ['getRecentlyClosed', 'restore', 'getDevices'], on: ['onChanged'], values: { MAX_SESSION_RESULTS: 25 } });
    need('downloads', { methods: ['download', 'search'], on: ['onCreated', 'onChanged', 'onErased', 'onDeterminingFilename'] });
    need('search', { methods: ['query'] }); need('topSites', { methods: ['get'] });
    need('fontSettings', { methods: ['getFontList'], on: ['onFontChanged'] });
    need('sidePanel', { methods: ['open', 'setOptions', 'getOptions', 'setPanelBehavior', 'getPanelBehavior'] });
    if (want.has('identity')) space('identity', { methods: ['launchWebAuthFlow', 'getAuthToken', 'getProfileUserInfo'], on: ['onSignInChanged'], values: { getRedirectURL: (p = '') => `https://${chrome.runtime.id}.chromiumapp.org/${p}` } });
    if (perms.omnibox) space('omnibox', { methods: ['setDefaultSuggestion'], on: ['onInputStarted', 'onInputChanged', 'onInputEntered', 'onInputCancelled', 'onDeleteSuggestion'] });
  },
  args: [(what, a) => ipcRenderer.invoke('ext-call', what, a), (f) => { ipcRenderer.on('ext-event', (_e, name, args) => f(name, args)); }],
});
