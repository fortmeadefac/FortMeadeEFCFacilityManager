/* Stub for the retired Personnel Management test app.
 * Installed iPads still have personnel-management-v3 registered at this
 * exact script URL (scope /personnel/). This worker replaces it, clears
 * only personnel-management- caches (never the parent EFC Tools cache),
 * unregisters itself, and does not intercept fetches, so the old app
 * cannot be served from cache after activation.
 */
self.addEventListener('install', function (event) {
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (key) {
        return key.indexOf('personnel-management-') === 0;
      }).map(function (key) {
        return caches.delete(key);
      }));
    }).then(function () {
      return self.registration.unregister();
    }).then(function () {
      return self.clients.matchAll({type: 'window'});
    }).then(function (clients) {
      clients.forEach(function (client) {
        if (client.navigate) client.navigate(client.url);
      });
    })
  );
});
