import type { HostMemorySnapshot } from '../../domain/host-memory';
/** Replaceable device-memory reading; scope and time must accompany every measurement. */
export interface MemoryMonitor { read(signal: AbortSignal): Promise<HostMemorySnapshot> }
