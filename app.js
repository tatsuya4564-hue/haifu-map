'use strict';
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
/* 管理者アプリ（admin.html）か、配る人のアプリ（index.html）か。記録の保存場所も分ける */
const ROLE=document.documentElement.dataset.role==='admin'?'admin':'worker';
/* 配る人のアプリは「配ったら建物をタップ → 緑」だけ（SIMPLE）。__FULL は古い機能の試験用 */
const SIMPLE=ROLE==='worker'&&!window.__FULL;
const TYPE=['住宅（戸建て）','共同住宅','店舗併用住宅','店舗併用の共同住宅','建物（用途不明）','事務所・業務施設','店舗・商業施設','宿泊施設','官公庁','学校・病院など','運輸・倉庫','工場','その他の建物','小さな建物'];
const KCOL={o:'#d32f2f',m:'#fbc02d',x:'#757575'},KNAME={o:'いそう',m:'かも',x:'いなそう'};
const RECENT=60,MINZ=16,CELL=0.002;   /* MINZ: この縮尺から建物を表示・選択できる */
/* 教室。地図の中心になる場所（南教室は住所 名古屋市南区弥生町229 を2つの住所検索で確認） */
/* 教室。いまは南教室だけ（植田教室：{n:'植田教室',c:[35.13856,136.98573]}、データは buildings8.json・areas8.json に残してある） */
const ROOMS={minami:{n:'南教室',c:[35.097206,136.94133]}};
const HOME=ROOMS.minami.c;
/* 地点が入っている3次メッシュ（建物データの範囲の判定用） */
const meshOf=c=>{const la=c[0]*1.5,lo=c[1]-100,a=Math.floor(la),b=Math.floor(lo),r=(la-a)*8,q=(lo-b)*8,r2=Math.floor(r),q2=Math.floor(q);
  return String(a)+String(b)+r2+q2+Math.floor((r-r2)*10)+Math.floor((q-q2)*10)};

/* ---------- 保存 ---------- */
let db=null,S={recs:{},set:{areas:false,pale:false,view:null,name:'',srv:null,mig:'',room:'minami',adm:'',admOk:false,n:1},q:[],cur:0,pins:{}};
const openDB=()=>new Promise(res=>{try{const r=indexedDB.open(ROLE==='admin'?'tap-map-admin':'tap-map',1);r.onupgradeneeded=()=>r.result.createObjectStore('kv');r.onsuccess=()=>res(r.result);r.onerror=()=>res(null)}catch(e){res(null)}});
const idbGet=k=>new Promise(res=>{if(!db)return res(null);const q=db.transaction('kv').objectStore('kv').get(k);q.onsuccess=()=>res(q.result||null);q.onerror=()=>res(null)});
let saveWarned=false;
function save(){
  const fail=()=>{if(!saveWarned){saveWarned=true;alert('記録を保存できませんでした。「控えを書き出す」で控えを取ってください。')}};
  if(!db)return fail();
  try{const t=db.transaction('kv','readwrite');t.objectStore('kv').put(JSON.parse(JSON.stringify(S)),'state');t.onerror=t.onabort=fail}catch(e){fail()}
}

/* ---------- 日付 ---------- */
const ymd=(d=new Date())=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const daysAgo=s=>Math.round((new Date(ymd()+'T00:00')-new Date(s+'T00:00'))/864e5);
const jd=s=>`${+s.slice(5,7)}/${+s.slice(8,10)}`;
const lastDone=r=>r&&r.d&&r.d.length?r.d[r.d.length-1]:null;
const recent=r=>{const l=lastDone(r);return !!l&&daysAgo(l)<=RECENT};
/* 管理者が「配る予定」にした建物のうち、指定のあとにまだ配られていないもの */
const lastDoneT=r=>{let m=0;if(r&&r.dm)for(const d in r.dm){const e=r.dm[d];if(e[0]&&e[1]>m)m=e[1]}return m};
const isPending=r=>!!(r&&r.as&&!r.x&&!r.ban&&lastDoneT(r)<=((r.T&&r.T.as&&r.T.as[0])||0));
const isAdmin=()=>ROLE==='admin'&&!!(S.set.srv&&S.set.adm&&S.set.admOk);

/* ---------- 建物 ---------- */
let B=[],byId=new Map(),grid=new Map(),MESHES=new Set();
const gkey=(a,o)=>Math.floor(a/CELL)+','+Math.floor(o/CELL);
function addToGrid(b){const k=gkey(b.c[0],b.c[1]);let g=grid.get(k);if(!g)grid.set(k,g=[]);g.push(b)}
function decode(rows){
  for(const [id,t,fl,d] of rows){
    let a=d[0],o=d[1];const p=[[a/1e6,o/1e6]];
    for(let i=2;i<d.length;i+=2){a+=d[i];o+=d[i+1];p.push([a/1e6,o/1e6])}
    let x=0,y=0;for(const q of p){x+=q[0];y+=q[1]}
    const b={id,t,fl,p,c:[x/p.length,y/p.length]};B.push(b);byId.set(id,b);addToGrid(b);
  }
}
function syncCustom(){ /* 長押しで追加した地点 */
  for(const [id,r] of Object.entries(S.recs)){
    if(r.c&&!r.x&&!byId.has(id)){const b={id,custom:true,c:r.c};byId.set(id,b);B.push(b);addToGrid(b)}
  }
}
function inBounds(bounds){
  const out=[],s=bounds.getSouth(),n=bounds.getNorth(),w=bounds.getWest(),e=bounds.getEast();
  for(let i=Math.floor(s/CELL);i<=Math.floor(n/CELL);i++)for(let j=Math.floor(w/CELL);j<=Math.floor(e/CELL);j++){
    const g=grid.get(i+','+j);if(g)for(const b of g)if(byId.get(b.id)===b)out.push(b);
  }
  return out;
}

/* ---------- 地図 ---------- */
const map=L.map('map',{zoomControl:false,minZoom:12,maxZoom:21,zoomSnap:.25,tapHold:true,bounceAtZoomLimits:false});
const osm=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxNativeZoom:19,maxZoom:21,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'});
map.attributionControl.setPrefix(false);
map.createPane('areas').style.zIndex=350;map.createPane('bld').style.zIndex=420;map.createPane('hl').style.zIndex=430;
const areaR=L.canvas({pane:'areas',padding:.5}),bldR=L.canvas({pane:'bld',padding:.3}),hlR=L.svg({pane:'hl'});
const areaG=L.layerGroup(),bldG=L.layerGroup().addTo(map),hlG=L.layerGroup().addTo(map),meG=L.layerGroup().addTo(map);
let selected=null,mode='view',pendN=1;

function style(b,r){
  const apt=b.t===1||b.t===3,non=b.t>=5;
  const s={renderer:bldR,pane:'bld',interactive:false,color:apt?'#6a1b9a':non?'#9e9e9e':'#455a64',weight:apt?2:1,fillColor:apt?'#8e24aa':non?'#9e9e9e':'#607d8b',fillOpacity:apt?.14:non?(b.t===13?.12:.22):.07,dashArray:null};
  if(!r)return s;
  if(r.k){s.fillColor=KCOL[r.k];s.fillOpacity=.7}
  if(lastDone(r)){s.color='#1b5e20';s.weight=recent(r)?4:2.5;if(!recent(r))s.dashArray='4 4';else if(!r.k){s.fillColor='#66bb6a';s.fillOpacity=.45}}
  if(isPending(r)){s.color='#e65100';s.weight=3;s.dashArray=null;if(!r.k){s.fillColor='#ff9800';s.fillOpacity=.6}}
  if(r.ban){s.color='#000';s.fillColor='#000';s.fillOpacity=.75;s.weight=2;s.dashArray=null}
  return s;
}
const mark=(c,cls,ch)=>L.marker(c,{interactive:false,keyboard:false,icon:L.divIcon({className:'mk '+cls,html:ch,iconSize:[22,22]})});
let shown=new Map();
function drawOne(b){
  const old=shown.get(b.id);if(old){old.forEach(l=>bldG.removeLayer(l));shown.delete(b.id)}
  if(byId.get(b.id)!==b)return;
  const r=S.recs[b.id],ls=[],z=map.getZoom();
  if(z>=MINZ){
    if(b.custom){const s=style(b,r);ls.push(L.circleMarker(b.c,{...s,radius:11,fillOpacity:r&&(r.k||r.ban||recent(r))?.85:.35}))}
    else ls.push(L.polygon(b.p,style(b,r)));
    if(r&&r.ban)ls.push(mark(b.c,'b','×'));else if(r&&recent(r))ls.push(mark(b.c,'d','✓'));
  }else if(r&&(r.k||r.ban||recent(r)||isPending(r))){
    ls.push(L.circleMarker(b.c,{renderer:bldR,pane:'bld',interactive:false,radius:4,weight:recent(r)?3:1,color:recent(r)?'#1b5e20':'#fff',fillColor:r.ban?'#000':r.k?KCOL[r.k]:isPending(r)?'#ff9800':'#66bb6a',fillOpacity:1}));
  }
  if(ls.length){ls.forEach(l=>bldG.addLayer(l));shown.set(b.id,ls)}
}
function draw(){
  bldG.clearLayers();shown=new Map();
  const z=map.getZoom();$('#hint').hidden=z>=MINZ||mode==='as';
  const bounds=map.getBounds().pad(.15);
  if(z>=MINZ)inBounds(bounds).forEach(drawOne);
  else for(const id in S.recs){const b=byId.get(id);if(b&&bounds.contains(b.c))drawOne(b)}
  highlight();
}
function highlight(){
  hlG.clearLayers();if(!selected)return;
  const o={renderer:hlR,pane:'hl',interactive:false,color:'#0a84ff',weight:5,fill:false};
  hlG.addLayer(selected.custom?L.circleMarker(selected.c,{...o,radius:15}):L.polygon(selected.p,o));
}

/* タップした場所の建物を探す（少し外れても一番近い建物を選ぶ） */
function hit(latlng){
  const pt=map.latLngToContainerPoint(latlng),tol=18;
  const cand=inBounds(L.latLngBounds(latlng,latlng).pad(0).extend([latlng.lat+.001,latlng.lng+.0012]).extend([latlng.lat-.001,latlng.lng-.0012]));
  let best=null,bd=Infinity,bestIn=null,ba=Infinity;
  for(const b of cand){
    if(b.custom){const d=pt.distanceTo(map.latLngToContainerPoint(b.c))-12;if(d<bd&&d<=tol){bd=Math.max(d,0);best=b}if(d<=0)return b;continue}
    const q=b.p.map(p=>map.latLngToContainerPoint(p));
    let inside=false,md=Infinity,area=0;
    for(let i=0,j=q.length-1;i<q.length;j=i++){
      const a=q[i],c=q[j];
      if((a.y>pt.y)!==(c.y>pt.y)&&pt.x<(c.x-a.x)*(pt.y-a.y)/(c.y-a.y)+a.x)inside=!inside;
      md=Math.min(md,L.LineUtil.pointToSegmentDistance(pt,a,c));area+=c.x*a.y-a.x*c.y;
    }
    if(inside){area=Math.abs(area);if(area<ba){ba=area;bestIn=b}}
    else{const m=md+(b.t>=5?10:0);if(m<bd&&md<=tol){bd=m;best=b}}
  }
  return bestIn||best;
}

