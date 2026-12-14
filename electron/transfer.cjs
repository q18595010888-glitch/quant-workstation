const { createPack, openPack } = require('./pack.cjs'),
  fs = require('node:fs'),
  path = require('node:path'),
  { randomUUID } = require('node:crypto');
module.exports = ({ app, win, ipcMain, dialog, shell, source, active, send }) => {
  const config = path.join(app.getPath('userData'), 'transfer-v1.json');
  let prefs = {};
  try {
    prefs = JSON.parse(fs.readFileSync(config, 'utf8'));
  } catch {}
  const settings = () =>
    (prefs[source()] ??= {
      dir: path.join(app.getPath('documents'), 'QuantExports'),
      auto: false,
      hour: 1,
      cursor: 0,
    });
  const save = () => {
    fs.writeFileSync(config + '.tmp', JSON.stringify(prefs));
    fs.renameSync(config + '.tmp', config);
  };
  let job,
    notice = '',
    archive,
    iter,
    loading = false,
    progress = 0,
    nextAttempt = 0;
  const status = () => ({ ...settings(), notice, busy: !!job, progress });
  async function cancel() {
    const old = job;
    if (old) {
      job = null;
      notice = '导出已中止，增量起点未变';
      await old.pack?.abort();
    }
  }
  async function start(cmd) {
    if (job || !active()) throw Error('请先启动采集，并等待前一个任务完成');
    const cfg = settings(),
      inc = cmd.mode === 'increment',
      now = Date.now();
    const from = inc ? cfg.cursor : cmd.start,
      to = inc ? now : cmd.end;
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || from >= to || to > now + 1000)
      throw Error('请检查起止时间');
    const task = (job = { id: randomUUID(), cfg, inc });
    progress = 0;
    notice = '正在准备研究数据';
    try {
      await fs.promises.mkdir(cfg.dir, { recursive: true });
      const disk = await fs.promises.statfs(cfg.dir);
      if (disk.bavail * disk.bsize < 1024 ** 3) throw Error('导出盘可用空间低于 1 GiB');
      task.pack = await createPack(cfg.dir);
      if (job !== task || !active()) {
        await task.pack.abort();
        throw Error('采集已停止');
      }
      send({ action: 'package', id: task.id, from, to, inc, raw: inc || cmd.raw !== false });
    } catch (e) {
      await cancel();
      notice = e.message;
      throw e;
    }
  }
  ipcMain.handle('lab:pack', async (e, d) => {
    const j = job;
    if (!j || j.id !== d.id || e.sender !== active()) throw Error('导出已取消');
    try {
      if (d.error) throw Error(d.error);
      if (d.meta) {
        notice = '正在封装 ZIP';
        await j.pack.finish(d.meta);
        if (job !== j) return;
        if (j.inc) j.cfg.cursor = d.meta.end;
        j.cfg.last = j.pack.file;
        save();
        notice = '导出成功 · ' + path.basename(j.pack.file);
        job = null;
      } else {
        await j.pack.write(d.entries);
        progress += d.count || 0;
        notice = '正在写入行情 ' + progress + ' 条';
      }
    } catch (err) {
      await cancel();
      notice = '打包失败 · ' + err.message;
      nextAttempt = Date.now() + 300000;
      throw err;
    }
  });
  const timer = setInterval(() => {
    const s = settings(),
      now = Date.now(),
      offset = 28800000 - s.hour * 3600000,
      due = Math.floor((now + offset) / 86400000) * 86400000 - offset;
    if (active() && s.auto && !job && s.cursor < due && now >= nextAttempt) {
      nextAttempt = now + 300000;
      start({ mode: 'increment' }).catch((e) => (notice = e.message));
    }
  }, 30000);
  timer.unref();
  async function command(c) {
    const s = settings();
    if (c.action === 'pack:open') {
      await fs.promises.mkdir(s.dir, { recursive: true });
      await shell.openPath(s.dir);
    }
    if (c.action === 'pack:dir' && !job) {
      const r = await dialog.showOpenDialog(win, {
        title: '选择本机研究包目录',
        properties: ['openDirectory', 'createDirectory'],
      });
      if (!r.canceled && !job) {
        if (/^[/\\]{2}/.test(r.filePaths[0])) throw Error('请选择本机磁盘');
        s.dir = r.filePaths[0];
        save();
      }
    }
    if (c.action === 'pack:auto' && Number.isInteger(c.hour) && c.hour >= 0 && c.hour < 24) {
      s.hour = c.hour;
      s.auto = c.on === true;
      save();
    }
    if (c.action === 'pack:export') await start(c);
    if (c.action === 'pack:cancel') await cancel();
    if (c.action === 'pack:import') {
      if (loading) throw Error('正在核验');
      loading = true;
      try {
        const r = await dialog.showOpenDialog(win, {
          title: '选择工作台 ZIP，仅在本机读取',
          properties: ['openFile'],
          filters: [{ name: '研究包', extensions: ['zip'] }],
        });
        if (r.canceled) return null;
        archive?.close();
        archive = iter = null;
        archive = await openPack(r.filePaths[0]);
        return archive.meta;
      } finally {
        loading = false;
      }
    }
    if (c.action === 'pack:read') {
      if (!archive) throw Error('请重新导入');
      if (c.end) {
        if (!Number.isSafeInteger(c.end)) throw Error('时间无效');
        iter = archive.read(c.end - 600000, c.end);
      }
      return iter.next();
    }
    return status();
  }
  return { status, command, cancel };
};
