import type { AudioSlice, SampleAudio, SliceSettings } from '../../domain/samples';
/** Replaceable boundary detection; returns references into unchanged source PCM. */
export interface AudioSlicer { slice(audio: SampleAudio, settings: SliceSettings): AudioSlice[] }
