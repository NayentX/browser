const t=require('node:test'),a=require('assert'),{parse}=require('../omnibox');
t('omnibox',()=>{const u=s=>parse(s)?.url;
a.equal(u('1000'),'https://www.acmicpc.net/problem/1000');a.equal(u(' 34567 '),'https://www.acmicpc.net/problem/34567');
a.equal(u('s *g1..p5'),'https://solved.ac/search?query=*g1..p5');a.equal(u('oj.nayent.kr'),'https://oj.nayent.kr');
a.equal(u('localhost:3000/a'),'http://localhost:3000/a');a.match(u('세그먼트 트리'),/google/);a.match(u('javascript:alert(1)'),/google/);a.match(u('file:///etc'),/google/);a.equal(parse('  '),null)});

const P=require('../panes');
t('panes',()=>{let n=P.insert({id:1},1,2,'right');a.deepEqual(P.leaves(n),[1,2]);n=P.insert(n,2,3,'bottom');n=P.insert(n,1,4,'left');a.deepEqual(P.leaves(n),[4,1,2,3]);
const {panes,dividers}=P.rects(n,{x:0,y:0,w:1206,h:806});a.equal(dividers.length,3);const area=panes.reduce((s,p)=>s+p.w*p.h,0)+dividers.reduce((s,p)=>s+p.w*p.h,0);a.equal(area,1206*806);
a.equal(P.neighbor(panes,4,'right'),1);a.equal(P.neighbor(panes,2,'down'),3);a.equal(P.neighbor(panes,4,'left'),null);
a.deepEqual(P.leaves(P.insert(n,2,3,'center')),[4,1,3]);a.deepEqual(P.leaves(P.insert(n,3,4,'top')),[1,2,4,3]);a.deepEqual(P.remove(P.insert({id:1},1,2,'top'),1),{id:2});a.equal(P.remove({id:1},1),null);
P.setRatio(n,'',9);a.ok(n.r<1);for(const k in P.PRESET)a.equal(P.leaves(P.preset(k,[1,2,3,4])).length,P.PRESET[k][1])});
