"use strict";
/* ---------- data ---------- */
const STANDALONE = (()=>{ try{ return window.top===window && !(window.claude&&window.claude.use); }catch(e){ return false; } })();
if(STANDALONE && navigator.storage && navigator.storage.persist){ navigator.storage.persist().catch(()=>{}); }
const RAW = JSON.parse(document.getElementById('hskdata').textContent);
const SENTS = RAW.sents; // [zh, pinyin, en]
const WORDS = RAW.words.map((w,i)=>({i, s:w[0], t:w[1], p:w[2], e:w[4], l:w[5], c:w[6], x:w[7]}));
const LEVEL_COUNT = [0,0,0,0,0,0,0]; WORDS.forEach(w=>LEVEL_COUNT[w.l]++);
const DIRS = [0,1]; // 0: 汉字 → English, 1: English → 汉字
const keyOf = (w,d)=> w.s + '|' + d;

/* ---------- time (day rolls over at 4am, like Anki) ---------- */
const MIN=60000, DAY=86400000, ROLL=4*3600000;
const offs = ms => -new Date(ms).getTimezoneOffset()*MIN;
const dayOf = ms => Math.floor((ms + offs(ms) - ROLL)/DAY);
const dayStart = d => { const g = d*DAY + ROLL; return g - offs(g); };
const today = () => dayOf(Date.now());
const dayKey = d => { const t=new Date(dayStart(d)); return t.getFullYear()+'-'+String(t.getMonth()+1).padStart(2,'0')+'-'+String(t.getDate()).padStart(2,'0'); };

/* ---------- state ---------- */
const SC_DEFAULTS = {pts:[-2,0,1,3], thr:5, easyMaster:true, mult:2, steps:[1,10], relearn:[10], grad:1, easyIvl:4, ease:2.5, easyBonus:1.3, hardMul:1.2, lapseMul:0.2, maxIvl:3650};
const DEFAULTS = {levels:[1], dirs:'both', newPerDay:20, maxRev:200, examples:true, exPinyin:true, exFront:false, pyFront:false, tones:true, autoplay:false, order:'level', theme:'system', sc:SC_DEFAULTS, _t:0};
const LS_KEY = 'hsk-trainer-v1';
let S = {cards:{}, days:{}, settings:{...DEFAULTS}};
function lsRead(){ try{ const t=localStorage.getItem(LS_KEY); return t?JSON.parse(t):null; }catch(e){ return null; } }
function lsWrite(){ try{ localStorage.setItem(LS_KEY, JSON.stringify(S)); }catch(e){} }
const num=(v,lo,hi,def)=> (typeof v==='number'&&isFinite(v)) ? Math.min(hi,Math.max(lo,v)) : def;
function cleanSc(x){
  x = (x&&typeof x==='object') ? x : {}; const D=SC_DEFAULTS;
  const steps=a=>Array.isArray(a)&&a.length&&a.length<=6&&a.every(n=>typeof n==='number'&&n>0&&n<=1440)?a.slice():null;
  const pts=Array.isArray(x.pts)&&x.pts.length===4?x.pts.map((v,i)=>Math.round(num(v,-10,10,D.pts[i]))):D.pts.slice();
  return {pts, thr:Math.round(num(x.thr,1,50,D.thr)), easyMaster:typeof x.easyMaster==='boolean'?x.easyMaster:D.easyMaster,
    mult:num(x.mult,1,10,D.mult), steps:steps(x.steps)||D.steps.slice(), relearn:steps(x.relearn)||D.relearn.slice(),
    grad:Math.round(num(x.grad,1,60,D.grad)), easyIvl:Math.round(num(x.easyIvl,1,365,D.easyIvl)), ease:num(x.ease,1.3,5,D.ease),
    easyBonus:num(x.easyBonus,1,3,D.easyBonus), hardMul:num(x.hardMul,1,2,D.hardMul), lapseMul:num(x.lapseMul,0,1,D.lapseMul), maxIvl:Math.round(num(x.maxIvl,30,36500,D.maxIvl))};
}
function cleanSettings(x){ const o={...DEFAULTS,...(x&&typeof x==='object'?x:{})}; o.sc=cleanSc(o.sc); return o; }
// Cards saved before scores existed get a starting score estimated from their interval.
function normCard(v){
  if(!Array.isArray(v)||v.length<9||v.length>10||!v.every(n=>typeof n==='number'&&isFinite(n))) return null;
  if(v.length===9){ v=v.concat([v[0]===2 ? Math.min(cleanSc(S.settings.sc).thr-1, Math.round(Math.log2(v[3]+1))) : 0]); }
  return v;
}
function normCards(obj){ const out={}; for(const [k,v] of Object.entries(obj||{})){ if(typeof k!=='string'||k.length>=40) continue; const c=normCard(v); if(c) out[k]=c; } return out; }
(function load(){ const d=lsRead(); if(d&&d.cards){ S.settings=cleanSettings(d.settings); S.cards=normCards(d.cards); S.days=d.days||{}; } })();
const st = () => S.settings;
const SC = () => st().sc;

// card array: [state, step, dueMin, ivlDays, ease, reps, lapses, lastMin, suspended, score]
// state: 0 new, 1 learning, 2 review, 3 relearning
const C = k => S.cards[k];
const blankCard = () => [0,0,0,0,SC().ease,0,0,0,0,0];
const scoreOf = c => c ? (c[9]||0) : 0;
const isMastered = c => !!c && c[0]!==0 && scoreOf(c) >= SC().thr;
function dayStat(d){ const k=dayKey(d); return S.days[k] || (S.days[k]={r:0,ok:0,n:0,rv:0,x:0}); }

/* ---------- scheduler: SM-2 with learning steps, plus a card score ----------
   Every answer adds points to the card's score (Again/Hard/Good/Easy, adjustable).
   Once the score reaches the mastery level, every interval is multiplied by the
   mastery multiplier, so mastered cards come back rarely. Easy can jump a card
   straight to mastered. */
