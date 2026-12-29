const CACHE = 'calcubite-v25-flow';
const ASSETS = ['/','/index.html','/app.html','/flow.css?v=25','/viral.js?v=25','/core.js?v=25','/presentation.js?v=25','/workspace.js?v=25','/script.js?v=25','/auth.js?v=25','/plan.js?v=25','/account.js?v=25','/paid.js?v=25','/off.js?v=25','/diary.js?v=25','/onboarding.js?v=25','/vendor/zxing.min.js','/manifest.json'];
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
