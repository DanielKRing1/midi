import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function files(outDir, relative) {
  const entries = await readdir(join(outDir, relative), { withFileTypes: true });
  const paths = await Promise.all(entries.filter((entry) => !entry.name.startsWith('.')).map((entry) => {
    const path = `${relative}/${entry.name}`;
    if (entry.isDirectory()) return files(outDir, path);
    if (!entry.isFile()) throw new Error(`Unexpected offline asset: ${path}`);
    return path;
  }));
  return paths.flat();
}

/** Generate a static, content-addressed offline worker from this production build. */
export async function createOfflineWorker(outDir) {
  const paths = ['index.html', ...await files(outDir, 'assets'), ...await files(outDir, 'models'),
    ...await files(outDir, 'runtime/tfjs-3.21.0')].sort();
  for (const mustHave of ['models/crepe/model.json', 'models/basic-pitch/model.json',
    'runtime/tfjs-3.21.0/tfjs-backend-wasm.wasm']) {
    if (!paths.includes(mustHave)) throw new Error(`Offline build is missing ${mustHave}`);
  }
  const buildManifest = JSON.parse(await readFile(join(outDir, '.vite/manifest.json'), 'utf8'));
  const shell = new Set(['index.html']);
  const visited = new Set();
  function addChunk(key) {
    if (visited.has(key)) return;
    visited.add(key);
    const chunk = buildManifest[key];
    if (!chunk) throw new Error(`Missing offline shell chunk: ${key}`);
    for (const item of [chunk.file, ...(chunk.css ?? []), ...(chunk.assets ?? [])]) {
      // Vite emits worker URLs as entry assets; the models' workers only run on use.
      if (!/\.worker-[^/]+\.js$/.test(item)) shell.add(item);
    }
    for (const imported of chunk.imports ?? []) addChunk(imported);
  }
  addChunk('index.html');
  for (const path of shell) if (!paths.includes(path)) throw new Error(`Missing offline shell file: ${path}`);
  const entries = await Promise.all(paths.map(async (path) => {
    const bytes = await readFile(join(outDir, path));
    const optional = !shell.has(path);
    return { path, optional, bytes: bytes.byteLength, sha256: sha(bytes) };
  }));
  const worker = await readFile(new URL('offline-worker.template.js', import.meta.url), 'utf8');
  const toolkit = await readFile(createRequire(import.meta.url).resolve('@danielkring1/offline-toolkit'), 'utf8');
  const version = sha(toolkit + worker + JSON.stringify(entries)).slice(0, 24);
  const manifest = JSON.stringify({ version, entries });
  await mkdir(join(outDir, 'releases'), { recursive: true });
  await writeFile(join(outDir, 'releases', `${version}.json`), manifest);
  await writeFile(join(outDir, 'offline-worker.js'),
    `const VERSION = ${JSON.stringify(version)}, MANIFEST_BYTES = ${Buffer.byteLength(manifest)}, MANIFEST_SHA = "${sha(manifest)}";\n${toolkit}\n${worker}`);
}
