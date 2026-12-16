import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { chromium } from '@playwright/test';

const base = process.argv[2] ?? '/';
const root = resolve('dist');
const mime = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm' };
const hostRequests = [];
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  hostRequests.push(path);
  if (!path.startsWith(base)) { res.writeHead(404).end(); return; }
  const file = resolve(root, path.slice(base.length) || 'index.html');
  if (!file.startsWith(root + sep)) { res.writeHead(404).end(); return; }
  try {
    const bytes = await readFile(file);
    res.writeHead(200, { 'content-type': mime[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(bytes);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
  const context = await browser.newContext();
  const page = await context.newPage();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const url = origin + base;
  await page.goto(url);
  await page.getByRole('heading', { name: 'Meet the notes in your sound.' }).waitFor();
  await page.getByRole('status').filter({ hasText: 'App saved for offline use.' }).waitFor({ timeout: 60_000 });
  assert.equal(hostRequests.some((path) => /\/models\/|\/runtime\/|\.worker-/.test(path)), false);
  await page.getByRole('button', { name: 'Save both models for offline use' }).click();
  await page.getByRole('status').filter({ hasText: 'Both note-detection models are saved.' }).waitFor({ timeout: 60_000 });
  assert.equal(hostRequests.filter((path) => path.includes('/models/') && path.endsWith('model.json')).length, 2);
  const downloads = hostRequests.length;
  await page.close();
  await context.setOffline(true);
  const offline = await context.newPage();
  assert.equal((await offline.goto(url)).fromServiceWorker(), true);
  await offline.getByRole('status').filter({ hasText: 'Both note-detection models are saved.' }).waitFor();
  await offline.getByRole('combobox', { name: 'Input', exact: true }).selectOption('file');

  const rate = 22050;
  const frames = rate * 2;
  const wav = Buffer.alloc(44 + frames * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(frames * 2, 40);
  for (let n = 0; n < frames; n++) wav.writeInt16LE(Math.round(12000 * Math.sin(n * 2 * Math.PI * 440 / rate)), 44 + n * 2);
  await offline.getByLabel('Audio file', { exact: true }).setInputFiles({ name: 'a440.wav', mimeType: 'audio/wav', buffer: wav });
  await offline.getByRole('region', { name: 'Recent detected notes' }).waitFor({ timeout: 60_000 });
  assert.equal(await offline.getByRole('alert').count(), 0);
  assert.equal(hostRequests.length, downloads, 'offline reopening and model inference made no requests to the host');
  console.log(`Verified lazy models, explicit offline preload, offline reopening and new CREPE transcription at ${base}`);
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
