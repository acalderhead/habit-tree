/* Offline cache for the app shell. After changing any file, bump VERSION here and the matching ?v= numbers in index.html, so phones pick up the update. */
const VERSION = "habit-tree-v31";
const FILES = ["./", "index.html", "app.css?v=31", "app.js?v=31", "archivo-narrow.woff2", "archivo-narrow-license.txt", "manifest.webmanifest", "icon.svg", "icon-180.png", "icon-192.png", "icon-512.png"];
self.addEventListener("install", e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES.map(f => new Request(f, { cache: "reload" }))))); self.skipWaiting(); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("habit-tree-") && k !== VERSION).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET") return;
  /* other github.io projects share this origin, so only this app's caches are touched */
  /* network first, so an online phone always gets the latest files; cache when offline */
  e.respondWith(fetch(e.request, { cache: "no-cache" }).then(r => { if (r.ok) { const c = r.clone(); caches.open(VERSION).then(x => x.put(e.request, c)); } return r; }).catch(() => caches.open(VERSION).then(c => c.match(e.request, { ignoreSearch: true })).then(r => r || Response.error())));
});
