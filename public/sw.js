const cacheName = 'po-dots-shell-v2';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll(['/offline.html', '/theme.css'])).then(() => self.skipWaiting()));
});

self.addEventListener('push', (event) => {
  event.waitUntil(self.registration.showNotification('po-dots', {
    body: 'Tenés avisos nuevos en la conversación.', icon: '/icon.svg', tag: 'po-dots-reminders',
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find((client) => new URL(client.url).pathname === '/');
    if (existing) return existing.focus();
    return self.clients.openWindow('/');
  })());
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
