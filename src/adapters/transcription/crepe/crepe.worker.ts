import * as tf from '@tensorflow/tfjs';
import { setWasmPaths, setThreadsCount } from '@tensorflow/tfjs-backend-wasm';
import { CrepeProcessor } from './processor';
import { predictPitch } from './model';
import type { CrepeRequest, CrepeResponse } from './protocol';
import { crepeProfile } from './decoding-settings';

let model: tf.LayersModel | null = null;
let processor: CrepeProcessor | null = null;
let queue = Promise.resolve();

async function handle(request: CrepeRequest): Promise<CrepeResponse> {
  try {
    if (request.kind === 'initialize') {
      setWasmPaths(request.wasmRoot);
      setThreadsCount(1);
      if (!(await tf.setBackend('wasm'))) throw new Error('This browser cannot initialize the local WASM runtime');
      await tf.ready();
      model?.dispose();
      model = await tf.loadLayersModel(request.modelUrl);
      const loadedModel = model;
      const profile = crepeProfile(String(request.settings?.decoderProfile ?? 'original'));
      processor = new CrepeProcessor(request.runId, (frame) => predictPitch(loadedModel, frame, profile.settings.confidenceThreshold), profile.settings);
      // Warm up without interpreting silence as a note.
      await predictPitch(loadedModel, new Float32Array(1024), profile.settings.confidenceThreshold);
      return { id: request.id, update: null };
    }
    if (!processor) throw new Error('CREPE has not been initialized');
    const update = request.kind === 'push' ? await processor.push(request.event) : await processor.finish();
    return { id: request.id, update };
  } catch (error) {
    return { id: request.id, update: null, error: error instanceof Error ? error.message : String(error) };
  }
}

self.onmessage = (event: MessageEvent<CrepeRequest>) => {
  queue = queue.then(async () => { self.postMessage(await handle(event.data)); });
};
