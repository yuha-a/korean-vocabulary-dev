const CACHE_NAME = "hanwords-v34-label-history";
const CORE = [
  "./",
  "./index.html",
  "./style.css",
  "./app.js",
  "./i18n.js",
  "./variants.js",
  "./firebase-config.js?v=31",
  "./sync.js?v=32",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
];
self.addEventListener("install", (e) =>
  e.waitUntil(
    (async () => {
      const c = await caches.open(CACHE_NAME);
      await c.addAll(CORE.map((u) => new Request(u, { cache: "reload" })));
      await self.skipWaiting();
    })(),
  ),
);
self.addEventListener("activate", (e) =>
  e.waitUntil(
    (async () => {
      for (const k of await caches.keys())
        if (k.startsWith("hanwords-") && k !== CACHE_NAME)
          await caches.delete(k);
      await self.clients.claim();
    })(),
  ),
);
self.addEventListener("fetch", (e) => {
  if (
    e.request.method !== "GET" ||
    new URL(e.request.url).origin !== self.location.origin
  )
    return;
  e.respondWith(
    (async () => {
      const c = await caches.open(CACHE_NAME);
      const hit = await c.match(e.request);
      try {
        const r = await fetch(e.request);
        if (r.ok) await c.put(e.request, r.clone());
        return r;
      } catch {
        if (hit) return hit;
        if (e.request.mode === "navigate")
          return (await c.match("./index.html")) || Response.error();
        return Response.error();
      }
    })(),
  );
});
