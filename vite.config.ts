import { fileURLToPath } from 'node:url';
import { audioImportPlugin } from './server/audio-import';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react(), audioImportPlugin(fileURLToPath(new URL('.', import.meta.url)))],
  // Poll because filesystem notifications can be missed in the desktop sandbox.
  server: { watch: { usePolling: true, interval: 500 } },
  worker: { format: 'es' },
  test: { include: ['tests/**/*.test.ts'], exclude: ['tests/browser/**'] },
});
