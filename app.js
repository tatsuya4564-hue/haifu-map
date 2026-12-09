'use strict';
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const TYPE=['住宅（戸建て）','共同住宅','店舗併用住宅','店舗併用の共同住宅','建物（用途不明）'];
const KCOL={o:'#d32f2f',m:'#fbc02d',x:'#757575'},KNAME={o:'いそう',m:'かも',x:'いなそう'};
const RECENT=60,MINZ=17,CELL=0.002,HOME=[35.13856,136.98573];

/* ---------- 保存 ---------- */
let db=null,S={recs:{},set:{areas:false,pale:false,view:null}};
const openDB=()=>new Promise(res=>{try{const r=indexedDB.open('tap-map',1);r.onupgradeneeded=()=>r.result.createObjectStore('kv');r.onsuccess=()=>res(r.result);r.onerror=()=>res(null)}catch(e){res(null)}});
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
    if(r.c&&!byId.has(id)){const b={id,custom:true,c:r.c};byId.set(id,b);B.push(b);addToGrid(b)}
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
let selected=null,mode='view';

function style(b,r){
  const apt=b.t===1||b.t===3;
  const s={renderer:bldR,pane:'bld',interactive:false,color:apt?'#6a1b9a':'#455a64',weight:apt?2:1,fillColor:apt?'#8e24aa':'#607d8b',fillOpacity:apt?.14:.07,dashArray:null};
  if(!r)return s;
  if(r.k){s.fillColor=KCOL[r.k];s.fillOpacity=.7}
  if(lastDone(r)){s.color='#1b5e20';s.weight=recent(r)?4:2.5;if(!recent(r))s.dashArray='4 4';else if(!r.k){s.fillColor='#66bb6a';s.fillOpacity=.45}}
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
  }else if(r&&(r.k||r.ban||recent(r))){
    ls.push(L.circleMarker(b.c,{renderer:bldR,pane:'bld',interactive:false,radius:4,weight:recent(r)?3:1,color:recent(r)?'#1b5e20':'#fff',fillColor:r.ban?'#000':r.k?KCOL[r.k]:'#66bb6a',fillOpacity:1}));
  }
  if(ls.length){ls.forEach(l=>bldG.addLayer(l));shown.set(b.id,ls)}
}
function draw(){
  bldG.clearLayers();shown=new Map();
  const z=map.getZoom();$('#hint').hidden=z>=MINZ;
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
    else if(md<bd&&md<=tol){bd=md;best=b}
  }
  return bestIn||best;
}

/* ---------- 記録 ---------- */
const isEmpty=r=>!r.k&&!r.ban&&!r.memo&&!(r.d&&r.d.length)&&!r.c;
function edit(b,fn){
  const before=S.recs[b.id]?JSON.parse(JSON.stringify(S.recs[b.id])):null;
  const r=S.recs[b.id]||{d:[]};fn(r);r.u=Date.now();
  if(isEmpty(r))delete S.recs[b.id];else S.recs[b.id]=r;
  save();drawOne(b);updateCount();
  return ()=>{if(before)S.recs[b.id]=before;else delete S.recs[b.id];save();drawOne(b);updateCount();if(selected===b)fillSheet()};
}
function toggleDone(r){const t=ymd();r.d=r.d||[];const i=r.d.indexOf(t);if(i>=0)r.d.splice(i,1);else r.d.push(t)}
function updateCount(){const t=ymd();let n=0;for(const id in S.recs)if((S.recs[id].d||[]).includes(t))n++;$('#count').textContent=`今日 ${n}件`}

let undo=null,toastTimer=0;
function toast(text,fn){
  undo=fn||null;const el=$('#toast');el.querySelector('span').textContent=text;el.querySelector('button').hidden=!fn;el.hidden=false;
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.hidden=true,5000);
}
$('#toast button').onclick=()=>{if(undo)undo();undo=null;$('#toast').hidden=true};

function stamp(b){
  const r=S.recs[b.id];
  if(mode==='done'){
    if(r&&r.ban)return toast('投函禁止の建物です');
    const had=!!(r&&(r.d||[]).includes(ymd()));
    toast(had?'今日の「配った」を取り消しました':'配った にしました',edit(b,toggleDone));
  }else{
    const had=!!(r&&r.k==='o');
    toast(had?'「いそう」を消しました':'「いそう」にしました',edit(b,x=>{x.k=had?null:'o'}));
  }
}

