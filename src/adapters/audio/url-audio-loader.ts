import type { AudioLoader } from '../../application/interfaces/audio-loader';
import type { SampleAudioDecoder } from '../../application/interfaces/sample-audio-decoder';
import { audioPcmBudget, youtubeVideoUrl, type AudioLoadRequest } from '../../domain/audio-loading';
import type { SampleAudio } from '../../domain/samples';

/** Adapter implementing AudioLoader: YouTube via an optional same-origin helper;
 * direct media via browser CORS. Enforces limits even when Content-Length is absent.
 */
export class UrlAudioLoader implements AudioLoader {
  constructor(private readonly decoder: SampleAudioDecoder, private readonly endpoint = '/api/audio-import', private readonly request: typeof fetch = (input, init) => fetch(input, init)) {}
  async load(input: AudioLoadRequest, signal: AbortSignal): Promise<SampleAudio> {
    if (input.kind !== 'url') throw new Error('Expected an audio URL.');
    signal.throwIfAborted();
    let canonical: string | null;
    try { canonical = youtubeVideoUrl(input.url.trim()); } catch (error) { throw new Error(error instanceof TypeError ? 'Enter a valid HTTP or HTTPS URL.' : (error as Error).message); }
    const url = new URL(input.url.trim());
    let response: Response;
    try {
      response = canonical
        ? await this.request(this.endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: canonical, maxPcmBytes: audioPcmBudget(input.maxPcmBytes) }), credentials: 'same-origin', signal })
        : await this.request(url.href, { credentials: 'omit', referrerPolicy: 'no-referrer', signal });
    } catch (error) {
      signal.throwIfAborted();
      throw new Error(canonical ? 'Could not reach the audio import helper. Check your connection.' : `This URL cannot be read by the browser. Use a direct audio-file link whose host allows cross-origin access. ${error instanceof Error ? error.message : ''}`);
    }
    if (!response.ok) {
      if (canonical) {
        if (response.status === 404) throw new Error('The YouTube import helper is not enabled on this host.');
        const detail = await response.json().catch(() => null) as { error?: string } | null;
        throw new Error(detail?.error ?? `Audio import failed (${response.status}).`);
      }
      throw new Error(`Audio download failed (${response.status}).`);
    }
    if (response.headers.get('content-type')?.includes('text/html')) throw new Error(canonical ? 'The YouTube import helper is not enabled on this host.' : 'This is a webpage, not a direct audio-file URL. YouTube video links are also supported.');
    const limit = audioPcmBudget(input.maxPcmBytes);
    if (Number(response.headers.get('content-length')) > limit) { await response.body?.cancel(); throw new Error('Audio download exceeds your selected audio budget.'); }
    if (!response.body) throw new Error('The URL returned no audio.');
    const reader = response.body.getReader(), chunks: Uint8Array[] = []; let length = 0;
    try {
      while (true) { signal.throwIfAborted(); const { done, value } = await reader.read(); if (done) break; length += value.length; if (length > limit) throw new Error('Audio download exceeds your selected audio budget.'); chunks.push(value); }
    } catch (error) { await reader.cancel().catch(() => {}); throw error; } finally { reader.releaseLock(); }
    signal.throwIfAborted();
    const bytes = new Uint8Array(length); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    let name = url.pathname.split('/').at(-1) || 'URL audio';
    try { name = decodeURIComponent(response.headers.get('x-audio-name') ?? name); } catch { /* Use the undecoded name. */ }
    const audio = await this.decoder.decode(bytes.buffer, name, input.maxPcmBytes); signal.throwIfAborted(); return audio;
  }
}
