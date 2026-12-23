// Pick Docs service worker: keeps the app itself available offline.
// It only stores the app's own code and assets. Your files are never sent
// anywhere and never pass through here (they are read straight from disk).
const VERSION = "__VERSION__";
const PAGES = __PAGES__;
const PRECACHE = __PRECACHE__;
const CACHE = `pickdocs-${VERSION}`;
const RUNTIME = `pickdocs-runtime-${VERSION}`;

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // Store each page, then the scripts and styles it uses.
      const assets = new Set();
      await Promise.allSettled(
        PAGES.map(async (page) => {
          const res = await fetch(new Request(page, { cache: "reload" }));
          if (!res.ok) return;
          await cache.put(page, res.clone());
          const html = await res.text();
          for (const m of html.matchAll(/\/_next\/static\/[^"'\s)\\]+/g)) assets.add(m[0]);
        }),
      );
      // One failed file shouldn't stop the rest from being stored.
      await Promise.allSettled([...PRECACHE, ...assets].map((url) => cache.add(new Request(url, { cache: "reload" }))));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key !== CACHE && key !== RUNTIME) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

// Only this version's caches are searched, so an update never serves old files.
async function fromCache(request) {
  for (const name of [CACHE, RUNTIME]) {
    const hit = await (await caches.open(name)).match(request, { ignoreSearch: true });
    if (hit) return hit;
  }
  return undefined;
}

async function networkFirst(request, fallbackUrl) {
  try {
    const res = await fetch(request);
    if (res.ok) {
      const cache = await caches.open(RUNTIME);
      cache.put(request, res.clone());
    }
    return res;
  } catch (err) {
    const hit = (await fromCache(request)) || (fallbackUrl && (await (await caches.open(CACHE)).match(fallbackUrl)));
    if (hit) return hit;
    throw err;
  }
}

async function cacheFirst(request) {
  const hit = await fromCache(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) (await caches.open(RUNTIME)).put(request, res.clone());
  return res;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    // Pages: fresh when online, stored copy when offline.
    const page = url.pathname === "/" ? "/" : url.pathname.replace(/\/$/, "");
    event.respondWith(networkFirst(request, PAGES.includes(page) ? page : "/"));
    return;
  }
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/vendor/") || url.pathname.startsWith("/workers/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(cacheFirst(request));
    return;
  }
  if (url.pathname.endsWith(".txt") || url.pathname === "/manifest.webmanifest") event.respondWith(networkFirst(request));
});
