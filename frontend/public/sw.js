// The server sends JSON after a buyer registers a PushSubscription:
// { title, body, dropId, path? } where path is an in-app route such as
// "./#/item/<id>". Drop notifications have no path and open #/drops.
const safePath = (path) =>
  typeof path === "string" && path.startsWith("./#/") ? path : "./#/drops";

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data?.json() || {};
  } catch {
    data.body = event.data?.text();
  }
  event.waitUntil(
    self.registration.showNotification(data.title || "New on Thryft", {
      body: data.body || "A store you follow has a new drop.",
      tag: data.dropId,
      data: { path: safePath(data.path) },
    }),
  );
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const path = safePath(event.notification.data?.path);
  event.waitUntil(
    clients.openWindow(new URL(path, self.registration.scope).href),
  );
});