function newScore(prev, g){
  const sc=SC(); let v=Math.max(0, scoreOf(prev) + sc.pts[g-1]);
  if(g===1) v=Math.min(v, Math.floor(sc.thr/2));  // forgetting drops the card to at most half the mastery level
  if(g===4 && sc.easyMaster) v=Math.max(v, sc.thr);
  return Math.min(99, v);
}
function fuzz(ivl){ if(ivl<3) return Math.round(ivl); const f=Math.max(1,Math.round(ivl*0.05)); return Math.round(ivl - f + Math.random()*(2*f+1)); }
function schedule(prev, g, now, preview){
  const sc=SC();
  const c = prev ? prev.slice() : blankCard();
  if(c.length<10) c[9]=0;
  const nowMin = Math.floor(now/MIN), td = dayOf(now);
  let s=c[0], step=c[1], ivl=c[3], ease=c[4];
  const score = newScore(prev, g); c[9]=score;
  const mastered = score >= sc.thr;
  const fz = x => preview ? Math.round(x) : fuzz(x);
  const toReview = days => { if(mastered) days*=sc.mult; days=Math.min(sc.maxIvl, Math.max(1, Math.round(preview?days:fuzz(days)))); c[0]=2; c[1]=0; c[3]=days; c[2]=Math.floor(dayStart(td+days)/MIN); return {days}; };
  const toLearn = (st_, mins) => { c[1]=st_; c[2]=nowMin+Math.round(mins); return {mins}; };
  const L=sc.steps, R=sc.relearn;
  let out;
  if(s===0||s===1){
    c[0]=1; if(s===0){ step=0; c[4]=sc.ease; }
    step=Math.min(step, L.length-1);
    if(g===1) out=toLearn(0, L[0]);
    else if(g===2) out=toLearn(step, step===0&&L.length>1 ? (L[0]+L[1])/2 : L[step]*1.5);
    else if(g===3){ if(step+1>=L.length) out=toReview(sc.grad); else out=toLearn(step+1, L[step+1]); }
    else out=toReview(sc.easyIvl);
  } else if(s===2){
    const overdue = Math.max(0, td - dayOf(c[2]*MIN));
    const base = mastered && isMastered(prev) ? ivl/sc.mult : ivl; // multiplier is applied once, not compounded
    const hard = Math.max(base+1, base*sc.hardMul);
    const good = Math.max(hard+1, (base+overdue/2)*ease);
    const easy = Math.max(good+1, (base+overdue)*ease*sc.easyBonus);
    if(g===1){ c[6]++; c[4]=Math.max(1.3, ease-0.2); c[3]=Math.max(1, Math.round(ivl*sc.lapseMul)); c[0]=3; out=toLearn(0, R[0]); }
    else if(g===2){ c[4]=Math.max(1.3, ease-0.15); out=toReview(hard); }
    else if(g===3){ out=toReview(good); }
    else { c[4]=ease+0.15; out=toReview(easy); }
  } else { // relearning
    step=Math.min(step, R.length-1);
    if(g===1) out=toLearn(0, R[0]);
    else if(g===2) out=toLearn(step, R[step]*1.5);
    else if(g===3){ if(step+1>=R.length) out=toReview(c[3]); else out=toLearn(step+1, R[step+1]); }
    else out=toReview(c[3]+1);
  }
  c[5]++; c[7]=nowMin;
  c[4]=Math.round(c[4]*100)/100;
  return {card:c, score, mastered, ...out};
}
function fmtIvl(o){
  if(o.mins!==undefined) return o.mins<60 ? Math.round(o.mins)+'m' : Math.round(o.mins/60)+'h';
  const d=o.days; if(d<30) return d+'d'; if(d<365) return (Math.round(d/3)/10)+'mo'; return (Math.round(d/36.5)/10)+'y';
}

/* ---------- queue ---------- */
function enabledDirs(){ const d=st().dirs; return d==='zh'?[0]:d==='en'?[1]:[0,1]; }
function activeWords(){ const L=new Set(st().levels); return WORDS.filter(w=>L.has(w.l)); }
function hash(str){ let h=2166136261; for(let i=0;i<str.length;i++){ h^=str.charCodeAt(i); h=Math.imul(h,16777619);} return h>>>0; }
let buried = new Set(); // word index answered this session-day: siblings wait
let buriedDay = -1;
function seenToday(w){ const t=today(); for(const d of DIRS){ const c=C(keyOf(w,d)); if(c && c[7] && dayOf(c[7]*MIN)===t) return true; } return false; }
function buildQueue(now){
  const td=today(), endToday=dayStart(td+1);
  if(buriedDay!==td){ buried=new Set(); buriedDay=td; }
  const dirs=enabledDirs(), words=activeWords();
  const ds=dayStat(td);
  const learn=[], rev=[], fresh=[];
  for(const w of words){
    const sib = seenToday(w) || buried.has(w.i);
    const newCands=[];
    for(const d of dirs){
      const k=keyOf(w,d), c=C(k);
      if(c && c[8]) continue;
      if(!c || c[0]===0){ newCands.push(d); continue; }
      if(c[0]===1||c[0]===3){ learn.push({k,w,d,due:c[2]*MIN}); continue; }
      if(c[2]*MIN < endToday && !sib) rev.push({k,w,d,due:c[2]*MIN});
    }
    if(newCands.length && !sib){
      // introduce one direction per day; the other direction waits for another day
      const both = dirs.length===2;
      const otherStarted = both && newCands.length===1;
      if(otherStarted){ fresh.push({k:keyOf(w,newCands[0]),w,d:newCands[0],started:1}); }
      else { const d = both ? (hash(w.s)&1) : newCands[0]; fresh.push({k:keyOf(w,d),w,d,started:0}); }
    }
  }
  if(st().order==='random') fresh.sort((a,b)=>hash(a.w.s+td)-hash(b.w.s+td));
  // siblings already started go first so pairs complete before brand-new words
  fresh.sort((a,b)=> b.started-a.started);
  const newLeft=Math.max(0, st().newPerDay + (ds.x||0) - ds.n);
  const revLeft=Math.max(0, st().maxRev - ds.rv);
  rev.sort((a,b)=>hash(a.k+td)-hash(b.k+td));
  learn.sort((a,b)=>a.due-b.due);
  return {learn, rev:rev.slice(0,revLeft), fresh:fresh.slice(0,newLeft), revTotal:rev.length, freshTotal:fresh.length};
}

