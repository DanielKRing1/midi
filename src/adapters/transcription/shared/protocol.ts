import type { CaptureEvent } from '../../../domain/audio';
import type { TranscriptionUpdate } from '../../../domain/analysis';

/** Internal message models for the transcription worker adapter. */
export type WorkerRequest =
  | { id: number; kind: 'initialize'; runId: string; mode?: 'live' | 'recorded'; modelUrl: string; wasmRoot: string; settings?: Readonly<Record<string, string | number | boolean>> }
  | { id: number; kind: 'push'; event: CaptureEvent }
  | { id: number; kind: 'finish' };
export type WorkerResponse = { id: number; update: TranscriptionUpdate | null; error?: string };