/* ---------- 記録（できごと＝イベントを積み重ねる方式） ----------
   1回の操作を1つの「できごと」にして、端末の中で畳み込んで今の状態を作る。
   同じ項目を2人が変えたときは、あとの時刻のほうが勝つ。共有するときは、このできごとをそのまま送る。 */
const isEmpty=r=>!r.k&&!r.ban&&!r.memo&&!(r.d&&r.d.length)&&!r.c&&!r.as;
let lastT=0;
const nowT=()=>{const t=Date.now();lastT=t>lastT?t:lastT+1;return lastT};
const uid=()=>nowT().toString(36)+Math.random().toString(36).slice(2,8);
const newer=(o,t,e)=>!o||t>o[0]||(t===o[0]&&e>o[1]);
const KINDS=['k','ban','memo','d','c','del','asg','inq'];
const cOf=id=>{const b=byId.get(id);return b?b.c:(S.recs[id]&&S.recs[id].c)||null};

/* 昔の記録（時刻の情報がないもの）を新しい形にそろえる */
function normalize(r){
  if(r.T)return r;
  const u=r.u||0;r.T={};r.dm={};
  if(r.k)r.T.k=[u,''];if(r.ban)r.T.ban=[u,''];if(r.memo)r.T.memo=[u,''];if(r.c)r.T.c=[u,''];
  for(const d of r.d||[])r.dm[d]=[1,u,'','',''];
  return r;
}

/* 配る建物の指定（まとめて）。建物ごとに、あとの時刻が勝つ。変わった建物のIDの配列を返す */
function applyAsg(ev){
  const v=ev.v;if(!v||typeof v.on!=='boolean'||!Array.isArray(v.ids)||v.ids.length>500)return false;
  const t=ev.t,e=ev.e,out=[];
  for(const id of v.ids){
    if(typeof id!=='string'||!/^[\w.\-]{1,40}$/.test(id)||id==='__proto__')continue;
    const r=S.recs[id]||{d:[]};normalize(r);if(r.x)continue;
    if(!newer(r.T.as,t,e))continue;
    r.T.as=[t,e];r.as=v.on;r.u=Math.max(r.u||0,t);S.recs[id]=r;out.push(id);
  }
  return out.length?out:false;
}
/* 問い合わせのピン（管理者だけ）。ピンごとに、あとの時刻が勝つ */
function applyInq(ev){
  const p=S.pins[ev.b];if(p&&!newer(p.T,ev.t,ev.e))return false;
  const v=ev.v;
  if(v===null)S.pins[ev.b]={del:1,T:[ev.t,ev.e]};
  else{
    if(!v||!Array.isArray(v.c)||v.c.length!==2||!isFinite(v.c[0])||!isFinite(v.c[1])||!/^\d{4}-\d\d-\d\d$/.test(v.date))return false;
    const s2=(x,n)=>typeof x==='string'?x.slice(0,n):'';
    S.pins[ev.b]={c:[+v.c[0],+v.c[1]],date:v.date,grade:s2(v.grade,10),via:s2(v.via,10),res:s2(v.res,10),memo:s2(v.memo,200),a:s2(ev.a,40),w:s2(ev.w,20),T:[ev.t,ev.e]};
  }
  clearTimeout(applyInq.t);applyInq.t=setTimeout(()=>{drawPins();save()},50);
  return false;
}
/* できごとを1件反映する。変わったら、変わった建物のIDの配列（なければ false） */
function applyEv(ev){
  if(!ev||typeof ev!=='object'||typeof ev.b!=='string'||!/^[\w.\-]{1,40}$/.test(ev.b)||ev.b==='__proto__')return false;
  if(typeof ev.e!=='string'||!(ev.t>=1e12)||!KINDS.includes(ev.f))return false;
  if(ev.f==='asg')return applyAsg(ev);
  if(ev.f==='inq')return applyInq(ev);
  const had=S.recs[ev.b],r=had||{d:[]};normalize(r);
  const T=r.T,f=ev.f,t=ev.t,e=ev.e;
  if(r.x&&f!=='del')return false;
  let ch=false;
  if(f==='k'){
    if((ev.v===null||['o','m','x'].includes(ev.v))&&newer(T.k,t,e)){T.k=[t,e];r.k=ev.v;ch=true}
  }else if(f==='ban'){
    if(typeof ev.v==='boolean'&&newer(T.ban,t,e)){T.ban=[t,e];r.ban=ev.v;ch=true}
  }else if(f==='memo'){
    if(typeof ev.v==='string'&&newer(T.memo,t,e)){T.memo=[t,e];r.memo=ev.v.slice(0,200);ch=true}
  }else if(f==='d'){
    const v=ev.v;
    if(v&&typeof v.date==='string'&&/^\d{4}-\d\d-\d\d$/.test(v.date)){
      const o=r.dm[v.date];
      const n=Math.min(9999,Math.max(1,parseInt(v.n,10)||1));
      if(!o||newer([o[1],o[2]],t,e)){r.dm[v.date]=[v.on?1:0,t,e,String(ev.w||'').slice(0,20),String(ev.a||'').slice(0,40),n];ch=true}
    }
    if(ch)r.d=Object.keys(r.dm).filter(k=>r.dm[k][0]).sort();
  }else if(f==='c'){
    if(Array.isArray(ev.v)&&ev.v.length===2&&ev.v.every(Number.isFinite)&&newer(T.c,t,e)){T.c=[t,e];r.c=[ev.v[0],ev.v[1]];ch=true}
  }else if(f==='del'){
    if(!r.x){r.x=1;T.del=[t,e];ch=true;const b=byId.get(ev.b);if(b&&b.custom){byId.delete(ev.b);const i=B.indexOf(b);if(i>=0)B.splice(i,1)}}
  }
  if(!ch)return false;
  r.u=Math.max(r.u||0,t);S.recs[ev.b]=r;return [ev.b];
}
/* まとめて反映して、画面を直す */
function applyEvs(evs){
  const touched=new Set();
  for(const ev of evs){const r=applyEv(ev);if(r)for(const id of r)touched.add(id)}
  if(!touched.size)return;
  syncCustom();
  if(touched.size>200)draw();
  else for(const id of touched){const b=byId.get(id);if(b)drawOne(b)}
  if(selected&&touched.has(selected.id)){if(byId.get(selected.id)===selected)fillSheet();else closeSheet()}
  updateCount();save();
}
function mkEv(id,f,v,c){return {e:uid(),t:nowT(),w:S.set.name||'',b:id,f,v,a:areaOf(c||cOf(id))}}
/* 画面からの操作。元に戻す関数を返す */
function op(b,f,v){
  const r=S.recs[b.id]||{};let prev;
  if(f==='k')prev=r.k||null;else if(f==='ban')prev=!!r.ban;else if(f==='memo')prev=r.memo||'';
  else if(f==='d')prev={date:v.date,on:!!(r.d&&r.d.includes(v.date)),n:(r.dm&&r.dm[v.date]&&r.dm[v.date][5])||1};
  const ev=mkEv(b.id,f,v);
  if(S.set.srv)S.q.push(ev);
  applyEvs([ev]);queueSync();
  return prev===undefined?null:()=>op(b,f,prev);
}
/* いま持っている記録を、できごとの形に直す（共有を始めるとき・控えを読み込むとき） */
function recEvents(id,r,fb=Date.now()){
  const out=[],T=r.T||{},u=r.u||0,c=(byId.get(id)||{}).c||r.c||null;
  const ft=k=>{const t=T[k]?T[k][0]:u;return t>=1e12?t:fb};
  const E=(f,v,t,w,a)=>out.push({e:uid(),t,w:w||S.set.name||'',b:id,f,v,a:a||areaOf(c)});
  if(r.x)return out;
  if(r.c)E('c',r.c,ft('c'));
  if(r.k)E('k',r.k,ft('k'));
  if(r.ban)E('ban',true,ft('ban'));
  if(r.memo)E('memo',r.memo,ft('memo'));
  if(r.dm){for(const d in r.dm)if(r.dm[d][0])E('d',{date:d,on:true,n:r.dm[d][5]||1},r.dm[d][1]>=1e12?r.dm[d][1]:fb,r.dm[d][3],r.dm[d][4])}
  else for(const d of r.d||[])E('d',{date:d,on:true,n:(r.dn&&r.dn[d])||1},ft('d'));
  return out;
}
function updateCount(){
  const t=ymd(),mine=S.set.srv&&S.set.name;let n=0,m=0;
  for(const id in S.recs){const r=S.recs[id];if(r.x||!r.dm||!r.dm[t]||!r.dm[t][0])continue;if(!mine||r.dm[t][3]===S.set.name){n++;m+=r.dm[t][5]||1}}
  $('#count').textContent=`今日 ${n}件`+(m!==n?`（${m}枚）`:'');
}

let undo=null,toastTimer=0;
function toast(text,fn){
  undo=fn||null;const el=$('#toast');el.querySelector('span').textContent=text;el.querySelector('button').hidden=!fn;el.hidden=false;
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.hidden=true,SIMPLE?8000:6000);
}
$('#toast button').onclick=()=>{if(undo)undo();undo=null;$('#toast').hidden=true};

function stamp(b){
  const r=S.recs[b.id],today=ymd();
  if(mode==='done'){
    if(r&&r.ban)return toast('投函禁止の建物です');
    const had=!!(r&&(r.d||[]).includes(today)),who=had&&r.dm[today][3];
    if(who&&S.set.name&&who!==S.set.name)return toast(SIMPLE?`${who}さんが今日配った建物です`:`${who}さんが今日配っています（取り消すときは「くわしく」から）`);
    toast(had?'今日の「配った」を取り消しました':SIMPLE?'配った にしました':`配った にしました（${S.set.n||1}枚）`,op(b,'d',{date:today,on:!had,n:S.set.n||1}));
  }else{
    const had=!!(r&&r.k==='o');
    toast(had?'「いそう」を消しました':'「いそう」にしました',op(b,'k',had?null:'o'));
  }
}

