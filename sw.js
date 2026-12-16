// PLAY GAME サイトの Service Worker
// ・ページとデータはネット優先（いつも最新）。つながらないときだけ前回の内容を表示する
// ・画像やフォントは一度読んだらキャッシュから出す
const VERSION = "pg-v10";
const SHELL = [
  "./",
  "./index.html",
  "./data.js",
  "./manifest.webmanifest",
  "./icon-192.png",
  "./icon-512.png",
  "./favicon-32.png",
  "./img/mark2.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const isStatic = (url) =>
  /\.(png|jpg|jpeg|gif|webp|svg|ico|woff2?)$/i.test(url.pathname) ||
  url.hostname === "fonts.gstatic.com";

async function networkFirst(req) {
  const cache = await caches.open(VERSION);
  try {
    const res = await fetch(req);
    if (res && (res.ok || res.type === "opaque")) cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch: req.mode === "navigate" });
    if (hit) return hit;
    if (req.mode === "navigate") return (await cache.match("./index.html")) || Response.error();
    throw err;
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(VERSION);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res && (res.ok || res.type === "opaque")) cache.put(req, res.clone());
  return res;
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  const sheet = url.hostname === "docs.google.com" && url.pathname.includes("/gviz/");
  const fontCss = url.hostname === "fonts.googleapis.com";
  if (!sameOrigin && !sheet && !fontCss && url.hostname !== "fonts.gstatic.com") return;
  e.respondWith(isStatic(url) ? cacheFirst(req) : networkFirst(req));
});
