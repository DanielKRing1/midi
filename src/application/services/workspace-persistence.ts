import type { WorkspaceStore } from '../interfaces/workspace-store';
import type { WorkspaceSnapshot, WorkspaceSaveState, ChopWorkspace } from '../../domain/workspace';
import type { SampleAudio } from '../../domain/samples';
import type { AnalysisState } from '../../domain/analysis';

/** Service: hydrated workspace values and serialized autosave through WorkspaceStore.
 * New changes replace queued snapshots; PCM is written only when its immutable source changes.
 */
export class WorkspacePersistence {
  private document: WorkspaceSnapshot = { version: 1, values: {} };
  private audio: SampleAudio | null = null;
  private savedAudio: SampleAudio | null = null;
  private revision = 0;
  private committed = 0;
  private writing: Promise<void> | null = null;
  private ready = false;
  private state: WorkspaceSaveState = { status: 'saved' };
  private listeners = new Set<() => void>();
  constructor(private readonly store: WorkspaceStore) {}
  async restore(): Promise<{ snapshot: WorkspaceSnapshot; audio: SampleAudio | null }> {
    const snapshot = await this.store.load() ?? { version: 1, values: {} };
    const audio = snapshot.chop?.audioId ? await this.store.readAudio(snapshot.chop.audioId) : null;
    if (snapshot.chop?.audioId && !audio) throw new Error('Saved sample audio is missing. The workspace has been kept; retry restoration.');
    this.document = snapshot; this.audio = audio; this.savedAudio = audio; this.ready = true;
    return { snapshot, audio };
  }
  read<T>(key: string, fallback: T): T { return Object.hasOwn(this.document.values, key) ? this.document.values[key] as T : fallback; }
  set<T>(key: string, value: T): void {
    if (Object.is(this.document.values[key], value)) return;
    this.document = { ...this.document, values: { ...this.document.values, [key]: value } }; this.changed();
  }
  saveChop(chop: ChopWorkspace, audio: SampleAudio | null): void {
    const prior = this.document.chop;
    if (prior && prior.audioId === chop.audioId && prior.slices === chop.slices && prior.sequence === chop.sequence
      && prior.history === chop.history && prior.selectedId === chop.selectedId && prior.memoryBudgetBytes === chop.memoryBudgetBytes) return;
    this.audio = audio; this.document = { ...this.document, chop }; this.changed();
  }
  saveAnalysis(analysis: AnalysisState): void { this.document = { ...this.document, analysis }; this.changed(); }
  snapshot = (): WorkspaceSaveState => this.state;
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private emit(state: WorkspaceSaveState) { this.state = state; for (const listener of this.listeners) listener(); }
  private changed() {
    if (!this.ready) throw new Error('Restore the workspace before editing it.');
    ++this.revision;
    // Preserve a failed state until the user explicitly retries; never claim a failed write saved.
    if (this.state.status !== 'error') { this.emit({ status: 'saving' }); void this.flush(); }
  }
  flush(): Promise<void> {
    if (this.writing) return this.writing;
    if (this.committed === this.revision) return Promise.resolve();
    this.emit({ status: 'saving' });
    this.writing = Promise.resolve().then(async () => {
      while (this.committed !== this.revision) {
        const revision = this.revision, document = this.document, audio = this.audio;
        await this.store.save(document, audio !== this.savedAudio ? audio ?? undefined : undefined);
        this.savedAudio = audio; this.committed = revision;
      }
      this.emit({ status: 'saved' });
    }).catch((error: unknown) => { this.emit({ status: 'error', error: error instanceof Error ? error.message : 'Could not save this workspace.' }); })
      .finally(() => { this.writing = null; });
    return this.writing;
  }
}
