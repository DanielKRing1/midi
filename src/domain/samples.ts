/** Model: decoded audio, owned by the chop workspace; channels share a sample clock. */
export interface SampleAudio { id: string; name: string; sampleRateHz: number; channels: Float32Array[] }
/** Entity: an editable slice keeps its ID when its boundaries change. End is exclusive. */
export interface AudioSlice { id: string; name?: string; startFrame: number; endFrame: number; modifications?: SampleModifications }
/** Model: fixed-length slices within a selected region, in seconds. */
export interface SliceSettings { startSeconds: number; endSeconds: number; lengthSeconds: number }
/** Model: each step references a complete slice, or null for an explicit rest. stepSeconds sets rest duration only (retained for saved-work compatibility). */
export interface SampleSequence { steps: (string | null)[]; stepSeconds: number }
/** Model: transport position follows the audio clock, not scheduled-ahead events. */
export interface SequenceState { playing: boolean; step: number | null; pending: boolean; position?: { sliceId: string; sourceFrame: number } | null }
/** Model: one compiled step with its full duration, shared by playback and export. */
export interface SampleStep { slice: AudioSlice | null; outputFrame: number; frameCount: number; durationFrames: number }

export function validateSampleAudio(audio: SampleAudio): void {
  if (!Number.isInteger(audio.sampleRateHz) || audio.sampleRateHz < 8000 || audio.sampleRateHz > 192000
    || !audio.channels.length || audio.channels.length > 2 || !audio.channels[0]!.length
    || audio.channels.some(channel => channel.length !== audio.channels[0]!.length)) throw new Error('Use nonempty mono or stereo audio with matching channel lengths and a supported sample rate.');
}
export function validateSlice(audio: SampleAudio, slice: AudioSlice): void {
  if (slice.modifications) validateModifications(slice.modifications);
  if (!slice.id || !Number.isInteger(slice.startFrame) || !Number.isInteger(slice.endFrame)
    || slice.startFrame < 0 || slice.endFrame <= slice.startFrame || slice.endFrame > audio.channels[0]!.length) throw new Error('Slice boundaries must be inside the audio.');
}
/** Internal model algorithm shared by live scheduling and export. */
export function compileSequence(audio: SampleAudio, slices: readonly AudioSlice[], sequence: SampleSequence): { steps: SampleStep[]; length: number; stepFrames: number } {
  validateSampleAudio(audio);
  if (!Number.isFinite(sequence.stepSeconds) || sequence.stepSeconds < .03 || sequence.stepSeconds > 4
    || !sequence.steps.length || sequence.steps.length > 64) throw new Error('Use 1–64 steps, each 30 ms to 4 seconds.');
  const map = new Map(slices.map(slice => { validateSlice(audio, slice); return [slice.id, slice]; }));
  const stepFrames = Math.round(sequence.stepSeconds * audio.sampleRateHz);
  let length = 0;
  const steps = sequence.steps.map(id => {
    const slice = id === null ? null : map.get(id);
    if (slice === undefined) throw new Error('The sequence references a missing slice.');
    const frameCount = slice ? playbackFrames(slice) : 0;
    const durationFrames = slice ? frameCount : stepFrames;
    const step = { slice, outputFrame: length, frameCount, durationFrames };
    length += durationFrames;
    return step;
  });
  return { stepFrames, length, steps };
}
/** Internal algorithm: short edge fades reduce clicks; also used for WAV export. */
export function sliceFadeFrames(frameCount: number, rate: number): number { return Math.min(Math.floor(frameCount / 2), Math.round(rate * .005)); }

/** Model: nondestructive sample changes. Stretch is a duration ratio, speed a playback rate. */
export interface SampleModifications { pitchSemitones: number; stretch: number; speed: number }
export const neutralModifications: Readonly<SampleModifications> = Object.freeze({ pitchSemitones: 0, stretch: 1, speed: 1 });
export function validateModifications(value: SampleModifications): void {
  if (!value || !Number.isFinite(value.pitchSemitones) || Math.abs(value.pitchSemitones) > 24
    || !Number.isFinite(value.stretch) || value.stretch < .25 || value.stretch > 4
    || !Number.isFinite(value.speed) || value.speed < .25 || value.speed > 4) throw new Error('Use pitch −24 to +24 semitones, stretch 25–400%, and speed 0.25–4×.');
}
export function playbackFrames(slice: AudioSlice): number {
  const m = slice.modifications ?? neutralModifications;
  return Math.max(1, Math.round((slice.endFrame - slice.startFrame) * m.stretch / m.speed));
}
/** Shift a chop as a whole without changing its source length or modifications. */
export function nudgeSlice(slice: AudioSlice, totalFrames: number, deltaFrames: number): AudioSlice {
  const length = slice.endFrame - slice.startFrame;
  const startFrame = Math.max(0, Math.min(totalFrames - length, slice.startFrame + Math.round(deltaFrames)));
  return { ...slice, startFrame, endFrame: startFrame + length };
}
/** One playback-length target, fit either by trimming the source or by time-stretching it. */
export type BeatFitMode = 'trim' | 'stretch';
export function playbackLengthRange(slice: AudioSlice, totalFrames: number, mode: BeatFitMode): { min: number; max: number } {
  const m = slice.modifications ?? neutralModifications;
  const sourceFrames = slice.endFrame - slice.startFrame;
  const frames = (length: number, stretch: number) => Math.max(1, Math.round(length * stretch / m.speed));
  return mode === 'trim'
    ? { min: frames(1, m.stretch), max: frames(totalFrames, m.stretch) }
    : { min: frames(sourceFrames, .25), max: frames(sourceFrames, 4) };
}
export function fitPlaybackLength(slice: AudioSlice, totalFrames: number, targetFrames: number, mode: BeatFitMode): AudioSlice {
  if (!Number.isFinite(targetFrames) || targetFrames <= 0) throw new Error('Enter a positive playback length.');
  const m = slice.modifications ?? neutralModifications;
  if (mode === 'stretch') {
    const stretch = Math.max(.25, Math.min(4, Math.round(targetFrames) * m.speed / (slice.endFrame - slice.startFrame)));
    return { ...slice, modifications: { ...m, stretch } };
  }
  const length = Math.max(1, Math.min(totalFrames, Math.round(Math.round(targetFrames) * m.speed / m.stretch)));
  // Anchor the start unless the target would run past the end of the recording.
  const startFrame = Math.min(slice.startFrame, totalFrames - length);
  return { ...slice, startFrame, endFrame: startFrame + length };
}
export function sourceRate(slice: AudioSlice): number { const m = slice.modifications ?? neutralModifications; return m.speed / m.stretch; }
export function isModified(slice: AudioSlice): boolean { const m = slice.modifications ?? neutralModifications; return m.pitchSemitones !== 0 || m.stretch !== 1 || m.speed !== 1; }

/** Model: read-only amplitude envelopes of selected and processed audio, on a shared seconds axis. */
export interface SampleWaveformPreview { sourceSeconds: number; outputSeconds: number; sourcePeaks: number[]; outputPeaks: number[] }
