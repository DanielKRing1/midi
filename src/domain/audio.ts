/** Models for mono audio on a source's sample clock; no browser dependencies. */
export interface AudioBlock {
  sourceId: string;
  startFrame: number;
  sampleRateHz: number;
  samples: Float32Array;
}

/** Entity summary: identity is the recording ID, including older locally saved takes. */
export interface RecordingSummary {
  id: string;
  durationSeconds: number;
  status: 'recording' | 'complete' | 'partial';
  createdAt?: number;
}

export interface AudioGap {
  sourceId: string;
  startFrame: number;
  frameCount: number;
  sampleRateHz: number;
  reason: string;
}

export type CaptureEvent =
  | { kind: 'audio'; block: AudioBlock }
  | { kind: 'gap'; gap: AudioGap };

/** Each consumer owns its samples, so worker transfers cannot detach another copy. */
export function copyCaptureEvent(event: CaptureEvent): CaptureEvent {
  return event.kind === 'audio'
    ? { kind: 'audio', block: { ...event.block, samples: event.block.samples.slice() } }
    : { kind: 'gap', gap: { ...event.gap } };
}
