import { packager } from '@electron/packager';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
const version = JSON.parse(readFileSync('node_modules/electron/package.json', 'utf8')).version;
mkdirSync('release', { recursive: true });
const stage = mkdtempSync(resolve('release', 'stage-'));
for (const dir of ['dist', 'electron']) cpSync(dir, resolve(stage, dir), { recursive: true });
const {buildSync}=await import('esbuild');
buildSync({entryPoints:['electron/pack.cjs'],platform:'node',bundle:true,outfile:resolve(stage,'electron/pack.cjs')});
for(const lib of ['yazl','yauzl','buffer-crc32','pend']){
 const lic=readdirSync('node_modules/'+lib).find(x=>/^licen[cs]e/i.test(x))
 if(lic)cpSync('node_modules/'+lib+'/'+lic,resolve(stage,'electron',lib+'-LICENSE.txt'))
}
writeFileSync(resolve(stage, 'package.json'), JSON.stringify({
  name: 'quant-workstation-paper', productName: 'QuantWorkstationPaper',
  version: manifest.version, main: manifest.main
}));
const electronZipDir = process.env.ELECTRON_ZIP_DIR;
if (electronZipDir) {
  const name = 'electron-v' + version + '-win32-x64.zip';
  const hashes = JSON.parse(readFileSync('node_modules/electron/checksums.json', 'utf8'));
  const hash = createHash('sha256').update(readFileSync(resolve(electronZipDir, name))).digest('hex');
  if (hash !== hashes[name]) throw Error('Electron checksum mismatch');
}
const [output] = await packager({
  dir: stage, out: resolve('release'), platform: 'win32', arch: 'x64', asar: true,
  electronVersion: version, electronZipDir, name: 'QuantWorkstationPaper', overwrite: true, prune: false
});
// Generate exact uninstall paths. Never delete an installation directory recursively.
const lines = [];
function collect(dir) {
  for (const item of readdirSync(resolve(output, dir), { withFileTypes: true })) {
    const rel = dir + item.name;
    if (item.isDirectory()) {
      collect(rel + '\\');
      lines.push('RMDir "$INSTDIR\\' + rel + '"');
    } else lines.push('Delete "$INSTDIR\\' + rel + '"');
  }
}
collect('');
writeFileSync('release/uninstall.nsh', lines.join('\r\n'));
if (!process.argv.includes('--app-only')) {
  execFileSync(process.env.MAKENSIS || 'makensis.exe', ['/V2', '/INPUTCHARSET', 'UTF8', 'build/installer.nsi'], { stdio: 'inherit' });
}
