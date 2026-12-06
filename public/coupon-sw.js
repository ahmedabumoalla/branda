/* Lock-screen notices of new coupon requests for the brand's owner and staff (2026-12-06).
   Notices only: no fetch handler, so pages and data are never cached or intercepted. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

self.addEventListener("push", event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data ? event.data.text() : "" }; }
  const url = typeof data.url === "string" && data.url.startsWith("/") ? data.url : "/cashier";
  event.waitUntil(self.registration.showNotification(data.title || "طلب كوبون جديد", {
    body: data.body || "",
    icon: "/brand/barndaksa-app-icon-192.png",
    badge: "/brand/barndaksa-app-icon-192.png",
    tag: data.tag || "coupon-request",
    renotify: true,
    requireInteraction: true,
    dir: "rtl",
    lang: "ar",
    data: { url },
  }));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/cashier", self.location.origin);
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const open = windows.find(client => new URL(client.url).pathname === url.pathname);
    if (open) { await open.focus(); if ("navigate" in open) await open.navigate(url.href).catch(() => undefined); return; }
    await self.clients.openWindow(url.href);
  })());
});
