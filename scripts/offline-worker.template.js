/* Generated from the production build. Never accesses workspace IndexedDB. */
const scope = new URL(self.registration.scope);
const prefix = `midi-offline-v1:${scope.pathname}:`;
const shellName = prefix + VERSION;
const optionalName = `midi-offline-models-v1:${scope.pathname}`;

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

const { obtain, stage } = globalThis.OfflineToolkit;
const manifestUrl = new URL(`releases/${VERSION}.json`, scope).href;
let manifestPending;

async function readRelease() {
  if (!manifestPending) {
    manifestPending = (async () => {
      const cache = await resources.open(shellName);
      const manifestAsset = { bytes: MANIFEST_BYTES, sha256: MANIFEST_SHA };
      const { response } = await obtain(manifestAsset, {
        lookup: [() => cache.read(manifestUrl)],
        download: () => fetch(manifestUrl, { cache: 'no-store', redirect: 'error' }),
        save: file => cache.write(manifestUrl, file),
        saveReused: false,
        label: manifestUrl,
      });
      const { entries } = await response.json();
      if (!Array.isArray(entries) || !entries.length) throw Error('Invalid MIDI release manifest');
      const urls = new Map();
      for (const asset of entries) {
        if (typeof asset.path !== 'string' || !/^(index\.html|(?:assets|models|runtime)\/[a-zA-Z0-9._/-]+)$/.test(asset.path)
          || asset.path.includes('..') || !Number.isSafeInteger(asset.bytes) || asset.bytes < 0
          || !/^[a-f0-9]{64}$/.test(asset.sha256) || typeof asset.optional !== 'boolean') throw Error('Invalid MIDI release asset');
        const key = new URL(asset.path, scope).href;
        if (urls.has(key)) throw Error('Duplicate MIDI release asset');
        urls.set(key, asset);
      }
      if (urls.get(index)?.optional !== false) throw Error('Missing MIDI release entry');
      return urls;
    })().catch(error => { manifestPending = undefined; throw error; });
  }
  return manifestPending;
}

async function installShell() {
  const urls = await readRelease();
  const existing = (await resources.names()).filter((key) => key.startsWith(prefix) && key !== shellName);
  const target = await resources.open(shellName);
  await stage(Array.from(urls.values()).filter(asset => !asset.optional), asset => {
    const url = new URL(asset.path, scope).href;
    return {
      lookup: [() => target.read(url), ...existing.map(key => async () => (await resources.open(key)).read(url))],
      download: () => fetch(url, { cache: 'no-store', redirect: 'error' }),
      save: response => target.write(url, response),
    };
  });
}

async function readOptional(url, asset, requireSave = false) {
  const key = modelKey(url, asset);
  if (!inFlight.has(key)) {
    const pending = (async () => {
      const cache = await resources.open(optionalName).catch(() => null);
      return obtain(asset, {
        lookup: [() => cache?.read(key)],
        download: () => fetch(url, { cache: 'no-store', redirect: 'error' }),
        save: cache ? response => cache.write(key, response) : undefined,
        saveReused: false,
        requireSave: false,
      });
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
      const urls = await readRelease();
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
  const relative = requested.pathname.startsWith(scope.pathname) ? requested.pathname.slice(scope.pathname.length) : null;
  if (key !== index && !/^(assets|models|runtime)\//.test(relative ?? '')) return;
  event.respondWith((async () => {
    const asset = (await readRelease()).get(key);
    if (!asset) return fetch(event.request); // Never cache unknown resources.
    if (asset.optional) return readOptional(key, asset);
    const cache = await resources.open(shellName);
    const cached = await cache.read(key);
    if (cached) return cached;
    const { response } = await obtain(asset, {
      download: () => fetch(key, { cache: 'no-store', redirect: 'error' }),
      save: file => cache.write(key, file),
      requireSave: false,
    });
    return response;
  })());
});
