/** Model: one independently shaped/tuned source; no browser types or identity.
 * Shape morphs sine → triangle → saw → square. Level is percent.
 */
export interface SynthOscillator {
  shape: number;
  semitones: number;
  cents: number;
  level: number;
}

export const synthOscillatorRanges: Record<keyof SynthOscillator, readonly [number, number]> = {
  shape: [0, 100], semitones: [-24, 24], cents: [-100, 100], level: [0, 100],
};

/** Model: portable sound settings. Percent values use 0–100; times use seconds.
 * This version describes a subtractive/FM sound palette, not a vendor preset format.
 */
export interface SynthPatch {
  version: 2;
  oscillatorA: SynthOscillator;
  oscillatorB: SynthOscillator;
  mix: number;
  brightness: number;
  resonance: number;
  width: number;
  sub: number;
  metal: number;
  motion: number;
  motionRateHz: number;
  attackSeconds: number;
  decaySeconds: number;
  sustain: number;
  releaseSeconds: number;
  echo: number;
  volume: number;
}

/** Entity: a named starting sound, identified by its catalog ID. */
export interface SynthPreset {
  id: string;
  name: string;
  description: string;
  patch: Readonly<SynthPatch>;
}

/** Scalar: separates transport voices from independently played preview voices. */
export type SynthScope = 'playback' | 'preview';

/** Model: one voice command. ID identifies this sounding occurrence, not its pitch.
 * startSeconds is absolute Synthesizer clock time; omitted duration holds until release.
 * Velocity is explicit 0–1 amplitude, never analysis confidence.
 */
export interface SynthVoice {
  id: string;
  scope: SynthScope;
  midiPitch: number;
  velocity: number;
  startSeconds: number;
  durationSeconds?: number;
}

/** Model constraints shared by controls, serialization and boundary validation. */
export const synthPatchRanges: Record<Exclude<keyof SynthPatch, 'version' | 'oscillatorA' | 'oscillatorB'>, readonly [number, number]> = {
  mix: [0, 100], brightness: [0, 100], resonance: [0, 100], width: [0, 100],
  sub: [0, 100], metal: [0, 100], motion: [0, 100], motionRateHz: [.1, 8],
  attackSeconds: [.005, 2], decaySeconds: [.02, 2], sustain: [0, 100], releaseSeconds: [.02, 3],
  echo: [0, 100], volume: [0, 100],
};

export function validateSynthPatch(patch: SynthPatch): void {
  if (patch.version !== 2) throw new Error('Unsupported sound patch version.');
  for (const oscillator of [patch.oscillatorA, patch.oscillatorB]) {
    if (!oscillator) throw new Error('Missing oscillator settings.');
    for (const [key, [min, max]] of Object.entries(synthOscillatorRanges)) {
      const value = oscillator[key as keyof SynthOscillator];
      if (!Number.isFinite(value) || value < min || value > max) throw new Error(`Invalid oscillator setting: ${key}.`);
    }
    if (!Number.isInteger(oscillator.semitones)) throw new Error('Oscillator semitones must be an integer.');
  }
  for (const [key, range] of Object.entries(synthPatchRanges)) {
    const value = patch[key as keyof typeof synthPatchRanges];
    if (!Number.isFinite(value) || value < range[0] || value > range[1]) throw new Error(`Invalid sound setting: ${key}.`);
  }
}

/** Internal model helper: isolate nested values at ownership boundaries. */
export function copySynthPatch(patch: Readonly<SynthPatch>): SynthPatch {
  return { ...patch, oscillatorA: { ...patch.oscillatorA }, oscillatorB: { ...patch.oscillatorB } };
}

const clean: SynthPatch = {
  version: 2,
  oscillatorA: { shape: 100 / 3, semitones: 0, cents: 0, level: 100 },
  oscillatorB: { shape: 200 / 3, semitones: 0, cents: 0, level: 100 },
  mix: 0, brightness: 100, resonance: 0, width: 0, sub: 0, metal: 0,
  motion: 0, motionRateHz: 1, attackSeconds: .008, decaySeconds: .15, sustain: 100,
  releaseSeconds: .025, echo: 0, volume: 60,
};

