// CFD Rig Map service worker.
// Caches only the app shell so the app opens fast. Live positions, calls and
// map tiles always come from the network. Only touches caches named
// cfd-rigmap-*, so other apps hosted on the same site keep their offline caches.
const VERSION = 'cfd-rigmap-v8';
const SHELL = [
  './',
  './index.html',
  './manifest.json',
  './icon-180.png',
  './icon-192.png',
  './icon-512.png',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js',
];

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
  const isShell = SHELL.some(s => new URL(s, self.registration.scope).href === url.href);
  if (!isShell) return; // positions, calls, tiles: straight to network

  // App page: network first so updates land right away, cache as fallback.
  if (req.mode === 'navigate' || url.pathname.endsWith('/index.html') || url.href === self.registration.scope) {
    e.respondWith(
      fetch(req).then(r => { const copy = r.clone(); caches.open(VERSION).then(c => c.put(req, copy)); return r; })
        .catch(() => caches.match(req).then(r => r || caches.match('./index.html')))
    );
    return;
  }
  // Everything else in the shell: cache first.
  e.respondWith(caches.match(req).then(r => r || fetch(req)));
});
