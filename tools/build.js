const fs=require('fs');const pp=require('pinyin-pro');
const DL=process.argv[2];
const all=JSON.parse(fs.readFileSync(DL+'/hsk.json','utf8'));
const pairs=JSON.parse(fs.readFileSync(DL+'/tat/package/sentences.json','utf8'));
const junk=m=>/^(variant of|old variant|surname|see |used in|\(old\)|abbr\. for|also written|CL:)/i.test(m);
function pick(w){
  let fs_=w.f.filter(f=>f.m.some(m=>!junk(m)));
  if(!fs_.length) fs_=w.f;
  const low=fs_.filter(f=>f.i.y[0]===f.i.y[0].toLowerCase());
  if(low.length) fs_=low;
  return fs_;
}
const tradChars=new Set();
const dictPy={};const dictWords=new Set();
for(const w of all){
  for(const f of w.f){ if(f.t!==w.s) for(const ch of f.t) if(!w.s.includes(ch)) tradChars.add(ch); }
  dictWords.add(w.s);
  if([...w.s].length>1){ const y=pick(w)[0].i.y.toLowerCase(); if(y.split(' ').length===[...w.s].length) dictPy[w.s]=y; }
}
// chars that are also simplified somewhere should not be excluded
const simpChars=new Set(); for(const w of all) for(const ch of w.s) simpChars.add(ch);
for(const ch of [...tradChars]) if(simpChars.has(ch)) tradChars.delete(ch);
pp.customPinyin(Object.assign(dictPy,{'长得':'zhǎng de','儿子':'ér zi','女儿':'nǚ ér'}));
const words=[];
for(const w of all){
  const ol=w.l.filter(l=>/^o\d$/.test(l)).map(l=>+l[1]); if(!ol.length) continue;
  const fs_=pick(w); const f=fs_[0];
  let py=f.i.y.trim();
  const alt=[...new Set(fs_.map(x=>x.i.y.replace(/\s+/g,'')))].filter(p=>p!==py);
  let m=f.m.filter(x=>!junk(x)); if(!m.length) m=f.m;
  let en=[]; let len=0; for(const x of m){ if(en.length&&len+x.length>70) break; en.push(x); len+=x.length+2; if(en.length>=4)break;}
  words.push({s:w.s,t:f.t,p:py,a:alt.slice(0,2),e:en.join('; '),l:Math.min(...ol),c:f.c||[], q:w.q});
}
words.sort((a,b)=>a.l-b.l||a.q-b.q);
// vocab chars per level
const lvChars=[null];for(let L=1;L<=6;L++){const s=new Set();for(const w of words) if(w.l<=L) for(const ch of w.s) s.add(ch); lvChars.push(s);}
// sentences
const sent=new Map();
for(const [zid,zh,eid,en] of pairs){
  if(sent.has(zh)) continue;
  const chars=[...zh].filter(c=>/\p{Script=Han}/u.test(c));
  if(chars.length<4||chars.length>20) continue;
  if(chars.some(c=>tradChars.has(c))) continue;
  if(/[A-Za-z０-９0-9]/.test(zh)) continue;
  sent.set(zh,{zh,en,chars});
}
const maxLen=[...dictWords].reduce((a,w)=>Math.max(a,w.length),0);
function seg(s){const out=[];let i=0;while(i<s.length){let k=Math.min(maxLen,s.length-i);for(;k>1;k--) if(dictWords.has(s.substr(i,k))) break; out.push(s.substr(i,k)); i+=k;}return out;}
const S=[...sent.values()];for(const x of S){x.tok=new Set(seg(x.zh));}
const index=new Map(); for(const x of S) for(const t of x.tok){ if(!index.has(t)) index.set(t,[]); index.get(t).push(x); }
function pyOf(z){const ch=[...z];const a=pp.pinyin(z,{toneSandhi:false,type:'array'});const out=[];
for(let i=0;i<a.length;i++){ if(a[i]==='r'&&ch[i]==='儿'){ if(ch[i+1]==='子'||ch[i+1]==='童'||!out.length){out.push('ér');} else out[out.length-1]+='r'; } else out.push(a[i]); }
return out.join(' ');}
let withEx=0; const usedSent=new Map();
for(const w of words){
  let cands=index.get(w.s)||[];
  if(!cands.length && [...w.s].length>1) cands=S.filter(x=>x.zh.includes(w.s));
  const known=lvChars[Math.min(6,w.l+1)];
  const scored=cands.map(x=>({x,sc:x.chars.length+5*x.chars.filter(c=>!known.has(c)).length+(x.chars.length<6?3:0)})).sort((a,b)=>a.sc-b.sc);
  const ex=[];for(const {x} of scored){ if(ex.length>=2)break; ex.push(x);} 
  w.x=ex.map(x=>{ if(!usedSent.has(x.zh)) usedSent.set(x.zh,{z:x.zh,p:pyOf(x.zh).replace(/\s+([，。？！、；：,.?!])/g,'$1'),e:x.en}); return x.zh;});
  if(ex.length) withEx++;
}
const sl=[...usedSent.keys()]; const sidx=new Map(sl.map((z,i)=>[z,i]));
const out={words:words.map(w=>[w.s,w.t===w.s?'':w.t,w.p,'',w.e,w.l,w.c.join(''),w.x.map(z=>sidx.get(z))]), sents:sl.map(z=>{const u=usedSent.get(z);return [u.z,u.p,u.e];})};
fs.writeFileSync('data.json',JSON.stringify(out));
console.log('words',words.length,'withEx',withEx,'sents',sl.length,'bytes',fs.statSync('data.json').size);
for(const i of [0,5,60,300,1200,3000,4900]){const w=out.words[i];console.log(JSON.stringify(w), w[7].map(k=>out.sents[k].join(' | ')));}
