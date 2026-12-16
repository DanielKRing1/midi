import type { Transcriber } from '../../../application/interfaces/transcriber';
import type { CaptureEvent } from '../../../domain/audio';
import type { TranscriptionUpdate } from '../../../domain/analysis';
import type { WorkerRequest, WorkerResponse } from './protocol';
import type { AnalysisCapabilities, ProviderInfo } from '../../../domain/analysis';

type RequestBody = WorkerRequest extends infer Request ? Request extends { id: number } ? Omit<Request, 'id'> : never : never;

/** Adapter implementing Transcriber. Accepts local assets; owns one worker per run. */
export class WorkerTranscriber implements Transcriber {
  private worker: Worker | null = null;
  private sequence = 0;
  private pending = new Map<number, { resolve: (update: TranscriptionUpdate | null) => void; reject: (error: Error) => void; cleanup: () => void }>();

  constructor(
    readonly info: ProviderInfo,
    readonly capabilities: AnalysisCapabilities,
    readonly settings: Readonly<Record<string, string | number | boolean>>,
    private readonly createWorker: () => Worker,
    private readonly assets: { modelUrl: string; wasmRoot: string },
  ) {}

  async initialize(context: { runId: string; signal: AbortSignal; mode?: 'live' | 'recorded' }): Promise<void> {
    await this.dispose();
    context.signal.throwIfAborted();
    this.worker = this.createWorker();
    this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const pending = this.pending.get(event.data.id);
      if (!pending) return;
      this.pending.delete(event.data.id);
      pending.cleanup();
      if (event.data.error) pending.reject(new Error(event.data.error));
      else pending.resolve(event.data.update);
    };
    this.worker.onerror = (event) => this.shutdown(new Error(event.message || 'The Analysis worker stopped unexpectedly'));
    await this.request({ kind: 'initialize', runId: context.runId, mode: context.mode, settings: this.settings, modelUrl: new URL(this.assets.modelUrl, location.href).href, wasmRoot: new URL(this.assets.wasmRoot, location.href).href }, context.signal);
  }

  async push(event: CaptureEvent, signal: AbortSignal): Promise<TranscriptionUpdate | null> {
    // Transfer a copy: the original belongs to capture, replay and other engines.
    const copied = event.kind === 'audio' ? { ...event, block: { ...event.block, samples: new Float32Array(event.block.samples) } } : event;
    return this.request({ kind: 'push', event: copied }, signal, copied.kind === 'audio' ? [copied.block.samples.buffer] : []);
  }

  finish(signal: AbortSignal): Promise<TranscriptionUpdate | null> {
    return this.request({ kind: 'finish' }, signal);
  }

  async dispose(): Promise<void> {
    this.shutdown(new DOMException('Analysis stopped', 'AbortError'));
  }

  private request(body: RequestBody, signal: AbortSignal, transfer: Transferable[] = []): Promise<TranscriptionUpdate | null> {
    signal.throwIfAborted();
    const worker = this.worker;
    if (!worker) return Promise.reject(new Error('Analysis has not been initialized'));
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const abort = () => this.shutdown(new DOMException('Analysis canceled', 'AbortError'));
      signal.addEventListener('abort', abort, { once: true });
      this.pending.set(id, { resolve, reject, cleanup: () => signal.removeEventListener('abort', abort) });
      try { worker.postMessage({ ...body, id }, transfer); }
      catch (error) { this.shutdown(error instanceof Error ? error : new Error(String(error))); }
    });
  }

  private shutdown(error: Error): void {
    this.worker?.terminate();
    this.worker = null;
    for (const pending of this.pending.values()) { pending.cleanup(); pending.reject(error); }
    this.pending.clear();
  }
}
