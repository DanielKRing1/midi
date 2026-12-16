/** Shared internal DSP owned by transcription adapters; samples remain on the capture clock. */
export class ContinuousResampler {
  private buffered = new Float32Array(0);
  private base = 0;
  private position = 0;
  private readonly radius = 16;

  constructor(private readonly inputRate: number, private readonly outputRate = 16000) {
    if (!Number.isFinite(inputRate) || inputRate <= 0) throw new Error('Invalid sample rate');
  }

  push(input: Float32Array): Float32Array {
    const joined = new Float32Array(this.buffered.length + input.length);
    joined.set(this.buffered);
    joined.set(input, this.buffered.length);
    this.buffered = joined;
    const output: number[] = [];
    const end = this.base + this.buffered.length;
    const cutoff = Math.min(1, this.outputRate / this.inputRate) * 0.94;
    while (this.position + this.radius < end) {
      const middle = Math.floor(this.position);
      let value = 0;
      let totalWeight = 0;
      for (let index = middle - this.radius + 1; index <= middle + this.radius; index++) {
        const distance = this.position - index;
        const x = Math.PI * distance * cutoff;
        const sinc = Math.abs(x) < 1e-8 ? 1 : Math.sin(x) / x;
        const window = 0.5 * (1 + Math.cos(Math.PI * distance / this.radius));
        const weight = sinc * window * cutoff;
        const sample = index < 0 ? 0 : (this.buffered[index - this.base] ?? 0);
        value += sample * weight;
        totalWeight += weight;
      }
      output.push(totalWeight ? value / totalWeight : 0);
      this.position += this.inputRate / this.outputRate;
    }
    const discard = Math.max(0, Math.floor(this.position) - this.radius - this.base);
    this.buffered = this.buffered.slice(discard);
    this.base += discard;
    return Float32Array.from(output);
  }
}
