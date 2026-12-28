import type { AudioLoader, ReportAudioLoadProgress } from '../interfaces/audio-loader';
import type { AudioLoadRequest } from '../../domain/audio-loading';
import type { SampleAudio } from '../../domain/samples';
/** Service implementing AudioLoader: dispatches to injected source implementations. */
export class SourceAudioLoader implements AudioLoader {
  constructor(private readonly loaders: Record<AudioLoadRequest['kind'], AudioLoader>) {}
  load(request: AudioLoadRequest, signal: AbortSignal, report?: ReportAudioLoadProgress): Promise<SampleAudio> {
    signal.throwIfAborted(); return this.loaders[request.kind].load(request, signal, report);
  }
}
