import { resolve } from 'node:path';
import { createOfflineWorker } from './scripts/offline-worker.mjs';
import { fileURLToPath } from 'node:url';
import { audioImportPlugin } from './server/audio-import';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

let offlineOutput = '';

export default defineConfig({
  plugins: [react(), {
    name: 'midi-offline-worker',
    apply: 'build',
    configResolved(config) {
      offlineOutput = resolve(config.root, config.build.outDir);
    },
    async closeBundle() {
      await createOfflineWorker(offlineOutput);
    },
  }, audioImportPlugin(fileURLToPath(new URL('.', import.meta.url)))],
  // Poll because filesystem notifications can be missed in the desktop sandbox.
  server: { watch: { usePolling: true, interval: 500 } },
  build: { manifest: true },
  worker: { format: 'es' },
  test: { include: ['tests/**/*.test.ts'], exclude: ['tests/browser/**'] },
});
