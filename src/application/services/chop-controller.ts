import { appendEdit, emptyHistory, sameEditState, validateHistory, type ChopAction, type ChopEditState, type ChopHistory } from '../../domain/chop-history';
import type { MemoryMonitor } from '../interfaces/memory-monitor';
import type { ChopWorkspace } from '../../domain/workspace';
import type { HostMemorySnapshot } from '../../domain/host-memory';
import type { AudioLoader, AudioLoadProgress } from '../interfaces/audio-loader';
import { audioMemoryEstimate, audioPcmBudget, type AudioMemoryEstimate, type AudioLoadRequest } from '../../domain/audio-loading';
import type { AudioSlicer } from '../interfaces/audio-slicer';
import type { SampleSequencer } from '../interfaces/sample-sequencer';
import { compileSequence, fitPlaybackLength, validateSampleAudio, validateSlice, type BeatFitMode, type AudioSlice, type SampleAudio, type SampleSequence, type SequenceState, type SliceSettings, type SampleModifications } from '../../domain/samples';

/** Model: current workspace data. Source PCM is immutable after loading. */
export interface ChopState {
  history: ChopHistory;
  hostMemory: HostMemorySnapshot | null; memoryError: string | null;
  memoryBudgetBytes: number;
  audio: SampleAudio | null; slices: AudioSlice[]; sequence: SampleSequence;
  selectedId: string | null; loading: boolean; loadProgress: AudioLoadProgress | null; error: string | null; transport: SequenceState;
}
/** Service: coordinates imports, nondestructive slicing, edits and playback through contracts. */
export class ChopController {
  private state: ChopState = { history: emptyHistory(null), hostMemory: null, memoryError: null, memoryBudgetBytes: 128 * 1024 * 1024, audio: null, slices: [], sequence: { steps: [], stepSeconds: .25 }, selectedId: null, loading: false, loadProgress: null, error: null, transport: { playing: false, step: null, pending: false } };
  private listeners = new Set<() => void>();
  private revision = 0;
  private loadAbort: AbortController | null = null;
  private unsubscribe: (() => void) | null = null;
  constructor(private readonly slicer: AudioSlicer, private readonly randomSlicer: AudioSlicer, private readonly loader: AudioLoader, private readonly sequencer: SampleSequencer, private readonly createSampleId: () => string, readonly memoryEstimate: AudioMemoryEstimate = audioMemoryEstimate(), private readonly memoryMonitor?: MemoryMonitor, readonly helperIsLocal = false) {
    this.state.memoryBudgetBytes = memoryEstimate.recommendedPcmBytes;
  }
  snapshot = (): ChopState => this.state;
  restore(saved: ChopWorkspace, audio: SampleAudio | null): void {
    // Assign old unnamed entities once, consistently across current state and undo snapshots.
    saved = structuredClone(saved);
    const names = new Map<string, string>();
    const remember = (slices: AudioSlice[]) => { for (const slice of slices) if (!names.has(slice.id)) names.set(slice.id, slice.name ?? `Sample ${names.size + 1}`); };
    for (const entry of saved.history?.entries ?? []) { remember(entry.before.slices); remember(entry.after.slices); }
    remember(saved.slices);
    const migrate = (value: unknown): void => {
      if (!value || typeof value !== 'object') return;
      const object = value as Record<string, unknown>;
      if (typeof object.id === 'string' && typeof object.startFrame === 'number' && typeof object.endFrame === 'number' && object.name === undefined) object.name = names.get(object.id) ?? `Sample ${names.size + 1}`;
      for (const child of Object.values(object)) migrate(child);
    };
    migrate(saved);
    if (saved.audioId !== (audio?.id ?? null)) throw new Error('Saved samples do not match their source audio.');
    audioPcmBudget(saved.memoryBudgetBytes);
    if (new Set(saved.slices.map(slice => slice.id)).size !== saved.slices.length) throw new Error('Saved sample IDs are duplicated.');
    if (saved.selectedId && !saved.slices.some(slice => slice.id === saved.selectedId)) throw new Error('The selected saved sample is missing.');
    if (audio) {
      validateSampleAudio(audio); saved.slices.forEach(slice => validateSlice(audio, slice));
      if (saved.sequence.steps.length) compileSequence(audio, saved.slices, saved.sequence);
      this.sequencer.load(audio);
    } else if (saved.slices.length || saved.sequence.steps.length) throw new Error('Saved sample audio is missing.');
    const history = saved.history ?? emptyHistory(audio?.id ?? null);
    validateHistory(history, audio, { slices: saved.slices, sequence: saved.sequence });
    this.set({ history, audio, slices: saved.slices, sequence: saved.sequence, selectedId: saved.selectedId, memoryBudgetBytes: saved.memoryBudgetBytes });
  }
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    this.unsubscribe ??= this.sequencer.subscribe(transport => this.set({ transport }));
    return () => { this.listeners.delete(listener); };
  };
  private set(update: Partial<ChopState>): void { this.state = { ...this.state, ...update }; for (const listener of this.listeners) listener(); }
  private editState(): ChopEditState { return { slices: this.state.slices, sequence: this.state.sequence }; }
  private change(action: ChopAction, update: Partial<ChopState>): void {
    if (this.state.history.pending && (!('sampleId' in action) || !('sampleId' in this.state.history.pending.action) || action.type !== this.state.history.pending.action.type || action.sampleId !== this.state.history.pending.action.sampleId)) this.endEdit();
    const before = this.editState(), after = { slices: update.slices ?? before.slices, sequence: update.sequence ?? before.sequence };
    if (sameEditState(before, after)) return;
    const history = this.state.loading || this.state.history.pending ? this.state.history : appendEdit(this.state.history, action, before, after);
    this.set({ ...update, history });
  }
  beginEdit(sampleId: string, type: 'trim-sample' | 'modify-sample' = 'trim-sample'): void {
    if (this.state.loading) return;
    if (this.state.history.pending) {
      if (this.state.history.pending.action.type === type && this.state.history.pending.action.sampleId === sampleId) return;
      this.endEdit();
    }
    this.set({ history: { ...this.state.history, pending: { action: { type, sampleId }, before: this.editState() } } });
  }
  endEdit(cancel = false): void {
    const pending = this.state.history.pending; if (!pending) return;
    if (cancel) {
      this.restoreEdit(pending.before, { ...this.state.history, pending: null });
    } else this.set({ history: appendEdit(this.state.history, pending.action, pending.before, this.editState()) });
  }
  private restoreEdit(target: ChopEditState, history: ChopHistory): void {
    if (!this.state.audio) return;
    target.slices.forEach(slice => validateSlice(this.state.audio!, slice));
    if (target.sequence.steps.length) compileSequence(this.state.audio, target.slices, target.sequence);
    if (!this.state.transport.playing || !target.sequence.steps.length) this.sequencer.stop();
    if (target.sequence.steps.length) this.sequencer.update(target.sequence, target.slices);
    const selectedId = target.slices.some(s => s.id === this.state.selectedId) ? this.state.selectedId : target.slices[0]?.id ?? null;
    this.set({ ...target, history, selectedId, error: null });
  }
  undo(): void {
    if (this.state.loading) return;
    try {
      this.endEdit();
      const history = this.state.history, entry = history.entries[history.cursor - 1]; if (!entry) return;
      if (!sameEditState(this.editState(), entry.after)) throw new Error('Undo state mismatch.');
      this.restoreEdit(entry.before, { ...history, cursor: history.cursor - 1 });
    } catch (error) { this.failure(error); }
  }
  redo(): void {
    if (this.state.loading) return;
    try {
      this.endEdit();
      const history = this.state.history, entry = history.entries[history.cursor]; if (!entry) return;
      if (!sameEditState(this.editState(), entry.before)) throw new Error('Redo state mismatch.');
      this.restoreEdit(entry.after, { ...history, cursor: history.cursor + 1 });
    } catch (error) { this.failure(error); }
  }
  private failure(error: unknown): void { this.set({ error: error instanceof Error ? error.message : 'Could not process audio.' }); }
  async loadAudio(request: AudioLoadRequest): Promise<void> {
    this.loadAbort?.abort(); const abort = new AbortController(); this.loadAbort = abort;
    const revision = ++this.revision; this.sequencer.stop(); this.set({ loading: true, loadProgress: request.kind === 'url' ? { phase: 'preparing', cloud: !!request.cloud } : null, error: null });
    try {
      const audio = await this.loader.load({ ...request, maxPcmBytes: this.state.memoryBudgetBytes }, abort.signal, loadProgress => {
        if (revision === this.revision && !abort.signal.aborted && this.state.loading) this.set({ loadProgress });
      }); if (revision !== this.revision) return;
      this.sequencer.load(audio); this.set({ history: emptyHistory(audio.id), audio, slices: [], sequence: { steps: [], stepSeconds: .25 }, selectedId: null });
      this.slice({ startSeconds: 0, endSeconds: Math.min(1.25, audio.channels[0]!.length / audio.sampleRateHz), lengthSeconds: .25 });
    } catch (error) { if (revision === this.revision) this.failure(error); }
    finally { if (revision === this.revision) this.set({ loading: false, loadProgress: null }); }
  }
  async refreshMemory(signal: AbortSignal): Promise<void> {
    if (!this.memoryMonitor) return;
    try { const hostMemory = await this.memoryMonitor.read(signal); if (!signal.aborted) this.set({ hostMemory, memoryError: null }); }
    catch (error) { if (!signal.aborted) this.set({ hostMemory: null, memoryError: error instanceof Error ? error.message : 'Memory monitor unavailable.' }); }
  }
  setMemoryBudget(bytes: number): void { if (this.state.loading) return; try { this.set({ memoryBudgetBytes: audioPcmBudget(bytes), error: null }); } catch (error) { this.failure(error); } }
  cancelLoad(): void { ++this.revision; this.loadAbort?.abort(); this.set({ loading: false, loadProgress: null, error: null }); }
  slice(settings: SliceSettings): void {
    if (!this.state.audio) return;
    try {
      const slices = this.slicer.slice(this.state.audio, settings).map((slice, index) => ({ ...slice, name: `Sample ${index + 1}` }));
      this.sequencer.stop(); this.change({ type: 'replace-samples', samples: slices }, { slices, selectedId: slices[0]?.id ?? null, sequence: { steps: slices.slice(0, 16).map(slice => slice.id), stepSeconds: settings.lengthSeconds }, error: null });
    } catch (error) { this.failure(error); }
  }
  randomSample(settings: SliceSettings): void { this.pickSample(settings, false); }
  addSample(settings: SliceSettings): void { this.pickSample(settings, true); }
  private pickSample(settings: SliceSettings, add: boolean): void {
    const audio = this.state.audio; if (!audio) return;
    try {
      if (!add && !this.state.slices.some(slice => slice.id === this.state.selectedId)) throw new Error('Select a sample to randomize.');
      if (add && this.state.slices.length >= 128) throw new Error('At most 128 slices. Slice a new region to start a fresh set.');
      const result = this.randomSlicer.slice(audio, settings);
      if (result.length !== 1) throw new Error('Random sampling must produce one slice.');
      const all = [...this.state.slices, ...this.state.history.entries.flatMap(entry => [...entry.before.slices, ...entry.after.slices])];
      const number = Math.max(0, ...all.map(slice => Number(/^Sample (\d+)$/.exec(slice.name ?? '')?.[1] ?? 0))) + 1;
      const sample = { ...(!add ? this.state.slices.find(slice => slice.id === this.state.selectedId) : {}), ...result[0]!, name: add ? `Sample ${number}` : this.state.slices.find(slice => slice.id === this.state.selectedId)?.name, id: add ? result[0]!.id : this.state.selectedId! }; validateSlice(audio, sample);
      if (add && this.state.slices.some(slice => slice.id === sample.id)) throw new Error('The new sample needs a unique ID.');
      const slices = add ? [...this.state.slices, sample] : this.state.slices.map(slice => slice.id === sample.id ? sample : slice);
      if (this.state.sequence.steps.length) this.sequencer.update(this.state.sequence, slices);
      this.change(add ? { type: 'add-sample', sample, index: slices.length - 1 } : { type: 'randomize-sample', sampleId: sample.id }, { slices, selectedId: sample.id, error: null });
    } catch (error) { this.failure(error); }
  }
  select(id: string): void { if (id !== this.state.selectedId) this.endEdit(); this.set({ selectedId: id }); }
  moveSample(id: string, direction: -1 | 1): void {
    this.reorderSample(id, this.state.slices.findIndex(slice => slice.id === id) + direction);
  }
  reorderSample(id: string, target: number): void {
    const index = this.state.slices.findIndex(slice => slice.id === id);
    if (index < 0 || !Number.isInteger(target) || target < 0 || target >= this.state.slices.length) return;
    const slices = [...this.state.slices];
    slices.splice(target, 0, slices.splice(index, 1)[0]!);
    this.change({ type: 'move-sample', sampleId: id, from: index, to: target }, { slices });
  }
  removeSample(id: string): void {
    const slices = this.state.slices.filter(slice => slice.id !== id);
    if (slices.length === this.state.slices.length) return;
    const sequence = { ...this.state.sequence, steps: this.state.sequence.steps.filter(step => step !== id) };
    try {
      this.sequencer.stop();
      if (sequence.steps.length) this.sequencer.update(sequence, slices);
      this.change({ type: 'delete-sample', sample: this.state.slices.find(s => s.id === id)!, index: this.state.slices.findIndex(s => s.id === id) }, { slices, sequence, selectedId: this.state.selectedId === id ? slices[0]?.id ?? null : this.state.selectedId, error: null });
    } catch (error) { this.failure(error); }
  }
  async audition(id: string, repeat = false): Promise<void> {
    const slice = this.state.slices.find(slice => slice.id === id); if (!slice) return;
    this.select(id); try { await this.sequencer.audition(slice, repeat); } catch (error) { this.failure(error); }
  }
  duplicateSample(id: string): string | null {
    if (this.state.loading || this.state.slices.length >= 128) return null;
    const index = this.state.slices.findIndex(slice => slice.id === id), source = this.state.slices[index];
    if (!source) return null;
    this.endEdit();
    const base = (source.name ?? 'Sample').slice(0, 65);
    const names = new Set(this.state.slices.map(slice => slice.name));
    let name = `${base} copy`, suffix = 2;
    while (names.has(name)) name = `${base} copy ${suffix++}`;
    const sample = { ...source, ...(source.modifications ? { modifications: { ...source.modifications } } : {}), id: this.createSampleId(), name };
    const slices = [...this.state.slices]; slices.splice(index + 1, 0, sample);
    this.change({ type: 'duplicate-sample', sourceId: id, sample, index: index + 1 }, { slices, selectedId: sample.id, error: null });
    return sample.id;
  }
  repeatLoopEntry(index: number): void {
    const sequence = this.state.sequence;
    if (this.state.loading || sequence.steps.length >= 64 || !Number.isInteger(index) || index < 0 || index >= sequence.steps.length) return;
    const sampleId = sequence.steps[index]!;
    const steps = [...sequence.steps]; steps.splice(index + 1, 0, sampleId);
    this.sequence({ ...sequence, steps }, { type: 'repeat-loop-entry', index, sampleId });
  }
  fitSampleBeats(id: string, beats: number, bpm: number, mode: BeatFitMode): void {
    const audio = this.state.audio, slice = this.state.slices.find(s => s.id === id);
    if (!audio || !slice || !Number.isFinite(bpm) || bpm <= 0 || this.state.loading) return;
    try {
      const fitted = fitPlaybackLength(slice, audio.channels[0]!.length, beats * 60 / bpm * audio.sampleRateHz, mode);
      if (mode === 'stretch') this.modifySample(id, fitted.modifications!);
      else this.editSlice(id, fitted.startFrame / audio.sampleRateHz, fitted.endFrame / audio.sampleRateHz);
    } catch (error) { this.failure(error); }
  }
  renameSample(id: string, value: string): void {
    const name = value.trim();
    if (!name || name.length > 80 || !this.state.slices.some(s => s.id === id)) return;
    this.change({ type: 'rename-sample', sampleId: id, name }, { slices: this.state.slices.map(slice => slice.id === id ? { ...slice, name } : slice), error: null });
  }
  releaseAudition(): void { this.sequencer.releaseAudition(); }
  modifySample(id: string, modifications: SampleModifications): void {
    const audio = this.state.audio, sample = this.state.slices.find(s => s.id === id);
    if (!audio || !sample) return;
    try {
      const edited = { ...sample, modifications: { ...modifications } }; validateSlice(audio, edited);
      const slices = this.state.slices.map(s => s.id === id ? edited : s);
      if (this.state.sequence.steps.length) this.sequencer.update(this.state.sequence, slices);
      this.change({ type: 'modify-sample', sampleId: id }, { slices, error: null });
    } catch (error) { this.failure(error); }
  }
  editSlice(id: string, startSeconds: number, endSeconds: number): void {
    const audio = this.state.audio; if (!audio || !this.state.slices.some(s => s.id === id)) return;
    try {
      const edited = { ...this.state.slices.find(slice => slice.id === id)!, id, startFrame: Math.round(startSeconds * audio.sampleRateHz), endFrame: Math.round(endSeconds * audio.sampleRateHz) };
      validateSlice(audio, edited);
      const slices = this.state.slices.map(slice => slice.id === id ? edited : slice);
      if (this.state.sequence.steps.length) this.sequencer.update(this.state.sequence, slices);
      this.change({ type: 'trim-sample', sampleId: id }, { slices, error: null });
    } catch (error) { this.failure(error); }
  }
  sequence(sequence: SampleSequence, action: ChopAction = { type: 'replace-loop', sequence }): void {
    try {
      if (!Number.isFinite(sequence.stepSeconds) || sequence.stepSeconds < .03 || sequence.stepSeconds > 4 || sequence.steps.length > 64) throw new Error('Use up to 64 steps, each 30 ms to 4 seconds.');
      if (!sequence.steps.length) this.sequencer.stop();
      else this.sequencer.update(sequence, this.state.slices, action.type === 'remove-loop-entry' ? action.index : undefined);
      this.change(action, { sequence: { ...sequence, steps: [...sequence.steps] }, error: null });
    } catch (error) { this.failure(error); }
  }
  async play(): Promise<void> { try { this.set({ error: null }); await this.sequencer.play(this.state.sequence, this.state.slices); } catch (error) { this.failure(error); } }
  stop(): void { this.sequencer.stop(); }
  previewSample = (slice: AudioSlice) => this.sequencer.preview(slice);
  exportWav(): Uint8Array<ArrayBuffer> | null { try { return this.sequencer.renderWav(this.state.sequence, this.state.slices); } catch (error) { this.failure(error); return null; } }
  dispose(): void { ++this.revision; this.loadAbort?.abort(); this.unsubscribe?.(); this.unsubscribe = null; this.sequencer.dispose(); this.listeners.clear(); }
}
