import type { CloudTokenSource } from '../../application/interfaces/cloud-auth';
import type { AudioLoader, ReportAudioLoadProgress } from '../../application/interfaces/audio-loader';
import type { SampleAudioDecoder } from '../../application/interfaces/sample-audio-decoder';
import { audioPcmBudget, youtubeVideoUrl, type AudioLoadRequest } from '../../domain/audio-loading';
import type { SampleAudio } from '../../domain/samples';

/** Adapter implementing AudioLoader: YouTube via an optional same-origin helper;
 * direct media via browser CORS. Enforces limits even when Content-Length is absent.
 */
export class UrlAudioLoader implements AudioLoader {
  constructor(private readonly decoder: SampleAudioDecoder, private readonly tokens: CloudTokenSource, private readonly request: typeof fetch = (input, init) => fetch(input, init), private readonly localHelper = false) {}
  private async cloudRequest(url: string, signal: AbortSignal): Promise<Response> {
    signal.throwIfAborted();
    const post = (token: string) => {
      signal.throwIfAborted();
      return this.request('https://media.asianpersonn.top/api/media-import', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ url, mode: 'audio' }), credentials: 'omit', redirect: 'error', signal });
    };
    const token = await this.tokens.accessToken();
    const response = await post(token);
    if (response.status !== 401) return response;
    await response.body?.cancel();
    signal.throwIfAborted();
    return post(await this.tokens.refreshAfterUnauthorized(token));
  }
  async load(input: AudioLoadRequest, signal: AbortSignal, report?: ReportAudioLoadProgress): Promise<SampleAudio> {
    if (input.kind !== 'url') throw new Error('Expected an audio URL.');
    signal.throwIfAborted();
    let canonical: string | null;
    try { canonical = youtubeVideoUrl(input.url.trim()); } catch (error) { throw new Error(error instanceof TypeError ? 'Enter a valid HTTP or HTTPS URL.' : (error as Error).message); }
    const url = new URL(input.url.trim());
    const helper = !!canonical && this.localHelper && !input.cloud;
    if (canonical && !helper && !input.cloud) throw new Error('Use Import using cloud for a YouTube link you have permission to import.');
    report?.({ phase: 'preparing', cloud: !!input.cloud || helper });
    let response: Response;
    if (input.cloud) response = await this.cloudRequest(canonical ?? url.href, signal);
    else try {
      response = helper
        ? await this.request('/api/audio-import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: canonical, maxPcmBytes: audioPcmBudget(input.maxPcmBytes) }), credentials: 'same-origin', signal })
        : await this.request(url.href, { credentials: 'omit', referrerPolicy: 'no-referrer', signal });
    } catch (error) {
      signal.throwIfAborted();
      throw new Error(canonical ? 'Could not reach the audio import helper. Check your connection.' : `This URL cannot be read by the browser. Use a direct audio-file link whose host allows cross-origin access, or explicitly choose Import using cloud for authorized media. ${error instanceof Error ? error.message : ''}`);
    }
    if (!response.ok) {
      if (input.cloud || helper) {
        if (input.cloud && response.status === 503) throw new Error('Cloud import is temporarily unavailable (the service may be waking up). Wait a minute and try Import using cloud again.');
        if (response.status === 401) throw new Error('Cloud sign-in was rejected. Sign out and sign in again.');
        if (response.status === 404 && helper) throw new Error('The YouTube import helper is not enabled on this host.');
        const detail = await response.json().catch(() => null) as { error?: string } | null;
        throw new Error(detail?.error ?? `Audio import failed (${response.status}).`);
      }
      throw new Error(`Audio download failed (${response.status}).`);
    }
    if (response.headers.get('content-type')?.includes('text/html')) throw new Error(helper ? 'The YouTube import helper is not enabled on this host.' : 'The URL returned a webpage rather than audio. Try Import using cloud for supported, authorized media URLs.');
    const limit = audioPcmBudget(input.maxPcmBytes);
    const contentLength = Number(response.headers.get('content-length'));
    if (contentLength > limit) { await response.body?.cancel(); throw new Error('Audio download exceeds your selected audio budget.'); }
    if (!response.body) throw new Error('The URL returned no audio.');
    // Transport progress is measurable only when the response body is available.
    // Compressed or unknown-length responses must not invent a percentage.
    const encoding = response.headers.get('content-encoding');
    let totalBytes = Number.isSafeInteger(contentLength) && contentLength > 0 && (!encoding || encoding === 'identity') ? contentLength : null;
    const reader = response.body.getReader(), chunks: Uint8Array[] = []; let length = 0;
    const progress = () => report?.({ phase: 'downloading', receivedBytes: length, totalBytes });
    progress();
    try {
      while (true) {
        signal.throwIfAborted(); const { done, value } = await reader.read(); signal.throwIfAborted();
        if (done) break;
        length += value.length;
        if (length > limit) throw new Error('Audio download exceeds your selected audio budget.');
        chunks.push(value);
        if (totalBytes !== null && length > totalBytes) totalBytes = null;
        progress();
      }
    } catch (error) { await reader.cancel().catch(() => {}); throw error; } finally { reader.releaseLock(); }
    signal.throwIfAborted();
    report?.({ phase: 'decoding' });
    const bytes = new Uint8Array(length); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    let name = url.pathname.split('/').at(-1) || 'URL audio';
    try { name = decodeURIComponent(response.headers.get('x-audio-name') ?? name); } catch { /* Use the undecoded name. */ }
    const audio = await this.decoder.decode(bytes.buffer, name, input.maxPcmBytes); signal.throwIfAborted(); return audio;
  }
}
