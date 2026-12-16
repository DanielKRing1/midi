import type { CrepeDecodingSettings } from './decoding-settings';
import type { PitchEstimate } from './signal';

/** Internal concrete algorithm: causal median and hysteresis before note segmentation.
 * Accepts the adapter's settings model and pitch observations; never uses melody/key data.
 */
export class CrepePitchFilter {
  private history: number[] = [];
  constructor(private readonly settings: CrepeDecodingSettings) {}

  pitch(estimate: PitchEstimate | null, activePitch: number | null): number | null {
    if (!estimate || estimate.confidence < this.settings.confidenceThreshold) {
      this.reset();
      return null;
    }
    let pitch = 69 + 12 * Math.log2(estimate.frequencyHz / 440);
    this.history.push(pitch);
    if (this.history.length > this.settings.medianFrames) this.history.shift();
    if (this.history.length > 1) {
      const sorted = [...this.history].sort((a, b) => a - b);
      pitch = sorted[Math.floor(sorted.length / 2)]!;
    }
    return activePitch !== null && Math.abs(pitch - activePitch) < .5 + this.settings.hysteresisSemitones
      ? activePitch : Math.round(pitch);
  }

  reset(): void { this.history = []; }
}
