import type { AudioSlicer } from '../interfaces/audio-slicer';
import { validateSampleAudio, type SampleAudio, type SliceSettings, type AudioSlice } from '../../domain/samples';
/** Concrete algorithm: one uniformly chosen, full-length slice inside the region. */
export class RandomAudioSlicer implements AudioSlicer {
  constructor(private readonly random: () => number, private readonly createId: () => string) {}
  slice(audio: SampleAudio, settings: SliceSettings): AudioSlice[] {
    validateSampleAudio(audio);
    const { startSeconds, endSeconds, lengthSeconds } = settings, rate = audio.sampleRateHz;
    if (![startSeconds, endSeconds, lengthSeconds].every(Number.isFinite) || startSeconds < 0
      || endSeconds <= startSeconds || endSeconds > audio.channels[0]!.length / rate || lengthSeconds <= 0) throw new Error('Choose a valid region and a positive sample length.');
    const start = Math.ceil(startSeconds * rate), end = Math.floor(endSeconds * rate), size = Math.round(lengthSeconds * rate);
    if (size < 1 || size > end - start) throw new Error('The sample length must fit inside the chosen region.');
    const random = this.random();
    if (!Number.isFinite(random) || random < 0 || random >= 1) throw new Error('Random source must return a value from 0 up to, but not including, 1.');
    const frame = start + Math.floor(random * (end - start - size + 1));
    return [{ id: this.createId(), startFrame: frame, endFrame: frame + size }];
  }
}
