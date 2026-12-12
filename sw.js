// sw.js - lets the app open without internet (after the first visit).
// Change VERSION when you update the app so phones get the new files.
const VERSION = "th-v3";
const FILES = [
  "./", "index.html", "style.css", "manifest.json", "icon-192.png",
  "js/app.js", "js/parse.js", "js/pdfread.js", "js/route.js", "js/sheet.js", "js/notes.js", "js/csv.js", "js/clean.js",
  "lib/pdf.min.mjs", "lib/pdf.worker.min.mjs", "lib/xlsx.mini.min.js",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

// app files: network first (so updates show up), fall back to the saved copy when offline.
// map services are never cached here.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || e.request.method !== "GET") return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(VERSION).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
