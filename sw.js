importScripts('./cache-files.js');

const scope = self.registration.scope;
const prefix = `queji:${encodeURIComponent(scope)}:`;
const cacheName = prefix + self.QUEJI_CACHE.version;
const assets = new Set(self.QUEJI_CACHE.files.map(path => new URL(path, scope).href));
const index = new URL('./index.html', scope).href;

self.addEventListener('install', event => {
  // Let the previous worker finish serving its open tabs before replacing it.
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(
    [...assets].map(url => new Request(url, {cache: 'reload'}))
  )));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(n => n.startsWith(prefix) && n !== cacheName).map(n => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || !req.url.startsWith(scope)) return;
  const url = new URL(req.url);
  url.search = url.hash = '';
  const key = assets.has(url.href) ? url.href : req.mode === 'navigate' ? index : null;
  if (!key) return;
  event.respondWith((async () => (await (await caches.open(cacheName)).match(key)) || fetch(req))());
});
