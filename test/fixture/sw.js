const log = (k, v) => { self.seen ||= {}; (self.seen[k] ||= []).push(v ?? 1); chrome.storage.local.set({ seen: self.seen }); };
chrome.tabs.onUpdated.addListener((id, c, t) => log('updated', c.status || Object.keys(c)[0]));
chrome.tabs.onActivated.addListener((a) => log('activated', a.tabId));
chrome.tabs.onRemoved.addListener((id) => log('removed', id));
chrome.webNavigation.onCommitted.addListener((d) => log('committed', `${d.frameId ? 'sub' : 'main'} ${d.url}`));
chrome.commands.onCommand.addListener((c, t) => log('command', c));
chrome.contextMenus.onClicked.addListener((i, t) => log('menu', `${i.menuItemId} ${i.selectionText || i.linkUrl || ''}`));
chrome.contextMenus.removeAll(() => chrome.contextMenus.create({ id: 'm1', title: '시험 메뉴 %s', contexts: ['link'] }));
chrome.runtime.onMessage.addListener((m, _s, reply) => {
  (async () => {
    const out = {};
    for (const [k, f] of Object.entries({
      query: async () => (await chrome.tabs.query({ active: true, currentWindow: true })).map((t) => t.url), match: async () => (await browser.tabs.query({ url: 'http://127.0.0.1/*' })).length, callback: () => new Promise((r) => chrome.tabs.query({}, (l) => r(l.length))),
      lastError: () => new Promise((r) => chrome.tabs.get(99999, () => r(chrome.runtime.lastError?.message || '없음'))), create: async () => { const t = await chrome.tabs.create({ url: m.url, active: false }); await chrome.tabs.remove(t.id); return typeof t.id; },
      evil: async () => chrome.tabs.create({ url: 'file:///etc/passwd' }).then(() => '열림', () => '막힘'), cookie: async () => (await chrome.cookies.get({ url: m.url, name: 'mine' }))?.value, other: async () => (await chrome.cookies.getAll({ domain: 'other.test' })).length, badge: async () => { await chrome.action.setBadgeText({ text: '7' }); return chrome.action.getBadgeText({}); },
      frames: async () => (await chrome.webNavigation.getAllFrames({ tabId: (await chrome.tabs.query({ active: true }))[0].id })).length, marks: async () => (await chrome.bookmarks.getTree())[0].children[0].children.length, downloads: async () => typeof chrome.downloads, win: async () => (await chrome.windows.getCurrent({ populate: true })).tabs.length,
    })) try { out[k] = await f(); } catch (e) { out[k] = `오류 ${e.message}`; }
    reply(out);
  })(); return true;
});
