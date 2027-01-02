const CACHE = 'farm-manager-v106';
const CORE = ['./', './index.html', './farmer.html', './manifest.json', './icon.svg', './icon-192.png', './icon-512.png', './app-version.js', './app-version.json', './farm-map.js', './vendor/leaflet.js', './vendor/leaflet.css', './auth-rbac.js', './farmer-admin.js', './farmer.js', './farmer.webmanifest', './company-logo.jpg', './vendor/firebase/firebase-app-compat.js', './vendor/firebase/firebase-auth-compat.js', './vendor/firebase/firebase-firestore-compat.js', './vendor/images/layers-2x.png', './vendor/images/layers.png', './vendor/images/marker-icon-2x.png', './vendor/images/marker-icon.png', './vendor/images/marker-shadow.png'];
// مربعات الخريطة التي شوهدت تبقى متاحة دون أنترنت.
const TILES = 'farm-tiles-v1';
const TILE_HOSTS = ['tile.openstreetmap.org', 'server.arcgisonline.com'];
const MAX_TILES = 600;

// Hosting يعيد توجيه /index.html و /farmer.html، والمتصفح يرفض فتح صفحة من ردّ مُعاد توجيهه.
const clean = async response => response.redirected
  ? new Response(await response.blob(), { status: response.status, statusText: response.statusText, headers: response.headers })
  : response;

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => Promise.all(CORE.map(async path => {
    const response = await fetch(path, { cache: 'reload' });
    if (!response.ok) throw new Error('precache failed: ' + path);
    await cache.put(path, await clean(response));
  }))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith('farm-manager-') && name !== CACHE).map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (TILE_HOSTS.includes(url.hostname)) {
    event.respondWith((async () => {
      const cache = await caches.open(TILES), cached = await cache.match(request);
      // الشبكة أولاً حتى تتجدد صور الخريطة؛ المخزنة تُستعمل دون اتصال فقط
      let response;
      try { response = await fetch(request, { cache: 'no-cache' }); } catch (error) { if (cached) return cached; throw error; }
      if (!response.ok && cached) return cached;
      if (response.ok) {
        await cache.put(request, response.clone());
        const keys = await cache.keys();
        if (keys.length > MAX_TILES) await Promise.all(keys.slice(0, keys.length - MAX_TILES).map(key => cache.delete(key)));
      }
      return response;
    })());
    return;
  }
  if (url.origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const response = await fetch(request, { cache: 'no-store' });
      if (response && response.ok) await cache.put(request, response.clone());
      return response;
    } catch (error) {
      const navigation = request.mode === 'navigate';
      const cached = await cache.match(request, { ignoreSearch: navigation });
      if (cached) return clean(cached);
      if (navigation) {
        const farmer = /\/farmer(\.html)?$/.test(url.pathname);
        const shell = await cache.match(farmer ? './farmer.html' : './index.html');
        if (shell) return clean(shell);
      }
      throw error;
    }
  })());
});
