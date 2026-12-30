import { compileSequence, validateSlice, type AudioSlice, type SampleAudio, type SampleSequence } from './samples';

/** Model: edit-only state; immutable audio, selection and viewport are excluded. */
export interface ChopEditState { slices: AudioSlice[]; sequence: SampleSequence }
/** Oneof model: every operation has a specific, required payload. */
export type ChopAction =
  | { type: 'modify-sample'; sampleId: string }
  | { type: 'trim-sample'; sampleId: string }
  | { type: 'randomize-sample'; sampleId: string }
  | { type: 'rename-sample'; sampleId: string; name: string }
  | { type: 'duplicate-sample'; sourceId: string; sample: AudioSlice; index: number }
  | { type: 'add-sample'; sample: AudioSlice; index: number }
  | { type: 'delete-sample'; sample: AudioSlice; index: number }
  | { type: 'move-sample'; sampleId: string; from: number; to: number }
  | { type: 'add-loop-entry'; index: number; sampleId: string | null }
  | { type: 'repeat-loop-entry'; index: number; sampleId: string | null }
  | { type: 'remove-loop-entry'; index: number; sampleId: string | null }
  | { type: 'move-loop-entry'; from: number; to: number }
  | { type: 'shuffle-loop'; order: (string | null)[] }
  | { type: 'repeat-loop'; entries: (string | null)[] }
  | { type: 'clear-loop'; entries: (string | null)[] }
  | { type: 'replace-samples'; samples: AudioSlice[] }
  | { type: 'replace-loop'; sequence: SampleSequence };
