/** Model: an audio origin. Local bytes never go to the URL import helper. */
export type AudioLoadRequest = (
  | { kind: 'file'; bytes: ArrayBuffer | Promise<ArrayBuffer>; name: string }
  | { kind: 'recording'; id: string; name: string }
  | { kind: 'url'; url: string; cloud?: boolean }) & { maxPcmBytes?: number };

/** Model: coarse device hint, never a measurement of free RAM. */
export interface AudioMemoryEstimate { deviceGiB: number | null; recommendedPcmBytes: number }
export function audioMemoryEstimate(deviceGiB?: number): AudioMemoryEstimate {
  const known = typeof deviceGiB === 'number' && Number.isFinite(deviceGiB) && deviceGiB > 0;
  return { deviceGiB: known ? deviceGiB : null, recommendedPcmBytes: (known ? Math.max(32, 2 ** Math.floor(Math.log2(deviceGiB * 64))) : 128) * 1024 * 1024 };
}
export function audioPcmBudget(bytes = 128 * 1024 * 1024): number {
  if (!Number.isSafeInteger(bytes) || bytes < 32 * 1024 * 1024) throw new Error('Choose an audio budget of at least 32 MiB, expressed as a safe whole number of bytes.');
  return Math.floor(bytes);
}

/** Internal URL policy: canonical single-video URLs only for the download helper. */
export function youtubeVideoUrl(value: string): string | null {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Enter an HTTP or HTTPS audio/video URL without embedded credentials.');
  const hosts = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be', 'www.youtu.be'];
  if (!hosts.includes(url.hostname)) return null;
  const path = url.pathname.split('/').filter(Boolean);
  const id = url.hostname.endsWith('youtu.be') ? path[0] : ['shorts', 'embed', 'live'].includes(path[0] ?? '') ? path[1] : url.pathname === '/watch' ? url.searchParams.get('v') : null;
  if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id) || url.port) throw new Error('Paste a single YouTube video link, rather than a channel or playlist.');
  return `https://www.youtube.com/watch?v=${id}`;
}
