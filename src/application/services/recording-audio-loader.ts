import { audioPcmBudget } from '../../domain/audio-loading';
import type { AudioLoader } from '../interfaces/audio-loader';
import type { AudioLibrary } from '../interfaces/audio-library';
import type { AudioLoadRequest } from '../../domain/audio-loading';
import { validateSampleAudio, type SampleAudio } from '../../domain/samples';
/** Service implementing AudioLoader: reconstructs saved PCM, keeping gaps as silence. */
export class RecordingAudioLoader implements AudioLoader {
  constructor(private readonly library: AudioLibrary) {}
  async load(request: AudioLoadRequest, signal: AbortSignal): Promise<SampleAudio> {
    if (request.kind !== 'recording') throw new Error('Expected a saved recording.');
    signal.throwIfAborted();
    const chunks: { start: number; samples: Float32Array }[] = []; let length = 0, rate = 0;
    for await (const event of this.library.read(request.id)) {
      signal.throwIfAborted();
      const block = event.kind === 'audio' ? event.block : event.gap;
      if (rate && rate !== block.sampleRateHz) throw new Error('This recording changes sample rate.');
      rate = block.sampleRateHz;
      const end = block.startFrame + (event.kind === 'audio' ? event.block.samples.length : event.gap.frameCount);
      if (end * 4 > audioPcmBudget(request.maxPcmBytes)) throw new Error('This recording exceeds your selected audio memory budget.');
      length = Math.max(length, end);
      if (event.kind === 'audio') chunks.push({ start: block.startFrame, samples: event.block.samples });
    }
    signal.throwIfAborted();
    if (!length) throw new Error('This recording has no audio.');
    const samples = new Float32Array(length); chunks.forEach(chunk => samples.set(chunk.samples, chunk.start));
    const audio = { id: request.id, name: request.name, sampleRateHz: rate, channels: [samples] };
    validateSampleAudio(audio); return audio;
  }
}
