/**
 * sw.js: service worker. Makes the app work offline.
 *
 * On install it downloads every file listed in FILES into a cache. After that, requests
 * are answered from the cache first and the network only as a fallback ("cache-first").
 *
 * A new version is downloaded in the background and then waits, so files of two versions are
 * never mixed. It takes over when the user presses Reload (see js/update.js) or once every
 * tab of the app has been closed.
 *
 * IMPORTANT for contributors: when you add, rename or delete a file under web/, update
 * FILES below, and bump VERSION whenever any cached file changes. Otherwise users keep
 * seeing the old version. Our old caches are deleted automatically on activate.
 * Other apps on the same address share the cache storage, so only touch names starting with PREFIX.
 */
const VERSION = "v18";
const PREFIX = "sheet2quiz-";
const CACHE = PREFIX + VERSION;
const FILES = [
  "./", "./index.html", "./manifest.webmanifest", "./css/style.css",
  "./js/theme.js", "./js/app.js", "./js/engine.js", "./js/stats.js", "./js/parse.js", "./js/db.js", "./js/backup.js", "./js/resume.js", "./js/library.js", "./js/version.js",
  "./js/ui.js", "./js/parts.js", "./js/icons.js", "./js/router.js", "./js/update.js",
  "./js/views/home.js", "./js/views/import.js", "./js/views/setup.js", "./js/views/quiz.js", "./js/views/results.js", "./js/views/progress.js", "./js/views/session.js",
  "./js/views/settings.js", "./js/views/help.js", "./samples/world-capitals.csv",
  "./vendor/papaparse.min.js", "./vendor/read-excel-file.min.js",
  "./icons/logo.svg", "./icons/logo-maskable.svg", "./icons/logo-192.png", "./icons/logo-512.png", "./icons/logo-maskable-512.png", "./icons/logo-apple-180.png",
];

// "reload" asks the server, not the browser's normal cache, which may still hold an older file.
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((file) => new Request(file, { cache: "reload" })))));
});

// The page sends this when the user presses Reload on "New version ready".
self.addEventListener("message", (e) => {
  if (e.data === "skip-waiting") self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  const isOurOldCache = (key) => key.startsWith(PREFIX) && key !== CACHE;
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter(isOurOldCache).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Look only in our own cache: caches.match() would also search other apps' caches.
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  e.respondWith(caches.open(CACHE).then((c) => c.match(e.request)).then((hit) => hit || fetch(e.request)));
});
