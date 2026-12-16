import type { AudioSlice, SampleAudio, SampleSequence, SequenceState, SampleWaveformPreview } from '../../domain/samples';
/** Steps reference shared slice IDs, never independent boundary copies.
 * Each new play/update/render resolves all occurrences against the supplied latest slices.
 * Already scheduled sound may keep its snapshot until the cycle boundary.
 * Plays and renders the same slice/step models. Updates apply at the next loop.
 * Stop also cancels pending audio resume. Dispose never closes a borrowed context.
 */
export interface SampleSequencer {
  load(audio: SampleAudio): void;
  /** Repeat while held. Release lets the first pass finish for a quick tap. */
  audition(slice: AudioSlice, repeat?: boolean): Promise<void>;
  releaseAudition(): void;
  play(sequence: SampleSequence, slices: readonly AudioSlice[]): Promise<void>;
  update(sequence: SampleSequence, slices: readonly AudioSlice[]): void;
  stop(): void;
  subscribe(listener: (state: SequenceState) => void): () => void;
  /** Read-only envelope derived from the same PCM as playback/export; never starts transport. */
  preview(slice: AudioSlice): SampleWaveformPreview;
  renderWav(sequence: SampleSequence, slices: readonly AudioSlice[]): Uint8Array<ArrayBuffer>;
  dispose(): void;
}
