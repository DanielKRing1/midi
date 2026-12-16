import type { AudioSlicer } from '../interfaces/audio-slicer';
import { validateSampleAudio, type SampleAudio, type SliceSettings, type AudioSlice } from '../../domain/samples';
/** Concrete algorithm: fixed lengths, sample-aligned, including the final partial slice. */
export class FixedAudioSlicer implements AudioSlicer {
  slice(audio: SampleAudio, settings: SliceSettings): AudioSlice[] {
    validateSampleAudio(audio);
    const { startSeconds, endSeconds, lengthSeconds } = settings, rate = audio.sampleRateHz;
    if (![startSeconds, endSeconds, lengthSeconds].every(Number.isFinite) || startSeconds < 0
      || endSeconds <= startSeconds || endSeconds > audio.channels[0]!.length / rate || lengthSeconds < .03 || lengthSeconds > 4) throw new Error('Choose a valid region and a slice length of 30 ms to 4 seconds.');
    const start = Math.round(startSeconds * rate), end = Math.min(audio.channels[0]!.length, Math.round(endSeconds * rate)), size = Math.round(lengthSeconds * rate);
    if (Math.ceil((end - start) / size) > 128) throw new Error('At most 128 slices: shorten the region or increase the slice length.');
    const result: AudioSlice[] = [];
    for (let frame = start; frame < end; frame += size) result.push({ id: `${audio.id}:${frame}`, startFrame: frame, endFrame: Math.min(end, frame + size) });
    return result;
  }
}
