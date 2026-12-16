import { useEffect, useRef, useState } from 'react';
import { neutralModifications, type SampleModifications, type AudioSlice, type SampleWaveformPreview } from '../../domain/samples';
import type { WorkspacePersistence } from '../../application/services/workspace-persistence';
import { useWorkspaceState } from '../persistence/workspace-state';
import styles from './processed-waveform.module.css';

/** UI adapter: waveform duration editor and comparison from the same processed PCM as playback.
 * Derived peaks are regenerated after edits/reload; no extra persisted audio or sample state.
 */
export function ProcessedWaveform({ slice, preview, persistence, disabled, onModify, onBegin, onEnd }: {
  slice: AudioSlice; preview: (slice: AudioSlice) => SampleWaveformPreview; persistence: WorkspacePersistence; disabled: boolean;
  onModify: (value: SampleModifications) => void; onBegin: () => void; onEnd: (cancel?: boolean) => void;
}) {
  const [mode, setMode] = useWorkspaceState<'stretch' | 'speed'>(persistence, 'chop.waveform.modifyMode', 'stretch');
  const [dragging, setDragging] = useState(false);
  const [axisMaximum, setAxisMaximum] = useState(0);
  const track = useRef<HTMLDivElement>(null);
  const gesture = useRef<{ pointer: number; x: number; width: number; maximum: number; duration: number; modifications: SampleModifications; mode: 'stretch' | 'speed' } | null>(null);
  const finish = (cancel = false) => { if (!gesture.current) return; gesture.current = null; setDragging(false); onEnd(cancel); };
  const [result, setResult] = useState<{ slice: AudioSlice; data?: SampleWaveformPreview; error?: string } | null>(null);
  useEffect(() => {
    if (dragging) return;
    const timer = setTimeout(() => {
      try { setResult({ slice, data: preview(slice) }); }
      catch (error) { setResult(previous => ({ slice, data: previous?.data, error: error instanceof Error ? error.message : 'Preview unavailable.' })); }
    }, 250);
    return () => clearTimeout(timer);
  }, [slice, preview, dragging]);
  const current = result?.slice === slice, data = result?.data;
  const m = slice.modifications ?? neutralModifications;
  const pitch = m.pitchSemitones + 12 * Math.log2(m.speed);
  const seconds = (n: number) => `${Number(n.toFixed(3))} s`;
  const sourceSeconds = data?.sourceSeconds ?? 1;
  const outputSeconds = sourceSeconds * m.stretch / m.speed;
  const maximum = Math.max(gesture.current?.maximum ?? (axisMaximum || Math.max(sourceSeconds, outputSeconds) * 1.5), sourceSeconds * 1.1, outputSeconds / .9);
  const changeDuration = (ratio: number, base: SampleModifications, kind: 'stretch' | 'speed') => onModify({ ...base, [kind]: Math.max(.25, Math.min(4, kind === 'stretch' ? base.stretch * ratio : base.speed / ratio)) });
  const wave = (peaks: number[], duration: number) => peaks.map((peak, i) => `M${(i + .5) / peaks.length * duration / maximum * 1000},${35 - peak * 30}v${Math.max(.6, peak * 60)}`).join(' ');
  return <section className={styles.preview} aria-label="Processed waveform preview" data-waveform-dragging={dragging ? mode : undefined}>
    <div className={styles.modes} role="group" aria-label="Waveform drag changes">
      {(['stretch', 'speed'] as const).map(kind => <button key={kind} disabled={disabled || dragging} aria-pressed={mode === kind} onClick={() => setMode(kind)}>{kind === 'stretch' ? 'Stretch' : 'Speed'}</button>)}
    </div>
    <div className={styles.heading}><strong>Before / after</strong><span>Pitch {pitch > 0 ? '+' : ''}{Number(pitch.toFixed(2))} semitones</span></div>
    <div className={styles.comparison} style={{ visibility: data ? undefined : 'hidden' }} aria-busy={!data}>
      {([{ label: 'Original selection', peaks: data?.sourcePeaks ?? [], duration: sourceSeconds }, { label: 'Modified result', peaks: data?.outputPeaks ?? [], duration: outputSeconds }]).map(({ label, peaks, duration }) => <div key={label} className={styles.row}>
        <div className={styles.label}><span>{label}</span><span>{seconds(duration)}</span></div>
        <div className={styles.track} ref={label === 'Modified result' ? track : undefined}>
        <svg role="img" aria-label={`${label} waveform, ${seconds(duration)}`} viewBox="0 0 1000 70" preserveAspectRatio="none">
          {label === 'Modified result' && <path d={wave(data?.sourcePeaks ?? [], sourceSeconds)} className={styles.ghost} strokeWidth="1" />}
          <rect width={duration / maximum * 1000} height="70" fill="currentColor" opacity=".07" />
          <path d={wave(peaks, duration)} stroke="currentColor" strokeWidth="2" />
          <path d={`M${duration / maximum * 1000},0v70`} stroke="currentColor" opacity=".5" />
        </svg>
        {label === 'Modified result' && <button className={styles.handle} style={{ left: `${duration / maximum * 100}%` }} role="slider" aria-label="Modified duration" aria-valuemin={sourceSeconds * (mode === 'stretch' ? .25 / m.speed : m.stretch / 4)} aria-valuemax={sourceSeconds * (mode === 'stretch' ? 4 / m.speed : m.stretch / .25)} aria-valuenow={outputSeconds} aria-valuetext={`${seconds(outputSeconds)}, changes ${mode}`} disabled={disabled}
          onPointerDown={event => {
            if (event.button !== 0) return;
            event.preventDefault(); event.currentTarget.focus({ preventScroll: true }); onBegin(); setAxisMaximum(maximum);
            gesture.current = { pointer: event.pointerId, x: event.clientX, width: track.current!.getBoundingClientRect().width, maximum, duration: outputSeconds, modifications: { ...m }, mode };
            setDragging(true); event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={event => { const g = gesture.current; if (!g || g.pointer !== event.pointerId) return; const limit = sourceSeconds * (g.mode === 'stretch' ? 4 / g.modifications.speed : g.modifications.stretch / .25); const duration = Math.min(limit, Math.max(.000001, g.duration + (event.clientX - g.x) / g.width * g.maximum)); setAxisMaximum(Math.max(g.maximum, duration / .9)); changeDuration(duration / g.duration, g.modifications, g.mode); }}
          onPointerUp={() => finish()} onPointerCancel={() => finish(true)} onLostPointerCapture={() => finish()} onBlur={() => finish()}
          onKeyDown={event => {
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(true); }
            else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); if (gesture.current) return; onBegin(); changeDuration(event.key === 'ArrowRight' ? 1.05 : 1 / 1.05, m, mode); onEnd(); }
          }}>┃</button>}
        </div>
      </div>)}
      <div className={styles.axis}><span>0 s</span><span>{seconds(maximum / 2)}</span><span>{seconds(maximum)}</span></div>
    </div>
    <p className={styles.hint}>Drag the result’s end to {mode === 'stretch' ? 'change length, keeping pitch' : 'change speed and pitch together'}. Same time scale; original selection stays fixed.</p>
    <p className={styles.feedback} role="status">{result?.error ?? (dragging ? 'Drag to resize · release to refine the waveform.' : !current && data ? 'Refining waveform…' : 'Faint outline shows the original. The end handle changes only the result.')}</p>
  </section>;
}
