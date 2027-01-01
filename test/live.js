// 실제 인터넷으로 확인(배포를 막지 않음): 웹 스토어 설치, BOJ·solved.ac 열기
const {dialog}=require('electron'),w=ms=>new Promise(r=>setTimeout(r,ms));
exports.before=async()=>{};
exports.run=async({win,createTab,active,installExt,exts,ov,tabs})=>{let bad=0;const L=(n,ok,x='')=>{if(!ok)bad++;console.log('T>',ok?'ok  ':'FAIL',n,x)};const ui=x=>win.webContents.executeJavaScript(x);const until=async(f,s=25)=>{for(let i=0;i<s*5;i++){let v;try{v=await f()}catch{}if(v)return v;await w(200)}return null};
dialog.showMessageBox=async()=>({response:0});try{await w(800);
const s=createTab('https://chromewebstore.google.com/detail/dark-reader/eimadpbcbfnmbkopoojfekhnkhdbieeh');await until(()=>s.committed&&!s.loading);L('스토어 페이지 설치 제안',await until(()=>ui(`!ask.hidden&&yes.textContent==='설치'`),5),s.error||s.wc.getTitle());await ui(`yes.click()`);L('스토어에서 설치',await until(()=>exts().some(e=>/Dark Reader/.test(e.manifest.name)||e.id==='eimadpbcbfnmbkopoojfekhnkhdbieeh')),ov()?.payload?.text||'');
await installExt('ddkjiahejlhfcafbddmgiahcphecmpfh');L('주소로 설치',exts().some(e=>e.id==='ddkjiahejlhfcafbddmgiahcphecmpfh'));
for(const [n,u] of [['BOJ','https://www.acmicpc.net/problem/1000'],['solved.ac','https://solved.ac/'],['NOJ','https://oj.nayent.kr/']]){const t=createTab(u);await until(()=>t.error||(t.committed&&!t.loading));await w(2500);const i=t.error?{}:await t.wc.executeJavaScript(`({h:document.body.innerText.slice(0,90),n:[...document.body.children].filter(e=>e.shadowRoot).length})`).catch(e=>({h:e.message}));L(n+' 열기',!t.error,JSON.stringify([t.error,t.wc.getTitle(),i]))}
}catch(e){L('예외',false,e.stack)}console.log('T> 실패',bad);win.close()};