/* ---------- 建物の画面 ---------- */
function openSheet(b){
  pendN=S.set.n||1;flushMemo();$('#sMemo').blur();selected=b;$('#toast').hidden=true;fillSheet();$('#sheet').hidden=false;highlight();
  const h=$('#sheet').offsetHeight,pt=map.latLngToContainerPoint(b.c),visible=map.getSize().y+$('#bar').offsetHeight-h;
  if(pt.y>visible-50)map.panBy([0,pt.y-visible/2],{animate:true});
}
function fillSheet(){
  const b=selected,r=S.recs[b.id]||{};
  $('#sTitle').textContent=b.custom?'追加した地点':TYPE[b.t];
  $('#sSub').textContent=b.custom?'地図に建物がなかった場所':b.fl?`${b.fl}階建て（2021年調査）`:'';
  $$('#sKids button').forEach(x=>x.classList.toggle('on',r.k===x.dataset.k));
  const today=(r.d||[]).includes(ymd());
  const e0=r.dm&&r.dm[ymd()],nn=today&&e0?(e0[5]||1):pendN;$('#sN').textContent=nn;
  const aso=$('#sAs');aso.hidden=!isAdmin();aso.textContent=r.as?'配る予定から外す':'配る予定にする';aso.classList.toggle('on',!!r.as);
  $('#sDone').classList.toggle('on',today);$('#sDone').textContent=today?'✓ 今日 配った':'配った';$('#sDone').disabled=!!r.ban&&!today;
  $('#sBan').classList.toggle('on',!!r.ban);
  const d=r.d||[],who=x=>{const w=r.dm&&r.dm[x]&&r.dm[x][3];return jd(x)+(w?`（${w}）`:'')};
  $('#sHist').textContent=d.length?`配った日：${d.slice(-5).reverse().map(who).join('、')}${d.length>5?' ほか':''}（${d.length}回）`:'まだ配っていません';
  if(!memoP&&document.activeElement!==$('#sMemo'))$('#sMemo').value=r.memo||'';
  $('#sDel').hidden=!b.custom;
}
function closeSheet(){if($('#sheet').hidden)return;flushMemo();$('#sMemo').blur();$('#sheet').hidden=true;selected=null;highlight()}
$('#sClose').onclick=closeSheet;
$$('#sKids button').forEach(x=>x.onclick=()=>{const r=S.recs[selected.id]||{};op(selected,'k',r.k===x.dataset.k?null:x.dataset.k)});
$('#sDone').onclick=()=>{const r=S.recs[selected.id]||{},t=ymd();op(selected,'d',{date:t,on:!(r.d&&r.d.includes(t)),n:pendN})};
const stepN=dx=>{
  const r=S.recs[selected.id]||{},t=ymd(),e=r.dm&&r.dm[t],has=!!(e&&e[0]);
  const n=Math.min(9999,Math.max(1,(has?(e[5]||1):pendN)+dx));
  if(has)op(selected,'d',{date:t,on:true,n});else{pendN=n;fillSheet()}
};
$('#sNm').onclick=()=>stepN(-1);$('#sNp').onclick=()=>stepN(1);
$('#sAs').onclick=()=>{if(!isAdmin())return;const r=S.recs[selected.id]||{};asgSave([selected.id],!r.as,'建物')};
$('#sBan').onclick=()=>{const r=S.recs[selected.id]||{};op(selected,'ban',!r.ban)};
/* メモは、入力が止まってから1件のできごととして記録する */
let memoP=null,memoTimer=0;
function flushMemo(){clearTimeout(memoTimer);if(!memoP)return;const {b,v}=memoP;memoP=null;if(byId.get(b.id)===b&&((S.recs[b.id]||{}).memo||'')!==v)op(b,'memo',v)}
$('#sMemo').oninput=e=>{memoP={b:selected,v:e.target.value};clearTimeout(memoTimer);memoTimer=setTimeout(flushMemo,900)};
$('#sMemo').onblur=flushMemo;
$('#sDel').onclick=async()=>{
  if(!await askYes('この地点と記録を削除しますか？（共有している場合は全員の画面から消えます）'))return;
  const b=selected;flushMemo();closeSheet();op(b,'del',true);
};

map.on('click',e=>{
  if(mode==='as'){asTap(e.latlng);return}
  if(!$('#sheet').hidden){const b=map.getZoom()>=MINZ&&hit(e.latlng);if(b&&b!==selected)openSheet(b);else closeSheet();return}
  if(map.getZoom()<MINZ){map.setView(e.latlng,MINZ+1);return}
  const b=hit(e.latlng);if(!b)return;
  if(mode==='view')openSheet(b);else stamp(b);
});
map.on('contextmenu',async e=>{
  if(SIMPLE||mode==='as'||map.getZoom()<MINZ)return;
  const b=hit(e.latlng);if(b)return openSheet(b);
  if(!await askYes('ここに地点を追加しますか？（地図に建物がない場合）'))return;
  const id='c'+Date.now().toString(36)+Math.random().toString(36).slice(2,5),c=[+e.latlng.lat.toFixed(6),+e.latlng.lng.toFixed(6)];
  const ev=mkEv(id,'c',c,c);if(S.set.srv)S.q.push(ev);applyEvs([ev]);queueSync();
  const n=byId.get(id);if(n){drawOne(n);openSheet(n)}
});

/* ---------- モード ---------- */
const HELP={view:'建物をタップすると入力画面が出ます',o:'生徒がいそうな建物をどんどんタップ',done:'投函した建物をタップ（オレンジ＝配る予定）',done0:'配ったら建物をタップ → 緑に（もう一度タップで取り消し）',as:'管理者：配る建物を決めます'};
function setMode(m){
  if(m==='as'&&!isAdmin())m='view';
  if(SIMPLE)m='done';
  mode=m;closeSheet();$$('.modes button').forEach(b=>b.classList.toggle('on',b.dataset.mode===m));$('#modeHelp').textContent=HELP[m];
  asUi();
}
$$('.modes button').forEach(b=>b.onclick=()=>setMode(b.dataset.mode));
$('#zin').onclick=()=>map.zoomIn(.5);$('#zout').onclick=()=>map.zoomOut(.5);


/* ---------- 管理者：配る建物を決める ---------- */
const RESID=b=>!!b&&(b.custom||b.t<=3);   /* 住宅（戸建て・共同住宅・店舗併用）だけを指定の対象にする */
let asTool='area',asOn=true,bndG=null,asPoints=null;
function updateAdmin(){
  $('[data-mode=as]').hidden=true;
  if(ROLE!=='admin'){$('#admSec').hidden=true;return}
  const a=isAdmin();
  $('.modes').hidden=true;$('.amodes').hidden=!a;$('#admWarn').hidden=a;
  $('[data-tab=area]').hidden=!a;
  if(a&&mode!=='as')setMode('as');
  if(!a&&mode==='as')setMode('view');
  const on=!!S.set.adm;
  $('#admOff').hidden=!on;$('#admBox').hidden=on;
  $('#admState').textContent=on?(S.set.admOk?'管理者です':'管理者コードが確認できません'):'';
  const sa=$('#sAs');if(sa)sa.hidden=!isAdmin()||$('#sheet').hidden;
  save();
}
function asUi(){
  const on=mode==='as';
  $('#asBar').hidden=!on;
  $$('.amodes button').forEach(b=>b.classList.toggle('on',on&&b.dataset.t===asTool));
  $$('#asDir button').forEach(b=>b.classList.toggle('on',(b.dataset.on==='1')===asOn));
  $('#lasso').hidden=true;
  if(!(on&&asTool==='quad'))quadClear();
  $('#quadReset').hidden=!(on&&asTool==='quad'&&quadPts.length);
  $('#quadOk').hidden=!(on&&asTool==='quad'&&quadPts.length>=4);if(on&&asTool==='quad'&&quadPts.length>=4)quadCount();
  drawPins();
  const help={area:'町丁目をタップ → 中の住宅がまとめてオレンジに',bld:'建物をタップ → 1軒ずつオレンジに',quad:quadPts.length>=4?'点を指で動かして形を直せます。よければ「確定」':`四角の角を4つ、地図で押す（あと${4-quadPts.length}点）`,pin:'住所から、または地図を押してピンを刺します。ピンを押すと見直し・削除、ドラッグで場所を直せます'};
  $('#asHelp').textContent=help[asTool];
  showBounds(on&&asTool==='area');
  if(on&&map.getZoom()<MINZ-1&&asTool!=='area')toast('拡大すると建物の色が見えます');
}
async function showBounds(on){
  if(!on){if(bndG)map.removeLayer(bndG);return}
  if(!await loadAreas())return;
  if(!bndG){
    bndG=L.layerGroup();
    for(const [name,v,rings] of areas)bndG.addLayer(L.polygon(rings,{renderer:areaR,pane:'areas',interactive:false,weight:2,color:'#e65100',dashArray:'6 5',fill:false,opacity:.8}));
  }
  if(mode==='as'&&asTool==='area')bndG.addTo(map);
}
$$('.amodes button').forEach(b=>b.onclick=()=>{
  if(!isAdmin())return;
  if(b.dataset.t==='list'){openAreaList();return}
  if(b.dataset.t==='pin'){asTool='pin';setMode('as');openPin(null,null);return}
  asTool=b.dataset.t;setMode('as');
});
$$('#asDir button').forEach(b=>b.onclick=()=>{asOn=b.dataset.on==='1';asUi()});

