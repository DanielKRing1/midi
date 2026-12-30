import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

const site = 'https://fixture-midi.example';
const root = resolve('dist');
const mime = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm' };
// Synthetic four-second silence; no external media or services.
const rate = 8000, frames = rate * 4;
const wav = Buffer.alloc(44 + frames * 2);
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
wav.write('data', 36); wav.writeUInt32LE(frames * 2, 40);
const browser = await chromium.launch({ ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {}) });
try {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true });
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== site) return route.fulfill({ status: 404 });
    const file = resolve(root, url.pathname.slice(1) || 'index.html');
    assert.ok(file.startsWith(root + sep));
    try { return await route.fulfill({ contentType: mime[extname(file)] ?? 'application/octet-stream', body: await readFile(file) }); }
    catch { return route.fulfill({ status: 404 }); }
  });
  const page = await context.newPage();
  await page.goto(site + '/');
  await page.getByRole('link', { name: 'Chop', exact: true }).click();
  await page.getByLabel('Chop audio file').setInputFiles({ name: 'silence.wav', mimeType: 'audio/wav', buffer: wav });
  const picker = page.getByRole('region', { name: 'Slice editor' });
  const looper = page.getByRole('region', { name: 'Sample sequence' });
  const names = group => group.getByRole('article').evaluateAll(pads => pads.map(pad => pad.getAttribute('aria-label')));
  const pad = (group, name) => group.getByRole('article', { name, exact: true });
  await pad(picker, 'Sample 5').waitFor();
  await pad(picker, 'Sample 2').getByRole('button', { name: 'Duplicate Sample 2', exact: true }).click();
  await pad(picker, 'Sample 2 copy').waitFor();
  assert.deepEqual(await names(picker), ['Sample 1', 'Sample 2', 'Sample 2 copy', 'Sample 3', 'Sample 4', 'Sample 5']);
  assert.deepEqual(await names(looper), ['Sample 1', 'Sample 2', 'Sample 3', 'Sample 4', 'Sample 5']);
  await pad(looper, 'Sample 2').getByRole('button', { name: 'Repeat Sample 2', exact: true }).click();
  assert.deepEqual(await names(looper), ['Sample 1', 'Sample 2', 'Sample 2', 'Sample 3', 'Sample 4', 'Sample 5']);
  assert.equal((await names(picker)).length, 6);
  await page.getByRole('button', { name: /Undo repeat Sample 2/ }).click();
  assert.equal((await names(looper)).length, 5);
  await page.getByRole('button', { name: /Redo repeat Sample 2/ }).click();
  assert.equal((await names(looper)).length, 6);
  await pad(looper, 'Sample 2').nth(1).getByRole('button', { name: 'Edit Sample 2', exact: true }).click();
  await page.getByLabel('Time display').selectOption('beats');
  const beat = page.getByLabel('Beat count', { exact: true });
  const setBeats = async number => { await beat.fill(String(number)); await beat.press('Enter'); await page.waitForFunction(value => Number(document.querySelector('[aria-label="Beat count"]')?.value) === value, number); };
  await page.getByLabel('Fit beats by').selectOption('trim');
  await setBeats(2);
  const start = page.getByRole('slider', { name: 'Sample 2 start boundary' });
  const end = page.getByRole('slider', { name: 'Sample 2 end boundary' });
  assert.equal(Number(await end.getAttribute('aria-valuenow')) - Number(await start.getAttribute('aria-valuenow')), 1);
  const assertPads = async expected => {
    await page.waitForFunction(value => [...document.querySelectorAll('[aria-label="Loop samples"] article[aria-label="Sample 2"] [data-playback-mode="tap"]')].every(button => button.textContent.includes(value + ' beats')), expected);
    assert.equal(await pad(looper, 'Sample 2').count(), 2);
    assert.ok((await pad(picker, 'Sample 2 copy').innerText()).includes('0.5 beats'));
  };
  await assertPads(2);
  await page.getByLabel('Fit beats by').selectOption('stretch');
  await setBeats(4);
  assert.equal(Number(await end.getAttribute('aria-valuenow')) - Number(await start.getAttribute('aria-valuenow')), 1);
  await assertPads(4);
  await page.getByLabel('Fit beats by').selectOption('trim');
  await setBeats(2);
  assert.equal(Number(await end.getAttribute('aria-valuenow')) - Number(await start.getAttribute('aria-valuenow')), .5);
  await assertPads(2);
  // Escape cancels the numeric draft; no intermediate digit ever trims the audio.
  await beat.fill('3'); await beat.press('Escape');
  assert.equal(await beat.inputValue(), '2');
  await assertPads(2);
  // One undo restores the previous target; one redo restores the final playback count.
  await page.getByRole('button', { name: /Undo trim Sample 2/ }).click();
  await assertPads(4);
  await page.getByRole('button', { name: /Redo trim Sample 2/ }).click();
  await assertPads(2);
  await page.waitForTimeout(800);
  await page.reload();
  await page.getByRole('link', { name: 'Chop', exact: true }).click();
  await pad(picker, 'Sample 2 copy').waitFor();
  assert.deepEqual(await names(looper), ['Sample 1', 'Sample 2', 'Sample 2', 'Sample 3', 'Sample 4', 'Sample 5']);
  await assertPads(2);
  assert.equal(await page.getByRole('alert').count(), 0);
  console.log('Mobile browser: adjacent duplicate, shared repeat, trim/stretch playback beats, undo/redo and reload passed.');
} finally { await browser.close(); }