/* ---------- persistence: this device + your Claude account ---------- */
let saveT=null, syncT=null, dirty=new Set(), metaDirty=false;
const chunkOf = k => 'c'+(hash(k)%10);
function touch(k){ if(k) dirty.add(chunkOf(k)); metaDirty=true; clearTimeout(saveT); saveT=setTimeout(lsWrite,250); clearTimeout(syncT); syncT=setTimeout(pushRemote,2500); }
const remote={db:null, coll:null, status:'local', err:''};
async function initRemote(){
  if(!window.claude || !window.claude.use){ setSync('local'); return; }
  try{
    const [db,user]=await Promise.all([window.claude.use('db'), window.claude.use('user')]);
    if(!db||!user){ setSync('local'); return; }
    const uid=await user.id(); if(!uid){ setSync('local'); return; }
    remote.db=db; remote.coll=db.collection('data/users/'+uid);
    setSync('loading');
    const timer=setTimeout(()=>{ if(remote.status==='loading') setSync('slow'); },10000);
    const snap=await remote.coll.get();
    clearTimeout(timer);
    let changedLocal=false;
    const remoteKeys=new Set();
    for(const doc of snap.docs){
      const data=doc.data()||{};
      if(doc.id==='meta'){
        const rs=data.settings||{};
        if((rs._t||0)>(st()._t||0)){ S.settings=cleanSettings(rs); changedLocal=true; } else if((st()._t||0)>(rs._t||0)) metaDirty=true;
        for(const [k,v] of Object.entries(data.days||{})){
          const l=S.days[k];
          if(!l){ S.days[k]=v; changedLocal=true; continue; }
          for(const f of ['r','ok','n','rv','x']){ if((v[f]||0)>(l[f]||0)){ l[f]=v[f]; changedLocal=true; } else if((v[f]||0)<(l[f]||0)) metaDirty=true; }
        }
        for(const k of Object.keys(S.days)) if(!(data.days||{})[k]) metaDirty=true;
      } else if(/^c\d$/.test(doc.id)){
        for(const [k,v] of Object.entries(data.cards||{})){
          remoteKeys.add(k);
          v=normCard(Array.isArray(v)?v.slice():v); if(!v) continue;
          const l=S.cards[k];
          if(!l || (v[7]||0)>(l[7]||0)){ S.cards[k]=v; changedLocal=true; }
          else if((l[7]||0)>(v[7]||0) || JSON.stringify(l)!==JSON.stringify(v)) dirty.add(doc.id);
        }
      }
    }
    for(const k of Object.keys(S.cards)) if(!remoteKeys.has(k)) dirty.add(chunkOf(k));
    if(!snap.docs.some(d=>d.id==='meta')) metaDirty=true;
    if(changedLocal){ lsWrite(); applyTheme(); render(); }
    setSync('synced');
    if(dirty.size||metaDirty) pushRemote();
  }catch(e){ remote.err=(e&&e.code)||'error'; setSync('error'); }
}
let pushing=false, pushAgain=false;
async function pushRemote(){
  if(!remote.coll) return;
  if(pushing){ pushAgain=true; return; }
  pushing=true;
  try{
    setSync('saving');
    const chunks=[...dirty]; dirty.clear();
    for(const ch of chunks){
      const cards={}; for(const [k,v] of Object.entries(S.cards)) if(chunkOf(k)===ch) cards[k]=v;
      await remote.coll.doc(ch).set({cards});
    }
    if(metaDirty){ metaDirty=false; await remote.coll.doc('meta').set({settings:S.settings, days:S.days}); }
    setSync('synced');
  }catch(e){
    remote.err=(e&&e.code)||'error'; setSync('error');
    for(let i=0;i<10;i++) dirty.add('c'+i); metaDirty=true;
  }
  pushing=false;
  if(pushAgain){ pushAgain=false; pushRemote(); }
}
function setSync(s){ remote.status=s; document.querySelectorAll('[data-sync]').forEach(el=>el.textContent=syncText()); }
function syncText(){
  return {local: STANDALONE ? 'Progress is saved on this device. Save a backup file now and then.' : 'Progress is saved on this device.', loading:'Loading your progress…', slow:'Your account can’t be reached right now. Progress is saved on this device and will sync later.',
    saving:'Saving to your account…', synced:'Progress is saved on this device and in your Claude account.', error:'Couldn’t reach your account ('+remote.err+'). Progress is still saved on this device.'}[remote.status];
}
document.addEventListener('visibilitychange',()=>{ if(document.visibilityState==='hidden'){ lsWrite(); if(dirty.size||metaDirty) pushRemote(); } });

/* ---------- helpers ---------- */
const esc = s => String(s).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const TONES={1:'āēīōūǖĀĒĪŌŪǕ',2:'áéíóúǘÁÉÍÓÚǗ',3:'ǎěǐǒǔǚǍĚǏǑǓǙ',4:'àèìòùǜÀÈÌÒÙǛ'};
function toneOf(syl){ for(const t of [1,2,3,4]) for(const ch of TONES[t]) if(syl.includes(ch)) return t; return 5; }
function pyHtml(p){ return p.split(/\s+/).filter(Boolean).map(s=>{ const m=s.match(/^([^A-Za-zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜüÜĀÁǍÀĒÉĚÈĪÍǏÌŌÓǑÒŪÚǓÙǕǗǙǛ]*)(.*?)([^A-Za-zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜüÜĀÁǍÀĒÉĚÈĪÍǏÌŌÓǑÒŪÚǓÙǕǗǙǛ]*)$/); if(!m||!m[2]) return esc(s); return esc(m[1])+'<span class="tone'+toneOf(m[2])+'">'+esc(m[2])+'</span>'+esc(m[3]); }).join(' '); }
function pyWord(p){ return p.split(/\s+/).map(s=>'<span class="tone'+toneOf(s)+'">'+esc(s)+'</span>').join(''); }
function hanColored(w){ const ch=[...w.s], sy=w.p.split(/\s+/); if(ch.length!==sy.length) return esc(w.s); return ch.map((c,i)=>'<span class="tone'+toneOf(sy[i])+'">'+esc(c)+'</span>').join(''); }
function markWord(zh,w){ return esc(zh).split(esc(w.s)).join('<mark>'+esc(w.s)+'</mark>'); }
function stripTones(s){ return s.normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/ü/g,'v').toLowerCase(); }
function cardClass(c){ if(!c||c[0]===0) return 'new'; if(c[8]) return 'sus'; if(isMastered(c)) return 'mastered'; if(c[0]!==2) return 'learn'; return 'young'; }
function toast(msg){ const t=document.createElement('div'); t.className='toast'; t.setAttribute('role','status'); t.textContent=msg; document.body.appendChild(t); setTimeout(()=>t.remove(),2200); }

/* ---------- speech ---------- */
let zhVoice=null;
function pickVoice(){ try{ const v=speechSynthesis.getVoices(); zhVoice=v.find(x=>/zh[-_]CN/i.test(x.lang))||v.find(x=>/^zh/i.test(x.lang))||null; }catch(e){} }
const canSpeak = 'speechSynthesis' in window;
if(canSpeak){ pickVoice(); try{ speechSynthesis.onvoiceschanged=pickVoice; }catch(e){} }
function say(text){ if(!canSpeak) return; try{ speechSynthesis.cancel(); const u=new SpeechSynthesisUtterance(text); u.lang='zh-CN'; if(zhVoice) u.voice=zhVoice; u.rate=0.85; speechSynthesis.speak(u); }catch(e){} }

