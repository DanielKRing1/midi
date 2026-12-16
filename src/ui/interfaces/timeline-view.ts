import type { NoteEvent } from '../../domain/timeline';

/** Model: the time and pitch interval visible in one analysis run. */
export interface TimelineViewport {
  readonly startSeconds: number;
  readonly endSeconds: number;
  readonly minPitch: number;
  readonly maxPitch: number;
}

/** Model: renderer input; the application owns notes, selection and time. */
export interface TimelineSnapshot {
  readonly notes: readonly NoteEvent[];
  readonly viewport: TimelineViewport;
  readonly currentTimeSeconds: number;
  readonly selectedNoteId?: string | null;
}

/** Model: callbacks for user actions; rendering never starts playback. */
export interface TimelineCallbacks {
  readonly onNoteSelect: (noteId: string | null) => void;
  readonly onViewportChange: (viewport: TimelineViewport) => void;
}

/** Interface: a replaceable, page-owned visualization of canonical notes. */
export interface TimelineView {
  mount(container: HTMLElement, callbacks: TimelineCallbacks): void;
  update(snapshot: TimelineSnapshot): void;
  dispose(): void;
}
