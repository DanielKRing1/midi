import type { CaptureEvent } from '../../domain/audio';

/** Replaceable capture capability. stop is idempotent and closes the stream; signal aborts startup/capture. */
export interface AudioSource {
  start(context: { sourceId: string; signal: AbortSignal }): Promise<AsyncIterable<CaptureEvent>>;
  stop(): Promise<void>;
}
