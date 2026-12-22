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

// Keep a new version waiting until every open app page is safe to reload.
const pendingActivations = new Map();
let activationRunning = false;
const activationTimeout = 8000;
function receivePreparation(event) {
  const operation = pendingActivations.get(event.data?.id);
  const clientId = event.source?.id;
  if (!operation || !clientId || !operation.clients.has(clientId) || operation.results.has(clientId)) return;
  const answer = {ready:event.data?.ready === true, reason:event.data?.reason || 'busy'};
  operation.results.set(clientId, answer);
  if (!answer.ready) operation.finish(false, answer.reason);
  else if (operation.results.size === operation.clients.size) operation.finish(true, '');
}
async function prepareActivation(requester, id) {
  if (activationRunning) {
    requester.postMessage({type:'queji:activation-blocked', id, reason:'busy'});
    return;
  }
  activationRunning = true;
  try {
  const clients = await self.clients.matchAll({type:'window', includeUncontrolled:true});
  const inScope = clients.filter(client => client.url.startsWith(scope));
  if (!requester.id || !inScope.some(client => client.id === requester.id)) {
    requester.postMessage({type:'queji:activation-blocked', id, reason:'busy'});
    return;
  }
  const clientIds = new Set(inScope.map(client => client.id));
  const ready = await new Promise(resolve => {
    let complete = false;
    const finish = (value, reason) => {
      if (complete) return;
      complete = true; clearTimeout(timer); pendingActivations.delete(id); resolve({value,reason});
    };
    const timer = setTimeout(() => finish(false, 'busy'), activationTimeout);
    pendingActivations.set(id, {clients:clientIds, results:new Map(), finish});
    for (const client of inScope) client.postMessage({type:'queji:prepare-update', id});
  });
  if (ready.value) {
    await self.skipWaiting();
    requester.postMessage({type:'queji:activation-started', id});
  } else {
    for (const client of inScope) client.postMessage({type:'queji:cancel-update', id});
    requester.postMessage({type:'queji:activation-blocked', id, reason:ready.reason});
  }
  } finally { activationRunning = false; }
}
self.addEventListener('message', event => {
  const data = event.data;
  if (data?.type === 'queji:prepare-update-result') { receivePreparation(event); return; }
  if (data?.type !== 'queji:activate-update' || !event.source?.url?.startsWith(scope) || typeof data.id !== 'string') return;
  event.waitUntil(prepareActivation(event.source, data.id));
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
