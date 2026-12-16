/** Adapter-owned scheduling model: a minimum cadence, adapted to measured inference time.
 * Separate from decoder settings and NoteSmoother; does not alter model input framing.
 * Cadence is source-audio spacing between attempts, not end-to-end note latency.
 * Every attempt still runs the complete ML window with zero padding for missing context.
 * Early pitches can be absent or revise later, and faster attempts cost more battery/CPU.
 */
export interface BasicPitchPreviewSettings {
  minimumIntervalSeconds: number;
  inferenceBudgetMultiplier: number;
}

const standard: Readonly<BasicPitchPreviewSettings> = { minimumIntervalSeconds: .5, inferenceBudgetMultiplier: 2 };
const visualPreview: Readonly<BasicPitchPreviewSettings> = { minimumIntervalSeconds: .1, inferenceBudgetMultiplier: 1.25 };

/** Adapter helper: both worker execution and recorded run metadata use this mapping. */
export function basicPitchPreviewSettings(profileId = 'original'): Readonly<BasicPitchPreviewSettings> {
  return profileId === 'live-preview' ? visualPreview : standard;
}