/* ---------- 建物の画面 ---------- */
function openSheet(b){
  selected=b;$('#toast').hidden=true;fillSheet();$('#sheet').hidden=false;highlight();
  const h=$('#sheet').offsetHeight,pt=map.latLngToContainerPoint(b.c),visible=map.getSize().y+$('#bar').offsetHeight-h;
  if(pt.y>visible-50)map.panBy([0,pt.y-visible/2],{animate:true});
}
function fillSheet(){
  const b=selected,r=S.recs[b.id]||{};
  $('#sTitle').textContent=b.custom?'追加した地点':TYPE[b.t];
  $('#sSub').textContent=b.custom?'地図に建物がなかった場所':b.fl?`${b.fl}階建て（2021年調査）`:'';
  $$('#sKids button').forEach(x=>x.classList.toggle('on',r.k===x.dataset.k));
  const today=(r.d||[]).includes(ymd());
  $('#sDone').classList.toggle('on',today);$('#sDone').textContent=today?'✓ 今日 配った':'配った';$('#sDone').disabled=!!r.ban&&!today;
  $('#sBan').classList.toggle('on',!!r.ban);
  const d=r.d||[];$('#sHist').textContent=d.length?`配った日：${d.slice(-5).reverse().map(jd).join('、')}${d.length>5?' ほか':''}（${d.length}回）`:'まだ配っていません';
  $('#sMemo').value=r.memo||'';$('#sDel').hidden=!b.custom;
}
function closeSheet(){if($('#sheet').hidden)return;$('#sMemo').blur();$('#sheet').hidden=true;selected=null;highlight()}
$('#sClose').onclick=closeSheet;
$$('#sKids button').forEach(x=>x.onclick=()=>{edit(selected,r=>{r.k=r.k===x.dataset.k?null:x.dataset.k});fillSheet()});
$('#sDone').onclick=()=>{edit(selected,toggleDone);fillSheet()};
$('#sBan').onclick=()=>{edit(selected,r=>{r.ban=!r.ban});fillSheet()};
$('#sMemo').oninput=e=>{edit(selected,r=>{r.memo=e.target.value})};
$('#sDel').onclick=()=>{
  if(!confirm('この地点と記録を削除しますか？'))return;
  const b=selected;delete S.recs[b.id];byId.delete(b.id);B.splice(B.indexOf(b),1);save();closeSheet();drawOne(b);updateCount();
};

map.on('click',e=>{
  if(!$('#sheet').hidden){const b=map.getZoom()>=MINZ&&hit(e.latlng);if(b&&b!==selected)openSheet(b);else closeSheet();return}
  if(map.getZoom()<MINZ){map.setView(e.latlng,18);return}
  const b=hit(e.latlng);if(!b)return;
  if(mode==='view')openSheet(b);else stamp(b);
});
map.on('contextmenu',e=>{
  if(map.getZoom()<MINZ)return;
  const b=hit(e.latlng);if(b)return openSheet(b);
  if(!confirm('ここに地点を追加しますか？（地図に建物がない場合）'))return;
  const id='c'+Date.now(),c=[+e.latlng.lat.toFixed(6),+e.latlng.lng.toFixed(6)];
  S.recs[id]={c,d:[],u:Date.now()};save();syncCustom();const n=byId.get(id);drawOne(n);openSheet(n);
});

/* ---------- モード ---------- */
const HELP={view:'建物をタップすると入力画面が出ます',o:'生徒がいそうな建物をどんどんタップ',done:'投函した建物をタップ'};
function setMode(m){mode=m;closeSheet();$$('.modes button').forEach(b=>b.classList.toggle('on',b.dataset.mode===m));$('#modeHelp').textContent=HELP[m]}
$$('.modes button').forEach(b=>b.onclick=()=>setMode(b.dataset.mode));
$('#zin').onclick=()=>map.zoomIn(.5);$('#zout').onclick=()=>map.zoomOut(.5);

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
let areas=null;
async function showAreas(on){
  $('#legend').hidden=!on;
  if(!on){map.removeLayer(areaG);return}
  if(!areas){
    try{areas=await (await fetch('areas.json')).json()}catch(e){toast('色分けのデータを読み込めませんでした');return}
    for(const [name,v,rings] of areas){
      let i=0;if(v!==null)while(i<BREAKS.length&&v>=BREAKS[i])i++;
      areaG.addLayer(L.polygon(rings,{renderer:areaR,pane:'areas',interactive:false,weight:1,color:'#555',fillColor:v===null?'#ccc':PAL[i],fillOpacity:.38}));
    }
    $('#legend').innerHTML='0〜4歳（2020年）<br>'+['〜17人','18〜34人','35〜50人','51〜75人','76人〜'].map((t,i)=>`<i style="background:${PAL[i]}"></i>${t}`).join('<br>');
  }
  if(S.set.areas)areaG.addTo(map);
}
$('#cAreas').onchange=e=>{S.set.areas=e.target.checked;save();showAreas(S.set.areas)};
function setBase(){if(!map.hasLayer(osm))osm.addTo(map);document.getElementById('map').classList.toggle('pale',!!S.set.pale)}
$('#cPale').onchange=e=>{S.set.pale=e.target.checked;save();setBase()};

