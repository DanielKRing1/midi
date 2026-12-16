import { WorkerTranscriber } from '../shared/worker-transcriber';
import { basicPitchProfile } from './decoding-settings';
import { basicPitchPreviewSettings } from './preview-settings';

/** Adapter implementing the same Transcriber contract, for buffered microphone and saved audio. */
export class BasicPitchTranscriber extends WorkerTranscriber {
  constructor(profileId = 'original') {
    const profile = basicPitchProfile(profileId);
    const preview = basicPitchPreviewSettings(profile.id);
    super(
      { id: 'basic-pitch', version: '9', modelVersion: '@spotify/basic-pitch@1.0.1' },
      { execution: ['buffered', 'recorded'], outputs: ['notes'] },
      { sampleRateHz: 22050, ...profile.settings, maxFrequency: profile.settings.maxFrequency ?? 'unlimited', decoderProfile: profile.id, backend: 'wasm', threads: 1, maxSeconds: 120, previewIntervalSeconds: preview.minimumIntervalSeconds, previewInferenceMultiplier: preview.inferenceBudgetMultiplier, previewDecodeSeconds: 5, liveRevisionSeconds: 2 },
      () => new Worker(new URL('./basic-pitch.worker.ts', import.meta.url), { type: 'module' }),
      { modelUrl: `${import.meta.env.BASE_URL}models/basic-pitch/model.json`, wasmRoot: `${import.meta.env.BASE_URL}runtime/tfjs-3.21.0/` },
    );
  }
}
