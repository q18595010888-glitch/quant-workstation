const { app, BrowserWindow, ipcMain, session, net } = require('electron');
const path = require('path');
const fs = require('fs');
const { allowedMarketUrl } = require('./allowlist.cjs');

const isDev = !app.isPackaged;

function statePath() {
  return path.join(app.getPath('userData'), 'paper-state.json');
}
function createWindow() {
  const win = new BrowserWindow({
    width: 1600,
    height: 1000,
    minWidth: 1280,
    minHeight: 800,
    frame: false,
    backgroundColor: '#0a0c10',
    title: '量化工作台',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  if (isDev) win.loadURL('http://127.0.0.1:5173');
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  return win;
}

app.whenReady().then(() => {
  ipcMain.on('win:min', (e) => BrowserWindow.fromWebContents(e.sender)?.minimize());
  ipcMain.on('win:max', (e) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (!w) return;
    if (w.isMaximized()) w.unmaximize();
    else w.maximize();
  });
  ipcMain.on('win:close', (e) => BrowserWindow.fromWebContents(e.sender)?.close());
  ipcMain.on('state:load-sync', (e) => {
    try {
      e.returnValue = fs.readFileSync(statePath(), 'utf8');
    } catch {
      e.returnValue = null;
    }
  });
  ipcMain.on('state:save', (_e, json) => {
    if (typeof json !== 'string' || json.length > 5_000_000) return;
    fs.mkdirSync(path.dirname(statePath()), { recursive: true });
    fs.writeFileSync(statePath(), json);
  });
  ipcMain.handle('net:proxy', async (_e, proxy) => {
    try {
      if (proxy && typeof proxy === 'string') await session.defaultSession.setProxy({ proxyRules: proxy });
      else await session.defaultSession.setProxy({ mode: 'direct' });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : '代理设置失败' };
    }
  });
  ipcMain.handle('net:fetch', async (_e, url) => {
    if (!allowedMarketUrl(url)) return { ok: false, status: 0, body: 'blocked' };
    try {
      const res = await net.fetch(url, { method: 'GET', redirect: 'error', credentials: 'omit' });
      const body = await res.text();
      return { ok: res.ok, status: res.status, body: body.slice(0, 6_000_000) };
    } catch (err) {
      return { ok: false, status: 0, body: err instanceof Error ? err.message : 'fetch failed' };
    }
  });
  ipcMain.handle('app:paths', () => ({
    userData: app.getPath('userData'),
  }));
  createWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
