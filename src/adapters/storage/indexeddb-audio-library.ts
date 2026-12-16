import { openDB } from 'idb';
import type { DBSchema, IDBPDatabase } from 'idb';
import type { AudioLibrary } from '../../application/interfaces/audio-library';
import { copyCaptureEvent, type CaptureEvent, type RecordingSummary } from '../../domain/audio';

interface Recording {
  id: string;
  status: 'recording' | 'complete' | 'partial';
  eventCount: number;
  createdAt?: number;
}

interface AudioDatabase extends DBSchema {
  recordings: { key: string; value: Recording };
  blocks: { key: [string, number]; value: { recordingId: string; sequence: number; event: CaptureEvent } };
}

/** Adapter: AudioLibrary over local IndexedDB. Each append is a committed transaction. */
export class IndexedDbAudioLibrary implements AudioLibrary {
  private database: Promise<IDBPDatabase<AudioDatabase>> | null = null;

  constructor(private readonly name = 'midi-learning-audio') {}

  private open(): Promise<IDBPDatabase<AudioDatabase>> {
    this.database ??= openDB<AudioDatabase>(this.name, 1, {
      upgrade(db) {
        db.createObjectStore('recordings', { keyPath: 'id' });
        db.createObjectStore('blocks', { keyPath: ['recordingId', 'sequence'] });
      },
      blocking: () => { void this.database?.then((db) => db.close()); this.database = null; },
    }).catch((error: unknown) => { this.database = null; throw error; });
    return this.database;
  }

  async create(recordingId: string): Promise<void> {
    const db = await this.open();
    await db.add('recordings', { id: recordingId, status: 'recording', eventCount: 0, createdAt: Date.now() });
  }

  async append(recordingId: string, event: CaptureEvent): Promise<void> {
    const ownedEvent = copyCaptureEvent(event);
    const db = await this.open();
    const tx = db.transaction(['recordings', 'blocks'], 'readwrite');
    try {
      const recording = await tx.objectStore('recordings').get(recordingId);
      if (!recording || recording.status !== 'recording') throw new Error('Recording is not open.');
      await tx.objectStore('blocks').add({ recordingId, sequence: recording.eventCount, event: ownedEvent });
      await tx.objectStore('recordings').put({ ...recording, eventCount: recording.eventCount + 1 });
      await tx.done;
    } catch (error) {
      try { tx.abort(); } catch { /* A failed transaction may already be closed. */ }
      await tx.done.catch(() => {});
      throw error;
    }
  }

  async finish(recordingId: string, status: 'complete' | 'partial'): Promise<void> {
    const db = await this.open();
    const tx = db.transaction('recordings', 'readwrite');
    try {
      const recording = await tx.store.get(recordingId);
      if (!recording) throw new Error('Recording does not exist.');
      if (recording.status !== 'recording' && recording.status !== status) {
        throw new Error('Recording is already finalized with a different status.');
      }
      await tx.store.put({ ...recording, status });
      await tx.done;
    } catch (error) {
      try { tx.abort(); } catch { /* A failed transaction may already be closed. */ }
      await tx.done.catch(() => {});
      throw error;
    }
  }

  async *read(recordingId: string): AsyncIterable<CaptureEvent> {
    const db = await this.open();
    const recording = await db.get('recordings', recordingId);
    if (!recording) throw new Error('Recording does not exist.');
    // Read separately: consumers may await inference without holding an IDB transaction open.
    for (let sequence = 0; sequence < recording.eventCount; sequence++) {
      const block = await db.get('blocks', [recordingId, sequence]);
      if (!block) throw new Error('Saved audio is incomplete.');
      yield block.event;
    }
  }

  async list(): Promise<readonly RecordingSummary[]> {
    const db = await this.open();
    const recordings = await db.getAll('recordings');
    const summaries = await Promise.all(recordings.filter(recording => recording.eventCount > 0).map(async recording => {
      const last = await db.get('blocks', [recording.id, recording.eventCount - 1]);
      if (!last) throw new Error('Saved audio is incomplete.');
      const event = last.event;
      const data = event.kind === 'audio' ? event.block : event.gap;
      const length = event.kind === 'audio' ? event.block.samples.length : event.gap.frameCount;
      return { id: recording.id, durationSeconds: (data.startFrame + length) / data.sampleRateHz, status: recording.status, createdAt: recording.createdAt };
    }));
    return summaries.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  }

  async close(): Promise<void> {
    const db = await this.database;
    db?.close();
    this.database = null;
  }
}
