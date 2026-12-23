const CACHE_NAME = "pokedex-shell-v10";
const SHELL_FILES = ["./", "./index.html", "./style.css", "./app.js"];

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(SHELL_FILES.map(async path => {
      try {
        const url = new URL(path, self.registration.scope).href;
        const response = await fetch(url, {cache: "reload"});
        if (response.ok) await cache.put(url, response);
      } catch { /* Keep installing when an optional shell path is unavailable. */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith("pokedex-shell-") && key !== CACHE_NAME).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.includes("/api/")) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);
    try {
      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone());
      return response;
    } catch {
      if (cached) return cached;
      if (request.mode === "navigate") {
        return (await cache.match(new URL("./index.html", self.registration.scope).href))
          || (await cache.match(new URL("./", self.registration.scope).href));
      }
      return Response.error();
    }
  })());
});
