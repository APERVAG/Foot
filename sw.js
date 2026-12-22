const CACHE = 'carnet-de-stade-v18';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './stats.js',
  './reference-data.js',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './data/of-ucl.json', './data/of-wc.json', './data/of-euro.json', './data/of-copa.json',
  './data/of-bundesliga.json', './data/of-laliga.json', './data/of-seriea.json', './data/of-epl.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* NETWORK-FIRST : toujours la version à jour en ligne, cache en secours hors-ligne */
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const clone = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, clone));
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});
