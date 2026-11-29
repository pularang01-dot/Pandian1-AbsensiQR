/*
 * Service worker Pandian Smart Attendance.
 * SENGAJA minimal dan aman untuk data pribadi siswa:
 *  - TIDAK menyimpan halaman, data, atau respons API/otentikasi apa pun di cache.
 *  - Hanya menyimpan halaman "tidak ada sambungan" dan lambang sekolah.
 *  - Absensi, pemindaian QR, dan semua data tetap membutuhkan internet.
 */
const CACHE = "pandian-shell-v1";
const OFFLINE = "/offline.html";
const PRECACHE = [OFFLINE, "/logo.png", "/icons/icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || req.mode !== "navigate") return; // selain pembukaan halaman: biarkan jaringan biasa
  e.respondWith(fetch(req).catch(() => caches.match(OFFLINE)));
});

/* Notifikasi push (pengingat absensi). Isi hanya judul dan pesan singkat; tidak ada data pribadi lain yang disimpan. */
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = {}; }
  const title = d.title || "Pandian Smart Attendance";
  e.waitUntil(self.registration.showNotification(title, {
    body: d.body || "",
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    tag: "attendance-reminder",
    renotify: true,
    data: { url: d.url || "/" },
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "/";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) { if ("focus" in c) { c.navigate(url); return c.focus(); } }
    return self.clients.openWindow(url);
  }));
});