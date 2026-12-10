/*
 * Stylo back office — service worker for «إشعارات الطلبات» (Web Push).
 * It only shows the notification the server sends ({ title, body, url, tag }) and opens the order
 * when clicked. No caching, no fetch handling: the back office always loads fresh from the server.
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'ستايلو', body: event.data ? event.data.text() : '' };
  }
  const base = self.registration.scope; // …/admin/
  event.waitUntil(
    self.registration.showNotification(data.title || 'طلب جديد في ستايلو', {
      body: data.body || '',
      tag: data.tag || 'stylo-order',
      icon: `${base}apple-touch-icon.png`,
      badge: `${base}favicon.svg`,
      dir: 'rtl',
      lang: 'ar',
      requireInteraction: true,
      data: { url: typeof data.url === 'string' && data.url.startsWith('/admin/') ? data.url : '/admin/orders' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data && event.notification.data.url ? event.notification.data.url : '/admin/', self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      for (const w of wins) {
        if (w.url.startsWith(self.registration.scope) && 'focus' in w) {
          return w.focus().then(() => ('navigate' in w ? w.navigate(target) : undefined));
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});
