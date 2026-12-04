const CACHE='farm-manager-v5';
const CORE=['./','./index.html','./manifest.json','./icon.svg','./company-logo.jpg'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(CORE)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil((async()=>{const names=await caches.keys();await Promise.all(names.filter(n=>n.startsWith('farm-manager-')&&n!==CACHE).map(n=>caches.delete(n)));await self.clients.claim()})()));
self.addEventListener('fetch',e=>{
 const u=new URL(e.request.url);
 if(e.request.method!=='GET') return;
 e.respondWith(caches.match(e.request).then(cached=>{
   const network=fetch(e.request).then(r=>{
     if(r.ok && (u.origin===self.location.origin || u.hostname==='www.gstatic.com')){
       const copy=r.clone(); caches.open(CACHE).then(c=>c.put(e.request,copy));
     }
     return r;
   }).catch(()=>cached);
   return cached||network;
 }));
});
