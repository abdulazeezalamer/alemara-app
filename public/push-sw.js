/* الإمارة — push handling, imported into the Workbox service worker (importScripts).
 * Payloads come from our Cloudflare Worker through Firebase Cloud Messaging as data-only
 * messages: { title, body, url, tag, type, icon }. */

/* global self, clients */

var openViewUrl = null;

self.addEventListener('message', function (event) {
  var d = event.data || {};
  if (d.type === 'alemara:view') openViewUrl = d.url || null;
});

function readPayload(event) {
  if (!event.data) return {};
  var raw;
  try {
    raw = event.data.json();
  } catch (e) {
    return { title: 'الإمارة', body: event.data.text() };
  }
  // FCM wraps data-only messages: { data: {...}, from, fcmMessageId }
  var data = raw && raw.data ? raw.data : raw || {};
  var notif = (raw && raw.notification) || {};
  return {
    title: data.title || notif.title || 'الإمارة',
    body: data.body || notif.body || '',
    url: data.url || (raw.fcmOptions && raw.fcmOptions.link) || '/',
    tag: data.tag || undefined,
    type: data.type || '',
    icon: data.icon || notif.icon || '/pwa-192x192.png',
  };
}

// Apple only lets a site keep push if every push shows a notification.
var isApple = /iPhone|iPad|iPod|Macintosh/.test(self.navigator.userAgent || '');

self.addEventListener('push', function (event) {
  var p = readPayload(event);
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
      var focused = list.some(function (c) {
        return c.focused && c.visibilityState === 'visible';
      });
      var sameChatOpen = focused && openViewUrl && p.url === openViewUrl && p.type !== 'call';
      // Same conversation already open and focused: no system notification.
      if (!isApple && sameChatOpen) {
        return undefined;
      }
      return self.registration
        .showNotification(p.title, {
          body: p.body,
          icon: p.icon,
          badge: '/pwa-192x192.png',
          tag: p.tag,
          renotify: Boolean(p.tag) && !(isApple && sameChatOpen),
          requireInteraction: p.type === 'call',
          silent: Boolean(isApple && sameChatOpen),
          vibrate: p.type === 'call' ? [400, 200, 400, 200, 400] : [120],
          dir: 'rtl',
          lang: 'ar',
          data: { url: p.url },
        })
        .then(function () {
          // Apple needs every push to show a notification, so on iPhone we show it and take it
          // back at once when that chat is already on screen.
          if (!(isApple && sameChatOpen)) return undefined;
          return new Promise(function (resolve) {
            setTimeout(resolve, 700);
          })
            .then(function () {
              return self.registration.getNotifications();
            })
            .then(function (list) {
              list.forEach(function (n) {
                if (n.data && n.data.url === p.url) n.close();
              });
            });
        });
    })
  );
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var url = (event.notification.data && event.notification.data.url) || '/';
  var target = new URL(url, self.location.origin).href;
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i += 1) {
        var c = list[i];
        if (new URL(c.url).origin === self.location.origin) {
          c.postMessage({ type: 'alemara:navigate', url: url });
          return c.focus();
        }
      }
      return clients.openWindow(target);
    })
  );
});

/* Android «شارك» → الإمارة (manifest share_target): the shared picture is kept for a
 * moment in Cache Storage and the app opens the sticker maker on it. */
self.addEventListener('fetch', function (event) {
  var url = new URL(event.request.url);
  if (event.request.method !== 'POST' || url.origin !== self.location.origin || url.pathname !== '/share-sticker') return;
  event.respondWith(
    (async function () {
      try {
        var form = await event.request.formData();
        var file = form.get('file');
        if (file && typeof file !== 'string') {
          var cache = await caches.open('alemara-share');
          await cache.put('/shared-sticker-file', new Response(file, { headers: { 'content-type': file.type || 'image/png' } }));
        }
      } catch (e) {
        /* open the app anyway */
      }
      return Response.redirect('/?share=sticker', 303);
    })()
  );
});
