/** Model: one timestamped measurement of the helper host, never the remote phone. */
export interface HostMemorySnapshot {
  scope: 'helper-host'; totalBytes: number; availableBytes: number; freeBytes: number; measuredAtMs: number;
}
/** Reserve 3/4 of currently available RAM for concurrent apps and transient audio buffers. */
export function suggestedHostAudioBytes(snapshot: HostMemorySnapshot): number {
  return Math.floor(snapshot.availableBytes / 4 / 1048576) * 1048576;
}
