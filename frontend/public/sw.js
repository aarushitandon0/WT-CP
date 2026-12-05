// The server sends JSON after a buyer registers a PushSubscription.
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
      data: { path: "./#/drops" },
    }),
  );
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    clients.openWindow(new URL("./#/drops", self.registration.scope).href),
  );
});
