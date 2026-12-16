import { audioMemoryEstimate, type AudioMemoryEstimate } from '../../domain/audio-loading';
/** Browser adapter helper: optional, privacy-rounded total RAM; no free-memory claim. */
export function browserAudioMemory(): AudioMemoryEstimate {
  return audioMemoryEstimate((navigator as Navigator & { deviceMemory?: number }).deviceMemory);
}
