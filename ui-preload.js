const { contextBridge, ipcRenderer } = require('electron');
const channels = new Set(['state', 'focus-bar', 'blur-bar', 'focus-find', 'page-data', 'rename-mark', 'link']);
contextBridge.exposeInMainWorld('shell', {
  send: (cmd, arg) => ipcRenderer.send('ui', cmd, arg),
  ask: (what, arg) => ipcRenderer.invoke('ask', what, arg),
  on: (ch, f) => { if (channels.has(ch)) ipcRenderer.on(ch, (_e, a) => f(a)); },
});
