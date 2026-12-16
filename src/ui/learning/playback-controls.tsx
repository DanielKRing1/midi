import type { WorkspacePersistence } from '../../application/services/workspace-persistence';
import { useWorkspaceState } from '../persistence/workspace-state';
import { useEffect, useState } from 'react';
import type { Player } from '../../application/interfaces/player';
import type { NoteEvent } from '../../domain/timeline';
import type { PlaybackRequest } from '../../domain/playback';
import styles from './learning-app.module.css';

/** UI adapter: playback controls depend on Player and shared entities, not browser audio APIs. */
export function PlaybackControls({ persistence, player, recordingId, notes, durationSeconds, disabled, onPosition }: {
  persistence: WorkspacePersistence;
  player: Player;
  recordingId: string | null;
  notes: readonly NoteEvent[];
  durationSeconds: number;
  disabled: boolean;
  onPosition: (seconds: number | null) => void;
}) {
  const [state, setState] = useState(() => player.snapshot());
  const [mode, setMode] = useWorkspaceState<PlaybackRequest['mode']>(persistence, 'notes.replayMode', 'recording');
  const [savedPosition, setSavedPosition] = useWorkspaceState(persistence, `notes.position.${recordingId}`, 0);
  const position = Math.min(durationSeconds, state.status === 'idle' ? savedPosition : state.positionSeconds);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => player.subscribe(next => {
    setState(next); if (next.status !== 'idle') setSavedPosition(next.positionSeconds);
  }), [player, setSavedPosition]);
  useEffect(() => { onPosition(disabled || (state.status === 'idle' && position === 0) ? null : position); }, [onPosition, position, disabled, state.status]);
  useEffect(() => { player.stop(); setError(null); }, [player, recordingId, notes, durationSeconds, disabled]);
  useEffect(() => () => { player.stop(); }, [player]);
  const unavailable = disabled || !recordingId || durationSeconds <= 0 || (mode === 'notes' && !notes.length);
  async function play() {
    if (!recordingId) return;
    setError(null);
    try {
      await player.play({ recordingId, notes, mode, durationSeconds, startSeconds: state.status === 'ended' ? 0 : position });
    } catch (error) { setError(error instanceof Error ? error.message : 'Could not play this take.'); }
  }
  async function seek(value: number) {
    try { setSavedPosition(value); if (state.status !== 'idle') await player.seek(value); }
    catch (error) { setError(error instanceof Error ? error.message : 'Could not move playback.'); }
  }
  return <section aria-label="Replay this take" className={styles.playback}>
    <div className={styles.resultTools}>
      <label>Replay <select aria-label="Replay source" value={mode} disabled={disabled} onChange={event => { player.stop(); setMode(event.target.value as PlaybackRequest['mode']); }}>
        <option value="recording">Original audio</option><option value="notes">Displayed notes</option>
      </select></label>
      <small>{mode === 'notes' ? 'Hear the notes currently shown, including your smoothing choice. Uses your sound from the Synth panel.' : 'Hear your locally saved recording.'} Stop recording before replaying.</small>
    </div>
    <div className={styles.playbackActions}>
      {state.status === 'playing' || state.status === 'loading'
        ? <button type="button" onClick={() => player.pause()}>{state.status === 'loading' ? 'Cancel playback' : 'Pause playback'}</button>
        : <button type="button" disabled={unavailable} onClick={() => void play()}>Play {mode === 'recording' ? 'original' : 'notes'}</button>}
      <button type="button" disabled={state.status === 'idle' && position === 0} onClick={() => { player.stop(); setSavedPosition(0); }}>Stop playback</button>
      <span aria-live="off" data-testid="playback-position">{position.toFixed(1)} / {durationSeconds.toFixed(1)} s</span>
    </div>
    <label className={styles.playbackSeek}>Playback position
      <input aria-label="Playback position" type="range" min="0" max={Math.max(.1, durationSeconds)} step="0.1" value={position}
        disabled={unavailable || state.status === 'loading'} onChange={event => void seek(Number(event.target.value))} />
    </label>
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </section>;
}
