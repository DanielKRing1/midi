import * as tf from '@tensorflow/tfjs';
import { setWasmPaths, setThreadsCount } from '@tensorflow/tfjs-backend-wasm';
import { BasicPitch } from '@spotify/basic-pitch';
import type { WorkerRequest, WorkerResponse } from '../shared/protocol';
import { BasicPitchProcessor } from './processor';
import { predictWindow } from './model';
import { basicPitchProfile } from './decoding-settings';
import { basicPitchPreviewSettings } from './preview-settings';

let processor: BasicPitchProcessor | null = null;
let queue = Promise.resolve();
async function handle(request: WorkerRequest): Promise<WorkerResponse> {
  try {
    if (request.kind === 'initialize') {
      setWasmPaths(request.wasmRoot); setThreadsCount(1);
      if (!(await tf.setBackend('wasm'))) throw new Error('This browser cannot initialize the local WASM runtime');
      await tf.ready();
      const model = new BasicPitch(request.modelUrl);
      await model.model;
      const profile = basicPitchProfile(String(request.settings?.decoderProfile ?? 'original'));
      processor = new BasicPitchProcessor(request.runId, samples => predictWindow(model, samples), { livePreview: request.mode === 'live', decoding: profile.settings, preview: basicPitchPreviewSettings(profile.id) });
      return { id: request.id, update: null };
    }
    if (!processor) throw new Error('Basic Pitch has not been initialized');
    return { id: request.id, update: request.kind === 'push' ? await processor.push(request.event) : await processor.finish() };
  } catch (error) {
    return { id: request.id, update: null, error: error instanceof Error ? error.message : String(error) };
  }
}
self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  queue = queue.then(async () => { self.postMessage(await handle(event.data)); });
};
