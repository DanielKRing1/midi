declare module 'soundtouchjs' {
  export class SoundTouch {
    pitchSemitones: number; tempo: number; rate: number;
    stretch: { setParameters(rate: number, sequenceMs: number, seekWindowMs: number, overlapMs: number): void };
  }
  export class SimpleFilter {
    constructor(source: { extract(target: Float32Array, frames: number, position: number): number }, pipe: SoundTouch);
    extract(target: Float32Array, frames: number): number;
  }
}
