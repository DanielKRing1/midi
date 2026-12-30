import { playbackFrames } from '../../domain/samples';
import { editLabel } from '../../domain/chop-history';
import { useGridColumns } from './use-grid-columns';
import { SamplePad } from './sample-pad';
import { SampleEditor } from './sample-editor';
import { PinnedSamplePreview } from './pinned-sample-preview';
import { NumberField } from './number-field';
import { useSampleAudition, useSampleReorder } from './sample-gestures';
import type { CloudAuth } from '../../application/interfaces/cloud-auth';
import type { WorkspacePersistence } from '../../application/services/workspace-persistence';
import { useWorkspaceState } from '../persistence/workspace-state';
import { suggestedHostAudioBytes } from '../../domain/host-memory';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ChopController } from '../../application/services/chop-controller';
import type { RecordingSummary } from '../../domain/audio';
import styles from './chop-panel.module.css';

/** UI adapter: edits shared slice/sequence models and delegates audio work to a service. */
export function ChopPanel({ cloudAuth, persistence, controller, recordings, disabled }: { cloudAuth: CloudAuth; persistence: WorkspacePersistence; controller: ChopController; recordings: readonly RecordingSummary[]; disabled: boolean }) {
  const cloud = useSyncExternalStore(cloudAuth.subscribe, cloudAuth.snapshot);
  const pickerGrid = useGridColumns(), loopGrid = useGridColumns();
  const state = useSyncExternalStore(controller.subscribe, controller.snapshot);
  useEffect(() => {
    const abort = new AbortController(); let timer: ReturnType<typeof setTimeout>;
    const poll = async () => { if (!document.hidden) await controller.refreshMemory(abort.signal); if (!abort.signal.aborted) timer = setTimeout(() => { void poll(); }, 5000); };
    void poll(); return () => { abort.abort(); clearTimeout(timer); };
  }, [controller]);
  const [mode, setMode] = useWorkspaceState(persistence, 'chop.mode', 'milliseconds');
  const [editorOpen, setEditorOpen] = useWorkspaceState(persistence, 'chop.editor.open', false);
  const [editorOrigin, setEditorOrigin] = useWorkspaceState(persistence, 'chop.editor.origin', { group: 'picker', index: 0 });
  const editTrigger = useRef<HTMLElement | null>(null);
  const openEditor = (id: string, group: 'picker' | 'loop', index: number) => { if (editorOpen && state.selectedId === id && editorGroup === group && (group === 'picker' || editorIndex === index)) { closeEditor(); return; } setEditorOrigin({ group, index }); editTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; controller.select(id); setEditorOpen(true); requestAnimationFrame(() => { if (document.activeElement === editTrigger.current) document.getElementById('sample-editor')?.focus({ preventScroll: true }); }); };
  const closeEditor = () => { setEditorOpen(false); editTrigger.current?.focus({ preventScroll: true }); };
  const [bpm, setBpm] = useWorkspaceState(persistence, 'chop.bpm', 120);
  const [budgetMiB, setBudgetMiB] = useWorkspaceState(persistence, 'chop.budgetDraft', String(state.memoryBudgetBytes / 1024 / 1024));
  const priorBudget = useRef(state.memoryBudgetBytes);
  useEffect(() => { if (priorBudget.current !== state.memoryBudgetBytes) { priorBudget.current = state.memoryBudgetBytes; setBudgetMiB(String(state.memoryBudgetBytes / 1024 / 1024)); } }, [state.memoryBudgetBytes, setBudgetMiB]);
  const [audioUrl, setAudioUrl] = useWorkspaceState(persistence, 'chop.audioUrl', '');
  const [fileError, setFileError] = useState<string | null>(null);
  const audio = state.audio, busy = disabled || state.loading;
  const progress = state.loadProgress;
  const downloaded = progress?.phase === 'downloading' ? progress : null;
  const percentage = downloaded && downloaded.totalBytes !== null ? Math.min(100, Math.floor(100 * downloaded.receivedBytes / downloaded.totalBytes)) : null;
  const size = (bytes: number) => `${(bytes / 1048576).toFixed(1)} MiB`;
  const progressLabel = progress?.phase === 'preparing'
    ? progress.cloud ? 'Preparing audio on the server…' : 'Connecting to audio source…'
    : progress?.phase === 'decoding' ? 'Decoding audio on this device…'
    : downloaded ? `Downloading audio… ${size(downloaded.receivedBytes)}${downloaded.totalBytes !== null ? ` / ${size(downloaded.totalBytes)} (${percentage}%)` : ''}` : 'Loading audio…';
  const duration = audio ? audio.channels[0]!.length / audio.sampleRateHz : 0;
  const hostSuggested = state.hostMemory ? suggestedHostAudioBytes(state.hostMemory) : 0;
  const lengthAt = (channels: number, bytes = state.memoryBudgetBytes) => { const seconds = Math.floor(bytes / (4 * channels * (audio?.sampleRateHz ?? 48000))); return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`; };
  const selected = state.slices.find(slice => slice.id === state.selectedId);
  useEffect(() => { if (disabled) controller.stop(); }, [controller, disabled]);
  useEffect(() => {
    const hide = () => { if (document.hidden) controller.stop(); };
    document.addEventListener('visibilitychange', hide); return () => document.removeEventListener('visibilitychange', hide);
  }, [controller]);
  const sequence = state.sequence;
  function randomize(id: string) {
    const slice = state.slices.find(item => item.id === id);
    if (!audio || !slice) return;
    controller.select(id);
    controller.randomSample({ startSeconds: 0, endSeconds: duration, lengthSeconds: (slice.endFrame - slice.startFrame) / audio.sampleRateHz });
  }
  function duplicate(id: string) {
    const copy = controller.duplicateSample(id);
    if (copy) openEditor(copy, 'picker', controller.snapshot().slices.findIndex(slice => slice.id === copy));
  }
  function append(id: string | null): boolean {
    const current = controller.snapshot().sequence;
    if (current.steps.length >= 64) return false;
    controller.sequence({ ...current, steps: [...current.steps, id] }, { type: 'add-loop-entry', index: current.steps.length, sampleId: id });
    return controller.snapshot().sequence.steps.length === current.steps.length + 1;
  }
  const audition = useSampleAudition(controller, busy);
  const pickerOrder = useSampleReorder('picker', state.slices.length, (from, to) => controller.reorderSample(state.slices[from]!.id, to), busy);
  const loopOrder = useSampleReorder('loop', sequence.steps.length, (from, to) => {
    const steps = [...sequence.steps]; steps.splice(to, 0, steps.splice(from, 1)[0]!); controller.sequence({ ...sequence, steps }, { type: 'move-loop-entry', from, to });
  }, busy);
  const loopSeconds = sequence.steps.reduce<number>((sum, id) => {
    const slice = state.slices.find(item => item.id === id);
    return sum + (slice && audio ? playbackFrames(slice) / audio.sampleRateHz : sequence.stepSeconds);
  }, 0);
  const editorGroup = editorOrigin.group === 'loop' && sequence.steps.includes(selected?.id ?? '') ? 'loop' : 'picker';
  const editorIndex = sequence.steps[editorOrigin.index] === selected?.id ? editorOrigin.index : sequence.steps.indexOf(selected?.id ?? '');
  const loopEditorRowEnd = Math.min(sequence.steps.length, Math.ceil((editorIndex + 1) / loopGrid.columns) * loopGrid.columns) - 1;
  const pickerEditorRowEnd = Math.min(state.slices.length, Math.ceil((state.slices.findIndex(slice => slice.id === selected?.id) + 1) / pickerGrid.columns) * pickerGrid.columns) - 1;
  const editor = editorOpen && selected && audio ? <SampleEditor key={`${audio.id}.${selected.id}`} audio={audio} slice={selected} name={selected.name ?? 'Sample'} onRename={name => controller.renameSample(selected.id, name)}
        persistence={persistence} disabled={busy} beatsMode={mode === 'beats'} bpm={bpm} position={state.transport.position} onTimeMode={value => setMode(value ? 'beats' : 'milliseconds')} onBpm={setBpm}
        previewSample={controller.previewSample} onClose={closeEditor} onModify={value => controller.modifySample(selected.id, value)} onBeginEdit={type => controller.beginEdit(selected.id, type)} onEndEdit={cancel => controller.endEdit(cancel)} onEdit={(a, b) => controller.editSlice(selected.id, a, b)} onFitBeats={(beats, fit) => controller.fitSampleBeats(selected.id, beats, bpm, fit)}
        audition={audition(selected.id)} onStop={() => controller.stop()} /> : null;
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      const target = event.target;
      if (busy || event.defaultPrevented || !(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== 'z'
        || (target instanceof HTMLElement && (target.closest('input, textarea, select') || target.isContentEditable))) return;
      event.preventDefault(); if (event.shiftKey) controller.redo(); else controller.undo();
    };
    window.addEventListener('keydown', keys); return () => window.removeEventListener('keydown', keys);
  }, [controller, busy]);
  const undoEntry = state.history.entries[state.history.cursor - 1], redoEntry = state.history.entries[state.history.cursor];
  const undoLabel = state.history.pending ? `Undo ${editLabel(state.history.pending.action, state.history.pending.before)}` : undoEntry ? `Undo ${editLabel(undoEntry, undoEntry.before)}` : 'Undo';
  const redoLabel = redoEntry ? `Redo ${editLabel(redoEntry, redoEntry.before)}` : 'Redo';
  function download() {
    const bytes = controller.exportWav(); if (!bytes) return;
    const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
    const link = document.createElement('a'); link.href = url; link.download = 'sample-chop-loop.wav'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <section tabIndex={-1} data-drag-surface id="chop" className={`${styles.panel} ${editor ? styles.withPreviewBar : ""}`} aria-labelledby="chop-title" onKeyDown={event => { if (event.key === 'Escape' && editorOpen && !event.defaultPrevented) { event.stopPropagation(); closeEditor(); } }}>
    <header><p className={styles.eyebrow}>SAMPLE PLAYGROUND</p><h1 id="chop-title">Chop. Rearrange. Repeat.</h1>
      <p>Turn a piece of audio into a new loop. Your source stays intact; slicing and playback run on this device.</p></header>
    <section className={styles.card} aria-label="Chop audio input">
      <h2>1. Choose audio</h2>
      <div className={styles.controls}>
        <label>Local audio<input type="file" accept="audio/*" aria-label="Chop audio file" disabled={busy} onChange={event => {
          const file = event.target.files?.[0]; event.target.value = ''; if (!file) return;
          if (file.size > state.memoryBudgetBytes) { setFileError('The file exceeds your selected audio budget.'); return; }
          setFileError(null); void controller.loadAudio({ kind: 'file', bytes: file.arrayBuffer(), name: file.name });
        }} /></label>
        <label>Or a saved take<select aria-label="Chop saved recording" value="" disabled={busy || !recordings.length} onChange={event => {
          const recording = recordings.find(item => item.id === event.target.value); if (!recording) return;
          setFileError(null); void controller.loadAudio({ kind: 'recording', id: recording.id, name: recording.createdAt ? new Date(recording.createdAt).toLocaleString() : 'Saved recording' });
        }}><option value="">Choose a recording</option>{recordings.filter(item => item.status !== 'recording').map(item => <option value={item.id} key={item.id}>{item.createdAt ? new Date(item.createdAt).toLocaleString() : item.id.slice(0, 8)} · {item.durationSeconds.toFixed(1)} s</option>)}</select></label>
      </div>
      <form className={styles.urlImport} onSubmit={event => { event.preventDefault(); if (busy || !audioUrl.trim()) return; setFileError(null); void controller.loadAudio({ kind: 'url', url: audioUrl.trim() }); }}>
        <label>Audio or YouTube URL<input aria-label="Audio URL" type="url" placeholder="https://www.youtube.com/watch?v=…" value={audioUrl} disabled={busy} onChange={event => setAudioUrl(event.target.value)} required /></label>
        <button type="submit" disabled={busy || !audioUrl.trim()}>Import URL</button>
        <button type="button" disabled={busy || !audioUrl.trim() || (cloud.status !== 'signed-in' && cloud.status !== 'remembered')} onClick={() => { setFileError(null); void controller.loadAudio({ kind: 'url', url: audioUrl.trim(), cloud: true }); }}>Import using cloud</button>
      </form>
      {state.loading && <div className={styles.importProgress}>
        <p role="status">{progressLabel}</p>
        <progress aria-label="Audio import progress" max={100} value={percentage ?? undefined} />
        <button type="button" onClick={() => controller.cancelLoad()}>Cancel import</button>
      </div>}
      <div className={styles.controls}>
        <p role="status">{cloud.status === 'signed-in' ? 'Cloud import signed in' : cloud.status === 'connecting' ? 'Connecting to cloud sign-in…' : cloud.status === 'remembered' ? 'Cloud session remembered; checked on import' : 'Cloud import signed out'}</p>
        {(cloud.status === 'signed-in' || cloud.status === 'remembered') && <button disabled={busy} onClick={() => { void persistence.flush().then(() => cloudAuth.logout()).catch(() => setFileError('Could not save your workspace. Sign-out not started.')); }}>Sign out of cloud</button>}
        {cloud.status !== 'signed-in' && <button disabled={busy || cloud.status === 'connecting'} onClick={() => { void persistence.flush().then(() => cloudAuth.login()).catch(() => setFileError('Could not save your workspace. Sign-in not started.')); }}>Sign in for cloud import</button>}
        {cloud.error && <p role="alert">{cloud.error}</p>}
      </div>
      <div className={styles.memoryLimit}>
        <NumberField label="Audio budget · MiB" value={Number(budgetMiB)} min={32} step={32} disabled={busy} onChange={value => setBudgetMiB(String(value))} />
        <button disabled={busy} onClick={() => controller.setMemoryBudget(Math.round(Number(budgetMiB) * 1024 * 1024))}>Apply budget</button>
        {(!state.hostMemory || !controller.helperIsLocal) && <button disabled={busy} onClick={() => controller.setMemoryBudget(controller.memoryEstimate.recommendedPcmBytes)}>Use fallback budget ({controller.memoryEstimate.recommendedPcmBytes / 1024 / 1024} MiB)</button>}
        <p className={styles.hint}><strong>Length at selected budget: {lengthAt(2)} stereo / {lengthAt(1)} mono</strong> at {audio?.sampleRateHz ?? 48000} Hz. File and decoded-audio limits each follow this budget.</p>
        <div className={styles.hint} aria-label="Live helper memory">
          <strong>Live memory · helper laptop</strong>
          {state.hostMemory ? <>
            <p>Available now: {(state.hostMemory.availableBytes / 1073741824).toFixed(2)} GiB / {(state.hostMemory.totalBytes / 1073741824).toFixed(0)} GiB total. Completely free: {(state.hostMemory.freeBytes / 1073741824).toFixed(2)} GiB. Measured {new Date(state.hostMemory.measuredAtMs).toLocaleTimeString()}; refreshes every 5 seconds while visible.</p>
            <p>Suggestion from available memory: {lengthAt(2, hostSuggested)} stereo / {lengthAt(1, hostSuggested)} mono, using {(hostSuggested / 1048576).toFixed(0)} MiB for decoded audio. Reserves 75% for other apps and buffers; this is not a guaranteed allocation limit.</p>
            {controller.helperIsLocal ? <button disabled={busy || hostSuggested < 32 * 1048576} onClick={() => controller.setMemoryBudget(hostSuggested)}>Use live memory suggestion</button> : <p>This measures the helper computer, not this phone or remote device. It will not set your device budget.</p>}
          </> : <p>{state.memoryError ?? 'Reading helper memory…'}</p>}
        </div>
        {(!state.hostMemory || !controller.helperIsLocal) && <p className={styles.hint}>{controller.memoryEstimate.deviceGiB === null ? 'This browser does not report device memory; using a conservative default.' : `Based on approximately ${controller.memoryEstimate.deviceGiB} GiB total device RAM.`} The browser itself cannot measure available RAM; the live reading above comes from the helper computer. The suggestion reserves room for decoding, playback and other apps; increasing it can exhaust memory. Budget changes apply to the next import.</p>}
      </div>
      <p className={styles.hint}>Import direct audio URLs in the browser first. For media you own or have permission to download, sign in and choose Import using cloud to send the URL to the media service. A remembered cloud session is restored only when you request cloud import. Cloud limits are 32 MiB and three minutes. Local files and recordings do not need sign-in or leave this device.</p>
      <p className={styles.hint}>{state.loading ? 'Your existing audio stays intact until import completes.' : audio ? `${audio.name} · ${duration.toFixed(2)} s · ${audio.channels.length === 2 ? 'stereo' : 'mono'}` : 'File formats depend on your browser.'}</p>
    </section>
    {(fileError || state.error) && <p role="alert" className={styles.error}>{fileError || state.error}</p>}
    {disabled && <p role="status">Stop recording or analysis in Notes to use Chop.</p>}
    {audio && <>
      <div className={styles.actions} role="group" aria-label="Edit history">
        <button disabled={busy || (!undoEntry && !state.history.pending)} onClick={() => controller.undo()} title="Cmd/Ctrl+Z">↶ {undoLabel}</button>
        <button disabled={busy || !redoEntry || !!state.history.pending} onClick={() => controller.redo()} title="Cmd/Ctrl+Shift+Z">↷ {redoLabel}</button>
      </div>
      <div className={styles.workspace}><div className={styles.collections}>
      <section className={styles.card} aria-label="Slice editor">
        <h2>2. Sample Chopper</h2>
        <p className={styles.hint}>Tap to play once; hold to loop. Edit opens the waveform. Space plays the active sample; hold Space to loop.</p>
        <div ref={pickerGrid.ref} data-sort-list data-workspace-scroll="chop-pads" className={styles.pads} aria-label="Sample slices">
          {state.slices.flatMap((slice, i) => [<div key={slice.id} data-sort-group="picker" data-sort-index={i} className={`${pickerOrder.target === i ? styles.dropTarget : ''}`}>
            <SamplePad audio={audio} slice={slice} name={slice.name ?? 'Sample'} editing={!!editor && editorGroup === 'picker' && selected?.id === slice.id} disabled={busy} selected={slice.id === selected?.id} playing={state.transport.position?.sliceId === slice.id} beatsMode={mode === 'beats'} bpm={bpm}
              audition={audition(slice.id)} reorder={pickerOrder.handle(i)} onEdit={() => openEditor(slice.id, 'picker', i)} onRemove={() => controller.removeSample(slice.id)} onRandom={() => randomize(slice.id)} onDuplicate={state.slices.length < 128 ? () => duplicate(slice.id) : undefined} />
          </div>, editorGroup === 'picker' && editor && i === pickerEditorRowEnd ? <div key="sample-editor-row" className={styles.editorRow}>{editor}</div> : null])}
        </div>
        <p className={styles.hint}>Hold a pad to loop; drag across pads to switch. Use the grip to reorder. Edits update every use of that sample.</p>
        <div className={styles.actions}><button disabled={busy || state.slices.length >= 128} onClick={() => controller.addSample({ startSeconds: 0, endSeconds: duration, lengthSeconds: selected ? (selected.endFrame - selected.startFrame) / audio.sampleRateHz : Math.min(.25, duration) })}>+ Add sample</button></div>
        <p className={styles.hint}>Random finds a new position in the source, keeping the sample’s length and loop references. Add sample creates a new pad.</p>
      </section>
      <section className={styles.card} aria-label="Sample sequence">
        <h2>3. Sample Looper</h2>
        <label className={styles.addToLoop}>Add to sequence<select aria-label="Add sample to loop" value="" disabled={busy || sequence.steps.length >= 64 || !state.slices.length} onChange={event => { if (event.target.value) append(event.target.value); }}>
          <option value="">Choose a sample…</option>
          {state.slices.map(slice => <option key={slice.id} value={slice.id}>{slice.name ?? 'Sample'} · {Number((playbackFrames(slice) / audio.sampleRateHz * 1000).toFixed(2))} ms</option>)}
        </select></label>
        <div className={styles.actions}>
          <button className={styles.primary} disabled={busy || !sequence.steps.length} onClick={() => state.transport.playing ? controller.stop() : void controller.play()}>{state.transport.playing ? 'Stop loop' : 'Play loop'}</button>
          <button disabled={busy} onClick={() => controller.stop()}>Silence samples</button>
          <button disabled={busy || !sequence.steps.length} onClick={download}>Export loop WAV</button>
        </div>
        <p role="status">{sequence.steps.length} samples · {loopSeconds.toFixed(2)} s{state.transport.pending ? ' · Updating playback' : ''}</p>
        <ol ref={loopGrid.ref} data-sort-list data-workspace-scroll="chop-steps" className={styles.steps} aria-label="Loop samples">
          {sequence.steps.flatMap((id, i) => {
            const slice = state.slices.find(item => item.id === id);
            const remove = () => controller.sequence({ ...sequence, steps: sequence.steps.filter((_, index) => index !== i) }, { type: 'remove-loop-entry', index: i, sampleId: id });
            return [<li key={`${i}:${id}`} data-sort-group="loop" data-sort-index={i} className={`${state.transport.step === i ? styles.current : ''} ${loopOrder.target === i ? styles.dropTarget : ''}`}>
              <span className={styles.position}>{i + 1}</span>
              {slice ? <SamplePad audio={audio} slice={slice} name={slice.name ?? 'Sample'} editing={!!editor && editorGroup === 'loop' && editorIndex === i} disabled={busy} selected={!state.transport.playing && !!editor && editorGroup === 'loop' && editorIndex === i} playing={state.transport.playing ? state.transport.step === i : state.transport.position?.sliceId === slice.id} beatsMode={mode === 'beats'} bpm={bpm}
                audition={audition(slice.id)} reorder={loopOrder.handle(i)} onEdit={() => openEditor(slice.id, 'loop', i)} onRepeat={sequence.steps.length < 64 ? () => { controller.repeatLoopEntry(i); if (editorGroup === 'loop' && editorIndex > i) setEditorOrigin({ group: 'loop', index: editorIndex + 1 }); } : undefined} onRemove={remove} />
                : <div className={styles.rest}><button {...loopOrder.handle(i)} disabled={busy}>⠿</button><span>Rest · {sequence.stepSeconds.toFixed(3)} s</span><button aria-label={`Delete rest ${i + 1}`} disabled={busy} onClick={remove}>×</button></div>}
            </li>, editorGroup === 'loop' && editor && i === loopEditorRowEnd ? <li key="sample-editor-row" role="presentation" className={styles.editorRow}>{editor}</li> : null];
          })}
        </ol>
        <div className={styles.actions}>
          <button disabled={busy || sequence.steps.length >= 64} onClick={() => append(null)}>Add rest ({sequence.stepSeconds.toFixed(3)} s)</button>
          <button disabled={busy || !sequence.steps.length || sequence.steps.length > 32} onClick={() => controller.sequence({ ...sequence, steps: [...sequence.steps, ...sequence.steps] }, { type: 'repeat-loop', entries: [...sequence.steps] })}>Repeat pattern ×2</button>
          <button disabled={busy || sequence.steps.length < 2} onClick={() => {
            const steps = [...sequence.steps]; for (let i = steps.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [steps[i], steps[j]] = [steps[j]!, steps[i]!]; }
            controller.sequence({ ...sequence, steps }, { type: 'shuffle-loop', order: steps });
          }}>Shuffle</button>
          <button disabled={busy || !sequence.steps.length} onClick={() => controller.sequence({ ...sequence, steps: [] }, { type: 'clear-loop', entries: [...sequence.steps] })}>Clear pattern</button>
        </div>
        <p className={styles.hint}>Samples play in full, back to back. Edits update upcoming steps while the current shot finishes; export uses the latest edits. Repeat inserts the same sample again immediately after this occurrence. Delete removes only that loop occurrence. Up to 64 occurrences.</p>
      </section>
      </div>

      </div>
      {editor && selected && <PinnedSamplePreview name={selected.name ?? 'Sample'} disabled={busy}
        playing={!state.transport.playing && state.transport.position?.sliceId === selected.id}
        onPlay={() => {
          // Commit a focused numeric/name edit first. The controller then reads the
          // current slice rather than playing a stale copy from this render.
          if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
          void controller.audition(selected.id);
        }} onStop={() => controller.stop()} />}
      <p className={styles.hint}>Source audio, samples, their order, loops and controls save automatically on this device. Reload restores your work with playback stopped.</p>
    </>}
  </section>;
}
