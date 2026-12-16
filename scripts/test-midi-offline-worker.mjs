import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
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
    if (file === model && !interrupted) {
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
await assert.rejects(event('install'), /Offline download failed/);
assert.equal(claimed, false);
await event('install');
assert.equal(network.filter((file) => file === 'index.html').length, 1, 'retry must reuse verified Files');
await event('activate');
assert.equal(claimed, true);
assert.ok(storage.has(keep), 'activation must not delete unrelated storage');
let ready;
await event('message', { data: 'midi-offline-status', ports: [{ postMessage: (data) => { ready = data; } }] });
assert.equal(ready, true);
const saved = Array.from(storage.entries()).find(([key]) => key !== keep)[1];
saved.delete(scope + model);
await event('message', { data: 'midi-offline-status', ports: [{ postMessage: (data) => { ready = data; } }] });
assert.equal(ready, false);
await event('message', { data: 'midi-offline-repair', ports: [{ postMessage: (data) => { ready = data; } }] });
assert.equal(ready, true);
offline = true;
assert.match(await (await event('fetch', { request: { url: scope + '?offline=1', method: 'GET', mode: 'navigate' } })).text(), /Sound to notes/);
assert.ok((await event('fetch', { request: { url: scope + model, method: 'GET', mode: 'cors' } })).ok);
assert.equal(event('fetch', { request: { url: scope + 'api/audio-import', method: 'GET' } }), undefined);
assert.equal(event('fetch', { request: { url: 'https://other.example/', method: 'GET' } }), undefined);
console.log(`Offline worker retry, readiness, repair, static cache and privacy boundary passed at ${base}`);
