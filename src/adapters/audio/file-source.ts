import type { AudioSource } from '../../application/interfaces/audio-source';
import type { CaptureEvent } from '../../domain/audio';

/** Adapter: a browser-selected file becomes the same timestamped mono audio as capture.
 * Browser decoding stays here; the service and engines never depend on File/AudioBuffer.
 */
export class FileSource implements AudioSource {
  private stopped = false;
  constructor(private readonly file: File) {}

  async start({ sourceId, signal }: { sourceId: string; signal: AbortSignal }): Promise<AsyncIterable<CaptureEvent>> {
    this.stopped = false;
    signal.throwIfAborted();
    // Bound input allocation before asking the browser to decode an arbitrary file.
    if (this.file.size > 32 * 1024 * 1024) throw new Error('Choose an audio file smaller than 32 MB.');
    const context = new AudioContext();
    try {
      const bytes = await this.file.arrayBuffer();
      signal.throwIfAborted();
      const audio = await context.decodeAudioData(bytes);
      signal.throwIfAborted();
      if (audio.duration > 120) throw new Error('Choose an audio file up to 2 minutes long.');
      return this.events(audio, sourceId, signal);
    } finally { await context.close(); }
  }

  async stop(): Promise<void> { this.stopped = true; }

  private async *events(audio: AudioBuffer, sourceId: string, signal: AbortSignal): AsyncIterable<CaptureEvent> {
    const channels = Array.from({ length: audio.numberOfChannels }, (_, channel) => audio.getChannelData(channel));
    for (let startFrame = 0; startFrame < audio.length; startFrame += 16384) {
      if (this.stopped || signal.aborted) return;
      const samples = new Float32Array(Math.min(16384, audio.length - startFrame));
      for (const channel of channels) {
        for (let i = 0; i < samples.length; i++) samples[i]! += channel[startFrame + i]! / channels.length;
      }
      yield { kind: 'audio', block: { sourceId, startFrame, sampleRateHz: audio.sampleRate, samples } };
    }
  }
}
