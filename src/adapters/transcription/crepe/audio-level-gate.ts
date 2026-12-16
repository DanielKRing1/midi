/** Internal concrete algorithm: gate normalized pitch inference using original RMS energy.
 * Accepts RMS and source time; returns audibility relative to a slowly decaying peak.
 * Follows microphone gain; this is not a music classifier or a calibrated noise meter.
 */
export class AudioLevelGate {
  private peak = 0;
  private lastTime: number | null = null;
  constructor(private readonly ratio: number) {}
  observe(level: number, time: number): boolean {
    const elapsed = this.lastTime === null ? 0 : Math.max(0, time - this.lastTime);
    this.peak = Math.max(level, this.peak * Math.exp(-elapsed / 5));
    this.lastTime = time;
    return level > .001 && level >= this.peak * this.ratio;
  }
  reset(): void { this.peak = 0; this.lastTime = null; }
}
