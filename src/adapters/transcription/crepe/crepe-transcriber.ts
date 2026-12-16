import { WorkerTranscriber } from '../shared/worker-transcriber';
import { crepeProfile, type CrepeDecodingSettings } from './decoding-settings';

/** Adapter implementing Transcriber; CREPE assets and worker stay behind the shared contract. */
export class CrepeTranscriber extends WorkerTranscriber {
  constructor(assets = { modelUrl: `${import.meta.env.BASE_URL}models/crepe/model.json`, wasmRoot: `${import.meta.env.BASE_URL}runtime/tfjs-3.21.0/` }, profileId = 'original') {
    const profile = crepeProfile(profileId);
    const { vocalAttacks, ...decoderSettings }: CrepeDecodingSettings = profile.settings;
    super(
      { id: 'crepe', version: '4', modelVersion: 'de4888e6d448357ceafea10fc6010061c6f19a55' },
      { execution: ['live', 'recorded'], outputs: ['notes'] },
      { sampleRateHz: 16000, frameSamples: 1024, hopSamples: 320, ...decoderSettings,
        ...(vocalAttacks ? { vocalAttacks: JSON.stringify(vocalAttacks) } : {}), decoderProfile: profile.id, backend: 'wasm', threads: 1 },
      () => new Worker(new URL('./crepe.worker.ts', import.meta.url), { type: 'module' }),
      assets,
    );
  }
}