/* 指定（または解除）をできごととして記録する。500軒ごとに1件 */
function asgSave(ids,on,label){
  if(!isAdmin()){toast('管理者のみ使えます');return null}
  ids=ids.filter(id=>{const r=S.recs[id];return on?!(r&&r.as):!!(r&&r.as)});
  if(!ids.length){toast(on?'すでに配る予定です':'配る予定の建物がありません');return null}
  const mk=(on2,list)=>{const out=[];for(let i=0;i<list.length;i+=500)out.push({e:uid(),t:nowT(),w:S.set.name||'',b:'g'+uid(),f:'asg',v:{on:on2,ids:list.slice(i,i+500),label:String(label||'').slice(0,40)},a:String(label||'').slice(0,40)});return out};
  const run=(on2,list)=>{const evs=mk(on2,list);if(S.set.srv)S.q.push(...evs);applyEvs(evs);queueSync()};
  run(on,ids);
  toast(`${label}：${ids.length}軒を${on?'配る予定にしました':'配る予定から外しました'}`,()=>run(!on,ids));
  return ids.length;
}
const inPoly=(poly,y,x)=>{let ins=false;for(let a=0,k=poly.length-1;a<poly.length;k=a++){const p=poly[a],q=poly[k];if((p[1]>x)!==(q[1]>x)&&y<(q[0]-p[0])*(x-p[1])/(q[1]-p[1])+p[0])ins=!ins}return ins};
async function asTap(ll){
  if(asTool==='quad'){quadAdd(ll);return}
  if(asTool==='pin'){if(pinPick&&pinEdit){pinPick=false;pinPlace([ll.lat,ll.lng]);$('#pnWhere').textContent='地図で押した場所にピンを置きました';$('#pinBox').hidden=false;return}openPin(null,[ll.lat,ll.lng]);return}
  if(asTool==='bld'){
    if(map.getZoom()<MINZ){map.setView(ll,MINZ+1);return}
    const b=hit(ll);if(!b)return;
    if(!RESID(b))return toast('住宅ではない建物です（店舗・工場など）');
    const r=S.recs[b.id]||{};if(r.ban&&asOn)return toast('投函禁止の建物です');
    asgSave([b.id],asOn,'建物');return;
  }
  if(!await loadAreas())return toast('町丁目のデータを読み込めませんでした');
  const name=areaOf([ll.lat,ll.lng]);if(!name)return toast('この場所は町丁目の範囲外です');
  const i=areas.findIndex(a=>a[0]===name);
  hlG.clearLayers();hlG.addLayer(L.polygon(areas[i][2],{renderer:hlR,pane:'hl',interactive:false,color:'#e65100',weight:5,fill:false}));
  setTimeout(()=>{hlG.clearLayers();highlight()},1500);
  const n=await asArea(name,asOn);
  if(!n)toast(asOn?`${name}は、すべて配る予定です`:`${name}に配る予定の建物はありません`);
}
/* 町丁目ごとの住宅（初回だけ計算） */
let areaHomes=null;
async function homesByArea(){
  if(areaHomes)return areaHomes;
  if(!await loadAreas())return null;
  const m=new Map();
  for(const b of B){if(byId.get(b.id)!==b||!RESID(b))continue;const a=areaOf(b.c);if(!a)continue;let l=m.get(a);if(!l)m.set(a,l=[]);l.push(b.id)}
  return areaHomes=m;
}
async function asArea(name,on){
  const m=await homesByArea();if(!m)return null;
  const ids=(m.get(name)||[]).filter(id=>{const r=S.recs[id];return !(on&&r&&(r.ban||r.x))});
  return asgSave(ids,on,name);
}
/* 4点で囲む：地図で4つの角を押すと、その四角の中の住宅を指定 */
let quadPts=[];const quadG=L.layerGroup().addTo(map);
function quadDraw(){
  quadG.clearLayers();
  const pts=quadSorted();
  const four=quadPts.length>=4;
  quadPts.forEach((p,i)=>{
    const m=L.marker(p,{interactive:four,draggable:four,pane:'hl',icon:L.divIcon({className:'qpt'+(four?' drag':''),html:String(i+1),iconSize:four?[40,40]:[30,30],iconAnchor:four?[20,20]:[15,15]})});
    if(four){
      m.on('drag',e=>{const l=e.target.getLatLng();quadPts[i]=[l.lat,l.lng];quadPoly()});
      m.on('dragend',()=>{quadPoly();quadCount()});
    }
    quadG.addLayer(m);
  });
  quadPoly();
}
let quadPolyL=null;
function quadPoly(){
  if(quadPolyL){quadG.removeLayer(quadPolyL);quadPolyL=null}
  const pts=quadSorted();if(pts.length<2)return;
  quadPolyL=L.polygon(pts,{renderer:hlR,pane:'hl',interactive:false,color:'#e65100',weight:3,dashArray:pts.length<4?'6 6':null,fillColor:'#ff9800',fillOpacity:pts.length<4?.08:.2});
  quadG.addLayer(quadPolyL);
}
/* 四角の中の住宅 */
function quadIds(){
  const poly=quadSorted(),la=poly.map(p=>p[0]),lo=poly.map(p=>p[1]);
  const bounds=L.latLngBounds([Math.min(...la),Math.min(...lo)],[Math.max(...la),Math.max(...lo)]);
  const ids=[];
  for(const b of inBounds(bounds)){
    if(!RESID(b)||!inPoly(poly,b.c[0],b.c[1]))continue;
    const r=S.recs[b.id];if(asOn&&r&&(r.ban||r.x))continue;ids.push(b.id);
  }
  return {ids,c:bounds.getCenter()};
}
function quadCount(){
  const {ids}=quadIds();
  const n=ids.filter(id=>{const r=S.recs[id];return asOn?!(r&&r.as):!!(r&&r.as)}).length;
  $('#quadOk').textContent=`この範囲で確定（${n}軒を${asOn?'配る予定に':'外す'}）`;
}
/* 押した順に関係なく、ねじれない四角にする（中心から見た角度の順） */
function quadSorted(){
  if(quadPts.length<3)return quadPts.slice();
  const cy=quadPts.reduce((a,p)=>a+p[0],0)/quadPts.length,cx=quadPts.reduce((a,p)=>a+p[1],0)/quadPts.length;
  return quadPts.slice().sort((a,b)=>Math.atan2(a[0]-cy,(a[1]-cx)*Math.cos(cy*Math.PI/180))-Math.atan2(b[0]-cy,(b[1]-cx)*Math.cos(cy*Math.PI/180)));
}
function quadClear(){quadPts=[];quadG.clearLayers();quadPolyL=null;const q=$('#quadReset');if(q)q.hidden=true;const k=$('#quadOk');if(k)k.hidden=true}
function quadAdd(ll){
  if(quadPts.length>=4){toast('点を指で動かして形を直し、「この範囲で確定」を押してください');return}
  quadPts.push([ll.lat,ll.lng]);quadDraw();
  if(quadPts.length>=4)quadCount();
  asUi();
}
function quadOk(){
  if(quadPts.length<4)return;
  const {ids,c}=quadIds();
  const n=ids.length?asgSave(ids,asOn,areaOf([c.lat,c.lng])||'囲んだ範囲'):null;
  if(!ids.length)toast('囲んだ中に住宅がありません');
  if(n||!ids.length){quadClear();asUi()}
}
$('#quadOk').onclick=quadOk;
$('#quadReset').onclick=()=>{quadClear();asUi()};
/* ---------- 問い合わせのピン（管理者アプリだけ。配る人の端末には届かない） ---------- */
const pinG=L.layerGroup().addTo(map);
let pinEdit=null;
function drawPins(){
  pinG.clearLayers();
  if(ROLE!=='admin')return;
  const drag=mode==='as'&&asTool==='pin';
  for(const id in S.pins){
    const p=S.pins[id];if(p.del)continue;
    const cls=p.res==='入会'?'ok':p.res==='体験予約'?'tr':p.res==='見送り'?'ng':'';
    const m=L.marker(p.c,{zIndexOffset:1000,draggable:drag,icon:L.divIcon({className:'qpin '+cls,html:'<b><i>問</i></b>',iconSize:[34,42],iconAnchor:[17,40]})});
    m.on('click',e=>{L.DomEvent.stopPropagation(e);openPin(id)});
    if(drag)m.on('dragend',e=>{const l=e.target.getLatLng();const q=S.pins[id];savePin(id,{c:[l.lat,l.lng],date:q.date,grade:q.grade,via:q.via,res:q.res,memo:q.memo});toast('ピンの場所を直しました')});
    pinG.addLayer(m);
  }
}
const PIN_OPTS={grade:['未就学','小1','小2','小3','小4','小5','小6','中学生','不明'],via:['電話','LINE','来校','Web','その他'],res:['検討中','体験予約','入会','見送り']};
function segFill(id,list,val){
  const box=$(id);box.textContent='';
  for(const o of list){const b=document.createElement('button');b.type='button';b.textContent=o;b.classList.toggle('on',o===val);b.onclick=()=>{$$(id+' button').forEach(x=>x.classList.toggle('on',x===b))};box.append(b)}
}
const segVal=id=>{const b=$(id+' button.on');return b?b.textContent:''};
function openPin(id,c){
  if(ROLE!=='admin'||!isAdmin())return;
  const p=id?S.pins[id]:null;if(id&&(!p||p.del))return;
  if(pinEdit&&pinEdit.tmp)pinG.removeLayer(pinEdit.tmp);
  pinEdit={id:id||('q'+Date.now().toString(36)+Math.random().toString(36).slice(2,6)),c:p?p.c:c};
  $('#pnTitle').textContent=p?'問い合わせ（見直し）':'問い合わせを登録';
  $('#pnArea').textContent=pinEdit.c?(areaOf(pinEdit.c)||'町丁目の範囲外')+(p&&p.w?`　登録：${p.w}`:''):'';
  $('#pnDate').value=p?p.date:ymd();
  segFill('#pnGrade',PIN_OPTS.grade,p?p.grade:'');segFill('#pnVia',PIN_OPTS.via,p?p.via:'');segFill('#pnRes',PIN_OPTS.res,p?p.res:'検討中');
  $('#pnMemo').value=p?p.memo:'';$('#pnDel').hidden=!p;
  $('#pnAddrRow').hidden=!!p;$('#pnAddr').value='';$('#pnHits').textContent='';
  $('#pnWhere').textContent=p?'':c?'地図で押した場所にピンを置きました':'住所を入れて「探す」を押してください';
  $('#pinBox').hidden=false;
  if(!p&&c)pinPlace(c);
  if(!p&&!c)setTimeout(()=>$('#pnAddr').focus(),80);
}
function pinPlace(c){
  pinEdit.c=c;
  if(pinEdit.tmp)pinG.removeLayer(pinEdit.tmp);
  pinG.addLayer(pinEdit.tmp=L.marker(c,{zIndexOffset:1000,interactive:false,icon:L.divIcon({className:'qpin new',html:'<b><i>問</i></b>',iconSize:[34,42],iconAnchor:[17,40]})}));
  $('#pnArea').textContent=areaOf(c)||'町丁目の範囲外';
}
/* 住所からピンの場所を探す（国土地理院の住所検索。住所の文字は保存しない） */
async function pinFind(){
  const q0=$('#pnAddr').value.trim().replace(/\s+/g,'');if(!q0)return;
  const c0=ROOMS[S.set.room].c,hits=$('#pnHits');hits.textContent='';$('#pnWhere').textContent='探しています…';
  const near=x=>map.distance(c0,[x.geometry.coordinates[1],x.geometry.coordinates[0]])<20000;
  const ask=async q=>{const r=await fetch('https://msearch.gsi.go.jp/address-search/AddressSearch?q='+encodeURIComponent(q),{credentials:'omit',referrerPolicy:'no-referrer'});if(!r.ok)throw 0;const j=await r.json();return Array.isArray(j)?j.filter(near):[]};
  let list;
  try{list=await ask(q0);if(!list.length&&!/名古屋|愛知/.test(q0))list=await ask('名古屋市'+q0)}
  catch(e){$('#pnWhere').textContent='住所を探せませんでした（電波を確認）。地図で場所を押すこともできます';return}
  if(!list.length){$('#pnWhere').textContent='見つかりませんでした。番地まで入れるか、地図で場所を押してください';return}
  list.sort((a,b)=>map.distance(c0,[a.geometry.coordinates[1],a.geometry.coordinates[0]])-map.distance(c0,[b.geometry.coordinates[1],b.geometry.coordinates[0]]));
  const go=x=>{
    const c=[x.geometry.coordinates[1],x.geometry.coordinates[0]];
    pinPlace(c);map.setView(c,18,{animate:false});hits.textContent='';
    $('#pnWhere').textContent=`「${x.properties.title.replace(/^愛知県/,'')}」にピンを置きました。ずれていたら、保存のあとドラッグで直せます`;
  };
  if(list.length===1)return go(list[0]);
  $('#pnWhere').textContent='どれですか？';
  for(const x of list.slice(0,6)){const b=document.createElement('button');b.type='button';b.textContent=x.properties.title.replace(/^愛知県/,'');b.onclick=()=>go(x);hits.append(b)}
}
$('#pnFind').onclick=pinFind;
$('#pnAddr').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();pinFind()}};
$('#pnMapPick').onclick=()=>{$('#pinBox').hidden=true;toast('地図で場所を押してください');pinPick=true};
let pinPick=false;
function closePin(){if(pinEdit&&pinEdit.tmp)pinG.removeLayer(pinEdit.tmp);pinEdit=null;pinPick=false;$('#pinBox').hidden=true}
function savePin(id,v){
  const ev={e:uid(),t:nowT(),w:S.set.name||'',b:id,f:'inq',v,a:v?String(areaOf(v.c)||'').slice(0,40):''};
  if(S.set.srv)S.q.push(ev);applyEvs([ev]);applyInq.t&&(clearTimeout(applyInq.t),drawPins(),save());queueSync();
}
$('#pnSave').onclick=()=>{
  if(!pinEdit)return;
  if(!pinEdit.c)return toast('住所を探すか、「地図で場所を選ぶ」でピンの場所を決めてください');
  const d=$('#pnDate').value;if(!/^\d{4}-\d\d-\d\d$/.test(d))return toast('日付を入れてください');
  const id=pinEdit.id,c=pinEdit.c;closePin();
  savePin(id,{c,date:d,grade:segVal('#pnGrade'),via:segVal('#pnVia'),res:segVal('#pnRes'),memo:$('#pnMemo').value.trim().slice(0,200)});
  toast('問い合わせを登録しました');
};
$('#pnClose').onclick=closePin;
$('#pnDel').onclick=async()=>{
  if(!pinEdit)return;const id=pinEdit.id;
  if(!await askYes('この問い合わせのピンを削除しますか？'))return;
  closePin();savePin(id,null);toast('ピンを削除しました');
};

