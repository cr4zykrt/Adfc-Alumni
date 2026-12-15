/* ADFC Alumni Portal - offline fallback.
   - the app itself (pages, styles, scripts, images) is saved in the browser, so the site opens without internet
   - the last data the server sent (profile, alumni, boards, notifications) is shown when offline
   - changes made offline are queued by api.js and sent when the connection is back */
const VERSION = "adfc-v2";
const SHELL = VERSION + "-shell";
const DATA = VERSION + "-data";

const SHELL_FILES = [
  "./", "index.html", "style.css", "main.js", "api.js", "firebase-config.js",
  "vendor/lucide.js", "vendor/chart.js",
  "vendor/fonts/400.css", "vendor/fonts/500.css", "vendor/fonts/600.css", "vendor/fonts/700.css", "vendor/fonts/800.css",
  "img/logo.png", "img/chart.png", "img/hero-bg.png",
];
/* only these API answers are kept for offline use (never login / password / code routes) */
const CACHEABLE_API = /\/api\/(me|alumni|boards|notifications|online|programs|admin\/log)(\?.*)?$/;

self.addEventListener("install", e => {
  e.waitUntil(
    caches.open(SHELL)
      .then(c => Promise.all(SHELL_FILES.map(f => c.add(f).catch(() => {}))))   // one missing file must not break the install
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => !k.startsWith(VERSION)).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* api.js asks for this on login / logout so one person's saved data is never shown to another */
self.addEventListener("message", e => { if (e.data === "clear-data") e.waitUntil(caches.delete(DATA)); });

const offlineJson = () => new Response(JSON.stringify({ error: "You are offline." }), { status: 503, headers: { "Content-Type": "application/json" } });

self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;       // writes and other sites (Google, Firebase) go straight to the network

  if (url.pathname.includes("/api/")) {                                      // data: server first, saved copy when offline
    if (!CACHEABLE_API.test(url.pathname + url.search)) return;
    e.respondWith(
      fetch(req)
        .then(res => { if (res.ok) { const copy = res.clone(); caches.open(DATA).then(c => c.put(req, copy)); } return res; })
        .catch(() => caches.open(DATA).then(c => c.match(req)).then(hit => hit || offlineJson()))
    );
    return;
  }

  if (req.mode === "navigate") {                                             // opening the site: server first, saved page when offline
    e.respondWith(
      fetch(req).then(res => { const copy = res.clone(); caches.open(SHELL).then(c => c.put("index.html", copy)); return res; })
        .catch(() => caches.match("index.html", { ignoreSearch: true }))
    );
    return;
  }

  if (/\/(vendor|img)\//.test(url.pathname)) {                               // fonts, icons, pictures: saved copy first
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(SHELL).then(c => c.put(req, copy)); }
      return res;
    })));
    return;
  }

  e.respondWith(                                                             // style.css, main.js, api.js: server first so updates arrive, saved copy when offline
    fetch(req).then(res => { if (res.ok) { const copy = res.clone(); caches.open(SHELL).then(c => c.put(req, copy)); } return res; })
      .catch(() => caches.match(req, { ignoreSearch: true }))
  );
});