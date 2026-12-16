import type { NoteEvent } from '../../../domain/timeline';
type DecodedNote = Omit<NoteEvent, 'id'>;

/** Internal concrete algorithm for voice only. Keeps primary detections and fills
 * uncovered time from the strongest fallback candidates. It never creates pitches
 * absent from model output or uses a melody/key/expected count.
 */
export function recoverVoiceNotes(primary: readonly DecodedNote[], fallback: readonly DecodedNote[], minimumSeconds: number): DecodedNote[] {
  const output = primary.map(note => ({ ...note }));
  for (const note of [...fallback].sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0))) {
    let ranges = [{ start: note.startSeconds, end: note.endSeconds! }];
    for (const occupied of output) {
      ranges = ranges.flatMap(range => {
        if (occupied.endSeconds! <= range.start || occupied.startSeconds >= range.end) return [range];
        return [{ start: range.start, end: Math.min(range.end, occupied.startSeconds) }, { start: Math.max(range.start, occupied.endSeconds!), end: range.end }].filter(range => range.end > range.start);
      });
    }
    for (const range of ranges) {
      if (range.end - range.start < minimumSeconds) continue;
      output.push({ ...note, startSeconds: range.start, endSeconds: range.end });
    }
  }
  return output.sort((a, b) => a.startSeconds - b.startSeconds);
}
