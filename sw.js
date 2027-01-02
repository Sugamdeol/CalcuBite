const CACHE = 'calcubite-v28';
const ASSETS = ['/','/index.html','/app.html','/style.css?v=28','/ascent.css?v=28','/modern.css?v=28','/core.js?v=28','/presentation.js?v=28','/workspace.js?v=28','/script.js?v=28','/auth.js?v=28','/plan.js?v=28','/account.js?v=28','/paid.js?v=28','/off.js?v=28','/diary.js?v=28','/onboarding.js?v=28','/vendor/zxing.min.js','/manifest.json'];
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
