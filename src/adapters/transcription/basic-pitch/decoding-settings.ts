/** Adapter-owned settings model: decoder parameters, separate from NoteSmoother. */
export interface BasicPitchDecodingSettings {
  onsetThreshold: number;
  frameThreshold: number;
  minNoteFrames: number;
  inferOnsets: boolean;
  maxFrequency: number | null;
  melodiaTrick: boolean;
  energyTolerance: number;
  /** Voice fallback fills uncovered intervals without replacing primary detections. */
  recoveryFrameThreshold?: number;
  recoveryMinFrames?: number;
  recoveryMinConfidence?: number;
}

const fallbackDefaults = { melodiaTrick: true, energyTolerance: 11 } as const;

export const basicPitchProfiles = [
  { id: 'voice-raw-v3', label: 'Voice', description: 'Small additional average Raw F1 gain on the existing regression recordings; individual regressions remain possible.', settings: {"onsetThreshold": 0.7, "frameThreshold": 0.175, "minNoteFrames": 9, "inferOnsets": false, "maxFrequency": 1500, "melodiaTrick": false, "energyTolerance": 9, "recoveryFrameThreshold": 0.375, "recoveryMinFrames": 12, "recoveryMinConfidence": 0.3} },
  { id: 'voice-raw-v2', label: 'Voice', description: 'Higher average Raw note F1 on the combined public and personal regression set; can produce more extra notes.', settings: { onsetThreshold: .7, frameThreshold: .175, minNoteFrames: 9, inferOnsets: false, maxFrequency: 3000, melodiaTrick: false, energyTolerance: 9, recoveryFrameThreshold: .4, recoveryMinFrames: 8, recoveryMinConfidence: .3 } },
  { id: 'voice-vocadito', label: 'Voice', description: 'Validated on reserved Vocadito singers. Recovers shorter supported notes; recommended smoothing 30%.', settings: { onsetThreshold: .7, frameThreshold: .175, minNoteFrames: 18, inferOnsets: false, maxFrequency: 3000, melodiaTrick: false, energyTolerance: 16, recoveryFrameThreshold: .4, recoveryMinFrames: 8, recoveryMinConfidence: .3 } },
  { id: 'voice-recovery', label: 'Voice', description: 'Keeps primary voice detections and fills gaps from sustained secondary evidence. May still miss or add notes.', settings: { onsetThreshold: .7, frameThreshold: .175, minNoteFrames: 18, inferOnsets: false, maxFrequency: 3000, melodiaTrick: false, energyTolerance: 16, recoveryFrameThreshold: .4, recoveryMinFrames: 14, recoveryMinConfidence: .3 } },
  { id: 'original', label: 'Original · sensitive', description: 'The previous settings. Includes more short notes and weak attacks.', settings: { ...fallbackDefaults, onsetThreshold: .25, frameThreshold: .25, minNoteFrames: 5, inferOnsets: true, maxFrequency: null } },
  { id: 'website', label: 'Spotify website', description: 'Spotify’s website defaults. Ignores notes shorter than about 128 ms.', settings: { ...fallbackDefaults, onsetThreshold: .5, frameThreshold: .3, minNoteFrames: 11, inferOnsets: true, maxFrequency: 3000 } },
  { id: 'held', label: 'Held notes', description: 'Fewer splits from weak attacks. A candidate for held humming notes.', settings: { ...fallbackDefaults, onsetThreshold: .65, frameThreshold: .3, minNoteFrames: 11, inferOnsets: true, maxFrequency: 3000 } },
  { id: 'held-strict', label: 'Held notes · stronger', description: 'Also requires stronger sustained pitch evidence. Matched CREPE closely on your 15-second take; may miss quiet or short notes.', settings: { ...fallbackDefaults, onsetThreshold: .65, frameThreshold: .4, minNoteFrames: 11, inferOnsets: true, maxFrequency: 3000 } },
  { id: 'humming-long', label: 'Humming · longer notes (trial)', description: 'The final ten-take tuning candidate. Requires notes of about 197 ms; can miss faster notes. Pitch mistakes remain possible.', settings: { ...fallbackDefaults, onsetThreshold: .5, frameThreshold: .3, minNoteFrames: 17, inferOnsets: true, maxFrequency: 3000 } },
  { id: 'voice-melody-trial', label: 'Voice melody (trial)', description: 'For articulated voice; try Raw (0%) smoothing. May miss notes or cut long live notes short. Reanalyze saved audio for held notes.', settings: { onsetThreshold: .7, frameThreshold: .175, minNoteFrames: 18, inferOnsets: false, maxFrequency: 3000, melodiaTrick: false, energyTolerance: 16 } },
  { id: 'birthday-melody-trial', label: 'Birthday melody (trial)', description: 'Tuned for the Birthday take; try 61% smoothing. Performs worse on Twinkle and may cut long live notes short.', settings: { onsetThreshold: .35, frameThreshold: .4, minNoteFrames: 2, inferOnsets: true, maxFrequency: 3000, melodiaTrick: false, energyTolerance: 5 } },
  { id: 'live-preview', label: 'Live preview', description: 'Fast visual feedback, including tiny notes and fragments. Try Raw (0%) smoothing. Update speed depends on your device; recent notes can change.', settings: { onsetThreshold: .2, frameThreshold: .2, minNoteFrames: 1, inferOnsets: true, maxFrequency: 3000, melodiaTrick: true, energyTolerance: 2 } },
] as const satisfies readonly { id: string; label: string; description: string; settings: BasicPitchDecodingSettings }[];

export function basicPitchProfile(id = 'original') {
  const profile = basicPitchProfiles.find(profile => profile.id === id);
  if (!profile) throw new Error(`Unknown Basic Pitch profile: ${id}`);
  return profile;
}
