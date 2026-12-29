const CACHE = 'calcubite-v24-flow';
const ASSETS = ['/','/index.html','/app.html','/flow.css?v=24','/viral.js?v=24','/core.js?v=24','/presentation.js?v=24','/workspace.js?v=24','/script.js?v=24','/auth.js?v=24','/plan.js?v=24','/account.js?v=24','/paid.js?v=24','/off.js?v=24','/diary.js?v=24','/onboarding.js?v=24','/vendor/zxing.min.js','/manifest.json'];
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
