import type { SampleProcessor } from '../../application/interfaces/sample-processor';
import type { SampleSequencer } from '../../application/interfaces/sample-sequencer';
import { compileSequence, isModified, playbackFrames, sourceRate, sliceFadeFrames, validateSampleAudio, validateSlice, type AudioSlice, type SampleAudio, type SampleSequence, type SequenceState, type SampleWaveformPreview } from '../../domain/samples';

type Plan = ReturnType<typeof compileSequence>;
/** Adapter: bounded Web Audio scheduling and PCM WAV rendering share one step plan.
 * Owns its sources, never the borrowed audio context. No transcription dependencies.
 */
export class BrowserSampleSequencer implements SampleSequencer {
  private audio: SampleAudio | null = null;
  private buffer: AudioBuffer | null = null;
  private sources = new Set<AudioBufferSourceNode>();
  private gains = new Set<GainNode>();
  private listeners = new Set<(state: SequenceState) => void>();
  private state: SequenceState = { playing: false, step: null, pending: false };
  private timer: ReturnType<typeof setInterval> | null = null;
  private cursorTimer: ReturnType<typeof setInterval> | null = null;
  private revision = 0;
  private pending: Plan | null = null;
  private applyPlan: ((plan: Plan, removedIndex?: number) => void) | null = null;
  private starting = false;
  private heldAudition: { released: boolean; release?: () => void } | null = null;
  private processed = new Map<string, { channels: Float32Array[]; buffer: AudioBuffer }>();
  constructor(private readonly getContext: () => AudioContext, private readonly processor: SampleProcessor) {}
  private material(slice: AudioSlice): { buffer: AudioBuffer; offset: number; channels: Float32Array[] } {
    if (!isModified(slice)) return { buffer: this.buffer!, offset: slice.startFrame, channels: this.audio!.channels };
    const key = JSON.stringify([slice.startFrame, slice.endFrame, slice.modifications]);
    let value = this.processed.get(key);
    if (!value) {
      const channels = this.processor.process(this.audio!, slice);
      const buffer = this.getContext().createBuffer(channels.length, channels[0]!.length, this.audio!.sampleRateHz);
      channels.forEach((channel, i) => buffer.copyToChannel(channel as Float32Array<ArrayBuffer>, i));
      value = { channels, buffer };
      // Bound retained PCM plus Web Audio copies; already-playing nodes own their buffer.
      const bytes = (v: typeof value) => v!.channels.length * v!.channels[0]!.byteLength * 2;
      let size = [...this.processed.values()].reduce((sum, v) => sum + bytes(v), 0);
      while (this.processed.size && size + bytes(value) > 64 * 1024 * 1024) {
        const oldest = this.processed.keys().next().value!; size -= bytes(this.processed.get(oldest)); this.processed.delete(oldest);
      }
      if (bytes(value) <= 64 * 1024 * 1024) this.processed.set(key, value);
    }
    return { ...value, offset: 0 };
  }