/* ---------- 一覧 ---------- */
let filter='om';
const origin=()=>me?L.latLng(me.p):map.getCenter();
function renderList(){
  const o=origin(),items=[];
  for(const [id,r] of Object.entries(S.recs)){
    const b=byId.get(id);if(!b)continue;
    const ok=filter==='om'?(r.k==='o'||r.k==='m')&&!r.ban&&!recent(r):filter==='done'?!!lastDone(r):!!r.ban;
    if(ok)items.push({b,r,m:map.distance(o,b.c)});
  }
  items.sort((a,b)=>filter==='done'?(lastDone(b.r)>lastDone(a.r)?1:lastDone(b.r)<lastDone(a.r)?-1:a.m-b.m):a.m-b.m);
  $('#lNote').textContent=(filter==='om'?`60日以内に配っていない建物。`:'')+(filter==='done'?'新しい順。':`${me?'現在地':'地図の中心'}から近い順。`)+` ${items.length}件`;
  const box=$('#lItems');box.textContent='';
  for(const {b,r,m} of items.slice(0,100)){
    const el=document.createElement('button');el.className='item';
    const i=document.createElement('i');i.style.background=r.ban?'#000':r.k?KCOL[r.k]:'#66bb6a';
    const s=document.createElement('span');s.textContent=(b.custom?'追加した地点':TYPE[b.t])+(r.k?`・${KNAME[r.k]}`:'')+(r.memo?`　${r.memo}`:'');
    const d=document.createElement('em');d.textContent=filter==='done'?jd(lastDone(r)):m<1000?`${Math.round(m)}m`:`${(m/1000).toFixed(1)}km`;
    el.append(i,s,d);el.onclick=()=>{$('#panel').hidden=true;setFollow(false);setMode('view');map.setView(b.c,19,{animate:false});draw();openSheet(b)};
    box.append(el);
  }
  if(!items.length){const p=document.createElement('p');p.className='muted';p.textContent=filter==='om'?'まだありません。地図で建物をタップして「いそう」「かも」を付けると、ここに近い順で並びます。':'まだありません。';box.append(p)}
}
$('#menuBtn').onclick=()=>{closeSheet();$('#toast').hidden=true;renderList();$('#panel').hidden=false};
$('#pClose').onclick=()=>$('#panel').hidden=true;
$$('.tabs button').forEach(b=>b.onclick=()=>{$$('.tabs button').forEach(x=>x.classList.toggle('on',x===b));$('#tList').hidden=b.dataset.tab!=='list';$('#tSet').hidden=b.dataset.tab!=='set'});
$$('#lFilter button').forEach(b=>b.onclick=()=>{filter=b.dataset.f;$$('#lFilter button').forEach(x=>x.classList.toggle('on',x===b));renderList()});

/* ---------- 控え ---------- */
$('#bExport').onclick=async()=>{
  const name=`haifu-hikae-${ymd()}.json`,text=JSON.stringify({app:'tap-map',v:1,recs:S.recs});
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
    let n=0;
    for(const [id,r] of Object.entries(j.recs)){const o=clean(id,r);if(o&&!isEmpty(o)&&(!S.recs[id]||(S.recs[id].u||0)<o.u)){S.recs[id]=o;n++}}
    save();syncCustom();draw();updateCount();$('#bMsg').textContent=`${n}件を取り込みました。`;
  }catch(err){$('#bMsg').textContent='このアプリの控えファイルではありません。'}
};
$('#bWipe').onclick=()=>{
  if(!confirm('このiPhoneの記録をすべて削除します。元に戻せません。'))return;
  for(const [id,r] of Object.entries(S.recs))if(r.c){const b=byId.get(id);byId.delete(id);if(b)B.splice(B.indexOf(b),1)}
  S.recs={};save();draw();updateCount();renderList();$('#bMsg').textContent='削除しました。';
};

/* ---------- 起動 ---------- */
const standalone=()=>navigator.standalone===true||matchMedia('(display-mode: standalone)').matches;
$('#iClose').onclick=()=>$('#install').hidden=true;
(async()=>{
  db=await openDB();
  const d=await idbGet('state');if(d)S={recs:d.recs||{},set:{...S.set,...d.set}};
  const v=S.set.view;
  map.setView(v?v.c:HOME,v?v.z:18);setBase();
  $('#cAreas').checked=S.set.areas;$('#cPale').checked=S.set.pale;setMode('view');updateCount();
  if(S.set.areas)showAreas(true);
  if(/iPhone|iPad|iPod/.test(navigator.userAgent)&&!standalone())$('#install').hidden=false;
  try{
    const res=await fetch('buildings.json');if(!res.ok)throw 0;
    const j=await res.json();MESHES=new Set(j.meshes);decode(j.rows);
  }catch(e){alert('建物のデータを読み込めませんでした。電波のある場所で開き直してください。')}
  syncCustom();draw();
  map.on('moveend',()=>{draw();const c=map.getCenter();S.set.view={c:[c.lat,c.lng],z:map.getZoom()};clearTimeout(map._vt);map._vt=setTimeout(save,800)});
  document.body.dataset.ready='1';
  if(navigator.storage&&navigator.storage.persist)navigator.storage.persist().catch(()=>{});
  if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
})();
