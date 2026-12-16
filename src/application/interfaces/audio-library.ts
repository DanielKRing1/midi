import type { CaptureEvent, RecordingSummary } from '../../domain/audio';

/** Local recording capability; append completion confirms storage accepted the owned copy. */
export interface AudioLibrary {
  create(recordingId: string): Promise<void>;
  append(recordingId: string, event: CaptureEvent): Promise<void>;
  finish(recordingId: string, status: 'complete' | 'partial'): Promise<void>;
  read(recordingId: string): AsyncIterable<CaptureEvent>;
  list(): Promise<readonly RecordingSummary[]>;
}
