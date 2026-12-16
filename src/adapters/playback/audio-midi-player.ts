import type { Player } from '../../application/interfaces/player';
import type { AudioLibrary } from '../../application/interfaces/audio-library';
import type { PlaybackRequest, PlaybackState } from '../../domain/playback';
import type { AudioBlock } from '../../domain/audio';
import type { Synthesizer } from '../../application/interfaces/synthesizer';
import type { NoteEvent } from '../../domain/timeline';

/** Adapter implementing Player with local PCM playback and an injected Synthesizer.
 * Accepts AudioLibrary, Synthesizer and their shared context factory; owns transport time.
 */
export class AudioMidiPlayer implements Player {
  private context: AudioContext | null = null;
  private request: PlaybackRequest | null = null;
  private state: PlaybackState = { status: 'idle', positionSeconds: 0, durationSeconds: 0 };
  private listeners = new Set<(state: PlaybackState) => void>();
  private nodes: AudioScheduledSourceNode[] = [];
  private pending: { note: NoteEvent; index: number }[] = [];
  private nextNote = 0;
  private soundEndsAt = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private revision = 0;
  private startedAt = 0;
  private startPosition = 0;
  private cached: { id: string; buffer: AudioBuffer } | null = null;

  constructor(private readonly library: AudioLibrary, private readonly synth: Synthesizer, private readonly createContext: () => AudioContext) {}

  snapshot(): PlaybackState {
    return { ...this.state, positionSeconds: this.position() };
  }

  subscribe(listener: (state: PlaybackState) => void): () => void {
    this.listeners.add(listener); listener(this.snapshot());
    return () => { this.listeners.delete(listener); };
  }

  async play(request: PlaybackRequest): Promise<void> {
    if (request.startSeconds !== undefined && !Number.isFinite(request.startSeconds)) throw new Error('Invalid playback position.');
    if (!Number.isFinite(request.durationSeconds) || request.durationSeconds <= 0) throw new Error('There is no audio to play.');
    this.stop();
    const revision = this.revision;
    const context = this.context ??= this.createContext();
    // Resume before reading storage so phone browsers see the original user gesture.
    const resumed = Promise.all([context.resume(), ...(request.mode === 'notes' ? [this.synth.prepare()] : [])]);
    const start = Math.max(0, Math.min(request.startSeconds ?? 0, request.durationSeconds));
    this.request = { ...request, notes: request.notes.map(note => ({ ...note })) };
    this.state = { status: 'loading', positionSeconds: start, durationSeconds: request.durationSeconds }; this.emit();
    try {
      await resumed;
      const buffer = request.mode === 'recording' ? await this.loadRecording(request.recordingId, context, revision) : null;
      if (revision !== this.revision) return;
      this.startedAt = context.currentTime + .025; this.startPosition = start;
      this.soundEndsAt = this.startedAt + request.durationSeconds - start;
      if (buffer && start < buffer.duration) {
        const source = context.createBufferSource(); source.buffer = buffer; source.connect(context.destination);
        this.nodes.push(source); source.start(this.startedAt, start, Math.min(buffer.duration, request.durationSeconds) - start);
      } else if (request.mode === 'notes') {
        this.pending = this.request.notes.map((note, index) => ({ note, index })).filter(({ note }) =>
          Number.isInteger(note.midiPitch) && note.midiPitch >= 0 && note.midiPitch <= 127
          && Number.isFinite(note.startSeconds) && note.startSeconds >= 0
          && (note.endSeconds === null || Number.isFinite(note.endSeconds)))
          .sort((a, b) => a.note.startSeconds - b.note.startSeconds);
        this.nextNote = 0;
        this.scheduleNotes();
      }
      this.state.status = 'playing'; this.emit();
      this.timer = setInterval(() => {
        const position = this.position();
        if (this.request?.mode === 'notes') this.scheduleNotes();
        if (position >= this.state.durationSeconds && context.currentTime >= this.soundEndsAt) {
          this.clearSound(); this.state = { ...this.state, status: 'ended', positionSeconds: this.state.durationSeconds };
        }
        this.emit();
      }, 50);
    } catch (error) {
      if (revision !== this.revision) return;
      this.stop(); throw error;
    }
  }

