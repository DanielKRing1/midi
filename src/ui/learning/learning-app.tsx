import { useWorkspaceScroll } from '../persistence/workspace-scroll';
import type { CloudAuth } from '../../application/interfaces/cloud-auth';
import type { WorkspacePersistence } from '../../application/services/workspace-persistence';
import { useWorkspaceState } from '../persistence/workspace-state';
import { WorkspaceStatus } from '../persistence/workspace-status';
import type { ChopController } from '../../application/services/chop-controller';
import { ChopPanel } from '../chop/chop-panel';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AnalysisController } from '../../application/services/analysis-controller';
import type { AudioSource } from '../../application/interfaces/audio-source';
import type { Transcriber } from '../../application/interfaces/transcriber';
import type { TimelineView, TimelineViewport } from '../interfaces/timeline-view';
import type { AnalysisCapabilities } from '../../domain/analysis';
import type { RecordingSummary } from '../../domain/audio';
import { smoothingStrengths, type SmoothingOptions } from '../../domain/smoothing';
import type { NoteSmoother } from '../../application/interfaces/note-smoother';
import type { Player } from '../../application/interfaces/player';
import type { Synthesizer } from '../../application/interfaces/synthesizer';
import type { SynthPreview } from '../../application/services/synth-preview';
import type { SynthPreset } from '../../domain/synthesizer';
import { SynthPanel } from './synth-panel';
import { PlaybackControls } from './playback-controls';
import styles from './learning-app.module.css';

/** UI input model: composition supplies capabilities, never vendor data. */
export interface LearningAppProps {
  persistence: WorkspacePersistence;
  cloudAuth: CloudAuth;
  controller: AnalysisController;
  chopController: ChopController;
  noteSmoothers: readonly { id: string; label: string; description: string; implementation: NoteSmoother }[];
  player: Player;
  synthesizer: Synthesizer;
  synthPreview: SynthPreview;
  synthPresets: readonly SynthPreset[];
  engines: readonly { id: string; label: string; capabilities: AnalysisCapabilities; recommendedSmoothing: { label: string; strength: number }; create: (profileId?: string) => Transcriber; profiles?: readonly { id: string; label: string; description: string; defaultSmoothing: SmoothingOptions; defaultSmootherId?: string }[] }[];
  createTimelineView: () => TimelineView;
  createFileSource: (file: File) => AudioSource;
}

const initialViewport: TimelineViewport = { startSeconds: 0, endSeconds: 12, minPitch: 48, maxPitch: 84 };
const pitchClasses = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
function noteName(pitch: number): string { return `${pitchClasses[pitch % 12]}${Math.floor(pitch / 12) - 1}`; }
function seconds(value: number): string { return `${value.toFixed(1)} s`; }

