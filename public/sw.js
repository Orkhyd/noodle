// Shows the notifications sent when a followed project gets a new version, even with the site closed.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  const { title, body, url, tag } = event.data.json();
  event.waitUntil(self.registration.showNotification(title, { body, tag, lang: "fr", icon: "/icon-192.png", data: { url } }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { url } = event.notification.data;
  event.waitUntil(
    (async () => {
      // Reuse a tab that shows the list, but never one where a form is being filled in.
      const tabs = await self.clients.matchAll({ type: "window" });
      const list = tabs.find((tab) => new URL(tab.url).pathname === "/");
      if (!list) return self.clients.openWindow(url);
      await list.focus();
      await list.navigate(url);
    })(),
  );
});
