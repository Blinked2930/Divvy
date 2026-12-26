// Imported by the generated service worker (see workbox.importScripts in vite.config.ts).
self.addEventListener('push', (event) => {
  const { title, body, groupId, tag } = event.data ? event.data.json() : {};
  event.waitUntil(
    self.registration.showNotification(title || 'Divvy', {
      body,
      tag,
      icon: '/icons/icon-192.png',
      data: { groupId },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { groupId } = event.notification.data || {};
  event.waitUntil(
    (async () => {
      const [open] = await self.clients.matchAll({ type: 'window' });
      if (open) {
        // Switch group in place rather than reloading the page.
        if (groupId) open.postMessage({ type: 'open-group', groupId });
        await open.focus();
        return;
      }
      await self.clients.openWindow(groupId ? `/?group=${encodeURIComponent(groupId)}` : '/');
    })(),
  );
});
