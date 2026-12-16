import type { NoteSmoother } from '../interfaces/note-smoother';
import type { NoteEvent } from '../../domain/timeline';
import type { SmoothingOptions } from '../../domain/smoothing';
import { smoothNotes } from '../../domain/note-stabilization';

/** Concrete implementation of NoteSmoother. No injected dependencies or external I/O.
 * Applies duration-dominant pitch cleanup and same-pitch fragment joining to shared notes.
 */
export class TemporalNoteSmoother implements NoteSmoother {
  smooth(notes: readonly NoteEvent[], currentTimeSeconds: number, settings: SmoothingOptions): readonly NoteEvent[] {
    return smoothNotes(notes, currentTimeSeconds, settings);
  }
}