/* ---------- theme ---------- */
function applyTheme(){ const t=st().theme; if(t==='system') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme',t); document.documentElement.classList.toggle('notone', !st().tones); }

/* ---------- views ---------- */
let tab='today';
const view=document.getElementById('view'), layer=document.getElementById('layer');
document.getElementById('tabs').addEventListener('click',e=>{ const b=e.target.closest('[data-tab]'); if(!b) return; tab=b.dataset.tab; view.scrollTop=0; render(); });
function render(){
  document.querySelectorAll('#tabs [data-tab]').forEach(b=>{ if(b.dataset.tab===tab) b.setAttribute('aria-current','page'); else b.removeAttribute('aria-current'); });
  if(tab==='today') renderToday(); else if(tab==='words') renderWords(); else renderSettings();
}

function levelProgress(){
  const dirs=enabledDirs(); const out=[];
  for(let L=1;L<=6;L++){
    const r={L,mastered:0,young:0,learn:0,total:0};
    for(const w of WORDS){ if(w.l!==L) continue; for(const d of dirs){ r.total++; const k=cardClass(C(keyOf(w,d))); if(k in r) r[k]++; } }
    out.push(r);
  }
  return out;
}
function streak(){ let d=today(), n=0; if(!(S.days[dayKey(d)]||{}).r) d--; while((S.days[dayKey(d)]||{}).r){ n++; d--; } return n; }
function retention(){ let ok=0,rv=0; const t=today(); for(let d=t-29; d<=t; d++){ const x=S.days[dayKey(d)]; if(x){ ok+=x.ok||0; rv+=x.rv||0; } } return rv? Math.round(ok/rv*100)+'%' : '–'; }
function forecast(){ const t=today(), out=[0,0,0,0,0,0,0]; const dirs=new Set(enabledDirs()); const L=new Set(st().levels);
  for(const w of WORDS){ if(!L.has(w.l)) continue; for(const d of dirs){ const c=C(keyOf(w,d)); if(!c||c[0]===0||c[8]) continue; const dd=Math.max(t, dayOf(c[2]*MIN)) - t; if(dd>=1&&dd<=7) out[dd-1]++; } } return out; }

function renderToday(){
  const q=buildQueue(Date.now()), ds=dayStat(today());
  const nNew=q.fresh.length, nLearn=q.learn.filter(x=>x.due<=Date.now()+20*MIN).length, nRev=q.rev.length;
  const total=nNew+nLearn+nRev;
  const prog=levelProgress(), fc=forecast(), fmax=Math.max(1,...fc);
  const lv=st().levels.slice().sort().join(', ');
  const wd=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  view.innerHTML=`<div class="wrap">
    <div class="hero"><div><h1>${total? 'Ready to study' : 'All caught up'}</h1>
      <p class="sub">HSK ${esc(lv||'–')} · ${st().dirs==='both'?'both directions':st().dirs==='zh'?'汉字 → English':'English → 汉字'}</p></div>
      <span class="han" style="font-size:44px;line-height:1;color:var(--accent)" aria-hidden="true">${total?'学':'好'}</span></div>
    <div class="panel" style="display:flex;flex-direction:column;gap:14px">
      <div class="duegrid">
        <div><b class="c-new">${nNew}</b><span>New</span></div>
        <div><b class="c-learn">${nLearn}</b><span>Learning</span></div>
        <div><b class="c-rev">${nRev}</b><span>To review</span></div>
      </div>
      <button class="primary" id="go" ${total?'':'disabled'}>${total?'Study now':'Nothing due right now'}</button>
      ${!total && q.freshTotal>q.fresh.length ? `<button class="ghost" id="extra">Learn 10 more new cards today</button>`:''}
      ${!st().levels.length?'<p class="note">Choose at least one HSK level in Settings.</p>':''}
    </div>
    <div class="minis">
      <div><b>${streak()}</b><span>Day streak</span></div>
      <div><b>${ds.r}</b><span>Reviews today</span></div>
      <div><b>${retention()}</b><span>Recall, 30 days</span></div>
    </div>
    <section class="panel"><h2>Progress by level</h2>
      ${prog.map(r=>{ const on=st().levels.includes(r.L), pc=x=>(x/r.total*100).toFixed(2)+'%';
        return `<div class="lvl ${on?'':'off'}"><span class="nm">HSK ${r.L}</span>
          <div class="bar" role="img" aria-label="HSK ${r.L}: ${r.mastered} mastered, ${r.young} reviewing, ${r.learn} learning of ${r.total} cards"><i style="width:${pc(r.mastered)};background:var(--accent)"></i><i style="width:${pc(r.young)};background:var(--young)"></i><i style="width:${pc(r.learn)};background:var(--learn)"></i></div>
          <span class="pct">${Math.round(r.mastered/r.total*100)}%</span></div>`; }).join('')}
      <div class="legend"><span><i style="background:var(--accent)"></i>Mastered (score ${SC().thr}+)</span><span><i style="background:var(--young)"></i>Reviewing</span><span><i style="background:var(--learn)"></i>Learning</span><span><i style="background:var(--new)"></i>New</span></div>
    </section>
    <section class="panel"><h2>Reviews due, next 7 days</h2>
      <div class="fc">${fc.map((n,i)=>{ const d=new Date(dayStart(today()+i+1)); return `<div><em>${n}</em><i style="height:${Math.round(n/fmax*60)}px"></i><span>${wd[d.getDay()]}</span></div>`; }).join('')}</div>
    </section>
    <p class="sync" data-sync>${esc(syncText())}</p>
  </div>`;
  const go=document.getElementById('go'); if(go) go.onclick=startStudy;
  const ex=document.getElementById('extra'); if(ex) ex.onclick=()=>{ const d=dayStat(today()); d.x=(d.x||0)+10; touch(); renderToday(); };
}

/* ---------- study ---------- */
let cur=null, revealed=false, undoStack=[], session={done:0};
function startStudy(){ session={done:0}; undoStack=[]; nextCard(); }
function pickNext(){
  const now=Date.now(), q=buildQueue(now);
  const learnNow=q.learn.filter(x=>x.due<=now);
  if(learnNow.length) return {item:learnNow[0], q};
  const nR=q.rev.length, nN=q.fresh.length;
  if(nR||nN){
    const useNew = nN>0 && (nR===0 || session.done%4===3);
    return {item: useNew? q.fresh[0] : q.rev[0], q};
  }
  const ahead=q.learn.filter(x=>x.due<=now+20*MIN);
  if(ahead.length) return {item:ahead[0], q};
  return {item:null, q, later:q.learn[0]};
}
function nextCard(){
  const r=pickNext(); revealed=false;
  if(!r.item){ cur=null; renderDone(r.later); return; }
  cur={...r.item, q:r.q, shown:Date.now()};
  renderCard();
}
function counts(q){ const now=Date.now(); return {n:q.fresh.length, l:q.learn.filter(x=>x.due<=now+20*MIN).length, r:q.rev.length}; }
function studyShell(inner, foot){
  layer.innerHTML=`<div class="study" role="dialog" aria-label="Study session">
    <div class="sbar"><button class="iconbtn" id="close" aria-label="End session">✕</button>
      <div class="counts" id="counts"></div>
      <button class="iconbtn" id="undo" ${undoStack.length?'':'disabled'} aria-label="Undo last answer">↶</button></div>
    <div class="card" id="cardbox">${inner}</div>
    ${foot?`<div class="foot"><div class="in">${foot}</div></div>`:''}</div>`;
  document.getElementById('close').onclick=endStudy;
  document.getElementById('undo').onclick=undo;
}
function renderCounts(){
  const el=document.getElementById('counts'); if(!el||!cur) return;
  const k=counts(cur.q), c=C(cur.k), kind=!c||c[0]===0?'n':(c[0]===2?'r':'l');
  el.innerHTML=`<span class="c-new ${kind==='n'?'cur':''}">${k.n}</span><span class="c-learn ${kind==='l'?'cur':''}">${k.l}</span><span class="c-rev ${kind==='r'?'cur':''}">${k.r}</span>`;
}
function exampleHtml(w, side){
  if(!st().examples || !w.x.length) return '';
  const ex=w.x.map(i=>SENTS[i]);
  const front = side==='front';
  if(front && cur.d===1) return `<hr class="hr"><div class="ex">${ex.map(s=>`<div class="one"><div class="se">${esc(s[2])}</div></div>`).join('')}</div>`;
  return `<hr class="hr"><div class="ex"><div class="lbl"><h2>Example${ex.length>1?'s':''}</h2></div>${ex.map((s,i)=>`<div class="one">
      <div class="zh han">${markWord(s[0],w)}</div>
      ${!front&&st().exPinyin?`<div class="spy">${pyHtml(s[1])}</div>`:''}
      ${!front?`<div class="se">${esc(s[2])}</div>`:''}
      ${!front&&canSpeak?`<div><button class="say" data-say="${i}" aria-label="Play sentence">▶ Play</button></div>`:''}
    </div>`).join('')}</div>`;
}
function renderCard(){
  const w=cur.w, d=cur.d, lng=[...w.s].length>3;
  let inner=`<div class="cin"><div class="dirtag"><b>HSK ${w.l}</b>${d===0?'汉字 → English':'English → 汉字'}</div>`;
  if(!revealed){
    if(d===0){ inner+=`<div class="big han ${lng?'long':''}" lang="zh-CN">${esc(w.s)}</div>${st().pyFront?`<div class="py">${pyWord(w.p)}</div>`:''}`; }
    else { inner+=`<div class="en-front">${esc(w.e)}</div><div class="meta"><span>Recall the word in characters and its pinyin</span></div>`; }
    if(st().exFront) inner+=exampleHtml(w,'front');
  } else {
    inner+=`<div class="big han ${lng?'long':''}" lang="zh-CN">${st().tones?hanColored(w):esc(w.s)}</div>
      <div class="py">${pyWord(w.p)} ${canSpeak?`<button class="say" id="sayw" aria-label="Play word">▶</button>`:''}</div>
      <div class="en">${esc(w.e)}</div>
      <div class="meta">${w.t?`<span>Traditional <span class="han">${esc(w.t)}</span></span>`:''}${w.c?`<span>Measure word <span class="han">${esc(w.c)}</span></span>`:''}</div>
      ${scoreHtml(C(cur.k))}
      ${exampleHtml(w,'back')}`;
  }
  inner+='</div>';
  let foot;
  if(!revealed){ foot=`<button class="primary" id="reveal">Show answer</button><div class="hint">Say it out loud, then check</div>`; }
  else {
    const c=C(cur.k), now=Date.now();
    const lab=['Again','Hard','Good','Easy'];
    const r=[null,1,2,3,4].map(g=>g&&schedule(c,g,now,true));
    const deltaTxt=(c,x)=>{ const dv=x.score-scoreOf(c); return (x.mastered&&!isMastered(c))?'★ '+x.score:(dv>0?'+':dv<0?'−':'±')+Math.abs(dv); };
    foot=`<div class="grades">${[1,2,3,4].map(g=>`<button class="g${g}" data-g="${g}" aria-label="${lab[g-1]}: next in ${fmtIvl(r[g])}, score ${r[g].score}"><span>${lab[g-1]}</span><small>${fmtIvl(r[g])}</small><span class="d">${deltaTxt(c,r[g])}</span></button>`).join('')}</div>
      <div class="hint">Buttons show the next gap and the score change${SC().easyMaster?' · Easy marks the card mastered':''}</div>`;
  }
  studyShell(inner, foot);
  renderCounts();
  const rv=document.getElementById('reveal'); if(rv){ rv.onclick=reveal; rv.focus({preventScroll:true}); }
  document.querySelectorAll('[data-g]').forEach(b=>b.onclick=()=>answer(+b.dataset.g));
  const sw=document.getElementById('sayw'); if(sw) sw.onclick=()=>say(w.s);
  document.querySelectorAll('[data-say]').forEach(b=>b.onclick=()=>say(SENTS[w.x[+b.dataset.say]][0]));
  if(!revealed && d===0 && st().autoplay && st().pyFront) say(w.s);
}
function scoreHtml(c){
  const sc=SC(), v=scoreOf(c), full=v>=sc.thr && !!c && c[0]!==0;
  const label = !c||c[0]===0 ? 'New card' : 'Score';
  return `<div class="score" aria-label="Card score ${v} of ${sc.thr}"><span>${label}</span><b>${v}</b><span>/ ${sc.thr}</span>
    <span class="smeter ${full?'full':''}"><i style="width:${Math.min(100,Math.round(v/sc.thr*100))}%"></i></span>${full?'<span class="mchip">Mastered</span>':''}</div>`;
}
function reveal(){ revealed=true; renderCard(); if(st().autoplay) say(cur.w.s); }
function answer(g){
  if(!cur||!revealed) return;
  const k=cur.k, prev=C(k), td=today(), ds=dayStat(td);
  undoStack.push({k, prev: prev?prev.slice():undefined, ds:{...ds}, dk:dayKey(td), item:{...cur}, buried:buried.has(cur.w.i)});
  if(undoStack.length>20) undoStack.shift();
  const r=schedule(prev, g, Date.now(), false);
  S.cards[k]=r.card;
  ds.r++; if(!prev||prev[0]===0) ds.n++;
  if(prev&&prev[0]===2){ ds.rv++; if(g>1) ds.ok++; }
  buried.add(cur.w.i);
  session.done++;
  touch(k);
  nextCard();
}
function undo(){
  const u=undoStack.pop(); if(!u) return;
  if(u.prev) S.cards[u.k]=u.prev; else delete S.cards[u.k];
  S.days[u.dk]=u.ds;
  if(!u.buried) buried.delete(u.item.w.i);
  session.done=Math.max(0,session.done-1);
  touch(u.k);
  cur={...u.item, q:buildQueue(Date.now()), shown:Date.now()}; revealed=true; renderCard();
}
let waitT=null;
function renderDone(later){
  clearTimeout(waitT);
  const mins = later ? Math.max(1, Math.ceil((later.due-Date.now())/MIN)) : 0;
  studyShell(`<div class="done"><div class="big han" style="color:var(--accent)">${later?'等':'好'}</div>
    <h1>${later?'Next card in '+mins+' min':'Done for now'}</h1>
    <p class="sub">${session.done} card${session.done===1?'':'s'} this session.${later?' Learning cards come back after a short delay so the memory has time to settle.':' Come back tomorrow for your next reviews.'}</p>
    <button class="ghost" id="back">Back to Today</button></div>`, '');
  document.getElementById('back').onclick=endStudy;
  if(later) waitT=setTimeout(()=>{ if(layer.innerHTML) nextCard(); }, Math.max(5000, later.due-Date.now()+500));
}
function endStudy(){ clearTimeout(waitT); try{ speechSynthesis.cancel(); }catch(e){} layer.innerHTML=''; cur=null; lsWrite(); if(dirty.size||metaDirty) pushRemote(); tab='today'; render(); }
document.addEventListener('keydown',e=>{
  if(!cur || !layer.innerHTML || e.target.closest('input,textarea,select')) return;
  if(!revealed && (e.key===' '||e.key==='Enter')){ e.preventDefault(); reveal(); }
  else if(revealed && /^[1-4]$/.test(e.key)) answer(+e.key);
  else if(revealed && (e.key===' '||e.key==='Enter')){ e.preventDefault(); answer(3); }
  else if(e.key==='z'||e.key==='u') undo();
});

/* ---------- words ---------- */
let wq='', wlv=0, wlim=80;
function renderWords(){
  view.innerHTML=`<div class="wrap">
    <div><h1>Words</h1><p class="sub">${WORDS.length.toLocaleString()} words across HSK 1–6. Dots show your two directions: 汉字 → English, then English → 汉字.</p></div>
    <input class="search" id="wsearch" type="search" placeholder="Search 汉字, pinyin or English" value="${esc(wq)}" autocomplete="off" autocapitalize="off" spellcheck="false">
    <div class="chips" id="wchips">${[0,1,2,3,4,5,6].map(l=>`<button class="chip" data-l="${l}" aria-pressed="${wlv===l}">${l?'HSK '+l:'All'}</button>`).join('')}</div>
    <div id="wlist"></div></div>`;
  const inp=document.getElementById('wsearch');
  inp.oninput=()=>{ wq=inp.value; wlim=80; listWords(); };
  document.getElementById('wchips').onclick=e=>{ const b=e.target.closest('[data-l]'); if(!b) return; wlv=+b.dataset.l; wlim=80; document.querySelectorAll('#wchips .chip').forEach(x=>x.setAttribute('aria-pressed', String(+x.dataset.l===wlv))); listWords(); };
  listWords();
}
function listWords(){
  const q=wq.trim(), qs=stripTones(q).replace(/\s+/g,'');
  let list=WORDS.filter(w=>!wlv||w.l===wlv);
  if(q) list=list.filter(w=>w.s.includes(q)||(w.t&&w.t.includes(q))||stripTones(w.p).replace(/\s+/g,'').startsWith(qs)||w.e.toLowerCase().includes(q.toLowerCase()));
  const el=document.getElementById('wlist');
  if(!list.length){ el.innerHTML='<p class="note">No words match. Try pinyin without tones, like “pengyou”.</p>'; return; }
  el.innerHTML=`<div class="wl">${list.slice(0,wlim).map(w=>`<button class="wrow" data-w="${w.i}">
      <span class="h han">${esc(w.s)}</span>
      <span class="t"><div class="p">${pyWord(w.p)}</div><div class="e">${esc(w.e)}</div></span>
      <span class="dots">${DIRS.map(d=>`<i class="${cardClass(C(keyOf(w,d)))}"></i>`).join('')}</span></button>`).join('')}</div>
    ${list.length>wlim?`<button class="ghost more" id="wmore" style="width:100%;margin-top:10px">Show more (${list.length-wlim} left)</button>`:''}`;
  el.querySelectorAll('[data-w]').forEach(b=>b.onclick=()=>wordSheet(WORDS[+b.dataset.w]));
  const m=document.getElementById('wmore'); if(m) m.onclick=()=>{ wlim+=200; listWords(); };
}
function cardInfo(c){
  if(!c||c[0]===0) return 'New';
  if(c[8]) return 'Suspended';
  const due=c[2]*MIN, dd=dayOf(due)-today();
  const when = c[0]===2 ? (dd<=0?'due today':dd===1?'due tomorrow':'due in '+fmtIvl({days:dd})) : 'learning';
  return `Score ${scoreOf(c)} / ${SC().thr}${isMastered(c)?' · mastered':''}<br>${c[0]===2?'Interval '+fmtIvl({days:c[3]}):'Learning'} · ${when}<br>Reviews ${c[5]} · Lapses ${c[6]} · Ease ${Math.round(c[4]*100)}%`;
}
function wordSheet(w){
  let confirmReset=false;
  const draw=()=>{
    const sus=DIRS.every(d=>{ const c=C(keyOf(w,d)); return c&&c[8]; });
    layer.innerHTML=`<div class="scrim" id="scrim"><div class="sheet" role="dialog" aria-label="${esc(w.s)}">
      <div class="top"><span class="dirtag"><b>HSK ${w.l}</b></span><button class="iconbtn" id="sclose" aria-label="Close">✕</button></div>
      <div style="text-align:center;display:flex;flex-direction:column;gap:6px;align-items:center">
        <div class="big han" style="font-size:64px">${st().tones?hanColored(w):esc(w.s)}</div>
        <div class="py">${pyWord(w.p)} ${canSpeak?'<button class="say" id="sayw" aria-label="Play word">▶</button>':''}</div>
        <div class="en">${esc(w.e)}</div>
        <div class="meta">${w.t?`<span>Traditional <span class="han">${esc(w.t)}</span></span>`:''}${w.c?`<span>Measure word <span class="han">${esc(w.c)}</span></span>`:''}</div></div>
      ${w.x.length?`<div class="ex">${w.x.map((i,j)=>{const s=SENTS[i];return `<div class="one"><div class="zh han">${markWord(s[0],w)}</div><div class="spy">${pyHtml(s[1])}</div><div class="se">${esc(s[2])}</div>${canSpeak?`<div><button class="say" data-say="${j}">▶ Play</button></div>`:''}</div>`;}).join('')}</div>`:'<p class="note">No example sentence for this word yet.</p>'}
      <div class="stat">${DIRS.map(d=>`<div><b>${d===0?'汉字 → English':'English → 汉字'}</b>${cardInfo(C(keyOf(w,d)))}</div>`).join('')}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="ghost" id="sus">${sus?'Unsuspend':'Suspend'} this word</button>
        <button class="ghost ${confirmReset?'danger':''}" id="reset">${confirmReset?'Tap again to reset':'Reset progress'}</button></div>
    </div></div>`;
    document.getElementById('scrim').onclick=e=>{ if(e.target.id==='scrim') close(); };
    document.getElementById('sclose').onclick=close;
    const sw=document.getElementById('sayw'); if(sw) sw.onclick=()=>say(w.s);
    layer.querySelectorAll('[data-say]').forEach(b=>b.onclick=()=>say(SENTS[w.x[+b.dataset.say]][0]));
    document.getElementById('sus').onclick=()=>{ for(const d of DIRS){ const k=keyOf(w,d); const c=C(k)||blankCard(); c[8]=sus?0:1; c[7]=Math.floor(Date.now()/MIN); S.cards[k]=c; touch(k);} draw(); };
    document.getElementById('reset').onclick=()=>{ if(!confirmReset){ confirmReset=true; draw(); return; } for(const d of DIRS){ const k=keyOf(w,d); if(C(k)){ const b=blankCard(); b[7]=Math.floor(Date.now()/MIN); S.cards[k]=b; touch(k);} } toast('Progress reset for '+w.s); confirmReset=false; draw(); };
  };
  const close=()=>{ layer.innerHTML=''; listWords(); };
  draw();
}

/* ---------- settings ---------- */
function setS(patch){ Object.assign(S.settings, patch, {_t:Date.now()}); touch(); applyTheme(); }
const SC_STEP={pts:[1,-10,10], thr:[1,1,50], mult:[0.5,1,10], grad:[1,1,60], easyIvl:[1,1,365], ease:[0.1,1.3,5], easyBonus:[0.05,1,3], hardMul:[0.05,1,2], lapseMul:[0.1,0,1], maxIvl:[365,30,36500]};
function scFmt(k,v){ if(k==='pts') return (v>0?'+':v<0?'−':'')+Math.abs(v); if(k==='mult') return '×'+(+v.toFixed(1)); if(['ease','easyBonus','hardMul','lapseMul'].includes(k)) return Math.round(v*100)+'%'; if(k==='maxIvl') return fmtIvl({days:v}); if(k==='grad'||k==='easyIvl') return v+'d'; return String(v); }
function scStepper(k,i){ const v=i===undefined?SC()[k]:SC()[k][i], id='sc-'+k+(i===undefined?'':i); return `<div class="step"><button data-sck="${k}" ${i===undefined?'':`data-i="${i}"`} data-dir="-1" aria-label="Lower">−</button><output id="${id}">${scFmt(k,v)}</output><button data-sck="${k}" ${i===undefined?'':`data-i="${i}"`} data-dir="1" aria-label="Raise">+</button></div>`; }
function setSc(patch){ S.settings.sc=cleanSc({...SC(),...patch}); S.settings._t=Date.now(); touch(); }
function renderSettings(){
  const s=st(), sc=SC();
  const sw=(id,label,help,on)=>`<div class="srow"><label for="${id}">${label}${help?`<small>${help}</small>`:''}</label><input type="checkbox" class="sw" id="${id}" ${on?'checked':''}></div>`;
  const seg=(id,opts,val)=>`<div class="seg" id="${id}">${opts.map(([v,l])=>`<button data-v="${v}" aria-pressed="${v===val}">${l}</button>`).join('')}</div>`;
  const stepper=(id,val)=>`<div class="step"><button data-step="${id}" data-dv="-5" aria-label="Fewer">−</button><output id="${id}">${val}</output><button data-step="${id}" data-dv="5" aria-label="More">+</button></div>`;
  view.innerHTML=`<div class="wrap">
    <h1>Settings</h1>
    <section><h2 style="margin-bottom:8px">HSK levels</h2>
      <div class="set"><div class="lvls" id="lvls">${[1,2,3,4,5,6].map(L=>`<button data-l="${L}" aria-pressed="${s.levels.includes(L)}"><b>HSK ${L}</b><span>${LEVEL_COUNT[L]} words</span></button>`).join('')}</div></div></section>
    <section><h2 style="margin-bottom:8px">Cards</h2><div class="set">
      <div class="srow"><label>Directions<small>Each direction is its own card with its own schedule. With both, they come up in random order.</small></label></div>
      <div class="srow" style="justify-content:center">${seg('dirs',[['both','Both'],['zh','汉字 → En'],['en','En → 汉字']],s.dirs)}</div>
      <div class="srow"><label>New cards per day<small>About 10–20 a day keeps reviews manageable.</small></label>${stepper('newPerDay',s.newPerDay)}</div>
      <div class="srow"><label>Maximum reviews per day</label>${stepper('maxRev',s.maxRev)}</div>
      <div class="srow"><label>Order of new words</label>${seg('order',[['level','By level'],['random','Shuffled']],s.order)}</div>
      ${sw('pyFront','Show pinyin on the 汉字 side','Off tests reading the characters too.',s.pyFront)}
    </div></section>
    <section><h2 style="margin-bottom:8px">Scoring</h2><div class="set" id="scset">
      <div class="srow"><label>Points per answer<small>Added to the card’s score. The score never drops below 0, and Again always drops it to at most half the mastery level.</small></label></div>
      <div class="ptsgrid">${['Again','Hard','Good','Easy'].map((l,i)=>`<div><span class="c-g${i+1}">${l}</span>${scStepper('pts',i)}</div>`).join('')}</div>
      <div class="srow"><label>Mastered at score<small>Cards at or above this score count as mastered.</small></label>${scStepper('thr')}</div>
      ${sw('easyMaster','Easy marks a card as mastered','Raises the score straight to the mastery level.',sc.easyMaster)}
      <div class="srow"><label>Mastered cards come back<small>Their gaps are stretched by this factor, so they rarely appear.</small></label>${scStepper('mult')}</div>
      <div class="srow"><label>Learning steps (minutes)<small>Short repeats for new cards before they graduate.</small></label><input class="stepstxt" id="sc-steps" inputmode="numeric" value="${sc.steps.join(' ')}" aria-label="Learning steps in minutes"></div>
      <div class="srow"><label>Relearning steps (minutes)<small>Used after you press Again on a review card.</small></label><input class="stepstxt" id="sc-relearn" inputmode="numeric" value="${sc.relearn.join(' ')}" aria-label="Relearning steps in minutes"></div>
      <div class="srow"><label>First gap after Good (days)</label>${scStepper('grad')}</div>
      <div class="srow"><label>First gap after Easy (days)<small>Before the mastery stretch.</small></label>${scStepper('easyIvl')}</div>
      <div class="srow"><label>Starting ease<small>How much Good grows the gap. Applies to new cards.</small></label>${scStepper('ease')}</div>
      <div class="srow"><label>Easy bonus</label>${scStepper('easyBonus')}</div>
      <div class="srow"><label>Hard growth</label>${scStepper('hardMul')}</div>
      <div class="srow"><label>Gap kept after a lapse</label>${scStepper('lapseMul')}</div>
      <div class="srow"><label>Longest gap</label>${scStepper('maxIvl')}</div>
      <div class="srow"><label>Restore the default scoring</label><button class="ghost" id="screset">Reset</button></div>
    </div></section>
    <section><h2 style="margin-bottom:8px">Example sentences</h2><div class="set">
      ${sw('examples','Show example sentences','From the Tatoeba project. About 3 in 4 words have one.',s.examples)}
      ${sw('exPinyin','Pinyin under examples','Generated automatically, so the odd reading may be off.',s.exPinyin)}
      ${sw('exFront','Show examples before the answer','汉字 cards show the Chinese sentence; English cards show its translation.',s.exFront)}
    </div></section>
    <section><h2 style="margin-bottom:8px">Display and sound</h2><div class="set">
      ${sw('tones','Tone colours','1 <span class="tone1">red</span> · 2 <span class="tone2">orange</span> · 3 <span class="tone3">green</span> · 4 <span class="tone4">blue</span> · neutral <span class="tone5">grey</span>',s.tones)}
      ${canSpeak?sw('autoplay','Read the word aloud on reveal','Uses your phone’s built-in Chinese voice.',s.autoplay):''}
      <div class="srow"><label>Appearance</label>${seg('theme',[['system','Auto'],['light','Light'],['dark','Dark']],s.theme)}</div>
    </div></section>
    <section><h2 style="margin-bottom:8px">Your data</h2><div class="set">
      <div class="srow"><label>Sync<small data-sync>${esc(syncText())}</small></label></div>
      <div class="srow"><label>Backup<small>Copy your progress as text and keep it somewhere safe, or paste a backup to restore it.</small></label></div>
      <div class="srow" style="flex-direction:column;align-items:stretch">
        <textarea id="bk" placeholder="Paste a backup here to restore it" spellcheck="false" autocapitalize="off"></textarea>
        <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="ghost" id="bkcopy">Copy backup</button><button class="ghost" id="bkrestore">Restore from pasted text</button>${STANDALONE?'<button class="ghost" id="bksave">Save backup file</button><label class="ghost" for="bkfile" style="cursor:pointer">Open backup file</label><input type="file" id="bkfile" accept=".json,application/json,text/plain" hidden>':''}</div></div>
      <div class="srow"><label>Reset all progress<small>Clears every card and your history.</small></label><button class="ghost danger" id="wipe">Reset</button></div>
    </div></section>
    <section class="note"><h2 style="margin-bottom:6px">How scoring works</h2>
      <p style="margin:0 0 8px">Each card has a score. Every answer adds points (now ${sc.pts.map(v=>scFmt('pts',v)).join(' / ')} for Again / Hard / Good / Easy). At ${sc.thr} points a card is mastered${sc.easyMaster?', and Easy gets it there in one tap':''}. The score sets how rarely a card returns: the gap until its next review grows with each correct answer (SM-2, the method Anki uses), and mastered cards get that gap stretched ${scFmt('mult',sc.mult)} more. Again sends the card back to short relearning steps and drops its score to at most ${Math.floor(sc.thr/2)}, so it has to earn mastered status again.</p>
      <p style="margin:0 0 8px">Backups include every card’s score, gap and history, plus these scoring settings.</p>
      <p style="margin:0">Word list: HSK 2.0 levels 1–6 with pinyin and CC-CEDICT definitions. Example sentences: <a href="https://tatoeba.org" target="_blank" rel="noopener noreferrer">Tatoeba</a>, CC BY 2.0 FR. The app makes no outside requests; nothing is tracked.</p></section>
  </div>`;
  document.getElementById('lvls').onclick=e=>{ const b=e.target.closest('[data-l]'); if(!b) return; const L=+b.dataset.l; const set=new Set(st().levels); set.has(L)?set.delete(L):set.add(L); setS({levels:[...set].sort()}); b.setAttribute('aria-pressed', String(set.has(L))); };
  for(const id of ['dirs','order','theme']) document.getElementById(id).onclick=e=>{ const b=e.target.closest('[data-v]'); if(!b) return; setS({[id]:b.dataset.v}); document.querySelectorAll('#'+id+' [data-v]').forEach(x=>x.setAttribute('aria-pressed', String(x===b))); };
  view.querySelectorAll('[data-step]').forEach(b=>b.onclick=()=>{ const id=b.dataset.step, lim=id==='newPerDay'?[0,100]:[10,9995]; const v=Math.min(lim[1],Math.max(lim[0], st()[id] + +b.dataset.dv)); setS({[id]:v}); document.getElementById(id).textContent=v; });
  document.getElementById('scset').addEventListener('click',e=>{ const b=e.target.closest('[data-sck]'); if(!b) return;
    const k=b.dataset.sck, [stp,lo,hi]=SC_STEP[k], dir=+b.dataset.dir;
    if(k==='pts'){ const i=+b.dataset.i, a=SC().pts.slice(); a[i]=Math.min(hi,Math.max(lo,a[i]+dir*stp)); setSc({pts:a}); document.getElementById('sc-pts'+i).textContent=scFmt(k,a[i]); return; }
    const v=Math.min(hi,Math.max(lo,Math.round((SC()[k]+dir*stp)*100)/100)); setSc({[k]:v}); document.getElementById('sc-'+k).textContent=scFmt(k,SC()[k]); });
  document.getElementById('easyMaster').onchange=e=>setSc({easyMaster:e.target.checked});
  for(const k of ['steps','relearn']){ const el=document.getElementById('sc-'+k); el.onchange=()=>{
    const a=el.value.trim().split(/[\s,]+/).map(Number).filter(n=>isFinite(n)&&n>0).slice(0,6);
    if(!a.length){ el.value=SC()[k].join(' '); toast('Enter minutes separated by spaces, like “1 10”'); return; }
    setSc({[k]:a}); el.value=SC()[k].join(' '); toast('Steps saved'); }; }
  let scArm=false; const sr=document.getElementById('screset');
  sr.onclick=()=>{ if(!scArm){ scArm=true; sr.textContent='Tap again'; setTimeout(()=>{ scArm=false; if(sr.isConnected) sr.textContent='Reset'; },4000); return; } setSc(SC_DEFAULTS); toast('Default scoring restored'); renderSettings(); };
  for(const id of ['pyFront','examples','exPinyin','exFront','tones','autoplay']){ const el=document.getElementById(id); if(el) el.onchange=()=>setS({[id]:el.checked}); }
  const bkText=()=>JSON.stringify({app:'hsk-trainer',v:2,saved:new Date().toISOString(),cardFields:['state','step','dueMin','intervalDays','ease','reps','lapses','lastMin','suspended','score'],cards:S.cards,days:S.days,settings:S.settings});
  document.getElementById('bkcopy').onclick=()=>{ const txt=bkText(); const ta=document.getElementById('bk');
    navigator.clipboard.writeText(txt).then(()=>toast('Backup copied')).catch(()=>{ ta.value=txt; ta.select(); toast('Select all and copy the text above'); }); };
  const bs=document.getElementById('bksave'); if(bs) bs.onclick=()=>{ const a=document.createElement('a'); a.href=URL.createObjectURL(new Blob([bkText()],{type:'application/json'})); a.download='hsk-trainer-backup-'+dayKey(today())+'.json'; document.body.appendChild(a); a.click(); setTimeout(()=>{ URL.revokeObjectURL(a.href); a.remove(); },1000); };
  const bf=document.getElementById('bkfile'); if(bf) bf.onchange=()=>{ const f=bf.files[0]; if(!f) return; if(f.size>5e6){ toast('That file is too large to be a backup'); return; } f.text().then(t=>{ document.getElementById('bk').value=t; document.getElementById('bkrestore').click(); }); bf.value=''; };
  document.getElementById('bkrestore').onclick=()=>{ const ta=document.getElementById('bk'); try{ const d=JSON.parse(ta.value); if(d.app!=='hsk-trainer'||typeof d.cards!=='object') throw 0;
      S.settings={...cleanSettings(d.settings),_t:Date.now()};
      S.cards=normCards(d.cards); S.days=(d.days&&typeof d.days==='object')?d.days:{};
      for(let i=0;i<10;i++) dirty.add('c'+i); touch(); applyTheme(); toast('Progress restored'); ta.value=''; render();
    }catch(e){ toast('That text isn’t a backup from this app'); } };
  let wipeArm=false; const wb=document.getElementById('wipe');
  wb.onclick=()=>{ if(!wipeArm){ wipeArm=true; wb.textContent='Tap again to confirm'; setTimeout(()=>{ wipeArm=false; if(wb.isConnected) wb.textContent='Reset'; },4000); return; }
    S.cards={}; S.days={}; for(let i=0;i<10;i++) dirty.add('c'+i); touch(); toast('All progress cleared'); render(); };
}

applyTheme();
render();
initRemote();

/* offline support for the installed app */
if(STANDALONE && 'serviceWorker' in navigator && (location.protocol==='https:'||location.hostname==='localhost'||location.hostname==='127.0.0.1')){
  window.addEventListener('load',()=>{ navigator.serviceWorker.register('sw.js').catch(()=>{}); });
}
