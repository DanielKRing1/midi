import * as tf from '@tensorflow/tfjs';
import { BasicPitch, noteFramesToTime, outputToNotesPoly } from '@spotify/basic-pitch';
import type { NoteEvent } from '../../../domain/timeline';
import { recoverVoiceNotes } from './voice-recovery';
import { basicPitchProfile, type BasicPitchDecodingSettings } from './decoding-settings';

export const SAMPLE_RATE = 22050;
export const WINDOW_SAMPLES = 43844;
export const OVERLAP_SAMPLES = 7680;
export const HOP_SAMPLES = WINDOW_SAMPLES - OVERLAP_SAMPLES;
export const MAX_SECONDS = 120;

/** Internal model: canonical frame probabilities from one model window. */
export interface FramePrediction { frames: number[][]; onsets: number[][] }

/** Adapter helper: use Spotify's framing and dispose every temporary inference tensor. */
export async function predictWindow(model: BasicPitch, samples: Float32Array): Promise<FramePrediction> {
  // Weights must be loaded before the temporary scope begins. Calls are serialized in the worker.
  await model.model;
  tf.engine().startScope();
  try {
    const input = tf.tensor3d(samples, [1, WINDOW_SAMPLES, 1]);
    const [frames, onsets] = await model.evaluateSingleFrame(input, 0);
    return {
      frames: await model.unwrapOutput(frames).array(),
      onsets: await model.unwrapOutput(onsets).array(),
    };
  } finally { tf.engine().endScope(); }
}

/** Adapter helper: decode polyphonic predictions, retaining source-clock timestamps. */
export function decodeNotes(prediction: FramePrediction, origin: number, duration: number, frameOffset = 0, settings: BasicPitchDecodingSettings = basicPitchProfile().settings): Omit<NoteEvent, 'id'>[] {
  if (settings.recoveryFrameThreshold !== undefined) {
    const primarySettings = { ...settings, recoveryFrameThreshold: undefined };
    const primary = decodeNotes(prediction, origin, duration, frameOffset, primarySettings);
    const minimumFrames = settings.recoveryMinFrames ?? 8;
    const fallback = decodeNotes(prediction, origin, duration, frameOffset, {
      ...primarySettings, onsetThreshold: .5, frameThreshold: settings.recoveryFrameThreshold,
      minNoteFrames: minimumFrames, inferOnsets: true, melodiaTrick: true, energyTolerance: 11,
    });
    return recoverVoiceNotes(primary, fallback.filter(note => (note.confidence ?? 0) >= (settings.recoveryMinConfidence ?? 0)), minimumFrames / 86);
  }
  const count = Math.max(0, Math.floor(duration * 86) - frameOffset);
  if (!count || !prediction.frames.length) return [];
  // The library frequency limiter mutates rows; retain cached predictions for future revisions.
  const decodedInput = { frames: prediction.frames.slice(0, count).map(row => row.slice()), onsets: prediction.onsets.slice(0, count).map(row => row.slice()) };
  return noteFramesToTime(outputToNotesPoly(
    decodedInput.frames.slice(0, count), decodedInput.onsets.slice(0, count), settings.onsetThreshold, settings.frameThreshold, settings.minNoteFrames, settings.inferOnsets, settings.maxFrequency,
    null, settings.melodiaTrick, settings.energyTolerance,
  ).map(note => ({ ...note, startFrame: note.startFrame + frameOffset }))).map(note => ({
    midiPitch: note.pitchMidi,
    startSeconds: origin + Math.max(0, note.startTimeSeconds),
    endSeconds: origin + Math.min(duration, note.startTimeSeconds + note.durationSeconds),
    status: 'final' as const,
    confidence: note.amplitude,
  })).filter(note => note.endSeconds > note.startSeconds);
}

/** Preserve Spotify's global frame clock when decoding a sliced prediction window. */
export function predictionTime(frame: number): number {
  return noteFramesToTime([{ startFrame: frame, durationFrames: 0, pitchMidi: 21, amplitude: 0 }])[0]!.startTimeSeconds;
}
