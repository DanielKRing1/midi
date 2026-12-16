import type { CaptureEvent } from '../../../domain/audio';
import type { TranscriptionUpdate } from '../../../domain/analysis';
import { ContinuousResampler } from '../shared/resampler';
import { decodeNotes, predictionTime, HOP_SAMPLES, MAX_SECONDS, OVERLAP_SAMPLES, SAMPLE_RATE, WINDOW_SAMPLES, type FramePrediction } from './model';
import { BasicPitchNotePublisher } from './note-publisher';
import { basicPitchProfile, type BasicPitchDecodingSettings } from './decoding-settings';
import { basicPitchPreviewSettings, type BasicPitchPreviewSettings } from './preview-settings';

// Keep decoding work independent of take length; full predictions are retained for final decoding.
const PREVIEW_FRAMES = 430; // about five seconds
export const LIVE_REVISION_SECONDS = 2;

/** Internal adapter implementation: rolling previews with committed live history.
 * Partial windows never enter the committed predictions. They are replaced when real context arrives.
 */
export class BasicPitchProcessor {
  private resampler: ContinuousResampler | null = null;
  private buffer = new Float32Array(OVERLAP_SAMPLES / 2);
  private prediction: FramePrediction = { frames: [], onsets: [] };
  private sourceId = '';
  private rate = 0;
  private nextFrame = 0;
  private origin = 0;
  private end = 0;
  private processedSeconds = 0;
  private lastPreviewEnd = 0;
  private previewIntervalSeconds: number;
  private readonly previewSettings: Readonly<BasicPitchPreviewSettings>;
  private readonly publisher: BasicPitchNotePublisher;

  constructor(
    runId: string,
    private readonly predict: (samples: Float32Array) => Promise<FramePrediction>,
    private readonly options: { livePreview?: boolean; now?: () => number; decoding?: BasicPitchDecodingSettings; preview?: Readonly<BasicPitchPreviewSettings> } = {},
  ) {
    const settings = options.decoding ?? basicPitchProfile().settings;
    this.previewSettings = options.preview ?? basicPitchPreviewSettings();
    this.previewIntervalSeconds = this.previewSettings.minimumIntervalSeconds;
    this.publisher = new BasicPitchNotePublisher(runId, (prediction, origin, duration, offset) => decodeNotes(prediction, origin, duration, offset, settings), settings.onsetThreshold);
  }

  async push(event: CaptureEvent): Promise<TranscriptionUpdate | null> {
    if (event.kind === 'gap') return this.flush();
    const block = event.block;
    let previous: TranscriptionUpdate | null = null;
    if (this.resampler && (block.sourceId !== this.sourceId || block.sampleRateHz !== this.rate || block.startFrame !== this.nextFrame)) previous = await this.flush();
    if (!this.resampler) {
      this.resampler = new ContinuousResampler(block.sampleRateHz, SAMPLE_RATE);
      this.sourceId = block.sourceId;
      this.rate = block.sampleRateHz;
      this.origin = block.startFrame / this.rate;
      this.lastPreviewEnd = this.origin;
    }
    this.processedSeconds += block.samples.length / block.sampleRateHz;
    if (this.processedSeconds > MAX_SECONDS) throw new Error(`Basic Pitch currently supports up to ${MAX_SECONDS} seconds of audio. Your original recording is kept.`);
    this.nextFrame = block.startFrame + block.samples.length;
    this.end = this.nextFrame / this.rate;
    const samples = this.resampler.push(block.samples);
    const joined = new Float32Array(this.buffer.length + samples.length);
    joined.set(this.buffer); joined.set(samples, this.buffer.length); this.buffer = joined;
    let advanced = false;
    while (this.buffer.length >= WINDOW_SAMPLES) { await this.window(); advanced = true; }
    let update: TranscriptionUpdate | null = null;
    if (advanced) update = this.publishPreview();
    else if (this.options.livePreview && this.end - this.lastPreviewEnd >= this.previewIntervalSeconds) {
      update = this.publishPreview(await this.infer());
    }
    if (update) this.lastPreviewEnd = this.end;
    if (!previous) return update;
    if (!update) return previous;
    return { ...update, upsertNotes: [...previous.upsertNotes, ...update.upsertNotes], removeNoteIds: [...previous.removeNoteIds, ...update.removeNoteIds] };
  }

  finish(): Promise<TranscriptionUpdate | null> { return this.flush(); }

  private async infer(): Promise<FramePrediction> {
    const now = this.options.now ?? (() => performance.now());
    const samples = new Float32Array(WINDOW_SAMPLES);
    samples.set(this.buffer.subarray(0, WINDOW_SAMPLES));
    const start = now();
    const result = await this.predict(samples);
    // Leave headroom for capture/decoding. Slow devices naturally skip extra previews;
    // complete windows retain priority and the underlying model framing never changes.
    this.previewIntervalSeconds = Math.max(this.previewSettings.minimumIntervalSeconds, (now() - start) / 1000 * this.previewSettings.inferenceBudgetMultiplier);
    return result;
  }

  private async window(): Promise<void> {
    const result = await this.infer();
    this.prediction.frames.push(...result.frames);
    this.prediction.onsets.push(...result.onsets);
    this.buffer = this.buffer.slice(HOP_SAMPLES);
  }

  private publishPreview(partial?: FramePrediction): TranscriptionUpdate {
    const realFrames = Math.floor((this.end - this.origin) * 86);
    const count = Math.min(realFrames, this.prediction.frames.length + (partial?.frames.length ?? 0));
    const offset = Math.max(0, count - PREVIEW_FRAMES);
    const partialCount = Math.max(0, count - this.prediction.frames.length);
    const preview: FramePrediction = {
      frames: [...this.prediction.frames.slice(offset, count), ...(partial?.frames.slice(0, partialCount) ?? [])],
      onsets: [...this.prediction.onsets.slice(offset, count), ...(partial?.onsets.slice(0, partialCount) ?? [])],
    };
    const stableThrough = this.options.livePreview
      ? this.origin + Math.min(predictionTime(count) - LIVE_REVISION_SECONDS, predictionTime(this.prediction.frames.length))
      : undefined;
    return this.publisher.publish(preview, this.origin, count / 86, offset, false, stableThrough);
  }

  private async flush(): Promise<TranscriptionUpdate | null> {
    if (!this.resampler) return null;
    // Only these committed windows contribute to the final result; previews are discarded.
    while (this.prediction.frames.length < Math.floor((this.end - this.origin) * 86)) await this.window();
    const update = this.publisher.publish(this.prediction, this.origin, this.end - this.origin, 0, true);
    this.resampler = null;
    this.buffer = new Float32Array(OVERLAP_SAMPLES / 2);
    this.prediction = { frames: [], onsets: [] };
    this.publisher.endSegment();
    return update;
  }
}
