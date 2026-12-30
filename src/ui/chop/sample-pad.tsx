import type { ButtonHTMLAttributes } from 'react';
import { isModified, neutralModifications, playbackFrames, type AudioSlice, type SampleAudio } from '../../domain/samples';
import styles from './sample-pad.module.css';

/** UI adapter shared by picker and loop occurrences. Emits actions; owns no audio or slice edits. */
export function SamplePad({ audio, slice, name, disabled, selected, playing, editing, beatsMode, bpm, audition, reorder, onEdit, onRemove, onRandom, onDuplicate, onRepeat }: {
  audio: SampleAudio; slice: AudioSlice; name: string; disabled: boolean; selected: boolean; playing: boolean; editing: boolean;
  beatsMode: boolean; bpm: number; audition?: ButtonHTMLAttributes<HTMLButtonElement>; reorder: ButtonHTMLAttributes<HTMLButtonElement>;
  onEdit?: () => void; onRemove: () => void; onRandom?: () => void; onDuplicate?: () => void; onRepeat?: () => void;
}) {
  const m = slice.modifications ?? neutralModifications;
  const duration = playbackFrames(slice) / audio.sampleRateHz * (beatsMode ? bpm / 60 : 1000);
  return <article className={`${styles.card} ${selected ? styles.selected : ''} ${playing ? styles.playing : ''}`} aria-label={name} data-selected={selected} data-playing={playing}>
    <div className={styles.heading}>
      <button {...reorder} className={styles.handle} disabled={disabled} title="Drag to reorder. Keyboard: Space, arrows, Enter.">
        <svg width="14" height="16" viewBox="0 0 14 16" aria-hidden="true">{[4, 8, 12].flatMap(y => [4, 10].map(x => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.2" fill="currentColor" />))}</svg>
      </button>
      <button className={styles.remove} disabled={disabled} aria-label={`Delete ${name}`} title={`Delete ${name}`} onClick={onRemove}>
        <svg width="14" height="16" viewBox="0 0 16 18" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 4h12M6 4V2h4v2M4 4l1 12h6l1-12M7 7v6M9 7v6" /></svg>
      </button>
    </div>
    <button {...audition} className={styles.play} disabled={disabled} data-sample-id={slice.id} data-playback-mode="tap" aria-label={`Play ${name}`}>
      <strong><span aria-hidden="true">▶</span> {name}</strong>
      <span>{Number(duration.toFixed(2))} {beatsMode ? 'beats' : 'ms'}</span>
      {isModified(slice) && <small>{[m.pitchSemitones !== 0 ? `${m.pitchSemitones > 0 ? '+' : ''}${m.pitchSemitones} st` : '', m.stretch !== 1 ? `${Number((m.stretch * 100).toFixed(2))}%` : '', m.speed !== 1 ? `${m.speed}×` : ''].filter(Boolean).join(' · ')}</small>}
      <small>Tap to play · hold to loop</small>
    </button>
    {(onEdit || onRandom || onDuplicate || onRepeat) && <div className={styles.actions}>
      {onEdit && <button disabled={disabled && !editing} aria-label={`Edit ${name}`} aria-expanded={editing} aria-controls={editing ? 'sample-editor' : undefined} onClick={onEdit}>{editing ? 'Close' : 'Edit'}</button>}
      {onDuplicate && <button disabled={disabled} aria-label={`Duplicate ${name}`} title="Create an independent copy in Sample Chopper" onClick={onDuplicate}>Duplicate</button>}
      {onRepeat && <button disabled={disabled} aria-label={`Repeat ${name}`} title="Insert another occurrence of this same sample" onClick={onRepeat}>Repeat</button>}
      {onRandom && <button disabled={disabled} aria-label={`Randomize ${name}`} title="New position in the source, same sample length" onClick={onRandom}>Random</button>}

    </div>}
  </article>;
}
