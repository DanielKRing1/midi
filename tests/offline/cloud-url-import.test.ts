import { describe, expect, it, vi } from 'vitest';
import { UrlAudioLoader } from '../../src/adapters/audio/url-audio-loader';

const url = 'https://fixture.example/audio.wav';
const cloud = 'https://media.asianpersonn.top/api/media-import';
function fixture() {
  const tokens = { accessToken: vi.fn(async () => 'first'), refreshAfterUnauthorized: vi.fn(async () => 'second') };
  const decoder = { decode: vi.fn(async (_bytes: ArrayBuffer, name: string) => ({ id: 'test', name, sampleRateHz: 8000, channels: [new Float32Array(800)] })) };
  const wav = () => new Response(new Uint8Array([0, 1, 2]), { headers: { 'content-type': 'audio/wav' } });
  const request = vi.fn<typeof fetch>().mockImplementation(async () => wav());
  return { loader: new UrlAudioLoader(decoder, tokens, request), tokens, decoder, request, wav };
}
describe('cloud URL imports', () => {
  it('keeps direct URL imports independent of auth and does not silently proxy', async () => {
    const f = fixture(), signal = new AbortController().signal;
    await f.loader.load({ kind: 'url', url }, signal);
    expect(f.tokens.accessToken).not.toHaveBeenCalled();
    expect(f.request).toHaveBeenCalledExactlyOnceWith(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal });
    f.request.mockRejectedValueOnce(new TypeError('CORS blocked'));
    await expect(f.loader.load({ kind: 'url', url }, signal)).rejects.toThrow('explicitly choose Import using cloud');
    expect(f.tokens.accessToken).not.toHaveBeenCalled();
  });
  it('uses the scoped bearer only on the exact cloud origin and retries 401 once', async () => {
    const f = fixture(), signal = new AbortController().signal;
    f.request.mockResolvedValueOnce(new Response(null, { status: 401 })).mockResolvedValueOnce(f.wav());
    await f.loader.load({ kind: 'url', url, cloud: true }, signal);
    expect(f.tokens.refreshAfterUnauthorized).toHaveBeenCalledExactlyOnceWith('first');
    expect(f.request).toHaveBeenCalledTimes(2);
    for (const [index, token] of ['first', 'second'].entries()) {
      expect(f.request.mock.calls[index]).toEqual([cloud, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ url, mode: 'audio' }), credentials: 'omit', redirect: 'error', signal }]);
    }
    expect(f.decoder.decode).toHaveBeenCalledTimes(1);
  });
  it('rejects signed-out and cancelled requests before contacting cloud', async () => {
    const f = fixture(), controller = new AbortController();
    f.tokens.accessToken.mockRejectedValueOnce(new Error('Sign in to cloud import first.'));
    await expect(f.loader.load({ kind: 'url', url, cloud: true }, controller.signal)).rejects.toThrow('Sign in');
    f.tokens.accessToken.mockImplementationOnce(async () => { controller.abort(); return 'first'; });
    await expect(f.loader.load({ kind: 'url', url, cloud: true }, controller.signal)).rejects.toThrow();
    expect(f.request).not.toHaveBeenCalled();
  });
  it('does not retry across permissions or final auth failures', async () => {
    const f = fixture(), signal = new AbortController().signal;
    f.request.mockResolvedValueOnce(new Response(null, { status: 401 })).mockResolvedValueOnce(new Response(null, { status: 401 }));
    await expect(f.loader.load({ kind: 'url', url, cloud: true }, signal)).rejects.toThrow('Sign out and sign in again');
    expect(f.request).toHaveBeenCalledTimes(2);
    expect(f.decoder.decode).not.toHaveBeenCalled();
  });
});
