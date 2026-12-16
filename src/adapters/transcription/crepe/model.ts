import * as tf from '@tensorflow/tfjs';
import { decodeActivation, type PitchEstimate } from './signal';

/** Local TFJS adapter helper. Every inference owns and disposes its tensors. */
export async function predictPitch(model: tf.LayersModel, frame: Float32Array, confidenceThreshold = .6): Promise<PitchEstimate | null> {
  const output = tf.tidy(() => {
    const input = tf.tensor2d(frame, [1, 1024]);
    const result = model.predict(input);
    if (Array.isArray(result)) throw new Error('CREPE returned an unexpected output shape');
    return result;
  });
  try {
    return decodeActivation(Float32Array.from(await output.data()), confidenceThreshold);
  } finally {
    output.dispose();
  }
}
