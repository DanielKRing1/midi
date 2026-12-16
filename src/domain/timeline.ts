/** Note entity: identity is stable within its analysis run; time is source time. */
export interface NoteEvent {
  id: string;
  midiPitch: number;
  startSeconds: number;
  endSeconds: number | null;
  status: 'provisional' | 'final';
  frequencyHz?: number;
  confidence?: number;
  /** Optional boundary evidence, independent of the engine/vendor. */
  onsetKind?: 'attack' | 'pitch-change' | 'voicing';
}
