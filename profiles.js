// 독립 프로필과 시크릿 창. 각각 데이터 폴더가 다른 별도 프로세스라서 기록·쿠키·북마크·확장 데이터가 전혀 섞이지 않는다
const { app, shell } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const arg = (n) => app.commandLine.getSwitchValue(n);
const incognito = app.commandLine.hasSwitch('browser-incognito');
const id = arg('browser-profile') || null;
const home = arg('browser-home') || app.getPath('userData'); // 기본 프로필의 데이터 폴더
const listFile = path.join(home, 'profiles.json');
const dirOf = (pid) => path.join(home, 'profiles', pid);
const THEMES = ['ocean', 'violet', 'ember', 'rose', 'slate'];

function list() { try { return JSON.parse(fs.readFileSync(listFile, 'utf8')).filter((p) => /^[a-f0-9]{8}$/.test(p?.id)); } catch { return []; } }
const save = (l) => fs.writeFileSync(listFile, JSON.stringify(l));
const me = () => (id ? list().find((p) => p.id === id) || { id, name: '프로필', theme: 'violet' } : null);

// 설치본의 boot.js는 데이터 폴더마다 업데이트를 따로 찾으므로, 지금 쓰는 버전을 그 폴더에도 넣어 준다
function seed(dir, boot, code) {
  fs.mkdirSync(path.join(dir, 'app'), { recursive: true });
  if (code === boot.base) return;
  const dest = path.join(dir, 'app', boot.version);
  if (boot.up.versionOf(dest) === boot.version) return;
  fs.rmSync(`${dest}.tmp`, { recursive: true, force: true });
  fs.cpSync(code, `${dest}.tmp`, { recursive: true }); fs.rmSync(dest, { recursive: true, force: true }); fs.renameSync(`${dest}.tmp`, dest);
}
const argsFor = (pid) => [`--user-data-dir=${dirOf(pid)}`, `--browser-profile=${pid}`, `--browser-home=${home}`];
function start(args, boot) {
  const p = spawn(process.execPath, [...(app.isPackaged ? [] : [boot.base]), ...args], { detached: true, stdio: process.env.PSB_CHILD_LOG ? 'inherit' : 'ignore' });
  p.on('error', (e) => console.error('창 열기 실패:', e.message)); p.unref(); return p;
}
function open(pid, boot, code) { seed(dirOf(pid), boot, code); return start(argsFor(pid), boot); }
function openIncognito(boot, code, prefs) {
  const dir = path.join(home, 'incognito', `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`);
  seed(dir, boot, code);
  const { bookmarks, engine, showMarks, rail, status } = prefs;
  fs.writeFileSync(path.join(dir, 'prefs.json'), JSON.stringify({ bookmarks, engine, showMarks, rail, status }));
  return start([`--user-data-dir=${dir}`, '--browser-incognito', `--browser-home=${home}`], boot);
}
// 끝난 시크릿 창이 남긴 폴더 정리. 실행 중인 창은 pid 파일로 구분한다
function sweep() {
  const root = path.join(home, 'incognito');
  if (!fs.existsSync(root)) return;
  for (const n of fs.readdirSync(root)) {
    const d = path.join(root, n); let alive = false;
    try { process.kill(+fs.readFileSync(path.join(d, 'pid'), 'utf8'), 0); alive = true; } catch (e) { alive = e.code === 'ENOENT' ? Date.now() - +n.split('-')[0] < 60000 : e.code === 'EPERM'; }
    if (!alive) try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 다음에 */ }
  }
}
function create(name) { const l = list(), p = { id: crypto.randomBytes(4).toString('hex'), name: name.trim().slice(0, 40), theme: THEMES[(l.length + 1) % THEMES.length] }; save([...l, p]); return p; }
function update(pid, patch) { save(list().map((p) => (p.id === pid ? { ...p, ...patch } : p))); }
function remove(pid) {
  const d = dirOf(pid);
  // 열려 있으면 Windows에서는 이름 바꾸기가 실패한다. 다른 OS를 위해 잠금 파일도 본다
  if (running(pid)) throw new Error('그 프로필 창을 먼저 닫아줘');
  if (fs.existsSync(d)) { const t = `${d}.deleted`; fs.renameSync(d, t); fs.rmSync(t, { recursive: true, force: true }); }
  save(list().filter((p) => p.id !== pid));
}
function running(pid) { try { process.kill(+fs.readFileSync(path.join(dirOf(pid), 'pid'), 'utf8'), 0); return true; } catch (e) { return e.code === 'EPERM'; } }
function shortcut(p, icon) {
  if (process.platform !== 'win32') return false;
  const q = (s) => (/\s/.test(s) ? `"${s}"` : s);
  return shell.writeShortcutLink(path.join(app.getPath('desktop'), `Browser ${p.name.replace(/[\\/:*?"<>|]/g, ' ').trim()}.lnk`), { target: process.execPath, args: argsFor(p.id).map(q).join(' '), icon: icon || process.execPath, iconIndex: 0, appUserModelId: `Browser.nayent.${p.id}` });
}
const mark = () => { try { fs.writeFileSync(path.join(app.getPath('userData'), 'pid'), String(process.pid)); } catch { /* 표시용 */ } };
// 시크릿 창은 pid를 남겨 둬야 바로 '끝난 창'으로 판정돼 지워진다
const unmark = () => { if (incognito) return; try { fs.rmSync(path.join(app.getPath('userData'), 'pid'), { force: true }); } catch { /* 표시용 */ } };
module.exports = { incognito, id, home, THEMES, list, me, open, openIncognito, sweep, create, update, remove, shortcut, mark, unmark, dirOf };
