'use strict';
const { app, BrowserWindow, Menu, shell, ipcMain } = require('electron');
const path = require('path');
const { listen } = require('./server');

const WWW = app.isPackaged ? path.join(process.resourcesPath, 'www') : path.join(__dirname, '..', 'www');
let win = null;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

  ipcMain.handle('farm:open-external', (_event, url) => {
    // Only GitHub release downloads may be opened from the web page.
    if (!/^https:\/\/(github\.com|objects\.githubusercontent\.com|release-assets\.githubusercontent\.com)\//.test(url)) return false;
    return shell.openExternal(url).then(() => true);
  });

  app.on('web-contents-created', (_e, contents) => contents.on('context-menu', (_ev, p) => { if (p.isEditable) Menu.buildFromTemplate([{ role: 'cut', label: 'قص' }, { role: 'copy', label: 'نسخ' }, { role: 'paste', label: 'لصق' }, { role: 'selectAll', label: 'تحديد الكل' }]).popup(); }));
  ipcMain.on('farm:refocus', () => { if (win && win.isFocused()) { win.blur(); win.focus(); win.webContents.focus(); } });

  app.whenReady().then(async () => {
    const { port } = await listen(WWW);
    Menu.setApplicationMenu(null);
    win = new BrowserWindow({
      width: 1280, height: 800, minWidth: 420, minHeight: 600,
      title: 'FARM MANAGER DZ', autoHideMenuBar: true, backgroundColor: '#f1f7f3',
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
    });
    // Print / export windows are opened by the app with an empty URL: allow those, send real links to the browser.
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (!url || url === 'about:blank') return { action: 'allow' };
      if (/^https?:\/\//.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    win.webContents.on('will-navigate', (event, url) => {
      if (!url.startsWith('http://localhost:' + port + '/')) { event.preventDefault(); if (/^https:\/\//.test(url)) shell.openExternal(url); }
    });
    win.on('closed', () => { win = null; });
    win.loadURL('http://localhost:' + port + '/index.html');
  });

  app.on('window-all-closed', () => app.quit());
}
