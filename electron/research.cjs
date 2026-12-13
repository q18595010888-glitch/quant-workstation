const { app, BrowserWindow, dialog, ipcMain, session, Tray, Menu, shell } = require('electron');
const fs = require('fs');
const path = require('path');

function research(win, offline, dev) {
  const cfgPath = path.join(app.getPath('userData'), 'research.json');
  let dir = path.join(app.getPath('userData'), 'ResearchData');
  let resume = false;
  try {
    const config = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (path.isAbsolute(config.dir)) dir = config.dir;
    resume = !!config.resume;
  } catch {}
  const persist = () => fs.writeFileSync(cfgPath, JSON.stringify({ dir, resume }));
  let engine = null,
    tray = null,
    latest = null,
    ready = false,
    settings = null,
    problem = '',
    sessionRules = { mode: 'system' };
  let busy = false,
    exiting = false,
    stopping = null,
    reply;
  const reads = new Map();
  const send = (arg) => {
    if (ready && engine && !engine.isDestroyed()) engine.webContents.send('lab:control', arg);
  };
  function show() {
    if (!win.isDestroyed()) {
      win.show();
      win.restore();
      win.focus();
    }
  }
  app.on('second-instance', show);
  function shutdown() {
    if (!engine) return Promise.resolve();
    if (stopping) return stopping;
    const child = engine;
    stopping = new Promise((resolve) => {
      const timer = setTimeout(resolve, 5000);
      reply = () => {
        clearTimeout(timer);
        resolve();
      };
      if (!ready) reply();
      else send({ action: 'stop' });
    }).finally(() => {
      if (!child.isDestroyed()) child.destroy();
      ready = false;
      engine = null;
      latest = null;
      stopping = null;
    });
    return stopping;
  }
  async function start() {
    if (engine || busy || stopping) return;
    busy = true;
    problem = '';
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.accessSync(dir, fs.constants.W_OK);
      const ses = session.fromPath(dir, { cache: false });
      if (offline)
        ses.webRequest.onBeforeRequest(
          { urls: ['https://*/*', 'http://*/*', 'wss://*/*', 'ws://*/*'] },
          (_d, cb) => cb({ cancel: true }),
        );
      else await ses.setProxy(sessionRules);
      const child = new BrowserWindow({
        show: false,
        webPreferences: {
          session: ses,
          backgroundThrottling: false,
          preload: path.join(__dirname, 'research-preload.cjs'),
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
        },
      });
      engine = child;
      child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      child.webContents.on('render-process-gone', () => {
        if (engine === child) {
          problem = '后台引擎已退出，请检查磁盘后重启采集';
          ready = false;
          child.destroy();
          engine = null;
          latest = null;
        }
      });
      if (dev) await child.loadURL('http://127.0.0.1:5173/research.html');
      else await child.loadFile(path.join(__dirname, '..', 'dist', 'research.html'));
      if (!ready)
        setTimeout(() => {
          if (child === engine && !ready) problem = '引擎未就绪，请停止后重试';
        }, 15000);
    } catch (e) {
      problem = e.message;
      if (engine) engine.destroy();
      engine = null;
    } finally {
      busy = false;
    }
  }
  ipcMain.handle('lab:disk', async (e) => {
    if (engine?.webContents !== e.sender) return 0;
    const disk = await fs.promises.statfs(dir);
    return disk.bavail * disk.bsize;
  });
  ipcMain.on('lab:data', (e, data) => {
    if (engine?.webContents !== e.sender) return;
    if (data.done) reply?.();
    else if (data.ready) {
      ready = true;
      send({ settings });
    } else if (data.replay) {
      reads.get(data.id)?.(data);
      reads.delete(data.id);
    } else if (data.error) problem = data.error;
    else latest = data;
  });
  ipcMain.on('lab:settings', (e, data) => {
    if (e.sender !== win.webContents) return;
    settings = data;
    send({ settings });
  });
  let startup = app.getLoginItemSettings().openAtLogin;
  const state = () => ({ dir, active: !!engine, ready, problem, data: latest, resume, startup });
  ipcMain.handle('lab:command', async (e, cmd) => {
    if (e.sender !== win.webContents) throw Error('无效窗口');
    const action = cmd.action;
    if (action === 'start') await start();
    if (action === 'stop') {
      resume = false;
      persist();
      await shutdown();
    }
    if (action === 'folder' && !engine && !busy) {
      const selected = await dialog.showOpenDialog(win, {
        title: '选择存放行情数据的父目录',
        properties: ['openDirectory', 'createDirectory'],
      });
      if (!selected.canceled && !engine && !busy) {
        dir = path.join(selected.filePaths[0], 'QuantResearchData');
        persist();
        problem = '';
      }
    }
    if (action === 'open' && fs.existsSync(dir)) await shell.openPath(dir);
    if (action === 'resume') {
      resume = !!cmd.on;
      persist();
    }
    if (action === 'startup' && app.isPackaged && !offline) {
      app.setLoginItemSettings({ openAtLogin: !!cmd.on });
      startup = app.getLoginItemSettings().openAtLogin;
    }
    if (action === 'diagnose' && ready) send({ action });
    if (action === 'analyze' && ready && Number.isSafeInteger(cmd.end) && cmd.end >= 0 && cmd.end <= Date.now())
      send({ action, end: cmd.end });
    if (action === 'trial' && ready && [0, 1].includes(cmd.index))
      send({ action, index: cmd.index, on: cmd.on === true });
    if (action === 'replay' && ready && Number.isSafeInteger(cmd.start) && /^[A-Z0-9]{2,30}$/.test(cmd.symbol)) {
      const id = require('crypto').randomUUID();
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          reads.delete(id);
          resolve({ error: '回放超时' });
        }, 12000);
        reads.set(id, (r) => {
          clearTimeout(timer);
          resolve(r);
        });
        send({ action, start: cmd.start, symbol: cmd.symbol, id });
      });
    }
    if (action === 'tray') {
      if (!tray) throw Error('系统托盘不可用，请最小化窗口');
      win.hide();
    }
    return state();
  });
  app
    .getFileIcon(process.execPath)
    .then((icon) => {
      tray = new Tray(icon);
      tray.setToolTip('量化工作台 · 仅模拟');
      tray.setContextMenu(
        Menu.buildFromTemplate([
          { label: '显示工作台', click: show },
          { label: '退出并停止后台', click: () => app.quit() },
        ]),
      );
      tray.on('double-click', show);
    })
    .catch(() => {});
  win.on('close', (e) => {
    if (!engine || exiting) return;
    e.preventDefault();
    void shutdown().then(() => {
      exiting = true;
      win.close();
    });
  });
  app.on('before-quit', (e) => {
    if (!engine || exiting) return;
    e.preventDefault();
    void shutdown().then(() => {
      exiting = true;
      app.quit();
    });
  });
  return async (rules) => {
    sessionRules = rules;
    if (engine) {
      await engine.webContents.session.setProxy(rules);
      send({ action: 'reconnect' });
    } else if (resume && !offline) void start();
  };
}
module.exports = research;