/* なぞって囲む（いまは使っていない） */
const lasso=$('#lasso'),lctx=lasso.getContext('2d');
function lassoFit(){const r=lasso.getBoundingClientRect();lasso.width=Math.round(r.width);lasso.height=Math.round(r.height)}
addEventListener('resize',lassoFit);
lasso.addEventListener('pointerdown',e=>{
  if(asPoints){asPoints=null;lctx.clearRect(0,0,lasso.width,lasso.height);return}
  lassoFit();lasso.setPointerCapture(e.pointerId);asPoints=[[e.clientX,e.clientY]];e.preventDefault();
});
lasso.addEventListener('pointermove',e=>{
  if(!asPoints)return;const p=asPoints[asPoints.length-1];
  if(Math.abs(e.clientX-p[0])+Math.abs(e.clientY-p[1])<3)return;
  asPoints.push([e.clientX,e.clientY]);
  lctx.clearRect(0,0,lasso.width,lasso.height);lctx.beginPath();asPoints.forEach((q,i)=>i?lctx.lineTo(q[0],q[1]):lctx.moveTo(q[0],q[1]));
  lctx.closePath();lctx.fillStyle='rgba(230,81,0,.18)';lctx.fill();lctx.lineWidth=3;lctx.strokeStyle='#e65100';lctx.stroke();
});
lasso.addEventListener('pointercancel',()=>{asPoints=null;lctx.clearRect(0,0,lasso.width,lasso.height)});
lasso.addEventListener('pointerup',async()=>{
  const pts=asPoints;asPoints=null;
  if(!pts||pts.length<8){lctx.clearRect(0,0,lasso.width,lasso.height);return}
  if(map.getZoom()<MINZ){lctx.clearRect(0,0,lasso.width,lasso.height);toast('もっと拡大して囲んでください');return}
  const poly=pts.map(q=>{const l=map.containerPointToLatLng(L.point(q[0],q[1]));return [l.lat,l.lng]});
  const la=poly.map(p=>p[0]),lo=poly.map(p=>p[1]);
  const bounds=L.latLngBounds([Math.min(...la),Math.min(...lo)],[Math.max(...la),Math.max(...lo)]);
  const ids=[];
  for(const b of inBounds(bounds)){
    if(!RESID(b)||!inPoly(poly,b.c[0],b.c[1]))continue;
    const r=S.recs[b.id];if(asOn&&r&&(r.ban||r.x))continue;ids.push(b.id);
  }
  const cand=ids.filter(id=>{const r=S.recs[id];return asOn?!(r&&r.as):!!(r&&r.as)});
  if(!cand.length){lctx.clearRect(0,0,lasso.width,lasso.height);return toast(ids.length?(asOn?'囲んだ建物は、すべて配る予定です':'囲んだ建物に配る予定のものはありません'):'囲んだ中に住宅がありません')}
  lctx.clearRect(0,0,lasso.width,lasso.height);
  const cc=bounds.getCenter();
  asgSave(ids,asOn,areaOf([cc.lat,cc.lng])||'囲んだ範囲');
});
/* 管理者コード（設定画面） */
function admMsg(t){$('#admMsg').textContent=t}
$('#admOn').onclick=async()=>{
  const c=$('#admCode').value.trim();
  if(!S.set.srv)return admMsg('先に共有をはじめてください。');
  if(!passOk(c))return admMsg('管理者コードの形が正しくありません。');
  admMsg('確認しています…');
  let j;try{j=await post(S.set.srv,{a:'ping',p:S.set.srv.p,ap:c})}catch(e){return admMsg('つながりませんでした。')}
  if(!j||!j.ok)return admMsg('共有コードが確認できませんでした。');
  if(typeof j.adm!=='boolean')return admMsg('共有シートのプログラムが古いままです（Apps Scriptを新しくしてください）。');
  if(!j.adm)return admMsg('管理者コードが違います。');
  S.set.adm=c;S.set.admOk=true;$('#admCode').value='';admMsg('管理者になりました。下の「指定」ボタンが使えます。');updateAdmin();
};
$('#admOff').onclick=async()=>{if(!await askYes('この端末の管理者をやめます（配る人として使えます）。'))return;S.set.adm='';S.set.admOk=false;admMsg('');updateAdmin()};

/* ---------- 現在地 ---------- */
let watch=null,follow=false,me=null;
function showMe(){
  meG.clearLayers();if(!me)return;
  meG.addLayer(L.circle(me.p,{radius:me.acc,interactive:false,weight:1,color:'#1565c0',fillOpacity:.08}));
  meG.addLayer(L.circleMarker(me.p,{radius:8,interactive:false,color:'#fff',weight:3,fillColor:'#1565c0',fillOpacity:1}));
}
function setFollow(v){follow=v;$('#locBtn').classList.toggle('on',v)}
$('#locBtn').onclick=()=>{
  if(!navigator.geolocation)return toast('この端末では現在地を使えません');
  setFollow(true);
  if(me)map.setView(me.p,Math.max(map.getZoom(),18));
  if(watch!==null)return;
  let first=!me;
  watch=navigator.geolocation.watchPosition(p=>{
    me={p:[p.coords.latitude,p.coords.longitude],acc:p.coords.accuracy};showMe();
    if(follow){map.setView(me.p,first?18:map.getZoom(),{animate:!first});first=false}
  },err=>{
    toast(err.code===1?'位置情報が許可されていません（iPhoneの設定で許可してください）':'現在地を取得できませんでした');
    if(err.code===1){navigator.geolocation.clearWatch(watch);watch=null;setFollow(false)}
  },{enableHighAccuracy:true,maximumAge:3000,timeout:20000});
};
map.on('dragstart',()=>setFollow(false));

/* ---------- 国勢調査の色分け ---------- */
const BREAKS=[18,35,51,76],PAL=['#9999ee','#99ffff','#99ff99','#ffff99','#ff9999'];
let areas=null,areasP=null,areaBox=[];
function loadAreas(){
  if(!areasP)areasP=fetch('areas9.json').then(r=>{if(!r.ok)throw 0;return r.json()}).then(j=>{
    areas=j;areaBox=j.map(([name,v,rings])=>{let a=90,b=-90,c=180,d=-180;for(const g of rings)for(const p of g){if(p[0]<a)a=p[0];if(p[0]>b)b=p[0];if(p[1]<c)c=p[1];if(p[1]>d)d=p[1]}return [a,b,c,d]});return j
  }).catch(()=>{areasP=null;return null});
  return areasP;
}
/* 地点がどの町丁目か（国勢調査の境界で判定。範囲外は空） */
function areaOf(c){
  if(!areas||!c)return '';
  const [y,x]=c;
  for(let i=0;i<areas.length;i++){
    const bx=areaBox[i];if(y<bx[0]||y>bx[1]||x<bx[2]||x>bx[3])continue;
    let inside=false;
    for(const g of areas[i][2])for(let a=0,k=g.length-1;a<g.length;k=a++){
      const p=g[a],q=g[k];
      if((p[1]>x)!==(q[1]>x)&&y<(q[0]-p[0])*(x-p[1])/(q[1]-p[1])+p[0])inside=!inside;
    }
    if(inside)return areas[i][0];
  }
  return '';
}
let areaLayersDone=false;
async function showAreas(on){
  $('#legend').hidden=!on;
  if(!on){map.removeLayer(areaG);return}
  if(!await loadAreas()){toast('色分けのデータを読み込めませんでした');return}
  if(!areaLayersDone){
    areaLayersDone=true;
    for(const [name,v,rings] of areas){
      let i=0;if(v!==null)while(i<BREAKS.length&&v>=BREAKS[i])i++;
      areaG.addLayer(L.polygon(rings,{renderer:areaR,pane:'areas',interactive:false,weight:1,color:'#555',fillColor:v===null?'#ccc':PAL[i],fillOpacity:.38}));
    }
    $('#legend').innerHTML='0〜4歳（2020年）<br>'+['〜17人','18〜34人','35〜50人','51〜75人','76人〜'].map((t,i)=>`<i style="background:${PAL[i]}"></i>${t}`).join('<br>');
  }
  if(S.set.areas)areaG.addTo(map);
}
$('#cN').onchange=e=>{const n=Math.min(99,Math.max(1,parseInt(e.target.value,10)||1));S.set.n=n;e.target.value=n;save()};
$('#cAreas').onchange=e=>{S.set.areas=e.target.checked;save();showAreas(S.set.areas)};
function setBase(){if(!map.hasLayer(osm))osm.addTo(map);document.getElementById('map').classList.toggle('pale',!!S.set.pale)}
$('#cPale').onchange=e=>{S.set.pale=e.target.checked;save();setBase()};

