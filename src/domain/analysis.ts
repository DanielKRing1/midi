import type { NoteEvent } from './timeline';

/** Models describe engine identity and changes; runs are independently identified entities. */
export interface ProviderInfo {
  id: string;
  version: string;
  modelVersion?: string;
}

export interface AnalysisCapabilities {
  execution: readonly ('live' | 'buffered' | 'recorded')[];
  outputs: readonly ('notes' | 'percussion')[];
}

export interface TranscriptionUpdate {
  runId: string;
  revision: number;
  upsertNotes: readonly NoteEvent[];
  removeNoteIds: readonly string[];
  /** Source-clock watermark covered by these predictions, distinct from audio merely queued. */
  analyzedThroughSeconds?: number;
}

export interface AnalysisRun {
  id: string;
  info: ProviderInfo;
  recordingId: string;
  settings: Readonly<Record<string, string | number | boolean>>;
  status: 'initializing' | 'running' | 'complete' | 'canceled' | 'failed';
  notes: readonly NoteEvent[];
  revision: number;
  skippedFrames: number;
  mode: 'live' | 'recorded';
  processedSeconds: number;
  analyzedThroughSeconds?: number;
  error?: string;
}

export interface AnalysisState {
  status: 'idle' | 'starting' | 'listening' | 'stopping' | 'analyzing' | 'stopped' | 'canceled' | 'failed';
  recordingId: string | null;
  frameCount: number;
  sampleRateHz: number;
  capturedFrames: number;
  gapFrames: number;
  runs: readonly AnalysisRun[];
  error?: string;
}
