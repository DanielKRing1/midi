import type { AnalysisCapabilities, ProviderInfo, TranscriptionUpdate } from '../../domain/analysis';
import type { CaptureEvent } from '../../domain/audio';

/** Run-scoped analysis capability; adapters own processing, note IDs, and workers. */
export interface Transcriber {
  readonly info: ProviderInfo;
  readonly capabilities: AnalysisCapabilities;
  readonly settings?: Readonly<Record<string, string | number | boolean>>;
  initialize(context: { runId: string; signal: AbortSignal; mode?: 'live' | 'recorded' }): Promise<void>;
  push(event: CaptureEvent, signal: AbortSignal): Promise<TranscriptionUpdate | null>;
  finish(signal: AbortSignal): Promise<TranscriptionUpdate | null>;
  /** Promptly terminate resources and outstanding initialization/inference requests. */
  dispose(): Promise<void>;
}