/* ---------- 一覧 ---------- */
let filter='om';
const origin=()=>me?L.latLng(me.p):map.getCenter();
function renderList(){
  const o=origin(),items=[];
  for(const [id,r] of Object.entries(S.recs)){
    const b=byId.get(id);if(!b||r.x)continue;
    const ok=filter==='as'?isPending(r):filter==='om'?(r.k==='o'||r.k==='m')&&!r.ban&&!recent(r):filter==='done'?!!lastDone(r):!!r.ban;
    if(ok)items.push({b,r,m:map.distance(o,b.c)});
  }
  items.sort((a,b)=>filter==='done'?(lastDone(b.r)>lastDone(a.r)?1:lastDone(b.r)<lastDone(a.r)?-1:a.m-b.m):a.m-b.m);
  $('#lNote').textContent=(filter==='as'?`管理者が「配る」と決めた建物のうち、まだ配っていないもの。`:'')+(filter==='om'?`60日以内に配っていない建物。`:'')+(filter==='done'?'新しい順。':`${me?'現在地':'地図の中心'}から近い順。`)+` ${items.length}件`;
  const box=$('#lItems');box.textContent='';
  for(const {b,r,m} of items.slice(0,100)){
    const el=document.createElement('button');el.className='item';
    const i=document.createElement('i');i.style.background=r.ban?'#000':isPending(r)?'#ff9800':r.k?KCOL[r.k]:'#66bb6a';
    const s=document.createElement('span');s.textContent=(b.custom?'追加した地点':TYPE[b.t])+(r.k?`・${KNAME[r.k]}`:'')+(r.memo?`　${r.memo}`:'');
    const d=document.createElement('em');d.textContent=filter==='done'?jd(lastDone(r)):m<1000?`${Math.round(m)}m`:`${(m/1000).toFixed(1)}km`;
    el.append(i,s,d);el.onclick=()=>{$('#panel').hidden=true;setFollow(false);setMode('view');map.setView(b.c,19,{animate:false});draw();openSheet(b)};
    box.append(el);
  }
  if(!items.length){const p=document.createElement('p');p.className='muted';p.textContent=filter==='as'?'配る予定の建物はありません（管理者が指定すると、ここに近い順で並びます）。':filter==='om'?'まだありません。地図で建物をタップして「いそう」「かも」を付けると、ここに近い順で並びます。':'まだありません。';box.append(p)}
}
let filterPicked=false;
const pendingCount=()=>{let n=0;for(const id in S.recs)if(isPending(S.recs[id]))n++;return n};
$('#menuBtn').onclick=()=>{
  closeSheet();$('#toast').hidden=true;
  if(SIMPLE){showTab('set');$('#panel').hidden=false;return}
  if(!filterPicked){filter=pendingCount()?'as':'om';$$('#lFilter button').forEach(x=>x.classList.toggle('on',x.dataset.f===filter))}
  renderList();$('#panel').hidden=false;
};
$('#pClose').onclick=()=>$('#panel').hidden=true;
function showTab(t){$$('.tabs button').forEach(x=>x.classList.toggle('on',x.dataset.tab===t));$('#tList').hidden=t!=='list';$('#tStat').hidden=t!=='stat';$('#tSet').hidden=t!=='set';$('#tArea').hidden=t!=='area';if(t==='stat')renderStat();if(t==='area')renderAreaList()}
$$('.tabs button').forEach(b=>b.onclick=()=>showTab(b.dataset.tab));
$$('#lFilter button').forEach(b=>b.onclick=()=>{filter=b.dataset.f;filterPicked=true;$$('#lFilter button').forEach(x=>x.classList.toggle('on',x===b));renderList()});

/* ---------- 控え ---------- */
const plain=r=>{const o={d:(r.d||[]).slice(),u:r.u||0};if(r.dm){const dn={};for(const d of o.d)if(r.dm[d]&&r.dm[d][5]>1)dn[d]=r.dm[d][5];if(Object.keys(dn).length)o.dn=dn}if(r.k)o.k=r.k;if(r.ban)o.ban=true;if(r.memo)o.memo=r.memo;if(r.c)o.c=r.c;return o};
$('#bExport').onclick=async()=>{
  const name=`haifu-hikae-${ymd()}.json`,recs={};
  for(const [id,r] of Object.entries(S.recs))if(!r.x&&!isEmpty(r))recs[id]=plain(r);
  const text=JSON.stringify({app:'tap-map',v:1,recs});
  const file=new File([text],name,{type:'application/json'});
  if(navigator.canShare&&navigator.canShare({files:[file]})){
    try{await navigator.share({files:[file]});$('#bMsg').textContent='共有画面を閉じました。「ファイル」に保存できたか確認してください。';return}
    catch(e){if(e.name==='AbortError')return}
  }
  const a=document.createElement('a');a.href=URL.createObjectURL(file);a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),10000);
  $('#bMsg').textContent=`${name} を書き出しました。`;
};
/* 読み込んだ控えは、決まった形の項目だけ取り込む */
function clean(id,r){
  if(!/^[\w.\-]{1,40}$/.test(id)||id==='__proto__'||!r||typeof r!=='object')return null;
  const o={d:Array.isArray(r.d)?r.d.filter(x=>typeof x==='string'&&/^\d{4}-\d\d-\d\d$/.test(x)).sort():[],u:+r.u||0};
  if(r.dn&&typeof r.dn==='object'){o.dn={};for(const d of o.d){const n=parseInt(r.dn[d],10);if(n>1&&n<=9999)o.dn[d]=n}}
  if(['o','m','x'].includes(r.k))o.k=r.k;
  if(r.ban===true)o.ban=true;
  if(typeof r.memo==='string'&&r.memo)o.memo=r.memo.slice(0,200);
  if(Array.isArray(r.c)&&r.c.length===2&&r.c.every(Number.isFinite))o.c=[r.c[0],r.c[1]];
  return o;
}
$('#bImport').onchange=async e=>{
  const f=e.target.files[0];e.target.value='';if(!f)return;
  try{
    const j=JSON.parse(await f.text());if(j.app!=='tap-map'||!j.recs)throw 0;
    const evs=[];let n=0;
    for(const [id,r] of Object.entries(j.recs)){const o=clean(id,r);if(o&&!isEmpty(o)){n++;evs.push(...recEvents(id,o,1e12))}}
    /* 読み込みは「その時点の記録」として扱う。いまの記録より新しいものだけが残る */
    if(S.set.srv)S.q.push(...evs);
    applyEvs(evs);queueSync();draw();
    $('#bMsg').textContent=`${n}件の記録を読み込みました。`;
  }catch(err){$('#bMsg').textContent='このアプリの控えファイルではありません。'}
};
$('#bWipe').onclick=async()=>{
  if(!await askYes('この端末の記録をすべて削除します。元に戻せません。\n（共有しているときは、共有シートの記録は消えず、次の同期で戻ってきます）'))return;
  for(const [id,r] of Object.entries(S.recs))if(r.c){const b=byId.get(id);byId.delete(id);if(b)B.splice(B.indexOf(b),1)}
  S.recs={};S.q=[];S.cur=0;save();draw();updateCount();renderList();$('#bMsg').textContent='削除しました。';
};

