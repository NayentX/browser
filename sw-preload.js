// Electron에 없는 chrome.tabs.create / runtime.openOptionsPage를 확장 서비스 워커에 채워 넣는다.
// 프리로드 영역에는 location이 없으므로 확장인지는 메인 월드 안에서 검사한다.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.executeInMainWorld({
  func: (call) => {
    if (self.location.protocol !== 'chrome-extension:') return;
    const set = (o, k, v) => Object.defineProperty(o, k, { value: v, configurable: true, writable: true });
    if (!chrome.tabs) set(chrome, 'tabs', {});
    set(chrome.tabs, 'create', (p = {}, cb) => { const r = call('tabs.create', { url: p.url, active: p.active }); if (cb) r.then(cb); else return r; });
    set(chrome.runtime, 'openOptionsPage', (cb) => { const r = call('openOptionsPage'); if (cb) r.then(() => cb()); else return r; });
  },
  args: [(name, arg) => ipcRenderer.invoke('ext-call', name, arg)],
});
