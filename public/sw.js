const cacheName = 'po-dots-shell-v2';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll(['/offline.html', '/theme.css'])));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) =>
    Promise.all(keys.filter((key) => key.startsWith('po-dots-shell-') && key !== cacheName)
      .map((key) => caches.delete(key)))));
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || event.request.method !== 'GET') return;
  if (url.pathname === '/theme.css') {
    event.respondWith(fetch(event.request).catch(async () => await caches.match('/theme.css') ?? Response.error()));
    return;
  }
  if (event.request.mode !== 'navigate' || url.pathname === '/api' || url.pathname.startsWith('/api/')) return;
  event.respondWith(fetch(event.request).catch(async () => {
    return await caches.match('/offline.html') ?? Response.error();
  }));
});