/* ---------- 共有（Googleスプレッドシート） ---------- */
const srvOk=u=>typeof u==='string'&&/^https:\/\/script\.google\.com\/(?:a\/macros\/[\w.\-]+\/|macros\/)s\/[\w\-]+\/exec$/.test(u);
const passOk=p=>typeof p==='string'&&/^[\w\-]{6,40}$/.test(p);
let syncState='ok',syncing=false,syncT=0;
function setSync(st){syncState=st;renderSync()}
function renderSync(){
  const el=$('#sync'),n=S.q.length;
  el.hidden=!S.set.srv;if(!S.set.srv)return;
  const m={busy:'同期中…',offline:'オフライン'+(n?` 未送信${n}`:''),err:'通信エラー'+(n?` 未送信${n}`:''),auth:'共有コードが違います'};
  el.textContent=m[syncState]||(n?`送信待ち ${n}`:'共有 ✓');
  el.classList.toggle('bad',syncState==='err'||syncState==='auth'||syncState==='offline');
  const t=$('#shState');if(t)t.textContent=el.textContent;
}
async function post(srv,body){
  const ctl=new AbortController(),to=setTimeout(()=>ctl.abort(),30000);
  try{
    const res=await fetch(srv.u,{method:'POST',body:JSON.stringify(body),headers:{'Content-Type':'text/plain;charset=utf-8'},redirect:'follow',credentials:'omit',referrerPolicy:'no-referrer',signal:ctl.signal});
    if(!res.ok)throw new Error('http '+res.status);
    return await res.json();
  }finally{clearTimeout(to)}
}
async function syncNow(){
  if(!S.set.srv||syncing)return;
  if(navigator.onLine===false){setSync('offline');return}
  syncing=true;setSync('busy');
  try{
    for(let i=0;i<40;i++){
      const sent=S.q.slice(0,300);
      const j=await post(S.set.srv,{a:'sync',p:S.set.srv.p,ap:S.set.adm||undefined,evs:sent,cur:S.cur});
      if(!j||!j.ok){if(j&&j.error==='auth'){setSync('auth');return}throw new Error((j&&j.error)||'server')}
      if(j.rej)console.warn('サーバーが受け付けなかった件数',j.rej);
      if(S.set.adm&&typeof j.adm==='boolean'&&S.set.admOk!==j.adm){S.set.admOk=j.adm;updateAdmin();if(!j.adm)toast('管理者コードが使えなくなりました。設定で入れ直してください')}
      S.q.splice(0,sent.length);S.cur=+j.cur||0;
      applyEvs(Array.isArray(j.evs)?j.evs:[]);save();
      if(!j.more&&!S.q.length)break;
    }
    setSync('ok');
  }catch(e){setSync('err')}finally{syncing=false;renderSync()}
}
function queueSync(){renderSync();if(!S.set.srv)return;clearTimeout(syncT);syncT=setTimeout(syncNow,1200)}
const inviteOf=()=>'HM1.'+btoa(JSON.stringify({u:S.set.srv.u,p:S.set.srv.p}));
/* つなぐためのURL。#j=…（配る人用）、#k=…（管理者用。管理者のコードが入る） */
const b64d=t=>{t=t.replace(/-/g,'+').replace(/_/g,'/');while(t.length%4)t+='=';return atob(t)};
const b64e=t=>btoa(t).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
function parseLink(t){
  t=String(t||'').trim();
  const m=t.match(/#([jk])=([\w\-+\/=]+)/)||t.match(/^([jk])=([\w\-+\/=]+)$/);
  if(!m){const v=parseInvite(t);return v?{kind:'j',srv:v}:null}
  try{
    const o=JSON.parse(b64d(m[2]));if(!srvOk(o.u)||!passOk(o.p))return null;
    const r={kind:m[1],srv:{u:o.u,p:o.p}};
    if(m[1]==='k'){if(!passOk(o.ap))return null;r.ap=o.ap}
    if(typeof o.r==='string'&&ROOMS[o.r])r.room=o.r;
    return r;
  }catch(e){return null}
}
const workerUrl=()=>new URL('./',location.href).href+'#j='+b64e(JSON.stringify({u:S.set.srv.u,p:S.set.srv.p,r:S.set.room}));
let pendingLink=null;
/* 開いたURLに #j=／#k= があれば、つなぐ */
async function useLink(lk,quiet){
  if(!lk)return quiet?false:shMsg(ROLE==='admin'?'管理者用のURLではありません。スプレッドシートの「設定」B6のURLを使ってください。':'URLの形が正しくありません。管理者から届いたURLをそのまま貼ってください。');
  if(ROLE==='admin'&&lk.kind!=='k')return shMsg('これは配る人用のURLです。管理者アプリには、スプレッドシートの「設定」B6のURLを使ってください。');
  if(ROLE==='worker'&&lk.kind==='k'){toast('これは管理者用のURLです。配る人用のURLは、管理者アプリの「配る人用のURLを発行」で作れます。');return false}
  const same=S.set.srv&&S.set.srv.u===lk.srv.u&&S.set.srv.p===lk.srv.p&&(ROLE!=='admin'||(S.set.adm===lk.ap&&S.set.admOk));
  if(same)return true;
  const ok=await joinWith(lk.srv,lk.ap);
  if(ok&&lk.room&&ROLE==='worker')setRoom(lk.room,true);
  if(ok)showGuide(false);
  return ok;
}
function linkFromHash(){return location.hash.length>3?parseLink(location.hash):null}
function parseInvite(t){
  try{
    t=String(t).replace(/\s+/g,'');if(!t.startsWith('HM1.'))return null;
    const j=JSON.parse(atob(t.slice(4)));return srvOk(j.u)&&passOk(j.p)?{u:j.u,p:j.p}:null;
  }catch(e){return null}
}
function shMsg(t){$('#shMsg').textContent=t}
async function joinWith(srv,ap){
  if(!S.set.name){const n=await askText(ROLE==='admin'?'あなたの名前を入れてください（記録に付きます）':'あなたの名前を入れてください（ニックネームでOK）','');if(n)S.set.name=n.slice(0,10)}
  $('#shName').value=S.set.name||'';
  shMsg('つないでいます…');
  let j;try{j=await post(srv,{a:'ping',p:srv.p,ap:ap||undefined})}catch(e){return shMsg('つながりませんでした。電波を確認して、もう一度開いてください。')}
  if(!j||!j.ok)return shMsg(j&&j.error==='auth'?'共有コードが違います。':'共有シートの準備ができていません（Apps Scriptで「setup」を実行したか確認してください）。');
  const changed=!S.set.srv||S.set.srv.u!==srv.u;
  S.set.srv=srv;if(changed)S.cur=0;
  if(ROLE==='admin'&&ap){S.set.adm=j.adm?ap:'';S.set.admOk=!!j.adm;updateAdmin();if(!j.adm)shMsg('管理者のコードが確認できませんでした。スプレッドシートの管理者用URLを開き直してください。')}
  if(S.set.mig!==srv.u){ /* いまの記録を、最初に1回だけ共有シートへ送る */
    for(const [id,r] of Object.entries(S.recs))S.q.push(...recEvents(id,r));
    S.set.mig=srv.u;
  }
  save();if(!(ROLE==='admin'&&ap&&!j.adm))shMsg('つながりました。記録を同期します。');showShare();syncNow();
  if(ROLE==='admin'&&S.set.admOk)toast('管理者アプリとしてつながりました');else if(ROLE==='worker')toast('つながりました。オレンジの建物に配ってください');
  return true;
}
function showShare(){
  const on=!!S.set.srv;
  $('#shOff').hidden=on;$('#shOn').hidden=!on;renderSync();
  $('#admSec').hidden=!on||ROLE!=='admin';
}
$('#shName').onchange=e=>{S.set.name=e.target.value.trim().slice(0,10);e.target.value=S.set.name;save();updateCount()};
$('#shJoin').onclick=()=>useLink(parseLink($('#shInvite').value));
$('#shMake').onclick=()=>{
  const u=$('#shUrl').value.trim(),p=$('#shPass').value.trim();
  if(!srvOk(u))return shMsg('URLが正しくありません。「https://script.google.com/macros/s/…/exec」の形です。');
  if(!passOk(p))return shMsg('共有コードが正しくありません。');
  const ap=$('#shAdm')?$('#shAdm').value.trim():'';
  if(ROLE==='admin'&&!passOk(ap))return shMsg('管理者コードが正しくありません。');
  joinWith({u,p},ap);
};
$('#shNow').onclick=()=>{shMsg('');syncNow()};
$('#sync').onclick=()=>{toast(S.q.length?`未送信が${S.q.length}件あります。同期します`:'同期します');syncNow()};
$('#shCopy').onclick=async()=>{
  if(ROLE!=='admin'||!S.set.srv)return;
  const url=workerUrl();$('#shCode').value=url;$('#shCode').hidden=false;
  if(navigator.share&&/iPhone|iPad|iPod|Android/.test(navigator.userAgent)){
    try{await navigator.share({title:'配布マップ（配る人用）',text:'配布マップです。このURLを開いて、ホーム画面に追加してください。',url});shMsg('送る画面を閉じました。届いたら、相手がURLを開くだけで使えます。');return}
    catch(e){if(e.name==='AbortError')return}
  }
  try{await navigator.clipboard.writeText(url);shMsg('配る人用のURLをコピーしました。LINEなどで配る人に送ってください（配る人以外には送らないでください）。')}
  catch(e){$('#shCode').select();shMsg('下の枠のURLを長押ししてコピーしてください。')}
};
$('#shLeave').onclick=async()=>{
  if(!await askYes(ROLE==='admin'?'この端末の管理者アプリの接続をやめます。（スプレッドシートの記録は消えません）':'共有をやめます。この端末の記録は残ります。'))return;
  S.set.srv=null;S.set.adm='';S.set.admOk=false;updateAdmin();showShare();shMsg('共有をやめました。');
};

/* ---------- 状況（いつ・どこに・誰が配ったか） ---------- */
let statDays=7;
const arCache=new Map();
const areaCached=(id,b)=>{let a=arCache.get(id);if(a===undefined){a=areaOf(b&&b.c)||'（範囲外）';arCache.set(id,a)}return a};
function renderStat(){
  const rows=[],prog=new Map();
  for(const id in S.recs){
    const r=S.recs[id];if(r.x)continue;const b=byId.get(id);
    if(r.dm)for(const d in r.dm){const e=r.dm[d];if(!e[0])continue;rows.push({d,w:e[3]||'（名前なし）',a:e[4]||areaCached(id,b),n:e[5]||1})}
    if(r.as&&!r.ban){
      const a=areaCached(id,b);let p=prog.get(a);if(!p)prog.set(a,p={all:0,done:0});
      p.all++;if(!isPending(r))p.done++;
    }
  }
  const inR=rows.filter(x=>statDays<0||daysAgo(x.d)<=statDays);
  const box=$('#stBody');box.textContent='';
  const row=(a,b,cls,pct)=>{const d=document.createElement('div');d.className='st'+(cls?' '+cls:'');if(pct!=null)d.style.background=`linear-gradient(90deg,#c8e6c9 ${pct}%,transparent ${pct}%)`;const x=document.createElement('span'),y=document.createElement('em');x.textContent=a;y.textContent=b;d.append(x,y);box.append(d)};
  const head=t=>{const h=document.createElement('h3');h.textContent=t;box.append(h)};
  const none=()=>{const p=document.createElement('p');p.className='muted';p.textContent='まだありません';box.append(p)};
  const sum=l=>l.reduce((a,x)=>a+x.n,0);
  $('#stTotal').textContent=`この期間に配ったチラシ：${sum(inR)}枚（${inR.length}件）`;

  if(prog.size){
    head('配る予定の進み具合（町丁目ごと）');
    const list=[...prog].sort((a,b)=>(b[1].all-b[1].done)-(a[1].all-a[1].done));
    let A=0,D=0;for(const [,p] of list){A+=p.all;D+=p.done}
    row('ぜんぶ',`${D}／${A}軒　${Math.round(D/A*100)}%`,'hd',Math.round(D/A*100));
    for(const [k,p] of list)row(k,`${p.done}／${p.all}軒　${Math.round(p.done/p.all*100)}%`,'',Math.round(p.done/p.all*100));
  }
  if(ROLE==='admin'){
    const pins=Object.values(S.pins).filter(p=>!p.del&&(statDays<0||daysAgo(p.date)<=statDays));
    head(`問い合わせ（この期間 ${pins.length}件）`);
    if(!pins.length)none();
    else{
      const rc={};for(const p of pins){const k=p.res||'（未入力）';rc[k]=(rc[k]||0)+1}
      row('結果',Object.entries(rc).map(([k,v])=>`${k} ${v}`).join('・'),'hd');
      const flyers=new Map();for(const x of inR)flyers.set(x.a,(flyers.get(x.a)||0)+x.n);
      const pa=new Map();for(const p of pins){const k=p.a||'（範囲外）';pa.set(k,(pa.get(k)||0)+1)}
      for(const [k,v] of [...pa].sort((a,b)=>b[1]-a[1])){const f=flyers.get(k)||0;row(k,`問い合わせ ${v}件／配った ${f}枚`+(f?`（1000枚あたり ${(v/f*1000).toFixed(1)}件）`:''))}
    }
  }
  head('いつ・どこに・何枚（日にち順）');
  const byDate=new Map();
  for(const x of inR){let m=byDate.get(x.d);if(!m)byDate.set(x.d,m=new Map());let c=m.get(x.a);if(!c)m.set(x.a,c={n:0,k:0,w:new Set()});c.n+=x.n;c.k++;c.w.add(x.w)}
  if(!byDate.size)none();
  for(const [d,m] of [...byDate].sort((a,b)=>a[0]<b[0]?1:-1).slice(0,31)){
    let n=0,k=0;for(const c of m.values()){n+=c.n;k+=c.k}
    row(jd(d),`${n}枚（${k}件）`,'hd');
    for(const [a,c] of [...m].sort((p,q)=>q[1].n-p[1].n))row('　'+a,`${c.n}枚（${c.k}件）　${[...c.w].join('・')}`,'sub');
  }
  head('町丁目ごとの合計');
  const by=(key)=>{const m=new Map();for(const x of inR){const k=key(x);let c=m.get(k);if(!c)m.set(k,c={n:0,k:0,last:''});c.n+=x.n;c.k++;if(x.d>c.last)c.last=x.d}return [...m]};
  const A=by(x=>x.a).sort((p,q)=>q[1].n-p[1].n);if(!A.length)none();
  for(const [k,c] of A)row(k,`${c.n}枚（${c.k}件）　最後 ${jd(c.last)}`);
  head('配った人');
  const W=by(x=>x.w).sort((p,q)=>q[1].n-p[1].n);if(!W.length)none();
  for(const [k,c] of W)row(k,`${c.n}枚（${c.k}件）`);
}
$$('#stDays button').forEach(b=>b.onclick=()=>{statDays=+b.dataset.n;$$('#stDays button').forEach(x=>x.classList.toggle('on',x===b));renderStat()});

/* ---------- 町丁目の一覧から指定（管理者） ---------- */
function openAreaList(){closeSheet();$('#toast').hidden=true;$('#panel').hidden=false;showTab('area')}
async function renderAreaList(){
  const box=$('#arItems');
  if(!areaHomes){box.textContent='';$('#arNote').textContent='町丁目ごとの住宅を数えています…';await new Promise(r=>setTimeout(r,30))}
  const m=await homesByArea();if(!m){$('#arNote').textContent='町丁目のデータを読み込めませんでした。';return}
  const c0=(ROOMS[S.set.room]||ROOMS.minami).c,q=$('#arQ').value.trim();
  const rows=[];
  for(const [name,ids] of m){
    if(q&&!name.includes(q))continue;
    const k=areas.findIndex(a=>a[0]===name),bx=areaBox[k];
    const d=map.distance(c0,[(bx[0]+bx[1])/2,(bx[2]+bx[3])/2]);
    let as=0,pend=0,ok=0;
    for(const id of ids){const r=S.recs[id];if(r&&(r.ban||r.x))continue;ok++;if(r&&r.as){as++;if(isPending(r))pend++}}
    rows.push({name,ids,d,as,pend,ok,k});
  }
  rows.sort((a,b)=>a.d-b.d);
  $('#arNote').textContent=(q?`「${q}」で ${rows.length}件。`:`${ROOMS[S.set.room].n}から近い順。`)+'「配る」を押すと、その町丁目の住宅がすべて配る予定（オレンジ）になります。';
  box.textContent='';
  for(const x of rows.slice(0,80)){
    const row=document.createElement('div');row.className='arow'+(x.as?' on':'');
    const t=document.createElement('div');t.className='at';
    const n=document.createElement('b');n.textContent=x.name;
    const s2=document.createElement('small');s2.textContent=`${(x.d/1000).toFixed(1)}km・住宅${x.ok}軒`+(x.as?`・予定${x.as}（配った${x.as-x.pend}）`:'');
    t.append(n,s2);
    const go=document.createElement('button');go.className='amap';go.textContent='地図';
    go.onclick=()=>{$('#panel').hidden=true;asTool='area';setMode('as');map.fitBounds([[areaBox[x.k][0],areaBox[x.k][2]],[areaBox[x.k][1],areaBox[x.k][3]]]);hlG.clearLayers();hlG.addLayer(L.polygon(areas[x.k][2],{renderer:hlR,pane:'hl',interactive:false,color:'#e65100',weight:5,fill:false}));setTimeout(()=>{hlG.clearLayers();highlight()},2500)};
    const full=x.ok>0&&x.as>=x.ok;
    const b=document.createElement('button');b.className='aon'+(full?' off':'');b.textContent=full?'外す':'配る';
    b.onclick=async()=>{await asArea(x.name,!full);renderAreaList()};
    row.append(t,go,b);box.append(row);
  }
  if(!rows.length){const p=document.createElement('p');p.className='muted';p.textContent='見つかりません';box.append(p)}
}
$('#arQ').oninput=()=>renderAreaList();
$('#admWarnBtn').onclick=()=>{closeSheet();$('#panel').hidden=false;showTab('set')};

/* ---------- 確認・名前の入力（画面の中に出す。ブラウザの小窓は使わない） ---------- */
function askBox(msg,withInput,def){
  return new Promise(res=>{
    $('#askMsg').textContent=msg;const inp=$('#askIn');inp.hidden=!withInput;inp.value=def||'';$('#ask').hidden=false;
    if(withInput)setTimeout(()=>inp.focus(),50);
    const done=v=>{$('#ask').hidden=true;$('#askOk').onclick=$('#askNo').onclick=null;res(v)};
    $('#askOk').onclick=()=>done(withInput?inp.value.trim():true);
    $('#askNo').onclick=()=>done(withInput?'':false);
    inp.onkeydown=e=>{if(e.key==='Enter')done(inp.value.trim())};
  });
}
const askYes=m=>askBox(m,false);
const askText=(m,d)=>askBox(m,true,d);

/* ---------- 使い方（大きな字で。最初の1回は自動で出す） ---------- */
const GUIDE={
  worker:['<b>オレンジの家</b>が、チラシを配る家です',
    'チラシを入れたら、その家を<b>指で軽くトン</b>と押します',
    '家が<b>緑</b>になれば記録できています。<br>まちがえたら、もう一度押すと元に戻ります',
    '右の<b>「現在地」</b>で自分の場所が出ます。<br>地図は指でずらして動かせます'],
  admin:['下の<b>「町丁目で」</b>を押してから、配りたい町を地図で押すと、中の家が<b>オレンジ</b>になります。<br>町の色が濃いほど、小さい子どもが多い町です',
    '<b>「一覧から」</b>は町の名前から選べます。<b>「4点で囲む」</b>は、四角の角を4つ地図で押すと、その中の家がオレンジになります',
    'まちがえたら下の<b>「元に戻す」</b>。まとめて外すときは上の<b>「外す」</b>に切り替えます',
    '配る人には、<b>「一覧・設定」→「設定」→「配る人用のURLを発行」</b>でLINEに送ります',
    '問い合わせがあったら<b>「問合せ」</b>を押して住所を入れると、その場所にピンが刺さります（名前・電話番号は書かない。住所はピンの場所を探すだけで、保存しません）',
    '<b>「一覧・設定」→「管理」</b>で、いつ・どこに・何枚配ったか、問い合わせの数が見られます']
};
function showGuide(force){
  if(!force&&(S.set.guided||!$('#install').hidden))return;
  const ol=$('#guideList');ol.textContent='';
  for(const h of GUIDE[ROLE]){const li=document.createElement('li');li.innerHTML=h;ol.append(li)}
  $('#guideTitle').textContent=ROLE==='admin'?'使い方（管理者）':'使い方';
  $('#guide').hidden=false;
}
$('#guideOk').onclick=()=>{$('#guide').hidden=true;S.set.guided=1;save()};
$('#guideBtn').onclick=()=>showGuide(true);
$('#guideBtn2').onclick=()=>{$('#panel').hidden=true;showGuide(true)};

/* ---------- 管理者アプリと配る人のアプリの違い ---------- */
function roleUi(){
  const adm=ROLE==='admin';
  const one=Object.keys(ROOMS).length<2;$$('.roomSec').forEach(e=>e.hidden=one);
  $('#iName').textContent=adm?'配布管理':'配布マップ';
  document.body.classList.toggle('admin',adm);
  $('[data-tab=stat]').hidden=!adm;
  $('#shCopy').hidden=!adm;$('#shCode').hidden=true;
  $('#shManual').hidden=!adm;
  $('#shOffText').textContent=adm?'スプレッドシートのシート「設定」のB6にある「管理者アプリを開くURL」を、この端末で開いてください（開くだけでつながります）。うまくいかないときは、そのURLを下に貼ってください。':'管理者から届いたURLを開くと、自動でつながります。うまくいかないときは、届いたURLをコピーして下に貼ってください。';
  $('#shInvite').placeholder=adm?'管理者アプリを開くURL':'管理者から届いたURL';
  $('#shJoin').textContent='このURLでつなぐ';
  $('#shTitle').textContent=adm?'スプレッドシートとの接続':'みんなの記録とつなぐ';
  if(SIMPLE){
    document.body.classList.add('simple');$('#guideBtn').hidden=false;    $('[data-mode=view]').hidden=true;$('[data-mode=o]').hidden=true;$('[data-tab=list]').hidden=true;
    $('#modeHelp').textContent=HELP.done=HELP.done0;$('#menuBtn').textContent='設定';
    setMode('done');
  }
  $('#shName').parentNode.firstChild.textContent=adm?'あなたの名前（配った記録に付きます）':'あなたの名前（ニックネーム可）';
  updateAdmin();
}
/* ---------- 起動 ---------- */
const standalone=()=>navigator.standalone===true||matchMedia('(display-mode: standalone)').matches;
$('#iClose').onclick=()=>{$('#install').hidden=true;if(pendingLink){const l=pendingLink;pendingLink=null;useLink(l,true)}else showGuide(false)};
/* ---------- 教室（中心の切り替え） ---------- */
const roomC=()=>(ROOMS[S.set.room]||ROOMS.minami).c;
function roomPins(){
  for(const k in ROOMS){
    L.marker(ROOMS[k].c,{interactive:false,keyboard:false,zIndexOffset:-500,icon:L.divIcon({className:'room',html:'<b>'+ROOMS[k].n+'</b>',iconSize:[0,0]})}).addTo(map);
  }
}
/* 教室のまわりの建物データがあるか（無ければ、建物が出ない理由を伝える） */
function roomNote(){
  const k=S.set.room,ok=MESHES.has(meshOf(ROOMS[k].c));
  $('#rmNote').textContent=ok?'':ROOMS[k].n+'のまわりの建物データは、まだ入っていません（地図は見られます。長押しで地点を足すことはできます）。';
  return ok;
}
function setRoom(k,go){
  if(!ROOMS[k])return;
  S.set.room=k;save();
  $$('#rmSeg button').forEach(b=>b.classList.toggle('on',b.dataset.r===k));
  if(go){$('#panel').hidden=true;setFollow(false);map.setView(ROOMS[k].c,MINZ+1,{animate:false});draw()}
  if(!roomNote()&&go)toast(ROOMS[k].n+'のまわりの建物データは、まだ入っていません');
}
$$('#rmSeg button').forEach(b=>b.onclick=()=>setRoom(b.dataset.r,true));
(async()=>{
  db=await openDB();
  const d=await idbGet('state');if(d){S={recs:d.recs||{},set:{...S.set,...d.set},q:Array.isArray(d.q)?d.q:[],cur:+d.cur||0,pins:d.pins&&typeof d.pins==='object'?d.pins:{}};for(const id in S.recs)normalize(S.recs[id])}
  if(S.set.srv&&!(srvOk(S.set.srv.u)&&passOk(S.set.srv.p)))S.set.srv=null;
  if(ROLE==='admin'&&!S.set.kidsInit){S.set.areas=true;S.set.kidsInit=1}   /* 管理者アプリは、町ごとの子どもの数の色分けを最初からオン */
  const v=S.set.view;
  if(!ROOMS[S.set.room])S.set.room='minami';
  map.setView(v?v.c:roomC(),v?(SIMPLE?Math.max(v.z,MINZ+1):v.z):MINZ+1);   /* 配る人は、建物をタップできる大きさで開く */setBase();roomPins();
  $('#cAreas').checked=S.set.areas;$('#cPale').checked=S.set.pale;$('#cN').value=S.set.n||1;setMode('view');updateAdmin();updateCount();
  await loadAreas();
  if(S.set.areas)showAreas(true);
  if(/iPhone|iPad|iPod/.test(navigator.userAgent)&&!standalone())$('#install').hidden=false;
  try{
    const res=await fetch('buildings9.json');if(!res.ok)throw 0;
    const j=await res.json();MESHES=new Set(j.meshes);decode(j.rows);
  }catch(e){alert('建物のデータを読み込めませんでした。電波のある場所で開き直してください。')}
  syncCustom();draw();showShare();setRoom(S.set.room,false);
  roleUi();
  const lk=linkFromHash();
  if(!lk)showGuide(false);
  if(lk){
    if(/iPhone|iPad|iPod/.test(navigator.userAgent)&&!standalone()&&!$('#install').hidden)pendingLink=lk;  /* Safariでは、ホーム画面に追加してからつなぐ */
    else useLink(lk,true);
  }else if(!S.set.srv&&ROLE==='worker'&&$('#install').hidden)toast('管理者から届いたURLを開くと、みんなの記録とつながります');
  addEventListener('hashchange',()=>{const l=linkFromHash();if(l)useLink(l,true)});
  if(!v&&!roomNote())toast(ROOMS[S.set.room].n+'のまわりの建物データは、まだ入っていません');$('#shName').value=S.set.name||'';
  map.on('moveend',()=>{draw();const c=map.getCenter();S.set.view={c:[c.lat,c.lng],z:map.getZoom()};clearTimeout(map._vt);map._vt=setTimeout(save,800)});
  document.body.dataset.ready='1';
  syncNow();setInterval(()=>{if(!document.hidden)syncNow()},45000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)syncNow()});
  addEventListener('online',syncNow);
  if(navigator.storage&&navigator.storage.persist)navigator.storage.persist().catch(()=>{});
  if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
})();
