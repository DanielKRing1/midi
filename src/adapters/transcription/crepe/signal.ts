export { ContinuousResampler } from '../shared/resampler';

export function normalizeFrame(frame: Float32Array): Float32Array | null {
  let mean = 0;
  for (const sample of frame) mean += sample;
  mean /= frame.length;
  let variance = 0;
  for (const sample of frame) variance += (sample - mean) ** 2;
  const deviation = Math.sqrt(variance / frame.length);
  if (!Number.isFinite(deviation) || deviation < 0.0001) return null;
  return Float32Array.from(frame, (sample) => (sample - mean) / deviation);
}

export type PitchEstimate = { frequencyHz: number; confidence: number };

export function decodeActivation(values: Float32Array, confidenceThreshold = .6): PitchEstimate | null {
  let peak = 0;
  for (let i = 1; i < values.length; i++) if (values[i]! > values[peak]!) peak = i;
  const confidence = values[peak] ?? 0;
  if (!Number.isFinite(confidence) || confidence < confidenceThreshold) return null;
  let weighted = 0;
  let sum = 0;
  for (let i = Math.max(0, peak - 4); i < Math.min(values.length, peak + 5); i++) {
    const weight = values[i]!;
    weighted += (1997.3794084376191 + i * 20) * weight;
    sum += weight;
  }
  const frequencyHz = 10 * 2 ** (weighted / sum / 1200);
  return Number.isFinite(frequencyHz) && frequencyHz > 0 ? { frequencyHz, confidence } : null;
}
