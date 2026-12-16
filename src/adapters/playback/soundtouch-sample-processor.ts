import { SimpleFilter, SoundTouch } from 'soundtouchjs';
import type { SampleProcessor } from '../../application/interfaces/sample-processor';
import { isModified, neutralModifications, playbackFrames, validateSlice, type AudioSlice, type SampleAudio } from '../../domain/samples';
/** Adapter: SoundTouch PCM rendering. No source mutation or browser dependencies. */
export class SoundTouchSampleProcessor implements SampleProcessor {
  process(audio: SampleAudio, slice: AudioSlice): Float32Array[] {
    validateSlice(audio, slice);
    const frames = playbackFrames(slice);
    if (frames * audio.channels.length * 4 > 64 * 1024 * 1024) throw new Error('Shorten this sample before modifying it (64 MB processed audio limit).');
    if (!isModified(slice)) return audio.channels.map(channel => channel.slice(slice.startFrame, slice.endFrame));
    const m = slice.modifications ?? neutralModifications, engine = new SoundTouch();
    engine.stretch.setParameters(audio.sampleRateHz, 0, 0, 8);
    engine.pitchSemitones = m.pitchSemitones; engine.tempo = 1 / m.stretch; engine.rate = m.speed;
    const length = slice.endFrame - slice.startFrame;
    const filter = new SimpleFilter({ extract(target, count, position) {
      // Zero padding flushes the algorithm's analysis window without reading beyond the selection.
      for (let i = 0; i < count; i++) {
        const at = position + i;
        target[i * 2] = at < length ? audio.channels[0]![slice.startFrame + at]! : 0;
        target[i * 2 + 1] = at < length ? audio.channels[audio.channels.length - 1]![slice.startFrame + at]! : 0;
      }
      return count;
    } }, engine);
    const channels = audio.channels.map(() => new Float32Array(frames)), block = new Float32Array(4096 * 2);
    for (let offset = 0; offset < frames;) {
      const count = filter.extract(block, Math.min(4096, frames - offset));
      if (!count) throw new Error('Sample processing stopped before completion.');
      for (let c = 0; c < channels.length; c++) for (let i = 0; i < count; i++) channels[c]![offset + i] = block[i * 2 + c]!;
      offset += count;
    }
    return channels;
  }
}
