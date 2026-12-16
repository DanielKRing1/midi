import { smoothingStrengths, type SmoothingOptions } from './smoothing';
import type { NoteEvent } from './timeline';

/** Model: conservative limits for a derived view of single-note vocal passages. */
export interface StabilizationSettings {
  maxFragmentSeconds: number;
  maxGapSeconds: number;
  maxSemitoneDeviation: number;
}
export const vocalStabilization: StabilizationSettings = {
  maxFragmentSeconds: 0.12, maxGapSeconds: 0.025, maxSemitoneDeviation: 1,
};

/** Concrete algorithm: duration-weighted dominant pitch, preserving original entities unchanged.
 * Sustained changes, repeated-note boundaries, silence, and polyphonic passages remain distinct.
 * Derived groups use their first source note's ID; this is not a correction to stored predictions.
 */
export function stabilizeNotes(notes: readonly NoteEvent[], currentTime: number, settings = vocalStabilization): readonly NoteEvent[] {
  const ordered = [...notes].sort((a, b) => a.startSeconds - b.startSeconds);
  const end = (note: NoteEvent) => note.endSeconds ?? Math.max(note.startSeconds, currentTime);
  const duration = (note: NoteEvent) => Math.max(0, end(note) - note.startSeconds);
  // A chord needs independent voices; never collapse overlapping pitches into one dominant pitch.
  if (ordered.some((note, i) => i > 0 && note.startSeconds < end(ordered[i - 1]!) - 0.001)) return ordered;
  const output: NoteEvent[] = [];
  let group: NoteEvent[] = [];
  const dominant = () => {
    const weights = new Map<number, number>();
    for (const note of group) weights.set(note.midiPitch, (weights.get(note.midiPitch) ?? 0) + duration(note));
    return [...weights].sort((a, b) => b[1] - a[1])[0]![0];
  };
  const flush = () => {
    if (!group.length) return;
    const first = group[0]!;
    const last = group.at(-1)!;
    const pitch = dominant();
    output.push(group.length === 1 ? first : {
      ...first, midiPitch: pitch, endSeconds: last.endSeconds, status: last.status,
      frequencyHz: 440 * 2 ** ((pitch - 69) / 12), confidence: undefined,
    });
    group = [];
  };
  for (const note of ordered) {
    const previous = group.at(-1);
    if (previous) {
      const pitch = dominant();
      const groupDuration = end(previous) - group[0]!.startSeconds;
      const nearby = Math.abs(pitch - note.midiPitch) <= settings.maxSemitoneDeviation
        && group.every(item => Math.abs(item.midiPitch - note.midiPitch) <= 2 * settings.maxSemitoneDeviation);
      const brief = duration(note) <= settings.maxFragmentSeconds || groupDuration <= settings.maxFragmentSeconds;
      const returning = group.some(item => item.midiPitch !== pitch) && note.midiPitch === pitch;
      const repeatedOnset = previous.midiPitch === note.midiPitch;
      if (note.onsetKind === 'attack' || note.startSeconds - end(previous) > settings.maxGapSeconds || !nearby || repeatedOnset || (!brief && !returning)) flush();
    }
    group.push(note);
  }
  flush();
  return output;
}

/** Internal concrete algorithm: voice cleanup on independent pitch lanes.
 * Brief re-attacks of the same pitch may be fragments of one vocal note. Merge them
 * without collapsing a different simultaneous pitch or mutating any raw entity.
 */
