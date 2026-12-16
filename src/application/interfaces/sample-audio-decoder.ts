import type { SampleAudio } from '../../domain/samples';
/** Browser-free contract for local encoded audio → owned PCM. No uploads. */
export interface SampleAudioDecoder { decode(bytes: ArrayBuffer, name: string, maxPcmBytes?: number): Promise<SampleAudio> }
