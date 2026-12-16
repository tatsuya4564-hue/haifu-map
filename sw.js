'use strict';
const APP='app-10';
const FILES=['./','app.css','app.js','leaflet.css','leaflet.js','buildings8.json','areas8.json','manifest.webmanifest','admin.html','admin.webmanifest','icon-admin-180.png','icon-admin-192.png','icon-180.png','icon-192.png','LICENSE-leaflet.txt'];
self.addEventListener('install',e=>e.waitUntil(caches.open(APP).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('app-')&&k!==APP).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);if(e.request.method!=='GET')return;
  /* 地図タイル（OpenStreetMap）はOSMの規約によりここでは保存せず、ブラウザの通常のキャッシュに任せる */
  if(u.origin!==location.origin)return;
  const isData=/\.(json|png)$/.test(u.pathname);
  e.respondWith(caches.open(APP).then(async c=>{
    const hit=await c.match(e.request,{ignoreSearch:true});
    if(isData&&hit)return hit;
    try{const res=await fetch(e.request);if(res.ok)c.put(e.request,res.clone());return res}
    catch(err){if(hit)return hit;throw err}
  }));
});
