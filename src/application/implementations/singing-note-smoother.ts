import type { NoteSmoother } from '../interfaces/note-smoother';
import type { NoteEvent } from '../../domain/timeline';
import { smoothingStrengths, type SmoothingOptions } from '../../domain/smoothing';

/** Concrete NoteSmoother implementation for single-voice singing; no injected I/O.
 * Only a brief neighboring-pitch excursion or a short approach into a stable note
 * can be corrected. Uses adjacent evidence, never a whole-clip key or pitch prior.
 * Boundaries marked as attacks and simultaneous voices are protected.
 */
export class SingingNoteSmoother implements NoteSmoother {
  smooth(notes: readonly NoteEvent[], time: number, options: SmoothingOptions): readonly NoteEvent[] {
    const requested = options.preset === 'custom' || options.preset === 'recommended'
      ? options.strength : smoothingStrengths[options.preset];
    const strength = Number.isFinite(requested) ? Math.max(0, Math.min(100, requested)) / 100 : 0;
    if (!strength) return notes;
    const ordered = [...notes].sort((a, b) => a.startSeconds - b.startSeconds);
    const end = (note: NoteEvent) => note.endSeconds ?? Math.max(note.startSeconds, time);
    const duration = (note: NoteEvent) => Math.max(0, end(note) - note.startSeconds);
    const maxFragment = .04 + .16 * strength;
    const maxGap = .035;
    const polyphonic = new Set<string>();
    // Linear sweep after sorting; long notes can enclose several shorter voices.
    for (let first = 0; first < ordered.length;) {
      let last = first + 1, groupEnd = end(ordered[first]!);
      while (last < ordered.length && ordered[last]!.startSeconds < groupEnd - .001) {
        groupEnd = Math.max(groupEnd, end(ordered[last]!));
        last++;
      }
      if (last > first + 1) for (let i = first; i < last; i++) polyphonic.add(ordered[i]!.id);
      first = last;
    }
    const output: { note: NoteEvent; originalPitch: number; changed: boolean }[] = [];
    for (const [i, note] of ordered.entries()) {
      const previous = ordered[i - 1];
      const next = ordered[i + 1];
      // Check every overlapping voice, including a long note containing other notes.
      const overlaps = polyphonic.has(note.id);
      let pitch = note.midiPitch;
      if (!overlaps && note.endSeconds !== null && duration(note) <= maxFragment
        && note.onsetKind !== 'attack' && next && next.startSeconds - end(note) <= maxGap
        && next.startSeconds >= end(note) - .001 && duration(next) >= .12
        && Math.abs(next.midiPitch - pitch) === 1) {
        const returning = previous && previous.midiPitch === next.midiPitch
          && duration(previous) >= .12 && note.startSeconds - end(previous) <= maxGap;
        // More conservative for a one-way slide into a different sustained note.
        const approach = duration(note) <= maxFragment * .5 && duration(next) >= .2;
        if (returning || approach) pitch = next.midiPitch;
      }
      const changed = pitch !== note.midiPitch;
      const corrected = changed ? { ...note, midiPitch: pitch, frequencyHz: 440 * 2 ** ((pitch - 69) / 12), confidence: undefined } : note;
      const last = output.at(-1);
      if (!overlaps && last && last.note.midiPitch === pitch && last.originalPitch !== note.midiPitch
        && (changed || last.changed) && corrected.onsetKind !== 'attack'
        && corrected.startSeconds - end(last.note) <= maxGap && corrected.startSeconds >= end(last.note) - .001) {
        last.note = { ...last.note, endSeconds: corrected.endSeconds, status: corrected.status, confidence: undefined };
        last.originalPitch = note.midiPitch;
        last.changed = true;
      } else output.push({ note: corrected, originalPitch: note.midiPitch, changed });
    }
    return output.map(row => row.note);
  }
}
