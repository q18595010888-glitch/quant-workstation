const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  lab: cmd => ipcRenderer.invoke('lab:command',cmd),
  labSettings: settings => ipcRenderer.send('lab:settings',settings),
  minimize: () => ipcRenderer.send('win:min'),
  maximize: () => ipcRenderer.send('win:max'),
  close: () => ipcRenderer.send('win:close'),
  loadState: () => ipcRenderer.sendSync('state:load-sync'),
  saveState: (json) => ipcRenderer.send('state:save', json),
  setProxy: (url) => ipcRenderer.invoke('net:proxy', url),
  fetchMarket: (url) => ipcRenderer.invoke('net:fetch', url),
  paths: () => ipcRenderer.invoke('app:paths'),
});
