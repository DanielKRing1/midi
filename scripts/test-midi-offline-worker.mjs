import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import vm from 'node:vm';

const base = process.argv[2] ?? '/';
const scope = 'https://unit.example' + base;
const handlers = new Map();
const storage = new Map();
const network = [];
let offline = false;
let interrupted = false;
let claimed = false;
const dist = resolve('dist');
const worker = await readFile(resolve(dist, 'offline-worker.js'), 'utf8');
const model = 'models/crepe/model.json';
const keep = 'unrelated-user-cache';
const broken = 'index.html';
const caches = {
  keys: async () => Array.from(storage.keys()),
  delete: async (key) => storage.delete(key),
  open: async (name) => {
    if (!storage.has(name)) storage.set(name, new Map());
    const map = storage.get(name);
    return { match: async (key) => map.get(key)?.clone(), put: async (key, response) => map.set(key, response.clone()) };
  },
};
await caches.open(keep);
vm.runInNewContext(worker, {
  URL, Response, Uint8Array, caches, crypto: webcrypto,
  self: { registration: { scope }, clients: { claim: async () => { claimed = true; } },
    addEventListener: (event, callback) => handlers.set(event, callback) },
  fetch: async (url) => {
    if (offline) throw new Error('Simulated offline network');
    assert.ok(url.startsWith(scope));
    const file = url.slice(scope.length);
    network.push(file);
    if (file === broken && !interrupted) {
      interrupted = true;
      return new Response('corrupted');
    }
    return new Response(await readFile(resolve(dist, file)));
  },
}, { filename: 'offline-worker.js' });
function event(type, properties = {}) {
  let result;
  handlers.get(type)({ waitUntil: (promise) => { result = promise; },
    respondWith: (promise) => { result = promise; }, ...properties });
  return result;
}
await assert.rejects(event('install'), /File verification failed/);
assert.equal(claimed, false);
await event('install');
assert.equal(network.filter((file) => file === 'index.html').length, 2, 'only the corrupted index needs a second fetch');
assert.equal(network.some((file) => file.startsWith('models/') || file.startsWith('runtime/') || file.includes('.worker-')), false, 'loading a shell must not download either engine');
await event('activate');
assert.equal(claimed, true);
assert.ok(storage.has(keep), 'activation must not delete unrelated storage');
async function status(op = 'midi-offline-status') {
  let ready;
  await event('message', { data: op, ports: [{ postMessage: (data) => { ready = data; } }] });
  return ready;
}
assert.equal((await status()).shell, true);
assert.equal((await status()).models, false);
const modelRequest = { request: { url: scope + model, method: 'GET', mode: 'cors' } };
assert.ok((await event('fetch', modelRequest)).ok);
assert.ok((await event('fetch', modelRequest)).ok);
assert.equal(network.filter((file) => file === model).length, 1, 'warm model asset is served from verified cache');
assert.equal(network.some((file) => file.startsWith('models/basic-pitch/')), false);
assert.equal((await status('midi-offline-models')).models, true);
const saved = Array.from(storage.entries()).find(([key]) => key.startsWith('midi-offline-v1:'))[1];
saved.delete(scope + 'index.html');
assert.equal((await status()).shell, false);
assert.equal((await status('midi-offline-repair')).shell, true);
offline = true;
assert.match(await (await event('fetch', { request: { url: scope + '?offline=1', method: 'GET', mode: 'navigate' } })).text(), /Sound to notes/);
assert.ok((await event('fetch', { request: { url: scope + model, method: 'GET', mode: 'cors' } })).ok);
assert.equal(event('fetch', { request: { url: scope + 'api/audio-import', method: 'GET' } }), undefined);
assert.equal(event('fetch', { request: { url: 'https://other.example/', method: 'GET' } }), undefined);
console.log(`Offline worker retry, readiness, repair, static cache and privacy boundary passed at ${base}`);

// A new app version may change a model at the same URL. Installing the new shell
// must not fetch it or delete the old verified model bytes.
offline = false;
const manifestLine = worker.split('\n', 1)[0];
const version = /^const VERSION = "(.*?)"/.exec(manifestLine)[1];
const changed = JSON.parse(await readFile(resolve(dist, `releases/${version}.json`), 'utf8'));
const modelAsset = changed.entries.find((entry) => entry.path === model);
const changedBytes = Buffer.from('new test model version at the same URL');
modelAsset.sha256 = createHash('sha256').update(changedBytes).digest('hex');
modelAsset.bytes = changedBytes.length;
changed.version = 'new-test-version';
const next = new Map();
const nextNetwork = [];
const changedManifest = JSON.stringify(changed);
const changedHeader = `const VERSION = "${changed.version}", MANIFEST_BYTES = ${Buffer.byteLength(changedManifest)}, MANIFEST_SHA = "${createHash('sha256').update(changedManifest).digest('hex')}";`;
vm.runInNewContext(worker.replace(manifestLine, changedHeader), {
  URL, Response, Uint8Array, caches, crypto: webcrypto,
  self: { registration: { scope }, clients: { claim: async () => {} },
    addEventListener: (type, cb) => next.set(type, cb) },
  fetch: async (url) => {
    const file = url.slice(scope.length);
    nextNetwork.push(file);
    return new Response(file === model ? changedBytes : file === `releases/${changed.version}.json` ? changedManifest : await readFile(resolve(dist, file)));
  },
});
function nextEvent(type, properties = {}) {
  let result;
  next.get(type)({ waitUntil: (promise) => { result = promise; },
    respondWith: (promise) => { result = promise; }, ...properties });
  return result;
}
await nextEvent('install');
assert.deepEqual(nextNetwork, [`releases/${changed.version}.json`], 'installation reuses an unchanged shell and does not fetch the new model');
await nextEvent('activate');
assert.equal(await (await nextEvent('fetch', modelRequest)).text(), changedBytes.toString());
assert.deepEqual(nextNetwork, [`releases/${changed.version}.json`, model], 'new model version fetches exactly on first requested use');
assert.notEqual(await (await event('fetch', modelRequest)).text(), changedBytes.toString(), 'last good model remains cached under its original hash');
assert.equal(nextNetwork.length, 2);
console.log(`Preserved previous working assets; new model version fetched on first use at ${base}`);
