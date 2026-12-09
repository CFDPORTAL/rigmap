// CFD Rig Map service worker.
// Caches the app shell and the hydrant file so the app opens fast and hydrants
// still show with a weak signal. Live positions, calls and map tiles always come
// from the network. Only touches caches named cfd-rigmap-*, so other apps hosted
// on the same site keep their offline caches.
const VERSION = 'cfd-rigmap-v16';
const SHELL = [
  './',
  './index.html',
  './manifest.json',
  './hydrants.json',
  './icon-180.png',
  './icon-192.png',
  './icon-512.png',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js',
];
// Always try the network first for these, so updates land right away.
const NETWORK_FIRST = ['index.html', 'hydrants.json'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('cfd-rigmap-') && k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const shellHit = SHELL.find(s => new URL(s, self.registration.scope).href === url.origin + url.pathname);
  if (!shellHit) return; // positions, calls, tiles: straight to network

  const netFirst = req.mode === 'navigate' || url.href === self.registration.scope ||
    NETWORK_FIRST.some(n => url.pathname.endsWith('/' + n));
  if (netFirst) {
    e.respondWith(
      fetch(req).then(r => {
        if (r.ok) { const copy = r.clone(); caches.open(VERSION).then(c => c.put(url.origin + url.pathname, copy)); }
        return r;
      }).catch(() => caches.match(url.origin + url.pathname).then(r => r || caches.match('./index.html')))
    );
    return;
  }
  // Everything else in the shell: cache first.
  e.respondWith(caches.match(req).then(r => r || fetch(req)));
});
