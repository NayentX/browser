// 크롬 웹 스토어 확장 받기: CRX3 서명 확인 → 압축 풀기 → manifest에 key를 넣어 스토어와 같은 ID 유지
const fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
const ID = /^[a-p]{32}$/;
// 스토어 주소나 ID에서 확장 ID 찾기
function idFrom(s) {
  const t = String(s).trim(); if (ID.test(t)) return t;
  try { const u = new URL(t); if (!['chromewebstore.google.com', 'chrome.google.com'].includes(u.hostname)) return null; return u.pathname.split('/').find((x) => ID.test(x)) || null; } catch { return null; }
}
const idOfKey = (der) => [...crypto.createHash('sha256').update(der).digest().subarray(0, 16)].map((b) => String.fromCharCode(97 + (b >> 4), 97 + (b & 15))).join('');
// 필요한 만큼만 읽는 protobuf 파서: { 필드 번호: [Buffer] }
function proto(buf) {
  const out = {}; let p = 0;
  const num = () => { let v = 0, m = 1, b; do { if (p >= buf.length || m > 2 ** 49) throw new Error('CRX 머리글이 깨짐'); b = buf[p++]; v += (b & 127) * m; m *= 128; } while (b & 128); return v; };
  while (p < buf.length) {
    const t = num(), f = Math.floor(t / 8), w = t % 8;
    if (w === 2) { const n = num(); if (p + n > buf.length) throw new Error('CRX 머리글이 깨짐'); (out[f] ||= []).push(buf.subarray(p, p + n)); p += n; } else if (w === 0) num(); else if (w === 1) p += 8; else if (w === 5) p += 4; else throw new Error('CRX 머리글이 깨짐');
  }
  return out;
}
function openCrx(buf, want) {
  if (buf.length < 12 || buf.toString('latin1', 0, 4) !== 'Cr24' || buf.readUInt32LE(4) !== 3) throw new Error('확장 파일 형식이 아님');
  const n = buf.readUInt32LE(8); if (12 + n > buf.length) throw new Error('확장 파일이 잘림');
  const head = proto(buf.subarray(12, 12 + n)), zip = buf.subarray(12 + n), signed = head[10000]?.[0];
  if (!signed) throw new Error('서명이 없음');
  const raw = proto(signed)[1]?.[0]; if (raw?.length !== 16) throw new Error('확장 ID가 없음');
  const id = [...raw].map((b) => String.fromCharCode(97 + (b >> 4), 97 + (b & 15))).join('');
  if (want && id !== want) throw new Error('요청한 확장이 아님');
  const len = Buffer.alloc(4); len.writeUInt32LE(signed.length);
  const body = Buffer.concat([Buffer.from('CRX3 SignedData\0'), len, signed, zip]);
  // 확장 주인의 키로 된 서명이 반드시 맞아야 한다
  for (const [list, ec] of [[head[2], false], [head[3], true]]) for (const b of list || []) {
    const { 1: [key] = [], 2: [sig] = [] } = proto(b); if (!key || !sig || idOfKey(key) !== id) continue;
    if (crypto.verify('sha256', body, { key, format: 'der', type: 'spki', ...(ec && { dsaEncoding: 'der' }) }, sig)) return { id, key: Buffer.from(key).toString('base64'), zip };
    throw new Error('서명이 맞지 않음');
  }
  throw new Error('서명을 확인할 수 없음');
}
function unzip(buf, dest, limit = 300e6) {
  let e = buf.length - 22; while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('압축 파일이 깨짐');
  const root = path.resolve(dest); let p = buf.readUInt32LE(e + 16), total = 0;
  for (let i = buf.readUInt16LE(e + 10); i > 0; i--) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('압축 파일이 깨짐');
    const how = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), size = buf.readUInt32LE(p + 24), nl = buf.readUInt16LE(p + 28), at = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nl); p += 46 + nl + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    const out = path.resolve(root, name); if (out !== root && !out.startsWith(root + path.sep)) throw new Error('압축 파일 경로가 이상함');
    if (name.endsWith('/')) { fs.mkdirSync(out, { recursive: true }); continue; }
    total += size; if (total > limit) throw new Error('확장이 너무 큼');
    const s = at + 30 + buf.readUInt16LE(at + 26) + buf.readUInt16LE(at + 28), part = buf.subarray(s, s + csize);
    const raw = how === 0 ? part : how === 8 ? zlib.inflateRawSync(part, { maxOutputLength: Math.max(1, size) }) : null;
    if (!raw || raw.length !== size) throw new Error('압축을 풀 수 없음');
    fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, raw);
  }
}
function unpack(crx, dir, want) {
  const { id, key, zip } = openCrx(crx, want), dest = path.join(dir, id), tmp = `${dest}.tmp`;
  fs.rmSync(tmp, { recursive: true, force: true });
  try {
    unzip(zip, tmp);
    const mf = path.join(tmp, 'manifest.json'), m = JSON.parse(fs.readFileSync(mf, 'utf8').replace(/^\uFEFF/, ''));
    fs.rmSync(path.join(tmp, '_metadata'), { recursive: true, force: true }); // 크롬 전용 파일. 있으면 경고가 난다
    fs.writeFileSync(mf, JSON.stringify({ ...m, key }, null, 2));
    fs.rmSync(dest, { recursive: true, force: true }); fs.renameSync(tmp, dest); return { id, dir: dest, version: m.version };
  } catch (e) { fs.rmSync(tmp, { recursive: true, force: true }); throw e; }
}
const crxUrl = (id, chrome) => `https://clients2.google.com/service/update2/crx?response=redirect&prodversion=${chrome}&acceptformat=crx3&x=${encodeURIComponent(`id=${id}&installsource=ondemand&uc`)}`;
async function download(id, chrome, fetch) {
  const r = await fetch(crxUrl(id, chrome), { credentials: 'omit', signal: AbortSignal.timeout(120000) });
  if (r.status === 204 || r.status === 404) throw new Error('스토어에 없거나 이 버전을 지원하지 않는 확장');
  if (!r.ok) throw new Error(`스토어 응답 ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}
// 이름·설명이 __MSG_x__ 꼴이면 번역 파일에서 찾는다
function text(dir, m, s) {
  const k = /^__MSG_(.+)__$/.exec(s || '')?.[1]; if (!k) return s || '';
  for (const l of ['ko', m.default_locale, 'en']) try { const t = JSON.parse(fs.readFileSync(path.join(dir, '_locales', l, 'messages.json'), 'utf8').replace(/^\uFEFF/, '')), x = Object.keys(t).find((n) => n.toLowerCase() === k.toLowerCase()); if (x) return t[x].message; } catch { /* 다음 언어 */ }
  return s;
}
module.exports = { idFrom, openCrx, unzip, unpack, download, text, idOfKey };
