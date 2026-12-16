/** Adapter-owned settings model for an envelope dip followed by a new vocal attack. */
export interface VocalAttackSettings {
  dipRatio: number;
  reboundRatio: number;
  minDipSeconds: number;
  minSpacingSeconds: number;
}

/** Internal concrete algorithm: causal, gain-relative RMS envelope evidence.
 * No pitch, song, key or expected note count. One instance per decoder/run.
 * A dip must persist and rebound; ordinary small amplitude modulation is ignored.
 */
export class VocalAttackDetector {
  private peak = 0;
  private dipStart: number | null = null;
  private lastAttack = -Infinity;
  private lastTime = -Infinity;

  constructor(private readonly settings: VocalAttackSettings) {}

  observe(rms: number, time: number): number | null {
    if (!Number.isFinite(rms) || !Number.isFinite(time) || rms < 0) return null;
    if (time <= this.lastTime || time - this.lastTime > .1) this.reset();
    const step = Number.isFinite(this.lastTime) ? time - this.lastTime : 0;
    this.lastTime = time;
    // Slow decay accommodates changing distance/volume without using future audio.
    this.peak = Math.max(rms, this.peak * Math.exp(-step / 1.5));
    if (this.peak < 1e-5) return null;
    if (rms < this.peak * this.settings.dipRatio) {
      this.dipStart ??= time;
      return null;
    }
    if (this.dipStart === null || rms < this.peak * this.settings.reboundRatio) return null;
    const duration = time - this.dipStart;
    this.dipStart = null;
    if (duration < this.settings.minDipSeconds || duration > .35 || time - this.lastAttack < this.settings.minSpacingSeconds) return null;
    this.lastAttack = time;
    return time;
  }

  reset(): void {
    this.peak = 0;
    this.dipStart = null;
    this.lastAttack = -Infinity;
    this.lastTime = -Infinity;
  }
}
