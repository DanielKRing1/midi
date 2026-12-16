import type { MemoryMonitor } from '../../application/interfaces/memory-monitor';
import type { HostMemorySnapshot } from '../../domain/host-memory';
/** HTTP adapter: reads live OS counters from the helper, without inferring client RAM. */
export class HelperMemoryMonitor implements MemoryMonitor {
  constructor(private readonly request: typeof fetch = (input, init) => fetch(input, init)) {}
  async read(signal: AbortSignal): Promise<HostMemorySnapshot> {
    const response = await this.request('/api/host-memory', { signal, cache: 'no-store', credentials: 'same-origin' });
    if (!response.ok) throw new Error('Live helper memory unavailable. Run npm run setup:audio-import on the helper host.');
    const value = await response.json() as HostMemorySnapshot;
    if (value.scope !== 'helper-host' || ![value.totalBytes, value.availableBytes, value.freeBytes, value.measuredAtMs].every(v => Number.isSafeInteger(v) && v >= 0)
      || value.totalBytes <= 0 || value.availableBytes > value.totalBytes || value.freeBytes > value.totalBytes) throw new Error('Invalid helper memory measurement.');
    signal.throwIfAborted(); return value;
  }
}