  pause(): void {
    const positionSeconds = this.position(); ++this.revision; this.clearSound();
    this.state = { ...this.state, status: 'paused', positionSeconds }; this.emit();
  }

  stop(): void {
    ++this.revision; this.clearSound();
    this.request = null;
    this.state = { status: 'idle', positionSeconds: 0, durationSeconds: 0 }; this.emit();
  }

  async seek(seconds: number): Promise<void> {
    if (!Number.isFinite(seconds)) throw new Error('Invalid playback position.');
    const positionSeconds = Math.max(0, Math.min(seconds, this.state.durationSeconds));
    if ((this.state.status === 'playing' || this.state.status === 'loading') && this.request) await this.play({ ...this.request, startSeconds: positionSeconds });
    else { this.state = { ...this.state, positionSeconds }; this.emit(); }
  }

  async dispose(): Promise<void> {
    this.stop(); const context = this.context; this.context = null; this.cached = null; this.request = null;
    await context?.close();
  }

  private position(): number {
    return this.state.status === 'playing' && this.context
      ? Math.min(this.state.durationSeconds, this.startPosition + Math.max(0, this.context.currentTime - this.startedAt))
      : this.state.positionSeconds;
  }

  private emit(): void { const state = this.snapshot(); for (const listener of this.listeners) listener(state); }

  private clearSound(): void {
    clearInterval(this.timer); this.timer = undefined;
    for (const node of this.nodes) { try { node.stop(); } catch { /* Already ended. */ } node.disconnect(); }
    this.synth.stop('playback');
    this.nodes = []; this.pending = []; this.nextNote = 0; this.soundEndsAt = 0;
  }

  /** Bounded lookahead: audio timestamps remain precise; JS only fills the next 150 ms. */
  private scheduleNotes(): void {
    const request = this.request, context = this.context;
    if (!request || !context) return;
    const position = this.startPosition + Math.max(0, context.currentTime - this.startedAt);
    while (this.nextNote < this.pending.length) {
      const { note, index } = this.pending[this.nextNote]!;
      if (note.startSeconds > position + .15) break;
      this.nextNote++;
      const begin = Math.max(note.startSeconds, this.startPosition, position);
      const end = Math.min(note.endSeconds ?? request.durationSeconds, request.durationSeconds);
      if (end <= begin) continue;
      const startSeconds = this.startedAt + begin - this.startPosition;
      this.synth.start({ id: `playback-${this.revision}-${index}`, scope: 'playback', midiPitch: note.midiPitch,
        velocity: .8, startSeconds, durationSeconds: end - begin });
      this.soundEndsAt = Math.max(this.soundEndsAt, startSeconds + end - begin + this.synth.tailSeconds());
    }
  }

  private async loadRecording(id: string, context: AudioContext, revision: number): Promise<AudioBuffer | null> {
    if (this.cached?.id === id) return this.cached.buffer;
    const blocks: AudioBlock[] = []; let rate = 0, end = 0;
    for await (const event of this.library.read(id)) {
      if (revision !== this.revision) return null;
      const data = event.kind === 'audio' ? event.block : event.gap;
      if (rate && rate !== data.sampleRateHz) throw new Error('This recording changes sample rate and cannot be replayed yet.');
      rate = data.sampleRateHz;
      end = Math.max(end, data.startFrame + (event.kind === 'audio' ? event.block.samples.length : event.gap.frameCount));
      if (event.kind === 'audio') blocks.push(event.block);
    }
    if (revision !== this.revision) return null;
    if (!rate || !end) throw new Error('The recording is empty.');
    const buffer = context.createBuffer(1, end, rate);
    for (const block of blocks) buffer.getChannelData(0).set(block.samples, block.startFrame);
    this.cached = { id, buffer }; return buffer;
  }
}
