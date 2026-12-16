import type { WorkspaceSnapshot } from '../../domain/workspace';
import type { SampleAudio } from '../../domain/samples';

/** Durable workspace capability. Save atomically commits metadata and optional new source PCM.
 * Omitted audio preserves the stored source. Failures must leave the previous document intact.
 */
export interface WorkspaceStore {
  load(): Promise<WorkspaceSnapshot | null>;
  readAudio(id: string): Promise<SampleAudio | null>;
  save(snapshot: WorkspaceSnapshot, audio?: SampleAudio): Promise<void>;
}
