const CACHE = 'calcubite-v26-original-ui';
const ASSETS = ['/','/index.html','/app.html','/style.css?v=26','/ascent.css?v=26','/modern.css?v=26','/core.js?v=26','/presentation.js?v=26','/workspace.js?v=26','/script.js?v=26','/auth.js?v=26','/plan.js?v=26','/account.js?v=26','/paid.js?v=26','/off.js?v=26','/diary.js?v=26','/onboarding.js?v=26','/vendor/zxing.min.js','/manifest.json'];
self.addEventListener('install', event => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE).then(cache => Promise.allSettled(ASSETS.map(path => cache.add(path)))));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('calcubite') && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request=event.request, url=new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || !ASSETS.some(a=>a===url.pathname+url.search||a.split('?')[0]===url.pathname)) return;
  event.respondWith((async () => {
    const cache=await caches.open(CACHE);
    try {
      const response=await fetch(request);
      if (response.ok) await cache.put(request,response.clone());
      return response;
    } catch (error) {
      const stored=await cache.match(request) || await cache.match(url.pathname);
      if (stored) return stored;
      if (request.mode==='navigate') return (await cache.match('/app.html')) || Response.error();
      return Response.error();
    }
  })());
});