/** UI adapter: renders shared models and delegates commands to the analysis service. */
export function LearningApp({ persistence, cloudAuth, controller, chopController, noteSmoothers, player, synthesizer, synthPreview, synthPresets, engines, createTimelineView, createFileSource }: LearningAppProps) {
  const [workspace, setWorkspace] = useWorkspaceState(persistence, 'activeTab', window.location.hash === '#chop' ? 'chop' : window.location.hash === '#synth' ? 'synth' : 'notes');
  useWorkspaceScroll(persistence, workspace);
  useEffect(() => {
    if (window.location.hash && ['#notes', '#synth', '#chop'].includes(window.location.hash)) setWorkspace(window.location.hash.slice(1));
    const change = () => { chopController.stop(); synthPreview.stop(); synthesizer.stop(); player.stop(); setWorkspace(window.location.hash === '#chop' ? 'chop' : window.location.hash === '#synth' ? 'synth' : 'notes'); };
    window.addEventListener('hashchange', change); return () => window.removeEventListener('hashchange', change);
  }, [chopController, synthPreview, synthesizer, player, setWorkspace]);
  const [state, setState] = useState(() => controller.snapshot());
  const [engineId, setEngineId] = useWorkspaceState(persistence, 'notes.engineId', engines[0]?.id ?? '');
  const [playbackTime, setPlaybackTime] = useState<number | null>(null);
  const [profileIds, setProfileIds] = useWorkspaceState<Record<string, string>>(persistence, 'notes.profileIds', {});
  const [selectedId, setSelectedId] = useWorkspaceState<string | null>(persistence, 'notes.selectedId', null);
  const [viewport, setViewport] = useWorkspaceState(persistence, 'notes.viewport', initialViewport);
  const [follow, setFollow] = useWorkspaceState(persistence, 'notes.follow', true);
  const [actionError, setActionError] = useState<string | null>(null);
  const [inputMode, setInputMode] = useWorkspaceState<'live' | 'saved' | 'file'>(persistence, 'notes.inputMode', 'live');
  const [importing, setImporting] = useState(false);
  const [fileName, setFileName] = useWorkspaceState(persistence, 'notes.fileName', '');
  const [fileRecordingId, setFileRecordingId] = useWorkspaceState<string | null>(persistence, 'notes.fileRecordingId', null);
  const [liveRecordingId, setLiveRecordingId] = useWorkspaceState<string | null>(persistence, 'notes.liveRecordingId', null);
  const fileInput = useRef<HTMLInputElement>(null);
  const choiceRevision = useRef(0);
  const [smoothing, setSmoothing] = useWorkspaceState<SmoothingOptions>(persistence, 'notes.smoothing', engines[0]?.profiles?.[0]?.defaultSmoothing ?? { preset: 'raw', strength: 0 });
  const [smootherId, setSmootherId] = useWorkspaceState(persistence, 'notes.smootherId', engines[0]?.profiles?.[0]?.defaultSmootherId ?? noteSmoothers[0]?.id);
  const smoother = noteSmoothers.find(choice => choice.id === smootherId) ?? noteSmoothers[0];
  const [recordings, setRecordings] = useState<readonly RecordingSummary[]>([]);
  const [recordingId, setRecordingId] = useWorkspaceState(persistence, 'notes.recordingId', '');

  const container = useRef<HTMLDivElement>(null);
  const view = useRef<TimelineView | null>(null);
  const engine = engines.find(choice => choice.id === engineId);
  const profileId = profileIds[engineId] ?? engine?.profiles?.[0]?.id;
  const profile = engine?.profiles?.find(profile => profile.id === profileId);
  const inputRecordingId = inputMode === 'live' ? liveRecordingId : inputMode === 'file' ? fileRecordingId : recordingId;
  const run = state.runs.filter(result => result.info.id === engineId && result.recordingId === inputRecordingId).at(-1);
  const buffered = engine?.capabilities.execution.includes('buffered');
  const elapsed = state.sampleRateHz ? state.frameCount / state.sampleRateHz : 0;
  const currentTime = Math.max(state.recordingId === inputRecordingId ? elapsed : 0, recordings.find(recording => recording.id === inputRecordingId)?.durationSeconds ?? 0);
  const notes = useMemo(() => smoother?.implementation.smooth(run?.notes ?? [], currentTime, smoothing) ?? run?.notes ?? [], [smoother, smoothing, run, currentTime]);
  const selectedNote = notes.find((note) => note.id === selectedId);
  const latestNote = notes.at(-1);
  const displayNote = selectedNote ?? latestNote;
  const active = ['starting', 'listening', 'stopping', 'analyzing'].includes(state.status);
  const capturing = ['starting', 'listening', 'stopping'].includes(state.status);
  const changingCapture = ['starting', 'stopping'].includes(state.status);
  const smoothingIsRaw = smoothing.preset === 'raw' || ((smoothing.preset === 'recommended' || smoothing.preset === 'custom') && smoothing.strength === 0);

  useEffect(() => controller.subscribe(setState), [controller]);
  useEffect(() => {
    const saveChop = () => {
      const { audio, slices, sequence, selectedId, memoryBudgetBytes, history } = chopController.snapshot();
      persistence.saveChop({ audioId: audio?.id ?? null, slices, sequence, selectedId, memoryBudgetBytes, history }, audio);
    };
    const offChop = chopController.subscribe(saveChop);
    saveChop();
    const offNotes = controller.subscribe(next => persistence.saveAnalysis(next));
    return () => { offChop(); offNotes(); };
  }, [controller, chopController, persistence]);
  useEffect(() => {
    if (active) return;
    let canceled = false;
    void controller.listRecordings().then(saved => {
      if (canceled) return;
      setRecordings(saved);
      setRecordingId(current => saved.some(recording => recording.id === current) ? current : saved.find(recording => recording.id === state.recordingId)?.id ?? saved[0]?.id ?? '');
    }).catch(error => { if (!canceled) setActionError(error instanceof Error ? error.message : 'Could not list saved recordings.'); });
    return () => { canceled = true; };
  }, [controller, active, state.recordingId, setRecordingId]);
  useEffect(() => () => { void controller.cancel().catch(() => {}); }, [controller]);
  useEffect(() => {
    if (!container.current) return;
    const renderer = createTimelineView();
    view.current = renderer;
    renderer.mount(container.current, {
      onNoteSelect: setSelectedId,
      onViewportChange: (next) => { setFollow(false); setViewport(next); },
    });
    return () => { renderer.dispose(); view.current = null; };
  }, [createTimelineView, setSelectedId, setFollow, setViewport]);
  useEffect(() => {
    const displayTime = playbackTime ?? currentTime;
    const start = Math.max(0, displayTime - 10);
    view.current?.update({
      notes, currentTimeSeconds: displayTime, selectedNoteId: selectedId,
      viewport: follow ? { ...viewport, startSeconds: start, endSeconds: start + 12 } : viewport,
    });
  }, [notes, currentTime, playbackTime, selectedId, viewport, follow]);

  async function start() {
    chopController.stop();
    synthPreview.stop();
    player.stop();
    setActionError(null);
    setSelectedId(null);
    setFollow(true);
    const engine = engines.find((choice) => choice.id === engineId);
    if (!engine) return;
    try {
      const starting = controller.start({ transcribers: [engine.create(profileId)] });
      setLiveRecordingId(controller.snapshot().recordingId);
      await starting;
    }
    catch (error) { setActionError(error instanceof Error ? error.message : 'Could not start listening.'); }
  }

  async function stop(cancel = false) {
    try { if (cancel) await controller.cancel(); else await controller.stop(); }
    catch (error) { setActionError(error instanceof Error ? error.message : 'Could not finish recording.'); }
  }

  async function analyze(nextEngineId: string, nextRecordingId = state.recordingId ?? recordingId, nextProfileId = profileIds[nextEngineId]) {
    player.stop();
    const nextEngine = engines.find(choice => choice.id === nextEngineId);
    if (!nextEngine) return;
    const revision = ++choiceRevision.current;
    setActionError(null); setSelectedId(null);
    if (state.status !== 'listening') {
      setFollow(false);
      setViewport({ ...initialViewport, endSeconds: Math.max(12, recordings.find(recording => recording.id === nextRecordingId)?.durationSeconds ?? currentTime) });
    }
    try { await controller.selectEngine(nextEngine.create(nextProfileId ?? nextEngine.profiles?.[0]?.id), nextRecordingId || null); }
    catch (error) { if (revision === choiceRevision.current) setActionError(error instanceof Error ? error.message : 'Could not analyze this audio.'); }
  }

  function chooseEngine(id: string) {
    const nextEngine = engines.find(choice => choice.id === id);
    const nextProfile = nextEngine?.profiles?.find(choice => choice.id === profileIds[id]) ?? nextEngine?.profiles?.[0];
    setEngineId(id);
    setSmoothing(nextProfile?.defaultSmoothing ?? { preset: 'raw', strength: 0 });
    setSmootherId(nextProfile?.defaultSmootherId ?? noteSmoothers[0]?.id);
    setSelectedId(null);
    if (inputRecordingId || state.status === 'listening') void analyze(id, inputRecordingId ?? '', nextProfile?.id);
  }

  function chooseProfile(id: string) {
    const nextProfile = engine?.profiles?.find(choice => choice.id === id);
    if (!nextProfile) return;
    setProfileIds(previous => ({ ...previous, [engineId]: id }));
    setSmoothing(nextProfile.defaultSmoothing);
    setSmootherId(nextProfile.defaultSmootherId ?? noteSmoothers[0]?.id);
    setSelectedId(null);
    if (inputRecordingId || state.status === 'listening') void analyze(engineId, inputRecordingId ?? '', id);
  }

  function chooseInput(mode: 'live' | 'saved' | 'file') {
    setInputMode(mode);
    const id = mode === 'live' ? liveRecordingId : mode === 'file' ? fileRecordingId : recordingId;
    setSelectedId(null);
    if (id) void analyze(engineId, id);
  }

  async function importFile(file: File) {
    player.stop();
    if (!engine) return;
    setImporting(true); setActionError(null); setSelectedId(null); setFileName(file.name); setFollow(false);
    try {
      const importingAudio = controller.importAudio(createFileSource(file), engine.create(profileId));
      setFileRecordingId(controller.snapshot().recordingId);
      await importingAudio;
      const result = controller.snapshot();
      const duration = result.sampleRateHz ? result.frameCount / result.sampleRateHz : 12;
      setViewport({ ...initialViewport, endSeconds: Math.max(12, duration) });
    } catch (error) { setActionError(error instanceof Error ? error.message : 'Could not open this audio file.'); }
    finally { setImporting(false); }
  }

  const status = importing && state.status !== 'analyzing' ? 'Importing audio'
    : state.status === 'analyzing' ? `Analyzing saved audio · ${seconds(state.runs.at(-1)?.processedSeconds ?? 0)}`
    : state.status === 'starting' ? 'Opening microphone'
    : state.status === 'stopping' ? 'Finishing notes'
    : state.status === 'listening' && run?.status === 'initializing' ? 'Loading analysis'
    : state.status === 'listening' ? (buffered ? 'Listening · buffered results' : 'Listening')
    : state.status === 'failed' ? 'Could not listen'
    : state.status === 'idle' ? 'Ready when you are' : 'Listening stopped';
  const error = actionError ?? state.error ?? run?.error;

  return <main className={styles.app}>
    <header className={styles.header}>
      <a className={styles.brand} href={import.meta.env.BASE_URL} aria-label="Sound to notes home"><span className={styles.mark} aria-hidden="true">♩</span> sound to notes</a>
      <nav className={styles.navigation} aria-label="Workspace"><a href="#notes" aria-current={workspace === 'notes' ? 'page' : undefined}>Notes</a><a href="#synth" aria-current={workspace === 'synth' ? 'page' : undefined}>Synth</a><a href="#chop" aria-current={workspace === 'chop' ? 'page' : undefined}>Chop</a><span className={styles.local}>ON YOUR DEVICE</span></nav>
    </header>
    <WorkspaceStatus persistence={persistence} />
    <div hidden={workspace !== 'notes'}>
    <section className={styles.intro}>
      <p className={styles.eyebrow}>A LITTLE SOUND. A NEW WAY TO SEE IT.</p>
      <h1>Meet the notes<br />in your sound.</h1>
      <p className={styles.description}>Hum, whistle, or play one note at a time.<br />Watch pitch turn into a melody you can see.</p>
    </section>
    <section id="notes" className={styles.workspace} aria-label="Live note learning">
      <div className={styles.toolbar}>
        <div className={styles.status} role="status"><span className={active ? styles.liveDot : styles.dot} />{status}</div>
      </div>
      <div className={styles.inputTools}>
        <label>Input <select aria-label="Input" value={inputMode} disabled={active || importing} onChange={event => chooseInput(event.target.value as 'live' | 'saved' | 'file')}>
          <option value="live">Live microphone</option>
          <option value="saved" disabled={!recordings.length}>Saved recording</option>
          <option value="file">Audio file</option>
        </select></label>
        {inputMode === 'saved' && <label>Recording <select aria-label="Saved recording" value={recordingId} disabled={capturing || importing} onChange={event => { setRecordingId(event.target.value); void analyze(engineId, event.target.value); }}>
          {recordings.map(recording => <option key={recording.id} value={recording.id}>{recording.createdAt ? new Date(recording.createdAt).toLocaleString() : `Earlier take ${recording.id.slice(0, 6)}`} · {seconds(recording.durationSeconds)}{recording.status !== 'complete' ? ' · partial' : ''}</option>)}
        </select></label>}
        {inputMode === 'file' && <div className={styles.fileChoice}>
          <input ref={fileInput} type="file" accept="audio/*" aria-label="Audio file" disabled={active || importing} onChange={event => { const file = event.target.files?.[0]; if (file) void importFile(file); event.target.value = ''; }} />
          <small>{fileName || 'Choose audio up to 2 minutes / 32 MB. Supported formats depend on your browser.'}</small>
        </div>}
        <label>Engine <select aria-label="Engine" value={engineId} disabled={changingCapture || importing} onChange={event => chooseEngine(event.target.value)}>
          {engines.map(choice => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
        </select></label>
        {!!engine?.profiles?.length && <>
          <label>Settings <select aria-label="Engine settings" value={profileId} disabled={changingCapture || importing} onChange={event => chooseProfile(event.target.value)}>
            {engine.profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.label}</option>)}
          </select></label>
          <small>{profile?.description} Selecting an engine or setting applies its suggested smoothing. You can adjust smoothing below.</small>
        </>}
        <small>{buffered ? 'Basic Pitch refines the recent 2 seconds of analyzed audio, then keeps older notes fixed. Stop finishes the recent notes. Currently limited to 2 minutes of analyzed audio.' : 'CREPE follows one note at a time.'} Changing engines or settings reanalyzes the same audio{state.status === 'listening' ? ' while recording continues' : ''}.</small>
      </div>
      {buffered && state.status === 'listening' && run?.analyzedThroughSeconds !== undefined && <p className={styles.analysisDelay}>Results through {seconds(run.analyzedThroughSeconds)} · {seconds(Math.max(0, currentTime - run.analyzedThroughSeconds))} behind recording</p>}
      <div className={styles.resultTools}>
        <label>Cleanup method <select aria-label="Cleanup method" value={smoother?.id} onChange={event => { player.stop(); setSmootherId(event.target.value); setSelectedId(null); }}>
          {noteSmoothers.map(choice => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
        </select></label>
        <small>{smoother?.description}</small>
        <label>Smoothing <select aria-label="Smoothing" value={smoothing.preset} onChange={event => { const preset = event.target.value as SmoothingOptions['preset']; setSmoothing({ preset, strength: preset === 'custom' ? smoothing.strength : preset === 'recommended' ? engine?.recommendedSmoothing.strength ?? 0 : smoothingStrengths[preset] }); setSelectedId(null); }}>
          {engine && <option value="recommended">{engine.recommendedSmoothing.label} · {engine.recommendedSmoothing.strength}%</option>}
          <option value="raw">Raw · {smoothingStrengths.raw}%</option><option value="light">Light cleanup · {smoothingStrengths.light}%</option><option value="voice">Strong cleanup · {smoothingStrengths.voice}%</option><option value="custom">Custom</option>
        </select></label>
        {smoothing.preset === 'custom' && <label>Intensity <span className={styles.intensity}><input aria-label="Smoothing intensity" type="range" min="0" max="100" step="1" value={smoothing.strength} onChange={event => { setSmoothing({ preset: 'custom', strength: Number(event.target.value) }); setSelectedId(null); }} /><span className={styles.intensityValue}>{smoothing.strength}%</span></span></label>}
        <small>{smoothingIsRaw ? 'Original predictions, without smoothing.' : `${run?.notes.length ?? 0} detected → ${notes.length} displayed. ${smoothing.preset === 'recommended' ? `Engine suggestion (${smoothing.strength}%).` : smoothing.preset === 'light' ? `Light cleanup (${smoothingStrengths.light}%).` : smoothing.preset === 'voice' ? `Strong cleanup (${smoothingStrengths.voice}%).` : `0% raw · ${smoothingStrengths.light}% light · ${smoothingStrengths.voice}% strong · 100% maximum.`} Raw restores all predictions. Cleanup changes displayed notes without reanalyzing audio.`}</small>
      </div>
      <div className={styles.summary}>
        <div><span className={styles.smallLabel}>{selectedNote ? 'SELECTED NOTE' : 'LATEST NOTE'}</span><strong data-testid="latest-note" className={styles.currentNote}>{displayNote ? noteName(displayNote.midiPitch) : '—'}</strong></div>
        <div className={styles.metrics}><div><span className={styles.smallLabel}>NOTES</span><strong data-testid="note-count">{notes.length}</strong></div><div><span className={styles.smallLabel}>TIME</span><strong>{seconds(currentTime)}</strong></div></div>
      </div>
      <div className={styles.rollContainer}>
        <div ref={container} className={styles.roll} aria-label="Piano roll; note details are available below" />
        {!notes.length && <div className={styles.empty}><span aria-hidden="true">♪</span><p>Your notes will appear here</p><small>Higher notes rise. Longer notes stretch.</small></div>}
      </div>
      <div className={styles.rollFooter}><span>TIME →</span><button type="button" aria-pressed={follow} onClick={() => setFollow(!follow)}>{follow ? 'Following live' : 'Follow live'}</button><span>DRAG TO EXPLORE</span></div>
      {inputRecordingId && <PlaybackControls key={inputRecordingId} persistence={persistence} player={player} recordingId={inputRecordingId} notes={notes} durationSeconds={currentTime} disabled={active || importing} onPosition={setPlaybackTime} />}
      <div className={styles.controls}>
        {active ? <button className={styles.primary} onClick={() => void stop(importing || state.status !== 'listening')}><span aria-hidden="true">■</span> {importing || state.status !== 'listening' ? 'Cancel' : 'Stop listening'}</button>
          : inputMode === 'live' ? <button className={styles.primary} onClick={() => void start()} disabled={!engineId || importing}><span aria-hidden="true">●</span> Start listening</button>
          : <button className={styles.primary} disabled={importing || (inputMode === 'saved' && !recordingId)} onClick={() => inputMode === 'file' ? fileInput.current?.click() : void analyze(engineId, recordingId)}>{inputMode === 'file' ? 'Choose audio file' : 'Analyze again'}</button>}
        <p>Audio stays on this device.</p>
      </div>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {state.gapFrames > 0 && <p role="alert" className={styles.error}>Some audio could not be saved fast enough. The missing section is marked in the recording.</p>}
      {(run?.skippedFrames ?? 0) > 0 && <p className={styles.notice}>Analysis fell behind and skipped some sound. The original captured audio is kept separately.</p>}
    </section>
    </div>
    <div hidden={workspace !== 'synth'}><SynthPanel persistence={persistence} synth={synthesizer} preview={synthPreview} presets={synthPresets} disabled={active || importing || workspace !== 'synth'} onSilence={() => player.stop()} /></div>
    <div hidden={workspace !== 'chop'}><ChopPanel cloudAuth={cloudAuth} persistence={persistence} controller={chopController} recordings={recordings} disabled={active || importing || workspace !== 'chop'} /></div>
    <div hidden={workspace !== 'notes'}>
    <section className={styles.details} aria-label="Note details">
      <div><p className={styles.eyebrow}>READ THE PIANO ROLL</p><h2>Each block is a note.</h2><p>Its height is pitch. Its width is duration.<br />Tap a block or choose a note below to inspect it.</p></div>
      <div className={styles.noteDetails}>
        {displayNote ? <><div className={styles.noteHeading}><strong>{noteName(displayNote.midiPitch)}</strong><span>{displayNote.status === 'provisional' ? 'Still forming' : 'Detected note'}</span></div><dl><div><dt>MIDI number</dt><dd>{displayNote.midiPitch}</dd></div><div><dt>Starts at</dt><dd>{seconds(displayNote.startSeconds)}</dd></div><div><dt>Duration</dt><dd>{seconds(Math.max(0, (displayNote.endSeconds ?? currentTime) - displayNote.startSeconds))}</dd></div></dl></>
          : <p>Make a sound to discover its note name, MIDI number, and duration.</p>}
      </div>
    </section>
    {!!notes.length && <section className={styles.noteList} aria-label="Recent detected notes">{notes.slice(-16).map((note) => <button key={note.id} aria-pressed={selectedId === note.id} onClick={() => setSelectedId(note.id)}>{noteName(note.midiPitch)}<small>{seconds(note.startSeconds)}</small></button>)}</section>}
    </div>
    <footer className={styles.footer}>Listen closely. Look a little closer.</footer>
  </main>;
}
