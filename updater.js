// 업데이트 파일(.upd): gzip(JSON { version, minElectron, files: { 경로: { data: base64, sha256 } } }), 설치본과 같은 파일은 data 생략
// 프로그램 본체(Electron)는 그대로 두고 앱 코드만 userData/app/<버전>에 풀어 쓴다.
const fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
const VER = /^\d+\.\d+\.\d+$/;
const cmp = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const versionOf = (dir) => { try { const v = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version; return VER.test(v) && fs.existsSync(path.join(dir, 'main.js')) ? v : null; } catch { return null; } };

function readPackage(file) {
  const p = JSON.parse(zlib.gunzipSync(fs.readFileSync(file), { maxOutputLength: 200e6 }).toString('utf8'));
  if (!VER.test(p.version) || !p.files?.['main.js'] || !p.files['package.json']) throw new Error('업데이트 파일 형식이 아님');
  if (p.minElectron && cmp(process.versions.electron, p.minElectron) < 0) throw new Error('이번 업데이트는 설치 파일로 다시 설치해야 함');
  return p;
}
// data가 없는 파일은 base(설치본)에서 해시를 확인하고 가져온다
function install(root, file, base) {
  const p = readPackage(file), dest = path.join(root, p.version), tmp = `${dest}.tmp`;
  fs.rmSync(tmp, { recursive: true, force: true });
  for (const [rel, f] of Object.entries(p.files)) {
    const out = path.resolve(tmp, rel);
    if (!out.startsWith(path.resolve(tmp) + path.sep)) throw new Error('잘못된 경로');
    let buf;
    if (typeof f.data === 'string') buf = Buffer.from(f.data, 'base64');
    else try { buf = fs.readFileSync(path.join(base, rel)); } catch { throw new Error('설치본에 필요한 파일이 없음. 설치 파일로 다시 설치해야 함'); }
    if (sha(buf) !== f.sha256) throw new Error('파일이 손상됨');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, buf);
  }
  if (versionOf(tmp) !== p.version) throw new Error('버전 정보가 맞지 않음');
  fs.rmSync(dest, { recursive: true, force: true });
  fs.renameSync(tmp, dest);
  return p.version;
}
// updates 폴더에 놓인 파일 처리. 실패한 파일은 .failed로 바꿔 반복 시도를 막는다
function installPending(root, inbox, base) {
  let got = null;
  if (!fs.existsSync(inbox)) return got;
  for (const n of fs.readdirSync(inbox).filter((x) => x.endsWith('.upd'))) {
    const f = path.join(inbox, n);
    try { const v = install(root, f, base); if (!got || cmp(v, got) > 0) got = v; fs.rmSync(f); } catch (e) { console.error('업데이트 실패:', n, e.message); try { fs.renameSync(f, `${f}.failed`); } catch { /* 복사 중이면 다음에 */ } }
  }
  return got;
}
function installed(root) {
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root).filter((v) => VER.test(v) && versionOf(path.join(root, v)) === v).sort(cmp).reverse();
}
module.exports = { cmp, install, installPending, installed, versionOf, sha };
