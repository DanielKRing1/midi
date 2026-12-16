import type { NoteEvent } from '../../domain/timeline';
import type { SmoothingOptions } from '../../domain/smoothing';

/** Replaceable note-processing capability, after transcription and before display/export.
 * Inputs are shared note entities, not audio or encoded MIDI bytes. Never mutate raw inputs.
 * Return a derived sequence with unique, deterministic IDs; zero/Raw preserves predictions.
 * No capture, storage, rendering, model inference, or MIDI encoding belongs in this contract.
 */
export interface NoteSmoother {
  smooth(notes: readonly NoteEvent[], currentTimeSeconds: number, settings: SmoothingOptions): readonly NoteEvent[];
}
