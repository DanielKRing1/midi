import { useEffect, useMemo, useRef, type ButtonHTMLAttributes, type PointerEvent } from 'react';
import { neutralModifications, nudgeSlice, playbackFrames, playbackLengthRange, fitPlaybackLength, type BeatFitMode, type SampleWaveformPreview, type SampleModifications, type AudioSlice, type SampleAudio, type SequenceState } from '../../domain/samples';
import type { WorkspacePersistence } from '../../application/services/workspace-persistence';
import { useWorkspaceState } from '../persistence/workspace-state';
import { useWaveformZoom } from './use-waveform-zoom';
import { ProcessedWaveform } from './processed-waveform';
import { ModificationControl } from './modification-control';
import { NumberField } from './number-field';
import styles from './sample-editor.module.css';

/** UI adapter: one source waveform editor for the selected AudioSlice entity.
 * Accepts persisted view state and transport position; delegates edits/playback to its parent service.
 */
export function SampleEditor({ audio, slice, name, onRename, persistence, disabled, beatsMode, bpm, position, onTimeMode, onBpm, onClose, onBeginEdit, onEndEdit, onEdit, onFitBeats, onModify, previewSample, audition, onStop }: {
  audio: SampleAudio; slice: AudioSlice; name: string; onRename: (name: string) => void; persistence: WorkspacePersistence; disabled: boolean;
  beatsMode: boolean; bpm: number; position: SequenceState['position'];
  onTimeMode: (beats: boolean) => void; onBpm: (bpm: number) => void;
  onBeginEdit: (type?: 'trim-sample' | 'modify-sample') => void; onEndEdit: (cancel?: boolean) => void;
  previewSample: (slice: AudioSlice) => SampleWaveformPreview;
  onFitBeats: (beats: number, mode: BeatFitMode) => void; onModify: (value: SampleModifications) => void; onClose: () => void; onEdit: (start: number, end: number) => void; audition: ButtonHTMLAttributes<HTMLButtonElement>; onStop: () => void;
}) {
  const [nameDraft, setNameDraft] = useWorkspaceState(persistence, `chop.name.${slice.id}`, { source: name, text: name });
  const commitName = () => { const value = nameDraft.source === name ? nameDraft.text : name; onRename(value); setNameDraft({ source: value.trim() || name, text: value.trim() || name }); };
  const modifications = slice.modifications ?? neutralModifications;
  const [nudgeBeats, setNudgeBeats] = useWorkspaceState(persistence, 'chop.nudge.beats', 1 / 16);
  const [nudgeMs, setNudgeMs] = useWorkspaceState(persistence, 'chop.nudge.ms', 10);
  const [fitMode, setFitMode] = useWorkspaceState<BeatFitMode>(persistence, 'chop.beatFitMode', 'trim');
  const rate = audio.sampleRateHz, total = audio.channels[0]!.length;
  const fit = () => {
    const size = Math.min(total, Math.max(rate * .25, (slice.endFrame - slice.startFrame) * 2));
    const low = Math.max(0, Math.min(total - size, (slice.startFrame + slice.endFrame - size) / 2));
    return { low, high: low + size };
  };
  // Local model: source-frame viewport, persisted separately for each source and sample.
  const [view, setView] = useWorkspaceState(persistence, `chop.editor.view.${audio.id}.${slice.id}`, fit());
  const span = Math.max(1, view.high - view.low), start = slice.startFrame / rate, end = slice.endFrame / rate;
  const previousBounds = useRef({ start: slice.startFrame, end: slice.endFrame });
  useEffect(() => {
    const changed = previousBounds.current.start !== slice.startFrame || previousBounds.current.end !== slice.endFrame;
    previousBounds.current = { start: slice.startFrame, end: slice.endFrame };
    // A randomized sample can jump outside the current view; keep its new position visible.
    if (changed && (slice.endFrame <= view.low || slice.startFrame >= view.high)) {
      const size = Math.min(total, Math.max(span, (slice.endFrame - slice.startFrame) * 2));
      const low = Math.max(0, Math.min(total - size, (slice.startFrame + slice.endFrame - size) / 2));
      setView({ low, high: low + size });
    }
  }, [slice.startFrame, slice.endFrame, view.low, view.high, span, total, setView]);
  const waveRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<{ kind: 'start' | 'end'; start: number; end: number; pointer: number } | null>(null);
  const wave = useMemo(() => {
    const samples = audio.channels[0]!, size = Math.max(1, span / 500);
    return Array.from({ length: 500 }, (_, i) => {
      let peak = 0;
      for (let j = Math.floor(view.low + i * size); j < Math.min(total, view.low + (i + 1) * size); j += Math.max(1, Math.floor(size / 64))) peak = Math.max(peak, Math.abs(samples[j]!));
      return `M${i * 2 + 1},${100 - peak * 90}v${Math.max(1, peak * 180)}`;
    }).join(' ');
  }, [audio, span, total, view.low]);
  const percent = (frame: number) => (frame - view.low) / span * 100;
  const frameAt = (clientX: number) => {
    const bounds = waveRef.current!.getBoundingClientRect();
    return Math.max(0, Math.min(total - 1, Math.round(view.low + Math.max(0, Math.min(1, (clientX - bounds.left) / bounds.width)) * span)));
  };
  function begin(event: PointerEvent<HTMLElement>, kind: 'start' | 'end') {
    if (disabled || event.button !== 0) return;
    event.preventDefault(); event.stopPropagation(); event.currentTarget.focus({ preventScroll: true });
    onBeginEdit();
    gesture.current = { kind, start: slice.startFrame, end: slice.endFrame, pointer: event.pointerId };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function move(event: PointerEvent<HTMLElement>) {
    event.stopPropagation();
    const held = gesture.current; if (!held || held.pointer !== event.pointerId || disabled) return;
    const frame = frameAt(event.clientX);
    if (held.kind === 'start') onEdit(Math.min(frame, held.end - 1) / rate, held.end / rate);
    else onEdit(held.start / rate, Math.max(frame, held.start + 1) / rate);
  }
  function finish(cancel = false) {
    const held = gesture.current; gesture.current = null;
    if (held) onEndEdit(cancel);
  }
  const dragEvents = { onPointerMove: move, onPointerUp: () => finish(), onPointerCancel: () => finish(true), onLostPointerCapture: () => finish(true) };
  const minimumSpan = Math.min(rate * .02, total);
  const zoomRange = Math.log(total / minimumSpan);
  const zoomValue = zoomRange ? Math.max(0, Math.min(100, Math.log(total / span) / zoomRange * 100)) : 0;
  const zoom = (value: number) => {
    const size = total * Math.exp(-zoomRange * value / 100);
    const low = Math.max(0, Math.min(total - size, (slice.startFrame + slice.endFrame - size) / 2));
    setView({ low, high: low + size });
  };
  useWaveformZoom(waveRef, {
    read: () => ({ view, total, minimum: minimumSpan, disabled, trimming: gesture.current !== null }),
    write: setView, endTrim: () => { gesture.current = null; },
  });
  const unit = beatsMode ? 'beats' : 'ms', factor = beatsMode ? bpm / 60 : 1000;
  const number = (seconds: number) => Number((seconds * factor).toFixed(5));
  const nudgeStep = beatsMode ? nudgeBeats : nudgeMs;
  const nudgeChoices: [number, string][] = beatsMode
    ? [[1 / 64, '1/64 beat'], [1 / 32, '1/32 beat'], [1 / 16, '1/16 beat'], [1 / 8, '1/8 beat'], [1 / 4, '1/4 beat'], [1 / 2, '1/2 beat'], [1, '1 beat'], [2, '2 beats']]
    : [1, 5, 10, 25, 50, 100, 250, 500].map(ms => [ms, `${ms} ms`]);
  function nudge(direction: -1 | 1) {
    const shifted = nudgeSlice(slice, total, direction * Math.max(1, Math.round(nudgeStep / factor * rate)));
    onEdit(shifted.startFrame / rate, shifted.endFrame / rate);
    if (shifted.startFrame < view.low || shifted.endFrame > view.high) {
      const size = Math.min(total, Math.max(span, shifted.endFrame - shifted.startFrame));
      const low = Math.max(0, Math.min(total - size, (shifted.startFrame + shifted.endFrame - size) / 2));
      setView({ low, high: low + size });
    }
  }
  const fitRange = playbackLengthRange(slice, total, fitMode);
  const fitBeats = (beats: number) => {
    onFitBeats(beats, fitMode);
    if (fitMode === 'trim') {
      // Make the numerical resize visible without changing pointer-driven zoom behavior.
      const { startFrame: newStart, endFrame: newEnd } = fitPlaybackLength(slice, total, beats / factor * rate, fitMode);
      const targetLength = newEnd - newStart;
      if (newStart < view.low || newEnd > view.high) {
        const size = Math.min(total, Math.max(span, targetLength * 1.5));
        const low = Math.max(0, Math.min(total - size, (newStart + newEnd - size) / 2));
        setView({ low, high: low + size });
      }
    }
  };
  const cursor = position?.sliceId === slice.id ? percent(position.sourceFrame) : null;
  return <aside id="sample-editor" aria-label="Sample editor" className={styles.editor} tabIndex={-1} onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); if (gesture.current) finish(true); else onClose(); }
  }}>
    <div className={styles.heading}><div><label className={styles.name}>Sample name<input aria-label="Sample name" maxLength={80} disabled={disabled} value={nameDraft.source === name ? nameDraft.text : name} onChange={event => setNameDraft({ source: name, text: event.target.value })} onBlur={commitName} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') { event.stopPropagation(); setNameDraft({ source: name, text: name }); } }} /></label></div>
    </div>
    <p className={styles.hint}>Drag either edge to trim. Drag elsewhere to move the nearer edge. Scroll sideways or Shift + wheel to pan. Scroll vertically or pinch to zoom. Double-click to fit.</p>
    <div ref={waveRef} className={styles.wave} aria-label="Editable source waveform" tabIndex={0} onPointerDown={event => { const frame = frameAt(event.clientX); begin(event, Math.abs(frame - slice.startFrame) <= Math.abs(frame - slice.endFrame) ? 'start' : 'end'); }} {...dragEvents} onDoubleClick={() => { if (!disabled) setView(fit()); }}>
      <svg viewBox="0 0 1000 200" preserveAspectRatio="none" aria-hidden="true"><path d={wave} stroke="currentColor" strokeWidth="1.5" /></svg>
      <div className={styles.selection} style={{ left: `${percent(slice.startFrame)}%`, width: `${(slice.endFrame - slice.startFrame) / span * 100}%` }} />
      {(['start', 'end'] as const).map(edge => <button key={edge} className={styles.boundary} style={{ left: `${percent(edge === 'start' ? slice.startFrame : slice.endFrame)}%` }}
        role="slider" aria-label={`${name} ${edge} boundary`} aria-valuemin={edge === 'start' ? 0 : start + 1 / rate} aria-valuemax={edge === 'start' ? end - 1 / rate : total / rate} aria-valuenow={edge === 'start' ? start : end} aria-valuetext={`${(edge === 'start' ? start : end).toFixed(3)} seconds`} disabled={disabled}
        onPointerDown={event => begin(event, edge)} {...dragEvents} onKeyDown={event => {
          if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
          event.preventDefault(); const delta = (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? .1 : .01);
          onEdit(edge === 'start' ? Math.max(0, Math.min(end - 1 / rate, start + delta)) : start, edge === 'end' ? Math.min(total / rate, Math.max(start + 1 / rate, end + delta)) : end);
        }}>┃</button>)}
      {cursor !== null && cursor >= 0 && cursor <= 100 && <div data-playback-cursor className={styles.cursor} style={{ left: `${cursor}%` }} />}
    </div>
    <div className={styles.ruler}><span>{number(view.low / rate)} {unit}</span><span>{number(view.high / rate)} {unit}</span></div>
    {span < total && <label className={styles.pan}>Timeline position
      <input type="range" aria-label="Timeline position" aria-valuetext={`${number(view.low / rate)} ${unit}`} min={0} max={total - span} step={Math.max(1, Math.round(span / 200))} value={view.low} disabled={disabled}
        onChange={event => { const low = Number(event.target.value); setView({ low, high: low + span }); }} />
    </label>}
    <div className={styles.navigation}>
    <div className={styles.tools}>
      <button {...audition} disabled={disabled} aria-label="Preview sample" style={{ touchAction: 'none' }}>▶ Tap / hold to preview</button><button onClick={onStop}>Stop</button>
    </div>
    <label className={styles.zoom}>Zoom <span>{(total / span).toFixed(1)}×</span>
      <input aria-label="Waveform zoom" aria-valuetext={`${(total / span).toFixed(1)} times zoom`} type="range" min={0} max={100} step={.1} value={zoomValue} disabled={disabled || !zoomRange} onChange={event => zoom(Number(event.target.value))} />
      <small>Whole audio</small><small>Detail</small>
    </label>
    </div>
    <section className={styles.timing} aria-label="Sample timing">
    <div className={styles.timeControls}>
      <strong>Selection</strong>
      <label>Time mode<select aria-label="Time display" value={beatsMode ? 'beats' : 'milliseconds'} disabled={disabled} onChange={event => onTimeMode(event.target.value === 'beats')}><option value="milliseconds">Time · ms</option><option value="beats">Music time · beats</option></select></label>
      {beatsMode && <NumberField label="Source BPM" value={bpm} step={1} min={40} max={240} disabled={disabled} onChange={onBpm} />}
    </div>
    <div className={`${styles.fields} ${beatsMode ? styles.beatFields : ''}`} onFocusCapture={event => onBeginEdit(event.target.closest('[data-numeric-field]')?.getAttribute('data-numeric-field') === 'Beat count' && fitMode === 'stretch' ? 'modify-sample' : 'trim-sample')} onBlur={() => onEndEdit()} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onEndEdit(true); (event.target as HTMLElement).blur(); } }}>
      <NumberField key={`${slice.id}.${unit}.start`} label={`Start · ${unit}`} step={nudgeStep} value={number(start)} min={0} max={number(beatsMode ? total / rate - (end - start) : end - 1 / rate)} disabled={disabled} onChange={value => onEdit(value / factor, beatsMode ? value / factor + (end - start) : end)} />
      {beatsMode ? <NumberField key={`${slice.id}.beats.playback`} label="Beat count" step={nudgeStep} value={number(playbackFrames(slice) / rate)} min={number(fitRange.min / rate)} max={number(fitRange.max / rate)} disabled={disabled} onChange={fitBeats} /> : <>
        <NumberField key={`${slice.id}.${unit}.end`} label={`End · ${unit}`} step={nudgeStep} value={number(end)} min={number(start + 1 / rate)} max={number(total / rate)} disabled={disabled} onChange={value => onEdit(start, value / factor)} />
        <NumberField key={`${slice.id}.${unit}.duration`} label={`Duration · ${unit}`} step={nudgeStep} value={number(end - start)} min={number(1 / rate)} max={number(total / rate - start)} disabled={disabled} onChange={value => onEdit(start, start + value / factor)} />
      </>}
    </div>
    <div className={styles.nudge} role="group" aria-label="Nudge start">
      <strong>Nudge start</strong>
      <div className={styles.nudgeControls}>
        <button type="button" aria-label="Nudge start earlier" disabled={disabled || slice.startFrame === 0} onClick={() => nudge(-1)}>− Earlier</button>
        <select aria-label="Nudge increment" disabled={disabled} value={nudgeStep} onChange={event => (beatsMode ? setNudgeBeats : setNudgeMs)(Number(event.target.value))}>
          {nudgeChoices.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <button type="button" aria-label="Nudge start later" disabled={disabled || slice.endFrame === total} onClick={() => nudge(1)}>Later +</button>
      </div>
      <small>Move the whole sample; keep its length.</small>
    </div>
    {beatsMode && <div className={styles.beatFit}>
      <label>Fit beats by <select aria-label="Fit beats by" value={fitMode} disabled={disabled} onChange={event => setFitMode(event.target.value as BeatFitMode)}><option value="trim">Trim</option><option value="stretch">Stretch</option></select></label>
      <small>{fitMode === 'trim' ? 'Resize the source selection, keeping stretch and speed.' : 'Keep the source selection, adjust stretch without changing pitch.'} Original selection: {number(end - start)} beats. Press Enter or leave the field to apply.</small>
    </div>}
    </section>
    <section className={styles.timing} data-sample-shortcuts aria-label="Sample modifications">
      <div className={styles.timeControls}><strong>Modify</strong><span>Playback · {Number((playbackFrames(slice) / rate).toFixed(3))} s</span></div>
      <ProcessedWaveform slice={slice} preview={previewSample} persistence={persistence} disabled={disabled} onModify={onModify} onBegin={() => onBeginEdit('modify-sample')} onEnd={onEndEdit} />
      <ModificationControl name="Pitch" step={1} label="Pitch · semitones" description="Change the note, keep the length" value={modifications.pitchSemitones} min={-24} max={24} neutral={0} low="Lower −24" high="Higher +24" disabled={disabled} onBegin={() => onBeginEdit('modify-sample')} onEnd={onEndEdit} onChange={pitchSemitones => onModify({ ...modifications, pitchSemitones })} />
      <ModificationControl name="Stretch" step={1} label="Stretch · %" description="Change the length, keep the pitch" value={Number((modifications.stretch * 100).toFixed(3))} min={25} max={400} neutral={100} logarithmic low="Shorter 25%" high="Longer 400%" disabled={disabled} onBegin={() => onBeginEdit('modify-sample')} onEnd={onEndEdit} onChange={stretch => onModify({ ...modifications, stretch: stretch / 100 })} />
      <ModificationControl name="Speed" step={.05} label="Speed · ×" description="Change speed and pitch together" value={modifications.speed} min={.25} max={4} neutral={1} logarithmic low="Slower 0.25×" high="Faster 4×" disabled={disabled} onBegin={() => onBeginEdit('modify-sample')} onEnd={onEndEdit} onChange={speed => onModify({ ...modifications, speed })} />
      <button disabled={disabled} onClick={() => onModify({ ...neutralModifications })}>Reset modifications</button>
    </section>
    <p className={styles.hint}>{beatsMode ? `Music time at ${bpm} BPM. Beat count is the final playback length. Moving Start keeps it unchanged.` : 'Times are positions in the original audio.'} Edits update this sample everywhere in your loop.</p>
  </aside>;
}
