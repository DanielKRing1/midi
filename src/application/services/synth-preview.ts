import type { Synthesizer } from '../interfaces/synthesizer';

/** Service: pairs UI presses/releases, including release before audio permission resolves.
 * Accepts Synthesizer. Uses preview scope only; owns no audio clock or browser resources.
 */
export class SynthPreview {
  private presses = new Map<string, string>();
  private serial = 0;
  private revision = 0;
  constructor(private readonly synth: Synthesizer) {}

  async press(key: string, midiPitch: number): Promise<void> {
    if (this.presses.has(key)) return;
    const id = `preview-${++this.serial}`;
    this.presses.set(key, id);
    try {
      await this.synth.prepare();
      if (this.presses.get(key) !== id) return;
      this.synth.start({ id, scope: 'preview', midiPitch, velocity: .8, startSeconds: this.synth.now() });
    } catch (error) {
      if (this.presses.get(key) === id) this.presses.delete(key);
      throw error;
    }
  }

  release(key: string): void {
    const id = this.presses.get(key);
    this.presses.delete(key);
    if (id) this.synth.release(id);
  }

  async tap(midiPitch: number): Promise<void> {
    const revision = this.revision, id = `preview-${++this.serial}`;
    await this.synth.prepare();
    if (revision !== this.revision) return;
    this.synth.start({ id, scope: 'preview', midiPitch, velocity: .8, startSeconds: this.synth.now(), durationSeconds: .5 });
  }

  stop(): void { ++this.revision; this.presses.clear(); this.synth.stop('preview'); }
}
