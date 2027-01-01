// 실제 창을 띄워 기능을 조작해 보는 테스트. node test/run.js
const { spawn, spawnSync } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const root = path.join(__dirname, '..'), electron = require('electron');
function once(name, tmp) {
  return new Promise((done) => {
    const env = { ...process.env, PSB_TEST: path.join(__dirname, `${name}.js`), PSB_TMP: tmp }; delete env.NODE_OPTIONS;
    const p = spawn(electron, ['.', '--force-prefers-no-reduced-motion', `--user-data-dir=${path.join(tmp, 'profile')}`], { cwd: root, env }); let out = '';
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
    const t = setTimeout(() => p.kill(), 120000);
    p.on('close', () => { clearTimeout(t); const ok = /T> 실패 0/.test(out) && !/T> FAIL/.test(out); console.log(`${ok ? '통과' : '실패'}: ${name}`); console.log(ok ? `  ${process.env.SHOW ? out.split('\n').filter((l) => l.startsWith('T>')).join('\n') : ''}${(out.match(/T> ok/g) || []).length}개 확인` : out.slice(-6000)); done(ok); });
  });
}
(async () => {
  if (process.argv[2]) process.exit(await once(process.argv[2], fs.mkdtempSync(path.join(os.tmpdir(), 'browser-test-'))) ? 0 : 1);
  let ok = true;
  const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'browser-test-'));
  // 느린 CI에서 시간이 어긋날 수 있어 한 번은 다시 해 본다. 두 번 다 실패해야 실패
  const twice = async (n) => (await once(n, dir())) || once(n, dir());
  ok = await twice('features') && ok;
  const e = dir(); ok = await once('edge', e) && ok; ok = await once('edge', e) && ok; // 두 번째는 재시작 후 복원 확인
  for (const mode of ['1', 'restart']) { process.env.PSB_FRESH = mode; const f = dir(); ok = await once('edge', f) && ok; ok = await once('edge', f) && ok; } // 탭 초기화 / 업데이트 재시작 때는 복원
  delete process.env.PSB_FRESH;
  for (const n of ['panes', 'windows', 'ext']) ok = await twice(n) && ok;
  const s = dir(), src = path.join(s, 'src'), feed = path.join(s, 'feed');
  for (const f of ['good', 'bad', 'old', 'major']) fs.mkdirSync(path.join(feed, f), { recursive: true });
  for (const f of fs.readdirSync(root)) if (!['node_modules', '.git', 'dist'].includes(f)) fs.cpSync(path.join(root, f), path.join(src, f), { recursive: true });
  const pkg = JSON.parse(fs.readFileSync(path.join(src, 'package.json'))), now = pkg.version; pkg.version = '0.99.0';
  fs.writeFileSync(path.join(src, 'package.json'), JSON.stringify(pkg));
  const upd = path.join(feed, 'good', 'Browser-update.upd');
  spawnSync(process.execPath, [path.join(src, 'tools', 'make-update.js'), upd], { stdio: 'inherit' });
  fs.copyFileSync(path.join(feed, 'good', 'latest.json'), path.join(feed, 'bad', 'latest.json'));
  fs.writeFileSync(path.join(feed, 'bad', 'Browser-update.upd'), fs.readFileSync(upd).subarray(0, 3000));
  fs.writeFileSync(path.join(feed, 'old', 'latest.json'), JSON.stringify({ version: now, minElectron: '45.0.0' }));
  fs.writeFileSync(path.join(feed, 'major', 'latest.json'), JSON.stringify({ version: '1.0.0', minElectron: '99.0.0' }));
  ok = await once('side', s) && ok;
  process.exit(ok ? 0 : 1);
})();