function cleanVoiceNotes(notes: readonly NoteEvent[], currentTime: number, settings: StabilizationSettings, repeatTolerance: number): readonly NoteEvent[] {
  const end = (note: NoteEvent) => note.endSeconds ?? Math.max(note.startSeconds, currentTime);
  const ordered = [...notes].sort((a, b) => a.startSeconds - b.startSeconds);
  const lanes = new Map<number, { notes: NoteEvent[]; lastDuration: number }>();
  for (const note of ordered) {
    const lane = lanes.get(note.midiPitch) ?? { notes: [], lastDuration: 0 };
    const previous = lane.notes.at(-1);
    const duration = end(note) - note.startSeconds;
    const gap = previous ? note.startSeconds - end(previous) : Infinity;
    const brief = Math.min(duration, lane.lastDuration) <= settings.maxFragmentSeconds * repeatTolerance;
    const interveningPitch = previous && gap > .001 && ordered.some(other => other.midiPitch !== note.midiPitch
      && other.startSeconds >= end(previous) - .001 && end(other) <= note.startSeconds + .001);
    if (previous && note.onsetKind !== 'attack' && !interveningPitch && gap <= settings.maxGapSeconds * repeatTolerance + 1e-6 && (gap < 0 || brief)) {
      lane.notes[lane.notes.length - 1] = {
        ...previous,
        endSeconds: previous.endSeconds === null || note.endSeconds === null ? null : Math.max(previous.endSeconds, note.endSeconds),
        status: previous.status === 'provisional' || note.status === 'provisional' ? 'provisional' : 'final',
        confidence: undefined,
      };
    } else lane.notes.push(note);
    lane.lastDuration = duration;
    lanes.set(note.midiPitch, lane);
  }
  const joined = [...lanes.values()].flatMap(lane => lane.notes).sort((a, b) => a.startSeconds - b.startSeconds);
  // Only simultaneous groups bypass pitch snapping. A chord anywhere in a take must
  // not disable cleanup for unrelated single-note passages elsewhere in the take.
  const output: NoteEvent[] = [];
  let singleVoice: NoteEvent[] = [];
  const flush = () => { output.push(...stabilizeNotes(singleVoice, currentTime, settings)); singleVoice = []; };
  for (let i = 0; i < joined.length;) {
    let last = i + 1;
    let groupEnd = end(joined[i]!);
    while (last < joined.length && joined[last]!.startSeconds < groupEnd - .001) {
      groupEnd = Math.max(groupEnd, end(joined[last]!)); last++;
    }
    if (last === i + 1) singleVoice.push(joined[i]!);
    else { flush(); output.push(...joined.slice(i, last)); }
    i = last;
  }
  flush();
  return output;
}

/** Concrete algorithm: one continuous tolerance scale with fixed preset anchors.
 * 30 reproduces the original cleanup; 70 allows longer/wider vocal excursions.
 * Zero returns raw predictions. These values express tolerance, never accuracy.
 */
export function smoothNotes(notes: readonly NoteEvent[], currentTime: number, options: SmoothingOptions): readonly NoteEvent[] {
  const requested = options.preset === 'custom' || options.preset === 'recommended' ? options.strength : smoothingStrengths[options.preset];
  const strength = Number.isFinite(requested) ? Math.max(0, Math.min(100, requested)) : 0;
  if (strength === 0) return notes;
  const anchors = [
    { at: 0, maxFragmentSeconds: 0, maxGapSeconds: 0, maxSemitoneDeviation: 1 },
    { at: smoothingStrengths.light, ...vocalStabilization },
    { at: smoothingStrengths.voice, maxFragmentSeconds: .24, maxGapSeconds: .06, maxSemitoneDeviation: 2 },
    { at: 100, maxFragmentSeconds: .4, maxGapSeconds: .1, maxSemitoneDeviation: 3 },
  ];
  const index = anchors.findIndex(anchor => anchor.at >= strength);
  const upper = anchors[index]!;
  const lower = anchors[index - 1]!;
  const fraction = (strength - lower.at) / (upper.at - lower.at);
  const settings: StabilizationSettings = {
    maxFragmentSeconds: lower.maxFragmentSeconds + fraction * (upper.maxFragmentSeconds - lower.maxFragmentSeconds),
    maxGapSeconds: lower.maxGapSeconds + fraction * (upper.maxGapSeconds - lower.maxGapSeconds),
    maxSemitoneDeviation: lower.maxSemitoneDeviation + fraction * (upper.maxSemitoneDeviation - lower.maxSemitoneDeviation),
  };
  if (strength <= smoothingStrengths.light) return stabilizeNotes(notes, currentTime, settings);
  const repeatTolerance = Math.min(1, (strength - smoothingStrengths.light) / (smoothingStrengths.voice - smoothingStrengths.light));
  return cleanVoiceNotes(notes, currentTime, settings, repeatTolerance);
}
