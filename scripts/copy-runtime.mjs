// Build adapter: make every WASM backend resource local instead of using a CDN.
import { copyFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const target = new URL('public/runtime/tfjs-3.21.0/', root);
await mkdir(target, { recursive: true });
for (const name of ['tfjs-backend-wasm.wasm', 'tfjs-backend-wasm-simd.wasm', 'tfjs-backend-wasm-threaded-simd.wasm']) {
  await copyFile(
    fileURLToPath(new URL(`node_modules/@tensorflow/tfjs-backend-wasm/dist/${name}`, root)),
    fileURLToPath(new URL(name, target)),
  );
}
