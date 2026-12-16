import type { SynthPatch, SynthScope, SynthVoice } from '../../domain/synthesizer';

/** Replaceable sound generation; no transport, note correction, or browser types.
 * prepare must be called from a user gesture before start. configure copies/validates
 * its input. Tone/effect/volume edits affect held voices; envelope edits affect new voices.
 * Release ends one gate with its envelope; stop cancels a scope including its effect tails.
 * Duplicate active IDs and invalid commands throw; releasing an absent ID is harmless.
 */
export interface Synthesizer {
  prepare(): Promise<void>;
  now(): number;
  configure(patch: SynthPatch): void;
  tailSeconds(): number;
  start(voice: SynthVoice): void;
  release(id: string): void;
  stop(scope?: SynthScope): void;
  dispose(): void;
}
