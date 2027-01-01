// node tools/make-update.js <출력.upd> : 현재 소스로 업데이트 파일 생성
const fs=require('fs'),path=require('path'),zlib=require('zlib'),{sha}=require('../updater');
const root=path.join(__dirname,'..'),pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'))),files={};
let base={};try{base=JSON.parse(fs.readFileSync(path.join(__dirname,'base.json')))}catch{}
const add=(r)=>{const p=path.join(root,r);if(fs.statSync(p).isDirectory())fs.readdirSync(p).forEach(n=>add(`${r}/${n}`));else{const b=fs.readFileSync(p);const h=sha(b);files[r]=base[r]===h?{sha256:h}:{data:b.toString('base64'),sha256:h}}};
const list=['main.js','history.js','omnibox.js','panes.js','profiles.js','ext-preload.js','extapi.js','extstore.js','ui-preload.js','package.json','icon.png','ui','extensions'];
if(process.argv[2]==='--base'){base={};list.forEach(add);fs.writeFileSync(path.join(__dirname,'base.json'),JSON.stringify(Object.fromEntries(Object.entries(files).map(([k,v])=>[k,v.sha256])),null,1));process.exit()}
list.forEach(add);
fs.writeFileSync(process.argv[2],zlib.gzipSync(JSON.stringify({version:pkg.version,minElectron:pkg.minElectron||'45.0.0',files}),{level:9}));console.log(pkg.version,fs.statSync(process.argv[2]).size);
fs.writeFileSync(path.join(path.dirname(path.resolve(process.argv[2])),'latest.json'),JSON.stringify({version:pkg.version,minElectron:pkg.minElectron||'45.0.0',sha256:sha(fs.readFileSync(process.argv[2]))}));
