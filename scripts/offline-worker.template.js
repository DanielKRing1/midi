/* Generated at production build. This worker never accesses workspace IndexedDB. */
const scope = new URL(self.registration.scope);
const prefix = `midi-offline-v1:${scope.pathname}:`;
const name = prefix + MANIFEST.version;
const urls = new Map(MANIFEST.entries.map((entry) => [new URL(entry.path, scope).href, entry]));
const index = new URL('index.html', scope).href;

async function verified(response, asset) {
  if (!response?.ok || response.redirected) return false;
  const bytes = await response.clone().arrayBuffer();
  if (bytes.byteLength !== asset.bytes) return false;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (value) => value.toString(16).padStart(2, '0')).join('') === asset.sha256;
}

async function populate() {
  const existing = (await caches.keys()).filter((key) => key.startsWith(prefix));
  const target = await caches.open(name);
  for (const [url, asset] of urls) {
    let response;
    for (const key of new Set([name, ...existing])) {
      const cached = await (await caches.open(key)).match(url);
      if (await verified(cached, asset)) { response = cached; break; }
    }
    if (!response) {
      response = await fetch(url, { cache: 'no-store', redirect: 'error' });
      if (!await verified(response, asset)) throw new Error(`Offline download failed: ${asset.path}`);
    }
    await target.put(url, response);
  }
}

self.addEventListener('install', (event) => {
  // Keep valid partial files for an explicit retry. Incomplete workers never activate.
  event.waitUntil(populate());
});
self.addEventListener('activate', (event) => {
  // No skipWaiting: old tabs keep their matching shell and worker files.
  event.waitUntil((async () => {
    for (const key of await caches.keys())
      if (key !== name && key.startsWith(prefix)) await caches.delete(key);
    await self.clients.claim();
  })());
});
self.addEventListener('message', (event) => {
  if (!['midi-offline-status', 'midi-offline-repair'].includes(event.data) || !event.ports[0]) return;
  event.waitUntil((async () => {
    try {
      if (event.data === 'midi-offline-repair') await populate();
      const cache = await caches.open(name);
      const hits = await Promise.all(Array.from(urls.keys(), (url) => cache.match(url)));
      event.ports[0].postMessage(hits.every(Boolean));
    } catch {
      event.ports[0].postMessage(false);
    }
  })());
});
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const requested = new URL(event.request.url);
  if (requested.origin !== scope.origin) return;
  const key = event.request.mode === 'navigate'
    && (requested.pathname === scope.pathname || requested.href === index) ? index : requested.href;
  if (!urls.has(key)) return; // APIs, URL imports, blobs and user data never enter this cache.
  event.respondWith((async () => {
    const cache = await caches.open(name);
    const cached = await cache.match(key);
    if (cached) return cached;
    // Browser storage was cleared or evicted. Re-fetch only this vetted static asset.
    const response = await fetch(key, { cache: 'no-store', redirect: 'error' });
    if (!await verified(response, urls.get(key))) throw new Error('Offline asset no longer matches this build');
    await cache.put(key, response.clone()).catch(() => {});
    return response;
  })());
});
