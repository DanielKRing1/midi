/* Generated from the production build. Never accesses workspace IndexedDB. */
const scope = new URL(self.registration.scope);
const prefix = `midi-offline-v1:${scope.pathname}:`;
const shellName = prefix + MANIFEST.version;
const optionalName = `midi-offline-models-v1:${scope.pathname}`;
const urls = new Map(MANIFEST.entries.map((entry) => [new URL(entry.path, scope).href, entry]));
const index = new URL('index.html', scope).href;
const inFlight = new Map();

/** Service-worker adapter: opaque static resources only; never workspace storage. */
function browserResourceCache(storage) {
  return {
    names: () => storage.keys(),
    open: async (name) => {
      const bucket = await storage.open(name);
      return {
        read: (key) => bucket.match(key),
        write: (key, response) => bucket.put(key, response),
      };
    },
  };
}
const resources = browserResourceCache(caches);

function modelKey(url, asset) {
  const key = new URL(url);
  key.searchParams.set('midi-content-sha256', asset.sha256);
  return key.href;
}

async function verified(response, asset) {
  if (!response?.ok || response.redirected) return false;
  const bytes = await response.clone().arrayBuffer();
  if (bytes.byteLength !== asset.bytes) return false;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (value) => value.toString(16).padStart(2, '0')).join('') === asset.sha256;
}

async function download(url, asset) {
  const response = await fetch(url, { cache: 'no-store', redirect: 'error' });
  if (!await verified(response, asset)) throw new Error(`Offline download failed: ${asset.path}`);
  return response;
}

async function installShell() {
  const existing = (await resources.names()).filter((key) => key.startsWith(prefix));
  const target = await resources.open(shellName);
  for (const [url, asset] of urls) {
    if (asset.optional) continue;
    let response;
    for (const key of new Set([shellName, ...existing])) {
      const cached = await (await resources.open(key)).read(url);
      if (await verified(cached, asset)) { response = cached; break; }
    }
    await target.write(url, response ?? await download(url, asset));
  }
}

async function readOptional(url, asset, requireSave = false) {
  const key = modelKey(url, asset);
  if (!inFlight.has(key)) {
    const pending = (async () => {
      const cache = await resources.open(optionalName).catch(() => null);
      const cached = await cache?.read(key);
      if (await verified(cached, asset)) return { response: cached, saved: true };
      const response = await download(url, asset);
      let saved = false;
      if (cache) {
        try { await cache.write(key, response.clone()); saved = true; }
        catch { /* Online inference can still use verified bytes if storage is full. */ }
      }
      return { response, saved };
    })();
    inFlight.set(key, pending);
    void pending.finally(() => inFlight.delete(key)).catch(() => {});
  }
  const { response, saved } = await inFlight.get(key);
  if (requireSave && !saved) throw new Error('Model files could not be saved');
  return response.clone();
}

self.addEventListener('install', (event) => {
  // Incomplete new workers never activate. No note-detection model is read here.
  event.waitUntil(installShell());
});
self.addEventListener('activate', (event) => {
  // No skipWaiting or forced reload. Old tabs keep their matching shell.
  // Preserve old shell & optional-model bytes; browser storage eviction is independent.
  event.waitUntil(self.clients.claim());
});
self.addEventListener('message', (event) => {
  if (!['midi-offline-status', 'midi-offline-models', 'midi-offline-repair'].includes(event.data) || !event.ports[0]) return;
  event.waitUntil((async () => {
    try {
      if (event.data === 'midi-offline-repair') await installShell();
      const shell = await resources.open(shellName);
      const optional = await resources.open(optionalName);
      if (event.data === 'midi-offline-models') {
        for (const [url, asset] of urls) if (asset.optional) await readOptional(url, asset, true);
      }
      const ready = await Promise.all(Array.from(urls, async ([url, asset]) => (
        await (asset.optional ? optional.read(modelKey(url, asset)) : shell.read(url))
      ) ? true : false));
      const assets = Array.from(urls.values());
      event.ports[0].postMessage({
        shell: assets.every((asset, i) => asset.optional || ready[i]),
        models: assets.every((asset, i) => !asset.optional || ready[i]),
      });
    } catch {
      event.ports[0].postMessage(null);
    }
  })());
});
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const requested = new URL(event.request.url);
  if (requested.origin !== scope.origin) return;
  const key = event.request.mode === 'navigate'
    && (requested.pathname === scope.pathname || requested.href === index) ? index : requested.href;
  const asset = urls.get(key);
  if (!asset) return; // APIs, URL imports, blobs and user data never enter this cache.
  event.respondWith((async () => {
    if (asset.optional) return readOptional(key, asset);
    const cache = await resources.open(shellName);
    const cached = await cache.read(key);
    if (cached) return cached;
    const response = await download(key, asset);
    await cache.write(key, response.clone()).catch(() => {});
    return response;
  })());
});
