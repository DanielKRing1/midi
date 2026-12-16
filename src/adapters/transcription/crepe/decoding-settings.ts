import type { VocalAttackSettings } from './vocal-attack-detector';

/** Adapter-owned model: engine decoding, separate from downstream NoteSmoother settings. */
export interface CrepeDecodingSettings {
  confidenceThreshold: number;
  onsetFrames: number;
  /** Relative audio-level threshold before normalized pitch inference; absent disables it. */
  energyGateRatio?: number;
  releaseFrames: number;
  medianFrames: number;
  hysteresisSemitones: number;
  vocalAttacks?: VocalAttackSettings;
}

export const crepeProfiles = [
  { id: 'voice-raw-v3', label: 'Voice', description: 'Small additional average Raw F1 gain on the existing regression recordings; individual regressions remain possible.', settings: {"confidenceThreshold": 0.55, "onsetFrames": 4, "releaseFrames": 1, "medianFrames": 1, "hysteresisSemitones": 0.175, "energyGateRatio": 0.1} },
  { id: 'singing-v1', label: 'Singing attacks · trial', description: 'Adds gain-relative attack evidence for repeated syllables. Small regression-set improvement; fresh singing validation pending.', settings: { confidenceThreshold: .55, onsetFrames: 4, releaseFrames: 1, medianFrames: 1, hysteresisSemitones: .175, energyGateRatio: .1, vocalAttacks: { dipRatio: .65, reboundRatio: .8, minDipSeconds: .04, minSpacingSeconds: .18 } } },
  { id: 'voice-raw-v2', label: 'Voice', description: 'Higher average Raw note F1 on the combined public and personal regression set; some personal takes score lower.', settings: { confidenceThreshold: .55, onsetFrames: 4, releaseFrames: 1, medianFrames: 1, hysteresisSemitones: .15, energyGateRatio: .12 } },
  { id: 'voice-gated', label: 'Voice', description: 'Balanced voice detection with an adaptive audio-level gate to reduce quiet background notes.', settings: { confidenceThreshold: .7, onsetFrames: 5, releaseFrames: 1, medianFrames: 7, hysteresisSemitones: .15, energyGateRatio: .12 } },
  { id: 'original', label: 'Original', description: 'The previous CREPE settings. Faster pitch changes can create extra fragments.', settings: { confidenceThreshold: .6, onsetFrames: 2, releaseFrames: 3, medianFrames: 1, hysteresisSemitones: 0 } },
  { id: 'voice-melody-trial', label: 'Voice melody (trial)', description: 'Tuned on your Twinkle take; try 44% smoothing. Adds about 100 ms to pitch changes and may erase short ornaments. Needs more recordings to validate.', settings: { confidenceThreshold: .8, onsetFrames: 2, releaseFrames: 1, medianFrames: 9, hysteresisSemitones: .15 } },
  { id: 'voice-balanced-trial', label: 'Voice melody · balanced (trial)', description: 'Compared on two singing takes; try 64% smoothing. Can hide short pitch changes.', settings: { confidenceThreshold: .7, onsetFrames: 5, releaseFrames: 1, medianFrames: 7, hysteresisSemitones: .15 } },
] as const satisfies readonly { id: string; label: string; description: string; settings: CrepeDecodingSettings }[];

export function crepeProfile(id = 'original') {
  const profile = crepeProfiles.find(profile => profile.id === id);
  if (!profile) throw new Error(`Unknown CREPE profile: ${id}`);
  return profile;
}
