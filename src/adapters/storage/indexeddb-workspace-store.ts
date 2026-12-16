import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { WorkspaceStore } from '../../application/interfaces/workspace-store';
import type { WorkspaceSnapshot } from '../../domain/workspace';
import type { SampleAudio } from '../../domain/samples';

interface WorkspaceDatabase extends DBSchema {
  workspace: { key: string; value: WorkspaceSnapshot };
  audio: { key: string; value: SampleAudio };
}
/** Adapter: transactional IndexedDB storage, separate from recording and application asset caches. */
export class IndexedDbWorkspaceStore implements WorkspaceStore {
  private database: Promise<IDBPDatabase<WorkspaceDatabase>> | null = null;
  constructor(private readonly name = 'midi-learning-workspace') {}
  private open() {
    this.database ??= openDB<WorkspaceDatabase>(this.name, 1, {
      upgrade(db) { db.createObjectStore('workspace'); db.createObjectStore('audio'); },
      blocking: () => { void this.close(); },
    }).catch((error: unknown) => { this.database = null; throw error; });
    return this.database;
  }
  async load(): Promise<WorkspaceSnapshot | null> {
    const saved = await (await this.open()).get('workspace', 'current');
    if (saved && (saved.version !== 1 || !saved.values || typeof saved.values !== 'object' || Array.isArray(saved.values))) {
      throw new Error('This saved workspace format is not supported. Its data has been kept.');
    }
    return saved ?? null;
  }
  async readAudio(id: string) { return (await (await this.open()).get('audio', id)) ?? null; }
  async save(snapshot: WorkspaceSnapshot, audio?: SampleAudio): Promise<void> {
    const db = await this.open(), tx = db.transaction(['workspace', 'audio'], 'readwrite');
    try {
      if (audio) await tx.objectStore('audio').put(audio, audio.id);
      const id = snapshot.chop?.audioId;
      if (id && !await tx.objectStore('audio').getKey(id)) throw new Error('Source audio has not been saved.');
      await tx.objectStore('workspace').put(snapshot, 'current');
      await tx.done;
    } catch (error) {
      try { tx.abort(); } catch { /* Already aborted. */ }
      await tx.done.catch(() => {}); throw error;
    }
  }
  async close(): Promise<void> { (await this.database)?.close(); this.database = null; }
}