  load(audio: SampleAudio): void {
    validateSampleAudio(audio); this.stop(); this.processed.clear();
    const context = this.getContext(), buffer = context.createBuffer(audio.channels.length, audio.channels[0]!.length, audio.sampleRateHz);
    audio.channels.forEach((channel, i) => buffer.copyToChannel(channel as Float32Array<ArrayBuffer>, i));
    this.audio = audio; this.buffer = buffer;
  }
  subscribe(listener: (state: SequenceState) => void): () => void { this.listeners.add(listener); listener(this.state); return () => { this.listeners.delete(listener); }; }
  private emit(state: SequenceState): void { this.state = state; for (const listener of this.listeners) listener(state); }
  private plan(sequence: SampleSequence, slices: readonly AudioSlice[]): Plan {
    if (!this.audio) throw new Error('Load audio first.');
    // Copy boundary values: future UI edits cannot mutate scheduled material.
    return compileSequence(this.audio, slices.map(slice => ({ ...slice, ...(slice.modifications ? { modifications: { ...slice.modifications } } : {}) })), sequence);
  }
  async audition(slice: AudioSlice, repeat = false): Promise<void> {
    if (!this.audio) return;
    validateSlice(this.audio, slice); this.stop(); const revision = this.revision;
    const held = repeat ? { released: false } as { released: boolean; release?: () => void } : null;
    this.heldAudition = held;
    const material = this.material(slice);
    const context = this.getContext(); await context.resume();
    if (revision !== this.revision) return;
    const clearCursor = () => { if (revision === this.revision) { if (this.cursorTimer) clearInterval(this.cursorTimer); this.cursorTimer = null; this.emit({ ...this.state, position: null }); } };
    const atCursor = context.currentTime, frames = playbackFrames(slice);
    const updateCursor = () => this.emit({ ...this.state, position: { sliceId: slice.id, sourceFrame: slice.startFrame + (Math.max(0, context.currentTime - atCursor) * this.audio!.sampleRateHz * sourceRate(slice)) % (slice.endFrame - slice.startFrame) } });
    updateCursor(); this.cursorTimer = setInterval(updateCursor, 33);
    if (!held || held.released) { this.schedule(slice, frames, context.currentTime, clearCursor); return; }
    const rate = this.audio.sampleRateHz, at = context.currentTime, duration = frames / rate;
    const source = context.createBufferSource(), gain = context.createGain();
    source.buffer = material.buffer; source.loop = true; source.loopStart = material.offset / rate; source.loopEnd = (material.offset + frames) / rate;
    source.connect(gain); gain.connect(context.destination);
    const fade = sliceFadeFrames(frames, rate) / rate;
    gain.gain.setValueAtTime(0, at); gain.gain.linearRampToValueAtTime(1, at + fade);
    this.sources.add(source); this.gains.add(gain);
    source.onended = () => { source.disconnect(); gain.disconnect(); this.sources.delete(source); this.gains.delete(gain); if (this.heldAudition === held) this.heldAudition = null; clearCursor(); };
    held.release = () => {
      const end = Math.max(at + duration, context.currentTime + fade);
      gain.gain.setValueAtTime(1, end - fade); gain.gain.linearRampToValueAtTime(0, end); source.stop(end);
    };
    source.start(at, material.offset / rate);
  }
  releaseAudition(): void {
    const held = this.heldAudition;
    if (!held || held.released) return;
    held.released = true; held.release?.();
  }
  async play(sequence: SampleSequence, slices: readonly AudioSlice[]): Promise<void> {
    let plan = this.plan(sequence, slices);
    for (const step of plan.steps) if (step.slice) this.material(step.slice);
    this.stop(); const revision = this.revision; this.starting = true;
    const context = this.getContext();
    try { await context.resume(); } catch (error) { if (revision === this.revision) this.stop(); throw error; }
    if (revision !== this.revision) return;
    this.starting = false; if (this.pending) { plan = this.pending; this.pending = null; }
    let next = context.currentTime + .03, index = 0;
    type QueuedStep = { at: number; end: number; step: number | null; slice: AudioSlice | null; cancel?: () => void };
    const queued: QueuedStep[] = [];
    let active: QueuedStep | undefined;
    this.emit({ playing: true, step: null, pending: false });
    const consume = () => {
      while (queued.length && queued[0]!.at <= context.currentTime) active = queued.shift()!;
      if (active && active.end <= context.currentTime) active = undefined;
    };
    const emitPosition = () => {
      const position = active?.slice ? { sliceId: active.slice.id, sourceFrame: Math.min(active.slice.endFrame, active.slice.startFrame + Math.max(0, context.currentTime - active.at) * this.audio!.sampleRateHz * sourceRate(active.slice)) } : null;
      this.emit({ playing: true, step: active?.step ?? null, pending: false, position });
    };
    const tick = () => {
      if (revision !== this.revision) return;
      // Background throttling skips missed sound rather than replaying a backlog.
      if (next < context.currentTime - .1) {
        queued.splice(0).forEach(step => step.cancel?.());
        active = undefined; next = context.currentTime + .02; index = 0;
      }
      while (next < context.currentTime + .12) {
        const step = plan.steps[index]!;
        const end = next + step.durationFrames / this.audio!.sampleRateHz;
        const cancel = step.slice ? this.schedule(step.slice, step.frameCount, next) : undefined;
        queued.push({ at: next, end, step: index, slice: step.slice, cancel });
        next = end; index = (index + 1) % plan.steps.length;
      }
      consume(); emitPosition();
    };
    this.applyPlan = (replacement, removedIndex) => {
      consume();
      // Cancel everything scheduled but not yet sounding, even inside the lookahead window.
      // Retain the current sound through its existing boundary so an edit never clicks or
      // restarts an unrelated shot. A removed sounding occurrence no longer highlights a pad.
      const oldNext = queued[0]?.step ?? index;
      const oldStart = queued[0]?.at ?? next;
      queued.splice(0).forEach(step => step.cancel?.());
      const length = replacement.steps.length;
      const oldIds = plan.steps.map(step => step.slice?.id ?? null);
      const newIds = replacement.steps.map(step => step.slice?.id ?? null);
      const exactRemoval = removedIndex !== undefined && oldIds.length === length + 1
        && oldIds.filter((_, i) => i !== removedIndex).every((id, i) => id === newIds[i]);
      const map = (old: number): number | null => {
        if (exactRemoval) return old === removedIndex ? null : old - (old > removedIndex! ? 1 : 0);
        // Match the occurrence by ordinal, not simply by sample ID (repeats share IDs).
        const id = oldIds[old];
        const ordinal = oldIds.slice(0, old + 1).filter(value => value === id).length;
        const matches = newIds.flatMap((value, i) => value === id ? [i] : []);
        return matches[ordinal - 1] ?? null;
      };
      const priorActive = active?.step ?? null;
      if (active) active.step = priorActive === null ? null : map(priorActive);
      if (active?.step != null) index = (active.step + 1) % length;
      else if (exactRemoval && priorActive === removedIndex) index = removedIndex! % length;
      else index = (map(oldNext) ?? Math.min(oldNext, length)) % length;
      plan = replacement;
      next = Math.max(context.currentTime + .005, active?.end ?? oldStart);
      tick();
    };
    tick(); this.timer = setInterval(tick, 25);
  }
  update(sequence: SampleSequence, slices: readonly AudioSlice[], removedIndex?: number): void {
    const plan = this.plan(sequence, slices);
    if (this.state.playing || this.starting) {
      for (const step of plan.steps) if (step.slice) this.material(step.slice);
      if (this.applyPlan) this.applyPlan(plan, removedIndex);
      else { this.pending = plan; this.emit({ ...this.state, pending: true }); }
    }
  }
  stop(): void {
    this.heldAudition = null;
    if (this.cursorTimer) clearInterval(this.cursorTimer); this.cursorTimer = null;
    ++this.revision; if (this.timer) clearInterval(this.timer); this.timer = null; this.pending = null; this.applyPlan = null; this.starting = false;
    for (const source of this.sources) { source.onended = null; try { source.stop(); } catch { /* Already ended. */ } source.disconnect(); }
    for (const gain of this.gains) gain.disconnect();
    this.sources.clear(); this.gains.clear(); this.emit({ playing: false, step: null, pending: false });
  }
  private schedule(slice: AudioSlice, frames: number, at: number, onEnded?: () => void): () => void {
    const context = this.getContext(), rate = this.audio!.sampleRateHz;
    const material = this.material(slice);
    const source = context.createBufferSource(), gain = context.createGain(); source.buffer = material.buffer;
    source.connect(gain); gain.connect(context.destination);
    const fade = sliceFadeFrames(frames, rate) / rate, duration = frames / rate;
    gain.gain.setValueAtTime(0, at); gain.gain.linearRampToValueAtTime(1, at + fade);
    gain.gain.setValueAtTime(1, at + Math.max(fade, duration - fade)); gain.gain.linearRampToValueAtTime(0, at + duration);
    this.sources.add(source); this.gains.add(gain);
    source.onended = () => { source.disconnect(); gain.disconnect(); this.sources.delete(source); this.gains.delete(gain); onEnded?.(); };
    source.start(at, material.offset / rate, duration);
    return () => {
      source.onended = null;
      try { source.stop(); } catch { /* Already ended. */ }
      source.disconnect(); gain.disconnect(); this.sources.delete(source); this.gains.delete(gain);
    };
  }
  preview(slice: AudioSlice): SampleWaveformPreview {
    if (!this.audio) throw new Error('Load audio first.');
    validateSlice(this.audio, slice);
    const material = this.material(slice), frames = playbackFrames(slice), sourceFrames = slice.endFrame - slice.startFrame;
    const peaks = (channels: Float32Array[], offset: number, length: number): number[] => Array.from({ length: 320 }, (_, bin) => {
      const low = Math.floor(bin * length / 320), high = Math.min(length, Math.max(low + 1, Math.floor((bin + 1) * length / 320)));
      let peak = 0;
      for (const channel of channels) for (let i = low; i < high; i++) peak = Math.max(peak, Math.abs(channel[offset + i]!));
      return Math.min(1, peak);
    });
    return { sourceSeconds: sourceFrames / this.audio.sampleRateHz, outputSeconds: frames / this.audio.sampleRateHz,
      sourcePeaks: peaks(this.audio.channels, slice.startFrame, sourceFrames), outputPeaks: peaks(material.channels, material.offset, frames) };
  }
  renderWav(sequence: SampleSequence, slices: readonly AudioSlice[]): Uint8Array<ArrayBuffer> {
    const plan = this.plan(sequence, slices), audio = this.audio!, channels = audio.channels.length;
    const dataSize = plan.length * channels * 2;
    if (dataSize > 64 * 1024 * 1024) throw new Error('Shorten the sequence to export a WAV smaller than 64 MB.');
    const bytes = new Uint8Array(44 + dataSize), view = new DataView(bytes.buffer);
    const text = (at: number, value: string) => [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
    text(0, 'RIFF'); view.setUint32(4, 36 + dataSize, true); text(8, 'WAVE'); text(12, 'fmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channels, true);
    view.setUint32(24, audio.sampleRateHz, true); view.setUint32(28, audio.sampleRateHz * channels * 2, true);
    view.setUint16(32, channels * 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, dataSize, true);
    for (const step of plan.steps) {
      if (!step.slice) continue;
      const material = this.material(step.slice);
      const fade = sliceFadeFrames(step.frameCount, audio.sampleRateHz);
      for (let frame = 0; frame < step.frameCount; frame++) {
        const level = fade ? Math.min(1, frame / fade, (step.frameCount - frame) / fade) : 1;
        for (let c = 0; c < channels; c++) {
          const sample = material.channels[c]![material.offset + frame]! * level;
          const bounded = Number.isFinite(sample) ? Math.max(-1, Math.min(1, sample)) : 0;
          view.setInt16(44 + ((step.outputFrame + frame) * channels + c) * 2, Math.round(bounded * (bounded < 0 ? 32768 : 32767)), true);
        }
      }
    }
    return bytes;
  }
  dispose(): void { this.stop(); this.listeners.clear(); this.audio = null; this.buffer = null; this.processed.clear(); }
}
