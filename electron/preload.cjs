const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  minimize: () => ipcRenderer.send('win:min'),
  maximize: () => ipcRenderer.send('win:max'),
  close: () => ipcRenderer.send('win:close'),
  loadState: () => ipcRenderer.sendSync('state:load-sync'),
  saveState: (json) => ipcRenderer.send('state:save', json),
  secretSave: (scope, apiKey, secret) => ipcRenderer.invoke('secret:save', scope, apiKey, secret),
  secretMeta: () => ipcRenderer.invoke('secret:meta'),
  secretDelete: (scope) => ipcRenderer.invoke('secret:delete', scope),
  setProxy: (url) => ipcRenderer.invoke('net:proxy', url),
  fetchMarket: (url) => ipcRenderer.invoke('net:fetch', url),
  paths: () => ipcRenderer.invoke('app:paths'),
});
