import { describe, expect, it, vi } from 'vitest';
import { ChopController } from '../../src/application/services/chop-controller';
import { compileSequence, fitPlaybackLength, nudgeSlice, playbackFrames, playbackLengthRange, type AudioSlice, type SampleAudio } from '../../src/domain/samples';
import type { SampleSequencer } from '../../src/application/interfaces/sample-sequencer';

const rate = 8000;
const audio: SampleAudio = { id: 'test-audio', name: 'Silence', sampleRateHz: rate, channels: [new Float32Array(4 * rate)] };
const fixture = () => {
  const slices: AudioSlice[] = [
    { id: 'a', name: 'A', startFrame: 0, endFrame: 2000 },
    { id: 'b', name: 'B', startFrame: 2000, endFrame: 4000, modifications: { pitchSemitones: 3, stretch: 2, speed: 1 } },
    { id: 'c', name: 'C', startFrame: 4000, endFrame: 6000 },
  ];
  const sequencer: SampleSequencer = {
    load: vi.fn(), audition: vi.fn(async () => {}), releaseAudition: vi.fn(), play: vi.fn(async () => {}),
    update: vi.fn(), stop: vi.fn(), subscribe: vi.fn(() => () => {}),
    preview: vi.fn(() => ({ sourceSeconds: 0, outputSeconds: 0, sourcePeaks: [], outputPeaks: [] })),
    renderWav: vi.fn(() => new Uint8Array()), dispose: vi.fn(),
  };
  const slicer = { slice: () => slices };
  const controller = new ChopController(slicer, slicer, { load: async () => audio }, sequencer, () => 'copy');
  controller.restore({ audioId: audio.id, slices, sequence: { steps: ['a', 'b', 'c', 'b'], stepSeconds: .25 }, selectedId: 'b', memoryBudgetBytes: 128 * 1024 * 1024 }, audio);
  return controller;
};

describe('chopper duplicate and looper repeat', () => {
  it('duplicates beside the original with independent state and no loop insertion', () => {
    const c = fixture();
    expect(c.duplicateSample('b')).toBe('copy');
    expect(c.snapshot().slices.map(s => s.id)).toEqual(['a', 'b', 'copy', 'c']);
    expect(c.snapshot().sequence.steps).toEqual(['a', 'b', 'c', 'b']);
    const [original, copy] = c.snapshot().slices.slice(1, 3);
    expect(copy!.modifications).toEqual(original!.modifications);
    expect(copy!.modifications).not.toBe(original!.modifications);
    c.modifySample('copy', { pitchSemitones: 0, stretch: 1, speed: 2 });
    expect(c.snapshot().slices[1]!.modifications).toEqual(original!.modifications);
  });
  it('repeats the selected occurrence beside it, with a shared ID and undo/redo', () => {
    const c = fixture();
    c.repeatLoopEntry(1);
    expect(c.snapshot().slices.map(s => s.id)).toEqual(['a', 'b', 'c']);
    expect(c.snapshot().sequence.steps).toEqual(['a', 'b', 'b', 'c', 'b']);
    c.undo(); expect(c.snapshot().sequence.steps).toEqual(['a', 'b', 'c', 'b']);
    c.redo(); expect(c.snapshot().sequence.steps).toEqual(['a', 'b', 'b', 'c', 'b']);
    c.repeatLoopEntry(4);
    expect(c.snapshot().sequence.steps).toEqual(['a', 'b', 'b', 'c', 'b', 'b']);
    c.fitSampleBeats('b', 2, 120, 'trim');
    const { slices, sequence, history } = c.snapshot();
    expect(compileSequence(audio, slices, sequence).steps.filter(s => s.slice?.id === 'b').map(s => s.durationFrames)).toEqual([rate, rate, rate, rate]);
    // Restoring a saved workspace retains repeat history and all references.
    const restored = fixture();
    restored.restore({ audioId: audio.id, slices, sequence, history, selectedId: 'b', memoryBudgetBytes: 128 * 1024 * 1024 }, audio);
    restored.undo();
    expect(restored.snapshot().slices[1]!.endFrame).toBe(4000);
    restored.undo();
    expect(restored.snapshot().sequence.steps).toEqual(['a', 'b', 'b', 'c', 'b']);
  });
  it('uses the loop cap independently of the chopper count', () => {
    const c = fixture();
    c.sequence({ steps: Array.from({ length: 64 }, () => 'b'), stepSeconds: .25 });
    c.repeatLoopEntry(1); c.repeatLoopEntry(-1); c.repeatLoopEntry(64);
    expect(c.snapshot().sequence.steps).toHaveLength(64);
    expect(c.duplicateSample('b')).toBe('copy');
  });
});

describe('one beat count for modified playback', () => {
  const source: AudioSlice = { id: 'test', startFrame: 1000, endFrame: 3000, modifications: { pitchSemitones: 5, stretch: 2, speed: .5 } };
  it('fits by trimming at the existing stretch/speed ratio', () => {
    const fit = fitPlaybackLength(source, 32000, 16000, 'trim');
    expect(fit.startFrame).toBe(1000);
    expect(fit.endFrame).toBe(5000);
    expect(fit.modifications).toEqual(source.modifications);
    expect(playbackFrames(fit)).toBe(16000);
  });
  it('shifts left if the requested length would leave the recording', () => {
    const fit = fitPlaybackLength({ id: 'tail', startFrame: 30000, endFrame: 32000 }, 32000, 8000, 'trim');
    expect([fit.startFrame, fit.endFrame]).toEqual([24000, 32000]);
    expect(playbackFrames(fit)).toBe(8000);
  });
  it('fits by stretching only, without changing trim, pitch or speed', () => {
    const fit = fitPlaybackLength(source, 32000, 12000, 'stretch');
    expect([fit.startFrame, fit.endFrame]).toEqual([1000, 3000]);
    expect(fit.modifications).toEqual({ pitchSemitones: 5, stretch: 3, speed: .5 });
    expect(playbackFrames(fit)).toBe(12000);
    expect(playbackLengthRange(source, 32000, 'stretch')).toEqual({ min: 1000, max: 16000 });
    expect(playbackLengthRange(source, 32000, 'trim')).toEqual({ min: 4, max: 128000 });
  });
  it('sets two beats at 120 BPM to one second even after a stretch', () => {
    const c = fixture();
    c.fitSampleBeats('b', 2, 120, 'stretch');
    const b = c.snapshot().slices.find(s => s.id === 'b')!;
    expect([b.startFrame, b.endFrame]).toEqual([2000, 4000]);
    expect(b.modifications!.stretch).toBe(4);
    expect(playbackFrames(b)).toBe(rate);
    c.undo(); expect(c.snapshot().slices[1]!.modifications!.stretch).toBe(2);
  });
});


describe('nudge the sample start', () => {
  it('moves both edges, keeps modifications, and stops at source boundaries', () => {
    const slice = { id: 'a', startFrame: 1000, endFrame: 3000, modifications: { pitchSemitones: 2, stretch: 2, speed: 1 } };
    expect(nudgeSlice(slice, 4000, -125)).toEqual({ ...slice, startFrame: 875, endFrame: 2875 });
    expect(nudgeSlice(slice, 4000, -4000)).toEqual({ ...slice, startFrame: 0, endFrame: 2000 });
    expect(nudgeSlice(slice, 4000, 4000)).toEqual({ ...slice, startFrame: 2000, endFrame: 4000 });
  });
});