/** Models: original factory sounds, bundled with the app; no downloaded samples. */
export const synthPresets: readonly SynthPreset[] = [
  { id: 'clean', name: 'Clean tone', description: 'A plain triangle tone for hearing your detected pitches clearly.', patch: clean },
  { id: 'silk', name: 'Silk pad', description: 'Soft, wide chords with a slow entrance and gentle movement.', patch: { ...copySynthPatch(clean), oscillatorA: { ...clean.oscillatorA, shape: 56 }, brightness: 56, width: 72, motion: 22, motionRateHz: .3, attackSeconds: .55, decaySeconds: .65, sustain: 72, releaseSeconds: 1.4, echo: 22 } },
  { id: 'pluck', name: 'Bright pluck', description: 'A quick, bright attack that falls away, with a short echo.', patch: { ...copySynthPatch(clean), oscillatorA: { ...clean.oscillatorA, shape: 68 }, brightness: 76, width: 18, decaySeconds: .28, sustain: 12, releaseSeconds: .16, echo: 25 } },
  { id: 'bass', name: 'Warm bass', description: 'A rounded low sound. Try the keyboard one octave down.', patch: { ...copySynthPatch(clean), oscillatorA: { ...clean.oscillatorA, shape: 63 }, brightness: 32, resonance: 22, sub: 60, decaySeconds: .25, sustain: 68, releaseSeconds: .12 } },
  { id: 'glass', name: 'Glass bell', description: 'Metallic overtones that ring out after each note.', patch: { ...copySynthPatch(clean), oscillatorA: { ...clean.oscillatorA, shape: 0 }, metal: 48, brightness: 86, decaySeconds: 1.1, sustain: 5, releaseSeconds: .8, echo: 28 } },
  { id: 'reed', name: 'Hollow reed', description: 'A woody, hollow tone with a steady body.', patch: { ...copySynthPatch(clean), oscillatorA: { ...clean.oscillatorA, shape: 100 }, brightness: 52, resonance: 15, attackSeconds: .035, sustain: 85, releaseSeconds: .15 } },
  { id: 'lead', name: 'Wide lead', description: 'Bright, detuned voices with presence and a little echo.', patch: { ...copySynthPatch(clean), oscillatorA: { ...clean.oscillatorA, shape: 70 }, brightness: 85, width: 55, resonance: 12, decaySeconds: .15, sustain: 90, releaseSeconds: .23, echo: 18 } },
  { id: 'pulse', name: 'Moving keys', description: 'A rounded keyboard sound with a repeating filter sweep.', patch: { ...copySynthPatch(clean), oscillatorA: { ...clean.oscillatorA, shape: 48 }, brightness: 48, width: 25, motion: 75, motionRateHz: 2.2, attackSeconds: .025, decaySeconds: .4, sustain: 65, releaseSeconds: .35, echo: 15 } },
  {
    id: 'dual-lead', name: 'Wide lead · A+B', description: 'Two saw waves at equal blend; B is 9 cents sharper for a thick, shimmering lead.',
    patch: { ...copySynthPatch(clean), oscillatorA: { shape: 200 / 3, semitones: 0, cents: 0, level: 100 },
      oscillatorB: { shape: 200 / 3, semitones: 0, cents: 9, level: 100 }, mix: 50,
      brightness: 82, width: 30, resonance: 10, decaySeconds: .18, sustain: 85, releaseSeconds: .25, echo: 15 },
  },
  {
    id: 'warm-pad', name: 'Warm pad · A+B', description: 'Triangle A with a quieter saw B, detuned by −7 cents. Slow attack and release soften the blend.',
    patch: { ...copySynthPatch(clean), oscillatorA: { shape: 100 / 3, semitones: 0, cents: 0, level: 100 },
      oscillatorB: { shape: 200 / 3, semitones: 0, cents: -7, level: 65 }, mix: 35,
      brightness: 52, width: 55, motion: 15, motionRateHz: .3, attackSeconds: .45, decaySeconds: .6, sustain: 80, releaseSeconds: 1.2, echo: 20 },
  },
  {
    id: 'deep-bass', name: 'Deep bass · A+B', description: 'Saw A gives definition; sine B sits one octave below for weight. Try octave 2 or 3.',
    patch: { ...copySynthPatch(clean), oscillatorA: { shape: 200 / 3, semitones: 0, cents: 0, level: 100 },
      oscillatorB: { shape: 0, semitones: -12, cents: 0, level: 100 }, mix: 55,
      brightness: 38, resonance: 12, decaySeconds: .2, sustain: 75, releaseSeconds: .14 },
  },
  {
    id: 'octave-lead', name: 'Octave lead · A+B', description: 'Saw A with a quieter square B one octave above. One key plays both layers.',
    patch: { ...copySynthPatch(clean), oscillatorA: { shape: 200 / 3, semitones: 0, cents: 0, level: 100 },
      oscillatorB: { shape: 100, semitones: 12, cents: 0, level: 75 }, mix: 35,
      brightness: 72, width: 15, decaySeconds: .18, sustain: 80, releaseSeconds: .2, echo: 12 },
  },
  {
    id: 'fifth-lead', name: 'Fifth lead · A+B', description: 'Saw A with saw B seven semitones above. Each key produces a root and fifth harmony.',
    patch: { ...copySynthPatch(clean), oscillatorA: { shape: 200 / 3, semitones: 0, cents: 0, level: 100 },
      oscillatorB: { shape: 200 / 3, semitones: 7, cents: 0, level: 85 }, mix: 40,
      brightness: 75, width: 20, decaySeconds: .2, sustain: 85, releaseSeconds: .3, echo: 15 },
  },
  { id: 'init', name: 'Init sound', description: 'A pure sine wave. Choose two waves, tune them and blend your own sound.', patch: { ...copySynthPatch(clean), oscillatorA: { ...clean.oscillatorA, shape: 0 } } },
];
