'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('farmDesktop', {
  isDesktop: true,
  openExternal: (url) => ipcRenderer.invoke('farm:open-external', String(url || ''))
});
