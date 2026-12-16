import { promisify } from 'node:util';
import { spawn, execFile } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { audioPcmBudget, youtubeVideoUrl } from '../src/domain/audio-loading';

/** Server adapter: one bounded download worker, temporary files, no database or uploads.
 * Installed into Vite dev/preview only. Public deployment needs an explicitly hosted,
 * access-controlled helper; a static production host cannot execute this adapter.
 */
export function audioImportPlugin(root: string): Plugin {
  let busy = false;
  const middleware = async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (req.url?.split('?')[0] === '/api/host-memory') {
      try {
        if (req.method !== 'GET' || (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host)) { res.writeHead(403); res.end(); return; }
        const { stdout } = await promisify(execFile)(path.join(root, '.toolchains/audio-import/bin/python'), [path.join(root, 'server/memory-status.py')], { timeout: 2500, maxBuffer: 4096, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(stdout);
      } catch { if (!res.headersSent && !res.destroyed) { res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify({ error: 'Host memory monitoring unavailable.' })); } }
      return;
    }
    if (req.url?.split('?')[0] !== '/api/audio-import') { next(); return; }
    const reply = (status: number, error: string) => { if (!res.destroyed && !res.headersSent) { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify({ error })); } };
    if (req.method !== 'POST') { reply(405, 'Use POST to import an audio URL.'); return; }
    // Browser requests must come from this app, not a third-party form or website.
    try { if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) { reply(403, 'Import URLs from this app.'); return; } } catch { reply(403, 'Invalid request origin.'); return; }
    if (!req.headers['content-type']?.startsWith('application/json')) { reply(415, 'Expected a JSON URL request.'); return; }
    if (busy) { reply(429, 'Another URL import is running. Try again when it finishes.'); return; }
    busy = true;
    let directory: string | undefined;
    try {
      let body = '';
      for await (const part of req) { body += String(part); if (body.length > 4096) { reply(413, 'URL request is too large.'); return; } }
      const input = JSON.parse(body) as { url?: unknown; maxPcmBytes?: unknown };
      if (typeof input.url !== 'string') { reply(400, 'Provide a YouTube video URL.'); return; }
      const maxPcmBytes = audioPcmBudget(typeof input.maxPcmBytes === 'number' ? input.maxPcmBytes : undefined);
      const url = youtubeVideoUrl(input.url);
      if (!url) { reply(400, 'This helper accepts single YouTube video links only. Other audio links load directly in your browser.'); return; }
      const python = path.join(root, '.toolchains/audio-import/bin/python');
      try { await access(python); } catch { reply(503, 'YouTube import needs setup on this host: run npm run setup:audio-import.'); return; }
      const jobs = path.join(root, '.cache/audio-import'); await mkdir(jobs, { recursive: true });
      directory = await mkdtemp(path.join(jobs, 'job-'));
      if (res.destroyed) return;
      const child = spawn(python, [path.join(root, 'server/download-audio.py'), url, directory, process.execPath, String(maxPcmBytes)], {
        cwd: root, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONUNBUFFERED: '1', TMPDIR: directory },
      });
      let output = '', timedOut = false;
      child.stdout.on('data', data => { output = (output + String(data)).slice(-16000); });
      // Drain stderr without exposing process paths or logging user URLs persistently.
      child.stderr.on('data', () => {});
      const terminate = () => { if (!child.pid) return; try { if (process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); } catch { /* Already exited. */ } };
      const timer = setTimeout(() => { timedOut = true; terminate(); }, 300000);
      res.on('close', terminate);
      let code: number | null;
      try { code = await new Promise<number | null>((resolve, reject) => { child.once('error', reject); child.once('close', resolve); }); }
      finally { clearTimeout(timer); res.off('close', terminate); }
      if (res.destroyed) return;
      if (timedOut) { reply(504, 'The source took too long. Try a shorter video or retry later.'); return; }
      let result: { name?: string; error?: string } = {};
      try { result = JSON.parse(output.trim().split('\n').at(-1) ?? '{}') as typeof result; } catch { /* Handle non-JSON worker failures below. */ }
      if (code !== 0) { reply(502, result.error ?? 'YouTube retrieval failed. Check helper dependencies and whether this video is publicly available.'); return; }
      const filename = path.join(directory, 'audio.mp3');
      if ((await stat(filename)).size > maxPcmBytes) { reply(413, 'Audio exceeds the selected audio budget.'); return; }
      const audio = await readFile(filename);
      res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': audio.length, 'Cache-Control': 'no-store', 'X-Audio-Name': encodeURIComponent(result.name ?? 'YouTube audio.mp3') });
      res.end(audio);
    } catch (error) {
      reply(error instanceof SyntaxError || error instanceof TypeError ? 400 : 500, error instanceof SyntaxError ? 'Invalid URL request.' : error instanceof Error ? error.message : 'Audio import failed.');
    } finally { try { if (directory) await rm(directory, { recursive: true, force: true }); } finally { busy = false; } }
  };
  return { name: 'local-audio-import', configureServer(server) { server.middlewares.use((req, res, next) => { void middleware(req, res, next).catch(() => { if (!res.headersSent && !res.destroyed) { res.writeHead(500); res.end('Audio helper failed.'); } }); }); }, configurePreviewServer(server) { server.middlewares.use((req, res, next) => { void middleware(req, res, next).catch(() => { if (!res.headersSent && !res.destroyed) { res.writeHead(500); res.end('Audio helper failed.'); } }); }); } };
}
