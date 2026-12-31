// 설치본과 받은 업데이트 중 가장 새 버전을 실행한다. 창을 띄우지 못한 버전은 다음 실행부터 건너뛴다.
const { app } = require('electron');
const fs = require('fs'), path = require('path');
const up = require('./updater');
{
  const now = path.join(app.getPath('appData'), 'Browser-nayent'), old = path.join(app.getPath('appData'), 'PS Browser');
  if (!app.commandLine.hasSwitch('user-data-dir')) {
    let dir = now;
    // 0.1에서 쓰던 프로필을 이어받는다
    try { if (!fs.existsSync(now) && fs.existsSync(old)) fs.renameSync(old, now); } catch { dir = old; }
    app.setPath('userData', dir);
  }
}
if (!app.requestSingleInstanceLock()) app.exit();
else {
  const data = app.getPath('userData'), root = path.join(data, 'app'), inbox = path.join(data, 'updates'), trying = path.join(root, 'trying'), badFile = path.join(root, 'bad.json');
  fs.mkdirSync(root, { recursive: true }); fs.mkdirSync(inbox, { recursive: true });
  let bad = [];
  try { bad = JSON.parse(fs.readFileSync(badFile, 'utf8')); } catch { /* 없음 */ }
  const markBad = (v) => { bad = [...new Set([...bad, v])]; fs.writeFileSync(badFile, JSON.stringify(bad)); };
  // 켜는 도중 PC가 꺼지는 경우도 있으니 연속 두 번 실패해야 고장으로 본다
  let last = null;
  try { last = JSON.parse(fs.readFileSync(trying, 'utf8')); if (last.n >= 2) { markBad(last.v); fs.rmSync(trying, { force: true }); last = null; } } catch { /* 지난 실행 정상 */ }
  // 같은 버전을 다시 넣으면 재시도로 본다
  const fresh = up.installPending(root, inbox, __dirname);
  if (fresh && bad.includes(fresh)) { bad = bad.filter((v) => v !== fresh); fs.writeFileSync(badFile, JSON.stringify(bad)); }
  const base = up.versionOf(__dirname), list = up.installed(root);
  const pick = list.find((v) => up.cmp(v, base) > 0 && !bad.includes(v));
  for (const v of list) if (v !== pick && (up.cmp(v, base) <= 0 || v !== list.find((x) => x !== pick && !bad.includes(x)))) fs.rmSync(path.join(root, v), { recursive: true, force: true });
  global.browserBoot = { version: pick || base, root, inbox, up, base: __dirname, ok: () => fs.rmSync(trying, { force: true }) };
  if (!pick) require('./main.js');
  else {
    fs.writeFileSync(trying, JSON.stringify({ v: pick, n: last?.v === pick ? last.n + 1 : 1 }));
    try { require(path.join(root, pick, 'main.js')); }
    catch (e) { console.error('업데이트 실행 실패, 이전 버전으로 복귀:', e); markBad(pick); fs.rmSync(trying, { force: true }); app.relaunch(); app.exit(); }
  }
}
