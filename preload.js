'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('farmDesktop', {
  isDesktop: true,
  refocus: () => ipcRenderer.send('farm:refocus'),
  openExternal: (url) => ipcRenderer.invoke('farm:open-external', String(url || ''))
});
