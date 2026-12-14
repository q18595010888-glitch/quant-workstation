const { app, BrowserWindow, dialog, ipcMain, session, Tray, Menu, shell } = require('electron');
const fs = require('fs');
const path = require('path');

function research(win, offline, dev) {
  const cfgPath = path.join(app.getPath('userData'), 'research.json');
  let dir = path.join(app.getPath('userData'), 'ResearchData');
  const transport = require('./transfer.cjs')({
    app,
    win,
    ipcMain,
    dialog,
    shell,
    source: () => dir,
    active: () => ready && !stopping && engine?.webContents,
    send: (arg) => send(arg),
  });
  let resume = false;
  try {
    const config = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (path.isAbsolute(config.dir)) dir = config.dir;
    resume = !!config.resume;
  } catch {}
  const persist = () => fs.writeFileSync(cfgPath, JSON.stringify({ dir, resume }));
  let cached = null,
    reportedAt = 0;
  const positionFile = () => path.join(dir, 'paper-open-positions-v1.json');
  function remember() {
    if (!latest?.suite) return;
    cached = {
      now: latest.now,
      trials: latest.trials.map((t) => t.positions),
      accounts: latest.suite.accounts.map((a) => ({ revision: a.revision, positions: a.positions })),
    };
  }
  function savePositions() {
    remember();
    if (cached)
      try {
        fs.writeFileSync(positionFile() + '.tmp', JSON.stringify(cached));
        fs.renameSync(positionFile() + '.tmp', positionFile());
      } catch {}
  }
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
  const os = require('os');
  let cpu = 0,
    crashes = 0;
  const cpuTime = () =>
    os
      .cpus()
      .reduce((a, c) => [a[0] + c.times.idle, a[1] + Object.values(c.times).reduce((x, y) => x + y, 0)], [0, 0]);
  let previous = cpuTime();
  const meter = setInterval(() => {
    const current = cpuTime(),
      total = current[1] - previous[1];
    if (total > 0) cpu = Math.max(0, Math.round(100 * (1 - (current[0] - previous[0]) / total)));
    previous = current;
  }, 3000);
  meter.unref();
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
  async function shutdown() {
    if (!engine) return Promise.resolve();
    if (stopping) return stopping;
    const child = engine;
    void transport.cancel();
    stopping = new Promise((resolve) => {
      const timer = setTimeout(resolve, 5000);
      reply = () => {
        clearTimeout(timer);
        resolve();
      };
      if (!ready) reply();
      else send({ action: 'stop' });
    }).finally(() => {
      savePositions();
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
          savePositions();
          void transport.cancel();
          problem = '后台引擎已退出，请检查磁盘后重启采集';
          if (!stopping && !exiting && ++crashes <= 3) {
            const attempt = crashes;
            setTimeout(() => {
              if (attempt === crashes && !exiting && !engine && !win.isDestroyed()) void start();
            }, 5000);
          }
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
    else {
      latest = data;
      reportedAt = Date.now();
    }
  });
  ipcMain.on('lab:settings', (e, data) => {
    if (e.sender !== win.webContents) return;
    settings = data;
    send({ settings });
  });
  let startup = app.getLoginItemSettings().openAtLogin;
  const state = () => ({
    dir,
    active: !!engine,
    ready,
    problem,
    data: latest,
    transfer: transport.status(),
    resume,
    startup,
    machine: {
      cpu,
      crashes,
      free: os.freemem(),
      total: os.totalmem(),
      seconds: Math.floor(process.uptime()),
      cores: os.cpus().length,
    },
  });
  ipcMain.handle('lab:command', async (e, cmd) => {
    if (e.sender !== win.webContents) throw Error('无效窗口');
    const action = cmd.action;
    if (action === 'positions') {
      remember();
      if (!cached) {
        try {
          cached = JSON.parse(fs.readFileSync(positionFile(), 'utf8'));
        } catch {}
      }
      return {
        snapshot: cached,
        current: Date.now() - reportedAt < 3000 && !!latest && ready && !latest.fault && !!latest.calibrated,
        quotes: latest?.quotes?.filter((q) => q.venue === 0) ?? [],
      };
    }
    if (action?.startsWith('pack:')) return transport.command(cmd);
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
        cached = null;
        dir = path.join(selected.filePaths[0], 'QuantResearchData',app.getVersion());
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
    if (
      action === 'suite' &&
      ready &&
      ['start', 'pause', 'save', 'reset', 'flatten', 'review', 'approve', 'grid', 'auto', 'cap'].includes(cmd.op)
    ) {
      if (!Number.isInteger(cmd.index) || cmd.index < 0 || cmd.index > 9) throw Error('账户无效');
      if (cmd.end && (!Number.isSafeInteger(cmd.end) || cmd.end < 0 || cmd.end > Date.now()))
        throw Error('截止时间无效');
      send(cmd);
    }
    if (action === 'localReview') {
      if (offline || !latest || typeof cmd.model !== 'string' || !/^[a-zA-Z0-9._:/-]{1,80}$/.test(cmd.model))
        throw Error('请填写本机 Ollama 已安装的模型名');
      const summary = latest.suite.accounts.map((a, i) => ({
        id: i + 1,
        signals: a.signals,
        closed: a.deals.length,
        net: a.deals.reduce((s, p) => s + p.net, 0),
        fees: a.deals.reduce((s, p) => s + p.fee, 0),
      }));
      const response = await fetch('http://127.0.0.1:11434/api/generate', {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: cmd.model,
          stream: false,
          prompt:
            '用中文复盘独立模拟账户的近期平仓统计。净值已含已知费用。仅提数据质量问题和待验证假设，不写交易指令，不承诺盈利，样本不足时说明。' +
            JSON.stringify(summary),
        }),
        signal: AbortSignal.timeout(90000),
      });
      if (!response.ok) throw Error('本地模型返回 ' + response.status);
      return { text: String((await response.json()).response || '没有文本').slice(0, 10000) };
    }
    if (action === 'diagnose' && ready) send({ action });
    if (action === 'analyze' && ready && Number.isSafeInteger(cmd.end) && cmd.end >= 0 && cmd.end <= Date.now())
      send({ action, end: cmd.end });
    if (action === 'trial' && ready && [0, 1].includes(cmd.index))
      send({ action, index: cmd.index, on: cmd.on === true });
    if (
      ready &&
      ((action === 'replay' && Number.isSafeInteger(cmd.start) && /^[A-Z0-9]{2,30}$/.test(cmd.symbol)) ||
        (action === 'logs' && (!cmd.after || /^log:[0-9]+:[0-9a-f-]+$/.test(cmd.after))))
    ) {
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
        send({ action, start: cmd.start, symbol: cmd.symbol, after: cmd.after, id });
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
