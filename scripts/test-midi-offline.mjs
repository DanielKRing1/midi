import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { chromium } from '@playwright/test';

const base = process.argv[2] ?? '/';
const root = resolve('dist');
const mime = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm' };
const hostRequests = [];
let denyHostRequests = false;
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  hostRequests.push(path);
  if (denyHostRequests) { res.destroy(); return; }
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

  const rate = 22050;
  const frames = rate * 3;
  const wav = Buffer.alloc(44 + frames * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(frames * 2, 40);
  for (let n = 0; n < frames; n++) {
    const t = n / rate;
    const sin = (f) => Math.sin(2 * Math.PI * f * t);
    const note = t < 1.5 ? 440 : 523.251;
    const phase = t % 1.5;
    const envelope = Math.min(1, phase / .06, (1.5 - phase) / .10);
    wav.writeInt16LE(Math.round(envelope * (11000 * sin(note) + 3800 * sin(2 * note) + 2100 * sin(3 * note))), 44 + n * 2);
  }
  async function analyze(target, fileName) {
    const input = target.getByRole('combobox', { name: 'Input', exact: true });
    const engine = target.getByRole('combobox', { name: 'Engine', exact: true });
    if (await input.inputValue() !== 'file') await input.selectOption('file');
    const basicPitch = engine.getByRole('option', { name: 'Basic Pitch · simultaneous notes' });
    const basicPitchId = await basicPitch.getAttribute('value');
    assert.ok(basicPitchId);
    if (await engine.inputValue() !== basicPitchId) await engine.selectOption(basicPitchId);
    await target.getByLabel('Audio file', { exact: true }).and(target.locator(':enabled')).setInputFiles({ name: fileName, mimeType: 'audio/wav', buffer: wav });
    await target.getByText(fileName, { exact: true }).waitFor();
    await target.getByLabel('Audio file', { exact: true }).and(target.locator(':enabled')).waitFor({ timeout: 60_000 });
    assert.deepEqual(await target.getByRole('alert').allTextContents(), [], fileName);
    await target.getByRole('region', { name: 'Recent detected notes' }).getByRole('button').first().waitFor({ timeout: 5000 });
    return target.getByRole('region', { name: 'Recent detected notes' }).getByRole('button').count();
  }
  const onlineNotes = await analyze(page, 'harmonic-online.wav');
  assert.ok(hostRequests.some((path) => path.endsWith('/models/basic-pitch/model.json')));
  assert.ok(hostRequests.some((path) => path.endsWith('/models/basic-pitch/group1-shard1of1.bin')));
  assert.ok(hostRequests.some((path) => path.includes('/runtime/') && path.endsWith('.wasm')));
  assert.equal(hostRequests.some((path) => path.includes('/models/crepe/')), false);
  await page.close();
  const downloads = hostRequests.length;
  denyHostRequests = true;
  await context.setOffline(true);
  const offline = await context.newPage();
  assert.equal((await offline.goto(url)).fromServiceWorker(), true);
  await offline.getByRole('status').filter({ hasText: 'App saved for offline use.' }).waitFor();
  assert.equal(await offline.getByText('Both note-detection models are saved.', { exact: false }).count(), 0);
  const offlineNotes = await analyze(offline, 'harmonic-offline-new.wav');
  const offlineRequests = hostRequests.slice(downloads);
  // Chromium may check the worker script outside the page's network context.
  // The server refuses all requests above: no network bytes can support inference.
  assert.deepEqual(offlineRequests.filter(path => path !== base + 'offline-worker.js'), [],
    'offline reopening and Basic Pitch made no requests for app or model assets');
  console.log(`Verified Basic Pitch online first use (${onlineNotes} detected notes) and fresh offline transcription (${offlineNotes} detected notes) at ${base}; no CREPE download or offline asset requests`);

} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
