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
  assert.equal(await pad(picker, 'Sample 2').getByRole('button', { name: 'Randomize Sample 2' }).count(), 1);
  assert.equal(await pad(looper, 'Sample 2').getByRole('button', { name: 'Randomize Sample 2' }).count(), 0);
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
  // Every numeric input accepts empty and partial decimal text without moving the sample.
  const drafts = ['Start · beats', 'Beat count', 'Source BPM', 'Pitch · semitones', 'Stretch · %', 'Speed · ×', 'Audio budget · MiB'];
  for (const label of drafts) {
    const field = page.getByLabel(label, { exact: true });
    const original = await field.inputValue();
    await field.fill('0.55');
    await field.press('End');
    await field.press('Backspace'); await field.press('Backspace');
    assert.equal(await field.inputValue(), '0.');
    await field.press('Backspace'); await field.press('Backspace');
    assert.equal(await field.inputValue(), '');
    await field.press('Escape'); assert.equal(await field.inputValue(), original);
  }
  const startBeat = page.getByLabel('Start · beats', { exact: true });
  await startBeat.fill('1.25');
  assert.equal(await startBeat.inputValue(), '1.25');
  await startBeat.press('Enter');
  assert.ok(Math.abs(Number(await startBeat.inputValue()) - 1.25) < .0001);
  // Step buttons commit immediately and use the selected musical increment.
  await page.getByLabel('Nudge increment').selectOption('0.25');
  const clickStep = async (label, direction) => {
    await page.getByRole('button', { name: `${direction} ${label}`, exact: true }).tap();
  };
  const valueOf = async label => Number(await page.getByLabel(label, {exact: true}).inputValue());
  const initialStart = await valueOf('Start · beats');
  await clickStep('Start · beats', 'Increase');
  assert.ok(Math.abs(await valueOf('Start · beats') - initialStart - .25) < .0001);
  await clickStep('Start · beats', 'Decrease');
  assert.ok(Math.abs(await valueOf('Start · beats') - initialStart) < .0001);
  const initialBeats = await valueOf('Beat count');
  await clickStep('Beat count', 'Increase');
  assert.ok(Math.abs(await valueOf('Beat count') - initialBeats - .25) < .0001);
  await clickStep('Beat count', 'Decrease');
  assert.ok(Math.abs(await valueOf('Beat count') - initialBeats) < .0001);
  for (const [label, increment] of [['Source BPM', 1], ['Pitch · semitones', 1], ['Stretch · %', 1], ['Speed · ×', .05], ['Audio budget · MiB', 32]]) {
    const value = await valueOf(label);
    await clickStep(label, 'Increase');
    assert.ok(Math.abs(await valueOf(label) - value - increment) < .0001, label);
    await clickStep(label, 'Decrease');
    assert.ok(Math.abs(await valueOf(label) - value) < .0001, label);
  }
  // Nudge in beats, including a mobile tap, without changing sample length.
  const beforeNudgeStart = Number(await start.getAttribute('aria-valuenow'));
  const beforeNudgeEnd = Number(await end.getAttribute('aria-valuenow'));
  await page.getByLabel('Nudge increment').selectOption('0.25');
  await page.getByRole('button', {name: 'Nudge start earlier'}).tap();
  assert.ok(Math.abs(Number(await start.getAttribute('aria-valuenow')) - (beforeNudgeStart - .125)) < .0001);
  assert.ok(Math.abs(Number(await end.getAttribute('aria-valuenow')) - (beforeNudgeEnd - .125)) < .0001);
  await page.getByRole('button', {name: 'Nudge start later'}).tap();
  assert.ok(Math.abs(Number(await start.getAttribute('aria-valuenow')) - beforeNudgeStart) < .0001);
  await page.getByLabel('Time display').selectOption('milliseconds');
  await page.getByLabel('Nudge increment').selectOption('50');
  await page.getByRole('button', {name: 'Nudge start later'}).tap();
  assert.ok(Math.abs(Number(await start.getAttribute('aria-valuenow')) - (beforeNudgeStart + .05)) < .0001);
  assert.ok(Math.abs(Number(await end.getAttribute('aria-valuenow')) - (beforeNudgeEnd + .05)) < .0001);
  await page.getByRole('button', {name: 'Nudge start earlier'}).tap();

  for (const label of ['Start · ms', 'End · ms', 'Duration · ms']) {
    const field = page.getByLabel(label, { exact: true });
    const original = await field.inputValue();
    await field.fill('0.'); assert.equal(await field.inputValue(), '0.');
    await field.fill(''); assert.equal(await field.inputValue(), '');
    await field.press('Escape'); assert.equal(await field.inputValue(), original);
  }
  // The millisecond stepper controls each editable field.
  for (const label of ['Start · ms', 'End · ms', 'Duration · ms']) {
    const original = await valueOf(label);
    await clickStep(label, 'Increase');
    assert.ok(Math.abs(await valueOf(label) - original - 50) < .1, label);
    await clickStep(label, 'Decrease');
    assert.ok(Math.abs(await valueOf(label) - original) < .1, label);
  }
  // The preview stays visible while the editor and document scroll.
  const pinned = page.getByRole('complementary', { name: 'Pinned chop preview' });
  await pinned.waitFor();
  assert.ok((await pinned.innerText()).includes('Sample 2'));
  const barRect = async () => pinned.evaluate(el => {
    const rect = el.getBoundingClientRect(); return { top: rect.top, bottom: rect.bottom, height: innerHeight };
  });
  const firstRect = await barRect();
  await page.getByLabel('Speed · ×', { exact: true }).scrollIntoViewIfNeeded();
  const scrolled = await barRect();
  assert.ok(scrolled.top >= 0 && scrolled.bottom <= scrolled.height);
  assert.ok(Math.abs(firstRect.bottom - scrolled.bottom) < 1);
  const playScroll = await page.evaluate(() => scrollY);
  await pinned.getByRole('button', { name: 'Play current chop', exact: true }).tap();
  await page.waitForFunction(() => document.querySelector('[aria-label="Sample slices"] article[aria-label="Sample 2"]')?.getAttribute('data-playing') === 'true');
  assert.equal(await page.evaluate(() => scrollY), playScroll);
  await pinned.getByRole('button', { name: 'Stop chop playback', exact: true }).tap();
  await page.waitForFunction(() => document.querySelector('[aria-label="Sample slices"] article[aria-label="Sample 2"]')?.getAttribute('data-playing') === 'false');
  // Delete a repeated occurrence during real Web Audio playback; the chop remains.
  await looper.getByRole('button', { name: 'Play loop', exact: true }).tap();
  await looper.getByRole('button', { name: 'Stop loop', exact: true }).waitFor();
  await pad(looper, 'Sample 2').nth(1).getByRole('button', {name: 'Delete Sample 2', exact: true}).tap();
  assert.equal(await pad(looper, 'Sample 2').count(), 1);
  assert.equal(await pad(picker, 'Sample 2').count(), 1);
  assert.equal(await looper.getByRole('button', { name: 'Stop loop', exact: true }).count(), 1);
  await pad(looper, 'Sample 3').getByRole('button', { name: 'Delete Sample 3', exact: true }).tap();
  assert.equal(await pad(looper, 'Sample 3').count(), 0);
  assert.equal(await looper.getByRole('button', { name: 'Stop loop', exact: true }).count(), 1);
  await looper.getByRole('button', { name: 'Clear pattern', exact: true }).tap();
  assert.equal(await looper.getByRole('article').count(), 0);
  assert.equal(await looper.getByRole('button', { name: 'Play loop', exact: true }).isDisabled(), true);
  assert.equal(await page.getByRole('alert').count(), 0);
  await page.getByRole('link', {name: 'Synth', exact: true}).click();
  await pinned.waitFor({state: 'hidden'});
  for (const label of ['Oscillator A semitones', 'Oscillator A cents', 'Oscillator B semitones', 'Oscillator B cents']) {
    const field = page.getByLabel(label, {exact: true});
    const original = await field.inputValue();
    await field.fill(''); assert.equal(await field.inputValue(), '');
    await field.fill('-0.'); assert.equal(await field.inputValue(), '-0.');
    await field.press('Escape'); assert.equal(await field.inputValue(), original);
    await field.fill('-2'); await field.press('Enter'); assert.equal(await field.inputValue(), '-2');
    await clickStep(label, 'Increase'); assert.equal(await field.inputValue(), '-1');
    await clickStep(label, 'Decrease'); assert.equal(await field.inputValue(), '-2');
  }
  console.log('Mobile browser: adjacent duplicate, shared repeat, trim/stretch playback beats, undo/redo, reload, numeric drafts, steppers, nudge, pinned preview and live deletion passed.');
} finally { await browser.close(); }
