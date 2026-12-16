import type { NoteEvent } from '../../../domain/timeline';
import type { PitchEstimate } from './signal';
import { CrepePitchFilter } from './pitch-filter';
import type { CrepeDecodingSettings } from './decoding-settings';
import { VocalAttackDetector } from './vocal-attack-detector';

/** Internal concrete decoder shared by live processing and offline configuration evaluation.
 * Accepts pitch observations and source times; emits shared note entities. No audio or I/O.
 */
export class CrepeNoteDecoder {
  private nextNoteId = 0;
  private active: NoteEvent | null = null;
  private candidate: { pitch: number; count: number; start: number; estimate: PitchEstimate } | null = null;
  private silentFrames = 0;
  private readonly pitchFilter: CrepePitchFilter;
  private readonly attacks: VocalAttackDetector | null;
  private pendingAttack: number | null = null;
  constructor(private readonly runId: string, private readonly settings: CrepeDecodingSettings) {
    this.pitchFilter = new CrepePitchFilter(settings);
    this.attacks = settings.vocalAttacks ? new VocalAttackDetector(settings.vocalAttacks) : null;
  }
  push(estimate: PitchEstimate | null, time: number, notes: Map<string, NoteEvent>, rms = 0): void {
    const attack = this.attacks?.observe(rms, time);
    if (attack !== null && attack !== undefined) this.pendingAttack = attack;
    if (this.pendingAttack !== null && time - this.pendingAttack > .1) this.pendingAttack = null;
    const pitch = this.pitchFilter.pitch(estimate, this.active?.midiPitch ?? null);
    if (pitch === null || !estimate) {
      this.candidate = null;
      this.silentFrames++;
      if (this.silentFrames >= this.settings.releaseFrames) this.finish(time - (this.settings.releaseFrames - 1) * .02, notes);
      return;
    }
    this.silentFrames = 0;
    if (pitch < 0 || pitch > 127) return;
    if (this.active && this.active.midiPitch === pitch) {
      if (this.pendingAttack !== null && this.pendingAttack - this.active.startSeconds >= (this.settings.vocalAttacks?.minSpacingSeconds ?? .15)) {
        const start = this.pendingAttack;
        this.finish(start, notes);
        this.active = { id: `${this.runId}:note:${++this.nextNoteId}`, midiPitch: pitch,
          startSeconds: start, endSeconds: null, status: 'provisional',
          frequencyHz: estimate.frequencyHz, confidence: estimate.confidence, onsetKind: 'attack' };
        notes.set(this.active.id, this.active);
        return;
      }
      this.candidate = null;
      this.active = { ...this.active, frequencyHz: estimate.frequencyHz, confidence: estimate.confidence };
      notes.set(this.active.id, this.active);
      return;
    }
    this.candidate = this.candidate?.pitch === pitch
      ? { ...this.candidate, count: this.candidate.count + 1, estimate }
      : { pitch, count: 1, start: time, estimate };
    if (this.candidate.count < this.settings.onsetFrames) return;
    const candidate = this.candidate;
    const onsetKind = this.pendingAttack !== null ? 'attack' : this.active ? 'pitch-change' : 'voicing';
    this.finish(candidate.start, notes);
    this.active = {
      id: `${this.runId}:note:${++this.nextNoteId}`,
      midiPitch: pitch,
      startSeconds: candidate.start,
      endSeconds: null,
      status: 'provisional',
      frequencyHz: estimate.frequencyHz,
      confidence: estimate.confidence,
      ...(this.attacks ? { onsetKind } : {}),
    };
    notes.set(this.active.id, this.active);
    this.candidate = null;
  }

  finish(time: number, notes: Map<string, NoteEvent>): void {
    if (this.active) {
      const note: NoteEvent = { ...this.active, endSeconds: Math.max(this.active.startSeconds, time), status: 'final' };
      notes.set(note.id, note);
      this.active = null;
    }
    this.candidate = null;
    this.silentFrames = 0;
    this.pendingAttack = null;
  }

  reset(): void { this.pitchFilter.reset(); this.attacks?.reset(); this.pendingAttack = null; }
}
