const { app, BrowserWindow, ipcMain, session, net } = require('electron');
const path = require('path');
const fs = require('fs');
const { allowedMarketUrl } = require('./allowlist.cjs');

const isDev = !app.isPackaged;
const offline = app.commandLine.hasSwitch('paper-offline');
if (offline) {
  app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND');
  app.commandLine.appendSwitch('no-proxy-server');
}
const profile=path.join(app.getPath('userData'),'versions',app.getVersion());
fs.mkdirSync(profile,{recursive:true});
app.setPath('userData',profile);
app.setPath('sessionData',profile);
if (!app.requestSingleInstanceLock()) app.quit();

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
      backgroundThrottling: false,
    },
  });
  if (isDev) win.loadURL('http://127.0.0.1:5173');
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  return win;
}

app.whenReady().then(() => {
  if (offline) session.defaultSession.webRequest.onBeforeRequest(
    { urls: ['https://*/*', 'http://*/*', 'wss://*/*', 'ws://*/*'] },
    (_details, callback) => callback({ cancel: true })
  );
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
    const tmp = statePath() + '.tmp';
    fs.writeFileSync(tmp, json);
    fs.renameSync(tmp, statePath());
  });
  ipcMain.handle('net:proxy', async (_e, proxy) => {
    try {
      if (offline) return { ok: true, route: '离线测试' };
      if (typeof proxy !== 'string') throw Error('代理格式无效');
      const ses = session.defaultSession;
      let rules = {mode: 'system'};
      if (proxy) {
        const url = new URL(proxy);
        if (!['http:', 'https:', 'socks5:'].includes(url.protocol) || url.username || url.password ||
            url.search || url.hash || (url.pathname && url.pathname !== '/')) throw Error('请填写不带账号密码的代理地址');
        rules = { mode: 'fixed_servers', proxyRules: url.protocol + '//' + url.host };
      }
      await ses.setProxy(rules);
      await research(rules);
      const route = await ses.resolveProxy('wss://fstream.binance.com/public/stream');
      return { ok: true, route: (proxy ? '手动' : '系统') + (route.startsWith('DIRECT') ? '直连或 VPN 隧道' : '代理') };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : '代理设置失败' };
    }
  });
  ipcMain.handle('net:fetch', async (_e, url) => {
    if (offline || !allowedMarketUrl(url)) return { ok: false, status: 0, body: 'blocked' };
    try {
      const res = await net.fetch(url, { method: 'GET', redirect: 'error', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(8000) });
      const body = await res.text();
      return { ok: res.ok, status: res.status, body: body.slice(0, 6_000_000) };
    } catch (err) {
      return { ok: false, status: 0, body: err instanceof Error ? err.message : 'fetch failed' };
    }
  });
  ipcMain.handle('app:paths', () => ({
    userData: app.getPath('userData'),
  }));
  const research = require('./research.cjs')(createWindow(), offline, isDev);
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
