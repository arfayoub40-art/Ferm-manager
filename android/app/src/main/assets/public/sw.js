const CACHE='farm-manager-v23';
const CORE=['./','./index.html','./manifest.json','./icon.svg'];

self.addEventListener('install',event=>{
 event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(CORE)).then(()=>self.skipWaiting()));
});

self.addEventListener('activate',event=>{
 event.waitUntil((async()=>{
  const names=await caches.keys();
  await Promise.all(names.filter(name=>name.startsWith('farm-manager-')&&name!==CACHE).map(name=>caches.delete(name)));
  await self.clients.claim();
 })());
});

self.addEventListener('fetch',event=>{
 const request=event.request;
 if(request.method!=='GET')return;
 const url=new URL(request.url);
 if(url.hostname==='www.gstatic.com'&&url.pathname.startsWith('/firebasejs/')){
  event.respondWith(caches.open(CACHE).then(async c=>{const hit=await c.match(request);if(hit)return hit;const res=await fetch(request);if(res.ok||res.type==='opaque')c.put(request,res.clone());return res;}));
  return;
 }
 if(url.origin!==self.location.origin)return;
 event.respondWith((async()=>{
  const cache=await caches.open(CACHE);
  try{
   const network=fetch(request,{cache:'no-store'}).then(async response=>{if(response&&response.ok)await cache.put(request,response.clone());return response;});
   event.waitUntil(network.catch(()=>{}));
   const saved=await cache.match(request);
   if(!saved)return await network;
   return await Promise.race([network,new Promise(done=>setTimeout(()=>done(saved.clone()),2500))]);
  }catch(error){
   const cached=await cache.match(request);
   if(cached)return cached;
   if(request.mode==='navigate'){
    const shell=await cache.match('./index.html');
    if(shell)return shell;
   }
   throw error;
  }
 })());
});
