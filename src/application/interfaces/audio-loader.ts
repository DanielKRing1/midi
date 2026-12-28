import type { AudioLoadRequest } from '../../domain/audio-loading';
import type { SampleAudio } from '../../domain/samples';
/** Shared loading boundary: any origin becomes the same owned PCM model.
 * Superseded loads must honor abort where possible; callers also reject late results.
 */
export type AudioLoadProgress =
  | { phase: 'preparing'; cloud: boolean }
  | { phase: 'downloading'; receivedBytes: number; totalBytes: number | null }
  | { phase: 'decoding' };
export type ReportAudioLoadProgress = (progress: AudioLoadProgress) => void;
export interface AudioLoader { load(request: AudioLoadRequest, signal: AbortSignal, report?: ReportAudioLoadProgress): Promise<SampleAudio> }
