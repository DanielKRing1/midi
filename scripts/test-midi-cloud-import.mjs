import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

const site = 'https://midi.asianpersonn.top';
const auth = 'https://auth.asianpersonn.top';
const media = 'https://media.asianpersonn.top';
const direct = 'https://fixture.example/silence.wav';
const root = resolve('dist');
const mime = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm' };
// Synthetic silence; no external content is fetched.
const rate = 8000, frames = rate;
const wav = Buffer.alloc(44 + frames * 2);
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
wav.write('data', 36); wav.writeUInt32LE(frames * 2, 40);
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  let nonce, codeChallenge, accessToken;
  let authRequests = 0, refreshes = 0, silentChecks = 0, interactiveLogins = 0, loggedIn = false;
  const posts = [];
  let releaseImport;
  const importGate = new Promise(resolve => { releaseImport = resolve; });
  const cors = { 'access-control-allow-origin': site, 'access-control-allow-credentials': 'true', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS' };
  const jwt = claims => [Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url'), Buffer.from(JSON.stringify(claims)).toString('base64url'), 'synthetic-signature'].join('.');
  let tokenCount = 0;
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin === site) {
      const file = resolve(root, url.pathname.slice(1) || 'index.html');
      assert.ok(file.startsWith(root + sep));
      try { return await route.fulfill({ contentType: mime[extname(file)] ?? 'application/octet-stream', body: await readFile(file) }); }
      catch { return route.fulfill({ status: 404 }); }
    }
    if (url.origin === auth) {
      authRequests++;
      if (url.pathname.includes('/3p-cookies/')) return route.fulfill({ contentType: 'text/html', body: '<script>parent.postMessage("supported", "*")</script>' });
      if (url.pathname.endsWith('/auth')) {
        assert.equal(url.searchParams.get('client_id'), 'midi');
        assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
        assert.equal(url.searchParams.get('response_type'), 'code');
        const expected = url.searchParams.get('prompt') === 'none' ? site + '/silent-check-sso.html' : site + '/';
        assert.equal(url.searchParams.get('redirect_uri'), expected);
        if (url.searchParams.get('prompt') === 'none') { silentChecks++; assert.ok(loggedIn); }
        else { interactiveLogins++; loggedIn = true; }
        nonce = url.searchParams.get('nonce');
        codeChallenge = url.searchParams.get('code_challenge');
        assert.ok(codeChallenge);
        const target = expected + '?state=' + encodeURIComponent(url.searchParams.get('state')) + '&session_state=synthetic&code=mock-code';
        return route.fulfill({ contentType: 'text/html', body: '<script>location.replace(' + JSON.stringify(target) + ')</script>' });
      }
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      if (url.pathname.endsWith('/token')) {
        const grant = new URLSearchParams(req.postData() ?? '');
        if (grant.get('grant_type') === 'refresh_token') { refreshes++; assert.ok(grant.get('refresh_token')); }
        else {
          assert.equal(grant.get('grant_type'), 'authorization_code');
          assert.equal(grant.get('code'), 'mock-code');
          const verifier = grant.get('code_verifier');
          assert.ok(verifier);
          const { createHash } = await import('node:crypto');
          assert.equal(createHash('sha256').update(verifier).digest('base64url'), codeChallenge);
        }
        const now = Math.floor(Date.now() / 1000), exp = now + 3600;
        const claims = { sub: 'synthetic', iss: auth + '/realms/personal', iat: now, exp, nonce, sid: 'synthetic', session_state: 'synthetic', jti: String(++tokenCount) };
        accessToken = jwt({ ...claims, aud: 'media-api', azp: 'midi', typ: 'Bearer' });
        return route.fulfill({ headers: cors, json: { access_token: accessToken, refresh_token: jwt({ ...claims, typ: 'Refresh' }), id_token: jwt({ ...claims, aud: 'midi' }), expires_in: 3600, refresh_expires_in: 3600, token_type: 'Bearer', session_state: 'synthetic' } });
      }
      if (url.pathname.endsWith('/logout')) { loggedIn = false; return route.fulfill({ contentType: 'text/html', body: '<script>location.replace(' + JSON.stringify(site + '/') + ')</script>' }); }
    }
    if (url.href === direct) {
      assert.equal(req.headers().authorization, undefined);
      return route.fulfill({ headers: cors, contentType: 'audio/wav', body: wav });
    }
    if (url.origin === media && url.pathname === '/api/media-import') {
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      assert.equal(req.headers().authorization, 'Bearer ' + accessToken);
      assert.deepEqual(JSON.parse(req.postData()), { url: direct, mode: 'audio' });
      posts.push(req.headers().authorization);
      if (posts.length === 1) return route.fulfill({ status: 401, headers: cors });
      await importGate;
      return route.fulfill({ headers: cors, contentType: 'audio/wav', body: wav });
    }
    return route.fulfill({ status: 404 });
  });
  const page = await context.newPage();
  await page.goto(site + '/');
  await page.getByRole('heading', { name: 'Meet the notes in your sound.' }).waitFor();
  await page.getByRole('link', { name: 'Chop', exact: true }).click();
  await page.getByLabel('Audio URL', { exact: true }).fill(direct);
  await page.getByRole('button', { name: 'Import URL', exact: true }).click();
  await page.getByText(/silence\.wav · 1\.00 s/).waitFor();
  assert.equal(authRequests, 0);
  assert.equal(posts.length, 0);
  assert.ok(await page.getByRole('button', { name: 'Import using cloud' }).isDisabled());
  const callbackLoaded = page.waitForEvent('framenavigated', { predicate: frame => frame === page.mainFrame() && frame.url().startsWith(site + '/?') });
  await page.getByRole('button', { name: 'Sign in for cloud import' }).click();
  await callbackLoaded;
  await page.getByRole('link', { name: 'Chop', exact: true }).click();
  try { await page.getByRole('status').filter({ hasText: 'Cloud import signed in' }).waitFor(); }
  catch (error) { console.error('Synthetic callback status:', { authRequests, tokenCount, status: await page.getByRole('status').allTextContents(), alerts: await page.getByRole('alert').allTextContents() }); throw error; }
  await page.getByLabel('Audio URL', { exact: true }).fill(direct);
  await page.getByRole('button', { name: 'Import using cloud' }).click();
  await page.getByRole('status').filter({ hasText: 'Preparing audio on the server' }).waitFor();
  const progress = page.getByRole('progressbar', { name: 'Audio import progress' });
  await progress.waitFor();
  assert.equal(await progress.getAttribute('value'), null);
  assert.ok(await page.getByRole('button', { name: 'Cancel import' }).isVisible());
  releaseImport();
  await page.waitForFunction(() => !document.querySelector('[aria-label="Chop audio input"] button[type="submit"]')?.disabled);
  assert.equal(await progress.count(), 0);
  assert.equal(posts.length, 2);
  assert.equal(refreshes, 1);
  assert.notEqual(posts[0], posts[1]);
  assert.equal(await page.getByRole('alert').count(), 0);
  // Keycloak stores transient callback state, not bearer/refresh tokens.
  assert.equal(await page.evaluate(token => [JSON.stringify(localStorage), JSON.stringify(sessionStorage)].some(value => value.includes(token)), accessToken), false);
  // Reload, enter Chop, open another tab, use local/offline/direct sources,
  // and reconnect: none of these should wake Keycloak.
  const requestsBeforeReload = authRequests;
  await page.reload();
  await page.getByRole('link', { name: 'Chop', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Cloud session remembered' }).waitFor();
  assert.equal(authRequests, requestsBeforeReload);
  assert.equal(silentChecks, 0);
  const second = await context.newPage();
  await second.goto(site + '/');
  await second.getByRole('link', { name: 'Chop', exact: true }).click();
  await second.getByRole('status').filter({ hasText: 'Cloud session remembered' }).waitFor();
  assert.equal(authRequests, requestsBeforeReload);
  await second.close();

  await context.setOffline(true);
  await page.getByLabel('Chop audio file').setInputFiles({ name: 'local.wav', mimeType: 'audio/wav', buffer: wav });
  await page.getByText(/local\.wav · 1\.00 s/).waitFor();
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.getByLabel('Audio URL', { exact: true }).fill(direct);
  await page.getByRole('button', { name: 'Import URL', exact: true }).click();
  await page.getByText(/silence\.wav · 1\.00 s/).waitFor();
  assert.equal(authRequests, requestsBeforeReload);
  assert.equal(posts.length, 2);

  // Actual cloud import is the first trigger for the silent SSO flow, then
  // uses the restored in-memory access token without a password prompt.
  const restoredPost = page.waitForResponse(response => response.url() === media + '/api/media-import' && response.request().method() === 'POST' && response.ok());
  await page.getByRole('button', { name: 'Import using cloud' }).click();
  await restoredPost;
  await page.getByRole('status').filter({ hasText: 'Cloud import signed in' }).waitFor();
  await page.waitForFunction(() => !document.querySelector('[aria-label="Chop audio input"] button[type="submit"]')?.disabled);
  assert.equal(silentChecks, 1);
  assert.equal(interactiveLogins, 1);
  assert.equal(posts.length, 3);
  assert.equal(await page.evaluate(token => [JSON.stringify(localStorage), JSON.stringify(sessionStorage)].some(value => value.includes(token)), accessToken), false);
  assert.equal(new URL(page.url()).origin, site);
  // Reuse the in-memory token on a second request; no unnecessary auth traffic.
  const authAfterRestore = authRequests;
  const secondPost = page.waitForResponse(response => response.url() === media + '/api/media-import' && response.request().method() === 'POST' && response.ok());
  await page.getByRole('button', { name: 'Import using cloud' }).click();
  await secondPost;
  await page.waitForFunction(() => !document.querySelector('[aria-label="Chop audio input"] button[type="submit"]')?.disabled);
  assert.equal(authRequests, authAfterRestore);
  assert.equal(posts.length, 4);
  assert.equal(posts[2], posts[3]);
  // Logout is explicitly permitted even from the remembered state.
  await page.reload();
  await page.getByRole('link', { name: 'Chop', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Cloud session remembered' }).waitFor();
  assert.equal(authRequests, authAfterRestore);
  const loggedOut = page.waitForEvent('framenavigated', { predicate: frame => frame === page.mainFrame() && frame.url() === site + '/' });
  await page.getByRole('button', { name: 'Sign out of cloud' }).click();
  await loggedOut;
  await page.getByRole('link', { name: 'Chop', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Cloud import signed out' }).waitFor();
  const requestsAfterLogout = authRequests;
  await page.reload();
  await page.getByRole('link', { name: 'Chop', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Cloud import signed out' }).waitFor();
  assert.equal(authRequests, requestsAfterLogout);
  console.log('Verified zero auth traffic on reload/new tab/reconnect/direct/local offline import, lazy SSO on cloud import, token reuse, PKCE callback, 401 rotation, and explicit logout.');
} finally { await browser.close(); }
