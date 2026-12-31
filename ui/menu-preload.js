const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('ov', {
  on: (ch, f) => { if (['overlay', 'zoom', 'select'].includes(ch)) ipcRenderer.on(ch, (_e, d) => f(d)); },
  send: (cmd, a, b) => ipcRenderer.send('ov', cmd, a, b),
});