/** Before/after are required for every variant; complete snapshots make compound restoration atomic. */
export type ChopEdit = ChopAction & { before: ChopEditState; after: ChopEditState };
export interface ChopHistory { version: 1; sourceId: string | null; entries: ChopEdit[]; cursor: number; pending: { action: ChopAction; before: ChopEditState } | null }
export const emptyHistory = (sourceId: string | null): ChopHistory => ({ version: 1, sourceId, entries: [], cursor: 0, pending: null });
export const sameEditState = (a: ChopEditState, b: ChopEditState): boolean => JSON.stringify(a) === JSON.stringify(b);
export function appendEdit(history: ChopHistory, action: ChopAction, before: ChopEditState, after: ChopEditState): ChopHistory {
  if (sameEditState(before, after)) return { ...history, pending: null };
  const entries = [...history.entries.slice(0, history.cursor), { ...action, before, after }].slice(-50);
  return { ...history, entries, cursor: entries.length, pending: null };
}
export function editLabel(action: ChopAction, state: ChopEditState): string {
  const sample = (id: string) => state.slices.find(s => s.id === id)?.name ?? `Sample ${Math.max(0, state.slices.findIndex(s => s.id === id)) + 1}`;
  switch (action.type) {
    case 'rename-sample': return `rename ${sample(action.sampleId)}`;
    case 'modify-sample': return `modify ${sample(action.sampleId)}`;
    case 'trim-sample': return `trim ${sample(action.sampleId)}`;
    case 'randomize-sample': return `randomize ${sample(action.sampleId)}`;
    case 'duplicate-sample': return `duplicate ${sample(action.sourceId)}`;
    case 'add-sample': return 'add sample';
    case 'delete-sample': return `delete ${action.sample.name ?? `Sample ${action.index + 1}`}`;
    case 'move-sample': return `move ${sample(action.sampleId)}`;
    case 'add-loop-entry': return 'add loop entry';
    case 'repeat-loop-entry': return action.sampleId === null ? 'repeat rest' : `repeat ${sample(action.sampleId)}`;
    case 'remove-loop-entry': return 'remove loop entry';
    case 'move-loop-entry': return 'move loop entry';
    case 'shuffle-loop': return 'shuffle loop';
    case 'repeat-loop': return 'repeat loop';
    case 'clear-loop': return 'clear loop';
    case 'replace-samples': return 'slice samples';
    case 'replace-loop': return 'replace loop';
    default: { const unreachable: never = action; throw new Error(`Unsupported edit: ${JSON.stringify(unreachable)}`); }
  }
}
export function validateHistory(history: ChopHistory, audio: SampleAudio | null, current: ChopEditState): void {
  if (history.version !== 1 || history.sourceId !== (audio?.id ?? null) || !Array.isArray(history.entries) || history.entries.length > 50 || !Number.isInteger(history.cursor) || history.cursor < 0 || history.cursor > history.entries.length) throw new Error('Invalid saved undo history.');
  const check = (state: ChopEditState) => {
    if (!Array.isArray(state.slices) || !Array.isArray(state.sequence.steps) || state.sequence.steps.length > 64 || !Number.isFinite(state.sequence.stepSeconds) || state.sequence.stepSeconds < .03 || state.sequence.stepSeconds > 4) throw new Error('Invalid history edit state.');
    if (!audio) { if (state.slices.length || state.sequence.steps.length) throw new Error('Undo history needs source audio.'); return; }
    if (new Set(state.slices.map(s => s.id)).size !== state.slices.length || state.slices.length > 128) throw new Error('Invalid history samples.');
    state.slices.forEach(slice => validateSlice(audio, slice));
    if (state.sequence.steps.length) compileSequence(audio, state.slices, state.sequence);
  };
  const actionCheck = (action: ChopAction, before: ChopEditState) => {
    const require = (valid: boolean) => { if (!valid) throw new Error('Invalid saved edit payload.'); };
    const index = (n: number, length: number, insert = false) => Number.isInteger(n) && n >= 0 && n < length + (insert ? 1 : 0);
    switch (action.type) {
      case 'rename-sample': require(typeof action.name === 'string' && action.name.trim().length > 0 && action.name.length <= 80); require(before.slices.some(s => s.id === action.sampleId)); break;
      case 'modify-sample': case 'trim-sample': case 'randomize-sample': require(before.slices.some(s => s.id === action.sampleId)); break;
      case 'duplicate-sample': require(before.slices.some(s => s.id === action.sourceId && s.startFrame === action.sample.startFrame && s.endFrame === action.sample.endFrame)); require(index(action.index, before.slices.length, true) && !before.slices.some(s => s.id === action.sample.id)); if (audio) validateSlice(audio, action.sample); break;
      case 'add-sample': require(index(action.index, before.slices.length, true) && !before.slices.some(s => s.id === action.sample.id)); if (audio) validateSlice(audio, action.sample); break;
      case 'delete-sample': require(index(action.index, before.slices.length) && JSON.stringify(before.slices[action.index]) === JSON.stringify(action.sample)); break;
      case 'move-sample': require(index(action.from, before.slices.length) && index(action.to, before.slices.length) && before.slices[action.from]?.id === action.sampleId); break;
      case 'add-loop-entry': require(index(action.index, before.sequence.steps.length, true) && (action.sampleId === null || before.slices.some(s => s.id === action.sampleId))); break;
      case 'repeat-loop-entry': require(index(action.index, before.sequence.steps.length) && before.sequence.steps[action.index] === action.sampleId); break;
      case 'remove-loop-entry': require(index(action.index, before.sequence.steps.length) && before.sequence.steps[action.index] === action.sampleId); break;
      case 'move-loop-entry': require(index(action.from, before.sequence.steps.length) && index(action.to, before.sequence.steps.length)); break;
      case 'shuffle-loop': require(Array.isArray(action.order) && JSON.stringify([...action.order].sort()) === JSON.stringify([...before.sequence.steps].sort())); break;
      case 'repeat-loop': case 'clear-loop': require(JSON.stringify(action.entries) === JSON.stringify(before.sequence.steps)); break;
      case 'replace-samples': require(Array.isArray(action.samples)); break;
      case 'replace-loop': require(Array.isArray(action.sequence.steps)); break;
      default: { const unreachable: never = action; throw new Error(`Unsupported saved edit: ${JSON.stringify(unreachable)}`); }
    }
  };
  for (const [i, entry] of history.entries.entries()) {
    check(entry.before); check(entry.after); actionCheck(entry, entry.before);
    if (i && !sameEditState(history.entries[i - 1]!.after, entry.before)) throw new Error('Undo history is inconsistent.');
  }
  if (history.pending) { check(history.pending.before); actionCheck(history.pending.action, history.pending.before); }
  const expected = history.cursor ? history.entries[history.cursor - 1]!.after : history.entries[0]?.before;
  if (expected && !sameEditState(expected, history.pending?.before ?? current)) throw new Error('Undo history does not match samples.');
}
