const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktop', {
  fetchMarket: (url) => ipcRenderer.invoke('net:fetch', url),
});
contextBridge.exposeInMainWorld('labHost', {
  send: (data) => ipcRenderer.send('lab:data', data),
  hear: (fn) => ipcRenderer.on('lab:control', (_, arg) => fn(arg)),
  pack: data=>ipcRenderer.invoke('lab:pack',data),
  disk: () => ipcRenderer.invoke('lab:disk'),
});
