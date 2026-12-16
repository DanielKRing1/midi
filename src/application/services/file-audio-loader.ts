import type { AudioLoader } from '../interfaces/audio-loader';
import type { SampleAudioDecoder } from '../interfaces/sample-audio-decoder';
import type { AudioLoadRequest } from '../../domain/audio-loading';
import type { SampleAudio } from '../../domain/samples';
/** Service implementing AudioLoader: local file bytes → injected decoder; no network. */
export class FileAudioLoader implements AudioLoader {
  constructor(private readonly decoder: SampleAudioDecoder) {}
  async load(request: AudioLoadRequest, signal: AbortSignal): Promise<SampleAudio> {
    if (request.kind !== 'file') throw new Error('Expected local audio bytes.');
    signal.throwIfAborted(); const bytes = await request.bytes; signal.throwIfAborted();
    const audio = await this.decoder.decode(bytes, request.name, request.maxPcmBytes); signal.throwIfAborted(); return audio;
  }
}
