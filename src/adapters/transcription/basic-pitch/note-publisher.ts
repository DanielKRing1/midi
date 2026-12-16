import type { NoteEvent } from '../../../domain/timeline';
import type { TranscriptionUpdate } from '../../../domain/analysis';
import { decodeNotes, predictionTime, type FramePrediction } from './model';

/** Internal concrete implementation: reconcile a rolling preview with stable note IDs.
 * Accepts Basic Pitch predictions, publishes shared entities. No new application interface.
 * Live runs may commit older history; only the recent tail then remains revisable.
 */
export class BasicPitchNotePublisher {
  private published = new Map<string, NoteEvent>();
  private nextNote = 0;
  private revision = 0;
  private stableBefore = -Infinity;

  constructor(private readonly runId: string, private readonly decode = decodeNotes, private readonly onsetThreshold = .25) {}

  publish(prediction: FramePrediction, origin: number, duration: number, frameOffset: number, final: boolean, stableThroughSeconds?: number): TranscriptionUpdate {
    const boundary = origin + predictionTime(frameOffset);
    const unmatched = new Map([...this.published].filter(([, note]) => note.endSeconds! > this.stableBefore && (final || note.endSeconds! > boundary)));
    const byPitch = new Map<number, NoteEvent[]>();
    for (const note of unmatched.values()) {
      const group = byPitch.get(note.midiPitch) ?? [];
      group.push(note); byPitch.set(note.midiPitch, group);
    }
    const upserts = new Map<string, NoteEvent>();
    for (const decoded of this.decode(prediction, origin, duration, frameOffset).sort((a, b) => a.startSeconds - b.startSeconds)) {
      if (decoded.endSeconds! <= this.stableBefore) continue;
      const candidates = (byPitch.get(decoded.midiPitch) ?? []).filter(note => unmatched.has(note.id));
      const exact = candidates.filter(note => Math.abs(note.startSeconds - decoded.startSeconds) < .08)
        .sort((a, b) => Math.abs(a.startSeconds - decoded.startSeconds) - Math.abs(b.startSeconds - decoded.startSeconds))[0];
      // A held note is clipped by the left edge of a rolling window. Retain its onset,
      // except when the model reports a fresh onset there (a real repeated note).
      const edgeOnset = prediction.onsets.slice(0, 7).some(row => (row[decoded.midiPitch - 21] ?? 0) > this.onsetThreshold);
      const held = !final && !edgeOnset && decoded.startSeconds < boundary + .08
        ? candidates.find(note => note.startSeconds < boundary && note.endSeconds! > boundary) : undefined;
      // Preserve the committed prefix of a long note even if a later decoder shifts its onset.
      const committed = candidates.find(note => note.startSeconds < this.stableBefore
        && decoded.startSeconds <= this.stableBefore && decoded.endSeconds! > this.stableBefore);
      const previous = committed ?? exact ?? held;
      if (previous) unmatched.delete(previous.id);
      const note: NoteEvent = {
        ...decoded, id: previous?.id ?? `${this.runId}:note:${++this.nextNote}`,
        startSeconds: previous && (previous.startSeconds < this.stableBefore || previous === held)
          ? previous.startSeconds : Math.max(decoded.startSeconds, this.stableBefore),
        status: final ? 'final' : 'provisional',
      };
      this.published.set(note.id, note);
      if (!previous || previous.startSeconds !== note.startSeconds || previous.endSeconds !== note.endSeconds
        || previous.status !== note.status || previous.confidence !== note.confidence) upserts.set(note.id, note);
    }
    // A vanished recent tail may end a held note, but cannot erase its committed history.
    for (const [id, previous] of unmatched) {
      if (previous.startSeconds >= this.stableBefore) continue;
      const note: NoteEvent = { ...previous, endSeconds: this.stableBefore, status: 'final' };
      this.published.set(id, note); upserts.set(id, note); unmatched.delete(id);
    }
    const removeNoteIds = [...unmatched.keys()];
    for (const id of removeNoteIds) this.published.delete(id);
    if (stableThroughSeconds !== undefined) {
      this.stableBefore = Math.max(this.stableBefore, stableThroughSeconds);
      for (const [id, previous] of this.published) {
        if (previous.endSeconds! > this.stableBefore || previous.status === 'final') continue;
        const note: NoteEvent = { ...previous, status: 'final' };
        this.published.set(id, note); upserts.set(id, note);
      }
    }
    return { runId: this.runId, revision: ++this.revision, upsertNotes: [...upserts.values()], removeNoteIds, analyzedThroughSeconds: origin + Math.min(duration, predictionTime(frameOffset + prediction.frames.length)) };
  }

  endSegment(): void { this.published.clear(); this.stableBefore = -Infinity; }
}
