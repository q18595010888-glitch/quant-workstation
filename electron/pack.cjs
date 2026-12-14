const fs = require('node:fs'),
  path = require('node:path'),
  { randomUUID, createHash } = require('node:crypto');
const { PassThrough } = require('node:stream'),
  { pipeline } = require('node:stream/promises');
const yazl = require('yazl'),
  yauzl = require('yauzl');
const market = '原始行情/market.jsonl',
  manifest = '数据完整性报告.json';
const names = [
  '策略配置.json',
  '账户权益.csv',
  '全部信号.csv',
  '逐笔成交.csv',
  '未成交订单.csv',
  '参数实验.csv',
  '市场状态.csv',
  '行情延迟.csv',
  '风控日志.csv',
  '资金费记录.csv',
  market,
];
const hash = () => createHash('sha256');
async function createPack(dir) {
  const id = randomUUID(),
    file = path.join(
      dir,
      'Quant-' +
        new Date(Date.now() + 28800000).toISOString().slice(0, 19).replace(/\D/g, '') +
        '-' +
        id.slice(0, 8) +
        '.zip',
    );
  const tmp = file + '.part',
    zip = new yazl.ZipFile(),
    raw = new PassThrough(),
    parts = names.map((name, i) => ({ name, bytes: 0, digest: hash(), path: tmp + '.' + i }));
  let failure,
    closed = false;
  const out = fs.createWriteStream(tmp, { flags: 'wx' });
  const done = pipeline(zip.outputStream, out).catch((e) => {
    failure = e;
    raw.destroy();
  });
  zip.on('error', (e) => zip.outputStream.destroy(e));
  zip.addReadStream(raw, market);
  async function clean() {
    for (const p of parts) if (p.bytes) await fs.promises.unlink(p.path).catch(() => {});
  }
  return {
    file,
    async write(entries) {
      if (closed || failure) throw failure || Error('任务已关闭');
      for (const [i, str] of Object.entries(entries)) {
        const p = parts[i];
        if (!p || !p.digest || typeof str !== 'string') throw Error('无效分块');
        if (!str) continue;
        const buf = Buffer.from(str);
        p.digest.update(buf);
        p.bytes += buf.length;
        if (p.name === market) {
          await new Promise((ok, bad) => raw.write(buf, (e) => (e ? bad(e) : ok())));
        } else await fs.promises.appendFile(p.path, buf);
      }
    },
    async finish(meta) {
      if (failure) throw failure;
      raw.end();
      for (const p of parts)
        if (p.name !== market) {
          if (!p.bytes) throw Error('缺少表格');
          zip.addFile(p.path, p.name);
        }
      const files = parts.map((p) => ({ name: p.name, bytes: p.bytes, sha256: p.digest.digest('hex') }));
      zip.addBuffer(Buffer.from(JSON.stringify({ ...meta, format: 1, files }, null, 2)), manifest);
      zip.end();
      await done;
      if (failure) throw failure;
      await fs.promises.rename(tmp, file);
      closed = true;
      await clean();
    },
    async abort() {
      if (closed) return;
      closed = true;
      raw.destroy();
      zip.outputStream.destroy();
      out.destroy();
      await done;
      await clean();
      await fs.promises.unlink(tmp).catch(() => {});
    },
  };
}
async function openPack(file) {
  const zip = await new Promise((ok, bad) =>
    yauzl.open(file, { lazyEntries: true, autoClose: false, strictFileNames: true }, (e, z) =>
      e ? bad(e) : ok(z),
    ),
  );
  const entries = new Map();
  const stream = (entry) => new Promise((ok, bad) => zip.openReadStream(entry, (e, s) => (e ? bad(e) : ok(s))));
  try {
    await new Promise((ok, bad) => {
      zip.on('error', bad);
      zip.once('end', ok);
      zip.on('entry', (e) => {
        const n = e.fileName;
        if (
          ![...names, manifest].includes(n) ||
          entries.has(n) ||
          e.isEncrypted() ||
          e.uncompressedSize > (n === manifest ? 1024 ** 2 : 128 * 1024 ** 3)
        )
          return bad(Error('文件重复、过大或非工作台导出包'));
        entries.set(n, e);
        zip.readEntry();
      });
      zip.readEntry();
    });
    if (entries.size !== names.length + 1) throw Error('数据包缺项');
    let json = '';
    for await (const b of await stream(entries.get(manifest))) json += b.toString('latin1');
    const m = JSON.parse(Buffer.from(json, 'latin1').toString());
    if (
      !Array.isArray(m.counts) ||
      m.counts.length !== 9 ||
      !m.counts.every((v) => Number.isSafeInteger(v) && v >= 0) ||
      ![m.first, m.last, m.samples, m.omitted].every(
        (v) => Number.isSafeInteger(v) && v >= 0 && v < 8640000000000000,
      )
    )
      throw Error('报告数据异常');
    if (m.format !== 1 || m.files?.length !== names.length || !Number.isSafeInteger(m.rows) || m.rows < 0)
      throw Error('不支持的报告格式');
    for (const n of names) {
      const ent = entries.get(n),
        part = m.files.find((p) => p.name === n),
        h = hash();
      if (!part || part.bytes !== ent.uncompressedSize) throw Error(n + ' 长度异常');
      let lines = 0;
      for await (const b of await stream(ent)) {
        h.update(b);
        if (n.endsWith('.csv') || n === market)
          for (let j = b.indexOf(10); j >= 0; j = b.indexOf(10, j + 1)) lines++;
      }
      if (
        (n === market && lines !== m.rows) ||
        (n.endsWith('.csv') && lines !== m.counts[names.indexOf(n) - 1] + 1)
      )
        throw Error(n + ' 条数异常');
      if (part.sha256 !== h.digest('hex')) throw Error(n + ' 校验不通过');
    }
    async function* read(start, end) {
      let carry = '',
        batch = [],
        count = 0;
      const h = hash();
      for await (const b of await stream(entries.get(market))) {
        h.update(b);
        const lines = (carry + b.toString('latin1')).split('\n');
        carry = lines.pop();
        if (carry.length > 65536) throw Error('异常行情行');
        for (const line of lines) {
          if (!line) continue;
          const r = JSON.parse(Buffer.from(line, 'latin1').toString());
          if (
            !Number.isSafeInteger(r.received) ||
            !Number.isSafeInteger(r.event) ||
            !/^[A-Z0-9_]{2,48}$/.test(r.symbol)
          )
            throw Error('行情格式错误');
          count++;
          if (r.received >= start && r.received < end) {
            batch.push(r);
            if (batch.length === 1500) {
              yield batch;
              batch = [];
            }
          }
        }
      }
      if (carry || count !== m.rows || h.digest('hex') !== m.files.find((p) => p.name === market).sha256)
        throw Error('行情条数或内容异常');
      if (batch.length) yield batch;
    }
    return { meta: m, read, close: () => zip.close() };
  } catch (e) {
    zip.close();
    throw e;
  }
}
module.exports = { createPack, openPack };
