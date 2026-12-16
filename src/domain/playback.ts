import type { NoteEvent } from './timeline';

/** Model: a snapshot of the selected recording and displayed notes to audition. */
export interface PlaybackRequest {
  recordingId: string;
  notes: readonly NoteEvent[];
  mode: 'recording' | 'notes';
  durationSeconds: number;
  startSeconds?: number;
}

/** Model: player-owned transport state; position uses the recording's time origin. */
export interface PlaybackState {
  status: 'idle' | 'loading' | 'playing' | 'paused' | 'ended';
  positionSeconds: number;
  durationSeconds: number;
}
