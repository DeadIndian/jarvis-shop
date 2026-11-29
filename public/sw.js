// Makes the web app installable. App files come from the network first (so a new version shows at once) and the last copy
// is used when the network is down. Live data (/api, /phone, /pay) is never cached.
const CACHE = "chitragupta-v1";
const SHELL = ["/", "/index.html", "/counter.html", "/kitchen.html", "/owner.html", "/theme.css", "/ui.js", "/common.js", "/units.js", "/favicon.svg"];

self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || !SHELL.includes(url.pathname)) return;
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(url.pathname, copy)); }
    return r;
  }).catch(async () => (await caches.match(url.pathname)) || Response.error()));
});
