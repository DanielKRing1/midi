/** Model: reversible display treatment, independent of transcription engine settings.
 * Presets select fixed points on one scale; recommended and custom carry their strength (0–100).
 * Composition chooses the engine's recommendation; the smoothing algorithm stays engine-independent.
 */
export interface SmoothingOptions {
  preset: 'raw' | 'light' | 'voice' | 'recommended' | 'custom';
  strength: number;
}
export const smoothingStrengths = { raw: 0, light: 30, voice: 70 } as const;
