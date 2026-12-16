import type { AnalysisRun, AnalysisState, TranscriptionUpdate } from '../../domain/analysis';
import { copyCaptureEvent, type AudioGap, type CaptureEvent } from '../../domain/audio';
import type { NoteEvent } from '../../domain/timeline';
import type { AudioLibrary } from '../interfaces/audio-library';
import type { AudioSource } from '../interfaces/audio-source';
import type { Transcriber } from '../interfaces/transcriber';

type RunWork = {
  state: AnalysisRun;
  engine: Transcriber;
  abort: AbortController;
  queue: CaptureEvent[];
  skipped: AudioGap | null;
  closed: boolean;
  wake: (() => void) | null;
  task: Promise<void>;
};

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function interrupted(): Error {
  return new Error('Analysis canceled');
}

/** Release callers even if a canceled adapter has a late result. */
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    void promise.catch(() => {});
    return Promise.reject(interrupted());
  }
  return new Promise((resolve, reject) => {
    const abort = () => reject(interrupted());
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

function validNote(note: NoteEvent): boolean {
  return Boolean(note.id) && Number.isInteger(note.midiPitch) && note.midiPitch >= 0
    && note.midiPitch <= 127 && Number.isFinite(note.startSeconds) && note.startSeconds >= 0
    && (note.endSeconds === null || (Number.isFinite(note.endSeconds) && note.endSeconds >= note.startSeconds))
    && (note.frequencyHz === undefined || (Number.isFinite(note.frequencyHz) && note.frequencyHz > 0))
    && (note.confidence === undefined || Number.isFinite(note.confidence))
    && (note.status === 'provisional' || (note.status === 'final' && note.endSeconds !== null));
}

/** Service: coordinates AudioSource, AudioLibrary, and independent run-scoped Transcribers.
 * Owns lifecycle/queues/results, never device APIs or vendor objects. Snapshot models are copies.
 */
export class AnalysisController {
  private state: AnalysisState = {
    status: 'idle', recordingId: null, frameCount: 0, capturedFrames: 0,
    gapFrames: 0, sampleRateHz: 0, runs: [],
  };
  private readonly listeners = new Set<(state: AnalysisState) => void>();
  private readonly capacity: number;
  private readonly queueSeconds: number;
  private lastCaptureNotificationFrame = 0;
  private sourceAbort = new AbortController();
  private runs: RunWork[] = [];
  private restoredRuns: readonly AnalysisRun[] = [];
  private captureTask: Promise<void> | null = null;
  private startingTask: Promise<void> | null = null;
  private reanalysisTask: Promise<void> | null = null;
  private selectionRevision = 0;
  private source: AudioSource;

  constructor(private readonly dependencies: {
    source: AudioSource;
    library: AudioLibrary;
    queueCapacity?: number;
    queueSeconds?: number;
    createId: () => string;
  }) {
    this.source = dependencies.source;
    this.capacity = dependencies.queueCapacity ?? 128;
    this.queueSeconds = dependencies.queueSeconds ?? 3;
    if (!Number.isFinite(this.queueSeconds) || this.queueSeconds <= 0) throw new Error('Queue duration must be positive');
    if (!Number.isInteger(this.capacity) || this.capacity < 1) throw new Error('Queue capacity must be positive');
  }

  snapshot(): AnalysisState {
    return { ...this.state, runs: [...this.restoredRuns, ...this.runs.map(({ state }) => state)].map(state => ({
      ...state, info: { ...state.info }, settings: { ...state.settings }, notes: state.notes.map(note => ({ ...note })),
    })) };
  }

  /** Restore durable results without restarting a microphone, worker or playback. */
  restore(saved: AnalysisState): void {
    if (this.captureTask || this.startingTask || this.runs.length) throw new Error('Restore analysis before starting work.');
    if (!Array.isArray(saved.runs) || saved.runs.some(run => !Array.isArray(run.notes) || run.notes.some((note: NoteEvent) => !validNote(note)))) throw new Error('Saved notes are invalid. The saved workspace has been kept.');
    this.state = { ...saved, status: saved.recordingId ? 'stopped' : 'idle' };
    this.restoredRuns = saved.runs.map(run => ({ ...run, status: ['running', 'initializing'].includes(run.status) ? 'canceled' : run.status }));
  }

  subscribe(listener: (state: AnalysisState) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot());
    return () => { this.listeners.delete(listener); };
  }

  start(options: { transcribers?: readonly Transcriber[]; source?: AudioSource } = {}): Promise<void> {
    if (['starting', 'listening', 'stopping', 'analyzing'].includes(this.state.status)) {
      return Promise.reject(new Error('Capture is already active'));
    }
    if (new Set(options.transcribers ?? []).size !== (options.transcribers ?? []).length) {
      return Promise.reject(new Error('Each run requires its own transcriber instance'));
    }
    if (options.transcribers?.some(engine => !engine.capabilities.execution.some(mode => mode === 'live' || mode === 'buffered'))) {
      return Promise.reject(new Error('This engine supports saved recordings only'));
    }
    this.selectionRevision++;
    this.source = options.source ?? this.dependencies.source;
    this.sourceAbort = new AbortController();
    this.runs = [];
    this.restoredRuns = [];
    this.captureTask = null;
    this.lastCaptureNotificationFrame = 0;
    this.state = {
      status: 'starting', recordingId: this.dependencies.createId(), frameCount: 0,
      capturedFrames: 0, gapFrames: 0, sampleRateHz: 0, runs: [],
    };
    this.emit();
    this.startingTask = this.begin(options.transcribers ?? []);
    return this.startingTask;
  }

  /** Preserve a finite source first, then analyze without dropping its unpaced events. */
  async importAudio(source: AudioSource, engine: Transcriber): Promise<void> {
    try {
      await this.start({ source });
      await this.captureTask;
      if (this.state.status === 'stopped') await this.selectEngine(engine);
      else await engine.dispose();
    } catch (error) { await engine.dispose(); throw error; }
  }

  listRecordings() { return this.dependencies.library.list(); }

  /** Service operation: one engine selection for live and saved input.
   * Live switches replay the committed prefix, then consume the continuing capture queue.
   * Rapid saved selections cancel obsolete work; only the latest choice may start a run.
   */
  async selectEngine(engine: Transcriber, recordingId = this.state.recordingId): Promise<void> {
    const revision = ++this.selectionRevision;
    if (this.state.status === 'listening') {
      if (!engine.capabilities.execution.some(mode => mode === 'live' || mode === 'buffered')) {
        await engine.dispose();
        throw new Error('This engine does not support live audio');
      }
      const endFrame = this.state.frameCount;
      this.interruptRuns();
      const run = this.createRun(engine, this.readPrefix(this.state.recordingId!, endFrame), true);
      this.runs.push(run);
      this.emit();
      return;
    }
    if (this.state.status === 'analyzing') await this.cancel();
    if (revision !== this.selectionRevision) { await engine.dispose(); return; }
    if (['starting', 'stopping'].includes(this.state.status)) {
      await engine.dispose();
      throw new Error('Wait for the microphone to finish opening or stopping');
    }
    if (!recordingId) { await engine.dispose(); return; }
    await this.reanalyze(recordingId, engine);
  }

  private async *readPrefix(recordingId: string, endFrame: number): AsyncIterable<CaptureEvent> {
    if (!endFrame) return;
    let nextFrame = 0;
    for await (const event of this.dependencies.library.read(recordingId)) {
      const data = event.kind === 'audio' ? event.block : event.gap;
      if (data.startFrame >= endFrame) break;
      if (data.startFrame !== nextFrame) throw new Error('Saved audio is incomplete');
      nextFrame = data.startFrame + (event.kind === 'audio' ? event.block.samples.length : event.gap.frameCount);
      yield copyCaptureEvent(event);
      if (nextFrame === endFrame) return;
    }
    if (nextFrame !== endFrame) throw new Error('Saved audio is incomplete');
  }

  /** Reuse the saved capture with backpressure: no microphone and no dropped analysis queue. */
  reanalyze(recordingId: string, engine: Transcriber): Promise<void> {
    if (['starting', 'listening', 'stopping', 'analyzing'].includes(this.state.status)) return Promise.reject(new Error('An operation is already active'));
    if (!engine.capabilities.execution.includes('recorded')) return Promise.reject(new Error('This engine does not support recorded analysis'));
    if (this.state.recordingId !== recordingId) this.runs = [];
    this.state = { ...this.state, recordingId, status: 'analyzing', frameCount: 0, capturedFrames: 0, gapFrames: 0, sampleRateHz: 0, error: undefined };
    const run = this.createRun(engine, this.readRecording(recordingId));
    this.runs.push(run);
    this.emit();
    this.reanalysisTask = run.task.then(() => {
      this.state.status = 'stopped';
      this.emit();
    });
    return this.reanalysisTask;
  }

  private async *readRecording(recordingId: string): AsyncIterable<CaptureEvent> {
    const state = this.state;
    for await (const event of this.dependencies.library.read(recordingId)) {
      if (this.state !== state || state.status !== 'analyzing') return;
      this.validateAudio(event, recordingId);
      const data = event.kind === 'audio' ? event.block : event.gap;
      const length = event.kind === 'audio' ? event.block.samples.length : event.gap.frameCount;
      this.state.frameCount = data.startFrame + length;
      this.state.sampleRateHz = data.sampleRateHz;
      if (event.kind === 'audio') this.state.capturedFrames += length;
      else this.state.gapFrames += length;
      yield copyCaptureEvent(event);
    }
  }

  async stop(): Promise<void> {
    if (this.state.status === 'starting') return this.cancel();
    if (this.state.status !== 'listening' && this.state.status !== 'stopping') return;
    this.state.status = 'stopping';
    this.emit();
    await this.source.stop();
    await this.captureTask;
  }

  async cancel(): Promise<void> {
    if (this.state.status === 'analyzing') {
      this.interruptRuns();
      await this.reanalysisTask;
      return;
    }
    if (!['starting', 'listening', 'stopping'].includes(this.state.status)) return;
    this.state.status = 'stopping';
    this.sourceAbort.abort();
    this.interruptRuns();
    this.emit();
    await this.source.stop();
    await this.startingTask;
    await this.captureTask;
  }

  private interruptRuns(): void {
    for (const run of this.runs) { run.abort.abort(); run.wake?.(); }
  }

  private emit(): void {
    for (const listener of this.listeners) listener(this.snapshot());
  }

  private async begin(engines: readonly Transcriber[]): Promise<void> {
    const recordingId = this.state.recordingId!;
    let created = false;
    try {
      await this.dependencies.library.create(recordingId);
      created = true;
      if (this.sourceAbort.signal.aborted) throw interrupted();
      const events = await abortable(this.source.start({
        sourceId: recordingId, signal: this.sourceAbort.signal,
      }), this.sourceAbort.signal);
      if (this.sourceAbort.signal.aborted) throw interrupted();
      this.runs = engines.map(engine => this.createRun(engine));
      this.state.status = 'listening';
      this.emit();
      this.captureTask = this.capture(events, recordingId);
    } catch (error) {
      const canceled = this.sourceAbort.signal.aborted;
      await this.source.stop().catch(() => {});
      await Promise.all(engines.map(engine => engine.dispose().catch(() => {})));
      if (created) await this.dependencies.library.finish(recordingId, 'partial').catch(() => {});
      this.state.status = canceled ? 'canceled' : 'failed';
      if (!canceled) this.state.error = message(error);
      this.emit();
    }
  }

  private createRun(engine: Transcriber, events?: AsyncIterable<CaptureEvent>, live = !events): RunWork {
    const run: RunWork = {
      state: { id: this.dependencies.createId(), info: { ...engine.info }, recordingId: this.state.recordingId!, settings: { ...engine.settings }, status: 'initializing', notes: [], revision: -1, skippedFrames: 0, mode: live ? 'live' : 'recorded', processedSeconds: 0 },
      engine, abort: new AbortController(), queue: [], skipped: null, closed: false, wake: null,
      task: Promise.resolve(),
    };
    run.task = this.process(run, events);
    return run;
  }

  private async capture(events: AsyncIterable<CaptureEvent>, recordingId: string): Promise<void> {
    let failure: unknown;
    try {
      for await (const incoming of events) {
        if (this.sourceAbort.signal.aborted) break;
        const event = copyCaptureEvent(incoming);
        this.validateAudio(event, recordingId);
        await this.dependencies.library.append(recordingId, copyCaptureEvent(event));
        const data = event.kind === 'audio' ? event.block : event.gap;
        const length = event.kind === 'audio' ? event.block.samples.length : event.gap.frameCount;
        this.state.sampleRateHz = data.sampleRateHz;
        this.state.frameCount = data.startFrame + length;
        if (event.kind === 'audio') this.state.capturedFrames += length;
        else this.state.gapFrames += length;
        if (this.sourceAbort.signal.aborted) break;
        for (const run of this.runs) this.enqueue(run, event);
        // Audio/storage are never throttled. Only redundant clock-only UI snapshots are.
        if (this.state.frameCount - this.lastCaptureNotificationFrame >= this.state.sampleRateHz / 10) {
          this.lastCaptureNotificationFrame = this.state.frameCount;
          this.emit();
        }
      }
    } catch (error) { failure = error; }
    finally {
      this.state.status = 'stopping';
      if (failure) {
        this.state.error = message(failure);
        this.interruptRuns();
      }
      this.emit();
      await this.source.stop().catch(error => {
        failure ??= error;
        this.state.error = message(failure);
        this.interruptRuns();
        this.emit();
      });
      for (const run of this.runs) { run.closed = true; run.wake?.(); }
      await Promise.all(this.runs.map(run => run.task));
      const canceled = this.sourceAbort.signal.aborted;
      await this.dependencies.library.finish(recordingId, failure || canceled ? 'partial' : 'complete')
        .catch(error => { failure ??= error; });
      this.state.status = canceled ? 'canceled' : failure ? 'failed' : 'stopped';
      if (failure && !canceled) this.state.error = message(failure);
      this.emit();
    }
  }

  private validateAudio(event: CaptureEvent, recordingId: string): void {
    const data = event.kind === 'audio' ? event.block : event.gap;
    const length = event.kind === 'audio' ? event.block.samples.length : event.gap.frameCount;
    if (data.sourceId !== recordingId || data.startFrame !== this.state.frameCount
      || !Number.isInteger(length) || length <= 0 || !Number.isFinite(data.sampleRateHz)
      || data.sampleRateHz <= 0 || (this.state.sampleRateHz !== 0 && data.sampleRateHz !== this.state.sampleRateHz)) {
      throw new Error('Invalid audio clock: source, sample rate, and explicit gaps must remain consistent');
    }
  }

  private enqueue(run: RunWork, event: CaptureEvent): void {
    if (run.abort.signal.aborted || run.state.status === 'failed') return;
    run.queue.push(copyCaptureEvent(event));
    const duration = (item: CaptureEvent) => item.kind === 'audio'
      ? item.block.samples.length / item.block.sampleRateHz : item.gap.frameCount / item.gap.sampleRateHz;
    let queuedSeconds = run.queue.reduce((sum, item) => sum + duration(item), 0);
    while (run.queue.length > this.capacity || (run.queue.length > 0 && queuedSeconds > this.queueSeconds)) {
      const removed = run.queue.shift()!;
      queuedSeconds -= duration(removed);
      const data = removed.kind === 'audio' ? removed.block : removed.gap;
      const length = removed.kind === 'audio' ? removed.block.samples.length : removed.gap.frameCount;
      run.state.skippedFrames += length;
      run.skipped = {
        sourceId: data.sourceId, sampleRateHz: data.sampleRateHz,
        startFrame: run.skipped?.startFrame ?? data.startFrame,
        frameCount: (run.skipped?.frameCount ?? 0) + length,
        reason: 'analysis-queue-overrun',
      };
    }
    run.wake?.();
  }

  private accept(run: RunWork, update: TranscriptionUpdate | null): void {
    if (!update || run.abort.signal.aborted || update.runId !== run.state.id || update.revision <= run.state.revision) return;
    if (!Number.isInteger(update.revision) || update.revision < 0 || update.upsertNotes.some(note => !validNote(note))) {
      throw new Error('Transcriber returned an invalid note or revision');
    }
    if (update.analyzedThroughSeconds !== undefined) {
      if (!Number.isFinite(update.analyzedThroughSeconds) || update.analyzedThroughSeconds < 0) throw new Error('Invalid analysis watermark');
      run.state.analyzedThroughSeconds = update.analyzedThroughSeconds;
    }
    const notes = new Map(run.state.notes.map(note => [note.id, note]));
    for (const id of update.removeNoteIds) notes.delete(id);
    for (const note of update.upsertNotes) notes.set(note.id, { ...note });
    run.state.notes = [...notes.values()].sort((a, b) => a.startSeconds - b.startSeconds);
    run.state.revision = update.revision;
    this.emit();
  }

  private async process(run: RunWork, events?: AsyncIterable<CaptureEvent>): Promise<void> {
    const signal = run.abort.signal;
    try {
      await abortable(run.engine.initialize({ runId: run.state.id, signal, mode: run.state.mode }), signal);
      run.state.status = 'running';
      this.emit();
      if (events) {
        const iterator = events[Symbol.asyncIterator]();
        try {
          while (!signal.aborted) {
            const next = await abortable(iterator.next(), signal);
            if (next.done) break;
            this.accept(run, await abortable(run.engine.push(next.value, signal), signal));
            const data = next.value.kind === 'audio' ? next.value.block : next.value.gap;
            const length = next.value.kind === 'audio' ? next.value.block.samples.length : next.value.gap.frameCount;
            run.state.processedSeconds = (data.startFrame + length) / data.sampleRateHz;
            this.emit();
          }
        } finally { void iterator.return?.().catch(() => {}); }
      }
      while (run.state.mode === 'live' && !signal.aborted) {
        let event: CaptureEvent | undefined;
        if (run.skipped) { event = { kind: 'gap', gap: run.skipped }; run.skipped = null; }
        else event = run.queue.shift();
        if (event) {
          this.accept(run, await abortable(run.engine.push(event, signal), signal));
          const data = event.kind === 'audio' ? event.block : event.gap;
          const length = event.kind === 'audio' ? event.block.samples.length : event.gap.frameCount;
          run.state.processedSeconds = (data.startFrame + length) / data.sampleRateHz;
        }
        else if (run.closed) break;
        else await new Promise<void>(resolve => { run.wake = resolve; });
        run.wake = null;
      }
      if (signal.aborted) throw interrupted();
      this.accept(run, await abortable(run.engine.finish(signal), signal));
      run.state.status = 'complete';
    } catch (error) {
      run.state.status = signal.aborted ? 'canceled' : 'failed';
      if (!signal.aborted) run.state.error = message(error);
    } finally {
      run.queue = [];
      run.skipped = null;
      await run.engine.dispose().catch(error => {
        if (run.state.status !== 'canceled') { run.state.status = 'failed'; run.state.error = message(error); }
      });
      this.emit();
    }
  }
}
