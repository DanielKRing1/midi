import type { CaptureEvent } from '../../../domain/audio';
import type { TranscriptionUpdate } from '../../../domain/analysis';
import type { NoteEvent } from '../../../domain/timeline';
import { ContinuousResampler, normalizeFrame, type PitchEstimate } from './signal';
import { crepeProfile, type CrepeDecodingSettings } from './decoding-settings';
import { AudioLevelGate } from './audio-level-gate';
import { CrepeNoteDecoder } from './note-decoder';

/** Internal implementation: one capture stream and note boundary state per run. */
export class CrepeProcessor {
  private resampler: ContinuousResampler | null = null;
  private frameBuffer = new Float32Array(0);
  private frameOffset = 0;
  private sourceId = '';
  private sourceRate = 0;
  private nextInputFrame = 0;
  private originSeconds = 0;
  private lastEndSeconds = 0;
  private revision = 0;
  private readonly levelGate: AudioLevelGate | null;
  private readonly decoder: CrepeNoteDecoder;

  constructor(private readonly runId: string, private readonly predict: (frame: Float32Array) => Promise<PitchEstimate | null>, settings: CrepeDecodingSettings = crepeProfile().settings) {
    this.decoder = new CrepeNoteDecoder(runId, settings);
    this.levelGate = settings.energyGateRatio === undefined ? null : new AudioLevelGate(settings.energyGateRatio);
  }

  async push(event: CaptureEvent): Promise<TranscriptionUpdate | null> {
    const notes = new Map<string, NoteEvent>();
    if (event.kind === 'gap') {
      this.decoder.finish(event.gap.startFrame / event.gap.sampleRateHz, notes);
      this.resetInput();
      return this.update(notes);
    }
    const block = event.block;
    if (this.resampler && (block.sourceId !== this.sourceId || block.sampleRateHz !== this.sourceRate || block.startFrame !== this.nextInputFrame)) {
      this.decoder.finish(this.lastEndSeconds, notes);
      this.resetInput();
    }
    if (!this.resampler) {
      this.resampler = new ContinuousResampler(block.sampleRateHz);
      this.sourceId = block.sourceId;
      this.sourceRate = block.sampleRateHz;
      this.originSeconds = block.startFrame / block.sampleRateHz;
    }
    this.nextInputFrame = block.startFrame + block.samples.length;
    this.lastEndSeconds = this.nextInputFrame / block.sampleRateHz;
    const resampled = this.resampler.push(block.samples);
    const joined = new Float32Array(this.frameBuffer.length + resampled.length);
    joined.set(this.frameBuffer);
    joined.set(resampled, this.frameBuffer.length);
    this.frameBuffer = joined;
    let consumed = 0;
    while (this.frameBuffer.length - consumed >= 1024) {
      const rawFrame = this.frameBuffer.subarray(consumed, consumed + 1024);
      const time = this.originSeconds + (this.frameOffset + consumed + 512) / 16000;
      let energy = 0;
      for (const sample of rawFrame) energy += sample * sample;
      const rms = Math.sqrt(energy / 1024);
      const level = this.levelGate?.observe(rms, time);
      const frame = level === false ? null : normalizeFrame(rawFrame);
      const estimate = frame ? await this.predict(frame) : null;
      this.decoder.push(estimate, time, notes, rms);
      consumed += 320;
    }
    this.frameBuffer = this.frameBuffer.slice(consumed);
    this.frameOffset += consumed;
    return this.update(notes);
  }

  finish(): TranscriptionUpdate | null {
    const notes = new Map<string, NoteEvent>();
    this.decoder.finish(this.lastEndSeconds, notes);
    this.resetInput();
    return this.update(notes);
  }

  private resetInput(): void {
    this.decoder.reset();
    this.levelGate?.reset();
    this.resampler = null;
    this.frameBuffer = new Float32Array(0);
    this.frameOffset = 0;
  }

  private update(notes: Map<string, NoteEvent>): TranscriptionUpdate | null {
    return notes.size ? { runId: this.runId, revision: ++this.revision, upsertNotes: [...notes.values()], removeNoteIds: [] } : null;
  }
}
