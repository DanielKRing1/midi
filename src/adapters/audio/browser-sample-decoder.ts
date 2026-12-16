import { audioPcmBudget } from '../../domain/audio-loading';
import type { SampleAudioDecoder } from '../../application/interfaces/sample-audio-decoder';
import { validateSampleAudio, type SampleAudio } from '../../domain/samples';
/** Adapter: decodes local files, preserving stereo, on the shared browser context. */
export class BrowserSampleDecoder implements SampleAudioDecoder {
  constructor(private readonly getContext: () => AudioContext) {}
  async decode(bytes: ArrayBuffer, name: string, maxPcmBytes?: number): Promise<SampleAudio> {
    if (bytes.byteLength > audioPcmBudget(maxPcmBytes)) throw new Error('The encoded file exceeds your selected audio budget.');
    const decoded = await this.getContext().decodeAudioData(bytes);
    if (decoded.numberOfChannels > 2 || decoded.length * decoded.numberOfChannels * 4 > audioPcmBudget(maxPcmBytes)) throw new Error(`Audio exceeds the ${audioPcmBudget(maxPcmBytes) / 1024 / 1024} MiB budget, or has more than two channels. Choose a smaller source or raise the budget.`);
    const audio = { id: crypto.randomUUID(), name, sampleRateHz: decoded.sampleRate,
      channels: Array.from({ length: decoded.numberOfChannels }, (_, i) => decoded.getChannelData(i)) };
    validateSampleAudio(audio); return audio;
  }
}
