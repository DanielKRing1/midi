import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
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
  const entries = await Promise.all(paths.map(async (path) => {
    const bytes = await readFile(join(outDir, path));
    return { path, bytes: bytes.byteLength, sha256: sha(bytes) };
  }));
  const worker = await readFile(new URL('offline-worker.template.js', import.meta.url), 'utf8');
  const version = sha(worker + JSON.stringify(entries)).slice(0, 24);
  await writeFile(join(outDir, 'offline-worker.js'),
    `const MANIFEST = ${JSON.stringify({ version, entries })};\n${worker}`);
}
