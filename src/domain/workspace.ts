import type { ChopHistory } from './chop-history';
import type { AnalysisState } from './analysis';
import type { AudioSlice, SampleSequence } from './samples';

/** Model: durable Chop state. Source PCM is stored separately by immutable audio ID. */
export interface ChopWorkspace {
  history?: ChopHistory;
  audioId: string | null;
  slices: AudioSlice[];
  sequence: SampleSequence;
  selectedId: string | null;
  memoryBudgetBytes: number;
}
/** Model: versioned workspace document; values hold named UI scalars/models, never runtime resources. */
export interface WorkspaceSnapshot {
  version: 1;
  values: Record<string, unknown>;
  chop?: ChopWorkspace;
  analysis?: AnalysisState;
}
/** Model: only committed transactions count as saved. */
export interface WorkspaceSaveState { status: 'saved' | 'saving' | 'error'; error?: string }
