const V="livraisons-v3",F=["./","./index.html","./ocr-table.js","./manifest.webmanifest","./icon-180.png","./icon-192.png","./icon-512.png"];
self.addEventListener("install",e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(F)));self.skipWaiting()});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==V).map(x=>caches.delete(x)))));self.clients.claim()});
self.addEventListener("fetch",e=>{
  if(e.request.method!=="GET"||new URL(e.request.url).origin!==location.origin)return;
  e.respondWith(caches.match(e.request).then(r=>{
    const n=fetch(e.request).then(res=>{if(res.ok){const c=res.clone();caches.open(V).then(k=>k.put(e.request,c))}return res}).catch(()=>r);
    return r||n;
  }));
});
