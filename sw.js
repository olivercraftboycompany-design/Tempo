/* Offline app shell. Bump VERSION when files change. */
const VERSION = 'tempo-v1.2.0';
const SHELL = [
  './', 'index.html', 'config.js', 'manifest.webmanifest', 'css/app.css', 'css/glass.css',
  'vendor/jsmediatags.min.js', 'js/icons.js', 'js/db.js', 'js/zip.js', 'js/library.js', 'js/phone.js', 'js/player.js', 'js/output.js',
  'js/services.js', 'js/backup.js', 'js/seekbar.js', 'js/glass.js', 'js/lens.js', 'js/app.js', 'js/android.js',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png'
];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; /* APIs, radio streams, art: straight to network */
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then(hit => {
      const net = fetch(req).then(res => {
        if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
        return res;
      });
      return hit ? (net.catch(() => hit), hit) : net.catch(() => caches.match('index.html'));
    })
  );
});
