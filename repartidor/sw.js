// Recibe los avisos del portal del repartidor aunque esté cerrado.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => {
  let d = {}; try { d = e.data.json(); } catch (x) {}
  e.waitUntil(self.registration.showNotification(d.titulo || "Entregas", { body: d.texto || "Mira tus entregas.", tag: d.tag || "entregas", renotify: true, icon: "/assets/favicon-512.png?v=2", badge: "/assets/favicon-64.png?v=2" }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((cs) => { const c = cs.find((x) => x.url.includes("/repartidor/")); return c ? c.focus() : self.clients.openWindow("/repartidor/"); }));
});
