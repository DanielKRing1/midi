import type { NoteEvent } from '../../domain/timeline';
import type { TimelineViewport } from '../../ui/interfaces/timeline-view';

/** Model: a visible note's geometry, derived from canonical musical data. */
export interface NoteRectangle {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Concrete implementation: pure viewport projection used by the adapter. */
export function projectNote(
  note: NoteEvent,
  viewport: TimelineViewport,
  width: number,
  height: number,
  currentTimeSeconds: number,
): NoteRectangle | null {
  const end = note.endSeconds ?? Math.max(note.startSeconds, currentTimeSeconds);
  if (
    note.midiPitch < viewport.minPitch ||
    note.midiPitch > viewport.maxPitch ||
    end <= viewport.startSeconds ||
    note.startSeconds >= viewport.endSeconds
  ) return null;

  const secondsToPixels = width / (viewport.endSeconds - viewport.startSeconds);
  const pitchHeight = height / (viewport.maxPitch - viewport.minPitch + 1);
  const start = Math.max(note.startSeconds, viewport.startSeconds);
  const clippedEnd = Math.min(end, viewport.endSeconds);
  return {
    id: note.id,
    x: (start - viewport.startSeconds) * secondsToPixels,
    y: (viewport.maxPitch - note.midiPitch) * pitchHeight + 1,
    width: Math.max(1, (clippedEnd - start) * secondsToPixels),
    height: Math.max(1, pitchHeight - 2),
  };
}

/** Concrete implementation: preserves zoom while preventing negative time. */
export function panViewport(viewport: TimelineViewport, deltaSeconds: number): TimelineViewport {
  const duration = viewport.endSeconds - viewport.startSeconds;
  const startSeconds = Math.max(0, viewport.startSeconds + deltaSeconds);
  return { ...viewport, startSeconds, endSeconds: startSeconds + duration };
}

/** Concrete implementation: zooms around a fixed position in the viewport. */
export function zoomViewport(
  viewport: TimelineViewport,
  factor: number,
  anchorFraction: number,
): TimelineViewport {
  const anchor = Math.max(0, Math.min(1, anchorFraction));
  const oldDuration = viewport.endSeconds - viewport.startSeconds;
  const duration = Math.max(0.5, Math.min(120, oldDuration * factor));
  const anchorSeconds = viewport.startSeconds + oldDuration * anchor;
  const startSeconds = Math.max(0, anchorSeconds - duration * anchor);
  return { ...viewport, startSeconds, endSeconds: startSeconds + duration };
}
