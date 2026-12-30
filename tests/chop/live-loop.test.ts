import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrowserSampleSequencer } from '../../src/adapters/playback/browser-sample-sequencer';
import type { AudioSlice, SampleAudio, SequenceState } from '../../src/domain/samples';

const rate = 8000;
const audio: SampleAudio = { id: 'silence', name: 'Synthetic silence', sampleRateHz: rate, channels: [new Float32Array(32000)] };
const slices: AudioSlice[] = ['a', 'b', 'c', 'd'].map((id, i) => ({ id, startFrame: i * 4000, endFrame: i * 4000 + 4000 }));
function fixture() {
  vi.useFakeTimers(); vi.setSystemTime(0);
  const nodes: { at: number; offset: number; end: number; stopped: boolean }[] = [];
  const context = {
    get currentTime() { return Date.now() / 1000; },
    resume: async () => {},
    destination: {},
    createBuffer: () => ({ copyToChannel: () => {} }),
    createGain: () => ({ connect: () => {}, disconnect: () => {}, gain: { setValueAtTime: () => {}, linearRampToValueAtTime: () => {} } }),
    createBufferSource: () => {
      const record = { at: 0, offset: 0, end: 0, stopped: false };
      nodes.push(record);
      return { connect: () => {}, disconnect: () => {}, start: (at: number, offset: number, duration: number) => { Object.assign(record, { at, offset, end: at + duration }); }, stop: () => { record.stopped = true; }, onended: null };
    },
  } as unknown as AudioContext;
  const player = new BrowserSampleSequencer(() => context, { process: () => { throw new Error('No modified samples in this test'); } });
  player.load(audio);
  let state: SequenceState = { playing: false, step: null, pending: false };
  player.subscribe(value => { state = value; });
  return { player, nodes, state: () => state, time: (ms: number) => vi.advanceTimersByTimeAsync(ms), sequence: (steps: (string | null)[]) => ({ steps, stepSeconds: .5 }) };
}
afterEach(() => vi.useRealTimers());
describe('live looper edits', () => {
  it('cancels a deleted upcoming shot even if Web Audio has already scheduled it', async () => {
    const f = fixture();
    await f.player.play(f.sequence(['a', 'b', 'c', 'd']), slices);
    await f.time(450); // A is sounding; B is queued in the 120ms lookahead.
    expect(f.nodes.some(n => n.offset === .5 && !n.stopped)).toBe(true);
    f.player.update(f.sequence(['a', 'c', 'd']), slices, 1);
    expect(f.nodes.filter(n => n.offset === .5).every(n => n.stopped)).toBe(true);
    expect(f.state().playing).toBe(true);
    await f.time(150);
    expect(f.state().step).toBe(1);
    expect(f.state().position?.sliceId).toBe('c');
    await f.time(1700);
    expect(f.nodes.filter(n => n.offset === .5).every(n => n.stopped)).toBe(true);
    f.player.dispose();
  });
  it('keeps the correct highlighted pad when deleting before a sounding occurrence', async () => {
    const f = fixture();
    await f.player.play(f.sequence(['a', 'b', 'c']), slices); await f.time(600);
    expect(f.state().position?.sliceId).toBe('b');
    f.player.update(f.sequence(['b', 'c']), slices, 0);
    expect(f.state().step).toBe(0);
    expect(f.state().position?.sliceId).toBe('b');
    await f.time(500); expect(f.state().position?.sliceId).toBe('c');
    f.player.dispose();
  });
  it('finishes a deleted sounding shot without highlighting a different occurrence, then plays its successor', async () => {
    const f = fixture();
    await f.player.play(f.sequence(['a', 'b', 'b', 'c']), slices); await f.time(600);
    f.player.update(f.sequence(['a', 'b', 'c']), slices, 1);
    expect(f.state().playing).toBe(true); expect(f.state().step).toBeNull();
    await f.time(500); expect(f.state().step).toBe(1); expect(f.state().position?.sliceId).toBe('b');
    await f.time(500); expect(f.state().position?.sliceId).toBe('c');
    f.player.dispose();
  });
  it('applies successive edits and stops cleanly on an empty pattern', async () => {
    const f = fixture(); await f.player.play(f.sequence(['a', 'b', 'c']), slices); await f.time(150);
    f.player.update(f.sequence(['b', 'c']), slices, 0);
    f.player.update(f.sequence(['c']), slices, 0);
    await f.time(450); expect(f.state().position?.sliceId).toBe('c');
    f.player.stop(); expect(f.state().playing).toBe(false); expect(f.nodes.every(n => n.stopped)).toBe(true);
    f.player.dispose();
  });
});
