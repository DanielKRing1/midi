import type { AudioGap, CaptureEvent } from '../../domain/audio';

/** Internal microphone adapter helper: bounded delivery with explicit overflow gaps. */
export class CaptureBuffer implements AsyncIterable<CaptureEvent> {
  private readonly items: CaptureEvent[] = [];
  private pendingGap: AudioGap | null = null;
  private waiting: { resolve: (value: IteratorResult<CaptureEvent>) => void; reject: (error: Error) => void } | null = null;
  private closed = false;
  private error: Error | null = null;

  constructor(private readonly capacity = 64) {
    if (!Number.isInteger(capacity) || capacity < 1) throw new Error('Capture capacity must be positive.');
  }

  push(event: CaptureEvent): void {
    if (this.closed) return;
    if (this.pendingGap && this.items.length < this.capacity) {
      this.deliver({ kind: 'gap', gap: this.pendingGap });
      this.pendingGap = null;
    }
    if (this.items.length >= this.capacity) {
      const value = event.kind === 'audio' ? event.block : event.gap;
      const frameCount = event.kind === 'audio' ? event.block.samples.length : event.gap.frameCount;
      this.pendingGap = this.pendingGap
        ? { ...this.pendingGap, frameCount: this.pendingGap.frameCount + frameCount }
        : { sourceId: value.sourceId, startFrame: value.startFrame, sampleRateHz: value.sampleRateHz, frameCount, reason: 'Capture buffer overflow' };
      return;
    }
    this.deliver(event);
  }

  close(error?: Error): void {
    this.closed = true;
    this.error ??= error ?? null;
    if (this.waiting) {
      if (this.error) this.waiting.reject(this.error);
      else this.waiting.resolve({ done: true, value: undefined });
      this.waiting = null;
    }
  }

  private deliver(event: CaptureEvent): void {
    if (this.waiting) {
      this.waiting.resolve({ done: false, value: event });
      this.waiting = null;
    } else this.items.push(event);
  }

  [Symbol.asyncIterator](): AsyncIterator<CaptureEvent> {
    return {
      next: () => {
        const item = this.items.shift();
        if (item) return Promise.resolve({ done: false, value: item });
        if (this.pendingGap) {
          const gap = this.pendingGap;
          this.pendingGap = null;
          return Promise.resolve({ done: false, value: { kind: 'gap', gap } });
        }
        if (this.error) return Promise.reject(this.error);
        if (this.closed) return Promise.resolve({ done: true, value: undefined });
        return new Promise((resolve, reject) => { this.waiting = { resolve, reject }; });
      },
    };
  }
}
